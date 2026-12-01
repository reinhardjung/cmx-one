import type { Project, Task, Ticket } from '@cmx/contracts';
import { AlertTriangle, BarChart3, CalendarDays, Inbox, useFormat } from '@cmx/core';
import type { ReactNode } from 'react';
import { useApp } from '../../app/context';
import { useLoad } from '../../app/hooks';
import { href, navigate } from '../../app/router';
import type { OverviewTileDef } from '../shared/ModuleOverview';
import { listAll } from './boards';

/** Altversion CMX Projects „Modulübersicht“: Kennzahlen, anstehende Aufgaben bzw. offene Tickets. */
const minutes = (m: number) => (m >= 60 ? `${Math.floor(m / 60)} h ${m % 60 ? `${m % 60} min` : ''}`.trim() : `${m} min`);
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
  const { value } = useLoad(async () => ({ projects: await listAll(api.projects, {}), tasks: await listAll(api.tasks, {}) }), [api, reloadKey]);
  if (!value) return <Empty>Wird geladen …</Empty>;
  return (
    <Metrics
      items={[
        { label: 'Aktive Projekte', value: value.projects.filter((p: Project) => p.status === 'in_progress').length },
        { label: 'Offene Aufgaben', value: value.tasks.filter((t: Task) => t.status !== 'done').length },
        { label: 'Abgeschlossen', value: value.projects.filter((p: Project) => p.status === 'done').length },
        { label: 'Erfasste Arbeitszeit', value: minutes(value.tasks.reduce((s: number, t: Task) => s + t.timeSpentMinutes, 0)) },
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

/** Überfällig: offene Aufgaben mit Fälligkeit vor heute, älteste zuerst. */
function OverdueTasks({ reloadKey, mod }: { reloadKey: unknown; mod: string }) {
  const { api } = useApp();
  const fmt = useFormat();
  const { value } = useLoad(() => listAll(api.tasks, {}), [api, reloadKey]);
  if (!value) return <Empty>Wird geladen …</Empty>;
  const today = new Date().toISOString().slice(0, 10);
  const late = value.filter((t) => t.status !== 'done' && t.dueDate && t.dueDate < today).sort((a, b) => a.dueDate!.localeCompare(b.dueDate!)).slice(0, 8);
  if (!late.length) return <Empty>Nichts überfällig.</Empty>;
  return (
    <ul className="space-y-1.5 text-sm">
      {late.map((t) => (
        <li key={t.id} className="flex items-center gap-2 min-w-0">
          <button type="button" className="truncate text-left hover:text-[var(--accent)] hover:underline flex-1 min-w-0" onClick={() => navigate(href(`tasks/${t.id}`, mod, { return: 'calendar' }))}>
            {t.title}
          </button>
          <span className="text-xs text-[var(--danger)] tabular-nums whitespace-nowrap">{fmt.date(t.dueDate!)}</span>
        </li>
      ))}
    </ul>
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
export const taskOverview = (mod: string, reloadKey: unknown) => (d: OverviewTileDef[]): OverviewTileDef[] => [
  { key: 'upcoming', label: 'Anstehende Aufgaben', icon: CalendarDays, render: () => <UpcomingTasks reloadKey={reloadKey} mod={mod} /> },
  ...pick(d, 'recent'),
  ...pick(d, 'count'),
];
export const ticketOverview = (mod: string, reloadKey: unknown) => (d: OverviewTileDef[]): OverviewTileDef[] => [
  { key: 'metrics', label: 'Kennzahlen', icon: BarChart3, render: () => <TicketMetrics reloadKey={reloadKey} /> },
  { key: 'open', label: 'Offene Tickets', icon: Inbox, render: () => <OpenTickets reloadKey={reloadKey} mod={mod} /> },
  ...pick(d, 'recent'),
];
export const calendarOverview = (mod: string, reloadKey: unknown) => (d: OverviewTileDef[]): OverviewTileDef[] => [
  { key: 'upcoming', label: 'Anstehende Aufgaben', icon: CalendarDays, render: () => <UpcomingTasks reloadKey={reloadKey} mod={mod} /> },
  { key: 'overdue', label: 'Überfällig', icon: AlertTriangle, render: () => <OverdueTasks reloadKey={reloadKey} mod={mod} /> },
  { key: 'metrics', label: 'Kennzahlen', icon: BarChart3, render: () => <ProjectMetrics reloadKey={reloadKey} /> },
  ...pick(d, 'recent'),
];
