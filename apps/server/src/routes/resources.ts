import { ApiError, type Contact, type ListQuery, type PendingLookup, type SortDirection } from '@cmx/contracts';
import { randomUUID } from 'node:crypto';
import { actorOf, type AppDeps } from '../app';
import { audit } from '../audit';
import { withTx } from '../db/pool';
import { archiveRecord, checkRowAccess, duplicateRecord, getRecord, listRecords, loadRecords, removeRecord, requirePerm, restoreRecord, saveRecord } from '../engine/repo';
import { decField } from '../auth/keys';
import type { EntityDef } from '../engine/types';
import { isRecord, UUID_RE } from '../engine/values';
import { contacts, credentials, ENTITIES } from '../entities';
import type { Req, Router } from '../http/http';

export function parseListQuery(qs: URLSearchParams): ListQuery {
  const filters: Record<string, string> = {};
  for (const [k, v] of qs) if (k.startsWith('f.') && v) filters[k.slice(2)] = v.slice(0, 200);
  const sortField = qs.get('sort');
  const dir = qs.get('dir');
  return {
    page: Number(qs.get('page') ?? 1),
    pageSize: Number(qs.get('pageSize') ?? 25),
    sort: sortField ? { field: sortField, direction: (dir === 'desc' ? 'desc' : 'asc') as SortDirection } : undefined,
    filters,
    search: qs.get('q')?.slice(0, 200) ?? undefined,
    includeArchived: qs.get('archived') === '1',
  };
}

/** If-Match: <version> (optimistische Sperre). */
export function ifMatch(req: Req): number | undefined {
  const h = req.raw.headers['if-match'];
  if (h === undefined) return undefined;
  const n = Number(String(h).replace(/^W\//, '').replace(/"/g, ''));
  if (!Number.isInteger(n) || n < 1) throw new ApiError('validation', 'Ungültige Versionsangabe (If-Match).');
  return n;
}

async function saveBody(req: Req): Promise<{ data: unknown; pendingLookups: PendingLookup[] }> {
  const body = await req.body();
  if (!isRecord(body) || !isRecord(body.data)) throw new ApiError('validation', 'Erwartet { data, pendingLookups }.');
  const pl = body.pendingLookups ?? [];
  if (!Array.isArray(pl) || pl.length > 50) throw new ApiError('validation', 'Ungültige vorgemerkte Auswahlwerte.');
  return { data: body.data, pendingLookups: pl as PendingLookup[] };
}

const validId = (id: string) => {
  if (!UUID_RE.test(id)) throw new ApiError('not_found', 'Datensatz nicht gefunden.');
  return id.toLowerCase();
};

export function registerResourceRoutes(r: Router, { db }: AppDeps): void {
  /* R16: kontaktgestartete Videokonferenz → nicht verrechenbare Tätigkeit */
  r.post('/api/v1/contacts/:id/video-conference', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'contacts.write');
    const id = validId(req.params.id!);
    const body = await req.body();
    if (!isRecord(body) || typeof body.startedAt !== 'string' || typeof body.durationMinutes !== 'number' || body.durationMinutes < 0 || body.durationMinutes > 24 * 60) throw new ApiError('validation', 'Ungültige Konferenzdaten.');
    const started = new Date(body.startedAt);
    if (Number.isNaN(started.getTime())) throw new ApiError('validation', 'Ungültiger Startzeitpunkt.');
    const minutes = body.durationMinutes;
    return withTx(db, async (tx) => {
      const c = await tx.query('SELECT 1 FROM contact WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [id]);
      if (!c.rowCount) throw new ApiError('not_found', 'Kontakt nicht gefunden.');
      // Lokale Zeit der Installation (Europe/Zurich) für Datum/Uhrzeit der Tätigkeit
      const local = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Zurich', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).format(started);
      const [d, t] = local.split(' ');
      await tx.query('UPDATE activity SET position = position + 1 WHERE contact_id = $1', [id]);
      await tx.query(
        `INSERT INTO activity (id, contact_id, service, product, duration_hours, info, occurred_on, occurred_at, billable, billed, source, created_by, position)
         VALUES ($1, $2, '', '', $3, 'Videokonferenz', $4, $5, false, false, 'videoconference', $6, 0)`,
        [randomUUID(), id, Math.round((minutes / 60) * 100) / 100, d, t, actor.user.id],
      );
      await tx.query('UPDATE contact SET version = version + 1, updated_at = now(), updated_by = $2 WHERE id = $1', [id, actor.user.id]);
      await audit(tx, actor, 'contact', id, 'update', `Videokonferenz (${minutes} min) erfasst`);
      const [rec] = await loadRecords<Contact>(tx, contacts as never, [id], actor);
      return rec;
    });
  });

  /* O10/O14: Passwort nur auf ausdrücklichen Abruf, jeder Abruf protokolliert */
  r.post('/api/v1/credentials/:id/reveal', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'credentials.read');
    const id = validId(req.params.id!);
    const body = await req.body();
    const purpose = isRecord(body) && body.purpose === 'copy' ? 'copy' : 'show';
    return withTx(db, async (tx) => {
      await checkRowAccess(tx, credentials as never, id, actor, 'read');
      const row = (await tx.query('SELECT title, owner_user_id, password_enc FROM credential WHERE id = $1 AND deleted_at IS NULL', [id])).rows[0];
      if (!row) throw new ApiError('not_found', 'Datensatz nicht gefunden.');
      if (!actor.keys) throw new ApiError('unavailable', 'Verschlüsselung ist nicht konfiguriert (CMX_INSTANCE_KEY).');
      const password = decField(await actor.keys.userKey(tx, row.owner_user_id), 'credential', 'password', id, row.password_enc);
      const who = row.owner_user_id === actor.user.id ? '' : actor.user.role === 'admin' ? ' (Admin-Zugriff)' : ' (Freigabe)';
      await audit(tx, actor, 'credential', id, 'access', `Passwort von „${row.title}“ ${purpose === 'copy' ? 'kopiert' : 'angezeigt'}${who}`);
      return { password };
    });
  });

  for (const def of ENTITIES as EntityDef[]) {
    const base = `/api/v1/${def.resource}`;
    const d = def as EntityDef<never, never>;
    r.get(base, (req) => listRecords(db, d, parseListQuery(req.query), actorOf(req)));
    r.get(`${base}/:id`, (req) => getRecord(db, d, validId(req.params.id!), actorOf(req)));
    r.post(base, async (req) => saveRecord(db, d, await saveBody(req) as never, actorOf(req)));
    r.put(`${base}/:id`, async (req) => {
      const body = await saveBody(req);
      const expectedVersion = ifMatch(req);
      return saveRecord(db, d, { id: validId(req.params.id!), expectedVersion, ...body } as never, actorOf(req), { requireVersion: true });
    });
    r.delete(`${base}/:id`, async (req) => {
      await removeRecord(db, d, validId(req.params.id!), actorOf(req), ifMatch(req));
    });
    r.post(`${base}/:id/restore`, (req) => restoreRecord(db, d, validId(req.params.id!), actorOf(req)));
    r.post(`${base}/:id/archive`, async (req) => {
      const body = await req.body();
      if (!isRecord(body) || typeof body.archived !== 'boolean') throw new ApiError('validation', 'Erwartet { archived: boolean }.');
      return archiveRecord(db, d, validId(req.params.id!), actorOf(req), body.archived);
    });
    r.post(`${base}/:id/duplicate`, (req) => duplicateRecord(db, def as EntityDef<never, unknown>, validId(req.params.id!), actorOf(req)));
  }
}
