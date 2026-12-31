import {
  lightToPlain,
  ApiError,
  contactListName,
  MEETING_STATE_TEXT,
  notesText,
  type CmxApi,
  type Contact,
  type Meeting,
  type MeetingConfig,
  type MeetingInput,
  type MeetingState,
  type RecordMeta,
  zurichLocalOf,
  zurichLocalToIso,
} from '@cmx/contracts';
import { useLiveErrors } from '../../app/live-errors';
import {
  ActionMenu,
  Button,
  RotateCcw,
  Square,
  type MenuAction,
  DateField,
  Link,
  Dialog,
  EditorHeader,
  ErrorState,
  FormGrid,
  IconButton,
  LoadingState,
  Mail,
  notify,
  Receipt,
  SectionCard,
  StatusChip,
  TextArea,
  TextField,
  Trash2,
  Users,
  Video,
  useFormat,
  type ColumnDef,
  type Tone,
  CalendarDays, labelOptions,
} from '@cmx/core';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useApp, useCan } from '../../app/context';
import { useMailSettings } from '../receipts/Delivery';
import { MailSettingsLink, MailSetupHint, notifyMailError } from '../shared/Mailbox';
import { errorMessage, useLoad, useUnsavedGuard } from '../../app/hooks';
import { href, leaveGuard, navigate, useRoute } from '../../app/router';
import { primaryChannel } from '../contacts/ContactsList';
import { ArticleField, ContactField, TimeWithNow, useArticles, useContactOptions } from '../shared/fields';
import { localListService } from '../shared/localList';
import { ResourceListPage } from '../shared/ResourceListPage';
import { EditorActions } from '../shared/EditorActions';
import { NotesCard } from '../shared/NotesCard';
import { LightTextField } from '../shared/RichTextField';
import { EditorAside } from '../shared/EditorAside';

/**
 * 1.13 / G30 Videokonferenzen mit MiroTalk SFU: planen, mit mehreren Kontakten durchführen, Gäste per Link oder
 * E-Mail einladen. Beim Beenden erhält jeder beteiligte Kontakt die Tätigkeit „Videokonferenz“ (R16).
 */
const fieldError = (e: unknown, field: string) => (e instanceof ApiError ? e.fieldErrors.find((f) => f.field === field)?.message : undefined);
export const MEETING_TONE: Record<MeetingState, Tone> = { planned: 'accent', running: 'success', ended: 'neutral' };

let configCache: Promise<MeetingConfig> | null = null;
export function useMeetingConfig(): MeetingConfig | null {
  const { api } = useApp();
  const [cfg, setCfg] = useState<MeetingConfig | null>(null);
  useEffect(() => {
    configCache ??= api.meetings.config();
    configCache.then(setCfg, () => {
      configCache = null;
      setCfg({ configured: false, origin: '', simulated: false });
    });
  }, [api]);
  return cfg;
}

/** Aus dem Kontakt: Konferenz anlegen, sofort starten und den Raum öffnen. */
export async function startMeetingWith(api: CmxApi, contact: Contact | null, returnTo?: { path: string; module: string }) {
  const title = contact ? `Meeting mit ${contactListName(contact)}` : 'Meeting';
  const m = await api.meetings.save(null, { title, plannedAt: null, contactIds: contact ? [contact.id] : [], notes: [] });
  await api.meetings.start(m.id);
  navigate(href('meeting-call', 'meeting', { id: m.id, ...(returnTo ? { return: returnTo.path, returnModule: returnTo.module } : {}) }));
}

/** Abrechnen: neue Rechnung mit Kontakt und Artikel; nach dem Speichern verknüpft der Beleg das Meeting (14.12.2026) */
export function billMeeting(m: Pick<Meeting, 'id' | 'articleId' | 'contactIds' | 'title'>) {
  navigate(href('receipts/new', 'business', { meeting: m.id, subject: m.title, ...(m.articleId ? { article: m.articleId } : {}), ...(m.contactIds[0] ? { contact: m.contactIds[0] } : {}), type: 'invoice' }));
}

/* ------------------------------------------------------------------------------- Liste */
type MeetingRow = Meeting & RecordMeta;

const toRow = (m: Meeting): MeetingRow => ({ ...m, articleId: m.articleId ?? null, receiptId: m.receiptId ?? null, createdBy: m.ownerUserId, updatedBy: m.ownerUserId, deletedAt: null, archived: !!m.archived });

export function MeetingsList() {
  const { api } = useApp();
  const fmt = useFormat();
  const route = useRoute();
  const mod = route.params.get('module') ?? 'meeting';
  const { value, reload } = useLoad<Meeting[]>(() => api.meetings.list(), []);
  const contacts = useContactOptions();
  // Klick auf ein beendetes Meeting fragt, ob es neu gestartet werden soll (15.12.2026)
  const [askRestart, setAskRestart] = useState<Meeting | null>(null);
  const names = useMemo(() => new Map(contacts.map((c) => [c.value, c.label])), [contacts]);
  const rows = useRef<MeetingRow[]>([]);
  // Shop (14.12.2026): nur Meetings mit Artikel – das sind die verkauften/abzurechnenden Meetings
  const shop = mod === 'shop';
  const articles = useArticles();
  rows.current = (value ?? [])
    .filter((m) => !shop || !!m.articleId)
    .map(toRow);
  const signature = rows.current.map((r) => `${r.id}:${r.version}`).join('|');
  const when = (m: Meeting) => m.startedAt ?? m.plannedAt ?? m.createdAt;
  const service = useMemo(() => {
    const text = (r: MeetingRow, k: string) =>
      k === 'title' ? r.title : k === 'state' ? MEETING_STATE_TEXT[r.state] : k === 'when' ? when(r) : k === 'contacts' ? r.contactIds.map((id) => names.get(id) ?? '').join(', ') : k === 'duration' ? String(r.durationMinutes ?? '') : String((r as unknown as Record<string, unknown>)[k] ?? '');
    return localListService<MeetingRow>({
      rows: () => rows.current,
      text,
      search: (r) => `${r.title} ${text(r, 'contacts')} ${lightToPlain(notesText(r.notes))}`,
      sortValue: (r, k) => (k === 'duration' ? (r.durationMinutes ?? -1) : text(r, k)),
      remove: async (id) => {
        await api.meetings.remove(id);
        reload();
      },
      // Standardmenü wie Kontakte (15.12.2026): Duplizieren, Archivieren, In Papierkorb
      setArchived: async (id, archived) => {
        const m = await api.meetings.setArchived(id, archived);
        reload();
        return toRow(m);
      },
      duplicate: async (id) => {
        const m = await api.meetings.duplicate(id);
        reload();
        return toRow(m);
      },
      what: 'Meetings',
    });
  }, [api, names, reload]);
  const columns: ColumnDef<MeetingRow>[] = [
    {
      key: 'title',
      label: 'Titel',
      width: 300,
      primary: true,
      render: (m) => (
        <span className="truncate">{m.title}</span>
      ),
    },
    {
      key: 'state',
      label: 'Status',
      width: 130,
      filter: 'suggest',
      filterOptions: labelOptions(Object.values(MEETING_STATE_TEXT)),
      // Status anklickbar (15.12.2026): läuft → teilnehmen/beenden, beendet → neu starten, geplant → jetzt starten
      render: (m) => (
        <span onClick={(e) => e.stopPropagation()} className="inline-flex">
          <ActionMenu
            label={`Meeting „${m.title}“: ${MEETING_STATE_TEXT[m.state]}`}
            actions={stateActions(m)}
            trigger={
              <span className="inline-flex items-center">
                <StatusChip tone={MEETING_TONE[m.state]}>{MEETING_STATE_TEXT[m.state]}</StatusChip>
              </span>
            }
            triggerClassName="inline-flex items-center rounded-lg px-1 py-0.5 hover:bg-[var(--default)] cursor-pointer"
            testId="meeting-state-menu"
          />
        </span>
      ),
    },
    { key: 'when', label: 'Zeitpunkt', width: 180, filter: 'date', render: (m) => fmt.dateTime(when(m)) },
    { key: 'contacts', label: 'Teilnehmende', width: 260, render: (m) => m.contactIds.map((id) => names.get(id) ?? '–').join(', ') },
    { key: 'duration', label: 'Dauer', width: 110, filter: 'none', render: (m) => (m.durationMinutes ? `${m.durationMinutes} min` : '') },
    { key: 'article', label: 'Artikel', width: 200, defaultVisible: shop, render: (m) => articles.find((a) => a.id === m.articleId)?.title ?? '' },
    {
      key: 'billing',
      label: 'Abrechnung',
      width: 170,
      filter: 'none',
      sortable: false,
      defaultVisible: shop,
      render: (m) =>
        m.receiptId ? (
          <a href={href(`receipts/${m.receiptId}`, 'business')} onClick={(e) => e.stopPropagation()} className="text-[var(--accent)] hover:underline" data-testid="meeting-row-receipt">
            Abgerechnet ↗
          </a>
        ) : m.articleId ? (
          <span onClick={(e) => e.stopPropagation()} className="inline-flex">
            <Button size="sm" variant="outline" icon={Receipt} onPress={() => billMeeting(m)} data-testid="meeting-row-bill">
              Abrechnen
            </Button>
          </span>
        ) : (
          <span className="text-[var(--muted)]">–</span>
        ),
    },
  ];
  const pageOf = (m: MeetingRow) => (m.state === 'ended' ? undefined : m.state === 'running' ? href('meeting-call', mod, { id: m.id }) : href(`meetings/${m.id}`, mod));
  return (
    <>
    <ResourceListPage<MeetingRow>
      key={shop ? 'shop' : 'all'}
      listKey={shop ? 'shop-meetings' : 'meetings'}
      pageKey="meetings"
      perm="contacts"
      entity="meeting"
      service={service}
      columns={columns}
      rowLabel={(m) => m.title}
      rowHref={pageOf}
      onOpen={(m) => (m.state === 'ended' ? setAskRestart(m) : navigate(pageOf(m)!))}
      onNew={() => navigate(href('meetings/new', mod))}
      addActions={[
        { key: 'now', label: 'Jetzt starten', icon: Video, onAction: () => void startMeetingWith(api, null).catch((e) => notify.error('Meeting nicht gestartet', errorMessage(e))) },
        { key: 'plan', label: 'Meeting planen', icon: CalendarDays, onAction: () => navigate(href('meetings/new', mod)) },
      ]}
      defaultSort={{ field: 'when', direction: 'desc' }}
      reloadKey={signature}
      emptyTitle="Noch keine Meetings."
      renderCard={(m) => (
        <div className="flex items-start gap-3">
          <span className="size-10 rounded-lg grid place-items-center bg-[var(--cmx-icon-tile)] text-[var(--accent)] shrink-0" aria-hidden>
            <Video size={18} />
          </span>
          <span className="min-w-0">
            <span className="block font-semibold truncate">{m.title}</span>
            <span className="block text-sm text-[var(--muted)] truncate">
              {MEETING_STATE_TEXT[m.state]} · {fmt.dateTime(when(m))}
            </span>
          </span>
        </div>
      )}
    />
    <Dialog
      open={!!askRestart}
      onClose={() => setAskRestart(null)}
      title="Meeting neu starten?"
      description={askRestart ? `„${askRestart.title}“ ist beendet. Im selben Raum neu starten und gleich teilnehmen? Der Link für Gäste bleibt gültig.` : undefined}
      testId="meeting-restart-dialog"
      footer={
        <>
          <Button onPress={() => setAskRestart(null)}>Abbrechen</Button>
          <Button onPress={() => (askRestart && navigate(href(`meetings/${askRestart.id}`, mod)), setAskRestart(null))} data-testid="meeting-restart-view">
            Nur ansehen
          </Button>
          <Button variant="primary" icon={Video} onPress={() => (askRestart && void restart(askRestart), setAskRestart(null))} data-testid="meeting-restart-confirm">
            Neu starten und teilnehmen
          </Button>
        </>
      }
    >
      {null}
    </Dialog>
    </>
  );
  function stateActions(m: Meeting): MenuAction[] {
    if (m.state === 'running')
      return [
        { key: 'join', label: 'Teilnehmen', icon: Video, onAction: () => void open(m) },
        { key: 'end', label: 'Beenden', icon: Square, danger: true, onAction: () => void end(m) },
      ];
    if (m.state === 'ended') return [{ key: 'restart', label: 'Neu starten und teilnehmen', icon: RotateCcw, onAction: () => void restart(m) }];
    return [{ key: 'join', label: 'Jetzt starten und teilnehmen', icon: Video, onAction: () => void open(m) }];
  }
  async function end(m: Meeting) {
    try {
      await api.meetings.end(m.id, m.notes, m.version);
      notify.success('Meeting beendet', m.contactIds.length ? 'Die Dauer ist bei den Teilnehmenden als Tätigkeit erfasst.' : undefined);
      reload();
    } catch (e) {
      notify.error('Meeting nicht beendet', errorMessage(e));
    }
  }
  /** Beendete Konferenz neu starten: gleicher Titel, gleiche Teilnehmende und derselbe Raum (Gästelink bleibt, 16.12.2026),
   *  eigener Eintrag (Dauer bleibt je Sitzung erhalten) */
  async function restart(m: Meeting) {
    try {
      const n = await api.meetings.save(null, { title: m.title, plannedAt: null, contactIds: m.contactIds, notes: [], reuseRoomOf: m.id, ...(m.articleId ? { articleId: m.articleId } : {}) });
      await api.meetings.start(n.id);
      navigate(href('meeting-call', mod, { id: n.id }));
    } catch (e) {
      notify.error('Meeting nicht gestartet', errorMessage(e));
    }
  }
  async function open(m: Meeting) {
    try {
      if (m.state === 'planned') await api.meetings.start(m.id);
      navigate(href('meeting-call', mod, { id: m.id }));
    } catch (e) {
      notify.error('Meeting nicht gestartet', errorMessage(e));
    }
  }
}

/* ------------------------------------------------------------------------------- Teilnehmende */
/** locked: bereits erfasste Teilnehmende eines beendeten Meetings – nicht entfernbar, Nachtragen bleibt möglich (15.12.2026) */
export function ParticipantsCard({ ids, onChange, disabled, locked = [] }: { ids: string[]; onChange: (ids: string[]) => void; disabled?: boolean; locked?: string[] }) {
  const opts = useContactOptions();
  const byId = new Map(opts.map((o) => [o.value, o]));
  return (
    <SectionCard title="Teilnehmende" icon={Users}>
      <ul className="space-y-1 mb-3" data-testid="meeting-participants">
        {ids.length === 0 ? <li className="text-sm text-[var(--muted)]">Noch keine Kontakte – ohne Kontakt wird keine Tätigkeit erfasst.</li> : null}
        {ids.map((id) => {
          const o = byId.get(id);
          return (
            <li key={id} className="flex items-center gap-2 text-sm" data-testid="meeting-participant">
              <a className="flex-1 min-w-0 truncate text-[var(--accent)] hover:underline" href={href(`contacts/${id}`, 'start')}>
                {o?.label ?? 'Kontakt'}
              </a>
              <span className="text-xs text-[var(--muted)] truncate max-w-40">{o ? primaryChannel(o.contact, ['email']) : ''}</span>
              {!disabled && !locked.includes(id) ? <IconButton icon={Trash2} size="sm" label={`${o?.label ?? 'Kontakt'} entfernen`} onPress={() => onChange(ids.filter((x) => x !== id))} /> : null}
            </li>
          );
        })}
      </ul>
      {!disabled && locked.length ? <p className="mb-2 text-xs text-[var(--muted)]">Nachgetragene Teilnehmende erhalten die Tätigkeit beim Speichern.</p> : null}
      {!disabled ? <ContactField label="Kontakt hinzufügen" value={null} onChange={(v) => v && !ids.includes(v) && onChange([...ids, v])} filter={(c) => !ids.includes(c.id)} addKind="person" testId="meeting-add-contact" /> : null}
    </SectionCard>
  );
}

/* ------------------------------------------------------------------------------- Einladen */
export function InviteDialog({ meeting, open, onClose, onSent }: { meeting: Meeting; open: boolean; onClose: () => void; onSent: (m: Meeting) => void }) {
  const { api } = useApp();
  const opts = useContactOptions();
  const mail = useMailSettings();
  const [to, setTo] = useState('');
  const [message, setMessage] = useState('');
  const [saveErr, setErr] = useState<unknown>(null);
  const err = useLiveErrors(saveErr, { recipients: to.split('\n') });
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    // Vorschlag: Haupt-E-Mail der Teilnehmenden
    const lines = meeting.contactIds
      .map((id) => opts.find((o) => o.value === id))
      .filter((o): o is NonNullable<typeof o> => !!o && !!primaryChannel(o.contact, ['email']))
      .map((o) => `${o.label} <${primaryChannel(o.contact, ['email'])}>`);
    setTo(lines.join('\n'));
    setMessage('');
    setErr(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, meeting.id]);
  const recipients = to
    .split(/[\n,;]+/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const m = l.match(/^(.*?)\s*<([^>]+)>$/);
      return m ? { name: m[1]!.trim(), email: m[2]!.trim() } : { name: '', email: l };
    });
  const send = async () => {
    setBusy(true);
    setErr(null);
    try {
      const m = await api.meetings.invite(meeting.id, { recipients, message });
      const failed = m.invites.slice(-recipients.length).filter((i) => i.state === 'failed').length;
      if (failed) notify.warning('Einladung teilweise versandt', `${failed} von ${recipients.length} Empfängern fehlgeschlagen.`);
      else notify.success('Einladung versandt', `${recipients.length} Empfänger`);
      onSent(m);
      onClose();
    } catch (e) {
      setErr(e);
      notifyMailError('Einladung nicht versandt', e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Per E-Mail einladen"
      size="lg"
      testId="meeting-invite-dialog"
      footer={
        <>
          <Button onPress={onClose}>Abbrechen</Button>
          <Button variant="primary" onPress={() => void send()} isPending={busy} data-testid="meeting-invite-send">
            Einladung senden
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <TextArea label="Empfänger (je Zeile, „Name <adresse>“ oder nur Adresse)" required rows={4} value={to} onChange={setTo} error={err instanceof ApiError ? err.fieldErrors.find((f) => f.field.startsWith('recipients'))?.message : undefined} data-testid="meeting-invite-to" />
        <LightTextField label="Persönliche Nachricht (optional)" rows={3} value={message} onChange={setMessage} data-testid="meeting-invite-message" />
        {mail && !mail.configured ? <MailSetupHint what="Einladungen" /> : null}
        <p className="text-sm text-[var(--muted)]">Verschickt wird von <MailSettingsLink>deinem Postfach.</MailSettingsLink> Die Einladung enthält den Link zum Raum; Gäste brauchen kein Konto.</p>
      </div>
    </Dialog>
  );
}

export async function copyInvite(url: string) {
  try {
    await navigator.clipboard.writeText(url);
    notify.success('Link kopiert', 'Den Link an die Gäste weitergeben.');
  } catch {
    notify.info('Link zum Kopieren', url);
  }
}

/* ------------------------------------------------------------------------------- Editor (planen) */
const splitLocal = (iso: string | null) => (iso ? zurichLocalOf(Date.parse(iso)) : { date: '', time: '' });

export function MeetingEditor({ id }: { id: string }) {
  const { api } = useApp();
  const can = useCan();
  const fmt = useFormat();
  const route = useRoute();
  const mod = route.params.get('module') ?? 'meeting';
  const cfg = useMeetingConfig();
  const isNew = id === 'new';
  const contactParam = route.params.get('contact');
  // Vorgabe aus anderen Editoren, z. B. „Meeting zum Projekt planen“
  const titleParam = route.params.get('title');
  const [rec, setRec] = useState<Meeting | null>(null);
  const [d, setD] = useState<MeetingInput & { date: string; time: string }>({ title: '', plannedAt: null, contactIds: [], notes: [], articleId: null, date: '', time: '' });
  const [base, setBase] = useState('');
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [loadError, setLoadError] = useState('');
  const [saveErr, setErr] = useState<unknown>(null);
  const err = useLiveErrors(saveErr, { ...d, plannedAt: [d.date, d.time] });
  const [saving, setSaving] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const contacts = useContactOptions();
  const ro = !can('contacts.write');

  const apply = (m: Meeting) => {
    const next = { title: m.title, plannedAt: m.plannedAt, contactIds: m.contactIds, notes: m.notes, articleId: m.articleId ?? null, ...splitLocal(m.plannedAt) };
    setRec(m);
    setD(next);
    setBase(JSON.stringify(next));
  };
  useEffect(() => {
    if (isNew) {
      const next = { title: titleParam ?? '', plannedAt: null, contactIds: contactParam ? [contactParam] : [], notes: [], articleId: null, date: '', time: '' };
      setRec(null);
      setD(next);
      setBase(JSON.stringify({ ...next, contactIds: [] }));
      setStatus('ready');
      return;
    }
    setStatus('loading');
    api.meetings.get(id).then(
      (m) => {
        apply(m);
        setStatus('ready');
      },
      (e) => {
        setLoadError(errorMessage(e));
        setStatus('error');
      },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, id]);
  // Titel aus dem ersten Kontakt vorschlagen
  useEffect(() => {
    if (isNew && !d.title && d.contactIds[0]) {
      const c = contacts.find((o) => o.value === d.contactIds[0]);
      if (c) setD((x) => (x.title ? x : { ...x, title: `Meeting mit ${c.label}` }));
    }
  }, [isNew, contacts, d.contactIds, d.title]);

  // Hooks vor den frühen Returns (sonst „Rendered more hooks …“ beim Laden)
  const dirty = status === 'ready' && JSON.stringify(d) !== base;
  const saveRef = useRef<() => Promise<unknown>>(async () => null);
  useUnsavedGuard(dirty, () => saveRef.current());
  if (status === 'loading') return <LoadingState rows={6} />;
  if (status === 'error') return <ErrorState message={loadError} />;
  const ended = rec?.state === 'ended';
  const back = () => navigate(href('meetings', mod));
  const set = (p: Partial<typeof d>) => setD((x) => ({ ...x, ...p }));

  const save = async (): Promise<Meeting | null> => {
    setSaving(true);
    setErr(null);
    try {
      const plannedAt = d.date ? zurichLocalToIso(d.date, d.time || '00:00') : null;
      const m = await api.meetings.save(rec?.id ?? null, { title: d.title, plannedAt, contactIds: d.contactIds, notes: d.notes, articleId: d.articleId ?? null }, rec?.version);
      apply(m);
      leaveGuard.markSaved(); // gespeichert: Wechsel auf die Detailseite ohne „Ungespeichert“-Abfrage
      notify.success('Gespeichert');
      if (isNew) navigate(href(`meetings/${m.id}`, mod), { replace: true });
      return m;
    } catch (e) {
      setErr(e);
      notify.error('Speichern fehlgeschlagen', errorMessage(e));
      return null;
    } finally {
      setSaving(false);
    }
  };
  saveRef.current = save;

  const start = async () => {
    const m = dirty || !rec ? await save() : rec;
    if (!m) return;
    try {
      if (m.state === 'planned') await api.meetings.start(m.id);
      navigate(href('meeting-call', mod, { id: m.id }));
    } catch (e) {
      notify.error('Meeting nicht gestartet', errorMessage(e));
    }
  };

  return (
    <div className="pb-6" data-testid="meeting-editor">
      <EditorHeader
        title={isNew ? 'Neues Meeting' : rec?.title || 'Meeting'}
        subtitle={rec ? `${MEETING_STATE_TEXT[rec.state]}${rec.startedAt ? ` · ${fmt.dateTime(rec.startedAt)}` : ''}${rec.durationMinutes ? ` · ${rec.durationMinutes} min` : ''}` : 'Planen und Gäste einladen'}
        onAdd={ro ? undefined : () => navigate(href('meetings/new', mod), { force: true })}
        addLabel="Meeting: neu anlegen"
        dirty={dirty}
        onBack={back}
        onCancel={() => (dirty && rec ? (apply(rec), notify.info('Änderungen verworfen')) : back())}
        onSave={ro ? undefined : () => void save()}
        saving={saving}
        extraActions={
          <EditorActions
            record={rec}
            noun="Meeting"
            readOnly={ro}
            canDelete={can('contacts.delete')}
            dirty={dirty}
            actions={
              <>
                {!ended ? <IconButton icon={Video} label={rec?.state === 'running' ? 'Beitreten' : 'Jetzt starten'} onPress={() => void start()} isDisabled={ro} data-testid="meeting-start" /> : null}
                <IconButton icon={Link} label="Link für Gäste kopieren" onPress={() => rec && void copyInvite(rec.inviteUrl)} isDisabled={!rec?.inviteUrl} data-testid="meeting-copy" />
                <IconButton icon={Mail} label="Per E-Mail einladen" onPress={() => setInviteOpen(true)} isDisabled={!rec || ended || ro || !cfg?.configured || dirty} data-testid="meeting-invite" />
              </>
            }
            onDuplicate={(rid) => api.meetings.duplicate(rid)}
            onArchive={(rid, a) => api.meetings.setArchived(rid, a)}
            onRemove={(rid) => api.meetings.remove(rid)}
            onDuplicated={(nid) => navigate(href(`meetings/${nid}`, mod))}
            onDone={back}
            testIdPrefix="meeting"
          />
        }
      />
      {cfg && !cfg.configured ? (
        <p role="status" className="mb-4 rounded-xl border border-[var(--warning)] bg-[var(--warning-soft)] p-3 text-sm" data-testid="meeting-not-configured">
          MiroTalk ist für diese Installation noch nicht eingerichtet (CMX_MEET_URL). Planen und Tätigkeiten erfassen geht trotzdem; Raum und Einladungen folgen nach der Einrichtung.
        </p>
      ) : null}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_360px] items-start">
        <div className="space-y-4 min-w-0">
          <SectionCard title="Meeting" icon={Video}>
            <FormGrid cols={3}>
              <TextField label="Titel" required className="sm:col-span-3" value={d.title} onChange={(v) => set({ title: v })} error={fieldError(err, 'title')} disabled={ro} maxLength={200} data-testid="meeting-title" />
              <DateField label="Geplant am" value={d.date} onChange={(v) => set({ date: v })} error={fieldError(err, 'plannedAt')} disabled={ro || ended} />
              <TimeWithNow label="Uhrzeit" value={d.time} onChange={(v) => set({ time: v })} disabled={ro || ended || !d.date} />
            </FormGrid>
          </SectionCard>
          {/* Das Transkript einer Aufnahme kommt hier als eigene Notiz dazu (Regel 106) */}
          <NotesCard notes={d.notes} onChange={(notes) => set({ notes })} disabled={ro} errors={err instanceof ApiError ? Object.fromEntries(err.fieldErrors.map((f) => [f.field, f.message])) : undefined} origin={`Meeting „${d.title}“`} contactId={d.contactIds[0] ?? null} />
        </div>
        <EditorAside>
          <ParticipantsCard ids={d.contactIds} onChange={(contactIds) => set({ contactIds })} disabled={ro} locked={ended ? rec?.contactIds ?? [] : []} />
          {/* Abrechnung (14.12.2026): Artikel festlegen, dann per Klick als Rechnung abrechnen; Meetings mit Artikel erscheinen im Shop */}
          <SectionCard title="Abrechnung" icon={Receipt}>
            <ArticleField label="Artikel (z. B. Beratung 60 Min.)" value={d.articleId ?? null} onChange={(v) => set({ articleId: v })} disabled={ro} testId="meeting-article" />
            {rec?.receiptId ? (
              <a href={href(`receipts/${rec.receiptId}`, 'business')} className="mt-3 inline-flex items-center gap-1 text-sm text-[var(--accent)] hover:underline" data-testid="meeting-receipt">
                Abgerechnet – Beleg öffnen
              </a>
            ) : rec && d.articleId ? (
              <Button className="mt-3" size="sm" icon={Receipt} onPress={() => billMeeting({ ...rec, articleId: d.articleId ?? null })} isDisabled={dirty} data-testid="meeting-bill">
                Abrechnen
              </Button>
            ) : (
              <p className="mt-2 text-xs text-[var(--muted)]">Mit Artikel lässt sich das Meeting per Klick als Rechnung abrechnen.</p>
            )}
          </SectionCard>
          {rec ? (
            <SectionCard title="Einladungen" icon={Mail}>
              {rec.inviteUrl ? (
                <p className="text-xs text-[var(--muted)] break-all mb-2" data-testid="meeting-invite-url">
                  {rec.inviteUrl}
                </p>
              ) : null}
              {rec.invites.length === 0 ? <p className="text-sm text-[var(--muted)]">Noch keine Einladung versandt.</p> : null}
              <ul className="space-y-1" data-testid="meeting-invites">
                {rec.invites.map((i, n) => (
                  <li key={n} className="flex items-center gap-2 text-sm">
                    <span className="flex-1 min-w-0 truncate">{i.name ? `${i.name} <${i.email}>` : i.email}</span>
                    <StatusChip tone={i.state === 'sent' ? 'success' : 'danger'}>{i.state === 'sent' ? 'Versandt' : 'Fehlgeschlagen'}</StatusChip>
                  </li>
                ))}
              </ul>
            </SectionCard>
          ) : null}
        </EditorAside>
      </div>
      {rec ? <InviteDialog meeting={rec} open={inviteOpen} onClose={() => setInviteOpen(false)} onSent={apply} /> : null}
    </div>
  );
}
