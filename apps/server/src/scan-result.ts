/**
 * Ergebnis eines Scans für den Kunden (Regeln 123 und 150), gleich für NetScan, WebScan und SiteScan: ein Link je Ergebnis, 14 Tage gültig,
 * nie verlängert, und die Rechnung mit diesem Link in der Notiz der Position.
 */
import { addDays, ApiError, DEFAULT_VAT_PERCENT, defaultVariant, lightFromPlain, NETSCAN_RESULT_DAYS, positionTitle, regionTimeZone, type Article, type Receipt } from '@cmx/contracts';
import { randomUUID } from 'node:crypto';
import { createInvoice, zurichToday } from './agreements';
import type { ServerConfig } from './config';
import type { Tx } from './db/pool';
import { loadRecords } from './engine/repo';
import type { Actor } from './engine/types';
import { articles } from './entities';

type Table = 'net_scan_request' | 'web_scan' | 'site_scan';
export const swissDate = (d: string) => d.split('-').reverse().join('.');

export async function resultLink(tx: Tx, config: Pick<ServerConfig, 'publicOrigin'>, table: Table, id: string): Promise<{ url: string; until: string; expired: boolean }> {
  const today = await zurichToday(tx);
  const r = (await tx.query(`SELECT result_token::text AS token, ((result_expires_at AT TIME ZONE $2)::date - 1)::text AS until FROM ${table} WHERE id = $1 FOR UPDATE`, [id, regionTimeZone()])).rows[0] as { token: string | null; until: string | null };
  const until = r.token ? r.until! : addDays(today, NETSCAN_RESULT_DAYS);
  const token = r.token ?? randomUUID();
  if (!r.token) await tx.query(`UPDATE ${table} SET result_token = $2, result_expires_at = ($3::date + 1)::timestamp AT TIME ZONE $4 WHERE id = $1`, [id, token, until, regionTimeZone()]);
  return { url: `${config.publicOrigin}/netscan/ergebnis/${token}`, until, expired: until < today };
}

/** Rechnung mit dem gewählten Artikel; `label` leitet in der Notiz den Link zum Ergebnis ein */
export async function resultInvoice(
  tx: Tx,
  config: Pick<ServerConfig, 'publicOrigin'>,
  actor: Actor,
  x: { table: Table; id: string; contactId: string; articleId: string | null; variantId: string | null; receiptId: string | null; responsibleUserId: string | null; label: string; scan: string; status: 'draft' | 'sent' },
): Promise<{ receipt: Receipt; priced: boolean }> {
  const [a] = x.articleId ? await loadRecords<Article>(tx, articles as never, [x.articleId], actor) : [];
  if (!a || a.deletedAt) throw new ApiError('validation', 'Bitte unter «Wird verrechnet mit» einen Artikel wählen.');
  if (x.receiptId && (await tx.query('SELECT 1 FROM receipt WHERE id = $1 AND deleted_at IS NULL', [x.receiptId])).rowCount) throw new ApiError('conflict', `Zu diesem ${x.scan} gibt es schon eine Rechnung.`);
  const v = a.variants.find((y) => y.id === x.variantId) ?? defaultVariant(a);
  const today = await zurichToday(tx);
  const link = await resultLink(tx, config, x.table, x.id);
  const note = link.expired ? '' : `${x.label}: ${link.url}\nAbrufbar bis ${swissDate(link.until)}, bitte vorher herunterladen.`;
  const receipt = await createInvoice(
    tx,
    {
      contactId: x.contactId,
      subject: a.title.slice(0, 255),
      positions: [
        { id: randomUUID(), kind: 'article', title: positionTitle(a, v).slice(0, 300), articleId: a.id, variantId: v?.id ?? null, articleNumber: v?.number || a.number, serverId: null, quantity: 1, unitPrice: v?.salesPrice ?? null, discountPercent: null, unitId: v?.unitId ?? null, vatPercent: a.vatPercent ?? DEFAULT_VAT_PERCENT, note: lightFromPlain(note) },
      ],
      receiptDate: today,
      dueDate: addDays(today, 30),
      serviceFrom: null,
      serviceTo: null,
      currency: a.currency,
      status: x.status,
      responsibleUserId: x.responsibleUserId ?? actor.user.id,
    },
    actor,
  );
  await tx.query(`UPDATE ${x.table} SET receipt_id = $2 WHERE id = $1`, [x.id, receipt.id]);
  return { receipt, priced: v?.salesPrice != null };
}
