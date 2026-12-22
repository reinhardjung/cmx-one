/**
 * Display (Reiny 20.12.2026, ersetzt ScreenTinker): Bildschirme direkt in CMX. Ein Raspberry Pi oder TV-Browser öffnet
 * die Anzeige-Seite und zeigt einen Code; „+“ meldet ihn mit Code, Name und Bildschirm an. Liste mit Status, Editor mit
 * den Optionen des Bildschirms (Empfang: Begrüssung und WLAN, Tickets: Gruppen). „Neu laden“ lädt die Anzeige neu,
 * Abmelden sperrt das Gerät (es zeigt danach wieder einen Code). Offline-Geräte meldet der Server (Dashboard + System-Ticket).
 */
import { ApiError, DEFAULT_DISPLAY_OPTIONS, DISPLAY_SCREENS, displayScreenTitle, type DisplayDevice, type DisplayDeviceInput, type DisplayScreenKey, type RecordMeta } from '@cmx/contracts';
import {
  Checkbox,
  EditorHeader,
  ErrorState,
  ForbiddenState,
  FormGrid,
  IconButton,
  LoadingState,
  Monitor,
  notify,
  RefreshCw,
  SectionCard,
  SelectField,
  StatusChip,
  TextArea,
  TextField,
  Ticket,
  useFormat,
  Users,
  Wifi,
  type ColumnDef,
} from '@cmx/core';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useApp, useCan, useLookups } from '../../app/context';
import { errorMessage, useLoad, useUnsavedGuard } from '../../app/hooks';
import { href, leaveGuard, navigate, useRoute } from '../../app/router';
import { EditorActions } from '../shared/EditorActions';
import { EditorAside } from '../shared/EditorAside';
import { ContactCard, UserField } from '../shared/fields';
import { localListService } from '../shared/localList';
import { NotesCard } from '../shared/NotesCard';
import { ResourceListPage } from '../shared/ResourceListPage';

type Row = DisplayDevice & RecordMeta;
const toRow = (d: DisplayDevice): Row => ({ ...d, createdBy: null, updatedBy: null, deletedAt: null, archived: false });
const fieldError = (e: unknown, field: string) => (e instanceof ApiError ? e.fieldErrors.find((f) => f.field === field)?.message : undefined);
const SCREEN_OPTIONS = DISPLAY_SCREENS.map((s) => ({ value: s.key, label: s.title }));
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
    const text = (r: Row, k: string) => (k === 'screen' ? displayScreenTitle(r.screen) : k === 'state' ? (!r.lastSeenAt ? 'Noch nie gemeldet' : r.online ? 'Online' : 'Offline') : k === 'lastSeenAt' ? (r.lastSeenAt ?? '') : String((r as unknown as Record<string, unknown>)[k] ?? ''));
    return localListService<Row>({
      rows: () => rows.current,
      text,
      search: (r) => `${r.name} ${displayScreenTitle(r.screen)}`,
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
    { key: 'screen', label: 'Bildschirm', width: 220, render: (d) => displayScreenTitle(d.screen) },
    { key: 'state', label: 'Status', width: 170, render: (d) => <StateChip d={d} /> },
    { key: 'lastSeenAt', label: 'Zuletzt gemeldet', width: 190, filter: 'date', render: (d) => (d.lastSeenAt ? fmt.dateTime(d.lastSeenAt) : '–') },
  ];
  return (
    <ResourceListPage<Row>
      listKey="displays"
      pageKey="displays"
      perm="settings"
      entity="display"
      service={service}
      columns={columns}
      rowLabel={(d) => d.name}
      onOpen={(d) => navigate(href(`displays/${d.id}`, 'display'))}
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
            <span className="block text-sm text-[var(--muted)] truncate">{displayScreenTitle(d.screen)}</span>
          </span>
        </div>
      )}
    />
  );
}

type Draft = DisplayDeviceInput & { code: string };
const EMPTY: Draft = { code: '', name: '', screen: 'it-lage', options: DEFAULT_DISPLAY_OPTIONS, contactId: null, responsibleUserId: null, notes: [] };

function DisplayEditor({ id }: { id: string }) {
  const { api, session } = useApp();
  const can = useCan();
  const fmt = useFormat();
  const admin = can('settings.manage');
  const isNew = id === 'new';
  const groups = useLookups('ticket.group');
  const [rec, setRec] = useState<DisplayDevice | null>(null);
  // Verantwortlich: Vorgabe wie bei Servern die angemeldete Person, lässt sich leeren
  const [d, setD] = useState<Draft>(() => ({ ...EMPTY, responsibleUserId: session.user.id }));
  const [base, setBase] = useState(() => JSON.stringify(d));
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>(isNew ? 'ready' : 'loading');
  const [loadError, setLoadError] = useState('');
  const [err, setErr] = useState<unknown>(null);
  const [saving, setSaving] = useState(false);

  const apply = (r: DisplayDevice) => {
    const next: Draft = { code: '', name: r.name, screen: r.screen, options: r.options, contactId: r.contactId ?? null, responsibleUserId: r.responsibleUserId ?? null, notes: r.notes ?? [] };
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
      const input = { name: d.name, screen: d.screen, options: d.options, contactId: d.contactId, responsibleUserId: d.responsibleUserId, notes: d.notes };
      const r = rec ? await api.displays.save(rec.id, input, rec.version) : await api.displays.claim({ ...input, code: d.code });
      apply(r);
      leaveGuard.markSaved();
      notify.success(rec ? 'Gespeichert' : 'Bildschirm angemeldet', rec ? undefined : 'Er zeigt den gewählten Bildschirm in wenigen Sekunden.');
      if (isNew) navigate(href(`displays/${r.id}`, 'display'), { replace: true });
      return r;
    } catch (e) {
      setErr(e);
      notify.error(rec ? 'Nicht gespeichert' : 'Nicht angemeldet', errorMessage(e));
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
  const toggleGroup = (gid: string, on: boolean) => setOpt({ ticketGroups: on ? [...d.options.ticketGroups, gid] : d.options.ticketGroups.filter((x) => x !== gid) });

  return (
    <div className="pb-6" data-testid="display-editor">
      <EditorHeader
        title={isNew ? 'Bildschirm anmelden' : rec?.name || 'Bildschirm'}
        subtitle={rec ? displayScreenTitle(rec.screen) : 'Code vom Bildschirm eingeben, Namen und Bildschirm wählen'}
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
      <div className="grid gap-4 xl:grid-cols-[1fr_360px] items-start">
        <div className="space-y-4 min-w-0">
          <SectionCard title="Bildschirm" icon={Monitor}>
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
              <SelectField<DisplayScreenKey> label="Bildschirm" required allowEmpty={false} value={d.screen} onChange={(v) => v && set({ screen: v })} options={SCREEN_OPTIONS} error={fieldError(err, 'screen')} data-testid="display-screen-select" />
            </FormGrid>
          </SectionCard>
          {d.screen === 'empfang' ? (
            <SectionCard title="Empfang" icon={Wifi}>
              <FormGrid cols={2}>
                <TextField label="Begrüssung" value={d.options.greeting} onChange={(v) => setOpt({ greeting: v })} maxLength={80} error={fieldError(err, 'options.greeting')} data-testid="display-greeting" />
                <TextArea label="Zeile darunter" rows={2} value={d.options.line} onChange={(v) => setOpt({ line: v })} error={fieldError(err, 'options.line')} data-testid="display-line" />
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
              <p className="text-sm text-[var(--muted)]">
                Am Gerät im Vollbild <span className="font-medium text-[var(--foreground)]">{displayPageUrl()}</span> öffnen. Es zeigt einen 6-stelligen Code, den du hier eingibst.
              </p>
            )}
          </SectionCard>
        </EditorAside>
      </div>
    </div>
  );
}
