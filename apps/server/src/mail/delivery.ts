import {
  regionTimeZone,
  cleanLight,
  fillReceiptMail,
  ApiError,
  DELIVERY_STATE_TEXT,
  EVERY5MIN_MAX_RUNS,
  localToUtc,
  mailSettingsIssues,
  MAX_DELIVERY_ATTEMPTS,
  MAX_DELIVERY_PDF_BYTES,
  nextOccurrence,
  NO_MAILBOX,
  ruleIssues,
  sendIssues,
  type DeliveryAttachment,
  type DeliveryRule,
  type DeliveryRuleInput,
  type MailSettings,
  type MailSettingsInput,
  type Receipt,
  type ReceiptDelivery,
  type SendReceiptCommand,
} from '@cmx/contracts';
import { createHash, randomUUID } from 'node:crypto';
import { actorOf, type AppDeps } from '../app';
import { audit } from '../audit';
import { decField, encField, type KeyRing } from '../auth/keys';
import { withTx, type Db, type Queryable } from '../db/pool';
import { loadRecords, requirePerm } from '../engine/repo';
import type { Actor } from '../engine/types';
import { isRecord, UUID_RE } from '../engine/values';
import { readJson, type Router } from '../http/http';
import { receiptMailMessage, type AgreementSendOpts } from '../agreement-send';
import { receipts } from '../entities';
import { systemActor, userActor } from '../routes/payrexx';
import { createRecurringInvoice } from './recurring-invoice';
import { sendMail, SmtpError, type MailMessage, type SmtpConfig } from './smtp';
import { fileSentReceipts } from './sent-receipts';

/**
 * Altversion „Beleg per E-Mail versenden“ (3.5). Ein bestätigter Auftrag gilt für genau diesen Beleg (Version),
 * dieses PDF, diesen Empfänger, Betreff, Text und diese Anhänge. Sichtbar und änderbar nur für den Auftraggeber.
 */
const sha = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');
const MAX_BODY = Math.ceil((MAX_DELIVERY_PDF_BYTES + 8 * 1024 * 1024) * 1.4) + 100_000;
const PWD = (uid: string) => ['mail_settings', 'smtp_password', uid] as const;

/* ------------------------------------------------------------------------------- Einstellungen */

function settingsDto(r: Record<string, unknown> | undefined): MailSettings {
  if (!r) return { smtpHost: '', smtpPort: 587, smtpTls: 'starttls', fromAddress: '', fromName: '', smtpUser: '', passwordConfigured: false, timezone: regionTimeZone(), version: 0, configured: false };
  return {
    smtpHost: r.smtp_host as string,
    smtpPort: r.smtp_port as number,
    smtpTls: r.smtp_tls as MailSettings['smtpTls'],
    fromAddress: r.from_address as string,
    fromName: r.from_name as string,
    smtpUser: r.smtp_user as string,
    passwordConfigured: r.smtp_password !== null,
    timezone: r.timezone as string,
    version: r.version as number,
    configured: !!(r.smtp_host && r.from_address),
  };
}

const keysOf = (actor: Actor) => {
  if (!actor.keys?.available) throw new ApiError('unavailable', 'Verschlüsselung ist nicht konfiguriert (CMX_INSTANCE_KEY).');
  return actor.keys;
};

/* ------------------------------------------------------------------------------- Abbildung */
async function attachmentNames(q: Queryable, col: 'delivery_id' | 'rule_id', ids: string[]): Promise<Map<string, string[]>> {
  const m = new Map<string, string[]>();
  if (!ids.length) return m;
  const r = await q.query(`SELECT ${col} AS owner, name FROM receipt_delivery_attachment WHERE ${col} = ANY($1) ORDER BY position`, [ids]);
  for (const x of r.rows) m.set(x.owner, [...(m.get(x.owner) ?? []), x.name]);
  return m;
}
const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);

async function deliveries(q: Queryable, where: string, args: unknown[]): Promise<ReceiptDelivery[]> {
  const r = await q.query(
    `SELECT id, receipt_id, receipt_version, recipient, subject, body, pdf_name, state, scheduled_at, accepted_at, created_at, attempts, last_error, rule_id
     FROM receipt_delivery WHERE ${where} ORDER BY created_at DESC, id LIMIT 200`,
    args,
  );
  const names = await attachmentNames(q, 'delivery_id', r.rows.map((x) => x.id));
  return r.rows.map((x) => ({
    id: x.id,
    receiptId: x.receipt_id,
    receiptVersion: x.receipt_version,
    recipient: x.recipient,
    subject: x.subject,
    body: x.body,
    pdfName: x.pdf_name,
    attachments: names.get(x.id) ?? [],
    state: x.state,
    scheduledAt: iso(x.scheduled_at),
    acceptedAt: iso(x.accepted_at),
    createdAt: iso(x.created_at)!,
    attempts: x.attempts,
    error: x.last_error,
    ruleId: x.rule_id,
  }));
}

async function ruleOf(q: Queryable, userId: string, receiptId: string): Promise<DeliveryRule | null> {
  const x = (await q.query('SELECT * FROM receipt_delivery_rule WHERE user_id = $1 AND receipt_id = $2', [userId, receiptId])).rows[0];
  if (!x) return null;
  const names = await attachmentNames(q, 'rule_id', [x.id]);
  return {
    id: x.id,
    receiptId: x.receipt_id,
    receiptVersion: x.receipt_version,
    version: x.version,
    frequency: x.frequency,
    mode: x.mode,
    runs: x.runs,
    startDate: x.start_date,
    endDate: x.end_date,
    sendTime: String(x.send_time).slice(0, 5),
    timezone: x.timezone,
    to: x.recipient,
    subject: x.subject,
    body: x.body,
    nextAt: iso(x.next_at),
    lastAt: iso(x.last_at),
    state: x.state,
    lastError: x.last_error,
    pdfSha256: x.pdf_sha256,
    attachments: names.get(x.id) ?? [],
  };
}

/** Beleg muss lesbar, nicht im Papierkorb/Archiv und in der angegebenen (gespeicherten) Version sein. */
async function checkReceipt(q: Queryable, receiptId: string, version: number): Promise<void> {
  if (!UUID_RE.test(receiptId)) throw new ApiError('not_found', 'Beleg nicht gefunden.');
  const r = (await q.query('SELECT version, deleted_at, archived FROM receipt WHERE id = $1', [receiptId])).rows[0];
  if (!r || r.deleted_at) throw new ApiError('not_found', 'Beleg nicht gefunden.');
  if (r.archived) throw new ApiError('validation', 'Archivierte Belege werden nicht versendet.');
  if (r.version !== version) throw new ApiError('conflict', 'Der Beleg wurde inzwischen geändert. Bitte speichern bzw. neu laden und das PDF erneut prüfen.');
}

const decodePdf = (content: string) => {
  const b = Buffer.from(content, 'base64');
  if (b.length < 5 || b.subarray(0, 5).toString('latin1') !== '%PDF-') throw new ApiError('validation', 'Ungültige PDF-Datei.', [{ field: 'pdf', message: 'Ungültige PDF-Datei.' }]);
  return b;
};
const decodeAttachments = (list: DeliveryAttachment[]) => list.map((a) => ({ name: a.name.trim(), mime: a.mime.toLowerCase(), bytes: Buffer.from(a.content, 'base64') }));

async function insertAttachments(q: Queryable, col: 'delivery_id' | 'rule_id', id: string, list: { name: string; mime: string; bytes: Buffer }[]) {
  for (const [i, a] of list.entries()) await q.query(`INSERT INTO receipt_delivery_attachment (${col}, position, name, mime, bytes, sha256) VALUES ($1, $2, $3, $4, $5, $6)`, [id, i, a.name, a.mime, a.bytes, sha(a.bytes)]);
}

async function requireSettings(q: Queryable, userId: string) {
  const s = (await q.query('SELECT * FROM mail_settings WHERE user_id = $1', [userId])).rows[0];
  if (!s || !s.smtp_host || !s.from_address) throw new ApiError('validation', NO_MAILBOX);
  return s as { version: number; timezone: string };
}

/** Worker nach dieser Zeit wecken, statt auf den nächsten Durchgang zu warten (Senden-Knopf, Regel 151) */
let wakeWorker: (() => void) | null = null;
function wakeAfter(ms: number): void {
  setTimeout(() => wakeWorker?.(), ms).unref();
}

/* ------------------------------------------------------------------------------- Routen */
export function registerDeliveryRoutes(r: Router, { db }: AppDeps): void {
  r.get('/api/v1/mail/settings', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'receipts.read');
    return settingsDto((await db.query('SELECT * FROM mail_settings WHERE user_id = $1', [actor.user.id])).rows[0]);
  });

  r.put('/api/v1/mail/settings', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'receipts.write');
    const b = (await req.body()) as MailSettingsInput;
    if (!isRecord(b)) throw new ApiError('validation', 'Einstellungen erwartet.');
    const input: MailSettingsInput = {
      smtpHost: String(b.smtpHost ?? '').trim(),
      smtpPort: Number(b.smtpPort),
      smtpTls: b.smtpTls,
      fromAddress: String(b.fromAddress ?? '').trim(),
      fromName: String(b.fromName ?? '').trim(),
      smtpUser: String(b.smtpUser ?? ''),
      timezone: String(b.timezone ?? ''),
      password: typeof b.password === 'string' && b.password !== '' ? b.password : undefined,
      clearPassword: b.clearPassword === true,
      expectedVersion: Number(b.expectedVersion ?? 0),
    };
    const issues = mailSettingsIssues(input);
    if (issues.length) throw new ApiError('validation', issues[0]!.message, issues);
    const ring = keysOf(actor);
    return withTx(db, async (tx) => {
      const cur = (await tx.query('SELECT version FROM mail_settings WHERE user_id = $1 FOR UPDATE', [actor.user.id])).rows[0];
      if ((cur?.version ?? 0) !== input.expectedVersion) throw new ApiError('conflict', 'Die Versandeinstellungen wurden inzwischen geändert. Bitte neu laden.');
      const key = await ring.userKey(tx, actor.user.id);
      const pwd = input.password !== undefined ? encField(key, ...PWD(actor.user.id), input.password) : null;
      const pwdSql = input.password !== undefined ? '$8' : input.clearPassword ? 'NULL' : 'mail_settings.smtp_password';
      await tx.query(
        `INSERT INTO mail_settings (user_id, smtp_host, smtp_port, smtp_tls, from_address, from_name, smtp_user, smtp_password, timezone)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         ON CONFLICT (user_id) DO UPDATE SET smtp_host = $2, smtp_port = $3, smtp_tls = $4, from_address = $5, from_name = $6, smtp_user = $7,
           smtp_password = ${pwdSql}, timezone = $9, version = mail_settings.version + 1, updated_at = now()`,
        [actor.user.id, input.smtpHost, input.smtpPort, input.smtpTls, input.fromAddress, input.fromName, input.smtpUser, pwd, input.timezone],
      );
      await audit(tx, actor, 'settings', actor.user.id, cur ? 'update' : 'create', `E-Mail-Versand eingerichtet (${input.smtpHost || 'ohne Server'}${input.password !== undefined ? ', Passwort neu' : input.clearPassword ? ', Passwort gelöscht' : ''})`);
      return settingsDto((await tx.query('SELECT * FROM mail_settings WHERE user_id = $1', [actor.user.id])).rows[0]);
    });
  });

  r.get('/api/v1/receipts/:id/deliveries', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'receipts.read');
    if (!UUID_RE.test(req.params.id!)) throw new ApiError('not_found', 'Beleg nicht gefunden.');
    return deliveries(db, 'user_id = $1 AND receipt_id = $2', [actor.user.id, req.params.id]);
  });

  r.post('/api/v1/receipts/:id/deliveries', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'receipts.write');
    const b = (await readJson(req.raw, MAX_BODY)) as SendReceiptCommand;
    if (!isRecord(b)) throw new ApiError('validation', 'Versandauftrag erwartet.');
    const cmd: SendReceiptCommand = { ...b, receiptId: req.params.id!, to: String(b.to ?? '').trim(), attachments: Array.isArray(b.attachments) ? b.attachments : [] };
    const issues = sendIssues(cmd);
    if (issues.length) throw new ApiError('validation', issues[0]!.message, issues);
    const pdf = decodePdf(cmd.pdf.content);
    const atts = decodeAttachments(cmd.attachments);
    const fingerprint = sha(JSON.stringify([cmd.receiptId, cmd.receiptVersion, cmd.to, cmd.subject, cmd.body, cmd.sendLocal ?? null, cmd.timezone ?? null, sha(pdf), cmd.pdf.name, atts.map((a) => [a.name, a.mime, sha(a.bytes)])]));
    const delay = cmd.sendLocal ? 0 : (cmd.delaySeconds ?? 0);
    const saved = await withTx(db, async (tx) => {
      // dieselbe Anfrage (z. B. nach Netzfehler) liefert denselben Auftrag; abweichender Inhalt wird abgelehnt
      const prev = (await tx.query('SELECT id, fingerprint FROM receipt_delivery WHERE user_id = $1 AND request_id = $2', [actor.user.id, cmd.requestId])).rows[0];
      if (prev) {
        if (prev.fingerprint !== fingerprint) throw new ApiError('conflict', 'Diese Versandanfrage wurde bereits mit anderem Inhalt gestellt.');
        return (await deliveries(tx, 'id = $1', [prev.id]))[0]!;
      }
      await checkReceipt(tx, cmd.receiptId, cmd.receiptVersion);
      const settings = await requireSettings(tx, actor.user.id);
      const at = cmd.sendLocal ? localToUtc(cmd.sendLocal.slice(0, 10), cmd.sendLocal.slice(11), cmd.timezone!, true)! : null;
      if (at && at.getTime() < Date.now() - 60_000) throw new ApiError('validation', 'Der Versandtermin liegt in der Vergangenheit.', [{ field: 'sendLocal', message: 'Termin in der Zukunft wählen.' }]);
      const id = randomUUID();
      const domain = (await tx.query('SELECT from_address FROM mail_settings WHERE user_id = $1', [actor.user.id])).rows[0].from_address.split('@')[1];
      await tx.query(
        `INSERT INTO receipt_delivery (id, user_id, receipt_id, receipt_version, request_id, fingerprint, settings_version, recipient, subject, body, pdf_name, pdf_bytes, pdf_sha256, message_id, scheduled_at, available_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, COALESCE($15, now() + make_interval(secs => $16)))`,
        [id, actor.user.id, cmd.receiptId, cmd.receiptVersion, cmd.requestId, fingerprint, settings.version, cmd.to, cmd.subject, cleanLight(cmd.body), cmd.pdf.name, pdf, sha(pdf), `<${randomUUID()}@${domain}>`, at, delay],
      );
      await insertAttachments(tx, 'delivery_id', id, atts);
      await audit(tx, actor, 'receipt', cmd.receiptId, 'export', `Versand ${at ? `eingeplant (${at.toISOString()})` : 'beauftragt'} an ${cmd.to}: ${cmd.subject}`);
      return (await deliveries(tx, 'id = $1', [id]))[0]!;
    });
    if (!cmd.sendLocal) wakeAfter(delay * 1000 + 100);
    return saved;
  });

  r.post('/api/v1/deliveries/:id/cancel', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'receipts.write');
    if (!UUID_RE.test(req.params.id!)) throw new ApiError('not_found', 'Versandauftrag nicht gefunden.');
    return withTx(db, async (tx) => {
      const cur = (await tx.query('SELECT state, receipt_id FROM receipt_delivery WHERE id = $1 AND user_id = $2 FOR UPDATE', [req.params.id, actor.user.id])).rows[0];
      if (!cur) throw new ApiError('not_found', 'Versandauftrag nicht gefunden.');
      if (cur.state !== 'pending') throw new ApiError('conflict', `Nicht mehr abbrechbar (${DELIVERY_STATE_TEXT[cur.state as ReceiptDelivery['state']]}).`);
      await tx.query("UPDATE receipt_delivery SET state = 'cancelled', updated_at = now() WHERE id = $1", [req.params.id]);
      await audit(tx, actor, 'receipt', cur.receipt_id, 'update', 'Eingeplanten Versand abgebrochen');
      return (await deliveries(tx, 'id = $1', [req.params.id]))[0]!;
    });
  });

  r.get('/api/v1/receipts/:id/delivery-rule', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'receipts.read');
    if (!UUID_RE.test(req.params.id!)) throw new ApiError('not_found', 'Beleg nicht gefunden.');
    return { rule: await ruleOf(db, actor.user.id, req.params.id!) };
  });

  r.put('/api/v1/receipts/:id/delivery-rule', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'receipts.write');
    const b = (await readJson(req.raw, MAX_BODY)) as DeliveryRuleInput;
    if (!isRecord(b)) throw new ApiError('validation', 'Versandplan erwartet.');
    const input: DeliveryRuleInput = { ...b, to: String(b.to ?? '').trim(), endDate: b.endDate || null, attachments: Array.isArray(b.attachments) ? b.attachments : [], expectedVersion: Number(b.expectedVersion ?? 0) };
    const receiptId = req.params.id!;
    const issues = ruleIssues(input);
    if (issues.length) throw new ApiError('validation', issues[0]!.message, issues);
    if (input.frequency === 'every5min' && actor.user.role !== 'admin') throw new ApiError('validation', '„Alle 5 Minuten“ ist ein Test nur für die Administration.', [{ field: 'frequency', message: 'Nur für die Administration.' }]);
    return withTx(db, async (tx) => {
      const cur = (await tx.query('SELECT id, version FROM receipt_delivery_rule WHERE user_id = $1 AND receipt_id = $2 FOR UPDATE', [actor.user.id, receiptId])).rows[0];
      if ((cur?.version ?? 0) !== input.expectedVersion) throw new ApiError('conflict', 'Der Versandplan wurde inzwischen geändert. Bitte neu laden.');
      // Stoppen: Plan bleibt zur Nachvollziehbarkeit, wird aber nicht mehr ausgeführt
      if (input.frequency === 'never') {
        if (!cur) throw new ApiError('not_found', 'Kein Versandplan vorhanden.');
        await tx.query("UPDATE receipt_delivery_rule SET frequency = 'never', state = 'paused', next_at = NULL, version = version + 1, updated_at = now() WHERE id = $1", [cur.id]);
        await audit(tx, actor, 'receipt', receiptId, 'update', 'Wiederkehrenden Versand gestoppt');
        return (await ruleOf(tx, actor.user.id, receiptId))!;
      }
      await checkReceipt(tx, receiptId, input.receiptVersion);
      const mode = input.mode ?? 'resend';
      if (mode === 'invoice') {
        const t = (await tx.query('SELECT area, type FROM receipt WHERE id = $1', [receiptId])).rows[0];
        if (t?.area !== 'sales' || t?.type !== 'invoice') throw new ApiError('validation', 'Neue Rechnungen je Termin gehen nur aus einer Rechnung (Verkauf).', [{ field: 'mode', message: 'Nur bei Rechnungen.' }]);
      }
      const settings = await requireSettings(tx, actor.user.id);
      const pdf = decodePdf(input.pdf.content);
      const atts = decodeAttachments(input.attachments);
      const next = nextOccurrence(input, new Date());
      if (!next) throw new ApiError('validation', 'Im gewählten Zeitraum liegt kein künftiger Versandtermin.', [{ field: 'endDate', message: 'Kein künftiger Termin.' }]);
      const id = cur?.id ?? randomUUID();
      const vals = [id, actor.user.id, receiptId, input.receiptVersion, input.frequency, input.startDate, input.endDate, input.sendTime, input.timezone, input.to, input.subject, cleanLight(input.body), settings.version, input.pdf.name, pdf, sha(pdf), next, mode];
      if (cur) {
        await tx.query(
          `UPDATE receipt_delivery_rule SET receipt_version = $4, frequency = $5, start_date = $6, end_date = $7, send_time = $8, timezone = $9, recipient = $10, subject = $11, body = $12,
             settings_version = $13, pdf_name = $14, pdf_bytes = $15, pdf_sha256 = $16, next_at = $17, mode = $18, runs = 0, state = 'active', last_error = '', confirmed_at = now(), version = version + 1, updated_at = now()
           WHERE id = $1 AND user_id = $2 AND receipt_id = $3`,
          vals,
        );
        await tx.query('DELETE FROM receipt_delivery_attachment WHERE rule_id = $1', [id]);
      } else {
        await tx.query(
          `INSERT INTO receipt_delivery_rule (id, user_id, receipt_id, receipt_version, frequency, start_date, end_date, send_time, timezone, recipient, subject, body, settings_version, pdf_name, pdf_bytes, pdf_sha256, next_at, mode)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)`,
          vals,
        );
      }
      await insertAttachments(tx, 'rule_id', id, atts);
      await audit(tx, actor, 'receipt', receiptId, cur ? 'update' : 'create', `Wiederkehrender Versand (${input.frequency}${mode === 'invoice' ? ', jedes Mal neue Rechnung' : ''}) an ${input.to} bestätigt`);
      return (await ruleOf(tx, actor.user.id, receiptId))!;
    });
  });
}

/* ------------------------------------------------------------------------------- Worker */
export type Transport = (cfg: SmtpConfig, msg: MailMessage) => Promise<{ messageId: string }>;
const LEASE_SECONDS = 120;
const BACKOFF_MIN = [1, 5, 15, 60];

async function notify(q: Queryable, userId: string, receiptId: string, title: string, body: string) {
  await q.query('INSERT INTO notification (id, user_id, title, body, href) VALUES ($1, $2, $3, $4, $5)', [randomUUID(), userId, title, body.slice(0, 500), `#/receipts/${receiptId}?module=business`]);
}

/** Fällige Versandpläne → je höchstens ein Auftrag; verpasste Termine werden übersprungen. */
async function scheduleRules(db: Db, now: Date, opts: { keys: KeyRing; storageDir?: string; config?: AgreementSendOpts['config'] }): Promise<number> {
  let created = 0;
  for (;;) {
    const done = await withTx(db, async (tx) => {
      const x = (await tx.query("SELECT * FROM receipt_delivery_rule WHERE state = 'active' AND next_at <= $1 ORDER BY next_at LIMIT 1 FOR UPDATE SKIP LOCKED", [now])).rows[0];
      if (!x) return true;
      const rec = (await tx.query('SELECT version, deleted_at, archived FROM receipt WHERE id = $1', [x.receipt_id])).rows[0];
      const set = (await tx.query('SELECT version, from_address FROM mail_settings WHERE user_id = $1', [x.user_id])).rows[0];
      const block =
        !rec || rec.deleted_at ? 'Beleg im Papierkorb' : rec.archived ? 'Beleg archiviert' : rec.version !== x.receipt_version ? 'Beleg wurde geändert' : !set || set.version !== x.settings_version ? 'Versandeinstellungen geändert' : '';
      if (block) {
        await tx.query("UPDATE receipt_delivery_rule SET state = 'blocked', last_error = $2, updated_at = now() WHERE id = $1", [x.id, block]);
        await notify(tx, x.user_id, x.receipt_id, 'Wiederkehrender Versand angehalten', `${x.subject}: ${block}. Bitte den Versandplan prüfen und erneut bestätigen.`);
        return false;
      }
      const due = new Date(x.next_at);
      const id = randomUUID();
      const next = nextOccurrence({ frequency: x.frequency, startDate: x.start_date, endDate: x.end_date, sendTime: String(x.send_time).slice(0, 5), timezone: x.timezone }, new Date(Math.max(now.getTime(), due.getTime())));
      // Neue Rechnung je Termin (Vorlage = dieser Beleg); sonst das bestätigte PDF
      let target = { receiptId: x.receipt_id as string, version: x.receipt_version as number, subject: x.subject as string, pdfName: x.pdf_name as string, pdf: x.pdf_bytes as Buffer, sha: x.pdf_sha256 as string, body: x.body as string };
      if (x.mode === 'invoice') {
        const inv = opts.storageDir === undefined ? 'Rechnungserstellung im Versand nicht verfügbar' : await createRecurringInvoice(tx, x, due, next, { storageDir: opts.storageDir, keys: opts.keys, config: opts.config });
        if (typeof inv === 'string') {
          await tx.query("UPDATE receipt_delivery_rule SET state = 'blocked', last_error = $2, updated_at = now() WHERE id = $1", [x.id, inv]);
          await notify(tx, x.user_id, x.receipt_id, 'Wiederkehrende Rechnung angehalten', `${x.subject}: ${inv}. Bitte prüfen und den Versandplan erneut bestätigen.`);
          return false;
        }
        const r = inv.receipt;
        const bytes = Buffer.from(inv.pdf.bytes);
        // Vorlage mit Platzhaltern (Regel 151); ältere Pläne ohne Platzhalter behalten „Nummer Betreff“
        const mail = fillReceiptMail({ subject: x.subject, body: x.body }, r);
        target = { receiptId: r.id, version: r.version, subject: mail.subject !== x.subject ? mail.subject : `${r.number} ${r.subject}`.trim(), body: mail.body, pdfName: inv.pdf.fileName, pdf: bytes, sha: sha(bytes) };
      }
      await tx.query(
        `INSERT INTO receipt_delivery (id, user_id, receipt_id, receipt_version, request_id, fingerprint, rule_id, settings_version, recipient, subject, body, pdf_name, pdf_bytes, pdf_sha256, message_id, scheduled_at, available_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, now())`,
        [id, x.user_id, target.receiptId, target.version, `rule:${x.id}:${due.toISOString()}`, target.sha, x.id, x.settings_version, x.recipient, target.subject, target.body, target.pdfName, target.pdf, target.sha, `<${randomUUID()}@${set.from_address.split('@')[1]}>`, due],
      );
      await tx.query('INSERT INTO receipt_delivery_attachment (delivery_id, position, name, mime, bytes, sha256) SELECT $1, position, name, mime, bytes, sha256 FROM receipt_delivery_attachment WHERE rule_id = $2', [id, x.id]);
      // Testlauf „alle 5 Minuten“: endet nach EVERY5MIN_MAX_RUNS Versänden
      const runs = Number(x.runs) + 1;
      const capped = x.frequency === 'every5min' && runs >= EVERY5MIN_MAX_RUNS;
      const keep = next && !capped;
      await tx.query(`UPDATE receipt_delivery_rule SET last_at = $2, next_at = $3, runs = $4, state = ${keep ? "'active'" : "'finished'"}, updated_at = now() WHERE id = $1`, [x.id, due, keep ? next : null, runs]);
      if (capped) await notify(tx, x.user_id, x.receipt_id, 'Testlauf beendet', `${x.subject}: „Alle 5 Minuten“ endet nach ${EVERY5MIN_MAX_RUNS} Versänden.`);
      created++;
      return false;
    });
    if (done) return created;
  }
}

export interface TickResult {
  scheduled: number;
  accepted: number;
  failed: number;
  retried: number;
  unknown: number;
}

/** Ein begrenzter Worker-Lauf (Scheduler + Versand). Sicher bei mehreren Prozessen (Lease + SKIP LOCKED). */
export async function runDeliveryTick(db: Db, keys: KeyRing, opts: { now?: Date; transport?: Transport; limit?: number; storageDir?: string; config?: AgreementSendOpts['config'] } = {}): Promise<TickResult> {
  const now = opts.now ?? new Date();
  const transport = opts.transport ?? sendMail;
  const res: TickResult = { scheduled: 0, accepted: 0, failed: 0, retried: 0, unknown: 0 };
  res.scheduled = await scheduleRules(db, now, { keys, storageDir: opts.storageDir, config: opts.config });

  // abgelaufene Leases: vor der Übergabe zurück in die Warteschlange, während der Übergabe → unklar (nie automatisch neu)
  await db.query("UPDATE receipt_delivery SET state = 'pending', lease_token = NULL, lease_until = NULL, updated_at = now() WHERE state = 'leased' AND lease_until < $1", [now]);
  const lost = await db.query(
    "UPDATE receipt_delivery SET state = 'unknown', last_error = 'Übergabe unterbrochen', lease_token = NULL, updated_at = now() WHERE state = 'sending' AND lease_until < $1 RETURNING rule_id, user_id, receipt_id, subject",
    [now],
  );
  for (const x of lost.rows) {
    res.unknown++;
    if (x.rule_id) await db.query("UPDATE receipt_delivery_rule SET state = 'blocked', last_error = 'SMTP-Annahme unklar' WHERE id = $1", [x.rule_id]);
    await notify(db, x.user_id, x.receipt_id, 'Versand unklar', `${x.subject}: Die Übergabe an SMTP wurde unterbrochen. Kein automatischer Neuversand.`);
  }

  const token = randomUUID();
  const leased = await db.query(
    `UPDATE receipt_delivery SET state = 'leased', lease_token = $1, lease_until = $2::timestamptz + make_interval(secs => ${LEASE_SECONDS}), updated_at = now()
     WHERE id IN (SELECT id FROM receipt_delivery WHERE state = 'pending' AND available_at <= $2 ORDER BY available_at LIMIT $3 FOR UPDATE SKIP LOCKED)
     RETURNING id`,
    [token, now, opts.limit ?? 10],
  );

  for (const { id } of leased.rows) {
    const d = (await db.query('SELECT * FROM receipt_delivery WHERE id = $1 AND lease_token = $2', [id, token])).rows[0];
    if (!d) continue;
    const finish = async (state: 'failed' | 'pending', error: string, retryAt?: Date) => {
      await db.query(
        `UPDATE receipt_delivery SET state = $2, last_error = $3, attempts = attempts + 1, available_at = COALESCE($4, available_at), lease_token = NULL, lease_until = NULL, updated_at = now() WHERE id = $1`,
        [id, state, error.slice(0, 300), retryAt ?? null],
      );
      if (state === 'failed') {
        res.failed++;
        if (d.rule_id) await db.query("UPDATE receipt_delivery_rule SET state = 'blocked', last_error = $2 WHERE id = $1 AND state = 'active'", [d.rule_id, error.slice(0, 100)]);
        await notify(db, d.user_id, d.receipt_id, 'Versand fehlgeschlagen', `${d.subject} an ${d.recipient}: ${error}`);
      } else res.retried++;
    };
    // Bindung erneut prüfen: Beleg, Einstellungen
    const rec = (await db.query('SELECT version, deleted_at, archived FROM receipt WHERE id = $1', [d.receipt_id])).rows[0];
    // Bestellungen des Online-Shops gehen vom Absender-Konto des Shops aus (Regel 146), alles andere vom persönlichen Postfach
    const s = (d.sender_account_id ? await db.query('SELECT * FROM sender_account WHERE id = $1', [d.sender_account_id]) : await db.query('SELECT * FROM mail_settings WHERE user_id = $1', [d.user_id])).rows[0];
    const block = !rec || rec.deleted_at ? 'Beleg im Papierkorb' : rec.archived ? 'Beleg archiviert' : rec.version !== d.receipt_version ? 'Beleg wurde nach dem Auftrag geändert' : !s || (!d.sender_account_id && s.version !== d.settings_version) ? 'Versandeinstellungen wurden geändert' : '';
    if (block) {
      await finish('failed', block);
      continue;
    }
    let password = '';
    try {
      if (s.smtp_password) password = d.sender_account_id ? decField(keys.sharedKey(), 'sender_account', 'smtp_password', s.id, s.smtp_password) : decField(await keys.userKey(db, d.user_id), 'mail_settings', 'smtp_password', d.user_id, s.smtp_password);
    } catch {
      await finish('failed', 'SMTP-Passwort nicht lesbar (Instanzschlüssel?)');
      continue;
    }
    // Kachel, Links und Signatur entstehen erst jetzt, damit jeder Weg (Knopf, Plan, Verträge, Shop, NetScan) gleich aussieht
    let mail: { text: string; html?: string; light?: boolean } = { text: d.body, light: true };
    try {
      const actor = (await userActor(db, d.user_id)) ?? (await systemActor(db));
      const [r] = await loadRecords<Receipt>(db as never, receipts as never, [d.receipt_id], actor);
      if (r) mail = await receiptMailMessage(db as never, r, d.body, actor, { storageDir: opts.storageDir ?? '', keys, config: opts.config });
    } catch (e) {
      await finish(d.attempts + 1 >= MAX_DELIVERY_ATTEMPTS ? 'failed' : 'pending', `E-Mail nicht aufbereitet: ${(e as Error).message}`, new Date(now.getTime() + 60_000));
      continue;
    }
    // leased → sending atomar (mit Lease-Prüfung); ab hier gilt ein Abbruch als unklar
    const go = await db.query(
      `UPDATE receipt_delivery SET state = 'sending', lease_until = now() + make_interval(secs => ${LEASE_SECONDS}), updated_at = now() WHERE id = $1 AND lease_token = $2 AND state = 'leased'`,
      [id, token],
    );
    if (!go.rowCount) continue;
    const atts = (await db.query('SELECT name, mime, bytes FROM receipt_delivery_attachment WHERE delivery_id = $1 ORDER BY position', [id])).rows;
    try {
      await transport(
        { host: s.smtp_host, port: s.smtp_port, tls: s.smtp_tls, user: s.smtp_user, password },
        {
          from: { address: s.from_address, name: s.from_name },
          to: d.recipient,
          subject: d.subject,
          ...mail,
          messageId: d.message_id,
          attachments: [{ name: d.pdf_name, mime: 'application/pdf', content: d.pdf_bytes }, ...atts.map((a) => ({ name: a.name, mime: a.mime, content: a.bytes }))],
        },
      );
      await db.query("UPDATE receipt_delivery SET state = 'accepted', accepted_at = now(), attempts = attempts + 1, last_error = '', lease_token = NULL, lease_until = NULL, updated_at = now() WHERE id = $1", [id]);
      res.accepted++;
    } catch (e) {
      const err = e instanceof SmtpError ? e : new SmtpError((e as Error).message, 'after_data');
      if (err.phase === 'after_data') {
        await db.query("UPDATE receipt_delivery SET state = 'unknown', last_error = $2, attempts = attempts + 1, lease_token = NULL, lease_until = NULL, updated_at = now() WHERE id = $1", [id, err.message.slice(0, 300)]);
        res.unknown++;
        if (d.rule_id) await db.query("UPDATE receipt_delivery_rule SET state = 'blocked', last_error = 'SMTP-Annahme unklar' WHERE id = $1", [d.rule_id]);
        await notify(db, d.user_id, d.receipt_id, 'Versand unklar', `${d.subject} an ${d.recipient}: ${err.message}. Kein automatischer Neuversand.`);
      } else if (err.permanent || d.attempts + 1 >= MAX_DELIVERY_ATTEMPTS) await finish('failed', err.message);
      else await finish('pending', err.message, new Date(now.getTime() + BACKOFF_MIN[Math.min(d.attempts, BACKOFF_MIN.length - 1)]! * 60_000));
    }
  }
  return res;
}

/** Hintergrund-Worker im Serverprozess (alle 15 s, Ende über die zurückgegebene Funktion). */
export function startDeliveryWorker(db: Db, keys: KeyRing, log: (m: string) => void, opts: { storageDir?: string; config?: AgreementSendOpts['config'] } = {}, everyMs = Number(process.env.CMX_MAIL_TICK_MS) || 15_000): () => void {
  let running = false;
  let again = false;
  const tick = async () => {
    if (running) return void (again = true);
    running = true;
    try {
      const r = await runDeliveryTick(db, keys, opts);
      if (opts.storageDir) await fileSentReceipts(db, opts.storageDir, log);
      if (r.accepted || r.failed || r.unknown || r.scheduled) log(`[mail] geplant ${r.scheduled}, übergeben ${r.accepted}, fehlgeschlagen ${r.failed}, unklar ${r.unknown}, erneut ${r.retried}`);
    } catch (e) {
      log(`[mail] Worker-Fehler: ${(e as Error).message}`);
    } finally {
      running = false;
      if (again) {
        again = false;
        void tick();
      }
    }
  };
  wakeWorker = () => void tick();
  const t = setInterval(() => void tick(), everyMs);
  t.unref();
  void tick();
  return () => {
    clearInterval(t);
    wakeWorker = null;
  };
}
