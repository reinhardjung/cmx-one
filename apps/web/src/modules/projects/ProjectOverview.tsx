import { appointmentOnDay, formatWorkMinutes, type Project, type Task, type Ticket } from '@cmx/contracts';
import { CalendarDays, Inbox, todayIso, useFormat } from '@cmx/core';
import type { ReactNode } from 'react';
import { useApp } from '../../app/context';
import { useLoad } from '../../app/hooks';
import { href, navigate } from '../../app/router';
import { openTile, span, tileHere } from '../../app/tile-filters';
import { statTile, useSharedLoad, type OverviewTileDef } from '../shared/ModuleOverview';
import { listAll } from './boards';

/** Altversion CMX Projects „Modulübersicht“: Kennzahlen, anstehende Aufgaben bzw. offene Tickets. */
const minutes = formatWorkMinutes;
const Empty = ({ children }: { children: ReactNode }) => <p className="text-sm text-[var(--muted)] py-1">{children}</p>;



/** Anstehende Aufgaben: offene, nach Fälligkeit (ohne Fälligkeit zuletzt). */
function UpcomingTasks({ reloadKey, mod }: { reloadKey: unknown; mod: string }) {
  const { api } = useApp();
  const fmt = useFormat();
  const { value } = useLoad(() => listAll(api.tasks, {}), [api, reloadKey]);
  if (!value) return <Empty>Wird geladen …</Empty>;
  const open = value.filter((t) => t.status !== 'done').sort((a, b) => (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999')).slice(0, 6);
  if (!open.length) return <Empty>Keine offenen Einträge.</Empty>;
  return (
    <ul className="divide-y divide-[var(--separator)]">
      {open.map((t) => (
        <li key={t.id} className="py-1.5 flex items-center gap-2 text-sm min-w-0">
          <button type="button" data-entry="" className="font-medium truncate text-left hover:underline min-w-0 flex-1" onClick={() => navigate(href(`tasks/${t.id}`, mod))}>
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



/** Offene Tickets: nach Priorität, dann ältestes zuerst. */
const PRIO: Record<Ticket['priority'], number> = { urgent: 0, high: 1, normal: 2, low: 3 };
function OpenTickets({ reloadKey, mod }: { reloadKey: unknown; mod: string }) {
  const { api } = useApp();
  const fmt = useFormat();
  const { value } = useLoad(() => listAll(api.tickets, {}), [api, reloadKey]);
  if (!value) return <Empty>Wird geladen …</Empty>;
  const open = value.filter((t) => t.status !== 'closed').sort((a, b) => PRIO[a.priority] - PRIO[b.priority] || a.createdAt.localeCompare(b.createdAt)).slice(0, 6);
  if (!open.length) return <Empty>Keine offenen Tickets.</Empty>;
  return (
    <ul className="divide-y divide-[var(--separator)]">
      {open.map((t) => (
        <li key={t.id} className="py-1.5 flex items-center gap-2 text-sm min-w-0">
          <button type="button" data-entry="" className="font-medium truncate text-left hover:underline min-w-0 flex-1" onClick={() => navigate(href(`tickets/${t.id}`, mod))}>
            {t.subject}
          </button>
          <span className="text-xs text-[var(--muted)] tabular-nums whitespace-nowrap">{fmt.date(t.createdAt.slice(0, 10))}</span>
        </li>
      ))}
    </ul>
  );
}

/* Kennzahlen: je Zahl eine eigene kleine Kachel (Entscheid 15.12.2026); die Kacheln teilen sich die Abfragen */
const useTasks = (rk: unknown) => {
  const { api } = useApp();
  return useSharedLoad(`tasks:${String(rk)}`, () => listAll(api.tasks, {}), [api, rk]).value;
};
const useProjectsAll = (rk: unknown) => {
  const { api } = useApp();
  return useSharedLoad(`projects:${String(rk)}`, () => listAll(api.projects, {}), [api, rk]).value;
};
const useTimeAll = (rk: unknown) => {
  const { api } = useApp();
  return useSharedLoad(`time:${String(rk)}`, () => listAll(api.timeEntries, {}), [api, rk]).value;
};
const useTicketsAll = (rk: unknown) => {
  const { api } = useApp();
  return useSharedLoad(`tickets:${String(rk)}`, () => listAll(api.tickets, {}), [api, rk]).value;
};
const useAppointmentsAll = (rk: unknown) => {
  const { api } = useApp();
  return useSharedLoad(`appointments:${String(rk)}`, () => listAll(api.appointments, {}), [api, rk]).value;
};
const openTasks = (v: Task[]) => v.filter((t) => t.status !== 'done');

const projectStats = (rk: unknown): OverviewTileDef[] => [
  statTile('m-active', 'Aktive Projekte', () => { const v = useProjectsAll(rk); return v ? { value: v.filter((p: Project) => p.status === 'in_progress').length } : null; }, undefined, tileHere('status:in_progress')),
  statTile('m-open-tasks', 'Offene Aufgaben', () => { const v = useTasks(rk); return v ? { value: openTasks(v).length } : null; }, undefined, openTile('tasks', 'open')),
  statTile('m-done', 'Abgeschlossen', () => { const v = useProjectsAll(rk); return v ? { value: v.filter((p: Project) => p.status === 'done').length } : null; }, undefined, tileHere('status:done')),
  // G26: echte Summe aller Zeiteinträge (Aufgaben, Tickets, Projekte)
  statTile('m-time', 'Erfasste Arbeitszeit', () => { const v = useTimeAll(rk); return v ? { value: minutes(v.reduce((s, x) => s + x.minutes, 0)) } : null; }, undefined, openTile('time')),
];
const taskStats = (rk: unknown): OverviewTileDef[] => {
  const overdue = (v: Task[]) => openTasks(v).filter((t) => t.dueDate && t.dueDate < todayIso()).length;
  return [
    statTile('m-open', 'Offen', () => { const v = useTasks(rk); return v ? { value: v.filter((t) => t.status === 'open').length, testId: 'm-open' } : null; }, undefined, tileHere('status:open')),
    statTile('m-progress', 'In Arbeit', () => { const v = useTasks(rk); return v ? { value: v.filter((t) => t.status === 'in_progress').length, testId: 'm-progress' } : null; }, undefined, tileHere('status:in_progress')),
    statTile('m-overdue', 'Überfällig', () => { const v = useTasks(rk); return v ? { value: overdue(v), testId: 'm-overdue', tone: overdue(v) ? 'danger' : undefined } : null; }, undefined, tileHere('overdue')),
    statTile('m-due', 'Fällig in 7 Tagen', () => {
      const v = useTasks(rk);
      const today = todayIso();
      return v ? { value: openTasks(v).filter((t) => t.dueDate && t.dueDate >= today && t.dueDate <= plusDays(today, 7)).length, testId: 'm-due' } : null;
    }, undefined, tileHere(`due:${span(todayIso(), plusDays(todayIso(), 7))}`)),
    statTile('m-time', 'Erfasste Zeit', () => { const v = useTasks(rk); return v ? { value: minutes(v.reduce((s, t) => s + t.timeSpentMinutes, 0)), testId: 'm-time' } : null; }, undefined, tileHere('all')),
  ];
};
const ticketStats = (rk: unknown): OverviewTileDef[] => [
  statTile('m-total', 'Tickets gesamt', () => { const v = useTicketsAll(rk); return v ? { value: v.length } : null; }, undefined, tileHere('all')),
  statTile('m-open', 'Offene Tickets', () => { const v = useTicketsAll(rk); return v ? { value: v.filter((t: Ticket) => t.status !== 'closed').length } : null; }, undefined, tileHere('open')),
  statTile('m-closed', 'Abgeschlossen', () => { const v = useTicketsAll(rk); return v ? { value: v.filter((t: Ticket) => t.status === 'closed').length } : null; }, undefined, tileHere('status:closed')),
  statTile('m-time', 'Erfasste Arbeitszeit', () => { const v = useTicketsAll(rk); return v ? { value: minutes(v.reduce((s: number, t: Ticket) => s + t.timeSpentMinutes, 0)) } : null; }, undefined, tileHere('all')),
];
const calendarStats = (rk: unknown): OverviewTileDef[] => {
  const week = () => weekOf(todayIso());
  return [
    statTile('m-today', 'Termine heute', () => { const v = useAppointmentsAll(rk); return v ? { value: v.filter((a) => appointmentOnDay(a, todayIso())).length, testId: 'm-today' } : null; }, undefined, tileHere('day')),
    statTile('m-week', 'Termine diese Woche', () => { const v = useAppointmentsAll(rk); const [mon, sun] = week(); return v ? { value: v.filter((a) => a.startDate <= sun && a.endDate >= mon).length, testId: 'm-week' } : null; }, undefined, tileHere('week')),
    statTile('m-due-week', 'Aufgaben fällig diese Woche', () => { const v = useTasks(rk); const [mon, sun] = week(); return v ? { value: openTasks(v).filter((t) => t.dueDate && t.dueDate >= mon && t.dueDate <= sun).length, testId: 'm-due-week' } : null; }, undefined, openTile('tasks', `due:${span(...week())}`)),
    statTile('m-overdue', 'Überfällig', () => {
      const v = useTasks(rk);
      const n = v ? openTasks(v).filter((t) => t.dueDate && t.dueDate < todayIso()).length : 0;
      return v ? { value: n, testId: 'm-overdue', tone: n ? 'danger' : undefined } : null;
    }, undefined, openTile('tasks', 'overdue')),
  ];
};

const pick = (d: OverviewTileDef[], key: string) => d.filter((t) => t.key === key);
export const projectOverview = (mod: string, reloadKey: unknown) => (d: OverviewTileDef[]): OverviewTileDef[] => [
  ...projectStats(reloadKey),
  { key: 'upcoming', label: 'Anstehende Aufgaben', icon: CalendarDays, onOpen: openTile('tasks', 'open'), render: () => <UpcomingTasks reloadKey={reloadKey} mod={mod} /> },
  ...pick(d, 'recent'),
];
export const taskOverview = (_mod: string, reloadKey: unknown) => (): OverviewTileDef[] => [
  // Original CMX Projects: Kennzahlen und „Anstehende Aufgaben“ auch über Aufgaben, Kanban und Zeitleiste
  ...taskStats(reloadKey),
  { key: 'upcoming', label: 'Anstehende Aufgaben', icon: CalendarDays, onOpen: tileHere('open'), render: () => <UpcomingTasks reloadKey={reloadKey} mod={_mod} /> },
];
export const ticketOverview = (mod: string, reloadKey: unknown) => (d: OverviewTileDef[]): OverviewTileDef[] => [
  ...ticketStats(reloadKey),
  { key: 'open', label: 'Offene Tickets', icon: Inbox, onOpen: tileHere('open'), render: () => <OpenTickets reloadKey={reloadKey} mod={mod} /> },
  ...pick(d, 'recent'),
];
export const calendarOverview = (_mod: string, reloadKey: unknown): OverviewTileDef[] => [
  ...calendarStats(reloadKey),
];
