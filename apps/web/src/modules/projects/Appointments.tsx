import { lightToPlain, appointmentEnd, appointmentStart, eventToIcs, REMINDER_OPTIONS, zurichLocalToIso, type Appointment, type AppointmentInput } from '@cmx/contracts';
import {
  Button,
  CalendarDays,
  Checkbox,
  DateField,
  Download,
  EditorHeader,
  ErrorState,
  FormGrid,
  IconButton,
  LoadingState,
  notify,
  SectionCard,
  SelectField,
  TextField,
  todayIso,
  Users,
  Video,
  X, FolderKanban,
} from '@cmx/core';
import { useEffect, useState } from 'react';
import { useApp, useCan, useUserName } from '../../app/context';
import { downloadText, errorMessage } from '../../app/hooks';
import { href, navigate, useRoute } from '../../app/router';
import { ContactCard, ProjectField, useContactOptions } from '../shared/fields';
import { useEditor } from '../shared/useEditor';
import { EditorActions } from '../shared/EditorActions';
import { EditorAside } from '../shared/EditorAside';
import { AppointmentSyncConflict, AppointmentSyncState } from './CalendarSync';
import { NotesCard } from '../shared/NotesCard';
import { LightTextField } from '../shared/RichTextField';

/** G25: Termin als eigene Seite (wie Aufgaben): Titel, Beginn/Ende, ganztägig, Ort, Teilnehmende, Verknüpfung, Videolink, Erinnerung. */

const plusHour = (time: string) => {
  const [h, m] = time.split(':').map(Number) as [number, number];
  return `${String(Math.min(23, h + 1)).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
};

/** Mehrfachauswahl als Chips mit „hinzufügen“-Auswahl */
function PeoplePicker({ label, values, options, onChange, disabled, testId }: { label: string; values: string[]; options: { value: string; label: string }[]; onChange: (v: string[]) => void; disabled?: boolean; testId: string }) {
  const name = (id: string) => options.find((o) => o.value === id)?.label ?? 'Nicht verfügbar';
  return (
    <div data-testid={testId}>
      <p className="text-sm font-medium mb-1.5">{label}</p>
      {values.length ? (
        <ul className="flex flex-wrap gap-1.5 mb-2">
          {values.map((id) => (
            <li key={id} className="inline-flex items-center gap-1 rounded-full bg-[var(--surface-secondary)] pl-2.5 pr-1 py-0.5 text-sm" data-testid={`${testId}-chip`}>
              {name(id)}
              {!disabled ? <IconButton icon={X} size="sm" label={`${name(id)} entfernen`} onPress={() => onChange(values.filter((x) => x !== id))} tooltip={false} /> : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-[var(--muted)] mb-2">Noch niemand.</p>
      )}
      {!disabled ? <SelectField aria-label={`${label} hinzufügen`} placeholder="Hinzufügen …" value={null} onChange={(v) => v && onChange([...values, v])} options={options.filter((o) => !values.includes(o.value))} data-testid={`${testId}-add`} /> : null}
    </div>
  );
}

export function AppointmentEditor({ id }: { id: string }) {
  const { api, session, users } = useApp();
  const can = useCan();
  const route = useRoute();
  const mod = route.params.get('module') ?? 'projects';
  const ret = route.params.get('return') ?? 'calendar';
  const day = route.params.get('date') ?? todayIso();
  const contacts = useContactOptions();
  const userName = useUserName();
  const ed = useEditor<Appointment, AppointmentInput>(api.appointments, id, () => ({
    title: '',
    description: '',
    location: '',
    allDay: false,
    startDate: day,
    startTime: '09:00',
    endDate: day,
    endTime: '10:00',
    userIds: [session.user.id],
    contactIds: route.params.get('contact') ? [route.params.get('contact')!] : [],
    contactId: route.params.get('contact'),
    projectId: route.params.get('project'),
    meetingId: null,
    reminderMinutes: 30,
  }));
  const [meetingBusy, setMeetingBusy] = useState(false);
  const [meetingTitle, setMeetingTitle] = useState<string | null>(null);
  const meetingId = ed.record?.meetingId ?? null;
  useEffect(() => {
    if (!meetingId) return setMeetingTitle(null);
    api.meetings.get(meetingId).then((m) => setMeetingTitle(m.title), () => setMeetingTitle(''));
  }, [api, meetingId]);
  const ro = !can('tasks.write');
  const back = () => navigate(href(ret, mod));
  if (ed.status === 'loading') return <LoadingState />;
  if (ed.status === 'error' || ed.status === 'forbidden') return <ErrorState message={ed.loadError} onRetry={ed.reload} />;
  const d = ed.draft;
  const set = ed.update;
  // Beginn verschoben → Ende mitziehen, damit es nie davor liegt
  const setStart = (p: Partial<AppointmentInput>) => {
    const next = { ...d, ...p };
    const fix = appointmentEnd(next) < appointmentStart(next) ? { endDate: next.startDate, endTime: next.allDay ? '' : plusHour(next.startTime) } : {};
    set({ ...p, ...fix });
  };

  // Termin als .ics für andere Kalender (gespeicherter Stand)
  const downloadIcs = () => {
    const r = ed.record;
    if (!r) return;
    const ics = eventToIcs({ title: r.title, description: lightToPlain(r.description), location: r.location, allDay: r.allDay, startDate: r.startDate, startTime: r.startTime, endDate: r.endDate, endTime: r.endTime }, `${r.id}@cmx-one`, r.updatedAt);
    downloadText(`${(r.title.trim() || 'Termin').replace(/[\\/:*?"<>|]+/g, '-')}.ics`, ics, 'text/calendar;charset=utf-8');
  };

  const createMeeting = async () => {
    if (!ed.record) return;
    setMeetingBusy(true);
    try {
      const m = await api.meetings.save(null, { title: d.title || 'Meeting', plannedAt: zurichLocalToIso(d.startDate, d.allDay ? '09:00' : d.startTime), contactIds: d.contactIds, notes: [] });
      const saved = await api.appointments.save({ id: ed.record.id, expectedVersion: ed.record.version, data: { ...d, meetingId: m.id } });
      ed.reload();
      notify.success('Meeting erzeugt', saved.title);
    } catch (e) {
      notify.error('Meeting nicht erzeugt', errorMessage(e));
    } finally {
      setMeetingBusy(false);
    }
  };

  return (
    <div className="pb-6" data-testid="appointment-editor">
      <EditorHeader
        title={d.title || 'Neuer Termin'}
        subtitle="Termin"
        onAdd={ro ? undefined : ed.isNew ? ed.reset : () => navigate(href('appointments/new', mod, { return: ret, date: d.startDate }), { force: true })}
        addLabel="Termin: neu anlegen"
        extraActions={
          <EditorActions
            record={ed.record}
            noun="Termin"
            readOnly={ro}
            canDelete={!ro && can('tasks.delete')}
            dirty={ed.dirty}
            exports={<IconButton icon={Download} label="Als Kalenderdatei (.ics) herunterladen" isDisabled={!ed.record || ed.dirty} onPress={downloadIcs} data-testid="appt-ics" />}
            onDuplicate={(rid) => api.appointments.duplicate(rid)}
            onRemove={(rid, v) => api.appointments.remove(rid, v)}
            onDuplicated={(nid) => navigate(href(`appointments/${nid}`, mod, ret !== 'calendar' ? { return: ret } : {}))}
            onDone={back}
            testIdPrefix="appt"
          />
        }
        dirty={ed.dirty}
        onBack={back}
        onCancel={() => (ed.dirty ? ed.reset() : back())}
        onSave={
          ro
            ? undefined
            : async () => {
                const s = await ed.save();
                if (s && ed.isNew) navigate(href(`appointments/${s.id}`, mod, ret !== 'calendar' ? { return: ret } : {}), { replace: true });
              }
        }
        saving={ed.saving}
      />
      {ed.record ? <AppointmentSyncConflict appointment={ed.record} onResolved={(a) => (a ? ed.reload() : (notify.success('Termin entfernt', 'Du nimmst nicht mehr teil.'), back()))} /> : null}
      <div className="grid gap-4 xl:grid-cols-[1fr_360px] items-start">
        <div className="space-y-4 min-w-0">
          <SectionCard title="Termin" icon={CalendarDays}>
            <FormGrid cols={4}>
              <TextField label="Titel" required className="sm:col-span-2 lg:col-span-4" value={d.title} onChange={(v) => set({ title: v })} error={ed.fieldErrors.title} disabled={ro} data-testid="appt-title" />
              <DateField label="Beginn" required value={d.startDate} onChange={(v) => v && setStart({ startDate: v })} error={ed.fieldErrors.startDate} disabled={ro} data-testid="appt-start-date" />
              {!d.allDay ? <TextField label="Uhrzeit" type="time" required value={d.startTime} onChange={(v) => setStart({ startTime: v })} error={ed.fieldErrors.startTime} disabled={ro} data-testid="appt-start-time" /> : <span className="hidden lg:block" />}
              <DateField label="Ende" required value={d.endDate} onChange={(v) => v && set({ endDate: v })} error={ed.fieldErrors.endDate} disabled={ro} data-testid="appt-end-date" />
              {!d.allDay ? <TextField label="Uhrzeit" type="time" required value={d.endTime} onChange={(v) => set({ endTime: v })} error={ed.fieldErrors.endTime} disabled={ro} data-testid="appt-end-time" /> : <span className="hidden lg:block" />}
              <div className="sm:col-span-2 lg:col-span-4">
                <Checkbox label="Ganztägig" checked={d.allDay} onChange={(v) => setStart(v ? { allDay: true, startTime: '', endTime: '' } : { allDay: false, startTime: '09:00', endTime: '10:00' })} isDisabled={ro} data-testid="appt-allday" />
              </div>
              <TextField label="Ort" className="sm:col-span-2" value={d.location} onChange={(v) => set({ location: v })} disabled={ro} data-testid="appt-location" />
              <SelectField
                label="Erinnerung"
                className="sm:col-span-2"
                placeholder="Keine"
                value={d.reminderMinutes === null ? null : String(d.reminderMinutes)}
                onChange={(v) => set({ reminderMinutes: v === null ? null : Number(v) })}
                options={REMINDER_OPTIONS.map((o) => ({ value: String(o.minutes), label: o.label }))}
                error={ed.fieldErrors.reminderMinutes}
                isDisabled={ro}
                data-testid="appt-reminder"
              />
            </FormGrid>
            <LightTextField label="Beschreibung" className="mt-3" rows={4} value={d.description} onChange={(v) => set({ description: v })} disabled={ro} />
            {d.reminderMinutes !== null ? <p className="mt-2 text-xs text-[var(--muted)]">Die Erinnerung erscheint bei den teilnehmenden Benutzern unter den Benachrichtigungen.</p> : null}
          </SectionCard>
          <SectionCard title="Teilnehmende" icon={Users}>
            <div className="grid gap-4 md:grid-cols-2">
              <PeoplePicker label="Benutzer" values={d.userIds} options={users.map((u) => ({ value: u.id, label: u.displayName }))} onChange={(userIds) => set({ userIds })} disabled={ro} testId="appt-users" />
              <PeoplePicker label="Kontakte" values={d.contactIds} options={contacts} onChange={(contactIds) => set({ contactIds })} disabled={ro} testId="appt-contacts" />
            </div>
          </SectionCard>
          <NotesCard notes={d.notes} onChange={(notes) => set({ notes })} pending={ed.pending} setPending={ed.setPending} disabled={ro} errors={ed.fieldErrors} origin={`Termin „${d.title}“`} contactId={d.contactId} />
        </div>
        <EditorAside>
          <ContactCard value={d.contactId} onChange={(v) => set({ contactId: v })} disabled={ro} />
          <SectionCard title="Projekt" icon={FolderKanban}>
            <ProjectField value={d.projectId} onChange={(v) => set({ projectId: v })} disabled={ro} />
          </SectionCard>
          <SectionCard title="Meeting" icon={Video}>
            {meetingId ? (
              <div className="space-y-2" data-testid="appt-meeting-link">
                <p className="text-sm">{meetingTitle === '' ? 'Das Meeting gehört einem anderen Benutzer.' : (meetingTitle ?? 'Wird geladen …')}</p>
                {meetingTitle ? (
                  <Button size="sm" icon={Video} onPress={() => navigate(href(`meetings/${meetingId}`, 'meeting'))}>
                    Meeting öffnen
                  </Button>
                ) : null}
              </div>
            ) : ed.isNew ? (
              <p className="text-sm text-[var(--muted)]">Nach dem Speichern lässt sich ein Videoraum (MiroTalk) erzeugen.</p>
            ) : (
              <div className="space-y-2">
                <p className="text-sm text-[var(--muted)]">Raum mit Link für alle Teilnehmenden; die beteiligten Kontakte werden übernommen.</p>
                {!ro && can('contacts.write') ? (
                  <Button size="sm" icon={Video} onPress={createMeeting} isPending={meetingBusy} isDisabled={ed.dirty} data-testid="appt-meeting">
                    Meeting erzeugen
                  </Button>
                ) : null}
                {ed.dirty ? <p className="text-xs text-[var(--muted)]">Zuerst speichern.</p> : null}
              </div>
            )}
          </SectionCard>
          {ed.record?.sync ? <AppointmentSyncState sync={ed.record.sync} /> : null}
          {ed.record ? <p className="text-xs text-[var(--muted)] px-1">Angelegt von {userName(ed.record.createdBy) || '–'}</p> : null}
        </EditorAside>
      </div>
    </div>
  );
}
