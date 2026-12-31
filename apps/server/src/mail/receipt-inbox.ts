/**
 * Belegeingang (Reiny 25.12.2026, Regel 133): Ausgewählte Postfächer werden nur gelesen. Jedes PDF in einer neuen Mail
 * wird erkannt und als Entwurf im Einkauf angelegt; das PDF liegt in Dateien → Business. Gebucht oder bezahlt wird nie
 * etwas, und was nicht sicher erkannt ist, landet in «Noch zu prüfen».
 */
import {
  moduleDefaultCurrency,
  regionTimeZone,
  ApiError,
  allowedOrUnchanged,
  cleanIban,
  currenciesFor,
  RECEIPT_TYPE_TEXT,
  receiptInboxIssues,
  receiptTotals,
  REVIEW_FOLDER,
  senderDomain,
  type Receipt,
  type ReceiptHint,
  type ReceiptInbox,
  type ReceiptInboxInput,
  type ReceiptInput,
  type ReceiptPosition,
  type ReceiptReading,
} from '@cmx/contracts';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { actorOf, type AppDeps } from '../app';
import { audit } from '../audit';
import { decField, encField, KeyRing } from '../auth/keys';
import type { ServerConfig } from '../config';
import { userActor } from '../dav/calendar-sync';
import { withTx, type Db, type Queryable, type Tx } from '../db/pool';
import { readReceiptPdf } from '../documents/receipt-reader';
import { notifyText } from '../documents/worker';
import { loadRecords, requirePerm, saveRecordTx } from '../engine/repo';
import type { Actor } from '../engine/types';
import { isRecord, UUID_RE } from '../engine/values';
import { receipts } from '../entities';
import type { Req, Router } from '../http/http';
import { moveManaged, receiptFolder, reviewFolder } from '../receipt-filing';
import { insertFile, objectPath, sanitizeFileName } from '../routes/files';
import { loadSettings } from '../routes/system';
import { ImapError, ImapSession, internalImapRoute, type ImapConfig } from './imap';
import { parseMail, type ParsedMail } from './mime';
import { guardBuffer, queueScan, VirusFound } from '../virus/guard';
import { loadMailProvision } from './provision';
import { MAX_RAW_BYTES, notifyAdmins, notifyUser, type ImapFactory } from './ticket-inbound';

type Log = (m: string) => void;
/** nur Tests: eigene Vertrauensanker für Test-Mailserver */
export const receiptInboxHooks: { imap?: ImapFactory } = {};
const PER_POLL = 10;
const MAX_PDFS = 20;
const ATTEMPTS = 3;
const PWD = (id: string) => ['receipt_inbox', 'password', id] as const;

interface Row {
  id: string;
  version: number;
  label: string;
  enabled: boolean;
  imap_host: string;
  imap_port: number;
  imap_tls: 'imaps' | 'starttls';
  imap_folder: string;
  username: string;
  password: Buffer | null;
  responsible_user_id: string | null;
  uid_validity: string | null;
  last_uid: string;
  attempts: number;
  last_poll_at: string | null;
  last_error: string;
}
const dto = (r: Row): ReceiptInbox => ({
  id: r.id,
  version: r.version,
  label: r.label,
  enabled: r.enabled,
  imapHost: r.imap_host,
  imapPort: r.imap_port,
  imapTls: r.imap_tls,
  imapFolder: r.imap_folder,
  username: r.username,
  passwordConfigured: r.password !== null,
  responsibleUserId: r.responsible_user_id,
  lastPollAt: r.last_poll_at ? new Date(r.last_poll_at).toISOString() : null,
  lastError: r.last_error,
});
const imapOf = (r: Pick<Row, 'imap_host' | 'imap_port' | 'imap_tls' | 'username'>, password: string): ImapConfig => ({ host: r.imap_host, port: r.imap_port, tls: r.imap_tls, user: r.username, password, via: internalImapRoute(r.imap_host) });
const open = (cfg: ImapConfig) => (receiptInboxHooks.imap ?? ImapSession.open)(cfg);

/* ------------------------------------------------------------------------------- Lieferant und Dubletten */
const digits = (s: string) => s.replace(/\D/g, '');
const nameKey = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]/g, '');

/** Genau ein passender Kontakt, sonst null; die eigene Firma ist nie Lieferant */
async function findSupplier(q: Queryable, r: ReceiptReading, iban: string, uids: string[], from: string): Promise<string | null> {
  const one = async (sql: string, args: unknown[]) => {
    const rows = (await q.query(`SELECT DISTINCT c.id FROM contact c ${sql} AND c.deleted_at IS NULL AND NOT c.is_own_company LIMIT 2`, args)).rows;
    return rows.length === 1 ? (rows[0].id as string) : null;
  };
  const own = !!(await q.query('SELECT 1 FROM app_user WHERE lower(email) = $1', [from])).rowCount;
  const domain = own ? null : senderDomain(from);
  const emails = `EXISTS (SELECT 1 FROM contact_channel h WHERE h.contact_id = c.id AND h.type = 'email' AND %)
    OR EXISTS (SELECT 1 FROM communication_channel h JOIN contact_person p ON p.id = h.contact_person_id WHERE p.contact_id = c.id AND h.type = 'email' AND %)`;
  return (
    (iban &&
      (await one(
        `WHERE (EXISTS (SELECT 1 FROM receipt_intake i JOIN receipt x ON x.id = i.receipt_id WHERE i.iban = $1 AND x.contact_id = c.id AND x.status <> 'draft' AND x.deleted_at IS NULL)
          OR EXISTS (SELECT 1 FROM payment_transaction t WHERE t.counterparty_iban = $1 AND t.contact_id = c.id AND t.deleted_at IS NULL))`,
        [iban],
      ))) ||
    (uids.length && (await one("WHERE regexp_replace(c.vat_number, '\\D', '', 'g') = ANY($1::text[])", [uids]))) ||
    (nameKey(r.supplier).length > 2 && (await one("WHERE regexp_replace(lower(c.display_name), '[^a-z0-9]', '', 'g') = regexp_replace(lower($1), '[^a-z0-9]', '', 'g')", [r.supplier]))) ||
    (!own && from && (await one(`WHERE (${emails.replaceAll('%', 'lower(btrim(h.value)) = $1')})`, [from]))) ||
    (domain && (await one(`WHERE (${emails.replaceAll('%', "lower(btrim(h.value)) LIKE '%@' || $1")} OR lower(c.website) ~ ('^(https?://)?(www\\.)?' || replace($1, '.', '\\.') || '(/|$)'))`, [domain]))) ||
    null
  );
}
const knownIbans = async (q: Queryable, contactId: string) =>
  (
    await q.query(
      `SELECT i.iban FROM receipt_intake i JOIN receipt r ON r.id = i.receipt_id WHERE r.contact_id = $1 AND r.status <> 'draft' AND r.deleted_at IS NULL AND i.iban <> ''
       UNION SELECT t.counterparty_iban FROM payment_transaction t LEFT JOIN payment_allocation a ON a.transaction_id = t.id LEFT JOIN receipt r ON r.id = a.receipt_id AND r.area = 'purchase'
        WHERE t.deleted_at IS NULL AND t.amount < 0 AND t.counterparty_iban <> '' AND (t.contact_id = $1 OR r.contact_id = $1)`,
      [contactId],
    )
  ).rows.map((x) => x.iban as string);

const groupIban = (s: string) => s.replace(/(.{4})(?=.)/g, '$1 ');
const chf = (n: number, currency: string) => `${currency} ${n.toFixed(2)}`;
const dmy = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`;

/* ------------------------------------------------------------------------------- Eine Mail verarbeiten */
interface Pdf {
  name: string;
  content: Buffer;
  sha: Buffer;
  /** ClamAV hat nicht geantwortet: Prüfung folgt */
  unchecked: boolean;
  reading: ReceiptReading & { readable: boolean };
}
export interface IntakeResult {
  drafts: { id: string; title: string; warn: boolean }[];
  /** nur abgelegt, kein Entwurf */
  review: string[];
}
const isPdf = (a: ParsedMail['attachments'][number]) => (a.mime === 'application/pdf' || /\.pdf$/i.test(a.name)) && a.content.subarray(0, 1024).includes('%PDF-');

/** PDFs auslesen, ohne die Datenbank zu sperren; schon bekannte Dateien fallen weg */
async function readPdfs(db: Db, config: ServerConfig, inbox: Row, mail: ParsedMail): Promise<Pdf[]> {
  const out: Pdf[] = [];
  for (const a of mail.attachments.filter(isPdf).slice(0, MAX_PDFS)) {
    const sha = createHash('sha256').update(a.content).digest();
    const known = await db.query('SELECT 1 FROM receipt_intake WHERE sha256 = $1 UNION ALL SELECT 1 FROM receipt_delivery WHERE pdf_sha256 = $2 LIMIT 1', [sha, sha.toString('hex')]);
    if (known.rowCount || out.some((p) => p.sha.equals(sha))) continue;
    const checked = await guardBuffer({ db, config, source: `Belegeingang ${inbox.label}`, by: mail.from[0]?.address }, a.content, a.name || 'Beleg.pdf').catch((e) => {
      if (e instanceof VirusFound) return null;
      throw e;
    });
    // Virus: Der Beleg wird nicht übernommen, das System-Ticket nennt Absender und Datei
    if (checked === null) continue;
    out.push({ name: a.name || 'Beleg.pdf', content: a.content, sha, unchecked: !checked, reading: await readReceiptPdf(config, a.content, { fileName: a.name, subject: mail.subject }) });
  }
  return out;
}

function dataOf(r: ReceiptReading, contactId: string | null, fileId: string, userId: string, today: string, fallbackCurrency: string): ReceiptInput {
  const type = r.type!;
  const subject = [RECEIPT_TYPE_TEXT[type], r.number, contactId ? '' : r.supplier].filter(Boolean).join(' ');
  const base = {
    area: 'purchase', type, origin: 'received', originalFileId: fileId, filingYear: null, vatIncluded: true, manualAmount: r.gross, subject, number: '', introText: '', projectId: null, contactId, billingAddressId: null,
    postalAddress: [r.supplier, ...r.supplierAddress].filter(Boolean).join('\n'), positions: [] as ReceiptPosition[], receiptDate: r.date ?? today, dueDate: type === 'invoice' ? r.dueDate : null, validUntil: null, servicePeriod: '',
    serviceFrom: r.serviceFrom, serviceTo: r.serviceTo, currency: r.currency || fallbackCurrency, bankAccountId: null, qrStandard: 'none', paidOn: null, paymentStatus: type === 'invoice' ? 'open' : 'not_recorded', paymentMethod: '', paymentReason: '',
    paymentTerms: '', status: 'draft', partialPayments: [], fileIds: [], notes: [], responsibleUserId: userId,
  } as unknown as ReceiptInput;
  if (r.vatPercent === null || r.gross === null) return base;
  // mit MWST nur, wenn genau derselbe Betrag herauskommt (Rundung auf 5 Rappen)
  const position = { id: randomUUID(), kind: 'article', title: subject, articleId: null, variantId: null, serverId: null, quantity: 1, unitPrice: r.gross, discountPercent: null, discountAmount: null, vatPercent: r.vatPercent, note: '', unitId: null, timeEntryId: null, workItemId: null, fixedProjectId: null } as unknown as ReceiptPosition;
  const withVat = { ...base, manualAmount: null, positions: [position] };
  return receiptTotals(withVat).gross === r.gross ? withVat : base;
}

async function storeMail(tx: Tx, storageDir: string, inbox: Row, mail: ParsedMail, pdfs: Pdf[], actor: Actor, written: string[]): Promise<IntakeResult> {
  const res: IntakeResult = { drafts: [], review: [] };
  const from = mail.from[0]?.address.toLowerCase() ?? '';
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: regionTimeZone() }).format(new Date());
  const ownIbans = new Set((await tx.query('SELECT iban FROM bank_account WHERE deleted_at IS NULL')).rows.map((x) => cleanIban(x.iban)));
  const ownUid = digits((await tx.query('SELECT vat_number FROM contact WHERE is_own_company AND deleted_at IS NULL')).rows[0]?.vat_number ?? '');
  const settings = await loadSettings(tx);
  const allowed = currenciesFor(settings.moduleCountries.receipts);
  const currency = moduleDefaultCurrency(settings, 'receipts');
  // ohne QR-Code zählt eine IBAN nur, wenn genau eine fremde auf dem Beleg steht
  const ibanOf = (r: ReceiptReading) => {
    const foreign = r.ibans.filter((i) => !ownIbans.has(i));
    return r.supplier || foreign.length === 1 ? (foreign[0] ?? '') : '';
  };
  const forged = /\bdmarc=fail\b/.test(mail.authResults);
  let first: { receiptId: string; folderId: string } | null = null;

  const store = async (p: Pdf, name: string): Promise<string> => {
    const key = randomUUID();
    const path = objectPath(storageDir, key);
    await mkdir(dirname(path), { recursive: true });
    written.push(path);
    await writeFile(path, p.content, { mode: 0o600 });
    if (p.unchecked) await queueScan(tx, key, name, `Belegeingang ${inbox.label}`);
    return insertFile(tx, actor, { name, mime: 'application/pdf', size: p.content.length, sha256: p.sha, key, area: 'business', folderId: null, summary: `${name} aus dem Belegeingang ${inbox.label}` });
  };
  const log = async (p: Pdf, result: 'draft' | 'attachment' | 'review' | 'duplicate', receiptId: string | null, fileId: string, hints: ReceiptHint[] = []) => {
    const id = randomUUID();
    const r = p.reading;
    await tx.query(
      `INSERT INTO receipt_intake (id, inbox_id, message_id, received_at, sender, subject, file_name, sha256, result, receipt_id, file_id, supplier, external_number, iban, reference)
       VALUES ($1, $2, $3, coalesce($4, now()), $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
      [id, inbox.id, mail.messageId ?? '', mail.date, from, mail.subject.slice(0, 500), p.name.slice(0, 255), p.sha, result, receiptId, fileId, r.supplier.slice(0, 200), r.number, ibanOf(r), r.reference],
    );
    for (const [i, h] of hints.entries()) await tx.query('INSERT INTO receipt_intake_hint (intake_id, position, tone, text) VALUES ($1, $2, $3, $4)', [id, i, h.tone, h.text]);
  };
  const toReview = async (p: Pdf, why: string, result: 'review' | 'duplicate' = 'review') => {
    const fileId = await store(p, sanitizeFileName(p.name));
    await moveManaged(tx, [fileId], await reviewFolder(tx));
    await log(p, result, null, fileId, [{ tone: 'info', text: why }]);
    res.review.push(`${p.name}: ${why}`);
  };

  // zuerst die erkannten Belege, damit Beilagen derselben Mail (AGB, Zeitnachweis) dazugehängt werden können
  for (const p of [...pdfs].sort((a, b) => Number(!!b.reading.type) - Number(!!a.reading.type))) {
    const r = p.reading;
    if (r.reminder) {
      await toReview(p, 'Mahnung oder Zahlungserinnerung');
      continue;
    }
    if (!r.type) {
      if (first) {
        const fileId = await store(p, sanitizeFileName(p.name));
        await moveManaged(tx, [fileId], first.folderId);
        await tx.query("INSERT INTO file_link (file_id, entity_type, entity_id, position) VALUES ($1, 'receipt', $2, (SELECT count(*) FROM file_link WHERE entity_type = 'receipt' AND entity_id = $2))", [fileId, first.receiptId]);
        await log(p, 'attachment', first.receiptId, fileId);
      } else await toReview(p, r.readable ? 'Belegart nicht erkannt' : 'PDF ist geschützt oder nicht lesbar');
      continue;
    }
    // Empfänger laut QR-Code ist das eigene Konto
    if (r.supplier && ownIbans.has(r.ibans[0] ?? '')) {
      await toReview(p, 'Eigene Rechnung, kein Lieferantenbeleg');
      continue;
    }
    const iban = ibanOf(r);
    const contactId = await findSupplier(tx, r, iban, r.uids.map(digits).filter((u) => u !== ownUid), from);
    if (r.number) {
      const twin = (
        await tx.query(
          `SELECT x.number FROM receipt_intake i JOIN receipt x ON x.id = i.receipt_id WHERE i.result = 'draft' AND x.deleted_at IS NULL AND x.status <> 'cancelled' AND x.type = $1 AND lower(i.external_number) = lower($2)
             AND (x.contact_id = $3 OR (i.iban <> '' AND i.iban = $4) OR (i.supplier <> '' AND lower(i.supplier) = lower($5)) OR i.sender = $6) LIMIT 1`,
          [r.type, r.number, contactId, iban, r.supplier, from],
        )
      ).rows[0];
      if (twin) {
        await toReview(p, `Vermutlich doppelt: ${RECEIPT_TYPE_TEXT[r.type]} ${r.number} ist schon als ${twin.number} erfasst`, 'duplicate');
        continue;
      }
    }

    const hints: ReceiptHint[] = [];
    const ibans = contactId && iban ? await knownIbans(tx, contactId) : [];
    if (ibans.length && !ibans.includes(iban)) hints.push({ tone: 'warn', text: `Neue IBAN: Dieser Lieferant wurde bisher auf ${ibans.slice(0, 2).map(groupIban).join(' oder ')} bezahlt. Auf dem Beleg steht ${groupIban(iban)}. Bitte vor dem Bezahlen beim Lieferanten nachfragen.` });
    if (forged) hints.push({ tone: 'warn', text: `Der Absender ${from} konnte nicht bestätigt werden. Die Mail kann gefälscht sein.` });
    if (contactId && r.gross !== null) {
      const same = (
        await tx.query("SELECT id FROM receipt WHERE deleted_at IS NULL AND area = 'purchase' AND status <> 'cancelled' AND contact_id = $1 AND type = $2 AND receipt_date = $3 AND currency = $4 LIMIT 20", [contactId, r.type, r.date ?? today, r.currency || currency])
      ).rows;
      const twin = (await loadRecords<Receipt>(tx, receipts as never, same.map((s) => s.id as string), actor)).find((s) => receiptTotals(s).gross === r.gross);
      if (twin) hints.push({ tone: 'warn', text: `Möglicherweise doppelt: ${twin.number} hat denselben Lieferanten, dasselbe Datum und denselben Betrag.` });
    }
    if (!contactId) hints.push({ tone: 'info', text: `Kein passender Kontakt gefunden${r.supplier ? ` für ${r.supplier}` : ''}. Bitte den Lieferanten wählen.` });
    if (!r.date) hints.push({ tone: 'warn', text: 'Kein Belegdatum gefunden, eingetragen ist das heutige.' });
    if (r.gross === null && ['invoice', 'credit_note', 'receipt'].includes(r.type)) hints.push({ tone: 'warn', text: 'Kein Betrag gefunden. Bitte ergänzen.' });
    else if (r.gross !== null && !r.currency) hints.push({ tone: 'warn', text: `Keine Währung gefunden, eingetragen ist ${currency}.` });

    const day = r.date ? `${r.date} ` : '';
    const name = sanitizeFileName(`${day}${[r.supplier || (mail.from[0]?.name ?? ''), r.number || RECEIPT_TYPE_TEXT[r.type]].filter(Boolean).join(' ')}`.slice(0, 150) + '.pdf');
    const fileId = await store(p, name);
    const data = dataOf(r, contactId, fileId, actor.user.id, today, currency);
    const foreign = !allowedOrUnchanged(data.currency, allowed, []) ? data.currency : null;
    const saved = (await saveRecordTx(tx, receipts, { data: foreign ? { ...data, currency } : data } as never, actor)) as Receipt;
    // Rechnungen kommen auch in Währungen, die für eigene Belege nicht eingeschaltet sind
    if (foreign) await tx.query('UPDATE receipt SET currency = $2 WHERE id = $1', [saved.id, foreign]);
    await log(p, 'draft', saved.id, fileId, hints);
    if (!r.sure) await moveManaged(tx, [fileId], await reviewFolder(tx));
    first ??= { receiptId: saved.id, folderId: r.sure ? await receiptFolder(tx, saved) : await reviewFolder(tx) };
    res.drafts.push({ id: saved.id, title: [contactId ? '' : r.supplier || from, saved.subject, r.gross === null ? '' : chf(r.gross, data.currency), r.dueDate && r.type === 'invoice' ? `fällig ${dmy(r.dueDate)}` : ''].filter(Boolean).join(', '), warn: hints.some((h) => h.tone === 'warn') });
  }
  return res;
}

export async function processReceiptMail(db: Db, config: ServerConfig, inbox: Row, raw: Buffer, uid: number): Promise<IntakeResult> {
  const mail = parseMail(raw);
  const pdfs = await readPdfs(db, config, inbox, mail);
  const written: string[] = [];
  try {
    return await withTx(db, async (tx) => {
      const actor = inbox.responsible_user_id ? await userActor(tx, inbox.responsible_user_id) : null;
      if (pdfs.length && (!actor || !['receipts.write', 'files.write'].every((p) => actor.user.permissions.includes(p as never)))) throw new Error('Die zuständige Person ist nicht aktiv oder darf keine Belege und Dateien anlegen.');
      const res = pdfs.length ? await storeMail(tx, config.storageDir, inbox, mail, pdfs, actor!, written) : { drafts: [], review: [] };
      for (const d of res.drafts) await notifyUser(tx, actor!.user.id, d.warn ? 'Neuer Beleg, bitte genau prüfen' : 'Neuer Beleg im Einkauf', d.title, `#/receipts/${d.id}?module=business`);
      if (res.review.length) await notifyUser(tx, actor!.user.id, `Neue Datei in «${REVIEW_FOLDER}»`, res.review.join('\n'), `#/files-business?module=files&folder=${await reviewFolder(tx)}`);
      await tx.query('UPDATE receipt_inbox SET last_uid = greatest(last_uid, $2), attempts = 0 WHERE id = $1', [inbox.id, uid]);
      return res;
    });
  } catch (e) {
    for (const p of written) await rm(p, { force: true });
    throw e;
  }
}

/* ------------------------------------------------------------------------------- Abruf */
export interface ReceiptPoll {
  drafts: number;
  review: number;
  message: string;
}
/** Ein Postfach abrufen (nie zweimal gleichzeitig). Der erste Abruf setzt den Startpunkt: Es zählen nur neue Mails. */
export async function pollReceiptInbox(db: Db, keys: KeyRing, config: ServerConfig, id: string): Promise<ReceiptPoll> {
  const inbox = (await db.query("UPDATE receipt_inbox SET poll_lease_until = now() + interval '60 minutes' WHERE id = $1 AND enabled AND (poll_lease_until IS NULL OR poll_lease_until < now()) RETURNING *", [id])).rows[0] as Row | undefined;
  const res: ReceiptPoll = { drafts: 0, review: 0, message: '' };
  if (!inbox) return { ...res, message: 'Das Postfach ist ausgeschaltet oder wird gerade abgerufen.' };
  let ses: Awaited<ReturnType<ImapFactory>> | null = null;
  try {
    ses = await open(imapOf(inbox, inbox.password ? decField(keys.sharedKey(), ...PWD(inbox.id), inbox.password) : ''));
    const box = await ses.examine(inbox.imap_folder);
    if (inbox.uid_validity === null || Number(inbox.uid_validity) !== box.uidValidity) {
      await db.query('UPDATE receipt_inbox SET uid_validity = $2, last_uid = $3, attempts = 0 WHERE id = $1', [inbox.id, box.uidValidity, box.uidNext ? box.uidNext - 1 : await ses.maxUid()]);
      res.message = 'Startpunkt gesetzt: Belege ab jetzt werden übernommen.';
    } else {
      const uids = (await ses.uidsAfter(Number(inbox.last_uid))).slice(0, PER_POLL);
      const sizes = await ses.sizes(uids);
      let attempts = inbox.attempts;
      for (const uid of uids) {
        const skip = async (title: string, text: string) => {
          await db.query('UPDATE receipt_inbox SET last_uid = greatest(last_uid, $2), attempts = 0 WHERE id = $1', [inbox.id, uid]);
          if (inbox.responsible_user_id) await notifyUser(db, inbox.responsible_user_id, title, text, null);
          else await notifyAdmins(db, title, text);
          attempts = 0;
        };
        if ((sizes.get(uid) ?? 0) > MAX_RAW_BYTES) {
          const head = await ses.fetch(uid, true);
          await skip('Mail zu gross für den Belegeingang', `${head ? parseMail(head).subject : ''} (${inbox.label}). Bitte den Beleg selbst erfassen.`);
          continue;
        }
        const raw = await ses.fetch(uid, false);
        if (!raw) {
          await db.query('UPDATE receipt_inbox SET last_uid = greatest(last_uid, $2) WHERE id = $1', [inbox.id, uid]);
          continue;
        }
        try {
          const r = await processReceiptMail(db, config, inbox, raw, uid);
          res.drafts += r.drafts.length;
          res.review += r.review.length;
          attempts = 0;
        } catch (e) {
          // eine Mail darf den Eingang nie blockieren: dreimal versuchen, dann melden und weiter
          if (++attempts < ATTEMPTS) {
            await db.query('UPDATE receipt_inbox SET attempts = $2 WHERE id = $1', [inbox.id, attempts]);
            throw e;
          }
          await skip('Mail im Belegeingang nicht verarbeitet', `${parseMail(raw).subject} (${inbox.label}). Bitte den Beleg selbst erfassen.`);
        }
      }
      res.message = uids.length ? `${uids.length} neue Mail(s) geprüft.` : 'Keine neuen Mails.';
    }
    await ses.logout();
    await db.query("UPDATE receipt_inbox SET last_poll_at = now(), last_error = '', poll_lease_until = NULL WHERE id = $1", [inbox.id]);
  } catch (e) {
    ses?.close();
    const msg = e instanceof ApiError || e instanceof ImapError || e instanceof Error ? e.message.slice(0, 300) : 'Abruf fehlgeschlagen.';
    await db.query('UPDATE receipt_inbox SET last_poll_at = now(), last_error = $2, poll_lease_until = NULL WHERE id = $1', [inbox.id, msg]);
    if (!inbox.last_error) await notifyAdmins(db, `Belegeingang ${inbox.label}: Abruf fehlgeschlagen`, msg, `#/receipt-inboxes/${inbox.id}`);
    res.message = msg;
  }
  if (res.drafts || res.review) notifyText();
  return res;
}

export function startReceiptInboxWorker(db: Db, config: ServerConfig, log: Log, everyMs = 30_000): () => void {
  const keys = new KeyRing(config.instanceKey);
  let running = false;
  const tick = async () => {
    if (running || !keys.available) return;
    running = true;
    try {
      for (const b of (await db.query("SELECT id, label FROM receipt_inbox WHERE enabled AND (last_poll_at IS NULL OR last_poll_at < now() - interval '2 minutes') ORDER BY last_poll_at NULLS FIRST LIMIT 10")).rows) {
        const r = await pollReceiptInbox(db, keys, config, b.id);
        if (r.drafts || r.review) log(`[belege] ${b.label}: ${r.drafts} Entwürfe, ${r.review} zu prüfen`);
      }
    } catch (e) {
      log(`[belege] Worker-Fehler: ${(e as Error).message}`);
    } finally {
      running = false;
    }
  };
  const t = setInterval(() => void tick(), everyMs);
  t.unref();
  void tick();
  return () => clearInterval(t);
}

/* ------------------------------------------------------------------------------- Einstellungen */
function readInput(b: unknown): ReceiptInboxInput {
  if (!isRecord(b)) throw new ApiError('validation', 'Postfach erwartet.');
  return {
    label: String(b.label ?? '').trim(),
    enabled: b.enabled === true,
    imapHost: String(b.imapHost ?? '').trim().toLowerCase(),
    imapPort: Number(b.imapPort),
    imapTls: b.imapTls as ReceiptInboxInput['imapTls'],
    imapFolder: String(b.imapFolder ?? '').trim() || 'INBOX',
    username: String(b.username ?? '').trim(),
    password: typeof b.password === 'string' && b.password !== '' ? b.password : undefined,
    responsibleUserId: typeof b.responsibleUserId === 'string' && UUID_RE.test(b.responsibleUserId) ? b.responsibleUserId : null,
    expectedVersion: Number(b.expectedVersion ?? 0),
  };
}

export function registerReceiptInboxRoutes(r: Router, { db, config }: AppDeps): void {
  const idOf = (req: Req) => {
    if (!UUID_RE.test(req.params.id ?? '')) throw new ApiError('not_found', 'Postfach nicht gefunden.');
    return req.params.id!.toLowerCase();
  };
  r.get('/api/v1/receipt-inboxes', async (req) => {
    requirePerm(actorOf(req), 'settings.manage');
    return (await db.query('SELECT * FROM receipt_inbox ORDER BY lower(label)')).rows.map((x) => dto(x as Row));
  });
  /** Vorschlag für neue Postfächer: der eigene Mailserver, falls eingerichtet */
  r.get('/api/v1/receipt-inboxes/defaults', async (req) => {
    requirePerm(actorOf(req), 'settings.manage');
    const own = await loadMailProvision(config.mailProvisionFile ?? undefined);
    return { imapHost: own?.imapHost ?? '', imapPort: own?.imapPort ?? 993 };
  });
  const save = async (req: Req, id: string | null) => {
    const actor = actorOf(req);
    requirePerm(actor, 'settings.manage');
    const input = readInput(await req.body());
    const issues = receiptInboxIssues(input);
    if (issues.length) throw new ApiError('validation', issues[0]!.message, issues);
    if (!actor.keys?.available) throw new ApiError('unavailable', 'Verschlüsselung ist nicht konfiguriert (CMX_INSTANCE_KEY).');
    const ring = actor.keys;
    const cur = id ? ((await db.query('SELECT * FROM receipt_inbox WHERE id = $1', [id])).rows[0] as Row | undefined) : undefined;
    if (id && !cur) throw new ApiError('not_found', 'Postfach nicht gefunden.');
    if (!input.password && !cur?.password) throw new ApiError('validation', 'Passwort des Postfachs angeben.', [{ field: 'password', message: 'Erforderlich.' }]);
    const person = await userActor(db, input.responsibleUserId!);
    if (!person || !['receipts.write', 'files.write'].every((p) => person.user.permissions.includes(p as never)))
      throw new ApiError('validation', 'Diese Person darf keine Belege oder Dateien anlegen.', [{ field: 'responsibleUserId', message: 'Braucht das Recht für Belege und Dateien.' }]);
    // Ein gespeichertes Passwort geht nie an einen anderen Server als den, für den es eingegeben wurde
    const rebase = !cur || cur.imap_host !== input.imapHost || cur.imap_port !== input.imapPort || cur.username !== input.username;
    if (rebase && !input.password) throw new ApiError('validation', 'Bitte das Passwort für das geänderte Postfach eingeben.', [{ field: 'password', message: 'Erforderlich.' }]);
    const password = input.password ?? decField(ring.sharedKey(), ...PWD(cur!.id), cur!.password!);
    // wieder eingeschaltet oder anderes Postfach: ab jetzt, nie rückwirkend
    const restart = rebase || cur!.imap_folder !== input.imapFolder || (input.enabled && !cur!.enabled);
    let start: { validity: number; uid: number } | null = null;
    if (input.enabled) {
      // gespeichert wird nur, was funktioniert
      try {
        const ses = await open(imapOf({ imap_host: input.imapHost, imap_port: input.imapPort, imap_tls: input.imapTls, username: input.username }, password));
        const box = await ses.examine(input.imapFolder);
        start = { validity: box.uidValidity, uid: box.uidNext ? box.uidNext - 1 : await ses.maxUid() };
        await ses.logout();
      } catch (e) {
        throw new ApiError('validation', `Verbindung zum Postfach nicht möglich: ${(e as Error).message}`, [{ field: 'username', message: 'Bitte Angaben prüfen.' }]);
      }
    }
    return withTx(db, async (tx) => {
      const now = id ? ((await tx.query('SELECT version FROM receipt_inbox WHERE id = $1 FOR UPDATE', [id])).rows[0]?.version as number | undefined) : 0;
      if (now !== input.expectedVersion) throw new ApiError('conflict', 'Das Postfach wurde inzwischen geändert. Bitte neu laden.');
      if ((await tx.query('SELECT 1 FROM receipt_inbox WHERE lower(imap_host) = $1 AND lower(username) = lower($2) AND imap_folder = $3 AND id <> $4', [input.imapHost, input.username, input.imapFolder, id ?? randomUUID()])).rowCount)
        throw new ApiError('conflict', 'Dieses Postfach ist schon eingetragen.', [{ field: 'username', message: 'Schon eingetragen.' }]);
      const iid = id ?? randomUUID();
      const vals = [iid, input.label, input.enabled, input.imapHost, input.imapPort, input.imapTls, input.imapFolder, input.username, encField(ring.sharedKey(), ...PWD(iid), password), input.responsibleUserId];
      await tx.query(
        cur
          ? `UPDATE receipt_inbox SET label = $2, enabled = $3, imap_host = $4, imap_port = $5, imap_tls = $6, imap_folder = $7, username = $8, password = $9, responsible_user_id = $10, last_error = '', last_poll_at = NULL,
               version = version + 1, updated_at = now() WHERE id = $1`
          : 'INSERT INTO receipt_inbox (id, label, enabled, imap_host, imap_port, imap_tls, imap_folder, username, password, responsible_user_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)',
        vals,
      );
      if (restart) await tx.query('UPDATE receipt_inbox SET uid_validity = $2, last_uid = $3, attempts = 0 WHERE id = $1', [iid, start?.validity ?? null, start?.uid ?? 0]);
      await audit(tx, actor, 'settings', iid, cur ? 'update' : 'create', `Belegeingang ${input.label} (${input.username}) ${cur ? 'geändert' : 'angelegt'}${input.enabled ? '' : ', ausgeschaltet'}`);
      return dto((await tx.query('SELECT * FROM receipt_inbox WHERE id = $1', [iid])).rows[0] as Row);
    });
  };
  r.post('/api/v1/receipt-inboxes', (req) => save(req, null));
  r.put('/api/v1/receipt-inboxes/:id', (req) => save(req, idOf(req)));
  r.delete('/api/v1/receipt-inboxes/:id', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'settings.manage');
    await withTx(db, async (tx) => {
      const gone = (await tx.query('DELETE FROM receipt_inbox WHERE id = $1 RETURNING label', [idOf(req)])).rows[0];
      if (!gone) throw new ApiError('not_found', 'Postfach nicht gefunden.');
      await audit(tx, actor, 'settings', req.params.id!, 'delete', `Belegeingang ${gone.label} entfernt`);
    });
    return { ok: true };
  });
}
