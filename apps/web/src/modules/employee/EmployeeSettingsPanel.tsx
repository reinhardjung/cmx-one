import { EMPLOYEE_AVATARS, EMPLOYEE_NAME_MAX, EMPLOYEE_READY_TIMES, employeeIssues, type EmployeeAvatar, type EmployeeSettings, type EmployeeStatus } from '@cmx/contracts';
import { Button, Checkbox, cx, notify, SelectField, SwitchField, TextField, Timer } from '@cmx/core';
import { useEffect, useState } from 'react';
import { useApp } from '../../app/context';
import { errorMessage } from '../../app/hooks';
import { EmployeeImage, employeeChanged } from './avatar';
import { whenText } from './when';

const AVATAR_TEXT: Record<EmployeeAvatar, string> = { cloud: 'Wolke', person: 'Person', robot: 'Roboter' };

/** Einstellungen → KI-Mitarbeiter (Regel 117, nur Administration) */
export function EmployeeSettingsPanel() {
  const { api, lookups } = useApp();
  const [status, setStatus] = useState<EmployeeStatus | null>(null);
  const [s, setS] = useState<EmployeeSettings | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    api.employee.status().then(
      (x) => live && (setStatus(x), setS(x.settings)),
      (e) => notify.error('Einstellungen nicht geladen', errorMessage(e)),
    );
    return () => {
      live = false;
    };
  }, [api]);
  if (!status || !s) return null;
  const set = (p: Partial<EmployeeSettings>) => setS({ ...s, ...p });
  const issues = employeeIssues(s);
  const dirty = JSON.stringify(s) !== JSON.stringify(status.settings);
  const groups = lookups.filter((l) => l.type === 'ticket.group' && (l.active || s.groupIds.includes(l.id))).sort((a, b) => a.sortOrder - b.sortOrder || a.label.localeCompare(b.label));
  const save = async () => {
    setBusy(true);
    try {
      const next = await api.employee.save(s);
      setStatus(next);
      setS(next.settings);
      employeeChanged();
      notify.success('Einstellungen gespeichert');
    } catch (e) {
      notify.error('Speichern fehlgeschlagen', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-5" data-testid="employee-settings">
      <SwitchField label="KI-Mitarbeiter ist eingeschaltet" checked={s.enabled} onChange={(enabled) => set({ enabled })} />
      <div className="flex flex-wrap items-end gap-6">
        <div className="w-56">
          <TextField label="Name" value={s.name} onChange={(name) => set({ name })} maxLength={EMPLOYEE_NAME_MAX} error={issues.find((i) => i.field === 'name')?.message} data-testid="employee-name" />
        </div>
        <div>
          <div className="text-sm font-medium mb-1.5" id="employee-avatar">
            Bild
          </div>
          <div className="flex gap-2" role="radiogroup" aria-labelledby="employee-avatar">
            {EMPLOYEE_AVATARS.map((a) => (
              <button key={a} type="button" role="radio" aria-checked={s.avatar === a} aria-label={AVATAR_TEXT[a]} title={AVATAR_TEXT[a]} onClick={() => set({ avatar: a })} className={cx('rounded-xl p-1.5 border-2', s.avatar === a ? 'border-[var(--accent)]' : 'border-[var(--border)]')}>
                <EmployeeImage avatar={a} size={44} />
              </button>
            ))}
          </div>
        </div>
      </div>
      <section className="border-t border-[var(--border)] pt-4 space-y-3">
        <Checkbox label="Tagesüberblick auf der Startseite" checked={s.dayOverview} onChange={(dayOverview) => set({ dayOverview })} isDisabled={!s.enabled} data-testid="employee-day" />
        <div className="pl-7 w-56">
          <SelectField label="Bereit um" value={s.readyAt} onChange={(v) => v && set({ readyAt: v })} required options={EMPLOYEE_READY_TIMES.map((t) => ({ value: t as string, label: t }))} isDisabled={!s.enabled || !s.dayOverview} />
        </div>
        <p className="pl-7 text-xs text-[var(--muted)]">Jede Person sieht nur, was sie in CMX One sehen darf.</p>
      </section>
      <section className="border-t border-[var(--border)] pt-4 space-y-3">
        <Checkbox label="Tickets vorbereiten" checked={s.tickets} onChange={(tickets) => set({ tickets })} isDisabled={!s.enabled} data-testid="employee-tickets" />
        <div className="pl-7 flex flex-wrap gap-5" role="group" aria-label="Ticketgruppen">
          {groups.map((g) => (
            <Checkbox key={g.id} label={g.label} checked={s.groupIds.includes(g.id)} onChange={(on) => set({ groupIds: on ? [...s.groupIds, g.id] : s.groupIds.filter((x) => x !== g.id) })} isDisabled={!s.enabled || !s.tickets} />
          ))}
        </div>
        <p className="pl-7 text-xs text-[var(--muted)]">Versendet und geändert wird nur von Menschen.</p>
      </section>
      <section className="border-t border-[var(--border)] pt-4 text-sm flex items-start gap-3" data-testid="employee-status">
        <Timer size={18} className="text-[var(--accent)] mt-0.5 shrink-0" aria-hidden />
        <div>
          <strong className="font-semibold">{status.configured ? `Modell ${status.model}` : 'Keine KI eingerichtet'}</strong>
          <p className="text-xs text-[var(--muted)]">
            {status.configured
              ? ['Läuft auf deinem Server', status.lastRunAt ? `letzter Lauf ${whenText(status.lastRunAt)}` : 'noch kein Lauf', `heute ${status.preparedToday} ${status.preparedToday === 1 ? 'Ticket' : 'Tickets'} vorbereitet`].join(' · ')
              : 'Der Tagesüberblick und passende Einträge aus Wissen erscheinen trotzdem.'}
          </p>
        </div>
      </section>
      <Button variant="primary" onPress={() => void save()} isPending={busy} isDisabled={!dirty || !!issues.length} data-testid="employee-save">
        Speichern
      </Button>
    </div>
  );
}
