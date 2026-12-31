import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { handbookDir, syncSystemDocuments, SYSTEM_DOCS, SYSTEM_FOLDER } from '../../apps/server/src/pdf/system-docs';
import type { Db } from '../../apps/server/src/db/pool';
import { startServer } from './helpers';

const all = (state: string) => Object.fromEntries(SYSTEM_DOCS.map((d) => [d.key, state]));
const MIGRATION = readFileSync(new URL('../../apps/server/migrations/0192_handbooks_folder.sql', import.meta.url), 'utf8');

async function addFolder(db: Db, name: string, area: string, parent: string | null = null, by: string | null = null) {
  const id = randomUUID();
  await db.query('INSERT INTO folder (id, name, parent_id, area, created_by) VALUES ($1, $2, $3, $4, $5)', [id, name, parent, area, by]);
  return id;
}
async function addFile(db: Db, name: string, folder: string, trashed = false) {
  const id = randomUUID();
  await db.query("INSERT INTO file (id, name, mime_type, size_bytes, sha256, storage_key, area, folder_id, deleted_at) VALUES ($1, $2, 'application/pdf', 1, '\\x00', $3, 'files', $4, $5)", [id, name, randomUUID(), folder, trashed ? new Date() : null]);
  return id;
}
const fileOf = async (db: Db, id: string) => (await db.query('SELECT f.area, f.folder_id, d.name AS folder, d.area AS folder_area FROM file f LEFT JOIN folder d ON d.id = f.folder_id WHERE f.id = $1', [id])).rows[0];
const roots = async (db: Db, name: string) => (await db.query('SELECT id, area, auto_key FROM folder WHERE name = $1 AND parent_id IS NULL', [name])).rows;
/** Stand vor dem Update: Alarmregeln-PDF im Ordner „CMX One“ unter Dateien */
async function oldState(db: Db, by: string | null = null) {
  const folder = await addFolder(db, 'CMX One', 'files', null, by);
  const doc = await addFile(db, 'Alarmregeln CMX One.pdf', folder);
  await db.query("INSERT INTO system_document (key, file_id, content_hash) VALUES ('alert-rules', $1, '\\x00')", [doc]);
  return { folder, doc };
}

/** Systemdokumente: Handbücher unter Dateien → Support → „Handbücher“ (Regel 180), neue Version bei neuem Inhalt */
describe('Systemdokumente', () => {
  it('legt die Handbücher an, lässt sie unverändert und versioniert bei neuem Inhalt', async () => {
    const s = await startServer();
    expect(await syncSystemDocuments(s.db, s.config)).toEqual(all('created'));
    const f = (await s.db.query("SELECT f.*, d.name AS folder FROM file f JOIN folder d ON d.id = f.folder_id WHERE f.name = 'Alarmregeln CMX One.pdf'")).rows;
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ area: 'support', folder: SYSTEM_FOLDER, mime_type: 'application/pdf', revision: 1, created_by: null });
    expect((await s.db.query('SELECT count(*)::int AS n FROM file WHERE folder_id = $1', [f[0].folder_id])).rows[0].n).toBe(SYSTEM_DOCS.length);
    expect(await syncSystemDocuments(s.db, s.config)).toEqual(all('unchanged'));
    // neuer Inhalt (andere Prüfsumme gespeichert) → neue Version derselben Datei
    for (const key of ['alert-rules', 'installation']) await s.db.query("UPDATE system_document SET content_hash = '\\x00'::bytea WHERE key = $1", [key]);
    expect(await syncSystemDocuments(s.db, s.config)).toEqual({ ...all('unchanged'), 'alert-rules': 'updated', installation: 'updated' });
    const after = (await s.db.query('SELECT revision FROM file WHERE id = $1', [f[0].id])).rows[0];
    expect(after.revision).toBe(2);
    expect((await s.db.query('SELECT count(*)::int AS n FROM file_revision WHERE file_id = $1', [f[0].id])).rows[0].n).toBe(1);
    // gelöscht bleibt gelöscht (Regel 143), auch bei neuem Inhalt; aus dem Papierkorb geholt, wird es wieder gepflegt
    await s.db.query('UPDATE file SET deleted_at = now() WHERE id = $1', [f[0].id]);
    await s.db.query("UPDATE system_document SET content_hash = '\\x00'::bytea WHERE key = 'alert-rules'");
    expect(await syncSystemDocuments(s.db, s.config)).toEqual({ ...all('unchanged'), 'alert-rules': 'deleted' });
    await s.db.query('UPDATE file SET deleted_at = NULL WHERE id = $1', [f[0].id]);
    expect(await syncSystemDocuments(s.db, s.config)).toEqual({ ...all('unchanged'), 'alert-rules': 'updated' });
    await s.db.query('DELETE FROM file WHERE id = $1', [f[0].id]);
    expect(await syncSystemDocuments(s.db, s.config)).toEqual({ ...all('unchanged'), 'alert-rules': 'deleted' });
    expect(await roots(s.db, SYSTEM_FOLDER)).toHaveLength(1);
  });

  it('alle gelöscht samt Ordner: nichts kommt zurück', async () => {
    const s = await startServer();
    await syncSystemDocuments(s.db, s.config);
    await s.db.query('DELETE FROM file WHERE id IN (SELECT file_id FROM system_document)');
    await s.db.query("DELETE FROM folder WHERE auto_key = 'handbooks'");
    expect(await syncSystemDocuments(s.db, s.config)).toEqual(all('deleted'));
    expect(await roots(s.db, SYSTEM_FOLDER)).toHaveLength(0);
  });

  it('umbenannter Ordner bleibt der Ordner der Handbücher', async () => {
    const s = await startServer();
    await syncSystemDocuments(s.db, s.config);
    await s.db.query("UPDATE folder SET name = 'Anleitungen' WHERE auto_key = 'handbooks'");
    await s.db.query("DELETE FROM system_document WHERE key = 'installation'"); // wie ein neu dazugekommenes Handbuch
    expect(await syncSystemDocuments(s.db, s.config)).toEqual({ ...all('unchanged'), installation: 'created' });
    expect(await roots(s.db, SYSTEM_FOLDER)).toHaveLength(0);
  });

  it('jedes PDF in docs/handbuecher ist eingetragen', () => {
    expect(readdirSync(handbookDir()).filter((f) => f.endsWith('.pdf'))).toHaveLength(SYSTEM_DOCS.length - 1);
  });
});

describe('Update: Ordner „CMX One“ → Support, „Handbücher“ (Migration 0192)', () => {
  it('benennt denselben Ordner um, samt eigenen Dateien und Unterordnern, ohne Kopie', async () => {
    const s = await startServer();
    const { folder, doc } = await oldState(s.db);
    const own = await addFile(s.db, 'Eigene Notiz.pdf', folder);
    const sub = await addFolder(s.db, 'Archiv', 'files', folder);
    const deep = await addFile(s.db, 'Alt.pdf', sub, true);
    await s.db.query(MIGRATION);
    for (const id of [doc, own]) expect(await fileOf(s.db, id)).toEqual({ area: 'support', folder_id: folder, folder: 'Handbücher', folder_area: 'support' });
    expect(await fileOf(s.db, deep)).toEqual({ area: 'support', folder_id: sub, folder: 'Archiv', folder_area: 'support' });
    expect(await syncSystemDocuments(s.db, s.config)).toEqual({ ...all('created'), 'alert-rules': 'updated' });
    expect(await roots(s.db, 'Handbücher')).toEqual([{ id: folder, area: 'support', auto_key: 'handbooks' }]);
    expect(await roots(s.db, 'CMX One')).toHaveLength(0);
    expect((await s.db.query("SELECT count(*)::int AS n FROM file WHERE name = 'Alarmregeln CMX One.pdf'")).rows[0].n).toBe(1);
  });

  it('legt in einen vorhandenen Ordner „Handbücher“ zusammen, gleichnamige Unterordner bleiben getrennt', async () => {
    const s = await startServer();
    const dst = await addFolder(s.db, 'handbücher', 'support');
    await addFolder(s.db, 'Archiv', 'support', dst);
    const { folder, doc } = await oldState(s.db);
    const sub = await addFolder(s.db, 'Archiv', 'files', folder);
    const deep = await addFile(s.db, 'Alt.pdf', sub);
    await s.db.query(MIGRATION);
    expect(await fileOf(s.db, doc)).toMatchObject({ area: 'support', folder_id: dst });
    expect(await fileOf(s.db, deep)).toEqual({ area: 'support', folder_id: sub, folder: 'Archiv (2)', folder_area: 'support' });
    expect(await roots(s.db, 'CMX One')).toHaveLength(0);
    await syncSystemDocuments(s.db, s.config);
    expect(await roots(s.db, 'Handbücher')).toHaveLength(0); // kein zweiter Ordner
  });

  it('lässt einen von Hand angelegten Ordner „CMX One“ stehen und zieht nur das Systemdokument um', async () => {
    const s = await startServer();
    const user = (await s.db.query('SELECT id FROM app_user LIMIT 1')).rows[0].id;
    const { folder, doc } = await oldState(s.db, user);
    const own = await addFile(s.db, 'Eigene Notiz.pdf', folder);
    await s.db.query(MIGRATION);
    expect(await fileOf(s.db, doc)).toMatchObject({ area: 'support', folder: 'Handbücher' });
    expect(await fileOf(s.db, own)).toMatchObject({ area: 'files', folder_id: folder, folder: 'CMX One' });
  });

  it('ohne alten Ordner geschieht nichts', async () => {
    const s = await startServer();
    await s.db.query(MIGRATION);
    expect(await roots(s.db, 'Handbücher')).toHaveLength(0);
  });
});
