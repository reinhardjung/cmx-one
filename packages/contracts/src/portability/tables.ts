/**
 * Datensätze ↔ verknüpfte CSV-Tabellen (G37), verlustfrei:
 *  - Haupttabelle `<ressource>.csv`, je Datensatz eine Zeile, Schlüssel `id`.
 *  - Listen von Unterobjekten (Adressen, Ansprechpartner, Positionen …) als eigene Tabelle
 *    `<ressource>.<feld>.csv` mit `_parent` (Schlüssel der Elternzeile) und `_index` (Reihenfolge);
 *    beliebig verschachtelt (`<ressource>.persons.channels.csv`). In der Elternzeile steht `<feld>:rows`.
 *  - Spaltentyp im Kopf: `feld` Text, `feld:number`, `feld:boolean`, `feld:json`; Endung `?` = leer bedeutet null.
 * CSV: Semikolon, UTF-8 mit BOM, RFC-4180-Anführungszeichen. Werte werden für die verlustfreie
 * Wiederherstellung nicht verändert (keine Formel-Präfixe wie beim reinen CSV-Export).
 */

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
type Obj = { [k: string]: Json };
export type Table = { name: string; header: string[]; rows: string[][] };

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const isObjArray = (v: unknown): v is Obj[] => Array.isArray(v) && v.length > 0 && v.every(isObj);

/* ----------------------------------------------------------------------------------- CSV */

export function toCsv(header: string[], rows: string[][]): string {
  const esc = (s: string) => (/[";\n\r]/.test(s) || /^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  return `﻿${[header, ...rows].map((r) => r.map(esc).join(';')).join('\r\n')}\r\n`;
}

/** Trennzeichen aus der Kopfzeile erkennen (Semikolon, Tabulator, sonst Komma). */
export function detectCsvSeparator(text: string): ';' | '\t' | ',' {
  const first = text.replace(/^\uFEFF/, '').split(/\r?\n/, 1)[0] ?? '';
  return first.includes(';') ? ';' : first.includes('\t') ? '\t' : ',';
}

export function parseCsv(text: string, separator?: string): string[][] {
  const s = text.replace(/^\uFEFF/, '');
  const sep = separator ?? detectCsvSeparator(s);
  const out: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let q = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (q) {
      if (c === '"') {
        if (s[i + 1] === '"') {
          cell += '"';
          i++;
        } else q = false;
      } else cell += c;
    } else if (c === '"') q = true;
    else if (c === sep) {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(cell);
      out.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    out.push(row);
  }
  return out.filter((r) => !(r.length === 1 && r[0] === ''));
}

/* --------------------------------------------------------------------- Datensätze → Tabellen */

type ColType = 'string' | 'number' | 'boolean' | 'json';

function columnType(values: Json[]): { type: ColType; nullable: boolean } {
  const present = values.filter((v) => v !== null && v !== undefined);
  const nullable = present.length !== values.length;
  if (present.every((v) => typeof v === 'number')) return { type: 'number', nullable };
  if (present.every((v) => typeof v === 'boolean')) return { type: 'boolean', nullable };
  if (present.every((v) => typeof v === 'string')) return nullable && present.some((v) => v === '') ? { type: 'json', nullable: false } : { type: 'string', nullable };
  return { type: 'json', nullable: false };
}

function encodeCell(v: Json, t: ColType): string {
  if (v === null || v === undefined) return t === 'json' ? 'null' : '';
  if (t === 'json') return JSON.stringify(v);
  return String(v);
}

/** Zerlegt Objekte rekursiv in Tabellen. `keyOf` liefert den Zeilenschlüssel (Haupttabelle: id). */
export function recordsToTables(resource: string, records: Obj[], omit: string[] = []): Table[] {
  const tables: Table[] = [];
  const walk = (name: string, items: { key: string; parent: string | null; index: number; obj: Obj }[]) => {
    const keys: string[] = [];
    for (const it of items) for (const k of Object.keys(it.obj)) if (!keys.includes(k) && !omit.includes(k)) keys.push(k);
    const childKeys = keys.filter((k) => items.some((it) => isObjArray(it.obj[k])) && items.every((it) => it.obj[k] == null || Array.isArray(it.obj[k]) && (it.obj[k] as Json[]).every(isObj)));
    const plainKeys = keys.filter((k) => !childKeys.includes(k));
    const types = plainKeys.map((k) => columnType(items.map((it) => (k in it.obj ? it.obj[k]! : null))));
    const header = [
      ...(items[0]?.parent !== null && items.length ? ['_parent', '_index'] : []),
      ...plainKeys.map((k, i) => `${k}${types[i]!.type === 'string' ? '' : `:${types[i]!.type}`}${types[i]!.nullable ? '?' : ''}`),
      ...childKeys.map((k) => `${k}:rows?`),
    ];
    const rows = items.map((it) => [
      ...(it.parent !== null ? [it.parent, String(it.index)] : []),
      ...plainKeys.map((k, i) => encodeCell(k in it.obj ? it.obj[k]! : null, types[i]!.type)),
      ...childKeys.map((k) => (it.obj[k] == null ? '' : String((it.obj[k] as Json[]).length))),
    ]);
    tables.push({ name, header, rows });
    for (const k of childKeys) {
      const children = items.flatMap((it) => ((it.obj[k] as Obj[] | null) ?? []).map((o, index) => ({ key: `${it.key}/${k}/${index}`, parent: it.key, index, obj: o })));
      if (children.length) walk(`${name}.${k}`, children);
    }
  };
  walk(resource, records.map((r) => ({ key: String(r.id), parent: null, index: 0, obj: r })));
  // Haupttabelle zuerst; Kindtabellen der Haupttabelle vor tieferen
  return tables;
}

/* --------------------------------------------------------------------- Tabellen → Datensätze */

function decodeCell(raw: string, t: ColType, nullable: boolean): Json {
  if (t === 'json') return raw === '' ? null : (JSON.parse(raw) as Json);
  if (raw === '' && nullable) return null;
  if (t === 'number') {
    const n = Number(raw);
    if (raw.trim() === '' || Number.isNaN(n)) throw new Error(`„${raw}“ ist keine Zahl.`);
    return n;
  }
  if (t === 'boolean') {
    if (raw !== 'true' && raw !== 'false') throw new Error(`„${raw}“ ist kein Ja/Nein-Wert (true/false).`);
    return raw === 'true';
  }
  return raw;
}

/** Baut die Datensätze aus den Tabellen wieder auf. `csv` liefert den Inhalt einer Tabelle oder null. */
export function tablesToRecords(resource: string, csv: (name: string) => string | null): Obj[] {
  const build = (name: string, parentKeyed: boolean): Map<string, { key: string; obj: Obj; index: number }[]> & { rootList?: Obj[] } => {
    const text = csv(name);
    const grouped = new Map<string, { key: string; obj: Obj; index: number }[]>();
    if (text === null) return grouped;
    const [head, ...rows] = parseCsv(text);
    if (!head) return grouped;
    const cols = head.map((h) => {
      const m = /^(.*?)(?::(number|boolean|json|rows))?(\?)?$/.exec(h)!;
      return { key: m[1]!, type: (m[2] ?? 'string') as ColType | 'rows', nullable: !!m[3] };
    });
    const childCols = cols.filter((c) => c.type === 'rows');
    const childData = new Map(childCols.map((c) => [c.key, build(`${name}.${c.key}`, true)]));
    rows.forEach((r, ri) => {
      if (r.length !== cols.length) throw new Error(`${name}.csv, Zeile ${ri + 2}: ${r.length} statt ${cols.length} Spalten.`);
      const obj: Obj = {};
      let parent = '';
      let index = ri;
      cols.forEach((c, ci) => {
        const raw = r[ci]!;
        if (c.key === '_parent' && parentKeyed) parent = raw;
        else if (c.key === '_index' && parentKeyed) index = Number(raw);
        else if (c.type !== 'rows') {
          try {
            obj[c.key] = decodeCell(raw, c.type, c.nullable);
          } catch (e) {
            throw new Error(`${name}.csv, Zeile ${ri + 2}, Spalte „${c.key}“: ${(e as Error).message}`);
          }
        }
      });
      const key = parentKeyed ? `${parent}/${name.split('.').pop()}/${index}` : String(obj.id);
      for (const c of childCols) {
        const raw = r[cols.indexOf(c)]!;
        if (raw === '') obj[c.key] = null;
        else obj[c.key] = (childData.get(c.key)!.get(key) ?? []).sort((a, b) => a.index - b.index).map((x) => x.obj);
      }
      const list = grouped.get(parent) ?? [];
      list.push({ key, obj, index });
      grouped.set(parent, list);
    });
    return grouped;
  };
  return (build(resource, false).get('') ?? []).map((x) => x.obj);
}
