import { type Task } from '@cmx/contracts';
import { Button, ChevronLeft, ChevronRight, ErrorState, IconButton, LoadingState, PageHeader, cx, todayIso } from '@cmx/core';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../../app/context';
import { OverviewLockButton } from '../../app/dashboard-config';
import { useLoad } from '../../app/hooks';
import { PAGE_TEXT } from '../../app/nav';
import { href, navigate, useRoute } from '../../app/router';
import { listAll } from './boards';
import { calendarOverview } from './ProjectOverview';
import { useModuleOverview } from '../shared/ModuleOverview';
import { useTileOpened } from '../shared/useTileFilter';
import { useTaskData, TaskFilterBar, applyFilters, EMPTY_FILTERS } from './Tasks';

/* ======================================================================= Kalender */

type CalView = 'day' | 'week' | 'month' | 'quarter' | 'year';
const WD = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
/** heute in der Zeitzone der Installation; der Kalender rechnet nur mit ganzen Tagen */
const todayDate = () => new Date(`${todayIso()}T12:00:00`);
const startOfWeek = (d: Date) => {
  const x = new Date(d);
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
  return x;
};

interface CalEvent {
  id: string;
  date: string;
  title: string;
  /** G25: Termin (mit Uhrzeit oder ganztägig) oder Beginn/Fälligkeit einer Aufgabe bzw. eines Projekts */
  kind: 'Termin' | 'Beginn' | 'Fällig';
  /** Sortierung und Anzeige: Uhrzeit oder „ganztägig“ */
  time?: string;
  onOpen: () => void;
}

export function CalendarPage({ hideHeaderStats }: { hideHeaderStats?: boolean }) {
  void hideHeaderStats;
  const route = useRoute();
  const mod = route.params.get('module') ?? 'projects';
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [view, setView] = useState<CalView>('month');
  const [cursor, setCursor] = useState(todayDate);
  const openTask = (t: Task) => navigate(href(`tasks/${t.id}`, mod, { return: 'calendar' }));
  // G25: „+“ und Doppelklick auf einen Tag legen einen Termin an
  const newAppointment = (date?: string) => navigate(href('appointments/new', mod, { return: 'calendar', ...(date ? { date } : {}) }));
  // von einer Kachel («Termine heute», «Termine diese Woche») geöffnet: passende Ansicht mit heute
  const sheet = useRef<HTMLDivElement>(null);
  const [toSheet, setToSheet] = useState(0);
  useTileOpened((tile) => {
    setView(tile === 'day' || tile === 'week' ? tile : 'month');
    setCursor(todayDate());
    setFilters(EMPTY_FILTERS);
    setToSheet((n) => n + 1);
  });
  const { value, status, error, reload } = useTaskData(0);
  useEffect(() => {
    if (value && toSheet) sheet.current?.scrollIntoView({ block: 'start' });
  }, [!!value, toSheet]);
  const { api } = useApp();
  const { value: appts } = useLoad(() => listAll(api.appointments, {}), [api]);
  const overview = useModuleOverview('calendar', calendarOverview(mod, 0), { compact: true });
  const today = todayIso();

  const events = useMemo<CalEvent[]>(() => {
    if (!value) return [];
    const tasks = applyFilters(value.tasks, filters);
    const ev: CalEvent[] = [];
    for (const a of appts ?? []) {
      if (filters.user && !a.userIds.includes(filters.user) && a.createdBy !== filters.user) continue;
      if (filters.project && a.projectId !== filters.project) continue;
      // mehrtägige Termine an jedem Tag zeigen
      for (let d = a.startDate, n = 0; d <= a.endDate && n < 62; n++) {
        ev.push({ id: `${a.id}-${d}`, date: d, title: a.title, kind: 'Termin', time: a.allDay ? 'ganztägig' : d === a.startDate ? a.startTime : 'fortgesetzt', onOpen: () => navigate(href(`appointments/${a.id}`, mod, { return: 'calendar' })) });
        const x = new Date(`${d}T12:00:00Z`);
        x.setUTCDate(x.getUTCDate() + 1);
        d = x.toISOString().slice(0, 10);
      }
    }
    for (const t of tasks) {
      if (t.startDate) ev.push({ id: `${t.id}-s`, date: t.startDate, title: t.title, kind: 'Beginn', onOpen: () => openTask(t) });
      if (t.dueDate) ev.push({ id: `${t.id}-d`, date: t.dueDate, title: t.title, kind: 'Fällig', onOpen: () => openTask(t) });
    }
    for (const p of value.projects.filter((p) => !filters.project || p.id === filters.project)) {
      if (p.startDate) ev.push({ id: `${p.id}-s`, date: p.startDate, title: p.name, kind: 'Beginn', onOpen: () => navigate(href(`projects/${p.id}`, 'projects')) });
      if (p.dueDate) ev.push({ id: `${p.id}-d`, date: p.dueDate, title: p.name, kind: 'Fällig', onOpen: () => navigate(href(`projects/${p.id}`, 'projects')) });
    }
    // Termine zuerst (ganztägig, dann nach Uhrzeit), danach Fälligkeiten
    const rank = (e: CalEvent) => (e.kind === 'Termin' ? (e.time === 'ganztägig' || e.time === 'fortgesetzt' ? '0' : `1${e.time}`) : '2');
    return ev.sort((a, b) => rank(a).localeCompare(rank(b)));
  }, [value, appts, filters]);

  const shift = (dir: -1 | 1) => {
    const d = new Date(cursor);
    if (view === 'day') d.setDate(d.getDate() + dir);
    else if (view === 'week') d.setDate(d.getDate() + 7 * dir);
    else if (view === 'month') d.setMonth(d.getMonth() + dir);
    else if (view === 'quarter') d.setMonth(d.getMonth() + 3 * dir);
    else d.setFullYear(d.getFullYear() + dir);
    setCursor(d);
  };
  const title = view === 'year' ? String(cursor.getFullYear()) : view === 'quarter' ? `Q${Math.floor(cursor.getMonth() / 3) + 1} ${cursor.getFullYear()}` : view === 'day' ? `${cursor.getDate()}. ${MONTHS[cursor.getMonth()]} ${cursor.getFullYear()}` : `${MONTHS[cursor.getMonth()]} ${cursor.getFullYear()}`;

  const dayCell = (d: Date, inMonth: boolean, tall = true) => {
    const ds = iso(d);
    const evs = events.filter((e) => e.date === ds);
    return (
      <div key={ds} className={cx('border-r border-b border-[var(--border)] p-1.5 min-w-0', tall ? 'min-h-24' : 'min-h-12', !inMonth && 'bg-[var(--surface-secondary)]')} data-testid={`cal-day-${ds}`} onDoubleClick={() => newAppointment(ds)}>
        <span className={cx('text-xs inline-grid place-items-center min-w-6 h-6 rounded-md', ds === today ? 'bg-[var(--accent)] text-white font-semibold' : 'text-[var(--muted)]')}>{d.getDate()}</span>
        <ul className="mt-1 space-y-1">
          {evs.slice(0, tall ? 4 : 3).map((e) => (
            <li key={e.id}>
              <button
                type="button"
                data-entry=""
                onClick={e.onOpen}
                onDoubleClick={(x) => x.stopPropagation()}
                className={cx('w-full text-left rounded-md px-1.5 py-1 text-[11px] leading-tight truncate', e.kind === 'Termin' ? 'bg-[var(--accent)] text-white' : 'bg-[var(--accent-soft)] text-[var(--accent-soft-foreground)]')}
                data-testid={e.kind === 'Termin' ? 'cal-appointment' : 'cal-due'}
              >
                {e.kind === 'Termin' && e.time && /^\d/.test(e.time) ? <span className="tabular-nums font-semibold mr-1">{e.time}</span> : null}
                {e.title}
                <span className="block opacity-70">{e.kind === 'Termin' ? (e.time && !/^\d/.test(e.time) ? `Termin, ${e.time}` : 'Termin') : e.kind}</span>
              </button>
            </li>
          ))}
          {evs.length > (tall ? 4 : 3) ? <li className="text-[10px] text-[var(--muted)]">+{evs.length - (tall ? 4 : 3)} weitere</li> : null}
        </ul>
      </div>
    );
  };

  const monthGrid = (y: number, m: number, tall = true) => {
    const first = new Date(y, m, 1);
    const start = startOfWeek(first);
    const days = Array.from({ length: 42 }, (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i));
    const weeks = days[35]!.getMonth() === m ? 6 : 5;
    return (
      <div className="cmx-card overflow-hidden">
        <div className="grid grid-cols-7 border-b border-[var(--border)] text-xs text-center text-[var(--muted)]">
          {WD.map((w) => (
            <div key={w} className="py-2">
              {w}
            </div>
          ))}
        </div>
        <div className="grid grid-cols-7 border-l border-[var(--border)]">{days.slice(0, weeks * 7).map((d) => dayCell(d, d.getMonth() === m, tall))}</div>
      </div>
    );
  };

  if (status === 'loading' && !value) return <LoadingState />;
  if (status === 'error' || !value) return <ErrorState message={error} onRetry={reload} />;
  return (
    <div data-testid="page-calendar">
      <PageHeader title={PAGE_TEXT.calendar!.title} subtitle={PAGE_TEXT.calendar!.subtitle} onAdd={() => newAppointment(view === 'day' ? iso(cursor) : undefined)} addLabel="Termin: neu anlegen" iconSlot={overview.menu} actions={<><TaskFilterBar projects={value.projects} filters={filters} setFilters={setFilters} /><OverviewLockButton /></>} />
      {overview.view}
      <div ref={sheet} className="flex flex-wrap items-center justify-between gap-3 mb-3 scroll-mt-4">
        <div className="flex items-center gap-2">
          <IconButton icon={ChevronLeft} label="Zurück" onPress={() => shift(-1)} size="sm" />
          <span className="font-semibold min-w-36 text-center" aria-live="polite" data-testid="cal-title">
            {title}
          </span>
          <IconButton icon={ChevronRight} label="Weiter" onPress={() => shift(1)} size="sm" />
          <Button size="sm" onPress={() => setCursor(todayDate())}>
            Heute
          </Button>
        </div>
        <div className="inline-flex rounded-xl border border-[var(--border)] bg-[var(--surface)] p-0.5" role="group" aria-label="Ansicht">
          {(['day', 'week', 'month', 'quarter', 'year'] as CalView[]).map((v) => (
            <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)} className={cx('px-3 py-1 text-xs rounded-lg', view === v ? 'bg-[var(--cmx-nav-active)] text-[var(--cmx-nav-active-foreground)] font-medium' : 'text-[var(--muted)]')}>
              {{ day: 'Tag', week: 'Woche', month: 'Monat', quarter: 'Quartal', year: 'Jahr' }[v]}
            </button>
          ))}
        </div>
      </div>
      {view === 'month' ? monthGrid(cursor.getFullYear(), cursor.getMonth()) : null}
      {view === 'week' || view === 'day' ? (
        <div className="cmx-card overflow-hidden">
          <div className={cx('grid border-l border-[var(--border)]', view === 'week' ? 'grid-cols-7' : 'grid-cols-1')}>
            {(view === 'week' ? Array.from({ length: 7 }, (_, i) => new Date(startOfWeek(cursor).getFullYear(), startOfWeek(cursor).getMonth(), startOfWeek(cursor).getDate() + i)) : [cursor]).map((d) => (
              <div key={iso(d)}>
                <div className="text-xs text-center py-2 border-b border-r border-[var(--border)] text-[var(--muted)]">
                  {WD[(d.getDay() + 6) % 7]} {d.getDate()}.{d.getMonth() + 1}.
                </div>
                {dayCell(d, true)}
              </div>
            ))}
          </div>
        </div>
      ) : null}
      {view === 'quarter' || view === 'year' ? (
        <div className={cx('grid gap-4', view === 'quarter' ? 'lg:grid-cols-3' : 'sm:grid-cols-2 xl:grid-cols-4')}>
          {Array.from({ length: view === 'quarter' ? 3 : 12 }, (_, i) => {
            const m = view === 'quarter' ? Math.floor(cursor.getMonth() / 3) * 3 + i : i;
            return (
              <div key={m}>
                <h3 className="font-semibold text-sm mb-1">{MONTHS[m]}</h3>
                {monthGrid(cursor.getFullYear(), m, false)}
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
