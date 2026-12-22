import { isLightHtml, lightToPlain, formatDuration, slaClockText, type SlaClock, type SlaClockState, type TicketSla, type Priority, type Ticket, type TicketInput, type TicketStatus, type TicketTiming, formatWorkMinutes } from '@cmx/contracts';
import {
  DateField,
  Clock,
  EditorHeader,
  ErrorState,
  ForbiddenState,
  FormGrid,
  Headset,
  IconButton,
  Mail,
  LoadingState,
  SectionCard,
  SelectField,
  TextField,
  useFormat,
  Activity,
  Users,
  StatusChip,
  type Tone,
} from '@cmx/core';
import { useEffect, useState } from 'react';
import { useApp, useCan, useUserName } from '../../app/context';
import { useLoad } from '../../app/hooks';
import { href, navigate, useRoute } from '../../app/router';
import { ContactField, LookupField, ProjectField, UserField } from '../shared/fields';
import { EmployeeCard, useTicketPrep } from '../employee/EmployeeCard';
import { AiCard } from '../shared/AiCard';
import { RecordFiles } from '../shared/RecordFiles';
import { NotesCard } from '../shared/NotesCard';
import { TicketTimeline, type TimelineEvent } from './TicketTimeline';
import { useEditor } from '../shared/useEditor';
import { EditorActions } from '../shared/EditorActions';
import { EditorAside } from '../shared/EditorAside';
import { GrantsCard } from './GrantsCard';
import { useTicketMail } from './TicketMail';
import { useTicketPlaceholders } from './Knowledge';
import { BillServicesAction, WorkItemsCard } from './Services';
import { TimeEntriesCard } from './TimeTracking';
import { rankOf, PRIORITY, TICKET_STATUS, useWorkflow } from './status';
import { LightTextField } from '../shared/RichTextField';

const formatMinutes = formatWorkMinutes;

export function TicketEditor({ id }: { id: string }) {
  const { api, session } = useApp();
  const can = useCan();
  const route = useRoute();
  const mod = route.params.get('module') ?? 'tickets';
  const wf = useWorkflow('project.ticketStatus');
  const ed = useEditor<Ticket, TicketInput>(api.tickets, id, () => ({ subject: route.params.get('subject') ?? '', description: route.params.get('text') ?? '', status: 'open', statusId: wf.pick('open')?.statusId ?? null, priority: 'normal', contactId: route.params.get('contact'), projectId: route.params.get('project'), serverId: route.params.get('server'), fileIds: [], responsibleUserId: session.user.id, timeSpentMinutes: 0, dueDate: null }), (rec, draft, pendingLookups) => (rankOf(rec.myAccess) === 2 ? api.notes.save('ticket', rec.id, draft.notes ?? [], { expectedVersion: rec.version, pendingLookups }) : null));

  const ro = !can('tickets.write') || rankOf(ed.record?.myAccess) < 3;
  // Freigabe „Kommentieren“: nur eigene interne Notizen (Regel 106)
  const notesOnly = ro && can('tickets.write') && rankOf(ed.record?.myAccess) === 2;
  const ticketMail = useTicketMail(ed.record?.id, !ro, ed.record?.version);
  // G28: Statuswechsel im gemeinsamen Verlauf (mit den Antworten)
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
  // Wissen (20.12.2026): Platzhalter für „Textbaustein einfügen“
  const placeholders = useTicketPlaceholders(ed.record ? { number: ed.record.number, subject: ed.record.subject, contactId: ed.record.contactId } : null);
  // KI-Mitarbeiter (Regel 117): Vorschlag für die zuständige Person, sonst die bisherige KI-Auswertung
  const { who, prep, setPrep } = useTicketPrep(recId, recVersion);
  const [insert, setInsert] = useState<{ text: string } | null>(null);
  const back = () => navigate(href('tickets', mod));
  // „Per E-Mail antworten“: ins Antwortfeld des Verlaufs springen (Empfänger darunter)
  const replyByMail = () => {
    const box = document.querySelector<HTMLElement>('[data-testid="ticket-editor"] [data-testid="comment-text"]');
    box?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    box?.focus({ preventScroll: true });
  };
  if (ed.status === 'loading') return <LoadingState />;
  if (ed.status === 'forbidden') return <ForbiddenState what="dieses Ticket" />;
  if (ed.status === 'error') return <ErrorState message={ed.loadError} onRetry={ed.reload} />;
  const d = ed.draft;
  const set = ed.update;
  return (
    <div className="pb-6" data-testid="ticket-editor">
      <EditorHeader
        title={d.subject ? `${ed.record?.number ? `${ed.record.number} · ` : ''}${d.subject}` : 'Neues Ticket'}
        onAdd={ro ? undefined : ed.isNew ? ed.reset : () => navigate(href('tickets/new', mod), { force: true })}
        addLabel="Ticket: neu anlegen"
        extraActions={
          <EditorActions
            record={ed.record}
            noun="Ticket"
            readOnly={ro}
            canDelete={!ro && can('tickets.delete')}
            dirty={ed.dirty}
            actions={
              <>
                <IconButton icon={Mail} label="Per E-Mail antworten" isDisabled={!ticketMail.mail || ro || ed.dirty} onPress={replyByMail} data-testid="ticket-reply-mail" />
                <BillServicesAction target={ed.record ? { ticketId: ed.record.id } : null} dirty={ed.dirty} />
              </>
            }
            onDuplicate={(rid) => api.tickets.duplicate(rid)}
            onArchive={(rid, a) => api.tickets.setArchived(rid, a)}
            onRemove={(rid, v) => api.tickets.remove(rid, v)}
            onDuplicated={(nid) => navigate(href(`tickets/${nid}`, mod))}
            onDone={back}
            testIdPrefix="ticket"
          />
        }
        dirty={ed.dirty}
        onBack={back}
        onCancel={() => (ed.dirty ? ed.reset() : back())}
        onSave={ro && !notesOnly ? undefined : async () => {
          const s = await ed.save();
          if (s && ed.isNew) navigate(href(`tickets/${s.id}`, mod), { replace: true });
        }}
        saving={ed.saving}
      />
      <div className="grid gap-4 xl:grid-cols-[1fr_360px] items-start">
        <div className="space-y-4 min-w-0">
        {/* Original CMX One 1.17.39 (ObjectForm, Ticket): Betreff, Beschreibung, Kontaktangaben; Status und Priorität rechts (17.12.2026) */}
        <SectionCard title="Ticket" icon={Headset}>
          <TextField label="Betreff" required value={d.subject} onChange={(v) => set({ subject: v })} error={ed.fieldErrors.subject} disabled={ro} data-testid="field-subject" />
          <LightTextField label="Beschreibung" className="mt-3" rows={8} value={d.description} onChange={(v) => set({ description: v })} disabled={ro} />
          {/* Links aus der Beschreibung klickbar (z. B. „Ereignis öffnen“ bei Systemalarmen) */}
          {(() => {
            const plain = lightToPlain(d.description, { links: false });
            const hrefs = isLightHtml(d.description) ? [...d.description.matchAll(/<a href="([^"]+)"/g)].map((m) => m[1]!.replace(/&amp;/g, '&')) : [];
            const links = [...new Set([...(plain.match(/https?:\/\/[^\s<>"]+/g) ?? []), ...hrefs])].slice(0, 5);
            // ältere System-Tickets ohne Link: Vorfall über die Zeile „Quelle: …“ in CMX öffnen (15.12.2026)
            const src = /^Quelle: ([a-z-]{2,20})$/m.exec(plain)?.[1];
            if (src && /^Vorfall: /m.test(plain) && !links.some((u) => u.includes('/#/monitoring/'))) links.push(`${window.location.origin}/#/monitoring/${src}?module=monitoring`);
            const labelOf = (u: string) => {
              const before = plain.slice(0, Math.max(0, plain.indexOf(u)));
              if (/Ereignis öffnen:\s*$/.test(before)) return 'Ereignis öffnen';
              if (/Vorfall in CMX:\s*$/.test(before) || (u.includes('/#/monitoring/') && plain.indexOf(u) < 0)) return 'Vorfall in CMX';
              return u.replace(/^https?:\/\//, '').slice(0, 60);
            };
            return links.length ? (
              <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm" data-testid="ticket-links">
                {links.map((u) => (
                  <li key={u} className="min-w-0">
                    {/* immer neuer Tab (externe Apps und Vorfall in CMX) */}
                    <a href={u} target="_blank" rel="noopener noreferrer" className="text-[var(--accent)] hover:underline break-all">
                      {labelOf(u)}
                    </a>
                  </li>
                ))}
              </ul>
            ) : null;
          })()}
          <FormGrid cols={4} className="mt-3">
            <ContactField value={d.contactId} onChange={(v) => set({ contactId: v })} disabled={ro} testId="field-contact" />
            <ProjectField value={d.projectId} onChange={(v, p) => set({ projectId: v, ...(!d.contactId && p?.contactId ? { contactId: p.contactId } : {}) })} disabled={ro} />
            {/* G32: betroffener Server – der Server-Editor zeigt seine Tickets */}
            <TicketServerField value={d.serverId ?? null} onChange={(v) => set({ serverId: v })} disabled={ro} />
            <DateField due label="Fälligkeit" value={d.dueDate ?? ''} onChange={(v) => set({ dueDate: v || null })} error={ed.fieldErrors.dueDate} disabled={ro} data-testid="field-dueDate" />
          </FormGrid>
        </SectionCard>
        {ed.record ? <TicketTimeline ticketId={ed.record.id} canComment={rankOf(ed.record.myAccess) >= 2} mail={ticketMail.mail} events={statusEvents ?? []} templates={placeholders} insert={insert} /> : null}
        <NotesCard notes={d.notes} onChange={(notes) => set({ notes })} pending={ed.pending} setPending={ed.setPending} disabled={ro && !notesOnly} ownOnly={notesOnly} errors={ed.fieldErrors} origin={`Ticket „${d.subject}“`} contactId={d.contactId} serverId={d.serverId} />
        </div>
        <EditorAside>
          {who && prep ? (
            <EmployeeCard
              who={who}
              prep={prep}
              setPrep={setPrep}
              contactId={d.contactId}
              priority={d.priority}
              canEdit={!ro}
              canReply={can('tickets.write') && rankOf(ed.record?.myAccess) >= 2}
              onContact={(contactId) => set({ contactId })}
              onPriority={(priority) => set({ priority })}
              onReply={(text) => {
                setInsert({ text });
                replyByMail();
              }}
            />
          ) : null}
          {/* 17.12.2026: Status und Priorität als eigene Karte rechts (Regel 67) */}
          <SectionCard title="Status" icon={Activity}>
            <FormGrid cols={2}>
              <SelectField label="Status" required value={wf.of(d).id} onChange={(v) => { const n = wf.pick(v); if (n) set({ status: n.status as TicketStatus, statusId: n.statusId }); }} options={wf.options(d.statusId)} isDisabled={ro} data-testid="field-status" />
              <SelectField label="Priorität" required value={d.priority} onChange={(v) => v && set({ priority: v })} options={Object.entries(PRIORITY).map(([value, l]) => ({ value: value as Priority, label: l }))} isDisabled={ro} />
            </FormGrid>
            {/* SLAs (20.12.2026): Fristen aus dem Abo des Kontakts */}
            {ed.record?.sla ? <TicketSlaLines sla={ed.record.sla} /> : null}
          </SectionCard>
          <SectionCard title="Zuständig" icon={Users}>
            <UserField label="Verantwortlich" value={d.responsibleUserId} onChange={(v) => set({ responsibleUserId: v })} disabled={ro} />
            {/* Ticketgruppe (15.12.2026, rechts seit 17.12.2026 wie die Projektgruppe): Nachschlagetabelle „Ticketgruppen“ */}
            <div className="mt-3">
              <LookupField label="Gruppe" type="ticket.group" value={d.groupId ?? null} onChange={(v) => set({ groupId: v as string | null })} pending={ed.pending} setPending={ed.setPending} disabled={ro} manageTable testId="field-ticket-group" />
            </div>
          </SectionCard>
          <RecordFiles title="Dateien" fileIds={d.fileIds} onChange={(fileIds) => set({ fileIds })} link={ed.record ? `ticket:${ed.record.id}` : undefined} disabled={ro} />
          {ticketMail.card}
          {ed.record ? <GrantsCard entity="ticket" id={ed.record.id} myAccess={ed.record.myAccess} inherited={!!ed.record.projectId} /> : null}
          {ed.record ? <TimeEntriesCard target={{ ticketId: ed.record.id }} canWrite={can('tasks.write') && rankOf(ed.record.myAccess) >= 2} /> : null}
          {ed.record ? <WorkItemsCard target={{ ticketId: ed.record.id }} canWrite={can('tasks.write') && rankOf(ed.record.myAccess) >= 2} /> : null}
          {timing ? <TicketTimingCard t={timing} /> : null}
          {ed.record && prep === null ? <AiCard task="ticket" targetId={ed.record.id} module={mod} /> : null}
        </EditorAside>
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

/** G32: Server eines Tickets (nur mit Leserecht auf Server) */
function TicketServerField({ value, onChange, disabled }: { value: string | null; onChange: (v: string | null) => void; disabled: boolean }) {
  const { api } = useApp();
  const can = useCan();
  const { value: servers } = useLoad(async () => (can('servers.read') ? (await api.servers.list({ page: 1, pageSize: 500 })).items : []), [api]);
  if (!can('servers.read')) return null;
  return <SelectField searchable label="Server" value={value} onChange={onChange} options={(servers ?? []).map((x) => ({ value: x.id, label: x.name }))} isDisabled={disabled} data-testid="field-server" />;
}

const SLA_TONE: Record<SlaClockState, Tone> = { running: 'neutral', warning: 'warning', breached: 'danger', met: 'success', late: 'danger' };
/** SLA im Ticket (Karte „Status“): Service-Level, Reaktion und Lösung mit Restzeit bzw. Ergebnis */
export function TicketSlaLines({ sla }: { sla: TicketSla }) {
  const fmt = useFormat();
  const row = (label: string, c: SlaClock) => (
    <div className="flex items-center justify-between gap-2 py-1.5 border-b border-[var(--separator)] last:border-0">
      <span className="text-[var(--muted)]">{label}</span>
      <span className="text-right" title={c.dueAt && !c.paused ? `fällig ${fmt.dateTime(c.dueAt)}` : undefined}>
        <StatusChip tone={SLA_TONE[c.state]}>{slaClockText(c)}</StatusChip>
      </span>
    </div>
  );
  return (
    <div className="mt-3 text-sm" data-testid="ticket-sla">
      <div className="flex items-center justify-between gap-2 py-1.5 border-b border-[var(--separator)]">
        <span className="text-[var(--muted)]">Service-Level</span>
        <span className="font-semibold">{sla.level}</span>
      </div>
      {row('Reaktion', sla.response)}
      {row('Lösung', sla.resolve)}
    </div>
  );
}
