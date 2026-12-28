import { ApiError, DEFAULT_ADDRESS_BOOK_ID, emptyContactInput, writeZip, type ContactInput } from '@cmx/contracts';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { netscanHooks } from '../../apps/server/src/netscan/create';
import { versionenHooks } from '../../apps/server/src/netscan/versionen';
import { chromiumPath } from '../../apps/server/src/wordpress/visual';
import { Client, startServer } from './helpers';

/**
 * Netzwerkdokumentation aus cmx-netscan (Reiny 20.12.2026): ZIP bzw. inventur.json am Kontakt hochladen → PDF in
 * Dateien → „Netzwerkdokumentationen“, dem Kontakt zugeordnet; Fehler verständlich; Rechte.
 */
const INVENTUR = readFileSync(resolve(__dirname, '../fixtures/netscan-inventur.json'));

const org = (name: string): ContactInput => ({ ...emptyContactInput(null, 'organization', DEFAULT_ADDRESS_BOOK_ID), companyName: name, displayName: name });

async function setup(role: 'admin' | 'member' | 'readonly' = 'admin') {
  const s = await startServer({ maxUploadBytes: 60 * 1024 * 1024 });
  const admin = new Client(s.url);
  await admin.login('admin');
  const contact = await admin.api().contacts.save({ data: org('Muster AG') });
  const c = role === 'admin' ? admin : new Client(s.url);
  if (role !== 'admin') await c.login(role);
  return { s, c, api: c.api(), contact };
}

const err = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    if (e instanceof ApiError) return e;
    throw e;
  }
  throw new Error('Fehler erwartet');
};

afterEach(() => {
  netscanHooks.pdf = undefined;
  versionenHooks.lade = undefined;
});

describe('Netzwerkdokumentation aus cmx-netscan', () => {
  it('macht aus der ZIP ein PDF in Dateien → Netzwerkdokumentationen, dem Kontakt zugeordnet', async () => {
    let html = '';
    netscanHooks.pdf = async (h) => {
      html = h;
      return Buffer.from('%PDF-1.4 test');
    };
    const { s, api, contact } = await setup();
    const zip = await writeZip([
      { name: 'cmx-netscan-muster/nmap.xml', data: new TextEncoder().encode('<nmaprun/>') },
      { name: 'cmx-netscan-muster/inventur.json', data: new Uint8Array(INVENTUR) },
    ]);
    const r = await api.contacts.netscan(contact.id, new File([new Uint8Array(zip)], 'cmx-netscan-muster-2026-12-18.zip', { type: 'application/zip' }));
    expect(r).toMatchObject({ name: 'Netzwerkdokumentation Familie Muster 2026-12-18.pdf', devices: 20, findings: 13 });
    expect(html).toContain('<h1>Netzwerkplan Familie Muster</h1>');
    expect(html).toContain('CLOUD Meister OÜ');
    expect(html).toContain('Fernzugriff von aussen offen');
    const f = (await s.db.query('SELECT f.name, f.mime_type, f.area, d.name AS folder FROM file f JOIN folder d ON d.id = f.folder_id WHERE f.id = $1', [r.fileId])).rows[0];
    expect(f).toEqual({ name: r.name, mime_type: 'application/pdf', area: 'business', folder: 'Netzwerkdokumentationen' });
    expect((await s.db.query("SELECT 1 FROM file_link WHERE file_id = $1 AND entity_type = 'contact' AND entity_id = $2", [r.fileId, contact.id])).rowCount).toBe(1);
    expect(Buffer.from(await (await api.files.content(r.fileId)).arrayBuffer()).toString()).toBe('%PDF-1.4 test');
    // zweiter Scan: gleicher Ordner, keine zweite Ablage
    await api.contacts.netscan(contact.id, new File([INVENTUR], 'inventur.json', { type: 'application/json' }));
    expect((await s.db.query("SELECT count(*)::int AS n FROM folder WHERE name = 'Netzwerkdokumentationen'")).rows[0].n).toBe(1);
  });

  it('meldet falsche Dateien verständlich', async () => {
    netscanHooks.pdf = async () => Buffer.from('%PDF');
    const { api, contact } = await setup();
    expect((await err(api.contacts.netscan(contact.id, new File(['hallo'], 'x.txt')))).message).toMatch(/weder eine ZIP-Datei/);
    expect((await err(api.contacts.netscan(contact.id, new File(['{"a":1}'], 'x.json')))).message).toMatch(/kein Ergebnis von cmx-netscan/);
    const zip = await writeZip([{ name: 'readme.txt', data: new TextEncoder().encode('x') }]);
    expect((await err(api.contacts.netscan(contact.id, new File([new Uint8Array(zip)], 'x.zip')))).message).toMatch(/Keine inventur.json/);
    expect((await err(api.contacts.netscan(crypto.randomUUID(), new File([INVENTUR], 'inventur.json')))).code).toBe('not_found');
  });

  it('Seite NetScan: ein Netz gehört zu Kontakt und Netzadresse, alle Scans bleiben, nur Administration', async () => {
    netscanHooks.pdf = async () => Buffer.from('%PDF');
    const { s, api, contact } = await setup();
    const file = (x: Record<string, unknown> = {}) => new File([JSON.stringify({ ...JSON.parse(INVENTUR.toString()), ...x })], 'inventur.json', { type: 'application/json' });
    expect(await api.netscan.overview()).toEqual({ networks: [], older: [] });
    const r = await api.contacts.netscan(contact.id, file());
    await api.contacts.netscan(contact.id, file({ erstellt: '2026-12-20T09:00:00' }));
    // gleiche Netzadresse, anderer Kunde: ein anderes Netz
    const other = await api.contacts.save({ data: org('Beispiel GmbH') });
    await api.contacts.netscan(other.id, file({ erstellt: '2026-12-19T09:00:00' }));
    let o = await api.netscan.overview();
    expect(o.networks.map((n) => [n.name, n.contactId, n.cidr, n.scans.map((x) => x.scannedAt)])).toEqual([
      ['Muster AG', contact.id, '192.168.10.0/24', ['2026-12-20T09:00', '2026-12-18T14:32']],
      ['Beispiel GmbH', other.id, '192.168.10.0/24', ['2026-12-19T09:00']],
    ]);
    const first = o.networks[0]!.scans[1]!;
    expect(first).toMatchObject({ router: '192.168.10.1', devices: 20, findings: 13, reportFile: { id: r.fileId, name: r.name } });
    expect(JSON.parse(await (await api.files.content(first.dataFile!.id)).text()).netz.cidr).toBe('192.168.10.0/24');
    // gelöschter Bericht: Der Scan bleibt in der Liste
    await s.db.query('UPDATE file SET deleted_at = now() WHERE id = $1', [r.fileId]);
    o = await api.netscan.overview();
    expect(o.networks[0]!.scans[1]!.reportFile).toBeNull();
    expect((await err(api.contacts.netscan(contact.id, file({ erstellt: '2026-13-45T99:99:00' })))).message).toMatch(/Zeitpunkt des Scans/);
    const m = new Client(s.url);
    await m.login('member');
    expect((await err(m.api().netscan.overview())).code).toBe('forbidden');
  });

  it('Versionen werden mit der Lücken-Datenbank verglichen', async () => {
    let html = '';
    netscanHooks.pdf = async (h) => {
      html = h;
      return Buffer.from('%PDF');
    };
    versionenHooks.lade = async () => [
      { id: 'CVE-2017-7494', cisaExploitAdd: '2023-03-30', metrics: { cvssMetricV31: [{ cvssData: { baseScore: 9.8, attackVector: 'NETWORK' } }] }, configurations: [{ nodes: [{ cpeMatch: [{ vulnerable: true, criteria: 'cpe:2.3:a:samba:samba:*:*:*:*:*:*:*:*', versionStartIncluding: '3.5.0', versionEndExcluding: '4.4.0' }] }] }] },
    ];
    const { api, contact } = await setup();
    await api.contacts.netscan(contact.id, new File([INVENTUR], 'inventur.json', { type: 'application/json' }));
    expect(html).toContain('Samba 3.6.25: 1 bekannte Lücke, z. B. CVE-2017-7494');
  });

  it('Nur-Lesen darf keine Dokumentation erstellen', async () => {
    netscanHooks.pdf = async () => Buffer.from('%PDF');
    const { api, contact } = await setup('readonly');
    expect((await err(api.contacts.netscan(contact.id, new File([INVENTUR], 'inventur.json')))).code).toBe('forbidden');
  });

  it.skipIf(!chromiumPath())('druckt mit Chromium ein PDF im Querformat mit eingebetteten Schriften', async () => {
    const { s, api, contact } = await setup();
    const r = await api.contacts.netscan(contact.id, new File([INVENTUR], 'inventur.json'));
    const pdf = Buffer.from(await (await api.files.content(r.fileId)).arrayBuffer());
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.toString('latin1')).toMatch(/SpaceGrotesk/);
    expect(Number((await s.db.query('SELECT size_bytes FROM file WHERE id = $1', [r.fileId])).rows[0].size_bytes)).toBe(pdf.length);
    expect(pdf.toString('latin1')).toMatch(/MediaBox \[0 0 841\.\d+ 595\.\d+\]/);
  }, 120_000);
});
