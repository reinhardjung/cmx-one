import { cleanLight, lightEmpty, ApiError, type CommentEntity, type RecordComment } from '@cmx/contracts';
import { randomUUID } from 'node:crypto';
import { actorOf, type AppDeps } from '../app';
import { audit } from '../audit';
import { withTx, type Queryable } from '../db/pool';
import { checkRowAccess, requirePerm } from '../engine/repo';
import { isRecord, UUID_RE } from '../engine/values';
import { ENTITIES } from '../entities';
import type { Router } from '../http/http';

// Verlauf gibt es nur noch am Ticket (Regel 106); Internes steht überall in der Kachel „Interne Notizen“ (routes/notes.ts)
const isEntity = (v: unknown): v is CommentEntity => v === 'ticket';
const validId = (id: unknown) => {
  if (typeof id !== 'string' || !UUID_RE.test(id)) throw new ApiError('not_found', 'Datensatz nicht gefunden.');
  return id.toLowerCase();
};
const SELECT = `SELECT c.id, c.entity, c.entity_id, c.author_user_id, coalesce(u.display_name, c.external_email::text, 'Unbekannt') AS author_name, c.created_at, c.edited_at, c.text, c.visibility, c.external_email::text AS external_email
                  FROM record_comment c LEFT JOIN app_user u ON u.id = c.author_user_id`;
const toComment = (r: Record<string, unknown>): RecordComment => ({
  id: r.id as string,
  entity: r.entity as CommentEntity,
  entityId: r.entity_id as string,
  authorUserId: (r.author_user_id as string) ?? null,
  authorName: r.author_name as string,
  createdAt: new Date(r.created_at as string).toISOString(),
  editedAt: r.edited_at ? new Date(r.edited_at as string).toISOString() : null,
  text: r.text as string,
  visibility: r.visibility as RecordComment['visibility'],
  externalEmail: (r.external_email as string) ?? null,
});

async function ownerAccess(q: Queryable, entity: CommentEntity, id: string, actor: Parameters<typeof checkRowAccess>[3], mode: 'read' | 'write') {
  requirePerm(actor, mode === 'read' ? 'tickets.read' : 'tickets.write');
  const def = ENTITIES.find((d) => d.entity === entity);
  if (!def) throw new ApiError('not_found', 'Datensatz nicht gefunden.');
  const ex = await q.query('SELECT 1 FROM ticket WHERE id = $1 AND deleted_at IS NULL', [id]);
  if (!ex.rowCount) throw new ApiError('not_found', 'Datensatz nicht gefunden.');
  // Altversion: Kommentieren verlangt mindestens die Freigabe „Kommentieren“
  await checkRowAccess(q, def as never, id, actor, mode === 'write' ? 'comment' : 'read');
}

export function registerCommentRoutes(r: Router, { db }: AppDeps): void {
  r.get('/api/v1/comments', async (req) => {
    const actor = actorOf(req);
    const entity = req.query.get('entity');
    if (!isEntity(entity)) throw new ApiError('validation', 'Unbekannter Datensatztyp.');
    const id = validId(req.query.get('id'));
    await ownerAccess(db, entity, id, actor, 'read');
    return (await db.query(`${SELECT} WHERE c.entity = $1 AND c.entity_id = $2 AND c.deleted_at IS NULL ORDER BY c.created_at, c.id`, [entity, id])).rows.map(toComment);
  });

  r.post('/api/v1/comments', async (req) => {
    const actor = actorOf(req);
    const b = await req.body();
    if (!isRecord(b) || !isEntity(b.entity) || typeof b.text !== 'string' || lightEmpty(b.text) || b.text.length > 20000) throw new ApiError('validation', 'Antwort ist leer oder zu lang.');
    // Ältere Aufrufer: Internes darf nie als Antwort beim Kunden landen
    if (b.visibility !== undefined && b.visibility !== 'public') throw new ApiError('validation', 'Internes bitte als interne Notiz am Ticket speichern.');
    const entity = b.entity;
    const entityId = validId(b.entityId);
    const text = cleanLight(b.text);
    return withTx(db, async (tx) => {
      await ownerAccess(tx, entity, entityId, actor, 'write');
      const id = randomUUID();
      await tx.query('INSERT INTO record_comment (id, entity, entity_id, author_user_id, text, visibility) VALUES ($1, $2, $3, $4, $5, \'public\')', [id, entity, entityId, actor.user.id, text]);
      await audit(tx, actor, entity, entityId, 'update', 'Öffentlicher Kommentar hinzugefügt');
      return toComment((await tx.query(`${SELECT} WHERE c.id = $1`, [id])).rows[0]);
    });
  });

  const own = async (tx: Queryable, id: string, actor: ReturnType<typeof actorOf>) => {
    const row = (await tx.query('SELECT entity, entity_id, author_user_id FROM record_comment WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [id])).rows[0];
    if (!row) throw new ApiError('not_found', 'Kommentar nicht gefunden.');
    await ownerAccess(tx, row.entity, row.entity_id, actor, 'write');
    // Eigene Kommentare; Administration darf alle bearbeiten/löschen
    if (row.author_user_id !== actor.user.id && actor.user.role !== 'admin') throw new ApiError('forbidden', 'Nur eigene Kommentare können geändert werden.');
    return row as { entity: CommentEntity; entity_id: string };
  };

  r.patch('/api/v1/comments/:id', async (req) => {
    const actor = actorOf(req);
    const id = validId(req.params.id);
    const b = await req.body();
    if (!isRecord(b) || typeof b.text !== 'string' || lightEmpty(b.text) || b.text.length > 20000) throw new ApiError('validation', 'Kommentar ist leer oder zu lang.');
    const text = cleanLight(b.text);
    return withTx(db, async (tx) => {
      const row = await own(tx, id, actor);
      await tx.query('UPDATE record_comment SET text = $2, edited_at = now() WHERE id = $1', [id, text]);
      await audit(tx, actor, row.entity, row.entity_id, 'update', 'Kommentar bearbeitet');
      return toComment((await tx.query(`${SELECT} WHERE c.id = $1`, [id])).rows[0]);
    });
  });

  r.delete('/api/v1/comments/:id', async (req) => {
    const actor = actorOf(req);
    const id = validId(req.params.id);
    await withTx(db, async (tx) => {
      const row = await own(tx, id, actor);
      await tx.query('UPDATE record_comment SET deleted_at = now() WHERE id = $1', [id]);
      // Altversion: „Die Änderung bleibt im Audit-Protokoll nachvollziehbar.“
      await audit(tx, actor, row.entity, row.entity_id, 'update', 'Kommentar gelöscht');
    });
    return null;
  });
}
