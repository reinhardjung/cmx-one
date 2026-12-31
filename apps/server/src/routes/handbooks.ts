/** Handbücher für die Kachel im Bereich System (Regel 185): Ordner „Handbücher“ (Regel 180) samt Unterordnern */
import { ApiError, type HandbookOverview } from '@cmx/contracts';
import { actorOf, type AppDeps } from '../app';
import { requirePerm } from '../engine/repo';
import { UUID_RE } from '../engine/values';
import type { Router } from '../http/http';
import { HANDBOOK_FOLDER_KEY } from '../pdf/system-docs';
import { serveObject } from './files';

/** $1 = auto_key des Ordners; er gilt auch nach dem Umbenennen oder Verschieben */
const TREE = `WITH RECURSIVE tree AS (SELECT id FROM folder WHERE auto_key = $1 UNION ALL SELECT f.id FROM folder f JOIN tree ON f.parent_id = tree.id)`;

export function registerHandbookRoutes(r: Router, { db, config }: AppDeps): void {
  const fileId = (raw: string | undefined) => {
    if (!raw || !UUID_RE.test(raw)) throw new ApiError('not_found', 'Handbuch nicht gefunden.');
    return raw.toLowerCase();
  };

  r.get('/api/v1/handbooks', async (req): Promise<HandbookOverview> => {
    const actor = actorOf(req);
    requirePerm(actor, 'files.read');
    const folder = (await db.query('SELECT id, area FROM folder WHERE auto_key = $1', [HANDBOOK_FOLDER_KEY])).rows[0];
    if (!folder) return { folder: null, items: [] };
    const rows = (
      await db.query(
        `${TREE} SELECT f.id, f.name, v.viewed_at FROM file f JOIN tree ON tree.id = f.folder_id LEFT JOIN file_view v ON v.file_id = f.id AND v.user_id = $2
          WHERE f.deleted_at IS NULL ORDER BY v.viewed_at DESC NULLS LAST, lower(f.name)`,
        [HANDBOOK_FOLDER_KEY, actor.user.id],
      )
    ).rows;
    return {
      folder: { id: folder.id, area: folder.area },
      items: rows.map((x) => ({ id: x.id, title: (x.name as string).replace(/\.[a-z0-9]{1,5}$/i, ''), url: `/api/v1/handbooks/${x.id}/content`, viewedAt: x.viewed_at ? new Date(x.viewed_at).toISOString() : null })),
    };
  });

  // Nur Handbücher werden gemerkt; jede andere Datei bleibt ohne Eintrag
  r.post('/api/v1/handbooks/:id/view', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'files.read');
    await db.query(
      `${TREE} INSERT INTO file_view (user_id, file_id) SELECT $2, f.id FROM file f JOIN tree ON tree.id = f.folder_id WHERE f.id = $3 AND f.deleted_at IS NULL
        ON CONFLICT (user_id, file_id) DO UPDATE SET viewed_at = now()`,
      [HANDBOOK_FOLDER_KEY, actor.user.id, fileId(req.params.id)],
    );
  });

  // PDF direkt im Browser lesen, auch auf dem Handy; andere Dateitypen wie unter Dateien
  r.get('/api/v1/handbooks/:id/content', async (req) => {
    requirePerm(actorOf(req), 'files.read');
    const row = (await db.query(`${TREE} SELECT f.name, f.mime_type, f.size_bytes, f.storage_key FROM file f JOIN tree ON tree.id = f.folder_id WHERE f.id = $2 AND f.deleted_at IS NULL`, [HANDBOOK_FOLDER_KEY, fileId(req.params.id)])).rows[0];
    if (!row) throw new ApiError('not_found', 'Handbuch nicht gefunden.');
    const range = req.raw.headers.range;
    const res = await serveObject(config.storageDir, row.storage_key, { name: row.name, mimeType: row.mime_type, sizeBytes: Number(row.size_bytes) }, Array.isArray(range) ? range[0] : range);
    if (row.mime_type !== 'application/pdf') return res;
    res.headers['Content-Type'] = 'application/pdf';
    res.headers['Content-Disposition'] = `inline; filename*=UTF-8''${encodeURIComponent(row.name)}`;
    // mit „sandbox“ zeigt der Browser keine PDF an
    res.headers['Content-Security-Policy'] = "default-src 'none'; style-src 'unsafe-inline'; object-src 'self'; frame-ancestors 'none'";
    return res;
  });
}
