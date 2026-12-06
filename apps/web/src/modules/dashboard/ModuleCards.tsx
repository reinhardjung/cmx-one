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
import { Empty, LIMIT, Row, type LeadCard } from './OverviewCards';
import type { TileKey } from './tiles';

const money = (xs: CurrencyAmount[]) => (xs.length ? xs.map((x) => formatMoney(x.amount, x.currency)).join(' · ') : formatMoney(0));
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function Loading<T>({ load, children }: { load: { value: T | null; status: string; error: string }; children: (v: T) => ReactNode }) {
  if (load.status === 'error') return <Empty>Derzeit nicht verfügbar: {load.error}</Empty>;
  if (!load.value) return <Empty>Wird geladen …</Empty>;
  return <>{children(load.value)}</>;
}

function Section({ title, count, testId, tone, children }: { title: string; count?: number; testId: string; tone?: 'danger'; children: ReactNode }) {
  return (
    <section className="min-w-0" data-testid={testId}>
      <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--muted)] flex items-center gap-2">
        {title}
        {count !== undefined ? (
          <span className={`tabular-nums normal-case tracking-normal ${tone === 'danger' && count ? 'text-[var(--danger)]' : ''}`} data-testid={`${testId}-count`}>
            {count}
          </span>
        ) : null}
      </h3>
      {children}
    </section>
  );
}
const List = ({ children }: { children: ReactNode[] }) => <ul className="divide-y divide-[var(--separator)]">{children}</ul>;
const apptTime = (a: Appointment, day: string, fmtDate: (d: string) => string) => (a.allDay ? (a.startDate < day ? 'ganztägig (läuft)' : 'ganztägig') : a.startDate === day ? `${a.startTime} Uhr` : `${fmtDate(a.startDate)} ${a.startTime}`);

/* ------------------------------------------------------------------------------- Start: Heute */
function TodayBody({ size }: { size: TileSize }) {
  const { api } = useApp();
  const can = useCan();
  const fmt = useFormat();
  const today = todayIso();
  const load = useLoad(
    async () => ({
      appointments: can('tasks.read') ? await listAll(api.appointments, {}) : null,
      tasks: can('tasks.read') ? await listAll(api.tasks, {}) : null,
      tickets: can('tickets.read') ? await listAll(api.tickets, {}) : null,
    }),
    [api],
  );
  const n = LIMIT[size];
  return (
    <Loading load={load}>
      {(v) => {
        const appts = v.appointments ? appointmentsBetween(v.appointments, today, today) : [];
        const due = v.tasks ? dueTaskBuckets(v.tasks, today) : null;
        const tasks = due ? [...due.overdue, ...due.today] : [];
        const tickets = v.tickets ? openTicketsByPriority(v.tickets) : [];
        return (
          <div className="grid gap-4 md:grid-cols-3">
            {v.appointments ? (
              <Section title="Termine heute" count={appts.length} testId="today-appointments">
                {appts.length ? (
                  <List>
                    {appts.slice(0, n).map((a) => (
                      <Row key={a.id} onOpen={() => navigate(href(`appointments/${a.id}`, 'projects'))} title={a.title} detail={a.location || undefined} right={a.allDay ? 'ganztägig' : a.startTime} />
                    ))}
                  </List>
                ) : (
                  <Empty>Heute keine Termine.</Empty>
                )}
              </Section>
            ) : null}
            {due ? (
              <Section title="Fällige Aufgaben" count={tasks.length} testId="today-tasks" tone={due.overdue.length ? 'danger' : undefined}>
                {tasks.length ? (
                  <List>
                    {tasks.slice(0, n).map((t) => (
                      <Row key={t.id} onOpen={() => navigate(href(`tasks/${t.id}`, 'projects'))} title={t.title} detail={t.dueDate! < today ? `überfällig seit ${fmt.date(t.dueDate)}` : 'heute fällig'} danger={t.dueDate! < today} />
                    ))}
                  </List>
                ) : (
                  <Empty>Nichts fällig.</Empty>
                )}
              </Section>
            ) : null}
            {v.tickets ? (
              <Section title="Offene Tickets" count={tickets.length} testId="today-tickets">
                {tickets.length ? (
                  <List>
                    {tickets.slice(0, n).map((t) => (
                      <Row key={t.id} onOpen={() => navigate(href(`tickets/${t.id}`, 'tickets'))} title={t.subject} detail={t.priority === 'urgent' ? 'dringend' : t.priority === 'high' ? 'hoch' : undefined} danger={t.priority === 'urgent'} right={fmt.date(t.createdAt.slice(0, 10))} />
                    ))}
                  </List>
                ) : (
                  <Empty>Keine offenen Tickets.</Empty>
                )}
              </Section>
            ) : null}
          </div>
        );
      }}
    </Loading>
  );
}

/* ------------------------------------------------------------------------------- Business */
function Figure({ label, count, amount, testId, tone, onOpen }: { label: string; count: number; amount: string; testId: string; tone?: 'danger'; onOpen: () => void }) {
  return (
    <button type="button" onClick={onOpen} className="text-left rounded-xl bg-[var(--default)]/60 hover:bg-[var(--default)] px-3 py-2.5 min-w-0" data-testid={testId}>
      <span className="block text-xs text-[var(--muted)]">{label}</span>
      <span className={`block text-2xl font-semibold tabular-nums ${tone === 'danger' && count ? 'text-[var(--danger)]' : ''}`} data-testid={`${testId}-count`}>
        {count}
      </span>
      <span className="block text-sm tabular-nums text-[var(--muted)] truncate" data-testid={`${testId}-amount`}>
        {amount}
      </span>
    </button>
  );
}

function FinanceBody() {
  const { api } = useApp();
  const can = useCan();
  const today = todayIso();
  const load = useLoad(async () => ({ receipts: await listAll(api.receipts, {}), tx: can('payments.read') ? await listAll(api.transactions, {}) : [] }), [api]);
  const monthName = new Date(`${today}T12:00:00Z`).toLocaleDateString('de-CH', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  return (
    <Loading load={load}>
      {(v) => {
        const f = businessFigures(v.receipts, v.tx, today);
        const toPayments = () => navigate(href('payments', 'business'));
        return (
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-3">
              <Figure label="Offene Rechnungen" count={f.open.count} amount={money(f.open.amount)} testId="fin-open" onOpen={toPayments} />
              <Figure label="davon überfällig" count={f.overdue.count} amount={money(f.overdue.amount)} testId="fin-overdue" tone="danger" onOpen={toPayments} />
              {can('payments.read') ? <Figure label="Nicht zugeordnete Zahlungen" count={f.unassigned.count} amount={money(f.unassigned.amount)} testId="fin-unassigned" onOpen={() => navigate(href('payments', 'business', { tab: 'transactions' }))} /> : null}
            </div>
            {/* Umsatz fakturiert und eingegangen nebeneinander */}
            <table className="w-full text-sm" data-testid="fin-revenue">
              <caption className="sr-only">Umsatz fakturiert und eingegangen</caption>
              <thead>
                <tr className="text-xs text-[var(--muted)]">
                  <th scope="col" className="text-left font-medium py-1">
                    Umsatz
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
          </div>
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
function DueTasksBody({ size }: { size: TileSize }) {
  const { api } = useApp();
  const fmt = useFormat();
  const today = todayIso();
  const load = useLoad(() => listAll(api.tasks, {}), [api]);
  const n = LIMIT[size];
  const row = (t: Task) => <Row key={t.id} onOpen={() => navigate(href(`tasks/${t.id}`, 'projects'))} title={t.title} detail={t.isMilestone ? 'Meilenstein' : undefined} right={t.dueDate === today ? 'heute' : fmt.date(t.dueDate)} danger={t.dueDate! < today} />;
  return (
    <Loading load={load}>
      {(tasks) => {
        const b = dueTaskBuckets(tasks, today);
        const week = [...b.today, ...b.week];
        return (
          <div className="grid gap-4 md:grid-cols-2">
            <Section title="Überfällig" count={b.overdue.length} testId="due-overdue" tone="danger">
              {b.overdue.length ? <List>{b.overdue.slice(0, n).map(row)}</List> : <Empty>Nichts überfällig.</Empty>}
            </Section>
            <Section title="Diese Woche fällig" count={week.length} testId="due-week">
              {week.length ? <List>{week.slice(0, n).map(row)}</List> : <Empty>Diese Woche ist nichts mehr fällig.</Empty>}
            </Section>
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
function MeetingAgendaBody({ size }: { size: TileSize }) {
  const { api } = useApp();
  const can = useCan();
  const fmt = useFormat();
  const today = todayIso();
  const [busy, setBusy] = useState(false);
  const load = useLoad(async () => ({ appointments: can('tasks.read') ? await listAll(api.appointments, {}) : [], meetings: await api.meetings.list() }), [api]);
  const start = async () => {
    setBusy(true);
    try {
      await startMeetingWith(api, null, { path: 'dashboard', module: 'meeting' });
    } catch (e) {
      notify.error('Videokonferenz nicht gestartet', errorMessage(e));
      setBusy(false);
    }
  };
  return (
    <div className="space-y-3">
      <Button variant="primary" size="sm" icon={Video} onPress={() => void start()} isPending={busy} isDisabled={!can('contacts.write')} data-testid="dash-meeting-start">
        Videokonferenz starten
      </Button>
      <Loading load={load}>
        {(v) => {
          const running = v.meetings.filter((m) => m.state === 'running');
          const appts = appointmentsBetween(v.appointments, today, addDays(today, 7));
          const todays = appts.filter((a) => a.startDate <= today);
          const next = appts.filter((a) => a.startDate > today);
          // geplante Konferenzen ohne Termin (mit Termin erscheinen sie dort)
          const linked = new Set(v.appointments.map((a) => a.meetingId).filter(Boolean));
          const planned = v.meetings.filter((m) => m.state === 'planned' && !linked.has(m.id) && m.plannedAt && m.plannedAt.slice(0, 10) >= today).sort((a, b) => a.plannedAt!.localeCompare(b.plannedAt!));
          const apptRow = (a: Appointment) => (
            <Row
              key={a.id}
              onOpen={() => navigate(a.meetingId ? href(`meetings/${a.meetingId}`, 'meeting') : href(`appointments/${a.id}`, 'projects'))}
              title={a.title}
              detail={[apptTime(a, today, fmt.date), a.meetingId ? 'Videokonferenz' : a.location].filter(Boolean).join(' · ')}
            />
          );
          return (
            <div className="space-y-3">
              {running.length ? (
                <Section title="Läuft gerade" testId="meeting-running">
                  <List>
                    {running.map((m) => (
                      <Row key={m.id} onOpen={() => navigate(href('meeting-call', 'meeting', { id: m.id }))} title={m.title} detail="Beitreten" />
                    ))}
                  </List>
                </Section>
              ) : null}
              <Section title="Heute" count={todays.length} testId="meeting-today">
                {todays.length ? <List>{todays.slice(0, LIMIT[size]).map(apptRow)}</List> : <Empty>Heute keine Termine.</Empty>}
              </Section>
              <Section title="Nächste 7 Tage" count={next.length + planned.length} testId="meeting-next">
                {next.length || planned.length ? (
                  <List>
                    {[
                      ...next.slice(0, LIMIT[size]).map(apptRow),
                      ...planned.slice(0, LIMIT[size]).map((m) => <Row key={m.id} onOpen={() => navigate(href(`meetings/${m.id}`, 'meeting'))} title={m.title} detail={`${MEETING_STATE_TEXT.planned} · Videokonferenz`} right={fmt.dateTime(m.plannedAt!)} />),
                    ]}
                  </List>
                ) : (
                  <Empty>Keine weiteren Termine.</Empty>
                )}
              </Section>
            </div>
          );
        }}
      </Loading>
    </div>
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

/** Modulkarten mit Leserecht; `top` = über den Zählerkacheln (Start: Heute, Business: Finanzen, Projekte: Anstehende Aufgaben). */
export const TOP_CARDS: readonly TileKey[] = ['today', 'finance', 'dueTasks'];
export function useModuleCards(): LeadCard[] {
  const can = useCan();
  const cards: (LeadCard & { need: boolean })[] = [
    { key: 'today', title: 'Heute', icon: CalendarDays, hint: 'Termine, fällige Aufgaben und offene Tickets', need: can('tasks.read') || can('tickets.read'), render: (s) => <TodayBody size={s} /> },
    { key: 'finance', title: 'Finanzen', icon: Wallet, hint: 'Offene Rechnungen, Umsatz und Zahlungseingänge', need: can('receipts.read'), render: () => <FinanceBody /> },
    { key: 'lentInventory', title: 'Verliehenes Inventar', icon: Globe, need: can('inventory.read'), render: (s) => <LentInventoryBody size={s} /> },
    { key: 'dueTasks', title: 'Anstehende Aufgaben', icon: ListChecks, hint: 'Überfällig und diese Woche fällig', need: can('tasks.read'), render: (s) => <DueTasksBody size={s} /> },
    { key: 'projectDeadlines', title: 'Nächste Projektfälligkeiten', icon: FolderKanban, need: can('projects.read'), render: (s) => <ProjectDeadlinesBody size={s} /> },
    { key: 'meetingAgenda', title: 'Heute und demnächst', icon: Video, hint: 'Termine heute und in den nächsten 7 Tagen', need: can('contacts.read'), render: (s) => <MeetingAgendaBody size={s} /> },
    { key: 'recentCalls', title: 'Letzte Gespräche', icon: MessagesSquare, need: can('contacts.read'), render: (s) => <RecentCallsBody size={s} /> },
    { key: 'monitoring', title: 'Überwachungswarnungen', icon: AlertTriangle, hint: 'Server, Instanzen und Alarme', need: can('servers.read') || can('instances.read'), render: (s) => <MonitoringBody size={s} /> },
    { key: 'lastBackup', title: 'Letzte Sicherung', icon: Archive, need: can('backup.read'), render: () => <LastBackupBody /> },
  ];
  return cards.filter((c) => c.need);
}
