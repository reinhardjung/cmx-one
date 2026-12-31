/**
 * Hosting-Server (Entscheid 16.12.2026): Ein Server betreibt Astro und WordPress nebeneinander. CMX bereitet ihn über
 * das Termix-Plugin vor (cmx-host-bootstrap.sh) und spricht danach nur noch über /srv/cmx/bin/cmx-instance mit ihm.
 * Das Kennwort der Erstanmeldung wird nur einmal durchgereicht und nie gespeichert.
 */
import type { Id, IsoDateTime } from './common';

export type HostingStepState = 'running' | 'ok' | 'fail' | 'warn';
/** eine Zeile des Fortschritts (JSON-Zeile des Skripts) */
export interface HostingStep {
  step: string;
  state: HostingStepState;
  msg: string;
}
export type HostingRunKind = 'bootstrap' | 'create' | 'deploy' | 'promote' | 'rollback' | 'backup' | 'remove' | 'agents' | 'export' | 'restore';
export interface HostingRun {
  id: Id;
  kind: HostingRunKind;
  /** Server-Name bzw. Domain der Instanz */
  target: string;
  state: 'running' | 'ok' | 'fail' | 'interrupted';
  steps: HostingStep[];
  error: string | null;
  /** Anlegen endete mit „Wartet auf DNS“: DNS oder Zertifikat noch nicht bereit, „Erneut prüfen“ setzt fort */
  waitingDns?: boolean;
  startedAt: IsoDateTime;
  finishedAt: IsoDateTime | null;
}
export type HostingState = 'none' | 'running' | 'ready' | 'failed';
export interface ServerHosting {
  /** Termix mit CMX-Zugang eingerichtet */
  configured: boolean;
  state: HostingState;
  ipv6: string;
  os: string | null;
  bootstrapVersion: string | null;
  /** aus /srv/cmx/state.json, z. B. ["astro", "wordpress"] */
  capabilities: string[];
  fingerprint: string | null;
  run: HostingRun | null;
}
export interface ServerPrepareInput {
  ipv6?: string;
  /** Benutzer der Erstanmeldung (meist root) */
  username: string;
  /** nur für die Erstanmeldung, nie gespeichert; leer = Wiederholung mit vorhandenem CMX-Schlüssel */
  password?: string;
  /** ein öffentlicher Schlüssel pro Zeile */
  publicKeys: string;
  /** bestätigter Host-Schlüssel (SHA256:…) */
  fingerprint?: string;
}
export type ServerPrepareResult = { state: 'confirm'; fingerprint: string } | { state: 'started'; hosting: ServerHosting };
export interface HostingServerOption {
  id: Id;
  name: string;
}
export interface InstanceHosting {
  serverReady: boolean;
  run: HostingRun | null;
  /** von der KI angefragtes Entfernen wartet auf Bestätigung durch einen Menschen */
  removalRequestedAt: IsoDateTime | null;
  /** Temp-Domain (Stage) unter der Domain des Hosting-Servers, z. B. www-kunde-ch.blumio.ch; null = ohne Stage */
  stageDomain: string | null;
  /** seit wann die gewünschte Domain live ist (erstes „Auf Live übernehmen“); null = noch nicht live */
  liveAt: IsoDateTime | null;
  /** es gibt eine frühere Fassung zum Zurücksetzen (WordPress: erst ab der zweiten generierten) */
  rollback: boolean;
}

/**
 * Temp-Domain (Entscheid 20.12.2026): gewünschte Domain mit Bindestrichen statt Punkten, direkt unter der Domain des
 * Hosting-Servers (aus dem Namen „Domain · Hosting“). null, wenn das Label zu lang wäre (max. 63 Zeichen).
 */
export function stageDomainFor(domain: string, serverDomain: string): string | null {
  const label = domain.trim().toLowerCase().replace(/\./g, '-');
  if (!label || label.length > 63 || !serverDomain) return null;
  const d = `${label}.${serverDomain.toLowerCase()}`;
  return d.length <= 253 ? d : null;
}

/** DNS-Prüfung beim zuständigen Nameserver (cmx-dns-check), nur IPv4 */
export type DnsStatus = 'ok' | 'teilweise' | 'falsch' | 'fehlt' | 'fehler';
export interface DnsNameserverAnswer {
  ns: string;
  ip: string;
  a: string[];
  cname: string | null;
  ok: boolean;
  note?: string;
}
export interface DnsPublicAnswer {
  resolver: string;
  a: string[];
  /** Sekunden, die der öffentliche Resolver den Stand noch im Cache hält */
  ttlRest: number | null;
}
export interface DnsCheck {
  domain: string;
  expected: string;
  status: DnsStatus;
  zone: string;
  /** TTL beim zuständigen Nameserver (Sekunden) */
  ttl: number;
  authoritative: DnsNameserverAnswer[];
  public: DnsPublicAnswer[];
}
export interface InstanceDns {
  domain: string;
  /** öffentliche IPv4 des Servers */
  expected: string;
  /** schlechtester Stand über alle Namen der Instanz */
  status: DnsStatus;
  checks: DnsCheck[];
  checkedAt: IsoDateTime;
}
/** Ab dieser TTL (Sekunden) rät CMX, sie vor einem Umzug zu senken */
export const DNS_HIGH_TTL = 300;

/** Name nach dem Schema „Domain · Typ“ */
export const HOSTING_NAME_RE = /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63} · \S.{0,60}$/;
const PUBKEY_RE = /^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp(256|384|521)|sk-ssh-ed25519@openssh\.com|sk-ecdsa-sha2-nistp256@openssh\.com) [A-Za-z0-9+/]{40,1000}={0,2}( [^\x00-\x1f\x7f]{0,200})?$/;
const IPV4_RE = /^((25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(25[0-5]|2[0-4]\d|1?\d?\d)$/;

/** Öffentliche Schlüssel (einer pro Zeile) prüfen; leere Zeilen werden übersprungen */
export function parsePublicKeys(text: string): { keys: string[]; errors: string[] } {
  const keys: string[] = [];
  const errors: string[] = [];
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    if (!line) return;
    if (PUBKEY_RE.test(line)) keys.includes(line) || keys.push(line);
    else errors.push(`Zeile ${i + 1}: kein gültiger öffentlicher SSH-Schlüssel.`);
  });
  if (keys.length > 20) errors.push('Höchstens 20 Schlüssel.');
  return { keys, errors };
}
export const isIpv4 = (v: string) => IPV4_RE.test(v.trim());
export function isIpv6(v: string): boolean {
  const s = v.trim();
  if (!/^[0-9a-f:]{2,39}$/i.test(s)) return false;
  const halves = s.split('::');
  if (halves.length > 2) return false;
  const groups = (h: string) => (h === '' ? [] : h.split(':'));
  const a = groups(halves[0]!);
  const b = halves.length === 2 ? groups(halves[1]!) : [];
  if ([...a, ...b].some((g) => !/^[0-9a-f]{1,4}$/i.test(g))) return false;
  return halves.length === 2 ? a.length + b.length < 8 : a.length === 8;
}
/** Typ aus der Nachschlagetabelle „Instanztypen“ → Fähigkeit des Servers */
export const capabilityOf = (type: string) => type.trim().toLowerCase();
/** Domain aus dem Namen „Domain · Typ“ */
export const hostingDomain = (name: string) => (HOSTING_NAME_RE.test(name) ? name.split(' · ')[0]! : null);

export interface PrepareIssue {
  field: 'name' | 'ipAddress' | 'ipv6' | 'username' | 'password' | 'publicKeys';
  message: string;
}
export function prepareIssues(server: { name: string; ipAddress: string }, input: ServerPrepareInput, firstLogin: boolean): PrepareIssue[] {
  const e: PrepareIssue[] = [];
  if (!HOSTING_NAME_RE.test(server.name)) e.push({ field: 'name', message: 'Name nach dem Schema „Domain · Typ“, z. B. „kunde.ch · Hosting“.' });
  if (!isIpv4(server.ipAddress)) e.push({ field: 'ipAddress', message: 'IPv4-Adresse ist erforderlich.' });
  if (input.ipv6 && !isIpv6(input.ipv6)) e.push({ field: 'ipv6', message: 'Ungültige IPv6-Adresse.' });
  if (!/^[a-z_][a-z0-9_-]{0,31}$/.test(input.username)) e.push({ field: 'username', message: 'Ungültiger Benutzer.' });
  if (firstLogin && !input.password) e.push({ field: 'password', message: 'Kennwort für die Erstanmeldung eingeben.' });
  if (input.password && input.password.length > 1024) e.push({ field: 'password', message: 'Kennwort zu lang.' });
  const k = parsePublicKeys(input.publicKeys);
  for (const m of k.errors) e.push({ field: 'publicKeys', message: m });
  if (firstLogin && !k.errors.length && !k.keys.length) e.push({ field: 'publicKeys', message: 'Mindestens einen öffentlichen Schlüssel eingeben.' });
  return e;
}
