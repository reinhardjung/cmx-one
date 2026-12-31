import {
  ApiError,
  inboxIssues,
  isEmail,
  ticketSubject,
  type InboundMail,
  type TicketConversation,
  type TicketInbox,
  type TicketInboxInput,
  type TicketMailMessage,
} from '@cmx/contracts';
import { randomUUID } from 'node:crypto';
import { actorOf, type AppDeps } from '../app';
import { audit } from '../audit';
import { encField, type KeyRing } from '../auth/keys';
import { withTx, type Db, type Queryable } from '../db/pool';
import { tickets } from '../entities';
import { checkRowAccess, requirePerm } from '../engine/repo';
import type { Actor } from '../engine/types';
import { isRecord, UUID_RE } from '../engine/values';
import type { Router } from '../http/http';
import { ImapSession } from './imap';
import { sendMail, SmtpError, verifySmtp, type MailMessage, type SmtpConfig } from './smtp';
import { enqueueOutgoing, inboxPassword, notifyUser, pollInbox, reprocessInbound, type ImapFactory, type InboundCtx, type InboxRow } from './ticket-inbound';

/**
 * Altversion „E-Mail-Eingänge“ (5.7): Verwaltung (Administration), Eingangsprotokoll mit Quarantäne,
 * Konversation je Ticket und öffentliche Antworten per SMTP desselben Postfachs. Interne Kommentare verlassen
 * die App nie – versandt werden ausschliesslich ausdrücklich gewählte öffentliche Antworten.
 */
export type Transport = (cfg: SmtpConfig, msg: MailMessage) => Promise<{ messageId: string }>;
/** nur Tests: eigene Vertrauensanker für Test-Mailserver */
export const ticketMailHooks: { imap?: ImapFactory; transport?: Transport; verify?: (cfg: SmtpConfig) => Promise<void> } = {};

const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
const validId = (id: string | undefined, what = 'Datensatz') => {
  if (!id || !UUID_RE.test(id)) throw new ApiError('not_found', `${what} nicht gefunden.`);
  return id.toLowerCase();
};
const PWD = (id: string) => ['ticket_inbox', 'password', id] as const;

async function inboxDtos(q: Queryable, where = 'true', args: unknown[] = []): Promise<TicketInbox[]> {
  const rows = (await q.query(`SELECT * FROM ticket_inbox WHERE deleted_at IS NULL AND ${where} ORDER BY label, address`, args)).rows;
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const senders = (await q.query('SELECT inbox_id, pattern::text AS p FROM ticket_inbox_sender WHERE inbox_id = ANY($1::uuid[]) ORDER BY pattern', [ids])).rows;
  const groups = (await q.query('SELECT inbox_id, group_id FROM ticket_inbox_group WHERE inbox_id = ANY($1::uuid[])', [ids])).rows;
  return rows.map((r) => ({
    id: r.id,
    version: r.version,
    label: r.label,
    address: r.address,
    enabled: r.enabled,
    imapHost: r.imap_host,
    imapPort: r.imap_port,
    imapTls: r.imap_tls,
    imapFolder: r.imap_folder,
    smtpHost: r.smtp_host,
    smtpPort: r.smtp_port,
    smtpTls: r.smtp_tls,
    username: r.username,
    passwordConfigured: r.password !== null,
    fromName: r.from_name,
    senderPolicy: r.sender_policy,
    allowedSenders: senders.filter((s) => s.inbox_id === r.id).map((s) => s.p),
    responsibleUserId: r.responsible_user_id,
    responsibleGroupIds: groups.filter((g) => g.inbox_id === r.id).map((g) => g.group_id),
    autoAck: r.auto_ack,
    lastPollAt: iso(r.last_poll_at),
    lastError: r.last_error,
  }));
}

async function inboundDtos(q: Queryable, where: string, args: unknown[]): Promise<InboundMail[]> {
  return (
    await q.query(
      `SELECT m.id, m.inbox_id, b.label, m.received_at, m.sender::text AS sender, m.subject, m.state, m.reason, m.ticket_id, t.number, m.raw IS NOT NULL AS retryable
         FROM inbound_mail m JOIN ticket_inbox b ON b.id = m.inbox_id LEFT JOIN ticket t ON t.id = m.ticket_id
        WHERE ${where} ORDER BY m.received_at DESC LIMIT 500`,
      args,
    )
  ).rows.map((r) => ({ id: r.id, inboxId: r.inbox_id, inboxLabel: r.label, receivedAt: iso(r.received_at)!, sender: r.sender, subject: r.subject, state: r.state, reason: r.reason, ticketId: r.ticket_id, ticketNumber: r.number, retryable: r.retryable }));
}

const messageDto = (r: Record<string, unknown>): TicketMailMessage => ({
  id: r.id as string,
  inboxId: r.inbox_id as string,
  kind: r.kind as TicketMailMessage['kind'],
  commentId: (r.comment_id as string) ?? null,
  recipient: r.recipient as string,
  subject: r.subject as string,
  state: r.state as TicketMailMessage['state'],
  lastError: r.last_error as string,
  createdAt: iso(r.created_at)!,
  acceptedAt: iso(r.accepted_at),
});

const keysOf = (actor: Actor) => {
  if (!actor.keys?.available) throw new ApiError('unavailable', 'Verschlüsselung ist nicht konfiguriert (CMX_INSTANCE_KEY).');
  return actor.keys;
};

async function canStart(q: Queryable, actor: Actor, ticketId: string): Promise<boolean> {
  if (actor.user.role === 'admin') return true;
  if (!actor.user.permissions.includes('tickets.write')) return false;
  return ((await q.query("SELECT record_level('ticket', $1, $2::uuid) AS l", [ticketId, actor.user.id])).rows[0]?.l ?? 0) >= 4;
}

function readInput(b: unknown): TicketInboxInput {
  if (!isRecord(b)) throw new ApiError('validation', 'Eingang erwartet.');
  const list = (v: unknown) => (Array.isArray(v) ? v.map((x) => String(x).trim().toLowerCase()).filter(Boolean) : []);
  return {
    label: String(b.label ?? '').trim(),
    address: String(b.address ?? '').trim().toLowerCase(),
    enabled: b.enabled === true,
    imapHost: String(b.imapHost ?? '').trim(),
    imapPort: Number(b.imapPort),
    imapTls: b.imapTls as TicketInboxInput['imapTls'],
    imapFolder: String(b.imapFolder ?? 'INBOX').trim() || 'INBOX',
    smtpHost: String(b.smtpHost ?? '').trim(),
    smtpPort: Number(b.smtpPort),
    smtpTls: b.smtpTls as TicketInboxInput['smtpTls'],
    username: String(b.username ?? ''),
    password: typeof b.password === 'string' && b.password !== '' ? b.password : undefined,
    fromName: String(b.fromName ?? '').trim(),
    senderPolicy: b.senderPolicy as TicketInboxInput['senderPolicy'],
    allowedSenders: [...new Set(list(b.allowedSenders))],
    responsibleUserId: typeof b.responsibleUserId === 'string' && b.responsibleUserId ? b.responsibleUserId : null,
    responsibleGroupIds: [...new Set(list(b.responsibleGroupIds))],
    autoAck: b.autoAck === true,
    expectedVersion: Number(b.expectedVersion ?? 0),
  };
}

export function registerTicketMailRoutes(r: Router, { db, config }: AppDeps): void {
  const ctx: InboundCtx = { storageDir: config.storageDir, maxUploadBytes: config.maxUploadBytes, config };

  /* ------------------------------------------------------------------ Eingänge (Administration) */
  r.get('/api/v1/ticket-inboxes', async (req) => {
    requirePerm(actorOf(req), 'settings.manage');
    return inboxDtos(db);
  });

  const save = async (req: Parameters<Parameters<Router['post']>[1]>[0], id: string | null) => {
    const actor = actorOf(req);
    requirePerm(actor, 'settings.manage');
    const input = readInput(await req.body());
    const issues = inboxIssues(input);
    if (issues.length) throw new ApiError('validation', issues[0]!.message, issues);
    const ring = keysOf(actor);
    return withTx(db, async (tx) => {
      const cur = id ? (await tx.query('SELECT * FROM ticket_inbox WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [id])).rows[0] : null;
      if (id && !cur) throw new ApiError('not_found', 'Eingang nicht gefunden.');
      if ((cur?.version ?? 0) !== input.expectedVersion) throw new ApiError('conflict', 'Der Eingang wurde inzwischen geändert. Bitte neu laden.');
      if (cur && cur.address !== input.address && (await tx.query('SELECT 1 FROM inbound_mail WHERE inbox_id = $1 LIMIT 1', [id])).rowCount)
        throw new ApiError('conflict', 'Die Adresse eines bereits verwendeten Eingangs bleibt fest. Eingang deaktivieren und für die neue Adresse neu anlegen.', [{ field: 'address', message: 'Adresse ist bereits in Gebrauch.' }]);
      if ((await tx.query('SELECT 1 FROM ticket_inbox WHERE address = $1 AND id <> $2 AND deleted_at IS NULL', [input.address, id ?? randomUUID()])).rowCount)
        throw new ApiError('conflict', 'Diese Adresse ist bereits einem Eingang zugeordnet.', [{ field: 'address', message: 'Bereits vergeben.' }]);
      if (input.responsibleUserId && !(await tx.query('SELECT 1 FROM app_user WHERE id = $1 AND active', [input.responsibleUserId])).rowCount)
        throw new ApiError('validation', 'Zuständige Person nicht gefunden.', [{ field: 'responsibleUserId', message: 'Unbekannt.' }]);
      if (input.responsibleGroupIds.some((g) => !UUID_RE.test(g)) || (input.responsibleGroupIds.length && (await tx.query("SELECT count(*)::int AS n FROM lookup_value WHERE type = 'project.group' AND id = ANY($1::uuid[])", [input.responsibleGroupIds])).rows[0].n !== input.responsibleGroupIds.length))
        throw new ApiError('validation', 'Unbekannte Projektgruppe.', [{ field: 'responsibleGroupIds', message: 'Unbekannt.' }]);
      if (!cur && input.password === undefined) throw new ApiError('validation', 'Passwort des Postfachs angeben.', [{ field: 'password', message: 'Erforderlich.' }]);
      const iid = id ?? randomUUID();
      const pwd = input.password !== undefined ? encField(ring.sharedKey(), ...PWD(iid), input.password) : (cur?.password ?? null);
      // anderes Postfach/Ordner: Startpunkt neu setzen (nie alte Nachrichten nachträglich übernehmen)
      const rebase = !cur || cur.imap_host !== input.imapHost || cur.imap_port !== input.imapPort || cur.username !== input.username || cur.imap_folder !== input.imapFolder;
      const vals = [iid, input.label, input.address, input.enabled, input.imapHost, input.imapPort, input.imapTls, input.imapFolder, input.smtpHost, input.smtpPort, input.smtpTls, input.username, pwd, input.fromName, input.senderPolicy, input.responsibleUserId, input.autoAck];
      if (cur)
        await tx.query(
          `UPDATE ticket_inbox SET label = $2, address = $3, enabled = $4, imap_host = $5, imap_port = $6, imap_tls = $7, imap_folder = $8, smtp_host = $9, smtp_port = $10, smtp_tls = $11,
             username = $12, password = $13, from_name = $14, sender_policy = $15, responsible_user_id = $16, auto_ack = $17, version = version + 1, updated_at = now()
             ${rebase ? ', uid_validity = NULL, last_uid = 0' : ''} ${input.enabled && !cur.enabled ? ", last_error = ''" : ''} WHERE id = $1`,
          vals,
        );
      else
        await tx.query(
          `INSERT INTO ticket_inbox (id, label, address, enabled, imap_host, imap_port, imap_tls, imap_folder, smtp_host, smtp_port, smtp_tls, username, password, from_name, sender_policy, responsible_user_id, auto_ack)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)`,
          vals,
        );
      await tx.query('DELETE FROM ticket_inbox_sender WHERE inbox_id = $1', [iid]);
      for (const p of input.allowedSenders) await tx.query('INSERT INTO ticket_inbox_sender (inbox_id, pattern) VALUES ($1, $2)', [iid, p]);
      await tx.query('DELETE FROM ticket_inbox_group WHERE inbox_id = $1', [iid]);
      for (const g of input.responsibleGroupIds) await tx.query('INSERT INTO ticket_inbox_group (inbox_id, group_id) VALUES ($1, $2)', [iid, g]);
      await audit(tx, actor, 'settings', iid, cur ? 'update' : 'create', `E-Mail-Eingang ${input.label} <${input.address}> ${cur ? 'geändert' : 'angelegt'}${input.enabled ? '' : ' (deaktiviert)'}${input.password !== undefined && cur ? ', Passwort neu' : ''}`);
      return (await inboxDtos(tx, 'id = $1', [iid]))[0]!;
    });
  };
  r.post('/api/v1/ticket-inboxes', (req) => save(req, null));
  r.put('/api/v1/ticket-inboxes/:id', (req) => save(req, validId(req.params.id, 'Eingang')));
  // Entfernen: Abruf und Versand enden sofort, das Passwort wird gelöscht; der Mailverlauf der Tickets bleibt
  r.delete('/api/v1/ticket-inboxes/:id', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'settings.manage');
    const id = validId(req.params.id, 'Eingang');
    await withTx(db, async (tx) => {
      const gone = (await tx.query('UPDATE ticket_inbox SET deleted_at = now(), enabled = false, password = NULL, version = version + 1, updated_at = now() WHERE id = $1 AND deleted_at IS NULL RETURNING label, address::text AS address', [id])).rows[0];
      if (!gone) throw new ApiError('not_found', 'Eingang nicht gefunden.');
      await audit(tx, actor, 'settings', id, 'delete', `E-Mail-Eingang ${gone.label} <${gone.address}> entfernt`);
    });
    return { ok: true };
  });

  const inboxRow = async (id: string) => {
    const row = (await db.query('SELECT * FROM ticket_inbox WHERE id = $1 AND deleted_at IS NULL', [id])).rows[0] as InboxRow | undefined;
    if (!row) throw new ApiError('not_found', 'Eingang nicht gefunden.');
    return row;
  };

  r.post('/api/v1/ticket-inboxes/:id/test', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'settings.manage');
    const inbox = await inboxRow(validId(req.params.id, 'Eingang'));
    const password = inboxPassword(keysOf(actor), inbox);
    const steps: string[] = [];
    try {
      const ses = await (ticketMailHooks.imap ?? ImapSession.open)({ host: inbox.imap_host, port: inbox.imap_port, tls: inbox.imap_tls, user: inbox.username, password });
      const box = await ses.examine(inbox.imap_folder);
      await ses.logout();
      steps.push(`IMAP: Anmeldung erfolgreich, Ordner „${inbox.imap_folder}“ mit ${box.exists} Nachricht(en).`);
    } catch (e) {
      return { ok: false, message: `IMAP: ${(e as Error).message}` };
    }
    try {
      await (ticketMailHooks.verify ?? verifySmtp)({ host: inbox.smtp_host, port: inbox.smtp_port, tls: inbox.smtp_tls, user: inbox.username, password, helo: inbox.address.split('@')[1] });
      steps.push('SMTP: Anmeldung erfolgreich.');
    } catch (e) {
      return { ok: false, message: `${steps.join(' ')} SMTP: ${(e as Error).message}` };
    }
    return { ok: true, message: steps.join(' ') };
  });

  r.post('/api/v1/ticket-inboxes/:id/poll', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'settings.manage');
    const id = validId(req.params.id, 'Eingang');
    await inboxRow(id);
    return pollInbox(db, keysOf(actor), ctx, id, { imap: ticketMailHooks.imap });
  });

  /* ------------------------------------------------------------------ Eingangsprotokoll */
  r.get('/api/v1/inbound-mails', async (req) => {
    requirePerm(actorOf(req), 'settings.manage');
    const state = req.query.get('state');
    if (state && !['processed', 'quarantined', 'discarded'].includes(state)) throw new ApiError('validation', 'Unbekannter Zustand.');
    return state ? inboundDtos(db, 'm.state = $1', [state]) : inboundDtos(db, 'true', []);
  });

  r.post('/api/v1/inbound-mails/:id/resolve', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'settings.manage');
    const id = validId(req.params.id, 'Nachricht');
    const b = await req.body();
    const action = isRecord(b) ? b.action : null;
    if (action === 'discard') {
      await withTx(db, async (tx) => {
        const u = await tx.query("UPDATE inbound_mail SET state = 'discarded', raw = NULL, resolved_by = $2, reason = reason || ' – verworfen' WHERE id = $1 AND state = 'quarantined'", [id, actor.user.id]);
        if (!u.rowCount) throw new ApiError('not_found', 'Zurückgestellte Nachricht nicht gefunden.');
        await audit(tx, actor, 'settings', id, 'update', 'Zurückgestellte E-Mail verworfen');
      });
    } else if (action === 'retry' || action === 'create') await reprocessInbound(db, ctx, id, action === 'create', actor);
    else throw new ApiError('validation', 'Aktion: retry, create oder discard.');
    return (await inboundDtos(db, 'm.id = $1', [id]))[0];
  });

  /* ------------------------------------------------------------------ Konversation je Ticket */
  const ticketAccess = async (q: Queryable, actor: Actor, id: string, mode: 'read' | 'write') => {
    requirePerm(actor, mode === 'read' ? 'tickets.read' : 'tickets.write');
    const t = (await q.query('SELECT id, number, subject, contact_id FROM ticket WHERE id = $1 AND deleted_at IS NULL', [id])).rows[0];
    if (!t) throw new ApiError('not_found', 'Ticket nicht gefunden.');
    await checkRowAccess(q, tickets as never, id, actor, mode);
    return t as { id: string; number: string; subject: string; contact_id: string | null };
  };

  r.get('/api/v1/tickets/:id/mail', async (req): Promise<TicketConversation> => {
    const actor = actorOf(req);
    const id = validId(req.params.id, 'Ticket');
    const t = await ticketAccess(db, actor, id, 'read');
    const suggestions = t.contact_id
      ? (
          await db.query(
            `SELECT DISTINCT lower(btrim(v)) AS v FROM (
               SELECT ch.value AS v FROM communication_channel ch JOIN contact_person p ON p.id = ch.contact_person_id WHERE p.contact_id = $1 AND ch.type = 'email'
               UNION ALL SELECT value FROM contact_channel WHERE contact_id = $1 AND type = 'email') x ORDER BY 1`,
            [t.contact_id],
          )
        ).rows
          .map((r) => r.v as string)
          .filter(isEmail)
      : [];
    return {
      inboxes: (await db.query('SELECT id, label, address::text AS address FROM ticket_inbox WHERE enabled ORDER BY label')).rows,
      contacts: (await db.query('SELECT inbox_id AS "inboxId", address::text AS address FROM ticket_mail_contact WHERE ticket_id = $1 ORDER BY address', [id])).rows,
      suggestions,
      messages: (await db.query('SELECT * FROM ticket_mail_out WHERE ticket_id = $1 ORDER BY created_at', [id])).rows.map(messageDto),
      canStart: await canStart(db, actor, id),
    };
  });

  r.post('/api/v1/tickets/:id/mail/reply', async (req) => {
    const actor = actorOf(req);
    const id = validId(req.params.id, 'Ticket');
    const b = await req.body();
    if (!isRecord(b)) throw new ApiError('validation', 'Antwort erwartet.');
    const commentId = validId(String(b.commentId ?? ''), 'Kommentar');
    const inboxId = validId(String(b.inboxId ?? ''), 'Eingang');
    const recipient = String(b.recipient ?? '').trim().toLowerCase();
    if (!isEmail(recipient)) throw new ApiError('validation', 'Ungültiger Empfänger.', [{ field: 'recipient', message: 'Gültige E-Mail-Adresse angeben.' }]);
    return withTx(db, async (tx) => {
      const t = await ticketAccess(tx, actor, id, 'write');
      const inbox = (await tx.query('SELECT * FROM ticket_inbox WHERE id = $1 AND enabled', [inboxId])).rows[0] as InboxRow | undefined;
      if (!inbox) throw new ApiError('validation', 'E-Mail-Eingang ist nicht aktiv.');
      const c = (await tx.query("SELECT id, text, external_email FROM record_comment WHERE id = $1 AND entity = 'ticket' AND entity_id = $2 AND deleted_at IS NULL AND visibility = 'public'", [commentId, id])).rows[0];
      // Altversion: nur öffentliche Antworten des Teams werden versandt – interne Inhalte nie
      if (!c || c.external_email) throw new ApiError('validation', 'Nur öffentliche Antworten des Teams können per E-Mail versandt werden.');
      const prev = (await tx.query("SELECT * FROM ticket_mail_out WHERE kind = 'reply' AND comment_id = $1 AND inbox_id = $2 AND recipient = $3", [commentId, inboxId, recipient])).rows[0];
      if (prev) return messageDto(prev);
      const known = (await tx.query('SELECT 1 FROM ticket_mail_contact WHERE inbox_id = $1 AND ticket_id = $2 AND address = $3', [inboxId, id, recipient])).rowCount;
      if (!known) {
        if (!(await canStart(tx, actor, id))) throw new ApiError('forbidden', 'Neue Empfänger erfordern die Freigabe „Verwalten“ für dieses Ticket.');
        await tx.query('INSERT INTO ticket_mail_contact (inbox_id, ticket_id, address) VALUES ($1, $2, $3)', [inboxId, id, recipient]);
      }
      const replying = (await tx.query('SELECT 1 FROM ticket_mail_thread WHERE inbox_id = $1 AND ticket_id = $2 AND inbound LIMIT 1', [inboxId, id])).rowCount;
      const outId = await enqueueOutgoing(tx, { inbox, ticketId: id, kind: 'reply', commentId, userId: actor.user.id, recipient, subject: `${replying ? 'Re: ' : ''}${ticketSubject(t.number, t.subject)}`, body: c.text });
      await audit(tx, actor, 'ticket', id, 'export', `Öffentliche Antwort per E-Mail an ${recipient} (${inbox.label})${known ? '' : ' – neuer Empfänger freigegeben'}`);
      return messageDto((await tx.query('SELECT * FROM ticket_mail_out WHERE id = $1', [outId])).rows[0]);
    });
  });
}

/* ------------------------------------------------------------------------------- Ausgang (Worker) */
const LEASE_SECONDS = 120;
const BACKOFF_MIN = [1, 5, 15, 60];
const MAX_ATTEMPTS = 5;

export interface OutTickResult {
  accepted: number;
  failed: number;
  retried: number;
  unknown: number;
}

async function failNotice(q: Queryable, row: Record<string, unknown>, title: string, text: string) {
  const uid = (row.user_id as string) ?? (await q.query('SELECT responsible_user_id FROM ticket WHERE id = $1', [row.ticket_id])).rows[0]?.responsible_user_id;
  if (uid) await notifyUser(q, uid, title, text, `#/tickets/${row.ticket_id}?module=tickets`);
}

/** Antworten/Eingangsbestätigungen versenden (Lease + SKIP LOCKED; Fehler nach DATA = unklar, nie automatisch neu) */
export async function runTicketMailOutTick(db: Db, keys: KeyRing, opts: { now?: Date; transport?: Transport; limit?: number } = {}): Promise<OutTickResult> {
  const now = opts.now ?? new Date();
  const transport = opts.transport ?? ticketMailHooks.transport ?? sendMail;
  const res: OutTickResult = { accepted: 0, failed: 0, retried: 0, unknown: 0 };
  await db.query("UPDATE ticket_mail_out SET state = 'pending', lease_token = NULL, lease_until = NULL, updated_at = now() WHERE state = 'leased' AND lease_until < $1", [now]);
  for (const x of (await db.query("UPDATE ticket_mail_out SET state = 'unknown', last_error = 'Übergabe unterbrochen', lease_token = NULL, updated_at = now() WHERE state = 'sending' AND lease_until < $1 RETURNING *", [now])).rows) {
    res.unknown++;
    await failNotice(db, x, 'Ticket-E-Mail unklar', `${x.subject} an ${x.recipient}: Übergabe unterbrochen. Kein automatischer Neuversand.`);
  }
  const token = randomUUID();
  const leased = await db.query(
    `UPDATE ticket_mail_out SET state = 'leased', lease_token = $1, lease_until = $2::timestamptz + make_interval(secs => ${LEASE_SECONDS}), updated_at = now()
     WHERE id IN (SELECT id FROM ticket_mail_out WHERE state = 'pending' AND available_at <= $2 ORDER BY available_at LIMIT $3 FOR UPDATE SKIP LOCKED) RETURNING id`,
    [token, now, opts.limit ?? 10],
  );
  for (const { id } of leased.rows) {
    const d = (await db.query('SELECT * FROM ticket_mail_out WHERE id = $1 AND lease_token = $2', [id, token])).rows[0];
    if (!d) continue;
    const finish = async (state: 'failed' | 'pending', error: string, retryAt?: Date) => {
      await db.query('UPDATE ticket_mail_out SET state = $2, last_error = $3, attempts = attempts + 1, available_at = COALESCE($4, available_at), lease_token = NULL, lease_until = NULL, updated_at = now() WHERE id = $1', [
        id,
        state,
        error.slice(0, 300),
        retryAt ?? null,
      ]);
      if (state === 'failed') {
        res.failed++;
        await failNotice(db, d, 'Ticket-E-Mail fehlgeschlagen', `${d.subject} an ${d.recipient}: ${error}`);
      } else res.retried++;
    };
    const inbox = (await db.query('SELECT * FROM ticket_inbox WHERE id = $1', [d.inbox_id])).rows[0] as InboxRow | undefined;
    const t = (await db.query('SELECT deleted_at FROM ticket WHERE id = $1', [d.ticket_id])).rows[0];
    const c = d.comment_id ? (await db.query('SELECT visibility, deleted_at FROM record_comment WHERE id = $1', [d.comment_id])).rows[0] : null;
    const block = !inbox || !inbox.enabled ? 'E-Mail-Eingang deaktiviert' : !t || t.deleted_at ? 'Ticket gelöscht' : d.kind === 'reply' && (!c || c.deleted_at || c.visibility !== 'public') ? 'Antwort gelöscht oder nicht mehr öffentlich' : '';
    if (block) {
      await finish('failed', block);
      continue;
    }
    let password = '';
    try {
      password = inboxPassword(keys, inbox!);
    } catch {
      await finish('failed', 'Passwort des Postfachs nicht lesbar (Instanzschlüssel?)');
      continue;
    }
    const go = await db.query(`UPDATE ticket_mail_out SET state = 'sending', lease_until = now() + make_interval(secs => ${LEASE_SECONDS}), updated_at = now() WHERE id = $1 AND lease_token = $2 AND state = 'leased'`, [id, token]);
    if (!go.rowCount) continue;
    try {
      await transport(
        { host: inbox!.smtp_host, port: inbox!.smtp_port, tls: inbox!.smtp_tls, user: inbox!.username, password },
        {
          from: { address: inbox!.address, name: inbox!.from_name || inbox!.label },
          to: d.recipient,
          subject: d.subject,
          text: d.body,
          light: true,
          messageId: `<${d.message_id}>`,
          inReplyTo: d.in_reply_to,
          references: d.refs ? String(d.refs).split(' ').filter(Boolean) : [],
          // Schleifenschutz: eigene Nachrichten erkennbar, Bestätigungen als automatische Antwort
          headers: { 'X-CMX-One': 'ticket', ...(d.kind === 'ack' ? { 'Auto-Submitted': 'auto-replied' } : {}) },
          attachments: [],
        },
      );
      await db.query("UPDATE ticket_mail_out SET state = 'accepted', accepted_at = now(), attempts = attempts + 1, last_error = '', lease_token = NULL, lease_until = NULL, updated_at = now() WHERE id = $1", [id]);
      res.accepted++;
    } catch (e) {
      const err = e instanceof SmtpError ? e : new SmtpError((e as Error).message, 'after_data');
      if (err.phase === 'after_data') {
        await db.query("UPDATE ticket_mail_out SET state = 'unknown', last_error = $2, attempts = attempts + 1, lease_token = NULL, lease_until = NULL, updated_at = now() WHERE id = $1", [id, err.message.slice(0, 300)]);
        res.unknown++;
        await failNotice(db, d, 'Ticket-E-Mail unklar', `${d.subject} an ${d.recipient}: ${err.message}. Kein automatischer Neuversand.`);
      } else if (err.permanent || d.attempts + 1 >= MAX_ATTEMPTS) await finish('failed', err.message);
      else await finish('pending', err.message, new Date(now.getTime() + BACKOFF_MIN[Math.min(d.attempts, BACKOFF_MIN.length - 1)]! * 60_000));
    }
  }
  return res;
}

/** Hintergrund: fällige Postfächer abrufen (Standard alle 60 s) und Ausgang versenden */
export function startTicketMailWorker(db: Db, keys: KeyRing, ctx: InboundCtx, log: (m: string) => void, everyMs = Number(process.env.CMX_MAIL_TICK_MS) || 15_000): () => void {
  const pollSeconds = Math.max(30, Number(process.env.CMX_INBOX_POLL_SECONDS) || 60);
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const due = (await db.query(`SELECT id, label FROM ticket_inbox WHERE enabled AND (last_poll_at IS NULL OR last_poll_at < now() - make_interval(secs => $1)) ORDER BY last_poll_at NULLS FIRST LIMIT 10`, [pollSeconds])).rows;
      for (const b of due) {
        const r = await pollInbox(db, keys, ctx, b.id, { imap: ticketMailHooks.imap });
        if (r.processed || r.quarantined) log(`[inbox] ${b.label}: übernommen ${r.processed}, zurückgestellt ${r.quarantined}`);
      }
      const o = await runTicketMailOutTick(db, keys);
      if (o.accepted || o.failed || o.unknown) log(`[inbox] Antworten übergeben ${o.accepted}, fehlgeschlagen ${o.failed}, unklar ${o.unknown}, erneut ${o.retried}`);
    } catch (e) {
      log(`[inbox] Worker-Fehler: ${(e as Error).message}`);
    } finally {
      running = false;
    }
  };
  const t = setInterval(() => void tick(), everyMs);
  t.unref();
  void tick();
  return () => clearInterval(t);
}
