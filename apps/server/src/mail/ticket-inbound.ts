import { joinLight, lightFromPlain, ApiError, REPLY_MARKER, senderAllowed, TICKET_NUMBER_RE, ticketSubject } from '@cmx/contracts';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { audit } from '../audit';
import { decField, type KeyRing } from '../auth/keys';
import { withTx, type Db, type Queryable, type Tx } from '../db/pool';
import { statusColumns } from '../entities';
import { enqueueText } from '../documents/worker';
import { BLOCKED_EXT, objectPath, sanitizeFileName } from '../routes/files';
import { ImapError, ImapSession, type ImapConfig } from './imap';
import type { ServerConfig } from '../config';
import { guardBuffer, queueScan, VirusFound } from '../virus/guard';
import { parseMail, stripQuoted, type ParsedMail } from './mime';

/**
 * Altversion „E-Mail-Eingang“ (5.7): Abruf per IMAP (nur lesend) und Verarbeitung nach den Regeln der Altversion.
 * Eindeutige Zuordnung oder Quarantäne – nie willkürlich. Keine Berechtigung allein aufgrund der Absenderadresse:
 * Antworten auf ein Ticket nur von freigegebenen Gesprächspartnern, neue Tickets nur nach Absenderregel.
 */
export const sha = (s: string | Buffer) => createHash('sha256').update(s).digest('hex');
/** grösser: nur Kopf abrufen und zurückstellen (Original bleibt im Postfach) */
export const MAX_RAW_BYTES = 30 * 1024 * 1024;
const MAX_ATTACHMENTS = 20;
const MAX_ATTACHMENT_TOTAL = 50 * 1024 * 1024;
const PER_POLL = 25;
const ACK_PER_HOUR = 3;

export interface InboxRow {
  id: string;
  label: string;
  address: string;
  enabled: boolean;
  imap_host: string;
  imap_port: number;
  imap_tls: 'imaps' | 'starttls';
  imap_folder: string;
  smtp_host: string;
  smtp_port: number;
  smtp_tls: 'starttls' | 'smtps';
  username: string;
  password: Buffer | null;
  from_name: string;
  sender_policy: 'any' | 'allowlist';
  responsible_user_id: string | null;
  auto_ack: boolean;
  uid_validity: string | null;
  last_uid: string;
  last_error: string;
}

export interface InboundCtx {
  storageDir: string;
  maxUploadBytes: number;
  config: ServerConfig;
}

/** Anhänge vor der Transaktion auf Viren prüfen: 'found' = nicht übernehmen, 'later' = übernehmen und vormerken */
export async function scanAttachments(db: Db, ctx: InboundCtx, raw: Buffer | null, inbox: Pick<InboxRow, 'label'>): Promise<('ok' | 'found' | 'later')[]> {
  if (!raw || !ctx.config.clamav) return [];
  const mail = parseMail(raw);
  const out: ('ok' | 'found' | 'later')[] = [];
  for (const a of mail.attachments.slice(0, MAX_ATTACHMENTS)) {
    out.push(
      await guardBuffer({ db, config: ctx.config, source: `E-Mail-Eingang ${inbox.label}`, by: mail.from[0]?.address }, a.content, a.name || 'Anhang').then(
        (checked) => (checked ? ('ok' as const) : ('later' as const)),
        (e) => {
          if (e instanceof VirusFound) return 'found' as const;
          throw e;
        },
      ),
    );
  }
  return out;
}

export const inboxPassword = (keys: KeyRing, inbox: Pick<InboxRow, 'id' | 'password'>) => (inbox.password ? decField(keys.sharedKey(), 'ticket_inbox', 'password', inbox.id, inbox.password) : '');

export async function notifyUser(q: Queryable, userId: string, title: string, body: string, href: string | null) {
  await q.query('INSERT INTO notification (id, user_id, title, body, href) VALUES ($1, $2, $3, $4, $5)', [randomUUID(), userId, title.slice(0, 200), body.slice(0, 500), href]);
}
export async function notifyAdmins(q: Queryable, title: string, body: string, href: string | null = null) {
  for (const { id } of (await q.query("SELECT id FROM app_user WHERE role = 'admin' AND active")).rows) await notifyUser(q, id, title, body, href);
}

/* ------------------------------------------------------------------------------- Ausgang vormerken */
export async function enqueueOutgoing(
  tx: Queryable,
  o: { inbox: Pick<InboxRow, 'id' | 'address'>; ticketId: string; kind: 'reply' | 'ack'; commentId?: string | null; inboundId?: string | null; userId?: string | null; recipient: string; subject: string; body: string },
): Promise<string> {
  const domain = o.inbox.address.split('@')[1] ?? 'localhost';
  const messageId = `${randomUUID()}@${domain}`;
  const thread = (await tx.query('SELECT message_id, inbound FROM ticket_mail_thread WHERE inbox_id = $1 AND ticket_id = $2 ORDER BY created_at DESC LIMIT 10', [o.inbox.id, o.ticketId])).rows;
  const inReplyTo = thread.find((t) => t.inbound)?.message_id ?? null;
  const refs = thread.map((t) => t.message_id as string).reverse();
  const id = randomUUID();
  const ticket = (await tx.query('SELECT number FROM ticket WHERE id = $1', [o.ticketId])).rows[0];
  const text = joinLight([REPLY_MARKER, o.body.trim(), `-- \nTicket ${ticket?.number ?? ''}`], 1);
  await tx.query(
    `INSERT INTO ticket_mail_out (id, inbox_id, ticket_id, kind, comment_id, inbound_id, user_id, recipient, subject, body, message_id, in_reply_to, refs)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
    [id, o.inbox.id, o.ticketId, o.kind, o.commentId ?? null, o.inboundId ?? null, o.userId ?? null, o.recipient, o.subject.slice(0, 255), text, messageId, inReplyTo, refs.join(' ')],
  );
  // Zuordnung vor dem Versand festhalten: Antworten darauf landen sicher beim Ticket
  await tx.query('INSERT INTO ticket_mail_thread (inbox_id, message_key, ticket_id, message_id, inbound) VALUES ($1, $2, $3, $4, false) ON CONFLICT DO NOTHING', [o.inbox.id, sha(messageId), o.ticketId, messageId]);
  return id;
}

/* ------------------------------------------------------------------------------- Verarbeitung */
export interface MessageMeta {
  uidValidity: number;
  uid: number;
  size: number;
  /** Nachricht zu gross: nur Kopf vorhanden */
  headerOnly: boolean;
}

interface Outcome {
  state: 'processed' | 'quarantined' | 'discarded';
  reason: string;
  ticketId: string | null;
}

/**
 * Eine Nachricht in einer Transaktion verarbeiten. `existingId`: erneute Verarbeitung einer zurückgestellten Nachricht;
 * `force`: Administration übernimmt ausdrücklich als neues Ticket (Zuordnungs-, Empfänger- und Absenderregeln entfallen).
 * Geschriebene Dateien werden in `written` gesammelt, damit der Aufrufer sie bei einem Abbruch entfernt.
 */
export async function processMessage(
  tx: Tx,
  ctx: InboundCtx,
  inbox: InboxRow,
  raw: Buffer | null,
  meta: MessageMeta,
  opts: { existingId?: string; force?: boolean; actor?: import('../engine/types').Actor; written: string[]; viruses?: ('ok' | 'found' | 'later')[] },
): Promise<Outcome> {
  const parsed: ParsedMail | null = raw ? parseMail(raw) : null;
  const sender = parsed?.from.length === 1 ? parsed.from[0]!.address : '';
  const senderName = parsed?.from[0]?.name ?? '';
  const messageId = parsed?.messageId ?? null;
  const messageKey = sha(messageId ?? `uid:${inbox.id}:${meta.uidValidity}:${meta.uid}`);
  const id = opts.existingId ?? randomUUID();
  const subject = parsed?.subject ?? '';

  const record = async (o: Outcome): Promise<Outcome> => {
    const keepRaw = o.state === 'quarantined' && raw && !meta.headerOnly ? raw : null;
    if (opts.existingId)
      await tx.query('UPDATE inbound_mail SET state = $2, reason = $3, ticket_id = $4, raw = $5, resolved_by = $6, sender = $7, subject = $8 WHERE id = $1', [
        id,
        o.state,
        o.reason.slice(0, 500),
        o.ticketId,
        keepRaw,
        opts.actor?.user.id ?? null,
        sender,
        subject.slice(0, 500),
      ]);
    else
      await tx.query(
        `INSERT INTO inbound_mail (id, inbox_id, uid_validity, uid, message_key, message_id, sender, subject, size_bytes, state, reason, ticket_id, raw)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
        [id, inbox.id, meta.uidValidity, meta.uid, messageKey, messageId, sender, subject.slice(0, 500), Math.min(meta.size, 2_000_000_000), o.state, o.reason.slice(0, 500), o.ticketId, keepRaw],
      );
    return o;
  };
  const quarantine = (reason: string) => record({ state: 'quarantined', reason, ticketId: null });

  if (!parsed || meta.headerOnly) return quarantine(`Nachricht zu gross (${Math.round(meta.size / 1024 / 1024)} MB). Original bleibt im Postfach.`);
  // doppelte Verarbeitung verhindern (gleiche Message-ID bereits übernommen)
  const dup = (await tx.query("SELECT ticket_id FROM inbound_mail WHERE inbox_id = $1 AND message_key = $2 AND state = 'processed' AND id <> $3 LIMIT 1", [inbox.id, messageKey, id])).rows[0];
  if (dup && !opts.force) return record({ state: 'discarded', reason: 'Bereits verarbeitet (gleiche Message-ID).', ticketId: dup.ticket_id });
  if (parsed.problems.length && !opts.force) return quarantine('Mailinhalt ist unvollständig oder ungültig.');

  const inboxAddrs = (await tx.query('SELECT id, address::text AS address, enabled FROM ticket_inbox WHERE deleted_at IS NULL')).rows as { id: string; address: string; enabled: boolean }[];
  if (!opts.force) {
    const hits = inboxAddrs.filter((b) => b.enabled && parsed.recipients.includes(b.address.toLowerCase()));
    if (hits.length !== 1 || hits[0]!.id !== inbox.id) return quarantine('Empfängeradresse fehlt oder ist mehrdeutig.');
    if (!sender || inboxAddrs.some((b) => b.address.toLowerCase() === sender)) return quarantine('Absender ungültig oder E-Mail-Schleife.');
    if ((parsed.autoSubmitted && parsed.autoSubmitted !== 'no') || ['bulk', 'list', 'junk', 'auto_reply'].includes(parsed.precedence) || parsed.cmxMarker || parsed.listId || parsed.returnPath === '<>')
      return quarantine('Automatische Nachricht, Verteiler oder Schleife.');
  }
  const body = parsed.text;
  if (!body && !parsed.attachments.length && !opts.force) return quarantine('Nachricht enthält keinen lesbaren Inhalt.');

  // Zuordnung: Message-ID-Kette, sonst Ticketnummer im Betreff (nur zusammen mit freigegebenem Absender)
  let ticketId: string | null = null;
  if (!opts.force) {
    const refs = [...new Set([...parsed.inReplyTo, ...parsed.references])];
    const found = refs.length ? (await tx.query('SELECT DISTINCT ticket_id FROM ticket_mail_thread WHERE inbox_id = $1 AND message_key = ANY($2::text[])', [inbox.id, refs.map(sha)])).rows : [];
    if (found.length > 1) return quarantine('Antwort verweist auf mehrere Tickets.');
    ticketId = found[0]?.ticket_id ?? null;
    if (!ticketId) {
      const num = TICKET_NUMBER_RE.exec(subject)?.[1];
      if (num) ticketId = (await tx.query('SELECT id FROM ticket WHERE number = $1', [num])).rows[0]?.id ?? null;
      if (num && !ticketId) return quarantine(`Ticketnummer ${num} ist unbekannt.`);
    }
    if (refs.length && !ticketId) return quarantine('Antwortreferenz ist unbekannt.');
  }

  // Anhänge prüfen und in der Dateiablage (Bereich Support) speichern
  const notes: string[] = [];
  const storeAttachments = async (tid: string) => {
    let total = 0;
    for (const [i, a] of parsed.attachments.entries()) {
      let name: string;
      try {
        name = sanitizeFileName(a.name);
      } catch {
        name = `Anhang-${i + 1}`;
      }
      if (i >= MAX_ATTACHMENTS) {
        notes.push(`Weitere Anhänge ab „${name}“ nicht übernommen (höchstens ${MAX_ATTACHMENTS}).`);
        break;
      }
      if (BLOCKED_EXT.test(name)) {
        notes.push(`Anhang „${name}“ aus Sicherheitsgründen nicht übernommen.`);
        continue;
      }
      if (opts.viruses?.[i] === 'found') {
        notes.push(`Anhang „${name}“ enthält einen Virus, nicht übernommen.`);
        continue;
      }
      if (a.content.length > ctx.maxUploadBytes || total + a.content.length > MAX_ATTACHMENT_TOTAL) {
        notes.push(`Anhang „${name}“ zu gross, nicht übernommen.`);
        continue;
      }
      total += a.content.length;
      const fid = randomUUID();
      const key = randomUUID();
      const path = objectPath(ctx.storageDir, key);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, a.content, { mode: 0o600, flag: 'wx' });
      opts.written.push(path);
      await tx.query(
        `INSERT INTO file (id, name, mime_type, size_bytes, sha256, storage_key, area, created_by, updated_by) VALUES ($1, $2, $3, $4, $5, $6, 'support', $7, $7)`,
        [fid, name, a.mime, a.content.length, createHash('sha256').update(a.content).digest(), key, opts.actor?.user.id ?? null],
      );
      if (opts.viruses?.[i] === 'later') await queueScan(tx, key, name, `E-Mail-Eingang ${inbox.label}`);
      await enqueueText(tx, fid, 1); // 6.4 Volltextsuche auch für Anhänge (Verarbeitung im Hintergrund)
      await tx.query(
        "INSERT INTO file_link (file_id, entity_type, entity_id, position) VALUES ($1, 'ticket', $2, (SELECT coalesce(max(position) + 1, 0) FROM file_link WHERE entity_type = 'ticket' AND entity_id = $2))",
        [fid, tid],
      );
    }
    if (notes.length) notes.push('Das Original bleibt im Postfach.');
  };
  const rememberThread = async (tid: string) => {
    if (messageId) await tx.query('INSERT INTO ticket_mail_thread (inbox_id, message_key, ticket_id, message_id, inbound) VALUES ($1, $2, $3, $4, true) ON CONFLICT DO NOTHING', [inbox.id, sha(messageId), tid, messageId]);
  };

  if (ticketId) {
    // Antwort auf bestehendes Ticket
    const t = (await tx.query('SELECT id, number, subject, responsible_user_id, deleted_at FROM ticket WHERE id = $1', [ticketId])).rows[0];
    if (!t || t.deleted_at) return quarantine('Ticket ist gelöscht.');
    const allowed = (await tx.query('SELECT 1 FROM ticket_mail_contact WHERE inbox_id = $1 AND ticket_id = $2 AND address = $3', [inbox.id, ticketId, sender])).rowCount;
    if (!allowed) return quarantine(`Absender ist für Ticket ${t.number} nicht freigegeben.`);
    await storeAttachments(ticketId);
    const text = lightFromPlain([stripQuoted(body, REPLY_MARKER) || '(Ohne Text)', ...(notes.length ? ['', ...notes.map((n) => `[${n}]`)] : [])].join('\n').slice(0, 20000)).slice(0, 20000);
    await tx.query("INSERT INTO record_comment (id, entity, entity_id, author_user_id, text, visibility, external_email, inbound_id) VALUES ($1, 'ticket', $2, NULL, $3, 'public', $4, $5)", [randomUUID(), ticketId, text, sender, id]);
    await tx.query('UPDATE ticket SET updated_at = now() WHERE id = $1', [ticketId]);
    await rememberThread(ticketId);
    await audit(tx, null, 'ticket', ticketId, 'update', `Kundenantwort per E-Mail von ${sender} (${inbox.label})`);
    if (t.responsible_user_id) await notifyUser(tx, t.responsible_user_id, `Kundenantwort zu ${t.number}`, `${sender}: ${t.subject}`, `#/tickets/${ticketId}?module=tickets`);
    return record({ state: 'processed', reason: `Kundenantwort zu ${t.number}`, ticketId });
  }

  // Neues Ticket
  if (!opts.force && inbox.sender_policy === 'allowlist') {
    const list = (await tx.query('SELECT pattern::text AS p FROM ticket_inbox_sender WHERE inbox_id = $1', [inbox.id])).rows.map((r) => r.p as string);
    if (!senderAllowed(sender, list)) return quarantine('Absender ist für neue Tickets nicht zugelassen.');
  }
  const tid = randomUUID();
  const contacts = sender
    ? (
        await tx.query(
          `SELECT DISTINCT x.contact_id FROM (
             SELECT p.contact_id, ch.value FROM communication_channel ch JOIN contact_person p ON p.id = ch.contact_person_id WHERE ch.type = 'email'
             UNION ALL SELECT contact_id, value FROM contact_channel WHERE type = 'email') x
             JOIN contact c ON c.id = x.contact_id
            WHERE lower(btrim(x.value)) = $1 AND c.deleted_at IS NULL LIMIT 2`,
          [sender],
        )
      ).rows
    : [];
  const st = await statusColumns(tx, 'project.ticketStatus', { status: 'open', statusId: null }, null);
  const from = sender ? `\n\n— ${senderName ? `${senderName} <${sender}>` : sender}` : '';
  // Fremder Text bleibt Text, auch wenn er wie HTML beginnt (Regel 102)
  const description = lightFromPlain(`${body || '(Ohne Text)'}${from}`.slice(0, 100_000));
  const number = (
    await tx.query(
      `INSERT INTO ticket (id, subject, description, status, status_id, priority, contact_id, responsible_user_id, group_id) VALUES ($1, $2, $3, $4, $5, 'normal', $6, $7, (SELECT id FROM lookup_value WHERE type = 'ticket.group' AND normalized = 'support' AND active)) RETURNING number`,
      [tid, (subject || '(Ohne Betreff)').slice(0, 255), description, st.status, st.status_id, contacts.length === 1 ? contacts[0].contact_id : null, inbox.responsible_user_id],
    )
  ).rows[0].number as string;
  await storeAttachments(tid);
  if (notes.length) await tx.query('UPDATE ticket SET description = $2 WHERE id = $1', [tid, joinLight([description, notes.map((n) => `[${n}]`).join('\n')], 1)]);
  // Zuständigkeit legt die Administration im Eingang fest (Projektgruppen erhalten „Bearbeiten“)
  for (const { group_id } of (await tx.query('SELECT group_id FROM ticket_inbox_group WHERE inbox_id = $1', [inbox.id])).rows)
    await tx.query("INSERT INTO record_grant (entity, record_id, subject_type, subject_id, level) VALUES ('ticket', $1, 'group', $2, 'edit') ON CONFLICT DO NOTHING", [tid, group_id]);
  if (sender) await tx.query('INSERT INTO ticket_mail_contact (inbox_id, ticket_id, address) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [inbox.id, tid, sender]);
  await rememberThread(tid);
  await audit(tx, opts.actor ?? null, 'ticket', tid, 'create', `${number} per E-Mail (${inbox.label}) von ${sender || 'unbekannt'} angelegt${opts.force ? ' – aus der Quarantäne übernommen' : ''}`);
  const recipients = inbox.responsible_user_id
    ? [inbox.responsible_user_id]
    : (await tx.query('SELECT DISTINCT m.user_id FROM ticket_inbox_group g JOIN project_group_member m ON m.group_id = g.group_id WHERE g.inbox_id = $1 LIMIT 50', [inbox.id])).rows.map((r) => r.user_id as string);
  for (const u of recipients) await notifyUser(tx, u, `Neues Ticket ${number}`, `${sender}: ${subject || '(Ohne Betreff)'}`, `#/tickets/${tid}?module=tickets`);
  // Eingangsbestätigung mit Ticketnummer (begrenzt je Absender gegen Schleifen)
  if (inbox.auto_ack && sender && !opts.force) {
    const recent = (await tx.query("SELECT count(*)::int AS n FROM ticket_mail_out WHERE inbox_id = $1 AND kind = 'ack' AND recipient = $2 AND created_at > now() - interval '1 hour'", [inbox.id, sender])).rows[0].n as number;
    if (recent < ACK_PER_HOUR)
      await enqueueOutgoing(tx, {
        inbox,
        ticketId: tid,
        kind: 'ack',
        inboundId: id,
        recipient: sender,
        subject: `Eingangsbestätigung ${ticketSubject(number, subject || '(Ohne Betreff)')}`,
        body: `Guten Tag\n\nIhre Nachricht ist bei uns eingegangen. Ihre Ticketnummer lautet ${number}.\nUm weitere Informationen zu ergänzen, antworten Sie bitte direkt auf diese E-Mail.\n\nFreundliche Grüsse\n${inbox.from_name || inbox.label}`,
      });
  }
  // Datensatz zuerst schreiben (Fremdschlüssel der Eingangsbestätigung)
  return record({ state: 'processed', reason: `Neues Ticket ${number}`, ticketId: tid });
}

/* ------------------------------------------------------------------------------- Abruf */
export type ImapFactory = (cfg: ImapConfig) => Promise<Pick<ImapSession, 'examine' | 'uidsAfter' | 'maxUid' | 'sizes' | 'fetch' | 'logout' | 'close'>>;

export interface PollResult {
  processed: number;
  quarantined: number;
  message: string;
}

/** Datei-Rückbau bei abgebrochener Transaktion */
async function inTx<T>(db: Db, fn: (tx: Tx, written: string[]) => Promise<T>): Promise<T> {
  const written: string[] = [];
  try {
    return await withTx(db, (tx) => fn(tx, written));
  } catch (e) {
    for (const p of written) await rm(p, { force: true });
    throw e;
  }
}

/**
 * Ein Postfach abrufen (Lease: nie zwei Abrufe gleichzeitig). Erster Abruf setzt den Startpunkt: nur Nachrichten,
 * die nach der Aktivierung eintreffen, werden übernommen. Jede Nachricht in eigener Transaktion inkl. Abrufstand.
 */
export async function pollInbox(db: Db, keys: KeyRing, ctx: InboundCtx, inboxId: string, opts: { imap?: ImapFactory; force?: boolean } = {}): Promise<PollResult> {
  const lease = await db.query(
    `UPDATE ticket_inbox SET poll_lease_until = now() + interval '10 minutes' WHERE id = $1 AND enabled AND (poll_lease_until IS NULL OR poll_lease_until < now()) RETURNING *`,
    [inboxId],
  );
  const inbox = lease.rows[0] as InboxRow | undefined;
  if (!inbox) return { processed: 0, quarantined: 0, message: 'Eingang ist deaktiviert oder wird gerade abgerufen.' };
  const res: PollResult = { processed: 0, quarantined: 0, message: '' };
  let ses: Awaited<ReturnType<ImapFactory>> | null = null;
  try {
    const cfg: ImapConfig = { host: inbox.imap_host, port: inbox.imap_port, tls: inbox.imap_tls, user: inbox.username, password: inboxPassword(keys, inbox) };
    ses = await (opts.imap ?? ImapSession.open)(cfg);
    const box = await ses.examine(inbox.imap_folder);
    const known = inbox.uid_validity === null ? null : Number(inbox.uid_validity);
    if (known !== box.uidValidity) {
      const start = box.uidNext ? box.uidNext - 1 : await ses.maxUid();
      await db.query('UPDATE ticket_inbox SET uid_validity = $2, last_uid = $3 WHERE id = $1', [inbox.id, box.uidValidity, start]);
      res.message = known === null ? 'Startpunkt gesetzt: Nachrichten ab jetzt werden übernommen.' : 'Postfach wurde neu angelegt (UIDVALIDITY geändert): Startpunkt neu gesetzt.';
      if (known !== null) await notifyAdmins(db, `E-Mail-Eingang ${inbox.label}`, res.message);
    } else {
      const uids = (await ses.uidsAfter(Number(inbox.last_uid))).slice(0, PER_POLL);
      const sizes = await ses.sizes(uids);
      for (const uid of uids) {
        const size = sizes.get(uid) ?? 0;
        const headerOnly = size > MAX_RAW_BYTES;
        const raw = await ses.fetch(uid, headerOnly);
        const meta: MessageMeta = { uidValidity: box.uidValidity, uid, size: size || raw?.length || 0, headerOnly: headerOnly || !raw };
        let out: Outcome;
        try {
          const viruses = await scanAttachments(db, ctx, headerOnly ? null : raw, inbox);
          out = await inTx(db, async (tx, written) => {
            const seen = await tx.query('SELECT 1 FROM inbound_mail WHERE inbox_id = $1 AND uid_validity = $2 AND uid = $3', [inbox.id, box.uidValidity, uid]);
            const o = seen.rowCount ? { state: 'discarded' as const, reason: '', ticketId: null } : await processMessage(tx, ctx, inbox, raw, meta, { written, viruses });
            await tx.query('UPDATE ticket_inbox SET last_uid = greatest(last_uid, $2) WHERE id = $1', [inbox.id, uid]);
            return o;
          });
        } catch (e) {
          // Verarbeitungsfehler blockieren den Eingang nie: zurückstellen (Original bleibt erhalten) und weiter
          out = await inTx(db, async (tx) => {
            await tx.query(
              `INSERT INTO inbound_mail (id, inbox_id, uid_validity, uid, message_key, size_bytes, state, reason, raw) VALUES ($1, $2, $3, $4, $5, $6, 'quarantined', $7, $8)
               ON CONFLICT (inbox_id, uid_validity, uid) DO NOTHING`,
              [randomUUID(), inbox.id, box.uidValidity, uid, sha(`uid:${inbox.id}:${box.uidValidity}:${uid}`), meta.size, `Verarbeitungsfehler: ${String((e as Error).message).slice(0, 200)}`, raw && !headerOnly ? raw : null],
            );
            await tx.query('UPDATE ticket_inbox SET last_uid = greatest(last_uid, $2) WHERE id = $1', [inbox.id, uid]);
            return { state: 'quarantined' as const, reason: '', ticketId: null };
          });
        }
        if (out.state === 'processed') res.processed++;
        if (out.state === 'quarantined') res.quarantined++;
      }
      res.message = uids.length ? `${uids.length} Nachricht(en) abgerufen.` : 'Keine neuen Nachrichten.';
      if (res.quarantined) await notifyAdmins(db, `E-Mail-Eingang ${inbox.label}`, `${res.quarantined} Nachricht(en) zurückgestellt – bitte im Eingangsprotokoll prüfen.`);
    }
    await ses.logout();
    await db.query("UPDATE ticket_inbox SET last_poll_at = now(), last_error = '', poll_lease_until = NULL WHERE id = $1", [inbox.id]);
    return res;
  } catch (e) {
    ses?.close();
    const msg = e instanceof ImapError ? e.message : String((e as Error).message ?? e).replace(/[^\x20-\x7eÀ-ſ]/g, '').slice(0, 300) || 'Abruf fehlgeschlagen.';
    await db.query('UPDATE ticket_inbox SET last_poll_at = now(), last_error = $2, poll_lease_until = NULL WHERE id = $1', [inbox.id, msg]);
    if (!inbox.last_error) await notifyAdmins(db, `E-Mail-Eingang ${inbox.label}: Abruf fehlgeschlagen`, msg);
    return { ...res, message: msg };
  }
}

/** Zurückgestellte Nachricht erneut verarbeiten bzw. als neues Ticket übernehmen */
export async function reprocessInbound(db: Db, ctx: InboundCtx, inboundId: string, force: boolean, actor: import('../engine/types').Actor): Promise<Outcome> {
  const src = (await db.query("SELECT m.raw, b.label FROM inbound_mail m JOIN ticket_inbox b ON b.id = m.inbox_id WHERE m.id = $1 AND m.state = 'quarantined'", [inboundId])).rows[0];
  const viruses = src ? await scanAttachments(db, ctx, src.raw, src) : [];
  return inTx(db, async (tx, written) => {
    const m = (await tx.query("SELECT * FROM inbound_mail WHERE id = $1 AND state = 'quarantined' FOR UPDATE", [inboundId])).rows[0];
    if (!m) throw new ApiError('not_found', 'Zurückgestellte Nachricht nicht gefunden.');
    if (!m.raw) throw new ApiError('validation', 'Das Original liegt nur im Postfach vor (zu gross). Bitte dort bearbeiten und hier verwerfen.');
    const inbox = (await tx.query('SELECT * FROM ticket_inbox WHERE id = $1', [m.inbox_id])).rows[0] as InboxRow;
    const o = await processMessage(tx, ctx, inbox, m.raw, { uidValidity: Number(m.uid_validity), uid: Number(m.uid), size: m.size_bytes, headerOnly: false }, { existingId: m.id, force, actor, written, viruses });
    await audit(tx, actor, 'settings', m.id, 'update', `Zurückgestellte E-Mail ${force ? 'als neues Ticket übernommen' : 'erneut verarbeitet'}: ${o.state === 'processed' ? o.reason : `weiterhin zurückgestellt (${o.reason})`}`);
    return o;
  });
}
