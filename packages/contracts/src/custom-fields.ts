import type { CustomFieldDefinition, CustomFieldType, CustomFieldValue } from './domain';
import type { Permission } from './identity';

/** Altversion: Feldtypen der Zusatzfelder inkl. Ganzzahl und geschütztem Wert. */
export const CUSTOM_FIELD_TYPE_LABEL: Record<CustomFieldType, string> = {
  text: 'Text',
  number: 'Zahl',
  integer: 'Ganzzahl',
  date: 'Datum',
  checkbox: 'Ja/Nein',
  secret: 'Geschützter Wert',
};

/** Wer geschützte Werte sehen und ändern darf: Verwaltung vertraulicher Daten (Administration). */
export const SECRET_FIELD_PERMISSION: Permission = 'credentials.manage';

/** Prüft einen Zusatzfeldwert; leerer Wert ist immer zulässig. Liefert eine Fehlermeldung oder null. */
export function customValueIssue(type: CustomFieldType, value: string): string | null {
  const v = value.trim();
  if (!v) return null;
  if (type === 'number') return Number.isFinite(Number(v)) ? null : 'Zahl erwartet.';
  if (type === 'integer') return /^-?\d+$/.test(v) && Number.isSafeInteger(Number(v)) ? null : 'Ganzzahl erwartet.';
  if (type === 'date') return /^\d{4}-\d{2}-\d{2}$/.test(v) ? null : 'Ungültiges Datum.';
  if (type === 'checkbox') return v === 'true' || v === 'false' ? null : 'Ja oder Nein erwartet.';
  return v.length > 10_000 ? 'Wert ist zu lang.' : null;
}

/** Geschützte Werte für Benutzer ohne Berechtigung ausblenden (nur „vorhanden“, kein Inhalt). */
export function redactSecretValues(values: CustomFieldValue[], defs: Pick<CustomFieldDefinition, 'id' | 'type'>[]): CustomFieldValue[] {
  const secret = new Set(defs.filter((d) => d.type === 'secret').map((d) => d.id));
  return values.map((v) => (secret.has(v.fieldId) ? { fieldId: v.fieldId, value: '', redacted: true } : v));
}

/**
 * Beim Speichern: ausgeblendete (redacted) geschützte Werte unverändert übernehmen. Ein Benutzer ohne Berechtigung
 * kann geschützte Werte weder lesen noch ändern; ein Versuch liefert die Felder, die abgewiesen werden müssen.
 */
export function mergeSecretValues(
  input: CustomFieldValue[],
  previous: CustomFieldValue[],
  defs: Pick<CustomFieldDefinition, 'id' | 'type'>[],
  mayWrite: boolean,
): { values: CustomFieldValue[]; denied: string[] } {
  const secret = new Set(defs.filter((d) => d.type === 'secret').map((d) => d.id));
  const denied: string[] = [];
  const out: CustomFieldValue[] = [];
  for (const v of input) {
    if (!secret.has(v.fieldId)) {
      out.push({ fieldId: v.fieldId, value: v.value });
      continue;
    }
    const prev = previous.find((p) => p.fieldId === v.fieldId);
    if (v.redacted || !mayWrite) {
      if (!v.redacted && !mayWrite && v.value !== (prev?.value ?? '')) denied.push(v.fieldId);
      if (prev) out.push({ fieldId: v.fieldId, value: prev.value });
    } else out.push({ fieldId: v.fieldId, value: v.value });
  }
  // geschützte Werte, die der Client gar nicht mitgeschickt hat, bleiben ebenfalls erhalten (ohne Recht)
  if (!mayWrite) for (const p of previous) if (secret.has(p.fieldId) && !out.some((o) => o.fieldId === p.fieldId)) out.push({ fieldId: p.fieldId, value: p.value });
  return { values: out, denied };
}
