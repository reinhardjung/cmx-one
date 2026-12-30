import { type InventoryDevice, type InventoryItem } from '@cmx/contracts';
import { defaultOverviewTiles, statTile, useModuleOverview } from '../shared/ModuleOverview';
import { Button, QrCode, PageHeader, StatusChip, useFormat, type ColumnDef, labelOptions } from '@cmx/core';
import { useEffect, useState } from 'react';
import { useApp, useLookupLabel, useLookups, useUserName } from '../../app/context';
import { OverviewLockButton } from '../../app/dashboard-config';
import { useLoad } from '../../app/hooks';
import { href, navigate, useRoute } from '../../app/router';
import { tileHere } from '../../app/tile-filters';
import { listAll } from '../projects/boards';
import { useContactOptions } from '../shared/fields';
import { ResourceListPage } from '../shared/ResourceListPage';
import { LabelSheet, type InventoryLabel } from './InventoryLabels';
import { PART_STATUS, PART_STATUS_OPTIONS, useMod, type RegisterNew, useRegisterNew, itemLabel, warrantyState } from './inventoryCommon';

/**
 * Bereich „Inventar“ (17.12.2026, vorher Reiter unter Business): Geräte (einzelne Teile), Sets (gebündelte Geräte,
 * z. B. ein Arbeitsplatz), Im Einsatz (wer hat was), Übergaben (Ausgabe, Verkauf, Rückgabe) und Scanner (QR-Codes).
 */

/* ================================================================== Geräte */

export function InventoryItemsPage() {
  const { api } = useApp();
  const mod = useMod();
  const { addFn, registerNew } = useRegisterNew();
  const count =(partStatus: string) => () => {
    const { value } = useLoad(() => api.inventory.list({ page: 1, pageSize: 1, filters: { partStatus } }), [api]);
    return value ? { value: value.total, hint: 'Geräte' } : null;
  };
  const overview = useModuleOverview('inventory', [
    ...defaultOverviewTiles({ service: api.inventory, label: (i) => i.name, detail: (i) => i.inventoryNumber, onOpen: (i) => navigate(href(`inventory/${i.id}`, mod)), rowHref: (i) => href(`inventory/${i.id}`, mod) }),
    statTile('stock', 'Im Lager', count('Lager'), undefined, tileHere('status:stock')),
    statTile('lent', 'Verliehen', count('Verliehen'), undefined, tileHere('status:lent')),
    statTile('sold', 'Verkauft', count('Verkauft'), undefined, tileHere('status:sold')),
    statTile('defective', 'Defekt', count('Defekt'), undefined, tileHere('status:defective')),
  ]);
  return (
    <div data-testid="page-inventory">
      <PageHeader
        title="Geräte"
        subtitle="Jedes Gerät einzeln – mit Status, Zuordnung und QR-Etikett."
        iconSlot={overview.menu}
        // Nachschlagetabellen nur über das Symbol in der Kopfzeile, kein eigener Knopf (wie alle Bereiche)
        actions={<OverviewLockButton always />}
        onAdd={addFn ?? undefined}
        addLabel="Gerät: neu anlegen"
      />
      {overview.view}
      <Items registerNew={registerNew} />
    </div>
  );
}
/** Frühere Adresse (Reiter unter Business) – „tab“ führt auf die neuen Seiten */
export function InventoryPage() {
  const route = useRoute();
  const tab = route.params.get('tab');
  useEffect(() => {
    if (tab === 'devices') navigate(href('inventory-sets', 'inventory'), { replace: true });
    else if (tab === 'handovers') navigate(href('inventory-handovers', 'inventory'), { replace: true });
  }, [tab]);
  return <InventoryItemsPage />;
}

function Items({ registerNew }: { registerNew: RegisterNew }) {
  const { api } = useApp();
  const mod = useMod();
  const label = useLookupLabel();
  const contacts = useContactOptions();
  const userName = useUserName();
  const fmt = useFormat();
  const [labels, setLabels] = useState<InventoryLabel[] | null>(null);
  const [sets, setSets] = useState<InventoryDevice[]>([]);
  useEffect(() => void listAll(api.devices, {}).then(setSets, () => undefined), [api]);
  const categories = useLookups('inventory.category').map((l) => l.label);
  const conditions = useLookups('inventory.condition').map((l) => l.label);
  const columns: ColumnDef<InventoryItem>[] = [
    // Original CMX One 1.17.39 (NativeInventoryWorkspace): Inventarnummer, Bezeichnung, Kategorie, Seriennummer, Status; übrige Spalten über die Spaltenauswahl
    { key: 'inventoryNumber', label: 'Inventarnummer', width: 170, primary: true, render: (i) => i.inventoryNumber },
    { key: 'name', label: 'Bezeichnung', width: 240, render: (i) => i.name },
    { key: 'category', label: 'Kategorie', width: 170, filter: 'suggest', filterOptions: labelOptions(categories), render: (i) => label(i.categoryId) },
    { key: 'serialNumber', label: 'Seriennummer', width: 190, render: (i) => i.serialNumber },
    // G20: Status (fest) und Zustand (pflegbar)
    { key: 'partStatus', label: 'Status', width: 150, filter: 'select', filterOptions: PART_STATUS_OPTIONS.map((o) => ({ value: o.label, label: o.label })), render: (i) => <StatusChip tone={PART_STATUS[i.partStatus].tone}>{PART_STATUS[i.partStatus].label}</StatusChip> },
    { key: 'contact', label: 'Kunde', width: 180, render: (i) => contacts.find((c) => c.value === i.contactId)?.label ?? '' },
    { key: 'assigned', label: 'Mitarbeiter', width: 160, render: (i) => (i.assignedToUserId ? userName(i.assignedToUserId) : '') },
    { key: 'set', label: 'Set', width: 180, defaultVisible: false, render: (i) => { const d = sets.find((x) => x.id === i.deviceId); return d ? `${d.setNumber} ${d.name}` : ''; } },
    { key: 'condition', label: 'Zustand', width: 130, defaultVisible: false, filter: 'suggest', filterOptions: labelOptions(conditions), render: (i) => label(i.conditionId) },
    { key: 'warrantyUntil', label: 'Garantie bis', width: 140, filter: 'none', defaultVisible: false, render: (i) => { const w = warrantyState(i.warrantyUntil); return i.warrantyUntil ? <span className={w ? 'text-[var(--warning)]' : undefined} title={w === 'expired' ? 'Garantie abgelaufen' : w === 'soon' ? 'Garantie läuft bald ab' : undefined}>{fmt.date(i.warrantyUntil)}</span> : ''; } },
    { key: 'purchaseDate', label: 'Kaufdatum', width: 120, filter: 'none', defaultVisible: false, render: (i) => fmt.date(i.purchaseDate) },
    { key: 'supplier', label: 'Lieferant', width: 160, filter: 'none', sortable: false, defaultVisible: false, render: (i) => contacts.find((c) => c.value === i.supplierContactId)?.label ?? '' },
    { key: 'model', label: 'Modell', width: 150, defaultVisible: false, render: (i) => i.model },
    { key: 'ipAddress', label: 'IP-Adresse', width: 150, defaultVisible: false, render: (i) => i.ipAddress },
  ];
  return (
    <>
      <ResourceListPage<InventoryItem>
        listKey="inventory"
        // Standardspalten (Reiny 18.12.2026): Inventarnummer, Bezeichnung, Kategorie, Seriennummer, Status, Kunde, Mitarbeiter
        stockColumnHidden
        hideHeader
        pageKey="inventory"
        perm="inventory"
        entity="inventory"
        backup="inventory"
        service={api.inventory}
        columns={columns}
        rowLabel={(i) => `${i.inventoryNumber} ${i.name}`}
        defaultSort={{ field: 'inventoryNumber', direction: 'asc' }}
        rowHref={(i) => href(`inventory/${i.id}`, mod)}
        onNew={() => navigate(href('inventory/new', mod))}
        registerNew={registerNew}
        extraRowActions={(i) => [{ key: 'label', label: 'QR-Etikett', icon: QrCode, onAction: () => setLabels([itemLabel(i, label)]) }]}
        toolbarStart={({ selected }) =>
          selected.length ? (
            <Button size="sm" variant="ghost" icon={QrCode} data-testid="inventory-print-labels" onPress={() => void api.inventory.list({ page: 1, pageSize: 1000 }).then((r) => setLabels(r.items.filter((i) => selected.includes(i.id)).map((i) => itemLabel(i, label))))}>
              {selected.length === 1 ? 'Etikett drucken' : `${selected.length} Etiketten drucken`}
            </Button>
          ) : null
        }
        emptyTitle="Keine Geräte gefunden."
      />
      <LabelSheet open={!!labels} labels={labels ?? []} onClose={() => setLabels(null)} />
    </>
  );
}
