import { lightPreview, type Priority, type Project, formatWorkMinutes } from '@cmx/contracts';
import { FolderKanban, MiniProgress, DueDate, notify, SelectField, useFormat, Columns3, GanttChart, type ColumnDef } from '@cmx/core';
import { useState } from 'react';
import { useApp, useCan, useLookupLabel, useLookups, useUserName } from '../../app/context';
import { errorMessage, useLoad } from '../../app/hooks';
import { href, navigate, useRoute } from '../../app/router';
import { useContactOptions } from '../shared/fields';
import { ResourceListPage, type ListExtraView, type ListExtraViewContext } from '../shared/ResourceListPage';
import { useTileOpened } from '../shared/useTileFilter';
import { BoardState, KanbanBoard, listAll, Timeline, type TimelineRow } from './boards';
import { projectOverview } from './ProjectOverview';
import { PRIORITY, useWorkflow, StatusBadge, InlineStatus, InlinePriority, OnlyMine, saveStatus, Initials } from './status';

export function ProjectsList() {
  const { api, session, users } = useApp();
  const can = useCan();
  const route = useRoute();
  const mod = route.params.get('module') ?? 'projects';
  const userName = useUserName();
  const lookupLabel = useLookupLabel();
  const groups = useLookups('project.group');
  const contacts = useContactOptions();
  const fmt = useFormat();
  const [group, setGroup] = useState('');
  const [mine, setMine] = useState(false);
  useTileOpened(() => {
    setGroup('');
    setMine(false);
  });
  const [k, setK] = useState(0);
  const wf = useWorkflow('project.status');
  const base: Record<string, string> = { ...(mine ? { responsibleUserId: session.user.id } : {}), ...(group ? { groupId: group } : {}) };
  const pageOf = (p: Project) => href(`projects/${p.id}`, mod);
  const open = (p: Project) => navigate(pageOf(p));
  // Original CMX One 1.17.39 (apps/projects Views.tsx): Titel mit Symbol und Gruppe, Status, Verantwortlich, Fälligkeit;
  // Status- und Benutzerfilter im Spaltenkopf statt Reiter. Weitere Spalten (Fortschritt, Kunde, Start, Änderung) über die Spaltenauswahl.
  const columns: ColumnDef<Project>[] = [
    {
      key: 'name',
      label: 'Titel',
      width: 280,
      primary: true,
      render: (p) => (
        <span className="inline-flex items-center gap-2.5 min-w-0">
          <span className="min-w-0">
            <span className="block font-semibold truncate">{p.name}</span>
            {p.groupId ? <span className="block text-xs text-[var(--muted)] truncate">{lookupLabel(p.groupId)}</span> : null}
          </span>
        </span>
      ),
    },
    { key: 'status', label: 'Status', width: 150, filter: 'select', filterOptions: wf.active.map((st) => ({ value: st.label, label: st.label })), render: (p) => <InlineStatus type="project.status" r={p} svc={api.projects as never} write={can('projects.write')} onSaved={() => setK((x) => x + 1)} /> },
    { key: 'responsible', label: 'Verantwortlich', width: 180, filter: 'select', filterOptions: users.map((u) => ({ value: u.displayName, label: u.displayName })), render: (p) => userName(p.responsibleUserId) },
    { key: 'dueDate', label: 'Fälligkeit', width: 150, filter: 'date', render: (p) => <DueDate value={p.dueDate} done={p.status === 'done'} /> },
    { key: 'priority', label: 'Priorität', width: 130, filter: 'select', filterOptions: (Object.keys(PRIORITY) as Priority[]).map((x) => ({ value: PRIORITY[x], label: PRIORITY[x] })), render: (p) => <InlinePriority r={p} svc={api.projects as never} write={can('projects.write')} onSaved={() => setK((x) => x + 1)} /> },
    { key: 'estimateMinutes', label: 'Geschätzte Arbeitszeit', width: 170, defaultVisible: false, filter: 'none', sortable: false, render: (p) => (p.estimateMinutes ? formatWorkMinutes(p.estimateMinutes) : '') },
    { key: 'progress', label: 'Fortschritt', width: 140, defaultVisible: false, filter: 'none', render: (p) => <MiniProgress kind="progress" value={p.progress} label={`Fortschritt ${p.name}`} /> },
    { key: 'customer', label: 'Kunde', width: 180, defaultVisible: false, render: (p) => contacts.find((c) => c.value === p.contactId)?.label ?? '' },
    { key: 'startDate', label: 'Startdatum', width: 150, defaultVisible: false, filter: 'date', render: (p) => fmt.date(p.startDate) },
    { key: 'updatedAt', label: 'Letzte Änderung', width: 170, defaultVisible: false, filter: 'none', render: (p) => fmt.dateTime(p.updatedAt) },
    { key: 'createdAt', label: 'Erstellt', width: 170, defaultVisible: false, filter: 'none', render: (p) => fmt.dateTime(p.createdAt) },
  ];
  const views: ListExtraView[] = [
    {
      key: 'kanban',
      label: 'Kanban',
      icon: Columns3,
      render: (ctx) => <ProjectKanban service={ctx.service} filters={ctx.filters} reloadKey={ctx.reloadKey} onChanged={() => (ctx.reload(), setK((x) => x + 1))} onOpen={open} onAdd={(st) => navigate(href('projects/new', mod, { status: st }))} canWrite={can('projects.write')} />,
    },
    { key: 'timeline', label: 'Zeitleiste', icon: GanttChart, render: (ctx) => <ProjectTimeline service={ctx.service} filters={ctx.filters} reloadKey={ctx.reloadKey} mod={mod} /> },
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
      rowHref={pageOf}
      onNew={() => navigate(href('projects/new', mod))}
      baseFilters={Object.keys(base).length ? base : undefined}
      reloadKey={`${group}-${mine}-${k}`}
      headerActions={
        <span className="flex flex-wrap items-center gap-3">
          <OnlyMine value={mine} onChange={setMine} />
          {groups.length ? (
            <SelectField
              aria-label="Gruppe"
              value={group || 'all'}
              onChange={(v) => setGroup(!v || v === 'all' ? '' : v)}
              allowEmpty={false}
              options={[{ value: 'all', label: 'Alle Gruppen' }, ...groups.map((g) => ({ value: g.id, label: g.label }))]}
              className="w-52"
              data-testid="project-group-filter"
            />
          ) : null}
        </span>
      }
      stockLabel="Bestand"
      views={views}
      renderCard={(p) => (
        <span className="block min-w-0">
          <span className="flex items-center gap-2">
            <FolderKanban size={20} className="shrink-0 text-[var(--accent)]" aria-hidden />
            <span className="font-semibold truncate flex-1">{p.name}</span>
          </span>
          <span className="block mt-1 text-sm text-[var(--muted)] line-clamp-2">{lightPreview(p.description) || 'Keine Beschreibung'}</span>
          <span className="block mt-2"><StatusBadge type="project.status" r={p} /></span>
          <span className="mt-2 flex items-center justify-between gap-2 text-sm">
            <DueDate value={p.dueDate} done={p.status === 'done'} />
            <span className="text-[var(--muted)]">{p.progress} %</span>
          </span>
          <span className="block mt-1"><MiniProgress kind="progress" value={p.progress} label={`Fortschritt ${p.name}`} /></span>
        </span>
      )}
    />
  );
}

function ProjectKanban({ service, filters, reloadKey, onChanged, onOpen, onAdd, canWrite }: { service: ListExtraViewContext['service']; filters: Record<string, string>; reloadKey: unknown; onChanged: () => void; onOpen: (p: Project) => void; onAdd: (s: string) => void; canWrite: boolean }) {
  const { api } = useApp();
  const wf = useWorkflow('project.status');
  const userName = useUserName();
  const contacts = useContactOptions();
  const { value, status, error, reload } = useLoad(() => listAll(service, filters), [api, JSON.stringify(filters), reloadKey]);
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

function ProjectTimeline({ service, filters, reloadKey, mod }: { service: ListExtraViewContext['service']; filters: Record<string, string>; reloadKey: unknown; mod: string }) {
  const { api } = useApp();
  const userName = useUserName();
  const { value, status, error, reload } = useLoad(async () => {
    const [projects, tasks] = await Promise.all([listAll(service, filters), listAll(api.tasks, {})]);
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
