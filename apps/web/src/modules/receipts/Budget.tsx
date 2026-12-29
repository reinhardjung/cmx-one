/**
 * Budgetposten (22.12.2026, Reiny, Regel 114): geplante Ausgaben und Einnahmen je Monat, Quartal oder Jahr.
 * Plan, Ist und Forecast stehen als Kacheln im Business-Dashboard (BudgetTiles). Liste und Editor-Seite wie Verträge.
 */
import { BUDGET_CATEGORIES, BUDGET_INTERVAL_TEXT, BUDGET_KIND_TEXT, emptyBudgetItem, type BudgetInterval, type BudgetItem, type BudgetItemInput, type BudgetKind, type BudgetSource } from '@cmx/contracts';
import {
  EditorHeader, ErrorState, ForbiddenState, formatMoney, FormGrid, LoadingState, notify, NumberField, PageHeader, Receipt as ReceiptIcon, SearchSelect, SectionCard, SelectField, Target, TextField, todayIso, useFormat, User, type ColumnDef,
} from '@cmx/core';
import { useApp, useCan } from '../../app/context';
import { OverviewLockButton } from '../../app/dashboard-config';
import { PAGE_TEXT } from '../../app/nav';
import { href, navigate } from '../../app/router';
import { useRegisterNew } from '../inventory/inventoryCommon';
import { EditorActions } from '../shared/EditorActions';
import { EditorAside } from '../shared/EditorAside';
import { DateWithToday, UserField, useAddContact, useContactOptions } from '../shared/fields';
import { BudgetBookingsCard } from '../payments/BudgetBooking';
import { NotesCard } from '../shared/NotesCard';
import { PeoplePicker } from '../shared/PeoplePicker';
import { ResourceListPage } from '../shared/ResourceListPage';
import { useEditor } from '../shared/useEditor';

const options = <K extends string>(text: Record<K, string>) => (Object.keys(text) as K[]).map((value) => ({ value, label: text[value] }));
const KIND_OPTIONS = options(BUDGET_KIND_TEXT);
const INTERVAL_OPTIONS = options(BUDGET_INTERVAL_TEXT);
const SOURCE_TEXT: Record<BudgetSource, string> = { contacts: 'Belege bestimmter Kontakte', rest: 'Alle übrigen Belege', none: 'Ohne Beleg' };
const SOURCE_HINT: Record<BudgetSource, string> = {
  contacts: 'Zählt alle Rechnungen der gewählten Kontakte.',
  rest: 'Zählt alle Rechnungen, die zu keinem anderen Budgetposten gehören.',
  none: 'Gilt am Tag der Fälligkeit als bezahlt, z. B. Löhne. Sobald eine Bankbuchung zugeordnet ist, zählt nur noch das Konto.',
};
const back = () => navigate(href('budget', 'business'));

export function BudgetPage() {
  const { api, settings } = useApp();
  const fmt = useFormat();
  const { addFn, registerNew } = useRegisterNew();
  const columns: ColumnDef<BudgetItem>[] = [
    { key: 'title', label: 'Budgetposten', width: 240, primary: true, render: (b) => b.title },
    { key: 'kind', label: 'Art', width: 120, filter: 'select', filterOptions: KIND_OPTIONS, render: (b) => BUDGET_KIND_TEXT[b.kind] },
    { key: 'category', label: 'Kategorie', width: 160, render: (b) => b.category || '–' },
    { key: 'interval', label: 'Zahlbar pro', width: 130, filter: 'select', filterOptions: INTERVAL_OPTIONS, render: (b) => BUDGET_INTERVAL_TEXT[b.interval] },
    { key: 'amount', label: 'Plan', width: 140, amount: true, filter: 'none', render: (b) => <span className="tabular-nums">{formatMoney(b.amount, settings.defaultCurrency || 'CHF')}</span> },
    { key: 'startDate', label: 'Erste Fälligkeit', width: 150, render: (b) => fmt.date(b.startDate) },
    { key: 'endDate', label: 'Gültig bis', width: 130, render: (b) => (b.endDate ? fmt.date(b.endDate) : '–') },
  ];
  return (
    <div>
      <PageHeader title={PAGE_TEXT.budget!.title} subtitle={PAGE_TEXT.budget!.subtitle} icon={Target} actions={<OverviewLockButton />} onAdd={addFn ?? undefined} addLabel="Budgetposten: neu anlegen" />
      <ResourceListPage<BudgetItem>
        hideHeader
        backup="budgetItems"
        listKey="budget"
        pageKey="budget"
        perm="budget"
        entity="budget"
        service={api.budgetItems}
        columns={columns}
        rowLabel={(b) => b.title}
        defaultSort={{ field: 'title', direction: 'asc' }}
        onOpen={(b) => navigate(href(`budget/${b.id}`, 'business'))}
        onNew={() => navigate(href('budget/new', 'business'))}
        registerNew={registerNew}
        emptyTitle="Noch keine Budgetposten."
      />
    </div>
  );
}

export function BudgetEditor({ id }: { id: string }) {
  const { api, settings } = useApp();
  const can = useCan();
  const contacts = useContactOptions();
  const ed = useEditor<BudgetItem, BudgetItemInput>(api.budgetItems, id, () => emptyBudgetItem(todayIso()));
  const addContact = useAddContact(contacts, (cid) => ed.update((x) => ({ ...x, contactIds: [...x.contactIds, cid] })));
  const ro = !can('budget.write');
  if (ed.status === 'loading') return <LoadingState rows={6} />;
  if (ed.status === 'forbidden') return <ForbiddenState what="diesen Budgetposten" />;
  if (ed.status === 'error') return <ErrorState message={ed.loadError} onRetry={ed.reload} />;
  const d = ed.draft;
  return (
    <div className="pb-6" data-testid="budget-editor">
      <EditorHeader
        title={ed.isNew ? 'Neuer Budgetposten' : d.title}
        subtitle="Budget"
        onAdd={ro ? undefined : ed.isNew ? ed.reset : () => navigate(href('budget/new', 'business'), { force: true })}
        addLabel="Budgetposten: neu anlegen"
        extraActions={
          <EditorActions
            record={ed.record}
            noun="Budgetposten"
            readOnly={ro}
            canDelete={can('budget.delete')}
            dirty={ed.dirty}
            onDuplicate={(x) => api.budgetItems.duplicate(x)}
            onArchive={(x, a) => api.budgetItems.setArchived(x, a)}
            onRemove={(x, v) => api.budgetItems.remove(x, v)}
            onDuplicated={(nid) => navigate(href(`budget/${nid}`, 'business'))}
            onDone={back}
            testIdPrefix="budget"
          />
        }
        dirty={ed.dirty}
        onBack={back}
        onCancel={() => (ed.dirty ? (ed.reset(), notify.info('Änderungen verworfen')) : back())}
        onSave={
          ro
            ? undefined
            : async () => {
                const s = await ed.save();
                if (s && ed.isNew) navigate(href(`budget/${s.id}`, 'business'), { replace: true });
              }
        }
        saving={ed.saving}
      />
      <div className="grid gap-4 xl:grid-cols-[1fr_360px] items-start">
        <div className="space-y-4 min-w-0">
          <SectionCard title="Budgetposten" icon={Target}>
            <FormGrid cols={3}>
              <TextField label="Bezeichnung" required value={d.title} onChange={(v) => ed.update({ title: v })} error={ed.fieldErrors.title} placeholder="z. B. Miete Büro" disabled={ro} data-testid="budget-title" />
              <SelectField<BudgetKind> label="Art" value={d.kind} onChange={(v) => v && ed.update({ kind: v })} options={KIND_OPTIONS} allowEmpty={false} isDisabled={ro} data-testid="budget-kind" />
              {/* freier Text mit Vorschlägen: Eingetipptes gilt sofort */}
              <SearchSelect
                label="Kategorie"
                aria-label="Kategorie"
                placeholder=""
                value={d.category || null}
                onChange={(v) => ed.update({ category: v ?? '' })}
                onQueryChange={(v) => ed.update({ category: v })}
                options={[...(d.category && !BUDGET_CATEGORIES.includes(d.category) ? [{ value: d.category, label: d.category, loose: true }] : []), ...BUDGET_CATEGORIES.map((c) => ({ value: c, label: c }))]}
                strict
                error={ed.fieldErrors.category}
                isDisabled={ro}
                data-testid="budget-category"
              />
              <NumberField label={`Plan (${settings.defaultCurrency || 'CHF'})`} value={d.amount || null} onChange={(v) => ed.update({ amount: Math.max(0, v ?? 0) })} error={ed.fieldErrors.amount} hint="ohne MWST" disabled={ro} data-testid="budget-amount" />
              <SelectField<BudgetInterval> label="Zahlbar pro" value={d.interval} onChange={(v) => v && ed.update({ interval: v })} options={INTERVAL_OPTIONS} allowEmpty={false} isDisabled={ro} data-testid="budget-interval" />
              <div />
              <DateWithToday label="Erste Fälligkeit" value={d.startDate} onChange={(v) => ed.update({ startDate: v ?? '' })} error={ed.fieldErrors.startDate} disabled={ro} />
              <DateWithToday label="Gültig bis" value={d.endDate} onChange={(v) => ed.update({ endDate: v })} error={ed.fieldErrors.endDate} disabled={ro} />
            </FormGrid>
          </SectionCard>
          <SectionCard title="Ist" icon={ReceiptIcon}>
            <div className="space-y-4">
              <SelectField<BudgetSource> label="Kommt aus" value={d.source} onChange={(v) => v && ed.update({ source: v })} options={options(SOURCE_TEXT)} allowEmpty={false} isDisabled={ro} error={ed.fieldErrors.source} data-testid="budget-source" />
              <p className="text-xs text-[var(--muted)]">{SOURCE_HINT[d.source]}</p>
              {d.source === 'contacts' ? <PeoplePicker label={d.kind === 'income' ? 'Kunden' : 'Lieferanten'} empty="Noch kein Kontakt gewählt." values={d.contactIds} options={contacts} onChange={(contactIds) => ed.update({ contactIds })} error={ed.fieldErrors.contactIds} disabled={ro} action={addContact} testId="budget-contacts" /> : null}
              <FormGrid cols={3}>
                <NumberField label="MWST in Bankbuchungen %" value={d.bankVatPercent ?? null} onChange={(v) => ed.update({ bankVatPercent: v })} error={ed.fieldErrors.bankVatPercent} hint="Leer = keine MWST, z. B. Löhne" disabled={ro} data-testid="budget-bank-vat" />
              </FormGrid>
            </div>
          </SectionCard>
          {ed.record ? <BudgetBookingsCard item={ed.record} /> : null}
          <NotesCard notes={d.notes} onChange={(notes) => ed.update({ notes })} pending={ed.pending} setPending={ed.setPending} disabled={ro} errors={ed.fieldErrors} origin={`Budgetposten „${d.title}“`} contactId={d.contactIds[0] ?? null} />
        </div>
        <EditorAside className="min-w-0">
          <SectionCard title="Zuständig" icon={User}>
            <UserField label="Zuständig" value={d.responsibleUserId} onChange={(v) => ed.update({ responsibleUserId: v })} disabled={ro} />
          </SectionCard>
        </EditorAside>
      </div>
    </div>
  );
}
