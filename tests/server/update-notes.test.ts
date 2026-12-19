import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { updateNotesTick } from '../../apps/server/src/hostsec/update-notes';
import { OWN_SERVER_NOTE } from '../../apps/server/src/platform/install-owner';
import { Client, startServer } from './helpers';

/** Server-Notizen bei Updates (Reiny 19.12.2026): CMX One und Zusatzdienste als Notiz am eigenen Server */
const env = { ...process.env };
const dirs: string[] = [];
afterEach(async () => {
  process.env = { ...env };
  while (dirs.length) await rm(dirs.pop()!, { recursive: true, force: true });
});

const svc = (history: object[]) => JSON.stringify({ services: [{ key: 'termix', label: 'Termix', tag: '26.12.1', history }] });

async function setup() {
  const dir = await mkdtemp(join(tmpdir(), 'cmx-upd-notes-'));
  dirs.push(dir);
  process.env.CMX_VERSION = '1.0.25';
  const s = await startServer({ updateDir: dir });
  const c = new Client(s.url);
  await c.login();
  const api = c.api();
  const base = { status: 'active' as const, hostname: 'one.example.ch', ipAddress: '', os: 'Ubuntu', ramUsagePercent: null, diskUsagePercent: null, contactId: null, sshKeyIds: [], responsibleUserId: null, sshPort: 22, sshUser: 'cloudmeister' };
  const own = await api.servers.save({ data: { ...base, name: 'CMX One', notes: OWN_SERVER_NOTE } });
  await s.db.query('UPDATE server SET created_by = NULL WHERE id = $1', [own.id]);
  const notes = async () => (await api.servers.get(own.id)).noteEntries.map((n) => n.text);
  return { s, dir, own, notes };
}

describe('Server-Notizen bei Updates', () => {
  it('erster Lauf merkt nur den Stand; danach je Update genau eine Notiz', async () => {
    const { s, dir, notes } = await setup();
    await writeFile(join(dir, 'services.json'), svc([{ at: '2026-12-17T10:00:00Z', from: '26.10.5', to: '26.12.1', state: 'ok' }]));
    expect(await updateNotesTick(s.db, s.config)).toBe(0);
    expect(await notes()).toEqual([]);

    // CMX One über den Update-Dienst (System → Updates) aktualisiert
    await s.db.query("INSERT INTO audit_log (actor_name, entity, entity_id, action, summary) VALUES ('Reiny', 'settings', 'system', 'update', 'Update von CMX One 1.0.25 auf 1.0.26 ausgelöst')");
    await writeFile(join(dir, 'state'), 'state=succeeded\ntarget=cmx\nversion=1.0.26\nfrom=1.0.25\nstarted=2026-12-19T10:00:00Z\n');
    process.env.CMX_VERSION = '1.0.26';
    // Zusatzdienst: laufend (noch nichts), automatisch zurück, und ein Update mit Überwachung
    await writeFile(
      join(dir, 'services.json'),
      svc([
        { at: '2026-12-19T11:00:00Z', from: '26.10.5', to: '26.12.2', state: 'watching' },
        { at: '2026-12-18T10:00:00Z', from: '26.12.1', to: '26.10.5', state: 'rolled_back' },
        { at: '2026-12-17T10:00:00Z', from: '26.10.5', to: '26.12.1', state: 'ok' },
      ]),
    );
    expect(await updateNotesTick(s.db, s.config)).toBe(2);
    expect(await notes()).toEqual([
      'Termix: Update auf 26.10.5 nicht gesund – automatisch zurück auf 26.12.1 (Programm und Daten)',
      'CMX One: von 1.0.25 auf 1.0.26 aktualisiert (ausgelöst von Reiny)',
    ]);
    // nichts Neues → keine Notiz
    expect(await updateNotesTick(s.db, s.config)).toBe(0);

    // Überwachung erfolgreich, dann zurückgesetzt; CMX auf der Kommandozeile; fehlgeschlagener Lauf
    await writeFile(
      join(dir, 'services.json'),
      svc([
        { at: '2026-12-19T11:00:00Z', from: '26.10.5', to: '26.12.2', state: 'ok' },
        { at: '2026-12-18T10:00:00Z', from: '26.12.1', to: '26.10.5', state: 'rolled_back' },
      ]),
    );
    process.env.CMX_VERSION = '1.0.27';
    expect(await updateNotesTick(s.db, s.config)).toBe(2);
    await writeFile(join(dir, 'services.json'), svc([{ at: '2026-12-19T11:00:00Z', from: '26.10.5', to: '26.12.2', state: 'restored' }]));
    await writeFile(join(dir, 'state'), 'state=failed\ntarget=cmx\nversion=1.0.28\nfrom=1.0.27\nstarted=2026-12-19T12:00:00Z\nexit=1\n');
    expect(await updateNotesTick(s.db, s.config)).toBe(2);
    expect(await updateNotesTick(s.db, s.config)).toBe(0);
    expect((await notes()).slice(0, 4)).toEqual([
      'Termix: von 26.12.2 auf den Stand vor dem Update zurückgesetzt (26.10.5, Programm und Daten)',
      'CMX One: Update auf 1.0.28 fehlgeschlagen – 1.0.27 läuft weiter. Protokoll unter System → Updates.',
      'Termix: von 26.10.5 auf 26.12.2 aktualisiert',
      'CMX One: von 1.0.26 auf 1.0.27 aktualisiert (Kommandozeile)',
    ]);
  });
});
