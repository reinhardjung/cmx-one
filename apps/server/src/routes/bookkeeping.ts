import { ApiError, cleanIban, exemptPayments, writeZip, yearArchive, yearArchiveName, type PaymentTransaction, type Receipt, type ReceiptFileSource } from '@cmx/contracts';
import { readFile } from 'node:fs/promises';
import { serverReceiptPdf } from '../agreement-send';
import { actorOf, type AppDeps } from '../app';
import { audit } from '../audit';
import { loadBudgetBank } from '../budget-bank';
import { withTx, type Queryable, type Tx } from '../db/pool';
import { loadRecords, requirePerm } from '../engine/repo';
import type { Actor } from '../engine/types';
import { contactNameSql, receipts, transactions } from '../entities';
import { RawResponse, type Router } from '../http/http';
import { objectPath } from './files';

/** Mehr passt nicht zuverlässig in den Speicher des Servers */
const MAX_BYTES = 1024 ** 3;

/** Dateien und PDFs der Belege aus der Ablage, zusammen höchstens MAX_BYTES */
export function receiptFileSource(tx: Queryable, actor: Actor, storageDir: string): ReceiptFileSource {
  let total = 0;
  const counted = <T extends { data: Uint8Array }>(f: T): T => {
    total += f.data.length;
    if (total > MAX_BYTES) throw new ApiError('validation', 'Die Belege dieses Jahres sind zusammen zu gross für einen Download (über 1 GB).');
    return f;
  };
  return {
    readFile: async (id) => {
      const f = (await tx.query('SELECT name, storage_key FROM file WHERE id = $1 AND deleted_at IS NULL', [id])).rows[0];
      const data = f ? await readFile(objectPath(storageDir, f.storage_key as string)).catch(() => null) : null;
      return data ? counted({ name: f.name as string, data: new Uint8Array(data) }) : null;
    },
    render: async (x) => {
      const pdf = await serverReceiptPdf(tx as Tx, x, actor, { storageDir, keys: actor.keys ?? null });
      return 'error' in pdf ? null : counted({ name: pdf.fileName, data: pdf.bytes });
    },
  };
}

/** Regel 133: Download pro Jahr für den Treuhänder – alle PDFs und die Übersicht, welche Zahlung zu welchem Beleg gehört */
export function registerBookkeepingRoutes(r: Router, { db, config }: AppDeps): void {
  let running = false;
  r.get('/api/v1/bookkeeping/:year', async (req) => {
    const actor = actorOf(req);
    for (const p of ['payments.read', 'receipts.read', 'files.read']) requirePerm(actor, p);
    const year = Number(req.params.year);
    if (!Number.isInteger(year) || year < 2000 || year > 2100) throw new ApiError('validation', 'Bitte ein Jahr wählen.');
    if (running) throw new ApiError('conflict', 'Ein Download wird gerade erstellt. Bitte gleich nochmals versuchen.');
    running = true;
    try {
      const { entries, receipts: count } = await withTx(db, async (tx) => {
        const txIds = (await tx.query('SELECT id FROM payment_transaction WHERE deleted_at IS NULL AND extract(year FROM booking_date) = $1::int', [year])).rows.map((x) => x.id as string);
        const list = await loadRecords<PaymentTransaction>(tx, transactions as never, txIds, actor);
        const recIds = (
          await tx.query(
            `SELECT id FROM receipt WHERE deleted_at IS NULL AND status <> 'draft'
               AND ($1::int IN (filing_year, extract(year FROM receipt_date), extract(year FROM service_from), extract(year FROM service_to), CASE WHEN service_period ~ '^[0-9]{4}' THEN left(service_period, 4)::int END) OR id IN (SELECT receipt_id FROM payment_allocation WHERE transaction_id = ANY($2::uuid[])))`,
            [year, txIds],
          )
        ).rows.map((x) => x.id as string);
        const recs = await loadRecords<Receipt>(tx, receipts as never, recIds, actor);
        const names = new Map((await tx.query(`SELECT c.id, ${contactNameSql('c')} AS name FROM contact c WHERE c.id = ANY($1::uuid[])`, [recs.map((x) => x.contactId).filter(Boolean)])).rows.map((x) => [x.id as string, x.name as string]));
        const accounts = (await tx.query('SELECT id, label, iban FROM bank_account')).rows as { id: string; label: string; iban: string }[];
        // ohne das Recht aufs Budget verrät die Übersicht nichts davon
        const budget = actor.user.permissions.includes('budget.read' as never) ? await loadBudgetBank(tx) : null;
        return yearArchive({
          year,
          receipts: recs,
          transactions: list,
          accounts,
          contactName: (id) => names.get(id) ?? '',
          proof: { receipts: new Map(recs.map((x) => [x.id, x])), ownIbans: new Set(accounts.map((a) => cleanIban(a.iban)).filter(Boolean)), exempt: budget ? exemptPayments(budget.transactions, budget.items) : new Set() },
          ...receiptFileSource(tx, actor, config.storageDir),
        });
      });
      const zip = await writeZip(entries);
      const name = yearArchiveName(year);
      await audit(db, actor, 'payments', String(year), 'export', `${name}: ${count} Belege, ${entries.length - 2} Dateien`);
      return new RawResponse(200, { 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="${name}"`, 'Cache-Control': 'no-store' }, Buffer.from(zip));
    } finally {
      running = false;
    }
  });
}
