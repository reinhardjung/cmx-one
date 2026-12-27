import { lightPreview, SET_STATE_TEXT, type InventoryDevice, type InventoryDeviceInput, type InventoryItem } from '@cmx/contracts';
import {
  ArrowLeftRight,
  Button,
  IconButton,
  Layers,
  Package,
  QrCode,
  Checkbox,
  EditorHeader,
  ErrorState,
  ForbiddenState,
  FormGrid,
  LoadingState,
  notify,
  PageHeader,
  Printer,
  SectionCard,
  StatusChip,
  TextField,
  type ColumnDef,
  type Tone,
  exactOptions,
} from '@cmx/core';
import { useEffect, useState } from 'react';
import { useApp, useCan } from '../../app/context';
import { OverviewLockButton } from '../../app/dashboard-config';
import { href, navigate, useRoute } from '../../app/router';
import { listAll } from '../projects/boards';
import { ResourceListPage } from '../shared/ResourceListPage';
import { useEditor } from '../shared/useEditor';
import { EditorActions } from '../shared/EditorActions';
import { EditorAside } from '../shared/EditorAside';
import { LabelSheet, QrSvg, labelUrl, type InventoryLabel } from './InventoryLabels';
import { PART_STATUS, useRegisterNew, setLabel, useHolder, handoverHref } from './inventoryCommon';
import { NotesCard } from '../shared/NotesCard';
import { LightTextField } from '../shared/RichTextField';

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
    { key: 'state', label: 'Status', width: 140, filter: 'suggest', filterOptions: exactOptions(SET_STATE_TEXT), sortable: false, render: (d) => { const s = setState(parts(d)); return <StatusChip tone={s.tone}>{s.label}</StatusChip>; } },
    { key: 'holder', label: 'Bei', width: 200, filter: 'none', sortable: false, render: (d) => [...new Set(parts(d).map(holder).filter(Boolean))].join(', ') },
    { key: 'description', label: 'Beschreibung', width: 260, render: (d) => lightPreview(d.description) },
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
            <LightTextField label="Beschreibung" className="mt-3" rows={3} value={d.description} onChange={(v) => ed.update({ description: v })} disabled={ro} />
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
          <NotesCard notes={d.notes} onChange={(notes) => ed.update({ notes })} pending={ed.pending} setPending={ed.setPending} disabled={ro} errors={ed.fieldErrors} origin={`Set „${d.name}“`} />
        </div>
        <EditorAside className="min-w-0">{ed.record ? <SetLabelCard set={ed.record} /> : null}</EditorAside>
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
