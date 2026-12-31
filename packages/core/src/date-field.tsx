import { Calendar, I18nProvider, Popover } from '@heroui/react';
import { parseDate, type CalendarDate } from '@internationalized/date';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { formatDatePattern, todayIso, useFormat, type DateFormatPattern } from './format';
import { notify } from './feedback';
import { CalendarDays } from './icons';
import { cx } from './util';

/**
 * Datumsfeld (G02): Anzeige und Eingabe im System-/Benutzerformat aus den Einstellungen
 * (statt nativer Browser-Eingabe, deren Format von Browser und Betriebssystem abhängt).
 * Wert immer ISO `YYYY-MM-DD` oder '' (leer).
 */

const pad = (n: number) => String(n).padStart(2, '0');

function validIso(y: number, m: number, d: number): string | null {
  if (y < 1000 || y > 9999 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}

const expandYear = (y: string, today: string): number => {
  if (y.length === 4) return Number(y);
  const century = Math.floor(Number(today.slice(0, 4)) / 100) * 100;
  return century + Number(y);
};

/**
 * Freie Eingabe → ISO. Akzeptiert u. a. 26.11.2026, 26.11.26, 26.11. (laufendes Jahr), 26.11,
 * 26-11-2026, 2026-11-26, 26112026, 261126, sowie „heute“. Leer → ''. Ungültig → null.
 * Schrägstrich-Daten (11/02/2026) werden abgewiesen, weil die Reihenfolge mehrdeutig ist.
 */
export function parseDateInput(text: string, today: string = todayIso()): string | null | '' {
  const t = text.trim().toLowerCase();
  if (!t) return '';
  if (t === 'heute' || t === 'h') return today;
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t);
  if (m) return validIso(Number(m[1]), Number(m[2]), Number(m[3]));
  m = /^(\d{1,2})[.-](\d{1,2})(?:[.-](\d{2}|\d{4})?)?$/.exec(t); // kein „/“: mehrdeutig (US-Reihenfolge)
  if (m) return validIso(m[3] ? expandYear(m[3], today) : Number(today.slice(0, 4)), Number(m[2]), Number(m[1]));
  m = /^(\d{2})(\d{2})(\d{2}|\d{4})$/.exec(t);
  if (m) return validIso(expandYear(m[3]!, today), Number(m[2]), Number(m[1]));
  return null;
}

const RESET_DATES = 'cmx:reset-dates';

/**
 * Vor jedem Speichern (Regel 178): Steht in einem Datumsfeld etwas, das kein Datum ist, wird nicht gespeichert.
 * Sonst bliebe still das alte Datum stehen. Springt zum ersten solchen Feld und nennt es in der Meldung.
 */
export function stopOnInvalidDate(root: ParentNode = document): boolean {
  const bad = [...root.querySelectorAll<HTMLInputElement>('input[data-invalid-date]')];
  if (!bad.length) return false;
  notify.error('Speichern fehlgeschlagen', `Bitte prüfen: ${[...new Set(bad.map((f) => f.dataset.invalidDate || 'Datum'))].join(', ')}.`);
  bad[0]!.scrollIntoView({ block: 'center', behavior: 'smooth' });
  bad[0]!.focus({ preventScroll: true });
  return true;
}

/** „Abbrechen“: Felder mit ungültiger Eingabe zeigen wieder ihr Datum */
export const resetInvalidDates = () => window.dispatchEvent(new Event(RESET_DATES));

const display = (iso: string, pattern: DateFormatPattern) => (iso ? formatDatePattern(iso, pattern) : '');
const placeholderOf = (p: DateFormatPattern) => (p === 'yyyy-MM-dd' ? 'JJJJ-MM-TT' : p === 'dd.MM.yy' ? 'TT.MM.JJ' : 'TT.MM.JJJJ');

export interface DateFieldProps {
  /** Escape leert das Feld (Filter im Tabellenkopf, 16.12.2026) */
  clearOnEscape?: boolean;
  label?: ReactNode;
  value: string;
  onChange: (iso: string) => void;
  error?: string | null;
  hint?: ReactNode;
  required?: boolean;
  disabled?: boolean;
  labelAction?: ReactNode;
  className?: string;
  /** Kompakt für Filterzeilen (Höhe 36 px, ohne Beschriftung) */
  compact?: boolean;
  /**
   * Fälligkeit (15.12.2026): Klick ins leere Feld setzt das heutige Datum; rechts über dem Feld Schnellwahl
   * „Morgen · 14 Tage · Monat“.
   */
  due?: boolean;
  'aria-label'?: string;
  'data-testid'?: string;
}

export function DateField({ clearOnEscape, label, value, onChange, error, hint, required, disabled, labelAction, className, compact, due, ...rest }: DateFieldProps) {
  const { datePattern } = useFormat();
  const id = useId();
  const inputId = `d${id}`;
  const [text, setText] = useState(display(value, datePattern));
  const [invalid, setInvalid] = useState(false);
  const [open, setOpen] = useState(false);

  // Zuletzt selbst gemeldeter Wert: dessen Rückkehr über `value` darf die laufende Eingabe nicht umformatieren
  const emitted = useRef<string | null>(null);

  // Externe Wertänderung (Schnellwahl „heute“, Kalender, Laden, Zurücksetzen) übernehmen
  useEffect(() => {
    if (value === emitted.current) return;
    emitted.current = null;
    setText(display(value, datePattern));
    setInvalid(false);
  }, [value, datePattern]);

  const broken = !compact && !disabled && parseDateInput(text) === null;
  useEffect(() => {
    if (!broken) return;
    const h = () => {
      setText(display(value, datePattern));
      setInvalid(false);
    };
    window.addEventListener(RESET_DATES, h);
    return () => window.removeEventListener(RESET_DATES, h);
  }, [broken, value, datePattern]);

  // Gültige Eingaben sofort melden (nicht erst beim Verlassen): sonst überschreibt eine verspätete
  // Meldung beim Blur Änderungen, die im selben Moment an anderen Feldern gemacht werden.
  const emit = (r: string) => {
    if (r === value) return;
    emitted.current = r;
    onChange(r);
  };

  const commit = () => {
    const r = parseDateInput(text);
    if (r === null) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    setText(display(r, datePattern));
    emit(r);
  };

  const isoOf = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const pick = (f: (d: Date) => void) => {
    // heute in der Zeitzone der Installation
    const d = new Date(`${todayIso()}T12:00:00`);
    f(d);
    const r = isoOf(d);
    setText(display(r, datePattern));
    setInvalid(false);
    emit(r);
  };
  const dueAction =
    due && !disabled && !labelAction ? (
      <span className="flex min-w-0 gap-1.5 whitespace-nowrap text-xs font-normal" role="group" aria-label="Fälligkeit Schnellwahl">
        {(
          [
            ['Morgen', (d: Date) => d.setDate(d.getDate() + 1)],
            ['14 Tage', (d: Date) => d.setDate(d.getDate() + 14)],
            ['Monat', (d: Date) => d.setMonth(d.getMonth() + 1)],
          ] as const
        ).map(([t, f]) => (
          <button key={t} type="button" className="text-[var(--accent)] hover:underline" onClick={() => pick(f)}>
            {t}
          </button>
        ))}
      </span>
    ) : null;
  const shownError = error ?? (invalid ? `Ungültiges Datum – Format ${placeholderOf(datePattern)}` : null);
  const errId = shownError ? `${inputId}-err` : undefined;
  const hintId = hint ? `${inputId}-hint` : undefined;
  let calValue: CalendarDate | null = null;
  try {
    calValue = value ? parseDate(value) : null;
  } catch {
    calValue = null;
  }

  return (
    <div className={cx('min-w-0', className)}>
      {label !== undefined ? (
        <div className="flex items-baseline justify-between gap-2">
          {/* Klick auf das Label trägt das heutige Datum ein (17.12.2026, Regel 66) – Labels sind kein Tab-Stopp */}
          <label
            id={`${inputId}-label`}
            htmlFor={inputId}
            className={cx('cmx-label flex shrink-0', !disabled && 'cursor-pointer hover:text-[var(--accent)]')}
            title={disabled ? undefined : 'Heute eintragen'}
            onClick={disabled ? undefined : () => pick(() => undefined)}
            data-testid={rest['data-testid'] ? `${rest['data-testid']}-today` : undefined}
          >
            <span className="whitespace-nowrap">{label}</span>
            {required ? <span aria-hidden className="ms-0.5 shrink-0 text-[var(--danger)]">*</span> : null}
          </label>
          {labelAction ?? dueAction}
        </div>
      ) : null}
      <div className="relative">
        <input
          id={inputId}
          type="text"
          inputMode="numeric"
          autoComplete="off"
          className={cx('cmx-field pr-10', compact && 'h-9 min-h-9')}
          value={text}
          placeholder={placeholderOf(datePattern)}
          disabled={disabled}
          required={required}
          data-invalid-date={broken ? (typeof label === 'string' ? label : (rest['aria-label'] ?? 'Datum')) : undefined}
          aria-invalid={!!shownError || undefined}
          aria-describedby={[errId, hintId].filter(Boolean).join(' ') || undefined}
          aria-label={rest['aria-label']}
          data-testid={rest['data-testid']}
          onChange={(e) => {
            setText(e.target.value);
            if (invalid) setInvalid(false);
            const r = parseDateInput(e.target.value);
            if (r !== null) emit(r);
          }}
          onClick={() => {
            if (due && !text && !disabled) pick(() => undefined);
          }}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              commit();
            } else if (e.key === 'Escape' && clearOnEscape && (text !== '' || value !== '')) {
              e.preventDefault();
              e.stopPropagation();
              setText('');
              setInvalid(false);
              emit('');
            }
          }}
        />
        {disabled ? (
          <span className="absolute right-1 top-1/2 -translate-y-1/2 size-8 grid place-items-center text-[var(--muted)] opacity-50" aria-hidden>
            <CalendarDays size={16} />
          </span>
        ) : (
        <Popover isOpen={open} onOpenChange={setOpen}>
          {/* Der Trigger ist selbst das Bedienelement (role=button) – kein verschachtelter Knopf */}
          <Popover.Trigger
            tabIndex={0}
            aria-label="Kalender öffnen"
            aria-describedby={label !== undefined ? `${inputId}-label` : undefined}
            className="absolute right-1 top-1/2 -translate-y-1/2 size-8 grid place-items-center rounded-lg text-[var(--muted)] hover:text-[var(--foreground)] cursor-pointer focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
            data-testid={rest['data-testid'] ? `${rest['data-testid']}-calendar` : undefined}
          >
            <CalendarDays size={16} aria-hidden />
          </Popover.Trigger>
          <Popover.Content placement="bottom end">
            <Popover.Dialog aria-label="Datum wählen" className="p-2">
              <I18nProvider locale="de-CH">
                <Calendar
                  aria-label={typeof label === 'string' ? label : 'Datum'}
                  value={calValue}
                  onChange={(d) => {
                    emitted.current = null; // Kalenderwahl: Text neu formatieren
                    onChange(d.toString());
                    setOpen(false);
                  }}
                >
                  <Calendar.Header>
                    <Calendar.NavButton slot="previous" />
                    <Calendar.Heading />
                    <Calendar.NavButton slot="next" />
                  </Calendar.Header>
                  <Calendar.Grid>
                    <Calendar.GridHeader>{(day) => <Calendar.HeaderCell>{day}</Calendar.HeaderCell>}</Calendar.GridHeader>
                    <Calendar.GridBody>{(date) => <Calendar.Cell date={date} />}</Calendar.GridBody>
                  </Calendar.Grid>
                </Calendar>
              </I18nProvider>
            </Popover.Dialog>
          </Popover.Content>
        </Popover>
        )}
      </div>
      {hint ? (
        <p id={hintId} className="mt-1 text-xs text-[var(--muted)]">
          {hint}
        </p>
      ) : null}
      {shownError ? (
        <p id={errId} role="alert" className="mt-1 text-xs text-[var(--danger)]">
          {shownError}
        </p>
      ) : null}
    </div>
  );
}
