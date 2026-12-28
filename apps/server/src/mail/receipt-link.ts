/**
 * Dauerhafte Adresse einer Rechnung und ihre Aufrufe (28.12.2026, Regel 151). Gespeichert werden nur Datum und Uhrzeit.
 * Die Seite dazu steht in routes/receipt-page.ts; das Kundenportal nutzt dieselben Funktionen.
 */
import { receiptPageUrl } from '@cmx/contracts';
import type { ServerConfig } from '../config';
import type { Queryable } from '../db/pool';

/** Adresse „Rechnung online ansehen“; wird beim ersten Mal angelegt und bleibt danach gleich */
export async function receiptPublicUrl(q: Queryable, config: Pick<ServerConfig, 'publicOrigin'>, receiptId: string): Promise<string> {
  await q.query('INSERT INTO receipt_link (receipt_id) VALUES ($1) ON CONFLICT DO NOTHING', [receiptId]);
  return receiptPageUrl(config.publicOrigin, (await q.query('SELECT token::text FROM receipt_link WHERE receipt_id = $1', [receiptId])).rows[0].token as string);
}

/** Aufruf durch den Kunden festhalten; die Grenze schützt nur vor massenhaftem Neuladen */
export async function recordReceiptView(q: Queryable, receiptId: string): Promise<void> {
  await q.query("INSERT INTO receipt_view (receipt_id) SELECT $1::uuid WHERE (SELECT count(*) FROM receipt_view WHERE receipt_id = $1 AND viewed_at > now() - interval '1 hour') < 100", [receiptId]);
}

/** Ist die Rechnung für Kunden sichtbar? Erst nach dem Versand; storniert oder im Papierkorb nicht mehr. */
export const RECEIPT_PUBLIC_SQL = `r.type = 'invoice' AND r.area = 'sales' AND r.origin = 'created' AND r.deleted_at IS NULL AND r.status <> 'cancelled'
  AND (r.status IN ('sent','accepted') OR EXISTS (SELECT 1 FROM receipt_delivery d WHERE d.receipt_id = r.id AND d.state IN ('sending','accepted','unknown')))`;

/** PDF, das der Kunde zuletzt per E-Mail erhalten hat */
export async function lastSentPdf(q: Queryable, receiptId: string): Promise<{ name: string; bytes: Buffer } | null> {
  const x = (await q.query("SELECT pdf_name, pdf_bytes FROM receipt_delivery WHERE receipt_id = $1 AND state IN ('sending','accepted','unknown') AND pdf_name LIKE 'Rechnung-%' ORDER BY created_at DESC LIMIT 1", [receiptId])).rows[0];
  return x ? { name: x.pdf_name as string, bytes: x.pdf_bytes as Buffer } : null;
}
