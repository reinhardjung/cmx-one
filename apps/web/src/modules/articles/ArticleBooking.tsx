import { BOOKING_MINUTES, bookingLength, surchargeText, type ArticleVariant, type BookingPerson } from '@cmx/contracts';
import { CalendarDays, Checkbox, newId, SectionCard, SelectField } from '@cmx/core';
import { useEffect, useState } from 'react';
import { useApp } from '../../app/context';
import { CopyField } from '../shared/CopyField';
import { PeoplePicker } from '../shared/PeoplePicker';

/** Benutzer mit Zuschlag und buchbaren Zeiten, sobald der Artikel einen Termin braucht */
export function useBookingPeople(on: boolean): BookingPerson[] {
  const { api } = useApp();
  const [people, setPeople] = useState<BookingPerson[]>([]);
  useEffect(() => {
    let alive = true;
    if (on) api.booking.people().then((v) => alive && setPeople(v), () => undefined);
    return () => {
      alive = false;
    };
  }, [api, on]);
  return people;
}

/** „Wer bietet das an?“ je Variante; leer = wie im Artikel */
export function VariantBookingPeople({ variant, people, general, onChange, disabled }: { variant: ArticleVariant; people: BookingPerson[]; general: string[]; onChange: (v: NonNullable<ArticleVariant['bookingUsers']>) => void; disabled?: boolean }) {
  const list = variant.bookingUsers ?? [];
  const names = general.flatMap((id) => people.find((p) => p.id === id)?.name ?? []).join(', ');
  return (
    <div className="mt-3">
      <PeoplePicker
        label="Wer bietet das an?"
        values={list.flatMap((u) => u.userId ?? [])}
        options={people.map((p) => ({ value: p.id, label: p.name }))}
        onChange={(ids) => onChange(ids.map((userId) => list.find((u) => u.userId === userId) ?? { id: newId(), userId }))}
        disabled={disabled}
        empty={`Wie im Artikel${names ? `: ${names}` : ''}`}
        testId="variant-booking-people"
      />
    </div>
  );
}

/**
 * Karte „Termin“ im Artikel (1.1.2027, Reiny, Regel 190), nur bei Dienstleistungen: Der Kunde wählt dafür selbst einen Termin.
 * Bei einem Online-Meeting bekommt er den Meet-Link mit der Terminbestätigung.
 */
export function ArticleBookingCard({
  minutes,
  meet,
  open,
  userIds,
  people,
  variants,
  defaultUserId,
  currency,
  onChange,
  url,
  error,
  userError,
  disabled,
}: {
  minutes: number | null;
  meet: boolean;
  open: boolean;
  /** wer die Dienstleistung anbietet */
  userIds: string[];
  people: BookingPerson[];
  variants: ArticleVariant[];
  /** Vorschlag beim Einschalten: Zuständig, sonst ich */
  defaultUserId: string;
  currency: string;
  onChange: (v: { bookingMinutes?: number | null; bookingMeet?: boolean; bookingOpen?: boolean; bookingUserIds?: string[] }) => void;
  /** Adresse zum Buchen ohne Kauf; null = aus oder noch nicht gespeichert */
  url: string | null;
  error?: string;
  userError?: string;
  disabled?: boolean;
}) {
  const on = minutes !== null;
  const options = [...new Set([...BOOKING_MINUTES, ...(minutes ? [minutes] : [])])].sort((a, b) => a - b).map((m) => ({ value: String(m), label: bookingLength(m) }));
  // Hinweise gelten für alle, die vorkommen: im Artikel oder bei einer Variante
  const own = variants.map((v) => (variants.length > 1 ? (v.bookingUsers ?? []).flatMap((u) => u.userId ?? []) : []));
  const all = [...new Set([...(own.some((l) => !l.length) ? userIds : []), ...own.flat()])];
  const chosen = all.flatMap((id) => people.find((p) => p.id === id) ?? []);
  const idle = chosen.filter((p) => !p.ready);
  const extra = chosen.filter((p) => p.surcharge);
  const settings = (text: string) => (
    <button type="button" className="underline cursor-pointer" onClick={() => void window.dispatchEvent(new CustomEvent('cmx:open-settings', { detail: 'calendar' }))}>
      {text}
    </button>
  );
  return (
    <SectionCard title="Termin" icon={CalendarDays}>
      <div className="space-y-3" data-testid="article-booking-card">
        <Checkbox label="Kunde wählt dafür einen Termin" checked={on} onChange={(v) => onChange(v ? { bookingMinutes: 60, bookingUserIds: [defaultUserId] } : { bookingMinutes: null, bookingMeet: false, bookingOpen: false, bookingUserIds: [] })} isDisabled={disabled} data-testid="field-article-booking" />
        {on ? (
          <>
            <SelectField label="Dauer" required allowEmpty={false} value={String(minutes)} onChange={(v) => v && onChange({ bookingMinutes: Number(v) })} options={options} error={error} isDisabled={disabled} data-testid="field-article-booking-minutes" />
            <div>
              <PeoplePicker label="Wer bietet das an?" values={userIds} options={people.map((p) => ({ value: p.id, label: p.name }))} onChange={(bookingUserIds) => onChange({ bookingUserIds })} disabled={disabled} error={userError} testId="article-booking-people" />
              {variants.length > 1 ? <p className="text-xs text-[var(--muted)] mt-1">Gilt für alle Varianten. Abweichungen wählst du direkt bei der Variante.</p> : null}
              {extra.length ? (
                <p className="text-xs text-[var(--muted)] mt-1" data-testid="article-booking-surcharge">
                  Der Artikelpreis gilt ohne {settings('Zuschlag')}. Dazu kommen bei {extra.map((p) => `${p.name} ${p.surcharge!.kind === 'percent' ? '' : `${currency} `}${surchargeText(p.surcharge)}`).join(', ')}.
                </p>
              ) : null}
            </div>
            <div>
              <Checkbox label="Online-Meeting (Meet)" checked={meet} onChange={(v) => onChange({ bookingMeet: v })} isDisabled={disabled} data-testid="field-article-booking-meet" />
              {meet ? <p className="text-xs text-[var(--muted)] mt-1">Den Meet-Link bekommt der Kunde mit der Terminbestätigung.</p> : null}
            </div>
            <div className="space-y-2">
              <Checkbox label="Auch ohne Kauf buchbar" checked={open} onChange={(v) => onChange({ bookingOpen: v })} isDisabled={disabled} data-testid="field-article-booking-open" />
              {open ? url ? <CopyField value={url} label="Buchungslink kopieren" testId="article-booking-url" /> : <p className="text-xs text-[var(--muted)]">Der Link für Website und E-Mail-Signatur erscheint nach dem Speichern. Der Artikel braucht dafür eine Nummer.</p> : null}
            </div>
            {idle.length ? (
              <p className="text-sm text-[var(--warning)]" data-testid="article-booking-hint">
                {idle.map((p) => p.name).join(' und ')} {idle.length > 1 ? 'haben' : 'hat'} noch keine {settings('buchbaren Zeiten')} festgelegt. Kunden sehen dort keine freie Zeit.
              </p>
            ) : null}
          </>
        ) : null}
      </div>
    </SectionCard>
  );
}
