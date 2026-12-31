import { ApiError, GRANT_LEVEL_TEXT, GRANT_LEVELS, type GrantEntity, type RecordGrant } from '@cmx/contracts';
import { actorOf, type AppDeps } from '../app';
import { audit } from '../audit';
import { withTx, type Queryable } from '../db/pool';
import { checkRowAccess, requirePerm } from '../engine/repo';
import type { Actor } from '../engine/types';
import { isRecord, UUID_RE } from '../engine/values';
import { projects, tasks, tickets } from '../entities';
import type { Router } from '../http/http';

/**
 * Altversion CMX Projects: Freigaben je Projekt, Aufgabe oder Ticket und Mitglieder der organisatorischen Gruppen.
 * Freigaben ändern: Modul-Schreibrecht und Stufe „Verwalten“ (Administration, Verantwortliche, Verwalten-Freigabe).
 */
const DEFS = { project: projects, task: tasks, ticket: tickets } as const;
const MODULE: Record<GrantEntity, string> = { project: 'projects', task: 'tasks', ticket: 'tickets' };
const isEntity = (v: unknown): v is GrantEntity => v === 'project' || v === 'task' || v === 'ticket';
const validId = (id: unknown) => {
  if (typeof id !== 'string' || !UUID_RE.test(id)) throw new ApiError('not_found', 'Datensatz nicht gefunden.');
  return id.toLowerCase();
};
const MAX_GRANTS = 200;

async function existing(q: Queryable, entity: GrantEntity, id: string) {
  const r = await q.query(`SELECT 1 FROM ${entity} WHERE id = $1 AND deleted_at IS NULL`, [id]);
  if (!r.rowCount) throw new ApiError('not_found', 'Datensatz nicht gefunden.');
}
async function listGrants(q: Queryable, entity: GrantEntity, id: string): Promise<RecordGrant[]> {
  const r = await q.query("SELECT subject_type, subject_id, level FROM record_grant WHERE entity = $1 AND record_id = $2 ORDER BY subject_type DESC, grant_rank(level) DESC, subject_id", [entity, id]);
  return r.rows.map((x) => ({ subjectType: x.subject_type, subjectId: x.subject_id, level: x.level }));
}
async function level(q: Queryable, entity: GrantEntity, id: string, actor: Actor): Promise<number> {
  if (actor.user.role === 'admin') return 4;
  return (await q.query('SELECT record_level($1, $2::uuid, $3::uuid) AS l', [entity, id, actor.user.id])).rows[0].l as number;
}

export function registerGrantRoutes(r: Router, { db }: AppDeps): void {
  r.get('/api/v1/grants/:entity/:id', async (req) => {
    const actor = actorOf(req);
    const entity = req.params.entity;
    if (!isEntity(entity)) throw new ApiError('not_found', 'Unbekannter Datensatztyp.');
    requirePerm(actor, `${MODULE[entity]}.read`);
    const id = validId(req.params.id);
    await existing(db, entity, id);
    await checkRowAccess(db, DEFS[entity] as never, id, actor, 'read');
    return listGrants(db, entity, id);
  });

  r.put('/api/v1/grants/:entity/:id', async (req) => {
    const actor = actorOf(req);
    const entity = req.params.entity;
    if (!isEntity(entity)) throw new ApiError('not_found', 'Unbekannter Datensatztyp.');
    requirePerm(actor, `${MODULE[entity]}.write`);
    const id = validId(req.params.id);
    const b = await req.body();
    const list = isRecord(b) && Array.isArray(b.grants) ? (b.grants as unknown[]) : null;
    if (!list || list.length > MAX_GRANTS) throw new ApiError('validation', `Höchstens ${MAX_GRANTS} Freigaben.`);
    const grants: RecordGrant[] = list.map((g) => {
      if (!isRecord(g) || (g.subjectType !== 'user' && g.subjectType !== 'group') || typeof g.subjectId !== 'string' || !UUID_RE.test(g.subjectId) || !GRANT_LEVELS.includes(g.level as never))
        throw new ApiError('validation', 'Ungültige Freigabe.');
      return { subjectType: g.subjectType, subjectId: g.subjectId.toLowerCase(), level: g.level as RecordGrant['level'] };
    });
    if (new Set(grants.map((g) => `${g.subjectType}:${g.subjectId}`)).size !== grants.length) throw new ApiError('validation', 'Jeder Benutzer und jede Gruppe nur einmal.');
    return withTx(db, async (tx) => {
      await tx.query(`SELECT 1 FROM ${entity} WHERE id = $1 FOR UPDATE`, [id]);
      await existing(tx, entity, id);
      await checkRowAccess(tx, DEFS[entity] as never, id, actor, 'read');
      if ((await level(tx, entity, id, actor)) < 4) throw new ApiError('forbidden', 'Freigaben ändern verlangt die Stufe „Verwalten“.');
      const users = grants.filter((g) => g.subjectType === 'user').map((g) => g.subjectId);
      const groups = grants.filter((g) => g.subjectType === 'group').map((g) => g.subjectId);
      const okUsers = users.length ? (await tx.query('SELECT id FROM app_user WHERE id = ANY($1::uuid[])', [users])).rowCount : 0;
      const okGroups = groups.length ? (await tx.query("SELECT id FROM lookup_value WHERE type = 'project.group' AND id = ANY($1::uuid[])", [groups])).rowCount : 0;
      if (okUsers !== users.length) throw new ApiError('validation', 'Benutzer nicht gefunden.');
      if (okGroups !== groups.length) throw new ApiError('validation', 'Gruppe nicht gefunden.');
      await tx.query('DELETE FROM record_grant WHERE entity = $1 AND record_id = $2', [entity, id]);
      for (const g of grants) await tx.query('INSERT INTO record_grant (entity, record_id, subject_type, subject_id, level) VALUES ($1, $2, $3, $4, $5)', [entity, id, g.subjectType, g.subjectId, g.level]);
      await audit(tx, actor, entity, id, 'update', grants.length ? `Freigaben geändert: ${grants.map((g) => `${g.subjectType === 'group' ? 'Gruppe' : 'Benutzer'} ${GRANT_LEVEL_TEXT[g.level]}`).join(', ')}` : 'Freigaben entfernt (für alle sichtbar)');
      return listGrants(tx, entity, id);
    });
  });

  r.get('/api/v1/project-groups/:id/members', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'projects.read');
    const id = validId(req.params.id);
    const g = await db.query("SELECT 1 FROM lookup_value WHERE id = $1 AND type = 'project.group'", [id]);
    if (!g.rowCount) throw new ApiError('not_found', 'Gruppe nicht gefunden.');
    return (await db.query('SELECT user_id FROM project_group_member WHERE group_id = $1 ORDER BY user_id', [id])).rows.map((x) => x.user_id as string);
  });

  r.put('/api/v1/project-groups/:id/members', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'settings.manage');
    const id = validId(req.params.id);
    const b = await req.body();
    const ids = isRecord(b) && Array.isArray(b.userIds) ? (b.userIds as unknown[]) : null;
    if (!ids || ids.length > 1000 || ids.some((x) => typeof x !== 'string' || !UUID_RE.test(x))) throw new ApiError('validation', 'Ungültige Mitglieder.');
    const userIds = [...new Set((ids as string[]).map((x) => x.toLowerCase()))];
    return withTx(db, async (tx) => {
      const g = (await tx.query("SELECT label FROM lookup_value WHERE id = $1 AND type = 'project.group' FOR UPDATE", [id])).rows[0];
      if (!g) throw new ApiError('not_found', 'Gruppe nicht gefunden.');
      if (userIds.length && (await tx.query('SELECT id FROM app_user WHERE id = ANY($1::uuid[])', [userIds])).rowCount !== userIds.length) throw new ApiError('validation', 'Benutzer nicht gefunden.');
      await tx.query('DELETE FROM project_group_member WHERE group_id = $1', [id]);
      for (const u of userIds) await tx.query('INSERT INTO project_group_member (group_id, user_id) VALUES ($1, $2)', [id, u]);
      await audit(tx, actor, 'lookup', id, 'update', `Gruppe „${g.label}“: ${userIds.length} Mitglieder`);
      return (await tx.query('SELECT user_id FROM project_group_member WHERE group_id = $1 ORDER BY user_id', [id])).rows.map((x) => x.user_id as string);
    });
  }, { stepUp: true });
}
