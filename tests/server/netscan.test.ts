import { ApiError, DEFAULT_ADDRESS_BOOK_ID, emptyContactInput, writeZip, type ContactInput } from '@cmx/contracts';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { netscanHooks } from '../../apps/server/src/netscan/create';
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
    const f = (await s.db.query('SELECT f.name, f.mime_type, d.name AS folder FROM file f JOIN folder d ON d.id = f.folder_id WHERE f.id = $1', [r.fileId])).rows[0];
    expect(f).toEqual({ name: r.name, mime_type: 'application/pdf', folder: 'Netzwerkdokumentationen' });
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

  it('Seite NetScan: Bericht ohne Kontakt, Liste mit allen Berichten, nur Administration', async () => {
    netscanHooks.pdf = async () => Buffer.from('%PDF');
    const { s, api, contact } = await setup();
    expect(await api.netscan.reports()).toEqual([]);
    const r = await api.netscan.create(new File([INVENTUR], 'inventur.json', { type: 'application/json' }));
    expect((await s.db.query('SELECT 1 FROM file_link WHERE file_id = $1', [r.fileId])).rowCount).toBe(0);
    const c = await api.contacts.netscan(contact.id, new File([INVENTUR], 'inventur.json'));
    expect((await api.netscan.reports()).map((x) => x.id)).toEqual([c.fileId, r.fileId]);
    await s.db.query('UPDATE file SET deleted_at = now() WHERE id = $1', [c.fileId]);
    expect((await api.netscan.reports()).map((x) => x.name)).toEqual([r.name]);
    expect((await err(api.netscan.create(new File(['hallo'], 'x.txt')))).message).toMatch(/weder eine ZIP-Datei/);
    const m = new Client(s.url);
    await m.login('member');
    expect((await err(m.api().netscan.reports())).code).toBe('forbidden');
    expect((await err(m.api().netscan.create(new File([INVENTUR], 'inventur.json')))).code).toBe('forbidden');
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
