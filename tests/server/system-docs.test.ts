import { describe, expect, it } from 'vitest';
import { syncSystemDocuments, SYSTEM_FOLDER } from '../../apps/server/src/pdf/system-docs';
import { startServer } from './helpers';

/** Systemdokumente: „Alarmregeln CMX One.pdf“ im Modul Dateien, neue Version bei geänderten Regeln */
describe('Systemdokumente', () => {
  it('legt das PDF an, lässt es unverändert und versioniert bei geänderten Regeln', async () => {
    const s = await startServer();
    expect(await syncSystemDocuments(s.db, s.config)).toEqual({ 'alert-rules': 'created' });
    const f = (await s.db.query("SELECT f.*, d.name AS folder FROM file f JOIN folder d ON d.id = f.folder_id WHERE f.name = 'Alarmregeln CMX One.pdf'")).rows;
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ area: 'files', folder: SYSTEM_FOLDER, mime_type: 'application/pdf', revision: 1, created_by: null });
    expect(await syncSystemDocuments(s.db, s.config)).toEqual({ 'alert-rules': 'unchanged' });
    // Regeln geändert (andere Prüfsumme gespeichert) → neue Version derselben Datei
    await s.db.query("UPDATE system_document SET content_hash = '\\x00'::bytea WHERE key = 'alert-rules'");
    expect(await syncSystemDocuments(s.db, s.config)).toEqual({ 'alert-rules': 'updated' });
    const after = (await s.db.query('SELECT revision FROM file WHERE id = $1', [f[0].id])).rows[0];
    expect(after.revision).toBe(2);
    expect((await s.db.query('SELECT count(*)::int AS n FROM file_revision WHERE file_id = $1', [f[0].id])).rows[0].n).toBe(1);
    // gelöscht bleibt gelöscht (Regel 143), auch bei geänderten Regeln; aus dem Papierkorb geholt, wird es wieder gepflegt
    await s.db.query('UPDATE file SET deleted_at = now() WHERE id = $1', [f[0].id]);
    await s.db.query("UPDATE system_document SET content_hash = '\\x00'::bytea WHERE key = 'alert-rules'");
    expect(await syncSystemDocuments(s.db, s.config)).toEqual({ 'alert-rules': 'deleted' });
    await s.db.query('UPDATE file SET deleted_at = NULL WHERE id = $1', [f[0].id]);
    expect(await syncSystemDocuments(s.db, s.config)).toEqual({ 'alert-rules': 'updated' });
    await s.db.query('DELETE FROM file WHERE id = $1', [f[0].id]);
    expect(await syncSystemDocuments(s.db, s.config)).toEqual({ 'alert-rules': 'deleted' });
    expect((await s.db.query("SELECT count(*)::int AS n FROM folder WHERE name = $1 AND area = 'files'", [SYSTEM_FOLDER])).rows[0].n).toBe(1);
  });
});
