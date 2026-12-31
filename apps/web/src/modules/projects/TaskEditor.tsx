import { type Priority, type Task, type TaskInput, type TaskStatus } from '@cmx/contracts';
import {
  DateField,
  PercentField,
  Checkbox,
  Diamond,
  GitBranch,
  Trash2,
  EditorHeader,
  ErrorState,
  ForbiddenState,
  FormGrid,
  IconButton,
  Timer,
  LoadingState,
  MiniProgress,
  NumberField,
  SectionCard,
  SelectField,
  StatusChip,
  TextField,
  todayIso,
  Activity,
  ListChecks,
  Users, notify
} from '@cmx/core';
import { useEffect, useState } from 'react';
import { useApp, useCan } from '../../app/context';
import { href, navigate, useRoute } from '../../app/router';
import { ParticipantsField, ProjectField, useAddLookupInTab, useProjects, UserField } from '../shared/fields';
import { NotesCard } from '../shared/NotesCard';
import { useEditor } from '../shared/useEditor';
import { EditorActions } from '../shared/EditorActions';
import { EditorAside } from '../shared/EditorAside';
import { listAll } from './boards';
import { GrantsCard } from './GrantsCard';
import { BillServicesAction, WorkItemsCard } from './Services';
import { newTimeEntryHref, TimeEntriesCard } from './TimeTracking';
import { rankOf, TASK_STATUS, PRIORITY, useWorkflow } from './status';
import { LightTextField } from '../shared/RichTextField';
import { RecordLabel } from '../shared/RecordLabel';

/** Aufgabe als eigene Seite wie der Kontakt-Editor (Designentscheid 30.11.2026, ersetzt den Dialog). */
export function TaskEditor({ id }: { id: string }) {
  const { api, session } = useApp();
  const can = useCan();
  const route = useRoute();
  const mod = route.params.get('module') ?? 'projects';
  const ret = route.params.get('return') ?? 'tasks';
  const p = route.params;
  const wf = useWorkflow('project.taskStatus');
  const addStatus = useAddLookupInTab('project.taskStatus', 'Status');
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
    estimateMinutes: 0,
    participantIds: [],
    responsibleGroups: [],
  }), (rec, draft, pendingLookups) => (rankOf(rec.myAccess) === 2 ? api.notes.save('task', rec.id, draft.notes ?? [], { expectedVersion: rec.version, pendingLookups }) : null));

  const projectList = useProjects();
  const [allTasks, setAllTasks] = useState<Task[]>([]);
  useEffect(() => {
    listAll(api.tasks, {}).then(setAllTasks, () => setAllTasks([]));
  }, [api, ed.record?.version]);
  const ro = !can('tasks.write') || rankOf(ed.record?.myAccess) < 3;
  // Freigabe „Kommentieren“: nur eigene interne Notizen (Regel 106)
  const notesOnly = ro && can('tasks.write') && rankOf(ed.record?.myAccess) === 2;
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
        onAdd={ro ? undefined : ed.isNew ? ed.reset : () => navigate(href('tasks/new', mod, d.projectId ? { project: d.projectId } : {}), { force: true })}
        addLabel="Aufgabe: neu anlegen"
        extraActions={
          <EditorActions
            record={ed.record}
            noun="Aufgabe"
            readOnly={ro}
            canDelete={!ro && can('tasks.delete')}
            dirty={ed.dirty}
            actions={
              <>
                {can('tasks.write') ? (
                  <IconButton icon={Timer} label="Zeit erfassen" isDisabled={!ed.record || rankOf(ed.record.myAccess) < 2} onPress={() => ed.record && navigate(newTimeEntryHref({ taskId: ed.record.id }))} data-testid="task-log-time" />
                ) : null}
                <BillServicesAction target={ed.record ? { taskId: ed.record.id } : null} dirty={ed.dirty} />
              </>
            }
            onDuplicate={(rid) => api.tasks.duplicate(rid)}
            onArchive={(rid, a) => api.tasks.setArchived(rid, a)}
            onRemove={(rid, v) => api.tasks.remove(rid, v)}
            onDuplicated={(nid) => navigate(href(`tasks/${nid}`, mod))}
            onDone={back}
            testIdPrefix="task"
          />
        }
        dirty={ed.dirty}
        onBack={back}
        onCancel={() => (ed.dirty ? (ed.reset(), notify.info('Änderungen verworfen')) : back())}
        onSave={ro && !notesOnly ? undefined : async () => {
          const s = await ed.save();
          if (s && ed.isNew) navigate(href(`tasks/${s.id}`, mod, ret !== 'tasks' ? { return: ret } : {}), { replace: true });
        }}
        saving={ed.saving}
      />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_360px] items-start">
        <div className="space-y-4">
          {/* Original CMX One 1.17.39 (ObjectForm, Aufgabe): Titel, Beschreibung, darunter Übergeordnetes Projekt / Aufgabe, Status, Priorität, Startdatum, Enddatum / Fälligkeit, Fortschritt */}
          <SectionCard title="Aufgabe" icon={ListChecks}>
            <TextField label="Titel" required value={d.title} onChange={(v) => set({ title: v })} error={ed.fieldErrors.title} disabled={ro} data-testid="task-title" />
            <LightTextField label="Beschreibung" className="mt-3" rows={5} value={d.description} onChange={(v) => set({ description: v })} disabled={ro} />
            {/* zwei Zeilen: Zuordnung, darunter Termine und Aufwand; Status, Priorität und Meilenstein rechts (17.12.2026) */}
            <FormGrid cols={2} className="mt-3">
              <ProjectField value={d.projectId} onChange={(v) => set({ projectId: v })} disabled={ro} />
              <SelectField
                label={<RecordLabel kind="task" id={d.parentTaskId}>Übergeordnete Aufgabe</RecordLabel>}
                aria-label="Übergeordnete Aufgabe"
                placeholder="Keine"
                value={d.parentTaskId}
                onChange={(v) => set({ parentTaskId: v })}
                options={allTasks.filter((x) => x.id !== ed.record?.id && !descendantIds.has(x.id)).map((x) => ({ value: x.id, label: x.title }))}
                error={ed.fieldErrors.parentTaskId}
                isDisabled={ro}
                data-testid="task-parent"
              />
            </FormGrid>
            <FormGrid cols={4} className="mt-3">
              <DateField label="Startdatum" value={d.startDate ?? ''} onChange={(v) => set({ startDate: v || null })} disabled={ro} />
              <DateField due label="Fällig" value={d.dueDate ?? ''} onChange={(v) => set({ dueDate: v || null })} error={ed.fieldErrors.dueDate} disabled={ro} />
              <PercentField label="Fortschritt (%)" value={d.progress} onChange={(v) => set({ progress: v ?? 0 })} disabled={ro} data-testid="field-progress" />
              <NumberField label="Aufwand (Min.)" title="Geschätzte Arbeitszeit in Minuten" value={d.estimateMinutes ?? 0} onChange={(v) => set({ estimateMinutes: Math.max(0, Math.min(10_000_000, Math.round(v ?? 0))) })} error={ed.fieldErrors.estimateMinutes} disabled={ro} data-testid="field-estimate" />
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
                      <button type="button" data-entry="" className="font-medium hover:underline truncate text-left" onClick={() => navigate(href(`tasks/${c.id}`, mod))}>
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
          <NotesCard notes={d.notes} onChange={(notes) => set({ notes })} pending={ed.pending} setPending={ed.setPending} disabled={ro && !notesOnly} ownOnly={notesOnly} errors={ed.fieldErrors} origin={`Aufgabe „${d.title}“`} />
        </div>
        <EditorAside>
          {/* 17.12.2026: Status, Priorität und Meilenstein als eigene Karte rechts (Regel 67) */}
          <SectionCard title="Status" icon={Activity}>
            <FormGrid cols={2}>
              <SelectField label="Status" required value={wf.of(d).id} onChange={(v) => { const n = wf.pick(v); if (n) set({ status: n.status as TaskStatus, statusId: n.statusId, progress: n.status === 'done' ? 100 : d.progress }); }} options={wf.options(d.statusId)} action={ro ? undefined : addStatus} isDisabled={ro} data-testid="field-status" />
              <SelectField label="Priorität" required value={d.priority} onChange={(v) => v && set({ priority: v })} options={Object.entries(PRIORITY).map(([value, l]) => ({ value: value as Priority, label: l }))} isDisabled={ro} />
            </FormGrid>
            <Checkbox className="mt-3" label="Meilenstein" checked={d.isMilestone} onChange={(v) => set({ isMilestone: v })} isDisabled={ro} data-testid="task-milestone" />
          </SectionCard>
          <SectionCard title="Zuständig" icon={Users}>
            <UserField label="Verantwortlich" value={d.responsibleUserId} onChange={(v) => set({ responsibleUserId: v })} disabled={ro} />
            <ParticipantsField participantIds={d.participantIds} onChange={set} disabled={ro} />
          </SectionCard>
          {/* Altversion „Erforderliche Aufgabe“ */}
          <SectionCard title="Abhängigkeiten" icon={GitBranch}>
            {d.dependsOnIds.length ? (
              <ul className="space-y-1 mb-3" data-testid="task-dependencies">
                {d.dependsOnIds.map((rid) => {
                  const t = allTasks.find((x) => x.id === rid);
                  return (
                    <li key={rid} className="flex items-center gap-2 text-sm">
                      <button type="button" data-entry="" className="font-medium hover:underline truncate text-left" onClick={() => navigate(href(`tasks/${rid}`, mod))}>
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
                label={<RecordLabel kind="task" id={null}>Erforderliche Aufgabe hinzufügen</RecordLabel>}
                aria-label="Erforderliche Aufgabe hinzufügen"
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
          {ed.record ? <WorkItemsCard target={{ taskId: ed.record.id }} canWrite={can('tasks.write') && rankOf(ed.record.myAccess) >= 2} /> : null}
        </EditorAside>
      </div>
    </div>
  );

  function projectsName(pid: string | null) {
    return pid ? (projectList.find((x) => x.id === pid)?.name ?? '') : '';
  }
}
