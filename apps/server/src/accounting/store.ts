import { ACCOUNTING_RATES, EMPTY_ACCOUNTING, accountingBankRows, type AccountingDone, type AccountingProgram, type AccountingScope, type AccountingSettings, type AccountingSource, type PaymentTransaction, type Receipt } from '@cmx/contracts';
import { budgetCurrency } from '../budget-bank';
import type { ServerConfig } from '../config';
import type { Queryable } from '../db/pool';
import { loadRecords } from '../engine/repo';
import type { Actor } from '../engine/types';
import { contactNameSql, receipts, transactions } from '../entities';

/** Rücksprungadresse der Anmeldung bei bexio */
export const bexioRedirect = (config: ServerConfig) => `${config.publicOrigin}/auth/bexio`;

export async function accountingSettings(q: Queryable, config: ServerConfig): Promise<AccountingSettings> {
  const s = (await q.query('SELECT program, receivables, payables, revenue, expense, version FROM accounting_settings WHERE id = 1')).rows[0];
  const codes = (await q.query('SELECT rate, sales, purchase FROM accounting_vat_code')).rows;
  const saved = (await q.query('SELECT bank_account_id AS "bankAccountId", account FROM accounting_bank_account')).rows as { bankAccountId: string; account: string }[];
  const banks = (await q.query('SELECT id, active FROM bank_account WHERE deleted_at IS NULL ORDER BY label, id')).rows as { id: string; active: boolean }[];
  const b = (await q.query('SELECT client_id, client_secret IS NOT NULL AS secret, refresh_token IS NOT NULL AS connected, company FROM accounting_bexio WHERE id = 1')).rows[0];
  const base = s ?? { ...EMPTY_ACCOUNTING, version: 0 };
  return {
    program: base.program, receivables: base.receivables, payables: base.payables, revenue: base.revenue, expense: base.expense,
    vatCodes: ACCOUNTING_RATES.map((rate) => {
      const c = codes.find((x) => Number(x.rate) === rate);
      return { rate, sales: c?.sales ?? '', purchase: c?.purchase ?? '' };
    }),
    banks: accountingBankRows(banks, saved),
    bexio: { clientId: b.client_id, secretConfigured: b.secret, company: b.connected ? b.company || 'bexio' : null, redirectUrl: bexioRedirect(config) },
    version: base.version,
  };
}

/** Belege und Zahlungen eines Jahres samt dem Stand der letzten Übergabe */
export async function accountingSource(q: Queryable, actor: Actor, settings: AccountingSettings, year: number, scope: AccountingScope): Promise<AccountingSource & { transactions: PaymentTransaction[]; donePayments: Set<string> }> {
  const banks = settings.program === 'banana' ? settings.banks.filter((b) => b.account).map((b) => b.bankAccountId) : [];
  const txIds = (await q.query('SELECT id FROM payment_transaction WHERE deleted_at IS NULL AND extract(year FROM booking_date) = $1::int AND bank_account_id = ANY($2::uuid[])', [year, banks])).rows.map((x) => x.id as string);
  const list = await loadRecords<PaymentTransaction>(q, transactions as never, txIds, actor);
  // filingYear() entscheidet endgültig; gelöschte Belege nur, wenn sie schon übergeben sind (Hinweis)
  const recIds = (
    await q.query(
      `SELECT id FROM receipt r WHERE type IN ('invoice', 'credit_note', 'receipt')
         AND ((deleted_at IS NULL AND ($1::int IN (filing_year, extract(year FROM receipt_date), extract(year FROM service_from), extract(year FROM service_to), CASE WHEN service_period ~ '^[0-9]{4}' THEN left(service_period, 4)::int END) OR id IN (SELECT receipt_id FROM payment_allocation WHERE transaction_id = ANY($2::uuid[]))))
           OR EXISTS (SELECT 1 FROM accounting_transfer t WHERE t.receipt_id = r.id AND t.program = $3 AND extract(year FROM t.booked_on) = $1::int))`,
      [year, txIds, settings.program],
    )
  ).rows.map((x) => x.id as string);
  const recs = await loadRecords<Receipt>(q, receipts as never, recIds, actor);
  const names = new Map((await q.query(`SELECT c.id, ${contactNameSql('c')} AS name FROM contact c WHERE c.id = ANY($1::uuid[])`, [recs.map((x) => x.contactId).filter(Boolean)])).rows.map((x) => [x.id as string, x.name as string]));
  const done = new Map<string, AccountingDone>(
    (await q.query("SELECT receipt_id, gross, booked_on::text AS booked_on, transferred_at FROM accounting_transfer WHERE program = $1 AND NOT pending", [settings.program])).rows.map((x) => [x.receipt_id, { gross: Number(x.gross), bookedOn: x.booked_on, at: new Date(x.transferred_at).toISOString() }]),
  );
  return {
    year, scope, settings, receipts: recs, transactions: list, currency: await budgetCurrency(q), contactName: (id) => names.get(id) ?? '', done,
    donePayments: new Set((await q.query('SELECT transaction_id FROM accounting_payment_transfer')).rows.map((x) => x.transaction_id as string)),
  };
}

/** Hält fest, was übergeben ist; bei einer erneuten Übergabe gilt der neue Stand */
export async function markTransferred(q: Queryable, program: AccountingProgram, userId: string, x: { receiptId: string; gross: number; bookedOn: string; externalId?: string | null; pending?: boolean }): Promise<void> {
  await q.query(
    `INSERT INTO accounting_transfer (program, receipt_id, gross, booked_on, external_id, pending, transferred_by) VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (program, receipt_id) DO UPDATE SET gross = EXCLUDED.gross, booked_on = EXCLUDED.booked_on, external_id = coalesce(EXCLUDED.external_id, accounting_transfer.external_id), pending = EXCLUDED.pending, transferred_by = EXCLUDED.transferred_by, transferred_at = now()`,
    [program, x.receiptId, x.gross, x.bookedOn, x.externalId ?? null, x.pending ?? false, userId],
  );
}

/** Vergebene Nummern in Abacus: Kunden und Lieferanten je Kontakt, Rechnungen je Beleg */
export async function loadPartners(q: Queryable, program: 'abacus'): Promise<{ knownPartners: Map<string, number>; knownNumbers: Map<string, number> }> {
  const rows = async (sql: string, args: unknown[]) => (await q.query(sql, args)).rows as { id: string; n: string }[];
  const partners = await rows('SELECT contact_id AS id, external_id AS n FROM accounting_partner WHERE program = $1', [program]);
  const numbers = await rows('SELECT receipt_id AS id, external_id AS n FROM accounting_transfer WHERE program = $1 AND external_id IS NOT NULL', [program]);
  return { knownPartners: new Map(partners.map((x) => [x.id, Number(x.n)])), knownNumbers: new Map(numbers.map((x) => [x.id, Number(x.n)])) };
}
export async function savePartners(q: Queryable, program: 'abacus', partners: Map<string, number>): Promise<void> {
  for (const [id, n] of partners) await q.query('INSERT INTO accounting_partner (program, contact_id, external_id) VALUES ($1, $2, $3) ON CONFLICT (program, contact_id) DO NOTHING', [program, id, String(n)]);
}
