import { groupIban, isQrIban, isValidIban, type BankAccount, type BankAccountInput } from '@cmx/contracts';
import { Button, Checkbox, Dialog, FormGrid, notify, StatusChip, TextField, type ColumnDef } from '@cmx/core';
import { useEffect, useState } from 'react';
import { useApp } from '../../app/context';
import { errorMessage } from '../../app/hooks';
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
  const columns: ColumnDef<BankAccount>[] = [
    { key: 'label', label: 'Bezeichnung', width: 180, primary: true, render: (b) => b.label },
    { key: 'isDefault', label: 'Standard', width: 110, filter: 'none', render: (b) => (b.isDefault ? <StatusChip tone="accent">Standard</StatusChip> : '') },
    { key: 'iban', label: 'IBAN', width: 250, render: (b) => <span className="font-mono text-xs">{groupIban(b.iban)}</span> },
    { key: 'kind', label: 'Art', width: 110, filter: 'none', sortable: false, render: (b) => (isQrIban(b.iban) ? <StatusChip tone="success">QR-IBAN</StatusChip> : 'IBAN') },
    { key: 'currency', label: 'Währung', width: 90, render: (b) => b.currency },
    { key: 'bankName', label: 'Bankname', width: 180, defaultVisible: !compact, render: (b) => b.bankName },
    { key: 'holder', label: 'Kontoinhaber', width: 200, defaultVisible: !compact, render: (b) => b.holder },
    { key: 'active', label: 'Aktiv', width: 90, filter: 'none', render: (b) => (b.active ? 'Ja' : 'Nein') },
  ];
  return (
    <div data-testid="bank-accounts">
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
      <AccountDialog value={edit} onClose={() => setEdit(null)} onSaved={() => (setEdit(null), setK((x) => x + 1))} />
    </div>
  );
}

function AccountDialog({ value, onClose, onSaved }: { value: BankAccount | 'new' | null; onClose: () => void; onSaved: () => void }) {
  const { api, settings } = useApp();
  const empty: BankAccountInput = { label: '', bankName: '', iban: '', currency: settings.defaultCurrency, holder: '', active: true, isDefault: false };
  const [d, setD] = useState<BankAccountInput>(empty);
  const [err, setErr] = useState('');
  useEffect(() => {
    if (value === 'new') setD(empty);
    else if (value) setD({ label: value.label, bankName: value.bankName, iban: value.iban, currency: value.currency, holder: value.holder, active: value.active, isDefault: value.isDefault });
    setErr('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  const ibanHint = !d.iban.trim() ? undefined : !isValidIban(d.iban) ? null : isQrIban(d.iban) ? 'Gültige QR-IBAN – Rechnungen erhalten eine QR-Rechnung mit QR-Referenz.' : 'Gültige IBAN – Rechnungen in CHF erhalten eine QR-Rechnung mit RF-Referenz, in EUR einen EPC-QR.';
  return (
    <Dialog
      open={!!value}
      onClose={onClose}
      title={value === 'new' ? 'Bankverbindung anlegen' : 'Bankverbindung bearbeiten'}
      testId="account-dialog"
      footer={
        <>
          <Button onPress={onClose}>Abbrechen</Button>
          <Button
            variant="primary"
            data-testid="account-save"
            onPress={async () => {
              try {
                await api.bankAccounts.save({ id: value !== 'new' ? value?.id : undefined, expectedVersion: value !== 'new' ? value?.version : undefined, data: { ...d, iban: groupIban(d.iban) } });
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
        <TextField label="Währung" value={d.currency} onChange={(v) => setD({ ...d, currency: v.toUpperCase() })} maxLength={3} />
        <TextField label="Kontoinhaber" value={d.holder} onChange={(v) => setD({ ...d, holder: v })} hint="Erscheint als Zahlungsempfänger auf der QR-Rechnung." />
        <div className="self-end pb-2 flex flex-col gap-2">
          <Checkbox label="Aktiv" checked={d.active} onChange={(v) => setD({ ...d, active: v, isDefault: v ? d.isDefault : false })} />
          <Checkbox label="Standardbank für neue Belege" checked={d.isDefault} isDisabled={!d.active} onChange={(v) => setD({ ...d, isDefault: v })} data-testid="account-default" />
        </div>
      </FormGrid>
      {err ? <p role="alert" className="mt-3 text-sm text-[var(--danger)]">{err}</p> : null}
    </Dialog>
  );
}
