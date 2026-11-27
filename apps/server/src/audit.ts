import type { AuditEntry } from '@cmx/contracts';
import type { Queryable } from './db/pool';
import type { Actor } from './engine/types';

/** Audit-Eintrag in derselben Transaktion wie die Änderung (append-only, siehe Migration 0002). */
export async function audit(q: Queryable, actor: Actor | null, entity: string, entityId: string, action: AuditEntry['action'], summary: string): Promise<void> {
  await q.query('INSERT INTO audit_log (actor_id, actor_name, entity, entity_id, action, summary, ip_address) VALUES ($1, $2, $3, $4, $5, $6, $7)', [
    actor?.user.id ?? null,
    actor?.user.displayName ?? 'System',
    entity,
    entityId,
    action,
    summary.slice(0, 500),
    actor?.ip ?? null,
  ]);
}

export async function listAudit(q: Queryable, entity?: string, entityId?: string, limit = 200): Promise<AuditEntry[]> {
  const r = await q.query(
    `SELECT id::text, at, actor_id, actor_name, entity, entity_id, action, summary FROM audit_log
     WHERE ($1::text IS NULL OR entity = $1) AND ($2::text IS NULL OR entity_id = $2)
     ORDER BY at DESC, id DESC LIMIT $3`,
    [entity ?? null, entityId ?? null, limit],
  );
  return r.rows.map((x) => ({ id: x.id, at: x.at, actorId: x.actor_id, actorName: x.actor_name, entity: x.entity, entityId: x.entity_id, action: x.action, summary: x.summary }));
}
