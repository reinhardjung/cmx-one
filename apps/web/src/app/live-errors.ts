import { ApiError, isApiError } from '@cmx/contracts';
import { useMemo, useRef } from 'react';

/**
 * Rote Meldungen verschwinden, sobald das Feld ausgefüllt oder geändert ist (Regel 172, 29.12.2026).
 * Verglichen wird der Stand, für den die Meldung galt, mit dem jetzigen: Das Feld steht im Fehler als Pfad
 * („title“, „variants.0.title“). Zeilen mit eigener ID werden wiedergefunden, auch wenn sie inzwischen woanders stehen.
 * Meldungen ohne passendes Feld bleiben, bis wieder gespeichert wird.
 */
export function remainingErrors(errors: Record<string, string>, before: unknown, now: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [field, message] of Object.entries(errors)) {
    const at = locate(field, before, now);
    if (at) out[at] = message;
  }
  return out;
}

type Bag = Record<string, unknown>;
const isBag = (v: unknown): v is Bag => typeof v === 'object' && v !== null;

/** Heutiger Pfad des Feldes; null, wenn sich sein Wert geändert hat oder seine Zeile weg ist */
function locate(field: string, before: unknown, now: unknown): string | null {
  const path: string[] = [];
  let a = before;
  let b = now;
  for (const key of field.split('.')) {
    if (!isBag(a) || !(key in a)) return field;
    let to = key;
    const old = a[key];
    if (Array.isArray(a) && Array.isArray(b) && isBag(old) && typeof old.id === 'string') {
      const i = b.findIndex((x) => isBag(x) && x.id === old.id);
      if (i < 0) return null;
      to = String(i);
    }
    a = old;
    b = isBag(b) ? (b as Bag)[to] : undefined;
    path.push(to);
  }
  return JSON.stringify(a) === JSON.stringify(b) ? path.join('.') : null;
}

/** Feldfehler (oder die Fehlerantwort des Servers) ohne jene, deren Feld seit der Meldung geändert wurde */
export function useLiveErrors<E>(errors: E, values: unknown): E {
  const seen = useRef<{ errors: E; values: unknown }>({ errors, values });
  if (seen.current.errors !== errors) seen.current = { errors, values };
  const before = seen.current.values;
  // Eingaben sind einfache Werte, ein Vergleich als Text genügt und spart Neuberechnungen
  const key = JSON.stringify(values);
  return useMemo(() => {
    if (isApiError(errors)) {
      if (!errors.fieldErrors.length) return errors;
      const left = errors.fieldErrors.flatMap((f) => Object.keys(remainingErrors({ [f.field]: f.message }, before, values)).map((field) => ({ ...f, field })));
      if (left.length === errors.fieldErrors.length && left.every((f, i) => f.field === errors.fieldErrors[i]!.field)) return errors;
      return (left.length ? new ApiError(errors.code, errors.message, left) : null) as E;
    }
    if (errors instanceof Error || !isBag(errors)) return errors;
    return remainingErrors(errors as Record<string, string>, before, values) as E;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [errors, before, key]);
}
