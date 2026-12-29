/** SiteScan (Regel 160): Bericht als Link senden und verrechnen, Aufrufe im Verlauf. Gleicher Ablauf wie NetScan und WebScan. */
import { ApiError, regionTimeZone, sitescanResultMail, sitescanResultSmsText } from '@cmx/contracts';
import { randomUUID } from 'node:crypto';
import { audit } from '../audit';
import type { KeyRing } from '../auth/keys';
import type { ServerConfig } from '../config';
import { withTx, type Db, type Queryable, type Tx } from '../db/pool';
import type { Actor } from '../engine/types';
import { UUID_RE } from '../engine/values';
import { sendToContact } from '../scan-consent';
import { resultInvoice, resultLink, swissDate } from '../scan-result';

type Config = Pick<ServerConfig, 'publicOrigin' | 'smslyUrl'>;
export const sitescanLog = (q: Queryable, id: string, text: string) => q.query('INSERT INTO site_scan_event (id, scan_id, text) VALUES ($1, $2, $3)', [randomUUID(), id, text.slice(0, 1000)]);

interface Finished {
  contact_id: string;
  address: string;
  article_id: string | null;
  variant_id: string | null;
  receipt_id: string | null;
  responsible_user_id: string | null;
}
/** bestätigter Scan mit Kunde und Bericht */
async function finished(tx: Tx, id: string): Promise<Finished> {
  const r = UUID_RE.test(id)
    ? (await tx.query(`SELECT w.contact_id::text, w.address, w.article_id::text, w.variant_id::text, w.receipt_id::text, w.responsible_user_id::text, w.state, f.id AS file FROM site_scan w LEFT JOIN file f ON f.id = w.report_file_id AND f.deleted_at IS NULL WHERE w.id = $1 AND w.deleted_at IS NULL FOR UPDATE OF w`, [id])).rows[0]
    : null;
  if (!r) throw new ApiError('not_found', 'SiteScan nicht gefunden.');
  if (r.state !== 'done' || !r.file) throw new ApiError('validation', 'Zu diesem SiteScan gibt es noch keinen Bericht. Bitte zuerst die Punkte bestätigen.');
  if (!r.contact_id) throw new ApiError('validation', 'Dieser SiteScan gehört zu keinem Kunden.');
  return r;
}

export async function sendSitescan(db: Db, keys: KeyRing, config: Config, actor: Actor, id: string, via: 'email' | 'sms', to: string): Promise<void> {
  const { contact_id, address } = await withTx(db, (tx) => finished(tx, id));
  await sendToContact(db, keys, config, actor, contact_id, via, to, async () => {
    const link = await withTx(db, (tx) => resultLink(tx, config, 'site_scan', id));
    if (link.expired) throw new ApiError('conflict', `Der Link zum Bericht galt bis ${swissDate(link.until)} und wird nicht verlängert. Für einen neuen Link bitte duplizieren und neu scannen.`);
    return { mail: (from) => sitescanResultMail(address, link.url, swissDate(link.until), from), sms: sitescanResultSmsText(address, link.url, swissDate(link.until)) };
  });
  const what = `Bericht per ${via === 'email' ? 'E-Mail' : 'SMS'} an ${to} verschickt`;
  await sitescanLog(db, id, what);
  await audit(db, actor, 'sitescan', id, 'update', what);
}

export async function invoiceSitescan(db: Db, config: Config, actor: Actor, id: string): Promise<{ id: string; number: string }> {
  return withTx(db, async (tx) => {
    const r = await finished(tx, id);
    const { receipt } = await resultInvoice(tx, config, actor, { table: 'site_scan', id, contactId: r.contact_id, articleId: r.article_id, variantId: r.variant_id, receiptId: r.receipt_id, responsibleUserId: r.responsible_user_id, label: `Ergebnis des Website-Checks ${r.address}`, scan: 'SiteScan', status: 'draft' });
    await sitescanLog(tx, id, `Rechnung ${receipt.number} als Entwurf erstellt`);
    await audit(tx, actor, 'sitescan', id, 'update', `Rechnung ${receipt.number} erstellt`);
    return { id: receipt.id, number: receipt.number! };
  });
}

/** Bericht zum Link; null = abgelaufen, gelöscht oder unbekannt. `seen` = Eintrag im Verlauf */
export async function sitescanResult(db: Db, token: string, seen: string | null): Promise<{ until: string; storageKey: string; name: string } | null> {
  const r = UUID_RE.test(token)
    ? (
        await db.query(
          `SELECT w.id, ((w.result_expires_at AT TIME ZONE $2)::date - 1)::text AS until, f.storage_key, f.name FROM site_scan w JOIN file f ON f.id = w.report_file_id AND f.deleted_at IS NULL
            WHERE w.result_token = $1 AND w.deleted_at IS NULL AND w.result_expires_at > now()`,
          [token, regionTimeZone()],
        )
      ).rows[0]
    : null;
  if (!r) return null;
  // mehrfaches Laden zählt innert zehn Minuten einmal, wie beim Netzscan
  if (seen && !(await db.query("SELECT 1 FROM site_scan_event WHERE scan_id = $1 AND text = $2 AND at > now() - interval '10 minutes'", [r.id, seen])).rowCount) await sitescanLog(db, r.id, seen);
  return { until: swissDate(r.until), storageKey: r.storage_key, name: r.name };
}
