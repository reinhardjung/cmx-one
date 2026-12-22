/** Bankbuchungen im Budget (22.12.2026, Regel 115). Eigene Schnittstelle, weil sie die Rechte „budget“ und „payments“ zusammen verlangt. */
import { ApiError, budgetBookingIssues, type BudgetBooking, type BudgetBookingInput } from '@cmx/contracts';
import { actorOf, type AppDeps } from '../app';
import { auditBudgetBooking, autoAssignBudget, budgetCurrency, budgetItemsOf, listBudgetBank, lockBudgetBank, writeBudgetBooking } from '../budget-bank';
import { withTx } from '../db/pool';
import { requirePerm } from '../engine/repo';
import { isRecord, UUID_RE } from '../engine/values';
import type { Router } from '../http/http';

function readInput(b: unknown): BudgetBookingInput {
  if (!isRecord(b) || !['assigned', 'transfer', 'dismissed'].includes(b.state as string)) throw new ApiError('validation', 'Zuordnung fehlt.');
  const list = b.state === 'assigned' && Array.isArray(b.shares) ? b.shares : [];
  const shares = list.map((s) => {
    if (!isRecord(s) || typeof s.budgetItemId !== 'string' || !UUID_RE.test(s.budgetItemId) || typeof s.amount !== 'number') throw new ApiError('validation', 'Ungültige Zuordnung.');
    return { budgetItemId: s.budgetItemId.toLowerCase(), amount: Math.round(s.amount * 100) / 100 };
  });
  return { state: b.state as BudgetBookingInput['state'], shares };
}

export function registerBudgetBookingRoutes(r: Router, { db }: AppDeps): void {
  r.get('/api/v1/budget-bookings', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'budget.read');
    requirePerm(actor, 'payments.read');
    return listBudgetBank(db);
  });

  r.put('/api/v1/budget-bookings/:id', async (req): Promise<{ booking: BudgetBooking; also: number }> => {
    const actor = actorOf(req);
    requirePerm(actor, 'budget.write');
    requirePerm(actor, 'payments.read');
    const id = String(req.params.id).toLowerCase();
    if (!UUID_RE.test(id)) throw new ApiError('not_found', 'Buchung nicht gefunden.');
    const input = readInput(await req.body());
    return withTx(db, async (tx) => {
      await lockBudgetBank(tx);
      const t = (await tx.query('SELECT amount, currency, booking_date::text AS date FROM payment_transaction WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [id])).rows[0];
      if (!t) throw new ApiError('not_found', 'Buchung nicht gefunden.');
      const issues = budgetBookingIssues(input, { amount: Number(t.amount), currency: t.currency as string }, await budgetItemsOf(tx), await budgetCurrency(tx));
      if (issues.length) throw new ApiError('validation', issues[0]!.message, issues);
      const before = (await tx.query('SELECT budget_item_id FROM budget_booking_share WHERE transaction_id = $1', [id])).rows.map((x) => x.budget_item_id as string);
      const booking: BudgetBooking = { ...input, origin: 'manual', sourceTransactionId: null };
      await writeBudgetBooking(tx, id, booking, actor);
      const now = input.shares.map((s) => s.budgetItemId);
      await auditBudgetBooking(tx, now, t.date as string, 'zugeordnet', actor);
      await auditBudgetBooking(tx, before.filter((x) => !now.includes(x)), t.date as string, 'entfernt', actor);
      return { booking, also: input.state === 'assigned' ? await autoAssignBudget(tx) : 0 };
    });
  });
}
