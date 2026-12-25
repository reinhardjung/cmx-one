/** Unterlagen für die Buchhaltung (Regel 133): Zahlungen ohne Beleg und der Download pro Jahr für den Treuhänder */
import { contactListName, lacksProof, matchBills, openBills, PAYMENT_PROOF_TEXT, paymentProof, type BillMatch, type PaymentTransactionInput, type Receipt } from '@cmx/contracts';
import { Button, Download, formatBytes, formatMoney, notify, SelectField, todayIso, useFormat } from '@cmx/core';
import { useState } from 'react';
import { useApp, useCan } from '../../app/context';
import { downloadBlob, errorMessage, useLoad } from '../../app/hooks';
import { loadPaymentProof } from '../../app/payment-proof';
import { href } from '../../app/router';
import { tileHere } from '../../app/tile-filters';
import { listAll } from '../shared/DataBackup';
import { OverviewCard } from '../shared/ModuleOverview';

const REASON: Record<BillMatch['reason'], string> = { reference: 'gleiche Referenz', number: 'gleiche Rechnungsnummer', iban: 'gleiche IBAN', amount: 'gleicher Betrag' };
/** Vorschläge zu einer Zahlung an einen Lieferanten, beste zuerst */
export const billSuggestions = (t: PaymentTransactionInput, receipts: Receipt[], supplier: (id: string) => string) =>
  matchBills({ ...t, counterpartyIban: t.counterpartyIban ?? '', purpose: t.purpose ?? '' }, openBills(receipts, supplier)).slice(0, 3).map((m) => ({ ...m, why: REASON[m.reason] }));

/** Name eines Lieferanten für die Vorschläge; ohne Recht auf Kontakte zählt nur, was auf dem Beleg steht */
export function useSupplierNames(): (id: string) => string {
  const { api } = useApp();
  const { value } = useLoad(async () => new Map((await listAll(api.contacts, {}).catch(() => [])).map((c) => [c.id, contactListName(c)])), [api]);
  return (id) => value?.get(id) ?? '';
}

export function MissingReceiptsCard() {
  const { api } = useApp();
  const fmt = useFormat();
  const supplier = useSupplierNames();
  const { value } = useLoad(async () => {
    const [proof, tx] = await Promise.all([loadPaymentProof(api), listAll(api.transactions, {})]);
    return { proof, missing: tx.filter((t) => lacksProof(t, proof)).sort((a, b) => b.bookingDate.localeCompare(a.bookingDate)) };
  }, [api]);
  const receipts = value ? [...value.proof.receipts.values()] : [];
  return (
    <OverviewCard title="Zahlungen ohne Beleg" hint={value?.missing.length ? `${value.missing.length} ${value.missing.length === 1 ? 'Zahlung' : 'Zahlungen'} · neueste zuerst` : undefined} onOpen={tileHere('missing-receipt', { tab: 'transactions' })} testId="pay-missing-list">
      {!value ? null : value.missing.length ? (
        <ul className="divide-y divide-[var(--separator)]">
          {value.missing.slice(0, 6).map((t) => {
            const best = t.allocations.length ? null : billSuggestions(t, receipts, supplier)[0];
            const state = paymentProof(t, value.proof);
            return (
              <li key={t.id} className="py-1.5 flex items-center gap-2 text-sm min-w-0" data-testid="pay-missing-row">
                <a href={href(`payments/${t.id}`, 'business')} className="font-medium truncate text-left hover:underline min-w-0 flex-1">
                  {t.counterparty || t.reference || 'Transaktion'}
                </a>
                <span className="text-xs text-[var(--muted)] truncate">{best ? `Vorschlag: ${best.bill.number}` : state === 'missing' ? fmt.date(t.bookingDate) : PAYMENT_PROOF_TEXT[state]}</span>
                <span className="ml-auto tabular-nums shrink-0">{formatMoney(t.amount, t.currency)}</span>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-sm text-[var(--muted)] py-1">Zu jeder Zahlung ist ein Beleg vorhanden.</p>
      )}
    </OverviewCard>
  );
}

export function YearDownloadCard() {
  const { api } = useApp();
  const can = useCan();
  const now = Number(todayIso().slice(0, 4));
  // im ersten Halbjahr geht es meist um den Abschluss des Vorjahres
  const [year, setYear] = useState(todayIso().slice(5, 7) <= '06' ? now - 1 : now);
  const [busy, setBusy] = useState(false);
  const download = async () => {
    setBusy(true);
    try {
      const { fileName, blob } = await api.bookkeeping.yearZip(year);
      downloadBlob(fileName, blob);
      notify.success('Download erstellt', `${fileName} · ${formatBytes(blob.size)}`);
    } catch (e) {
      notify.error('Download nicht möglich', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <OverviewCard title="Unterlagen für den Treuhänder" hint="Alle Belege eines Jahres als PDF, dazu die Übersicht, welche Zahlung zu welchem Beleg gehört" testId="pay-year-card">
      <div className="flex flex-wrap items-end gap-2">
        <SelectField label="Jahr" value={String(year)} onChange={(v) => v && setYear(Number(v))} options={Array.from({ length: 11 }, (_, i) => String(now - i)).map((y) => ({ value: y, label: y }))} allowEmpty={false} className="w-32" data-testid="year-select" />
        <Button variant="primary" icon={Download} isPending={busy} isDisabled={!['payments.read', 'receipts.read', 'files.read'].every((p) => can(p as never))} onPress={() => void download()} data-testid="year-download">
          Herunterladen
        </Button>
      </div>
    </OverviewCard>
  );
}
