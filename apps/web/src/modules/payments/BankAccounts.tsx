import { groupIban, isQrIban, isSepaIban, type BankAccount } from '@cmx/contracts';
import { Button, exactOptions, Landmark, Plus, StatusChip, type ColumnDef } from '@cmx/core';
import { useApp, useCan } from '../../app/context';
import { href, navigate, useRoute } from '../../app/router';
import { originParam } from '../shared/backTo';
import { useCurrencyFilterOptions } from '../shared/fields';
import { ResourceListPage } from '../shared/ResourceListPage';
import type { RegisterNew } from '../inventory/inventoryCommon';

/**
 * Bankverbindungen (G39): in den Einstellungen und unter Zahlungen dieselbe Liste, jede auf eigener Seite (Regel 176).
 * Eine Bank ist Standard und wird bei neuen Belegen vorbelegt; QR-IBANs erzeugen auf Rechnungen
 * eine QR-Rechnung mit QR-Referenz (G03).
 */
export function BankAccountsList({ compact, registerNew, open }: { compact?: boolean; registerNew: RegisterNew; open?: { extra: Record<string, string>; onLeave: () => void } }) {
  const { api } = useApp();
  const mod = useRoute().params.get('module') ?? 'business';
  const currencyOptions = useCurrencyFilterOptions('receipts');
  const to = (id: string) => href(`bank-accounts/${id}`, mod, open?.extra);
  const go = (id: string) => (open?.onLeave(), navigate(to(id)));
  const columns: ColumnDef<BankAccount>[] = [
    // Original CMX One 1.17.39 (PaymentsWorkspace): Bezeichnung, Bankname, IBAN, Währung, Kontoinhaber, Aktiv; Standard und Art als Ergänzung
    { key: 'label', label: 'Bezeichnung', width: 220, primary: true, render: (b) => <span className="inline-flex items-center gap-2">{b.label}{b.isDefault ? <StatusChip tone="accent">Standard</StatusChip> : null}</span> },
    { key: 'bankName', label: 'Bankname', width: 180, defaultVisible: !compact, render: (b) => b.bankName },
    { key: 'iban', label: 'IBAN', width: 260, render: (b) => <span className="font-mono text-xs">{groupIban(b.iban)}</span> },
    { key: 'currency', label: 'Währung', width: 100, filter: 'suggest', filterOptions: currencyOptions, render: (b) => b.currency },
    { key: 'holder', label: 'Kontoinhaber', width: 220, defaultVisible: !compact, render: (b) => b.holder },
    { key: 'active', label: 'Aktiv', width: 110, filter: 'select', filterOptions: [{ value: 'ja', label: 'Ja' }, { value: 'nein', label: 'Nein' }], render: (b) => (b.active ? 'Ja' : 'Nein') },
    {
      key: 'kind',
      label: 'Art',
      width: 140,
      filter: 'suggest',
      filterOptions: exactOptions({ qr: 'QR-IBAN', sepa: 'IBAN · SEPA', iban: 'IBAN' }),
      render: (b) => (isQrIban(b.iban) ? <StatusChip tone="success">QR-IBAN</StatusChip> : b.sepaEnabled && isSepaIban(b.iban) ? 'IBAN · SEPA' : 'IBAN'),
    },
  ];
  return (
    <div data-testid="bank-accounts">
      <ResourceListPage<BankAccount>
        hideHeader
        listKey={compact ? 'bankaccounts-settings' : 'bankaccounts'}
        pageKey="bank-accounts"
        perm="payments"
        entity="bankaccount"
        backup="bankAccounts"
        service={api.bankAccounts}
        columns={columns}
        rowLabel={(b) => b.label}
        rowHref={(b) => to(b.id)}
        onOpen={(b) => go(b.id)}
        onNew={() => go('new')}
        registerNew={registerNew}
        emptyTitle="Noch keine Bankverbindung hinterlegt."
      />
    </div>
  );
}

const noRegister: RegisterNew = () => undefined;

/** Einstellungen → Banken. `onLeave` schliesst die Einstellungen, bevor die Editor-Seite öffnet (Regel 111). */
export function BankAccountsPanel({ onLeave }: { onLeave: () => void }) {
  const can = useCan();
  const mod = useRoute().params.get('module') ?? 'start';
  const extra = originParam();
  return (
    <section className="space-y-3">
      <div className="flex items-center gap-2">
        <h3 className="font-semibold flex items-center gap-2">
          <Landmark size={18} className="text-[var(--accent)]" aria-hidden /> Bankkonten
        </h3>
        <span className="flex-1" />
        {can('payments.write') ? (
          <Button size="sm" variant="primary" onPress={() => (onLeave(), navigate(href('bank-accounts/new', mod, extra)))} data-testid="account-add">
            <Plus size={16} aria-hidden /> Bankkonto
          </Button>
        ) : null}
      </div>
      <BankAccountsList compact registerNew={noRegister} open={{ extra, onLeave }} />
    </section>
  );
}
