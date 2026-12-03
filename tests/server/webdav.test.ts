import { afterEach, describe, expect, it } from 'vitest';
import { resetDavFailures } from '../../apps/server/src/dav/app-passwords';
import { Client, startServer } from './helpers';

/** 6.4 WebDAV-Zugang wie Altversion (sabre/dav, Anwendungspasswörter, Sperren) – eigener Server ohne Zusatzbibliothek. */
afterEach(() => resetDavFailures());

async function setup() {
  const s = await startServer();
  const c = new Client(s.url);
  await c.login();
  const api = c.api();
  const { password, username } = await api.appPasswords.create('Test-Mac');
  const auth = `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`;
  const dav = (method: string, path: string, init: { body?: string | Uint8Array<ArrayBuffer>; headers?: Record<string, string> } = {}) =>
    fetch(`${s.url}${path}`, { method, headers: { Authorization: auth, ...(init.headers ?? {}) }, body: init.body });
  const names = async (path: string) => {
    const r = await dav('PROPFIND', path, { headers: { Depth: '1' } });
    expect(r.status).toBe(207);
    const xml = await r.text();
    return [...xml.matchAll(/<d:href>([^<]*)<\/d:href>/g)].map((m) => decodeURIComponent(m[1]!)).slice(1);
  };
  return { s, c, api, dav, names, username, password, auth };
}

describe('6.4 WebDAV', () => {
  it('Anwendungspasswörter: nur einmal sichtbar, Anmeldung nur damit, Widerruf wirkt sofort, Fehlversuche begrenzt', async () => {
    const { s, c, api, dav, username, auth } = await setup();
    const list = await api.appPasswords.list();
    expect(list).toHaveLength(1);
    expect(JSON.stringify(list)).not.toMatch(/password|token/i);
    expect(await api.appPasswords.create('  ').catch((e) => e.code)).toBe('validation');
    // ohne Anmeldung, mit Sitzungs-Cookie oder falschem Passwort: 401 mit Basic-Aufforderung
    const anon = await fetch(`${s.url}/dav/`, { method: 'PROPFIND', headers: { Depth: '0' } });
    expect(anon.status).toBe(401);
    expect(anon.headers.get('www-authenticate')).toMatch(/^Basic realm=/);
    const cookie = await c.fetch(`${s.url}/dav/`, { method: 'PROPFIND', headers: { Depth: '0' } });
    expect(cookie.status).toBe(401);
    expect((await dav('PROPFIND', '/dav/', { headers: { Depth: '0' } })).status).toBe(207);
    // OPTIONS ohne Anmeldung meldet Klasse 1 und 2
    const opt = await fetch(`${s.url}/dav/`, { method: 'OPTIONS' });
    expect(opt.headers.get('dav')).toBe('1, 2');
    // Widerruf
    await api.appPasswords.revoke(list[0]!.id);
    expect((await fetch(`${s.url}/dav/`, { method: 'PROPFIND', headers: { Authorization: auth, Depth: '0' } })).status).toBe(401);
    expect((await api.appPasswords.list())[0]?.lastUsedAt ?? null).toBeNull();
    // Fehlversuche: nach 10 in 15 Minuten 429
    const bad = `Basic ${Buffer.from(`${username}:falsch-falsch`).toString('base64')}`;
    // bisher 1 Fehlversuch (widerrufenes Passwort); 9 weitere erreichen die Grenze
    for (let i = 0; i < 9; i++) await fetch(`${s.url}/dav/`, { method: 'PROPFIND', headers: { Authorization: bad, Depth: '0' } });
    const blocked = await fetch(`${s.url}/dav/`, { method: 'PROPFIND', headers: { Authorization: bad, Depth: '0' } });
    expect(blocked.status).toBe(429);
    expect((await api.audit('app_password', list[0]!.id)).map((a) => a.summary)).toEqual(expect.arrayContaining(['Anwendungspasswort „Test-Mac“ erstellt', 'Anwendungspasswort „Test-Mac“ widerrufen']));
  });

  it('Ablagen als Ordner, MKCOL, PUT, GET mit Range, Versionen beim Überschreiben, Papierkorb', async () => {
    const { api, dav, names } = await setup();
    const root = await names('/dav/');
    expect(root).toEqual(['/dav/Dateien/', '/dav/Bilder/', '/dav/Videos/', '/dav/Projekte/', '/dav/Support/', '/dav/E-Mails/', '/dav/Business/', '/dav/Office/', '/dav/DMS/']);
    expect((await dav('PROPFIND', '/dav/', { headers: { Depth: 'infinity' } })).status).toBe(403);
    expect((await dav('MKCOL', '/dav/Office/Verträge')).status).toBe(201);
    expect((await dav('MKCOL', '/dav/Office/Verträge')).status).toBe(405);
    expect((await dav('MKCOL', '/dav/Office/Fehlt/Unterordner')).status).toBe(409);
    const put = await dav('PUT', '/dav/Office/Verträge/Miete%202026.docx', { body: 'Fassung eins' });
    expect(put.status).toBe(201);
    const f = (await api.files.list({ page: 1, pageSize: 50, search: 'Miete 2026' })).items[0]!;
    expect(f).toMatchObject({ name: 'Miete 2026.docx', area: 'office', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', revision: 1 });
    expect(f.folderId).not.toBeNull();
    expect(await names('/dav/Office/Verträge/')).toEqual(['/dav/Office/Verträge/Miete 2026.docx']);
    const get = await dav('GET', '/dav/Office/Verträge/Miete%202026.docx', { headers: { Range: 'bytes=0-6' } });
    expect(get.status).toBe(206);
    expect(await get.text()).toBe('Fassung');
    expect(get.headers.get('etag')).toBe(`"${f.id}-1"`);
    // Überschreiben = neue Version; If-Match mit veraltetem ETag → 412
    expect((await dav('PUT', '/dav/Office/Verträge/Miete%202026.docx', { body: 'Fassung zwei' })).status).toBe(204);
    expect((await dav('PUT', '/dav/Office/Verträge/Miete%202026.docx', { body: 'x', headers: { 'If-Match': `"${f.id}-1"` } })).status).toBe(412);
    expect((await api.files.get(f.id)).revision).toBe(2);
    expect(await (await api.files.revisionContent(f.id, 1)).text()).toBe('Fassung eins');
    // PROPFIND einer Datei
    const pf = await (await dav('PROPFIND', '/dav/Office/Verträge/Miete%202026.docx', { headers: { Depth: '0' }, body: '<?xml version="1.0"?><d:propfind xmlns:d="DAV:" xmlns:a="http://apple.com/ns"><d:prop><d:getcontentlength/><d:getetag/><a:quota/></d:prop></d:propfind>' })).text();
    expect(pf).toContain('<d:getcontentlength>12</d:getcontentlength>');
    expect(pf).toContain(`<d:getetag>"${f.id}-2"</d:getetag>`);
    expect(pf).toMatch(/<x:quota xmlns:x="http:\/\/apple.com\/ns"\/>.*404 Not Found/);
    // Löschen = Papierkorb; Ordner rekursiv
    expect((await dav('PUT', '/dav/Office/Verträge/Notiz.txt', { body: 'n' })).status).toBe(201);
    expect((await dav('DELETE', '/dav/Office/Verträge/Notiz.txt')).status).toBe(204);
    expect((await api.trash.list()).some((t) => t.title === 'Notiz.txt')).toBe(true);
    expect((await dav('DELETE', '/dav/Office/Verträge')).status).toBe(204);
    expect((await api.trash.list()).some((t) => t.id === f.id)).toBe(true);
    expect((await api.folders.list('office')).some((x) => x.name === 'Verträge')).toBe(false);
    // Browser-Ansicht
    const html = await dav('GET', '/dav/Office/');
    expect(html.headers.get('content-type')).toContain('text/html');
    expect(html.headers.get('content-security-policy')).toContain("default-src 'none'");
  });

  it('Speichern wie Office/Finder: Zwischendatei, Umbenennen, Verschieben auf vorhandene Datei behält ID, Verknüpfungen und Versionen', async () => {
    const { api, dav, names } = await setup();
    const orig = await api.files.upload(new File(['Original'], 'Bericht.docx'), { area: 'files', links: [] });
    // Office: temporäre Datei schreiben, dann auf das Original verschieben
    expect((await dav('PUT', '/dav/Dateien/~WRD0001.tmp', { body: 'Bearbeitet' })).status).toBe(201);
    const tmpId = (await api.files.list({ page: 1, pageSize: 50, search: '~WRD0001' })).items[0]!.id;
    const mv = await dav('MOVE', '/dav/Dateien/~WRD0001.tmp', { headers: { Destination: '/dav/Dateien/Bericht.docx', Overwrite: 'T' } });
    expect(mv.status).toBe(204);
    const now = await api.files.get(orig.id);
    expect(now).toMatchObject({ id: orig.id, name: 'Bericht.docx', revision: 2 });
    expect(await (await api.files.content(orig.id)).text()).toBe('Bearbeitet');
    expect(await (await api.files.revisionContent(orig.id, 1)).text()).toBe('Original');
    expect(await api.files.get(tmpId).catch((e) => e.code)).toBe('not_found');
    expect((await api.trash.list()).some((t) => t.id === tmpId)).toBe(false);
    // Overwrite: F → 412; Umbenennen und Verschieben in andere Ablage
    expect((await dav('PUT', '/dav/Dateien/zweite.txt', { body: 'z' })).status).toBe(201);
    expect((await dav('MOVE', '/dav/Dateien/zweite.txt', { headers: { Destination: '/dav/Dateien/Bericht.docx', Overwrite: 'F' } })).status).toBe(412);
    expect((await dav('MOVE', '/dav/Dateien/zweite.txt', { headers: { Destination: 'http://irgendwo/dav/DMS/Zweite.txt' } })).status).toBe(201);
    expect(await names('/dav/DMS/')).toContain('/dav/DMS/Zweite.txt');
    // nur Gross-/Kleinschreibung
    expect((await dav('MOVE', '/dav/DMS/Zweite.txt', { headers: { Destination: '/dav/DMS/ZWEITE.txt' } })).status).toBe(201);
    expect(await names('/dav/DMS/')).toContain('/dav/DMS/ZWEITE.txt');
    // Kopieren
    expect((await dav('COPY', '/dav/DMS/ZWEITE.txt', { headers: { Destination: '/dav/Dateien/Kopie.txt' } })).status).toBe(201);
    expect((await dav('MKCOL', '/dav/Dateien/A')).status).toBe(201);
    expect((await dav('PUT', '/dav/Dateien/A/eins.txt', { body: '1' })).status).toBe(201);
    expect((await dav('COPY', '/dav/Dateien/A', { headers: { Destination: '/dav/Projekte/B' } })).status).toBe(201);
    expect(await names('/dav/Projekte/B/')).toEqual(['/dav/Projekte/B/eins.txt']);
    expect((await dav('MOVE', '/dav/Dateien/A', { headers: { Destination: '/dav/Dateien/A/innen' } })).status).toBe(403);
    expect((await dav('MOVE', '/dav/Dateien/A', { headers: { Destination: '/dav/Business/A2' } })).status).toBe(201);
    expect((await api.folders.list('business')).map((x) => x.name)).toContain('A2');
    expect((await api.files.list({ page: 1, pageSize: 50, search: 'eins.txt', filters: { area: 'business' } })).items).toHaveLength(1);
  });

  it('Sperren (Klasse 2): LOCK auf neue Adresse legt leere Datei an, Schreiben nur mit Token, Oberfläche erhält 423-Hinweis', async () => {
    const { api, dav } = await setup();
    const lockBody = '<?xml version="1.0"?><d:lockinfo xmlns:d="DAV:"><d:lockscope><d:exclusive/></d:lockscope><d:locktype><d:write/></d:locktype><d:owner><d:href>Finder</d:href></d:owner></d:lockinfo>';
    const lock = await dav('LOCK', '/dav/Dateien/Neu.pages', { body: lockBody, headers: { Timeout: 'Second-600', Depth: '0' } });
    expect(lock.status).toBe(201);
    const token = /opaquelocktoken:([0-9a-f-]{36})/.exec(lock.headers.get('lock-token') ?? '')![1]!;
    expect(await lock.text()).toContain('<d:href>Finder</d:href>');
    const f = (await api.files.list({ page: 1, pageSize: 50, search: 'Neu.pages' })).items[0]!;
    expect(f.sizeBytes).toBe(0);
    expect((await dav('LOCK', '/dav/Dateien/Neu.pages', { body: lockBody })).status).toBe(423);
    expect((await dav('PUT', '/dav/Dateien/Neu.pages', { body: 'Inhalt' })).status).toBe(423);
    expect((await dav('DELETE', '/dav/Dateien/Neu.pages')).status).toBe(423);
    expect((await dav('PUT', '/dav/Dateien/Neu.pages', { body: 'Inhalt', headers: { If: `(<opaquelocktoken:${token}>)` } })).status).toBe(204);
    // leere erste Fassung wird ersetzt, nicht versioniert
    expect(await api.files.get(f.id)).toMatchObject({ revision: 1, sizeBytes: 6 });
    // Oberfläche: neue Version während der Sperre → Hinweis
    const cur = await api.files.get(f.id);
    await expect(api.files.replaceContent(f.id, new File(['web'], 'x.pages'), cur.version)).rejects.toMatchObject({ code: 'conflict', message: expect.stringContaining('WebDAV-Client gesperrt') });
    // Verlängern und lösen
    expect((await dav('LOCK', '/dav/Dateien/Neu.pages', { headers: { If: `(<opaquelocktoken:${token}>)`, Timeout: 'Second-60' } })).status).toBe(200);
    expect((await dav('UNLOCK', '/dav/Dateien/Neu.pages', { headers: { 'Lock-Token': `<opaquelocktoken:${token}>` } })).status).toBe(204);
    expect((await api.files.replaceContent(f.id, new File(['web'], 'x.pages'), cur.version)).revision).toBe(2);
    // Ordnersperre mit Tiefe unendlich schützt Inhalte
    expect((await dav('MKCOL', '/dav/Dateien/Gesperrt')).status).toBe(201);
    const fl = await dav('LOCK', '/dav/Dateien/Gesperrt', { body: lockBody, headers: { Depth: 'infinity' } });
    expect(fl.status).toBe(200);
    expect((await dav('PUT', '/dav/Dateien/Gesperrt/x.txt', { body: 'x' })).status).toBe(423);
  });

  it('Punktdateien getrennt je Benutzer, doppelte Namen eindeutig, gesperrte Typen und Pfade, Leserolle nur lesend', async () => {
    const { s, api, dav, names } = await setup();
    expect((await dav('PUT', '/dav/Dateien/.DS_Store', { body: new Uint8Array([0, 0, 0, 1]) })).status).toBe(201);
    expect((await dav('PUT', '/dav/Dateien/._Bericht.docx', { body: 'apple' })).status).toBe(201);
    expect(await (await dav('GET', '/dav/Dateien/._Bericht.docx')).text()).toBe('apple');
    expect((await api.files.list({ page: 1, pageSize: 100 })).items.some((f) => f.name.startsWith('.') || f.name.includes('DS_Store'))).toBe(false);
    expect(await names('/dav/Dateien/')).toEqual(expect.arrayContaining(['/dav/Dateien/.DS_Store', '/dav/Dateien/._Bericht.docx']));
    expect((await dav('DELETE', '/dav/Dateien/.DS_Store')).status).toBe(204);
    // doppelte Namen
    const a = await api.files.upload(new File(['a'], 'Plan.pdf', { type: 'application/pdf' }), { area: 'dms' });
    const b = await api.files.upload(new File(['bb'], 'Plan.pdf', { type: 'application/pdf' }), { area: 'dms' });
    const listed = await names('/dav/DMS/');
    expect(listed).toContain('/dav/DMS/Plan.pdf');
    const other = listed.find((n) => /Plan \([0-9a-f]{8}\)\.pdf$/.test(n))!;
    expect(other).toBeDefined();
    const otherId = [a.id, b.id].find((id) => other.includes(id.slice(0, 8)))!;
    expect(await (await dav('GET', encodeURI(other))).text()).toBe(otherId === a.id ? 'a' : 'bb');
    // gesperrte Dateitypen, ungültige Pfade, oberste Ebene
    expect((await dav('PUT', '/dav/Dateien/boese.exe', { body: 'MZ' })).status).toBe(403);
    expect((await dav('PUT', '/dav/Dateien/a%2Fb.txt', { body: 'x' })).status).toBe(400);
    expect((await dav('PUT', '/dav/x.txt', { body: 'x' })).status).toBe(403);
    expect((await dav('PROPFIND', '/dav/Unbekannt/', { headers: { Depth: '0' } })).status).toBe(404);
    // Leserolle
    const ro = new Client(s.url);
    await ro.login('readonly');
    const r = await ro.api().appPasswords.create('Nur lesen');
    const roAuth = `Basic ${Buffer.from(`${r.username}:${r.password}`).toString('base64')}`;
    expect((await fetch(`${s.url}/dav/DMS/`, { method: 'PROPFIND', headers: { Authorization: roAuth, Depth: '1' } })).status).toBe(207);
    expect((await fetch(`${s.url}/dav/DMS/neu.txt`, { method: 'PUT', headers: { Authorization: roAuth }, body: 'x' })).status).toBe(403);
    expect((await fetch(`${s.url}/dav/DMS/Plan.pdf`, { method: 'DELETE', headers: { Authorization: roAuth } })).status).toBe(403);
  });
});
