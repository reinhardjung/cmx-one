import { compactBic, EEA_IBAN_COUNTRIES, groupIban, ibanCountry, isValidBic, isQrIban, isSepaIban, isSwissIban, isValidIban, type BankAccount, type BankAccountInput } from '@cmx/contracts';
import { Button, Checkbox, cx, FormGrid, notify, SidePanel, StatusChip, TextField, type ColumnDef } from '@cmx/core';
import { useEffect, useState } from 'react';
import { useApp } from '../../app/context';
import { errorMessage, useDraftBaseline } from '../../app/hooks';
import { useCurrencyFilterOptions } from '../shared/fields';
import { ResourceListPage } from '../shared/ResourceListPage';

/**
 * Bankverbindungen (G39): in den Einstellungen und unter Zahlungen dieselbe Verwaltung.
 * Eine Bank ist Standard und wird bei neuen Belegen vorbelegt; QR-IBANs erzeugen auf Rechnungen
 * eine QR-Rechnung mit QR-Referenz (G03).
 */
export function BankAccountsManager({ compact }: { compact?: boolean }) {
  const { api } = useApp();
  const [edit, setEdit] = useState<BankAccount | 'new' | null>(null);
  const [k, setK] = useState(0);
  const currencyOptions = useCurrencyFilterOptions('receipts');
  const columns: ColumnDef<BankAccount>[] = [
    // Original CMX One 1.17.39 (PaymentsWorkspace): Bezeichnung, Bankname, IBAN, Währung, Kontoinhaber, Aktiv; Standard und Art als Ergänzung
    { key: 'label', label: 'Bezeichnung', width: 220, primary: true, render: (b) => <span className="inline-flex items-center gap-2">{b.label}{b.isDefault ? <StatusChip tone="accent">Standard</StatusChip> : null}</span> },
    { key: 'bankName', label: 'Bankname', width: 180, defaultVisible: !compact, render: (b) => b.bankName },
    { key: 'iban', label: 'IBAN', width: 260, render: (b) => <span className="font-mono text-xs">{groupIban(b.iban)}</span> },
    { key: 'currency', label: 'Währung', width: 100, filter: 'suggest', filterOptions: currencyOptions, render: (b) => b.currency },
    { key: 'holder', label: 'Kontoinhaber', width: 220, defaultVisible: !compact, render: (b) => b.holder },
    { key: 'active', label: 'Aktiv', width: 110, filter: 'none', render: (b) => (b.active ? 'Ja' : 'Nein') },
    { key: 'kind', label: 'Art', width: 120, filter: 'none', sortable: false, render: (b) => (isQrIban(b.iban) ? <StatusChip tone="success">QR-IBAN</StatusChip> : b.sepaEnabled && isSepaIban(b.iban) ? 'IBAN · SEPA' : 'IBAN') },
  ];
  return (
    <div data-testid="bank-accounts" className={cx('grid gap-4 items-start', edit && 'xl:grid-cols-[minmax(0,1fr)_400px]', edit && compact && 'lg:grid-cols-[minmax(0,1fr)_360px]')}>
      <div className="min-w-0">
      <ResourceListPage<BankAccount>
        hideHeader
        listKey={compact ? 'bankaccounts-settings' : 'bankaccounts'}
        pageKey="payments"
        perm="payments"
        entity="bankaccount"
        backup="bankAccounts"
        service={api.bankAccounts}
        columns={columns}
        rowLabel={(b) => b.label}
        onOpen={(b) => setEdit(b)}
        onNew={() => setEdit('new')}
        reloadKey={k}
        emptyTitle="Noch keine Bankverbindung hinterlegt."
      />
      </div>
      {/* Variante B (Designentscheid 30.11.2026): Formular-Panel rechts statt Dialog */}
      {edit ? <AccountPanel value={edit} onNew={() => setEdit('new')} onClose={() => setEdit(null)} onSaved={() => (setEdit(null), setK((x) => x + 1))} /> : null}
    </div>
  );
}

function AccountPanel({ value, onNew, onClose, onSaved }: { value: BankAccount | 'new'; onNew: () => void; onClose: () => void; onSaved: () => void }) {
  const { api, settings } = useApp();
  const empty: BankAccountInput = { label: '', bankName: '', iban: '', currency: settings.defaultCurrency, holder: '', active: true, isDefault: false, sepaEnabled: true, bic: '' };
  const [d, setD] = useState<BankAccountInput>(empty);
  const [err, setErr] = useState('');
  const base = useDraftBaseline(d);
  const load = (v: BankAccount | 'new' | null) => {
    const next = v === 'new' ? empty : v ? { label: v.label, bankName: v.bankName, iban: v.iban, currency: v.currency, holder: v.holder, active: v.active, isDefault: v.isDefault, sepaEnabled: v.sepaEnabled !== false, bic: v.bic ?? '' } : null;
    if (next) (setD(next), base.mark(next));
    setErr('');
  };
  useEffect(() => {
    load(value);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  // G03: Hinweis, welche QR-Standards dieses Konto ermöglicht (Wahl je Beleg)
  const sepaPossible = isValidIban(d.iban) && isSepaIban(d.iban) && !isQrIban(d.iban);
  const ibanHint = !d.iban.trim()
    ? undefined
    : !isValidIban(d.iban)
      ? null
      : isQrIban(d.iban)
        ? 'Gültige QR-IBAN – Swiss QR-Rechnung mit QR-Referenz (CHF/EUR); kein SEPA/EPC.'
        : isSwissIban(d.iban)
          ? `Gültige ${ibanCountry(d.iban)}-IBAN – Swiss QR-Rechnung mit RF-Referenz (CHF/EUR)${d.sepaEnabled ? '; in EUR wahlweise EPC-QR' : ''}.`
          : isSepaIban(d.iban)
            ? d.sepaEnabled ? 'Gültige SEPA-IBAN – Rechnungen in EUR erhalten einen EPC-QR.' : 'Gültige IBAN – ohne SEPA-Fähigkeit kein Zahlungs-QR.'
            : 'Gültige IBAN ausserhalb des SEPA-Raums – kein Zahlungs-QR, nur Bankverbindung.';
  return (
    <SidePanel
      isNew={value === 'new'}
      onClose={onClose}
      title={value === 'new' ? 'Neue Bankverbindung' : value.label || 'Bankverbindung bearbeiten'}
      onAdd={() => (value === 'new' ? load('new') : onNew())}
      addLabel="Bankverbindung: neu anlegen"
      dirty={base.dirty}
      testId="account-dialog"
      footer={
        <>
          <Button onPress={onClose}>Abbrechen</Button>
          <Button
            variant="primary"
            data-testid="account-save"
            onPress={async () => {
              try {
                await api.bankAccounts.save({ id: value !== 'new' ? value?.id : undefined, expectedVersion: value !== 'new' ? value?.version : undefined, data: { ...d, iban: groupIban(d.iban), bic: compactBic(d.bic) } });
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
        <TextField
          label="IBAN"
          required
          value={d.iban}
          onChange={(v) => setD({ ...d, iban: v.toUpperCase() })}
          hint={ibanHint ?? undefined}
          error={ibanHint === null ? 'IBAN ungültig (Prüfziffer stimmt nicht).' : undefined}
          data-testid="account-iban"
        />
        <TextField
          label="BIC"
          value={d.bic}
          onChange={(v) => setD({ ...d, bic: v.toUpperCase() })}
          maxLength={11}
          error={d.bic.trim() && !isValidBic(d.bic) ? 'BIC ungültig (8 oder 11 Zeichen).' : undefined}
          hint={sepaPossible && d.sepaEnabled && !EEA_IBAN_COUNTRIES.has(ibanCountry(d.iban)) && !d.bic.trim() ? `Für EPC-QR nötig (${ibanCountry(d.iban)} liegt ausserhalb des EWR).` : undefined}
          data-testid="account-bic"
        />
        <TextField label="Währung" value={d.currency} onChange={(v) => setD({ ...d, currency: v.toUpperCase() })} maxLength={3} />
        <TextField label="Kontoinhaber" value={d.holder} onChange={(v) => setD({ ...d, holder: v })} hint="Erscheint als Zahlungsempfänger auf der QR-Rechnung." />
        <div className="self-end pb-2 flex flex-col gap-2">
          <Checkbox label="Aktiv" checked={d.active} onChange={(v) => setD({ ...d, active: v, isDefault: v ? d.isDefault : false })} />
          <Checkbox label="Standardbank für neue Belege" checked={d.isDefault} isDisabled={!d.active} onChange={(v) => setD({ ...d, isDefault: v })} data-testid="account-default" />
          <Checkbox label="SEPA-fähig (EUR-Überweisungen, EPC-QR)" checked={d.sepaEnabled && sepaPossible} isDisabled={!sepaPossible} onChange={(v) => setD({ ...d, sepaEnabled: v })} data-testid="account-sepa" />
        </div>
      </FormGrid>
      {err ? <p role="alert" className="mt-3 text-sm text-[var(--danger)]">{err}</p> : null}
    </SidePanel>
  );
}
