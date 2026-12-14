import {
  ADDRESS_SEARCH_LIMIT,
  addressLocatable,
  addressSearchTokens,
  ApiError,
  CANTON_REGION,
  DEFAULT_MAP_SETTINGS,
  foldSearchText,
  mapSettingsIssues,
  ROUTE_PROVIDER_TEXT,
  suggestionLabel,
  tileAllowed,
  type AddressDirectory,
  type AddressSuggestion,
  type GeoPoint,
  type MapSettings,
} from '@cmx/contracts';
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { actorOf, type AppDeps } from '../app';
import { audit } from '../audit';
import { withTx, type Db, type Queryable } from '../db/pool';
import { requirePerm } from '../engine/repo';
import { isRecord } from '../engine/values';
import { DEFAULT_ADDRESS_SOURCE, importAddressDirectory } from '../geo/address-import';
import { RawResponse, type Router } from '../http/http';

/**
 * 1.4/1.5 Karte und Adresssuche (Altversion Kontakte):
 * – Strassensuche im lokal gespeicherten amtlichen Gebäudeadressverzeichnis (swisstopo). Anfragen verlassen den Server nicht.
 * – Kartenvorschau: Kacheln der Landeskarte (swisstopo) holt der CMX-Server und hält sie 30 Tage; der Browser spricht nie direkt
 *   mit dem Kartendienst. Ausgeliefert werden nur Kacheln über der Schweiz (kein offener Proxy).
 */
export const geoHooks: { fetch?: typeof fetch; minRows?: number; now?: () => number } = {};
const now = () => (geoHooks.now ?? Date.now)();
const addressSource = () => process.env.CMX_ADDRESS_SOURCE_URL || DEFAULT_ADDRESS_SOURCE;
const tileTemplate = () => process.env.CMX_MAP_TILE_URL || 'https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.pixelkarte-farbe/default/current/3857/{z}/{x}/{y}.jpeg';
const MIN_ROWS = 1_000_000;

/* ------------------------------------------------------------------------------- Einstellungen */
export async function loadMapSettings(q: Queryable): Promise<MapSettings> {
  const raw = (await q.query("SELECT value FROM system_setting WHERE key = 'maps'")).rows[0]?.value as string | undefined;
  if (raw) {
    try {
      const v = JSON.parse(raw);
      if (!mapSettingsIssues(v).length) return { enabled: v.enabled, routeProvider: v.routeProvider, autoUpdate: v.autoUpdate };
    } catch {
      /* ungültig → Vorgabe */
    }
  }
  return { ...DEFAULT_MAP_SETTINGS };
}

/* ------------------------------------------------------------------------------- Adressverzeichnis */
async function directory(q: Queryable): Promise<AddressDirectory> {
  const r = (await q.query("SELECT * FROM geo_dataset WHERE name = 'swisstopo'")).rows[0];
  const iso = (d: Date | null) => (d ? new Date(d).toISOString() : null);
  return {
    state: r.importing ? 'importing' : r.imported_at ? 'ready' : r.error ? 'failed' : 'empty',
    rows: r.rows,
    importedAt: iso(r.imported_at),
    sourceModified: iso(r.source_modified),
    startedAt: r.importing ? iso(r.started_at) : null,
    progress: r.importing ? r.progress : 0,
    error: r.error,
    failedAt: iso(r.failed_at),
  };
}

let running: Promise<void> | null = null;
/** Wartet auf einen laufenden Import (Tests) */
export const geoImportIdle = () => running ?? Promise.resolve();

/** Import starten (im Hintergrund). false = läuft bereits */
export async function startAddressImport(db: Db, log: (m: string) => void = () => undefined): Promise<boolean> {
  const got = await db.query(
    `UPDATE geo_dataset SET importing = true, started_at = now(), progress = 0 WHERE name = 'swisstopo' AND (NOT importing OR started_at < now() - interval '3 hours') RETURNING 1`,
  );
  if (!got.rowCount) return false;
  log('[geo] Adressverzeichnis wird aktualisiert');
  let last = 0;
  running = importAddressDirectory(db, {
    url: addressSource(),
    fetch: geoHooks.fetch,
    minRows: geoHooks.minRows ?? MIN_ROWS,
    onProgress: async (n) => {
      if (n - last < 50_000 && n > last) return;
      last = n;
      await db.query("UPDATE geo_dataset SET progress = $1 WHERE name = 'swisstopo'", [n]);
    },
  })
    .then((r) => log(`[geo] Adressverzeichnis aktualisiert: ${r.rows} Adressen${r.skipped ? `, ${r.skipped} übersprungen` : ''}`))
    .catch(async (e) => {
      const msg = String((e as Error).message || e).slice(0, 300);
      log(`[geo] Adressverzeichnis nicht aktualisiert: ${msg}`);
      await db.query("UPDATE geo_dataset SET importing = false, progress = 0, error = $1, failed_at = now() WHERE name = 'swisstopo'", [msg]).catch(() => undefined);
    })
    .finally(() => {
      running = null;
    });
  return true;
}

/** Monatliche Aktualisierung (Einstellung „automatisch aktualisieren“); nach einem Fehler frühestens nach 6 Stunden erneut */
export function startGeoWorker(db: Db, log: (m: string) => void, everyMs = 3600_000): () => void {
  void db.query("UPDATE geo_dataset SET importing = false, progress = 0, error = 'Import durch Neustart abgebrochen – wird automatisch neu gestartet', failed_at = NULL WHERE importing").catch(() => undefined);
  const tick = async () => {
    try {
      const s = await loadMapSettings(db);
      if (!s.autoUpdate || running) return;
      const due = await db.query(
        `SELECT 1 FROM geo_dataset WHERE name = 'swisstopo' AND NOT importing
           AND (imported_at IS NULL OR imported_at < now() - interval '30 days')
           AND (failed_at IS NULL OR failed_at < now() - interval '6 hours')`,
      );
      if (due.rowCount) await startAddressImport(db, log);
    } catch (e) {
      log(`[geo] Worker-Fehler: ${(e as Error).message}`);
    }
  };
  const first = setTimeout(() => void tick(), 60_000);
  first.unref();
  const t = setInterval(() => void tick(), everyMs);
  t.unref();
  return () => {
    clearTimeout(first);
    clearInterval(t);
  };
}

const toSuggestion = (r: Record<string, unknown>): AddressSuggestion => {
  const a = { street: r.street as string, houseNumber: r.house_number as string, postalCode: r.postal_code as string, city: r.city as string };
  return { id: String(r.id), label: suggestionLabel(a), ...a, region: CANTON_REGION[r.canton as string] ?? '', countryCode: 'CH', latitude: Number(r.latitude), longitude: Number(r.longitude) };
};

/** Suchanfrage mit Zeitlimit (breite Präfixe dürfen den Server nicht blockieren) */
async function searchQuery(db: Db, sql: string, params: unknown[]) {
  return withTx(db, async (tx) => {
    await tx.query("SET LOCAL statement_timeout = '3s'");
    return (await tx.query(sql, params)).rows;
  });
}

const HOUSE_ORDER = `(substring(house_number from '^[0-9]+'))::int NULLS LAST, house_number`;

/* ------------------------------------------------------------------------------- Kacheln */
const TILE_TTL = 30 * 86400_000;
const TILE_RETRY = 60_000;
const MAX_TILE = 1024 * 1024;
const tileInflight = new Map<string, Promise<Buffer>>();
const tileFailed = new Map<string, number>();
export const resetGeoCaches = () => {
  tileInflight.clear();
  tileFailed.clear();
};
const tileType = (b: Buffer) => (b[0] === 0xff && b[1] === 0xd8 ? 'image/jpeg' : b.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])) ? 'image/png' : null);

async function fetchTile(z: number, x: number, y: number): Promise<Buffer> {
  const url = tileTemplate().replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y));
  const res = await (geoHooks.fetch ?? fetch)(url, { redirect: 'error', signal: AbortSignal.timeout(10_000), headers: { 'user-agent': 'CMX-One', accept: 'image/*' } });
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
  if (Number(res.headers.get('content-length') ?? 0) > MAX_TILE) throw new Error('Kachel zu gross');
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_TILE) {
      await reader.cancel();
      throw new Error('Kachel zu gross');
    }
    chunks.push(value);
  }
  const buf = Buffer.concat(chunks);
  if (!tileType(buf)) throw new Error('Keine Bilddatei');
  return buf;
}

async function tile(cacheDir: string, z: number, x: number, y: number): Promise<Buffer | null> {
  const file = path.join(cacheDir, String(z), String(x), `${y}.img`);
  let cached: Buffer | null = null;
  try {
    const st = await stat(file);
    cached = await readFile(file);
    if (now() - st.mtimeMs < TILE_TTL && tileType(cached)) return cached;
  } catch {
    /* nicht im Zwischenspeicher */
  }
  const key = `${z}/${x}/${y}`;
  if (now() - (tileFailed.get(key) ?? 0) < TILE_RETRY) return cached && tileType(cached) ? cached : null;
  let p = tileInflight.get(key);
  if (!p) {
    p = fetchTile(z, x, y).then(async (buf) => {
      await mkdir(path.dirname(file), { recursive: true });
      const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}`;
      await writeFile(tmp, buf);
      await rename(tmp, file);
      return buf;
    });
    tileInflight.set(key, p);
    void p.catch(() => undefined).finally(() => tileInflight.delete(key));
  }
  try {
    const buf = await p;
    tileFailed.delete(key);
    return buf;
  } catch {
    tileFailed.set(key, now());
    return cached && tileType(cached) ? cached : null; // Kartendienst nicht erreichbar → letzte Kachel
  }
}

export function registerGeoRoutes(r: Router, { db, config, log }: AppDeps): void {
  const cacheDir = path.join(config.storageDir, '.cache', 'map-tiles');

  r.get('/api/v1/geo/settings', async (req) => (actorOf(req), loadMapSettings(db)));

  r.put('/api/v1/geo/settings', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'settings.manage');
    const b = await req.body();
    const issues = mapSettingsIssues(b);
    if (issues.length || !isRecord(b)) throw new ApiError('validation', issues[0]?.message ?? 'Karteneinstellungen erwartet.', issues);
    const value: MapSettings = { enabled: b.enabled as boolean, routeProvider: b.routeProvider as MapSettings['routeProvider'], autoUpdate: b.autoUpdate as boolean };
    return withTx(db, async (tx) => {
      await tx.query("INSERT INTO system_setting (key, value) VALUES ('maps', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [JSON.stringify(value)]);
      await audit(
        tx,
        actor,
        'settings',
        'system',
        'update',
        `Karte: Vorschau ${value.enabled ? 'an' : 'aus'}, Route über ${ROUTE_PROVIDER_TEXT[value.routeProvider]}, Adressverzeichnis ${value.autoUpdate ? 'automatisch' : 'manuell'} aktualisieren`,
      );
      return value;
    });
  });

  r.get('/api/v1/geo/directory', async (req) => (actorOf(req), directory(db)));

  r.post('/api/v1/geo/directory/import', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'settings.manage');
    if (!(await startAddressImport(db, log ?? ((m) => console.log(m))))) throw new ApiError('conflict', 'Das Adressverzeichnis wird bereits aktualisiert.');
    await audit(db, actor, 'settings', 'system', 'update', 'Adressverzeichnis: Aktualisierung gestartet');
    return directory(db);
  });

  r.get('/api/v1/geo/addresses', async (req): Promise<AddressSuggestion[]> => {
    requirePerm(actorOf(req), 'contacts.read');
    const tokens = addressSearchTokens(req.query.get('q') ?? '');
    if (!tokens.length) return [];
    const rows = await searchQuery(
      db,
      `SELECT id, street, house_number, postal_code, city, canton, latitude, longitude FROM geo_address
       WHERE to_tsvector('simple', search) @@ to_tsquery('simple', $1)
       ORDER BY (lower(house_number) = ANY($2)) DESC, (lower(postal_code) = ANY($2)) DESC, length(street), street, postal_code, ${HOUSE_ORDER}
       LIMIT ${ADDRESS_SEARCH_LIMIT}`,
      [tokens.map((t) => `${t}:*`).join(' & '), tokens],
    ).catch((e) => {
      if ((e as { code?: string }).code === '57014') throw new ApiError('validation', 'Bitte die Suche genauer angeben (z. B. mit Hausnummer oder Ort).');
      throw e;
    });
    return rows.map(toSuggestion);
  });

  r.get('/api/v1/geo/locate', async (req): Promise<GeoPoint | null> => {
    requirePerm(actorOf(req), 'contacts.read');
    const g = (k: string) => (req.query.get(k) ?? '').slice(0, 200);
    const a = { street: g('street'), houseNumber: g('houseNumber'), postalCode: g('postalCode'), city: g('city'), countryCode: g('countryCode') };
    if (!addressLocatable(a)) return null;
    const words = foldSearchText(`${a.street} ${a.houseNumber} ${a.postalCode || a.city}`).split(' ').filter(Boolean).slice(0, 12);
    if (!words.length) return null;
    const row = (
      await searchQuery(
        db,
        `SELECT latitude, longitude FROM geo_address
         WHERE to_tsvector('simple', search) @@ to_tsquery('simple', $1) AND lower(house_number) = lower($2)
           AND ($3 = '' OR postal_code = $3) AND lower(street) = lower($4)
         ORDER BY id LIMIT 1`,
        [words.join(' & '), a.houseNumber.trim(), a.postalCode.trim(), a.street.trim()],
      )
    )[0];
    return row ? { latitude: Number(row.latitude), longitude: Number(row.longitude) } : null;
  });

  r.get('/api/v1/geo/tiles/:z/:x/:y', async (req) => {
    requirePerm(actorOf(req), 'contacts.read');
    const [z, x, y] = [req.params.z, req.params.x, req.params.y].map((v) => (/^\d{1,7}$/.test(v ?? '') ? Number(v) : NaN)) as [number, number, number];
    if (!tileAllowed(z, x, y)) throw new ApiError('not_found', 'Kartenausschnitt nicht verfügbar.');
    if (!(await loadMapSettings(db)).enabled) throw new ApiError('not_found', 'Die Kartenvorschau ist ausgeschaltet.');
    const buf = await tile(cacheDir, z, x, y);
    if (!buf) throw new ApiError('unavailable', 'Der Kartendienst ist derzeit nicht erreichbar.');
    return new RawResponse(200, { 'Content-Type': tileType(buf)!, 'Cache-Control': 'private, max-age=604800' }, buf);
  });
}
