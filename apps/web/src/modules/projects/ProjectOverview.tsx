import { appointmentOnDay, formatWorkMinutes, type Project, type Task, type Ticket } from '@cmx/contracts';
import { BarChart3, CalendarDays, Inbox, todayIso, useFormat } from '@cmx/core';
import type { ReactNode } from 'react';
import { useApp } from '../../app/context';
import { useLoad } from '../../app/hooks';
import { href, navigate } from '../../app/router';
import { MetricLine, type OverviewTileDef } from '../shared/ModuleOverview';
import { listAll } from './boards';

/** Altversion CMX Projects „Modulübersicht“: Kennzahlen, anstehende Aufgaben bzw. offene Tickets. */
const minutes = formatWorkMinutes;
const Empty = ({ children }: { children: ReactNode }) => <p className="text-sm text-[var(--muted)] py-1">{children}</p>;

function Metrics({ items }: { items: { label: string; value: ReactNode }[] }) {
  return (
    <dl className="grid grid-cols-2 gap-3" data-testid="overview-metrics">
      {items.map((m) => (
        <div key={m.label}>
          <dt className="text-xs text-[var(--muted)]">{m.label}</dt>
          <dd className="text-2xl font-semibold tabular-nums">{m.value}</dd>
        </div>
      ))}
    </dl>
  );
}

function ProjectMetrics({ reloadKey }: { reloadKey: unknown }) {
  const { api } = useApp();
  const { value } = useLoad(async () => ({ projects: await listAll(api.projects, {}), tasks: await listAll(api.tasks, {}), time: await listAll(api.timeEntries, {}) }), [api, reloadKey]);
  if (!value) return <Empty>Wird geladen …</Empty>;
  return (
    <Metrics
      items={[
        { label: 'Aktive Projekte', value: value.projects.filter((p: Project) => p.status === 'in_progress').length },
        { label: 'Offene Aufgaben', value: value.tasks.filter((t: Task) => t.status !== 'done').length },
        { label: 'Abgeschlossen', value: value.projects.filter((p: Project) => p.status === 'done').length },
        // G26: echte Summe aller Zeiteinträge (Aufgaben, Tickets, Projekte)
        { label: 'Erfasste Arbeitszeit', value: minutes(value.time.reduce((s, x) => s + x.minutes, 0)) },
      ]}
    />
  );
}

function TicketMetrics({ reloadKey }: { reloadKey: unknown }) {
  const { api } = useApp();
  const { value } = useLoad(() => listAll(api.tickets, {}), [api, reloadKey]);
  if (!value) return <Empty>Wird geladen …</Empty>;
  return (
    <Metrics
      items={[
        { label: 'Tickets gesamt', value: value.length },
        { label: 'Offene Tickets', value: value.filter((t: Ticket) => t.status !== 'closed').length },
        { label: 'Abgeschlossen', value: value.filter((t: Ticket) => t.status === 'closed').length },
        { label: 'Erfasste Arbeitszeit', value: minutes(value.reduce((s: number, t: Ticket) => s + t.timeSpentMinutes, 0)) },
      ]}
    />
  );
}

/** Anstehende Aufgaben: offene, nach Fälligkeit (ohne Fälligkeit zuletzt). */
function UpcomingTasks({ reloadKey, mod }: { reloadKey: unknown; mod: string }) {
  const { api } = useApp();
  const fmt = useFormat();
  const { value } = useLoad(() => listAll(api.tasks, {}), [api, reloadKey]);
  if (!value) return <Empty>Wird geladen …</Empty>;
  const open = value.filter((t) => t.status !== 'done').sort((a, b) => (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999')).slice(0, 8);
  if (!open.length) return <Empty>Keine offenen Einträge.</Empty>;
  return (
    <ul className="space-y-1.5 text-sm">
      {open.map((t) => (
        <li key={t.id} className="flex items-center gap-2 min-w-0">
          <button type="button" className="truncate text-left hover:text-[var(--accent)] hover:underline flex-1 min-w-0" onClick={() => navigate(href(`tasks/${t.id}`, mod))}>
            {t.title}
          </button>
          <span className="text-xs text-[var(--muted)] tabular-nums whitespace-nowrap">{t.dueDate ? fmt.date(t.dueDate) : '–'}</span>
        </li>
      ))}
    </ul>
  );
}

/** Montag der Woche von `day` und Sonntag (ISO-Datum) */
function weekOf(day: string): [string, string] {
  const d = new Date(`${day}T12:00:00Z`);
  const mon = new Date(d);
  mon.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  const sun = new Date(mon);
  sun.setUTCDate(mon.getUTCDate() + 6);
  return [mon.toISOString().slice(0, 10), sun.toISOString().slice(0, 10)];
}
const plusDays = (day: string, n: number) => {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** G24: Kennzahlenleiste der Aufgaben (auch Kanban und Zeitleiste) – eine Zeile */
function TaskMetricLine({ reloadKey }: { reloadKey: unknown }) {
  const { api } = useApp();
  const { value } = useLoad(() => listAll(api.tasks, {}), [api, reloadKey]);
  if (!value) return null;
  const today = todayIso();
  const open = value.filter((t) => t.status !== 'done');
  return (
    <MetricLine
      items={[
        { label: 'Offen', value: value.filter((t) => t.status === 'open').length, testId: 'm-open' },
        { label: 'In Arbeit', value: value.filter((t) => t.status === 'in_progress').length, testId: 'm-progress' },
        { label: 'Überfällig', value: open.filter((t) => t.dueDate && t.dueDate < today).length, testId: 'm-overdue', tone: open.some((t) => t.dueDate && t.dueDate < today) ? 'danger' : undefined },
        { label: 'Fällig in 7 Tagen', value: open.filter((t) => t.dueDate && t.dueDate >= today && t.dueDate <= plusDays(today, 7)).length, testId: 'm-due' },
        { label: 'Erfasste Zeit', value: minutes(value.reduce((s, t) => s + t.timeSpentMinutes, 0)), testId: 'm-time' },
      ]}
    />
  );
}

/** G24: Kennzahlenleiste des Kalenders – Termine und Fälligkeiten */
function CalendarMetricLine({ reloadKey }: { reloadKey: unknown }) {
  const { api } = useApp();
  const { value } = useLoad(async () => ({ tasks: await listAll(api.tasks, {}), appointments: await listAll(api.appointments, {}) }), [api, reloadKey]);
  if (!value) return null;
  const today = todayIso();
  const [mon, sun] = weekOf(today);
  const open = value.tasks.filter((t) => t.status !== 'done');
  const overdue = open.filter((t) => t.dueDate && t.dueDate < today).length;
  return (
    <MetricLine
      items={[
        { label: 'Termine heute', value: value.appointments.filter((a) => appointmentOnDay(a, today)).length, testId: 'm-today' },
        { label: 'Termine diese Woche', value: value.appointments.filter((a) => a.startDate <= sun && a.endDate >= mon).length, testId: 'm-week' },
        { label: 'Aufgaben fällig diese Woche', value: open.filter((t) => t.dueDate && t.dueDate >= mon && t.dueDate <= sun).length, testId: 'm-due-week' },
        { label: 'Überfällig', value: overdue, testId: 'm-overdue', tone: overdue ? 'danger' : undefined },
      ]}
    />
  );
}

/** Offene Tickets: nach Priorität, dann ältestes zuerst. */
const PRIO: Record<Ticket['priority'], number> = { urgent: 0, high: 1, normal: 2, low: 3 };
function OpenTickets({ reloadKey, mod }: { reloadKey: unknown; mod: string }) {
  const { api } = useApp();
  const fmt = useFormat();
  const { value } = useLoad(() => listAll(api.tickets, {}), [api, reloadKey]);
  if (!value) return <Empty>Wird geladen …</Empty>;
  const open = value.filter((t) => t.status !== 'closed').sort((a, b) => PRIO[a.priority] - PRIO[b.priority] || a.createdAt.localeCompare(b.createdAt)).slice(0, 8);
  if (!open.length) return <Empty>Keine offenen Tickets.</Empty>;
  return (
    <ul className="space-y-1.5 text-sm">
      {open.map((t) => (
        <li key={t.id} className="flex items-center gap-2 min-w-0">
          <button type="button" className="truncate text-left hover:text-[var(--accent)] hover:underline flex-1 min-w-0" onClick={() => navigate(href(`tickets/${t.id}`, mod))}>
            {t.subject}
          </button>
          <span className="text-xs text-[var(--muted)] tabular-nums whitespace-nowrap">{fmt.date(t.createdAt.slice(0, 10))}</span>
        </li>
      ))}
    </ul>
  );
}

const pick = (d: OverviewTileDef[], key: string) => d.filter((t) => t.key === key);
export const projectOverview = (mod: string, reloadKey: unknown) => (d: OverviewTileDef[]): OverviewTileDef[] => [
  { key: 'metrics', label: 'Kennzahlen', icon: BarChart3, render: () => <ProjectMetrics reloadKey={reloadKey} /> },
  { key: 'upcoming', label: 'Anstehende Aufgaben', icon: CalendarDays, render: () => <UpcomingTasks reloadKey={reloadKey} mod={mod} /> },
  ...pick(d, 'recent'),
];
export const taskOverview = (_mod: string, reloadKey: unknown) => (): OverviewTileDef[] => [
  // Original CMX Projects: Kennzahlen und „Anstehende Aufgaben“ auch über Aufgaben, Kanban und Zeitleiste
  { key: 'metrics', label: 'Kennzahlen', icon: BarChart3, render: () => <TaskMetricLine reloadKey={reloadKey} /> },
  { key: 'upcoming', label: 'Anstehende Aufgaben', icon: CalendarDays, render: () => <UpcomingTasks reloadKey={reloadKey} mod={_mod} /> },
];
export const ticketOverview = (mod: string, reloadKey: unknown) => (d: OverviewTileDef[]): OverviewTileDef[] => [
  { key: 'metrics', label: 'Kennzahlen', icon: BarChart3, render: () => <TicketMetrics reloadKey={reloadKey} /> },
  { key: 'open', label: 'Offene Tickets', icon: Inbox, render: () => <OpenTickets reloadKey={reloadKey} mod={mod} /> },
  ...pick(d, 'recent'),
];
export const calendarOverview = (_mod: string, reloadKey: unknown): OverviewTileDef[] => [
  { key: 'metrics', label: 'Kennzahlen', icon: BarChart3, render: () => <CalendarMetricLine reloadKey={reloadKey} /> },
];
