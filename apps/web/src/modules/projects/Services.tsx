import { ApiError, billsServices, formatWorkMinutes, lightPreview, remainingServices, servicePositions, type Article, type OpenService, type ReceiptInput, type ReceiptPosition, type ServicePick, type TimeTarget, type WorkItem, type WorkItemInput } from '@cmx/contracts';
import {
  Button,
  Checkbox,
  ConfirmDialog,
  DateField,
  Dialog,
  formatMoney,
  FormGrid,
  IconButton,
  newId,
  notify,
  NumberField,
  Package,
  Receipt as ReceiptIcon,
  SearchSelect,
  SectionCard,
  StatusChip,
  TextField,
  todayIso,
  Trash2,
  useFormat,
  type PendingValue,
} from '@cmx/core';
import { useMemo, useState } from 'react';
import { useApp, useCan, useUserName } from '../../app/context';
import { errorMessage, useLoad } from '../../app/hooks';
import { href, navigate } from '../../app/router';
import { LookupField, LookupLabel } from '../shared/fields';
import { LightTextField } from '../shared/RichTextField';
import { listAll } from './boards';

/**
 * Leistungen abrechnen (Reiny 22.12.2026, Regel 109): Artikel an Aufgabe, Ticket und Projekt erfassen, „Abrechnen“ in
 * deren Kopfzeile und „Leistungen“ unter Positionen im Beleg.
 */
const quantityText = (n: number) => String(n).replace('.', ',');
const itemAmount = (x: Pick<WorkItem, 'quantity' | 'unitPrice'>) => (x.unitPrice === null ? null : Math.round(x.quantity * x.unitPrice * 100) / 100);

/* ======================================================================= Karte „Artikel“ */

export function WorkItemsCard({ target, canWrite }: { target: TimeTarget; canWrite: boolean }) {
  const { api } = useApp();
  const fmt = useFormat();
  const [k, setK] = useState(0);
  const [all, setAll] = useState(false);
  const [edit, setEdit] = useState<WorkItem | 'new' | null>(null);
  const key = JSON.stringify(target);
  const filter: Record<string, string> = 'projectId' in target ? { effectiveProjectId: target.projectId } : { ...target };
  const { value } = useLoad(() => listAll<WorkItem>(api.workItems, filter), [api, key, k]);
  const items = useMemo(() => [...(value ?? [])].sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt)), [value]);
  const open = items.filter((x) => !x.receiptId);
  return (
    <SectionCard title="Artikel" icon={Package} onAdd={canWrite ? () => setEdit('new') : undefined} addLabel="Artikel erfassen">
      {!value ? null : items.length === 0 ? (
        <p className="text-sm text-[var(--muted)]">Noch keine Artikel erfasst.</p>
      ) : (
        <ul className="divide-y divide-[var(--separator)] -my-1" data-testid="work-items">
          {items.slice(0, all ? undefined : 6).map((x) => (
            <li key={x.id} data-testid="work-item">
              <button type="button" className="w-full text-left py-1.5 flex items-start gap-2 text-sm hover:text-[var(--accent)]" onClick={() => setEdit(x)}>
                <span className="tabular-nums text-[var(--muted)] w-20 shrink-0">{fmt.date(x.date)}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{x.title}</span>
                  <span className="block text-xs text-[var(--muted)] truncate">
                    Menge {quantityText(x.quantity)}
                    {'projectId' in target && x.targetTitle && (x.taskId || x.ticketId) ? ` · ${x.targetTitle}` : ''}
                  </span>
                </span>
                <span className="flex flex-col items-end gap-1 shrink-0">
                  <span className="tabular-nums font-medium">{itemAmount(x) === null ? '–' : formatMoney(itemAmount(x))}</span>
                  {x.receiptId ? <StatusChip tone="success">verrechnet</StatusChip> : x.unitPrice === null ? <StatusChip tone="warning">Preis fehlt</StatusChip> : <StatusChip tone="accent">offen</StatusChip>}
                </span>
              </button>
            </li>
          ))}
          {items.length > 6 && !all ? (
            <li className="pt-1.5 text-sm">
              <button type="button" className="text-[var(--accent)] hover:underline" onClick={() => setAll(true)}>
                Alle {items.length} Artikel anzeigen
              </button>
            </li>
          ) : null}
        </ul>
      )}
      {open.length ? (
        <p className="mt-3 pt-2 border-t border-[var(--separator)] text-sm font-semibold" data-testid="work-items-open">
          Offen {formatMoney(open.reduce((s, x) => s + (itemAmount(x) ?? 0), 0))}
        </p>
      ) : null}
      {edit ? <WorkItemDialog item={edit === 'new' ? null : edit} target={target} canWrite={canWrite} onClose={() => setEdit(null)} onSaved={() => (setEdit(null), setK((x) => x + 1))} /> : null}
    </SectionCard>
  );
}

function WorkItemDialog({ item, target, canWrite, onClose, onSaved }: { item: WorkItem | null; target: TimeTarget; canWrite: boolean; onClose: () => void; onSaved: () => void }) {
  const { api } = useApp();
  const can = useCan();
  const [d, setD] = useState<WorkItemInput>(() =>
    item
      ? { date: item.date, articleId: item.articleId, variantId: item.variantId, title: item.title, quantity: item.quantity, unitId: item.unitId, unitPrice: item.unitPrice, note: item.note, taskId: item.taskId, ticketId: item.ticketId, projectId: item.projectId }
      : { date: todayIso(), articleId: null, variantId: null, title: '', quantity: 1, unitId: null, unitPrice: null, note: '', taskId: null, ticketId: null, projectId: null, ...target },
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, setPending] = useState<PendingValue[]>([]);
  const [saving, setSaving] = useState(false);
  const [askDelete, setAskDelete] = useState(false);
  const { value: articles } = useLoad(() => (can('articles.read') ? listAll<Article>(api.articles, {}) : Promise.resolve([])), [api]);
  const ro = !canWrite || !!item?.receiptId || !can('tasks.write');
  const set = (p: Partial<WorkItemInput>) => setD((x) => ({ ...x, ...p }));
  // Artikelnummern wie bei den Belegpositionen
  const options = (articles ?? []).flatMap((a) => a.variants.filter((v) => v.number.trim()).map((v) => ({ value: v.id, label: [v.number, a.title, v.name].filter(Boolean).join(' · ') })));
  const pick = (vid: string | null) => {
    const a = (articles ?? []).find((x) => x.variants.some((v) => v.id === vid));
    const v = a?.variants.find((x) => x.id === vid);
    set(a && v ? { articleId: a.id, variantId: v.id, title: a.title, unitPrice: v.salesPrice ?? d.unitPrice, unitId: v.unitId ?? d.unitId, note: v.receiptDescription || d.note } : { articleId: null, variantId: null });
  };
  const save = async () => {
    setSaving(true);
    try {
      await api.workItems.save({ id: item?.id, expectedVersion: item?.version, data: d, pendingLookups: pending });
      notify.success('Artikel gespeichert');
      onSaved();
    } catch (e) {
      if (e instanceof ApiError && e.fieldErrors.length) setErrors(Object.fromEntries(e.fieldErrors.map((f) => [f.field, f.message])));
      notify.error('Nicht gespeichert', errorMessage(e));
    } finally {
      setSaving(false);
    }
  };
  const remove = async () => {
    try {
      await api.workItems.remove(item!.id, item!.version);
      notify.success('Artikel in den Papierkorb verschoben');
      onSaved();
    } catch (e) {
      notify.error('Nicht gelöscht', errorMessage(e));
    }
  };
  return (
    <Dialog
      open
      onClose={onClose}
      title={item ? 'Artikel' : 'Artikel erfassen'}
      testId="work-item-dialog"
      description={item?.receiptId ? 'Bereits verrechnet – nicht mehr änderbar.' : undefined}
      footer={
        <div className="flex w-full items-center gap-2">
          {item && !ro ? <Button variant="ghost" icon={Trash2} onPress={() => setAskDelete(true)} data-testid="work-item-delete">Löschen</Button> : null}
          <span className="flex-1" />
          <Button onPress={onClose}>{ro ? 'Schliessen' : 'Abbrechen'}</Button>
          {!ro ? (
            <Button variant="primary" onPress={save} isPending={saving} data-testid="work-item-save">
              Speichern
            </Button>
          ) : null}
        </div>
      }
    >
      <FormGrid cols={2}>
        <DateField label="Datum" required value={d.date} onChange={(v) => set({ date: v || todayIso() })} error={errors.date} disabled={ro} data-testid="work-item-date" />
        <SearchSelect label="Artikelnummer" value={d.variantId} onChange={pick} options={options} displayLabel={(l) => l.split(' · ')[0] ?? l} error={errors.variantId ?? errors.articleId} isDisabled={ro} data-testid="work-item-article" />
        <TextField label="Bezeichnung" required className="sm:col-span-2" value={d.title} onChange={(v) => set({ title: v })} error={errors.title} disabled={ro} data-testid="work-item-title" />
        <NumberField label="Menge" required value={d.quantity} onChange={(v) => set({ quantity: v ?? 0 })} error={errors.quantity} disabled={ro} data-testid="work-item-quantity" />
        <LookupField label={<LookupLabel type="article.unit">Einheit</LookupLabel>} type="article.unit" value={d.unitId} onChange={(v) => set({ unitId: (v as string | null) ?? null })} pending={pending} setPending={setPending} error={errors.unitId} disabled={ro} quiet testId="work-item-unit" />
        <NumberField label="Einzelpreis" value={d.unitPrice} onChange={(v) => set({ unitPrice: v })} error={errors.unitPrice} hint={d.unitPrice === null ? 'Für die Übernahme in einen Beleg nötig.' : `Betrag ${formatMoney(itemAmount(d))}`} disabled={ro} data-testid="work-item-price" />
        <LightTextField label="Zusätzliche Notiz" className="sm:col-span-2" rows={2} hint="Steht auf der Rechnung." value={d.note} onChange={(v) => set({ note: v })} error={errors.note} disabled={ro} data-testid="work-item-note" />
      </FormGrid>
      {errors.target ? <p className="mt-2 text-sm text-[var(--danger)]">{errors.target}</p> : null}
      <ConfirmDialog open={askDelete} title="Artikel löschen?" message="Der Eintrag wird in den Papierkorb verschoben." confirmLabel="Löschen" danger onConfirm={() => (setAskDelete(false), void remove())} onClose={() => setAskDelete(false)} />
    </Dialog>
  );
}

/* ======================================================================= Auswahlliste (Abrechnen und Beleg) */

const TARGET_TEXT = { project: 'Projekt', task: 'Aufgabe', ticket: 'Ticket' } as const;
const KIND_MISSING = { time: 'Satz fehlt', item: 'Preis fehlt', fixed: 'Festpreis fehlt' } as const;
/** gewählte Leistungen; Betrag nur beim Festpreis änderbar */
type Picks = Record<string, number | null>;
const picksOf = (services: OpenService[], picks: Picks): ServicePick[] => services.filter((s) => s.key in picks).map((s) => ({ key: s.key, amount: s.kind === 'fixed' ? picks[s.key]! : null }));
const pickSum = (services: OpenService[], picks: Picks) => services.filter((s) => s.key in picks).reduce((sum, s) => sum + ((s.kind === 'fixed' ? picks[s.key] : s.amount) ?? 0), 0);
const fixedValid = (services: OpenService[], picks: Picks) => services.every((s) => s.kind !== 'fixed' || !(s.key in picks) || ((picks[s.key] ?? 0) > 0 && picks[s.key]! <= s.amount! + 0.004));
const preset = (services: OpenService[]): Picks => Object.fromEntries(services.filter((s) => s.amount !== null).map((s) => [s.key, s.amount]));

function ServiceList({ services, picks, setPicks }: { services: OpenService[]; picks: Picks; setPicks: (p: Picks) => void }) {
  const fmt = useFormat();
  const userName = useUserName();
  const priced = services.filter((s) => s.amount !== null);
  const count = priced.filter((s) => s.key in picks).length;
  const toggle = (s: OpenService, on: boolean) => {
    const { [s.key]: _old, ...rest } = picks;
    setPicks(on ? { ...rest, [s.key]: s.amount } : rest);
  };
  return (
    <div data-testid="service-list">
      <div className="py-1.5 border-b border-[var(--separator)]">
        <Checkbox label="Alle" checked={!!priced.length && count === priced.length} isIndeterminate={!!count && count < priced.length} isDisabled={!priced.length} onChange={(v) => setPicks(v ? { ...preset(services), ...picks } : {})} />
      </div>
      {services.map((s, i) => {
        const text = lightPreview(s.position.title) || s.target.title;
        const heading = s.projectName || 'Ohne Projekt';
        return (
          <div key={s.key}>
            {i === 0 || (services[i - 1]!.projectId ?? '') !== (s.projectId ?? '') ? <p className="pt-3 pb-1 text-sm font-semibold">{heading}</p> : null}
            <div className="py-1.5 flex items-start gap-3 text-sm border-b border-[var(--separator)]" data-testid="service-row">
              <Checkbox label={`${s.date ? `${fmt.date(s.date)} ` : ''}${text}`} hideLabel checked={s.key in picks} isDisabled={s.amount === null} onChange={(v) => toggle(s, v)} />
              <span className="min-w-0 flex-1">
                <span className="block truncate">{s.kind === 'fixed' ? 'Festpreis' : text}</span>
                <span className="block text-xs text-[var(--muted)] truncate">
                  {s.kind === 'fixed'
                    ? s.fixed
                      ? `Vereinbart ${formatMoney(s.fixed.price)} · verrechnet ${formatMoney(s.fixed.billed)}`
                      : 'Im Projekt eintragen'
                    : [s.date ? fmt.date(s.date) : '', s.kind === 'time' ? userName(s.userId) : 'Artikel', `${TARGET_TEXT[s.target.kind]}${s.target.kind === 'project' ? '' : ` ${s.target.title}`}`, s.extra ? 'zusätzlich zum Festpreis' : ''].filter(Boolean).join(' · ')}
                </span>
              </span>
              {s.kind === 'fixed' && s.key in picks ? (
                <span className="w-36 shrink-0">
                  <NumberField label="Betrag" value={picks[s.key] ?? null} onChange={(v) => setPicks({ ...picks, [s.key]: v })} error={fixedValid([s], picks) ? undefined : `Offen sind ${formatMoney(s.amount)}`} data-testid="service-fixed-amount" />
                </span>
              ) : (
                <span className="text-right tabular-nums whitespace-nowrap">
                  {s.amount === null ? <StatusChip tone="warning">{KIND_MISSING[s.kind]}</StatusChip> : formatMoney(s.amount)}
                  {s.kind === 'fixed' ? null : <span className="block text-xs text-[var(--muted)]">{s.minutes !== null ? formatWorkMinutes(s.minutes) : `Menge ${quantityText(s.position.quantity ?? 0)}`}</span>}
                </span>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

const Hint = ({ children, tone = 'muted' }: { children: React.ReactNode; tone?: 'muted' | 'warning' }) => <p className={`mb-3 text-sm ${tone === 'warning' ? 'text-[var(--warning)]' : 'text-[var(--muted)]'}`}>{children}</p>;

function PickFooter({ count, sum, label, disabled, saving, onClose, onRun, testId }: { count: number; sum: number; label: string; disabled: boolean; saving?: boolean; onClose: () => void; onRun: () => void; testId: string }) {
  return (
    <div className="flex w-full items-center gap-2">
      <span className="text-sm text-[var(--muted)]" data-testid="service-sum">{count ? `${count} gewählt · ${formatMoney(sum)} ohne MWST` : ''}</span>
      <span className="flex-1" />
      <Button onPress={onClose}>Abbrechen</Button>
      <Button variant="primary" onPress={onRun} isDisabled={disabled} isPending={saving} data-testid={testId}>
        {label}
      </Button>
    </div>
  );
}

/* ======================================================================= „Abrechnen“ in Ticket, Aufgabe, Projekt */

/** Symbol in der Kopfzeile (Regel 69); nur mit dem Recht, Belege zu schreiben. */
export function BillServicesAction({ target, dirty }: { target: TimeTarget | null; dirty: boolean }) {
  const can = useCan();
  const [open, setOpen] = useState(false);
  if (!can('receipts.write')) return null;
  return (
    <>
      <IconButton icon={ReceiptIcon} label="Abrechnen" isDisabled={!target || dirty} onPress={() => setOpen(true)} data-testid="bill-services" />
      {open && target ? <BillServicesDialog target={target} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function BillServicesDialog({ target, onClose }: { target: TimeTarget; onClose: () => void }) {
  const { api } = useApp();
  const [changed, setChanged] = useState<Picks | null>(null);
  const [saving, setSaving] = useState(false);
  const { value, error } = useLoad(() => api.services.open(target), [api, JSON.stringify(target)]);
  const services = value?.services ?? [];
  // Vorgabe: alles Offene mit Preis; Artikel neben einem Festpreis nur auf Wunsch
  const picks = changed ?? preset(services.filter((s) => !s.extra));
  const count = Object.keys(picks).length;
  const run = async () => {
    setSaving(true);
    try {
      const r = await api.services.invoice(target, picksOf(services, picks));
      notify.success(`Rechnung ${r.number} mit ${r.positions.length} Position${r.positions.length === 1 ? '' : 'en'} erstellt`);
      navigate(href(`receipts/${r.id}`, 'business'));
    } catch (e) {
      notify.error('Nicht abgerechnet', errorMessage(e));
      setSaving(false);
    }
  };
  return (
    <Dialog
      open
      size="lg"
      onClose={onClose}
      title="Abrechnen"
      description="Offene Leistungen werden zu Positionen eines neuen Rechnungsentwurfs."
      testId="bill-services-dialog"
      footer={<PickFooter count={count} sum={pickSum(services, picks)} label="Rechnung erstellen" disabled={!count || !value?.contactId || !fixedValid(services, picks)} saving={saving} onClose={onClose} onRun={run} testId="bill-services-run" />}
    >
      {error ? <Hint tone="warning">{error}</Hint> : !value ? <Hint>Wird geladen …</Hint> : null}
      {value && !value.contactId && services.length ? <Hint tone="warning">{'taskId' in target ? 'Es ist kein Kunde hinterlegt. Die Aufgabe braucht ein Projekt mit Kontakt.' : `Es ist kein Kunde hinterlegt. Bitte zuerst im ${'ticketId' in target ? 'Ticket' : 'Projekt'} den Kontakt wählen.`}</Hint> : null}
      {value?.coveredMinutes ? <Hint>{formatWorkMinutes(value.coveredMinutes)} Arbeitszeit gehören zum Festpreis des Projekts und dienen nur zur Kontrolle.</Hint> : null}
      {value && !services.length ? <Hint>Keine offenen Leistungen.</Hint> : null}
      {services.length ? <ServiceList services={services} picks={picks} setPicks={setChanged} /> : null}
    </Dialog>
  );
}

/* ======================================================================= „Leistungen“ im Beleg */

export function ServicesDialog({ receipt, receiptId, onClose, onAdd }: { receipt: ReceiptInput; receiptId: string | null; onClose: () => void; onAdd: (positions: ReceiptPosition[]) => void }) {
  const { api } = useApp();
  const [withoutContact, setWithoutContact] = useState(false);
  const [picks, setPicks] = useState<Picks>({});
  const { contactId } = receipt;
  const { value, error } = useLoad(() => (contactId ? api.services.open({ contactId, receiptId, withoutContact }) : Promise.resolve(null)), [api, contactId, receiptId, withoutContact]);
  const services = useMemo(() => remainingServices(value?.services ?? [], receipt.positions), [value, receipt.positions]);
  const chosen = picksOf(services, picks);
  return (
    <Dialog
      open
      size="lg"
      onClose={onClose}
      title="Leistungen"
      description="Offene Arbeitszeit, Artikel und Festpreise des Kunden als Positionen übernehmen."
      testId="services-dialog"
      footer={<PickFooter count={chosen.length} sum={pickSum(services, picks)} label="Übernehmen" disabled={!chosen.length || !fixedValid(services, picks)} onClose={onClose} onRun={() => onAdd(servicePositions(services, chosen, newId))} testId="services-run" />}
    >
      {!contactId ? (
        <Hint tone="warning">Bitte zuerst im Beleg den Kontakt wählen.</Hint>
      ) : (
        <>
          {billsServices({ ...receipt, status: 'draft', deletedAt: null }) ? null : <Hint>Auf diesem Belegtyp bleiben die Leistungen offen, bis eine Rechnung sie verrechnet.</Hint>}
          <div className="mb-3">
            <Checkbox label="Auch Leistungen ohne Kontakt anzeigen" checked={withoutContact} onChange={setWithoutContact} />
          </div>
          {error ? <Hint tone="warning">{error}</Hint> : !value ? <Hint>Wird geladen …</Hint> : !services.length ? <Hint>Keine offenen Leistungen für diesen Kontakt.</Hint> : <ServiceList services={services} picks={picks} setPicks={setPicks} />}
        </>
      )}
    </Dialog>
  );
}
