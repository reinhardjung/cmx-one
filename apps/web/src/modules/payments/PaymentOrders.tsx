/** Zahlungsdateien pain.001 für Lieferantenrechnungen (Regel 155): erstellen, herunterladen, zurücknehmen */
import { debtorIssue, executionDateIssue, groupIban, compactIban, paymentIssues, paymentWarnings, type PaymentCandidate, type PaymentDetails, type PaymentOrder } from '@cmx/contracts';
import { Button, Checkbox, ConfirmDialog, DateField, Dialog, Download, FormGrid, formatMoney, notify, SelectField, SimulatedBadge, StatusChip, TextField, todayIso, useFormat, stopOnInvalidDate } from '@cmx/core';
import { useState } from 'react';
import { useApp, useCan } from '../../app/context';
import { downloadBlob, errorMessage, useLoad } from '../../app/hooks';
import { href } from '../../app/router';
import { listAll } from '../shared/backup';
import { OverviewCard } from '../shared/ModuleOverview';
import { RecordLabel } from '../shared/RecordLabel';

const sums = (items: { amount: number; currency: string }[]) => {
  const by = new Map<string, number>();
  for (const i of items) by.set(i.currency, (by.get(i.currency) ?? 0) + i.amount);
  return [...by].map(([c, a]) => formatMoney(a, c)).join(' · ');
};
const EMPTY = (text: string) => <p className="text-sm text-[var(--muted)] py-1">{text}</p>;

/** Stand einer Zahlungsdatei in Worten */
function orderState(o: PaymentOrder): { text: string; tone: 'success' | 'neutral' | 'accent' } {
  const valid = o.items.filter((i) => !i.releasedAt);
  const paid = valid.filter((i) => i.paid).length;
  if (!valid.length) return { text: 'Zurückgenommen', tone: 'neutral' };
  return paid === valid.length ? { text: 'Bezahlt', tone: 'success' } : { text: paid ? `${paid} von ${valid.length} bezahlt` : 'Noch nicht bezahlt', tone: 'accent' };
}

export function PaymentOrderCards() {
  const { api } = useApp();
  const can = useCan();
  const fmt = useFormat();
  const today = todayIso();
  const [creating, setCreating] = useState(false);
  const [shown, setShown] = useState<PaymentOrder | null>(null);
  const { value, status, error, reload } = useLoad(async () => {
    const [open, orders] = await Promise.all([api.paymentOrders.candidates(), api.paymentOrders.list()]);
    return { open, orders };
  }, [api]);
  const problem = status === 'error' || status === 'forbidden' ? EMPTY(error) : null;
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <OverviewCard title="Offene Lieferantenrechnungen" hint={value?.open.length ? `${sums(value.open)} · älteste Fälligkeit zuerst` : undefined} testId="pay-bills-list">
        {value?.open.length ? (
          <ul className="divide-y divide-[var(--separator)]">
            {value.open.slice(0, 6).map((c) => {
              const late = !!c.dueDate && c.dueDate < today;
              return (
                <li key={c.receiptId} className="py-1.5 flex items-center gap-2 text-sm min-w-0" data-testid="pay-bill-row">
                  <a href={href(`receipts/${c.receiptId}`, 'business')} className="font-medium truncate text-left hover:underline min-w-0 flex-1">
                    {c.details.name || c.subject || c.number}
                  </a>
                  <span className={`text-xs truncate ${late && !c.inFile ? 'text-[var(--danger)]' : 'text-[var(--muted)]'}`}>{c.inFile ? 'in Zahlungsdatei' : c.dueDate ? `${late ? 'überfällig seit' : 'fällig'} ${fmt.date(c.dueDate)}` : ''}</span>
                  <span className="ml-auto tabular-nums shrink-0">{formatMoney(c.amount, c.currency)}</span>
                </li>
              );
            })}
          </ul>
        ) : (
          problem ?? (value ? EMPTY('Keine offenen Lieferantenrechnungen.') : null)
        )}
      </OverviewCard>
      <OverviewCard title="Zahlungsdateien" hint="Offene Lieferantenrechnungen in einer Datei für das E-Banking (pain.001)" testId="pay-files-list">
        {api.kind === 'mock' ? <SimulatedBadge /> : null}
        {value?.orders.length ? (
          <ul className="divide-y divide-[var(--separator)]">
            {value.orders.slice(0, 6).map((o) => (
              <li key={o.id} className="py-1.5 flex items-center gap-2 text-sm min-w-0" data-testid="pay-file-row">
                <button type="button" className="font-medium truncate text-left hover:underline min-w-0 flex-1 cursor-pointer" onClick={() => setShown(o)}>
                  {o.items.length} {o.items.length === 1 ? 'Zahlung' : 'Zahlungen'} auf den {fmt.date(o.executionDate)}
                </button>
                <span className="text-xs text-[var(--muted)] truncate">{orderState(o).text}</span>
                <span className="ml-auto tabular-nums shrink-0">{sums(o.items)}</span>
              </li>
            ))}
          </ul>
        ) : (
          problem ?? (value ? EMPTY('Noch keine Zahlungsdatei erstellt.') : null)
        )}
        <div className="mt-3">
          <Button variant="ghost" size="sm" className="mt-3 -ml-2" onPress={() => setCreating(true)} isDisabled={!value?.open.length || !(['payments.write', 'payments.export', 'receipts.read'] as const).every((p) => can(p))} data-testid="pay-file-create">
            Zahlungsdatei erstellen
          </Button>
        </div>
      </OverviewCard>
      {creating ? (
        <CreateDialog
          onClose={() => setCreating(false)}
          onCreated={(o) => {
            setCreating(false);
            setShown(o);
            reload();
          }}
        />
      ) : null}
      {shown ? (
        <OrderDialog
          order={shown}
          onClose={() => setShown(null)}
          onReleased={(o) => {
            setShown(o);
            reload();
          }}
        />
      ) : null}
    </div>
  );
}

const FIELDS: { key: keyof PaymentDetails; label: string }[] = [
  { key: 'name', label: 'Empfänger' },
  { key: 'iban', label: 'IBAN' },
  { key: 'reference', label: 'Referenz' },
  { key: 'message', label: 'Mitteilung' },
  { key: 'street', label: 'Strasse' },
  { key: 'houseNumber', label: 'Hausnummer' },
  { key: 'postalCode', label: 'PLZ' },
  { key: 'town', label: 'Ort' },
  { key: 'country', label: 'Land' },
];
const REQUIRED = new Set<string>(['name', 'iban', 'town', 'country']);
interface Pick { details: PaymentDetails; confirmed: boolean }

async function download(api: ReturnType<typeof useApp>['api'], id: string) {
  const { fileName, blob } = await api.paymentOrders.file(id);
  downloadBlob(fileName, blob);
}

function CreateDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (o: PaymentOrder) => void }) {
  const { api } = useApp();
  const fmt = useFormat();
  const today = todayIso();
  const [accountId, setAccountId] = useState<string | null>(null);
  const [date, setDate] = useState(today);
  const [picks, setPicks] = useState<Record<string, Pick>>({});
  const [edit, setEdit] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  // Stand beim Öffnen: ändert sich danach etwas, weist das Backend die Datei ab
  const { value, status, error } = useLoad(async () => {
    const [open, accounts] = await Promise.all([api.paymentOrders.candidates(), listAll(api.bankAccounts, {})]);
    return { open, accounts: accounts.filter((a) => !debtorIssue(a)) };
  }, [api]);
  const account = value?.accounts.find((a) => a.id === accountId) ?? value?.accounts[0];
  const dateIssue = executionDateIssue(date, today);
  const chosen = (value?.open ?? []).filter((c) => picks[c.receiptId]);
  const issuesOf = (c: PaymentCandidate) => (picks[c.receiptId] ? paymentIssues({ amount: c.amount, currency: c.currency, details: picks[c.receiptId]!.details }, { executionDate: date, debtorIban: account?.iban ?? '' }) : []);
  const warningsOf = (c: PaymentCandidate) => (picks[c.receiptId] ? paymentWarnings(c, picks[c.receiptId]!.details.iban) : []);
  const ready = !!account && !dateIssue && chosen.length > 0 && chosen.every((c) => !issuesOf(c).length && (!warningsOf(c).length || picks[c.receiptId]!.confirmed));

  const toggle = (c: PaymentCandidate, on: boolean) => {
    setErr('');
    setPicks((p) => {
      const { [c.receiptId]: _old, ...rest } = p;
      return on ? { ...rest, [c.receiptId]: { details: { ...c.details, iban: groupIban(c.details.iban) }, confirmed: false } } : rest;
    });
    // fehlt etwas, stehen die Felder gleich offen
    if (on) setEdit((e) => ({ ...e, [c.receiptId]: paymentIssues(c, { executionDate: date, debtorIban: account?.iban ?? '' }).some((i) => i.field !== 'currency') }));
  };
  // jede Änderung an den Angaben verlangt eine neue Bestätigung
  const change = (id: string, key: keyof PaymentDetails, v: string) => setPicks((p) => ({ ...p, [id]: { details: { ...p[id]!.details, [key]: v }, confirmed: false } }));

  const create = async () => {
    if (stopOnInvalidDate()) return;
    setBusy(true);
    setErr('');
    try {
      const o = await api.paymentOrders.create({ bankAccountId: account!.id, executionDate: date, items: chosen.map((c) => ({ receiptId: c.receiptId, amount: c.amount, ...picks[c.receiptId]! })) });
      // die Datei ist gespeichert; ein misslungener Download lässt sich im nächsten Fenster wiederholen
      await download(api, o.id).catch((e) => notify.error('Download nicht möglich', errorMessage(e)));
      onCreated(o);
    } catch (e) {
      setErr(errorMessage(e));
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title="Zahlungsdatei erstellen"
      size="half"
      testId="pay-file-dialog"
      dismissable={!chosen.length}
      footer={
        <>
          <span className="mr-auto self-center text-sm tabular-nums" data-testid="pay-file-total">
            {chosen.length ? `${chosen.length} ${chosen.length === 1 ? 'Zahlung' : 'Zahlungen'} · ${sums(chosen)}` : 'Noch keine Rechnung gewählt'}
          </span>
          <Button onPress={onClose} isDisabled={busy}>
            Abbrechen
          </Button>
          <Button variant="primary" onPress={() => void create()} isPending={busy} isDisabled={!ready} data-testid="pay-file-save">
            Datei erstellen
          </Button>
        </>
      }
    >
      {value ? (
        <div className="space-y-4" data-no-enter-save>
          {value.accounts.length ? null : (
            <p role="alert" className="text-sm text-[var(--danger)]">
              Es fehlt ein aktives Bankkonto mit einer gewöhnlichen IBAN aus der Schweiz oder Liechtenstein. Du kannst es unter Zahlungen, Bankkonten erfassen.
            </p>
          )}
          <FormGrid cols={2}>
            <SelectField label={<RecordLabel kind="bankAccount" id={account?.id}>Belastetes Konto</RecordLabel>} aria-label="Belastetes Konto" value={account?.id ?? null} onChange={setAccountId} options={value.accounts.map((a) => ({ value: a.id, label: `${a.label} · ${groupIban(a.iban)}` }))} allowEmpty={false} data-testid="pay-file-account" />
            <DateField label="Ausführen am" value={date} onChange={(v) => setDate(v ?? '')} error={dateIssue} required data-testid="pay-file-date" />
          </FormGrid>
          <ul className="divide-y divide-[var(--separator)] border-y border-[var(--separator)] text-[var(--foreground)]">
            {value.open.map((c) => {
              const p = picks[c.receiptId];
              const issues = issuesOf(c);
              const warnings = warningsOf(c);
              const fieldError = (key: string) => issues.find((i) => i.field === key)?.message;
              const general = issues.filter((i) => !FIELDS.some((f) => f.key === i.field));
              const late = !!c.dueDate && c.dueDate < today;
              return (
                <li key={c.receiptId} className="py-2 text-sm space-y-2" data-testid="pay-file-item">
                  <div className="flex items-center gap-2 min-w-0">
                    <Checkbox hideLabel data-testid="pay-file-pick" label={`${c.details.name || c.number} bezahlen`} checked={!!p} onChange={(on) => toggle(c, on)} isDisabled={!!c.inFile || busy} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{p?.details.name || c.details.name || c.subject || 'Ohne Namen'}</span>
                      <span className="block truncate text-xs text-[var(--muted)]">
                        {[c.externalNumber ? `Rechnung ${c.externalNumber}` : c.number, c.paymentMethod].filter(Boolean).join(' · ')}
                        {c.dueDate ? <span className={late ? 'text-[var(--danger)]' : ''}> · {late ? 'überfällig seit' : 'fällig'} {fmt.date(c.dueDate)}</span> : null}
                      </span>
                    </span>
                    {c.inFile ? <StatusChip>In Datei vom {fmt.date(c.inFile.createdAt.slice(0, 10))}</StatusChip> : null}
                    <span className="tabular-nums shrink-0">{formatMoney(c.amount, c.currency)}</span>
                  </div>
                  {p ? (
                    <div className="pl-7 space-y-2">
                      {general.map((i) => (
                        <p key={i.field} role="alert" className="text-[var(--danger)]">{i.message}</p>
                      ))}
                      {edit[c.receiptId] ? (
                        <FormGrid cols={3}>
                          {FIELDS.map((f) => (
                            <TextField key={f.key} label={f.label} value={p.details[f.key]} onChange={(v) => change(c.receiptId, f.key, v)} error={fieldError(f.key)} required={REQUIRED.has(f.key)} disabled={busy || (f.key === 'message' && !!p.details.reference.trim())} data-testid={`pay-file-${f.key}`} />
                          ))}
                        </FormGrid>
                      ) : general.length ? null : (
                        <div className="flex items-center gap-2 min-w-0 text-xs text-[var(--muted)]">
                          <span className="min-w-0 flex-1">
                            {groupIban(compactIban(p.details.iban))} · {p.details.reference ? `Referenz ${p.details.reference}` : p.details.message}
                          </span>
                          <Button variant="ghost" size="sm" onPress={() => setEdit((e) => ({ ...e, [c.receiptId]: true }))}>
                            Ändern
                          </Button>
                        </div>
                      )}
                      {warnings.length ? (
                        <div className="space-y-1">
                          {warnings.map((w) => (
                            <p key={w} role="alert" className="text-[var(--warning)]">{w}</p>
                          ))}
                          <Checkbox label="Geprüft, trotzdem bezahlen" checked={p.confirmed} onChange={(v) => setPicks((x) => ({ ...x, [c.receiptId]: { ...x[c.receiptId]!, confirmed: v } }))} isDisabled={busy} data-testid="pay-file-confirm" />
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
      ) : (
        <p className="text-sm text-[var(--muted)]">{status === 'loading' ? 'Rechnungen werden geladen …' : error}</p>
      )}
      {err ? (
        <p role="alert" className="mt-2 text-sm text-[var(--danger)]">
          {err}
        </p>
      ) : null}
    </Dialog>
  );
}

function OrderDialog({ order: o, onClose, onReleased }: { order: PaymentOrder; onClose: () => void; onReleased: (o: PaymentOrder) => void }) {
  const { api } = useApp();
  const can = useCan();
  const fmt = useFormat();
  const [busy, setBusy] = useState(false);
  const [ask, setAsk] = useState<string[] | null>(null);
  const waiting = o.items.filter((i) => !i.releasedAt && !i.paid);
  const state = orderState(o);
  const load = async () => {
    setBusy(true);
    await download(api, o.id).catch((e) => notify.error('Download nicht möglich', errorMessage(e)));
    setBusy(false);
  };
  const release = async () => {
    setBusy(true);
    try {
      onReleased(await api.paymentOrders.release(o.id, ask!));
      setAsk(null);
    } catch (e) {
      notify.error('Zurücknehmen nicht möglich', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Dialog
        open
        onClose={onClose}
        title={`Zahlungen auf den ${fmt.date(o.executionDate)}`}
        size="lg"
        testId="pay-order-dialog"
        footer={
          <>
            {waiting.length > 1 ? (
              <Button className="mr-auto" onPress={() => setAsk(waiting.map((i) => i.receiptId))} isDisabled={busy || !can('payments.write')} data-testid="pay-order-release-all">
                Alle zurücknehmen
              </Button>
            ) : null}
            <Button onPress={onClose}>Schliessen</Button>
            <Button variant="primary" icon={Download} onPress={() => void load()} isPending={busy && !ask} isDisabled={o.items.some((i) => i.releasedAt) || !can('payments.export')} data-testid="pay-order-download">
              Herunterladen
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <StatusChip tone={state.tone}>{state.text}</StatusChip>
            <span className="text-[var(--muted)]">
              {o.bankAccount} · erstellt am {fmt.date(o.createdAt.slice(0, 10))} · {o.fileName}
            </span>
          </div>
          {waiting.length ? <p>Lade die Datei einmal in dein E-Banking und gib die Zahlungen dort frei. Als bezahlt gelten die Rechnungen erst, wenn du danach die CAMT-Datei der Bank importierst.</p> : null}
          <ul className="divide-y divide-[var(--separator)] border-y border-[var(--separator)] text-[var(--foreground)]">
            {o.items.map((i) => (
              <li key={i.receiptId} className="py-2 flex items-center gap-2 min-w-0" data-testid="pay-order-item">
                <span className="min-w-0 flex-1">
                  <a href={href(`receipts/${i.receiptId}`, 'business')} className="block truncate font-medium hover:underline">
                    {i.details.name}
                  </a>
                  <span className="block truncate text-xs text-[var(--muted)]">
                    {i.number} · {groupIban(i.details.iban)}
                  </span>
                </span>
                {i.paid ? <StatusChip tone="success">Bezahlt</StatusChip> : i.releasedAt ? <StatusChip>Zurückgenommen</StatusChip> : (
                  <Button variant="ghost" size="sm" onPress={() => setAsk([i.receiptId])} isDisabled={busy || !can('payments.write')}>
                    Zurücknehmen
                  </Button>
                )}
                <span className="tabular-nums shrink-0">{formatMoney(i.amount, i.currency)}</span>
              </li>
            ))}
          </ul>
        </div>
      </Dialog>
      <ConfirmDialog
        open={!!ask}
        title={ask && ask.length > 1 ? `${ask.length} Zahlungen zurücknehmen?` : 'Zahlung zurücknehmen?'}
        message="Nur zurücknehmen, wenn die Bank die Zahlung nicht ausführt: Du hast die Datei nicht hochgeladen, oder die Zahlung ist im E-Banking gelöscht oder abgewiesen. Danach lässt sich die Rechnung in eine neue Datei nehmen, und diese Datei lässt sich nicht mehr herunterladen."
        confirmLabel="Zurücknehmen"
        danger
        pending={busy}
        onConfirm={() => void release()}
        onClose={() => setAsk(null)}
      />
    </>
  );
}
