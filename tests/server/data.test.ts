import { formatSetNumber, zoneDay } from '@cmx/contracts';
import { sid } from '@cmx/fixtures';
import * as fx from '@cmx/fixtures';
import { describe, expect, it } from 'vitest';
import { Client, startServer } from './helpers';

/** UI-Kompatibilität (gleiche Form wie Fixtures), Export/Datenbezüge, Upload, Einstellungen. */
describe('UI-Kompatibilität: Server liefert dieselbe Datenform wie die Frontend Edition', () => {
  const pick = <T extends Record<string, unknown>>(o: T) => {
    const { version: _v, createdAt: _c, updatedAt: _u, myAccess: _m, closedAt: _a, intake: _i, filedIn: _f, sentFileIds: _s, pageKey: _p, numberLocked: _n, ...rest } = o; // myAccess: je Benutzer berechnet; numberLocked: steht auf einem Beleg (Regel 147); closedAt: aus dem Statusverlauf; intake, filedIn, sentFileIds: Herkunft und Ablage des Belegs (Regel 133); pageKey: zufällig je Gerät (Regel 148)
    return rest;
  };
  it.each([
    ['contacts', fx.contacts],
    ['articles', fx.articles],
    ['receipts', fx.receipts],
    ['projects', fx.projects],
    ['tasks', fx.tasks],
    ['tickets', fx.tickets],
    ['servers', fx.servers],
    ['instances', fx.instances],
    ['snippets', fx.snippets],
    ['inventory', fx.inventory],
    ['devices', fx.devices],
    ['bankAccounts', fx.bankAccounts],
  ] as const)('%s: Rundreise Fixture → DB → API ist verlustfrei', async (key, items) => {
    const s = await startServer();
    const c = new Client(s.url);
    await c.login();
    const api = c.api() as unknown as Record<string, { get(id: string): Promise<Record<string, unknown>> }>;
    for (const item of items as unknown as Record<string, unknown>[]) {
      const got = await api[key]!.get(item.id as string);
      // Set-Nummer: Die Datenbank vergibt sie mit dem Jahr der Erfassung, im Test also immer dem laufenden Jahr
      const want = 'setNumber' in item ? { ...item, setNumber: formatSetNumber(1, Number(zoneDay().slice(0, 4))) } : item;
      expect(pick(got)).toEqual(pick(want));
    }
  });
});

describe('Datenportabilität (R17)', () => {
  it('CSV-Export enthält stabile IDs und wird protokolliert', async () => {
    const s = await startServer();
    const c = new Client(s.url);
    await c.login();
    const api = c.api();
    const { fileName, content } = await api.portability.exportCsv('contacts');
    expect(fileName).toMatch(/^cmx-contacts-\d{4}-\d{2}-\d{2}\.csv$/);
    const [head, ...rows] = content.split('\n');
    expect(head!.split(';')[0]).toBe('id');
    expect(rows.map((r) => r.split(';')[0])).toEqual(expect.arrayContaining(fx.contacts.map((x) => x.id)));
    expect((await api.audit()).some((a) => a.action === 'export')).toBe(true);
  });
  it('G34 Exportumfang: markierte → nur diese, gefiltert → nur gefilterte, sonst alle', async () => {
    const s = await startServer();
    const c = new Client(s.url);
    await c.login();
    const api = c.api();
    const ids = (content: string) => content.split('\n').slice(1).map((r) => r.split(';')[0]);
    const two = [fx.contacts[0]!.id, fx.contacts[1]!.id];
    const marked = await api.portability.exportCsv('contacts', { ids: two });
    expect(marked.count).toBe(2);
    expect(ids(marked.content).sort()).toEqual([...two].sort());
    const persons = await api.portability.exportCsv('contacts', { query: { filters: { kind: 'person' } } });
    expect(persons.count).toBe(fx.contacts.filter((x) => x.kind === 'person' && !x.archived).length);
    expect(ids(persons.content).every((id) => fx.contacts.find((x) => x.id === id)?.kind === 'person')).toBe(true);
    const all = await api.portability.exportCsv('contacts');
    expect(all.count).toBe(fx.contacts.length);
    const log = await api.audit();
    expect(log.some((a) => a.action === 'export' && a.summary.includes('(markierte)'))).toBe(true);
    expect(log.some((a) => a.action === 'export' && a.summary.includes('(gefilterte)'))).toBe(true);
  });
  it('G34 Exportumfang: ungültige Auswahl und unbekannte Filter werden abgewiesen', async () => {
    const s = await startServer();
    const c = new Client(s.url);
    await c.login();
    const api = c.api();
    await expect(api.portability.exportCsv('contacts', { ids: [] })).rejects.toMatchObject({ code: 'validation' });
    await expect(api.portability.exportCsv('contacts', { ids: ['kein-uuid'] })).rejects.toMatchObject({ code: 'validation' });
    await expect(api.portability.exportCsv('contacts', { query: { filters: { 'x; DROP TABLE': 'a' } } })).rejects.toMatchObject({ code: 'validation' });
  });
  it('CSV-Export neutralisiert Formel-Injektion', async () => {
    const s = await startServer();
    const c = new Client(s.url);
    await c.login();
    const api = c.api();
    const p = await api.projects.get(sid(6, 1));
    const { id, version, ...rest } = p;
    await api.projects.save({ id, expectedVersion: version, data: { ...rest, name: '=HYPERLINK("http://x")' } as never });
    const { content } = await api.portability.exportCsv('projects');
    expect(content).toContain(`"'=HYPERLINK(""http://x"")"`);
  });
  it('CSV-Import Kontakte: gültige Zeilen angelegt, ungültige gemeldet', async () => {
    const s = await startServer();
    const c = new Client(s.url);
    await c.login();
    const api = c.api();
    const r = await api.portability.importCsv('contacts', 'Vorname;Nachname;E-Mail\nIda;Import;ida@example.invalid\nX;Y;kaputt\n;;');
    expect(r).toEqual({ created: 1, skipped: 1, errors: ['Zeile 3: ungültige E-Mail „kaputt“'] });
    expect((await api.contacts.list({ page: 1, pageSize: 10, search: 'Ida Import' })).total).toBe(1);
  });
  it('Änderungsverlauf je Datensatz (Audit)', async () => {
    const s = await startServer();
    const c = new Client(s.url);
    await c.login();
    const api = c.api();
    await api.projects.setArchived(sid(6, 1), true);
    const h = await api.audit('project', sid(6, 1));
    expect(h[0]).toMatchObject({ action: 'archive', entityId: sid(6, 1), actorName: 'Toni Fischer' }); // Name aus dem „Das bin ich“-Kontakt (17.12.2026)
  });
});

describe('Dateien (R08)', () => {
  it('Upload speichert Inhalt, Prüfsumme, Verknüpfung; Download liefert identische Bytes', async () => {
    const s = await startServer();
    const c = new Client(s.url);
    await c.login();
    const api = c.api();
    const bytes = new Uint8Array(4096).map((_, i) => i % 251);
    const progress: number[] = [];
    const f = await api.files.upload(new File([bytes], 'bericht 2026.pdf', { type: 'application/pdf' }), { links: [`project:${sid(6, 1)}`] }, (p) => progress.push(p));
    expect(f).toMatchObject({ name: 'bericht 2026.pdf', sizeBytes: 4096, mimeType: 'application/pdf', area: 'files', links: [`project:${sid(6, 1)}`] });
    expect(progress.at(-1)).toBe(100);
    const res = await c.fetch(`${s.url}/api/v1/files/${f.id}/content`);
    expect(res.headers.get('content-disposition')).toMatch(/^attachment/);
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(bytes);
    const project = await api.projects.get(sid(6, 1));
    expect(project.fileIds).toContain(f.id);
  });
  it('Grössenlimit, gefährliche Typen und Pfadnamen', async () => {
    const s = await startServer();
    const c = new Client(s.url);
    await c.login();
    const api = c.api();
    await expect(api.files.upload(new File([new Uint8Array(2 * 1024 * 1024)], 'gross.bin'), {})).rejects.toMatchObject({ code: 'validation' });
    await expect(api.files.upload(new File(['x'], 'tool.ps1'), {})).rejects.toMatchObject({ code: 'validation' });
    const f = await api.files.upload(new File(['x'], '../../etc/passwd', { type: 'text/plain' }), {});
    expect(f.name).not.toContain('/');
    expect((await s.db.query('SELECT count(*)::int AS n FROM file WHERE size_bytes > 1048576')).rows[0].n).toBe(0);
  });
  it('Dateien können nicht ohne Upload angelegt werden', async () => {
    const s = await startServer();
    const c = new Client(s.url);
    await c.login();
    await expect(c.api().files.save({ data: fx.files[0] as never })).rejects.toMatchObject({ code: 'validation' });
  });
});

describe('Einstellungen und Präferenzen (R15)', () => {
  it('Datumsformat systemweit; Präferenzen je Benutzer relational', async () => {
    const s = await startServer();
    const c = new Client(s.url);
    await c.login();
    const api = c.api();
    expect((await api.settings.update({ dateFormat: 'yyyy-MM-dd' })).dateFormat).toBe('yyyy-MM-dd');
    await expect(api.settings.update({ dateFormat: 'MM/dd/yyyy' as never })).rejects.toMatchObject({ code: 'validation' });
    const p = await api.preferences.update({ theme: 'dark', hiddenTiles: ['servers'], listColumns: { contacts: [{ key: 'name', visible: true, width: 300 }, { key: 'email', visible: false, width: 5 }] }, listView: { contacts: 'grid' } });
    expect(p).toEqual({ theme: 'dark', hiddenModules: [], hiddenTiles: ['servers'], listColumns: { contacts: [{ key: 'name', visible: true, width: 300 }, { key: 'email', visible: false, width: 30 }] }, listView: { contacts: 'grid' }, tileSizes: {}, dashboardTiles: {}, favoriteLinks: [], notify: {}, vipMails: [] });
    // Designentscheid 30.11.2026: Kanban und Zeitleiste als gespeicherte Ansicht (Migration 0009)
    expect((await api.preferences.update({ listView: { tasks: 'kanban', projects: 'timeline' } })).listView).toEqual({ tasks: 'kanban', projects: 'timeline' });
    await expect(api.preferences.update({ listView: { tasks: 'chart' as never } })).rejects.toMatchObject({ code: 'validation' });
  });
  it('Zusatzfelder (EAV) typisiert speichern und lesen', async () => {
    const s = await startServer();
    const c = new Client(s.url);
    await c.login();
    const api = c.api();
    const num = await api.customFields.save({ module: 'contacts', label: 'Mitarbeitende', type: 'number', sortOrder: 0 });
    const chk = await api.customFields.save({ module: 'contacts', label: 'Newsletter', type: 'checkbox', sortOrder: 1 });
    const contact = await api.contacts.get(sid(3, 1));
    const { id, version, ...rest } = contact;
    const saved = await api.contacts.save({ id, expectedVersion: version, data: { ...rest, customFields: [{ fieldId: num.id, value: '42' }, { fieldId: chk.id, value: 'true' }] } as never });
    expect(saved.customFields).toEqual([{ fieldId: num.id, value: '42' }, { fieldId: chk.id, value: 'true' }]);
    await expect(api.contacts.save({ id, expectedVersion: saved.version, data: { ...rest, customFields: [{ fieldId: num.id, value: 'viele' }] } as never })).rejects.toMatchObject({ code: 'validation' });
  });
});
