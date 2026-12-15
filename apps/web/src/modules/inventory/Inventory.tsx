import {
  companyNameWithLegalForm,
  contactListName,
  formatPostalAddress,
  pickBillingAddress,
  type InventoryDevice,
  type InventoryDeviceInput,
  type InventoryHandover,
  type InventoryHandoverInput,
  type InventoryItem,
  type InventoryItemInput,
  type InventoryPartStatus,
} from '@cmx/contracts';
import { defaultOverviewTiles, useModuleOverview } from '../shared/ModuleOverview';
import { DateField,
  ArrowLeftRight,
  Button,
  Receipt,
  Cpu,
  MapPin,
  Package,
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
  Table2,
  Tabs,
  TextArea,
  TextField,
  todayIso,
  useFormat,
  type ColumnDef,
  type Tone,
} from '@cmx/core';
import { useCallback, useEffect, useState } from 'react';
import { useApp, useCan, useLookupLabel, useUserName } from '../../app/context';
import { OverviewLockButton } from '../../app/dashboard-config';
import { errorMessage, useDraftBaseline } from '../../app/hooks';
import { href, navigate, useRoute } from '../../app/router';
import { LookupTablesDialog } from '../../shell/LookupTablesDialog';
import { ContactField, LookupField, useContactOptions, UserField } from '../shared/fields';
import { RecordFiles } from '../shared/RecordFiles';
import { ResourceListPage } from '../shared/ResourceListPage';
import { useEditor } from '../shared/useEditor';

export const PART_STATUS: Record<InventoryPartStatus, { label: string; tone: Tone }> = {
  stock: { label: 'Lager', tone: 'neutral' },
  lent: { label: 'Verliehen', tone: 'accent' },
  stolen: { label: 'Gestohlen', tone: 'danger' },
  defective: { label: 'Defekt', tone: 'warning' },
};

type Tab = 'items' | 'devices' | 'handovers';

export function InventoryPage() {
  const route = useRoute();
  const tab: Tab = (route.params.get('tab') as Tab) ?? 'items';
  const setTab = (t: Tab) => navigate(href('inventory', route.params.get('module') ?? 'business', t === 'items' ? {} : { tab: t }));
  const [lookups, setLookups] = useState(false);
  // G21: „+“ neben dem Titel legt im aktiven Bereich an (statt rundem Knopf in der Werkzeugleiste)
  const [addFn, setAddFn] = useState<(() => void) | null>(null);
  const registerNew = useCallback((fn: (() => void) | null) => setAddFn(() => fn), []);
  const { api } = useApp();
  const mod = route.params.get('module') ?? 'business';
  // Modulübersicht wie CMX One: Bestand, Zuletzt geändert, offene Übergaben
  const overview = useModuleOverview('inventory', [
    ...defaultOverviewTiles({ service: api.inventory, label: (i) => i.name, detail: (i) => i.inventoryNumber, onOpen: (i) => navigate(href(`inventory/${i.id}`, mod)) }),
  ]);
  return (
    <div data-testid="page-inventory">
      <PageHeader
        title="Inventar"
        subtitle="Geräte, Komponenten und Übergaben verwalten."
        iconSlot={overview.menu}
        actions={<OverviewLockButton />}
        onAdd={addFn ?? undefined}
        addLabel={tab === 'items' ? 'Inventarteil: neu anlegen' : tab === 'devices' ? 'Gerät: neu anlegen' : 'Ausgabe oder Rückgabe erfassen'}
      />
      {overview.view}
      <div className="mb-1 flex justify-between items-center gap-2 flex-wrap">
        <Tabs
          label="Inventarbereiche"
          variant="pills"
          selected={tab}
          onChange={setTab}
          tabs={[
            { key: 'items', label: 'Inventar' },
            { key: 'devices', label: 'Geräte' },
            { key: 'handovers', label: 'Ausgaben & Rückgaben' },
          ]}
        />
        <Button variant="ghost" icon={Table2} onPress={() => setLookups(true)} data-testid="inventory-lookups">
          Nachschlagetabellen
        </Button>
      </div>
      <div className="mt-4">{tab === 'items' ? <Items registerNew={registerNew} /> : tab === 'devices' ? <Devices registerNew={registerNew} /> : <Handovers registerNew={registerNew} />}</div>
      <LookupTablesDialog open={lookups} onClose={() => setLookups(false)} initialType="inventory.category" />
    </div>
  );
}

type RegisterNew = (fn: (() => void) | null) => void;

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
  const route = useRoute();
  const mod = route.params.get('module') ?? 'business';
  const label = useLookupLabel();
  const contacts = useContactOptions();
  const fmt = useFormat();
  const columns: ColumnDef<InventoryItem>[] = [
    // Original CMX One 1.17.39 (NativeInventoryWorkspace): Inventarnummer, Bezeichnung, Kategorie, Seriennummer, Status; übrige Spalten über die Spaltenauswahl
    { key: 'inventoryNumber', label: 'Inventarnummer', width: 170, primary: true, render: (i) => i.inventoryNumber },
    { key: 'name', label: 'Bezeichnung', width: 240, render: (i) => i.name },
    { key: 'category', label: 'Kategorie', width: 170, render: (i) => label(i.categoryId) },
    { key: 'serialNumber', label: 'Seriennummer', width: 190, render: (i) => i.serialNumber },
    // G20: Status (fest) und Zustand (pflegbar)
    { key: 'partStatus', label: 'Status', width: 150, render: (i) => <StatusChip tone={PART_STATUS[i.partStatus].tone}>{PART_STATUS[i.partStatus].label}</StatusChip> },
    { key: 'condition', label: 'Zustand', width: 130, defaultVisible: false, render: (i) => label(i.conditionId) },
    { key: 'contact', label: 'Kontakt', width: 170, filter: 'none', defaultVisible: false, render: (i) => contacts.find((c) => c.value === i.contactId)?.label ?? '' },
    { key: 'warrantyUntil', label: 'Garantie bis', width: 140, filter: 'none', defaultVisible: false, render: (i) => { const w = warrantyState(i.warrantyUntil); return i.warrantyUntil ? <span className={w ? 'text-[var(--warning)]' : undefined} title={w === 'expired' ? 'Garantie abgelaufen' : w === 'soon' ? 'Garantie läuft bald ab' : undefined}>{fmt.date(i.warrantyUntil)}</span> : ''; } },
    { key: 'purchaseDate', label: 'Kaufdatum', width: 120, filter: 'none', defaultVisible: false, render: (i) => fmt.date(i.purchaseDate) },
    { key: 'supplier', label: 'Lieferant', width: 160, filter: 'none', sortable: false, defaultVisible: false, render: (i) => contacts.find((c) => c.value === i.supplierContactId)?.label ?? '' },
    { key: 'model', label: 'Modell', width: 150, defaultVisible: false, render: (i) => i.model },
    { key: 'ipAddress', label: 'IP-Adresse', width: 150, defaultVisible: false, render: (i) => i.ipAddress },
  ];
  return (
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
      emptyTitle="Keine Inventareinträge gefunden."
    />
  );
}

export function InventoryEditor({ id }: { id: string }) {
  const { api, session, lookups } = useApp();
  const fmt = useFormat();
  const can = useCan();
  const route = useRoute();
  const mod = route.params.get('module') ?? 'business';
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
  const ro = !can('inventory.write');
  const back = () => navigate(href('inventory', mod));
  if (ed.status === 'loading') return <LoadingState rows={8} />;
  if (ed.status === 'forbidden') return <ForbiddenState what="diesen Inventareintrag" />;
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
        title={ed.isNew ? 'Neuer Inventareintrag' : `${ed.record?.inventoryNumber} ${d.name}`}
        subtitle="Inventar"
        onAdd={ro ? undefined : ed.isNew ? ed.reset : () => navigate(href('inventory/new', mod), { force: true })}
        addLabel="Inventarteil: neu anlegen"
        dirty={ed.dirty}
        onBack={back}
        onCancel={() => (ed.dirty ? (ed.reset(), notify.info('Änderungen verworfen')) : back())}
        onSave={ro ? undefined : async () => {
          const s = await ed.save();
          if (s && ed.isNew) navigate(href(`inventory/${s.id}`, mod), { replace: true });
        }}
        saving={ed.saving}
      />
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
        {ed.record ? <ItemHandoversCard item={ed.record} ro={ro} dirty={ed.dirty} onChanged={ed.reload} /> : null}
      </div>
      <div className="space-y-4 min-w-0">
          <SectionCard title="Zuordnung" icon={MapPin}>
            <div className="space-y-3">
              {lf('Standort', 'inventory.location', 'locationId')}
              <UserField label="Zugewiesen an" value={d.assignedToUserId} onChange={(v) => set({ assignedToUserId: v })} disabled={ro} />
              <ContactField label="Kunde / Unternehmen" value={d.contactId} onChange={(v) => set({ contactId: v })} disabled={ro} testId="inv-contact" />
              <UserField label="Verantwortlicher" value={d.responsibleUserId} onChange={(v) => set({ responsibleUserId: v })} disabled={ro} />
            </div>
          </SectionCard>
          {/* G21: Kaufbeleg, Fotos, Handbücher */}
          <RecordFiles fileIds={d.fileIds ?? []} onChange={(fileIds) => set({ fileIds })} link={ed.record ? `inventory:${ed.record.id}` : undefined} disabled={ro} />
      </div>
      </div>
    </div>
  );
}

function Devices({ registerNew }: { registerNew: RegisterNew }) {
  const { api } = useApp();
  const [edit, setEdit] = useState<InventoryDevice | 'new' | null>(null);
  const [k, setK] = useState(0);
  const columns: ColumnDef<InventoryDevice>[] = [
    { key: 'name', label: 'Gerät', width: 220, primary: true, render: (d) => d.name },
    { key: 'description', label: 'Beschreibung', width: 260, render: (d) => d.description },
    { key: 'components', label: 'Komponenten', width: 140, filter: 'none', sortable: false, render: (d) => d.componentIds.length },
  ];
  return (
    <>
      <ResourceListPage<InventoryDevice> hideHeader backup="devices" listKey="devices" pageKey="inventory" perm="inventory" entity="device" service={api.devices} columns={columns} rowLabel={(d) => d.name} onOpen={(d) => setEdit(d)} onNew={() => setEdit('new')} registerNew={registerNew} reloadKey={k} emptyTitle="Noch keine Geräte zusammengestellt." />
      <DeviceDialog value={edit} onNew={() => setEdit('new')} onClose={() => setEdit(null)} onSaved={() => (setEdit(null), setK((x) => x + 1))} />
    </>
  );
}

function DeviceDialog({ value, onNew, onClose, onSaved }: { value: InventoryDevice | 'new' | null; onNew: () => void; onClose: () => void; onSaved: () => void }) {
  const { api } = useApp();
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [d, setD] = useState<InventoryDeviceInput>({ name: '', description: '', componentIds: [] });
  const [err, setErr] = useState('');
  const base = useDraftBaseline(d);
  const load = (v: InventoryDevice | 'new') => {
    setErr('');
    const next: InventoryDeviceInput = v === 'new' ? { name: '', description: '', componentIds: [] } : { name: v.name, description: v.description, componentIds: v.componentIds };
    setD(next);
    base.mark(next);
  };
  useEffect(() => {
    if (!value) return;
    api.inventory.list({ page: 1, pageSize: 1000 }).then((r) => setItems(r.items), () => undefined);
    load(value);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, api]);
  const ownId = value && value !== 'new' ? value.id : null;
  return (
    <Dialog
      open={!!value}
      onClose={onClose}
      title={value === 'new' ? 'Gerät zusammenstellen' : 'Gerät bearbeiten'}
      onAdd={() => (value === 'new' ? load('new') : onNew())}
      addLabel="Gerät: neu zusammenstellen"
      dirty={base.dirty}
      size="lg"
      testId="device-dialog"
      footer={
        <>
          <Button onPress={onClose}>Abbrechen</Button>
          <Button
            variant="primary"
            data-testid="device-save"
            onPress={async () => {
              try {
                await api.devices.save({ id: ownId ?? undefined, expectedVersion: value !== 'new' ? value?.version : undefined, data: d });
                notify.success('Gerät gespeichert');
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
        <TextField label="Name" required value={d.name} onChange={(v) => setD({ ...d, name: v })} data-testid="device-name" />
        <TextField label="Beschreibung" value={d.description} onChange={(v) => setD({ ...d, description: v })} />
      </FormGrid>
      <h3 className="font-semibold mt-4 mb-2">Komponenten</h3>
      <ul className="space-y-1 max-h-72 overflow-auto">
        {items.map((i) => {
          const elsewhere = i.deviceId && i.deviceId !== ownId;
          return (
            <li key={i.id}>
              <Checkbox
                label={`${i.inventoryNumber} · ${i.name}${elsewhere ? ' (bereits in anderem Gerät)' : ''}`}
                checked={d.componentIds.includes(i.id)}
                isDisabled={!!elsewhere}
                onChange={(v) => setD({ ...d, componentIds: v ? [...d.componentIds, i.id] : d.componentIds.filter((x) => x !== i.id) })}
              />
            </li>
          );
        })}
      </ul>
      {err ? <p role="alert" className="mt-3 text-sm text-[var(--danger)]">{err}</p> : null}
    </Dialog>
  );
}

function Handovers({ registerNew }: { registerNew: RegisterNew }) {
  const { api } = useApp();
  const fmt = useFormat();
  const userName = useUserName();
  const contacts = useContactOptions();
  const [edit, setEdit] = useState<InventoryHandover | 'new' | null>(null);
  const [pdf, setPdf] = useState<InventoryHandover | null>(null);
  const [k, setK] = useState(0);
  const columns: ColumnDef<InventoryHandover>[] = [
    { key: 'kind', label: 'Art', width: 120, primary: true, render: (h) => (h.kind === 'issue' ? 'Ausgabe' : 'Rückgabe') },
    { key: 'contact', label: 'Kontakt', width: 180, filter: 'none', render: (h) => contacts.find((c) => c.value === h.contactId)?.label ?? '' },
    { key: 'plannedDate', label: 'Geplant', width: 130, filter: 'none', render: (h) => fmt.date(h.plannedDate) },
    { key: 'actualDate', label: 'Tatsächlich', width: 130, filter: 'none', render: (h) => fmt.date(h.actualDate) },
    { key: 'performer', label: 'Ausgeführt von', width: 160, filter: 'none', render: (h) => userName(h.performedByUserId) },
    { key: 'items', label: 'Teile', width: 90, filter: 'none', sortable: false, render: (h) => h.itemIds.length },
    { key: 'accessories', label: 'Zubehör', width: 200, render: (h) => h.accessories },
  ];
  return (
    <>
      <ResourceListPage<InventoryHandover>
        backup="handovers"
        listKey="handovers"
        hideHeader
        pageKey="inventory"
        perm="inventory"
        entity="handover"
        service={api.handovers}
        columns={columns}
        rowLabel={(h) => `${h.kind === 'issue' ? 'Ausgabe' : 'Rückgabe'} ${h.actualDate ?? h.plannedDate ?? ''}`}
        onOpen={(h) => setEdit(h)}
        onNew={() => setEdit('new')}
        registerNew={registerNew}
        reloadKey={k}
        extraRowActions={(h) => [{ key: 'pdf', label: 'Übergabeprotokoll (PDF)', icon: FileText, onAction: () => setPdf(h) }]}
      />
      <HandoverDialog value={edit} onClose={() => setEdit(null)} onSaved={() => (setEdit(null), setK((x) => x + 1))} onPdf={(h) => setPdf(h)} />
      <HandoverPdf handover={pdf} onClose={() => setPdf(null)} />
    </>
  );
}

function HandoverDialog({ value, preset, onClose, onSaved, onPdf }: { value: InventoryHandover | 'new' | null; preset?: Partial<InventoryHandoverInput>; onClose: () => void; onSaved: () => void; onPdf: (h: InventoryHandover) => void }) {
  const { api, session } = useApp();
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [devices, setDevices] = useState<InventoryDevice[]>([]);
  const empty = (): InventoryHandoverInput => ({ kind: 'issue', deviceId: null, itemIds: [], contactId: null, plannedDate: todayIso(), actualDate: null, performedByUserId: session.user.id, accessories: '', note: '', ...preset });
  const [d, setD] = useState<InventoryHandoverInput>(empty);
  const [err, setErr] = useState('');
  useEffect(() => {
    if (!value) return;
    setErr('');
    api.inventory.list({ page: 1, pageSize: 1000 }).then((r) => setItems(r.items), () => undefined);
    api.devices.list({ page: 1, pageSize: 1000 }).then((r) => setDevices(r.items), () => undefined);
    if (value === 'new') setD(empty());
    else {
      const { kind, deviceId, itemIds, contactId, plannedDate, actualDate, performedByUserId, accessories, note } = value;
      setD({ kind, deviceId, itemIds, contactId, plannedDate, actualDate, performedByUserId, accessories, note });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, api]);
  return (
    <Dialog
      open={!!value}
      onClose={onClose}
      title={d.kind === 'issue' ? 'Ausgabe erfassen' : 'Rückgabe erfassen'}
      size="lg"
      testId="handover-dialog"
      footer={
        <>
          {value && value !== 'new' ? (
            <Button icon={Printer} onPress={() => onPdf(value)}>
              Protokoll
            </Button>
          ) : null}
          <Button onPress={onClose}>Abbrechen</Button>
          <Button
            variant="primary"
            data-testid="handover-save"
            onPress={async () => {
              try {
                const saved = await api.handovers.save({ id: value !== 'new' ? value?.id : undefined, expectedVersion: value !== 'new' ? value?.version : undefined, data: d });
                notify.success(d.kind === 'issue' ? 'Ausgabe gespeichert' : 'Rückgabe gespeichert');
                onSaved();
                onPdf(saved);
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
      <RadioGroup
        label="Art"
        value={d.kind}
        onChange={(v) => setD({ ...d, kind: v })}
        options={[
          { value: 'issue', label: 'Ausgabe' },
          { value: 'return', label: 'Rückgabe' },
        ]}
      />
      <FormGrid cols={2} className="mt-3">
        <SelectField searchable
          label="Gerät"
          value={d.deviceId}
          onChange={(v) => setD({ ...d, deviceId: v, itemIds: v ? devices.find((x) => x.id === v)?.componentIds ?? [] : d.itemIds })}
          options={devices.map((x) => ({ value: x.id, label: x.name }))}
          data-testid="handover-device"
        />
        <ContactField label="Kontakt / Empfänger" value={d.contactId} onChange={(v) => setD({ ...d, contactId: v })} />
        <DateField label="Geplanter Termin" value={d.plannedDate ?? ''} onChange={(v) => setD({ ...d, plannedDate: v || null })} />
        <DateField label="Tatsächlicher Termin" value={d.actualDate ?? ''} onChange={(v) => setD({ ...d, actualDate: v || null })} />
        <UserField label="Ausführende Person" value={d.performedByUserId} onChange={(v) => setD({ ...d, performedByUserId: v })} />
        <TextField label="Zubehör" value={d.accessories} onChange={(v) => setD({ ...d, accessories: v })} />
      </FormGrid>
      <h3 className="font-semibold mt-4 mb-2">Komponenten</h3>
      <ul className="space-y-1 max-h-56 overflow-auto">
        {items.map((i) => (
          <li key={i.id}>
            <Checkbox label={`${i.inventoryNumber} · ${i.name} (${PART_STATUS[i.partStatus].label})`} checked={d.itemIds.includes(i.id)} onChange={(v) => setD({ ...d, itemIds: v ? [...d.itemIds, i.id] : d.itemIds.filter((x) => x !== i.id) })} />
          </li>
        ))}
      </ul>
      <TextArea label="Bemerkung" className="mt-3" rows={2} value={d.note} onChange={(v) => setD({ ...d, note: v })} />
      <p className="mt-2 text-xs text-[var(--muted)]">Mit dem tatsächlichen Termin wird der Status der Komponenten gesetzt (Ausgabe → verliehen, Rückgabe → Lager). Regel vorläufig, siehe offene Punkte.</p>
      {err ? <p role="alert" className="mt-3 text-sm text-[var(--danger)]">{err}</p> : null}
    </Dialog>
  );
}

/**
 * G21: Ausgaben und Rückgaben eines Teils im Editor – an wen, seit wann, Rückgabe – mit „Ausgeben“ bzw.
 * „Zurücknehmen“ (verliehene Teile). Der Status folgt der Übergabe mit tatsächlichem Termin (O6).
 */
function ItemHandoversCard({ item, ro, dirty, onChanged }: { item: InventoryItem; ro: boolean; dirty: boolean; onChanged: () => void }) {
  const { api } = useApp();
  const fmt = useFormat();
  const contacts = useContactOptions();
  const [rows, setRows] = useState<InventoryHandover[] | null>(null);
  const [edit, setEdit] = useState<InventoryHandover | 'new' | null>(null);
  const [pdf, setPdf] = useState<InventoryHandover | null>(null);
  const [k, setK] = useState(0);
  useEffect(() => {
    api.handovers.list({ page: 1, pageSize: 1000 }).then(
      (r) => setRows(r.items.filter((h) => h.itemIds.includes(item.id)).sort((a, b) => (b.actualDate ?? b.plannedDate ?? '').localeCompare(a.actualDate ?? a.plannedDate ?? ''))),
      () => setRows([]),
    );
  }, [api, item.id, k]);
  const lent = item.partStatus === 'lent';
  const name = (id: string | null) => contacts.find((c) => c.value === id)?.label ?? '–';
  return (
    <SectionCard
      title="Ausgaben & Rückgaben"
      icon={ArrowLeftRight}
      actions={
        ro ? null : (
          <Button size="sm" icon={lent ? Undo2 : ArrowLeftRight} onPress={() => (dirty ? notify.info('Bitte zuerst speichern', 'Ungespeicherte Änderungen würden sonst mit dem neuen Status kollidieren.') : setEdit('new'))} data-testid="inv-handover">
            {lent ? 'Zurücknehmen' : 'Ausgeben'}
          </Button>
        )
      }
    >
      {!rows ? (
        <p className="text-sm text-[var(--muted)]">Wird geladen …</p>
      ) : !rows.length ? (
        <p className="text-sm text-[var(--muted)]">Noch keine Ausgaben oder Rückgaben.</p>
      ) : (
        <ul className="divide-y divide-[var(--separator)] -mx-1" data-testid="inv-handovers">
          {rows.map((h) => (
            <li key={h.id} className="flex items-center gap-3 px-1 py-2 text-sm" data-testid="inv-handover-row">
              <StatusChip tone={h.kind === 'issue' ? 'accent' : 'neutral'}>{h.kind === 'issue' ? 'Ausgabe' : 'Rückgabe'}</StatusChip>
              <button type="button" className="flex-1 min-w-0 truncate text-left hover:underline" onClick={() => setEdit(h)}>
                {h.kind === 'issue' ? 'an' : 'von'} {name(h.contactId)}
              </button>
              <span className="text-[var(--muted)] whitespace-nowrap">{h.actualDate ? fmt.date(h.actualDate) : `geplant ${fmt.date(h.plannedDate)}`}</span>
            </li>
          ))}
        </ul>
      )}
      <HandoverDialog
        value={edit}
        preset={{ kind: lent ? 'return' : 'issue', itemIds: [item.id], contactId: lent ? item.contactId : null, actualDate: todayIso() }}
        onClose={() => setEdit(null)}
        onSaved={() => (setEdit(null), setK((x) => x + 1), onChanged())}
        onPdf={(h) => setPdf(h)}
      />
      <HandoverPdf handover={pdf} onClose={() => setPdf(null)} />
    </SectionCard>
  );
}

/** R12: PDF-Übergabeprotokoll (druckbare Vorschau; serverseitige PDF-Erzeugung folgt in Phase 4). */
function HandoverPdf({ handover: h, onClose }: { handover: InventoryHandover | null; onClose: () => void }) {
  const { api } = useApp();
  const fmt = useFormat();
  const userName = useUserName();
  const lookupLabel = useLookupLabel();
  const contacts = useContactOptions();
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [devices, setDevices] = useState<InventoryDevice[]>([]);
  useEffect(() => {
    if (!h) return;
    api.inventory.list({ page: 1, pageSize: 1000 }).then((r) => setItems(r.items.filter((i) => h.itemIds.includes(i.id))), () => undefined);
    api.devices.list({ page: 1, pageSize: 1000 }).then((r) => setDevices(r.items), () => undefined);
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
            <div className="text-[18px] font-bold">Übergabeprotokoll</div>
            <div>{h.kind === 'issue' ? 'Ausgabe' : 'Rückgabe'}</div>
          </div>
        </header>
        <section className="mt-8 grid grid-cols-2 gap-4">
          <div>
            <div className="font-bold">{h.kind === 'issue' ? 'Empfänger' : 'Rückgabe durch'}</div>
            {recipient ? <div>{contactListName(recipient)}</div> : <div>–</div>}
          </div>
          <div>
            <div>Geplanter Termin: {fmt.date(h.plannedDate)}</div>
            <div>Tatsächlicher Termin: {fmt.date(h.actualDate)}</div>
            <div>Ausgeführt von: {userName(h.performedByUserId)}</div>
          </div>
        </section>
        {device ? <p className="mt-4">Gerät: <strong>{device.name}</strong></p> : null}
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

