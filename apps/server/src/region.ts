import { countryTimeZone, homeCountry, regionTimeZone, setRegion, type SystemSettings } from '@cmx/contracts';
import type { Queryable } from './db/pool';

/**
 * Bei der Installation gewählte Zeitzone (install.sh schreibt CMX_TZ in deploy/.env). Sie gilt, bis unter Einstellungen →
 * Allgemein ein anderes Land gewählt wird (dann system_setting „time_zone“). Ohne sie gilt die Zeitzone des Landes (Regel 173).
 */
function installedZone(): string | undefined {
  const zone = process.env.CMX_TZ;
  if (!zone) return undefined;
  try {
    return new Intl.DateTimeFormat('en-GB', { timeZone: zone }).resolvedOptions().timeZone;
  } catch {
    return undefined;
  }
}

/** Land, Währung und Zeitzone der Installation, wie sie jetzt gespeichert sind */
export async function loadRegion(q: Queryable) {
  const kv = new Map((await q.query("SELECT key, value FROM system_setting WHERE key IN ('default_currency', 'time_zone')")).rows.map((r) => [r.key as string, r.value as string]));
  const countries = (await q.query('SELECT code, name, currency FROM default_country ORDER BY sort_order, code')).rows.map((r) => ({ code: r.code as string, name: r.name as string, currency: r.currency as string }));
  const defaultCurrency = kv.get('default_currency') ?? 'CHF';
  const defaultCountry = homeCountry(countries, defaultCurrency);
  return { countries, defaultCurrency, defaultCountry, timeZone: kv.get('time_zone') ?? installedZone() ?? countryTimeZone(defaultCountry) };
}

/** Im laufenden Programm übernehmen: beim Start, nach dem Speichern und beim Abruf der Einstellungen; im Sicherungsdienst vor jedem Durchgang */
export function applyRegion(s: Pick<SystemSettings, 'defaultCountry' | 'timeZone'>): void {
  setRegion(s.defaultCountry, s.timeZone);
  // Datumsfunktionen ohne eigene Zeitzone richten sich nach TZ
  if (process.env.TZ !== regionTimeZone()) process.env.TZ = regionTimeZone();
}

/** Anderes Land gewählt: Seine Zeitzone gilt ab sofort. Belegversand und Versandpläne ziehen mit, gleiche Uhrzeit in der neuen Zone. */
export async function saveZone(tx: Queryable, before: string, country: string): Promise<string> {
  const zone = countryTimeZone(country);
  await tx.query("INSERT INTO system_setting (key, value) VALUES ('time_zone', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [zone]);
  await tx.query('UPDATE mail_settings SET timezone = $2 WHERE timezone = $1', [before, zone]);
  await tx.query('UPDATE receipt_delivery_rule SET timezone = $2::text, next_at = (next_at AT TIME ZONE $1::text) AT TIME ZONE $2::text WHERE timezone = $1::text', [before, zone]);
  return zone;
}
