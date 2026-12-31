import { allocationSummary, receiptTotals, suggestAllocation, type PaymentAllocation, type PaymentTransaction, type PaymentTransactionInput, type Receipt } from '@cmx/contracts';
import { ArrowLeftRight, Button, DateField, EditorHeader, ErrorState, ForbiddenState, FormGrid, formatMoney, IconButton, Link, LoadingState, notify, NumberField, SectionCard, SelectField, TextField, todayIso, Trash2, Undo2, useFormat, Users } from '@cmx/core';
import { useEffect, useState } from 'react';
import { useApp, useCan } from '../../app/context';
import { href, navigate } from '../../app/router';
import { EditorActions } from '../shared/EditorActions';
import { EditorAside } from '../shared/EditorAside';
import { ContactCard, UserField } from '../shared/fields';
import { NotesCard } from '../shared/NotesCard';
import { useEditor } from '../shared/useEditor';
import { useUnsavedGuard } from '../../app/hooks';
import { billSuggestions, useSupplierNames } from './Bookkeeping';
import { BudgetBookingCard, useBudgetBooking } from './BudgetBooking';
import { RecordLabel } from '../shared/RecordLabel';

/** Transaktion auf eigener Seite (Regel 111). Kontakt und Zuständig sind Zuordnungen; den Zahlungsstand der Belege bestimmen nur die Belegzuordnungen. */
export function TransactionEditor({ id }: { id: string }) {
  const { api, settings, session } = useApp();
  const can = useCan();
  const fmt = useFormat();
  const [receipts, setReceipts] = useState<Receipt[]>([]);
  const [others, setOthers] = useState<PaymentTransaction[]>([]);
  useEffect(() => {
    api.receipts.list({ page: 1, pageSize: 500 }).then((r) => setReceipts(r.items), () => undefined);
    api.transactions.list({ page: 1, pageSize: 500 }).then((r) => setOthers(r.items), () => undefined);
  }, [api]);
  const ed = useEditor<PaymentTransaction, PaymentTransactionInput>(api.transactions, id, () => ({
    bankAccountId: null,
    bookingDate: todayIso(),
    amount: 0,
    currency: settings.defaultCurrency,
    counterparty: '',
    reference: '',
    receiptId: null,
    allocations: [],
    externalRef: '',
    camtImportId: null,
    reversalOfId: null,
    valueDate: null,
    purpose: '',
    contactId: null,
    responsibleUserId: session.user.id,
  }));
  const budget = useBudgetBooking(ed.record?.id ?? null);
  const save = async () => {
    const both = ed.isNew || ed.dirty;
    const s = both ? await ed.save() : ed.record;
    if (!s || !(await budget.save(s.id))) return null;
    if (!both) notify.success('Gespeichert');
    return s;
  };
  // zweimal, damit „Speichern und verlassen“ immer beides speichert, egal was zuerst geändert wurde
  useUnsavedGuard(budget.dirty, save);
  useUnsavedGuard(budget.dirty && ed.dirty, save);
  const dirty = ed.dirty || budget.dirty;
  const back = () => navigate(href('payments', 'business', { tab: 'transactions' }));
  if (ed.status === 'loading') return <LoadingState rows={6} />;
  if (ed.status === 'forbidden') return <ForbiddenState what="diese Transaktion" />;
  if (ed.status === 'error') return <ErrorState message={ed.loadError} onRetry={ed.reload} />;
  const ro = !can('payments.write');
  const d = ed.draft;
  const set = ed.update;
  return (
    <div className="pb-6" data-testid="transaction-editor">
      <EditorHeader
        title={ed.isNew ? 'Neue Transaktion' : d.counterparty || d.reference || 'Transaktion'}
        subtitle={ed.record ? `Transaktion · ${fmt.date(ed.record.bookingDate)} · ${formatMoney(ed.record.amount, ed.record.currency)}` : 'Transaktion'}
        onAdd={ro ? undefined : ed.isNew ? ed.reset : () => navigate(href('payments/new', 'business'), { force: true })}
        addLabel="Transaktion: neu erfassen"
        extraActions={
          <EditorActions
            record={ed.record}
            noun="Transaktion"
            readOnly={ro}
            canDelete={can('payments.delete')}
            dirty={dirty}
            onDuplicate={(rid) => api.transactions.duplicate(rid)}
            onArchive={(rid, a) => api.transactions.setArchived(rid, a)}
            onRemove={(rid, v) => api.transactions.remove(rid, v)}
            onDuplicated={(nid) => navigate(href(`payments/${nid}`, 'business'))}
            onDone={back}
            testIdPrefix="transaction"
          />
        }
        dirty={dirty}
        onBack={back}
        onCancel={() => (dirty ? (ed.reset(), budget.reset(), notify.info('Änderungen verworfen')) : back())}
        onSave={
          ro
            ? undefined
            : async () => {
                const s = await save();
                if (s && ed.isNew) navigate(href(`payments/${s.id}`, 'business'), { replace: true });
              }
        }
        saving={ed.saving || budget.saving}
      />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_360px] items-start">
        <div className="space-y-4 min-w-0">
          <SectionCard title="Transaktion" icon={ArrowLeftRight}>
            <FormGrid cols={2}>
              <DateField label="Buchungsdatum" value={d.bookingDate} onChange={(v) => set({ bookingDate: v })} error={ed.fieldErrors.bookingDate} disabled={ro} />
              <NumberField label="Betrag" value={d.amount} onChange={(v) => set({ amount: v ?? 0 })} error={ed.fieldErrors.amount} disabled={ro} />
              <DateField label="Valutadatum" value={d.valueDate ?? ''} onChange={(v) => set({ valueDate: v || null })} error={ed.fieldErrors.valueDate} disabled={ro} data-testid="field-valueDate" />
              <TextField label="Gegenpartei" value={d.counterparty} onChange={(v) => set({ counterparty: v })} error={ed.fieldErrors.counterparty} disabled={ro} />
              <TextField label="Referenz" value={d.reference} onChange={(v) => set({ reference: v })} error={ed.fieldErrors.reference} disabled={ro} />
              <TextField label="Verwendungszweck" className="sm:col-span-2" value={d.purpose ?? ''} onChange={(v) => set({ purpose: v })} error={ed.fieldErrors.purpose} disabled={ro} data-testid="field-purpose" />
            </FormGrid>
          </SectionCard>
          <SectionCard title="Zuordnungen" icon={Link}>
            <Allocations value={d} receipts={receipts} disabled={ro} onChange={(allocations) => set({ allocations, receiptId: allocations[0]?.receiptId ?? null })} />
            {ed.fieldErrors.allocations ? <p className="mt-2 text-sm text-[var(--danger)]">{ed.fieldErrors.allocations}</p> : null}
          </SectionCard>
          <BudgetBookingCard budget={budget} amount={d.amount} currency={d.currency} receipts={receipts} />
          {d.amount < 0 || d.reversalOfId ? (
            <SectionCard title="Rückbuchung" icon={Undo2}>
              <SelectField
                label={<RecordLabel kind="payment" id={d.reversalOfId}>Rückbuchung einer ursprünglichen Zahlung</RecordLabel>}
                aria-label="Rückbuchung einer ursprünglichen Zahlung"
                placeholder="Keine Rückbuchung"
                value={d.reversalOfId}
                onChange={(v) => {
                  const o = others.find((x) => x.id === v);
                  // Rückbuchung übernimmt die Belegzuordnungen der ursprünglichen Zahlung (negativ, höchstens der Rückbuchungsbetrag)
                  let left = Math.abs(d.amount);
                  const copied = (o?.allocations ?? []).map((a) => {
                    const amount = -Math.min(Math.abs(a.amount), left);
                    left -= Math.abs(amount);
                    return { id: crypto.randomUUID(), receiptId: a.receiptId, amount };
                  }).filter((a) => a.amount !== 0);
                  const allocations = v && !d.allocations.length ? copied : d.allocations;
                  set({ reversalOfId: v, allocations, receiptId: allocations[0]?.receiptId ?? null });
                }}
                options={others
                  .filter((x) => x.amount > 0 && x.id !== ed.record?.id)
                  .map((x) => ({ value: x.id, label: `${x.bookingDate} · ${x.counterparty || 'ohne Gegenpartei'} · ${formatMoney(x.amount, x.currency)}` }))}
                error={ed.fieldErrors.reversalOfId}
                isDisabled={ro}
                data-testid="field-reversalOf"
              />
            </SectionCard>
          ) : null}
          <NotesCard notes={d.notes} onChange={(notes) => set({ notes })} pending={ed.pending} setPending={ed.setPending} disabled={ro} contactId={d.contactId} errors={ed.fieldErrors} origin={`Transaktion „${d.counterparty || d.reference}“`} />
        </div>
        <EditorAside>
          <SectionCard title="Zuständig" icon={Users}>
            <UserField label="Verantwortlich" value={d.responsibleUserId ?? null} onChange={(v) => set({ responsibleUserId: v })} disabled={ro} />
          </SectionCard>
          <ContactCard value={d.contactId ?? null} onChange={(v) => set({ contactId: v })} disabled={ro} />
        </EditorAside>
      </div>
    </div>
  );
}

/**
 * Altversion „Zuordnung“: eine Zahlung auf mehrere Belege verteilen. Neuer Beleg schlägt den offenen Betrag
 * des Belegs vor (höchstens den Rest der Zahlung); der nicht zugeordnete Rest bleibt offen.
 */
function Allocations({ value, receipts, onChange, disabled }: { value: PaymentTransactionInput; receipts: Receipt[]; onChange: (a: PaymentAllocation[]) => void; disabled: boolean }) {
  const list = value.allocations;
  const supplier = useSupplierNames();
  const { allocated, remaining } = allocationSummary({ amount: value.amount, allocations: list });
  const label = (r: Receipt) => `${r.number || 'ohne Nummer'} ${r.subject} · offen ${formatMoney(receiptTotals(r).open, r.currency)}`;
  const candidates = receipts.filter((r) => r.currency === value.currency && r.status !== 'cancelled' && !list.some((a) => a.receiptId === r.id));
  return (
    <div data-testid="allocations">
      <p className="mb-2 text-sm text-[var(--muted)]" data-testid="alloc-summary">
        Zugeordnet {formatMoney(allocated, value.currency)} · Rest {formatMoney(remaining, value.currency)}
      </p>
      {list.map((a) => {
        const r = receipts.find((x) => x.id === a.receiptId);
        return (
          <div key={a.id} className="grid grid-cols-[1fr_9rem_auto] gap-2 items-end mb-2" data-testid="alloc-row">
            <div className="min-w-0 text-sm pb-2.5 truncate" title={r ? label(r) : ''}>
              {r ? `${r.number || 'ohne Nummer'} ${r.subject}` : 'Beleg nicht verfügbar'}
            </div>
            <NumberField label="Anteil" value={a.amount} onChange={(v) => onChange(list.map((x) => (x.id === a.id ? { ...x, amount: v ?? 0 } : x)))} disabled={disabled} data-testid="alloc-amount" />
            <IconButton icon={Trash2} size="sm" label="Zuordnung entfernen" isDisabled={disabled} onPress={() => onChange(list.filter((x) => x.id !== a.id))} />
          </div>
        );
      })}
      {disabled || list.length
        ? null
        : billSuggestions(value, receipts, supplier).map((s) => (
            <div key={s.bill.id} className="mb-2 flex items-center gap-2 text-sm" data-testid="alloc-suggestion">
              <span className="min-w-0 flex-1">
                Vorschlag: {s.bill.number} {s.bill.supplier || receipts.find((r) => r.id === s.bill.id)?.subject}, offen {formatMoney(s.bill.open, s.bill.currency)} <span className="text-[var(--muted)]">({s.why})</span>
              </span>
              <Button size="sm" onPress={() => onChange([{ id: crypto.randomUUID(), receiptId: s.bill.id, amount: suggestAllocation(remaining, s.bill.open) }])} data-testid="alloc-suggestion-take">
                Übernehmen
              </Button>
            </div>
          ))}
      <SelectField
        label={<RecordLabel kind="receipt" id={null}>{list.length ? 'Weiteren Beleg zuordnen' : 'Beleg zuordnen'}</RecordLabel>}
        aria-label={list.length ? 'Weiteren Beleg zuordnen' : 'Beleg zuordnen'}
        placeholder={remaining === 0 && value.amount !== 0 ? 'Vollständig zugeordnet' : 'Beleg wählen'}
        value={null}
        isDisabled={disabled || value.amount === 0 || remaining === 0}
        onChange={(id) => {
          const r = receipts.find((x) => x.id === id);
          if (!r) return;
          onChange([...list, { id: crypto.randomUUID(), receiptId: r.id, amount: suggestAllocation(remaining, receiptTotals(r).open) }]);
        }}
        options={candidates.map((r) => ({ value: r.id, label: label(r) }))}
        data-testid="alloc-add"
      />
    </div>
  );
}
