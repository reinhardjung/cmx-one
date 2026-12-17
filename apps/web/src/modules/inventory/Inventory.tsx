import {
  companyNameWithLegalForm,
  contactListName,
  formatPostalAddress,
  HANDOVER_KIND_TEXT,
  INVENTORY_PART_STATUSES,
  pickBillingAddress,
  type HandoverKind,
  type InventoryDevice,
  type InventoryDeviceInput,
  type InventoryHandover,
  type InventoryHandoverInput,
  type InventoryItem,
  type InventoryItemInput,
  type InventoryPartStatus,
} from '@cmx/contracts';
import { defaultOverviewTiles, KpiTiles, statTile, useModuleOverview } from '../shared/ModuleOverview';
import { DateField,
  ArrowLeftRight,
  Button,
  IconButton,
  Receipt,
  Cpu,
  Layers,
  MapPin,
  Package,
  QrCode,
  Undo2,
  Checkbox,
  Dialog,
  EditorHeader,
  ErrorState,
  FileText,
  ForbiddenState,
  FormGrid,
  LoadingState,
  notify,
  NumberField,
  PageHeader,
  Printer,
  RadioGroup,
  SectionCard,
  SelectField,
  StatusChip,
  TextArea,
  TextField,
  todayIso,
  UserCheck,
  Users,
  useFormat,
  type ColumnDef,
  type Tone,
} from '@cmx/core';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useApp, useCan, useLookupLabel, useUserName } from '../../app/context';
import { OverviewLockButton } from '../../app/dashboard-config';
import { useLoad } from '../../app/hooks';
import { href, navigate, useRoute } from '../../app/router';
import { listAll } from '../projects/boards';
import { ContactField, LookupField, useContactOptions, UserField } from '../shared/fields';
import { RecordFiles } from '../shared/RecordFiles';
import { ResourceListPage } from '../shared/ResourceListPage';
import { useEditor } from '../shared/useEditor';
import { EditorActions } from '../shared/EditorActions';
import { LabelSheet, QrSvg, labelUrl, type InventoryLabel } from './InventoryLabels';

/**
 * Bereich „Inventar“ (17.12.2026, vorher Reiter unter Business): Geräte (einzelne Teile), Sets (gebündelte Geräte,
 * z. B. ein Arbeitsplatz), Im Einsatz (wer hat was), Übergaben (Ausgabe, Verkauf, Rückgabe) und Scanner (QR-Codes).
 */
export const PART_STATUS: Record<InventoryPartStatus, { label: string; tone: Tone }> = {
  stock: { label: 'Lager', tone: 'neutral' },
  lent: { label: 'Verliehen', tone: 'accent' },
  sold: { label: 'Verkauft', tone: 'success' },
  repair: { label: 'In Reparatur', tone: 'warning' },
  defective: { label: 'Defekt', tone: 'warning' },
  lost: { label: 'Verloren', tone: 'danger' },
  stolen: { label: 'Gestohlen', tone: 'danger' },
  wiped: { label: 'Daten gelöscht', tone: 'neutral' },
  disposed: { label: 'Entsorgt', tone: 'neutral' },
};
export const PART_STATUS_OPTIONS = INVENTORY_PART_STATUSES.map((value) => ({ value, label: PART_STATUS[value].label }));
const KIND_TONE: Record<HandoverKind, Tone> = { issue: 'accent', sale: 'success', return: 'neutral' };

const useMod = () => useRoute().params.get('module') ?? 'inventory';
type RegisterNew = (fn: (() => void) | null) => void;
function useRegisterNew() {
  const [addFn, setAddFn] = useState<(() => void) | null>(null);
  const registerNew = useCallback((fn: (() => void) | null) => setAddFn(() => fn), []);
  return { addFn, registerNew };
}

/** Etiketten für Geräte und Sets */
export const itemLabel = (i: InventoryItem, lookupLabel?: (id: string | null) => string): InventoryLabel => ({
  code: i.inventoryNumber,
  name: i.name,
  detail: [lookupLabel?.(i.manufacturerId), i.model, i.serialNumber ? `SN ${i.serialNumber}` : ''].filter(Boolean).join(' · '),
});
export const setLabel = (d: InventoryDevice): InventoryLabel => ({ code: d.setNumber, name: d.name, detail: `Set · ${d.componentIds.length} Geräte` });

/** Wer hat das Gerät: Kunde und/oder Mitarbeiter */
export function useHolder() {
  const contacts = useContactOptions();
  const userName = useUserName();
  return useCallback(
    (i: Pick<InventoryItem, 'contactId' | 'assignedToUserId'>) =>
      [i.contactId ? (contacts.find((c) => c.value === i.contactId)?.label ?? '') : '', i.assignedToUserId ? userName(i.assignedToUserId) : ''].filter(Boolean).join(' · '),
    [contacts, userName],
  );
}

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
    ...defaultOverviewTiles({ service: api.inventory, label: (i) => i.name, detail: (i) => i.inventoryNumber, onOpen: (i) => navigate(href(`inventory/${i.id}`, mod)) }),
    statTile('stock', 'Im Lager', count('Lager')),
    statTile('lent', 'Verliehen', count('Verliehen')),
    statTile('sold', 'Verkauft', count('Verkauft')),
    statTile('defective', 'Defekt', count('Defekt')),
  ]);
  return (
    <div data-testid="page-inventory">
      <PageHeader
        title="Geräte"
        subtitle="Jedes Gerät einzeln – mit Status, Zuordnung und QR-Etikett."
        iconSlot={overview.menu}
        // Nachschlagetabellen nur über das Symbol in der Kopfzeile, kein eigener Knopf (wie alle Bereiche)
        actions={<OverviewLockButton />}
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

/** G21: Garantiehinweis – abgelaufen bzw. läuft in den nächsten 60 Tagen ab. */
export function warrantyState(until: string | null, today = todayIso()): 'expired' | 'soon' | null {
  if (!until) return null;
  if (until < today) return 'expired';
  const soon = new Date(`${today}T00:00:00Z`);
  soon.setUTCDate(soon.getUTCDate() + 60);
  return until <= soon.toISOString().slice(0, 10) ? 'soon' : null;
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
  const columns: ColumnDef<InventoryItem>[] = [
    // Original CMX One 1.17.39 (NativeInventoryWorkspace): Inventarnummer, Bezeichnung, Kategorie, Seriennummer, Status; übrige Spalten über die Spaltenauswahl
    { key: 'inventoryNumber', label: 'Inventarnummer', width: 170, primary: true, render: (i) => i.inventoryNumber },
    { key: 'name', label: 'Bezeichnung', width: 240, render: (i) => i.name },
    { key: 'category', label: 'Kategorie', width: 170, render: (i) => label(i.categoryId) },
    { key: 'serialNumber', label: 'Seriennummer', width: 190, render: (i) => i.serialNumber },
    // G20: Status (fest) und Zustand (pflegbar)
    { key: 'partStatus', label: 'Status', width: 150, filter: 'select', filterOptions: PART_STATUS_OPTIONS.map((o) => ({ value: o.label, label: o.label })), render: (i) => <StatusChip tone={PART_STATUS[i.partStatus].tone}>{PART_STATUS[i.partStatus].label}</StatusChip> },
    { key: 'contact', label: 'Kunde', width: 180, render: (i) => contacts.find((c) => c.value === i.contactId)?.label ?? '' },
    { key: 'assigned', label: 'Mitarbeiter', width: 160, render: (i) => (i.assignedToUserId ? userName(i.assignedToUserId) : '') },
    { key: 'set', label: 'Set', width: 180, defaultVisible: false, render: (i) => { const d = sets.find((x) => x.id === i.deviceId); return d ? `${d.setNumber} ${d.name}` : ''; } },
    { key: 'condition', label: 'Zustand', width: 130, defaultVisible: false, render: (i) => label(i.conditionId) },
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
        hideHeader
        pageKey="inventory"
        perm="inventory"
        entity="inventory"
        backup="inventory"
        service={api.inventory}
        columns={columns}
        rowLabel={(i) => `${i.inventoryNumber} ${i.name}`}
        defaultSort={{ field: 'inventoryNumber', direction: 'asc' }}
        onOpen={(i) => navigate(href(`inventory/${i.id}`, mod))}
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

/** Rechte Spalte im Geräte-Editor: QR-Etikett mit Druck */
function ItemLabelCard({ item }: { item: InventoryItem }) {
  const label = useLookupLabel();
  const [open, setOpen] = useState(false);
  return (
    <SectionCard title="QR-Etikett" icon={QrCode} actions={<Button size="sm" icon={Printer} onPress={() => setOpen(true)} data-testid="inv-label-print">Drucken</Button>}>
      <div className="flex items-center gap-3">
        <div className="rounded-md border border-[var(--border)] p-1 bg-white shrink-0">
          <QrSvg text={labelUrl(item.inventoryNumber)} size={88} />
        </div>
        <div className="min-w-0 text-sm">
          <div className="font-semibold tracking-wide">{item.inventoryNumber}</div>
          <div className="text-[var(--muted)] text-xs mt-1">Mit der Handykamera scannen öffnet dieses Gerät; im Scanner landet es im Korb.</div>
        </div>
      </div>
      <LabelSheet open={open} labels={[itemLabel(item, label)]} onClose={() => setOpen(false)} />
    </SectionCard>
  );
}

function ItemSetLink({ deviceId }: { deviceId: string }) {
  const { api } = useApp();
  const { value } = useLoad(() => api.devices.get(deviceId), [api, deviceId]);
  return (
    <div className="text-sm">
      <div className="text-xs text-[var(--muted)] mb-1">Gehört zum Set</div>
      <a className="hover:text-[var(--accent)] hover:underline" href={href(`inventory-sets/${deviceId}`, 'inventory')}>
        {value ? `${value.setNumber} ${value.name}` : '…'}
      </a>
    </div>
  );
}

export function InventoryEditor({ id }: { id: string }) {
  const { api, session, lookups } = useApp();
  const fmt = useFormat();
  const can = useCan();
  const route = useRoute();
  const mod = route.params.get('module') ?? 'inventory';
  const ed = useEditor<InventoryItem, InventoryItemInput & { inventoryNumber?: string }>(api.inventory as never, id, () => ({
    name: '',
    categoryId: null,
    subcategoryId: null,
    manufacturerId: null,
    model: '',
    serialNumber: '',
    description: '',
    conditionId: null,
    partStatus: 'stock',
    purchaseDate: null,
    purchasePrice: null,
    supplierContactId: null,
    warrantyUntil: null,
    fileIds: [],
    contactId: null,
    locationId: null,
    assignedToUserId: null,
    responsibleUserId: session.user.id,
    tags: [],
    notes: '',
    diskCount: null,
    sizeGb: null,
    osId: null,
    ipAddress: '',
    deviceId: null,
  }));
  const [tagInput, setTagInput] = useState('');
  const [labelOpen, setLabelOpen] = useState(false);
  const lookupLabel = useLookupLabel();
  const ro = !can('inventory.write');
  const back = () => navigate(href('inventory', mod));
  if (ed.status === 'loading') return <LoadingState rows={8} />;
  if (ed.status === 'forbidden') return <ForbiddenState what="dieses Gerät" />;
  if (ed.status === 'error') return <ErrorState message={ed.loadError} onRetry={ed.reload} />;
  const d = ed.draft;
  const set = ed.update;
  const warranty = warrantyState(d.warrantyUntil);
  const lf = (label: string, type: Parameters<typeof LookupField>[0]['type'], key: keyof InventoryItemInput) => (
    <LookupField label={label} type={type} value={d[key] as string | null} onChange={(v) => set({ [key]: v } as never)} pending={ed.pending} setPending={ed.setPending} disabled={ro} testId={`inv-${String(key)}`} />
  );
  return (
    <div className="pb-6" data-testid="inventory-editor">
      <EditorHeader
        title={ed.isNew ? 'Neues Gerät' : `${ed.record?.inventoryNumber} ${d.name}`}
        subtitle="Geräte"
        onAdd={ro ? undefined : ed.isNew ? ed.reset : () => navigate(href('inventory/new', mod), { force: true })}
        addLabel="Gerät: neu anlegen"
        extraActions={
          <EditorActions
            record={ed.record}
            noun="Gerät"
            readOnly={ro}
            canDelete={can('inventory.delete')}
            dirty={ed.dirty}
            actions={
              <>
                <IconButton icon={QrCode} label="QR-Etikett drucken" isDisabled={!ed.record} onPress={() => setLabelOpen(true)} data-testid="inv-label-action" />
                {!ro ? (
                  <IconButton
                    icon={ArrowLeftRight}
                    label="Übergabe erfassen"
                    isDisabled={!ed.record || ed.dirty}
                    onPress={() => {
                      const r = ed.record!;
                      const out = r.partStatus === 'lent' || r.partStatus === 'sold';
                      navigate(handoverHref({ kind: out ? 'return' : 'issue', itemIds: [r.id], contactId: out ? r.contactId : null }, { back: `inventory/${r.id}` }));
                    }}
                    data-testid="inv-handover-action"
                  />
                ) : null}
              </>
            }
            onDuplicate={(rid) => api.inventory.duplicate(rid)}
            onArchive={(rid, a) => api.inventory.setArchived(rid, a)}
            onRemove={(rid, v) => api.inventory.remove(rid, v)}
            onDuplicated={(nid) => navigate(href(`inventory/${nid}`, mod))}
            onDone={back}
            testIdPrefix="inv"
          />
        }
        dirty={ed.dirty}
        onBack={back}
        onCancel={() => (ed.dirty ? (ed.reset(), notify.info('Änderungen verworfen')) : back())}
        onSave={ro ? undefined : async () => {
          const s = await ed.save();
          if (s && ed.isNew) navigate(href(`inventory/${s.id}`, mod), { replace: true });
        }}
        saving={ed.saving}
      />
      <LabelSheet open={labelOpen && !!ed.record} labels={ed.record ? [itemLabel(ed.record, lookupLabel)] : []} onClose={() => setLabelOpen(false)} />
      {/* einheitlich mit Kontakten und Projekten (15.12.2026): links die Hauptkarten, rechts Zuordnung und Dateien;
          jede Karte mit Symbol und Titel */}
      <div className="grid gap-4 xl:grid-cols-[1fr_360px] items-start">
      <div className="space-y-4 min-w-0">
        <SectionCard title="Allgemein" icon={Package}>
          <FormGrid cols={3}>
            {/* Bezeichnung/Seriennummer/Modell · Kategorie/Unterkategorie/Hersteller · Status/Zustand/Inventarnummer (G20) */}
            <TextField label="Bezeichnung" required value={d.name} onChange={(v) => set({ name: v })} error={ed.fieldErrors.name} disabled={ro} data-testid="inv-name" />
            <TextField label="Seriennummer" value={d.serialNumber} onChange={(v) => set({ serialNumber: v })} disabled={ro} />
            <TextField label="Modell" value={d.model} onChange={(v) => set({ model: v })} disabled={ro} />
            <LookupField
              label="Kategorie"
              type="inventory.category"
              value={d.categoryId}
              onChange={(v) => {
                // Altversion: Unterkategorie gehört zur Kategorie – unpassende Auswahl zurücksetzen
                const subParent = lookups.find((l) => l.id === d.subcategoryId)?.parentId ?? null;
                set({ categoryId: v as string | null, ...(subParent && subParent !== v ? { subcategoryId: null } : {}) });
              }}
              pending={ed.pending}
              setPending={ed.setPending}
              disabled={ro}
              testId="inv-categoryId"
            />
            <LookupField label="Unterkategorie" type="inventory.subcategory" parentId={d.categoryId} value={d.subcategoryId} onChange={(v) => set({ subcategoryId: v as string | null })} pending={ed.pending} setPending={ed.setPending} disabled={ro} testId="inv-subcategoryId" />
            {lf('Hersteller', 'inventory.manufacturer', 'manufacturerId')}
            <SelectField label="Status" required value={d.partStatus} onChange={(v) => v && set({ partStatus: v })} options={Object.entries(PART_STATUS).map(([value, s]) => ({ value: value as InventoryPartStatus, label: s.label }))} isDisabled={ro} data-testid="inv-status" />
            {lf('Zustand', 'inventory.condition', 'conditionId')}
            <TextField label="Inventarnummer" value={ed.record?.inventoryNumber ?? ''} onChange={() => undefined} readOnly placeholder="Wird automatisch vergeben" data-testid="inv-number" />
          </FormGrid>
        </SectionCard>
          <SectionCard title="Beschreibung" icon={FileText}>
            <TextArea label="Beschreibung" rows={3} value={d.description} onChange={(v) => set({ description: v })} disabled={ro} />
            <div className="mt-3">
              <TextField
                label="Tags"
                value={tagInput}
                onChange={setTagInput}
                disabled={ro}
                placeholder="Tag eingeben und Enter drücken"
                list="dl-inventory-tags"
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && tagInput.trim()) {
                    e.preventDefault();
                    if (!d.tags.includes(tagInput.trim())) set({ tags: [...d.tags, tagInput.trim()] });
                    setTagInput('');
                  }
                }}
              />
              <datalist id="dl-inventory-tags">
                {lookups
                  .filter((l) => l.type === 'inventory.tag' && l.active && !d.tags.includes(l.label))
                  .sort((a, b) => a.sortOrder - b.sortOrder)
                  .map((l) => (
                    <option key={l.id} value={l.label} />
                  ))}
              </datalist>
              <div className="mt-2 flex flex-wrap gap-1">
                {d.tags.map((t) => (
                  <button key={t} type="button" disabled={ro} onClick={() => set({ tags: d.tags.filter((x) => x !== t) })} className="rounded-md bg-[var(--accent-soft)] px-2 py-0.5 text-xs" aria-label={`Tag ${t} entfernen`}>
                    {t} ×
                  </button>
                ))}
              </div>
            </div>
            <TextArea label="Notizen" className="mt-3" rows={3} value={d.notes} onChange={(v) => set({ notes: v })} disabled={ro} />
          </SectionCard>
          <SectionCard title="Technische Daten" icon={Cpu}>
            <FormGrid cols={2}>
              <NumberField label="Festplatten (Anzahl)" value={d.diskCount} onChange={(v) => set({ diskCount: v == null ? null : Math.round(v) })} disabled={ro} />
              <NumberField label="Grösse (GB)" value={d.sizeGb} onChange={(v) => set({ sizeGb: v })} error={ed.fieldErrors.sizeGb} disabled={ro} data-testid="inv-size" />
              <TextField label="IP-Adresse" value={d.ipAddress} onChange={(v) => set({ ipAddress: v })} error={ed.fieldErrors.ipAddress} disabled={ro} data-testid="inv-ip" />
              {lf('Betriebssystem', 'inventory.os', 'osId')}
            </FormGrid>
          </SectionCard>
          {/* G21: Kaufdaten, Lieferant und Garantie mit Hinweis vor Ablauf */}
          <SectionCard title="Kauf und Garantie" icon={Receipt}>
            <FormGrid cols={2}>
              <DateField label="Kaufdatum" value={d.purchaseDate ?? ''} onChange={(v) => set({ purchaseDate: v || null })} disabled={ro} data-testid="inv-purchaseDate" />
              <NumberField label="Kaufpreis" value={d.purchasePrice} onChange={(v) => set({ purchasePrice: v })} error={ed.fieldErrors.purchasePrice} disabled={ro} data-testid="inv-purchasePrice" />
              <ContactField label="Lieferant" value={d.supplierContactId} onChange={(v) => set({ supplierContactId: v })} disabled={ro} testId="inv-supplier" />
              <DateField label="Garantie bis" value={d.warrantyUntil ?? ''} onChange={(v) => set({ warrantyUntil: v || null })} error={ed.fieldErrors.warrantyUntil} disabled={ro} data-testid="inv-warranty" />
            </FormGrid>
            {warranty ? (
              <p role="status" className={`mt-3 text-sm ${warranty === 'expired' ? 'text-[var(--danger)]' : 'text-[var(--warning)]'}`} data-testid="inv-warranty-hint">
                {warranty === 'expired' ? `Garantie am ${fmt.date(d.warrantyUntil)} abgelaufen.` : `Garantie läuft am ${fmt.date(d.warrantyUntil)} ab.`}
              </p>
            ) : null}
          </SectionCard>
        {ed.record ? <ItemHandoversCard item={ed.record} ro={ro} dirty={ed.dirty} /> : null}
      </div>
      <div className="space-y-4 min-w-0">
          <SectionCard title="Zuordnung" icon={MapPin}>
            <div className="space-y-3">
              {lf('Standort', 'inventory.location', 'locationId')}
              <UserField label="Zugewiesen an" value={d.assignedToUserId} onChange={(v) => set({ assignedToUserId: v })} disabled={ro} />
              <ContactField label="Kunde / Unternehmen" value={d.contactId} onChange={(v) => set({ contactId: v })} disabled={ro} testId="inv-contact" />
              <UserField label="Verantwortlicher" value={d.responsibleUserId} onChange={(v) => set({ responsibleUserId: v })} disabled={ro} />
              {ed.record?.deviceId ? <ItemSetLink deviceId={ed.record.deviceId} /> : null}
            </div>
          </SectionCard>
          {/* G21: Kaufbeleg, Fotos, Handbücher */}
          {ed.record ? <ItemLabelCard item={ed.record} /> : null}
          <RecordFiles fileIds={d.fileIds ?? []} onChange={(fileIds) => set({ fileIds })} link={ed.record ? `inventory:${ed.record.id}` : undefined} disabled={ro} />
      </div>
      </div>
    </div>
  );
}

/* ================================================================== Sets */

/** Status eines Sets aus seinen Geräten: alle gleich → dieser Status, sonst „gemischt“ */
function setState(items: InventoryItem[]): { label: string; tone: Tone } {
  if (!items.length) return { label: 'Leer', tone: 'neutral' };
  const st = new Set(items.map((i) => i.partStatus));
  return st.size === 1 ? PART_STATUS[items[0]!.partStatus] : { label: 'Gemischt', tone: 'warning' };
}

export function InventorySetsPage() {
  const { api } = useApp();
  const route = useRoute();
  const holder = useHolder();
  const { addFn, registerNew } = useRegisterNew();
  const [labels, setLabels] = useState<InventoryLabel[] | null>(null);
  const [items, setItems] = useState<InventoryItem[]>([]);
  useEffect(() => void listAll(api.inventory, {}).then(setItems, () => undefined), [api]);
  // frühere Links (Gerät, Suche, Scanner): #/inventory-sets?id=… → Editor-Seite
  const openId = route.params.get('id');
  useEffect(() => {
    if (openId) navigate(href(`inventory-sets/${openId}`, 'inventory'), { replace: true });
  }, [openId]);
  const parts = (d: InventoryDevice) => items.filter((i) => i.deviceId === d.id);
  const columns: ColumnDef<InventoryDevice>[] = [
    { key: 'setNumber', label: 'Set-Nr.', width: 140, primary: true, render: (d) => d.setNumber },
    { key: 'name', label: 'Set', width: 220, render: (d) => d.name },
    { key: 'components', label: 'Geräte', width: 100, filter: 'none', sortable: false, render: (d) => d.componentIds.length },
    { key: 'state', label: 'Status', width: 140, filter: 'none', sortable: false, render: (d) => { const s = setState(parts(d)); return <StatusChip tone={s.tone}>{s.label}</StatusChip>; } },
    { key: 'holder', label: 'Bei', width: 200, filter: 'none', sortable: false, render: (d) => [...new Set(parts(d).map(holder).filter(Boolean))].join(', ') },
    { key: 'description', label: 'Beschreibung', width: 260, render: (d) => d.description },
  ];
  return (
    <div>
      <PageHeader title="Sets" subtitle="Gebündelte Geräte, die zusammen ausgegeben werden – z. B. ein ganzer Arbeitsplatz." icon={Layers} actions={<OverviewLockButton />} onAdd={addFn ?? undefined} addLabel="Set: neu zusammenstellen" />
      <ResourceListPage<InventoryDevice>
        hideHeader
        backup="devices"
        listKey="devices"
        pageKey="inventory-sets"
        perm="inventory"
        entity="device"
        service={api.devices}
        columns={columns}
        rowLabel={(d) => `${d.setNumber} ${d.name}`}
        defaultSort={{ field: 'setNumber', direction: 'asc' }}
        onOpen={(d) => navigate(href(`inventory-sets/${d.id}`, 'inventory'))}
        onNew={() => navigate(href('inventory-sets/new', 'inventory'))}
        registerNew={registerNew}
        extraRowActions={(d) => [{ key: 'label', label: 'QR-Etikett', icon: QrCode, onAction: () => setLabels([setLabel(d)]) }]}
        toolbarStart={({ selected }) =>
          selected.length ? (
            <Button size="sm" variant="ghost" icon={QrCode} data-testid="sets-print-labels" onPress={() => void listAll(api.devices, {}).then((all) => setLabels(all.filter((d) => selected.includes(d.id)).map(setLabel)))}>
              {selected.length === 1 ? 'Etikett drucken' : `${selected.length} Etiketten drucken`}
            </Button>
          ) : null
        }
        emptyTitle="Noch keine Sets zusammengestellt."
      />
      <LabelSheet open={!!labels} labels={labels ?? []} onClose={() => setLabels(null)} />
    </div>
  );
}

/**
 * Set bearbeiten als Seite wie Geräte, Kontakte und Projekte (Regel 33): links die Hauptkarten (Allgemein, Geräte im
 * Set), rechts die schmale Spalte mit dem QR-Etikett. Kein Dialog.
 */
export function InventorySetEditor({ id }: { id: string }) {
  const { api } = useApp();
  const can = useCan();
  const holder = useHolder();
  const ed = useEditor<InventoryDevice, InventoryDeviceInput & { setNumber?: string }>(api.devices as never, id, () => ({ name: '', description: '', componentIds: [] }));
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [q, setQ] = useState('');
  const [labelOpen, setLabelOpen] = useState(false);
  useEffect(() => void listAll(api.inventory, {}).then(setItems, () => undefined), [api, ed.record?.version]);
  const ro = !can('inventory.write');
  const back = () => navigate(href('inventory-sets', 'inventory'));
  if (ed.status === 'loading') return <LoadingState rows={8} />;
  if (ed.status === 'forbidden') return <ForbiddenState what="dieses Set" />;
  if (ed.status === 'error') return <ErrorState message={ed.loadError} onRetry={ed.reload} />;
  const d = ed.draft;
  const ownId = ed.record?.id ?? null;
  const needle = q.trim().toLowerCase();
  // gewählte Geräte zuerst, dann die übrigen (Suche nach Nummer, Bezeichnung, Seriennummer)
  const shown = items
    .filter((i) => d.componentIds.includes(i.id) || !needle || `${i.inventoryNumber} ${i.name} ${i.serialNumber} ${i.model}`.toLowerCase().includes(needle))
    .sort((a, b) => Number(d.componentIds.includes(b.id)) - Number(d.componentIds.includes(a.id)));
  return (
    <div className="pb-6" data-testid="set-editor">
      <EditorHeader
        title={ed.isNew ? 'Neues Set' : `${ed.record?.setNumber} ${d.name}`}
        subtitle="Sets"
        onAdd={ro ? undefined : ed.isNew ? ed.reset : () => navigate(href('inventory-sets/new', 'inventory'), { force: true })}
        addLabel="Set: neu zusammenstellen"
        extraActions={
          <EditorActions
            record={ed.record}
            noun="Set"
            readOnly={ro}
            canDelete={can('inventory.delete')}
            dirty={ed.dirty}
            actions={
              <>
                <IconButton icon={QrCode} label="QR-Etikett drucken" isDisabled={!ed.record} onPress={() => setLabelOpen(true)} data-testid="set-label-action" />
                {!ro ? (
                  <IconButton
                    icon={ArrowLeftRight}
                    label="Übergabe erfassen"
                    isDisabled={!ed.record || ed.dirty}
                    onPress={() => navigate(handoverHref({ kind: 'issue', deviceId: ed.record!.id, itemIds: ed.record!.componentIds }, { back: `inventory-sets/${ed.record!.id}` }))}
                    data-testid="set-handover-action"
                  />
                ) : null}
              </>
            }
            onDuplicate={(rid) => api.devices.duplicate(rid)}
            onArchive={(rid, a) => api.devices.setArchived(rid, a)}
            onRemove={(rid, v) => api.devices.remove(rid, v)}
            onDuplicated={(nid) => navigate(href(`inventory-sets/${nid}`, 'inventory'))}
            onDone={back}
            testIdPrefix="set"
          />
        }
        dirty={ed.dirty}
        onBack={back}
        onCancel={() => (ed.dirty ? (ed.reset(), notify.info('Änderungen verworfen')) : back())}
        onSave={ro ? undefined : async () => {
          const s = await ed.save();
          if (s && ed.isNew) navigate(href(`inventory-sets/${s.id}`, 'inventory'), { replace: true });
        }}
        saving={ed.saving}
      />
      <LabelSheet open={labelOpen && !!ed.record} labels={ed.record ? [setLabel(ed.record)] : []} onClose={() => setLabelOpen(false)} />
      <div className="grid gap-4 xl:grid-cols-[1fr_360px] items-start">
        <div className="space-y-4 min-w-0">
          <SectionCard title="Allgemein" icon={Layers}>
            <FormGrid cols={3}>
              <TextField label="Name" required value={d.name} onChange={(v) => ed.update({ name: v })} error={ed.fieldErrors.name} placeholder="z. B. Arbeitsplatz Müller" disabled={ro} data-testid="set-name" />
              <TextField label="Set-Nr." value={ed.record?.setNumber ?? ''} onChange={() => undefined} readOnly placeholder="Wird automatisch vergeben" />
            </FormGrid>
            <TextArea label="Beschreibung" className="mt-3" rows={3} value={d.description} onChange={(v) => ed.update({ description: v })} disabled={ro} />
          </SectionCard>
          <SectionCard title={`Geräte im Set (${d.componentIds.length})`} icon={Package}>
            <TextField aria-label="Geräte suchen" value={q} onChange={setQ} placeholder="Nummer, Name, Seriennummer" data-testid="set-search" />
            <ul className="mt-2" data-testid="set-items">
              {shown.map((i, n) => {
                const elsewhere = i.deviceId && i.deviceId !== ownId;
                const who = holder(i);
                return (
                  <li key={i.id} className={`flex items-center gap-3 py-1.5 ${n < shown.length - 1 ? 'border-b border-[var(--separator)]' : ''}`}>
                    <div className="flex-1 min-w-0">
                      <Checkbox
                        label={`${i.inventoryNumber} · ${i.name}${elsewhere ? ' (in anderem Set)' : ''}`}
                        checked={d.componentIds.includes(i.id)}
                        isDisabled={!!elsewhere || ro}
                        onChange={(v) => ed.update({ componentIds: v ? [...d.componentIds, i.id] : d.componentIds.filter((x) => x !== i.id) })}
                      />
                    </div>
                    {who ? <span className="text-xs text-[var(--muted)] truncate max-w-[30%]">{who}</span> : null}
                    <StatusChip tone={PART_STATUS[i.partStatus].tone}>{PART_STATUS[i.partStatus].label}</StatusChip>
                  </li>
                );
              })}
            </ul>
          </SectionCard>
        </div>
        <div className="space-y-4 min-w-0">{ed.record ? <SetLabelCard set={ed.record} /> : null}</div>
      </div>
    </div>
  );
}

/** Rechte Spalte im Set-Editor: QR-Etikett mit Druck (wie beim Gerät) */
function SetLabelCard({ set }: { set: InventoryDevice }) {
  const [open, setOpen] = useState(false);
  return (
    <SectionCard title="QR-Etikett" icon={QrCode} actions={<Button size="sm" icon={Printer} onPress={() => setOpen(true)} data-testid="set-label">Drucken</Button>}>
      <div className="flex items-center gap-3">
        <div className="rounded-md border border-[var(--border)] p-1 bg-white shrink-0">
          <QrSvg text={labelUrl(set.setNumber)} size={88} />
        </div>
        <div className="min-w-0 text-sm">
          <div className="font-semibold tracking-wide">{set.setNumber}</div>
          <div className="text-[var(--muted)] text-xs mt-1">Mit der Handykamera scannen öffnet dieses Set; im Scanner landen alle Geräte im Korb.</div>
        </div>
      </div>
      <LabelSheet open={open} labels={[setLabel(set)]} onClose={() => setOpen(false)} />
    </SectionCard>
  );
}

/* ================================================================== Im Einsatz */

interface HolderGroup {
  key: string;
  kind: 'contact' | 'user';
  name: string;
  items: InventoryItem[];
}

/** Wer hat was: alle verliehenen und verkauften Geräte, gruppiert nach Kunde bzw. Mitarbeiter. */
export function InventoryUsagePage() {
  const { api } = useApp();
  const mod = useMod();
  const contacts = useContactOptions();
  const userName = useUserName();
  const [q, setQ] = useState('');
  const [who, setWho] = useState<'all' | 'contact' | 'user'>('all');
  const [labels, setLabels] = useState<InventoryLabel[] | null>(null);
  const { value: items, error, reload } = useLoad(() => listAll(api.inventory, {}), [api]);
  const { value: sets } = useLoad(() => listAll(api.devices, {}), [api]);
  const label = useLookupLabel();
  const groups = useMemo(() => {
    const out = new Map<string, HolderGroup>();
    for (const i of items ?? []) {
      if (i.archived || i.deletedAt) continue;
      if (i.contactId) {
        const g = out.get(`c:${i.contactId}`) ?? { key: `c:${i.contactId}`, kind: 'contact' as const, name: contacts.find((c) => c.value === i.contactId)?.label ?? 'Unbekannter Kontakt', items: [] };
        g.items.push(i);
        out.set(g.key, g);
      }
      if (i.assignedToUserId) {
        const g = out.get(`u:${i.assignedToUserId}`) ?? { key: `u:${i.assignedToUserId}`, kind: 'user' as const, name: userName(i.assignedToUserId), items: [] };
        g.items.push(i);
        out.set(g.key, g);
      }
    }
    const needle = q.trim().toLowerCase();
    return [...out.values()]
      .filter((g) => who === 'all' || g.kind === who)
      .map((g) => (needle && !g.name.toLowerCase().includes(needle) ? { ...g, items: g.items.filter((i) => `${i.inventoryNumber} ${i.name} ${i.serialNumber}`.toLowerCase().includes(needle)) } : g))
      .filter((g) => g.items.length)
      .sort((a, b) => a.name.localeCompare(b.name, 'de'));
  }, [items, contacts, userName, q, who]);
  const all = items ?? [];
  const setName = (id: string | null) => {
    const d = sets?.find((x) => x.id === id);
    return d ? `${d.setNumber} ${d.name}` : '';
  };
  return (
    <div data-testid="page-inventory-usage">
      <PageHeader
        title="Im Einsatz"
        subtitle="Welcher Kunde und welcher Mitarbeiter welches Gerät hat – verliehen, verkauft oder zugewiesen."
        icon={UserCheck}
        // Regel 54: Suche und Auswahl, die die ganze Seite filtern, stehen oben rechts links neben dem Schloss
        actions={
          <>
            <div className="w-72">
              <TextField aria-label="Suchen" value={q} onChange={setQ} placeholder="Kunde, Mitarbeiter, Gerät, Seriennummer" data-testid="usage-search" />
            </div>
            <SelectField aria-label="Empfänger" value={who} onChange={(v) => v && setWho(v)} allowEmpty={false} options={[{ value: 'all', label: 'Kunden und Mitarbeiter' }, { value: 'contact', label: 'Nur Kunden' }, { value: 'user', label: 'Nur Mitarbeiter' }]} data-testid="usage-who" />
            <OverviewLockButton />
          </>
        }
      />
      <KpiTiles
        scope="inventory-usage"
        label="Im Einsatz"
        items={[
          { key: 'lent', label: 'Verliehen', value: items ? all.filter((i) => i.partStatus === 'lent').length : '…', hint: 'Geräte' },
          { key: 'sold', label: 'Verkauft', value: items ? all.filter((i) => i.partStatus === 'sold').length : '…', hint: 'Geräte' },
          { key: 'customers', label: 'Kunden', value: items ? new Set(all.filter((i) => i.contactId).map((i) => i.contactId)).size : '…', hint: 'mit Geräten' },
          { key: 'staff', label: 'Mitarbeiter', value: items ? new Set(all.filter((i) => i.assignedToUserId).map((i) => i.assignedToUserId)).size : '…', hint: 'mit Geräten' },
        ]}
      />
      {error ? (
        <ErrorState message={error} onRetry={reload} />
      ) : !items ? (
        <LoadingState rows={6} />
      ) : !groups.length ? (
        <p className="text-sm text-[var(--muted)]">Zurzeit ist kein Gerät ausgegeben oder verkauft.</p>
      ) : (
        <div className="grid gap-4 grid-cols-[repeat(auto-fill,minmax(360px,1fr))] items-start" data-testid="usage-groups">
          {groups.map((g) => (
            <SectionCard
              key={g.key}
              title={g.name}
              icon={g.kind === 'contact' ? Users : UserCheck}
              href={g.kind === 'contact' ? href(`contacts/${g.key.slice(2)}`, 'start') : undefined}
              actions={
                <Button size="sm" variant="ghost" icon={QrCode} onPress={() => setLabels(g.items.map((i) => itemLabel(i, label)))} aria-label={`Etiketten für ${g.name}`}>
                  {g.items.length}
                </Button>
              }
            >
              <ul className="-mx-1" data-testid="usage-group">
                {g.items.map((i, n) => (
                  <li key={i.id} className={`flex items-center gap-3 px-1 py-1.5 text-sm ${n < g.items.length - 1 ? 'border-b border-[var(--separator)]' : ''}`}>
                    <a className="flex-1 min-w-0 hover:text-[var(--accent)]" href={href(`inventory/${i.id}`, mod)}>
                      <div className="font-semibold truncate">{i.name}</div>
                      <div className="text-xs text-[var(--muted)] truncate">{[i.inventoryNumber, i.serialNumber && `SN ${i.serialNumber}`, setName(i.deviceId)].filter(Boolean).join(' · ')}</div>
                    </a>
                    <StatusChip tone={PART_STATUS[i.partStatus].tone}>{PART_STATUS[i.partStatus].label}</StatusChip>
                  </li>
                ))}
              </ul>
            </SectionCard>
          ))}
        </div>
      )}
      <LabelSheet open={!!labels} labels={labels ?? []} onClose={() => setLabels(null)} />
    </div>
  );
}

/* ================================================================== Übergaben */

export function InventoryHandoversPage() {
  const { api } = useApp();
  const fmt = useFormat();
  const userName = useUserName();
  const contacts = useContactOptions();
  const { addFn, registerNew } = useRegisterNew();
  const [pdf, setPdf] = useState<InventoryHandover | null>(null);
  const recipient = (h: InventoryHandover) => [contacts.find((c) => c.value === h.contactId)?.label ?? '', h.userId ? userName(h.userId) : ''].filter(Boolean).join(' · ');
  const columns: ColumnDef<InventoryHandover>[] = [
    { key: 'kind', label: 'Art', width: 120, primary: true, filter: 'select', filterOptions: Object.values(HANDOVER_KIND_TEXT).map((x) => ({ value: x, label: x })), render: (h) => <StatusChip tone={KIND_TONE[h.kind]}>{HANDOVER_KIND_TEXT[h.kind]}</StatusChip> },
    { key: 'contact', label: 'Kunde / Mitarbeiter', width: 220, filter: 'none', render: recipient },
    { key: 'plannedDate', label: 'Geplant', width: 130, filter: 'none', render: (h) => fmt.date(h.plannedDate) },
    { key: 'actualDate', label: 'Tatsächlich', width: 130, filter: 'none', render: (h) => fmt.date(h.actualDate) },
    { key: 'performer', label: 'Ausgeführt von', width: 160, filter: 'none', render: (h) => userName(h.performedByUserId) },
    { key: 'items', label: 'Geräte', width: 90, filter: 'none', sortable: false, render: (h) => h.itemIds.length },
    { key: 'accessories', label: 'Zubehör', width: 200, render: (h) => h.accessories },
  ];
  return (
    <div>
      <PageHeader title="Übergaben" subtitle="Ausgaben, Verkäufe und Rückgaben mit Übergabeprotokoll." icon={ArrowLeftRight} actions={<OverviewLockButton />} onAdd={addFn ?? undefined} addLabel="Übergabe erfassen" />
      <ResourceListPage<InventoryHandover>
        backup="handovers"
        listKey="handovers"
        hideHeader
        pageKey="inventory-handovers"
        perm="inventory"
        entity="handover"
        service={api.handovers}
        columns={columns}
        rowLabel={(h) => `${HANDOVER_KIND_TEXT[h.kind]} ${h.actualDate ?? h.plannedDate ?? ''}`}
        onOpen={(h) => navigate(href(`inventory-handovers/${h.id}`, 'inventory'))}
        onNew={() => navigate(href('inventory-handovers/new', 'inventory'))}
        registerNew={registerNew}
        extraRowActions={(h) => [{ key: 'pdf', label: 'Übergabeprotokoll (PDF)', icon: FileText, onAction: () => setPdf(h) }]}
      />
      <HandoverPdf handover={pdf} onClose={() => setPdf(null)} />
    </div>
  );
}

/** Korb des Scanners im Browser (geleert, sobald eine Übergabe aus dem Korb gespeichert ist) */
export const SCAN_BASKET_KEY = 'cmx-inventory-scan';

/**
 * Neue Übergabe mit Vorgaben öffnen (aus Scanner oder Geräte-Editor). `back` ist die Seite, zu der Zurück,
 * Abbrechen und das Schliessen des Protokolls führen; `fromScan` leert nach dem Speichern den Korb.
 */
export function handoverHref(preset: Partial<InventoryHandoverInput>, opts: { back?: string; fromScan?: boolean } = {}): string {
  const q: Record<string, string> = {};
  if (preset.kind) q.kind = preset.kind;
  if (preset.itemIds?.length) q.items = preset.itemIds.join(',');
  if (preset.deviceId) q.set = preset.deviceId;
  if (preset.contactId) q.contact = preset.contactId;
  if (opts.back) q.back = opts.back;
  if (opts.fromScan) q.scan = '1';
  return href('inventory-handovers/new', 'inventory', q);
}

/**
 * Übergabe bearbeiten als Seite wie Geräte und Sets (Regel 33), kein Dialog: links Art, Termine und die Geräte,
 * rechts Zuordnung (Kunde, Mitarbeiter, ausführende Person) und das Übergabeprotokoll.
 */
export function HandoverEditor({ id }: { id: string }) {
  const { api, session } = useApp();
  const can = useCan();
  const route = useRoute();
  const p = route.params;
  const backPath = p.get('back') ?? 'inventory-handovers';
  const fromScan = p.get('scan') === '1';
  const ed = useEditor<InventoryHandover, InventoryHandoverInput>(api.handovers as never, id, () => ({
    kind: (p.get('kind') as HandoverKind | null) ?? 'issue',
    deviceId: p.get('set'),
    itemIds: p.get('items')?.split(',').filter(Boolean) ?? [],
    contactId: p.get('contact'),
    userId: null,
    plannedDate: todayIso(),
    actualDate: todayIso(),
    performedByUserId: session.user.id,
    accessories: '',
    note: '',
  }));
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [devices, setDevices] = useState<InventoryDevice[]>([]);
  const [q, setQ] = useState('');
  const [pdf, setPdf] = useState<InventoryHandover | null>(null);
  useEffect(() => {
    listAll(api.inventory, {}).then(setItems, () => undefined);
    listAll(api.devices, {}).then(setDevices, () => undefined);
  }, [api]);
  const ro = !can('inventory.write');
  const back = () => navigate(`#/${backPath}${backPath.includes('?') ? '&' : '?'}module=inventory`);
  if (ed.status === 'loading') return <LoadingState rows={8} />;
  if (ed.status === 'forbidden') return <ForbiddenState what="diese Übergabe" />;
  if (ed.status === 'error') return <ErrorState message={ed.loadError} onRetry={ed.reload} />;
  const d = ed.draft;
  const set = ed.update;
  const verb = HANDOVER_KIND_TEXT[d.kind];
  const needle = q.trim().toLowerCase();
  const shown = items
    .filter((i) => d.itemIds.includes(i.id) || !needle || `${i.inventoryNumber} ${i.name} ${i.serialNumber}`.toLowerCase().includes(needle))
    .sort((a, b) => Number(d.itemIds.includes(b.id)) - Number(d.itemIds.includes(a.id)));
  const errors = Object.values(ed.fieldErrors);
  return (
    <div className="pb-6" data-testid="handover-editor">
      <EditorHeader
        title={ed.isNew ? `${verb} erfassen` : `${verb} ${ed.record?.actualDate ?? ed.record?.plannedDate ?? ''}`.trim()}
        subtitle="Übergaben"
        onAdd={ro ? undefined : ed.isNew ? ed.reset : () => navigate(href('inventory-handovers/new', 'inventory'), { force: true })}
        addLabel="Übergabe erfassen"
        extraActions={
          <EditorActions
            record={ed.record}
            noun="Übergabe"
            readOnly={ro}
            canDelete={can('inventory.delete')}
            dirty={ed.dirty}
            exports={<IconButton icon={FileText} label="Übergabeprotokoll als PDF" isDisabled={!ed.record || ed.dirty} onPress={() => setPdf(ed.record)} data-testid="handover-protocol-action" />}
            onRemove={(rid, v) => api.handovers.remove(rid, v)}
            onDuplicated={() => undefined}
            onDone={back}
            testIdPrefix="handover"
          />
        }
        dirty={ed.dirty}
        onBack={back}
        onCancel={() => (ed.dirty ? (ed.reset(), notify.info('Änderungen verworfen')) : back())}
        onSave={ro ? undefined : async () => {
          const s = await ed.save();
          if (!s) return;
          if (fromScan) {
            try {
              localStorage.removeItem(SCAN_BASKET_KEY);
            } catch {
              /* privater Modus */
            }
          }
          // Protokoll gleich nach dem Speichern zeigen; Schliessen führt zurück
          setPdf(s);
        }}
        saving={ed.saving}
      />
      {errors.length ? (
        <p role="alert" className="mb-3 text-sm text-[var(--danger)]" data-testid="handover-error">
          {errors.join(' ')}
        </p>
      ) : null}
      <div className="grid gap-4 xl:grid-cols-[1fr_360px] items-start">
        <div className="space-y-4 min-w-0">
          <SectionCard title="Übergabe" icon={ArrowLeftRight}>
            <RadioGroup
              label="Art"
              value={d.kind}
              onChange={(v) => set({ kind: v, ...(v !== 'issue' ? { userId: null } : {}) })}
              isDisabled={ro}
              options={[
                { value: 'issue', label: 'Ausgabe (verleihen)' },
                { value: 'sale', label: 'Verkauf' },
                { value: 'return', label: 'Rückgabe' },
              ]}
            />
            <FormGrid cols={3} className="mt-3">
              <SelectField
                searchable
                label="Set"
                value={d.deviceId}
                onChange={(v) => set({ deviceId: v, itemIds: v ? [...new Set([...d.itemIds, ...(devices.find((x) => x.id === v)?.componentIds ?? [])])] : d.itemIds })}
                options={devices.map((x) => ({ value: x.id, label: `${x.setNumber} ${x.name}` }))}
                isDisabled={ro}
                data-testid="handover-device"
              />
              <DateField label="Geplanter Termin" value={d.plannedDate ?? ''} onChange={(v) => set({ plannedDate: v || null })} disabled={ro} />
              <DateField label="Tatsächlicher Termin" value={d.actualDate ?? ''} onChange={(v) => set({ actualDate: v || null })} disabled={ro} />
            </FormGrid>
            <TextField label="Zubehör" className="mt-3" value={d.accessories} onChange={(v) => set({ accessories: v })} disabled={ro} />
            <TextArea label="Bemerkung" className="mt-3" rows={2} value={d.note} onChange={(v) => set({ note: v })} disabled={ro} />
            <p className="mt-2 text-xs text-[var(--muted)]">Mit dem tatsächlichen Termin wird der Status gesetzt: Ausgabe → verliehen, Verkauf → verkauft, Rückgabe → Lager. Gestohlen, verloren, defekt, in Reparatur und entsorgt bleiben.</p>
          </SectionCard>
          <SectionCard title={`Geräte (${d.itemIds.length})`} icon={Package}>
            <TextField aria-label="Geräte suchen" value={q} onChange={setQ} placeholder="Nummer, Name, Seriennummer" />
            <ul className="mt-2" data-testid="handover-items">
              {shown.map((i, n) => (
                <li key={i.id} className={`flex items-center gap-3 py-1.5 ${n < shown.length - 1 ? 'border-b border-[var(--separator)]' : ''}`}>
                  <div className="flex-1 min-w-0">
                    <Checkbox label={`${i.inventoryNumber} · ${i.name}`} checked={d.itemIds.includes(i.id)} isDisabled={ro} onChange={(v) => set({ itemIds: v ? [...d.itemIds, i.id] : d.itemIds.filter((x) => x !== i.id) })} />
                  </div>
                  <StatusChip tone={PART_STATUS[i.partStatus].tone}>{PART_STATUS[i.partStatus].label}</StatusChip>
                </li>
              ))}
            </ul>
          </SectionCard>
        </div>
        <div className="space-y-4 min-w-0">
          <SectionCard title="Zuordnung" icon={MapPin}>
            <div className="space-y-3">
              <ContactField label={d.kind === 'return' ? 'Rückgabe durch (Kunde)' : 'Kunde'} value={d.contactId} onChange={(v) => set({ contactId: v })} disabled={ro} testId="handover-contact" />
              {d.kind === 'issue' ? <UserField label="Mitarbeiter" value={d.userId ?? null} onChange={(v) => set({ userId: v })} disabled={ro} /> : null}
              <UserField label="Ausführende Person" value={d.performedByUserId} onChange={(v) => set({ performedByUserId: v })} disabled={ro} />
            </div>
          </SectionCard>
          {ed.record ? (
            <SectionCard title="Übergabeprotokoll" icon={FileText} actions={<Button size="sm" icon={Printer} onPress={() => setPdf(ed.record)} data-testid="handover-protocol">Drucken</Button>}>
              <p className="text-sm text-[var(--muted)]">Protokoll als PDF zum Unterschreiben bei der Übergabe.</p>
            </SectionCard>
          ) : null}
        </div>
      </div>
      <HandoverPdf
        handover={pdf}
        onClose={() => {
          setPdf(null);
          // nach dem Speichern einer neuen Übergabe zurück zur Ausgangsseite (Scanner, Gerät, Liste)
          if (ed.isNew) back();
        }}
      />
    </div>
  );
}

/**
 * G21: Ausgaben, Verkäufe und Rückgaben eines Geräts im Editor – an wen, seit wann – mit „Ausgeben“ bzw.
 * „Zurücknehmen“ (verliehen oder verkauft). Der Status folgt der Übergabe mit tatsächlichem Termin (O6).
 */
function ItemHandoversCard({ item, ro, dirty }: { item: InventoryItem; ro: boolean; dirty: boolean }) {
  const { api } = useApp();
  const fmt = useFormat();
  const contacts = useContactOptions();
  const userName = useUserName();
  const [rows, setRows] = useState<InventoryHandover[] | null>(null);
  useEffect(() => {
    listAll(api.handovers, {}).then(
      (r) => setRows(r.filter((h) => h.itemIds.includes(item.id)).sort((a, b) => (b.actualDate ?? b.plannedDate ?? '').localeCompare(a.actualDate ?? a.plannedDate ?? ''))),
      () => setRows([]),
    );
  }, [api, item.id]);
  const out = item.partStatus === 'lent' || item.partStatus === 'sold';
  // Übergaben öffnen als Seite (Regel 33); Zurück führt wieder zu diesem Gerät
  const back = `inventory/${item.id}`;
  const name = (h: InventoryHandover) => [contacts.find((c) => c.value === h.contactId)?.label, h.userId ? userName(h.userId) : ''].filter(Boolean).join(' · ') || '–';
  return (
    <SectionCard
      title="Übergaben"
      icon={ArrowLeftRight}
      actions={
        ro ? null : (
          <Button size="sm" icon={out ? Undo2 : ArrowLeftRight} onPress={() => (dirty ? notify.info('Bitte zuerst speichern', 'Ungespeicherte Änderungen würden sonst mit dem neuen Status kollidieren.') : navigate(handoverHref({ kind: out ? 'return' : 'issue', itemIds: [item.id], contactId: out ? item.contactId : null }, { back })))} data-testid="inv-handover">
            {out ? 'Zurücknehmen' : 'Ausgeben'}
          </Button>
        )
      }
    >
      {!rows ? (
        <p className="text-sm text-[var(--muted)]">Wird geladen …</p>
      ) : !rows.length ? (
        <p className="text-sm text-[var(--muted)]">Noch keine Übergaben.</p>
      ) : (
        <ul className="-mx-1" data-testid="inv-handovers">
          {rows.map((h, n) => (
            <li key={h.id} className={`flex items-center gap-3 px-1 py-1.5 text-sm ${n < rows.length - 1 ? 'border-b border-[var(--separator)]' : ''}`} data-testid="inv-handover-row">
              <StatusChip tone={KIND_TONE[h.kind]}>{HANDOVER_KIND_TEXT[h.kind]}</StatusChip>
              <button type="button" className="flex-1 min-w-0 truncate text-left hover:underline" onClick={() => navigate(href(`inventory-handovers/${h.id}`, 'inventory', { back }))}>
                {h.kind === 'return' ? 'von' : 'an'} {name(h)}
              </button>
              <span className="text-[var(--muted)] whitespace-nowrap">{h.actualDate ? fmt.date(h.actualDate) : `geplant ${fmt.date(h.plannedDate)}`}</span>
            </li>
          ))}
        </ul>
      )}
    </SectionCard>
  );
}

/** R12: PDF-Übergabeprotokoll (druckbare Vorschau). */
export function HandoverPdf({ handover: h, onClose }: { handover: InventoryHandover | null; onClose: () => void }) {
  const { api } = useApp();
  const fmt = useFormat();
  const userName = useUserName();
  const lookupLabel = useLookupLabel();
  const contacts = useContactOptions();
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [devices, setDevices] = useState<InventoryDevice[]>([]);
  useEffect(() => {
    if (!h) return;
    listAll(api.inventory, {}).then((r) => setItems(r.filter((i) => h.itemIds.includes(i.id))), () => undefined);
    listAll(api.devices, {}).then(setDevices, () => undefined);
  }, [h, api]);
  if (!h) return null;
  const issuer = contacts.find((c) => c.contact.isOwnCompany)?.contact;
  const recipient = contacts.find((c) => c.value === h.contactId)?.contact;
  const device = devices.find((d) => d.id === h.deviceId);
  return (
    <Dialog
      open={!!h}
      onClose={onClose}
      title="Übergabeprotokoll"
      size="lg"
      testId="handover-pdf"
      footer={
        <>
          <Button onPress={onClose}>Schliessen</Button>
          <Button variant="primary" icon={Printer} onPress={() => window.print()}>
            Drucken / als PDF sichern
          </Button>
        </>
      }
    >
      <article className="cmx-print bg-white text-black rounded-lg border border-[var(--border)] p-8 text-[12px] font-[Arial,sans-serif]">
        <header className="flex justify-between">
          <div>
            <div className="font-bold text-[14px]">{issuer ? companyNameWithLegalForm(issuer.companyName, lookupLabel(issuer.legalFormId)) : '— Aussteller fehlt —'}</div>
            {issuer ? formatPostalAddress([], pickBillingAddress(issuer.addresses)).map((l) => <div key={l}>{l}</div>) : null}
          </div>
          <div className="text-right">
            <div className="text-[18px] font-bold">{h.kind === 'sale' ? 'Lieferschein' : 'Übergabeprotokoll'}</div>
            <div>{HANDOVER_KIND_TEXT[h.kind]}</div>
          </div>
        </header>
        <section className="mt-8 grid grid-cols-2 gap-4">
          <div>
            <div className="font-bold">{h.kind === 'return' ? 'Rückgabe durch' : h.kind === 'sale' ? 'Käufer' : 'Empfänger'}</div>
            {recipient ? <div>{contactListName(recipient)}</div> : null}
            {h.userId ? <div>{userName(h.userId)}</div> : null}
            {!recipient && !h.userId ? <div>–</div> : null}
          </div>
          <div>
            <div>Geplanter Termin: {fmt.date(h.plannedDate)}</div>
            <div>Tatsächlicher Termin: {fmt.date(h.actualDate)}</div>
            <div>Ausgeführt von: {userName(h.performedByUserId)}</div>
          </div>
        </section>
        {device ? (
          <p className="mt-4">
            Set: <strong>{device.setNumber} {device.name}</strong>
          </p>
        ) : null}
        <table className="w-full mt-3 border-collapse">
          <thead>
            <tr className="border-b border-black text-left">
              <th className="py-1">Inventarnr.</th>
              <th className="py-1">Bezeichnung</th>
              <th className="py-1">Hersteller / Modell</th>
              <th className="py-1">Seriennummer</th>
            </tr>
          </thead>
          <tbody>
            {items.map((i) => (
              <tr key={i.id} className="border-b border-slate-200">
                <td className="py-1">{i.inventoryNumber}</td>
                <td className="py-1">{i.name}</td>
                <td className="py-1">
                  {lookupLabel(i.manufacturerId)} {i.model}
                </td>
                <td className="py-1">{i.serialNumber}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {h.accessories ? <p className="mt-3">Zubehör: {h.accessories}</p> : null}
        {h.note ? <p className="mt-1">Bemerkung: {h.note}</p> : null}
        <div className="mt-16 grid grid-cols-2 gap-10">
          <div className="border-t border-black pt-1">Ort, Datum, Unterschrift Übergabe</div>
          <div className="border-t border-black pt-1">Ort, Datum, Unterschrift Empfang</div>
        </div>
      </article>
    </Dialog>
  );
}
