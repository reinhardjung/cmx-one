/**
 * Verträge und Abos – automatischer Versand (Reiny 20.12.2026: pro Vertrag wählbar). Der Rechnungslauf legt die
 * Rechnung an; ist im Vertrag „Automatisch versenden“ an, erzeugt der Server das PDF wie der Browser (Briefkopf,
 * QR-Zahlteil, optional signiert), stellt es in die Versandwarteschlange der Belege (persönliche Versandeinstellungen
 * der zuständigen Person) und setzt die Rechnung auf „versendet“. Geht das nicht, bleibt sie ein Entwurf und der
 * Grund kommt in die Mitteilung.
 */
import { payrexxLinkFor } from './routes/payrexx';
import type { ServerConfig } from './config';
import {
  buildReceiptPdf,
  defaultMailSignature,
  defaultSendTime,
  fillReceiptMail,
  isFreeInvoice,
  letterheadContact,
  receiptEmails,
  receiptMail,
  sanitizeMailHtml,
  receiptMailData,
  receiptMailTemplate,
  regionTimeZone,
  sendAt,
  renderReceiptPdf,
  type Article,
  type BankAccount,
  type Contact,
  type Receipt,
  type ReceiptMailData,
  MAILBOX_PLACE,
} from '@cmx/contracts';
import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { audit } from './audit';
import type { KeyRing } from './auth/keys';
import type { Tx } from './db/pool';
import { loadRecords } from './engine/repo';
import type { Actor } from './engine/types';
import { articles, bankAccounts, contacts } from './entities';
import { serverLogo } from './agreement-logo';
import { receiptPublicUrl } from './mail/receipt-link';
import { objectPath } from './routes/files';
import { signIfEnabled } from './routes/signing';
import { loadSettings } from './routes/system';

export interface AgreementSendOpts {
  storageDir: string;
  keys: KeyRing | null;
  /** für den Payrexx-Link „Online bezahlen“ (mit API-Zugang ein fester CMX-Link je Rechnung) */
  config?: Pick<ServerConfig, 'publicOrigin' | 'payrexxApi' | 'portalOrigin'>;
}

const sha = (b: Uint8Array | string) => createHash('sha256').update(b).digest('hex');

const fmtDate = (pattern: string) => (v: string | null | undefined) => {
  if (!v) return '';
  const [y, m, d] = v.slice(0, 10).split('-');
  return pattern === 'yyyy-MM-dd' ? `${y}-${m}-${d}` : pattern === 'dd.MM.yy' ? `${d}.${m}.${y!.slice(2)}` : `${d}.${m}.${y}`;
};

/** Briefkopf-Kontakte (eigene Firma, Kunde, deren Organisationen) */
async function pdfContacts(tx: Tx, r: Receipt, actor: Actor): Promise<Contact[]> {
  const issuerId = (await tx.query('SELECT id::text FROM contact WHERE is_own_company AND kind = $1 AND deleted_at IS NULL', ['organization'])).rows.map((x) => x.id as string);
  const ids = [...new Set([...issuerId, r.contactId!])];
  const list = await loadRecords<Contact>(tx, contacts as never, ids, actor);
  const orgIds = list.map((c) => c.organizationId).filter((x): x is string => !!x && !ids.includes(x));
  return [...list, ...(orgIds.length ? await loadRecords<Contact>(tx, contacts as never, orgIds, actor) : [])];
}

/** Beleg wie im PDF aufbereitet; `logo: false`, wenn nur die Angaben gebraucht werden (E-Mail, Rechnungsseite) */
async function preparedReceipt(tx: Tx, r: Receipt, actor: Actor, opts: AgreementSendOpts, withLogo = true) {
  const settings = await loadSettings(tx);
  const all = await pdfContacts(tx, r, actor);
  const issuer = letterheadContact(r, all);
  let logo = null;
  const logoId = issuer?.photoFileId ?? issuer?.logoFileId ?? null;
  if (logoId && withLogo) {
    const f = (await tx.query('SELECT storage_key FROM file WHERE id = $1 AND deleted_at IS NULL', [logoId])).rows[0];
    if (f) logo = await readFile(objectPath(opts.storageDir, f.storage_key as string)).then(serverLogo, () => null);
  }
  const banks = r.bankAccountId ? await loadRecords<BankAccount>(tx, bankAccounts as never, [r.bankAccountId], actor) : [];
  const artIds = [...new Set(r.positions.map((p) => p.articleId).filter((x): x is string => !!x))];
  const arts = artIds.length ? await loadRecords<Article>(tx, articles as never, artIds, actor) : [];
  // Server und Instanzen in Positionen: Name und Adresse fürs PDF
  const posIds = (f: 'serverId' | 'instanceId') => [...new Set(r.positions.map((p) => p[f]).filter((x): x is string => !!x))];
  const servers = (await tx.query('SELECT id::text, name, hostname FROM server WHERE id = ANY($1::uuid[])', [posIds('serverId')])).rows as { id: string; name: string; hostname: string }[];
  const instances = (await tx.query('SELECT id::text, name, domain FROM instance WHERE id = ANY($1::uuid[])', [posIds('instanceId')])).rows as { id: string; name: string; domain: string }[];
  const labels = new Map((await tx.query('SELECT id::text, label FROM lookup_value')).rows.map((x) => [x.id as string, x.label as string]));
  const pay = opts.config && opts.keys ? await payrexxLinkFor(tx, opts.config, opts.keys, r.id) : null;
  const lookupLabel = (id: string | null | undefined) => (id ? (labels.get(id) ?? '') : '');
  const date = fmtDate(settings.dateFormat);
  const out = buildReceiptPdf(r, { contacts: all, banks, servers, instances, articles: arts, lookupLabel, date, print: settings.receiptPrint, logo, portalUrl: opts.config?.portalOrigin, ...(pay?.api ? { payrexxUrl: pay.url } : {}) });
  return { out, settings, banks, date, lookupLabel, own: all.find((c) => c.isOwnCompany && c.kind === 'organization') ?? null };
}

export async function serverReceiptPdf(tx: Tx, r: Receipt, actor: Actor, opts: AgreementSendOpts): Promise<{ bytes: Uint8Array; fileName: string } | { error: string }> {
  const { out } = await preparedReceipt(tx, r, actor, opts);
  if (out.missingIssuer) return { error: 'Keine Organisation als „Unsere Firma / Belegaussteller“ markiert' };
  const bytes = renderReceiptPdf(out.data);
  try {
    return { bytes: await signIfEnabled(tx, opts.keys, bytes, out.fileName.replace(/\.pdf$/i, '')), fileName: out.fileName };
  } catch (e) {
    return { error: `PDF-Signatur nicht möglich (${(e as Error).message})` };
  }
}

async function mailFacts(tx: Tx, r: Receipt, actor: Actor, opts: AgreementSendOpts) {
  const p = await preparedReceipt(tx, r, actor, opts, false);
  const online = opts.config && r.type === 'invoice' && r.area === 'sales' && r.origin === 'created' && r.status !== 'cancelled';
  const facts = receiptMailData(r, p.out, { banks: p.banks, date: p.date, viewUrl: online ? await receiptPublicUrl(tx, opts.config!, r.id) : null });
  return { ...p, facts };
}
/** Wichtigste Angaben einer Rechnung (Betrag, Frist, Bank, Links), wie sie in der E-Mail stehen */
export async function receiptMailFacts(tx: Tx, r: Receipt, actor: Actor, opts: AgreementSendOpts): Promise<ReceiptMailData & { company: string }> {
  const { facts, own } = await mailFacts(tx, r, actor, opts);
  return { ...facts, company: own?.companyName || own?.displayName || '' };
}
/** Fertige E-Mail zu einem Beleg: Text, Kachel mit den Angaben und Signatur (Regel 151) */
export async function receiptMailMessage(tx: Tx, r: Receipt, body: string, actor: Actor, opts: AgreementSendOpts): Promise<{ html: string; text: string }> {
  const { facts, own, settings, lookupLabel } = await mailFacts(tx, r, actor, opts);
  return receiptMail(body, facts, sanitizeMailHtml(settings.receiptMail.signature) || defaultMailSignature(own, lookupLabel));
}

export interface SendTarget {
  to: string;
  settingsVersion: number;
  fromAddress: string;
  /** Absender-Konto (Online-Shop); fehlt = persönliches Postfach der zuständigen Person */
  senderAccountId?: string;
}

/** Vorprüfung vor dem Anlegen: E-Mail des Kunden und Versandeinstellungen der zuständigen Person. Text = Grund für Entwurf. */
export async function agreementSendTarget(tx: Tx, contactId: string, actor: Actor, account: { id: string; version: number; address: string } | null = null): Promise<SendTarget | string> {
  const [contact] = await loadRecords<Contact>(tx, contacts as never, [contactId], actor);
  // Art „Rechnung“ zuerst, sonst die Standardadresse (Regel 151)
  const to = receiptEmails(contact)[0] ?? '';
  if (!to) return 'Beim Kunden ist keine E-Mail-Adresse erfasst';
  if (account) return { to, settingsVersion: account.version, fromAddress: account.address, senderAccountId: account.id };
  const s = (await tx.query("SELECT version, from_address FROM mail_settings WHERE user_id = $1 AND smtp_host <> '' AND from_address <> ''", [actor.user.id])).rows[0];
  if (!s) return `${actor.user.displayName} hat noch kein Postfach eingetragen (${MAILBOX_PLACE})`;
  return { to, settingsVersion: Number(s.version), fromAddress: String(s.from_address) };
}

/**
 * Bereits als „versendet“ angelegte Rechnung in die Versandwarteschlange stellen. Gibt null zurück, wenn das geklappt
 * hat; sonst den Grund – die Rechnung wird dann wieder zum Entwurf. `when`: „now“ = sofort, „nine“ = vor 9:00 erst um
 * 9:00 (wie der Senden-Knopf im Beleg).
 */
export async function queueAgreementInvoice(tx: Tx, r: Receipt, actor: Actor, opts: AgreementSendOpts, target: SendTarget, requestId: string, origin = 'Rechnungslauf Vertrag', when: 'now' | 'nine' = 'now'): Promise<string | null> {
  const problem = !r.bankAccountId && !isFreeInvoice(r) ? 'Keine Bankverbindung für den Zahlteil' : null;
  const pdf = problem ? { error: problem } : await serverReceiptPdf(tx, r, actor, opts);
  if ('error' in pdf) {
    await tx.query("UPDATE receipt SET status = 'draft', version = version + 1, updated_at = now() WHERE id = $1", [r.id]);
    return pdf.error;
  }
  const { subject, body } = fillReceiptMail(receiptMailTemplate((await loadSettings(tx)).receiptMail, r.type), r);
  let at: Date | null = null;
  if (when === 'nine') {
    const tz = target.senderAccountId ? regionTimeZone() : (((await tx.query('SELECT timezone FROM mail_settings WHERE user_id = $1', [actor.user.id])).rows[0]?.timezone as string | undefined) ?? regionTimeZone());
    at = sendAt(defaultSendTime(tz), tz);
  }
  const fingerprint = sha(JSON.stringify([r.id, r.version, target.to, subject, body, null, null, sha(pdf.bytes), pdf.fileName, []]));
  await tx.query(
    `INSERT INTO receipt_delivery (id, user_id, receipt_id, receipt_version, request_id, fingerprint, settings_version, recipient, subject, body, pdf_name, pdf_bytes, pdf_sha256, message_id, scheduled_at, available_at, sender_account_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $16::timestamptz, coalesce($16::timestamptz, now()), $15)`,
    [randomUUID(), actor.user.id, r.id, r.version, requestId, fingerprint, target.settingsVersion, target.to, subject, body, pdf.fileName, Buffer.from(pdf.bytes), sha(pdf.bytes), `<${randomUUID()}@${target.fromAddress.split('@')[1]}>`, target.senderAccountId ?? null, at],
  );
  await audit(tx, actor, 'receipt', r.id, 'export', `Versand ${at ? `eingeplant (${at.toISOString()})` : 'beauftragt'} an ${target.to}: ${subject} (${origin})`);
  return null;
}
