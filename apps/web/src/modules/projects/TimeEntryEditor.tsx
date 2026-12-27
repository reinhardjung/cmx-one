import { durationInput, HOURLY_RATE_RE, lightPreview, parseDuration, type Project, type Task, type Ticket, type TimeEntry, type TimeEntryInput } from '@cmx/contracts';
import { Checkbox, ChevronDown, DateField, EditorHeader, ErrorState, ForbiddenState, FormGrid, formatMoney, LoadingState, NumberField, notify, SectionCard, SelectField, TextField, Timer, todayIso, Users } from '@cmx/core';
import { useEffect, useState, type ReactNode } from 'react';
import { useApp, useCan } from '../../app/context';
import { useLoad } from '../../app/hooks';
import { href, navigate, useRoute } from '../../app/router';
import { useBackTo } from '../shared/backTo';
import { EditorActions } from '../shared/EditorActions';
import { EditorAside } from '../shared/EditorAside';
import { ContactCard, openLookupTables, UserField } from '../shared/fields';
import { rankOf } from './status';
import { LightTextField } from '../shared/RichTextField';
import { useEditor } from '../shared/useEditor';
import { listAll } from './boards';
import { amountOf } from './TimeTracking';

type TargetKey = `task:${string}` | `ticket:${string}` | `project:${string}`;
const toKey = (x: Pick<TimeEntry, 'taskId' | 'ticketId' | 'projectId'>): TargetKey | null => (x.taskId ? `task:${x.taskId}` : x.ticketId ? `ticket:${x.ticketId}` : x.projectId ? `project:${x.projectId}` : null);
const fromKey = (k: string | null): Pick<TimeEntryInput, 'taskId' | 'ticketId' | 'projectId'> => {
  const [kind, id] = (k ?? '').split(':') as [string, string | undefined];
  return { taskId: kind === 'task' ? id! : null, ticketId: kind === 'ticket' ? id! : null, projectId: kind === 'project' ? id! : null };
};

function useTargetOptions(enabled: boolean) {
  const { api } = useApp();
  const can = useCan();
  const { value } = useLoad(async () => {
    if (!enabled) return [];
    const [projects, tasks, tickets] = await Promise.all([
      can('projects.read') ? listAll<Project>(api.projects, {}) : [],
      listAll<Task>(api.tasks, {}),
      can('tickets.read') ? listAll<Ticket>(api.tickets, {}) : [],
    ]);
    return [
      ...projects.map((p) => ({ value: `project:${p.id}`, label: `Projekt: ${p.name}` })),
      ...tasks.map((t) => ({ value: `task:${t.id}`, label: `Aufgabe: ${t.title}` })),
      ...tickets.map((t) => ({ value: `ticket:${t.id}`, label: `Ticket: ${t.number ? `${t.number} ` : ''}${t.subject}` })),
    ];
  }, [api, enabled]);
  return value ?? [];
}

/** Eigene Zeit braucht auf dem Bezug die Freigabe „Kommentieren“, fremde „Bearbeiten“ (wie am Server) */
function useWriteLevel(x: TimeEntry | null) {
  const { api, session } = useApp();
  const { value } = useLoad(async () => {
    if (!x) return 3;
    const r = x.taskId ? await api.tasks.get(x.taskId) : x.ticketId ? await api.tickets.get(x.ticketId) : x.projectId ? await api.projects.get(x.projectId) : null;
    return r ? rankOf(r.myAccess) : 3;
  }, [api, x?.id, x?.taskId, x?.ticketId, x?.projectId]);
  return (value ?? 3) >= (!x || x.userId === session.user.id ? 2 : 3);
}

/** Arbeitszeit auf eigener Seite (Regel 111); neu mit vorgewähltem Bezug über `task`, `ticket` oder `project` in der Adresse. */
export function TimeEntryEditor({ id }: { id: string }) {
  const { api, session } = useApp();
  const can = useCan();
  const route = useRoute();
  const mod = route.params.get('module') ?? 'projects';
  const { back, extra } = useBackTo(href('time', mod));
  const p = (k: string) => route.params.get(k);
  const ed = useEditor<TimeEntry, TimeEntryInput>(api.timeEntries, id, () => ({ userId: session.user.id, date: todayIso(), minutes: 30, description: '', billable: false, rate: null, taskId: p('task'), ticketId: p('ticket'), projectId: p('project') }));
  const [duration, setDuration] = useState(durationInput(30));
  const rec = ed.record;
  const running = !!rec?.runningSince;
  // Anzeige „h:mm“ dem geladenen, gespeicherten oder zurückgesetzten Wert nachführen – nicht während der Eingabe
  useEffect(() => {
    if (!ed.dirty) setDuration(durationInput(ed.draft.minutes));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ed.dirty, rec?.version]);
  const targets = useTargetOptions(ed.isNew);
  const mayWrite = useWriteLevel(rec);
  if (ed.status === 'loading') return <LoadingState rows={6} />;
  if (ed.status === 'forbidden') return <ForbiddenState what="diese Arbeitszeit" />;
  if (ed.status === 'error') return <ErrorState message={ed.loadError} onRetry={ed.reload} />;
  const d = ed.draft;
  const set = ed.update;
  const ro = !can('tasks.write') || !!rec?.receiptId || !mayWrite;
  const badDuration = !running && parseDuration(duration) === null;
  const amount = amountOf({ minutes: parseDuration(duration) ?? 0, rate: d.rate });
  const targetHref = !rec ? '' : rec.taskId ? href(`tasks/${rec.taskId}`, 'projects') : rec.ticketId ? href(`tickets/${rec.ticketId}`, 'tickets') : href(`projects/${rec.projectId}`, 'projects');
  return (
    <div className="pb-6" data-testid="time-editor">
      <EditorHeader
        title={ed.isNew ? 'Arbeitszeit erfassen' : 'Arbeitszeit'}
        subtitle={rec?.receiptId ? 'Bereits verrechnet – nicht mehr änderbar.' : running ? 'Der Timer läuft noch; die Dauer ergibt sich beim Stoppen.' : rec?.targetTitle || 'Zeiterfassung'}
        onAdd={can('tasks.write') ? (ed.isNew ? ed.reset : () => navigate(href('time/new', mod, extra), { force: true })) : undefined}
        addLabel="Arbeitszeit: neu erfassen"
        extraActions={
          <EditorActions
            record={rec}
            noun="Zeiteintrag"
            readOnly={ro}
            canDelete={can('tasks.delete') && !ro}
            dirty={ed.dirty}
            onRemove={(rid, v) => api.timeEntries.remove(rid, v)}
            onDuplicated={() => undefined}
            onDone={back}
            testIdPrefix="time"
          />
        }
        dirty={ed.dirty}
        onBack={back}
        onCancel={() => (ed.dirty ? (ed.reset(), notify.info('Änderungen verworfen')) : back())}
        onSave={
          ro
            ? undefined
            : async () => {
                if (badDuration) return notify.error('Nicht gespeichert', DURATION_ERROR);
                const s = await ed.save();
                if (s && ed.isNew) navigate(href(`time/${s.id}`, mod, extra), { replace: true });
              }
        }
        saving={ed.saving}
      />
      <div className="grid gap-4 xl:grid-cols-[1fr_360px] items-start">
        <div className="space-y-4 min-w-0">
          <SectionCard title="Arbeitszeit" icon={Timer}>
            <FormGrid cols={2}>
              {ed.isNew ? (
                <SelectField
                  searchable
                  label="Bezug"
                  required
                  className="sm:col-span-2"
                  placeholder="Projekt, Aufgabe oder Ticket wählen"
                  value={toKey(d)}
                  onChange={(k) => set(fromKey(k))}
                  options={targets}
                  error={ed.fieldErrors.target}
                  data-testid="time-target"
                />
              ) : (
                <div className="sm:col-span-2 text-sm">
                  <span className="cmx-label">Bezug</span>
                  <a className="text-[var(--accent)] hover:underline" href={targetHref} data-testid="time-target-link">
                    {rec?.targetTitle || 'Bezug öffnen'}
                  </a>
                  {ed.fieldErrors.target ? <p className="mt-1 text-[var(--danger)]">{ed.fieldErrors.target}</p> : null}
                </div>
              )}
              <DateField label="Datum" required value={d.date} onChange={(v) => set({ date: v || todayIso() })} error={ed.fieldErrors.date} disabled={ro} data-testid="time-date" />
              <TextField
                label="Dauer (h:mm)"
                required={!running}
                value={running ? 'läuft …' : duration}
                onChange={(v) => {
                  setDuration(v);
                  // 0 = ungültig: wird auch bei „Speichern und verlassen“ vom Server abgewiesen
                  set({ minutes: parseDuration(v) ?? 0 });
                }}
                onBlur={() => {
                  const m = parseDuration(duration);
                  if (m !== null) setDuration(durationInput(m));
                }}
                error={badDuration ? DURATION_ERROR : ed.fieldErrors.minutes}
                hint="z. B. 1:30, 90 oder 1,5 h"
                disabled={ro || running}
                data-testid="time-duration"
              />
              <LightTextField label="Beschreibung" className="sm:col-span-2" rows={4} value={d.description} onChange={(v) => set({ description: v })} error={ed.fieldErrors.description} disabled={ro} data-testid="time-description" />
              <div className="sm:pt-7">
                <Checkbox label="Verrechenbar" checked={d.billable} onChange={(v) => set({ billable: v })} isDisabled={ro} data-testid="time-billable" />
              </div>
              {/* nur bei „Verrechenbar“ (17.12.2026, Regel 68) */}
              {d.billable ? <RateField value={d.rate} onChange={(v) => set({ rate: v })} error={ed.fieldErrors.rate} hint={d.rate === null ? 'Für die Übernahme in einen Beleg nötig.' : amount !== null ? `Betrag ${formatMoney(amount)}` : undefined} disabled={ro} /> : null}
            </FormGrid>
          </SectionCard>
        </div>
        <EditorAside>
          <SectionCard title="Zuständig" icon={Users}>
            <UserField label="Person" value={d.userId} onChange={(v) => set({ userId: v })} disabled={ro} />
          </SectionCard>
          {/* Kontakt kommt vom Bezug und wird dort geändert */}
          {rec?.contactId ? <ContactCard value={rec.contactId} onChange={() => undefined} disabled /> : null}
        </EditorAside>
      </div>
    </div>
  );
}

const DURATION_ERROR = 'Dauer als h:mm (z. B. 1:30) oder in Minuten.';

/**
 * Stundensatz: Zahl eintippen oder aus den Stundensätzen (Nachschlagetabelle, mit Beschreibung) wählen (15.12.2026).
 * Gespeichert wird nur der Betrag, damit gerechnet werden kann.
 */
function RateField({ value, onChange, error, hint, disabled }: { value: number | null; onChange: (v: number | null) => void; error?: string; hint?: ReactNode; disabled?: boolean }) {
  const { lookups } = useApp();
  const rates = lookups
    .filter((l) => l.type === 'time.hourlyRate' && l.active && HOURLY_RATE_RE.test(l.label))
    .sort((a, b) => a.sortOrder - b.sortOrder || Number(a.label) - Number(b.label));
  const picked = rates.find((r) => Number(r.label) === value);
  return (
    <NumberField
      label={
        <span className="inline-flex items-center gap-1">
          <button type="button" tabIndex={-1} className="hover:text-[var(--accent)] hover:underline cursor-pointer" title="Stundensätze in den Nachschlagetabellen bearbeiten" onClick={() => openLookupTables('time.hourlyRate')}>
            Satz pro Stunde
          </button>
        </span>
      }
      value={value}
      onChange={onChange}
      error={error}
      hint={picked?.description ? `${lightPreview(picked.description)}${hint ? ' · ' : ''}${typeof hint === 'string' ? hint : ''}` : hint}
      disabled={disabled}
      data-testid="time-rate"
      endContent={
        rates.length ? (
          <span className="relative inline-flex size-8 items-center justify-center rounded-lg text-[var(--muted)] hover:bg-[var(--default)]">
            <ChevronDown size={16} aria-hidden />
            <select aria-label="Stundensatz auswählen" className="absolute inset-0 cursor-pointer opacity-0 disabled:cursor-default" value="" disabled={disabled} onChange={(e) => e.target.value !== '' && onChange(Number(e.target.value))} data-testid="time-rate-pick">
              <option value="" disabled hidden>
                Auswählen
              </option>
              {rates.map((r) => (
                <option key={r.id} value={r.label}>
                  {r.label}
                  {r.description ? ` – ${lightPreview(r.description)}` : ''}
                </option>
              ))}
            </select>
          </span>
        ) : undefined
      }
    />
  );
}

