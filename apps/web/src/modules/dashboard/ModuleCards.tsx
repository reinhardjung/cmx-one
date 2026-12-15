/**
 * G09 Modul-Dashboards: Karten mit alltagsrelevanten Inhalten (statt nur Zählern). Jede Karte lädt ihre Daten
 * selbst und nur mit Leserecht; Berechnungen liegen in @cmx/contracts (dashboards.ts).
 */
import { appointmentsBetween, addDays, businessFigures, contactListName, dueTaskBuckets, MEETING_STATE_TEXT, openTicketsByPriority, projectDeadlines, type Appointment, type CurrencyAmount, type Task, type TileSize } from '@cmx/contracts';
import { AlertTriangle, Archive, ArrowRight, Button, CalendarDays, FolderKanban, formatMoney, Globe, ListChecks, MessagesSquare, StatusChip, Video, Wallet, useFormat, todayIso, notify } from '@cmx/core';
import { useState, type ReactNode } from 'react';
import { useApp, useCan } from '../../app/context';
import { errorMessage, useLoad } from '../../app/hooks';
import { href, navigate } from '../../app/router';
import { startMeetingWith } from '../misc/Meetings';
import { listAll } from '../projects/boards';
import { useSharedLoad } from '../shared/ModuleOverview';
import { Empty, LIMIT, Row, type LeadCard } from './OverviewCards';

const money = (xs: CurrencyAmount[]) => (xs.length ? xs.map((x) => formatMoney(x.amount, x.currency)).join(' · ') : formatMoney(0));
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function Loading<T>({ load, children }: { load: { value: T | null; status: string; error: string }; children: (v: T) => ReactNode }) {
  if (load.status === 'error') return <Empty>Derzeit nicht verfügbar: {load.error}</Empty>;
  if (!load.value) return <Empty>Wird geladen …</Empty>;
  return <>{children(load.value)}</>;
}

const List = ({ children }: { children: ReactNode[] }) => <ul className="divide-y divide-[var(--separator)]">{children}</ul>;
const apptTime = (a: Appointment, day: string, fmtDate: (d: string) => string) => (a.allDay ? (a.startDate < day ? 'ganztägig (läuft)' : 'ganztägig') : a.startDate === day ? `${a.startTime} Uhr` : `${fmtDate(a.startDate)} ${a.startTime}`);

/* ------------------------------------------------------------------------------- Start: Heute */
/* Einheitlich (15.12.2026): jede Liste ist eine eigene Karte, einzeln aus-/einblendbar und verschiebbar */
function TodayAppointmentsBody({ size }: { size: TileSize }) {
  const { api } = useApp();
  const today = todayIso();
  const load = useSharedLoad('dash-appointments', () => listAll(api.appointments, {}), [api]);
  return (
    <Loading load={load}>
      {(all) => {
        const appts = appointmentsBetween(all, today, today);
        return appts.length ? (
          <List>
            {appts.slice(0, LIMIT[size]).map((a) => (
              <Row key={a.id} onOpen={() => navigate(href(`appointments/${a.id}`, 'projects'))} title={a.title} detail={a.location || undefined} right={a.allDay ? 'ganztägig' : a.startTime} />
            ))}
          </List>
        ) : (
          <Empty>Heute keine Termine.</Empty>
        );
      }}
    </Loading>
  );
}

function TodayTasksBody({ size }: { size: TileSize }) {
  const { api } = useApp();
  const fmt = useFormat();
  const today = todayIso();
  const load = useSharedLoad('dash-tasks', () => listAll(api.tasks, {}), [api]);
  return (
    <Loading load={load}>
      {(all) => {
        const due = dueTaskBuckets(all, today);
        const tasks = [...due.overdue, ...due.today];
        return tasks.length ? (
          <List>
            {tasks.slice(0, LIMIT[size]).map((t) => (
              <Row key={t.id} onOpen={() => navigate(href(`tasks/${t.id}`, 'projects'))} title={t.title} detail={t.dueDate! < today ? `überfällig seit ${fmt.date(t.dueDate)}` : 'heute fällig'} danger={t.dueDate! < today} />
            ))}
          </List>
        ) : (
          <Empty>Nichts fällig.</Empty>
        );
      }}
    </Loading>
  );
}

function OpenTicketsBody({ size }: { size: TileSize }) {
  const { api } = useApp();
  const fmt = useFormat();
  const load = useSharedLoad('dash-tickets', () => listAll(api.tickets, {}), [api]);
  return (
    <Loading load={load}>
      {(all) => {
        const tickets = openTicketsByPriority(all);
        return tickets.length ? (
          <List>
            {tickets.slice(0, LIMIT[size]).map((t) => (
              <Row key={t.id} onOpen={() => navigate(href(`tickets/${t.id}`, 'tickets'))} title={t.subject} detail={t.priority === 'urgent' ? 'dringend' : t.priority === 'high' ? 'hoch' : undefined} danger={t.priority === 'urgent'} right={fmt.date(t.createdAt.slice(0, 10))} />
            ))}
          </List>
        ) : (
          <Empty>Keine offenen Tickets.</Empty>
        );
      }}
    </Loading>
  );
}

/* ------------------------------------------------------------------------------- Business */
/** Finanz-Kennzahlen als kleine Kacheln wie die Bereichskacheln (Anzahl gross, Betrag darunter; Klick öffnet Zahlungen) */
export interface SmallTileDef {
  key: string;
  label: string;
  value: ReactNode;
  hint: ReactNode;
  tone?: 'danger';
  onOpen: () => void;
}
export function useFinanceTiles(): SmallTileDef[] {
  const { api } = useApp();
  const can = useCan();
  const today = todayIso();
  const load = useSharedLoad('dash-finance', async () => ({ receipts: can('receipts.read') ? await listAll(api.receipts, {}) : [], tx: can('payments.read') ? await listAll(api.transactions, {}) : [] }), [api]);
  if (!can('receipts.read')) return [];
  const f = load.value ? businessFigures(load.value.receipts, load.value.tx, today) : null;
  const toPayments = () => navigate(href('payments', 'business'));
  const tiles: SmallTileDef[] = [
    { key: 'fin-open', label: 'Offene Rechnungen', value: f ? f.open.count : '…', hint: f ? money(f.open.amount) : '', onOpen: toPayments },
    { key: 'fin-overdue', label: 'Überfällige Rechnungen', value: f ? f.overdue.count : '…', hint: f ? money(f.overdue.amount) : '', tone: f && f.overdue.count ? 'danger' : undefined, onOpen: toPayments },
  ];
  if (can('payments.read')) tiles.push({ key: 'fin-unassigned', label: 'Nicht zugeordnete Zahlungen', value: f ? f.unassigned.count : '…', hint: f ? money(f.unassigned.amount) : '', onOpen: () => navigate(href('payments', 'business', { tab: 'transactions' })) });
  return tiles;
}

function RevenueBody() {
  const { api } = useApp();
  const can = useCan();
  const today = todayIso();
  const load = useSharedLoad('dash-finance', async () => ({ receipts: can('receipts.read') ? await listAll(api.receipts, {}) : [], tx: can('payments.read') ? await listAll(api.transactions, {}) : [] }), [api]);
  const monthName = new Date(`${today}T12:00:00Z`).toLocaleDateString('de-CH', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  return (
    <Loading load={load}>
      {(v) => {
        const f = businessFigures(v.receipts, v.tx, today);
        return (
          <table className="w-full text-sm" data-testid="fin-revenue">
            <caption className="sr-only">Umsatz fakturiert und eingegangen</caption>
            <thead>
              <tr className="text-xs text-[var(--muted)]">
                <th scope="col" className="text-left font-medium py-1">
                  Zeitraum
                </th>
                <th scope="col" className="text-right font-medium py-1">
                  fakturiert
                </th>
                <th scope="col" className="text-right font-medium py-1">
                  eingegangen
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--separator)]">
              {(
                [
                  ['month', monthName, f.month],
                  ['year', `Jahr ${today.slice(0, 4)}`, f.year],
                ] as const
              ).map(([k, label, p]) => (
                <tr key={k}>
                  <th scope="row" className="text-left font-normal py-1.5">
                    {label}
                  </th>
                  <td className="text-right tabular-nums font-medium py-1.5" data-testid={`fin-${k}-invoiced`}>
                    {money(p.invoiced)}
                  </td>
                  <td className="text-right tabular-nums font-medium py-1.5" data-testid={`fin-${k}-received`}>
                    {money(p.received)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        );
      }}
    </Loading>
  );
}

function LentInventoryBody({ size }: { size: TileSize }) {
  const { api } = useApp();
  const can = useCan();
  const fmt = useFormat();
  const load = useLoad(async () => {
    const items = (await listAll(api.inventory, {})).filter((i) => i.partStatus === 'lent' && !i.archived && !i.deletedAt);
    const contacts = can('contacts.read') && items.some((i) => i.contactId) ? await listAll(api.contacts, {}) : [];
    return { items, contacts };
  }, [api]);
  return (
    <Loading load={load}>
      {(v) => {
        if (!v.items.length) return <Empty>Nichts verliehen.</Empty>;
        const who = (id: string | null) => {
          const c = id ? v.contacts.find((x) => x.id === id) : undefined;
          return c ? contactListName(c) : '';
        };
        return (
          <>
            <p className="text-xs text-[var(--muted)]" data-testid="lent-count">
              {plural(v.items.length, 'Teil verliehen', 'Teile verliehen')}
            </p>
            <List>
              {v.items.slice(0, LIMIT[size]).map((i) => (
                <Row key={i.id} onOpen={() => navigate(href(`inventory/${i.id}`, 'business'))} title={i.name} detail={[i.inventoryNumber, who(i.contactId) && `bei ${who(i.contactId)}`].filter(Boolean).join(' · ')} right={fmt.date(i.updatedAt.slice(0, 10))} />
              ))}
            </List>
          </>
        );
      }}
    </Loading>
  );
}

/* ------------------------------------------------------------------------------- Projekte */
function DueTasksList({ size, which }: { size: TileSize; which: 'overdue' | 'week' }) {
  const { api } = useApp();
  const fmt = useFormat();
  const today = todayIso();
  const load = useSharedLoad('dash-tasks', () => listAll(api.tasks, {}), [api]);
  const row = (t: Task) => <Row key={t.id} onOpen={() => navigate(href(`tasks/${t.id}`, 'projects'))} title={t.title} detail={t.isMilestone ? 'Meilenstein' : undefined} right={t.dueDate === today ? 'heute' : fmt.date(t.dueDate)} danger={t.dueDate! < today} />;
  return (
    <Loading load={load}>
      {(tasks) => {
        const b = dueTaskBuckets(tasks, today);
        const list = which === 'overdue' ? b.overdue : [...b.today, ...b.week];
        return (
          <div data-testid={which === 'overdue' ? 'due-overdue' : 'due-week'}>
            {list.length ? <List>{list.slice(0, LIMIT[size]).map(row)}</List> : <Empty>{which === 'overdue' ? 'Nichts überfällig.' : 'Diese Woche ist nichts mehr fällig.'}</Empty>}
          </div>
        );
      }}
    </Loading>
  );
}

function ProjectDeadlinesBody({ size }: { size: TileSize }) {
  const { api } = useApp();
  const fmt = useFormat();
  const today = todayIso();
  const load = useLoad(() => listAll(api.projects, {}), [api]);
  return (
    <Loading load={load}>
      {(projects) => {
        const list = projectDeadlines(projects);
        if (!list.length) return <Empty>Keine offenen Projekte mit Fälligkeit.</Empty>;
        return (
          <List>
            {list.slice(0, LIMIT[size]).map((p) => (
              <Row key={p.id} onOpen={() => navigate(href(`projects/${p.id}`, 'projects'))} title={p.name} detail={`${p.progress} %${p.dueDate! < today ? ' · überfällig' : ''}`} right={fmt.date(p.dueDate)} danger={p.dueDate! < today} />
            ))}
          </List>
        );
      }}
    </Loading>
  );
}

/* ------------------------------------------------------------------------------- Meeting */
function useMeetingAgenda() {
  const { api } = useApp();
  const can = useCan();
  return useSharedLoad('dash-meeting', async () => ({ appointments: can('tasks.read') ? await listAll(api.appointments, {}) : [], meetings: await api.meetings.list() }), [api]);
}

function MeetingTodayBody({ size }: { size: TileSize }) {
  const { api } = useApp();
  const can = useCan();
  const fmt = useFormat();
  const today = todayIso();
  const [busy, setBusy] = useState(false);
  const load = useMeetingAgenda();
  const start = async () => {
    setBusy(true);
    try {
      await startMeetingWith(api, null, { path: 'dashboard', module: 'meeting' });
    } catch (e) {
      notify.error('Meeting nicht gestartet', errorMessage(e));
      setBusy(false);
    }
  };
  return (
    <div className="space-y-3">
      <Button variant="primary" size="sm" icon={Video} onPress={() => void start()} isPending={busy} isDisabled={!can('contacts.write')} data-testid="dash-meeting-start">
        Meeting starten
      </Button>
      <Loading load={load}>
        {(v) => {
          const running = v.meetings.filter((m) => m.state === 'running');
          const todays = appointmentsBetween(v.appointments, today, today);
          const rows = [
            ...running.map((m) => <Row key={m.id} onOpen={() => navigate(href('meeting-call', 'meeting', { id: m.id }))} title={m.title} detail="Läuft gerade · Beitreten" />),
            ...todays.slice(0, LIMIT[size]).map((a) => (
              <Row key={a.id} onOpen={() => navigate(a.meetingId ? href(`meetings/${a.meetingId}`, 'meeting') : href(`appointments/${a.id}`, 'projects'))} title={a.title} detail={[apptTime(a, today, fmt.date), a.meetingId ? 'Meeting' : a.location].filter(Boolean).join(' · ')} />
            )),
          ];
          return <div data-testid="meeting-today">{rows.length ? <List>{rows}</List> : <Empty>Heute keine Termine.</Empty>}</div>;
        }}
      </Loading>
    </div>
  );
}

function MeetingNextBody({ size }: { size: TileSize }) {
  const fmt = useFormat();
  const today = todayIso();
  const load = useMeetingAgenda();
  return (
    <Loading load={load}>
      {(v) => {
        const next = appointmentsBetween(v.appointments, today, addDays(today, 7)).filter((a) => a.startDate > today);
        const linked = new Set(v.appointments.map((a) => a.meetingId).filter(Boolean));
        const planned = v.meetings.filter((m) => m.state === 'planned' && !linked.has(m.id) && m.plannedAt && m.plannedAt.slice(0, 10) >= today).sort((a, b) => a.plannedAt!.localeCompare(b.plannedAt!));
        const rows = [
          ...next.slice(0, LIMIT[size]).map((a) => (
            <Row key={a.id} onOpen={() => navigate(a.meetingId ? href(`meetings/${a.meetingId}`, 'meeting') : href(`appointments/${a.id}`, 'projects'))} title={a.title} detail={[apptTime(a, today, fmt.date), a.meetingId ? 'Meeting' : a.location].filter(Boolean).join(' · ')} />
          )),
          ...planned.slice(0, LIMIT[size]).map((m) => <Row key={m.id} onOpen={() => navigate(href(`meetings/${m.id}`, 'meeting'))} title={m.title} detail={`${MEETING_STATE_TEXT.planned} · Meeting`} right={fmt.dateTime(m.plannedAt!)} />),
        ];
        return <div data-testid="meeting-next">{rows.length ? <List>{rows}</List> : <Empty>Keine weiteren Termine.</Empty>}</div>;
      }}
    </Loading>
  );
}

function RecentCallsBody({ size }: { size: TileSize }) {
  const { api } = useApp();
  const fmt = useFormat();
  const load = useLoad(() => api.meetings.list(), [api]);
  return (
    <Loading load={load}>
      {(meetings) => {
        const ended = meetings.filter((m) => m.state === 'ended' && m.endedAt).sort((a, b) => b.endedAt!.localeCompare(a.endedAt!));
        if (!ended.length) return <Empty>Noch keine Gespräche.</Empty>;
        return (
          <List>
            {ended.slice(0, LIMIT[size]).map((m) => (
              <Row
                key={m.id}
                onOpen={() => navigate(href(`meetings/${m.id}`, 'meeting'))}
                title={m.title}
                detail={[m.durationMinutes != null ? `${m.durationMinutes} min` : '', m.contactIds.length ? plural(m.contactIds.length, 'Kontakt', 'Kontakte') : ''].filter(Boolean).join(' · ')}
                right={fmt.date(m.endedAt!.slice(0, 10))}
              />
            ))}
          </List>
        );
      }}
    </Loading>
  );
}

/* ------------------------------------------------------------------------------- Server */
function MonitoringBody({ size }: { size: TileSize }) {
  const { api } = useApp();
  const can = useCan();
  const load = useLoad(
    async () => ({
      servers: can('servers.read') ? await listAll(api.servers, {}) : [],
      instances: can('instances.read') ? await listAll(api.instances, {}) : [],
      incidents: can('settings.manage') ? await api.alarms.incidents().catch(() => []) : [],
    }),
    [api],
  );
  return (
    <Loading load={load}>
      {(v) => {
        const tone = (s: string) => (s === 'error' || s === 'critical' ? 'danger' : 'warning') as 'danger' | 'warning';
        const rows: { key: string; title: string; kind: string; state: string; label: string; open: () => void }[] = [
          ...v.incidents.filter((i) => i.state === 'firing').map((i) => ({ key: `i-${i.id}`, title: i.summary, kind: 'Alarm', state: i.severity, label: i.severity === 'critical' ? 'Kritisch' : i.severity === 'warning' ? 'Warnung' : 'Hinweis', open: () => navigate(href('alarms', 'server')) })),
          ...v.servers.filter((s) => s.status === 'error' || s.status === 'warning').map((s) => ({ key: `s-${s.id}`, title: s.name, kind: 'Server', state: s.status, label: s.status === 'error' ? 'Fehler' : 'Warnung', open: () => navigate(href(`servers/${s.id}`, 'server')) })),
          ...v.instances.filter((s) => s.status === 'error' || s.status === 'warning').map((s) => ({ key: `n-${s.id}`, title: s.name, kind: 'Instanz', state: s.status, label: s.status === 'error' ? 'Fehler' : 'Warnung', open: () => navigate(href(`instances/${s.id}`, 'server')) })),
        ].sort((a, b) => (a.state === 'error' || a.state === 'critical' ? 0 : 1) - (b.state === 'error' || b.state === 'critical' ? 0 : 1));
        if (!rows.length) return <Empty>Keine Warnungen – alles meldet „aktiv“.</Empty>;
        return (
          <List>
            {rows.slice(0, LIMIT[size]).map((r) => (
              <li key={r.key} className="py-1.5 flex items-center gap-2 text-sm min-w-0" data-testid="monitoring-row">
                <button type="button" className="font-medium truncate text-left hover:underline min-w-0" onClick={r.open}>
                  {r.title}
                </button>
                <span className="text-xs text-[var(--muted)]">{r.kind}</span>
                <span className="ml-auto shrink-0">
                  <StatusChip tone={tone(r.state)} dot>
                    {r.label}
                  </StatusChip>
                </span>
              </li>
            ))}
          </List>
        );
      }}
    </Loading>
  );
}

function LastBackupBody() {
  const { api } = useApp();
  const fmt = useFormat();
  const load = useLoad(() => api.backup.overview(), [api]);
  return (
    <Loading load={load}>
      {(o) => {
        const last = [...o.snapshots].sort((a, b) => b.at.localeCompare(a.at))[0];
        if (o.configured === false || (!o.lastRunAt && !last))
          return (
            <div data-testid="backup-state" data-state="none">
              <Empty>Noch keine Sicherung gelaufen.</Empty>
              <Button size="sm" variant="ghost" onPress={() => navigate(href('backup', 'backup'))}>
                Sicherung einrichten <ArrowRight size={14} aria-hidden />
              </Button>
            </div>
          );
        const ok = !last || last.status === 'ok';
        return (
          <div className="space-y-2 text-sm" data-testid="backup-state" data-state={ok ? 'ok' : 'failed'}>
            <div className="flex items-center gap-2">
              <StatusChip tone={ok ? 'success' : 'danger'} dot>
                {ok ? 'Erfolgreich' : 'Fehlgeschlagen'}
              </StatusChip>
              <span className="tabular-nums" data-testid="backup-last">
                {fmt.dateTime(last?.at ?? o.lastRunAt!)}
              </span>
            </div>
            <p className="text-[var(--muted)]">
              {plural(o.snapshots.length, 'Snapshot', 'Snapshots')}
              {o.schedule ? ` · Zeitplan: ${o.schedule}` : ''}
            </p>
            <Button size="sm" variant="ghost" onPress={() => navigate(href('backup', 'backup'))}>
              Zur Sicherung <ArrowRight size={14} aria-hidden />
            </Button>
          </div>
        );
      }}
    </Loading>
  );
}

/** Modulkarten mit Leserecht – je Karte genau ein Inhalt (einheitlich, 15.12.2026) */
export function useModuleCards(): LeadCard[] {
  const can = useCan();
  const cards: (LeadCard & { need: boolean })[] = [
    { key: 'todayAppointments', title: 'Termine heute', icon: CalendarDays, need: can('tasks.read'), render: (s) => <TodayAppointmentsBody size={s} /> },
    { key: 'todayTasks', title: 'Fällige Aufgaben', icon: ListChecks, hint: 'Überfällig und heute fällig', need: can('tasks.read'), render: (s) => <TodayTasksBody size={s} /> },
    { key: 'openTickets', title: 'Offene Tickets', icon: MessagesSquare, need: can('tickets.read'), render: (s) => <OpenTicketsBody size={s} /> },
    { key: 'revenue', title: 'Umsatz', icon: Wallet, hint: 'Fakturiert und eingegangen', need: can('receipts.read'), render: () => <RevenueBody /> },
    { key: 'lentInventory', title: 'Verliehenes Inventar', icon: Globe, need: can('inventory.read'), render: (s) => <LentInventoryBody size={s} /> },
    { key: 'overdueTasks', title: 'Überfällige Aufgaben', icon: ListChecks, need: can('tasks.read'), render: (s) => <DueTasksList size={s} which="overdue" /> },
    { key: 'weekTasks', title: 'Diese Woche fällig', icon: ListChecks, need: can('tasks.read'), render: (s) => <DueTasksList size={s} which="week" /> },
    { key: 'projectDeadlines', title: 'Nächste Projektfälligkeiten', icon: FolderKanban, need: can('projects.read'), render: (s) => <ProjectDeadlinesBody size={s} /> },
    { key: 'meetingToday', title: 'Heute', icon: Video, hint: 'Laufende Meetings und Termine heute', need: can('contacts.read'), render: (s) => <MeetingTodayBody size={s} /> },
    { key: 'meetingNext', title: 'Nächste 7 Tage', icon: CalendarDays, hint: 'Termine und geplante Meetings', need: can('contacts.read'), render: (s) => <MeetingNextBody size={s} /> },
    { key: 'recentCalls', title: 'Letzte Gespräche', icon: MessagesSquare, need: can('contacts.read'), render: (s) => <RecentCallsBody size={s} /> },
    { key: 'monitoring', title: 'Überwachungswarnungen', icon: AlertTriangle, hint: 'Server, Instanzen und Alarme', need: can('servers.read') || can('instances.read'), render: (s) => <MonitoringBody size={s} /> },
    { key: 'lastBackup', title: 'Letzte Sicherung', icon: Archive, need: can('backup.read'), render: () => <LastBackupBody /> },
  ];
  return cards.filter((c) => c.need);
}
