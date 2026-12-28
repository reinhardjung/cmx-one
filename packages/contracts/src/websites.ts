/**
 * Modul „Websites“ (Entscheid 07.12.2026): Astro-Websites aus Git-Repos in Forgejo. Eine Website ist eine Instanz vom
 * Typ „Astro“ mit Repo und Domains. Forgejo Actions baut, die CI meldet den fertigen Build signiert an CMX; ausgeliefert
 * wird über den CMX-Zugang des Servers (Termix-Plugin, feste Abläufe). Astro-Websites sind immer statisch
 * (Entscheid 20.12.2026): die Art „mit Server“ (Podman, Laufzeit-Variablen und -Geheimnisse) ist gestrichen.
 */
import type { Id, IsoDateTime } from './common';
import type { HealthStatus } from './domain';
import { HOST_RE, isEmail } from './mail';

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

export type BuildResult = 'success' | 'failure';
export interface WebsiteBuild {
  commit: string;
  builtAt: IsoDateTime;
  /** nur erfolgreiche Builds lassen sich ausliefern */
  result: BuildResult;
  /** letzte Zeilen des Protokolls bei einem fehlgeschlagenen Build */
  log: string;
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
  /** erste Domain = Haupt-Domain (Caddy-Site, WAF/GeoBlocking) */
  domains: string[];
  serverId: Id | null;
  serverName: string;
  contactId: Id | null;
  repo: WebsiteRepo | null;
  /** Fehler beim Anlegen in Forgejo (Repo fehlt) */
  repoError: string | null;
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
  /** bestehende Instanz (Typ Astro, noch ohne Website) nachträglich zur Website machen (17.12.2026) */
  instanceId?: Id | null;
}

export interface WebsiteSettings {
  domains: string[];
  version: number;
}
export interface WebsiteSettingsInput {
  domains: string[];
  expectedVersion: number;
}

/* ---------------------------------------------------------------------------------- SMTP pro Instanz (Regel 91) */
/**
 * SMTP pro Instanz (Reiny 20.12.2026): Versandweg einer Website-Instanz – eigenes Absender-Postfach in Stalwart (Standard)
 * oder der SMTP-Zugang des Kunden. Astro: Formulare schicken an forms.<Domain>/f/<Schlüssel>, CMX sendet den Inhalt als
 * E-Mail an die Empfänger (kein Ticket, keine Ablage). WordPress: wp_mail sendet über diese Zugangsdaten (ohne Plugin).
 */
export type WebsiteFormMode = 'stalwart' | 'custom';
export interface WebsiteForms {
  /** astro: Formulare der Website; wordpress: Mailversand von WordPress (wp_mail) über diese Zugangsdaten */
  kind: 'astro' | 'wordpress';
  /** Adresse für das Attribut action des Formulars; null = forms.<Domain> ist auf dieser Installation nicht eingerichtet */
  endpoint: string | null;
  mode: WebsiteFormMode;
  /** Absender-Postfach der Website in Stalwart, sobald angelegt */
  mailbox: string | null;
  /** Mailserver (Stalwart) eingerichtet */
  mailServer: boolean;
  smtpHost: string;
  smtpPort: number;
  smtpTls: 'starttls' | 'smtps';
  smtpUser: string;
  passwordConfigured: boolean;
  fromAddress: string;
  /** angezeigter Absendername (leer = Name der Instanz) */
  fromName: string;
  recipients: string[];
  version: number;
  /** nur nach dem Speichern bei WordPress: Ergebnis der Übernahme auf den Server */
  applied?: { ok: boolean; message: string } | null;
}
export interface WebsiteFormsInput {
  mode: WebsiteFormMode;
  smtpHost: string;
  smtpPort: number;
  smtpTls: 'starttls' | 'smtps';
  smtpUser: string;
  /** leer/fehlend = gespeichertes Kennwort behalten */
  password?: string;
  fromAddress: string;
  fromName: string;
  recipients: string[];
  expectedVersion: number;
}
export const MAX_FORM_RECIPIENTS = 5;

export function websiteFormsIssues(i: Omit<WebsiteFormsInput, 'expectedVersion'>, needRecipients = true): { field: string; message: string }[] {
  const e: { field: string; message: string }[] = [];
  if (i.mode !== 'stalwart' && i.mode !== 'custom') e.push({ field: 'mode', message: 'Versandweg wählen.' });
  const rec = i.recipients.map((r) => r.trim()).filter(Boolean);
  if (needRecipients && !rec.length) e.push({ field: 'recipients', message: 'Mindestens einen Empfänger angeben.' });
  if (rec.length > MAX_FORM_RECIPIENTS) e.push({ field: 'recipients', message: `Höchstens ${MAX_FORM_RECIPIENTS} Empfänger.` });
  i.recipients.forEach((r, n) => {
    if (r.trim() && !isEmail(r.trim())) e.push({ field: `recipients.${n}`, message: 'Ungültige E-Mail-Adresse.' });
  });
  if (new Set(rec.map((r) => r.toLowerCase())).size !== rec.length) e.push({ field: 'recipients', message: 'Jeden Empfänger nur einmal.' });
  if (i.mode === 'custom') {
    if (!HOST_RE.test(i.smtpHost.trim())) e.push({ field: 'smtpHost', message: 'SMTP-Server angeben, z. B. mail.example.ch.' });
    if (!Number.isInteger(i.smtpPort) || i.smtpPort < 1 || i.smtpPort > 65535) e.push({ field: 'smtpPort', message: 'Port 1–65535.' });
    if (i.smtpTls !== 'starttls' && i.smtpTls !== 'smtps') e.push({ field: 'smtpTls', message: 'STARTTLS oder SMTPS wählen.' });
    if (/[\r\n]/.test(i.smtpUser) || i.smtpUser.length > 255) e.push({ field: 'smtpUser', message: 'Ungültiger Benutzername.' });
    if (!isEmail(i.fromAddress.trim())) e.push({ field: 'fromAddress', message: 'Absender-E-Mail angeben.' });
  }
  if (/[\r\n]/.test(i.fromName) || i.fromName.trim().length > 100) e.push({ field: 'fromName', message: 'Absendername mit höchstens 100 Zeichen.' });
  if (i.password !== undefined && (i.password.length > 1000 || /[\r\n]/.test(i.password))) e.push({ field: 'password', message: 'Ungültiges Kennwort.' });
  return e;
}

/* ---------------------------------------------------------------------------------- Besucher (Regel 153) */
/** Zeiträume der Kachel „Besucher“, immer inklusive heute (7 Tage = heute und die sechs Tage davor) */
export const WEBSITE_STATS_PERIODS = [
  { value: 'today', label: 'Heute' },
  { value: '7d', label: 'Letzte 7 Tage' },
  { value: '14d', label: 'Letzte 14 Tage' },
  { value: '30d', label: 'Letzte 30 Tage' },
  { value: '3m', label: 'Letzte 3 Monate' },
] as const;
export type WebsiteStatsPeriod = (typeof WEBSITE_STATS_PERIODS)[number]['value'];
export interface WebsiteStatsNumbers {
  visitors: number;
  pageviews: number;
  /** beliebteste Seiten (Pfad), nach Anzahl Besucher */
  pages: { name: string; visitors: number }[];
  /** Herkunft: Websites, von denen die Besucher kamen */
  sources: { name: string; visitors: number }[];
}
/** Verlauf: `at` = Tag (JJJJ-MM-TT), beim Zeitraum „Heute“ die Stunde (0–23); lückenlos */
export interface VisitorSeriesPoint {
  at: string;
  visitors: number;
  pageviews: number;
}
export interface WebsiteStatsDetail extends WebsiteStatsNumbers {
  series: VisitorSeriesPoint[];
  /** Besucher über alle übrigen Websites, die nicht in `sources` stehen */
  otherSources: number;
  /** Besucher ohne bekannte Herkunft: Adresse eingetippt, Lesezeichen, E-Mail, App */
  direct: number;
  /** angeklickte Links nach aussen, Telefonnummern, E-Mail-Adressen und Dateien */
  links: { name: string; count: number }[];
  /** alle Ereignisse, auch eigene der Website */
  events: { name: string; count: number }[];
}
/** Besucher aller gezählten Websites, eines Servers oder eines Kunden */
export interface VisitorsOverview {
  /** ohne gezählte Website gibt es keine Kachel */
  available: boolean;
  visitors: number;
  pageviews: number;
  series: VisitorSeriesPoint[];
  /** nach Besuchern, die meisten zuerst */
  sites: { instanceId: Id; name: string; domain: string; visitors: number; pageviews: number; /** in Umami, gleicher Zeitraum; null = ohne Zugang zum Tool */ url: string | null }[];
  error: string | null;
}
export type VisitorsScope = { serverId: Id } | { contactId: Id } | { all: true };

export interface WebsiteStats {
  /** Umami ist eingerichtet und CMX One hostet diese Website; sonst gibt es keine Kachel */
  available: boolean;
  /** das Zählen ist eingebaut; sonst holt CMX One es von selbst nach */
  installed: boolean;
  /** gezählt wird erst, wenn die Website live ist (nie auf der Temp-Domain) */
  live: boolean;
  /** Zahlen des gewählten Zeitraums; null = noch nicht eingebaut oder nicht abrufbar (dann mit error) */
  numbers: WebsiteStatsDetail | null;
  error: string | null;
  /** dieselbe Website mit demselben Zeitraum in Umami; null = ohne Zugang zum Tool */
  url: string | null;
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
  else if (!siteSlug(i.name)) e.push({ field: 'name', message: 'Der Name braucht Buchstaben oder Ziffern.' });
  if (!SITE_DOMAIN_RE.test(normalizeDomain(i.domain))) e.push({ field: 'domain', message: 'Vollständige Domain angeben, z. B. www.beispiel.ch.' });
  return e;
}

export function websiteSettingsIssues(i: Pick<WebsiteSettingsInput, 'domains'>): { field: string; message: string }[] {
  const e: { field: string; message: string }[] = [];
  const doms = i.domains.map(normalizeDomain);
  if (!doms.length) e.push({ field: 'domains', message: 'Mindestens eine Domain angeben.' });
  if (doms.length > MAX_SITE_DOMAINS) e.push({ field: 'domains', message: `Höchstens ${MAX_SITE_DOMAINS} Domains.` });
  doms.forEach((d, n) => {
    if (!SITE_DOMAIN_RE.test(d)) e.push({ field: `domains.${n}`, message: 'Vollständige Domain, z. B. www.beispiel.ch.' });
  });
  if (new Set(doms).size !== doms.length) e.push({ field: 'domains', message: 'Jede Domain nur einmal.' });
  return e;
}

export type WebsiteIssueTone = 'danger' | 'warning';
export function websiteIssues(w: Website): { tone: WebsiteIssueTone; text: string }[] {
  const out: { tone: WebsiteIssueTone; text: string }[] = [];
  const newest = w.builds.find((b) => b.result === 'success');
  if (w.repoError) out.push({ tone: 'danger', text: `Repo: ${w.repoError}` });
  if (w.builds[0]?.result === 'failure') out.push({ tone: 'danger', text: 'Letzter Build fehlgeschlagen' });
  if (!w.serverId) out.push({ tone: 'warning', text: 'Kein Server zugeordnet' });
  if (w.lastDeploy && (w.lastDeploy.state === 'failed' || w.lastDeploy.state === 'unknown_result')) out.push({ tone: 'danger', text: `Auslieferung ${DEPLOY_STATE_TEXT[w.lastDeploy.state].toLowerCase()}` });
  if (!w.liveCommit) out.push({ tone: 'warning', text: 'Noch nie ausgeliefert' });
  else if (newest && newest.commit !== w.liveCommit && !(w.lastDeploy && (w.lastDeploy.state === 'queued' || w.lastDeploy.state === 'running'))) out.push({ tone: 'warning', text: 'Neuerer Build nicht live' });
  return out;
}

/** Kurzform eines Commits */
export const shortCommit = (c: string | null | undefined) => (c ? c.slice(0, 8) : '–');

/* ---------------------------------------------------------------------------------- cmx.yaml */
export interface CmxManifest {
  type: 'static';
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
      if (value !== 'static') return { error: `Zeile ${n + 1}: type muss static sein (Astro-Websites sind immer statisch).` };
      m.type = value;
    } else if (key === 'database') {
      if (value !== 'true' && value !== 'false') return { error: `Zeile ${n + 1}: database muss true oder false sein.` };
      m.database = value === 'true';
    } else if (key === 'domains' || key === 'env') {
      if (value && value !== '[]') return { error: `Zeile ${n + 1}: ${key} als Liste mit „- …“ angeben.` };
      list = key;
    } else return { error: `Zeile ${n + 1}: unbekannter Schlüssel „${key}“.` };
  }
  if (!m.type) return { error: 'type fehlt (static).' };
  return { manifest: m as CmxManifest };
}

/** Signatur der Build-Meldung aus der CI: HMAC-SHA256 über „owner/repo:commit:zeit“ (hex) */
export const buildHookMessage = (repo: string, commit: string, ts: number) => `${repo}:${commit}:${ts}`;
/** Neue Fassung (23.12.2026): Ergebnis, Branch und Protokollende (base64, signiert über den SHA-256 des base64-Textes) */
export const buildHookMessageV2 = (repo: string, commit: string, ts: number, result: BuildResult, branch: string, logSha256: string) => `v2:${repo}:${commit}:${ts}:${result}:${branch}:${logSha256}`;
/** letzte Zeilen des Build-Protokolls, höchstens 8 KB */
export const BUILD_LOG_MAX = 8192;
/** Arbeits-Branch von CMX für generierte Websites: wird gebaut, aber nicht von selbst ausgeliefert */
export const DRAFT_BRANCH = 'cmx-entwurf';
