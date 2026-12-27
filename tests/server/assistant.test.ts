import { assistantIdle } from '../../apps/server/src/ai/assistant';
import { describe, expect, it } from 'vitest';
import { startFakeOllama } from './fake-ollama';
import { loginAs, setupOidc } from './oidc-helpers';

/** KI-Assistent: Qwen als Hauptclient – lesen selbst, ändern nur nach Freigabe, immer mit den Rechten des Benutzers. */
const TICKET = { subject: 'KI-Testticket Zertifikat', description: 'Zertifikat prüfen', status: 'open', statusId: null, priority: 'normal', contactId: null, projectId: null, fileIds: [], responsibleUserId: null, timeSpentMinutes: 0 };
const toolMsgs = (body: Record<string, unknown>) => (body.messages as { role: string }[]).filter((m) => m.role === 'tool').length;
const lastIsUser = (body: Record<string, unknown>) => (body.messages as { role: string }[]).at(-1)?.role === 'user';

describe('KI-Assistent (Qwen als Hauptclient)', () => {
  it('liest selbst, legt erst nach Freigabe an, fasst danach zusammen; Gespräche bleiben privat', async () => {
    const { srv, idp } = await setupOidc();
    const ollama = await startFakeOllama();
    try {
      const ben = await loginAs(srv, idp, 'ben', 'cmx_admin', 'Ben');
      const ada = await loginAs(srv, idp, 'ada', 'cmx_member', 'Ada');

      // ohne Einrichtung: ehrlicher Hinweis
      await expect(ben.api.assistant.send('Hallo')).rejects.toMatchObject({ code: 'unavailable' });
      srv.config.ai = { url: ollama.url, model: ollama.model, digest: ollama.digest, token: '' };

      // 1. Schritt nachschlagen, 2. Schritt Ticket anlegen (Vorschlag), danach nur Text
      ollama.toolCalls = (b) => (toolMsgs(b) === 0 ? [{ name: 'list_records', arguments: { resource: 'tickets', search: 'Zertifikat' } }] : toolMsgs(b) === 1 ? [{ name: 'create_record', arguments: { resource: 'tickets', data: TICKET } }] : []);
      ollama.answer = () => 'Erledigt, das Ticket ist angelegt.';

      const started = await ben.api.assistant.send('<p>Leg bitte ein <strong onclick="x()">Ticket</strong> für das Zertifikat an</p>');
      // Regel 102: Formatierung bleibt im Gespräch, Titel und KI bekommen den lesbaren Text
      expect(started.title).toBe('Leg bitte ein Ticket für das Zertifikat an');
      expect(started.messages[0]!.content).toBe('<p>Leg bitte ein <strong>Ticket</strong> für das Zertifikat an</p>');
      expect(started.state).toBe('running');
      await assistantIdle();
      const waiting = await ben.api.assistant.get(started.id);
      expect(waiting.state).toBe('waiting');
      // Zwischentexte des Modells (role 'assistant') stehen dazwischen; geprüft wird der Ablauf ohne sie
      const steps = waiting.messages.filter((m) => m.role !== 'assistant');
      expect(steps.map((m) => m.role)).toEqual(['user', 'tool', 'action']);
      expect(steps[1]).toMatchObject({ toolName: 'list_records', toolTitle: 'Datensätze suchen' });
      const action = steps[2]!;
      expect(action).toMatchObject({ toolName: 'create_record', actionState: 'pending' });
      // noch nichts angelegt
      expect(Number((await srv.db.query('SELECT count(*) FROM ticket WHERE subject = $1', [TICKET.subject])).rows[0].count)).toBe(0);

      // Anfrage an das Modell: Werkzeuge, Hinweis auf nicht vertrauenswürdige Daten
      const req = ollama.requests.at(-1)!;
      expect(req).toMatchObject({ model: 'qwen2.5:1.5b', stream: false });
      expect((req.tools as { function: { name: string } }[]).map((t) => t.function.name)).toContain('create_record');
      expect(JSON.stringify(req.messages)).toContain('nicht vertrauenswürdige Daten');
      expect(req.messages).toContainEqual({ role: 'user', content: 'Leg bitte ein Ticket für das Zertifikat an' });

      // fremdes Gespräch: nicht sichtbar, nicht freigebbar
      await expect(ada.api.assistant.get(started.id)).rejects.toMatchObject({ code: 'not_found' });
      await expect(ada.api.assistant.approve(started.id, action.id)).rejects.toMatchObject({ code: 'not_found' });
      expect(await ada.api.assistant.list()).toEqual([]);

      // Freigabe: wird mit den Rechten von Ben ausgeführt, danach fasst die KI zusammen
      const approved = await ben.api.assistant.approve(started.id, action.id);
      expect(approved.messages.find((m) => m.id === action.id)).toMatchObject({ actionState: 'approved', decidedBy: 'Ben' });
      expect(Number((await srv.db.query('SELECT count(*) FROM ticket WHERE subject = $1', [TICKET.subject])).rows[0].count)).toBe(1);
      await expect(ben.api.assistant.approve(started.id, action.id)).rejects.toMatchObject({ code: 'conflict' });
      await assistantIdle();
      const done = await ben.api.assistant.get(started.id);
      expect(done.state).toBe('idle');
      expect(done.messages.at(-1)).toMatchObject({ role: 'assistant', content: 'Erledigt, das Ticket ist angelegt.' });
      expect(Number((await srv.db.query("SELECT count(*) FROM audit_log WHERE entity = 'ai_chat' AND summary LIKE '%freigegeben und ausgeführt%'")).rows[0].count)).toBe(1);
      expect((await ben.api.assistant.list()).map((c) => c.id)).toEqual([started.id]);
    } finally {
      await ollama.close();
    }
  });

  it('Ablehnen führt nichts aus; Freigabe ohne Recht schlägt fehl statt die Rechte zu erweitern', async () => {
    const { srv, idp } = await setupOidc();
    const ollama = await startFakeOllama();
    try {
      srv.config.ai = { url: ollama.url, model: ollama.model, digest: ollama.digest, token: '' };
      const ro = await loginAs(srv, idp, 'rita', 'cmx_readonly', 'Rita');
      ollama.toolCalls = (b) => (lastIsUser(b) ? [{ name: 'create_record', arguments: { resource: 'tickets', data: TICKET } }] : []);
      ollama.answer = () => 'Das hat nicht geklappt.';

      const a = await ro.api.assistant.send('Ticket anlegen');
      await assistantIdle();
      const w = await ro.api.assistant.get(a.id);
      const action = w.messages.find((m) => m.role === 'action')!;
      const rejected = await ro.api.assistant.reject(a.id, action.id);
      expect(rejected.state).toBe('idle');
      expect(rejected.messages.find((m) => m.id === action.id)?.actionState).toBe('rejected');

      const b = await ro.api.assistant.send('Bitte doch anlegen', a.id);
      await assistantIdle();
      const w2 = await ro.api.assistant.get(b.id);
      const action2 = w2.messages.filter((m) => m.role === 'action').at(-1)!;
      const r = await ro.api.assistant.approve(b.id, action2.id);
      expect(r.messages.find((m) => m.id === action2.id)?.actionState).toBe('failed');
      expect(Number((await srv.db.query('SELECT count(*) FROM ticket WHERE subject = $1', [TICKET.subject])).rows[0].count)).toBe(0);
      await assistantIdle();
    } finally {
      await ollama.close();
    }
  });
});
