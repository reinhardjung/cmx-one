import { cleanLight, type FieldError } from '@cmx/contracts';
import { isIP } from 'node:net';
import type { Col } from './types';

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;
/** Obergrenze für Textfelder (Missbrauchsschutz; Inhalte wie Snippets/Notizen bleiben grosszügig). */
export const MAX_TEXT = 100_000;

const validDate = (s: string) => {
  if (!DATE_RE.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
};

/**
 * Eingabewert → Datenbankwert mit strikter Typprüfung. Fehler werden gesammelt (Feldpfad wie in der UI).
 */
export function toDb(col: Col, v: unknown, path: string, errs: FieldError[]): unknown {
  const fail = (message: string) => {
    errs.push({ field: path, message });
    return null;
  };
  if (v === undefined) v = null;
  switch (col.t) {
    case 'text':
    case 'textnull': {
      if (v === null) return col.t === 'text' ? '' : null;
      if (typeof v !== 'string') return fail('Text erwartet.');
      if (v.length > (col.max ?? MAX_TEXT)) return fail('Text ist zu lang.');
      if (col.oneOf && !col.oneOf.includes(v)) return fail('Ungültiger Wert.');
      if (col.t === 'textnull' && v.trim() === '') return null;
      return col.light ? cleanLight(v) : v;
    }
    case 'bool':
      if (typeof v !== 'boolean') return fail('Ja/Nein erwartet.');
      return v;
    case 'int':
    case 'num': {
      if (v === null || v === '') return col.nullable ? null : fail('Zahl erforderlich.');
      if (typeof v !== 'number' || !Number.isFinite(v)) return fail('Zahl erwartet.');
      if (col.t === 'int' && !Number.isInteger(v)) return fail('Ganzzahl erwartet.');
      return v;
    }
    case 'date':
      if (v === null || v === '') return col.nullable ? null : fail('Datum erforderlich.');
      if (typeof v !== 'string' || !validDate(v)) return fail('Ungültiges Datum.');
      return v;
    case 'time':
      if (v === null || v === '') return null;
      if (typeof v !== 'string' || !TIME_RE.test(v)) return fail('Ungültige Uhrzeit.');
      return v;
    case 'uuid':
      if (v === null || v === '') return col.nullable ? null : fail('Auswahl erforderlich.');
      if (typeof v !== 'string' || !UUID_RE.test(v)) return fail('Ungültiger Verweis.');
      return v.toLowerCase();
    case 'inet':
      if (v === null || v === '') return null;
      if (typeof v !== 'string' || !isIP(v.trim())) return fail('Ungültige IP-Adresse.');
      return v.trim();
    case 'bytes':
      return fail('Feld ist nicht beschreibbar.');
  }
}

/** Datenbankwert → Vertragswert */
export function fromDb(col: Col, v: unknown): unknown {
  switch (col.t) {
    case 'textnull':
    case 'inet':
    case 'time':
      return v == null ? '' : String(v);
    case 'text':
      return v == null ? '' : String(v).trimEnd(); // char(n) liefert ggf. Leerzeichen
    case 'uuid':
    case 'date':
      return v ?? null;
    case 'int':
    case 'num':
      return v == null ? null : Number(v);
    case 'bool':
      return Boolean(v);
    case 'bytes':
      return v ?? null;
  }
}

export const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
