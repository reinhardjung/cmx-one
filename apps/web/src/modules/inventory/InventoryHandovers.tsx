import {
  isLightHtml,
  companyNameWithLegalForm,
  contactListName,
  formatPostalAddress,
  HANDOVER_KIND_TEXT,
  pickBillingAddress,
  type HandoverKind,
  type InventoryDevice,
  type InventoryHandover,
  type InventoryHandoverInput,
  type InventoryItem,
} from '@cmx/contracts';
import {
  DateField,
  ArrowLeftRight,
  Button,
  IconButton,
  MapPin,
  Package,
  Checkbox,
  Dialog,
  EditorHeader,
  ErrorState,
  FileText,
  ForbiddenState,
  FormGrid,
  LoadingState,
  notify,
  PageHeader,
  Printer,
  RadioGroup,
  SectionCard,
  SelectField,
  StatusChip,
  TextField,
  todayIso,
  useFormat,
  type ColumnDef,
} from '@cmx/core';
import { useEffect, useState } from 'react';
import { useApp, useCan, useLookupLabel, useUserName } from '../../app/context';
import { OverviewLockButton } from '../../app/dashboard-config';
import { href, navigate, useRoute } from '../../app/router';
import { listAll } from '../projects/boards';
import { ContactField, useContactOptions, UserField } from '../shared/fields';
import { ResourceListPage } from '../shared/ResourceListPage';
import { useEditor } from '../shared/useEditor';
import { EditorActions } from '../shared/EditorActions';
import { AsideCard, EditorAside } from '../shared/EditorAside';
import { PART_STATUS, KIND_TONE, useRegisterNew, SCAN_BASKET_KEY } from './inventoryCommon';
import { NotesCard } from '../shared/NotesCard';
import { LightText, LightTextField } from '../shared/RichTextField';
import { RecordLabel } from '../shared/RecordLabel';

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
                label={<RecordLabel kind="set" id={d.deviceId}>Set</RecordLabel>}
                aria-label="Set"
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
            <LightTextField label="Bemerkung" className="mt-3" rows={2} value={d.note} onChange={(v) => set({ note: v })} disabled={ro} />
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
          <NotesCard notes={d.notes} onChange={(notes) => set({ notes })} pending={ed.pending} setPending={ed.setPending} disabled={ro} errors={ed.fieldErrors} origin={HANDOVER_KIND_TEXT[d.kind]} contactId={d.contactId} />
        </div>
        <EditorAside className="min-w-0">
          {/* Zuständige Person und Kunde in einer Karte: Platz von „Zuständig“ (Regel 104) */}
          <AsideCard slot="responsible">
            <SectionCard title="Zuordnung" icon={MapPin}>
              <div className="space-y-3">
                <UserField label="Ausführende Person" value={d.performedByUserId} onChange={(v) => set({ performedByUserId: v })} disabled={ro} />
                <ContactField label={d.kind === 'return' ? 'Rückgabe durch (Kunde)' : 'Kunde'} value={d.contactId} onChange={(v) => set({ contactId: v })} disabled={ro} testId="handover-contact" />
                {d.kind === 'issue' ? <UserField label="Mitarbeiter" value={d.userId ?? null} onChange={(v) => set({ userId: v })} disabled={ro} /> : null}
              </div>
            </SectionCard>
          </AsideCard>
          {ed.record ? (
            <SectionCard title="Übergabeprotokoll" icon={FileText} actions={<Button size="sm" icon={Printer} onPress={() => setPdf(ed.record)} data-testid="handover-protocol">Drucken</Button>}>
              <p className="text-sm text-[var(--muted)]">Protokoll als PDF zum Unterschreiben bei der Übergabe.</p>
            </SectionCard>
          ) : null}
        </EditorAside>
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
        {isLightHtml(h.note) ? <div className="mt-1">Bemerkung:<LightText value={h.note} /></div> : h.note ? <p className="mt-1">Bemerkung: {h.note}</p> : null}
        <div className="mt-16 grid grid-cols-2 gap-10">
          <div className="border-t border-black pt-1">Ort, Datum, Unterschrift Übergabe</div>
          <div className="border-t border-black pt-1">Ort, Datum, Unterschrift Empfang</div>
        </div>
      </article>
    </Dialog>
  );
}
