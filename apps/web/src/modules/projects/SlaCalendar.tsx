import { regionNumber, SLA_HOLIDAYS, SLA_WEEKDAYS, slaCalendarIssues, slaDayMinutes, type SlaCalendar, type SlaHolidayKey, regionTimeZone } from '@cmx/contracts';
import { Button, Checkbox, notify, TextField, Timer } from '@cmx/core';
import { useEffect, useState } from 'react';
import { useApp } from '../../app/context';
import { errorMessage } from '../../app/hooks';

/**
 * Bürozeiten der SLA-Uhr (Reiny 22.12.2026, Regel 84): Einstellungen → Tickets. Die Uhr läuft nur an den Arbeitstagen
 * innerhalb der Bürozeit und steht an den gewählten Feiertagen.
 */
export function SlaCalendarPanel({ manage }: { manage: boolean }) {
  const { api } = useApp();
  const [saved, setSaved] = useState<SlaCalendar | null>(null);
  const [c, setC] = useState<SlaCalendar | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    api.slaCalendar
      .get()
      .then((x) => live && (setSaved(x), setC(x)))
      .catch((e) => notify.error('Bürozeiten nicht geladen', errorMessage(e)));
    return () => {
      live = false;
    };
  }, [api]);
  if (!c || !saved) return null;
  const issues = slaCalendarIssues(c);
  const dirty = JSON.stringify(c) !== JSON.stringify(saved);
  const toggleDay = (d: number, on: boolean) => setC({ ...c, days: on ? [...c.days, d].sort() : c.days.filter((x) => x !== d) });
  const toggleHoliday = (h: SlaHolidayKey, on: boolean) => setC({ ...c, holidays: on ? [...c.holidays, h] : c.holidays.filter((x) => x !== h) });
  const save = async () => {
    setBusy(true);
    try {
      const next = await api.slaCalendar.save(c);
      setSaved(next);
      setC(next);
      notify.success('Bürozeiten gespeichert');
    } catch (e) {
      notify.error('Speichern fehlgeschlagen', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const hours = issues.length ? null : slaDayMinutes(c) / 60;
  return (
    <section className="space-y-3" data-testid="sla-calendar">
      <h3 className="font-semibold flex items-center gap-2">
        <Timer size={18} className="text-[var(--accent)]" aria-hidden /> Bürozeiten für SLAs
      </h3>
      <p className="text-sm text-[var(--muted)]">
        Die SLA-Fristen laufen nur in dieser Zeit (Zeitzone {regionTimeZone()}). Ausserhalb der Bürozeit, an Feiertagen und im Status „Wartet“ steht die Uhr.
      </p>
      <div className="flex flex-wrap gap-4" role="group" aria-label="Arbeitstage">
        {SLA_WEEKDAYS.map((w) => (
          <Checkbox key={w.day} label={w.label} checked={c.days.includes(w.day)} onChange={(v) => toggleDay(w.day, v)} isDisabled={!manage} data-testid={`sla-day-${w.day}`} />
        ))}
      </div>
      <div className="grid grid-cols-2 gap-3 max-w-sm">
        <TextField label="Beginn" value={c.start} onChange={(v) => setC({ ...c, start: v.trim() })} placeholder="08:00" disabled={!manage} data-testid="sla-start" />
        <TextField label="Ende" value={c.end} onChange={(v) => setC({ ...c, end: v.trim() })} placeholder="17:00" disabled={!manage} data-testid="sla-end" />
      </div>
      {hours !== null ? <p className="text-xs text-[var(--muted)]">Ein Arbeitstag zählt {regionNumber(hours)} Bürostunden.</p> : null}
      <h4 className="pt-2 text-sm font-semibold">Feiertage (Uhr steht)</h4>
      <div className="grid sm:grid-cols-2 gap-x-4 gap-y-1" role="group" aria-label="Feiertage">
        {SLA_HOLIDAYS.map((h) => (
          <Checkbox key={h.key} label={h.label} checked={c.holidays.includes(h.key)} onChange={(v) => toggleHoliday(h.key, v)} isDisabled={!manage} data-testid={`sla-holiday-${h.key}`} />
        ))}
      </div>
      {issues.length ? <p className="text-xs text-[var(--danger)]" data-testid="sla-calendar-error">{issues[0]}</p> : null}
      {manage ? (
        <Button variant="primary" isPending={busy} isDisabled={!dirty || issues.length > 0} onPress={() => void save()} data-testid="sla-calendar-save">
          Bürozeiten speichern
        </Button>
      ) : null}
    </section>
  );
}
