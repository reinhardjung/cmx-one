/**
 * 7.4 Auswertung des Sicherheitsstatus (Plugin-Ausgabe in Sektionen „@@CMX:<name>“). Nur feste Zustände, Längen
 * begrenzt; Fremdtexte (Coraza-Meldungen, CrowdSec-Szenarien) gekürzt und ohne Steuerzeichen.
 */
import type { CorazaEvent, CrowdsecDecision, HostSecurityDomain } from '@cmx/contracts';

/** Plugin-Ausgabe in Sektionen „@@CMX:<name>“ zerlegen */
export function sections(stdout: string): Map<string, string> {
  const out = new Map<string, string>();
  const parts = stdout.split(/\r?\n@@CMX:([a-z_]+)\r?\n/);
  for (let i = 1; i + 1 < parts.length; i += 2) out.set(parts[i]!, parts[i + 1]!.trim());
  return out;
}

export interface ParsedHostSecurity {
  caddy: string;
  coraza: string;
  geoip: string;
  cmxLayout: string;
  crowdsec: string;
  crowdsecBouncers: number | null;
  wazuh: string;
  wazuhConnection: string;
  wazuhFim: string;
  firewall: string;
  sshPasswordAuth: string;
  sshRootLogin: string;
  securityUpdates: number | null;
  rebootRequired: boolean | null;
  sudo: boolean | null;
  geoDbAt: Date | null;
  domains: HostSecurityDomain[];
  events: CorazaEvent[];
  decisions: CrowdsecDecision[];
}

const clean = (s: unknown, max = 200) => String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
const DOMAIN = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

function json<T>(t: string | undefined): T | null {
  if (!t || t === 'NOPERM') return null;
  try {
    return JSON.parse(t) as T;
  } catch {
    return null;
  }
}

const service = (active: string | undefined) => {
  const a = (active ?? '').trim().split(/\s+/)[0] ?? '';
  return a === 'active' ? 'active' : a === 'installed' ? 'installed' : a === 'inactive' || a === 'failed' || a === 'activating' ? 'inactive' : a ? 'inactive' : 'not_installed';
};

function corazaEvents(text: string): CorazaEvent[] {
  const out: CorazaEvent[] = [];
  for (const line of text.split('\n')) {
    const tab = line.indexOf('\t');
    if (tab < 0) continue;
    const domain = line.slice(0, tab);
    const ev = json<{ transaction?: { unix_timestamp?: number; timestamp?: string; request?: { uri?: string } }; messages?: { message?: string; data?: { id?: number; msg?: string } }[] }>(line.slice(tab + 1));
    if (!ev?.transaction) continue;
    const t = ev.transaction;
    let at = typeof t.unix_timestamp === 'number' ? new Date(t.unix_timestamp > 1e14 ? t.unix_timestamp / 1e6 : t.unix_timestamp > 1e11 ? t.unix_timestamp : t.unix_timestamp * 1000) : new Date(String(t.timestamp ?? '').replace(/^(\d{4})\/(\d{2})\/(\d{2}) /, '$1-$2-$3T') + 'Z');
    if (!Number.isFinite(at.getTime())) at = new Date(NaN);
    for (const m of ev.messages ?? []) {
      const id = Number(m.data?.id);
      // Sammelregeln (Anomaliewertung) ohne eigene Aussage auslassen
      if (!Number.isInteger(id) || id <= 0 || [949110, 959100, 980130, 980170].includes(id) || !Number.isFinite(at.getTime())) continue;
      out.push({ at: at.toISOString(), domain: DOMAIN.test(domain) ? domain : null, ruleId: id, message: clean(m.data?.msg || m.message, 300), uri: clean(t.request?.uri, 300) });
    }
  }
  return out.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 50);
}

function decisions(text: string | undefined): CrowdsecDecision[] {
  const alerts = json<{ decisions?: { value?: string; scope?: string; origin?: string; scenario?: string; duration?: string }[] }[]>(text);
  if (!Array.isArray(alerts)) return [];
  return alerts
    .flatMap((a) => a.decisions ?? [])
    .slice(0, 100)
    .map((d) => ({ value: clean(d.value, 100), scope: clean(d.scope, 30), origin: clean(d.origin, 40), scenario: clean(d.scenario, 120), duration: clean(d.duration, 30) }));
}

export function parseHostSecurity(stdout: string): ParsedHostSecurity {
  const s = sections(stdout);
  if (!s.has('end')) throw new Error('Unvollständige Antwort des Servers.');
  const modules = (s.get('caddy_modules') ?? '').split('\n').map((x) => x.trim());
  const caddyInstalled = !!s.get('caddy');
  const imports = new Set((s.get('imports') ?? '').split('\n').map((x) => x.trim().replace(/^import \/etc\/caddy\/cmx\/(.+)\.caddy$/, '$1')));
  const domains: HostSecurityDomain[] = [];
  let cur: Partial<HostSecurityDomain> = {};
  for (const line of (s.get('cmx_files') ?? '').split('\n')) {
    const m = /^# cmx-(domain|waf|geo): (.+)$/.exec(line.trim());
    if (!m) continue;
    if (m[1] === 'domain') {
      cur = { domain: m[2]!.trim() };
      if (DOMAIN.test(cur.domain!)) domains.push(cur as HostSecurityDomain);
    } else if (m[1] === 'waf') cur.wafMode = (['off', 'detection', 'blocking'].includes(m[2]!.trim()) ? m[2]!.trim() : 'unknown') as HostSecurityDomain['wafMode'];
    else cur.geo = clean(m[2], 320);
  }
  for (const d of domains) {
    d.wafMode ??= 'unknown';
    d.geo ??= 'off';
    d.imported = imports.has(d.domain);
  }
  const fw = s.get('firewall') ?? '';
  const pw = /PasswordAuthentication\s+(\w+)/i.exec(s.get('ssh_password') ?? '')?.[1]?.toLowerCase();
  const root = /PermitRootLogin\s+([\w-]+)/i.exec(s.get('ssh_root') ?? '')?.[1]?.toLowerCase();
  const upd = (s.get('updates') ?? '').trim();
  const updN = /^\d+;(\d+)$/.exec(upd)?.[1] ?? (/^\d+$/.test(upd) ? upd : null);
  const wazuh = service(s.get('wazuh_active'));
  const wstate = s.get('wazuh_state') ?? '';
  const fim = s.get('wazuh_fim') ?? '';
  const geoMtime = Number(s.get('geodb'));
  const bouncers = json<unknown[]>(s.get('crowdsec_bouncers'));
  return {
    caddy: caddyInstalled ? service(s.get('caddy_active')) === 'active' ? 'active' : 'installed' : 'not_installed',
    coraza: !caddyInstalled ? 'not_installed' : modules.includes('http.handlers.waf') ? 'installed' : 'not_installed',
    geoip: !modules.includes('http.matchers.maxmind_geolocation') ? 'not_installed' : Number.isFinite(geoMtime) && geoMtime > 0 ? 'installed' : 'missing',
    cmxLayout: ['writable', 'readonly', 'missing'].includes((s.get('cmx_layout') ?? '').trim()) ? (s.get('cmx_layout') ?? '').trim() : 'unknown',
    crowdsec: service(s.get('crowdsec_active')),
    crowdsecBouncers: Array.isArray(bouncers) ? bouncers.length : null,
    wazuh,
    wazuhConnection: wazuh === 'not_installed' ? 'unknown' : wstate.includes('NOPERM') ? 'no_permission' : /status='?connected/.test(wstate) ? 'connected' : /status='?pending/.test(wstate) ? 'pending' : /status='?disconnected/.test(wstate) ? 'disconnected' : 'unknown',
    wazuhFim: wazuh === 'not_installed' ? 'unknown' : fim.includes('NOPERM') ? 'no_permission' : /<disabled>\s*no\s*</.test(fim) ? 'enabled' : /<disabled>\s*yes\s*</.test(fim) ? 'disabled' : 'unknown',
    firewall: /Status:\s*active/i.test(fw) || /^table\s/m.test(fw) ? 'active' : /Status:\s*inactive/i.test(fw) ? 'inactive' : fw.includes('NOPERM') ? 'no_permission' : 'unknown',
    sshPasswordAuth: pw === 'yes' ? 'yes' : pw === 'no' ? 'no' : 'unknown',
    sshRootLogin: root === 'yes' ? 'yes' : root ? 'no' : 'unknown',
    securityUpdates: updN === null ? null : Number(updN),
    rebootRequired: s.get('reboot') === 'yes' ? true : s.get('reboot') === 'no' ? false : null,
    sudo: s.get('sudo') === 'yes' ? true : s.get('sudo') === 'no' ? false : null,
    geoDbAt: Number.isFinite(geoMtime) && geoMtime > 0 ? new Date(geoMtime * 1000) : null,
    domains: domains.slice(0, 200),
    events: corazaEvents(s.get('coraza_events') ?? ''),
    decisions: decisions(s.get('crowdsec_decisions')),
  };
}

export interface WafHit {
  tx: string;
  at: Date;
  client: string;
  path: string;
  rules: number[];
  /** Punkte des OWASP-Regelwerks */
  score: number;
  loggedIn: boolean;
  sameSite: boolean;
  blocked: boolean;
  /** so viele verschiedene Pfade derselben Adresse wurden in dieser Abfrage beanstandet */
  paths: number;
}
export interface WafRead {
  /** Uhr des Servers: bis hierhin gelesen */
  now: Date;
  /** je Website: Anzahl Treffer; null = Protokoll nicht lesbar */
  sites: Map<string, { count: number | null; hits: WafHit[] }>;
}

/** Treffer der Web-Firewall (Sektion „waf_hits“, Regel 179); null = nicht abgefragt (Plugin der vorigen Version) */
export function parseWafHits(stdout: string): WafRead | null {
  const lines = (sections(stdout).get('waf_hits') ?? '').split('\n');
  const now = Number(/^now (\d{9,11})$/.exec(lines[0] ?? '')?.[1]);
  if (!now) return null;
  const sites: WafRead['sites'] = new Map();
  for (const line of lines.slice(1)) {
    const o = json<Record<string, unknown>>(line);
    const domain = String(o?.d ?? '');
    if (!o || !DOMAIN.test(domain)) continue;
    if (o.x === 1) sites.set(domain, { count: null, hits: [] });
    else if (typeof o.n === 'number') sites.set(domain, { count: Math.max(0, Math.floor(o.n)), hits: [] });
    else if (Number.isSafeInteger(o.t)) {
      const rules = (Array.isArray(o.r) ? o.r : []).filter((r): r is number => Number.isInteger(r) && r >= 900_000 && r <= 999_999).slice(0, 60);
      sites.get(domain)?.hits.push({ tx: clean(o.i, 64) || `${o.t}-${sites.get(domain)!.hits.length}`, at: new Date((o.t as number) * 1000), client: clean(o.c, 60), path: clean(o.u, 256) || '/', rules, score: Number.isSafeInteger(o.k) ? Math.min(o.k as number, 100_000) : 5, loggedIn: o.l === true, sameSite: o.s === true, blocked: o.b === true, paths: Number.isInteger(o.p) ? (o.p as number) : 1 });
    }
  }
  return { now: new Date(now * 1000), sites };
}

export interface ParsedContainer {
  containerId: string;
  imageId: string;
  name: string;
  state: string;
  project: string;
  service: string;
}

export function parseContainers(stdout: string): ParsedContainer[] {
  const s = sections(stdout);
  return (s.get('containers') ?? '')
    .split('\n')
    .map((l) => l.trim().split('|'))
    .filter((p) => p.length === 6 && /^[a-f0-9]{64}$/.test(p[0]!) && /^sha256:[a-f0-9]{64}$/.test(p[1]!))
    .slice(0, 200)
    .map(([id, image, name, state, project, svc]) => ({ containerId: id!, imageId: image!, name: clean(name!.replace(/^\//, ''), 200), state: clean(state, 20), project: clean(project, 100), service: clean(svc, 100) }));
}

/**
 * Installierte Version einer Instanz aus der Ausgabe von „app_version“ (Reiny 19.12.2026): WordPress aus
 * wp-includes/version.php, sonst <meta name="generator"> (z. B. „Astro v5.2.0“), sonst Astro aus package.json.
 */
export function parseAppVersion(stdout: string): { app: string; version: string } | null {
  const s = sections(stdout);
  const ver = (t: string) => /v?(\d+(?:\.\d+){1,3}(?:[-+][0-9A-Za-z.-]{1,32})?)/.exec(t)?.[1] ?? null;
  const wp = /^\$wp_version\s*=\s*['"]([^'"]{1,40})['"]/m.exec(s.get('wordpress') ?? '')?.[1];
  if (wp && ver(wp)) return { app: 'WordPress', version: ver(wp)! };
  const gen = /content\s*=\s*["']([^"']{1,120})["']/i.exec(s.get('generator') ?? '')?.[1]?.trim();
  if (gen && ver(gen)) return { app: gen.replace(/\s*v?\d.*$/, '').trim() || 'Generator', version: ver(gen)! };
  const astro = s.get('astro') ?? '';
  const pkg = /"(?:version|astro)"\s*:\s*"([^"]{1,40})"/.exec(astro)?.[1];
  if (pkg && ver(pkg)) return { app: 'Astro', version: ver(pkg)! };
  return null;
}
