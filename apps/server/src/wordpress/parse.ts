/**
 * 7.3 Auswertung der WP-CLI-Ausgabe des CMX-Plugins (Sektionen „@@CMX:<name>“). Nur feste Felder, Längen begrenzt,
 * keine Fremdtexte ungeprüft übernommen. debug.log wird auf PHP-Fehler der letzten 24 Stunden ausgewertet.
 */
import type { WpComponent, WpPhpError } from '@cmx/contracts';

export interface ParsedStatus {
  wpVersion: string;
  wpUpdate: string | null;
  phpVersion: string;
  dbVersion: string;
  siteUrl: string;
  plugins: WpComponent[];
  themes: WpComponent[];
  debugDisplay: boolean;
  autoUpdates: boolean;
  adminUsers: number;
  diskBytes: number | null;
  backups: string[];
  errors: WpPhpError[];
}

const VERSION = /^[0-9][0-9A-Za-z.+_-]{0,39}$/;
const SLUG = /^[a-z0-9][a-z0-9._-]{0,99}$/;
const STAMP = /^\d{8}T\d{6}Z$/;
const clean = (s: unknown, max = 200) => String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);

export function sections(stdout: string): Map<string, string> {
  const out = new Map<string, string>();
  const parts = stdout.split(/\r?\n@@CMX:([a-z_]+)\r?\n/);
  for (let i = 1; i + 1 < parts.length; i += 2) out.set(parts[i]!, parts[i + 1]!.trim());
  return out;
}

function json<T>(text: string | undefined): T | null {
  if (!text) return null;
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

function components(text: string | undefined, kind: 'plugin' | 'theme'): WpComponent[] {
  const rows = json<Record<string, unknown>[]>(text);
  if (!Array.isArray(rows)) return [];
  return rows
    .filter((r) => typeof r?.name === 'string' && SLUG.test(r.name))
    .slice(0, 500)
    .map((r) => {
      const status = String(r.status ?? '');
      const upd = clean(r.update_version, 40);
      return {
        slug: r.name as string,
        name: clean(r.title || r.name, 200),
        version: VERSION.test(clean(r.version, 40)) ? clean(r.version, 40) : '',
        active: kind === 'plugin' ? status === 'active' || status === 'active-network' || status === 'must-use' : status === 'active' || status === 'parent',
        updateVersion: upd && VERSION.test(upd) ? upd : null,
      };
    });
}

/** Versionsvergleich numerisch je Abschnitt (6.10 > 6.9) */
export function compareVersions(a: string, b: string): number {
  const pa = a.split(/[.+_-]/).map((x) => Number.parseInt(x, 10) || 0);
  const pb = b.split(/[.+_-]/).map((x) => Number.parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) - (pb[i] ?? 0);
  return 0;
}

const truthy = (s: string | undefined) => /^(1|true|yes|minor)$/i.test(String(s ?? '').trim());
const MONTHS: Record<string, string> = { Jan: '01', Feb: '02', Mar: '03', Apr: '04', May: '05', Jun: '06', Jul: '07', Aug: '08', Sep: '09', Oct: '10', Nov: '11', Dec: '12' };
const LEVEL: [RegExp, WpPhpError['level']][] = [
  [/^(Fatal error|Parse error|Recoverable fatal error)$/i, 'fatal'],
  [/^(Error|Exception)$/i, 'error'],
  [/^Warning$/i, 'warning'],
  [/^Notice$/i, 'notice'],
  [/^Deprecated$/i, 'deprecated'],
];

/** PHP-Fehlerzeilen „[04-Dec-2026 10:00:00 UTC] PHP Fatal error:  … in /pfad/datei.php:12“ */
export function phpErrors(log: string, installPath: string, now: number): WpPhpError[] {
  const out: WpPhpError[] = [];
  const re = /^\[(\d{2})-([A-Z][a-z]{2})-(\d{4}) (\d{2}:\d{2}:\d{2})(?: ([A-Za-z_/+-]+))?\] PHP ([A-Za-z ]+?):\s+(.*)$/;
  for (const line of log.split(/\r?\n/)) {
    const m = re.exec(line);
    if (!m) continue;
    const level = LEVEL.find(([r]) => r.test(m[6]!.trim()))?.[1];
    const month = MONTHS[m[2]!];
    if (!level || !month) continue;
    const at = Date.parse(`${m[3]}-${month}-${m[1]}T${m[4]}Z`);
    if (!Number.isFinite(at) || at > now + 3600_000 || at < now - 24 * 3600_000) continue;
    let message = m[7]!;
    let source = '';
    const src = / in (\/[^\s]+?)(?::(\d+)| on line (\d+))\s*$/.exec(message);
    if (src) {
      message = message.slice(0, src.index);
      const file = src[1]!.startsWith(installPath + '/') ? src[1]!.slice(installPath.length + 1) : src[1]!.split('/').slice(-2).join('/');
      source = `${file}:${src[2] ?? src[3]}`;
    }
    // Stacktrace und absolute Serverpfade nicht übernehmen
    message = message.replace(/\/[\w./-]+\//g, '').replace(/Stack trace:.*$/s, '');
    out.push({ at: new Date(at).toISOString(), level, message: clean(message, 500), source: clean(source, 200) });
  }
  return out;
}

export function parseStatus(stdout: string, installPath: string, now = Date.now()): ParsedStatus {
  const s = sections(stdout);
  const wpVersion = clean(s.get('version'), 40);
  if (!VERSION.test(wpVersion)) throw new Error('WP-CLI lieferte keine WordPress-Version.');
  // „wp core update“ spielt die neueste angebotene Version ein → höchste Version anzeigen
  const core = json<{ version?: string }[]>(s.get('core_updates'));
  const offered = (Array.isArray(core) ? core : []).map((x) => clean(x?.version, 40)).filter((v) => VERSION.test(v));
  const upd = offered.sort(compareVersions).at(-1) ?? '';
  const php = clean(s.get('php'), 40);
  const db = clean(s.get('db'), 80);
  const kb = Number(clean(s.get('disk'), 20));
  const dbBytes = Number(clean(s.get('dbsize'), 30).replace(/[^0-9]/g, ''));
  const admins = Number(clean(s.get('admins'), 10));
  return {
    wpVersion,
    wpUpdate: upd && VERSION.test(upd) ? upd : null,
    phpVersion: VERSION.test(php) ? php : '',
    dbVersion: db,
    siteUrl: clean(s.get('siteurl'), 300),
    plugins: components(s.get('plugins'), 'plugin'),
    themes: components(s.get('themes'), 'theme'),
    debugDisplay: truthy(s.get('wp_debug')) && truthy(s.get('wp_debug_display') || '1'),
    autoUpdates: truthy(s.get('auto_core')),
    adminUsers: Number.isInteger(admins) && admins >= 0 ? admins : 0,
    diskBytes: Number.isFinite(kb) && kb > 0 ? kb * 1024 + (Number.isFinite(dbBytes) ? dbBytes : 0) : null,
    backups: (s.get('backups') ?? '').split(/\r?\n/).map((x) => x.trim()).filter((x) => STAMP.test(x)).slice(-200),
    errors: phpErrors(s.get('debuglog') ?? '', installPath, now),
  };
}

/** Zeitstempel für Sicherungen (UTC, sekundengenau) */
export const backupStamp = (d = new Date()) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
export const stampDate = (stamp: string) => new Date(`${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6, 8)}T${stamp.slice(9, 11)}:${stamp.slice(11, 13)}:${stamp.slice(13, 15)}Z`);
