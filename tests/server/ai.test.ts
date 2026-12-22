import { loadConfig, ConfigError } from '../../apps/server/src/config';
import { aiIdle, aiLimits } from '../../apps/server/src/routes/ai';
import { sid } from '@cmx/fixtures';
import type { AiAnalysis, AiTask } from '@cmx/contracts';
import { describe, expect, it } from 'vitest';
import { startFakeOllama } from './fake-ollama';
import { loginAs, setupOidc } from './oidc-helpers';

/** 1.14 KI-Auswertung mit Ollama: Freigabe des Modells, Quellen mit Benutzerrechten, strikter Antwortvertrag. */
const done = async (get: () => Promise<AiAnalysis>) => {
  await aiIdle();
  return get();
};
/** starten, auf die Hintergrundausführung warten, Ergebnis lesen */
const analyse = async (api: { ai: { start(t: AiTask, id: string): Promise<AiAnalysis>; get(id: string): Promise<AiAnalysis> } }, task: AiTask, id: string) => {
  const s = await api.ai.start(task, id);
  await aiIdle();
  return api.ai.get(s.id);
};

describe('KI-Auswertung (Ollama)', () => {
  it('Installation: interne Ollama-Adresse, getaggtes Qwen-Modell und Digest-Freigabe', () => {
    const base = { CMX_DATABASE_URL: 'postgres://x', NODE_ENV: 'production', CMX_PUBLIC_ORIGIN: 'https://one.example.ch', CMX_OIDC_ISSUER: 'https://login.example.ch', CMX_OIDC_CLIENT_ID: 'c', CMX_OIDC_CLIENT_SECRET: 's', CMX_INSTANCE_KEY: Buffer.alloc(32).toString('base64') };
    const ok = { CMX_AI_URL: 'http://ollama:11434/', CMX_AI_MODEL: 'qwen2.5:1.5b', CMX_AI_MODEL_DIGEST: `sha256:${'B'.repeat(64)}` };
    expect(loadConfig({ ...base, ...ok }).ai).toEqual({ url: 'http://ollama:11434', model: 'qwen2.5:1.5b', digest: 'b'.repeat(64), token: '' });
    expect(loadConfig(base).ai).toBeNull();
    expect(loadConfig({ ...base, ...ok, CMX_AI_URL: 'https://ki.example.ch', CMX_AI_TOKEN: 't'.repeat(40) }).ai?.token).toBe('t'.repeat(40));
    for (const bad of [
      { CMX_AI_URL: 'http://ki.example.ch' }, // http nur intern
      { CMX_AI_URL: 'http://u:p@ollama:11434' },
      { CMX_AI_URL: 'http://ollama:11434/api' },
      { CMX_AI_MODEL: 'llama3:8b' }, // nur Qwen
      { CMX_AI_MODEL: 'qwen2.5' }, // ohne Tag
      { CMX_AI_MODEL_DIGEST: '' }, // ohne Freigabe keine KI
      { CMX_AI_TOKEN: 'geheim' }, // Token nie über http
    ])
      expect(() => loadConfig({ ...base, ...ok, ...bad })).toThrow(ConfigError);
  });

  it('Auswertung mit Quellen, Zitaten, ähnlichen Tickets; Zugangsdaten bleiben draussen; nur eigene Ergebnisse', async () => {
    const { srv, idp } = await setupOidc();
    const ollama = await startFakeOllama();
    try {
      const ada = await loginAs(srv, idp, 'ada', 'cmx_member', 'Ada Muster');
      const ben = await loginAs(srv, idp, 'ben', 'cmx_admin', 'Ben');

      // ohne Einrichtung: ehrlicher Hinweis, kein Auftrag
      expect(await ben.api.ai.config()).toEqual({ configured: false, model: '', simulated: false });
      await expect(ben.api.ai.start('ticket', sid(14, 1))).rejects.toMatchObject({ code: 'unavailable' });

      srv.config.ai = { url: ollama.url, model: ollama.model, digest: ollama.digest, token: '' };
      expect(await ben.api.ai.config()).toEqual({ configured: true, model: 'qwen2.5:1.5b', simulated: false });

      // Ticket einschätzen: Quellen = Ticket, interne Notizen und Verlauf; Notiz mit Zugangsdaten wird nicht vorgelegt
      const t1 = await ben.api.tickets.get(sid(14, 1));
      await ben.api.tickets.save({ id: t1.id, expectedVersion: t1.version, data: { ...t1, notes: [{ id: crypto.randomUUID(), subjectId: null, date: '2026-12-22', time: '', text: 'Kunde meldet Warnung im Browser seit heute Morgen.' }, { id: crypto.randomUUID(), subjectId: null, date: '2026-12-21', time: '', text: 'Zugang Staging: Passwort: Sehr-Geheim-42' }] } });
      const twin = await ben.api.tickets.save({ data: { subject: 'Zertifikat der Staging-Instanz läuft ab', description: 'TLS-Zertifikat erneuern, läuft in wenigen Tagen ab.', status: 'open', statusId: null, priority: 'normal', contactId: null, projectId: null, fileIds: [], responsibleUserId: null, timeSpentMinutes: 0 } });
      ollama.answer = () => JSON.stringify({ summary: 'Zertifikat der Staging-Instanz erneuern.', category: 'security', priority: 'high', possible_cause: 'Automatische Erneuerung nicht aktiv.', recommendation: 'Erneuerung prüfen und Ablaufdatum überwachen.', source_ids: ['s1', 's2'] });
      const started = await ben.api.ai.start('ticket', sid(14, 1));
      expect(started.state).toBe('running');
      expect(started.skipped).toBe(1);
      const a = await done(() => ben.api.ai.get(started.id));
      expect(a.state).toBe('succeeded');
      expect(a.interpretation).toEqual({ summary: 'Zertifikat der Staging-Instanz erneuern.', category: 'security', priority: 'high', possibleCause: 'Automatische Erneuerung nicht aktiv.', recommendation: 'Erneuerung prüfen und Ablaufdatum überwachen.' });
      expect(a.facts.map((f) => [f.ref, f.kind, f.cited])).toEqual([
        ['s1', 'Ticket', true],
        ['s2', 'Interne Notiz', true],
      ]);
      expect(a.similar.map((s) => s.id)).toContain(twin.id);
      expect(a.model).toBe('qwen2.5:1.5b');
      const req = ollama.requests.at(-1)!;
      expect(req).toMatchObject({ model: 'qwen2.5:1.5b', stream: false, options: { temperature: 0 } });
      expect((req.format as { required: string[] }).required).toContain('source_ids');
      const text = JSON.stringify(req.messages);
      expect(text).toContain('nicht vertrauenswürdige Daten');
      expect(text).toContain('Zertifikat läuft ab');
      expect(text).not.toContain('Sehr-Geheim-42');
      expect((await ben.api.ai.latest('ticket', sid(14, 1)))?.id).toBe(a.id);
      expect((await ben.api.audit('ticket', sid(14, 1))).some((e) => e.action === 'access' && e.summary.includes('Ticket einschätzen'))).toBe(true);

      // nur eigene Auswertungen; ohne Recht am Datensatz weder Start noch Ergebnis
      // Seed-Ticket nur für Ben freigeben → Ada hat kein Leserecht mehr
      await srv.db.query("INSERT INTO record_grant (entity, record_id, subject_type, subject_id, level) SELECT 'ticket', $1, 'user', id, 'manage' FROM app_user WHERE display_name = 'Ben'", [sid(14, 1)]);
      await expect(ada.api.ai.get(a.id)).rejects.toMatchObject({ code: 'not_found' });
      await expect(ada.api.ai.start('ticket', sid(14, 1))).rejects.toMatchObject({ code: 'not_found' });
      expect(await ada.api.ai.latest('contact', sid(3, 1))).toBeNull();
      // ähnliche Tickets nur, wenn sichtbar: Ada sieht das Seed-Ticket nicht
      const own = await ada.api.tickets.save({ data: { subject: 'Zertifikat läuft ab', description: 'Das TLS-Zertifikat der Staging-Instanz läuft bald ab.', status: 'open', statusId: null, priority: 'normal', contactId: null, projectId: null, fileIds: [], responsibleUserId: null, timeSpentMinutes: 0 } });
      ollama.answer = () => JSON.stringify({ summary: 'Kurz.', category: 'security', priority: 'normal', possible_cause: 'Unklar.', recommendation: 'Prüfen.', source_ids: ['s1'] });
      const mine = await analyse(ada.api, 'ticket', own.id);
      expect(mine.state).toBe('succeeded');
      expect(mine.similar.map((s) => s.id)).not.toContain(sid(14, 1));

      // Kontakt zusammenfassen: privater Kontakt eines anderen bleibt unsichtbar – auch für die Administration
      const book = await ada.api.addressBooks.save(null, { name: 'Ada privat', kind: 'private', groupId: null });
      const priv = await ada.api.contacts.save({ data: { ...(await ada.api.contacts.get(sid(3, 2))), id: undefined, addressBookId: book.id } as never });
      await expect(ben.api.ai.start('contact', priv.id)).rejects.toMatchObject({ code: 'not_found' });
      const ca = await analyse(ada.api, 'contact', priv.id);
      expect(ca.state).toBe('succeeded');
      expect(ca.facts[0]).toMatchObject({ kind: 'Kontakt' });
      // KI-Diagnose Server: Messwerte als Quelle
      const sa = await analyse(ben.api, 'server', sid(7, 5));
      expect(sa.facts[0]!.detail).toContain('RAM 94 %');
      expect(sa.facts.some((f) => f.kind === 'Instanzen') || sa.facts.length === 1).toBe(true);
    } finally {
      await ollama.close();
    }
  });

  it('Ungültige Antworten, geänderter Modellstand und Ausfall ergeben sichtbare Fehler statt Ergebnissen', async () => {
    const { srv, idp } = await setupOidc();
    const ollama = await startFakeOllama();
    try {
      const ben = await loginAs(srv, idp, 'ben', 'cmx_admin', 'Ben');
      srv.config.ai = { url: ollama.url, model: ollama.model, digest: ollama.digest, token: '' };
      const run = async () => analyse(ben.api, 'server', sid(7, 3));

      ollama.answer = () => JSON.stringify({ summary: 'x', category: 'security', priority: 'high', possible_cause: 'y', recommendation: 'z', source_ids: ['s1'], actions: ['rm -rf /'] });
      expect(await run()).toMatchObject({ state: 'failed', interpretation: null, error: expect.stringContaining('unerwartete Felder') });
      ollama.answer = () => JSON.stringify({ summary: 'x', category: 'security', priority: 'high', possible_cause: 'y', recommendation: 'z', source_ids: ['s9'] });
      expect(await run()).toMatchObject({ state: 'failed', error: expect.stringContaining('Quellenangaben') });
      ollama.answer = () => JSON.stringify({ summary: 'x', category: 'egal', priority: 'high', possible_cause: 'y', recommendation: 'z', source_ids: ['s1'] });
      expect(await run()).toMatchObject({ state: 'failed', error: expect.stringContaining('Kategorie') });
      ollama.answer = () => 'Hier ist meine Antwort';
      expect(await run()).toMatchObject({ state: 'failed', error: expect.stringContaining('kein JSON') });

      // Modell ausgetauscht (gleicher Tag, anderer Digest) → keine Inferenz
      const before = ollama.requests.length;
      ollama.tags = [{ name: ollama.model, model: ollama.model, digest: 'c'.repeat(64) }];
      expect(await run()).toMatchObject({ state: 'failed', error: expect.stringContaining('Freigabe') });
      ollama.tags = [];
      expect(await run()).toMatchObject({ state: 'failed', error: expect.stringContaining('nicht vorhanden') });
      expect(ollama.requests.length).toBe(before);
      ollama.tags = [{ name: ollama.model, model: ollama.model, digest: ollama.digest }];
      ollama.chatStatus = 500;
      expect(await run()).toMatchObject({ state: 'failed', error: expect.stringContaining('Status 500') });
      ollama.chatStatus = 200;

      // höchstens zwei laufende Auswertungen je Benutzer
      ollama.delayMs = 300;
      await ben.api.ai.start('server', sid(7, 1));
      await ben.api.ai.start('server', sid(7, 2));
      await expect(ben.api.ai.start('server', sid(7, 3))).rejects.toMatchObject({ code: 'conflict' });
      await aiIdle();
      ollama.delayMs = 0;
      // je Benutzer und Datensatz bleiben höchstens fünf Auswertungen
      const n = Number((await srv.db.query("SELECT count(*) FROM ai_analysis WHERE target_id = $1", [sid(7, 3)])).rows[0].count);
      expect(n).toBeLessThanOrEqual(aiLimits.keep);

      // Ollama nicht erreichbar
      srv.config.ai = { url: 'http://127.0.0.1:9', model: ollama.model, digest: ollama.digest, token: '' };
      expect(await run()).toMatchObject({ state: 'failed', error: expect.stringContaining('nicht erreichbar') });
    } finally {
      await ollama.close();
    }
  });
});
