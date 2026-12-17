import { foldSearchText, isGeoPoint, regionsFor, type GeoBounds } from '@cmx/contracts';
import { Readable } from 'node:stream';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';
import { createHash } from 'node:crypto';
import * as zlib from 'node:zlib';
import type { Db } from '../db/pool';

/**
 * Import der Adressen eines Landes aus OpenStreetMap (Photon-Datenauszug von GraphHopper, JSON-Zeilen, zstd-komprimiert).
 * – Wird beim Herunterladen gestreamt entpackt und gelesen (keine Zwischendatei, keine Zusatzbibliothek).
 * – Übernommen werden nur Gebäudeadressen des Landes mit Strasse, Hausnummer, PLZ oder Ort und Kartenpunkt; gleiche
 *   Adressen (Gebäude und Eingang) nur einmal.
 * – Geschrieben wird in Zwischentabellen; erst nach vollständigem Lesen und Prüfung wird in einer kurzen Transaktion getauscht.
 *   Bis dahin (und bei jedem Fehler) bleibt der bisherige Stand in Gebrauch. Wird das Land währenddessen abgewählt, bricht der Import ab.
 */
const MAX_COMPRESSED = 8 * 1024 ** 3;
const MAX_LINE = 256 * 1024 * 1024;
const BATCH = 5000;

export const osmTable = (code: string) => {
  if (!/^[A-Z]{2}$/.test(code)) throw new Error('Ungültiges Land.');
  return `geo_address_${code.toLowerCase()}`;
};
export const osmDataset = (code: string) => `osm-${code.toLowerCase()}`;

export interface OsmImportOptions {
  url: string;
  country: string;
  bounds: GeoBounds;
  fetch?: typeof fetch;
  /** Mindestanzahl Adressen, sonst wird der Import verworfen (Schutz vor abgeschnittenen Dateien) */
  minRows: number;
  timeoutMs?: number;
  onProgress?: (rows: number) => void | Promise<void>;
}

export interface OsmRow {
  street: string;
  houseNumber: string;
  postalCode: string;
  city: string;
  region: string;
  latitude: number;
  longitude: number;
}

type PhotonPlace = {
  country_code?: unknown;
  housenumber?: unknown;
  postcode?: unknown;
  centroid?: unknown;
  address?: Record<string, unknown>;
};

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** Eintrag des Auszugs übernehmen? null = nicht übernehmen (kein Gebäude mit Adresse in diesem Land) */
export function toOsmRow(p: PhotonPlace, country: string, bounds: GeoBounds): OsmRow | null {
  if (typeof p.country_code !== 'string' || p.country_code.toUpperCase() !== country) return null;
  const a = p.address && typeof p.address === 'object' ? p.address : {};
  const street = str(a.street, 200);
  const houseNumber = str(p.housenumber, 20);
  const postalCode = str(p.postcode, 20);
  const city = str(a.city, 200) || str(a.town, 200) || str(a.village, 200);
  if (!street || !houseNumber || !(postalCode || city)) return null;
  const c = p.centroid;
  if (!Array.isArray(c) || c.length < 2) return null;
  const r6 = (v: number) => Math.round(v * 1e6) / 1e6;
  const point = { latitude: r6(Number(c[1])), longitude: r6(Number(c[0])) };
  if (!isGeoPoint(point) || point.longitude < bounds.west || point.longitude > bounds.east || point.latitude < bounds.south || point.latitude > bounds.north) return null;
  // Region nur, wenn sie zur Regionsauswahl des Landes passt (sonst Landkreis o. Ä. als Freitext, wenn das Land keine Auswahl hat)
  const known = regionsFor(country);
  const state = str(a.state, 120);
  const region = known.length ? (known.includes(state) ? state : '') : state || str(a.county, 120);
  return { street, houseNumber, postalCode, city, region, ...point };
}

export async function importOsmCountry(db: Db, opts: OsmImportOptions): Promise<{ rows: number; sha256: string; sourceModified: string | null }> {
  const table = osmTable(opts.country);
  const raw = `${table}_raw`;
  const stage = `${table}_next`;
  const res = await (opts.fetch ?? fetch)(opts.url, {
    redirect: 'error',
    signal: AbortSignal.timeout(opts.timeoutMs ?? 6 * 3600_000),
    headers: {
      'user-agent': 'CMX-One (+https://github.com/reinhardjung/cmx-one)',
    },
  });
  if (!res.ok || !res.body) throw new Error(`Die Adressdatei ist nicht abrufbar (HTTP ${res.status}).`);
  if (Number(res.headers.get('content-length') ?? 0) > MAX_COMPRESSED) throw new Error('Die Adressdatei ist grösser als erwartet.');
  const lm = res.headers.get('last-modified');
  const sourceModified = lm && !Number.isNaN(Date.parse(lm)) ? new Date(lm).toISOString() : null;

  const drop = async () => {
    await db.query(`DROP TABLE IF EXISTS ${raw}`).catch(() => undefined);
    await db.query(`DROP TABLE IF EXISTS ${stage}`).catch(() => undefined);
  };
  await drop();
  await db.query(
    `CREATE UNLOGGED TABLE ${raw} (street text NOT NULL, house_number text NOT NULL, postal_code text NOT NULL, city text NOT NULL, canton text NOT NULL, latitude double precision NOT NULL, longitude double precision NOT NULL, search text NOT NULL)`,
  );
  try {
    let rows = 0;
    let total = 0;
    const hash = createHash('sha256');
    const batch: OsmRow[] = [];
    const flush = async () => {
      if (!batch.length) return;
      const col = <K extends keyof OsmRow>(k: K) => batch.map((r) => r[k]);
      await db.query(
        `INSERT INTO ${raw} (street, house_number, postal_code, city, canton, latitude, longitude, search)
         SELECT * FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::float8[], $7::float8[], $8::text[])`,
        [
          col('street'),
          col('houseNumber'),
          col('postalCode'),
          col('city'),
          col('region'),
          col('latitude'),
          col('longitude'),
          // Suchtext wie beim amtlichen Verzeichnis (identisch gefaltet für Import und Anfrage)
          batch.map((r) => foldSearchText(`${r.street} ${r.houseNumber} ${r.postalCode} ${r.city}`)),
        ],
      );
      batch.length = 0;
      await opts.onProgress?.(rows);
    };
    const src = Readable.fromWeb(res.body as unknown as WebReadableStream<Uint8Array>);
    src.on('data', (chunk: Buffer) => {
      total += chunk.length;
      hash.update(chunk);
      if (total > MAX_COMPRESSED) src.destroy(new Error('Die Adressdatei ist grösser als erwartet.'));
    });
    // zstd gibt es in Node.js erst ab 22.15 (Abbild node:22 ist neuer); ältere Laufzeit → klare Meldung statt Absturz
    if (typeof zlib.createZstdDecompress !== 'function') throw new Error('Für weitere Länder wird Node.js 22.15 oder neuer benötigt.');
    const unzstd = zlib.createZstdDecompress();
    src.on('error', (e) => unzstd.destroy(e));
    src.pipe(unzstd);
    const dec = new TextDecoder('utf-8');
    let rest = '';
    let header = false;
    const handle = async (line: string) => {
      if (!header) {
        let head: { type?: unknown } | null = null;
        try {
          head = JSON.parse(line);
        } catch {
          /* unten */
        }
        if (head?.type !== 'NominatimDumpFile') throw new Error('Unerwartetes Format der Adressdatei.');
        header = true;
        return;
      }
      // Schneller Vorfilter: nur Zeilen mit Hausnummer werden gelesen (Grenzen, Strassen, Orte entfallen)
      if (!line.includes('"housenumber"')) return;
      let o: { type?: unknown; content?: unknown };
      try {
        o = JSON.parse(line);
      } catch {
        throw new Error('Unerwartete Zeile in der Adressdatei.');
      }
      if (o.type !== 'Place' || !Array.isArray(o.content)) return;
      for (const p of o.content as PhotonPlace[]) {
        const r = p && typeof p === 'object' ? toOsmRow(p, opts.country, opts.bounds) : null;
        if (!r) continue;
        rows++;
        batch.push(r);
        if (batch.length >= BATCH) await flush();
      }
    };
    try {
      for await (const chunk of unzstd as AsyncIterable<Buffer>) {
        rest += dec.decode(chunk, { stream: true });
        let nl: number;
        while ((nl = rest.indexOf('\n')) >= 0) {
          const line = rest.slice(0, nl);
          rest = rest.slice(nl + 1);
          if (line) await handle(line);
        }
        if (rest.length > MAX_LINE) throw new Error('Unerwartet lange Zeile in der Adressdatei.');
      }
    } finally {
      src.destroy(); // bei Abbruch nicht weiter herunterladen
    }
    rest += dec.decode();
    if (rest.trim()) await handle(rest);
    if (!header) throw new Error('Die Adressdatei ist leer.');
    await flush();
    if (rows < opts.minRows) throw new Error(`Zu wenige Adressen in der Datei (${rows}).`);

    // Gleiche Adressen nur einmal (Gebäude und Eingang); Aufbau und Index wie geo_address (0040_geo.sql)
    const long = await db.connect();
    try {
      await long.query("SET statement_timeout = '3h'");
      await long.query("SET maintenance_work_mem = '256MB'");
      await long.query(
        `CREATE TABLE ${stage} AS
           SELECT (row_number() OVER ())::bigint AS id, street, house_number, postal_code, city, canton, latitude, longitude, search FROM (
             SELECT DISTINCT ON (lower(street), lower(house_number), postal_code, lower(city)) street, house_number, postal_code, city, canton, latitude, longitude, search
             FROM ${raw} ORDER BY lower(street), lower(house_number), postal_code, lower(city)
           ) d`,
      );
      await long.query(`DROP TABLE ${raw}`);
      const kept = Number((await long.query(`SELECT count(*)::bigint AS n FROM ${stage}`)).rows[0].n);
      await long.query(`ALTER TABLE ${stage} ADD CONSTRAINT ${stage}_pkey PRIMARY KEY (id)`);
      await long.query(`CREATE INDEX ${stage}_search ON ${stage} USING gin (to_tsvector('simple', search))`);
      const sha256 = hash.digest('hex');
      await long.query('BEGIN');
      try {
        // Während des Imports abgewählt → verwerfen
        const still = await long.query('SELECT 1 FROM geo_dataset WHERE name = $1 FOR UPDATE', [osmDataset(opts.country)]);
        if (!still.rowCount) throw new Error('Land wurde abgewählt.');
        await long.query(`DROP TABLE IF EXISTS ${table}`);
        await long.query(`ALTER TABLE ${stage} RENAME TO ${table}`);
        await long.query(`ALTER TABLE ${table} RENAME CONSTRAINT ${stage}_pkey TO ${table}_pkey`);
        await long.query(`ALTER INDEX ${stage}_search RENAME TO ${table}_search`);
        await long.query(
          `UPDATE geo_dataset SET importing = false, rows = $1, progress = $1, imported_at = now(), source_modified = $2, sha256 = $3, error = NULL, failed_at = NULL WHERE name = $4`,
          [kept, sourceModified, sha256, osmDataset(opts.country)],
        );
        await long.query('COMMIT');
      } catch (e) {
        await long.query('ROLLBACK').catch(() => undefined);
        throw e;
      }
      await long.query(`ANALYZE ${table}`);
      return { rows: kept, sha256, sourceModified };
    } finally {
      await long.query('RESET statement_timeout; RESET maintenance_work_mem').catch(() => undefined);
      long.release();
    }
  } catch (e) {
    await drop();
    throw e;
  }
}
