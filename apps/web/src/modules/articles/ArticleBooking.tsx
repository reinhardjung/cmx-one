import { BOOKING_MINUTES, bookingLength } from '@cmx/contracts';
import { CalendarDays, Checkbox, SectionCard, SelectField } from '@cmx/core';
import { useEffect, useState } from 'react';
import { useApp } from '../../app/context';
import { CopyField } from '../shared/CopyField';

/**
 * Karte „Termin“ im Artikel (1.1.2027, Reiny, Regel 190), nur bei Dienstleistungen: Der Kunde wählt dafür selbst einen Termin.
 * Bei einem Online-Meeting bekommt er den Meet-Link mit der Terminbestätigung.
 */
export function ArticleBookingCard({
  minutes,
  meet,
  open,
  onChange,
  url,
  error,
  disabled,
}: {
  minutes: number | null;
  meet: boolean;
  open: boolean;
  onChange: (v: { bookingMinutes?: number | null; bookingMeet?: boolean; bookingOpen?: boolean }) => void;
  /** Adresse zum Buchen ohne Kauf; null = aus oder noch nicht gespeichert */
  url: string | null;
  error?: string;
  disabled?: boolean;
}) {
  const { api } = useApp();
  const [available, setAvailable] = useState(true);
  const on = minutes !== null;
  useEffect(() => {
    let alive = true;
    if (on) api.booking.available().then((v) => alive && setAvailable(v), () => undefined);
    return () => {
      alive = false;
    };
  }, [api, on]);
  const options = [...new Set([...BOOKING_MINUTES, ...(minutes ? [minutes] : [])])].sort((a, b) => a - b).map((m) => ({ value: String(m), label: bookingLength(m) }));
  return (
    <SectionCard title="Termin" icon={CalendarDays}>
      <div className="space-y-3" data-testid="article-booking-card">
        <Checkbox label="Kunde wählt dafür einen Termin" checked={on} onChange={(v) => onChange(v ? { bookingMinutes: 60 } : { bookingMinutes: null, bookingMeet: false, bookingOpen: false })} isDisabled={disabled} data-testid="field-article-booking" />
        {on ? (
          <>
            <SelectField label="Dauer" required allowEmpty={false} value={String(minutes)} onChange={(v) => v && onChange({ bookingMinutes: Number(v) })} options={options} error={error} isDisabled={disabled} data-testid="field-article-booking-minutes" />
            <div>
              <Checkbox label="Online-Meeting (Meet)" checked={meet} onChange={(v) => onChange({ bookingMeet: v })} isDisabled={disabled} data-testid="field-article-booking-meet" />
              {meet ? <p className="text-xs text-[var(--muted)] mt-1">Den Meet-Link bekommt der Kunde mit der Terminbestätigung.</p> : null}
            </div>
            <div className="space-y-2">
              <Checkbox label="Auch ohne Kauf buchbar" checked={open} onChange={(v) => onChange({ bookingOpen: v })} isDisabled={disabled} data-testid="field-article-booking-open" />
              {open ? url ? <CopyField value={url} label="Buchungslink kopieren" testId="article-booking-url" /> : <p className="text-xs text-[var(--muted)]">Der Link für Website und E-Mail-Signatur erscheint nach dem Speichern. Der Artikel braucht dafür eine Nummer.</p> : null}
            </div>
            {!available ? (
              <p className="text-sm text-[var(--warning)]" data-testid="article-booking-hint">
                Noch hat niemand{' '}
                <button type="button" className="underline cursor-pointer" onClick={() => void window.dispatchEvent(new CustomEvent('cmx:open-settings', { detail: 'calendar' }))}>
                  buchbare Zeiten
                </button>{' '}
                festgelegt. Ohne sie sehen Kunden keine freie Zeit.
              </p>
            ) : null}
          </>
        ) : null}
      </div>
    </SectionCard>
  );
}
