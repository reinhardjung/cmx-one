import { CANTON_REGION, foldSearchText, inSwitzerland, lv95ToWgs84, parseZipLabel } from '@cmx/contracts';
import { createHash } from 'node:crypto';
import { Readable, Transform, type TransformCallback } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';
import { crc32, createInflateRaw } from 'node:zlib';
import type { Db } from '../db/pool';

/**
 * Import des amtlichen Gebäudeadressverzeichnisses der Schweiz (swisstopo, CSV in einem ZIP).
 * – Wird beim Herunterladen gestreamt entpackt und gelesen (keine Zwischendatei, keine Zusatzbibliothek).
 * – Übernommen werden nur reale, offizielle Adressen mit Strasse, Hausnummer, PLZ/Ort, Kanton und Koordinaten.
 * – Geschrieben wird in eine Zwischentabelle; erst nach vollständiger Prüfung (Prüfsumme, Mindestanzahl) wird sie in einer
 *   kurzen Transaktion gegen die bisherige getauscht. Bis dahin (und bei jedem Fehler) bleibt der bisherige Stand in Gebrauch.
 * Indizes der Zwischentabelle entsprechen 0040_geo.sql – bei späteren Schemaänderungen hier mitziehen.
 */
export const DEFAULT_ADDRESS_SOURCE =
  'https://data.geo.admin.ch/ch.swisstopo.amtliches-gebaeudeadressverzeichnis/amtliches-gebaeudeadressverzeichnis_ch/amtliches-gebaeudeadressverzeichnis_ch_2056.csv.zip';
const MAX_COMPRESSED = 512 * 1024 * 1024;
const MAX_UNCOMPRESSED = 2 * 1024 * 1024 * 1024;
const MAX_LINE = 64 * 1024;
const BATCH = 5000;
const REQUIRED = ['ADR_EGAID', 'STN_LABEL', 'ADR_NUMBER', 'ZIP_LABEL', 'COM_CANTON', 'ADR_STATUS', 'ADR_OFFICIAL', 'ADR_EASTING', 'ADR_NORTHING'] as const;

export interface ImportOptions {
  url: string;
  fetch?: typeof fetch;
  /** Mindestanzahl Adressen, sonst wird der Import verworfen (Schutz vor abgeschnittenen Dateien) */
  minRows: number;
  timeoutMs?: number;
  onProgress?: (rows: number) => void | Promise<void>;
}

export interface ImportResult {
  rows: number;
  skipped: number;
  sha256: string;
  sourceModified: string | null;
}

/** Lokalen ZIP-Kopf lesen, genau ein deflate-komprimiertes CSV-Mitglied mit bekannter Grösse; gibt nur die komprimierten Daten weiter */
class ZipMember extends Transform {
  private head = Buffer.alloc(0);
  private remaining = -1;
  total = 0;
  readonly hash = createHash('sha256');
  crc = 0;
  size = 0;
  constructor() {
    super();
  }
  override _transform(chunk: Buffer, _enc: BufferEncoding, cb: TransformCallback): void {
    this.total += chunk.length;
    this.hash.update(chunk);
    if (this.total > MAX_COMPRESSED) return cb(new Error('Die Adressdatei ist grösser als erwartet.'));
    if (this.remaining < 0) {
      this.head = Buffer.concat([this.head, chunk]);
      if (this.head.length >= 4 && this.head.readUInt32LE(0) !== 0x04034b50) return cb(new Error('Die Adressdatei ist kein ZIP-Archiv.'));
      if (this.head.length < 30) return cb();
      const flags = this.head.readUInt16LE(6);
      const method = this.head.readUInt16LE(8);
      const nameLen = this.head.readUInt16LE(26);
      const extraLen = this.head.readUInt16LE(28);
      if (this.head.length < 30 + nameLen + extraLen) return cb();
      const name = this.head.subarray(30, 30 + nameLen).toString('utf8');
      this.crc = this.head.readUInt32LE(14);
      const csize = this.head.readUInt32LE(18);
      this.size = this.head.readUInt32LE(22);
      if (flags & 0x0009 || method !== 8 || !/^[\w.-]+\.csv$/i.test(name) || csize === 0xffffffff || csize === 0 || this.size > MAX_UNCOMPRESSED)
        return cb(new Error('Unerwartetes Format der Adressdatei (ZIP).'));
      this.remaining = csize;
      chunk = this.head.subarray(30 + nameLen + extraLen);
      this.head = Buffer.alloc(0);
    }
    if (this.remaining > 0 && chunk.length) {
      const part = chunk.subarray(0, this.remaining);
      this.remaining -= part.length;
      this.push(part);
    }
    cb();
  }
  override _flush(cb: TransformCallback): void {
    cb(this.remaining === 0 ? null : new Error('Die Adressdatei ist unvollständig.'));
  }
}

/** Eine CSV-Zeile mit Semikolon; Anführungszeichen nach RFC 4180 */
export function splitCsvLine(line: string): string[] {
  if (!line.includes('"')) return line.split(';');
  const out: string[] = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (q) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i++;
        } else q = false;
      } else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === ';') {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  out.push(cur);
  return out;
}

export interface GeoRow {
  id: string;
  street: string;
  houseNumber: string;
  postalCode: string;
  city: string;
  canton: string;
  latitude: number;
  longitude: number;
}

/** Datensatz übernehmen? null = nicht übernehmen (nicht offiziell, ohne Hausnummer), 'invalid' = unerwartete Werte */
export function toGeoRow(f: Record<(typeof REQUIRED)[number], string>): GeoRow | null | 'invalid' {
  if (f.ADR_STATUS !== 'real' || f.ADR_OFFICIAL !== 'true') return null;
  const street = f.STN_LABEL.trim();
  const houseNumber = f.ADR_NUMBER.trim();
  if (!street || !houseNumber) return null; // benannte Orte ohne Eingang sind keine wählbaren Hausadressen
  const zip = parseZipLabel(f.ZIP_LABEL);
  const canton = f.COM_CANTON.trim();
  if (!zip || !CANTON_REGION[canton] || !/^[1-9]\d{0,17}$/.test(f.ADR_EGAID.trim())) return 'invalid';
  const e = Number(f.ADR_EASTING);
  const n = Number(f.ADR_NORTHING);
  if (!Number.isFinite(e) || !Number.isFinite(n)) return 'invalid';
  const p = lv95ToWgs84(e, n);
  if (!inSwitzerland(p)) return 'invalid';
  const r6 = (v: number) => Math.round(v * 1e6) / 1e6;
  return {
    id: f.ADR_EGAID.trim(),
    street: street.slice(0, 200),
    houseNumber: houseNumber.slice(0, 20),
    postalCode: zip.postalCode,
    city: zip.city.slice(0, 200),
    canton,
    latitude: r6(p.latitude),
    longitude: r6(p.longitude),
  };
}

const STAGE = 'geo_address_next';

export async function importAddressDirectory(db: Db, opts: ImportOptions): Promise<ImportResult> {
  const res = await (opts.fetch ?? fetch)(opts.url, {
    redirect: 'error',
    signal: AbortSignal.timeout(opts.timeoutMs ?? 45 * 60_000),
    headers: { 'user-agent': 'CMX-One' },
  });
  if (!res.ok || !res.body) throw new Error(`Die Adressdatei ist nicht abrufbar (HTTP ${res.status}).`);
  if (Number(res.headers.get('content-length') ?? 0) > MAX_COMPRESSED) throw new Error('Die Adressdatei ist grösser als erwartet.');
  const lm = res.headers.get('last-modified');
  const sourceModified = lm && !Number.isNaN(Date.parse(lm)) ? new Date(lm).toISOString() : null;

  await db.query(`DROP TABLE IF EXISTS ${STAGE}`);
  await db.query(`CREATE TABLE ${STAGE} (LIKE geo_address INCLUDING DEFAULTS INCLUDING CONSTRAINTS)`);
  try {
    const zip = new ZipMember();
    let rows = 0;
    let skipped = 0;
    let crc = 0;
    let size = 0;
    const batch: GeoRow[] = [];
    const flush = async () => {
      if (!batch.length) return;
      const col = <K extends keyof GeoRow>(k: K) => batch.map((r) => r[k]);
      await db.query(
        `INSERT INTO ${STAGE} (id, street, house_number, postal_code, city, canton, latitude, longitude, search)
         SELECT * FROM unnest($1::bigint[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::float8[], $8::float8[], $9::text[])`,
        [
          col('id'),
          col('street'),
          col('houseNumber'),
          col('postalCode'),
          col('city'),
          col('canton'),
          col('latitude'),
          col('longitude'),
          batch.map((r) => foldSearchText(`${r.street} ${r.houseNumber} ${r.postalCode} ${r.city}`)),
        ],
      );
      batch.length = 0;
      await opts.onProgress?.(rows);
    };
    // Fehler beim Lesen haben Vorrang vor dem dadurch ausgelösten Abbruch des Downloads
    let cause: unknown = null;
    await pipeline(Readable.fromWeb(res.body as unknown as WebReadableStream<Uint8Array>), zip, createInflateRaw(), async (src: AsyncIterable<Buffer>) => {
      try {
        const dec = new TextDecoder('utf-8');
        let rest = '';
        let idx: Record<string, number> | null = null;
        const handle = async (line: string) => {
          if (line.endsWith('\r')) line = line.slice(0, -1);
          if (!idx) {
            const head = splitCsvLine(line.replace(/^﻿/, '')).map((h) => h.trim());
            const missing = REQUIRED.filter((k) => !head.includes(k));
            if (missing.length) throw new Error(`Aufbau der Adressdatei hat sich geändert (fehlt: ${missing.join(', ')}).`);
            idx = Object.fromEntries(head.map((h, i) => [h, i]));
            return;
          }
          if (!line) return;
          const cells = splitCsvLine(line);
          const f = Object.fromEntries(REQUIRED.map((k) => [k, cells[idx![k]!] ?? ''])) as Record<(typeof REQUIRED)[number], string>;
          const r = toGeoRow(f);
          if (r === 'invalid') skipped++;
          else if (r) {
            rows++;
            batch.push(r);
            if (batch.length >= BATCH) await flush();
          }
        };
        for await (const chunk of src) {
          crc = crc32(chunk, crc);
          size += chunk.length;
          if (size > MAX_UNCOMPRESSED) throw new Error('Die Adressdatei ist grösser als erwartet.');
          rest += dec.decode(chunk, { stream: true });
          let nl: number;
          while ((nl = rest.indexOf('\n')) >= 0) {
            const line = rest.slice(0, nl);
            rest = rest.slice(nl + 1);
            await handle(line);
          }
          if (rest.length > MAX_LINE) throw new Error('Unerwartet lange Zeile in der Adressdatei.');
        }
        rest += dec.decode();
        if (rest) await handle(rest);
        if (!idx) throw new Error('Die Adressdatei ist leer.');
      } catch (e) {
        cause = e;
        throw e;
      }
    }).catch((e) => {
      throw cause ?? e;
    });
    await flush();
    if (crc >>> 0 !== zip.crc >>> 0 || size !== zip.size) throw new Error('Prüfsumme der Adressdatei stimmt nicht.');
    if (rows < opts.minRows) throw new Error(`Zu wenige Adressen in der Datei (${rows}).`);
    if (skipped > Math.max(1000, rows / 100)) throw new Error(`Zu viele unerwartete Einträge in der Adressdatei (${skipped}).`);
    // Indizes wie in 0040_geo.sql (Primärschlüssel entfernt Duplikate nicht stillschweigend: doppelte EGAID → Fehler).
    // Über Millionen Zeilen dauert das länger als das allgemeine Zeitlimit des Pools → eigene Verbindung mit langem Limit.
    const sha256 = zip.hash.digest('hex');
    const long = await db.connect();
    try {
      await long.query("SET statement_timeout = '30min'");
      await long.query("SET maintenance_work_mem = '128MB'");
      await long.query(`ALTER TABLE ${STAGE} ADD CONSTRAINT ${STAGE}_pkey PRIMARY KEY (id)`);
      await long.query(`CREATE INDEX ${STAGE}_search ON ${STAGE} USING gin (to_tsvector('simple', search))`);
      await long.query('BEGIN');
      try {
        await long.query('DROP TABLE geo_address');
        await long.query(`ALTER TABLE ${STAGE} RENAME TO geo_address`);
        await long.query(`ALTER TABLE geo_address RENAME CONSTRAINT ${STAGE}_pkey TO geo_address_pkey`);
        await long.query(`ALTER INDEX ${STAGE}_search RENAME TO geo_address_search`);
        await long.query(
          `UPDATE geo_dataset SET importing = false, rows = $1, progress = $1, imported_at = now(), source_modified = $2, sha256 = $3, error = NULL, failed_at = NULL WHERE name = 'swisstopo'`,
          [rows, sourceModified, sha256],
        );
        await long.query('COMMIT');
      } catch (e) {
        await long.query('ROLLBACK').catch(() => undefined);
        throw e;
      }
      await long.query('ANALYZE geo_address');
    } finally {
      await long.query('RESET statement_timeout; RESET maintenance_work_mem').catch(() => undefined);
      long.release();
    }
    return { rows, skipped, sha256, sourceModified };
  } catch (e) {
    await db.query(`DROP TABLE IF EXISTS ${STAGE}`).catch(() => undefined);
    throw e;
  }
}
