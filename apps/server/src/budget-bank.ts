/** Bankbuchungen im Budget (22.12.2026, Regel 115): laden, speichern, wiederkehrende automatisch zuordnen */
import { autoBudgetBookings, budgetSuggestions, type BudgetBankTransaction, type BudgetBooking, type BudgetItem, type BudgetSuggestContext, type Id, type Receipt, zoneDay } from '@cmx/contracts';
import { audit } from './audit';
import type { Queryable, Tx } from './db/pool';
import { loadRecords } from './engine/repo';
import type { Actor } from './engine/types';
import { budgetItems, receipts } from './entities';

/** So weit zurück werden Buchungen ohne Zuordnung betrachtet: ein Jahr und etwas mehr, für jährliche Posten */
const DAYS = 400;

export const budgetCurrency = async (q: Queryable): Promise<string> => ((await q.query("SELECT value FROM system_setting WHERE key = 'default_currency'")).rows[0]?.value as string) || 'CHF';

export async function budgetItemsOf(q: Queryable): Promise<BudgetItem[]> {
  const ids = (await q.query('SELECT id FROM budget_item WHERE deleted_at IS NULL AND NOT archived')).rows.map((r) => r.id as string);
  // Systemzugriff ohne Benutzer: die Rechte prüfen die Routen
  return loadRecords<BudgetItem>(q, budgetItems as never, ids, null as unknown as Actor);
}

export async function loadBudgetBank(q: Queryable): Promise<BudgetSuggestContext> {
  const rows = (
    await q.query(
      `SELECT t.id, t.bank_account_id, t.booking_date::text AS booking_date, t.amount, t.currency, t.counterparty, t.counterparty_iban, t.contact_id, t.reversal_of_id,
              b.state, b.origin, b.source_transaction_id
         FROM payment_transaction t LEFT JOIN budget_booking b ON b.transaction_id = t.id
        WHERE t.deleted_at IS NULL AND (b.transaction_id IS NOT NULL OR t.booking_date > '${zoneDay()}'::date - ${DAYS})
        ORDER BY t.booking_date, t.id`,
    )
  ).rows;
  const ids = rows.map((r) => r.id as string);
  const group = async (sql: string) => {
    const by = new Map<Id, Record<string, unknown>[]>();
    for (const r of (await q.query(sql, [ids])).rows) by.set(r.transaction_id as string, [...(by.get(r.transaction_id as string) ?? []), r]);
    return by;
  };
  const allocations = await group('SELECT transaction_id, receipt_id, amount FROM payment_allocation WHERE transaction_id = ANY($1::uuid[]) ORDER BY position');
  const shares = await group('SELECT transaction_id, budget_item_id, amount FROM budget_booking_share WHERE transaction_id = ANY($1::uuid[]) ORDER BY position');
  const transactions = rows.map((r): BudgetBankTransaction => ({
    id: r.id as string,
    bankAccountId: r.bank_account_id as string | null,
    bookingDate: r.booking_date as string,
    amount: Number(r.amount),
    currency: r.currency as string,
    counterparty: r.counterparty as string,
    counterpartyIban: r.counterparty_iban as string,
    contactId: r.contact_id as string | null,
    reversalOfId: r.reversal_of_id as string | null,
    allocations: (allocations.get(r.id as string) ?? []).map((a) => ({ receiptId: a.receipt_id as string, amount: Number(a.amount) })),
    booking: r.state
      ? { state: r.state as BudgetBooking['state'], origin: r.origin as BudgetBooking['origin'], sourceTransactionId: r.source_transaction_id as string | null, shares: (shares.get(r.id as string) ?? []).map((s) => ({ budgetItemId: s.budget_item_id as string, amount: Number(s.amount) })) }
      : null,
  }));
  // Belege ohne verknüpfte Zahlung: gleicher Betrag heisst „erst mit dem Beleg verknüpfen“ statt doppelt zählen
  const receiptIds = (
    await q.query(
      `SELECT r.id FROM receipt r WHERE r.deleted_at IS NULL AND NOT r.archived AND r.status <> 'cancelled' AND r.type IN ('invoice','credit_note','receipt') AND r.receipt_date > '${zoneDay()}'::date - ${DAYS + 60}
          AND NOT EXISTS (SELECT 1 FROM payment_allocation a JOIN payment_transaction t ON t.id = a.transaction_id WHERE a.receipt_id = r.id AND t.deleted_at IS NULL)`,
    )
  ).rows.map((r) => r.id as string);
  return {
    transactions,
    items: await budgetItemsOf(q),
    receipts: receiptIds.length ? await loadRecords<Receipt>(q, receipts as never, receiptIds, null as unknown as Actor) : [],
    ownAccounts: (await q.query('SELECT id, iban FROM bank_account WHERE deleted_at IS NULL')).rows.map((a) => ({ id: a.id as string, iban: String(a.iban).replace(/\s+/g, '').toUpperCase() })),
    currency: await budgetCurrency(q),
  };
}

export async function listBudgetBank(q: Queryable): Promise<BudgetBankTransaction[]> {
  return budgetSuggestions(await loadBudgetBank(q));
}

/** Gleichzeitige Zuordnungen nacheinander: sonst sähe die automatische Zuordnung eine eben entfernte noch als offen */
export const lockBudgetBank = (tx: Tx) => tx.query(`SELECT pg_advisory_xact_lock(hashtext('budget_booking'))`);

export async function writeBudgetBooking(tx: Tx, transactionId: Id, b: BudgetBooking, actor: Actor | null): Promise<void> {
  await tx.query('DELETE FROM budget_booking WHERE transaction_id = $1', [transactionId]);
  await tx.query('INSERT INTO budget_booking (transaction_id, state, origin, source_transaction_id, updated_by) VALUES ($1, $2, $3, $4, $5)', [transactionId, b.state, b.origin, b.sourceTransactionId, actor?.user.id ?? null]);
  for (const [i, s] of b.shares.entries()) await tx.query('INSERT INTO budget_booking_share (transaction_id, budget_item_id, amount, position) VALUES ($1, $2, $3, $4)', [transactionId, s.budgetItemId, s.amount, i]);
}

/** Protokoll nur am Budgetposten: der Verlauf der Zahlung ist auch ohne Recht „budget“ sichtbar */
export async function auditBudgetBooking(tx: Tx, itemIds: Iterable<Id>, date: string, what: string, actor: Actor | null): Promise<void> {
  for (const id of new Set(itemIds)) await audit(tx, actor, 'budget', id, 'update', `Bankbuchung vom ${date.split('-').reverse().join('.')} ${what}`);
}

/** Eindeutige Wiederholungen und Umbuchungen zuordnen; gibt die Anzahl zurück */
export async function autoAssignBudget(tx: Tx): Promise<number> {
  await lockBudgetBank(tx);
  const c = await loadBudgetBank(tx);
  if (!c.items.length) return 0;
  const found = autoBudgetBookings(c);
  for (const { transactionId, booking } of found) {
    await writeBudgetBooking(tx, transactionId, booking, null);
    await auditBudgetBooking(tx, booking.shares.map((s) => s.budgetItemId), c.transactions.find((t) => t.id === transactionId)!.bookingDate, 'automatisch zugeordnet', null);
  }
  return found.length;
}
