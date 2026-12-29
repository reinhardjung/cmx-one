import { ApiError, CamtParseError, matchBills, matchInvoice, openBills, parseCamt, receiptTotals, withPaymentDetails, type CamtEntry, type CamtImport, type CamtPreview, type OpenBill, type OpenInvoice, type Receipt } from '@cmx/contracts';
import { createHash, randomUUID } from 'node:crypto';
import { actorOf, type AppDeps } from '../app';
import { audit } from '../audit';
import { autoAssignBudget } from '../budget-bank';
import { withTx, type Queryable } from '../db/pool';
import { loadRecords, requirePerm } from '../engine/repo';
import { isRecord } from '../engine/values';
import { receipts, syncReceiptPayments } from '../entities';
import { readJson, type Router } from '../http/http';
import { sentPaymentDetails } from './payment-orders';

const MAX_CAMT_BYTES = 20 * 1024 * 1024;

const rowToImport = (r: Record<string, unknown>): CamtImport => ({
  id: r.id as string,
  fileName: r.file_name as string,
  importedAt: r.imported_at as string,
  transactionCount: r.transaction_count as number,
  matchedCount: r.matched_count as number,
  duplicateCount: r.duplicate_count as number,
  simulated: false,
});

async function openInvoices(q: Queryable, actor: Parameters<typeof loadRecords>[3]): Promise<OpenInvoice[]> {
  const ids = (await q.query("SELECT id FROM receipt WHERE deleted_at IS NULL AND type = 'invoice' AND area <> 'purchase' AND status <> 'cancelled' AND payment_status <> 'paid' AND number IS NOT NULL")).rows.map((r) => r.id as string);
  const recs = await loadRecords<Receipt>(q, receipts as never, ids, actor);
  return recs.map((r) => ({ id: r.id, number: r.number, currency: r.currency, open: receiptTotals(r).open }));
}

/** Regel 133: bestätigte, offene Lieferantenrechnungen für den Abgleich der Belastungen */
async function openSupplierBills(q: Queryable, actor: Parameters<typeof loadRecords>[3]): Promise<OpenBill[]> {
  const ids = (await q.query("SELECT id FROM receipt WHERE deleted_at IS NULL AND area = 'purchase' AND type IN ('invoice','receipt') AND status NOT IN ('cancelled','draft') AND payment_status <> 'paid'")).rows.map((r) => r.id as string);
  // Regel 155: stand die Rechnung in einer Zahlungsdatei, gelten deren IBAN und Referenz
  return withPaymentDetails(openBills(await loadRecords<Receipt>(q, receipts as never, ids, actor)), await sentPaymentDetails(q, ids));
}

type Planned = { e: CamtEntry; accountId: string | null; iban: string; duplicate: boolean; hit: Pick<OpenInvoice, 'id' | 'number'> | null };

/** Datei lesen und prüfen (gemeinsam für Vorschau und Import). */
function readCamt(b: unknown): { fileName: string; content: string; entries: CamtEntry[]; sha: Buffer } {
  if (!isRecord(b) || typeof b.fileName !== 'string' || typeof b.content !== 'string') throw new ApiError('validation', 'Datei fehlt.');
  const fileName = b.fileName.replace(/[\u0000-\u001f/\\]/g, '_').slice(0, 255);
  if (!/\.(xml|camt|053|054)$/i.test(fileName)) throw new ApiError('validation', 'Bitte eine CAMT-Datei (XML) wählen.');
  let entries: CamtEntry[];
  try {
    entries = parseCamt(b.content);
  } catch (e) {
    throw new ApiError('validation', e instanceof CamtParseError ? e.message : 'CAMT-Datei konnte nicht gelesen werden.');
  }
  if (entries.length > 20_000) throw new ApiError('validation', 'Zu viele Buchungen in einer Datei.');
  for (const e of entries) if (!/^[A-Z]{3}$/.test(e.currency)) throw new ApiError('validation', 'Buchung ohne gültige Währung.');
  return { fileName, content: b.content, entries, sha: createHash('sha256').update(b.content).digest() };
}

/** Je Buchung: Konto, Duplikat (gleiche Bankreferenz) und Zuordnung – dieselbe Regel für Vorschau und Import. */
async function plan(q: Queryable, entries: CamtEntry[], actor: Parameters<typeof loadRecords>[3]): Promise<Planned[]> {
  const accounts = (await q.query('SELECT id, iban FROM bank_account WHERE deleted_at IS NULL')).rows.map((a) => ({ id: a.id as string, iban: String(a.iban).replace(/\s+/g, '').toUpperCase() }));
  let open = await openInvoices(q, actor);
  let bills = await openSupplierBills(q, actor);
  const out: Planned[] = [];
  for (const e of entries) {
    const acc = accounts.find((a) => a.iban === e.accountIban) ?? null;
    const accountId = acc?.id ?? null;
    let duplicate = false;
    if (e.externalRef) {
      const ex = await q.query("SELECT 1 FROM payment_transaction WHERE coalesce(bank_account_id, '00000000-0000-0000-0000-000000000000'::uuid) = coalesce($1::uuid, '00000000-0000-0000-0000-000000000000'::uuid) AND external_ref = $2", [accountId, e.externalRef]);
      duplicate = !!ex.rowCount;
    }
    const hit = duplicate ? null : (matchInvoice(e, open) ?? matchBills(e, bills).find((m) => m.sure)?.bill ?? null);
    if (hit) {
      open = open.filter((i) => i.id !== hit.id);
      bills = bills.filter((b) => b.id !== hit.id);
    }
    out.push({ e, accountId, iban: acc?.iban ?? '', duplicate, hit });
  }
  return out;
}

/** CAMT.053/.054: Import + automatische Zuordnung (Entscheidung O7). Alles in einer Transaktion. */
export function registerCamtRoutes(r: Router, { db }: AppDeps): void {
  r.get('/api/v1/transactions/imports', async (req) => {
    requirePerm(actorOf(req), 'payments.read');
    return (await db.query('SELECT * FROM camt_import ORDER BY imported_at DESC LIMIT 100')).rows.map(rowToImport);
  });

  /* Altversion „CAMT-Datei prüfen“ / „Importvorschau“: gleiche Prüfung wie der Import, ohne zu buchen */
  r.post('/api/v1/transactions/imports/preview', async (req): Promise<CamtPreview> => {
    const actor = actorOf(req);
    requirePerm(actor, 'payments.import');
    const { fileName, entries, sha } = readCamt(await readJson(req.raw, MAX_CAMT_BYTES));
    const already = (await db.query('SELECT 1 FROM camt_import WHERE file_sha256 = $1', [sha])).rowCount;
    const planned = await plan(db, entries, actor);
    return {
      fileName,
      sha256: sha.toString('hex'),
      alreadyImported: !!already,
      entries: planned.map((p) => ({ bookingDate: p.e.bookingDate, amount: p.e.amount, currency: p.e.currency, counterparty: p.e.counterparty, reference: p.e.reference, status: p.duplicate ? 'duplicate' : 'new', match: p.hit ? { id: p.hit.id, number: p.hit.number } : null, account: p.iban })),
      newCount: planned.filter((p) => !p.duplicate).length,
      duplicateCount: planned.filter((p) => p.duplicate).length,
      matchedCount: planned.filter((p) => p.hit).length,
    };
  });

  r.post('/api/v1/transactions/imports', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'payments.import');
    requirePerm(actor, 'payments.write');
    const { fileName, entries, sha } = readCamt(await readJson(req.raw, MAX_CAMT_BYTES));
    return withTx(db, async (tx) => {
      const dup = await tx.query('SELECT file_name, imported_at FROM camt_import WHERE file_sha256 = $1', [sha]);
      if (dup.rows[0]) throw new ApiError('duplicate', `Diese Datei wurde bereits importiert (${dup.rows[0].file_name}).`);
      const id = randomUUID();
      await tx.query('INSERT INTO camt_import (id, file_name, file_sha256, imported_by) VALUES ($1, $2, $3, $4)', [id, fileName, sha, actor.user.id]);
      let created = 0;
      let matched = 0;
      let duplicates = 0;
      for (const { e, accountId, duplicate, hit } of await plan(tx, entries, actor)) {
        if (duplicate) {
          duplicates++;
          continue;
        }
        const txId = randomUUID();
        await tx.query(
          `INSERT INTO payment_transaction (id, bank_account_id, camt_import_id, booking_date, amount, currency, counterparty, reference, receipt_id, external_ref, created_by, updated_by, value_date, purpose, counterparty_iban)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $11, $12, $13, $14)`,
          [txId, accountId, id, e.bookingDate, e.amount, e.currency, e.counterparty, e.reference, hit?.id ?? null, e.externalRef, actor.user.id, e.valueDate, e.purpose, e.counterpartyIban],
        );
        created++;
        if (hit) {
          // Automatische Zuordnung über den Zahlungsbetrag; der Beleg führt Status und Restbetrag nach
          await tx.query('INSERT INTO payment_allocation (id, transaction_id, receipt_id, amount, position) VALUES ($1, $2, $3, $4, 0)', [randomUUID(), txId, hit.id, e.amount]);
          await audit(tx, actor, 'receipt', hit.id, 'update', `${hit.number} per CAMT (${fileName}) zugeordnet`);
          await syncReceiptPayments(tx, [hit.id], actor);
          matched++;
        }
      }
      // Regel 115: wiederkehrende Buchungen und Umbuchungen; die Antwort verrät nichts davon (Recht budget)
      await autoAssignBudget(tx);
      const res = await tx.query('UPDATE camt_import SET transaction_count = $2, matched_count = $3, duplicate_count = $4 WHERE id = $1 RETURNING *', [id, created, matched, duplicates]);
      await audit(tx, actor, 'payments', id, 'import', `CAMT ${fileName}: ${created} Buchungen, ${matched} zugeordnet, ${duplicates} Duplikate`);
      return rowToImport(res.rows[0]);
    });
  });
}
