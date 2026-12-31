/**
 * Display (Reiny 20.12.2026, ersetzt ScreenTinker): Bildschirme direkt in CMX. Ein Raspberry Pi oder TV-Browser öffnet
 * die Anzeige-Seite und zeigt einen Code; „+“ meldet ihn mit Code, Name und Vorlage an: eine Vorlage (Regel 113, auch
 * mehrere im Wechsel) oder ein fester Bildschirm, der sich auf die passende Vorlage umstellen lässt (Regel 130). Liste mit Status, Editor mit
 * den Optionen des Bildschirms (Empfang: Begrüssung und WLAN, Tickets: Gruppen). „Neu laden“ lädt die Anzeige neu,
 * Abmelden sperrt das Gerät (es zeigt danach wieder einen Code). Offline-Geräte meldet der Server (Dashboard + System-Ticket).
 */
import { ApiError, DEFAULT_DISPLAY_OPTIONS, DISPLAY_ROTATION, readyTemplate, DISPLAY_SCREENS, DEVICE_TEMPLATES_MAX, displayScreenTitle, minutesToSeconds, OWN_TEMPLATES_SCREEN, secondsToMinutes, TEMPLATE_DESIGNS, TEMPLATE_SECONDS, type DisplayDevice, type DisplayDeviceInput, type DisplayScreenKey, type DisplayTemplate, type RecordMeta } from '@cmx/contracts';
import { useLiveErrors } from '../../app/live-errors';
import {
  ArrowDown,
  ArrowUp,
  Button,
  Checkbox,
  EditorHeader,
  ErrorState,
  ForbiddenState,
  FormGrid,
  IconButton,
  LoadingState,
  Monitor,
  notify,
  Pencil,
  RefreshCw,
  Repeat,
  SectionCard,
  SelectField,
  StatusChip,
  TextField,
  Ticket,
  Trash2,
  useFormat,
  Users,
  Wifi,
  type ColumnDef, labelOptions,
} from '@cmx/core';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useApp, useCan, useLookups } from '../../app/context';
import { errorMessage, useLoad, useUnsavedGuard } from '../../app/hooks';
import { href, leaveGuard, navigate, useRoute } from '../../app/router';
import { tileHere } from '../../app/tile-filters';
import { TemplatePreview } from '../displays/TemplatePreview';
import { Choice } from '../displays/Tiles';
import { EditorActions } from '../shared/EditorActions';
import { EditorAside } from '../shared/EditorAside';
import { ContactCard, UserField } from '../shared/fields';
import { localListService } from '../shared/localList';
import { NotesCard } from '../shared/NotesCard';
import { statTile, type OverviewTileDef } from '../shared/ModuleOverview';
import { ResourceListPage } from '../shared/ResourceListPage';
import { LightTextField } from '../shared/RichTextField';
import { RecordLabel } from '../shared/RecordLabel';

type Row = DisplayDevice & RecordMeta;
const toRow = (d: DisplayDevice): Row => ({ ...d, createdBy: null, updatedBy: null, deletedAt: null, archived: false });
const fieldError = (e: unknown, field: string) => (e instanceof ApiError ? e.fieldErrors.find((f) => f.field === field)?.message : undefined);
const READY_OPTIONS = DISPLAY_SCREENS.map((s) => ({ value: s.key as string, label: s.title, group: 'Feste Bildschirme' }));
/** Bezeichnung dessen, was der Bildschirm zeigt: Namen der eigenen Vorlagen oder die fertige */
const showsText = (d: Pick<DisplayDevice, 'screen' | 'templates'>) => (d.screen === OWN_TEMPLATES_SCREEN ? d.templates.map((t) => t.name).join(', ') : displayScreenTitle(d.screen));
const designText = (d: Pick<DisplayDevice, 'design'>) => TEMPLATE_DESIGNS.find((x) => x.key === d.design)!.label;
/** Adresse, die der Pi im Vollbild öffnet */
export const displayPageUrl = () => `${window.location.origin}/display`;

function StateChip({ d }: { d: DisplayDevice }) {
  if (!d.lastSeenAt) return <StatusChip tone="neutral">Noch nie gemeldet</StatusChip>;
  return (
    <StatusChip tone={d.online ? 'success' : 'danger'} dot>
      {d.online ? 'Online' : 'Offline'}
    </StatusChip>
  );
}

export function DisplaysPage() {
  const route = useRoute();
  const [, id] = route.segments;
  return id ? <DisplayEditor id={id} key={id} /> : <DisplaysList />;
}

function DisplaysList() {
  const { api } = useApp();
  const can = useCan();
  const fmt = useFormat();
  const admin = can('settings.manage');
  const { value, reload } = useLoad<DisplayDevice[]>(() => (admin ? api.displays.list() : Promise.resolve([])), [api, admin]);
  const rows = useRef<Row[]>([]);
  rows.current = (value ?? []).map(toRow);
  const signature = rows.current.map((r) => `${r.id}:${r.version}:${r.online}`).join('|');
  const service = useMemo(() => {
    const text = (r: Row, k: string) => (k === 'screen' ? showsText(r) : k === 'design' ? designText(r) : k === 'state' ? (!r.lastSeenAt ? 'Noch nie gemeldet' : r.online ? 'Online' : 'Offline') : k === 'lastSeenAt' ? (r.lastSeenAt ?? '') : String((r as unknown as Record<string, unknown>)[k] ?? ''));
    return localListService<Row>({
      rows: () => rows.current,
      text,
      search: (r) => `${r.name} ${showsText(r)}`,
      remove: async (rid) => {
        await api.displays.remove(rid);
        reload();
      },
      what: 'Bildschirme',
    });
  }, [api, reload]);
  if (!admin) return <ForbiddenState what="die Bildschirme (nur Administration)" />;
  const columns: ColumnDef<Row>[] = [
    { key: 'name', label: 'Name', width: 240, primary: true, render: (d) => <span className="truncate">{d.name}</span> },
    { key: 'screen', label: 'Vorlage', width: 220, render: (d) => <span className="truncate">{showsText(d)}</span> },
    { key: 'design', label: 'Design', width: 120, filter: 'suggest', filterOptions: labelOptions(TEMPLATE_DESIGNS.map((x) => x.label)), render: (d) => designText(d) },
    { key: 'state', label: 'Status', width: 170, filter: 'suggest', filterOptions: labelOptions(['Online', 'Offline', 'Noch nie gemeldet']), render: (d) => <StateChip d={d} /> },
    { key: 'lastSeenAt', label: 'Zuletzt gemeldet', width: 190, filter: 'date', render: (d) => (d.lastSeenAt ? fmt.dateTime(d.lastSeenAt) : '–') },
  ];
  // Übersicht (Reiny 23.12.2026): was läuft und was ausgefallen ist, statt „Bestand“ und „Zuletzt geändert“
  const seen = value?.filter((x) => x.lastSeenAt);
  const down = seen?.filter((x) => !x.online).sort((a, b) => b.lastSeenAt!.localeCompare(a.lastSeenAt!));
  const never = (value?.length ?? 0) - (seen?.length ?? 0);
  const tiles: OverviewTileDef[] = [
    statTile('state', 'Online/Offline', () =>
      seen && down
        ? {
            value: `${seen.length - down.length} / ${down.length}`,
            hint: never ? `${never} noch nie gemeldet` : undefined,
            testId: 'displays-state',
          }
        : null,
      undefined,
      tileHere('all'),
    ),
    {
      key: 'down',
      label: 'Ausgefallen',
      icon: Monitor,
      color: 'orange',
      onOpen: tileHere('down'),
      render: () =>
        !down ? (
          <p className="text-sm text-[var(--muted)] py-1">Wird geladen …</p>
        ) : !down.length ? (
          <p className="text-sm text-[var(--muted)] py-1">Kein Bildschirm ausgefallen.</p>
        ) : (
          <ul className="divide-y divide-[var(--separator)]">
            {down.slice(0, 6).map((x) => (
              <li key={x.id} className="py-1.5 flex items-center gap-2 text-sm min-w-0">
                <button type="button" data-entry="" className="font-medium truncate text-left hover:underline min-w-0 flex-1" onClick={() => navigate(href(`displays/${x.id}`, 'display'))}>
                  {x.name}
                </button>
                <span className="text-xs text-[var(--muted)] tabular-nums whitespace-nowrap">seit {fmt.dateTime(x.lastSeenAt!)}</span>
              </li>
            ))}
            {down.length > 6 ? <li className="py-1.5 text-xs text-[var(--muted)]">und {down.length - 6} weitere</li> : null}
          </ul>
        ),
    },
  ];
  return (
    <ResourceListPage<Row>
      listKey="displays"
      pageKey="displays"
      perm="settings"
      entity="display"
      service={service}
      overview={() => tiles}
      columns={columns}
      rowLabel={(d) => d.name}
      rowHref={(d) => href(`displays/${d.id}`, 'display')}
      onNew={() => navigate(href('displays/new', 'display'))}
      defaultSort={{ field: 'name', direction: 'asc' }}
      reloadKey={signature}
      noDuplicate
      noArchive
      permanentDelete
      emptyTitle="Noch keine Bildschirme."
      renderCard={(d) => (
        <div className="flex items-start gap-3">
          <span className="size-10 rounded-lg grid place-items-center bg-[var(--cmx-icon-tile)] text-[var(--accent)] shrink-0" aria-hidden>
            <Monitor size={18} />
          </span>
          <span className="min-w-0">
            <span className="block font-semibold truncate">{d.name}</span>
            <span className="block text-sm text-[var(--muted)] truncate">{showsText(d)}</span>
          </span>
        </div>
      )}
    />
  );
}

type Draft = DisplayDeviceInput & { code: string; design: DisplayDevice['design']; templates: NonNullable<DisplayDeviceInput['templates']> };
const EMPTY: Draft = { code: '', name: '', screen: 'it-lage', design: 'dark', templates: [], options: DEFAULT_DISPLAY_OPTIONS, contactId: null, responsibleUserId: null, notes: [] };

/** Dauer im Wechsel in Minuten, freie Zahl mit Komma oder Punkt; der getippte Text bleibt stehen, solange er zur Dauer passt */
function MinutesField({ seconds, onChange, ...rest }: { seconds: number; onChange: (seconds: number) => void; label?: string; 'aria-label': string }) {
  const [text, setText] = useState('');
  return (
    <TextField
      {...rest}
      inputMode="decimal"
      className="w-28"
      value={minutesToSeconds(text) === seconds ? text : secondsToMinutes(seconds)}
      onChange={(v) => {
        const n = minutesToSeconds(v);
        if (n == null) return;
        setText(v);
        onChange(n);
      }}
    />
  );
}

function DisplayEditor({ id }: { id: string }) {
  const { api, session } = useApp();
  const can = useCan();
  const fmt = useFormat();
  const admin = can('settings.manage');
  const isNew = id === 'new';
  const groups = useLookups('ticket.group');
  const templates = useLoad<DisplayTemplate[]>(() => (admin ? api.displayTemplates.list() : Promise.resolve([])), [api, admin]);
  const own = templates.value ?? [];
  const [rec, setRec] = useState<DisplayDevice | null>(null);
  // Verantwortlich: Vorgabe wie bei Servern die angemeldete Person, lässt sich leeren
  const [d, setD] = useState<Draft>(() => ({ ...EMPTY, responsibleUserId: session.user.id }));
  const [base, setBase] = useState(() => JSON.stringify(d));
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>(isNew ? 'ready' : 'loading');
  const [loadError, setLoadError] = useState('');
  const [saveErr, setErr] = useState<unknown>(null);
  const err = useLiveErrors(saveErr, d);
  const [saving, setSaving] = useState(false);

  const apply = (r: DisplayDevice) => {
    const next: Draft = { code: '', name: r.name, screen: r.screen, design: r.design, templates: r.templates.map(({ templateId, seconds }) => ({ templateId, seconds })), options: r.options, contactId: r.contactId ?? null, responsibleUserId: r.responsibleUserId ?? null, notes: r.notes ?? [] };
    setRec(r);
    setD(next);
    setBase(JSON.stringify(next));
  };
  useEffect(() => {
    if (isNew || !admin) return;
    api.displays.get(id).then(
      (r) => (apply(r), setStatus('ready')),
      (e) => (setLoadError(errorMessage(e)), setStatus('error')),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, id]);
  const dirty = status === 'ready' && JSON.stringify(d) !== base;
  const saveRef = useRef<() => Promise<unknown>>(async () => null);
  useUnsavedGuard(dirty, () => saveRef.current());
  if (!admin) return <ForbiddenState what="die Bildschirme (nur Administration)" />;
  if (status === 'loading') return <LoadingState rows={6} />;
  if (status === 'error') return <ErrorState message={loadError} />;

  const back = () => navigate(href('displays', 'display'));
  const set = (p: Partial<Draft>) => setD((x) => ({ ...x, ...p }));
  const setOpt = (p: Partial<Draft['options']>) => setD((x) => ({ ...x, options: { ...x.options, ...p } }));
  const save = async (): Promise<DisplayDevice | null> => {
    setSaving(true);
    setErr(null);
    try {
      const input = { name: d.name, screen: d.screen, design: d.design, templates: d.templates, options: d.options, contactId: d.contactId, responsibleUserId: d.responsibleUserId, notes: d.notes };
      const r = rec ? await api.displays.save(rec.id, input, rec.version) : await api.displays.claim({ ...input, code: d.code });
      apply(r);
      leaveGuard.markSaved();
      notify.success(rec ? 'Gespeichert' : 'Bildschirm angemeldet', rec ? undefined : 'Er zeigt die gewählte Vorlage in wenigen Sekunden.');
      if (isNew) navigate(href(`displays/${r.id}`, 'display'), { replace: true });
      return r;
    } catch (e) {
      setErr(e);
      notify.error(rec ? 'Speichern fehlgeschlagen' : 'Nicht angemeldet', errorMessage(e));
      return null;
    } finally {
      setSaving(false);
    }
  };
  saveRef.current = save;
  const reloadScreen = async () => {
    if (!rec) return;
    try {
      apply(await api.displays.reload(rec.id));
      notify.success('Neu laden', 'Der Bildschirm lädt beim nächsten Abruf neu (spätestens nach 2 Minuten).');
    } catch (e) {
      notify.error('Nicht ausgeführt', errorMessage(e));
    }
  };
  const isOwn = d.screen === OWN_TEMPLATES_SCREEN;
  const ownOptions = own.map((t) => ({ value: t.id, label: t.name }));
  const options = [...own.map((t) => ({ value: `own:${t.id}`, label: t.name, group: 'Vorlagen' })), ...READY_OPTIONS];
  /** Vorlage oben im Editor: eine eigene steht an erster Stelle des Wechsels */
  const pick = (v: string) =>
    v.startsWith('own:')
      ? set({ screen: OWN_TEMPLATES_SCREEN, templates: [{ templateId: v.slice(4), seconds: d.templates[0]?.seconds ?? TEMPLATE_SECONDS.default }, ...(isOwn ? d.templates.slice(1) : [])] })
      : set({ screen: v as DisplayScreenKey, templates: [] });
  /** Vorlagen, die dasselbe zeigen wie der feste Bildschirm; der Empfang behält WLAN und Begrüssung */
  const ready = isOwn || d.screen === 'empfang' ? [] : (d.screen === 'it-wechsel' ? [...DISPLAY_ROTATION] : [d.screen]).flatMap((k) => readyTemplate(k) ?? []);
  const makeEditable = async () => {
    try {
      const list: Draft['templates'] = [];
      for (const r of ready) list.push({ templateId: (own.find((t) => t.name === r.name) ?? (await api.displayTemplates.copyReady(r.key))).id, seconds: TEMPLATE_SECONDS.default });
      templates.reload();
      set({ screen: OWN_TEMPLATES_SCREEN, templates: list });
      notify.info('Vorlage eingesetzt', 'Mit „Speichern“ zeigt der Bildschirm sie an.');
    } catch (e) {
      notify.error('Nicht umgestellt', errorMessage(e));
    }
  };
  const setStep = (i: number, p: Partial<Draft['templates'][number]>) => set({ templates: d.templates.map((t, n) => (n === i ? { ...t, ...p } : t)) });
  const swap = (i: number, k: number) => set({ templates: d.templates.map((t, n) => (n === i ? d.templates[k]! : n === k ? d.templates[i]! : t)) });
  const addStep = () => {
    const next = own.find((t) => !d.templates.some((x) => x.templateId === t.id)) ?? own[0];
    if (!next) return;
    // Bei nur einer Vorlage war die Dauer nie sichtbar: Der Wechsel beginnt für beide mit der Vorgabe
    const first = d.templates.length < 2;
    const seconds = first ? TEMPLATE_SECONDS.default : d.templates.at(-1)!.seconds;
    set({ templates: [...(first ? d.templates.map((t) => ({ ...t, seconds })) : d.templates), { templateId: next.id, seconds }] });
  };
  const shown = isOwn ? d.templates.flatMap((x) => own.find((t) => t.id === x.templateId) ?? []) : [];
  const toggleGroup = (gid: string, on: boolean) => setOpt({ ticketGroups: on ? [...d.options.ticketGroups, gid] : d.options.ticketGroups.filter((x) => x !== gid) });

  return (
    <div className="pb-6" data-testid="display-editor">
      <EditorHeader
        title={isNew ? 'Bildschirm anmelden' : rec?.name || 'Bildschirm'}
        subtitle={rec ? showsText(rec) : 'Code vom Bildschirm eingeben, Namen und Vorlage wählen'}
        onAdd={() => navigate(href('displays/new', 'display'), { force: true })}
        addLabel="Bildschirm: neu anmelden"
        dirty={dirty}
        onBack={back}
        onCancel={() => (dirty && rec ? (apply(rec), notify.info('Änderungen verworfen')) : back())}
        onSave={() => void save()}
        saving={saving}
        extraActions={
          <EditorActions
            record={rec}
            noun="Bildschirm"
            readOnly={false}
            canDelete
            dirty={dirty}
            actions={<IconButton icon={RefreshCw} label="Neu laden" onPress={() => void reloadScreen()} isDisabled={!rec || dirty} data-testid="display-reload" />}
            onRemove={(rid) => api.displays.remove(rid)}
            onDuplicated={() => undefined}
            onDone={back}
            permanent={{ label: 'Bildschirm abmelden', question: 'Bildschirm abmelden?', message: 'Das Gerät zeigt danach wieder einen Code und muss neu angemeldet werden.', done: 'Bildschirm abgemeldet' }}
            testIdPrefix="display"
          />
        }
      />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_360px] items-start">
        <div className="space-y-4 min-w-0">
          <SectionCard title="Bildschirm" icon={Monitor}>
            {isNew ? (
              <div className="mb-4 space-y-2 text-sm" data-testid="display-steps">
                <ol className="list-decimal space-y-1 pl-5">
                  <li>
                    Öffne am Gerät im Browser <span className="font-medium">{displayPageUrl()}</span>, am besten im Vollbild. Es erscheint ein 6-stelliger Code.
                  </li>
                  <li>Gib den Code hier ein und wähle Namen und Vorlage.</li>
                  <li>Speichere. Das Gerät wechselt danach von selbst zur Vorlage.</li>
                </ol>
                <p className="text-[var(--muted)]">Alle Bildschirme haben denselben Link, aber jeder zeigt seinen eigenen Code.</p>
              </div>
            ) : null}
            <FormGrid cols={2}>
              {isNew ? (
                <TextField
                  label="Code vom Bildschirm"
                  required
                  value={d.code}
                  onChange={(v) => set({ code: v.replace(/[^0-9 ]/g, '') })}
                  error={fieldError(err, 'code')}
                  maxLength={7}
                  inputMode="numeric"
                  autoFocus
                  className="sm:col-span-2"
                  data-testid="display-code"
                />
              ) : null}
              <TextField label="Name" required value={d.name} onChange={(v) => set({ name: v })} error={fieldError(err, 'name')} maxLength={80} hint="z. B. Empfang, Serverraum, Büro 2. OG" data-testid="display-name" />
              <SelectField label={<RecordLabel kind="displayTemplate" id={isOwn ? d.templates[0]?.templateId : null}>Vorlage</RecordLabel>} aria-label="Vorlage" required allowEmpty={false} value={isOwn ? `own:${d.templates[0]?.templateId ?? ''}` : d.screen} onChange={(v) => v && pick(v)} options={options} error={fieldError(err, 'screen') ?? fieldError(err, 'templates')} data-testid="display-screen-select" />
              <Choice label="Design" value={d.design} options={TEMPLATE_DESIGNS} onChange={(design) => set({ design })} testId="display-design" />
            </FormGrid>
            {ready.length ? (
              <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">
                <Button variant="secondary" size="sm" onPress={() => void makeEditable()} data-testid="display-make-editable">
                  <Pencil size={14} aria-hidden /> Bearbeitbare Vorlage verwenden
                </Button>
                <span className="text-xs text-[var(--muted)]">Der feste Bildschirm lässt sich nicht ändern, die Vorlage schon.</span>
              </div>
            ) : isOwn && d.templates[0] ? (
              <Button variant="secondary" size="sm" className="mt-3" onPress={() => navigate(href(`display-templates/${d.templates[0]!.templateId}`, 'display'))} data-testid="display-edit-template">
                <Pencil size={14} aria-hidden /> Vorlage bearbeiten
              </Button>
            ) : null}
            {shown.length ? (
              <div className={`mt-4 grid gap-4 items-start ${shown.length > 1 ? 'md:grid-cols-2' : ''}`} data-testid="display-preview">
                {shown.map((t, i) => (
                  <div key={`${t.id}-${i}`} className={t.format === 'portrait' ? 'max-w-[420px]' : undefined}>
                    <TemplatePreview template={t} design={d.design} />
                  </div>
                ))}
              </div>
            ) : null}
          </SectionCard>
          {isOwn ? (
            <SectionCard title="Wechsel" icon={Repeat} onAdd={d.templates.length < DEVICE_TEMPLATES_MAX ? addStep : undefined} addLabel="Weitere Vorlage im Wechsel zeigen">
              {d.templates.length < 2 ? (
                <p className="text-sm text-[var(--muted)]">„+“ fügt weitere Vorlagen hinzu, der Bildschirm zeigt sie dann abwechselnd.</p>
              ) : (
                <ul className="space-y-3" data-testid="display-rotation">
                  {d.templates.map((x, i) => (
                    <li key={i} className="flex items-end gap-2">
                      <SelectField label={i ? undefined : <RecordLabel kind="displayTemplate" id={x.templateId}>Vorlage</RecordLabel>} aria-label={`Vorlage ${i + 1}`} allowEmpty={false} value={x.templateId} onChange={(v) => v && setStep(i, { templateId: v })} options={ownOptions} className="flex-1" />
                      <MinutesField label={i ? undefined : 'Minuten'} aria-label={`Minuten für Vorlage ${i + 1}`} seconds={x.seconds} onChange={(seconds) => setStep(i, { seconds })} />
                      <span className="flex pb-0.5">
                        <IconButton icon={ArrowUp} label="Früher zeigen" size="sm" isDisabled={!i} onPress={() => swap(i, i - 1)} />
                        <IconButton icon={ArrowDown} label="Später zeigen" size="sm" isDisabled={i === d.templates.length - 1} onPress={() => swap(i, i + 1)} />
                        <IconButton icon={Trash2} label="Aus dem Wechsel entfernen" size="sm" onPress={() => set({ templates: d.templates.filter((_, n) => n !== i) })} />
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              {fieldError(err, 'templates') ? <p role="alert" className="mt-2 text-xs text-[var(--danger)]">{fieldError(err, 'templates')}</p> : null}
            </SectionCard>
          ) : null}
          {d.screen === 'empfang' ? (
            <SectionCard title="Empfang" icon={Wifi}>
              <FormGrid cols={2}>
                <TextField label="Begrüssung" value={d.options.greeting} onChange={(v) => setOpt({ greeting: v })} maxLength={80} error={fieldError(err, 'options.greeting')} data-testid="display-greeting" />
                <LightTextField label="Zeile darunter" rows={2} value={d.options.line} onChange={(v) => setOpt({ line: v })} error={fieldError(err, 'options.line')} data-testid="display-line" />
                <TextField label="Gäste-WLAN (Name)" value={d.options.wifiSsid} onChange={(v) => setOpt({ wifiSsid: v })} maxLength={32} hint="leer = kein WLAN-Code" error={fieldError(err, 'options.wifiSsid')} data-testid="display-wifi-ssid" />
                <TextField label="WLAN-Passwort" value={d.options.wifiPassword} onChange={(v) => setOpt({ wifiPassword: v })} maxLength={63} error={fieldError(err, 'options.wifiPassword')} data-testid="display-wifi-password" />
              </FormGrid>
              <Checkbox className="mt-3" label="Passwort zusätzlich als Text anzeigen" checked={d.options.wifiShowPassword} onChange={(v) => setOpt({ wifiShowPassword: v })} data-testid="display-wifi-show" />
            </SectionCard>
          ) : null}
          {d.screen === 'tickets' ? (
            <SectionCard title="Tickets" icon={Ticket}>
              <div className="flex flex-wrap gap-x-6 gap-y-2" data-testid="display-ticket-groups">
                {groups.map((g) => (
                  <Checkbox key={g.id} label={g.label} checked={d.options.ticketGroups.includes(g.id)} onChange={(v) => toggleGroup(g.id, v)} />
                ))}
              </div>
              <p className="mt-2 text-xs text-[var(--muted)]">Ohne Auswahl zeigt der Bildschirm die Tickets aller Gruppen.</p>
            </SectionCard>
          ) : null}
          <NotesCard notes={d.notes} onChange={(notes) => set({ notes })} errors={err instanceof ApiError ? Object.fromEntries(err.fieldErrors.map((f) => [f.field, f.message])) : undefined} origin={`Bildschirm „${d.name}“`} contactId={d.contactId} />
        </div>
        <EditorAside>
          <SectionCard title="Zuständig" icon={Users}>
            <UserField label="Verantwortlich" value={d.responsibleUserId ?? null} onChange={(v) => set({ responsibleUserId: v })} error={fieldError(err, 'responsibleUserId')} />
          </SectionCard>
          <ContactCard value={d.contactId ?? null} onChange={(v) => set({ contactId: v })} />
          <SectionCard title="Status" icon={Monitor}>
            {rec ? (
              <dl className="space-y-2 text-sm">
                <div>
                  <StateChip d={rec} />
                </div>
                <div>
                  <dt className="text-xs text-[var(--muted)]">Zuletzt gemeldet</dt>
                  <dd>{rec.lastSeenAt ? fmt.dateTime(rec.lastSeenAt) : '–'}</dd>
                </div>
                <div>
                  <dt className="text-xs text-[var(--muted)]">Browser</dt>
                  <dd className="break-words">{rec.userAgent || '–'}</dd>
                </div>
                <div>
                  <dt className="text-xs text-[var(--muted)]">Angemeldet</dt>
                  <dd>{fmt.dateTime(rec.createdAt)}</dd>
                </div>
              </dl>
            ) : (
              <p className="text-sm text-[var(--muted)]">Noch nicht angemeldet</p>
            )}
          </SectionCard>
        </EditorAside>
      </div>
    </div>
  );
}
