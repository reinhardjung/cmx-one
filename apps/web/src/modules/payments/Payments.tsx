import { receiptTotals, type BankAccount, type BankAccountInput, type CamtImport, type PaymentTransaction, type PaymentTransactionInput, type Receipt } from '@cmx/contracts';
import { Button, Checkbox, Dialog, FileDrop, formatMoney, FormGrid, NumberField, notify, PageHeader, SimulatedBadge, StatusChip, Tabs, TextField, useFormat, type ColumnDef } from '@cmx/core';
import { useEffect, useState } from 'react';
import { useApp, useCan } from '../../app/context';
import { errorMessage, useLoad } from '../../app/hooks';
import { href, navigate, useRoute } from '../../app/router';
import { ResourceListPage } from '../shared/ResourceListPage';
import { SelectField } from '@cmx/core';

type Tab = 'overview' | 'transactions' | 'accounts';

export function Payments() {
  const route = useRoute();
  const tab: Tab = (route.params.get('tab') as Tab) ?? 'overview';
  const setTab = (t: Tab) => navigate(href('payments', route.params.get('module') ?? 'business', t === 'overview' ? {} : { tab: t }));
  return (
    <div data-testid="page-payments">
      <PageHeader title="Zahlungen" subtitle="Offene Posten, Zahlungseingänge und Bankkonten." />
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
      {tab === 'overview' ? <Overview onGo={setTab} /> : tab === 'transactions' ? <Transactions /> : <Accounts />}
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
  const unassigned = (value?.tx ?? []).filter((t) => !t.receiptId);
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
        <TextField label="Zeitraum von" type="date" value={from} onChange={setFrom} className="w-44" />
        <TextField label="Zeitraum bis" type="date" value={to} onChange={setTo} className="w-44" />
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
  const [open, setOpen] = useState(false);
  const [err, setErr] = useState('');
  return (
    <>
      <Button variant="ghost" size="sm" className="mt-3 -ml-2" onPress={() => setOpen(true)} isDisabled={!can('payments.import')}>
        Importhistorie / CAMT importieren
      </Button>
      <Dialog open={open} onClose={() => setOpen(false)} title="CAMT-Datei importieren" size="md">
        <p className="text-sm text-[var(--muted)] mb-3">
          CAMT.053 oder CAMT.054 aus dem E-Banking. Gutschriften werden automatisch einer offenen Rechnung zugeordnet und als bezahlt markiert, wenn die Zahlungsreferenz die Rechnungsnummer enthält und der Betrag exakt dem offenen Betrag entspricht. Alle anderen Buchungen bleiben zur manuellen Zuordnung.
        </p>
        <FileDrop
          accept=".xml"
          multiple={false}
          hint="CAMT.053/054-XML hier ablegen"
          onFiles={async ([f]) => {
            setErr('');
            try {
              const r = await api.transactions.importCamt(f!);
              notify.success('CAMT importiert', `${r.transactionCount} Buchungen, ${r.matchedCount} Rechnungen zugeordnet${r.duplicateCount ? `, ${r.duplicateCount} bereits vorhanden` : ''}`);
              setOpen(false);
            } catch (e) {
              setErr(errorMessage(e));
            }
          }}
        />
        {err ? <p role="alert" className="mt-2 text-sm text-[var(--danger)]">{err}</p> : null}
      </Dialog>
    </>
  );
}

function Transactions() {
  const { api } = useApp();
  const fmt = useFormat();
  const [edit, setEdit] = useState<PaymentTransaction | 'new' | null>(null);
  const [k, setK] = useState(0);
  const columns: ColumnDef<PaymentTransaction>[] = [
    { key: 'bookingDate', label: 'Buchungsdatum', width: 150, primary: true, render: (t) => fmt.date(t.bookingDate) },
    { key: 'counterparty', label: 'Gegenpartei', width: 200, render: (t) => t.counterparty },
    { key: 'reference', label: 'Referenz', width: 200, render: (t) => t.reference },
    { key: 'amount', label: 'Betrag', width: 140, render: (t) => formatMoney(t.amount, t.currency) },
    { key: 'receiptId', label: 'Zuordnung', width: 140, filter: 'none', render: (t) => (t.receiptId ? <StatusChip tone="success">zugeordnet</StatusChip> : <StatusChip tone="warning">offen</StatusChip>) },
  ];
  return (
    <>
      <ResourceListPage<PaymentTransaction>
        listKey="transactions"
        hideHeader
        pageKey="payments"
        perm="payments"
        entity="transaction"
        exportResource="transactions"
        service={api.transactions}
        columns={columns}
        rowLabel={(t) => `${t.bookingDate} ${t.counterparty}`}
        onOpen={(t) => setEdit(t)}
        onNew={() => setEdit('new')}
        reloadKey={k}
        emptyDescription="Transaktionen entstehen durch CAMT-Import (Integration offen) oder manuelle Erfassung."
      />
      <TransactionDialog value={edit} onClose={() => setEdit(null)} onSaved={() => (setEdit(null), setK((x) => x + 1))} />
    </>
  );
}

function TransactionDialog({ value, onClose, onSaved }: { value: PaymentTransaction | 'new' | null; onClose: () => void; onSaved: () => void }) {
  const { api, settings } = useApp();
  const [d, setD] = useState<PaymentTransactionInput>({ bankAccountId: null, bookingDate: new Date().toISOString().slice(0, 10), amount: 0, currency: settings.defaultCurrency, counterparty: '', reference: '', receiptId: null, externalRef: '', camtImportId: null });
  const [receipts, setReceipts] = useState<Receipt[]>([]);
  useEffect(() => {
    if (!value) return;
    api.receipts.list({ page: 1, pageSize: 500 }).then((r) => setReceipts(r.items), () => undefined);
    if (value !== 'new') {
      const { bankAccountId, bookingDate, amount, currency, counterparty, reference, receiptId, externalRef, camtImportId } = value;
      setD({ bankAccountId, bookingDate, amount, currency, counterparty, reference, receiptId, externalRef, camtImportId });
    }
  }, [value, api]);
  return (
    <Dialog
      open={!!value}
      onClose={onClose}
      title={value === 'new' ? 'Transaktion erfassen' : 'Transaktion'}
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
        <TextField label="Buchungsdatum" type="date" value={d.bookingDate} onChange={(v) => setD({ ...d, bookingDate: v })} />
        <NumberField label="Betrag" value={d.amount} onChange={(v) => setD({ ...d, amount: v ?? 0 })} />
        <TextField label="Gegenpartei" value={d.counterparty} onChange={(v) => setD({ ...d, counterparty: v })} />
        <TextField label="Referenz" value={d.reference} onChange={(v) => setD({ ...d, reference: v })} />
        <SelectField label="Beleg zuordnen" className="sm:col-span-2" value={d.receiptId} onChange={(v) => setD({ ...d, receiptId: v })} options={receipts.map((r) => ({ value: r.id, label: `${r.number} ${r.subject} (${formatMoney(receiptTotals(r).gross, r.currency)})` }))} />
      </FormGrid>
    </Dialog>
  );
}

function Accounts() {
  const { api } = useApp();
  const [edit, setEdit] = useState<BankAccount | 'new' | null>(null);
  const [k, setK] = useState(0);
  const columns: ColumnDef<BankAccount>[] = [
    { key: 'label', label: 'Bezeichnung', width: 180, primary: true, render: (b) => b.label },
    { key: 'bankName', label: 'Bankname', width: 180, render: (b) => b.bankName },
    { key: 'iban', label: 'IBAN', width: 240, render: (b) => <span className="font-mono text-xs">{b.iban}</span> },
    { key: 'currency', label: 'Währung', width: 90, render: (b) => b.currency },
    { key: 'holder', label: 'Kontoinhaber', width: 200, render: (b) => b.holder },
    { key: 'active', label: 'Aktiv', width: 90, filter: 'none', render: (b) => (b.active ? 'Ja' : 'Nein') },
  ];
  return (
    <>
      <ResourceListPage<BankAccount> hideHeader listKey="bankaccounts" pageKey="payments" perm="payments" entity="bankaccount" service={api.bankAccounts} columns={columns} rowLabel={(b) => b.label} onOpen={(b) => setEdit(b)} onNew={() => setEdit('new')} reloadKey={k} emptyTitle="Keine passenden Bankkonten vorhanden." />
      <AccountDialog value={edit} onClose={() => setEdit(null)} onSaved={() => (setEdit(null), setK((x) => x + 1))} />
    </>
  );
}

function AccountDialog({ value, onClose, onSaved }: { value: BankAccount | 'new' | null; onClose: () => void; onSaved: () => void }) {
  const { api, settings } = useApp();
  const empty: BankAccountInput = { label: '', bankName: '', iban: '', currency: settings.defaultCurrency, holder: '', active: true };
  const [d, setD] = useState<BankAccountInput>(empty);
  const [err, setErr] = useState('');
  useEffect(() => {
    if (value === 'new') setD(empty);
    else if (value) setD({ label: value.label, bankName: value.bankName, iban: value.iban, currency: value.currency, holder: value.holder, active: value.active });
    setErr('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return (
    <Dialog
      open={!!value}
      onClose={onClose}
      title={value === 'new' ? 'Bankkonto anlegen' : 'Bankkonto bearbeiten'}
      testId="account-dialog"
      footer={
        <>
          <Button onPress={onClose}>Abbrechen</Button>
          <Button
            variant="primary"
            onPress={async () => {
              try {
                await api.bankAccounts.save({ id: value !== 'new' ? value?.id : undefined, expectedVersion: value !== 'new' ? value?.version : undefined, data: d });
                notify.success('Gespeichert');
                onSaved();
              } catch (e) {
                setErr(errorMessage(e));
              }
            }}
          >
            Speichern
          </Button>
        </>
      }
    >
      <FormGrid cols={2}>
        <TextField label="Bezeichnung" required value={d.label} onChange={(v) => setD({ ...d, label: v })} />
        <TextField label="Bankname" value={d.bankName} onChange={(v) => setD({ ...d, bankName: v })} />
        <TextField label="IBAN" required value={d.iban} onChange={(v) => setD({ ...d, iban: v.toUpperCase() })} />
        <TextField label="Währung" value={d.currency} onChange={(v) => setD({ ...d, currency: v.toUpperCase() })} maxLength={3} />
        <TextField label="Kontoinhaber" value={d.holder} onChange={(v) => setD({ ...d, holder: v })} />
        <div className="self-end pb-2">
          <Checkbox label="Aktiv" checked={d.active} onChange={(v) => setD({ ...d, active: v })} />
        </div>
      </FormGrid>
      {err ? <p role="alert" className="mt-3 text-sm text-[var(--danger)]">{err}</p> : null}
    </Dialog>
  );
}
