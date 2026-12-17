/**
 * Modul „Websites“ (Entscheid 07.12.2026): Astro-Websites aus Git-Repos in Forgejo. Eine Website ist eine Instanz vom
 * Typ „Astro“ mit Repo, Domains, Variablen und Geheimnissen. Forgejo Actions baut, die CI meldet den fertigen Build
 * signiert an CMX; ausgeliefert wird über den CMX-Zugang des Servers (Termix-Plugin, feste Abläufe).
 */
import type { Id, IsoDateTime } from './common';
import type { HealthStatus } from './domain';

export type SiteType = 'static' | 'server';
export const SITE_TYPE_TEXT: Record<SiteType, string> = { static: 'Statisch', server: 'Mit Server (Node)' };
export const WEBSITE_APPLICATION = 'Astro';

export type DeployState = 'queued' | 'running' | 'succeeded' | 'failed' | 'unknown_result' | 'cancelled';
export const DEPLOY_STATE_TEXT: Record<DeployState, string> = {
  queued: 'Eingeplant',
  running: 'Wird ausgeliefert',
  succeeded: 'Live',
  failed: 'Fehlgeschlagen',
  unknown_result: 'Ergebnis unklar',
  cancelled: 'Abgebrochen',
};
export type DeployTrigger = 'build' | 'manual' | 'rollback';
export const DEPLOY_TRIGGER_TEXT: Record<DeployTrigger, string> = { build: 'Neuer Build', manual: 'Erneut ausliefern', rollback: 'Zurücksetzen' };

export interface WebsiteRepo {
  owner: string;
  name: string;
  /** Web-Adresse des Repos in Forgejo */
  url: string;
  defaultBranch: string;
}

export interface WebsiteBuild {
  commit: string;
  builtAt: IsoDateTime;
}

export interface WebsiteDeploy {
  id: Id;
  instanceId: Id;
  commit: string;
  trigger: DeployTrigger;
  state: DeployState;
  label: string;
  exitCode: number | null;
  output: string;
  error: string | null;
  actorName: string;
  createdAt: IsoDateTime;
  startedAt: IsoDateTime | null;
  finishedAt: IsoDateTime | null;
}

export interface Website {
  instanceId: Id;
  name: string;
  status: HealthStatus;
  siteType: SiteType;
  /** erste Domain = Haupt-Domain (Caddy-Site, WAF/GeoBlocking) */
  domains: string[];
  serverId: Id | null;
  serverName: string;
  contactId: Id | null;
  repo: WebsiteRepo | null;
  /** Fehler beim Anlegen in Forgejo (Repo fehlt) */
  repoError: string | null;
  /** Port auf 127.0.0.1 für Websites mit Server */
  port: number | null;
  builds: WebsiteBuild[];
  /** zuletzt erfolgreich ausgelieferter Commit */
  liveCommit: string | null;
  liveAt: IsoDateTime | null;
  lastDeploy: WebsiteDeploy | null;
}

export interface WebsiteCreateInput {
  name: string;
  contactId: Id | null;
  serverId: Id | null;
  domain: string;
  siteType: SiteType;
  /** bestehende Instanz (Typ Astro, noch ohne Website) nachträglich zur Website machen (17.12.2026) */
  instanceId?: Id | null;
}

export interface WebsiteEnvVar {
  name: string;
  value: string;
}
export interface WebsiteSecretMeta {
  name: string;
  updatedAt: IsoDateTime;
}
export interface WebsiteSettings {
  domains: string[];
  env: WebsiteEnvVar[];
  secrets: WebsiteSecretMeta[];
  version: number;
}
export interface WebsiteSettingsInput {
  domains: string[];
  env: WebsiteEnvVar[];
  /** value setzt/ersetzt, remove entfernt; Werte werden nie zurückgegeben */
  secrets: { name: string; value?: string; remove?: boolean }[];
  expectedVersion: number;
}

export interface WebsiteIntent {
  intentHash: string;
  effects: string;
  steps: string[];
}

/* ---------------------------------------------------------------------------------- Regeln */
export const SITE_DOMAIN_RE = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
export const ENV_NAME_RE = /^[A-Z][A-Z0-9_]{0,63}$/;
export const COMMIT_RE = /^[a-f0-9]{40}$/;
export const REPO_SLUG_RE = /^[a-z0-9][a-z0-9._-]{0,99}$/;
/** von CMX selbst gesetzt */
export const RESERVED_ENV = ['PORT', 'HOST', 'NODE_ENV'];
export const MAX_SITE_DOMAINS = 10;

/** Repo-/Organisationsname aus Freitext (Umlaute ausgeschrieben) */
export function siteSlug(s: string): string {
  return s
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

export const normalizeDomain = (d: string) => d.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/\.$/, '');

export function websiteCreateIssues(i: WebsiteCreateInput): { field: string; message: string }[] {
  const e: { field: string; message: string }[] = [];
  if (!i.name.trim() || i.name.length > 200) e.push({ field: 'name', message: 'Name angeben (höchstens 200 Zeichen).' });
  else if (!siteSlug(i.name)) e.push({ field: 'name', message: 'Der Name braucht Buchstaben oder Ziffern (daraus entsteht der Repo-Name).' });
  if (!SITE_DOMAIN_RE.test(normalizeDomain(i.domain))) e.push({ field: 'domain', message: 'Vollständige Domain angeben, z. B. www.beispiel.ch.' });
  if (!['static', 'server'].includes(i.siteType)) e.push({ field: 'siteType', message: 'Art wählen.' });
  return e;
}

export function websiteSettingsIssues(i: Pick<WebsiteSettingsInput, 'domains' | 'env' | 'secrets'>): { field: string; message: string }[] {
  const e: { field: string; message: string }[] = [];
  const doms = i.domains.map(normalizeDomain);
  if (!doms.length) e.push({ field: 'domains', message: 'Mindestens eine Domain angeben.' });
  if (doms.length > MAX_SITE_DOMAINS) e.push({ field: 'domains', message: `Höchstens ${MAX_SITE_DOMAINS} Domains.` });
  doms.forEach((d, n) => {
    if (!SITE_DOMAIN_RE.test(d)) e.push({ field: `domains.${n}`, message: 'Vollständige Domain, z. B. www.beispiel.ch.' });
  });
  if (new Set(doms).size !== doms.length) e.push({ field: 'domains', message: 'Jede Domain nur einmal.' });
  const names = new Set<string>();
  i.env.forEach((v, n) => {
    if (!ENV_NAME_RE.test(v.name) || RESERVED_ENV.includes(v.name) || v.name.startsWith('CMX_')) e.push({ field: `env.${n}.name`, message: 'Name in Grossbuchstaben (A–Z, 0–9, _), nicht PORT/HOST/NODE_ENV/CMX_…' });
    if (v.value.length > 4000 || /[\u0000-\u001f\u007f]/.test(v.value)) e.push({ field: `env.${n}.value`, message: 'Wert ohne Steuerzeichen, höchstens 4000 Zeichen.' });
    if (names.has(v.name)) e.push({ field: `env.${n}.name`, message: 'Name doppelt.' });
    names.add(v.name);
  });
  i.secrets.forEach((s, n) => {
    if (!ENV_NAME_RE.test(s.name) || RESERVED_ENV.includes(s.name) || s.name.startsWith('CMX_')) e.push({ field: `secrets.${n}.name`, message: 'Name in Grossbuchstaben (A–Z, 0–9, _), nicht PORT/HOST/NODE_ENV/CMX_…' });
    if (s.value !== undefined && (!s.value || s.value.length > 4000 || /[\u0000-\u001f\u007f]/.test(s.value))) e.push({ field: `secrets.${n}.value`, message: 'Wert ohne Steuerzeichen, 1–4000 Zeichen.' });
    if (names.has(s.name)) e.push({ field: `secrets.${n}.name`, message: 'Name schon als Variable oder Geheimnis vergeben.' });
    names.add(s.name);
  });
  return e;
}

export type WebsiteIssueTone = 'danger' | 'warning';
export function websiteIssues(w: Website): { tone: WebsiteIssueTone; text: string }[] {
  const out: { tone: WebsiteIssueTone; text: string }[] = [];
  if (w.repoError) out.push({ tone: 'danger', text: `Repo: ${w.repoError}` });
  if (!w.serverId) out.push({ tone: 'warning', text: 'Kein Server zugeordnet' });
  if (w.lastDeploy && (w.lastDeploy.state === 'failed' || w.lastDeploy.state === 'unknown_result')) out.push({ tone: 'danger', text: `Auslieferung ${DEPLOY_STATE_TEXT[w.lastDeploy.state].toLowerCase()}` });
  if (!w.liveCommit) out.push({ tone: 'warning', text: 'Noch nie ausgeliefert' });
  else if (w.builds[0] && w.builds[0].commit !== w.liveCommit && !(w.lastDeploy && (w.lastDeploy.state === 'queued' || w.lastDeploy.state === 'running'))) out.push({ tone: 'warning', text: 'Neuerer Build nicht live' });
  return out;
}

/** Kurzform eines Commits */
export const shortCommit = (c: string | null | undefined) => (c ? c.slice(0, 8) : '–');

/* ---------------------------------------------------------------------------------- cmx.yaml */
export interface CmxManifest {
  type: SiteType;
  domains: string[];
  database: boolean;
  env: string[];
}

/**
 * Eng begrenzte Teilmenge von YAML (wie die Starter-Vorlage): `type`, `database`, Listen `domains` und `env`.
 * Alles andere wird abgelehnt, damit das Manifest eindeutig bleibt.
 */
export function parseCmxManifest(text: string): { manifest: CmxManifest } | { error: string } {
  const m: Partial<CmxManifest> = { domains: [], env: [], database: false };
  let list: 'domains' | 'env' | null = null;
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  for (const [n, raw] of lines.entries()) {
    const line = raw.replace(/\s+#.*$/, '').replace(/^#.*$/, '');
    if (!line.trim()) continue;
    const item = /^\s+-\s+(.+?)\s*$/.exec(line);
    if (item) {
      if (!list) return { error: `Zeile ${n + 1}: Listeneintrag ohne Liste.` };
      const v = item[1]!.replace(/^["']|["']$/g, '');
      if (list === 'domains') {
        if (!SITE_DOMAIN_RE.test(v)) return { error: `Zeile ${n + 1}: ungültige Domain „${v}“.` };
        m.domains!.push(v);
      } else {
        if (!ENV_NAME_RE.test(v)) return { error: `Zeile ${n + 1}: ungültiger Variablenname „${v}“.` };
        m.env!.push(v);
      }
      continue;
    }
    const kv = /^([a-z]+):\s*(.*?)\s*$/.exec(line);
    if (!kv) return { error: `Zeile ${n + 1}: nicht verstanden.` };
    const [, key, value] = kv as unknown as [string, string, string];
    list = null;
    if (key === 'type') {
      if (value !== 'static' && value !== 'server') return { error: `Zeile ${n + 1}: type muss static oder server sein.` };
      m.type = value;
    } else if (key === 'database') {
      if (value !== 'true' && value !== 'false') return { error: `Zeile ${n + 1}: database muss true oder false sein.` };
      m.database = value === 'true';
    } else if (key === 'domains' || key === 'env') {
      if (value && value !== '[]') return { error: `Zeile ${n + 1}: ${key} als Liste mit „- …“ angeben.` };
      list = key;
    } else return { error: `Zeile ${n + 1}: unbekannter Schlüssel „${key}“.` };
  }
  if (!m.type) return { error: 'type fehlt (static oder server).' };
  return { manifest: m as CmxManifest };
}

/** Signatur der Build-Meldung aus der CI: HMAC-SHA256 über „owner/repo:commit:zeit“ (hex) */
export const buildHookMessage = (repo: string, commit: string, ts: number) => `${repo}:${commit}:${ts}`;
