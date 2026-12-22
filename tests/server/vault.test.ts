import type { CredentialInput } from '@cmx/contracts';
import { sid } from '@cmx/fixtures';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Client, startServer } from './helpers';
import { loginAs, setupOidc } from './oidc-helpers';

/** Phase 5 / Entscheidungen O10, O14: Tresor und Zugangsdaten – Verschlüsselung im Ruhezustand und Datensatzrechte. */
const cred = (over: Partial<CredentialInput> = {}): CredentialInput => ({
  title: 'Root node-1',
  serverId: sid(7, 1),
  instanceId: null,
  username: 'root-benutzer',
  address: 'ssh://node-1.example.invalid',
  port: 22,
  notes: 'geheime-notiz',
  sharedWithUserIds: [],
  password: 'Sehr-Geheim-42!',
  ...over,
});

async function team() {
  const { srv, idp } = await setupOidc();
  const ada = await loginAs(srv, idp, 'ada', 'cmx_member', 'Ada');
  const ben = await loginAs(srv, idp, 'ben', 'cmx_member', 'Ben');
  const chef = await loginAs(srv, idp, 'chef', 'cmx_admin', 'Chef');
  const lea = await loginAs(srv, idp, 'lea', 'cmx_readonly', 'Lea');
  return { srv, idp, ada, ben, chef, lea };
}

const allBytes = async (dir: string): Promise<Buffer> => {
  const out: Buffer[] = [];
  for (const e of await readdir(dir, { withFileTypes: true, recursive: true })) if (e.isFile()) out.push(await readFile(join(e.parentPath, e.name)));
  return Buffer.concat(out);
};

describe('Zugangsdaten: Verschlüsselung im Ruhezustand', () => {
  it('Klartext steht nirgends in der Datenbank; API liefert Felder, Passwort nur per reveal', async () => {
    const { srv, ada } = await team();
    const c = await ada.api.credentials.save({ data: cred() });
    expect(c).toMatchObject({ username: 'root-benutzer', address: 'ssh://node-1.example.invalid', notes: 'geheime-notiz', hasPassword: true, canEdit: true, ownerUserId: ada.id });
    expect(c).not.toHaveProperty('password');
    const dump = JSON.stringify((await srv.db.query('SELECT * FROM credential')).rows) + JSON.stringify((await srv.db.query('SELECT * FROM audit_log')).rows);
    for (const secret of ['root-benutzer', 'Sehr-Geheim-42!', 'geheime-notiz', 'node-1.example.invalid']) expect(dump).not.toContain(secret);
    expect(await ada.api.credentials.reveal(c.id, 'show')).toEqual({ password: 'Sehr-Geheim-42!' });
    const log = await srv.db.query("SELECT summary FROM audit_log WHERE action = 'access' AND entity_id = $1", [c.id]);
    expect(log.rows.map((r) => r.summary)).toEqual(['Passwort von „Root node-1“ angezeigt']);
  });

  it('Passwort bleibt bei Änderung ohne neues Passwort erhalten; neues Passwort ersetzt', async () => {
    const { ada } = await team();
    const c = await ada.api.credentials.save({ data: cred() });
    const c2 = await ada.api.credentials.save({ id: c.id, expectedVersion: c.version, data: { ...cred(), title: 'Umbenannt', password: null } });
    expect((await ada.api.credentials.reveal(c2.id, 'copy')).password).toBe('Sehr-Geheim-42!');
    await ada.api.credentials.save({ id: c.id, expectedVersion: c2.version, data: { ...cred(), password: 'Neu-1' } });
    expect((await ada.api.credentials.reveal(c.id, 'show')).password).toBe('Neu-1');
  });

  it('vertauschte Chiffretexte werden erkannt (Bindung an Datensatz und Spalte)', async () => {
    const { srv, ada } = await team();
    const a = await ada.api.credentials.save({ data: cred({ title: 'A', password: 'pw-a' }) });
    const b = await ada.api.credentials.save({ data: cred({ title: 'B', password: 'pw-b' }) });
    await srv.db.query('UPDATE credential SET password_enc = (SELECT password_enc FROM credential WHERE id = $2) WHERE id = $1', [a.id, b.id]);
    await expect(ada.api.credentials.reveal(a.id, 'show')).rejects.toMatchObject({ code: 'internal' });
    await srv.db.query('UPDATE credential SET username_enc = password_enc WHERE id = $1', [b.id]);
    await expect(ada.api.credentials.get(b.id)).rejects.toMatchObject({ code: 'internal' });
  });

  it('ohne Instanzschlüssel kein Zugriff (Datenbank allein genügt nicht)', async () => {
    const { srv, ada } = await team();
    const c = await ada.api.credentials.save({ data: cred() });
    const other = await startServer({ instanceKey: Buffer.alloc(32, 1) }, srv.db);
    const cl = new Client(other.url);
    cl.jar = ada.c.jar;
    await expect(cl.api().credentials.reveal(c.id, 'show')).rejects.toMatchObject({ code: 'internal' });
    const none = await startServer({ instanceKey: null }, srv.db);
    const cn = new Client(none.url);
    cn.jar = ada.c.jar;
    await expect(cn.api().credentials.reveal(c.id, 'show')).rejects.toMatchObject({ code: 'unavailable' });
  });
});

describe('Zugangsdaten: Besitzer, Freigabe, Admin (O14)', () => {
  it('fremde Einträge sind unsichtbar: Liste, Detail, Passwort, Suche, Papierkorb', async () => {
    const { ada, ben } = await team();
    const c = await ada.api.credentials.save({ data: cred() });
    expect((await ben.api.credentials.list({ page: 1, pageSize: 50 })).items).toEqual([]);
    await expect(ben.api.credentials.get(c.id)).rejects.toMatchObject({ code: 'not_found' });
    await expect(ben.api.credentials.reveal(c.id, 'show')).rejects.toMatchObject({ code: 'not_found' });
    expect(await ben.api.search('Root node')).toEqual([]);
    await ada.api.credentials.remove(c.id);
    expect((await ben.api.trash.list()).some((t) => t.id === c.id)).toBe(false);
    await expect(ben.api.trash.purge('credential', c.id)).rejects.toMatchObject({ code: 'not_found' });
    expect((await ada.api.trash.list()).some((t) => t.id === c.id)).toBe(true);
  });

  it('Freigabe: lesen und Passwort abrufen ja (protokolliert), ändern/löschen nein', async () => {
    const { srv, ada, ben } = await team();
    const c = await ada.api.credentials.save({ data: cred({ sharedWithUserIds: [] }) });
    const shared = await ada.api.credentials.save({ id: c.id, expectedVersion: c.version, data: { ...cred(), sharedWithUserIds: [ben.id] } });
    const seen = await ben.api.credentials.get(c.id);
    expect(seen).toMatchObject({ title: 'Root node-1', username: 'root-benutzer', canEdit: false });
    expect((await ben.api.credentials.reveal(c.id, 'copy')).password).toBe('Sehr-Geheim-42!');
    expect((await srv.db.query("SELECT summary FROM audit_log WHERE action = 'access' ORDER BY id DESC LIMIT 1")).rows[0].summary).toContain('(Freigabe)');
    await expect(ben.api.credentials.save({ id: c.id, expectedVersion: shared.version, data: { ...cred(), title: 'Übernommen' } })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(ben.api.credentials.remove(c.id)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(ben.api.credentials.setArchived(c.id, true)).rejects.toMatchObject({ code: 'forbidden' });
    // Freigabe entziehen → wieder unsichtbar
    await ada.api.credentials.save({ id: c.id, expectedVersion: shared.version, data: { ...cred(), sharedWithUserIds: [] } });
    await expect(ben.api.credentials.get(c.id)).rejects.toMatchObject({ code: 'not_found' });
  });

  it('Kontakt und Zuständig (Regel 107) sind reine Zuordnung: kein Zugriff auf Eintrag oder Passwort', async () => {
    const { ada, ben } = await team();
    const c = await ada.api.credentials.save({ data: cred({ contactId: sid(3, 1), responsibleUserId: ben.id }) });
    expect(c).toMatchObject({ contactId: sid(3, 1), responsibleUserId: ben.id, ownerUserId: ada.id, sharedWithUserIds: [] });
    // Ben ist zuständig, sieht aber nichts: Liste, Detail, Passwort, Suche, Ändern
    expect((await ben.api.credentials.list({ page: 1, pageSize: 50 })).items).toEqual([]);
    await expect(ben.api.credentials.get(c.id)).rejects.toMatchObject({ code: 'not_found' });
    await expect(ben.api.credentials.reveal(c.id, 'show')).rejects.toMatchObject({ code: 'not_found' });
    await expect(ben.api.credentials.save({ id: c.id, expectedVersion: c.version, data: cred() })).rejects.toMatchObject({ code: 'not_found' });
    expect(await ben.api.search('Root node')).toEqual([]);
    // ohne Passwortfeld gespeichert (Editor-Seite): Passwort bleibt; Zuordnung lässt sich leeren
    const { password: _pw, ...rest } = cred({ contactId: null, responsibleUserId: null });
    const c2 = await ada.api.credentials.save({ id: c.id, expectedVersion: c.version, data: rest });
    expect(c2).toMatchObject({ contactId: null, responsibleUserId: null, hasPassword: true });
    expect((await ada.api.credentials.reveal(c.id, 'show')).password).toBe('Sehr-Geheim-42!');
  });

  it('SSH-Keys: Kontakt und Zuständig ändern, Fingerprint und Besitzer bleiben', async () => {
    const { srv, idp, ada, chef } = await team();
    const other = await loginAs(srv, idp, 'dora', 'cmx_admin', 'Dora');
    const body = Buffer.concat([Buffer.from([0, 0, 0, 11]), Buffer.from('ssh-ed25519'), Buffer.from([0, 0, 0, 32]), Buffer.alloc(32, 7)]).toString('base64');
    const k = await chef.api.sshKeys.save({ data: { name: 'Laptop', fileName: 'laptop.pub', publicKey: `ssh-ed25519 ${body} laptop` } });
    expect(k).toMatchObject({ contactId: null, responsibleUserId: null });
    const k2 = await other.api.sshKeys.save({ id: k.id, expectedVersion: k.version, data: { name: 'Laptop Büro', fileName: k.fileName, publicKey: k.publicKey, contactId: sid(3, 1), responsibleUserId: ada.id } });
    expect(k2).toMatchObject({ name: 'Laptop Büro', contactId: sid(3, 1), responsibleUserId: ada.id, fingerprint: k.fingerprint });
    expect((await srv.db.query('SELECT owner_user_id FROM ssh_public_key WHERE id = $1', [k.id])).rows[0].owner_user_id).toBe(chef.id);
  });

  it('Admin liest alles (protokolliert), ändert aber keine fremden Einträge', async () => {
    const { srv, ada, chef } = await team();
    const c = await ada.api.credentials.save({ data: cred() });
    expect((await chef.api.credentials.list({ page: 1, pageSize: 50 })).items.map((x) => x.id)).toContain(c.id);
    expect((await chef.api.credentials.reveal(c.id, 'show')).password).toBe('Sehr-Geheim-42!');
    const log = (await srv.db.query("SELECT summary FROM audit_log WHERE action = 'access' ORDER BY id")).rows.map((r) => r.summary);
    expect(log.some((s) => s.startsWith('Admin-Zugriff auf 1 fremde Zugangsdaten'))).toBe(true);
    expect(log.some((s) => s.includes('(Admin-Zugriff)'))).toBe(true);
    await expect(chef.api.credentials.save({ id: c.id, expectedVersion: c.version, data: cred({ title: 'X' }) })).rejects.toMatchObject({ code: 'forbidden' });
  });

  it('Nur-Lesen-Rolle hat keinen Zugriff auf Zugangsdaten; Export ist gesperrt; Freigabe nur an aktive Benutzer', async () => {
    const { srv, ada, lea } = await team();
    await expect(lea.api.credentials.list({ page: 1, pageSize: 5 })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(ada.api.portability.exportCsv('credentials')).rejects.toMatchObject({ code: 'validation' });
    await expect(ada.api.credentials.save({ data: cred({ sharedWithUserIds: ['00000000-0000-4000-8000-0000000000aa'] }) })).rejects.toMatchObject({ code: 'validation' });
    await expect(ada.api.credentials.save({ data: cred({ sharedWithUserIds: [ada.id] }) })).rejects.toMatchObject({ code: 'validation' });
    void srv;
  });
});

describe('Tresor (Notizen + Dateien)', () => {
  it('Notiz und Datei verschlüsselt gespeichert; Besitzer liest ohne Passphrase', async () => {
    const { srv, ada } = await team();
    const n = await ada.api.vault.saveNote({ data: { title: 'Lizenzschlüssel', text: 'ABCD-EFGH-GEHEIM' } });
    const bytes = new TextEncoder().encode('Inhalt-der-Tresordatei-GEHEIM');
    const f = await ada.api.vault.upload(new File([bytes], 'vertrag-geheim.pdf', { type: 'application/pdf' }));
    expect((await ada.api.vault.list()).map((x) => x.title)).toEqual(['Lizenzschlüssel', 'vertrag-geheim.pdf']);
    expect((await ada.api.vault.getNote(n.id)).text).toBe('ABCD-EFGH-GEHEIM');
    expect(new Uint8Array(await (await ada.api.vault.download(f.id)).arrayBuffer())).toEqual(bytes);
    const dump = JSON.stringify((await srv.db.query('SELECT * FROM vault_item')).rows);
    for (const secret of ['Lizenzschlüssel', 'GEHEIM', 'vertrag-geheim']) expect(dump).not.toContain(secret);
    expect((await allBytes(srv.config.storageDir)).includes(Buffer.from('GEHEIM'))).toBe(false);
  });

  it('andere Benutzer: kein Zugriff; Admin: lesen (protokolliert), nicht ändern/löschen', async () => {
    const { srv, ada, ben, chef } = await team();
    const n = await ada.api.vault.saveNote({ data: { title: 'Privat', text: 'nur-ada' } });
    expect(await ben.api.vault.list()).toEqual([]);
    await expect(ben.api.vault.list(ada.id)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(ben.api.vault.getNote(n.id)).rejects.toMatchObject({ code: 'not_found' });
    expect((await chef.api.vault.list(ada.id)).map((x) => x.title)).toEqual(['Privat']);
    expect((await chef.api.vault.getNote(n.id)).text).toBe('nur-ada');
    const log = (await srv.db.query("SELECT summary FROM audit_log WHERE entity = 'vault' AND action = 'access'")).rows.map((r) => r.summary);
    expect(log).toEqual(['Admin-Zugriff auf Tresor (Übersicht)', 'Admin-Zugriff auf Tresor (Notiz)']);
    await expect(chef.api.vault.saveNote({ id: n.id, expectedVersion: n.version, data: { title: 'X', text: 'Y' } })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(chef.api.vault.remove(n.id)).rejects.toMatchObject({ code: 'forbidden' });
  });

  it('Konflikt, manipulierte Datei, Löschen entfernt Inhalt', async () => {
    const { srv, ada } = await team();
    const n = await ada.api.vault.saveNote({ data: { title: 'A', text: '1' } });
    await ada.api.vault.saveNote({ id: n.id, expectedVersion: n.version, data: { title: 'A', text: '2' } });
    await expect(ada.api.vault.saveNote({ id: n.id, expectedVersion: n.version, data: { title: 'A', text: '3' } })).rejects.toMatchObject({ code: 'conflict' });
    const f = await ada.api.vault.upload(new File(['abc'], 'x.txt', { type: 'text/plain' }));
    const key = (await srv.db.query('SELECT storage_key FROM vault_item WHERE id = $1', [f.id])).rows[0].storage_key as string;
    const path = join(srv.config.storageDir, 'objects', key.slice(0, 2), key);
    const buf = await readFile(path);
    buf[buf.length - 1] ^= 0xff;
    await writeFile(path, buf);
    await expect(ada.api.vault.download(f.id)).rejects.toMatchObject({ code: 'internal' });
    await ada.api.vault.remove(f.id);
    await expect(readFile(path)).rejects.toThrow();
    await expect(ada.api.vault.upload(new File(['x'], 'boese.exe'))).rejects.toMatchObject({ code: 'validation' });
  });
});
