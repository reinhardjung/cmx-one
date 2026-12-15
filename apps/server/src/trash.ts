/**
 * Papierkorb: endgültiges Löschen (einzeln, „leeren“ und G33 automatisch nach 90 Tagen).
 * Dateien: nach erfolgreicher Transaktion wird auch der gespeicherte Inhalt entfernt (samt früherer Versionen),
 * sofern ihn kein anderer Eintrag mehr verwendet.
 */
import { ApiError, TRASH_RETENTION_DAYS } from '@cmx/contracts';
import { rm } from 'node:fs/promises';
import { audit } from './audit';
import { withTx, type Db } from './db/pool';
import { checkRowAccess, q } from './engine/repo';
import type { Actor, EntityDef } from './engine/types';
import { ENTITIES } from './entities';
import { objectPath } from './routes/files';
import { meetingTrash } from './routes/meetings';

/** actor null = Systemlauf (90-Tage-Frist): ohne Rechteprüfung, im Audit als System. */
export async function purgeRecord(db: Db, storageDir: string, def: EntityDef, id: string, actor: Actor | null, reason = 'endgültig gelöscht'): Promise<void> {
  const key = await withTx(db, async (tx) => {
    if (actor) await checkRowAccess(tx, def as never, id, actor, 'write');
    const row = (await tx.query(`SELECT ${def.titleExpr} AS title${def.table === 'file' ? ', t.storage_key' : ''} FROM ${q(def.table)} t WHERE t.id = $1 AND t.deleted_at IS NOT NULL FOR UPDATE`, [id])).rows[0];
    if (!row) throw new ApiError('not_found', 'Nicht im Papierkorb.');
    // 6.4 frühere Versionen einer Datei werden mit ihr gelöscht (Zeilen per CASCADE, Inhalte danach)
    const revisionKeys = def.table === 'file' ? (await tx.query('SELECT storage_key FROM file_revision WHERE file_id = $1', [id])).rows.map((x) => x.storage_key as string) : [];
    try {
      await tx.query('DELETE FROM record_grant WHERE record_id = $1', [id]); // Freigaben gehören zum Eintrag
      await tx.query(`DELETE FROM ${q(def.table)} WHERE id = $1`, [id]);
    } catch (e) {
      if ((e as { code?: string }).code === '23503') throw new ApiError('conflict', `„${row.title}“ wird noch von anderen Datensätzen verwendet und kann nicht endgültig gelöscht werden.`);
      throw e;
    }
    await audit(tx, actor, def.entity, id, 'delete', `${row.title} ${reason}`);
    return { key: (row.storage_key as string | undefined) ?? null, revisionKeys };
  });
  for (const k of [key.key, ...key.revisionKeys]) {
    if (!k) continue;
    const still = await db.query('SELECT 1 FROM file WHERE storage_key = $1 UNION ALL SELECT 1 FROM file_revision WHERE storage_key = $1 LIMIT 1', [k]);
    if (!still.rowCount) await rm(objectPath(storageDir, k), { force: true });
  }
}

/**
 * G33: Einträge, die länger als 90 Tage im Papierkorb liegen, endgültig entfernen. Noch verwendete bleiben liegen
 * (nächster Lauf versucht es erneut). Liefert Anzahl entfernt / behalten.
 */
export async function runTrashPurgeTick(db: Db, storageDir: string, days = TRASH_RETENTION_DAYS): Promise<{ purged: number; skipped: number }> {
  let purged = 0;
  let skipped = 0;
  for (const def of ENTITIES as EntityDef[]) {
    const ids = (await db.query(`SELECT t.id::text FROM ${q(def.table)} t WHERE t.deleted_at IS NOT NULL AND t.deleted_at < now() - make_interval(days => $1) ORDER BY t.deleted_at LIMIT 1000`, [days])).rows.map((x) => x.id as string);
    for (const id of ids) {
      try {
        await purgeRecord(db, storageDir, def, id, null, `nach ${days} Tagen im Papierkorb automatisch gelöscht`);
        purged++;
      } catch (e) {
        if (e instanceof ApiError && (e.code === 'conflict' || e.code === 'not_found')) skipped++;
        else throw e;
      }
    }
  }
  // Meetings (eigene Tabelle, 15.12.2026)
  for (const id of await meetingTrash.dueIds(db, days)) {
    try {
      await meetingTrash.purge(db, null, id, `nach ${days} Tagen im Papierkorb automatisch gelöscht`);
      purged++;
    } catch (e) {
      if (e instanceof ApiError && e.code === 'not_found') skipped++;
      else throw e;
    }
  }
  return { purged, skipped };
}

export function startTrashPurgeWorker(db: Db, storageDir: string, log: (m: string) => void, everyMs = 6 * 3600_000): () => void {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const r = await runTrashPurgeTick(db, storageDir);
      if (r.purged || r.skipped) log(`[papierkorb] ${r.purged} nach Frist gelöscht${r.skipped ? `, ${r.skipped} noch verwendet` : ''}`);
    } catch (e) {
      log(`[papierkorb] Fehler: ${(e as Error).message}`);
    } finally {
      running = false;
    }
  };
  const t = setInterval(() => void tick(), everyMs);
  t.unref();
  void tick();
  return () => clearInterval(t);
}
