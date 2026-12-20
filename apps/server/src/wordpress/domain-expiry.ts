/**
 * Domain-Ablauf überwachen (Reiny 20.12.2026: „abfragen“; Domains bei Infomaniak und Hosttech, evtl. weitere Registrare).
 * Reihenfolge: Registrar-API (Zugangsdaten in CMX), sonst RDAP (für .com, .de usw.; .ch/.li veröffentlichen kein
 * Ablaufdatum), sonst das von Hand eingetragene Datum. Einmal täglich je Instanz; 30 Tage vor Ablauf ein System-Ticket,
 * ab 7 Tagen dringend.
 *
 * Registrar-Zugänge sind gewöhnliche Zugangsdaten (Business/Server → Zugangsdaten) der Administration, erkannt an der
 * Adresse – so braucht es keine eigene Einstellungsseite und die Werte bleiben verschlüsselt:
 *   Infomaniak: Adresse „api.infomaniak.com“, Passwort = API-Token (Recht „domain“ lesen)
 *   Hosttech (Domain-Reselling, CentralNIC/HEXONET): Adresse „api.ispapi.net“, Benutzer und Passwort
 * Weitere Registrare kommen als weitere Einträge in REGISTRARS dazu.
 */
import { daysUntil, type WpDomainExpiry } from '@cmx/contracts';
import { decField, KeyRing } from '../auth/keys';
import type { ServerConfig } from '../config';
import type { Db } from '../db/pool';
import { alarmIntake } from '../routes/alarms';

export const domainHooks: { fetch?: typeof fetch; today?: () => string } = {};
const f = (...a: Parameters<typeof fetch>) => (domainHooks.fetch ?? fetch)(...a);
const DATE = /^(\d{4}-\d{2}-\d{2})/;

/** registrierte Domain (ohne Subdomain); einfache Regel für zweistufige Endungen */
export function registrableDomain(host: string): string {
  const parts = host.toLowerCase().replace(/\.$/, '').split('.');
  const two = /^(co|com|net|org|ac|gov|edu)\.[a-z]{2}$/.test(parts.slice(-2).join('.'));
  return parts.slice(two ? -3 : -2).join('.');
}

interface Cred {
  username: string;
  password: string;
}
interface Registrar {
  key: string;
  label: string;
  matches: (address: string) => boolean;
  expiry: (domain: string, c: Cred) => Promise<string | null>;
}

const infomaniakCache = new Map<string, { at: number; map: Map<string, string> }>();

export const REGISTRARS: Registrar[] = [
  {
    key: 'infomaniak',
    label: 'Infomaniak',
    matches: (a) => /(^|\/\/|\.)api\.infomaniak\.com\b/i.test(a),
    async expiry(domain, c) {
      const cached = infomaniakCache.get(c.password);
      let map = cached && Date.now() - cached.at < 3_600_000 ? cached.map : null;
      if (!map) {
        const res = await f('https://api.infomaniak.com/1/products?service_name=domain&per_page=1000', { headers: { Authorization: `Bearer ${c.password}`, Accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(30_000) });
        if (!res.ok) throw new Error(`Infomaniak antwortet mit ${res.status}.`);
        const j = (await res.json()) as { data?: { customer_name?: string; expired_at?: number | string | null }[] };
        map = new Map();
        for (const p of j.data ?? []) {
          const at = typeof p.expired_at === 'number' ? new Date(p.expired_at * 1000) : p.expired_at ? new Date(p.expired_at) : null;
          if (p.customer_name && at && !Number.isNaN(at.getTime())) map.set(p.customer_name.toLowerCase(), at.toISOString().slice(0, 10));
        }
        infomaniakCache.set(c.password, { at: Date.now(), map });
      }
      return map.get(domain) ?? null;
    },
  },
  {
    key: 'hosttech',
    label: 'Hosttech',
    matches: (a) => /(^|\/\/|\.)api\.ispapi\.net\b|hosttech/i.test(a),
    async expiry(domain, c) {
      // Zugangsdaten nur im Formular-Body, nie in der Adresse
      const body = new URLSearchParams({ s_entity: '54cd', s_login: c.username, s_pw: c.password, command: 'StatusDomain', domain });
      const res = await f('https://api.ispapi.net/api/call.cgi', { method: 'POST', body, headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, redirect: 'error', signal: AbortSignal.timeout(30_000) });
      if (!res.ok) throw new Error(`Hosttech antwortet mit ${res.status}.`);
      const text = await res.text();
      const code = /^code\s*=\s*(\d+)/m.exec(text)?.[1];
      if (code === '545' || code === '531') return null; // Domain nicht in diesem Konto
      if (code !== '200') throw new Error(`Hosttech: ${/^description\s*=\s*(.+)$/m.exec(text)?.[1]?.slice(0, 200) ?? 'unbekannter Fehler'}`);
      for (const k of ['REGISTRATIONEXPIRATIONDATE', 'PAIDUNTILDATE', 'EXPIRATIONDATE']) {
        const m = new RegExp(`^property\\[${k}\\]\\[0\\]\\s*=\\s*(\\d{4}-\\d{2}-\\d{2})`, 'm').exec(text);
        if (m) return m[1]!;
      }
      return null;
    },
  },
];

/** Zugangsdaten der Administration, deren Adresse zu einem Registrar passt */
async function registrarCreds(db: Db, keys: KeyRing): Promise<{ r: Registrar; c: Cred }[]> {
  if (!keys.available) return [];
  const rows = (await db.query("SELECT c.id, c.owner_user_id, c.username_enc, c.password_enc, c.address_enc FROM credential c JOIN app_user u ON u.id = c.owner_user_id WHERE c.deleted_at IS NULL AND NOT c.archived AND u.role = 'admin'")).rows;
  const out: { r: Registrar; c: Cred }[] = [];
  for (const row of rows) {
    try {
      const k = await keys.userKey(db, row.owner_user_id);
      const address = decField(k, 'credential', 'address', row.id, row.address_enc) ?? '';
      const r = REGISTRARS.find((x) => x.matches(address));
      if (!r || !row.password_enc) continue;
      out.push({ r, c: { username: decField(k, 'credential', 'username', row.id, row.username_enc) ?? '', password: decField(k, 'credential', 'password', row.id, row.password_enc) ?? '' } });
    } catch {
      /* nicht lesbar: übergehen */
    }
  }
  return out;
}

let rdapBootstrap: { at: number; services: [string[], string[]][] } | null = null;
/** Ablaufdatum über RDAP (IANA-Verzeichnis der Registry-Server) */
export async function rdapExpiry(domain: string): Promise<string | null> {
  if (!rdapBootstrap || Date.now() - rdapBootstrap.at > 86_400_000) {
    const res = await f('https://data.iana.org/rdap/dns.json', { signal: AbortSignal.timeout(20_000) });
    if (!res.ok) throw new Error('RDAP-Verzeichnis nicht erreichbar.');
    rdapBootstrap = { at: Date.now(), services: ((await res.json()) as { services: [string[], string[]][] }).services };
  }
  const tld = domain.split('.').pop()!;
  const base = rdapBootstrap.services.find(([tlds]) => tlds.includes(tld))?.[1]?.find((u) => u.startsWith('https://'));
  if (!base) return null;
  const res = await f(`${base.replace(/\/$/, '')}/domain/${encodeURIComponent(domain)}`, { headers: { Accept: 'application/rdap+json' }, signal: AbortSignal.timeout(20_000) });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`RDAP antwortet mit ${res.status}.`);
  const j = (await res.json()) as { events?: { eventAction?: string; eventDate?: string }[] };
  const ev = j.events?.find((e) => e.eventAction === 'expiration')?.eventDate;
  return ev && DATE.test(ev) ? DATE.exec(ev)![1]! : null;
}

/** Ablaufdatum einer Instanz neu bestimmen und speichern */
export async function refreshExpiry(db: Db, config: ServerConfig, instanceId: string): Promise<WpDomainExpiry | null> {
  const i = (await db.query('SELECT domain FROM instance WHERE id = $1 AND deleted_at IS NULL', [instanceId])).rows[0];
  if (!i?.domain) return null;
  const domain = registrableDomain(String(i.domain).trim());
  const cur = (await db.query('SELECT expires_at, source FROM instance_domain_expiry WHERE instance_id = $1', [instanceId])).rows[0];
  let expires: string | null = null;
  let source: string | null = null;
  const errors: string[] = [];
  for (const { r, c } of await registrarCreds(db, new KeyRing(config.instanceKey))) {
    try {
      expires = await r.expiry(domain, c);
      if (expires) {
        source = r.key;
        break;
      }
    } catch (e) {
      errors.push((e as Error).message);
    }
  }
  if (!expires) {
    try {
      expires = await rdapExpiry(domain);
      if (expires) source = 'rdap';
    } catch (e) {
      errors.push((e as Error).message);
    }
  }
  // von Hand eingetragen bleibt, wenn keine Quelle etwas liefert
  if (!expires && cur?.source === 'manual') {
    expires = cur.expires_at ? new Date(cur.expires_at).toISOString().slice(0, 10) : null;
    source = 'manual';
  }
  const error = expires ? null : errors[0] ?? (domain.endsWith('.ch') || domain.endsWith('.li') ? 'Für .ch/.li gibt es kein öffentliches Ablaufdatum. Registrar-Zugang (Infomaniak, Hosttech) unter Zugangsdaten hinterlegen oder Datum eintragen.' : 'Kein Ablaufdatum gefunden.');
  await db.query(
    `INSERT INTO instance_domain_expiry (instance_id, domain, expires_at, source, checked_at, error) VALUES ($1, $2, $3, $4, now(), $5)
     ON CONFLICT (instance_id) DO UPDATE SET domain = $2, expires_at = $3, source = $4, checked_at = now(), error = $5`,
    [instanceId, domain, expires, source, error],
  );
  await expiryAlarm(db, config, instanceId, domain, expires);
  return { domain, expiresAt: expires, source, checkedAt: new Date().toISOString(), error };
}

export async function setManualExpiry(db: Db, instanceId: string, date: string | null): Promise<void> {
  const i = (await db.query('SELECT domain FROM instance WHERE id = $1 AND deleted_at IS NULL', [instanceId])).rows[0];
  const domain = registrableDomain(String(i?.domain ?? '').trim());
  await db.query(
    `INSERT INTO instance_domain_expiry (instance_id, domain, expires_at, source, checked_at, error) VALUES ($1, $2, $3, $4, now(), NULL)
     ON CONFLICT (instance_id) DO UPDATE SET expires_at = $3, source = $4, checked_at = now(), error = NULL`,
    [instanceId, domain, date, date ? 'manual' : null],
  );
}

async function expiryAlarm(db: Db, config: ServerConfig, instanceId: string, domain: string, expires: string | null) {
  const today = domainHooks.today?.() ?? new Date().toISOString().slice(0, 10);
  const days = daysUntil(expires, today);
  const key = `domainexpiry:${instanceId}`;
  const intake = alarmIntake(db, config);
  const keys = new KeyRing(config.instanceKey);
  const inc = (await db.query("SELECT state FROM alarm_incident WHERE source = 'system' AND incident_key = $1", [key])).rows[0];
  if (days !== null && days <= 30) {
    if (inc?.state === 'firing') return;
    await intake(
      'system',
      {
        schema: 1,
        event_id: `${key}:firing:${expires}`,
        incident_key: key,
        resource: domain,
        summary: days < 0 ? `Domain ${domain} ist abgelaufen` : `Domain ${domain} läuft in ${days} Tagen ab`,
        message: `Die Domain ${domain} läuft am ${expires} ab. Bitte beim Registrar verlängern oder die automatische Verlängerung prüfen.\n\nInstanz in CMX: ${config.publicOrigin}/#/instances/${instanceId}?module=server`,
        state: 'firing',
        severity: days <= 7 ? 'critical' : 'warning',
        channels: ['email'],
      },
      keys,
    ).catch(() => undefined);
  } else if (inc?.state === 'firing') {
    await intake('system', { schema: 1, event_id: `${key}:resolved:${expires ?? 'none'}`, incident_key: key, resource: domain, summary: `Domain ${domain} verlängert`, message: expires ? `Neues Ablaufdatum: ${expires}.` : 'Kein Ablaufdatum mehr bekannt.', state: 'resolved', severity: 'info', channels: [] }, keys).catch(() => undefined);
  }
}

/** einmal täglich je Instanz mit Domain (WordPress und Astro) */
export async function expiryTick(db: Db, config: ServerConfig): Promise<void> {
  const due = (
    await db.query(
      `SELECT i.id FROM instance i LEFT JOIN instance_domain_expiry e ON e.instance_id = i.id
       WHERE i.deleted_at IS NULL AND btrim(coalesce(i.domain, '')) <> '' AND i.application ~* '^\\s*(wordpress|astro)'
         AND coalesce(e.checked_at, 'epoch') < now() - interval '1 day'
       ORDER BY e.checked_at NULLS FIRST LIMIT 5`,
    )
  ).rows;
  for (const r of due) await refreshExpiry(db, config, r.id).catch(() => undefined);
}
