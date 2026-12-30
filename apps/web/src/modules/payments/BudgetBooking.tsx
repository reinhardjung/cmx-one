/**
 * Bankbuchungen im Budget (22.12.2026, Reiny, Regel 115): Kachel „Budget“ in der Transaktion, Spalte in der Liste und
 * Kachel „Bankbuchungen“ am Budgetposten. Nur sichtbar mit den Rechten „budget“ und „payments“.
 */
import { effectiveBooking, type BudgetBankTransaction, type BudgetBookingInput, type BudgetItem, type Id, type PaymentTransaction, type PaymentTransactionInput, type Receipt, type ResourceService } from '@cmx/contracts';
import { ArrowLeftRight, Button, formatMoney, IconButton, notify, NumberField, SectionCard, SelectField, StatusChip, Target, Trash2, useFormat } from '@cmx/core';
import { useState } from 'react';
import { useApp, useCan } from '../../app/context';
import { errorMessage, useLoad } from '../../app/hooks';
import { href } from '../../app/router';
import { listAll } from '../shared/backup';
import { RecordLabel } from '../shared/RecordLabel';

const TRANSFER = 'transfer';
const TRANSFER_TEXT = 'Umbuchung zwischen eigenen Konten';
const round = (n: number) => Math.round(n * 100) / 100;

export function useBudgetBank() {
  const { api } = useApp();
  const can = useCan();
  const allowed = can('budget.read') && can('payments.read');
  const load = useLoad(async () => {
    if (!allowed) return null;
    const [transactions, items] = await Promise.all([api.budgetBookings.list(), listAll(api.budgetItems, {})]);
    return { transactions, items, byId: new Map(transactions.map((t) => [t.id, t])) };
  }, [api, allowed]);
  return { allowed, ...load };
}
type Bank = ReturnType<typeof useBudgetBank>;

const bookingOf = (v: NonNullable<Bank['value']>, t: BudgetBankTransaction) => effectiveBooking(t, v.byId, v.items);
const titleOf = (items: BudgetItem[], id: Id | null) => items.find((i) => i.id === id)?.title ?? 'Budgetposten';

/** Text der Listenspalte: Posten, „Umbuchung“ oder Vorschlag */
export function budgetText(bank: Bank, id: Id): { text: string; suggested: boolean } | null {
  const v = bank.value;
  const t = v?.byId.get(id);
  if (!v || !t) return null;
  const b = bookingOf(v, t);
  if (b?.state === 'transfer') return { text: 'Umbuchung', suggested: false };
  if (b?.state === 'assigned') return { text: b.shares.map((s) => titleOf(v.items, s.budgetItemId)).join(', '), suggested: false };
  const s = t.suggestion;
  if (!s || s.kind === 'receipt') return null;
  return { text: s.kind === 'transfer' ? 'Umbuchung' : titleOf(v.items, s.budgetItemId), suggested: true };
}

/**
 * Spaltenfilter „Budget“ der Transaktionen: Zuordnung und Vorschlag kennt nur, wer das Recht „budget“ hat (Regel 115),
 * darum filtert die Oberfläche und nicht die Schnittstelle der Zahlungen.
 */
export function withBudgetFilter(svc: ResourceService<PaymentTransaction, PaymentTransactionInput>, bank: Bank): ResourceService<PaymentTransaction, PaymentTransactionInput> {
  return {
    ...svc,
    async list(q) {
      const { budget, ...filters } = q.filters ?? {};
      const needle = budget?.trim().toLocaleLowerCase('de-CH');
      if (!needle) return svc.list(q);
      const hit = (t: PaymentTransaction) => {
        const b = budgetText(bank, t.id);
        return !!b && `${b.suggested ? 'Vorschlag: ' : ''}${b.text}`.toLocaleLowerCase('de-CH').includes(needle);
      };
      const { page, pageSize, orFilters = [], ...rest } = q;
      const either = orFilters.filter((k) => k !== 'budget');
      let rows: PaymentTransaction[];
      if (orFilters.includes('budget') && either.length) {
        // „Mindestens eine Bedingung“: Treffer der übrigen Filter oder des Budgets
        const others = new Set((await listAll(svc, { ...rest, filters, orFilters: either })).map((t) => t.id));
        const fixed = Object.fromEntries(Object.entries(filters).filter(([k]) => !either.includes(k)));
        rows = (await listAll(svc, { ...rest, filters: fixed })).filter((t) => others.has(t.id) || hit(t));
      } else rows = (await listAll(svc, { ...rest, filters })).filter(hit);
      return { items: rows.slice((page - 1) * pageSize, page * pageSize), total: rows.length, page, pageSize };
    },
  };
}

/** Zuordnung einer Transaktion als Teil ihres Editors: gespeichert wird mit „Speichern“ */
export function useBudgetBooking(id: Id | null) {
  const { api } = useApp();
  const bank = useBudgetBank();
  const [draft, setDraft] = useState<BudgetBookingInput | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const tx = (id && bank.value?.byId.get(id)) || null;
  const saved = tx && bank.value ? bookingOf(bank.value, tx) : null;
  return {
    bank,
    tx,
    saved,
    value: draft ?? saved,
    dirty: !!draft,
    saving,
    error,
    set: (d: BudgetBookingInput) => (setDraft(d), setError('')),
    reset: () => (setDraft(null), setError('')),
    async save(transactionId: Id): Promise<boolean> {
      if (!draft) return true;
      setSaving(true);
      try {
        const r = await api.budgetBookings.save(transactionId, draft);
        setDraft(null);
        setError('');
        bank.reload();
        if (r.also) notify.success('Gleiche Buchungen erkannt', r.also === 1 ? '1 weitere Buchung automatisch zugeordnet' : `${r.also} weitere Buchungen automatisch zugeordnet`);
        return true;
      } catch (e) {
        setError(errorMessage(e));
        return false;
      } finally {
        setSaving(false);
      }
    },
  };
}

export function BudgetBookingCard({ budget, amount, currency, receipts }: { budget: ReturnType<typeof useBudgetBooking>; amount: number; currency: string; receipts: Receipt[] }) {
  const { settings } = useApp();
  const can = useCan();
  const fmt = useFormat();
  const { bank, tx, saved, value, dirty } = budget;
  if (!bank.allowed || !bank.value) return null;
  const { items, byId } = bank.value;
  const ro = !can('budget.write');
  const main = settings.defaultCurrency || 'CHF';
  const shares = value?.state === 'assigned' ? value.shares : [];
  const rest = round(amount - shares.reduce((s, x) => s + x.amount, 0));
  const setShares = (next: typeof shares) => budget.set(next.length ? { state: 'assigned', shares: next } : { state: 'dismissed', shares: [] });
  const kind = amount < 0 ? 'expense' : 'income';
  const free = items.filter((i) => !i.archived && !shares.some((s) => s.budgetItemId === i.id)).sort((a, b) => Number(b.kind === kind) - Number(a.kind === kind) || a.title.localeCompare(b.title));
  const s = !value ? tx?.suggestion : null;
  const source = !dirty && saved?.origin === 'auto' ? saved.sourceTransactionId && byId.get(saved.sourceTransactionId) : null;
  const twin = s?.kind === 'receipt' ? receipts.find((r) => r.id === s.receiptId) : null;
  return (
    <SectionCard title="Budget" icon={Target}>
      <div data-testid="budget-booking">
        {value?.state === 'transfer' ? (
          <div className="mb-2 flex items-center gap-2 text-sm" data-testid="budget-booking-transfer">
            <ArrowLeftRight size={16} aria-hidden />
            <span className="min-w-0 flex-1">{TRANSFER_TEXT}: zählt weder als Einnahme noch als Ausgabe.</span>
            <IconButton icon={Trash2} size="sm" label="Umbuchung aufheben" isDisabled={ro} onPress={() => setShares([])} />
          </div>
        ) : null}
        {shares.length && rest ? (
          <p className="mb-2 text-sm text-[var(--muted)]" data-testid="budget-booking-rest">
            Zugeordnet {formatMoney(round(amount - rest), currency)} · Rest {formatMoney(rest, currency)}
          </p>
        ) : null}
        {shares.map((x) => (
          <div key={x.budgetItemId} className="grid grid-cols-[1fr_9rem_auto] gap-2 items-end mb-2" data-testid="budget-booking-row">
            <a className="min-w-0 text-sm pb-2.5 truncate hover:underline" href={href(`budget/${x.budgetItemId}`, 'business')}>
              {titleOf(items, x.budgetItemId)}
            </a>
            <NumberField label="Anteil" value={x.amount} onChange={(v) => setShares(shares.map((y) => (y === x ? { ...y, amount: v ?? 0 } : y)))} disabled={ro} data-testid="budget-booking-amount" />
            <IconButton icon={Trash2} size="sm" label="Budgetposten entfernen" isDisabled={ro} onPress={() => setShares(shares.filter((y) => y !== x))} />
          </div>
        ))}
        {!dirty && saved?.origin === 'auto' ? (
          <p className="mb-3 flex flex-wrap items-center gap-2 text-sm text-[var(--muted)]" data-testid="budget-booking-auto">
            <StatusChip tone="accent">Automatisch</StatusChip>
            {source ? (
              <a className="hover:underline" href={href(`payments/${source.id}`, 'business')}>
                {tx?.reversalOfId === source.id ? 'Rückbuchung der Zahlung' : 'Gleiche Gegenpartei wie bei der Buchung'} vom {fmt.date(source.bookingDate)}
              </a>
            ) : saved.state === 'transfer' ? (
              'Die Gegenpartei ist ein eigenes Bankkonto.'
            ) : null}
          </p>
        ) : null}
        {s && !twin && s.kind !== 'receipt' ? (
          <div className="mb-3 flex flex-wrap items-center gap-2 text-sm" data-testid="budget-booking-suggestion">
            <StatusChip tone="warning">Vorschlag</StatusChip>
            <span className="min-w-0 flex-1">{s.kind === 'transfer' ? TRANSFER_TEXT : titleOf(items, s.budgetItemId)}</span>
            <Button size="sm" isDisabled={ro} onPress={() => (s.kind === 'transfer' ? budget.set({ state: 'transfer', shares: [] }) : setShares([{ budgetItemId: s.budgetItemId!, amount }]))}>
              Übernehmen
            </Button>
          </div>
        ) : null}
        {twin ? (
          <p className="mb-3 text-sm text-[var(--muted)]" data-testid="budget-booking-receipt">
            Der Beleg {[twin.number, twin.subject].filter(Boolean).join(' ')} lautet auf denselben Betrag. Ordne ihn oben unter „Zuordnungen“ zu.
          </p>
        ) : null}
        {value?.state === 'transfer' ? null : currency !== main ? (
          <p className="text-sm text-[var(--muted)]">Das Budget ist in {main}, Buchungen in {currency} zählen nicht mit.</p>
        ) : (
          <SelectField
            label={<RecordLabel kind="budget" id={null}>{shares.length ? 'Weiteren Budgetposten zuordnen' : 'Budgetposten zuordnen'}</RecordLabel>}
            aria-label={shares.length ? 'Weiteren Budgetposten zuordnen' : 'Budgetposten zuordnen'}
            placeholder={shares.length && !rest ? 'Vollständig zugeordnet' : 'Budgetposten wählen'}
            value={null}
            isDisabled={ro || !amount || (!!shares.length && !rest)}
            onChange={(v) => (v === TRANSFER ? budget.set({ state: 'transfer', shares: [] }) : v ? setShares([...shares, { budgetItemId: v, amount: rest }]) : undefined)}
            options={[...free.map((i) => ({ value: i.id, label: [i.title, i.category].filter(Boolean).join(' · ') })), ...(shares.length ? [] : [{ value: TRANSFER, label: TRANSFER_TEXT }])]}
            data-testid="budget-booking-add"
          />
        )}
        {tx?.allocations.length && shares.length ? <p className="mt-2 text-xs text-[var(--muted)]">Was mit einem Beleg verknüpft ist, zählt über den Beleg und nicht noch einmal über die Bank.</p> : null}
        {budget.error ? (
          <p role="alert" className="mt-2 text-sm text-[var(--danger)]">
            {budget.error}
          </p>
        ) : null}
      </div>
    </SectionCard>
  );
}

/** Zugeordnete Bankbuchungen am Budgetposten, neueste zuerst (höchstens 6, Regel 32) */
export function BudgetBookingsCard({ item }: { item: BudgetItem }) {
  const fmt = useFormat();
  const bank = useBudgetBank();
  if (!bank.allowed) return null;
  const v = bank.value;
  const rows = (v?.transactions ?? [])
    .flatMap((t) => {
      const b = bookingOf(v!, t);
      const s = b?.state === 'assigned' ? b.shares.find((x) => x.budgetItemId === item.id) : undefined;
      return s ? [{ t, amount: s.amount, auto: b!.origin === 'auto' }] : [];
    })
    .sort((a, b) => b.t.bookingDate.localeCompare(a.t.bookingDate));
  return (
    <SectionCard title="Bankbuchungen" icon={ArrowLeftRight}>
      <div data-testid="budget-bookings">
        {bank.status === 'error' ? <p className="text-sm text-[var(--danger)]">{bank.error}</p> : null}
        {rows.length ? (
          <ul className="divide-y divide-[var(--separator)]">
            {rows.slice(0, 6).map(({ t, amount, auto }) => (
              <li key={t.id} className="py-1.5 flex items-center gap-2 text-sm min-w-0">
                <a className="font-medium truncate min-w-0 flex-1 hover:underline" href={href(`payments/${t.id}`, 'business')}>
                  {t.counterparty || 'Transaktion'}
                </a>
                {auto ? <StatusChip tone="accent">Automatisch</StatusChip> : null}
                <span className="text-xs text-[var(--muted)]">{fmt.date(t.bookingDate)}</span>
                <span className="tabular-nums shrink-0">{formatMoney(amount, t.currency)}</span>
              </li>
            ))}
          </ul>
        ) : v ? (
          <p className="text-sm text-[var(--muted)] py-1">Noch keine Bankbuchung zugeordnet. Das geht in Zahlungen → Transaktionen.</p>
        ) : null}
      </div>
    </SectionCard>
  );
}
