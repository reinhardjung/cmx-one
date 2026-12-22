import { HANDOVER_KIND_TEXT, type InventoryHandover, type InventoryItem, type InventoryItemInput, type InventoryPartStatus } from '@cmx/contracts';
import {
  DateField,
  ArrowLeftRight,
  Button,
  IconButton,
  Receipt,
  Cpu,
  MapPin,
  Package,
  QrCode,
  Undo2,
  EditorHeader,
  ErrorState,
  FileText,
  ForbiddenState,
  FormGrid,
  LoadingState,
  notify,
  NumberField,
  Printer,
  SectionCard,
  SelectField,
  StatusChip,
  TextField,
  useFormat,
} from '@cmx/core';
import { useEffect, useState } from 'react';
import { useApp, useCan, useLookupLabel, useUserName } from '../../app/context';
import { useLoad } from '../../app/hooks';
import { href, navigate, useRoute } from '../../app/router';
import { listAll } from '../projects/boards';
import { ContactField, LookupField, useContactOptions, UserField } from '../shared/fields';
import { RecordFiles } from '../shared/RecordFiles';
import { useEditor } from '../shared/useEditor';
import { EditorActions } from '../shared/EditorActions';
import { AsideCard, EditorAside } from '../shared/EditorAside';
import { LabelSheet, QrSvg, labelUrl } from './InventoryLabels';
import { PART_STATUS, KIND_TONE, itemLabel, warrantyState, handoverHref } from './inventoryCommon';
import { NotesCard } from '../shared/NotesCard';
import { LightTextField } from '../shared/RichTextField';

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
    notes: [],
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
            <LightTextField label="Beschreibung" rows={3} value={d.description} onChange={(v) => set({ description: v })} disabled={ro} />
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
        <NotesCard notes={d.notes} onChange={(notes) => set({ notes })} pending={ed.pending} setPending={ed.setPending} disabled={ro} errors={ed.fieldErrors} origin={`Inventar „${d.name}“`} contactId={d.contactId} />
      </div>
      <EditorAside className="min-w-0">
          {/* Zuständige Person und Kunde in einer Karte: Platz von „Zuständig“ (Regel 104) */}
          <AsideCard slot="responsible">
            <SectionCard title="Zuordnung" icon={MapPin}>
              <div className="space-y-3">
                {lf('Standort', 'inventory.location', 'locationId')}
                <UserField label="Zugewiesen an" value={d.assignedToUserId} onChange={(v) => set({ assignedToUserId: v })} disabled={ro} />
                <UserField label="Verantwortlicher" value={d.responsibleUserId} onChange={(v) => set({ responsibleUserId: v })} disabled={ro} />
                <ContactField label="Kunde / Unternehmen" value={d.contactId} onChange={(v) => set({ contactId: v })} disabled={ro} testId="inv-contact" />
                {ed.record?.deviceId ? <ItemSetLink deviceId={ed.record.deviceId} /> : null}
              </div>
            </SectionCard>
          </AsideCard>
          {/* G21: Kaufbeleg, Fotos, Handbücher */}
          {ed.record ? <ItemLabelCard item={ed.record} /> : null}
          <RecordFiles fileIds={d.fileIds ?? []} onChange={(fileIds) => set({ fileIds })} link={ed.record ? `inventory:${ed.record.id}` : undefined} disabled={ro} />
      </EditorAside>
      </div>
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
