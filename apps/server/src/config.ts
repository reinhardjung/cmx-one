import { loadTermixConfig, type TermixConfig } from './termix/client';
import { RUSTDESK_HOST_RE, AI_DIGEST_RE, AI_MODEL_RE, aiOrigin, meetOrigin, type IntegrationServiceKey } from '@cmx/contracts';
import { readFileSync } from 'node:fs';

/**
 * Serverkonfiguration ausschliesslich aus Umgebungsvariablen. Keine Zugangsdaten im Repository.
 * Produktionsmodus verbietet die Entwicklungsanmeldung hart (SECURITY.md: Mockauth nie als Produktions-Fallback).
 */
import { installedVersions } from './platform/service-versions';

export interface ServerConfig {
  env: 'production' | 'development' | 'test';
  port: number;
  host: string;
  databaseUrl: string;
  /** Öffentliche Herkunft der Web-App (Origin-Prüfung für Mutationen), z. B. https://cmx.example.ch */
  publicOrigin: string;
  /** Sitzungsdauer in Stunden. */
  sessionHours: number;
  cookieSecure: boolean;
  /** Ablage hochgeladener Dateien (Objektschlüssel, nie Benutzerpfade). */
  storageDir: string;
  /** Austausch der Website-Sicherungen mit dem Sicherungsdienst (Regel 186, CMX_SITES_DIR); null = nicht eingerichtet */
  sitesDir: string | null;
  maxUploadBytes: number;
  maxJsonBytes: number;
  /** Nur Entwicklung/Test: Anmeldung ohne Identitätsanbieter. In Produktion verboten. */
  devLogin: boolean;
  /** Client-IP aus X-Forwarded-For übernehmen (nur hinter vertrauenswürdigem Reverse Proxy, z. B. Caddy). */
  trustProxy: boolean;
  /** Pocket ID / OIDC (Phase 5). null = nicht konfiguriert (nur ausserhalb Produktion zulässig). */
  oidc: OidcConfig | null;
  /** Instanzschlüssel (32 Byte) für verschlüsselte Ablage; Schlüsselversion für Rotation. */
  instanceKey: Buffer | null;
  /** 1.13 MiroTalk SFU: Ursprung der Installation (CMX_MEET_URL), '' = nicht eingerichtet */
  meetUrl: string;
  /** Gastgeber-Zugang zu MiroTalk (secrets/meet-host.env, Regel 98); null = Instanz ohne Host-Schutz */
  meetHost?: { url: string; apiKey: string; user: string; password: string } | null;
  /** Zugänge der Installation für den Tresor der Administratoren (CMX_INSTALL_NOTES_FILE), null = keine */
  installNotesFile: string | null;
  /** Postfach je Benutzer: Zugang zur Stalwart-Verwaltung (deploy/services/mail/stalwart.py) */
  mailProvisionFile: string | null;
  /** Footer-Symbole: öffentliche Ursprünge der eingerichteten Dienste (CMX_*_HOST aus deploy/services) */
  serviceLinks: Partial<Record<IntegrationServiceKey, string>>;
  /** installierte Version je Dienst (CMX_SERVICE_IMAGES, von deploy/cmx.sh geschrieben; 17.12.2026) */
  serviceVersions?: Partial<Record<IntegrationServiceKey, string>>;
  /** 1.14 KI: Ollama der Installation mit freigegebenem Qwen-Modell; null = nicht eingerichtet */
  ai: AiServerConfig | null;
  /** SiteScan (Regel 160): abgeschotteter Dienst, der fremde Websites öffnet; null = nicht eingerichtet (CMX_SITESCAN_URL) */
  sitescanUrl: string | null;
  /** Regel 188: ClamAV im eigenen Docker-Netz; null = Virenschutz ausgeschaltet */
  clamav: { host: string; port: number } | null;
  /** externer KI-Zugang (MCP unter /mcp) für fremde Clients; Standard aus – Hauptclient ist die lokale KI (CMX_MCP_EXTERNAL) */
  mcpExternal: boolean;
  /** 6.4 Texterkennung (Poppler/Tesseract im App-Abbild) */
  ocr: OcrConfig;
  /** 8.5 SMSly-API (Vorgabe https://app.smsly.ch/api/v1; http nur ausserhalb Produktion, z. B. Testersatz) */
  smslyUrl: string;
  /** 8.5 RustDesk-Server (null = nicht eingerichtet) */
  rustdesk: { host: string; keyFile: string; internal: string } | null;
  /** 7.1 Termix-Connector aus CMX_TERMIX_CONFIG_FILE (null = Terminal nicht eingerichtet) */
  termix: TermixConfig | null;
  /** 8.6 Sicherungsdienst im Stack (CMX_KOPIA=1) – für die Dienstübersicht (7.2) */
  kopia: boolean;
  /** Phase 6 Überwachung: Beszel (Server) und Uptime Kuma (Instanzen); null = nicht angebunden */
  monitoring: MonitoringConfig;
  /** Phase 6 Video: Frigate (nur lesend); null = nicht angebunden */
  frigate: FrigateConfig | null;
  /** Modul „Websites“: Forgejo (Repos aus Vorlage, Registry); null = nicht angebunden */
  forgejo: ForgejoConfig | null;
  /** Newsletter: Listmonk (16.12.2026); null = nicht angebunden */
  listmonk: ListmonkConfig | null;
  /** Besucherstatistik der Websites: Umami (Regel 153); null = nicht angebunden */
  umami?: UmamiConfig | null;
  /**
   * Hosting-Server (16.12.2026): Werte zum Anbinden der Agenten (Beszel, Wazuh, PatchMon) beim Vorbereiten, je
   * Zeile NAME=Wert. Gehen nur als Datei (600) auf den Server und werden dort nach dem Lauf gelöscht.
   */
  hostingMonitor: string[];
  /**
   * System → Updates (17.12.2026): gemeinsamer Ordner mit dem Update-Dienst des Servers (deploy/update, im Container
   * /data/update; nur der Unterordner inbox ist beschreibbar). null = Updates nur auf der Kommandozeile.
   */
  updateDir?: string | null;
  /** Reparatur-Dienst des eigenen Servers (deploy/host-security/cmx-hostsec.sh): Auftrag in inbox, Zustand in runs/ (17.12.2026) */
  hostsecDir?: string | null;
  /**
   * Meeting-Transkript (19.12.2026): Aufnahmeordner von MiroTalk (deploy/meet-rec, im Container /data/meet-rec) und
   * lokaler Whisper-Dienst (OpenAI-kompatibel, z. B. http://whisper:8080). Beides gesetzt = Transkripte aktiv.
   */
  meetRecDir?: string | null;
  whisperUrl?: string | null;
  /**
   * Online-Shop (20.12.2026): Herkunft des Schaufensters (CMX_SHOP_ORIGIN, z. B. https://shop.example.ch; null = kein
   * Shop) und Payrexx-API (CMX_PAYREXX_API, Vorgabe https://api.payrexx.com/v1.0; http nur ausserhalb Produktion).
   */
  shopOrigin?: string | null;
  payrexxApi?: string;
  /** Hilfeseite (20.12.2026): Herkunft help.<Domain> (CMX_HELP_ORIGIN; null = Hilfeseite nur unter <CMX>/help) */
  helpOrigin?: string | null;
  /** Gebaute Startdatei des Frontends (gleicher Build wie web), Grundlage der Hilfeseite mit Linkvorschau (Regel 120) */
  helpShell: string;
  /** Visitenkarten (Regel 116): Herkunft karte.<Domain> (CMX_CARD_ORIGIN; null = nicht eingerichtet) */
  cardOrigin?: string | null;
  /** Kundenportal (Regel 152): Herkunft portal.<Domain> (CMX_PORTAL_ORIGIN; null = nicht eingerichtet) */
  portalOrigin?: string | null;
  /** Formulare auf Websites (Regel 90): Herkunft forms.<Domain> (CMX_FORMS_ORIGIN; null = nicht eingerichtet) */
  formsOrigin?: string | null;
}

export interface UmamiConfig {
  /** Ursprung für Abfragen, z. B. http://umami:3000 (intern) */
  url: string;
  /** API-Schlüssel des Benutzers „cmx“ (deploy/services/stats/bootstrap.sh) */
  apiKey: string;
  /** Öffentliche Adresse des Zählskripts, https://stats.<Domain> */
  publicOrigin: string;
}

export interface ListmonkConfig {
  /** Ursprung für Abfragen, z. B. http://listmonk:9000 (intern) */
  url: string;
  /** API-Benutzer und Token von Listmonk (Authorization: token user:token) */
  user: string;
  token: string;
  /** Adresse der Listmonk-Oberfläche für den Browser ('' = keine Verweise) */
  publicUrl: string;
}

export interface FrigateConfig {
  /** Ursprung für Abfragen des Servers, z. B. http://frigate:5000 (intern) oder https://frigate.example.ch:8971 */
  url: string;
  /** Adresse der Frigate-Oberfläche für den Browser ('' = keine Verweise) */
  publicUrl: string;
  /** Anmeldung bei Frigate mit eingebauter Authentifizierung (Port 8971); null = ohne Anmeldung (interner Port 5000) */
  login: { user: string; password: string } | null;
}

export interface MonitoringConfig {
  /** Beszel-Hub (PocketBase-API) mit eigenem Benutzer (Rolle „readonly“ empfohlen) */
  beszel: { url: string; email: string; password: string } | null;
  /** Uptime Kuma: /metrics mit API-Schlüssel */
  uptimeKuma: { url: string; apiKey: string } | null;
  /**
   * Bereich Monitoring: Wazuh-Indexer (OpenSearch) nur lesend, Benutzer cmx-reader; ca = PEM der Wazuh-Stammzertifizierung.
   * api: Wazuh-API (Wazuh 5, Agentenstatus), Benutzer cmx-reader mit der Rolle agents_readonly; gleiche CA.
   * devices: Linux-PCs von Kunden (Regel 189), Benutzer cmx-geraete in Indexer und API: darf nur Aufträge an Agenten
   * schreiben, Anmeldetoken erstellen und Agenten der Gruppe cmx-geraete lesen und löschen.
   */
  wazuh?: { url: string; user: string; password: string; ca: string | null; api?: { url: string; user: string; password: string } | null; devices?: { user: string; password: string } | null } | null;
  /** FleetDM: Geräte pro Kunde (20.12.2026), API-Benutzer mit Rolle „observer“ (Token aus services/fleet/bootstrap.sh) */
  fleet?: { url: string; token: string } | null;
}

/**
 * Ursprung eines Dienstes der Installation: https; http nur ausserhalb der Produktion oder für interne
 * Dienstnamen ohne Punkt (Docker-Netz, z. B. http://beszel:8090). Ohne Pfad, Zugangsdaten oder Abfrage.
 */
export function serviceOrigin(raw: string | undefined, production: boolean): string | null {
  const v = (raw ?? '').trim().replace(/\/+$/, '');
  if (!v) return '';
  try {
    const u = new URL(v);
    if (u.username || u.password || u.search || u.hash || (u.pathname !== '/' && u.pathname !== '')) return null;
    if (u.protocol === 'https:') return u.origin;
    if (u.protocol === 'http:' && (!production || !u.hostname.includes('.'))) return u.origin;
    return null;
  } catch {
    return null;
  }
}

/**
 * Adresse einer Oberfläche für Verweise im Browser: https (http nur ausserhalb der Produktion), ohne Zugangsdaten.
 * Leer: bei https-Anbindung dieselbe Adresse, sonst keine Verweise.
 */
function publicLink(raw: string | undefined, name: string, serviceUrl: string, production: boolean): string {
  const v = (raw ?? '').trim().replace(/\/+$/, '');
  if (!v) return serviceUrl.startsWith('https://') ? serviceUrl : '';
  try {
    const u = new URL(v);
    if (!u.username && !u.password && !u.search && !u.hash && (u.protocol === 'https:' || (!production && u.protocol === 'http:'))) return `${u.origin}${u.pathname.replace(/\/+$/, '')}`;
  } catch {
    /* unten */
  }
  throw new ConfigError(`${name} muss eine https-Adresse ohne Zugangsdaten sein.`);
}

export interface OcrConfig {
  /** Verzeichnis mit pdfinfo, pdftotext, pdftoppm, tesseract (fester Pfad, nie PATH-Suche) */
  binDir: string;
  /** Tesseract-Sprachen, z. B. deu+eng */
  languages: string;
  /** Zeitgrenze je Dokument */
  timeoutSeconds: number;
}

export interface AiServerConfig {
  /** Ursprung, z. B. http://ollama:11434 (http nur intern) */
  url: string;
  /** freigegebenes Qwen-Modell, z. B. qwen2.5:1.5b */
  model: string;
  /** administrative Freigabe: SHA-256-Digest des Modells (ohne „sha256:“) */
  digest: string;
  /** optional: Bearer-Token für einen separaten KI-Server (nur über https) */
  token: string;
}

export interface OidcConfig {
  issuer: string;
  /**
   * Optional: interne Adresse desselben Pocket ID für Server-zu-Server-Aufrufe (Discovery, JWKS, Token),
   * z. B. http://pocket-id:1411 im gemeinsamen Docker-Netz. Der Browser nutzt weiter den öffentlichen Issuer.
   */
  internalUrl?: string;
  clientId: string;
  clientSecret: string;
  /** Pocket-ID-Gruppen → CMX-Rolle; ohne passende Gruppe kein Zugang. */
  groups: { admin: string; member: string; readonly: string };
  redirectUri: string;
  postLogoutRedirectUri: string;
}

/** Wert direkt oder aus Datei (Docker-Secrets: *_FILE). */
function secret(e: NodeJS.ProcessEnv, name: string): string | undefined {
  const file = e[`${name}_FILE`];
  if (file) return readFileSync(file, 'utf8').trim();
  return e[name];
}

export class ConfigError extends Error {}

export interface ForgejoConfig {
  /** Ursprung, z. B. https://git.cloudmeister.one */
  url: string;
  /** Token mit Rechten für Organisationen, Repos und Actions-Geheimnisse */
  token: string;
  /** Vorlage „owner/repo“ (Template-Repo) je Typ */
  template: string;
  wordpressTemplate: string;
  /** nur lesendes Paket-Token (read:package) für die Hosting-Server */
  deployToken: string;
  /** Paket-Token zum Hochladen der Builds (write:package); CMX setzt es je Repo als Actions-Geheimnis CMX_PACKAGE_TOKEN ('' = selbst setzen) */
  packageToken: string;
}

function bool(v: string | undefined, def: boolean): boolean {
  if (v === undefined || v === '') return def;
  if (/^(1|true|yes|on)$/i.test(v)) return true;
  if (/^(0|false|no|off)$/i.test(v)) return false;
  throw new ConfigError(`Ungültiger Wahrheitswert: ${v}`);
}

function int(v: string | undefined, def: number, name: string): number {
  if (v === undefined || v === '') return def;
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) throw new ConfigError(`${name} muss eine positive Ganzzahl sein.`);
  return n;
}

/** Whisper-Dienst: reiner Ursprung wie bei der KI (http nur intern), sonst null = keine Transkripte */
function whisperUrl(raw: string | undefined): string | null {
  if (!raw?.trim()) return null;
  const url = aiOrigin(raw);
  if (!url) throw new ConfigError('CMX_WHISPER_URL muss ein reiner Ursprung sein (http nur intern, z. B. http://whisper:8080).');
  return url;
}

export function loadConfig(e: NodeJS.ProcessEnv = process.env): ServerConfig {
  const env = (e.NODE_ENV === 'production' ? 'production' : e.NODE_ENV === 'test' ? 'test' : 'development') as ServerConfig['env'];
  const databaseUrl = secret(e, 'CMX_DATABASE_URL') ?? '';
  if (!databaseUrl) throw new ConfigError('CMX_DATABASE_URL(_FILE) fehlt.');
  const publicOrigin = (e.CMX_PUBLIC_ORIGIN ?? (env === 'production' ? '' : 'http://localhost:5173')).replace(/\/$/, '');
  if (!publicOrigin) throw new ConfigError('CMX_PUBLIC_ORIGIN fehlt.');
  const devLogin = bool(e.CMX_DEV_LOGIN, false);
  if (env === 'production' && devLogin) throw new ConfigError('CMX_DEV_LOGIN ist im Produktionsmodus verboten.');
  const cookieSecure = bool(e.CMX_COOKIE_SECURE, true);
  if (env === 'production' && !cookieSecure) throw new ConfigError('CMX_COOKIE_SECURE=false ist im Produktionsmodus verboten.');
  if (env === 'production' && !publicOrigin.startsWith('https://')) throw new ConfigError('CMX_PUBLIC_ORIGIN muss in Produktion https verwenden.');
  const issuer = e.CMX_OIDC_ISSUER?.replace(/\/$/, '');
  let oidc: OidcConfig | null = null;
  if (issuer) {
    const clientId = e.CMX_OIDC_CLIENT_ID ?? '';
    const clientSecret = secret(e, 'CMX_OIDC_CLIENT_SECRET') ?? '';
    if (!clientId || !clientSecret) throw new ConfigError('CMX_OIDC_CLIENT_ID und CMX_OIDC_CLIENT_SECRET(_FILE) sind erforderlich.');
    if (env === 'production' && !issuer.startsWith('https://')) throw new ConfigError('CMX_OIDC_ISSUER muss in Produktion https verwenden.');
    const internalUrl = e.CMX_OIDC_INTERNAL_URL?.replace(/\/$/, '') || undefined;
    if (internalUrl && !/^https?:\/\/[^/?#@]+$/.test(internalUrl)) throw new ConfigError('CMX_OIDC_INTERNAL_URL muss eine reine http(s)-Adresse ohne Pfad sein.');
    oidc = {
      issuer,
      internalUrl,
      clientId,
      clientSecret,
      groups: { admin: e.CMX_OIDC_GROUP_ADMIN ?? 'cmx_admin', member: e.CMX_OIDC_GROUP_MEMBER ?? 'cmx_member', readonly: e.CMX_OIDC_GROUP_READONLY ?? 'cmx_readonly' },
      redirectUri: `${publicOrigin}/auth/callback`,
      postLogoutRedirectUri: `${publicOrigin}/`,
    };
  }
  if (env === 'production' && !oidc) throw new ConfigError('Pocket ID (CMX_OIDC_ISSUER …) muss in Produktion konfiguriert sein.');
  const keyB64 = secret(e, 'CMX_INSTANCE_KEY');
  let instanceKey: Buffer | null = null;
  if (keyB64) {
    instanceKey = Buffer.from(keyB64, 'base64');
    if (instanceKey.length !== 32) throw new ConfigError('CMX_INSTANCE_KEY muss 32 Byte (Base64) lang sein.');
  }
  if (env === 'production' && !instanceKey) throw new ConfigError('CMX_INSTANCE_KEY(_FILE) muss in Produktion gesetzt sein.');
  const serviceLinks = loadServiceLinks(e);
  const meetUrl = meetOrigin(e.CMX_MEET_URL, env !== 'production');
  if (e.CMX_MEET_URL?.trim() && !meetUrl) throw new ConfigError('CMX_MEET_URL muss ein reiner https-Ursprung sein (z. B. https://meet.example.ch).');
  const meetApi = (e.CMX_MEET_API_URL ?? '').trim().replace(/\/+$/, '');
  const meetHost = meetApi ? { url: meetApi, apiKey: (e.CMX_MEET_API_KEY ?? '').trim(), user: (e.CMX_MEET_HOST_USER ?? '').trim(), password: (e.CMX_MEET_HOST_PASSWORD ?? '').trim() } : null;
  if (meetHost && (!/^https?:\/\/[a-z0-9.-]+(:\d+)?$/i.test(meetHost.url) || !meetHost.apiKey || !meetHost.user || !meetHost.password)) throw new ConfigError('Für den Gastgeber-Zugang zu MiroTalk sind CMX_MEET_API_URL, CMX_MEET_API_KEY, CMX_MEET_HOST_USER und CMX_MEET_HOST_PASSWORD erforderlich.');
  let ai: AiServerConfig | null = null;
  if (e.CMX_AI_URL?.trim()) {
    const url = aiOrigin(e.CMX_AI_URL);
    if (!url) throw new ConfigError('CMX_AI_URL muss ein reiner Ursprung sein (http nur intern, z. B. http://ollama:11434; sonst https).');
    const model = (e.CMX_AI_MODEL ?? '').trim();
    if (!AI_MODEL_RE.test(model)) throw new ConfigError('CMX_AI_MODEL muss ein getaggtes Qwen-Modell sein (z. B. qwen2.5:1.5b).');
    const digest = (e.CMX_AI_MODEL_DIGEST ?? '').trim().replace(/^sha256:/, '').toLowerCase();
    if (!AI_DIGEST_RE.test(digest)) throw new ConfigError('CMX_AI_MODEL_DIGEST (64 Hex-Zeichen) gibt das Modell frei; ohne Freigabe keine KI.');
    const token = (secret(e, 'CMX_AI_TOKEN') ?? '').trim();
    if (token && !url.startsWith('https://')) throw new ConfigError('CMX_AI_TOKEN wird nur über https gesendet.');
    ai = { url, model, digest, token };
  }
  const sitescanUrl = (e.CMX_SITESCAN_URL ?? '').trim().replace(/\/+$/, '') || null;
  if (sitescanUrl && !/^http:\/\/[a-z0-9.-]+(:\d+)?$/i.test(sitescanUrl)) throw new ConfigError('CMX_SITESCAN_URL muss ein interner Ursprung sein (z. B. http://sitescan:8090).');
  const clamav = /^([a-z0-9.-]+):(\d{1,5})$/i.exec((e.CMX_CLAMAV ?? '').trim());
  if (e.CMX_CLAMAV?.trim() && !clamav) throw new ConfigError('CMX_CLAMAV muss «Host:Port» sein (z. B. clamav:3310).');
  const ocrLanguages = (e.CMX_OCR_LANGUAGES ?? 'deu+eng').trim();
  if (!/^[a-z]{3}(?:_[a-z]{3,4})?(?:\+[a-z]{3}(?:_[a-z]{3,4})?){0,9}$/.test(ocrLanguages)) throw new ConfigError('CMX_OCR_LANGUAGES: Tesseract-Sprachen wie deu+eng.');
  const ocrTimeout = int(e.CMX_OCR_TIMEOUT_SECONDS, 900, 'CMX_OCR_TIMEOUT_SECONDS');
  if (ocrTimeout < 10 || ocrTimeout > 3600) throw new ConfigError('CMX_OCR_TIMEOUT_SECONDS muss zwischen 10 und 3600 liegen.');
  const ocrBinDir = (e.CMX_OCR_BIN_DIR ?? '/usr/bin').trim();
  if (!ocrBinDir.startsWith('/')) throw new ConfigError('CMX_OCR_BIN_DIR muss ein absoluter Pfad sein.');
  const smslyUrl = (e.CMX_SMSLY_URL ?? 'https://app.smsly.ch/api/v1').trim().replace(/\/+$/, '');
  if (!/^https:\/\/[a-z0-9.-]+(:\d+)?(\/[\w./-]*)?$/i.test(smslyUrl) && !(env !== 'production' && /^http:\/\/[a-z0-9.-]+(:\d+)?(\/[\w./-]*)?$/i.test(smslyUrl)))
    throw new ConfigError('CMX_SMSLY_URL muss eine https-Adresse ohne Zugangsdaten sein.');
  // Phase 6: Beszel / Uptime Kuma (alle drei bzw. beide Angaben nötig)
  const beszelUrl = serviceOrigin(e.CMX_BESZEL_URL, env === 'production');
  if (beszelUrl === null) throw new ConfigError('CMX_BESZEL_URL muss ein https-Ursprung sein (http nur für interne Dienstnamen, z. B. http://beszel:8090).');
  const beszelEmail = (e.CMX_BESZEL_EMAIL ?? '').trim();
  const beszelPassword = secret(e, 'CMX_BESZEL_PASSWORD') ?? '';
  if (beszelUrl && (!beszelEmail || !beszelPassword)) throw new ConfigError('Für Beszel sind CMX_BESZEL_EMAIL und CMX_BESZEL_PASSWORD(_FILE) erforderlich.');
  const kumaUrl = serviceOrigin(e.CMX_UPTIME_KUMA_URL, env === 'production');
  if (kumaUrl === null) throw new ConfigError('CMX_UPTIME_KUMA_URL muss ein https-Ursprung sein (http nur für interne Dienstnamen, z. B. http://uptime-kuma:3001).');
  const kumaKey = secret(e, 'CMX_UPTIME_KUMA_API_KEY') ?? '';
  if (kumaUrl && !kumaKey) throw new ConfigError('Für Uptime Kuma ist CMX_UPTIME_KUMA_API_KEY(_FILE) erforderlich.');
  const wazuhUrl = serviceOrigin(e.CMX_WAZUH_INDEXER_URL, env === 'production');
  if (wazuhUrl === null) throw new ConfigError('CMX_WAZUH_INDEXER_URL muss ein https-Ursprung sein, z. B. https://wazuh.indexer:9200.');
  const wazuhUser = (e.CMX_WAZUH_INDEXER_USER ?? '').trim();
  const wazuhPassword = secret(e, 'CMX_WAZUH_INDEXER_PASSWORD') ?? '';
  if (wazuhUrl && (!wazuhUser || !wazuhPassword)) throw new ConfigError('Für Wazuh sind CMX_WAZUH_INDEXER_USER und CMX_WAZUH_INDEXER_PASSWORD(_FILE) erforderlich.');
  const wazuhCaFile = (e.CMX_WAZUH_INDEXER_CA_FILE ?? '').trim();
  const wazuhApiUrl = serviceOrigin(e.CMX_WAZUH_API_URL, env === 'production');
  if (wazuhApiUrl === null) throw new ConfigError('CMX_WAZUH_API_URL muss ein https-Ursprung sein, z. B. https://wazuh.manager:55000.');
  const wazuhApiUser = (e.CMX_WAZUH_API_USER ?? '').trim();
  const wazuhApiPassword = secret(e, 'CMX_WAZUH_API_PASSWORD') ?? '';
  if (wazuhApiUrl && (!wazuhApiUser || !wazuhApiPassword)) throw new ConfigError('Für die Wazuh-API sind CMX_WAZUH_API_USER und CMX_WAZUH_API_PASSWORD(_FILE) erforderlich.');
  // Linux-PCs (Regel 189): ohne Kennwort (Einrichtung noch nicht gelaufen) gibt es die Karte am Gerät nicht, kein Startfehler
  const devicesPassword = (secret(e, 'CMX_WAZUH_DEVICES_PASSWORD') ?? '').trim();
  // FleetDM: ohne Token (Einrichtung noch nicht gelaufen) nur Erreichbarkeit wie bisher, kein Startfehler
  const fleetUrl = serviceOrigin(e.CMX_FLEET_URL, env === 'production');
  if (fleetUrl === null) throw new ConfigError('CMX_FLEET_URL muss ein https-Ursprung sein (http nur für interne Dienstnamen, z. B. http://fleet:8080).');
  const fleetToken = (secret(e, 'CMX_FLEET_TOKEN') ?? '').trim();
  if (fleetToken && !/^[A-Za-z0-9+/=_-]{16,512}$/.test(fleetToken)) throw new ConfigError('CMX_FLEET_TOKEN muss ein API-Token aus FleetDM sein.');
  const monitoring: MonitoringConfig = {
    beszel: beszelUrl ? { url: beszelUrl, email: beszelEmail, password: beszelPassword } : null,
    uptimeKuma: kumaUrl ? { url: kumaUrl, apiKey: kumaKey } : null,
    wazuh: wazuhUrl
      ? { url: wazuhUrl, user: wazuhUser, password: wazuhPassword, ca: wazuhCaFile ? readFileSync(wazuhCaFile, 'utf8') : null, api: wazuhApiUrl ? { url: wazuhApiUrl, user: wazuhApiUser, password: wazuhApiPassword } : null, devices: wazuhApiUrl && devicesPassword ? { user: 'cmx-geraete', password: devicesPassword } : null }
      : null,
    fleet: fleetUrl && fleetToken ? { url: fleetUrl, token: fleetToken } : null,
  };
  // Phase 6: Frigate (Video)
  const frigateUrl = serviceOrigin(e.CMX_FRIGATE_URL, env === 'production');
  if (frigateUrl === null) throw new ConfigError('CMX_FRIGATE_URL muss ein https-Ursprung sein (http nur für interne Dienstnamen, z. B. http://frigate:5000).');
  const frigateUser = (e.CMX_FRIGATE_USER ?? '').trim();
  const frigatePassword = secret(e, 'CMX_FRIGATE_PASSWORD') ?? '';
  if (!!frigateUser !== !!frigatePassword) throw new ConfigError('Für die Anmeldung bei Frigate sind CMX_FRIGATE_USER und CMX_FRIGATE_PASSWORD(_FILE) gemeinsam erforderlich.');
  const frigatePublic = publicLink(e.CMX_FRIGATE_PUBLIC_URL, 'CMX_FRIGATE_PUBLIC_URL', frigateUrl, env === 'production');
  const frigate: FrigateConfig | null = frigateUrl ? { url: frigateUrl, publicUrl: frigatePublic, login: frigateUser ? { user: frigateUser, password: frigatePassword } : null } : null;
  const rdHost = (e.CMX_RUSTDESK_HOST ?? '').trim().toLowerCase();
  if (rdHost && !RUSTDESK_HOST_RE.test(rdHost)) throw new ConfigError('CMX_RUSTDESK_HOST muss ein Hostname (z. B. remote.example.ch) oder eine IPv4-Adresse sein.');
  const rdInternal = (e.CMX_RUSTDESK_INTERNAL ?? 'rustdesk-hbbs').trim();
  if (!/^[a-z0-9.-]{1,253}$/i.test(rdInternal)) throw new ConfigError('CMX_RUSTDESK_INTERNAL muss ein Hostname sein.');
  // Newsletter: Listmonk mit API-Benutzer (von services/setup.sh angelegt)
  const lmUrl = serviceOrigin(e.CMX_LISTMONK_URL, env === 'production');
  if (lmUrl === null) throw new ConfigError('CMX_LISTMONK_URL muss ein https-Ursprung sein (http nur für interne Dienstnamen, z. B. http://listmonk:9000).');
  const lmUser = (e.CMX_LISTMONK_USER ?? '').trim();
  const lmToken = (secret(e, 'CMX_LISTMONK_TOKEN') ?? '').trim();
  // ohne Token (Dienst gestartet, Einrichtung noch nicht gelaufen): nicht angebunden statt Startfehler
  if (lmUrl && lmToken && !lmUser) throw new ConfigError('Für Listmonk ist CMX_LISTMONK_USER erforderlich.');
  if (lmUser && !/^[a-z0-9._-]{3,64}$/i.test(lmUser)) throw new ConfigError('CMX_LISTMONK_USER muss ein Benutzername sein.');
  const listmonk: ListmonkConfig | null = lmUrl && lmToken ? { url: lmUrl, user: lmUser, token: lmToken, publicUrl: publicLink(e.CMX_LISTMONK_PUBLIC_URL, 'CMX_LISTMONK_PUBLIC_URL', lmUrl, env === 'production') } : null;
  // Besucherstatistik: Umami. Ohne Schlüssel oder Adresse (Einrichtung noch nicht gelaufen) nicht angebunden statt Startfehler
  const umUrl = serviceOrigin(e.CMX_UMAMI_URL, env === 'production');
  if (umUrl === null) throw new ConfigError('CMX_UMAMI_URL muss ein https-Ursprung sein (http nur für interne Dienstnamen, z. B. http://umami:3000).');
  const umKey = (secret(e, 'CMX_UMAMI_API_KEY') ?? '').trim();
  const umHost = loadServiceLinks(e).visitors;
  const umami: UmamiConfig | null = umUrl && umKey && umHost ? { url: umUrl, apiKey: umKey, publicOrigin: umHost } : null;
  // Modul „Websites“: Forgejo
  const fgUrl = serviceOrigin(e.CMX_FORGEJO_URL, env === 'production');
  if (fgUrl === null) throw new ConfigError('CMX_FORGEJO_URL muss ein https-Ursprung sein, z. B. https://git.cloudmeister.one.');
  const fgToken = (secret(e, 'CMX_FORGEJO_TOKEN') ?? '').trim();
  const fgDeploy = (secret(e, 'CMX_FORGEJO_DEPLOY_TOKEN') ?? '').trim();
  const fgTemplate = (e.CMX_FORGEJO_TEMPLATE ?? 'cmx/astro-starter').trim();
  const fgWordpress = (e.CMX_FORGEJO_TEMPLATE_WORDPRESS ?? 'cmx/wordpress-starter').trim();
  const fgPackage = (secret(e, 'CMX_FORGEJO_PACKAGE_TOKEN') ?? '').trim();
  if (fgPackage && !/^[A-Za-z0-9]{20,100}$/.test(fgPackage)) throw new ConfigError('CMX_FORGEJO_PACKAGE_TOKEN muss ein Zugriffstoken aus Forgejo sein.');
  const fgRe = /^[A-Za-z0-9]{20,100}$/;
  if ((fgToken && !fgRe.test(fgToken)) || (fgDeploy && !fgRe.test(fgDeploy)))
    throw new ConfigError('CMX_FORGEJO_TOKEN und CMX_FORGEJO_DEPLOY_TOKEN müssen Zugriffstoken aus Forgejo sein.');
  // Noch keine Tokens (z. B. während services/setup.sh Forgejo erst einrichtet): ohne Forgejo starten statt die ganze
  // Anwendung – und damit Caddy und alle Dienste dahinter – anzuhalten. Websites melden dann „nicht eingerichtet“.
  const fgReady = !!fgUrl && fgRe.test(fgToken) && fgRe.test(fgDeploy);
  if (fgUrl && !fgReady) console.warn('[config] Forgejo noch ohne Zugriffstoken (CMX_FORGEJO_TOKEN, CMX_FORGEJO_DEPLOY_TOKEN) – Modul „Websites“ vorerst ohne Forgejo.');
  for (const [k, v] of [['CMX_FORGEJO_TEMPLATE', fgTemplate], ['CMX_FORGEJO_TEMPLATE_WORDPRESS', fgWordpress]] as const)
    if (!/^[a-z0-9][a-z0-9._-]{0,99}\/[a-z0-9][a-z0-9._-]{0,99}$/.test(v)) throw new ConfigError(`${k} muss „owner/repo“ sein.`);
  const forgejo: ForgejoConfig | null = fgReady ? { url: fgUrl!, token: fgToken, template: fgTemplate, wordpressTemplate: fgWordpress, deployToken: fgDeploy, packageToken: fgPackage } : null;
  return {
    env,
    port: int(e.CMX_PORT, 8080, 'CMX_PORT'),
    host: e.CMX_HOST ?? '127.0.0.1',
    databaseUrl,
    publicOrigin,
    sessionHours: int(e.CMX_SESSION_HOURS, 8, 'CMX_SESSION_HOURS'),
    cookieSecure,
    storageDir: e.CMX_STORAGE_DIR ?? './var/storage',
    sitesDir: e.CMX_SITES_DIR || null,
    maxUploadBytes: int(e.CMX_MAX_UPLOAD_BYTES, 50 * 1024 * 1024, 'CMX_MAX_UPLOAD_BYTES'),
    maxJsonBytes: int(e.CMX_MAX_JSON_BYTES, 2 * 1024 * 1024, 'CMX_MAX_JSON_BYTES'),
    devLogin,
    trustProxy: bool(e.CMX_TRUST_PROXY, false),
    oidc,
    instanceKey,
    meetUrl,
    meetHost,
    serviceLinks,
    installNotesFile: e.CMX_INSTALL_NOTES_FILE?.trim() || null,
    updateDir: e.CMX_UPDATE_DIR?.trim() || null,
    hostsecDir: e.CMX_HOSTSEC_DIR?.trim() || null,
    meetRecDir: e.CMX_MEET_REC_DIR?.trim() || null,
    whisperUrl: whisperUrl(e.CMX_WHISPER_URL),
    shopOrigin: shopOrigin(e.CMX_SHOP_ORIGIN, env),
    helpOrigin: shopOrigin(e.CMX_HELP_ORIGIN, env, 'CMX_HELP_ORIGIN', 'https://help.example.ch'),
    helpShell: e.CMX_HELP_SHELL?.trim() || 'web/index.html',
    cardOrigin: /\.invalid(:\d+)?$/.test((e.CMX_CARD_ORIGIN ?? '').trim()) ? null : shopOrigin(e.CMX_CARD_ORIGIN, env, 'CMX_CARD_ORIGIN', 'https://karte.example.ch'),
    portalOrigin: /\.invalid(:\d+)?$/.test((e.CMX_PORTAL_ORIGIN ?? '').trim()) ? null : shopOrigin(e.CMX_PORTAL_ORIGIN, env, 'CMX_PORTAL_ORIGIN', 'https://portal.example.ch'),
    // forms.invalid = Dienst nicht eingerichtet (Vorgabe der Compose-Datei)
    formsOrigin: /\.invalid(:\d+)?$/.test((e.CMX_FORMS_ORIGIN ?? '').trim()) ? null : shopOrigin(e.CMX_FORMS_ORIGIN, env, 'CMX_FORMS_ORIGIN', 'https://forms.example.ch'),
    payrexxApi: payrexxApi(e.CMX_PAYREXX_API, env),
    mailProvisionFile: e.CMX_MAIL_PROVISION_FILE?.trim() || null,
    serviceVersions: installedVersions(e.CMX_SERVICE_IMAGES),
    ai,
    sitescanUrl,
    clamav: clamav ? { host: clamav[1]!, port: Number(clamav[2]) } : null,
    mcpExternal: ['1', 'true', 'yes'].includes((e.CMX_MCP_EXTERNAL ?? '').trim().toLowerCase()),
    ocr: { binDir: ocrBinDir, languages: ocrLanguages, timeoutSeconds: ocrTimeout },
    smslyUrl,
    termix: loadTermixConfig(e),
    kopia: e.CMX_KOPIA === '1',
    monitoring,
    frigate,
    forgejo,
    listmonk,
    umami,
    hostingMonitor: (
      [
        ['BESZEL_URL', e.CMX_HOSTING_BESZEL_URL],
        ['BESZEL_KEY', secret(e, 'CMX_HOSTING_BESZEL_KEY')],
        ['BESZEL_TOKEN', secret(e, 'CMX_HOSTING_BESZEL_TOKEN')],
        ['WAZUH_ENROLLMENT_TOKEN', secret(e, 'CMX_HOSTING_WAZUH_TOKEN')],
        ['PATCHMON_URL', e.CMX_HOSTING_PATCHMON_URL],
        ['PATCHMON_ENROLL_KEY', secret(e, 'CMX_HOSTING_PATCHMON_ENROLL_KEY')],
        ['PATCHMON_ENROLL_SECRET', secret(e, 'CMX_HOSTING_PATCHMON_ENROLL_SECRET')],
        ['FLEET_URL', e.CMX_HOSTING_FLEET_URL],
        ['FLEET_ENROLL_SECRET', secret(e, 'CMX_HOSTING_FLEET_ENROLL_SECRET')],
        // NetBird (VPN, 20.12.2026): Hosting-Server treten dem Netz bei; SSH danach nur über NetBird und die Notzugang-IPs
        ['NETBIRD_URL', e.CMX_HOSTING_NETBIRD_URL],
        ['NETBIRD_SETUP_KEY', secret(e, 'CMX_HOSTING_NETBIRD_SETUP_KEY')],
        ['SSH_ALLOW', e.CMX_HOSTING_SSH_ALLOW],
      ] as const
    )
      .filter(([, v]) => !!v?.trim())
      .map(([k, v]) => `${k}=${v!.trim()}`)
      .filter((l) => /^[A-Z_]+=[^\x00-\x1f\x7f'"`$\\]{1,500}$/.test(l)),
    rustdesk: rdHost ? { host: rdHost, keyFile: (e.CMX_RUSTDESK_KEY_FILE ?? '/data/rustdesk/id_ed25519.pub').trim(), internal: rdInternal } : null,
  };
}

/** Herkunft des Shops: nur Schema und Host (https; http nur ausserhalb Produktion) */
function shopOrigin(v: string | undefined, env: ServerConfig['env'], name = 'CMX_SHOP_ORIGIN', example = 'https://shop.example.ch'): string | null {
  const t = (v ?? '').trim().replace(/\/$/, '');
  if (!t) return null;
  const re = env === 'production' ? /^https:\/\/[a-z0-9.-]+(:\d{1,5})?$/ : /^https?:\/\/[a-z0-9.-]+(:\d{1,5})?$/;
  if (!re.test(t)) throw new ConfigError(`${name} muss eine Herkunft wie ${example} sein.`);
  return t;
}
function payrexxApi(v: string | undefined, env: ServerConfig['env']): string {
  const t = (v ?? '').trim().replace(/\/$/, '');
  if (!t) return 'https://api.payrexx.com/v1.0';
  if (!(t.startsWith('https://') || (env !== 'production' && t.startsWith('http://')))) throw new ConfigError('CMX_PAYREXX_API muss https verwenden.');
  return t;
}

/** Umgebungsvariable je Footer-Dienst (gesetzt von deploy/services/setup.sh) */
export const SERVICE_HOST_ENV: Record<IntegrationServiceKey, string> = {
  uptime: 'CMX_UPTIME_HOST',
  servers: 'CMX_BESZEL_HOST',
  patch: 'CMX_PATCHMON_HOST',
  security: 'CMX_WAZUH_HOST',
  devices: 'CMX_FLEET_HOST',
  terminal: 'CMX_TERMIX_HOST',
  meet: 'CMX_MEET_HOST',
  video: 'CMX_FRIGATE_HOST',
  mail: 'CMX_MAIL_HOST',
  webmail: 'CMX_WEBMAIL_HOST',
  newsletter: 'CMX_NEWSLETTER_HOST',
  visitors: 'CMX_STATS_HOST',
};
const SERVICE_HOST_RE = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/** Nur reine Hostnamen (kein Schema, Pfad, Port); Platzhalter *.invalid gelten als nicht eingerichtet. */
/** Einstiegspfad je Dienst: Mail-Symbol im Footer führt in die Verwaltung von Stalwart, nicht zur Konto-Anmeldung (16.12.2026). */
const SERVICE_PATH: Partial<Record<IntegrationServiceKey, string>> = { mail: '/admin', newsletter: '/admin' };

export function loadServiceLinks(e: NodeJS.ProcessEnv): Partial<Record<IntegrationServiceKey, string>> {
  const out: Partial<Record<IntegrationServiceKey, string>> = {};
  for (const [key, name] of Object.entries(SERVICE_HOST_ENV) as [IntegrationServiceKey, string][]) {
    const host = (e[name] ?? '').trim().toLowerCase();
    if (!host || host.endsWith('.invalid')) continue;
    if (!SERVICE_HOST_RE.test(host)) throw new ConfigError(`${name} muss ein reiner Hostname sein (z. B. uptime.example.ch).`);
    out[key] = `https://${host}${SERVICE_PATH[key] ?? ''}`;
  }
  return out;
}
