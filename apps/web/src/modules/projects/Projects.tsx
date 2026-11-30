import type { Priority, Project, ProjectInput, ProjectStatus, Task, TaskInput, TaskStatus, Ticket, TicketInput, TicketStatus } from '@cmx/contracts';
import { DateField,
  Button,
  CalendarDays,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  Clock,
  Dialog,
  EditorHeader,
  ErrorState,
  FolderKanban,
  ForbiddenState,
  FormGrid,
  Headset,
  IconButton,
  LoadingState,
  MiniProgress,
  DueDate,
  notify,
  NumberField,
  PageHeader,
  SectionCard,
  SelectField,
  StatTile,
  StatusChip,
  TextArea,
  TextField,
  todayIso,
  useFormat,
  Checkbox,
  cx,
  type ColumnDef,
  type Tone,
} from '@cmx/core';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useApp, useCan, useLookupLabel, useUserName } from '../../app/context';
import { errorMessage, useLoad, useDraftBaseline } from '../../app/hooks';
import { PAGE_TEXT } from '../../app/nav';
import { href, navigate, useRoute } from '../../app/router';
import { ContactField, LookupField, ProjectField, useContactOptions, useProjects, UserField } from '../shared/fields';
import { RecordFiles } from '../shared/RecordFiles';
import { ResourceListPage } from '../shared/ResourceListPage';
import { useEditor } from '../shared/useEditor';

export const PROJECT_STATUS: Record<ProjectStatus, { label: string; tone: Tone }> = {
  planned: { label: 'Geplant', tone: 'neutral' },
  in_progress: { label: 'In Arbeit', tone: 'accent' },
  done: { label: 'Abgeschlossen', tone: 'success' },
  on_hold: { label: 'Pausiert', tone: 'warning' },
};
export const TASK_STATUS: Record<TaskStatus, { label: string; tone: Tone }> = {
  open: { label: 'Offen', tone: 'accent' },
  in_progress: { label: 'In Arbeit', tone: 'warning' },
  done: { label: 'Abgeschlossen', tone: 'success' },
};
export const PRIORITY: Record<Priority, string> = { low: 'Niedrig', normal: 'Normal', high: 'Hoch', urgent: 'Dringend' };
export const TICKET_STATUS: Record<TicketStatus, { label: string; tone: Tone }> = {
  open: { label: 'Offen', tone: 'accent' },
  in_progress: { label: 'In Bearbeitung', tone: 'warning' },
  waiting: { label: 'Wartet', tone: 'neutral' },
  closed: { label: 'Abgeschlossen', tone: 'success' },
};

/* ======================================================================= Projekte */

export function ProjectsList() {
  const { api } = useApp();
  const route = useRoute();
  const mod = route.params.get('module') ?? 'projects';
  const userName = useUserName();
  const contacts = useContactOptions();
  const columns: ColumnDef<Project>[] = [
    { key: 'name', label: 'Name', width: 200, primary: true, render: (p) => p.name },
    { key: 'status', label: 'Status', width: 140, render: (p) => <StatusChip tone={PROJECT_STATUS[p.status].tone}>{PROJECT_STATUS[p.status].label}</StatusChip> },
    { key: 'responsible', label: 'Verantwortlich', width: 160, render: (p) => userName(p.responsibleUserId) },
    { key: 'progress', label: 'Fortschritt', width: 140, filter: 'none', render: (p) => <MiniProgress kind="progress" value={p.progress} label={`Fortschritt ${p.name}`} /> },
    { key: 'dueDate', label: 'Fälligkeit', width: 150, filter: 'date', render: (p) => <DueDate value={p.dueDate} done={p.status === 'done'} /> },
    { key: 'customer', label: 'Kunde', width: 170, render: (p) => contacts.find((c) => c.value === p.contactId)?.label ?? '' },
  ];
  return (
    <ResourceListPage<Project>
      listKey="projects"
      pageKey="projects"
      perm="projects"
      entity="project"
      backup="projects"
      service={api.projects}
      columns={columns}
      rowLabel={(p) => p.name}
      defaultSort={{ field: 'name', direction: 'asc' }}
      onOpen={(p) => navigate(href(`projects/${p.id}`, mod))}
      onNew={() => navigate(href('projects/new', mod))}
    />
  );
}

export function ProjectEditor({ id }: { id: string }) {
  const { api, session } = useApp();
  const can = useCan();
  const route = useRoute();
  const mod = route.params.get('module') ?? 'projects';
  const ed = useEditor<Project, ProjectInput>(api.projects, id, () => ({ name: '', description: '', status: 'planned', progress: 0, startDate: todayIso(), dueDate: null, contactId: null, groupId: null, responsibleUserId: session.user.id, fileIds: [] }));
  const ro = !can('projects.write');
  const back = () => navigate(href('projects', mod));
  if (ed.status === 'loading') return <LoadingState />;
  if (ed.status === 'forbidden') return <ForbiddenState what="dieses Projekt" />;
  if (ed.status === 'error') return <ErrorState message={ed.loadError} onRetry={ed.reload} />;
  const d = ed.draft;
  const set = ed.update;
  return (
    <div className="pb-6" data-testid="project-editor">
      <EditorHeader
        title={d.name || 'Neues Projekt'}
        onAdd={ro ? undefined : ed.isNew ? ed.reset : () => navigate(href('projects/new', mod))}
        addLabel="Projekt: neu anlegen"
        dirty={ed.dirty}
        onBack={back}
        onCancel={() => (ed.dirty ? ed.reset() : back())}
        onSave={ro ? undefined : async () => {
          const s = await ed.save();
          if (s && ed.isNew) navigate(href(`projects/${s.id}`, mod), { replace: true });
        }}
        saving={ed.saving}
      />
      <div className="grid gap-4 xl:grid-cols-[1fr_360px] items-start">
        <SectionCard title="Projekt" icon={FolderKanban}>
          <FormGrid cols={2}>
            <TextField label="Name" required value={d.name} onChange={(v) => set({ name: v })} error={ed.fieldErrors.name} disabled={ro} data-testid="field-name" />
            <SelectField label="Status" required value={d.status} onChange={(v) => v && set({ status: v, progress: v === 'done' ? 100 : d.progress })} options={Object.entries(PROJECT_STATUS).map(([value, s]) => ({ value: value as ProjectStatus, label: s.label }))} isDisabled={ro} />
            <DateField label="Start" value={d.startDate ?? ''} onChange={(v) => set({ startDate: v || null })} disabled={ro} />
            <DateField label="Fälligkeit" value={d.dueDate ?? ''} onChange={(v) => set({ dueDate: v || null })} error={ed.fieldErrors.dueDate} disabled={ro} />
            <NumberField label="Fortschritt (%)" value={d.progress} onChange={(v) => set({ progress: Math.max(0, Math.min(100, Math.round(v ?? 0))) })} disabled={ro} />
            <ContactField label="Kunde" value={d.contactId} onChange={(v) => set({ contactId: v })} disabled={ro} />
            <LookupField label="Gruppe" type="project.group" value={d.groupId} onChange={(v) => set({ groupId: v as string | null })} pending={ed.pending} setPending={ed.setPending} disabled={ro} />
          </FormGrid>
          <TextArea label="Beschreibung" className="mt-3" rows={5} value={d.description} onChange={(v) => set({ description: v })} disabled={ro} />
        </SectionCard>
        <div className="space-y-4">
          <SectionCard title="Zuständig">
            <UserField value={d.responsibleUserId} onChange={(v) => set({ responsibleUserId: v })} disabled={ro} />
          </SectionCard>
          <RecordFiles fileIds={d.fileIds} onChange={(fileIds) => set({ fileIds })} link={ed.record ? `project:${ed.record.id}` : undefined} disabled={ro} />
        </div>
      </div>
    </div>
  );
}

/* ======================================================================= Aufgaben-Kopf (gemeinsam) */

interface TaskFilters {
  group: string;
  archived: boolean;
  priority: string;
  user: string;
  project: string;
}

function useTaskData(reloadKey: unknown, includeArchived: boolean) {
  const { api } = useApp();
  return useLoad(async () => {
    const [t, p] = await Promise.all([api.tasks.list({ page: 1, pageSize: 1000, includeArchived }), api.projects.list({ page: 1, pageSize: 1000 })]);
    return { tasks: t.items, projects: p.items };
  }, [api, reloadKey, includeArchived]);
}

function TaskHeader({ tasks, projects, filters, setFilters, compact }: { tasks: Task[]; projects: Project[]; filters: TaskFilters; setFilters: (f: TaskFilters) => void; compact?: boolean }) {
  const { users, session } = useApp();
  const label = useLookupLabel();
  const groups = Array.from(new Set(projects.map((p) => p.groupId).filter(Boolean))) as string[];
  const upcoming = tasks.filter((t) => t.status !== 'done').sort((a, b) => (a.dueDate ?? '9').localeCompare(b.dueDate ?? '9'));
  const minutes = tasks.reduce((s, t) => s + t.timeSpentMinutes, 0);
  return (
    <>
      <div className="cmx-card p-4 mb-4">
        <div className="grid gap-3 grid-cols-2 xl:grid-cols-4">
          <StatTile value={projects.filter((p) => p.status !== 'done').length} label="Aktive Projekte" icon={FolderKanban} />
          <StatTile value={upcoming.length} label="Offene Aufgaben" icon={Headset} />
          <StatTile value={tasks.filter((t) => t.status === 'done').length} label="Abgeschlossen" icon={CheckCheck} />
          <StatTile value={`${minutes} min`} label="Erfasste Arbeitszeit" icon={Clock} />
        </div>
        {!compact ? (
          <div className="cmx-card p-4 mt-4 shadow-none">
            <h2 className="font-semibold pb-2 border-b border-[var(--border)]">Anstehende Aufgaben</h2>
            {upcoming.length === 0 ? <p className="text-sm text-[var(--muted)] mt-2">Keine anstehenden Aufgaben.</p> : null}
            <ul className="mt-2 space-y-2">
              {upcoming.slice(0, 4).map((t) => (
                <li key={t.id} className="flex justify-between gap-2 text-sm">
                  <span>
                    <span className="font-medium block">{t.title}</span>
                    <span className="text-xs text-[var(--muted)]">{TASK_STATUS[t.status].label}</span>
                  </span>
                  <span className="text-xs">
                    <DueDate value={t.dueDate} done={t.status === 'done'} />
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
      <div className="flex flex-wrap items-end gap-3 mb-4" role="group" aria-label="Filter">
        <SelectField aria-label="Gruppe" className="w-44" placeholder="Alle Gruppen" value={filters.group || null} onChange={(v) => setFilters({ ...filters, group: v ?? '' })} options={groups.map((g) => ({ value: g, label: label(g) }))} />
        <Checkbox label="Archivierte anzeigen" checked={filters.archived} onChange={(v) => setFilters({ ...filters, archived: v })} />
        <SelectField aria-label="Priorität" className="w-44" placeholder="Alle Prioritäten" value={filters.priority || null} onChange={(v) => setFilters({ ...filters, priority: v ?? '' })} options={Object.entries(PRIORITY).map(([value, l]) => ({ value, label: l }))} />
        <Checkbox label="Nur meine" checked={filters.user === session.user.id} onChange={(v) => setFilters({ ...filters, user: v ? session.user.id : '' })} data-testid="filter-only-mine" />
        <SelectField aria-label="Benutzer" className="w-44" placeholder="Alle Benutzer" value={filters.user || null} onChange={(v) => setFilters({ ...filters, user: v ?? '' })} options={users.map((u) => ({ value: u.id, label: u.displayName }))} />
        <SelectField aria-label="Projekt" className="w-44" placeholder="Alle Projekte" value={filters.project || null} onChange={(v) => setFilters({ ...filters, project: v ?? '' })} options={projects.map((p) => ({ value: p.id, label: p.name }))} />
      </div>
    </>
  );
}

const applyFilters = (tasks: Task[], projects: Project[], f: TaskFilters) =>
  tasks.filter((t) => (!f.priority || t.priority === f.priority) && (!f.user || t.responsibleUserId === f.user) && (!f.project || t.projectId === f.project) && (!f.group || projects.find((p) => p.id === t.projectId)?.groupId === f.group));

const EMPTY_FILTERS: TaskFilters = { group: '', archived: false, priority: '', user: '', project: '' };

/* ======================================================================= Aufgabenliste */

export function TasksPage() {
  const { api } = useApp();
  const userName = useUserName();
  const projects = useProjects();
  const [k, setK] = useState(0);
  const [edit, setEdit] = useState<Task | 'new' | null>(null);
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const data = useTaskData(k, filters.archived);
  const columns: ColumnDef<Task>[] = [
    {
      key: 'title',
      label: 'Titel',
      width: 220,
      primary: true,
      render: (t) => (
        <span>
          {t.title}
          <span className="block text-xs text-[var(--muted)] font-normal">{projects.find((p) => p.id === t.projectId)?.name ?? ''}</span>
        </span>
      ),
    },
    { key: 'status', label: 'Status', width: 140, render: (t) => <StatusChip tone={TASK_STATUS[t.status].tone}>{TASK_STATUS[t.status].label}</StatusChip> },
    { key: 'responsible', label: 'Verantwortlich', width: 160, render: (t) => userName(t.responsibleUserId) },
    { key: 'dueDate', label: 'Fälligkeit', width: 140, filter: 'date', render: (t) => <DueDate value={t.dueDate} done={t.status === 'done'} /> },
    { key: 'priority', label: 'Priorität', width: 120, render: (t) => PRIORITY[t.priority] },
    { key: 'project', label: 'Projekt', width: 160, render: (t) => projects.find((p) => p.id === t.projectId)?.name ?? '–' },
  ];
  return (
    <>
      <PageHeader title={PAGE_TEXT.tasks!.title} subtitle={PAGE_TEXT.tasks!.subtitle} onAdd={() => setEdit('new')} />
      {data.value ? <TaskHeader tasks={data.value.tasks} projects={data.value.projects} filters={filters} setFilters={setFilters} /> : null}
      <div>
        <ResourceListPage<Task>
          listKey="tasks"
          hideHeader
          pageKey="tasks"
          perm="tasks"
          entity="task"
          backup="tasks"
          service={api.tasks}
          columns={columns}
          rowLabel={(t) => t.title}
          onOpen={(t) => setEdit(t)}
          baseFilters={{ ...(filters.priority ? { priority: filters.priority } : {}), ...(filters.user ? { responsibleUserId: filters.user } : {}), ...(filters.project ? { projectId: filters.project } : {}) }}
          reloadKey={`${k}-${JSON.stringify(filters)}`}
          headerBadge={null}
        />
      </div>
      <TaskDialog value={edit} onNew={() => setEdit('new')} onClose={() => setEdit(null)} onSaved={() => (setEdit(null), setK((x) => x + 1))} />
    </>
  );
}

export function TaskDialog({ value, onNew, onClose, onSaved, defaults }: { value: Task | 'new' | null; onNew?: () => void; onClose: () => void; onSaved: () => void; defaults?: Partial<TaskInput> }) {
  const { api, session } = useApp();
  const can = useCan();
  const empty = (): TaskInput => ({ title: '', description: '', status: 'open', priority: 'normal', projectId: null, startDate: todayIso(), dueDate: null, progress: 0, responsibleUserId: session.user.id, timeSpentMinutes: 0, ...defaults });
  const [d, setD] = useState<TaskInput>(empty);
  const [err, setErr] = useState<Record<string, string>>({});
  const base = useDraftBaseline(d);
  const load = (v: Task | 'new') => {
    setErr({});
    let next = empty();
    if (v !== 'new') {
      const { title, description, status, priority, projectId, startDate, dueDate, progress, responsibleUserId, timeSpentMinutes } = v;
      next = { title, description, status, priority, projectId, startDate, dueDate, progress, responsibleUserId, timeSpentMinutes };
    }
    setD(next);
    base.mark(next);
  };
  useEffect(() => {
    if (value) load(value);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  const ro = !can('tasks.write');
  return (
    <Dialog
      open={!!value}
      onClose={onClose}
      title={value === 'new' ? 'Neue Aufgabe' : 'Aufgabe bearbeiten'}
      onAdd={ro ? undefined : value === 'new' ? () => load('new') : onNew}
      addLabel="Aufgabe: neu anlegen"
      dirty={base.dirty}
      size="lg"
      testId="task-dialog"
      footer={
        <>
          <Button onPress={onClose}>Abbrechen</Button>
          {!ro ? (
            <Button
              variant="primary"
              data-testid="task-save"
              onPress={async () => {
                try {
                  await api.tasks.save({ id: value !== 'new' ? value?.id : undefined, expectedVersion: value !== 'new' ? value?.version : undefined, data: d });
                  notify.success('Aufgabe gespeichert');
                  onSaved();
                } catch (e) {
                  const fe = (e as { fieldErrors?: { field: string; message: string }[] }).fieldErrors ?? [];
                  setErr(Object.fromEntries(fe.map((f) => [f.field, f.message])));
                  notify.error('Speichern fehlgeschlagen', errorMessage(e));
                }
              }}
            >
              Speichern
            </Button>
          ) : null}
        </>
      }
    >
      <FormGrid cols={2}>
        <TextField label="Titel" required className="sm:col-span-2" value={d.title} onChange={(v) => setD({ ...d, title: v })} error={err.title} disabled={ro} data-testid="task-title" />
        <SelectField label="Status" required value={d.status} onChange={(v) => v && setD({ ...d, status: v, progress: v === 'done' ? 100 : d.progress })} options={Object.entries(TASK_STATUS).map(([value, s]) => ({ value: value as TaskStatus, label: s.label }))} isDisabled={ro} />
        <SelectField label="Priorität" required value={d.priority} onChange={(v) => v && setD({ ...d, priority: v })} options={Object.entries(PRIORITY).map(([value, l]) => ({ value: value as Priority, label: l }))} isDisabled={ro} />
        <ProjectField value={d.projectId} onChange={(v) => setD({ ...d, projectId: v })} disabled={ro} />
        <UserField value={d.responsibleUserId} onChange={(v) => setD({ ...d, responsibleUserId: v })} disabled={ro} />
        <DateField label="Start" value={d.startDate ?? ''} onChange={(v) => setD({ ...d, startDate: v || null })} disabled={ro} />
        <DateField label="Fälligkeit" value={d.dueDate ?? ''} onChange={(v) => setD({ ...d, dueDate: v || null })} disabled={ro} />
        <NumberField label="Erfasste Zeit (min)" value={d.timeSpentMinutes} onChange={(v) => setD({ ...d, timeSpentMinutes: Math.max(0, Math.round(v ?? 0)) })} disabled={ro} />
      </FormGrid>
      <TextArea label="Beschreibung" className="mt-3" rows={3} value={d.description} onChange={(v) => setD({ ...d, description: v })} disabled={ro} />
    </Dialog>
  );
}

/* ======================================================================= Kanban */

export function KanbanPage() {
  const { api } = useApp();
  const can = useCan();
  const [k, setK] = useState(0);
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [edit, setEdit] = useState<Task | 'new' | null>(null);
  const [drag, setDrag] = useState<string | null>(null);
  const { value, status, error, reload } = useTaskData(k, filters.archived);
  const write = can('tasks.write');
  const move = async (t: Task, s: TaskStatus) => {
    if (t.status === s) return;
    try {
      const { id, version, createdAt, updatedAt, createdBy, updatedBy, deletedAt, archived, ...rest } = t;
      void createdAt, updatedAt, createdBy, updatedBy, deletedAt, archived;
      await api.tasks.save({ id, expectedVersion: version, data: { ...rest, status: s, progress: s === 'done' ? 100 : rest.progress } });
      setK((x) => x + 1);
    } catch (e) {
      notify.error('Verschieben fehlgeschlagen', errorMessage(e));
    }
  };
  if (status === 'loading' && !value) return <LoadingState />;
  if (status === 'error' || !value) return <ErrorState message={error} onRetry={reload} />;
  const tasks = applyFilters(value.tasks, value.projects, filters);
  return (
    <div data-testid="page-kanban">
      <PageHeader title={PAGE_TEXT.kanban!.title} subtitle={PAGE_TEXT.kanban!.subtitle} onAdd={write ? () => setEdit('new') : undefined} />
      <TaskHeader tasks={value.tasks} projects={value.projects} filters={filters} setFilters={setFilters} />
      <div className="grid gap-4 md:grid-cols-3" role="list" aria-label="Kanban-Spalten">
        {(Object.keys(TASK_STATUS) as TaskStatus[]).map((s) => {
          const col = tasks.filter((t) => t.status === s);
          return (
            <section
              key={s}
              role="listitem"
              aria-label={TASK_STATUS[s].label}
              className={cx('rounded-xl border border-[var(--border)] bg-[var(--surface-secondary)] p-3 min-h-40', drag && 'outline-dashed outline-1 outline-[var(--accent)]')}
              onDragOver={(e) => write && e.preventDefault()}
              onDrop={() => {
                const t = value.tasks.find((x) => x.id === drag);
                setDrag(null);
                if (t) void move(t, s);
              }}
              data-testid={`kanban-col-${s}`}
            >
              <div className="flex items-center justify-between mb-3">
                <h2 className="font-semibold text-sm">{TASK_STATUS[s].label}</h2>
                <span className="text-xs rounded-md border border-[var(--border)] px-1.5">{col.length}</span>
              </div>
              {col.length === 0 ? <p className="text-xs text-[var(--muted)]">Keine Aufgaben</p> : null}
              <ul className="space-y-2">
                {col.map((t) => (
                  <li key={t.id} draggable={write} onDragStart={() => setDrag(t.id)} className="cmx-card p-3 cursor-grab" data-testid="kanban-card">
                    <div className="text-xs text-[var(--muted)]">{PRIORITY[t.priority]}</div>
                    <button type="button" className="font-semibold text-sm text-left hover:text-[var(--accent)]" onClick={() => setEdit(t)}>
                      {t.title}
                    </button>
                    <div className="text-xs text-[var(--muted)] mt-1 flex items-center gap-1">
                      <CalendarDays size={12} aria-hidden /> <DueDate value={t.dueDate} done={t.status === 'done'} />
                    </div>
                    {/* Tastaturbedienbare Alternative zum Ziehen */}
                    <SelectField aria-label={`Status von ${t.title}`} className="mt-2" required value={t.status} onChange={(v) => v && void move(t, v)} options={Object.entries(TASK_STATUS).map(([value, x]) => ({ value: value as TaskStatus, label: x.label }))} isDisabled={!write} />
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
      <TaskDialog value={edit} onNew={() => setEdit('new')} onClose={() => setEdit(null)} onSaved={() => (setEdit(null), setK((x) => x + 1))} />
    </div>
  );
}

/* ======================================================================= Kalender */

type CalView = 'day' | 'week' | 'month' | 'quarter' | 'year';
const WD = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const startOfWeek = (d: Date) => {
  const x = new Date(d);
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
  return x;
};

interface CalEvent {
  id: string;
  date: string;
  title: string;
  kind: 'Beginn' | 'Fällig';
  onOpen: () => void;
}

export function CalendarPage({ hideHeaderStats }: { hideHeaderStats?: boolean }) {
  const [k, setK] = useState(0);
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [view, setView] = useState<CalView>('month');
  const [cursor, setCursor] = useState(() => new Date());
  const [edit, setEdit] = useState<Task | 'new' | null>(null);
  const [newDate, setNewDate] = useState<string | null>(null);
  const { value, status, error, reload } = useTaskData(k, filters.archived);
  const today = iso(new Date());

  const events = useMemo<CalEvent[]>(() => {
    if (!value) return [];
    const tasks = applyFilters(value.tasks, value.projects, filters);
    const ev: CalEvent[] = [];
    for (const t of tasks) {
      if (t.startDate) ev.push({ id: `${t.id}-s`, date: t.startDate, title: t.title, kind: 'Beginn', onOpen: () => setEdit(t) });
      if (t.dueDate) ev.push({ id: `${t.id}-d`, date: t.dueDate, title: t.title, kind: 'Fällig', onOpen: () => setEdit(t) });
    }
    for (const p of value.projects.filter((p) => !filters.project || p.id === filters.project)) {
      if (p.startDate) ev.push({ id: `${p.id}-s`, date: p.startDate, title: p.name, kind: 'Beginn', onOpen: () => navigate(href(`projects/${p.id}`, 'projects')) });
      if (p.dueDate) ev.push({ id: `${p.id}-d`, date: p.dueDate, title: p.name, kind: 'Fällig', onOpen: () => navigate(href(`projects/${p.id}`, 'projects')) });
    }
    return ev;
  }, [value, filters]);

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
      <div key={ds} className={cx('border-r border-b border-[var(--border)] p-1.5 min-w-0', tall ? 'min-h-24' : 'min-h-12', !inMonth && 'bg-[var(--surface-secondary)]')} data-testid={`cal-day-${ds}`} onDoubleClick={() => (setNewDate(ds), setEdit('new'))}>
        <span className={cx('text-xs inline-grid place-items-center min-w-6 h-6 rounded-md', ds === today ? 'bg-[var(--accent)] text-white font-semibold' : 'text-[var(--muted)]')}>{d.getDate()}</span>
        <ul className="mt-1 space-y-1">
          {evs.slice(0, 3).map((e) => (
            <li key={e.id}>
              <button type="button" onClick={e.onOpen} className="w-full text-left rounded-md bg-[var(--accent-soft)] px-1.5 py-1 text-[11px] leading-tight text-[var(--accent-soft-foreground)] truncate">
                {e.title}
                <span className="block opacity-70">{e.kind}</span>
              </button>
            </li>
          ))}
          {evs.length > 3 ? <li className="text-[10px] text-[var(--muted)]">+{evs.length - 3} weitere</li> : null}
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
      <PageHeader title={PAGE_TEXT.calendar!.title} subtitle={PAGE_TEXT.calendar!.subtitle} onAdd={() => (setNewDate(null), setEdit('new'))} />
      {hideHeaderStats ? null : <TaskHeader tasks={value.tasks} projects={value.projects} filters={filters} setFilters={setFilters} />}
      {hideHeaderStats ? <TaskHeader tasks={value.tasks} projects={value.projects} filters={filters} setFilters={setFilters} compact /> : null}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
        <div className="flex items-center gap-2">
          <IconButton icon={ChevronLeft} label="Zurück" onPress={() => shift(-1)} size="sm" />
          <span className="font-semibold min-w-36 text-center" aria-live="polite" data-testid="cal-title">
            {title}
          </span>
          <IconButton icon={ChevronRight} label="Weiter" onPress={() => shift(1)} size="sm" />
          <Button size="sm" onPress={() => setCursor(new Date())}>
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
      <TaskDialog value={edit} onNew={() => setEdit('new')} onClose={() => setEdit(null)} onSaved={() => (setEdit(null), setK((x) => x + 1))} defaults={newDate ? { startDate: newDate, dueDate: newDate } : undefined} />
    </div>
  );
}

/* ======================================================================= Zeitleiste / Gantt */

export function GanttPage() {
  const [k, setK] = useState(0);
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [edit, setEdit] = useState<Task | 'new' | null>(null);
  const fmt = useFormat();
  const { value, status, error, reload } = useTaskData(k, filters.archived);
  if (status === 'loading' && !value) return <LoadingState />;
  if (status === 'error' || !value) return <ErrorState message={error} onRetry={reload} />;
  const tasks = applyFilters(value.tasks, value.projects, filters);
  const rows: Array<{ id: string; title: string; start: string; end: string; progress: number; open: () => void; kind: string }> = [
    ...value.projects.filter((p) => p.startDate && p.dueDate && (!filters.project || p.id === filters.project)).map((p) => ({ id: p.id, title: p.name, start: p.startDate!, end: p.dueDate!, progress: p.progress, open: () => navigate(href(`projects/${p.id}`, 'projects')), kind: 'Projekt' })),
    ...tasks.filter((t) => t.startDate && t.dueDate).map((t) => ({ id: t.id, title: t.title, start: t.startDate!, end: t.dueDate!, progress: t.progress, open: () => setEdit(t), kind: 'Aufgabe' })),
  ];
  const min = rows.length ? rows.reduce((m, r) => (r.start < m ? r.start : m), rows[0]!.start) : iso(new Date());
  const max = rows.length ? rows.reduce((m, r) => (r.end > m ? r.end : m), rows[0]!.end) : iso(new Date());
  const t0 = new Date(`${min}T00:00:00`).getTime();
  const span = Math.max(1, (new Date(`${max}T00:00:00`).getTime() - t0) / 86400000 + 1);
  const pos = (d: string) => (((new Date(`${d}T00:00:00`).getTime() - t0) / 86400000) / span) * 100;
  const ticks = Array.from({ length: 6 }, (_, i) => iso(new Date(t0 + ((span - 1) * i * 86400000) / 5)));
  return (
    <div data-testid="page-gantt">
      <PageHeader title={PAGE_TEXT.gantt!.title} subtitle={PAGE_TEXT.gantt!.subtitle} onAdd={() => setEdit('new')} />
      <TaskHeader tasks={value.tasks} projects={value.projects} filters={filters} setFilters={setFilters} />
      <div className="cmx-card overflow-x-auto">
        <div className="min-w-[720px]">
          <div className="grid grid-cols-[220px_1fr] border-b border-[var(--border)] text-xs font-semibold">
            <div className="p-3">Aufgabe / Projekt</div>
            <div className="relative h-10">
              {ticks.map((t) => (
                <span key={t} className="absolute top-3 -translate-x-1/2 text-[var(--muted)] font-normal" style={{ left: `${pos(t)}%` }}>
                  {fmt.date(t).slice(0, 6)}
                </span>
              ))}
            </div>
          </div>
          {rows.length === 0 ? <p className="p-6 text-sm text-[var(--muted)]">Keine Einträge mit Start und Fälligkeit.</p> : null}
          {rows.map((r) => (
            <div key={r.id} className="grid grid-cols-[220px_1fr] border-b border-[var(--separator)]" data-testid="gantt-row">
              <div className="p-3 min-w-0">
                <button type="button" className="font-semibold text-sm truncate block text-left hover:text-[var(--accent)]" onClick={r.open}>
                  {r.title}
                </button>
                <div className="text-[11px] text-[var(--muted)]">
                  {r.kind} · {fmt.date(r.start)} – {fmt.date(r.end)}
                </div>
              </div>
              <div className="relative">
                <div
                  className="absolute top-1/2 -translate-y-1/2 h-6 rounded-md bg-[var(--accent-soft)] overflow-hidden text-[10px] grid place-items-center text-[var(--accent-soft-foreground)]"
                  style={{ left: `${pos(r.start)}%`, width: `${Math.max(1.5, pos(r.end) - pos(r.start) + 100 / span)}%` }}
                  role="img"
                  aria-label={`${r.title}: ${fmt.date(r.start)} bis ${fmt.date(r.end)}, ${r.progress} %`}
                >
                  <span className="absolute inset-y-0 left-0 bg-[var(--accent)]/30" style={{ width: `${r.progress}%` }} aria-hidden />
                  <span className="relative">{r.progress}%</span>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
      <TaskDialog value={edit} onNew={() => setEdit('new')} onClose={() => setEdit(null)} onSaved={() => (setEdit(null), setK((x) => x + 1))} />
    </div>
  );
}

/* ======================================================================= Tickets & Support */

export function TicketsList() {
  const { api } = useApp();
  const route = useRoute();
  const mod = route.params.get('module') ?? 'tickets';
  const columns: ColumnDef<Ticket>[] = [
    { key: 'subject', label: 'Betreff', width: 220, primary: true, render: (t) => t.subject },
    { key: 'status', label: 'Status', width: 140, render: (t) => <StatusChip tone={TICKET_STATUS[t.status].tone}>{TICKET_STATUS[t.status].label}</StatusChip> },
    { key: 'description', label: 'Beschreibung', width: 280, render: (t) => <span className="line-clamp-1">{t.description}</span> },
    { key: 'attachments', label: 'Anhang', width: 100, filter: 'none', render: (t) => (t.fileIds.length ? `${t.fileIds.length}` : '–') },
  ];
  return (
    <ResourceListPage<Ticket>
      listKey="tickets"
      pageKey="tickets"
      perm="tickets"
      entity="ticket"
      backup="tickets"
      service={api.tickets}
      columns={columns}
      rowLabel={(t) => t.subject}
      onOpen={(t) => navigate(href(`tickets/${t.id}`, mod))}
      onNew={() => navigate(href('tickets/new', mod))}
    />
  );
}

export function TicketEditor({ id }: { id: string }) {
  const { api, session } = useApp();
  const can = useCan();
  const route = useRoute();
  const mod = route.params.get('module') ?? 'tickets';
  const ed = useEditor<Ticket, TicketInput>(api.tickets, id, () => ({ subject: '', description: '', status: 'open', priority: 'normal', contactId: null, projectId: null, fileIds: [], responsibleUserId: session.user.id, timeSpentMinutes: 0 }));
  const ro = !can('tickets.write');
  const back = () => navigate(href('tickets', mod));
  if (ed.status === 'loading') return <LoadingState />;
  if (ed.status === 'forbidden') return <ForbiddenState what="dieses Ticket" />;
  if (ed.status === 'error') return <ErrorState message={ed.loadError} onRetry={ed.reload} />;
  const d = ed.draft;
  const set = ed.update;
  return (
    <div className="pb-6" data-testid="ticket-editor">
      <EditorHeader
        title={d.subject || 'Neues Ticket'}
        onAdd={ro ? undefined : ed.isNew ? ed.reset : () => navigate(href('tickets/new', mod))}
        addLabel="Ticket: neu anlegen"
        dirty={ed.dirty}
        onBack={back}
        onCancel={() => (ed.dirty ? ed.reset() : back())}
        onSave={ro ? undefined : async () => {
          const s = await ed.save();
          if (s && ed.isNew) navigate(href(`tickets/${s.id}`, mod), { replace: true });
        }}
        saving={ed.saving}
      />
      <div className="grid gap-4 xl:grid-cols-[1fr_360px] items-start">
        <SectionCard title="Ticket" icon={Headset}>
          <TextField label="Betreff" required value={d.subject} onChange={(v) => set({ subject: v })} error={ed.fieldErrors.subject} disabled={ro} data-testid="field-subject" />
          <TextArea label="Beschreibung" className="mt-3" rows={8} value={d.description} onChange={(v) => set({ description: v })} disabled={ro} />
        </SectionCard>
        <div className="space-y-4">
          <SectionCard title="Status">
            <div className="space-y-3">
              <SelectField label="Status" required value={d.status} onChange={(v) => v && set({ status: v })} options={Object.entries(TICKET_STATUS).map(([value, s]) => ({ value: value as TicketStatus, label: s.label }))} isDisabled={ro} />
              <SelectField label="Priorität" required value={d.priority} onChange={(v) => v && set({ priority: v })} options={Object.entries(PRIORITY).map(([value, l]) => ({ value: value as Priority, label: l }))} isDisabled={ro} />
              <ContactField value={d.contactId} onChange={(v) => set({ contactId: v })} disabled={ro} />
              <ProjectField value={d.projectId} onChange={(v) => set({ projectId: v })} disabled={ro} />
              <NumberField label="Erfasste Zeit (min)" value={d.timeSpentMinutes} onChange={(v) => set({ timeSpentMinutes: Math.max(0, Math.round(v ?? 0)) })} disabled={ro} />
              <UserField value={d.responsibleUserId} onChange={(v) => set({ responsibleUserId: v })} disabled={ro} />
            </div>
          </SectionCard>
          <RecordFiles title="Anhänge" fileIds={d.fileIds} onChange={(fileIds) => set({ fileIds })} link={ed.record ? `ticket:${ed.record.id}` : undefined} disabled={ro} />
        </div>
      </div>
    </div>
  );
}

export function SupportOverview() {
  const { api } = useApp();
  const fmt = useFormat();
  const [group, setGroup] = useState<string | null>(null);
  const { value, status, error, reload } = useLoad(() => api.tickets.list({ page: 1, pageSize: 1000 }), [api]);
  const projects = useProjects();
  const label = useLookupLabel();
  if (status === 'loading') return <LoadingState />;
  if (status === 'error' || !value) return <ErrorState message={error} onRetry={reload} />;
  const all = value.items.filter((t) => !group || projects.find((p) => p.id === t.projectId)?.groupId === group);
  const open = all.filter((t) => t.status !== 'closed');
  const recent = [...all].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const groups = Array.from(new Set(projects.map((p) => p.groupId).filter(Boolean))) as string[];
  const list = (items: Ticket[], right: (t: Ticket) => ReactNode) => (
    <ul className="mt-3 space-y-2">
      {items.length === 0 ? <li className="text-sm text-[var(--muted)]">Keine Einträge.</li> : null}
      {items.slice(0, 6).map((t) => (
        <li key={t.id} className="flex justify-between gap-2 text-sm">
          <a href={href(`tickets/${t.id}`, 'tickets')} className="min-w-0">
            <span className="font-medium block truncate">{t.subject}</span>
            <span className="text-xs text-[var(--muted)]">{TICKET_STATUS[t.status].label}</span>
          </a>
          {right(t)}
        </li>
      ))}
    </ul>
  );
  return (
    <div data-testid="page-support">
      <PageHeader title={PAGE_TEXT.support!.title} subtitle={PAGE_TEXT.support!.subtitle} onAdd={() => navigate(href('tickets/new', 'tickets'))} />
      <SelectField aria-label="Gruppe" className="w-52 mb-4" placeholder="Alle Gruppen" value={group} onChange={setGroup} options={groups.map((g) => ({ value: g, label: label(g) }))} />
      <div className="cmx-card p-4">
        <div className="grid gap-3 grid-cols-2 xl:grid-cols-4">
          <StatTile value={all.length} label="Tickets gesamt" icon={Headset} />
          <StatTile value={open.length} label="Offene Tickets" icon={Headset} />
          <StatTile value={all.length - open.length} label="Abgeschlossen" icon={CheckCheck} />
          <StatTile value={`${all.reduce((s, t) => s + t.timeSpentMinutes, 0)} min`} label="Erfasste Arbeitszeit" icon={Clock} />
        </div>
        <div className="grid gap-4 mt-4 lg:grid-cols-2">
          <div className="cmx-card p-4 shadow-none">
            <h2 className="font-semibold">Offene Tickets</h2>
            {list(open, (t) => <span className="text-xs">{fmt.date(t.updatedAt)}</span>)}
          </div>
          <div className="cmx-card p-4 shadow-none">
            <h2 className="font-semibold">Zuletzt aktualisiert</h2>
            {list(recent, (t) => <StatusChip tone={TICKET_STATUS[t.status].tone}>{TICKET_STATUS[t.status].label}</StatusChip>)}
          </div>
        </div>
      </div>
    </div>
  );
}
