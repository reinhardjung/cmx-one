/**
 * Einverständnis des Kunden vor einem Scan (28.12.2026, Reiny, Regeln 123 und 150), gleich für NetScan und WebScan: Link öffnen,
 * wählen, ob es nur für diesen Scan oder auch für künftige gilt, mit dem Finger unterschreiben, bestätigen. Beim NetScan gibt
 * erst das den Link zum Skript frei, beim WebScan lässt sich der Scan erst danach starten. Der Nachweis entsteht als PDF
 * und steht beim Scan, nicht am Kontakt. Nur beim WebScan merkt sich CMX für 7 Tage, von welcher öffentlichen IP der Link
 * geöffnet wurde (29.12.2026, Regel 169): ein Vorschlag für den nächsten Scan, nie Teil des Einverständnisses.
 */
import {
  ApiError, CONSENT_DAYS, CONSENT_IP_DAYS, CONSENT_LINK_DAYS, consentMail, consentNoticeMail, consentProofHtml, CONSENT_SCOPE_TEXT, consentSmsText, consentText, isIpv4, NO_SYSTEM_MAILBOX, regionTimeZone, validSignature,
  type ConsentScope, type NetscanConsent, type ScanConsent, type WebscanConsent,
} from '@cmx/contracts';
import { randomUUID } from 'node:crypto';
import { agreementActor } from './agreements';
import { audit } from './audit';
import type { KeyRing } from './auth/keys';
import type { ServerConfig } from './config';
import { withTx, type Db, type Queryable, type Tx } from './db/pool';
import type { Actor } from './engine/types';
import { isRecord, UUID_RE } from './engine/values';
import { contactNameSql } from './entities';
import { senderHooks, systemMailbox } from './mail/senders';
import { sendMail } from './mail/smtp';
import { druckePdf, legeAb, NETSCAN_FOLDER } from './netscan/create';
import { netscanTargets } from './netscan/requests';
import { sendSms } from './routes/sms';
import { webscanLog } from './webscan/customer';
import type { WebscanOrder } from './webscan/input';

type Config = Pick<ServerConfig, 'storageDir' | 'publicOrigin'>;
type Row = Record<string, unknown>;
export const WEBSCAN_FOLDER = 'WebScans';

const when = (d: unknown) => (d ? new Date(d as string).toISOString() : null);
const dateText = (d: unknown) => new Date(d as string).toLocaleDateString('de-CH', { timeZone: regionTimeZone(), day: '2-digit', month: '2-digit', year: 'numeric' });
const timeText = (d: unknown) => `${dateText(d)}, ${new Date(d as string).toLocaleTimeString('de-CH', { timeZone: regionTimeZone(), hour: '2-digit', minute: '2-digit' })} Uhr`;

/** Name der eigenen Firma, wie ihn die öffentlichen Seiten nennen */
export async function ownCompany(q: Queryable): Promise<string> {
  const c = (await q.query(`SELECT company_name, display_name FROM contact WHERE is_own_company AND kind = 'organization' AND deleted_at IS NULL LIMIT 1`)).rows[0];
  return (c?.company_name || c?.display_name || '') as string;
}
/** Kunden müssen zustimmen, die eigene Firma nicht */
export async function consentRequired(q: Queryable, contactId: string | null): Promise<boolean> {
  return !(contactId && (await q.query('SELECT 1 FROM contact WHERE id = $1 AND is_own_company', [contactId])).rowCount);
}

/** Felder von `k` (scan_consent) mit der PDF-Datei `kf`, als JSON-freie Spalten für andere Abfragen */
export const CONSENT_COLS = 'k.id::text AS k_id, k.scope AS k_scope, k.signer AS k_signer, k.signed_at AS k_signed_at, kf.id::text AS k_file_id, kf.name AS k_file_name';
export const CONSENT_FILE = 'LEFT JOIN file kf ON kf.id = k.file_id AND kf.deleted_at IS NULL';
export const consentDto = (r: Row): ScanConsent => ({
  id: r.k_id as string,
  scope: r.k_scope as ConsentScope | null,
  signer: r.k_signer as string,
  signedAt: when(r.k_signed_at),
  file: r.k_file_id ? { id: r.k_file_id as string, name: r.k_file_name as string } : null,
});

/* ------------------------------------------------------------------------------- NetScan */

/** Unterschrift zu diesem Netzscan, sonst ein Dauer-Einverständnis desselben Kunden */
async function netRow(q: Queryable, requestId: string, contactId: string | null): Promise<Row | undefined> {
  if (!contactId) return undefined;
  return (
    await q.query(
      `SELECT ${CONSENT_COLS}, k.net_scan_request_id::text AS request_id FROM scan_consent k ${CONSENT_FILE}
        WHERE k.kind = 'net' AND k.contact_id = $2 AND k.signed_at IS NOT NULL AND k.revoked_at IS NULL AND (k.net_scan_request_id = $1 OR k.scope = 'always')
        ORDER BY (k.net_scan_request_id = $1) DESC NULLS LAST, k.signed_at DESC LIMIT 1`,
      [requestId, contactId],
    )
  ).rows[0];
}
export async function netConsent(q: Queryable, requestId: string, contactId: string | null): Promise<NetscanConsent> {
  const r = await netRow(q, requestId, contactId);
  return { ...(r ? consentDto(r) : { id: null, scope: null, signer: '', signedAt: null, file: null }), required: await consentRequired(q, contactId) };
}
/** Darf der Link das Skript hergeben? `standing` = Datum eines Einverständnisses aus einem früheren Netzscan */
export async function netReleased(q: Queryable, requestId: string, contactId: string | null): Promise<{ ok: boolean; standing: string }> {
  const r = await netRow(q, requestId, contactId);
  if (r) return { ok: true, standing: r.request_id === requestId ? '' : dateText(r.k_signed_at) };
  return { ok: !(await consentRequired(q, contactId)), standing: '' };
}
/**
 * Ein Dauer-Einverständnis gilt nur für das Netz von damals. Welches Netz es ist, weiss CMX erst mit dem Ergebnis: Hinweis
 * für den Verlauf, wenn es ein anderes war; '' = dasselbe oder eigens unterschrieben.
 */
export async function netMismatch(q: Queryable, requestId: string, contactId: string | null, scanId: string): Promise<string> {
  const r = await netRow(q, requestId, contactId);
  if (!r || r.request_id === requestId) return '';
  // Router erkennt das Netz am sichersten, viele Netze haben dieselbe Adresse
  const [now, first] = await Promise.all(
    [['s.id = $1', scanId], ['s.id = (SELECT scan_id FROM net_scan_request WHERE id = $1)', r.request_id]].map(async ([where, id]) => (await q.query(`SELECT s.router_mac AS mac, n.cidr FROM net_scan s JOIN net_network n ON n.id = s.network_id WHERE ${where}`, [id])).rows[0] as { mac: string; cidr: string } | undefined),
  );
  if (!now || !first || (now.mac && first.mac ? now.mac === first.mac : now.cidr === first.cidr)) return '';
  return `Achtung, anderes Netzwerk als beim Einverständnis vom ${dateText(r.k_signed_at)}: Bitte neu unterschreiben lassen`;
}

/* ------------------------------------------------------------------------------- WebScan */

const WEB = `SELECT ${CONSENT_COLS}, k.*, k.id::text, coalesce((SELECT ${contactNameSql('c')} FROM contact c WHERE c.id = k.contact_id), '') AS customer,
    EXISTS (SELECT 1 FROM web_scan w WHERE w.consent_id = k.id AND w.state = 'done') AS used
  FROM scan_consent k ${CONSENT_FILE}`;
/** gilt für einen weiteren Scan: dauerhaft, oder für einen einzigen, der weder läuft noch einen vollständigen Bericht hat */
const USABLE = `k.kind = 'web' AND k.signed_at IS NOT NULL AND k.revoked_at IS NULL AND (k.scope = 'always'
    OR (k.signed_at > now() - interval '${CONSENT_DAYS} days' AND NOT EXISTS (SELECT 1 FROM web_scan w WHERE w.consent_id = k.id AND (w.state IN ('waiting', 'running') OR (w.state = 'done' AND NOT w.blocked)))))`;
const OPEN = "k.kind = 'web' AND k.signed_at IS NULL AND k.token_expires_at > now()";
const linkOf = (config: Pick<ServerConfig, 'publicOrigin'>, token: unknown) => `${config.publicOrigin}/netscan/${token as string}`;

async function webDto(q: Queryable, config: Pick<ServerConfig, 'publicOrigin'>, r: Row): Promise<WebscanConsent> {
  const emails = r.scope === 'always' && r.used && r.contact_id ? (await netscanTargets(q, r.contact_id as string)).emails.map((e) => e.value) : null;
  return {
    ...consentDto(r),
    id: r.id as string,
    notify: emails && (emails.includes(r.sent_to as string) ? (r.sent_to as string) : (emails[0] ?? '')),
    url: r.signed_at ? null : linkOf(config, r.token),
    seenIp: r.seen_ip && !(r.ips as string[]).includes(r.seen_ip as string) ? (r.seen_ip as string) : null,
  };
}

export type ConsentScopeOf = Pick<WebscanOrder, 'contactId' | 'domains'> & { ips: string[] };
/** unterschrieben und gültig; mit `open` ersatzweise ein offener Link für genau denselben Auftrag */
export async function webConsent(q: Queryable, config: Pick<ServerConfig, 'publicOrigin'>, x: ConsentScopeOf, open = false): Promise<WebscanConsent | null> {
  const same = 'k.contact_id = $1 AND k.ips @> $2 AND k.domains @> $3';
  const args = [x.contactId, x.ips, x.domains];
  let r = (await q.query(`${WEB} WHERE ${USABLE} AND ${same} ORDER BY (k.scope = 'always') DESC, k.signed_at DESC LIMIT 1`, args)).rows[0];
  if (!r && open) r = (await q.query(`${WEB} WHERE ${OPEN} AND ${same} AND k.ips <@ $2 AND k.domains <@ $3 ORDER BY k.created_at DESC LIMIT 1`, args)).rows[0];
  return r ? webDto(q, config, r) : null;
}
/** Einverständnis, mit dem ein Scan gestartet wurde */
export async function webConsentById(q: Queryable, config: Pick<ServerConfig, 'publicOrigin'>, id: string): Promise<WebscanConsent | null> {
  const r = (await q.query(`${WEB} WHERE k.id = $1`, [id])).rows[0];
  return r ? webDto(q, config, r) : null;
}

/** Link für genau diese Adressen und Domains; gibt es dafür schon ein Einverständnis oder einen offenen Link, gilt der */
export async function createWebConsent(db: Db, config: Pick<ServerConfig, 'publicOrigin'>, actor: Actor, scanId: string, x: WebscanOrder & { ips: string[] }): Promise<void> {
  await withTx(db, async (tx) => {
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`scan_consent:${x.contactId}`]);
    if (await webConsent(tx, config, x, true)) return;
    await tx.query(
      `INSERT INTO scan_consent (id, kind, contact_id, web_scan_id, target_server_id, targets, ips, domains, token, token_expires_at, created_by)
       SELECT $1, 'web', $2, w.id, w.target_server_id, $4, $5, $6, $7, now() + make_interval(days => ${CONSENT_LINK_DAYS}), $8 FROM web_scan w WHERE w.id = $3`,
      [randomUUID(), x.contactId, scanId, x.targets, x.ips, x.domains, randomUUID(), actor.user.id],
    );
    await audit(tx, actor, 'webscan', scanId, 'update', `Einverständnis angefragt: ${[...x.ips, ...x.domains].join(', ')}`);
  });
}

type SmsConfig = Pick<ServerConfig, 'publicOrigin' | 'smslyUrl'>;
/** Nachricht an eine Adresse, die beim Kontakt steht; auch für den Bericht des WebScans */
export async function sendToContact(db: Db, keys: KeyRing, config: SmsConfig, actor: Actor, contactId: string, via: 'email' | 'sms', to: string, build: () => Promise<{ mail: (from: string) => { subject: string; text: string }; sms: string }>): Promise<void> {
  const mailbox = via === 'email' ? await systemMailbox(db, keys, 'reports') : null;
  if (via === 'email' && !mailbox) throw new ApiError('unavailable', NO_SYSTEM_MAILBOX);
  const t = await netscanTargets(db, contactId);
  if (!(via === 'email' ? t.emails : t.mobiles).some((x) => x.value === to)) throw new ApiError('validation', 'Diese Adresse steht nicht beim Kontakt.');
  const text = await build();
  try {
    if (mailbox) await (senderHooks.transport ?? sendMail)(mailbox.cfg, { from: mailbox.from, to, ...text.mail(mailbox.from.name || mailbox.from.address), attachments: [] });
    else {
      const m = await sendSms(db, keys, config.smslyUrl, actor, { idempotencyKey: randomUUID(), recipient: to, message: text.sms, contactId, purpose: 'manual' });
      if (m.state === 'failed') throw new ApiError('unavailable', m.error || 'Der SMS-Anbieter hat die Nachricht abgelehnt.');
    }
  } catch (e) {
    throw new ApiError('unavailable', `${via === 'email' ? 'Die E-Mail' : 'Die SMS'} konnte nicht verschickt werden: ${(e as Error).message}`);
  }
}

/** `id` = Einverständnis mit offenem Link, `scanId` = WebScan, in dessen Verlauf der Versand steht */
export async function sendWebConsent(db: Db, keys: KeyRing, config: SmsConfig, actor: Actor, scanId: string, id: string, via: 'email' | 'sms', to: string): Promise<void> {
  const r = UUID_RE.test(id) ? (await db.query(`SELECT k.contact_id::text, k.token FROM scan_consent k WHERE k.id = $1 AND ${OPEN}`, [id])).rows[0] : null;
  if (!r?.contact_id) throw new ApiError('not_found', 'Dieser Link gilt nicht mehr. Bitte die Adressen erneut prüfen.');
  const url = linkOf(config, r.token);
  await sendToContact(db, keys, config, actor, r.contact_id, via, to, async () => ({ mail: (from) => consentMail(url, from), sms: consentSmsText(url) }));
  if (via === 'email') await db.query('UPDATE scan_consent SET sent_to = $2 WHERE id = $1', [id, to]);
  const what = `Link für die Unterschrift per ${via === 'email' ? 'E-Mail' : 'SMS'} an ${to} verschickt`;
  await webscanLog(db, scanId, what);
  await audit(db, actor, 'webscan', scanId, 'update', what);
}

/** Hinweis vor einem weiteren Scan mit Dauer-Einverständnis. Klappt er nicht, läuft der Scan trotzdem und der Verlauf sagt es. */
export async function notifyWebScan(db: Db, keys: KeyRing, config: SmsConfig, actor: Actor, contactId: string, c: WebscanConsent, items: string[]): Promise<string> {
  if (c.notify === null) return '';
  if (!c.notify) return 'Kunde nicht per E-Mail informiert: Beim Kontakt steht keine Adresse';
  try {
    await sendToContact(db, keys, config, actor, contactId, 'email', c.notify, async () => ({ mail: (from) => consentNoticeMail(items, dateText(c.signedAt), from), sms: '' }));
    return `Kunde per E-Mail an ${c.notify} über den Scan informiert`;
  } catch (e) {
    return `Kunde nicht per E-Mail informiert: ${(e as Error).message}`;
  }
}

export async function revokeConsent(db: Db, actor: Actor, id: string): Promise<void> {
  await withTx(db, async (tx) => {
    const r = UUID_RE.test(id) ? (await tx.query('UPDATE scan_consent SET revoked_at = now() WHERE id = $1 AND signed_at IS NOT NULL AND revoked_at IS NULL RETURNING kind, signer, web_scan_id::text AS scan', [id])).rows[0] : null;
    if (!r) throw new ApiError('not_found', 'Einverständnis nicht gefunden oder schon widerrufen.');
    if (r.scan) await webscanLog(tx, r.scan, `Einverständnis von ${r.signer} widerrufen`);
    await audit(tx, actor, r.kind === 'net' ? 'netscan' : 'webscan', r.scan ?? id, 'update', `Einverständnis von ${r.signer} widerrufen`);
  });
}

/* ------------------------------------------------------------------------------- Öffentlich */

const items = (r: Row): string[] => {
  const targets = r.targets as string[];
  const ips = r.ips as string[];
  const fixed = new Set(targets.filter((t) => ips.includes(t)));
  const named = targets.filter((t) => !fixed.has(t));
  // Hostnamen und Netze mit den Adressen, die bestätigt wurden: Nur diese werden geprüft
  const rest = ips.filter((ip) => !fixed.has(ip));
  return [...fixed, ...(named.length ? [`${named.join(', ')} (${rest.join(', ')})`] : []), ...(r.domains as string[])];
};

export type ConsentPage = { state: 'open'; text: string[] } | { state: 'signed'; signer: string; at: string };
/** Link eines WebScans; null = unbekannt oder abgelaufen */
export async function webConsentPage(q: Queryable, token: string, company: string): Promise<ConsentPage | null> {
  const r = UUID_RE.test(token) ? (await q.query(`SELECT k.* FROM scan_consent k WHERE k.token = $1 AND k.revoked_at IS NULL AND k.token_expires_at > now()`, [token])).rows[0] : null;
  if (!r) return null;
  return r.signed_at ? { state: 'signed', signer: r.signer, at: timeText(r.signed_at) } : { state: 'open', text: consentText('web', company, items(r)) };
}

/** private und VPN-Adressen (100.64/10) sind von aussen nicht erreichbar */
const PRIVATE = /^(0|10|127|169\.254|192\.168|172\.(1[6-9]|2\d|3[01])|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\./;
/** Der Kunde hat den Link eines WebScans geöffnet: seine öffentliche IP merken, solange er nicht unterschrieben hat */
export async function noteConsentIp(db: Db, token: string, ip: string | null): Promise<void> {
  if (!ip || !isIpv4(ip) || PRIVATE.test(ip) || !UUID_RE.test(token)) return;
  await db.query(`UPDATE scan_consent k SET seen_ip = $2, seen_at = now() WHERE k.token = $1 AND ${OPEN}`, [token, ip]);
}

/** Unterschrift zu einem Link annehmen; false = der Link gilt nicht mehr oder es ist schon unterschrieben */
export async function signConsent(db: Db, token: string, body: unknown): Promise<boolean> {
  const b = isRecord(body) ? body : {};
  const signer = typeof b.signer === 'string' ? b.signer.replace(/[\s\p{Cc}]+/gu, ' ').trim() : '';
  if (!signer || signer.length > 120) throw new ApiError('validation', 'Bitte deinen Namen eingeben.');
  if (!validSignature(b.signature)) throw new ApiError('validation', 'Bitte im Feld unterschreiben.');
  const { signature, scope } = b;
  if (scope !== 'once' && scope !== 'always') throw new ApiError('validation', 'Bitte wählen, wie lange das gilt.');
  if (!UUID_RE.test(token)) return false;
  const done = await withTx(db, async (tx) => {
    const company = await ownCompany(tx);
    const net = (await tx.query(`SELECT id::text, contact_id::text FROM net_scan_request WHERE link_token = $1 AND deleted_at IS NULL AND started_at IS NULL AND received_at IS NULL AND (link_expires_at IS NULL OR link_expires_at > now()) FOR UPDATE`, [token])).rows[0];
    if (net) {
      if (!net.contact_id || (await netReleased(tx, net.id, net.contact_id)).ok) return false;
      await tx.query(
        `INSERT INTO scan_consent (id, kind, contact_id, net_scan_request_id, content, signer, signed_at, signature, scope) VALUES ($1, 'net', $2, $3, $4, $5, now(), $6, $7)`,
        [randomUUID(), net.contact_id, net.id, [...consentText('net', company), CONSENT_SCOPE_TEXT.net[scope]].join('\n'), signer, signature, scope],
      );
      await tx.query('INSERT INTO net_scan_event (id, request_id, text) VALUES ($1, $2, $3)', [randomUUID(), net.id, `Einverständnis unterschrieben von ${signer}${scope === 'always' ? ', auch für künftige Scans' : ''}`]);
      await audit(tx, null, 'netscan', net.id, 'update', `Einverständnis unterschrieben von ${signer}`);
      return true;
    }
    const web = (await tx.query(`SELECT k.* FROM scan_consent k WHERE k.token = $1 AND ${OPEN} FOR UPDATE`, [token])).rows[0];
    if (!web) return false;
    await tx.query('UPDATE scan_consent SET content = $2, signer = $3, signature = $4, scope = $5, signed_at = now() WHERE id = $1', [web.id, [...consentText('web', company, items(web)), CONSENT_SCOPE_TEXT.web[scope]].join('\n'), signer, signature, scope]);
    if (web.web_scan_id) await webscanLog(tx, web.web_scan_id, `Einverständnis unterschrieben von ${signer}${scope === 'always' ? ', auch für künftige Scans' : ''}`);
    await audit(tx, null, 'webscan', web.web_scan_id ?? web.id, 'update', `Einverständnis unterschrieben von ${signer}`);
    return true;
  });
  return done;
}

/* ------------------------------------------------------------------------------- Nachweis */

/** Unterschriebene Einverständnisse ohne PDF drucken und beim jeweiligen Scan ablegen (läuft mit dem Worker der Netzscans) */
export async function runConsentTick(db: Db, config: Config): Promise<void> {
  await db.query(`UPDATE scan_consent SET seen_ip = NULL, seen_at = NULL WHERE seen_at < now() - interval '${CONSENT_IP_DAYS} days'`);
  const rows = (
    await db.query(
      `UPDATE scan_consent k SET attempts = attempts + 1 WHERE k.signed_at IS NOT NULL AND k.file_id IS NULL AND k.attempts < 5
       RETURNING k.*, k.id::text, coalesce((SELECT ${contactNameSql('c')} FROM contact c WHERE c.id = k.contact_id), '') AS customer, coalesce((SELECT r.responsible_user_id::text FROM net_scan_request r WHERE r.id = k.net_scan_request_id), (SELECT w.responsible_user_id::text FROM web_scan w WHERE w.id = k.web_scan_id)) AS responsible`,
    )
  ).rows;
  for (const r of rows) {
    const label = r.kind === 'net' ? 'NetScan' : 'WebScan';
    try {
      const actor = await withTx(db, (tx: Tx) => agreementActor(tx, { responsibleUserId: r.responsible, createdBy: r.created_by }));
      if (!actor) throw new Error('keine aktive Person mit Administration');
      const pdf = await druckePdf(consentProofHtml({ title: `Einverständnis zum ${r.kind === 'net' ? 'Netzwerk-Scan' : 'Sicherheits-Scan'}`, company: await ownCompany(db), customer: r.customer, text: (r.content as string).split('\n'), signer: r.signer, at: timeText(r.signed_at), signature: r.signature }));
      const clean = (r.customer as string).replace(/[^\p{L}\p{N} ._-]/gu, '').replace(/\s+/g, ' ').trim() || 'Kunde';
      const name = `Einverständnis ${label} ${clean} ${new Date(r.signed_at).toLocaleDateString('sv-SE', { timeZone: regionTimeZone() })}.pdf`;
      const file = await legeAb(db, config, actor, null, { folder: r.kind === 'net' ? NETSCAN_FOLDER : WEBSCAN_FOLDER, area: r.kind === 'net' ? 'business' : 'files', name, mime: 'application/pdf', content: pdf, summary: `${name} erstellt (unterschrieben von ${r.signer})` });
      await db.query('UPDATE scan_consent SET file_id = $2 WHERE id = $1', [r.id, file]);
    } catch (e) {
      console.error(`[einverstaendnis] ${(e as Error).message}`);
    }
  }
}
