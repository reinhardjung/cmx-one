import { formatDuration, GRANT_RANK, type GrantLevel, type StatusLookupType, type ListQuery, type ListResult, type Priority, type Project, type ProjectInput, type ProjectStatus, type RecordMeta, type Task, type TaskInput, type TaskStatus, type Ticket, type TicketInput, type TicketStatus, type TicketTiming, formatWorkMinutes, receiptTotals, type Receipt } from '@cmx/contracts';
import { BarChart3, DateField, Inbox,
  Checkbox,
  Diamond,
  GitBranch,
  formatMoney,
  Receipt as ReceiptIcon,
  Trash2,
  Button,
  CalendarDays,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  Clock,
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
  cx,
  Columns3,
  GanttChart,
  ListChecks,
  SwitchField,
  Tabs,
  type ColumnDef,
  type Tone,
} from '@cmx/core';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useApp, useCan, useLookupLabel, useUserName } from '../../app/context';
import { errorMessage, useLoad } from '../../app/hooks';
import { PAGE_TEXT } from '../../app/nav';
import { href, navigate, useRoute } from '../../app/router';
import { ContactCard, ContactField, LookupField, ProjectField, useContactOptions, useProjects, UserField } from '../shared/fields';
import { AiCard } from '../shared/AiCard';
import { RecordFiles } from '../shared/RecordFiles';
import { CommentsCard, type TimelineEvent } from '../shared/Comments';
import { ResourceListPage, type ListExtraView } from '../shared/ResourceListPage';
import { stripMeta, useEditor } from '../shared/useEditor';
import { BoardState, KanbanBoard, listAll, Timeline, type TimelineRow } from './boards';
import { GrantsCard } from './GrantsCard';
import { useTicketMail } from './TicketMail';
import { calendarOverview, projectOverview, taskOverview, ticketOverview } from './ProjectOverview';
import { TimeEntriesCard } from './TimeTracking';
import { useModuleOverview } from '../shared/ModuleOverview';

/** Freigabe je Eintrag als Zahl; ohne Angabe (neuer Eintrag) voller Zugriff */
const rankOf = (l: GrantLevel | undefined) => (l ? GRANT_RANK[l] : 4);

export const PROJECT_STATUS: Record<ProjectStatus, { label: string; tone: Tone }> = {
  planned: { label: 'Geplant', tone: 'neutral' },
  in_progress: { label: 'In Arbeit', tone: 'accent' },
  on_hold: { label: 'Pausiert', tone: 'warning' },
  done: { label: 'Abgeschlossen', tone: 'success' },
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

/* ======================================================================= Konfigurierbare Status (Altversion) */
const CATEGORY_TONE: Record<StatusLookupType, Record<string, { label: string; tone: Tone }>> = { 'project.status': PROJECT_STATUS, 'project.taskStatus': TASK_STATUS, 'project.ticketStatus': TICKET_STATUS };
type WorkflowStatus = { id: string; label: string; category: string; active: boolean; sortOrder: number };
/**
 * Status aus der Nachschlagetabelle: Bezeichnung/Reihenfolge konfigurierbar, Farbe aus der Grundbedeutung.
 * Ohne konfigurierte Werte (z. B. älterer lokaler Stand) gelten die Grundbedeutungen.
 */
export function useWorkflow(type: StatusLookupType) {
  const { lookups } = useApp();
  const tones = CATEGORY_TONE[type];
  const real: WorkflowStatus[] = lookups
    .filter((l) => l.type === type && l.category)
    .map((l) => ({ id: l.id, label: l.label, category: l.category!, active: l.active, sortOrder: l.sortOrder }))
    .sort((a, b) => a.sortOrder - b.sortOrder || a.label.localeCompare(b.label, 'de-CH'));
  const configured = real.length > 0;
  const all: WorkflowStatus[] = configured ? real : Object.entries(tones).map(([k, v], i) => ({ id: k, label: v.label, category: k, active: true, sortOrder: i }));
  const active = all.filter((x) => x.active);
  const find = (r: { status: string; statusId?: string | null }) => all.find((x) => x.id === r.statusId) ?? all.find((x) => x.category === r.status);
  return {
    configured,
    active,
    of: (r: { status: string; statusId?: string | null }) => {
      const x = find(r);
      return { id: x?.id ?? r.status, label: x?.label ?? tones[r.status]?.label ?? r.status, tone: tones[r.status]?.tone ?? ('neutral' as Tone) };
    },
    options: (current?: string | null) => [...active, ...all.filter((x) => !x.active && x.id === current)].map((x) => ({ value: x.id, label: x.active ? x.label : `${x.label} (inaktiv)` })),
    /** Auswahl → Felder für den Datensatz (Grundbedeutung folgt) */
    pick: (id: string | null | undefined) => {
      const x = all.find((y) => y.id === id) ?? all.find((y) => y.category === id);
      return x ? { status: x.category, statusId: configured ? x.id : null } : null;
    },
    // erster Status je Grundbedeutung behält den Testschlüssel der Grundbedeutung (stabile Tests/Links)
    columns: active.map((x) => ({ key: x.id, label: x.label, tone: tones[x.category]?.tone ?? ('neutral' as Tone), testKey: all.find((y) => y.category === x.category)?.id === x.id ? x.category : x.id })),
    filter: (id: string): Record<string, string> => (configured ? { statusId: id } : { status: all.find((x) => x.id === id)?.label ?? id }),
  };
}
function TicketStatusText({ t }: { t: { status: string; statusId?: string | null } }) {
  return <>{useWorkflow('project.ticketStatus').of(t).label}</>;
}
function StatusBadge({ type, r }: { type: StatusLookupType; r: { status: string; statusId?: string | null } }) {
  const s = useWorkflow(type).of(r);
  return <StatusChip tone={s.tone}>{s.label}</StatusChip>;
}

/* ======================================================================= Gemeinsam: Status-Tabs, „Nur meine“ */

/** „Nur meine“ als Schalter in der Werkzeugleiste (Designentscheid 30.11.2026, ersetzt die Filterzeile). */
function OnlyMine({ value, onChange }: { value: boolean; onChange: (v: boolean) => void }) {
  return (
    <span data-testid="filter-only-mine">
      <SwitchField label="Nur meine" checked={value} onChange={onChange} />
    </span>
  );
}

/** Anzahl je Status für die Reiter (ein leichter Abruf je Status). */
function useStatusCounts<K extends string>(svc: { list(q: ListQuery): Promise<ListResult<unknown>> }, keys: K[], base: Record<string, string>, reloadKey: unknown, filterOf: (k: K) => Record<string, string>) {
  const { value } = useLoad(async () => {
    const all = await svc.list({ page: 1, pageSize: 1, filters: base });
    const per = await Promise.all(keys.map((k) => svc.list({ page: 1, pageSize: 1, filters: { ...base, ...filterOf(k) } })));
    return { all: all.total, ...Object.fromEntries(keys.map((k, i) => [k, per[i]!.total])) } as Record<K | 'all', number>;
  }, [svc, JSON.stringify(base), JSON.stringify(keys), reloadKey]);
  return value;
}

const saveStatus = async <T extends RecordMeta & { status: string; progress: number }>(svc: { save(c: { id: string; expectedVersion: number; data: never }): Promise<unknown> }, r: T, next: { status: string; statusId: string | null }) => {
  const data = stripMeta(r) as unknown as Record<string, unknown>;
  await svc.save({ id: r.id, expectedVersion: r.version, data: { ...data, ...next, progress: next.status === 'done' ? 100 : r.progress } as never });
};

/* ======================================================================= Projekte */

export function ProjectsList() {
  const { api, session } = useApp();
  const can = useCan();
  const route = useRoute();
  const mod = route.params.get('module') ?? 'projects';
  const userName = useUserName();
  const contacts = useContactOptions();
  const [tab, setTab] = useState<string>('all');
  const [mine, setMine] = useState(false);
  const [k, setK] = useState(0);
  const wf = useWorkflow('project.status');
  const base: Record<string, string> = mine ? { responsibleUserId: session.user.id } : {};
  const counts = useStatusCounts(api.projects, wf.active.map((x) => x.id), base, k, wf.filter);
  const open = (p: Project) => navigate(href(`projects/${p.id}`, mod));
  const columns: ColumnDef<Project>[] = [
    { key: 'name', label: 'Name', width: 200, primary: true, render: (p) => p.name },
    { key: 'status', label: 'Status', width: 140, render: (p) => <StatusBadge type="project.status" r={p} /> },
    { key: 'responsible', label: 'Verantwortlich', width: 160, render: (p) => userName(p.responsibleUserId) },
    { key: 'progress', label: 'Fortschritt', width: 140, filter: 'none', render: (p) => <MiniProgress kind="progress" value={p.progress} label={`Fortschritt ${p.name}`} /> },
    { key: 'dueDate', label: 'Fälligkeit', width: 150, filter: 'date', render: (p) => <DueDate value={p.dueDate} done={p.status === 'done'} /> },
    { key: 'customer', label: 'Kunde', width: 170, render: (p) => contacts.find((c) => c.value === p.contactId)?.label ?? '' },
  ];
  const views: ListExtraView[] = [
    {
      key: 'kanban',
      label: 'Kanban',
      icon: Columns3,
      render: (ctx) => <ProjectKanban filters={ctx.filters} reloadKey={ctx.reloadKey} onChanged={() => (ctx.reload(), setK((x) => x + 1))} onOpen={open} onAdd={(st) => navigate(href('projects/new', mod, { status: st }))} canWrite={can('projects.write')} />,
    },
    { key: 'timeline', label: 'Zeitleiste', icon: GanttChart, render: (ctx) => <ProjectTimeline filters={ctx.filters} reloadKey={ctx.reloadKey} mod={mod} /> },
  ];
  return (
    <ResourceListPage<Project>
      listKey="projects"
      pageKey="projects"
      perm="projects"
      overview={projectOverview(mod, k)}
      entity="project"
      backup="projects"
      service={api.projects}
      columns={columns}
      rowLabel={(p) => p.name}
      defaultSort={{ field: 'name', direction: 'asc' }}
      onOpen={open}
      onNew={() => navigate(href('projects/new', mod))}
      baseFilters={{ ...base, ...(tab === 'all' ? {} : wf.filter(tab)) }}
      reloadKey={`${tab}-${mine}-${k}`}
      toolbarStart={<OnlyMine value={mine} onChange={setMine} />}
      views={views}
      above={
        <div className="mb-3 -mt-2">
          <Tabs
            label="Projektstatus"
            selected={tab}
            onChange={setTab}
            tabs={[{ key: 'all', label: 'Alle', count: counts?.all }, ...wf.active.map((st) => ({ key: st.id, label: st.label, count: counts?.[st.id] }))]}
          />
        </div>
      }
      renderCard={(p) => (
        <span className="block min-w-0">
          <span className="flex items-center gap-2">
            <span className="font-semibold truncate flex-1">{p.name}</span>
            <StatusBadge type="project.status" r={p} />
          </span>
          <span className="block text-sm text-[var(--muted)] truncate">{contacts.find((c) => c.value === p.contactId)?.label ?? ''}</span>
          <span className="block mt-2"><MiniProgress kind="progress" value={p.progress} label={`Fortschritt ${p.name}`} /></span>
        </span>
      )}
    />
  );
}

function ProjectKanban({ filters, reloadKey, onChanged, onOpen, onAdd, canWrite }: { filters: Record<string, string>; reloadKey: unknown; onChanged: () => void; onOpen: (p: Project) => void; onAdd: (s: string) => void; canWrite: boolean }) {
  const { api } = useApp();
  const wf = useWorkflow('project.status');
  const userName = useUserName();
  const contacts = useContactOptions();
  const { value, status, error, reload } = useLoad(() => listAll(api.projects, filters), [api, JSON.stringify(filters), reloadKey]);
  if (!value) return <BoardState status={status} error={error} onRetry={reload} />;
  return (
    <KanbanBoard<Project, string>
      label="Projekte nach Status"
      columns={wf.columns}
      items={value}
      statusOf={(p) => wf.of(p).id}
      title={(p) => p.name}
      canWrite={canWrite}
      onOpen={onOpen}
      onAdd={onAdd}
      onMove={async (p, to) => {
        try {
          await saveStatus(api.projects as never, p, wf.pick(to)!);
          notify.success(`„${p.name}“ → ${wf.of(wf.pick(to)!).label}`);
          onChanged();
        } catch (e) {
          notify.error('Verschieben fehlgeschlagen', errorMessage(e));
        }
      }}
      renderCard={(p) => (
        <>
          <span className="font-semibold">{p.name}</span>
          <span className="text-xs text-[var(--muted)] truncate">{contacts.find((c) => c.value === p.contactId)?.label ?? ''}</span>
          <MiniProgress kind="progress" value={p.progress} label={`Fortschritt ${p.name}`} />
          <span className="flex items-center gap-2 text-xs">
            <DueDate value={p.dueDate} done={p.status === 'done'} />
            <span className="flex-1" />
            <Initials name={userName(p.responsibleUserId)} />
          </span>
        </>
      )}
    />
  );
}

function ProjectTimeline({ filters, reloadKey, mod }: { filters: Record<string, string>; reloadKey: unknown; mod: string }) {
  const { api } = useApp();
  const userName = useUserName();
  const { value, status, error, reload } = useLoad(async () => {
    const [projects, tasks] = await Promise.all([listAll(api.projects, filters), listAll(api.tasks, {})]);
    return { projects, tasks };
  }, [api, JSON.stringify(filters), reloadKey]);
  if (!value) return <BoardState status={status} error={error} onRetry={reload} />;
  const rows: TimelineRow[] = value.projects.map((p) => ({
    id: p.id,
    title: p.name,
    sub: userName(p.responsibleUserId),
    start: p.startDate,
    end: p.dueDate,
    progress: p.progress,
    done: p.status === 'done',
    open: () => navigate(href(`projects/${p.id}`, mod)),
    children: value.tasks
      .filter((t) => t.projectId === p.id)
      .map((t) => ({ id: t.id, title: t.title, sub: userName(t.responsibleUserId), start: t.startDate, end: t.dueDate, progress: t.progress, done: t.status === 'done', open: () => navigate(href(`tasks/${t.id}`, mod, { return: 'projects' })) })),
  }));
  return <Timeline rows={rows} label="Zeitleiste der Projekte" nameHeader="Projekt / Aufgabe" />;
}

function Initials({ name }: { name: string }) {
  const ini = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('');
  return (
    <span className="size-6 rounded-full bg-[var(--cmx-icon-tile)] text-[var(--accent)] text-[11px] font-semibold grid place-items-center" title={name} aria-label={name}>
      {ini || '–'}
    </span>
  );
}

export function ProjectEditor({ id }: { id: string }) {
  const { api, session } = useApp();
  const can = useCan();
  const route = useRoute();
  const mod = route.params.get('module') ?? 'projects';
  const wf = useWorkflow('project.status');
  const initial = wf.pick(route.params.get('status')) ?? wf.pick('planned') ?? { status: 'planned', statusId: null };
  const ed = useEditor<Project, ProjectInput>(api.projects, id, () => ({ name: '', description: '', status: initial.status as ProjectStatus, statusId: initial.statusId, progress: 0, startDate: todayIso(), dueDate: null, contactId: null, groupId: null, responsibleUserId: session.user.id, fileIds: [] }));
  const ro = !can('projects.write') || rankOf(ed.record?.myAccess) < 3;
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
        <div className="space-y-4 min-w-0">
        <SectionCard title="Projekt" icon={FolderKanban}>
          <FormGrid cols={3}>
            <TextField label="Name" required className="sm:col-span-2" value={d.name} onChange={(v) => set({ name: v })} error={ed.fieldErrors.name} disabled={ro} data-testid="field-name" />
            <SelectField label="Status" required value={wf.of(d).id} onChange={(v) => { const n = wf.pick(v); if (n) set({ status: n.status as ProjectStatus, statusId: n.statusId, progress: n.status === 'done' ? 100 : d.progress }); }} options={wf.options(d.statusId)} isDisabled={ro} data-testid="field-status" />
            <DateField label="Start" value={d.startDate ?? ''} onChange={(v) => set({ startDate: v || null })} disabled={ro} />
            <DateField label="Fälligkeit" value={d.dueDate ?? ''} onChange={(v) => set({ dueDate: v || null })} error={ed.fieldErrors.dueDate} disabled={ro} />
            <NumberField label="Fortschritt (%)" value={d.progress} onChange={(v) => set({ progress: Math.max(0, Math.min(100, Math.round(v ?? 0))) })} disabled={ro} />
            <LookupField label="Gruppe" type="project.group" value={d.groupId} onChange={(v) => set({ groupId: v as string | null })} pending={ed.pending} setPending={ed.setPending} disabled={ro} />
          </FormGrid>
          <TextArea label="Beschreibung" className="mt-3" rows={5} value={d.description} onChange={(v) => set({ description: v })} disabled={ro} />
        </SectionCard>
        {/* G29: Aufgaben, Tickets, Belege und Zeiteinträge des Projekts mit Summen, neben den Dateien */}
        {ed.record ? (
          <div className="grid gap-4 lg:grid-cols-2 items-start" data-testid="project-cards">
            <ProjectTasksCard projectId={ed.record.id} mod={mod} canWrite={!ro && can('tasks.write')} />
            {can('tickets.read') ? <ProjectTicketsCard projectId={ed.record.id} contactId={d.contactId} canWrite={!ro && can('tickets.write')} /> : null}
            {can('receipts.read') ? <ProjectReceiptsCard projectId={ed.record.id} contactId={d.contactId} canWrite={can('receipts.write')} /> : null}
            <TimeEntriesCard target={{ projectId: ed.record.id }} canWrite={can('tasks.write') && rankOf(ed.record.myAccess) >= 2} />
          </div>
        ) : null}
        {ed.record ? <CommentsCard entity="project" entityId={ed.record.id} perm="projects" canComment={rankOf(ed.record.myAccess) >= 2} /> : null}
        </div>
        <div className="space-y-4">
          <SectionCard title="Zuständig">
            <UserField value={d.responsibleUserId} onChange={(v) => set({ responsibleUserId: v })} disabled={ro} />
          </SectionCard>
          <ContactCard value={d.contactId} onChange={(v) => set({ contactId: v })} disabled={ro} />
          <RecordFiles fileIds={d.fileIds} onChange={(fileIds) => set({ fileIds })} link={ed.record ? `project:${ed.record.id}` : undefined} disabled={ro} />
          {ed.record ? <GrantsCard entity="project" id={ed.record.id} myAccess={ed.record.myAccess} /> : null}
        </div>
      </div>
    </div>
  );
}

/** Summenzeile unter den Projektkarten */
const CardFooter = ({ children, testId }: { children: ReactNode; testId?: string }) => (
  <p className="mt-3 pt-2 border-t border-[var(--separator)] text-sm flex flex-wrap gap-x-3 gap-y-1" data-testid={testId}>
    {children}
  </p>
);

/** Aufgaben des Projekts im Projekt-Editor, „+“ legt eine Aufgabe in diesem Projekt an. */
function ProjectTasksCard({ projectId, mod, canWrite }: { projectId: string; mod: string; canWrite: boolean }) {
  const { api } = useApp();
  const { value } = useLoad(() => listAll(api.tasks, { projectId }), [api, projectId]);
  const open = (value ?? []).filter((t) => t.status !== 'done');
  const sorted = [...open.sort((a, b) => (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999')), ...(value ?? []).filter((t) => t.status === 'done')];
  return (
    <SectionCard title="Aufgaben" icon={ListChecks} onAdd={canWrite ? () => navigate(href('tasks/new', mod, { project: projectId, return: `projects/${projectId}` })) : undefined} addLabel="Aufgabe in diesem Projekt anlegen">
      {!value ? null : value.length === 0 ? <p className="text-sm text-[var(--muted)]">Noch keine Aufgaben.</p> : null}
      <ul className="space-y-1.5" data-testid="project-tasks">
        {sorted.slice(0, 8).map((t) => (
          <li key={t.id}>
            <a href={href(`tasks/${t.id}`, mod, { return: `projects/${projectId}` })} className="flex items-center gap-2 text-sm hover:text-[var(--accent)]">
              <StatusBadge type="project.taskStatus" r={t} />
              <span className="truncate flex-1">{t.title}</span>
              <DueDate value={t.dueDate} done={t.status === 'done'} />
            </a>
          </li>
        ))}
      </ul>
      {value?.length ? (
        <CardFooter testId="project-tasks-sum">
          <span className="font-semibold">{open.length} offen</span>
          <span className="text-[var(--muted)]">{value.length - open.length} erledigt</span>
          <span className="text-[var(--muted)]">Zeit {formatWorkMinutes(value.reduce((s2, t) => s2 + t.timeSpentMinutes, 0))}</span>
        </CardFooter>
      ) : null}
    </SectionCard>
  );
}

/** G29: Tickets des Projekts */
function ProjectTicketsCard({ projectId, contactId, canWrite }: { projectId: string; contactId: string | null; canWrite: boolean }) {
  const { api } = useApp();
  const { value } = useLoad(() => listAll(api.tickets, { projectId }), [api, projectId]);
  const open = (value ?? []).filter((t) => t.status !== 'closed');
  return (
    <SectionCard title="Tickets" icon={Headset} onAdd={canWrite ? () => navigate(href('tickets/new', 'tickets', { project: projectId, ...(contactId ? { contact: contactId } : {}) })) : undefined} addLabel="Ticket in diesem Projekt anlegen">
      {!value ? null : value.length === 0 ? <p className="text-sm text-[var(--muted)]">Noch keine Tickets.</p> : null}
      <ul className="space-y-1.5" data-testid="project-tickets">
        {[...open, ...(value ?? []).filter((t) => t.status === 'closed')].slice(0, 8).map((t) => (
          <li key={t.id}>
            <a href={href(`tickets/${t.id}`, 'tickets')} className="flex items-center gap-2 text-sm hover:text-[var(--accent)]">
              <StatusBadge type="project.ticketStatus" r={t} />
              <span className="truncate flex-1">{t.subject}</span>
              <span className="text-xs text-[var(--muted)] tabular-nums">{t.number}</span>
            </a>
          </li>
        ))}
      </ul>
      {value?.length ? (
        <CardFooter testId="project-tickets-sum">
          <span className="font-semibold">{open.length} offen</span>
          <span className="text-[var(--muted)]">{value.length - open.length} abgeschlossen</span>
          <span className="text-[var(--muted)]">Zeit {formatWorkMinutes(value.reduce((s2, t) => s2 + t.timeSpentMinutes, 0))}</span>
        </CardFooter>
      ) : null}
    </SectionCard>
  );
}

/** G29: Belege des Projekts mit Summen (Rechnungen brutto, davon offen) */
function ProjectReceiptsCard({ projectId, contactId, canWrite }: { projectId: string; contactId: string | null; canWrite: boolean }) {
  const { api } = useApp();
  const { value } = useLoad(() => listAll<Receipt>(api.receipts, { projectId }), [api, projectId]);
  const invoices = (value ?? []).filter((r) => r.type === 'invoice' && r.area === 'sales' && r.status !== 'cancelled');
  const currency = invoices[0]?.currency ?? value?.[0]?.currency ?? 'CHF';
  const sameCurrency = invoices.filter((r) => r.currency === currency);
  const gross = sameCurrency.reduce((s2, r) => s2 + receiptTotals(r).gross, 0);
  const openSum = sameCurrency.filter((r) => r.paymentStatus !== 'paid').reduce((s2, r) => s2 + receiptTotals(r).open, 0);
  return (
    <SectionCard title="Belege" icon={ReceiptIcon} onAdd={canWrite ? () => navigate(href('receipts/new', 'business', { project: projectId, ...(contactId ? { contact: contactId } : {}) })) : undefined} addLabel="Beleg zu diesem Projekt anlegen">
      {!value ? null : value.length === 0 ? <p className="text-sm text-[var(--muted)]">Noch keine Belege.</p> : null}
      <ul className="space-y-1.5" data-testid="project-receipts">
        {[...(value ?? [])].sort((a, b) => b.receiptDate.localeCompare(a.receiptDate)).slice(0, 8).map((r) => (
          <li key={r.id}>
            <a href={href(`receipts/${r.id}`, 'business')} className="flex items-center gap-2 text-sm hover:text-[var(--accent)]">
              <span className="tabular-nums text-[var(--muted)] shrink-0">{r.number || 'Entwurf'}</span>
              <span className="truncate flex-1">{r.subject}</span>
              <span className="tabular-nums whitespace-nowrap">{formatMoney(receiptTotals(r).gross, r.currency)}</span>
            </a>
          </li>
        ))}
      </ul>
      {invoices.length ? (
        <CardFooter testId="project-receipts-sum">
          <span className="font-semibold">Rechnungen {formatMoney(gross, currency)}</span>
          <span className={openSum > 0.004 ? 'text-[var(--warning)]' : 'text-[var(--muted)]'}>offen {formatMoney(openSum, currency)}</span>
        </CardFooter>
      ) : null}
    </SectionCard>
  );
}

/* ======================================================================= Aufgaben: Filter (Kalender) */

interface TaskFilters {
  user: string;
  project: string;
}

function useTaskData(reloadKey: unknown) {
  const { api } = useApp();
  return useLoad(async () => {
    const [t, p] = await Promise.all([listAll(api.tasks, {}), listAll(api.projects, {})]);
    return { tasks: t, projects: p };
  }, [api, reloadKey]);
}

/** Kalender: dieselben Bedienelemente wie in den Listen (Schalter „Nur meine“, Projekt) statt Kennzahlen und Filterzeile. */
function TaskFilterBar({ projects, filters, setFilters }: { projects: Project[]; filters: TaskFilters; setFilters: (f: TaskFilters) => void }) {
  const { session } = useApp();
  return (
    <div className="flex flex-wrap items-center gap-3 mb-4" role="group" aria-label="Filter">
      <OnlyMine value={filters.user === session.user.id} onChange={(v) => setFilters({ ...filters, user: v ? session.user.id : '' })} />
      <SelectField aria-label="Projekt" className="w-52" placeholder="Alle Projekte" value={filters.project || null} onChange={(v) => setFilters({ ...filters, project: v ?? '' })} options={projects.map((p) => ({ value: p.id, label: p.name }))} />
    </div>
  );
}

const applyFilters = (tasks: Task[], f: TaskFilters) => tasks.filter((t) => (!f.user || t.responsibleUserId === f.user) && (!f.project || t.projectId === f.project));

const EMPTY_FILTERS: TaskFilters = { user: '', project: '' };

/* ======================================================================= Aufgaben */

export function TasksPage() {
  const { api, session } = useApp();
  const can = useCan();
  const route = useRoute();
  const mod = route.params.get('module') ?? 'projects';
  const userName = useUserName();
  const fmt = useFormat();
  const projects = useProjects();
  const [tab, setTab] = useState<string>('all');
  const wf = useWorkflow('project.taskStatus');
  const [mine, setMine] = useState(false);
  const [k, setK] = useState(0);
  const base: Record<string, string> = mine ? { responsibleUserId: session.user.id } : {};
  const counts = useStatusCounts(api.tasks, wf.active.map((x) => x.id), base, k, wf.filter);
  const projectName = (id: string | null) => projects.find((p) => p.id === id)?.name ?? '';
  const open = (t: Task) => navigate(href(`tasks/${t.id}`, mod));
  const columns: ColumnDef<Task>[] = [
    {
      key: 'title',
      label: 'Titel',
      width: 220,
      primary: true,
      render: (t) => (
        <span>
          {t.title}
          <span className="block text-xs text-[var(--muted)] font-normal">{projectName(t.projectId)}</span>
        </span>
      ),
    },
    { key: 'status', label: 'Status', width: 140, render: (t) => <StatusBadge type="project.taskStatus" r={t} /> },
    { key: 'responsible', label: 'Verantwortlich', width: 160, render: (t) => userName(t.responsibleUserId) },
    { key: 'dueDate', label: 'Fälligkeit', width: 140, filter: 'date', render: (t) => <DueDate value={t.dueDate} done={t.status === 'done'} /> },
    { key: 'priority', label: 'Priorität', width: 120, render: (t) => PRIORITY[t.priority] },
    { key: 'project', label: 'Projekt', width: 160, render: (t) => projectName(t.projectId) || '–' },
    // Altversion: Filter/Sortierung nach Erstellung und Änderung
    { key: 'createdAt', label: 'Erstellt', width: 170, defaultVisible: false, filter: 'none', render: (t) => fmt.dateTime(t.createdAt) },
    { key: 'updatedAt', label: 'Letzte Änderung', width: 170, defaultVisible: false, filter: 'none', render: (t) => fmt.dateTime(t.updatedAt) },
  ];
  const views: ListExtraView[] = [
    {
      key: 'kanban',
      label: 'Kanban',
      icon: Columns3,
      render: (ctx) => <TaskKanban filters={ctx.filters} reloadKey={ctx.reloadKey} onChanged={() => (ctx.reload(), setK((x) => x + 1))} onOpen={open} onAdd={(st) => navigate(href('tasks/new', mod, { status: st }))} canWrite={can('tasks.write')} projectName={projectName} />,
    },
    { key: 'timeline', label: 'Zeitleiste', icon: GanttChart, render: (ctx) => <TaskTimeline filters={ctx.filters} reloadKey={ctx.reloadKey} mod={mod} /> },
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
      onOpen={open}
      onNew={() => navigate(href('tasks/new', mod))}
      baseFilters={{ ...base, ...(tab === 'all' ? {} : wf.filter(tab)) }}
      reloadKey={`${tab}-${mine}-${k}`}
      toolbarStart={<OnlyMine value={mine} onChange={setMine} />}
      views={views}
      defaultSort={{ field: 'dueDate', direction: 'asc' }}
      above={
        <div className="mb-3 -mt-2">
          <Tabs
            label="Aufgabenstatus"
            selected={tab}
            onChange={setTab}
            tabs={[{ key: 'all', label: 'Alle', count: counts?.all }, ...wf.active.map((st) => ({ key: st.id, label: st.label, count: counts?.[st.id] }))]}
          />
        </div>
      }
      renderCard={(t) => (
        <span className="block min-w-0">
          <span className="flex items-center gap-2">
            <span className="font-semibold truncate flex-1">{t.title}</span>
            <StatusBadge type="project.taskStatus" r={t} />
          </span>
          <span className="block text-sm text-[var(--muted)] truncate">{projectName(t.projectId)}</span>
          <span className="flex items-center gap-2 text-xs mt-2">
            <DueDate value={t.dueDate} done={t.status === 'done'} />
            <span className="flex-1" />
            <Initials name={userName(t.responsibleUserId)} />
          </span>
        </span>
      )}
    />
  );
}

const PRIORITY_TONE: Record<Priority, Tone> = { low: 'success', normal: 'neutral', high: 'warning', urgent: 'danger' };

function TaskKanban({ filters, reloadKey, onChanged, onOpen, onAdd, canWrite, projectName }: { filters: Record<string, string>; reloadKey: unknown; onChanged: () => void; onOpen: (t: Task) => void; onAdd: (s: string) => void; canWrite: boolean; projectName: (id: string | null) => string }) {
  const { api } = useApp();
  const wf = useWorkflow('project.taskStatus');
  const userName = useUserName();
  const { value, status, error, reload } = useLoad(() => listAll(api.tasks, filters), [api, JSON.stringify(filters), reloadKey]);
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

function TaskTimeline({ filters, reloadKey, mod }: { filters: Record<string, string>; reloadKey: unknown; mod: string }) {
  const { api } = useApp();
  const userName = useUserName();
  const { value, status, error, reload } = useLoad(async () => {
    const [tasks, projects] = await Promise.all([listAll(api.tasks, filters), listAll(api.projects, {})]);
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

/** Aufgabe als eigene Seite wie der Kontakt-Editor (Designentscheid 30.11.2026, ersetzt den Dialog). */
export function TaskEditor({ id }: { id: string }) {
  const { api, session } = useApp();
  const can = useCan();
  const route = useRoute();
  const mod = route.params.get('module') ?? 'projects';
  const ret = route.params.get('return') ?? 'tasks';
  const p = route.params;
  const wf = useWorkflow('project.taskStatus');
  const initial = wf.pick(p.get('status')) ?? wf.pick('open') ?? { status: 'open', statusId: null };
  const ed = useEditor<Task, TaskInput>(api.tasks, id, () => ({
    title: '',
    description: '',
    status: initial.status as TaskStatus,
    statusId: initial.statusId,
    priority: 'normal',
    projectId: p.get('project'),
    startDate: p.get('start') ?? todayIso(),
    dueDate: p.get('due') ?? p.get('start'),
    progress: 0,
    responsibleUserId: session.user.id,
    timeSpentMinutes: 0,
    parentTaskId: p.get('parent'),
    isMilestone: false,
    dependsOnIds: [],
  }));
  const projectList = useProjects();
  const [allTasks, setAllTasks] = useState<Task[]>([]);
  useEffect(() => {
    listAll(api.tasks, {}).then(setAllTasks, () => setAllTasks([]));
  }, [api, ed.record?.version]);
  const ro = !can('tasks.write') || rankOf(ed.record?.myAccess) < 3;
  const back = () => navigate(href(ret, mod));
  if (ed.status === 'loading') return <LoadingState />;
  if (ed.status === 'forbidden') return <ForbiddenState what="diese Aufgabe" />;
  if (ed.status === 'error') return <ErrorState message={ed.loadError} onRetry={ed.reload} />;
  const d = ed.draft;
  const set = ed.update;
  const children = allTasks.filter((x) => ed.record && x.parentTaskId === ed.record.id);
  // Nachfahren dürfen nicht übergeordnete Aufgabe werden (keine Kreise)
  const descendantIds = new Set<string>();
  if (ed.record) {
    const stack = [ed.record.id];
    while (stack.length) {
      const cur = stack.pop()!;
      for (const x of allTasks) if (x.parentTaskId === cur && !descendantIds.has(x.id)) (descendantIds.add(x.id), stack.push(x.id));
    }
  }
  return (
    <div className="pb-6" data-testid="task-editor">
      <EditorHeader
        title={d.title || 'Neue Aufgabe'}
        subtitle={['Aufgabe', projectsName(d.projectId)].filter(Boolean).join(' · ')}
        onAdd={ro ? undefined : ed.isNew ? ed.reset : () => navigate(href('tasks/new', mod, d.projectId ? { project: d.projectId } : {}))}
        addLabel="Aufgabe: neu anlegen"
        dirty={ed.dirty}
        onBack={back}
        onCancel={() => (ed.dirty ? ed.reset() : back())}
        onSave={ro ? undefined : async () => {
          const s = await ed.save();
          if (s && ed.isNew) navigate(href(`tasks/${s.id}`, mod, ret !== 'tasks' ? { return: ret } : {}), { replace: true });
        }}
        saving={ed.saving}
      />
      <div className="grid gap-4 xl:grid-cols-[1fr_360px] items-start">
        <div className="space-y-4">
          <SectionCard title="Aufgabe" icon={ListChecks}>
            <FormGrid cols={3}>
              <TextField label="Titel" required className="sm:col-span-2 lg:col-span-3" value={d.title} onChange={(v) => set({ title: v })} error={ed.fieldErrors.title} disabled={ro} data-testid="task-title" />
              <SelectField label="Status" required value={wf.of(d).id} onChange={(v) => { const n = wf.pick(v); if (n) set({ status: n.status as TaskStatus, statusId: n.statusId, progress: n.status === 'done' ? 100 : d.progress }); }} options={wf.options(d.statusId)} isDisabled={ro} data-testid="field-status" />
              <SelectField label="Priorität" required value={d.priority} onChange={(v) => v && set({ priority: v })} options={Object.entries(PRIORITY).map(([value, l]) => ({ value: value as Priority, label: l }))} isDisabled={ro} />
              <ProjectField value={d.projectId} onChange={(v) => set({ projectId: v })} disabled={ro} />
              <NumberField label="Fortschritt (%)" value={d.progress} onChange={(v) => set({ progress: Math.max(0, Math.min(100, Math.round(v ?? 0))) })} disabled={ro} />
              <DateField label="Start" value={d.startDate ?? ''} onChange={(v) => set({ startDate: v || null })} disabled={ro} />
              <DateField label="Fälligkeit" value={d.dueDate ?? ''} onChange={(v) => set({ dueDate: v || null })} error={ed.fieldErrors.dueDate} disabled={ro} />
              <SelectField
                label="Übergeordnete Aufgabe"
                placeholder="Keine"
                value={d.parentTaskId}
                onChange={(v) => set({ parentTaskId: v })}
                options={allTasks.filter((x) => x.id !== ed.record?.id && !descendantIds.has(x.id)).map((x) => ({ value: x.id, label: x.title }))}
                error={ed.fieldErrors.parentTaskId}
                isDisabled={ro}
                data-testid="task-parent"
              />
              <div className="sm:pt-7">
                <Checkbox label="Meilenstein" checked={d.isMilestone} onChange={(v) => set({ isMilestone: v })} isDisabled={ro} data-testid="task-milestone" />
              </div>
            </FormGrid>
          </SectionCard>
          {!ed.isNew ? (
            <SectionCard
              title="Unteraufgaben"
              icon={ListChecks}
              onAdd={ro ? undefined : () => navigate(href('tasks/new', mod, { parent: ed.record!.id, ...(d.projectId ? { project: d.projectId } : {}), return: `tasks/${ed.record!.id}` }))}
              addLabel="Unteraufgabe hinzufügen"
            >
              {children.length ? (
                <ul className="divide-y divide-[var(--separator)]" data-testid="task-children">
                  {children.map((c) => (
                    <li key={c.id} className="py-1.5 flex items-center gap-2 text-sm">
                      {c.isMilestone ? <Diamond size={14} className="text-[var(--accent)] shrink-0" aria-label="Meilenstein" /> : null}
                      <button type="button" className="font-medium hover:underline truncate text-left" onClick={() => navigate(href(`tasks/${c.id}`, mod))}>
                        {c.title}
                      </button>
                      <StatusChip tone={c.status === 'done' ? 'success' : c.status === 'in_progress' ? 'accent' : 'neutral'}>{TASK_STATUS[c.status].label}</StatusChip>
                      <span className="ml-auto"><MiniProgress value={c.progress} label={`Fortschritt ${c.title}`} /></span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-[var(--muted)]">Noch keine untergeordneten Einträge.</p>
              )}
            </SectionCard>
          ) : null}
          <SectionCard title="Beschreibung">
            <TextArea label="Beschreibung" rows={6} value={d.description} onChange={(v) => set({ description: v })} disabled={ro} />
          </SectionCard>
          {ed.record ? <CommentsCard entity="task" entityId={ed.record.id} perm="tasks" canComment={rankOf(ed.record.myAccess) >= 2} /> : null}
        </div>
        <div className="space-y-4">
          <SectionCard title="Zuständig">
            <UserField value={d.responsibleUserId} onChange={(v) => set({ responsibleUserId: v })} disabled={ro} />
          </SectionCard>
          {/* Altversion „Erforderliche Aufgabe“ */}
          <SectionCard title="Abhängigkeiten" icon={GitBranch}>
            {d.dependsOnIds.length ? (
              <ul className="space-y-1 mb-3" data-testid="task-dependencies">
                {d.dependsOnIds.map((rid) => {
                  const t = allTasks.find((x) => x.id === rid);
                  return (
                    <li key={rid} className="flex items-center gap-2 text-sm">
                      <button type="button" className="font-medium hover:underline truncate text-left" onClick={() => navigate(href(`tasks/${rid}`, mod))}>
                        {t?.title ?? 'Aufgabe nicht verfügbar'}
                      </button>
                      {t ? <StatusChip tone={t.status === 'done' ? 'success' : 'warning'}>{TASK_STATUS[t.status].label}</StatusChip> : null}
                      {!ro ? <IconButton icon={Trash2} size="sm" label="Abhängigkeit entfernen" onPress={() => set({ dependsOnIds: d.dependsOnIds.filter((x) => x !== rid) })} tooltip={false} /> : null}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="text-sm text-[var(--muted)] mb-3">Keine Abhängigkeiten.</p>
            )}
            {!ro ? (
              <SelectField
                label="Erforderliche Aufgabe hinzufügen"
                placeholder="Erforderliche Aufgabe wählen"
                value={null}
                onChange={(v) => v && set({ dependsOnIds: [...d.dependsOnIds, v] })}
                options={allTasks.filter((x) => x.id !== ed.record?.id && !d.dependsOnIds.includes(x.id)).map((x) => ({ value: x.id, label: x.title }))}
                error={ed.fieldErrors.dependsOnIds}
                data-testid="task-add-dependency"
              />
            ) : null}
          </SectionCard>
          {ed.record ? <GrantsCard entity="task" id={ed.record.id} myAccess={ed.record.myAccess} inherited={!!ed.record.projectId} /> : null}
          {ed.record ? <TimeEntriesCard target={{ taskId: ed.record.id }} canWrite={can('tasks.write') && rankOf(ed.record.myAccess) >= 2} /> : null}
        </div>
      </div>
    </div>
  );

  function projectsName(pid: string | null) {
    return pid ? (projectList.find((x) => x.id === pid)?.name ?? '') : '';
  }
}

const formatMinutes = formatWorkMinutes;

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
  const [cursor, setCursor] = useState(() => new Date());
  const openTask = (t: Task) => navigate(href(`tasks/${t.id}`, mod, { return: 'calendar' }));
  // G25: „+“ und Doppelklick auf einen Tag legen einen Termin an
  const newAppointment = (date?: string) => navigate(href('appointments/new', mod, { return: 'calendar', ...(date ? { date } : {}) }));
  const { value, status, error, reload } = useTaskData(0);
  const { api } = useApp();
  const { value: appts } = useLoad(() => listAll(api.appointments, {}), [api]);
  const overview = useModuleOverview('calendar', calendarOverview(mod, 0), { compact: true });
  const today = iso(new Date());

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
      <PageHeader title={PAGE_TEXT.calendar!.title} subtitle={PAGE_TEXT.calendar!.subtitle} onAdd={() => newAppointment(view === 'day' ? iso(cursor) : undefined)} addLabel="Termin: neu anlegen" iconSlot={overview.menu} />
      {overview.view}
      <TaskFilterBar projects={value.projects} filters={filters} setFilters={setFilters} />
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
    </div>
  );
}

/* ======================================================================= Tickets & Support */

export function TicketsList() {
  const { api } = useApp();
  const route = useRoute();
  const mod = route.params.get('module') ?? 'tickets';
  const userName = useUserName();
  const contacts = useContactOptions();
  const fmt = useFormat();
  // G29: Nummer, Betreff, Kontakt, Priorität, Status, Verantwortlich, Erstellt, Zuletzt geändert; Beschreibung optional
  const columns: ColumnDef<Ticket>[] = [
    { key: 'number', label: 'Nummer', width: 100, render: (t) => t.number ?? '–' },
    { key: 'subject', label: 'Betreff', width: 200, primary: true, render: (t) => t.subject },
    { key: 'contact', label: 'Kontakt', width: 150, render: (t) => contacts.find((c) => c.value === t.contactId)?.label ?? '' },
    { key: 'priority', label: 'Priorität', width: 100, render: (t) => <StatusChip tone={PRIORITY_TONE[t.priority]}>{PRIORITY[t.priority]}</StatusChip> },
    { key: 'status', label: 'Status', width: 130, render: (t) => <StatusBadge type="project.ticketStatus" r={t} /> },
    { key: 'responsible', label: 'Verantwortlich', width: 130, render: (t) => userName(t.responsibleUserId) },
    { key: 'createdAt', label: 'Erstellt', width: 140, filter: 'none', render: (t) => fmt.dateTime(t.createdAt) },
    { key: 'updatedAt', label: 'Zuletzt geändert', width: 140, filter: 'none', render: (t) => fmt.dateTime(t.updatedAt) },
    { key: 'description', label: 'Beschreibung', width: 280, defaultVisible: false, render: (t) => <span className="line-clamp-1">{t.description}</span> },
    { key: 'attachments', label: 'Anhang', width: 100, defaultVisible: false, filter: 'none', render: (t) => (t.fileIds.length ? `${t.fileIds.length}` : '–') },
  ];
  return (
    <ResourceListPage<Ticket>
      listKey="tickets"
      pageKey="tickets"
      perm="tickets"
      overview={ticketOverview(mod, 0)}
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
  const wf = useWorkflow('project.ticketStatus');
  const ed = useEditor<Ticket, TicketInput>(api.tickets, id, () => ({ subject: '', description: '', status: 'open', statusId: wf.pick('open')?.statusId ?? null, priority: 'normal', contactId: route.params.get('contact'), projectId: route.params.get('project'), serverId: route.params.get('server'), fileIds: [], responsibleUserId: session.user.id, timeSpentMinutes: 0 }));
  const ro = !can('tickets.write') || rankOf(ed.record?.myAccess) < 3;
  const ticketMail = useTicketMail(ed.record?.id, !ro, ed.record?.version);
  // G28: Statuswechsel im gemeinsamen Verlauf (mit Antworten und internen Notizen)
  const userName = useUserName();
  const [timing, setTiming] = useState<TicketTiming | null>(null);
  const recId = ed.record?.id;
  const recVersion = ed.record?.version;
  useEffect(() => {
    if (!recId) return setTiming(null);
    api.tickets.timing(recId).then(setTiming, () => setTiming(null));
  }, [api, recId, recVersion]);
  const statusEvents: TimelineEvent[] | undefined = timing?.history.map((h, i) => ({
    key: `status-${i}`,
    at: h.at,
    label: i === 0 && h.status === 'open' ? 'Ticket eröffnet' : `Status: ${TICKET_STATUS[h.status].label}`,
    by: h.userId ? userName(h.userId) : undefined,
  }));
  const back = () => navigate(href('tickets', mod));
  if (ed.status === 'loading') return <LoadingState />;
  if (ed.status === 'forbidden') return <ForbiddenState what="dieses Ticket" />;
  if (ed.status === 'error') return <ErrorState message={ed.loadError} onRetry={ed.reload} />;
  const d = ed.draft;
  const set = ed.update;
  return (
    <div className="pb-6" data-testid="ticket-editor">
      <EditorHeader
        title={d.subject ? `${ed.record?.number ? `${ed.record.number} · ` : ''}${d.subject}` : 'Neues Ticket'}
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
        <div className="space-y-4 min-w-0">
        <SectionCard title="Ticket" icon={Headset}>
          <TextField label="Betreff" required value={d.subject} onChange={(v) => set({ subject: v })} error={ed.fieldErrors.subject} disabled={ro} data-testid="field-subject" />
          <TextArea label="Beschreibung" className="mt-3" rows={8} value={d.description} onChange={(v) => set({ description: v })} disabled={ro} />
        </SectionCard>
        {ed.record ? <CommentsCard entity="ticket" entityId={ed.record.id} perm="tickets" canComment={rankOf(ed.record.myAccess) >= 2} mail={ticketMail.mail} events={statusEvents ?? []} /> : null}
        </div>
        <div className="space-y-4">
          <SectionCard title="Status">
            <div className="space-y-3">
              <SelectField label="Status" required value={wf.of(d).id} onChange={(v) => { const n = wf.pick(v); if (n) set({ status: n.status as TicketStatus, statusId: n.statusId }); }} options={wf.options(d.statusId)} isDisabled={ro} data-testid="field-status" />
              <SelectField label="Priorität" required value={d.priority} onChange={(v) => v && set({ priority: v })} options={Object.entries(PRIORITY).map(([value, l]) => ({ value: value as Priority, label: l }))} isDisabled={ro} />
              <ContactField value={d.contactId} onChange={(v) => set({ contactId: v })} disabled={ro} testId="field-contact" />
              <ProjectField value={d.projectId} onChange={(v) => set({ projectId: v })} disabled={ro} />
              {/* G32: betroffener Server – der Server-Editor zeigt seine Tickets */}
              <TicketServerField value={d.serverId ?? null} onChange={(v) => set({ serverId: v })} disabled={ro} />
              <UserField value={d.responsibleUserId} onChange={(v) => set({ responsibleUserId: v })} disabled={ro} />
            </div>
          </SectionCard>
          {ticketMail.card}
          {ed.record ? <GrantsCard entity="ticket" id={ed.record.id} myAccess={ed.record.myAccess} inherited={!!ed.record.projectId} /> : null}
          {ed.record ? <TimeEntriesCard target={{ ticketId: ed.record.id }} canWrite={can('tasks.write') && rankOf(ed.record.myAccess) >= 2} /> : null}
          {timing ? <TicketTimingCard t={timing} /> : null}
          <RecordFiles title="Anhänge" fileIds={d.fileIds} onChange={(fileIds) => set({ fileIds })} link={ed.record ? `ticket:${ed.record.id}` : undefined} disabled={ro} />
          {ed.record ? <AiCard task="ticket" targetId={ed.record.id} module={mod} /> : null}
        </div>
      </div>
    </div>
  );
}

/** Altversion CMX Projects: Durchlaufzeit und Wartezeit – nie mit der erfassten Arbeitszeit verwechseln. */
function TicketTimingCard({ t }: { t: TicketTiming }) {
  const fmt = useFormat();
  return (
    <SectionCard title="Zeiten" icon={Clock}>
      <dl className="grid grid-cols-3 gap-2 text-center" data-testid="ticket-timing">
        <div className="rounded-lg bg-[var(--surface-secondary)] p-2">
          <dt className="text-xs text-[var(--muted)]">Durchlaufzeit</dt>
          <dd className="font-semibold tabular-nums" data-testid="ticket-elapsed">{formatDuration(t.elapsedSeconds)}</dd>
        </div>
        <div className="rounded-lg bg-[var(--surface-secondary)] p-2">
          <dt className="text-xs text-[var(--muted)]">Wartezeit</dt>
          <dd className="font-semibold tabular-nums" data-testid="ticket-waiting">{formatDuration(t.waitingSeconds)}</dd>
        </div>
        <div className="rounded-lg bg-[var(--surface-secondary)] p-2">
          <dt className="text-xs text-[var(--muted)]">Arbeitszeit</dt>
          <dd className="font-semibold tabular-nums">{formatMinutes(t.workMinutes)}</dd>
        </div>
      </dl>
      <p className="mt-2 text-xs text-[var(--muted)]">{t.closedAt ? `Abgeschlossen am ${fmt.dateTime(t.closedAt)}.` : 'Läuft noch – Durchlaufzeit bis jetzt.'} Arbeitszeit ist die tatsächlich erfasste Zeit. Die Statuswechsel stehen im Verlauf.</p>
    </SectionCard>
  );
}

export function SupportOverview() {
  const { api } = useApp();
  const fmt = useFormat();
  const [group, setGroup] = useState<string | null>(null);
  const { value, status, error, reload } = useLoad(() => api.tickets.list({ page: 1, pageSize: 1000 }), [api]);
  const projects = useProjects();
  const label = useLookupLabel();
  const all = (value?.items ?? []).filter((t) => !group || projects.find((p) => p.id === t.projectId)?.groupId === group);
  const open = all.filter((t) => t.status !== 'closed');
  const recent = [...all].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const groups = Array.from(new Set(projects.map((p) => p.groupId).filter(Boolean))) as string[];
  const list = (items: Ticket[], right: (t: Ticket) => ReactNode) => (
    <ul className="space-y-2">
      {items.length === 0 ? <li className="text-sm text-[var(--muted)]">Keine Einträge.</li> : null}
      {items.slice(0, 6).map((t) => (
        <li key={t.id} className="flex justify-between gap-2 text-sm">
          <a href={href(`tickets/${t.id}`, 'tickets')} className="min-w-0">
            <span className="font-medium block truncate">{t.subject}</span>
            <span className="text-xs text-[var(--muted)]"><TicketStatusText t={t} /></span>
          </a>
          {right(t)}
        </li>
      ))}
    </ul>
  );
  // Wie CMX One: die Bereiche des Support-Dashboards sind Kacheln, einzeln ein-/ausblendbar über das Symbol links vom Modulnamen
  const overview = useModuleOverview('support', [
    {
      key: 'metrics',
      label: 'Kennzahlen',
      icon: BarChart3,
      render: () => (
        <div className="grid gap-3 grid-cols-2">
          <StatTile value={all.length} label="Tickets gesamt" icon={Headset} />
          <StatTile value={open.length} label="Offene Tickets" icon={Headset} />
          <StatTile value={all.length - open.length} label="Abgeschlossen" icon={CheckCheck} />
          <StatTile value={formatWorkMinutes(all.reduce((s, t) => s + t.timeSpentMinutes, 0))} label="Erfasste Arbeitszeit" icon={Clock} />
        </div>
      ),
    },
    { key: 'open', label: 'Offene Tickets', icon: Inbox, render: () => list(open, (t) => <span className="text-xs">{fmt.date(t.updatedAt)}</span>) },
    { key: 'recent', label: 'Zuletzt aktualisiert', icon: Clock, render: () => list(recent, (t) => <StatusBadge type="project.ticketStatus" r={t} />) },
  ]);
  if (status === 'loading') return <LoadingState />;
  if (status === 'error' || !value) return <ErrorState message={error} onRetry={reload} />;
  return (
    <div data-testid="page-support">
      <PageHeader title={PAGE_TEXT.support!.title} subtitle={PAGE_TEXT.support!.subtitle} onAdd={() => navigate(href('tickets/new', 'tickets'))} iconSlot={overview.menu} />
      <SelectField aria-label="Gruppe" className="w-52 mb-4" placeholder="Alle Gruppen" value={group} onChange={setGroup} options={groups.map((g) => ({ value: g, label: label(g) }))} />
      {overview.view ?? <p className="text-sm text-[var(--muted)]">Alle Kacheln sind ausgeblendet. Über das Symbol links vom Modulnamen wieder einblenden.</p>}
    </div>
  );
}

/** G32: Server eines Tickets (nur mit Leserecht auf Server) */
function TicketServerField({ value, onChange, disabled }: { value: string | null; onChange: (v: string | null) => void; disabled: boolean }) {
  const { api } = useApp();
  const can = useCan();
  const { value: servers } = useLoad(async () => (can('servers.read') ? (await api.servers.list({ page: 1, pageSize: 500 })).items : []), [api]);
  if (!can('servers.read')) return null;
  return <SelectField label="Server" value={value} onChange={onChange} options={(servers ?? []).map((x) => ({ value: x.id, label: x.name }))} isDisabled={disabled} data-testid="field-server" />;
}
