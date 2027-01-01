import {
  ApiError,
  CAL_SYNC_CONFLICT_TEXT,
  CAL_SYNC_RESOLUTION_TEXT,
  CONTACT_SYNC_TEXT,
  SYNC_RUN_TEXT,
  type Appointment,
  type AppointmentSyncInfo,
  type CalendarSync,
  type EventSummary,
  type SyncResolution,
} from '@cmx/contracts';
import { useLiveErrors } from '../../app/live-errors';
import { AlertTriangle, Button, CalendarDays, Checkbox, Dialog, FormGrid, notify, RefreshCw, SectionCard, StatusChip, TextField, useFormat, type Tone } from '@cmx/core';
import { useEffect, useState } from 'react';
import { useApp, useCan } from '../../app/context';
import { errorMessage, useLoad } from '../../app/hooks';

/**
 * Phase 6 (G25): persönlicher Abgleich der eigenen Termine mit dem Stalwart-Kalender (CalDAV).
 * Einstellungen → Kalender; Abgleichstatus und Konfliktentscheid im Termin.
 */
const fieldError = (e: unknown, field: string) => (e instanceof ApiError ? e.fieldErrors.find((f) => f.field === field)?.message : undefined);
const RUN_TONE: Record<string, Tone> = { never: 'neutral', running: 'accent', ok: 'success', error: 'danger' };
const SYNC_TONE: Record<AppointmentSyncInfo['state'], Tone> = { synced: 'success', pending: 'neutral', conflict: 'warning', failed: 'danger' };

/* ------------------------------------------------------------------------------- Einstellungen → Kalender */
export function CalendarSyncPanel() {
  const { api } = useApp();
  const can = useCan();
  const fmt = useFormat();
  const data = useLoad(() => api.calendarSync.get(), [api]);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<'' | 'test' | 'run'>('');
  const s = data.value ?? null;
  const write = can('tasks.write');
  const run = async (what: 'test' | 'run') => {
    setBusy(what);
    try {
      if (what === 'test') {
        const r = await api.calendarSync.test();
        (r.ok ? notify.success : notify.error)(r.ok ? 'Verbindung in Ordnung' : 'Verbindung fehlgeschlagen', r.message);
      } else {
        const r = await api.calendarSync.run();
        if (r?.state === 'error') notify.error('Abgleich fehlgeschlagen', r.error ?? '');
        else notify.success('Abgleich ausgeführt', r?.last?.message ?? '');
      }
      data.reload();
    } catch (e) {
      notify.error(what === 'test' ? 'Test fehlgeschlagen' : 'Abgleich fehlgeschlagen', errorMessage(e));
    } finally {
      setBusy('');
    }
  };
  return (
    <section className="space-y-3" data-testid="calendar-sync">
      <h3 className="font-semibold flex items-center gap-2">
        <CalendarDays size={18} className="text-[var(--accent)]" aria-hidden /> Mein Kalender in Stalwart
      </h3>
      <p className="text-sm text-[var(--muted)]">
        Optional gleicht CMX deine Termine mit deinem eigenen Stalwart-Kalender ab (CalDAV) – so erscheinen sie auch auf Telefon und Computer. Abgeglichen werden die Termine, an denen du teilnimmst:
        Titel, Beginn und Ende, Ort und Beschreibung. Der Abgleich ist persönlich; niemand sonst sieht deine Zugangsdaten. Termine bleiben auch ohne Stalwart vollständig bearbeitbar.
      </p>
      {data.status === 'loading' ? null : (
        <div className="rounded-xl border border-[var(--border)] p-3 flex flex-wrap items-center gap-x-3 gap-y-1" data-testid="cal-sync-item">
          <div className="min-w-0 flex-1">
            <div className="font-medium flex flex-wrap items-center gap-2">
              Stalwart-Kalender
              {s ? <StatusChip tone={s.enabled ? RUN_TONE[s.state] : 'neutral'}>{s.enabled ? SYNC_RUN_TEXT[s.state] : 'deaktiviert'}</StatusChip> : <StatusChip>Nicht eingerichtet</StatusChip>}
              {s?.conflicts ? <StatusChip tone="warning">{s.conflicts} Konflikt{s.conflicts === 1 ? '' : 'e'}</StatusChip> : null}
            </div>
            {s ? (
              <div className="text-sm text-[var(--muted)] break-all">
                {s.url}
                {s.lastRunAt ? ` · zuletzt ${fmt.dateTime(s.lastRunAt)}` : ''}
              </div>
            ) : null}
            {s?.last?.message && s.state !== 'error' ? <div className="text-sm text-[var(--muted)]">{s.last.message}</div> : null}
            {s?.state === 'error' && s.error ? <div className="text-sm text-[var(--danger)]">{s.error}</div> : null}
            {s?.skipped ? (
              <div className="text-xs text-[var(--muted)]" data-testid="cal-sync-skipped">
                {s.skipped} Eintr{s.skipped === 1 ? 'ag' : 'äge'} im Kalender werden nicht übernommen (Serientermine, ältere Einträge oder ungültige Daten).
              </div>
            ) : null}
          </div>
          {write ? (
            <>
              <Button size="sm" onPress={() => setOpen(true)} data-testid="cal-sync-setup">
                {s ? 'Bearbeiten' : 'Einrichten'}
              </Button>
              {s ? (
                <Button size="sm" onPress={() => void run('test')} isPending={busy === 'test'} data-testid="cal-sync-test">
                  Verbindung testen
                </Button>
              ) : null}
              {s ? (
                <Button size="sm" onPress={() => void run('run')} isPending={busy === 'run'} isDisabled={!s.enabled} data-testid="cal-sync-run">
                  <RefreshCw size={14} aria-hidden /> Jetzt abgleichen
                </Button>
              ) : null}
            </>
          ) : (
            <p className="basis-full text-xs text-[var(--muted)]">Für den Abgleich brauchst du das Recht, Termine zu bearbeiten.</p>
          )}
        </div>
      )}
      <CalendarSyncDialog open={open} current={s} onClose={() => setOpen(false)} onSaved={data.reload} />
    </section>
  );
}

function CalendarSyncDialog({ open, current, onClose, onSaved }: { open: boolean; current: CalendarSync | null; onClose: () => void; onSaved: () => void }) {
  const { api } = useApp();
  const [enabled, setEnabled] = useState(true);
  const [url, setUrl] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [saveErr, setErr] = useState<unknown>(null);
  const err = useLiveErrors(saveErr, { url, username, password });
  const [busy, setBusy] = useState<'' | 'save' | 'remove'>('');
  useEffect(() => {
    if (!open) return;
    setEnabled(current?.enabled ?? true);
    setUrl(current?.url ?? '');
    setUsername(current?.username ?? '');
    setPassword('');
    setErr(null);
  }, [open, current]);
  const save = async (remove = false) => {
    setBusy(remove ? 'remove' : 'save');
    setErr(null);
    try {
      await api.calendarSync.save(remove ? { enabled: false, url: '', username: '', password: '' } : { enabled, url, username, password: password || undefined });
      notify.success(
        remove ? 'Abgleich entfernt' : 'Abgleich gespeichert',
        remove ? 'Termine bleiben in CMX und im Kalender erhalten.' : enabled ? 'Der erste Abgleich läuft mit dem nächsten Durchlauf oder über „Jetzt abgleichen“.' : 'Abgleich ist deaktiviert.',
      );
      onSaved();
      onClose();
    } catch (e) {
      setErr(e);
      notify.error('Nicht gespeichert', errorMessage(e));
    } finally {
      setBusy('');
    }
  };
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Kalender-Abgleich mit Stalwart"
      size="lg"
      testId="cal-sync-dialog"
      footer={
        <>
          {current ? (
            <Button className="text-[var(--danger)]" onPress={() => void save(true)} isPending={busy === 'remove'} data-testid="cal-sync-remove">
              Abgleich entfernen
            </Button>
          ) : null}
          <span className="flex-1" />
          <Button onPress={onClose}>Abbrechen</Button>
          <Button variant="primary" onPress={() => void save()} isPending={busy === 'save'} data-testid="cal-sync-save">
            Speichern
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Checkbox label="Abgleich aktiv (alle 5 Minuten)" checked={enabled} onChange={setEnabled} data-testid="cal-sync-enabled" />
        <FormGrid cols={2}>
          <TextField
            label="CalDAV-Adresse deines Stalwart-Kalenders"
            required
            value={url}
            onChange={setUrl}
            placeholder="https://mail.example.ch/dav/cal/name/default/"
            error={fieldError(err, 'url')}
            className="sm:col-span-2"
            data-testid="cal-sync-url"
          />
          <TextField label="Benutzername" required value={username} onChange={setUsername} autoComplete="off" error={fieldError(err, 'username')} data-testid="cal-sync-user" />
          <TextField
            label="App-Passwort"
            required={!current?.hasPassword}
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={setPassword}
            placeholder={current?.hasPassword ? 'Gespeichert – leer lassen zum Beibehalten' : ''}
            error={fieldError(err, 'password')}
            data-testid="cal-sync-password"
          />
        </FormGrid>
        <ul className="text-sm text-[var(--muted)] list-disc pl-5 space-y-1">
          <li>Nur verschlüsselte Verbindungen (https) mit gültigem Zertifikat. Das Passwort wird verschlüsselt gespeichert und nie angezeigt.</li>
          <li>Ändert sich ein Termin nur auf einer Seite, wird er übertragen. Wurde er auf beiden Seiten unterschiedlich geändert, entscheidest du im Termin.</li>
          <li>Löschst du einen Termin im Kalender, nimmst du in CMX nicht mehr teil (warst du der einzige, liegt er im Papierkorb). Neue Kalendereinträge erscheinen in CMX.</li>
          <li>Teilnehmende, Kontakt, Projekt, Meeting und Erinnerung bleiben in CMX; Alarme und Teilnehmende im Kalender bleiben dort erhalten. Es werden keine Einladungen verschickt.</li>
          <li>Serientermine und Einträge, die länger als 90 Tage zurückliegen, werden nicht übernommen. Serientermine zählen bei der Terminbuchung trotzdem als belegt.</li>
        </ul>
      </div>
    </Dialog>
  );
}

/* ------------------------------------------------------------------------------- Termin: Status und Konflikt */
export function AppointmentSyncState({ sync }: { sync: AppointmentSyncInfo }) {
  const fmt = useFormat();
  return (
    <SectionCard title="Stalwart-Kalender" icon={CalendarDays}>
      <div className="flex flex-wrap items-center gap-2 text-sm" data-testid="appt-sync-state">
        <StatusChip tone={SYNC_TONE[sync.state]}>{CONTACT_SYNC_TEXT[sync.state]}</StatusChip>
        {sync.syncedAt ? <span className="text-xs text-[var(--muted)]">zuletzt {fmt.dateTime(sync.syncedAt)}</span> : null}
        {sync.error ? <p className="basis-full text-xs text-[var(--danger)]">{sync.error}</p> : null}
      </div>
    </SectionCard>
  );
}

function Summary({ title, s, testId }: { title: string; s: EventSummary | null; testId: string }) {
  return (
    <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3 min-w-0" data-testid={testId}>
      <h4 className="font-semibold mb-2">{title}</h4>
      {s ? (
        <dl className="space-y-1 text-sm">
          {(
            [
              ['Titel', s.title],
              ['Zeit', s.when],
              ['Ort', s.location],
            ] as const
          ).map(([l, v]) => (
            <div key={l} className="grid grid-cols-[4.5rem_1fr] gap-2">
              <dt className="text-[var(--muted)]">{l}</dt>
              <dd className="min-w-0 break-words">{v || '–'}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className="text-sm text-[var(--muted)]">Gelöscht</p>
      )}
    </div>
  );
}

export function AppointmentSyncConflict({ appointment, onResolved }: { appointment: Appointment; onResolved: (a: Appointment | null) => void }) {
  const { api } = useApp();
  const can = useCan();
  const [busy, setBusy] = useState<SyncResolution | null>(null);
  const c = appointment.sync?.conflict;
  if (!c) return null;
  const decide = async (r: SyncResolution) => {
    setBusy(r);
    try {
      const out = await api.calendarSync.resolveConflict(appointment.id, r);
      notify.success('Konflikt entschieden', CAL_SYNC_RESOLUTION_TEXT[c.kind][r]);
      onResolved(out);
    } catch (e) {
      notify.error('Entscheid nicht übernommen', errorMessage(e));
    } finally {
      setBusy(null);
    }
  };
  return (
    <section role="alert" className="mb-4 rounded-xl border border-[var(--warning)] bg-[var(--warning-soft)] p-4 text-sm" data-testid="appt-sync-conflict">
      <div className="flex items-start gap-2 mb-3">
        <AlertTriangle size={18} className="text-[var(--warning)] shrink-0 mt-0.5" aria-hidden />
        <div>
          <p className="font-semibold">Abgleichkonflikt mit deinem Stalwart-Kalender</p>
          <p>{CAL_SYNC_CONFLICT_TEXT[c.kind]} Bis zu deinem Entscheid überträgt der Abgleich diesen Termin in keine Richtung.</p>
        </div>
      </div>
      <div className="grid gap-3 md:grid-cols-2 mb-3">
        <Summary title="In CMX" s={c.local} testId="appt-sync-local" />
        <Summary title="Im Kalender" s={c.remote} testId="appt-sync-remote" />
      </div>
      {can('tasks.write') ? (
        <div className="flex flex-wrap gap-2 justify-end">
          <Button size="sm" onPress={() => void decide('remote')} isPending={busy === 'remote'} isDisabled={!!busy} data-testid="appt-sync-take-remote">
            {CAL_SYNC_RESOLUTION_TEXT[c.kind].remote}
          </Button>
          <Button size="sm" variant="primary" onPress={() => void decide('local')} isPending={busy === 'local'} isDisabled={!!busy} data-testid="appt-sync-keep-local">
            {CAL_SYNC_RESOLUTION_TEXT[c.kind].local}
          </Button>
        </div>
      ) : null}
    </section>
  );
}
