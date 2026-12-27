import { parseServicePeriod, servicePeriodText, stepServicePeriod, wholeMonths, type ReceiptInput } from '@cmx/contracts';
import { TextField, todayIso } from '@cmx/core';
import { useEffect, useRef, useState } from 'react';

type Value = Pick<ReceiptInput, 'servicePeriod' | 'serviceFrom' | 'serviceTo'>;

const LINK = 'px-1 text-xs font-medium text-[var(--foreground)] hover:text-[var(--accent)]';

/**
 * Leistungszeitraum, immer als „Dezember 2026“ (Regel 138). Das Monatsfeld des Browsers zeigt je nach Browser und
 * Sprache „2026-12“, darum Text; geändert wird der Wert nur durch eine Eingabe, nie durch blosses Verlassen.
 */
export function ServicePeriodField({ value, onChange, error, disabled }: { value: Value; onChange: (v: Value) => void; error?: string | null; disabled?: boolean }) {
  const shown = servicePeriodText(value);
  /** laufende Eingabe; null = angezeigt wird der Wert */
  const [draft, setDraft] = useState<string | null>(null);
  const [left, setLeft] = useState(false);
  const emitted = useRef(shown);
  // Wert von aussen (Laden, Zurücksetzen) ersetzt eine angefangene Eingabe
  useEffect(() => {
    if (shown !== emitted.current) setDraft(null);
    emitted.current = shown;
  }, [shown]);

  const emit = (v: Value) => {
    const text = servicePeriodText(v);
    if (text === shown) return;
    emitted.current = text;
    onChange(v);
  };
  const pick = (v: Value) => {
    setDraft(null);
    emit(v);
  };
  const invalid = draft !== null && left && !parseServicePeriod(draft, todayIso());

  return (
    <TextField
      label="Leistungszeitraum"
      onLabelClick={disabled ? undefined : () => pick(wholeMonths(todayIso()))}
      labelTitle={disabled ? undefined : 'Aktuellen Monat eintragen'}
      labelAction={
        disabled ? undefined : (
          <span className="flex shrink-0 items-baseline whitespace-nowrap" role="group" aria-label="Leistungszeitraum Schnellwahl">
            <button type="button" className={LINK} title="Letzter Monat" onClick={() => pick(stepServicePeriod(value, -1, todayIso()))}>
              letzter
            </button>
            <span aria-hidden className="text-xs text-[var(--muted)]">/</span>
            <button type="button" className={LINK} onClick={() => pick(stepServicePeriod(value, 1, todayIso()))}>
              nächster Monat
            </button>
          </span>
        )
      }
      value={draft ?? shown}
      placeholder="Monat JJJJ"
      autoComplete="off"
      onChange={(t) => {
        setDraft(t);
        setLeft(false);
        const v = parseServicePeriod(t, todayIso());
        if (v) emit(v);
      }}
      onBlur={() => {
        if (draft === null) return;
        if (parseServicePeriod(draft, todayIso())) setDraft(null);
        else setLeft(true);
      }}
      error={error ?? (invalid ? 'Bitte Monat und Jahr angeben, z. B. „Dezember 2026“ oder „Oktober bis Dezember 2026“' : undefined)}
      disabled={disabled}
      data-testid="field-service-period"
    />
  );
}
