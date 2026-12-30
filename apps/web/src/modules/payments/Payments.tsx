import { regionNumber, allocationSummary, dueInvoices, openInvoices, isReceiptOverdue, receiptTotals, TRANSACTION_STATE_TEXT, transactionState, type CamtImport, type CamtPreview, type PaymentTransaction, type Receipt } from '@cmx/contracts';
import { Button, todayIso, Dialog, FileDrop, formatMoney, labelOptions, notify, PageHeader, SimulatedBadge, StatusChip, Tabs, useFormat, type ColumnDef } from '@cmx/core';
import { useMemo, useState } from 'react';
import { useApp, useCan } from '../../app/context';
import { OverviewLockButton } from '../../app/dashboard-config';
import { errorMessage, useLoad } from '../../app/hooks';
import { href, navigate, useRoute } from '../../app/router';
import { openTile, span, tileHere } from '../../app/tile-filters';
import { useCurrencyFilterOptions } from '../shared/fields';
import { ResourceListPage } from '../shared/ResourceListPage';
import { defaultOverviewTiles, OverviewCard, statTile, useModuleOverview, useSharedLoad, type OverviewTileDef } from '../shared/ModuleOverview';
import { BankAccountsList } from './BankAccounts';
import { MissingReceiptsCard, YearDownloadCard } from './Bookkeeping';
import { PaymentOrderCards } from './PaymentOrders';
import { budgetText, useBudgetBank, withBudgetFilter } from './BudgetBooking';
import { useRegisterNew, type RegisterNew } from '../inventory/inventoryCommon';

type Tab = 'overview' | 'transactions' | 'accounts';

export function Payments({ tab: fixed }: { tab?: Tab } = {}) {
  const route = useRoute();
  const tab: Tab = fixed ?? (route.params.get('tab') as Tab) ?? 'overview';
  // „+“ neben dem Titel legt an, was der offene Reiter zeigt (Regel 9)
  const { addFn, registerNew } = useRegisterNew();
  const setTab = (t: Tab) => navigate(href('payments', route.params.get('module') ?? 'business', t === 'overview' ? {} : { tab: t }));
  const { api } = useApp();
  const fmt = useFormat();
  // Modulübersicht wie CMX One: Bestand und zuletzt gebuchte Transaktionen
  // Kennzahlen als einzelne Kacheln wie überall (einzeln aus-/einblendbar, verschiebbar; 15.12.2026)
  const overview = useModuleOverview('payments', [...payStats, ...defaultOverviewTiles({ service: api.transactions, label: (t) => t.counterparty || t.reference || 'Transaktion', detail: (t) => `${fmt.date(t.bookingDate)} · ${formatMoney(t.amount, t.currency)}`, onOpen: (t) => navigate(href(`payments/${t.id}`, 'business')), rowHref: (t) => href(`payments/${t.id}`, 'business'), openList: (tile) => tileHere(tile, { tab: 'transactions' }) })]);
  return (
    <div data-testid="page-payments">
      <PageHeader title="Zahlungen" subtitle="Offene Posten, Zahlungseingänge und Bankkonten." iconSlot={overview.menu} actions={<OverviewLockButton always={tab !== 'overview'} />} onAdd={addFn ?? undefined} addLabel={tab === 'accounts' ? 'Bankkonto: neu anlegen' : 'Transaktion: neu erfassen'} />
      {overview.view}
      <div className="mb-4">
        <Tabs
          label="Zahlungsbereiche"
          variant="pills"
          selected={tab}
          onChange={setTab}
          tabs={[
            { key: 'overview', label: 'Übersicht' },
            { key: 'transactions', label: 'Transaktionen' },
            { key: 'accounts', label: 'Bankkonten' },
          ]}
        />
      </div>
      {tab === 'overview' ? <Overview /> : tab === 'transactions' ? <Transactions registerNew={registerNew} /> : <BankAccountsList registerNew={registerNew} />}
    </div>
  );
}

type Period = 'month' | 'last_month' | 'year' | 'last_year' | 'custom';
/** G19: Zeitraum der Schnellwahl als [von, bis] (ISO-Daten, einschliesslich). */
export function periodRange(p: Exclude<Period, 'custom'>, today: string): [string, string] {
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7));
  const iso = (yy: number, mm: number, dd: number) => new Date(Date.UTC(yy, mm - 1, dd)).toISOString().slice(0, 10);
  if (p === 'year') return [`${y}-01-01`, `${y}-12-31`];
  if (p === 'last_year') return [`${y - 1}-01-01`, `${y - 1}-12-31`];
  if (p === 'month') return [iso(y, m, 1), iso(y, m + 1, 0)];
  return [iso(y, m - 1, 1), iso(y, m, 0)];
}
/** Beträge je Währung („CHF 1'200.00 · EUR 300.00“) */
const sumText = (items: { amount: number; currency: string }[]) => {
  const by = new Map<string, number>();
  for (const i of items) by.set(i.currency, (by.get(i.currency) ?? 0) + i.amount);
  return by.size ? [...by.entries()].map(([c, a]) => formatMoney(a, c)).join(' · ') : formatMoney(0);
};

/** Gemeinsame Daten der Zahlungs-Kennzahlen (eine Abfrage für alle vier Kacheln) */
function usePayFigures() {
  const { api } = useApp();
  const today = todayIso();
  const { value } = useSharedLoad(
    'payments-figures',
    async () => {
      const [r, t] = await Promise.all([api.receipts.list({ page: 1, pageSize: 1000 }), api.transactions.list({ page: 1, pageSize: 1000 })]);
      return { receipts: r.items, tx: t.items };
    },
    [api],
  );
  if (!value) return null;
  const [yFrom, yTo] = periodRange('year', today);
  const openOf = (r: Receipt) => receiptTotals(r).open;
  const open = openInvoices(value.receipts);
  const overdue = open.filter((r) => isReceiptOverdue(r, today));
  const inYear = (t: PaymentTransaction) => t.bookingDate >= yFrom && t.bookingDate <= yTo;
  const income = value.tx.filter((t) => inYear(t) && t.amount > 0);
  const unassigned = value.tx.filter((t) => ['open', 'partial'].includes(transactionState(t)));
  return {
    open: { n: open.length, sum: sumText(open.map((r) => ({ amount: openOf(r), currency: r.currency }))) },
    overdue: { n: overdue.length, sum: sumText(overdue.map((r) => ({ amount: openOf(r), currency: r.currency }))) },
    income: { n: income.length, sum: sumText(income.map((t) => ({ amount: t.amount, currency: t.currency }))) },
    unassigned: { n: unassigned.length, sum: sumText(unassigned.map((t) => ({ amount: allocationSummary(t).remaining, currency: t.currency }))) },
  };
}

const payStats: OverviewTileDef[] = [
  statTile('m-pay-open', 'Offene Rechnungen', () => {
    const f = usePayFigures();
    return f && { value: f.open.n, hint: `${f.open.sum} · Stand heute`, testId: 'pay-open-count' };
  }, undefined, openTile('receipts', 'open')),
  statTile('m-pay-overdue', 'Überfällig', () => {
    const f = usePayFigures();
    return f && { value: f.overdue.n, hint: `${f.overdue.sum} · Stand heute`, tone: f.overdue.n ? 'danger' : undefined, testId: 'pay-overdue-count' };
  }, undefined, openTile('receipts', 'overdue')),
  statTile('m-pay-income', 'Eingegangen', () => {
    const f = usePayFigures();
    return f && { value: f.income.n, hint: `${f.income.sum} · dieses Jahr`, testId: 'pay-income-count' };
  }, undefined, () => tileHere(`positive:${span(...periodRange('year', todayIso()))}`, { tab: 'transactions' })()),
  statTile('m-pay-unassigned', 'Nicht zugeordnet', () => {
    const f = usePayFigures();
    return f && { value: f.unassigned.n, hint: `${f.unassigned.sum} · offen`, testId: 'pay-unassigned-count' };
  }, undefined, tileHere('unassigned', { tab: 'transactions' })),
];

function Overview() {
  const { api } = useApp();
  const fmt = useFormat();
  const today = todayIso();
  const { value } = useLoad(async () => {
    const [r, t, imports] = await Promise.all([api.receipts.list({ page: 1, pageSize: 1000 }), api.transactions.list({ page: 1, pageSize: 1000 }), api.transactions.imports()]);
    return { receipts: r.items, tx: t.items, imports };
  }, [api]);
  const openOf = (r: Receipt) => receiptTotals(r).open;
  // offen = nicht bezahlt (auch noch nicht fällig), fällig = Fälligkeit heute oder früher – je höchstens 6 (15.12.2026)
  const byDue = (a: Receipt, b: Receipt) => (a.dueDate ?? a.receiptDate).localeCompare(b.dueDate ?? b.receiptDate);
  const oldestOpen = [...openInvoices(value?.receipts ?? [])].sort(byDue).slice(0, 6);
  const dueNow = [...dueInvoices(value?.receipts ?? [], today)].sort(byDue).slice(0, 6);
  const row = (r: Receipt) => {
    const late = isReceiptOverdue(r, today);
    return (
      <li key={r.id} className="py-1.5 flex items-center gap-2 text-sm min-w-0" data-testid="pay-open-row">
        <a href={href(`receipts/${r.id}`, 'business')} className="font-medium truncate text-left hover:underline min-w-0 flex-1">
          {r.subject || r.number}
        </a>
        <span className={`text-xs truncate ${late ? 'text-[var(--danger)]' : 'text-[var(--muted)]'}`}>{r.dueDate ? `${late ? 'überfällig seit' : 'fällig'} ${fmt.date(r.dueDate)}` : ''}</span>
        <span className="ml-auto tabular-nums shrink-0">{formatMoney(openOf(r) > 0.004 ? openOf(r) : receiptTotals(r).gross, r.currency)}</span>
      </li>
    );
  };
  return (
    <div className="space-y-4">
      {/* Karten und Listenzeilen wie überall (OverviewCard, höchstens 6 Einträge; 15.12.2026) */}
      <div className="grid gap-4 lg:grid-cols-2">
        <OverviewCard title="Offene Rechnungen" hint="Nicht bezahlt, auch noch nicht fällig · älteste Fälligkeit zuerst" onOpen={openTile('receipts', 'open')} testId="pay-open-list">
          {oldestOpen.length ? <ul className="divide-y divide-[var(--separator)]">{oldestOpen.map(row)}</ul> : <p className="text-sm text-[var(--muted)] py-1">Keine offenen Rechnungen.</p>}
        </OverviewCard>
        <OverviewCard title="Fällige Rechnungen" hint="Fälligkeit heute oder früher" onOpen={openTile('receipts', 'payable')} testId="pay-due-list">
          {dueNow.length ? <ul className="divide-y divide-[var(--separator)]">{dueNow.map(row)}</ul> : <p className="text-sm text-[var(--muted)] py-1">Keine fälligen Rechnungen.</p>}
        </OverviewCard>
      </div>
      <PaymentOrderCards />
      <div className="grid gap-4 lg:grid-cols-2">
        <MissingReceiptsCard />
        <YearDownloadCard />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <OverviewCard title="Zuletzt importierte CAMT-Dateien" onOpen={tileHere('all', { tab: 'transactions' })} testId="pay-camt-list">
          {api.kind === 'mock' ? <SimulatedBadge /> : null}
          {value?.imports.length ? (
            <ul className="divide-y divide-[var(--separator)]">
              {value.imports.slice(0, 6).map((i: CamtImport) => (
                <li key={i.id} className="py-1.5 flex items-center gap-2 text-sm min-w-0">
                  <span className="font-medium truncate min-w-0 flex-1">{i.fileName}</span>
                  <span className="text-xs text-[var(--muted)] truncate">
                    {i.transactionCount} Buchungen, {i.matchedCount} zugeordnet
                  </span>
                  <span className="ml-auto tabular-nums shrink-0 text-[var(--muted)]">{fmt.date(i.importedAt.slice(0, 10))}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-[var(--muted)] py-1">Noch keine CAMT-Datei importiert.</p>
          )}
          <div className="mt-3">
            <CamtImportButton />
          </div>
        </OverviewCard>
        <OverviewCard title="Letzte Zahlungsaktivitäten" onOpen={tileHere('all', { tab: 'transactions' })} testId="pay-tx-list">
          {value?.tx.length ? (
            <ul className="divide-y divide-[var(--separator)]">
              {value.tx.slice(0, 6).map((t: PaymentTransaction) => (
                <li key={t.id} className="py-1.5 flex items-center gap-2 text-sm min-w-0">
                  <span className="font-medium truncate min-w-0 flex-1">{t.counterparty || t.reference || 'Transaktion'}</span>
                  <span className="text-xs text-[var(--muted)]">{fmt.date(t.bookingDate)}</span>
                  <span className="ml-auto tabular-nums shrink-0">{formatMoney(t.amount, t.currency)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-[var(--muted)] py-1">Noch keine Zahlungsaktivitäten vorhanden.</p>
          )}
        </OverviewCard>
      </div>
    </div>
  );
}

function CamtImportButton() {
  const { api } = useApp();
  const can = useCan();
  const fmt = useFormat();
  const [open, setOpen] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<CamtPreview | null>(null);
  const close = () => (setOpen(false), setFile(null), setPreview(null), setErr(''));
  // Altversion: erst „CAMT-Datei prüfen“ (Vorschau), dann „Import bestätigen“
  const check = async (f: File) => {
    setErr('');
    setBusy(true);
    try {
      setPreview(await api.transactions.previewCamt(f));
      setFile(f);
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const confirm = async () => {
    if (!file) return;
    setBusy(true);
    try {
      const r = await api.transactions.importCamt(file);
      notify.success('CAMT importiert', `${r.transactionCount} Buchungen, ${r.matchedCount} Rechnungen zugeordnet${r.duplicateCount ? `, ${r.duplicateCount} Duplikate übersprungen` : ''}`);
      close();
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Button variant="ghost" size="sm" className="mt-3 -ml-2" onPress={() => setOpen(true)} isDisabled={!can('payments.import')}>
        Importhistorie / CAMT importieren
      </Button>
      <Dialog
        open={open}
        onClose={close}
        title={preview ? 'Importvorschau' : 'CAMT-Datei importieren'}
        size={preview ? 'lg' : 'md'}
        testId="camt-dialog"
        footer={
          preview ? (
            <>
              <Button onPress={() => (setPreview(null), setFile(null))} isDisabled={busy}>
                Andere Datei
              </Button>
              <Button variant="primary" onPress={() => void confirm()} isPending={busy} isDisabled={preview.alreadyImported || !preview.newCount} data-testid="camt-confirm">
                Import bestätigen
              </Button>
            </>
          ) : null
        }
      >
        {!preview ? (
          <>
            <p className="text-sm text-[var(--muted)] mb-3">
              CAMT.053 oder CAMT.054 aus dem E-Banking. Die Datei wird zuerst geprüft: Du siehst neue Buchungen, Duplikate und erkannte Rechnungen, bevor etwas gebucht wird. Gutschriften werden einer offenen Rechnung zugeordnet, wenn die Zahlungsreferenz die Rechnungsnummer enthält und der Betrag exakt dem offenen Betrag entspricht. Belastungen werden einer bestätigten Lieferantenrechnung zugeordnet, wenn Referenz, Rechnungsnummer oder IBAN und der Betrag eindeutig passen.
            </p>
            <FileDrop accept=".xml" multiple={false} hint={busy ? 'Datei wird geprüft …' : 'CAMT.053/054-XML hier ablegen'} onFiles={([f]) => void check(f!)} />
          </>
        ) : (
          <div className="space-y-3" data-testid="camt-preview">
            <div className="flex flex-wrap gap-2 text-sm">
              <StatusChip tone="accent">{preview.newCount} neu</StatusChip>
              <StatusChip tone="success">{preview.matchedCount} Rechnungen erkannt</StatusChip>
              {preview.duplicateCount ? <StatusChip tone="warning">{preview.duplicateCount} Duplikate werden übersprungen</StatusChip> : null}
              <span className="text-[var(--muted)] ml-auto truncate" title={preview.sha256}>
                {preview.fileName} · Prüfsumme {preview.sha256.slice(0, 12)}…
              </span>
            </div>
            {preview.alreadyImported ? (
              <p role="alert" className="text-sm text-[var(--danger)]">
                Diese Datei wurde bereits importiert. Ein erneuter Import ist nicht möglich.
              </p>
            ) : null}
            <div className="rounded-xl border border-[var(--border)] overflow-auto max-h-[50dvh]">
              <table className="w-full text-sm">
                <thead className="bg-[var(--surface-secondary)] text-xs text-[var(--muted)] sticky top-0">
                  <tr>
                    <th className="text-left px-3 py-2">Datum</th>
                    <th className="text-left px-3 py-2">Gegenpartei</th>
                    <th className="text-left px-3 py-2">Referenz</th>
                    <th className="text-right px-3 py-2">Betrag</th>
                    <th className="text-left px-3 py-2">Prüfergebnis</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.entries.map((e, i) => (
                    <tr key={i} className="border-t border-[var(--separator)]">
                      <td className="px-3 py-1.5 whitespace-nowrap">{fmt.date(e.bookingDate)}</td>
                      <td className="px-3 py-1.5">{e.counterparty || '–'}</td>
                      <td className="px-3 py-1.5 max-w-[220px] truncate" title={e.reference}>
                        {e.reference || '–'}
                      </td>
                      <td className="px-3 py-1.5 text-right tabular-nums whitespace-nowrap">{formatMoney(e.amount, e.currency)}</td>
                      <td className="px-3 py-1.5">
                        {e.status === 'duplicate' ? (
                          <StatusChip tone="warning">Duplikat</StatusChip>
                        ) : e.match ? (
                          <StatusChip tone="success">Rechnung {e.match.number}</StatusChip>
                        ) : (
                          <StatusChip tone="neutral">Neu, ungeklärt</StatusChip>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
        {err ? (
          <p role="alert" className="mt-2 text-sm text-[var(--danger)]">
            {err}
          </p>
        ) : null}
      </Dialog>
    </>
  );
}
function Transactions({ registerNew }: { registerNew: RegisterNew }) {
  const { api } = useApp();
  const fmt = useFormat();
  // Bezeichnungen für Bankkonto und zugeordneten Beleg
  const { value: refs } = useLoad(async () => {
    const [accounts, receipts] = await Promise.all([api.bankAccounts.list({ page: 1, pageSize: 500 }), api.receipts.list({ page: 1, pageSize: 1000, includeArchived: true })]);
    return { accounts: accounts.items, receipts: receipts.items };
  }, [api]);
  const bank = useBudgetBank();
  const service = useMemo(() => withBudgetFilter(api.transactions, bank), [api, bank.value]);
  const TONE = { open: 'warning', partial: 'warning', assigned: 'success', reversal: 'danger' } as const;
  // Original CMX One 1.17.39 (business/payments PaymentsWorkspace): Buchungsdatum, Valutadatum, Zahlungspflichtiger / Empfänger, Verwendungszweck, Referenznummer, Betrag, Währung,
  // Zugeordneter Beleg, Zuordnungsstatus (Auswahlfilter statt Reiter), Bankkonto; Rest (Altversion Teilzuordnung) bleibt
  const currencyOptions = useCurrencyFilterOptions('receipts');
  const columns: ColumnDef<PaymentTransaction>[] = [
    { key: 'bookingDate', label: 'Buchungsdatum', width: 150, primary: true, render: (t) => fmt.date(t.bookingDate) },
    { key: 'valueDate', label: 'Valutadatum', width: 150, filter: 'date', render: (t) => fmt.date(t.valueDate) },
    { key: 'counterparty', label: 'Zahlungspflichtiger / Empfänger', width: 230, render: (t) => t.counterparty },
    { key: 'purpose', label: 'Verwendungszweck', width: 260, render: (t) => <span className="line-clamp-1">{t.purpose}</span> },
    { key: 'reference', label: 'Referenznummer', width: 200, render: (t) => t.reference },
    { key: 'amount', label: 'Betrag', width: 150, amount: true, render: (t) => <span className="tabular-nums">{regionNumber(t.amount, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span> },
    { key: 'currency', label: 'Währung', width: 100, filter: 'suggest', filterOptions: currencyOptions, render: (t) => t.currency },
    { key: 'receipt', label: 'Zugeordneter Beleg', width: 220, render: (t) => { const r = refs?.receipts.find((x) => x.id === t.receiptId); return r ? [r.number, r.subject].filter(Boolean).join(' · ') : ''; } },
    { key: 'state', label: 'Zuordnungsstatus', width: 200, filter: 'select', filterOptions: (Object.keys(TRANSACTION_STATE_TEXT) as (keyof typeof TRANSACTION_STATE_TEXT)[]).map((x) => ({ value: TRANSACTION_STATE_TEXT[x], label: TRANSACTION_STATE_TEXT[x] })), render: (t) => <StatusChip tone={TONE[transactionState(t)]}>{TRANSACTION_STATE_TEXT[transactionState(t)]}</StatusChip> },
    // Regel 115: nur mit Recht „budget“; zugeordneter Posten oder Vorschlag
    ...(bank.allowed ? [{ key: 'budget', label: 'Budget', width: 260, sortable: false, render: (t) => { const b = budgetText(bank, t.id); return b ? b.suggested ? <StatusChip tone="warning">Vorschlag: {b.text}</StatusChip> : b.text : ''; } } satisfies ColumnDef<PaymentTransaction>] : []),
    // Altversion: offener Restbetrag einer Zahlung, die nur teilweise zugeordnet ist
    { key: 'remaining', label: 'Rest', width: 120, amount: true, render: (t) => (t.reversalOfId ? '' : formatMoney(allocationSummary(t).remaining, t.currency)) },
    { key: 'bankAccount', label: 'Bankkonto', width: 250, filter: 'suggest', filterOptions: labelOptions((refs?.accounts ?? []).map((a) => a.label)), render: (t) => refs?.accounts.find((x) => x.id === t.bankAccountId)?.label ?? '' },
  ];
  return (
    <ResourceListPage<PaymentTransaction>
      listKey="transactions"
      hideHeader
      pageKey="payments"
      perm="payments"
      entity="transaction"
      backup="transactions"
      service={service}
      columns={columns}
      rowLabel={(t) => `${t.bookingDate} ${t.counterparty}`}
      rowHref={(t) => href(`payments/${t.id}`, 'business')}
      onNew={() => navigate(href('payments/new', 'business'))}
      registerNew={registerNew}
      defaultSort={{ field: 'bookingDate', direction: 'desc' }}
    />
  );
}
