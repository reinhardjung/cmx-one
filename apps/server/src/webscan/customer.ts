/** WebScan für Kunden (28.12.2026, Reiny, Regel 123): Bericht als Link senden und verrechnen, Aufrufe im Verlauf. Wie beim Netzscan. */
import { ApiError, regionTimeZone, webscanResultMail, webscanResultSmsText } from '@cmx/contracts';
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
export const webscanLog = (q: Queryable, id: string, text: string) => q.query('INSERT INTO web_scan_event (id, scan_id, text) VALUES ($1, $2, $3)', [randomUUID(), id, text.slice(0, 1000)]);

/** fertiger Scan mit Kunde und Bericht */
async function finished(tx: Tx, id: string): Promise<{ contact_id: string; receipt_id: string | null }> {
  const r = UUID_RE.test(id)
    ? (await tx.query(`SELECT w.contact_id::text, w.receipt_id::text, w.state, f.id AS file FROM web_scan w LEFT JOIN file f ON f.id = w.report_file_id AND f.deleted_at IS NULL WHERE w.id = $1 FOR UPDATE OF w`, [id])).rows[0]
    : null;
  if (!r) throw new ApiError('not_found', 'WebScan nicht gefunden.');
  if (r.state !== 'succeeded' || !r.file) throw new ApiError('validation', 'Zu diesem WebScan gibt es keinen Bericht.');
  if (!r.contact_id) throw new ApiError('validation', 'Dieser WebScan gehört zu keinem Kunden.');
  return r;
}

export async function sendWebscan(db: Db, keys: KeyRing, config: Config, actor: Actor, id: string, via: 'email' | 'sms', to: string): Promise<void> {
  const { contact_id } = await withTx(db, (tx) => finished(tx, id));
  await sendToContact(db, keys, config, actor, contact_id, via, to, async () => {
    const link = await withTx(db, (tx) => resultLink(tx, config, 'web_scan', id));
    if (link.expired) throw new ApiError('conflict', `Der Link zum Bericht galt bis ${swissDate(link.until)} und wird nicht verlängert. Für einen neuen Link bitte neu scannen.`);
    return { mail: (from) => webscanResultMail(link.url, swissDate(link.until), from), sms: webscanResultSmsText(link.url, swissDate(link.until)) };
  });
  const what = `Bericht per ${via === 'email' ? 'E-Mail' : 'SMS'} an ${to} verschickt`;
  await webscanLog(db, id, what);
  await audit(db, actor, 'web_scan', id, 'update', what);
}

export async function invoiceWebscan(db: Db, config: Config, actor: Actor, id: string, articleId: string, variantId: string): Promise<{ id: string; number: string }> {
  return withTx(db, async (tx) => {
    const r = await finished(tx, id);
    if (!(await tx.query('SELECT 1 FROM article_variant v JOIN article a ON a.id = v.article_id WHERE a.id = $1 AND v.id = $2 AND a.deleted_at IS NULL', [articleId, variantId])).rowCount)
      throw new ApiError('validation', 'Bitte einen Artikel aus der Liste wählen.', [{ field: 'articleId', message: 'Bitte einen Artikel aus der Liste wählen.' }]);
    const { receipt } = await resultInvoice(tx, config, actor, { table: 'web_scan', id, contactId: r.contact_id, articleId, variantId, receiptId: r.receipt_id, responsibleUserId: null, label: 'Ergebnis des Sicherheits-Scans', scan: 'WebScan', status: 'draft' });
    await tx.query('UPDATE web_scan SET article_id = $2, variant_id = $3 WHERE id = $1', [id, articleId, variantId]);
    await webscanLog(tx, id, `Rechnung ${receipt.number} als Entwurf erstellt`);
    await audit(tx, actor, 'web_scan', id, 'update', `Rechnung ${receipt.number} erstellt`);
    return { id: receipt.id, number: receipt.number! };
  });
}

/** Bericht zum Link; null = abgelaufen, gelöscht oder unbekannt. `seen` = Eintrag im Verlauf */
export async function webscanResult(db: Db, token: string, seen: string | null): Promise<{ until: string; storageKey: string; name: string } | null> {
  const r = UUID_RE.test(token)
    ? (
        await db.query(
          `SELECT w.id, ((w.result_expires_at AT TIME ZONE $2)::date - 1)::text AS until, f.storage_key, f.name FROM web_scan w JOIN file f ON f.id = w.report_file_id AND f.deleted_at IS NULL
            WHERE w.result_token = $1 AND w.result_expires_at > now()`,
          [token, regionTimeZone()],
        )
      ).rows[0]
    : null;
  if (!r) return null;
  // mehrfaches Laden zählt innert zehn Minuten einmal, wie beim Netzscan
  if (seen && !(await db.query("SELECT 1 FROM web_scan_event WHERE scan_id = $1 AND text = $2 AND at > now() - interval '10 minutes'", [r.id, seen])).rowCount) await webscanLog(db, r.id, seen);
  return { until: swissDate(r.until), storageKey: r.storage_key, name: r.name };
}
