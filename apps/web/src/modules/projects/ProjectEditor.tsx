import { regionCurrency, PROJECT_BILLING_TEXT, type ProjectBillingMode, type Priority, type Project, type ProjectInput, type ProjectStatus, formatWorkMinutes, receiptTotals, type Receipt } from '@cmx/contracts';
import {
  DateField,
  PercentField,
  formatMoney,
  Receipt as ReceiptIcon,
  EditorHeader,
  ErrorState,
  FolderKanban,
  ForbiddenState,
  FormGrid,
  Headset,
  IconButton,
  Video,
  LoadingState,
  DueDate,
  NumberField,
  SectionCard,
  SelectField,
  TextField,
  todayIso,
  Activity,
  ListChecks,
  Users, notify
} from '@cmx/core';
import { type ReactNode } from 'react';
import { useApp, useCan } from '../../app/context';
import { useLoad } from '../../app/hooks';
import { href, navigate, useRoute } from '../../app/router';
import { ContactCard, LookupField, ParticipantsField, useAddLookupInTab, UserField } from '../shared/fields';
import { RecordFiles } from '../shared/RecordFiles';
import { NotesCard } from '../shared/NotesCard';
import { useEditor } from '../shared/useEditor';
import { EditorActions } from '../shared/EditorActions';
import { EditorAside } from '../shared/EditorAside';
import { listAll } from './boards';
import { GrantsCard } from './GrantsCard';
import { BillServicesAction, WorkItemsCard } from './Services';
import { TimeEntriesCard } from './TimeTracking';
import { rankOf, PRIORITY, useWorkflow, StatusBadge } from './status';
import { LightTextField } from '../shared/RichTextField';

export function ProjectEditor({ id }: { id: string }) {
  const { api, session } = useApp();
  const can = useCan();
  const route = useRoute();
  const mod = route.params.get('module') ?? 'projects';
  const wf = useWorkflow('project.status');
  const addStatus = useAddLookupInTab('project.status', 'Status');
  const initial = wf.pick(route.params.get('status')) ?? wf.pick('planned') ?? { status: 'planned', statusId: null };
  const ed = useEditor<Project, ProjectInput>(api.projects, id, () => ({ name: '', description: '', status: initial.status as ProjectStatus, statusId: initial.statusId, progress: 0, startDate: todayIso(), dueDate: null, contactId: null, groupId: null, responsibleUserId: session.user.id, fileIds: [], priority: 'normal', estimateMinutes: 0, participantIds: [], responsibleGroups: [], billingMode: 'effort', fixedPrice: null }), (rec, draft, pendingLookups) => (rankOf(rec.myAccess) === 2 ? api.notes.save('project', rec.id, draft.notes ?? [], { expectedVersion: rec.version, pendingLookups }) : null));

  const ro = !can('projects.write') || rankOf(ed.record?.myAccess) < 3;
  // Freigabe „Kommentieren“: nur eigene interne Notizen (Regel 106)
  const notesOnly = ro && can('projects.write') && rankOf(ed.record?.myAccess) === 2;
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
        onAdd={ro ? undefined : ed.isNew ? ed.reset : () => navigate(href('projects/new', mod), { force: true })}
        addLabel="Projekt: neu anlegen"
        extraActions={
          <EditorActions
            record={ed.record}
            noun="Projekt"
            readOnly={ro}
            canDelete={!ro && can('projects.delete')}
            dirty={ed.dirty}
            actions={
              <>
                {can('contacts.write') ? (
                  <IconButton icon={Video} label="Meeting zum Projekt planen" isDisabled={!ed.record || ed.dirty} onPress={() => navigate(href('meetings/new', 'meeting', { title: `Meeting: ${ed.record!.name}`, ...(ed.record!.contactId ? { contact: ed.record!.contactId } : {}) }))} data-testid="project-meeting" />
                ) : null}
                <BillServicesAction target={ed.record ? { projectId: ed.record.id } : null} dirty={ed.dirty} />
              </>
            }
            onDuplicate={(rid) => api.projects.duplicate(rid)}
            onArchive={(rid, a) => api.projects.setArchived(rid, a)}
            onRemove={(rid, v) => api.projects.remove(rid, v)}
            onDuplicated={(nid) => navigate(href(`projects/${nid}`, mod))}
            onDone={back}
            testIdPrefix="project"
          />
        }
        dirty={ed.dirty}
        onBack={back}
        onCancel={() => (ed.dirty ? (ed.reset(), notify.info('Änderungen verworfen')) : back())}
        onSave={ro && !notesOnly ? undefined : async () => {
          const s = await ed.save();
          if (s && ed.isNew) navigate(href(`projects/${s.id}`, mod), { replace: true });
        }}
        saving={ed.saving}
      />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_360px] items-start">
        <div className="space-y-4 min-w-0">
        {/* Original CMX One 1.17.39 (ObjectForm): Titel, Beschreibung, darunter Status, Startdatum, Enddatum / Fälligkeit, Fortschritt */}
        <SectionCard title="Projekt" icon={FolderKanban}>
          <TextField label="Titel" required value={d.name} onChange={(v) => set({ name: v })} error={ed.fieldErrors.name} disabled={ro} data-testid="field-name" />
          <LightTextField label="Beschreibung" className="mt-3" rows={5} value={d.description} onChange={(v) => set({ description: v })} disabled={ro} />
          <FormGrid cols={4} className="mt-3">
            <DateField label="Startdatum" value={d.startDate ?? ''} onChange={(v) => set({ startDate: v || null })} disabled={ro} />
            <DateField due label="Fällig" value={d.dueDate ?? ''} onChange={(v) => set({ dueDate: v || null })} error={ed.fieldErrors.dueDate} disabled={ro} />
            <PercentField label="Fortschritt (%)" value={d.progress} onChange={(v) => set({ progress: v ?? 0 })} disabled={ro} data-testid="field-progress" />
            <NumberField label="Aufwand (Min.)" title="Geschätzte Arbeitszeit in Minuten" value={d.estimateMinutes ?? 0} onChange={(v) => set({ estimateMinutes: Math.max(0, Math.min(10_000_000, Math.round(v ?? 0))) })} error={ed.fieldErrors.estimateMinutes} disabled={ro} data-testid="field-estimate" />
          </FormGrid>
          {/* 22.12.2026: nach Aufwand oder zum vereinbarten Festpreis (Teilrechnungen über „Abrechnen“) */}
          <FormGrid cols={4} className="mt-3">
            <SelectField label="Abrechnung" value={d.billingMode ?? 'effort'} onChange={(v) => v && set({ billingMode: v as ProjectBillingMode })} allowEmpty={false} options={Object.entries(PROJECT_BILLING_TEXT).map(([value, label]) => ({ value, label }))} isDisabled={ro} data-testid="field-billing-mode" />
            {d.billingMode === 'fixed' ? (
              <NumberField
                label="Festpreis"
                value={d.fixedPrice ?? null}
                onChange={(v) => set({ fixedPrice: v })}
                error={ed.fieldErrors.fixedPrice}
                hint={d.fixedPrice != null && ed.record?.billingMode === 'fixed' ? `Verrechnet ${formatMoney(ed.record.fixedBilled ?? 0)} · offen ${formatMoney(Math.max(0, d.fixedPrice - (ed.record.fixedBilled ?? 0)))}` : 'Ohne MWST, Teilrechnungen möglich'}
                disabled={ro}
                data-testid="field-fixed-price"
              />
            ) : null}
          </FormGrid>
        </SectionCard>
        {/* G29: Aufgaben, Tickets, Belege und Zeiteinträge des Projekts mit Summen, neben den Dateien */}
        {ed.record ? (
          <div className="grid gap-4 lg:grid-cols-2 items-start" data-testid="project-cards">
            <ProjectTasksCard projectId={ed.record.id} mod={mod} canWrite={!ro && can('tasks.write')} />
            {can('tickets.read') ? <ProjectTicketsCard projectId={ed.record.id} contactId={d.contactId} canWrite={!ro && can('tickets.write')} /> : null}
            {can('receipts.read') ? <ProjectReceiptsCard projectId={ed.record.id} contactId={d.contactId} canWrite={can('receipts.write')} /> : null}
            <TimeEntriesCard target={{ projectId: ed.record.id }} canWrite={can('tasks.write') && rankOf(ed.record.myAccess) >= 2} />
            <WorkItemsCard target={{ projectId: ed.record.id }} canWrite={can('tasks.write') && rankOf(ed.record.myAccess) >= 2} />
          </div>
        ) : null}
        <NotesCard notes={d.notes} onChange={(notes) => set({ notes })} pending={ed.pending} setPending={ed.setPending} disabled={ro && !notesOnly} ownOnly={notesOnly} errors={ed.fieldErrors} origin={`Projekt „${d.name}“`} contactId={d.contactId} />
        </div>
        <EditorAside>
          {/* 17.12.2026: Status und Priorität als eigene Karte rechts – mehr Platz in der Mitte (Regel 67) */}
          <SectionCard title="Status" icon={Activity}>
            <FormGrid cols={2}>
              <SelectField label="Status" required value={wf.of(d).id} onChange={(v) => { const n = wf.pick(v); if (n) set({ status: n.status as ProjectStatus, statusId: n.statusId, progress: n.status === 'done' ? 100 : d.progress }); }} options={wf.options(d.statusId)} action={ro ? undefined : addStatus} isDisabled={ro} data-testid="field-status" />
              <SelectField label="Priorität" value={d.priority ?? 'normal'} onChange={(v) => set({ priority: (v || 'normal') as Priority })} allowEmpty={false} options={(Object.keys(PRIORITY) as Priority[]).map((x) => ({ value: x, label: PRIORITY[x] }))} isDisabled={ro} data-testid="field-priority" />
            </FormGrid>
          </SectionCard>
          <SectionCard title="Zuständig" icon={Users}>
            <UserField label="Verantwortlich" value={d.responsibleUserId} onChange={(v) => set({ responsibleUserId: v })} disabled={ro} />
            <ParticipantsField participantIds={d.participantIds} onChange={set} disabled={ro} />
            {/* 15.12.2026: Projektgruppe als drittes Feld; Klick auf „Gruppe“ öffnet die Nachschlagetabelle */}
            <div className="mt-3">
              <LookupField label="Gruppe" type="project.group" value={d.groupId} onChange={(v) => set({ groupId: v as string | null })} pending={ed.pending} setPending={ed.setPending} disabled={ro} manageTable testId="field-group" />
            </div>
          </SectionCard>
          <RecordFiles fileIds={d.fileIds} onChange={(fileIds) => set({ fileIds })} link={ed.record ? `project:${ed.record.id}` : undefined} disabled={ro} />
          <ContactCard value={d.contactId} onChange={(v) => set({ contactId: v })} disabled={ro} />
          {ed.record ? <GrantsCard entity="project" id={ed.record.id} myAccess={ed.record.myAccess} /> : null}
        </EditorAside>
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
  const currency = invoices[0]?.currency ?? value?.[0]?.currency ?? regionCurrency();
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
