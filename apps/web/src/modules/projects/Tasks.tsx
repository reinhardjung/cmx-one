import { lightPreview, type Priority, type Project, type Task, formatWorkMinutes } from '@cmx/contracts';
import { CalendarDays, LoadingState, MiniProgress, DueDate, notify, SelectField, StatusChip, useFormat, Columns3, GanttChart, ListChecks, type ColumnDef } from '@cmx/core';
import { useEffect, useState } from 'react';
import { useApp, useCan, useUserName } from '../../app/context';
import { errorMessage, useLoad } from '../../app/hooks';
import { href, navigate, useRoute } from '../../app/router';
import { useProjects } from '../shared/fields';
import { ResourceListPage, type ListExtraView, type ListExtraViewContext } from '../shared/ResourceListPage';
import { useTileOpened } from '../shared/useTileFilter';
import { BoardState, KanbanBoard, listAll, Timeline, type TimelineRow } from './boards';
import { taskOverview } from './ProjectOverview';
import { PRIORITY, useWorkflow, StatusBadge, InlineStatus, InlinePriority, OnlyMine, saveStatus, Initials, PRIORITY_TONE } from './status';

/* ======================================================================= Aufgaben: Filter (Kalender) */

interface TaskFilters {
  user: string;
  project: string;
}

export function useTaskData(reloadKey: unknown) {
  const { api } = useApp();
  return useLoad(async () => {
    const [t, p] = await Promise.all([listAll(api.tasks, {}), listAll(api.projects, {})]);
    return { tasks: t, projects: p };
  }, [api, reloadKey]);
}

/** Kalender: dieselben Bedienelemente wie in den Listen (Schalter „Nur meine“, Projekt) statt Kennzahlen und Filterzeile. */
export function TaskFilterBar({ projects, filters, setFilters }: { projects: Project[]; filters: TaskFilters; setFilters: (f: TaskFilters) => void }) {
  const { session } = useApp();
  return (
    // im Seitenkopf links neben dem Schloss (16.12.2026), keine eigene Zeile
    <div className="flex flex-wrap items-center gap-3" role="group" aria-label="Filter">
      <OnlyMine value={filters.user === session.user.id} onChange={(v) => setFilters({ ...filters, user: v ? session.user.id : '' })} />
      <SelectField aria-label="Projekt" className="w-52" placeholder="Alle Projekte" value={filters.project || null} onChange={(v) => setFilters({ ...filters, project: v ?? '' })} options={projects.map((p) => ({ value: p.id, label: p.name }))} />
    </div>
  );
}

export const applyFilters = (tasks: Task[], f: TaskFilters) => tasks.filter((t) => (!f.user || t.responsibleUserId === f.user) && (!f.project || t.projectId === f.project));

export const EMPTY_FILTERS: TaskFilters = { user: '', project: '' };

/* ======================================================================= Aufgaben */

export function TasksPage() {
  const { api, session, users } = useApp();
  const can = useCan();
  const route = useRoute();
  const mod = route.params.get('module') ?? 'projects';
  const userName = useUserName();
  const fmt = useFormat();
  const projects = useProjects();
  const wf = useWorkflow('project.taskStatus');
  const [mine, setMine] = useState(false);
  useTileOpened(() => setMine(false));
  const [k, setK] = useState(0);
  const base: Record<string, string> = mine ? { responsibleUserId: session.user.id } : {};
  const projectName = (id: string | null) => projects.find((p) => p.id === id)?.name ?? '';
  const pageOf = (t: Task) => href(`tasks/${t.id}`, mod);
  const open = (t: Task) => navigate(pageOf(t));
  // Original CMX One 1.17.39 (apps/projects Views.tsx): Titel mit Symbol und Projekt, Status, Verantwortlich, Fälligkeit, Priorität, Projekt;
  // Filter im Spaltenkopf statt Status-Reiter
  const columns: ColumnDef<Task>[] = [
    {
      key: 'title',
      label: 'Titel',
      width: 280,
      primary: true,
      render: (t) => (
        <span className="inline-flex items-center gap-2.5 min-w-0">
          <span className="min-w-0">
            <span className="block font-semibold truncate">{t.title}</span>
            {t.projectId || t.isMilestone ? <span className="block text-xs text-[var(--muted)] font-normal truncate">{[t.isMilestone ? 'Meilenstein' : '', t.projectId ? projectName(t.projectId) : ''].filter(Boolean).join(' · ')}</span> : null}
          </span>
        </span>
      ),
    },
    { key: 'status', label: 'Status', width: 150, filter: 'select', filterOptions: wf.active.map((st) => ({ value: st.label, label: st.label })), render: (t) => <InlineStatus type="project.taskStatus" r={t} svc={api.tasks as never} write={can('tasks.write')} onSaved={() => setK((x) => x + 1)} /> },
    { key: 'responsible', label: 'Verantwortlich', width: 170, filter: 'select', filterOptions: users.map((u) => ({ value: u.displayName, label: u.displayName })), render: (t) => userName(t.responsibleUserId) },
    { key: 'dueDate', label: 'Fälligkeit', width: 150, filter: 'date', render: (t) => <DueDate value={t.dueDate} done={t.status === 'done'} /> },
    { key: 'priority', label: 'Priorität', width: 130, filter: 'select', filterOptions: (Object.keys(PRIORITY) as Priority[]).map((x) => ({ value: PRIORITY[x], label: PRIORITY[x] })), render: (t) => <InlinePriority r={t} svc={api.tasks as never} write={can('tasks.write')} onSaved={() => setK((x) => x + 1)} /> },
    { key: 'project', label: 'Projekt', width: 180, filter: 'select', filterOptions: projects.map((x) => ({ value: x.name, label: x.name })), render: (t) => projectName(t.projectId) || '–' },
    // Altversion: Filter/Sortierung nach Erstellung und Änderung
    { key: 'progress', label: 'Fortschritt', width: 140, defaultVisible: false, filter: 'none', render: (t) => <MiniProgress kind="progress" value={t.progress} label={`Fortschritt ${t.title}`} /> },
    { key: 'estimateMinutes', label: 'Geschätzte Arbeitszeit', width: 170, defaultVisible: false, filter: 'none', sortable: false, render: (t) => (t.estimateMinutes ? formatWorkMinutes(t.estimateMinutes) : '') },
    { key: 'updatedAt', label: 'Letzte Änderung', width: 170, defaultVisible: false, filter: 'none', render: (t) => fmt.dateTime(t.updatedAt) },
    { key: 'createdAt', label: 'Erstellt', width: 170, defaultVisible: false, filter: 'none', render: (t) => fmt.dateTime(t.createdAt) },
  ];
  const views: ListExtraView[] = [
    {
      key: 'kanban',
      label: 'Kanban',
      icon: Columns3,
      render: (ctx) => <TaskKanban service={ctx.service} filters={ctx.filters} reloadKey={ctx.reloadKey} onChanged={() => (ctx.reload(), setK((x) => x + 1))} onOpen={open} onAdd={(st) => navigate(href('tasks/new', mod, { status: st }))} canWrite={can('tasks.write')} projectName={projectName} />,
    },
    { key: 'timeline', label: 'Zeitleiste', icon: GanttChart, render: (ctx) => <TaskTimeline service={ctx.service} filters={ctx.filters} reloadKey={ctx.reloadKey} mod={mod} /> },
  ];
  return (
    <ResourceListPage<Task>
      listKey="tasks"
      pageKey="tasks"
      perm="tasks"
      overview={taskOverview(mod, k)}
      overviewCompact
      entity="task"
      backup="tasks"
      service={api.tasks}
      columns={columns}
      rowLabel={(t) => t.title}
      rowHref={pageOf}
      onNew={() => navigate(href('tasks/new', mod))}
      baseFilters={Object.keys(base).length ? base : undefined}
      reloadKey={`${mine}-${k}`}
      stockLabel="Bestand"
      headerActions={<OnlyMine value={mine} onChange={setMine} />}
      views={views}
      defaultSort={{ field: 'dueDate', direction: 'asc' }}
      renderCard={(t) => (
        <span className="block min-w-0">
          <span className="flex items-center gap-2">
            <ListChecks size={20} className="shrink-0 text-[var(--accent)]" aria-hidden />
            <span className="font-semibold truncate flex-1">{t.title}</span>
            <StatusChip tone={PRIORITY_TONE[t.priority]}>{PRIORITY[t.priority]}</StatusChip>
          </span>
          <span className="block mt-1 text-sm text-[var(--muted)] line-clamp-2">{lightPreview(t.description) || 'Keine Beschreibung'}</span>
          <span className="block mt-2"><StatusBadge type="project.taskStatus" r={t} /></span>
          <span className="mt-2 flex items-center gap-2 text-sm">
            <DueDate value={t.dueDate} done={t.status === 'done'} />
            <span className="flex-1" />
            <span className="text-[var(--muted)]">{t.progress} %</span>
            <Initials name={userName(t.responsibleUserId)} />
          </span>
          <span className="block mt-1"><MiniProgress kind="progress" value={t.progress} label={`Fortschritt ${t.title}`} /></span>
        </span>
      )}
    />
  );
}

function TaskKanban({ service, filters, reloadKey, onChanged, onOpen, onAdd, canWrite, projectName }: { service: ListExtraViewContext['service']; filters: Record<string, string>; reloadKey: unknown; onChanged: () => void; onOpen: (t: Task) => void; onAdd: (s: string) => void; canWrite: boolean; projectName: (id: string | null) => string }) {
  const { api } = useApp();
  const wf = useWorkflow('project.taskStatus');
  const userName = useUserName();
  const { value, status, error, reload } = useLoad(() => listAll(service, filters), [api, JSON.stringify(filters), reloadKey]);
  if (!value) return <BoardState status={status} error={error} onRetry={reload} />;
  return (
    <KanbanBoard<Task, string>
      label="Aufgaben nach Status"
      columns={wf.columns}
      items={value}
      statusOf={(t) => wf.of(t).id}
      title={(t) => t.title}
      canWrite={canWrite}
      onOpen={onOpen}
      onAdd={onAdd}
      onMove={async (t, to) => {
        try {
          await saveStatus(api.tasks as never, t, wf.pick(to)!);
          notify.success(`„${t.title}“ → ${wf.of(wf.pick(to)!).label}`);
          onChanged();
        } catch (e) {
          notify.error('Verschieben fehlgeschlagen', errorMessage(e));
        }
      }}
      renderCard={(t) => (
        <>
          <span className="flex items-center">
            <StatusChip tone={PRIORITY_TONE[t.priority]}>{PRIORITY[t.priority]}</StatusChip>
          </span>
          <span className="font-semibold">{t.title}</span>
          <span className="text-xs text-[var(--muted)] truncate">{projectName(t.projectId)}</span>
          <span className="flex items-center gap-2 text-xs">
            <CalendarDays size={12} aria-hidden className="text-[var(--muted)]" />
            <DueDate value={t.dueDate} done={t.status === 'done'} />
            <span className="flex-1" />
            <Initials name={userName(t.responsibleUserId)} />
          </span>
        </>
      )}
    />
  );
}

function TaskTimeline({ service, filters, reloadKey, mod }: { service: ListExtraViewContext['service']; filters: Record<string, string>; reloadKey: unknown; mod: string }) {
  const { api } = useApp();
  const userName = useUserName();
  const { value, status, error, reload } = useLoad(async () => {
    const [tasks, projects] = await Promise.all([listAll(service, filters), listAll(api.projects, {})]);
    return { tasks, projects };
  }, [api, JSON.stringify(filters), reloadKey]);
  if (!value) return <BoardState status={status} error={error} onRetry={reload} />;
  const toRow = (t: Task): TimelineRow => ({ id: t.id, title: t.title, sub: userName(t.responsibleUserId), start: t.startDate, end: t.dueDate, progress: t.progress, done: t.status === 'done', open: () => navigate(href(`tasks/${t.id}`, mod)) });
  const rows: TimelineRow[] = [
    ...value.projects
      .filter((p) => value.tasks.some((t) => t.projectId === p.id))
      .map((p) => ({ id: p.id, title: p.name, sub: 'Projekt', start: p.startDate, end: p.dueDate, progress: p.progress, done: p.status === 'done', open: () => navigate(href(`projects/${p.id}`, mod)), children: value.tasks.filter((t) => t.projectId === p.id).map(toRow) })),
    ...value.tasks.filter((t) => !t.projectId).map(toRow),
  ];
  return <Timeline rows={rows} label="Zeitleiste der Aufgaben" nameHeader="Projekt / Aufgabe" />;
}

/** Alte Lesezeichen #/kanban und #/gantt: öffnen die Aufgabenliste in der passenden Ansicht. */
export function TaskViewRedirect({ view }: { view: 'kanban' | 'timeline' }) {
  const { prefs, updatePrefs } = useApp();
  const route = useRoute();
  useEffect(() => {
    void updatePrefs({ listView: { ...prefs.listView, tasks: view } }).finally(() => navigate(href('tasks', route.params.get('module') ?? 'projects'), { replace: true }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return <LoadingState />;
}
