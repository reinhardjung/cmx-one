import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Client, startServer } from './helpers';

/** CMX Files wie Altversion: endgültiges Löschen entfernt auch den gespeicherten Inhalt. */
describe('Dateien wie CMX One', () => {
  it('Papierkorb: endgültig löschen und leeren entfernen den Dateiinhalt vom Speicher', async () => {
    const s = await startServer();
    const c = new Client(s.url);
    await c.login();
    const api = c.api();
    const path = async (id: string) => {
      const key = (await s.db.query('SELECT storage_key FROM file WHERE id = $1', [id])).rows[0].storage_key as string;
      return join(s.config.storageDir, 'objects', key.slice(0, 2), key);
    };
    const a = await api.files.upload(new File(['eins'], 'eins.txt', { type: 'text/plain' }), {});
    const b = await api.files.upload(new File(['zwei'], 'zwei.txt', { type: 'text/plain' }), {});
    const pa = await path(a.id);
    const pb = await path(b.id);
    expect(existsSync(pa) && existsSync(pb)).toBe(true);
    await api.files.remove(a.id, a.version);
    await api.trash.purge('file', a.id);
    expect(existsSync(pa)).toBe(false);
    expect(existsSync(pb)).toBe(true);
    await api.files.remove(b.id, b.version);
    const r = await api.trash.empty();
    expect(r.purged).toBeGreaterThanOrEqual(1);
    expect(existsSync(pb)).toBe(false);
    expect((await api.trash.list()).some((t) => t.id === b.id)).toBe(false);
  });

  it('6.4 Versionen: neue Version mit If-Match, frühere herunterladen/wiederherstellen, Grenze 20, endgültig löschen entfernt alle Inhalte', async () => {
    const s = await startServer();
    const c = new Client(s.url);
    await c.login();
    const api = c.api();
    const keyPath = (key: string) => join(s.config.storageDir, 'objects', key.slice(0, 2), key);
    const f1 = await api.files.upload(new File(['Fassung eins'], 'Angebot.docx', { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }), { area: 'office' });
    expect(f1.revision).toBe(1);
    const f2 = await api.files.replaceContent(f1.id, new File(['Fassung zwei, länger'], 'egal.docx'), f1.version);
    expect(f2).toMatchObject({ id: f1.id, name: 'Angebot.docx', area: 'office', revision: 2, sizeBytes: new TextEncoder().encode('Fassung zwei, länger').length });
    expect(f2.mimeType).toBe('application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    expect(await (await api.files.content(f1.id)).text()).toBe('Fassung zwei, länger');
    // veraltete Version → Konflikt, Inhalt unverändert, kein verwaister Inhalt
    const before = (await s.db.query('SELECT count(*)::int AS n FROM file_revision')).rows[0].n;
    await expect(api.files.replaceContent(f1.id, new File(['x'], 'x.docx'), f1.version)).rejects.toMatchObject({ code: 'conflict' });
    expect((await s.db.query('SELECT count(*)::int AS n FROM file_revision')).rows[0].n).toBe(before);
    // gleicher Inhalt → keine neue Version
    const same = await api.files.replaceContent(f1.id, new File(['Fassung zwei, länger'], 'x.docx'), f2.version);
    expect(same.revision).toBe(2);
    const revs = await api.files.revisions(f1.id);
    expect(revs.map((r) => [r.revision, r.current])).toEqual([
      [2, true],
      [1, false],
    ]);
    expect(await (await api.files.revisionContent(f1.id, 1)).text()).toBe('Fassung eins');
    const raw = await c.fetch(`${s.url}/api/v1/files/${f1.id}/revisions/1/content`);
    expect(raw.headers.get('content-disposition')).toContain(encodeURIComponent('Angebot (Version 1).docx'));
    // Wiederherstellen = neue Version 3 mit Inhalt von 1; Version 1 bleibt
    const f3 = await api.files.restoreRevision(f1.id, 1, same.version);
    expect(f3.revision).toBe(3);
    expect(await (await api.files.content(f1.id)).text()).toBe('Fassung eins');
    expect((await api.files.revisions(f1.id)).map((r) => r.revision)).toEqual([3, 2, 1]);
    const hist = await api.audit('file', f1.id);
    expect(hist.map((h) => h.summary)).toEqual(expect.arrayContaining(['Neue Version 2 hochgeladen', 'Version 1 wiederhergestellt (neue Version 3)']));
    // ohne If-Match abgelehnt; Leserolle darf keine Version hochladen
    const noMatch = await c.fetch(`${s.url}/api/v1/files/${f1.id}/content`, { method: 'PUT', headers: { 'X-CSRF-Token': c.csrf(), 'Content-Type': 'text/plain' }, body: 'y' });
    expect(noMatch.status).toBe(422);
    const ro = new Client(s.url);
    await ro.login('readonly');
    await expect(ro.api().files.replaceContent(f1.id, new File(['z'], 'z.docx'), f3.version)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(ro.api().files.restoreRevision(f1.id, 2, f3.version)).rejects.toMatchObject({ code: 'forbidden' });
    expect((await ro.api().files.revisions(f1.id)).length).toBe(3);
    await c.login(); // Testanmeldung setzt die Rolle des gemeinsamen Testbenutzers
    // Grenze: höchstens 20 frühere Versionen, älteste Inhalte werden entfernt
    let cur = f3;
    const firstKey = (await s.db.query('SELECT storage_key FROM file_revision WHERE file_id = $1 AND revision = 1', [f1.id])).rows[0].storage_key as string;
    for (let i = 0; i < 20; i++) cur = await api.files.replaceContent(f1.id, new File([`Runde ${i}`], 'r.docx'), cur.version);
    const kept = (await s.db.query('SELECT revision FROM file_revision WHERE file_id = $1 ORDER BY revision', [f1.id])).rows.map((x) => x.revision);
    expect(kept).toHaveLength(20);
    expect(kept[0]).toBe(3);
    expect(existsSync(keyPath(firstKey))).toBe(false);
    // endgültig löschen entfernt aktuellen und alle früheren Inhalte
    const keys = [(await s.db.query('SELECT storage_key FROM file WHERE id = $1', [f1.id])).rows[0].storage_key, ...(await s.db.query('SELECT storage_key FROM file_revision WHERE file_id = $1', [f1.id])).rows.map((x) => x.storage_key)] as string[];
    expect(keys.every((k) => existsSync(keyPath(k)))).toBe(true);
    await api.files.remove(f1.id, cur.version);
    await api.trash.purge('file', f1.id);
    expect(keys.some((k) => existsSync(keyPath(k)))).toBe(false);
  });

  it('6.4 Video-Player: Videos inline mit Range (206/416), Vorschauadresse; andere Dateien als Download', async () => {
    const s = await startServer();
    const c = new Client(s.url);
    await c.login();
    const api = c.api();
    const bytes = new Uint8Array(1000).map((_, i) => i % 251);
    const v = await api.files.upload(new File([bytes], 'Rundgang.mp4', { type: 'video/mp4' }), {});
    expect(v.area).toBe('videos');
    expect(v.previewUrl).toBe(`/api/v1/files/${v.id}/content`);
    const full = await c.fetch(`${s.url}/api/v1/files/${v.id}/content`);
    expect(full.status).toBe(200);
    expect(full.headers.get('content-type')).toBe('video/mp4');
    expect(full.headers.get('accept-ranges')).toBe('bytes');
    expect(full.headers.get('content-disposition')).toMatch(/^inline/);
    expect(full.headers.get('content-security-policy')).toContain('sandbox');
    const part = await c.fetch(`${s.url}/api/v1/files/${v.id}/content`, { headers: { Range: 'bytes=100-199' } });
    expect(part.status).toBe(206);
    expect(part.headers.get('content-range')).toBe('bytes 100-199/1000');
    expect(Array.from(new Uint8Array(await part.arrayBuffer()))).toEqual(Array.from(bytes.slice(100, 200)));
    const tail = await c.fetch(`${s.url}/api/v1/files/${v.id}/content`, { headers: { Range: 'bytes=-10' } });
    expect(tail.headers.get('content-range')).toBe('bytes 990-999/1000');
    const bad = await c.fetch(`${s.url}/api/v1/files/${v.id}/content`, { headers: { Range: 'bytes=5000-' } });
    expect(bad.status).toBe(416);
    const dl = await c.fetch(`${s.url}/api/v1/files/${v.id}/content?download=1`);
    expect(dl.headers.get('content-disposition')).toMatch(/^attachment/);
    const h = await api.files.upload(new File(['<script>alert(1)</script>'], 'x.html', { type: 'text/html' }), {});
    expect(h.previewUrl).toBeNull();
    const hr = await c.fetch(`${s.url}/api/v1/files/${h.id}/content`);
    expect(hr.headers.get('content-type')).toBe('application/octet-stream');
    expect(hr.headers.get('content-disposition')).toMatch(/^attachment/);
  });
});
