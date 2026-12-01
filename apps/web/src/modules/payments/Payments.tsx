import { allocationSummary, receiptTotals, suggestAllocation, TRANSACTION_STATE_TEXT, transactionState, type CamtImport, type PaymentAllocation, type CamtPreview, type PaymentTransaction, type PaymentTransactionInput, type Receipt } from '@cmx/contracts';
import { DateField, Button, Dialog, FileDrop, formatMoney, FormGrid, IconButton, NumberField, Trash2, notify, PageHeader, SimulatedBadge, StatusChip, Tabs, TextField, useFormat, type ColumnDef } from '@cmx/core';
import { useEffect, useState } from 'react';
import { useApp, useCan } from '../../app/context';
import { errorMessage, useLoad, useDraftBaseline } from '../../app/hooks';
import { href, navigate, useRoute } from '../../app/router';
import { ResourceListPage } from '../shared/ResourceListPage';
import { defaultOverviewTiles, useModuleOverview } from '../shared/ModuleOverview';
import { BankAccountsManager } from './BankAccounts';
import { SelectField } from '@cmx/core';

type Tab = 'overview' | 'transactions' | 'accounts';

export function Payments() {
  const route = useRoute();
  const tab: Tab = (route.params.get('tab') as Tab) ?? 'overview';
  const setTab = (t: Tab) => navigate(href('payments', route.params.get('module') ?? 'business', t === 'overview' ? {} : { tab: t }));
  const { api } = useApp();
  const fmt = useFormat();
  // Modulübersicht wie CMX One: Bestand und zuletzt gebuchte Transaktionen
  const overview = useModuleOverview('payments', defaultOverviewTiles({ service: api.transactions, label: (t) => t.counterparty || t.reference || 'Transaktion', detail: (t) => `${fmt.date(t.bookingDate)} · ${formatMoney(t.amount, t.currency)}`, onOpen: () => setTab('transactions') }));
  return (
    <div data-testid="page-payments">
      <PageHeader title="Zahlungen" subtitle="Offene Posten, Zahlungseingänge und Bankkonten." iconSlot={overview.menu} />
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
      {tab === 'overview' ? <Overview onGo={setTab} /> : tab === 'transactions' ? <Transactions /> : <BankAccountsManager />}
    </div>
  );
}

function Overview({ onGo }: { onGo: (t: Tab) => void }) {
  const { api } = useApp();
  const fmt = useFormat();
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const { value } = useLoad(async () => {
    const [r, t, imports] = await Promise.all([api.receipts.list({ page: 1, pageSize: 1000 }), api.transactions.list({ page: 1, pageSize: 1000 }), api.transactions.imports()]);
    return { receipts: r.items, tx: t.items, imports };
  }, [api]);
  const today = new Date().toISOString().slice(0, 10);
  const invoices = (value?.receipts ?? []).filter((r: Receipt) => r.type === 'invoice' && r.status !== 'cancelled');
  const open = invoices.filter((r) => r.paymentStatus !== 'paid');
  const overdue = open.filter((r) => r.dueDate && r.dueDate < today);
  const inRange = (value?.tx ?? []).filter((t) => (!from || t.bookingDate >= from) && (!to || t.bookingDate <= to) && t.amount > 0);
  const unassigned = (value?.tx ?? []).filter((t) => ['open', 'partial'].includes(transactionState(t)));
  const card = (title: string, val: React.ReactNode, link: string, go: () => void, testId: string) => (
    <div className="cmx-card p-5" data-testid={testId}>
      <h2 className="font-semibold">{title}</h2>
      <div className="text-2xl font-semibold mt-2">{val}</div>
      <Button variant="ghost" size="sm" className="mt-2 -ml-2" onPress={go}>
        {link}
      </Button>
    </div>
  );
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-3">
        <DateField label="Zeitraum von" value={from} onChange={setFrom} className="w-44" />
        <DateField label="Zeitraum bis" value={to} onChange={setTo} className="w-44" />
      </div>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {card('Offene Rechnungen', open.length, 'Offene Posten ansehen', () => navigate(href('receipts', 'business')), 'pay-open')}
        {card('Überfällige Rechnungen', overdue.length, 'Überfällige Posten ansehen', () => navigate(href('receipts', 'business')), 'pay-overdue')}
        {card('Zahlungseingänge im Zeitraum', inRange.length ? formatMoney(inRange.reduce((s, t) => s + t.amount, 0)) : <span className="text-sm font-normal">Keine Zahlungseingänge im Zeitraum.</span>, 'Transaktionen', () => onGo('transactions'), 'pay-income')}
        {card('Nicht vollständig zugeordnet', unassigned.length, 'Transaktionen prüfen', () => onGo('transactions'), 'pay-unassigned')}
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="cmx-card p-5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-semibold">Zuletzt importierte CAMT-Dateien</h2>
            {api.kind === 'mock' ? <SimulatedBadge /> : null}
          </div>
          {value?.imports.length ? (
            <ul className="mt-3 text-sm space-y-1">
              {value.imports.slice(0, 5).map((i: CamtImport) => (
                <li key={i.id}>
                  {fmt.dateTime(i.importedAt)} · {i.fileName} · {i.transactionCount} Buchungen, {i.matchedCount} zugeordnet
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-[var(--muted)] text-center py-6">Noch keine CAMT-Datei importiert.</p>
          )}
          <CamtImportButton />
        </div>
        <div className="cmx-card p-5">
          <h2 className="font-semibold">Letzte Zahlungsaktivitäten</h2>
          {value?.tx.length ? (
            <ul className="mt-3 text-sm space-y-1">
              {value.tx.slice(0, 5).map((t: PaymentTransaction) => (
                <li key={t.id} className="flex justify-between">
                  <span>
                    {fmt.date(t.bookingDate)} · {t.counterparty}
                  </span>
                  <span className="tabular-nums">{formatMoney(t.amount, t.currency)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-[var(--muted)] text-center py-6">Noch keine Zahlungsaktivitäten vorhanden.</p>
          )}
        </div>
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
              CAMT.053 oder CAMT.054 aus dem E-Banking. Die Datei wird zuerst geprüft: Du siehst neue Buchungen, Duplikate und erkannte Rechnungen, bevor etwas gebucht wird. Gutschriften werden einer offenen Rechnung zugeordnet, wenn die Zahlungsreferenz die Rechnungsnummer enthält und der Betrag exakt dem offenen Betrag entspricht.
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
function Transactions() {
  const { api } = useApp();
  const fmt = useFormat();
  const [edit, setEdit] = useState<PaymentTransaction | 'new' | null>(null);
  const [k, setK] = useState(0);
  // Altversion: „Ungeklärte Transaktionen“, Zuordnungen, Rückbuchungen
  const [state, setState] = useState<'all' | keyof typeof TRANSACTION_STATE_TEXT>('all');
  const TONE = { open: 'warning', partial: 'warning', assigned: 'success', reversal: 'danger' } as const;
  const columns: ColumnDef<PaymentTransaction>[] = [
    { key: 'bookingDate', label: 'Buchungsdatum', width: 150, primary: true, render: (t) => fmt.date(t.bookingDate) },
    { key: 'counterparty', label: 'Gegenpartei', width: 200, render: (t) => t.counterparty },
    { key: 'reference', label: 'Referenz', width: 200, render: (t) => t.reference },
    { key: 'amount', label: 'Betrag', width: 140, render: (t) => formatMoney(t.amount, t.currency) },
    { key: 'state', label: 'Zustand', width: 150, render: (t) => <StatusChip tone={TONE[transactionState(t)]}>{TRANSACTION_STATE_TEXT[transactionState(t)]}</StatusChip> },
    // Altversion: offener Restbetrag einer Zahlung, die nur teilweise zugeordnet ist
    { key: 'remaining', label: 'Rest', width: 120, render: (t) => (t.reversalOfId ? '' : formatMoney(allocationSummary(t).remaining, t.currency)) },
  ];
  return (
    <>
      <ResourceListPage<PaymentTransaction>
        listKey="transactions"
        hideHeader
        pageKey="payments"
        perm="payments"
        entity="transaction"
        backup="transactions"
        service={api.transactions}
        columns={columns}
        rowLabel={(t) => `${t.bookingDate} ${t.counterparty}`}
        onOpen={(t) => setEdit(t)}
        onNew={() => setEdit('new')}
        reloadKey={`${k}|${state}`}
        baseFilters={state === 'all' ? undefined : { state: TRANSACTION_STATE_TEXT[state] }}
        defaultSort={{ field: 'bookingDate', direction: 'desc' }}
        above={
          <div className="mb-3">
            <Tabs
              label="Zustand"
              selected={state}
              onChange={setState}
              tabs={[
                { key: 'all', label: 'Alle' },
                { key: 'open', label: 'Ungeklärt' },
                { key: 'partial', label: 'Teilzuordnung' },
                { key: 'assigned', label: 'Zugeordnet' },
                { key: 'reversal', label: 'Rückbuchungen' },
              ]}
            />
          </div>
        }
        emptyDescription="Transaktionen entstehen durch CAMT-Import (Integration offen) oder manuelle Erfassung."
      />
      <TransactionDialog value={edit} onNew={() => setEdit('new')} onClose={() => setEdit(null)} onSaved={() => (setEdit(null), setK((x) => x + 1))} />
    </>
  );
}

function TransactionDialog({ value, onNew, onClose, onSaved }: { value: PaymentTransaction | 'new' | null; onNew: () => void; onClose: () => void; onSaved: () => void }) {
  const { api, settings } = useApp();
  const empty = (): PaymentTransactionInput => ({ bankAccountId: null, bookingDate: new Date().toISOString().slice(0, 10), amount: 0, currency: settings.defaultCurrency, counterparty: '', reference: '', receiptId: null, allocations: [], externalRef: '', camtImportId: null, reversalOfId: null });
  const [d, setD] = useState<PaymentTransactionInput>(empty);
  const [receipts, setReceipts] = useState<Receipt[]>([]);
  const [others, setOthers] = useState<PaymentTransaction[]>([]);
  const base = useDraftBaseline(d);
  const load = (v: PaymentTransaction | 'new') => {
    let next = empty();
    if (v !== 'new') {
      const { bankAccountId, bookingDate, amount, currency, counterparty, reference, receiptId, allocations, externalRef, camtImportId, reversalOfId } = v;
      next = { bankAccountId, bookingDate, amount, currency, counterparty, reference, receiptId, allocations: allocations ?? [], externalRef, camtImportId, reversalOfId };
    }
    setD(next);
    base.mark(next);
  };
  useEffect(() => {
    if (!value) return;
    api.receipts.list({ page: 1, pageSize: 500 }).then((r) => setReceipts(r.items), () => undefined);
    api.transactions.list({ page: 1, pageSize: 500 }).then((r) => setOthers(r.items), () => undefined);
    load(value);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, api]);
  return (
    <Dialog
      open={!!value}
      onClose={onClose}
      title={value === 'new' ? 'Transaktion erfassen' : 'Transaktion'}
      onAdd={() => (value === 'new' ? load('new') : onNew())}
      addLabel="Transaktion: neu erfassen"
      dirty={base.dirty}
      footer={
        <>
          <Button onPress={onClose}>Abbrechen</Button>
          <Button
            variant="primary"
            onPress={async () => {
              try {
                await api.transactions.save({ id: value !== 'new' ? value?.id : undefined, expectedVersion: value !== 'new' ? value?.version : undefined, data: d });
                notify.success('Gespeichert');
                onSaved();
              } catch (e) {
                notify.error('Speichern fehlgeschlagen', errorMessage(e));
              }
            }}
          >
            Speichern
          </Button>
        </>
      }
    >
      <FormGrid cols={2}>
        <DateField label="Buchungsdatum" value={d.bookingDate} onChange={(v) => setD({ ...d, bookingDate: v })} />
        <NumberField label="Betrag" value={d.amount} onChange={(v) => setD({ ...d, amount: v ?? 0 })} />
        <TextField label="Gegenpartei" value={d.counterparty} onChange={(v) => setD({ ...d, counterparty: v })} />
        <TextField label="Referenz" value={d.reference} onChange={(v) => setD({ ...d, reference: v })} />
        <Allocations className="sm:col-span-2" value={d} receipts={receipts} onChange={(allocations) => setD({ ...d, allocations, receiptId: allocations[0]?.receiptId ?? null })} />
        {d.amount < 0 || d.reversalOfId ? (
          <SelectField
            label="Rückbuchung einer ursprünglichen Zahlung"
            placeholder="Keine Rückbuchung"
            className="sm:col-span-2"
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
              setD({ ...d, reversalOfId: v, allocations, receiptId: allocations[0]?.receiptId ?? null });
            }}
            options={others
              .filter((x) => x.amount > 0 && (value === 'new' || x.id !== value?.id))
              .map((x) => ({ value: x.id, label: `${x.bookingDate} · ${x.counterparty || 'ohne Gegenpartei'} · ${formatMoney(x.amount, x.currency)}` }))}
            data-testid="field-reversalOf"
          />
        ) : null}
      </FormGrid>
    </Dialog>
  );
}


/**
 * Altversion „Zuordnung“: eine Zahlung auf mehrere Belege verteilen. Neuer Beleg schlägt den offenen Betrag
 * des Belegs vor (höchstens den Rest der Zahlung); der nicht zugeordnete Rest bleibt offen.
 */
function Allocations({ value, receipts, onChange, className }: { value: PaymentTransactionInput; receipts: Receipt[]; onChange: (a: PaymentAllocation[]) => void; className?: string }) {
  const list = value.allocations;
  const { allocated, remaining } = allocationSummary({ amount: value.amount, allocations: list });
  const label = (r: Receipt) => `${r.number || 'ohne Nummer'} ${r.subject} · offen ${formatMoney(receiptTotals(r).open, r.currency)}`;
  const candidates = receipts.filter((r) => r.currency === value.currency && r.status !== 'cancelled' && !list.some((a) => a.receiptId === r.id));
  return (
    <div className={className} data-testid="allocations">
      <div className="flex items-baseline justify-between gap-2 mb-2">
        <h3 className="text-sm font-semibold">Zuordnungen</h3>
        <span className="text-xs text-[var(--muted)]" data-testid="alloc-summary">
          Zugeordnet {formatMoney(allocated, value.currency)} · Rest {formatMoney(remaining, value.currency)}
        </span>
      </div>
      {list.map((a) => {
        const r = receipts.find((x) => x.id === a.receiptId);
        return (
          <div key={a.id} className="grid grid-cols-[1fr_9rem_auto] gap-2 items-end mb-2" data-testid="alloc-row">
            <div className="min-w-0 text-sm pb-2.5 truncate" title={r ? label(r) : ''}>
              {r ? `${r.number || 'ohne Nummer'} ${r.subject}` : 'Beleg nicht verfügbar'}
            </div>
            <NumberField label="Anteil" value={a.amount} onChange={(v) => onChange(list.map((x) => (x.id === a.id ? { ...x, amount: v ?? 0 } : x)))} data-testid="alloc-amount" />
            <IconButton icon={Trash2} size="sm" label="Zuordnung entfernen" onPress={() => onChange(list.filter((x) => x.id !== a.id))} />
          </div>
        );
      })}
      <SelectField
        label={list.length ? 'Weiteren Beleg zuordnen' : 'Beleg zuordnen'}
        placeholder={remaining === 0 && value.amount !== 0 ? 'Vollständig zugeordnet' : 'Beleg wählen'}
        value={null}
        isDisabled={value.amount === 0 || remaining === 0}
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
