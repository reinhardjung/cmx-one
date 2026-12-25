/** Regel 133: Was es braucht, um je Zahlung zu sagen, ob ihr Beleg da ist. Liste und Kachel laden dasselbe. */
import { cleanIban, exemptPayments, type CmxApi, type PaymentProofContext } from '@cmx/contracts';
import { listAll } from '../modules/shared/DataBackup';

export async function loadPaymentProof(api: CmxApi): Promise<PaymentProofContext> {
  const [receipts, accounts, exempt] = await Promise.all([
    // auch archivierte Belege gelten als vorhanden
    listAll(api.receipts, { includeArchived: true }),
    listAll(api.bankAccounts, { includeArchived: true }),
    // ohne das Recht aufs Budget gibt es keine Ausnahmen
    Promise.all([api.budgetBookings.list(), listAll(api.budgetItems, {})]).then(([t, items]) => exemptPayments(t, items), () => new Set<string>()),
  ]);
  return { receipts: new Map(receipts.map((r) => [r.id, r])), ownIbans: new Set(accounts.map((a) => cleanIban(a.iban)).filter(Boolean)), exempt };
}
