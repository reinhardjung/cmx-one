/**
 * Netzwerkdokumentation aus cmx-netscan (Reiny 20.12.2026): macht aus der inventur.json (bzw. der ZIP-Datei von
 * cmx-netscan.sh) die Netzwerkdokumentation im CLOUD-Meister-Look – Netzwerkplan, eine Seite pro Zone (max. 9 Karten)
 * und Sicherheits-Check nach festen Regeln. Übertragung des Skills „netscan-doku“ (netscan_doku.py) ohne Änderungen an
 * Erkennung, Regeln und Gestaltung. Hier nur HTML; das PDF druckt Chromium (pdf.ts).
 */
import interw400 from './fonts/inter-latin-400-normal.woff2?inline';
import interw500 from './fonts/inter-latin-500-normal.woff2?inline';
import interw600 from './fonts/inter-latin-600-normal.woff2?inline';
import interw700 from './fonts/inter-latin-700-normal.woff2?inline';
import monow400 from './fonts/jetbrains-mono-latin-400-normal.woff2?inline';
import monow500 from './fonts/jetbrains-mono-latin-500-normal.woff2?inline';
import groteskw500 from './fonts/space-grotesk-latin-500-normal.woff2?inline';
import groteskw700 from './fonts/space-grotesk-latin-700-normal.woff2?inline';
import { decode } from '../notices/parse';
import type { Versionsvergleich } from './versionen';

export const FIRMA = 'CLOUD Meister OÜ';

/* eslint-disable @typescript-eslint/no-explicit-any -- inventur.json ist freies JSON aus cmx-netscan */
type Dienst = { port?: number; proto?: string; status?: string; dienst?: string; produkt?: string; version?: unknown; geraetetyp?: string; skripte?: Record<string, string> };
export type Geraet = {
  ip: string;
  mac?: string;
  hersteller?: string;
  hersteller_bonjour?: string;
  modell?: string;
  namen?: string[];
  ist_router?: boolean;
  ist_scanner?: boolean;
  system?: string;
  system_genauigkeit?: number | string;
  bonjour_dienste?: string[];
  dienste?: Dienst[];
  details?: Record<string, string>;
};
type Aussen = { oeffentliche_ip?: string; ports?: number[]; vulns?: string[]; upnp_lesbar?: boolean; upnp_weiterleitungen?: { extern?: unknown; ziel_ip: string; ziel_port?: unknown; protokoll?: string }[] };
/** Ergebnis des Schritts „Lücken“ (cmx-netscan ab 3.3): Testanfragen an die Weboberflächen */
type WebFund = { ip?: string; seite?: string; titel?: string; stufe?: string; cve?: string[]; fundstelle?: string };
type Luecken = { geprueft?: string[]; funde?: WebFund[]; fehler?: string; gesperrt?: string[]; firmware?: Record<string, { produkt?: string; version?: string }> };
export type Inventur = { luecken?: Luecken | null; name?: string; erstellt: string; erstellt_von?: string; netz: { cidr: string; router?: string }; scanner?: { rechner?: string }; geraete: Geraet[]; aussen?: Aussen | null };

/** wie html.escape in Python */
const e = (s: unknown) =>
  s === null || s === undefined ? '' : String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;');
/** str() in Python (None → „None“) */
const pyStr = (v: unknown) => (v === null || v === undefined ? 'None' : String(v));
const isDigit = (s: string) => /^\d+$/.test(s);
const dienste = (d: Geraet) => d.dienste ?? [];

export function ports(d: Geraet, proto = 'tcp'): number[] {
  return [...new Set(dienste(d).filter((x) => x.proto === proto && (x.status === undefined ? 'open' : x.status) === 'open').map((x) => x.port!))].sort((a, b) => a - b);
}

function skript(d: Geraet, name: string): string {
  for (const x of dienste(d)) {
    const t = x.skripte?.[name];
    if (t) return t;
  }
  return d.details?.[name] ?? '';
}

const letzte = (ip: string) => '.' + ip.split('.').at(-1);

function privat(mac: string): boolean {
  const n = parseInt(mac.split(':')[0]!, 16);
  return Number.isNaN(n) ? false : !!(n & 2);
}

// ── Erkennung: Hersteller, Modell, Name, Zone ───────────────────────────────
const HERSTELLER: Record<string, string> = {
  'Smart Innovation LLC': 'Anker / eufy',
  'Smart Innovation': 'Anker / eufy',
  'Apple, Inc.': 'Apple',
  'Synology Incorporated': 'Synology',
  'Lumi United Technology Co., Ltd': 'Aqara (Lumi)',
  'STAR MICRONICS CO.,LTD.': 'Star Micronics',
  'Zyxel Communications': 'Zyxel',
  'Sonos, Inc.': 'Sonos',
  'Wistron Neweb Corporation': 'Sony',
  'AzureWave Technology Inc.': 'AzureWave (WLAN-Modul)',
  'QNAP Systems, Inc.': 'QNAP',
  'Signify Netherlands B.V.': 'Philips Hue',
  'AVM GmbH': 'AVM (FRITZ!)',
  'Ubiquiti Inc': 'Ubiquiti',
  'Google, Inc.': 'Google',
  'Samsung Electronics Co.,Ltd': 'Samsung',
  'Hewlett Packard': 'HP',
  'Brother Industries, LTD.': 'Brother',
  'Canon Inc.': 'Canon',
  'Seiko Epson Corporation': 'Epson',
};
const MODELLE: Record<string, string> = {
  J42dAP: 'Apple TV HD',
  'AppleTV5,3': 'Apple TV HD',
  'AppleTV6,2': 'Apple TV 4K',
  'AppleTV11,1': 'Apple TV 4K (2. Gen.)',
  'AppleTV14,1': 'Apple TV 4K (3. Gen.)',
  T8410: 'eufy IndoorCam Pan 2K',
  T8400: 'eufy IndoorCam 2K',
  DMWG03LM: 'Aqara Hub',
  'KD-85XH8096': 'Sony TV 85"',
  Arc: 'Sonos Arc',
  Beam: 'Sonos Beam',
  One: 'Sonos One',
  Roam: 'Sonos Roam',
  'Era 100': 'Sonos Era 100',
  'Era 300': 'Sonos Era 300',
  Move: 'Sonos Move',
};
const MODULBAUER = ['azurewave', 'espressif', 'realtek', 'murata', 'universal global', 'hon hai', 'liteon', 'tuya'];

export function hersteller(d: Geraet): string {
  const h = d.hersteller_bonjour || d.hersteller || '';
  if (MODULBAUER.some((m) => h.toLowerCase().includes(m))) {
    // WLAN-Chip-Hersteller → Marke aus der Weboberfläche
    const w = titelAusWeb(d);
    if (w) return w.split(' ')[0]!;
  }
  return HERSTELLER[h] ?? h;
}

const modell = (d: Geraet) => {
  const m = d.modell || '';
  return MODELLE[m] ?? m;
};

/** Python str.strip(chars) */
const stripChars = (s: string, chars: string) => {
  let a = 0;
  let b = s.length;
  while (a < b && chars.includes(s[a]!)) a++;
  while (b > a && chars.includes(s[b - 1]!)) b--;
  return s.slice(a, b);
};

/** Gerätename aus Weboberfläche oder SNMP, z. B. „Xerox B230“ */
export function titelAusWeb(d: Geraet): string {
  for (const k of ['snmp-sysdescr', 'http-title']) {
    let t = decode(skript(d, k)).split('\n')[0]!.split(';')[0]!.trim();
    if (!t || /^(\d{3}\b|Site doesn|.::Welcome|Index of|Login|Bad Request)/i.test(t)) continue;
    t = t.replace(/\(R\)|\(TM\)|®|™/g, '');
    t = t.replace(/\b(Printer|Network Utility|Web Image Monitor|Home Page|Embedded Web Server)\b/gi, '');
    t = stripChars(t.replace(/\s+/g, ' '), ' -·:');
    if (t.length > 2 && t.length <= 28) return t;
  }
  return '';
}

const istDrucker = (d: Geraet) => {
  const p = ports(d);
  return p.includes(9100) || p.includes(631) || p.includes(515) || (d.system || '').toLowerCase().includes('printer') || dienste(d).some((x) => x.geraetetyp === 'printer');
};

function istKamera(d: Geraet): boolean {
  const m = d.modell || '';
  const h = hersteller(d).toLowerCase();
  if (/^T8\d\d\d/.test(m) || h.includes('eufy') || ['hikvision', 'reolink', 'dahua', 'axis'].some((k) => h.includes(k))) return true;
  return ports(d).includes(554) && !['synology', 'qnap', 'apple', 'sonos'].some((k) => h.includes(k));
}

export type ZoneKey = 'router' | 'rechner' | 'kameras' | 'audio' | 'tv' | 'drucker' | 'sonst';

export function zoneVon(d: Geraet): ZoneKey {
  const h = hersteller(d).toLowerCase();
  const m = d.modell || '';
  const bj = new Set(d.bonjour_dienste ?? []);
  if (d.ist_router) return 'router';
  if (istDrucker(d)) return 'drucker';
  if (istKamera(d)) return 'kameras';
  if (h.includes('sonos') || bj.has('sonos')) return 'audio';
  if (/^(AppleTV|J\d+dAP)/.test(m) || bj.has('hap') || bj.has('googlecast') || bj.has('airplay') || ['sony', 'samsung', 'lg elec', 'aqara', 'hue', 'philips', 'google'].some((k) => h.includes(k))) return 'tv';
  return 'rechner';
}

const ZONEN: [ZoneKey, string][] = [
  ['rechner', 'Rechner, Speicher & Mobil'],
  ['kameras', 'Kameras'],
  ['audio', 'Audio'],
  ['tv', 'TV & Smart Home'],
  ['drucker', 'Drucker'],
  ['sonst', 'Weitere Geräte'],
];

/** kurze Gerätebeschreibung unter dem Namen */
function art(d: Geraet): string {
  if (d.ist_scanner) return 'Scan-Rechner';
  const m = modell(d);
  if (m) return m;
  if (ports(d).includes(62078)) return 'iPhone/iPad';
  const h = hersteller(d);
  if (h.toLowerCase().includes('synology') || h.toLowerCase().includes('qnap')) return `${h} NAS`;
  if (d.mac && privat(d.mac) && !h) return 'private WLAN-Adresse';
  const w = titelAusWeb(d);
  if (w) return w;
  return h || 'unbekannt';
}

function kurzart(d: Geraet): string {
  const a = art(d).replace(/^(Sonos|eufy|Apple|Synology|Aqara|Sony)\s+/, '');
  return ({ 'private WLAN-Adresse': 'privat', 'Scan-Rechner': 'dieser Rechner' } as Record<string, string>)[a] ?? a;
}

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();

export function nameVon(d: Geraet, scanner: string): string {
  if (d.ist_router) return 'Router';
  if (d.ist_scanner) return d.namen?.length ? d.namen[0]! : capitalize(scanner.split('.')[0]!);
  if (d.namen?.length) return d.namen[0]!;
  const w = titelAusWeb(d);
  if (w) {
    const h = hersteller(d).split(' ')[0]!;
    return !h || w.toLowerCase().includes(h.toLowerCase()) || h.toLowerCase().includes('azurewave') ? w : `${h} ${w}`;
  }
  if (ports(d).includes(62078)) return 'iPhone/iPad';
  if (d.mac && privat(d.mac) && !d.hersteller) return 'Handy/Tablet';
  const z = zoneVon(d);
  if (z === 'kameras') return 'Kamera ' + letzte(d.ip);
  if (z === 'drucker') return 'Drucker ' + letzte(d.ip);
  return 'Gerät ' + letzte(d.ip);
}

const DIENSTNAMEN: Record<number, string> = {
  21: 'FTP',
  22: 'SSH',
  23: 'Telnet',
  53: 'DNS',
  80: 'Web (http)',
  139: 'SMB',
  443: 'Web (https)',
  445: 'SMB',
  515: 'LPD-Druck',
  548: 'AFP',
  554: 'Videostream (RTSP)',
  631: 'IPP-Druck',
  1400: 'Sonos',
  1443: 'Sonos (TLS)',
  3389: 'Remote Desktop',
  5000: 'UPnP/AirPlay',
  5900: 'Bildschirmfreigabe',
  6511: 'WebDAV (TLS)',
  6512: 'WebDAV',
  7000: 'AirPlay',
  8008: 'Chromecast',
  8009: 'Chromecast',
  8443: 'Web (https)',
  9000: 'Kamera-Steuerung',
  9100: 'RAW-Druck',
  62078: 'Apple-Gerätesync',
};

function diensteText(d: Geraet): string {
  const s: string[] = [];
  for (const p of ports(d)) {
    const n = DIENSTNAMEN[p];
    if (n && !s.includes(n)) s.push(n);
  }
  if (ports(d, 'udp').includes(161)) s.push('SNMP');
  if (ports(d, 'udp').includes(1900)) s.push('UPnP');
  return s.slice(0, 6).join(', ') || 'keine angeboten';
}

// ── Sicherheits-Check (feste Regeln) ────────────────────────────────────────
export type Stufe = 'EMPFOHLEN' | 'PRÜFEN';
export interface Fund {
  stufe: Stufe;
  titel: string;
  text: string;
  tun: string;
  schritt: string;
  ips: string[];
}

export function pruefe(geraete: Geraet[], namen: Record<string, string>, aussen?: Aussen | null): Fund[] {
  const F: Fund[] = [];
  const add = (stufe: Stufe, titel: string, text: string, tun: string, schritt: string, ips: string[]) => F.push({ stufe, titel, text, tun, schritt, ips });
  const nm = (d: Geraet) => `${namen[d.ip]} (${letzte(d.ip)})`;
  const au = aussen ?? {};
  if (au.vulns?.length) {
    const v = au.vulns;
    add('EMPFOHLEN', 'Bekannte Lücken von aussen', `An der öffentlichen IP sind ${v.length} bekannte Lücke(n) gemeldet: ${v.slice(0, 4).join(', ')}${v.length > 4 ? ' …' : ''} (Quelle: Shodan).`, 'Betroffenes Gerät aktualisieren oder die Weiterleitung dorthin schliessen.', 'Lücken an der öffentlichen IP schliessen', []);
  }
  if (au.ports?.length) {
    add('EMPFOHLEN', 'Von aussen erreichbar', `An der öffentlichen IP sind laut Shodan diese Ports offen: ${au.ports.map(String).join(', ')}.`, 'Prüfen, wofür jeder Port offen ist; was nicht gebraucht wird, am Router schliessen.', 'Offene Ports am Router prüfen', []);
  }
  const wl = au.upnp_weiterleitungen ?? [];
  if (wl.length) {
    const ziele = new Map(geraete.map((d) => [d.ip, namen[d.ip]!]));
    const RISKO: Record<number, string> = { 5900: 'Bildschirmfreigabe (VNC)', 3389: 'Remote Desktop', 22: 'SSH', 23: 'Telnet', 21: 'FTP', 445: 'Dateifreigabe (SMB)', 139: 'Dateifreigabe (SMB)' };
    const gruppen = new Map<string, { zp: string; proto: string; ws: typeof wl }>();
    for (const w of wl) {
      const zp = pyStr(w.ziel_port);
      const k = `${zp}\u0000${pyStr(w.protokoll)}`;
      if (!gruppen.has(k)) gruppen.set(k, { zp, proto: pyStr(w.protokoll), ws: [] });
      gruppen.get(k)!.ws.push(w);
    }
    const riskant: [string, string[]][] = [];
    const normal: [string, string[]][] = [];
    for (const { zp, proto, ws } of gruppen.values()) {
      const pl = ws.filter((w) => isDigit(pyStr(w.extern))).map((w) => Number(w.extern)).sort((a, b) => a - b);
      if (!pl.length) continue;
      const bereich = pl.length === 1 ? `Port ${pl[0]}/${proto}` : pl.at(-1)! - pl[0]! === pl.length - 1 ? `${pl.length} Ports (${pl[0]}–${pl.at(-1)}/${proto})` : `${pl.length} Ports/${proto}`;
      const zl = [...new Set(ws.map((w) => w.ziel_ip))].map((ip) => (ziele.has(ip) ? `${ziele.get(ip)} (${letzte(ip)})` : `${letzte(ip)} (nicht online)`)).join(', ');
      const z = isDigit(zp) ? Number(zp) : 0;
      (RISKO[z] ? riskant : normal).push([`${bereich} → ${zl}, Zielport ${zp}` + (RISKO[z] ? ` – ${RISKO[z]}` : z === 51820 ? ' – WireGuard/VPN' : ''), ws.map((w) => w.ziel_ip)]);
    }
    if (riskant.length) {
      add('EMPFOHLEN', 'Fernzugriff von aussen offen', 'Per UPnP geöffnet: ' + riskant.map(([t]) => t).join('; ') + '. Damit ist der Zugang vom Internet aus erreichbar.', 'Gerät ermitteln, Bildschirmfreigabe bzw. Fernwartungsprogramm prüfen, UPnP am Router abschalten.', 'Fernzugriff von aussen schliessen', riskant.flatMap(([, ips]) => ips));
    }
    if (normal.length) {
      add('PRÜFEN', 'Weitere UPnP-Weiterleitungen', 'Geräte haben sich selbst Weiterleitungen eingerichtet: ' + normal.slice(0, 4).map(([t]) => t).join('; ') + (normal.length > 4 ? ' …' : '') + '.', 'Prüfen, ob jede Weiterleitung gewollt ist (VPN wie NetBird meist ja).', 'UPnP-Weiterleitungen prüfen', normal.flatMap(([, ips]) => ips));
    }
  }
  const verStr = (x: Dienst) => (x.version === null || x.version === undefined || x.version === '' ? '' : String(x.version));
  const altMap = new Map<string, Geraet>();
  for (const d of geraete) for (const x of dienste(d)) if ((x.produkt || '').toLowerCase().startsWith('samba') && verStr(x).startsWith('3.')) altMap.set(d.ip, d);
  const alt = [...altMap.values()];
  if (alt.length) {
    const vs = dienste(alt[0]!).filter((x) => verStr(x).startsWith('3.')).map((x) => pyStr(x.version));
    const key = (t: string) => (/^\d+\.\d+\.\d+$/.test(t) ? 0 : 1);
    const v = [...vs].sort((a, b) => key(a) - key(b) || (a < b ? -1 : a > b ? 1 : 0))[0];
    add('EMPFOHLEN', 'Veraltetes Samba', `${alt.map(nm).join(', ')} gibt Dateien per Samba ${v} frei – eine sehr alte Version mit bekannten Lücken.`, 'Freigabe abschalten, wenn sie nicht gebraucht wird, sonst Firmware aktualisieren.', 'Alte Samba-Freigabe abschalten', alt.map((d) => d.ip));
  }
  const tel = geraete.filter((d) => ports(d).includes(23));
  if (tel.length) add('EMPFOHLEN', 'Telnet aktiv', `${tel.map(nm).join(', ')} bietet Telnet an: Fernzugang ohne Verschlüsselung.`, 'Telnet in der Geräteverwaltung abschalten, Kennwort setzen.', 'Telnet deaktivieren', tel.map((d) => d.ip));
  const ftp = geraete.filter((d) => ports(d).includes(21));
  if (ftp.length) add('EMPFOHLEN', 'FTP aktiv', `${ftp.map(nm).join(', ')} bietet FTP an: Kennwörter gehen unverschlüsselt durchs Netz.`, 'FTP abschalten oder durch SFTP ersetzen.', 'FTP abschalten', ftp.map((d) => d.ip));
  const fern = geraete.filter((d) => !d.ist_scanner && (ports(d).includes(3389) || ports(d).includes(5900)));
  if (fern.length) add('EMPFOHLEN', 'Fernzugriff offen', `${fern.map(nm).join(', ')}: Remote Desktop oder Bildschirmfreigabe ist im Netz erreichbar.`, 'Nur einschalten, wenn nötig, und nur mit starkem Kennwort.', 'Fernzugriff prüfen', fern.map((d) => d.ip));
  const upnp = geraete.filter((d) => d.ist_router && (ports(d, 'udp').includes(1900) || dienste(d).some((x) => x.dienst === 'upnp')));
  if (upnp.length) {
    const x = dienste(upnp[0]!).find((x) => x.dienst === 'upnp' && x.produkt);
    const prod = x ? `${x.produkt} ${x.version || ''}`.trim() : 'UPnP';
    add('EMPFOHLEN', 'UPnP am Router aktiv', `${prod} lässt Geräte selbst Ports nach aussen öffnen, unbemerkt.`, 'UPnP abschalten, wenn kein Gerät es braucht.', 'UPnP am Router abschalten', upnp.map((d) => d.ip));
  }
  const rtsp = geraete.filter((d) => ports(d).includes(554));
  if (rtsp.length) add('PRÜFEN', 'Videostreams (RTSP)', `${rtsp.length} Gerät(e) bieten Videostreams auf Port 554 im Netz an.`, 'Prüfen, ob jeder Stream ein Kennwort verlangt.', 'Kennwörter der Kameras prüfen', rtsp.map((d) => d.ip));
  const http = geraete.filter((d) => ports(d).includes(80) && !ports(d).includes(443) && !d.ist_scanner);
  if (http.length) add('PRÜFEN', 'Weboberflächen ohne HTTPS', `${http.slice(0, 4).map(nm).join(', ')}${http.length > 4 ? ' u. a.' : ''} sind nur per http erreichbar.`, 'Starke Admin-Kennwörter setzen, wo möglich HTTPS einschalten.', 'Admin-Kennwörter prüfen', http.map((d) => d.ip));
  const snmp = geraete.filter((d) => ports(d, 'udp').includes(161));
  if (snmp.length) add('PRÜFEN', 'SNMP aktiv', `${snmp.map(nm).join(', ')} gibt per SNMP Gerätedaten preis.`, 'SNMP abschalten oder auf SNMPv3 mit Kennwort umstellen.', 'SNMP prüfen', snmp.map((d) => d.ip));
  const ohne = geraete.filter((d) => !d.namen?.length && !d.ist_router && !d.ist_scanner && !titelAusWeb(d) && !modell(d));
  if (ohne.length) add('PRÜFEN', 'Geräte ohne Namen', `${ohne.length} Gerät(e) ohne eigenen Namen: ${ohne.slice(0, 5).map((d) => `${letzte(d.ip)} (${art(d)})`).join(', ')}.`, 'Zuordnen; unbekannte Geräte aus dem WLAN entfernen, z. B. per Passwortwechsel.', 'Geräte ohne Namen zuordnen', ohne.map((d) => d.ip));
  // stabil: „Fernzugriff von aussen offen“ zuerst
  return [...F.filter((f) => f.titel === 'Fernzugriff von aussen offen'), ...F.filter((f) => f.titel !== 'Fernzugriff von aussen offen')];
}

const SCHWERE: Record<string, string> = { critical: 'kritisch', high: 'hoch', medium: 'mittel' };
const schwere = (wert: number) => `${wert.toFixed(1)} · ${wert >= 9 ? 'kritisch' : wert >= 7 ? 'hoch' : 'mittel'}`;
const webTitel = (f: WebFund) => decode(String(f.titel || 'Bekannte Lücke')).replace(/\s*-?\s*\b(Detect|Detection)$/i, '').slice(0, 90);
const seiteIp = (s: string) => /^https?:\/\/([\d.]+)/.exec(s)?.[1] ?? '';
const MAX_KARTEN = 6;

/** Bekannte Lücken je Gerät (27.12.2026, Regel 124): aus der Versionsnummer und aus den Testanfragen an die Weboberfläche */
export function lueckenFunde(daten: Inventur, namen: Record<string, string>, vergleich?: Versionsvergleich | null): { funde: Fund[]; zeilen: string[][] } {
  const web = (daten.luecken?.funde ?? []).filter((f) => f.ip && namen[f.ip]);
  const treffer = vergleich?.treffer ?? [];
  const zeilen: string[][] = [];
  const je: { rang: number; fund: Fund }[] = [];
  for (const d of [...daten.geraete].sort(cmpIp)) {
    const vs = treffer.filter((t) => t.ip === d.ip);
    const ws = web.filter((f) => f.ip === d.ip);
    if (!vs.length && !ws.length) continue;
    const wo = `${namen[d.ip]} (${letzte(d.ip)})`;
    const saetze: string[] = [];
    let rang = 0;
    for (const f of ws) {
      rang = Math.max(rang, f.stufe === 'critical' ? 10 : f.stufe === 'high' ? 9 : 5);
      zeilen.push([wo, `Weboberfläche ${f.fundstelle || f.seite || ''}`, [webTitel(f), ...(f.cve ?? [])].join(' · '), SCHWERE[f.stufe ?? ''] ?? '–']);
    }
    if (ws.length) saetze.push(`Test an der Weboberfläche: ${ws.slice(0, 2).map(webTitel).join('; ')}${ws.length > 2 ? ` und ${ws.length - 2} weitere` : ''}.`);
    for (const t of vs) {
      const top = t.luecken[0]!;
      const max = Math.max(...t.luecken.map((l) => l.wert));
      const benutzt = t.luecken.some((l) => l.ausgenutzt);
      rang = Math.max(rang, benutzt ? 10 : max);
      saetze.push(`${t.produkt} ${t.version}: ${t.luecken.length === 1 ? '1 bekannte Lücke' : `${t.luecken.length} bekannte Lücken`}, z. B. ${top.id}${benutzt ? '. Sie wird bereits für Angriffe benutzt' : ''}.`);
      zeilen.push([wo, `${t.produkt} ${t.version}`, t.luecken.slice(0, 4).map((l) => l.id + (l.ausgenutzt ? ' (wird ausgenutzt)' : '')).join(', ') + (t.luecken.length > 4 ? ` und ${t.luecken.length - 4} weitere` : ''), schwere(max)]);
    }
    je.push({
      rang,
      fund: {
        stufe: rang >= 9 ? 'EMPFOHLEN' : 'PRÜFEN',
        titel: 'Bekannte Lücken',
        text: `${wo} – ${saetze.slice(0, 2).join(' ')}${saetze.length > 2 ? ' Weitere in der Liste.' : ''}`,
        tun: 'Gerät aktualisieren und erneut scannen. Gibt es kein Update mehr, Gerät ersetzen oder vom übrigen Netz trennen.',
        schritt: 'Geräte mit bekannten Lücken aktualisieren',
        ips: [d.ip],
      },
    });
  }
  je.sort((a, b) => b.rang - a.rang);
  const funde = je.slice(0, MAX_KARTEN).map((x) => x.fund);
  const rest = je.slice(MAX_KARTEN);
  if (rest.length) {
    funde.push({ ...rest[0]!.fund, titel: 'Weitere Geräte mit bekannten Lücken', text: `${rest.slice(0, 6).map((x) => `${namen[x.fund.ips[0]!]} (${letzte(x.fund.ips[0]!)})`).join(', ')}${rest.length > 6 ? ` und ${rest.length - 6} weitere` : ''}. Einzelheiten in der Liste.`, ips: rest.flatMap((x) => x.fund.ips) });
  }
  const still = [...new Set((daten.luecken?.gesperrt ?? []).map(seiteIp).filter((ip) => namen[ip]))];
  if (still.length) {
    funde.push({ stufe: 'PRÜFEN', titel: 'Gerät antwortet nicht mehr', text: `${still.map((ip) => `${namen[ip]} (${letzte(ip)})`).join(', ')}: Die Weboberfläche hat nach der Prüfung nicht mehr normal geantwortet. Das Ergebnis ist dort unvollständig.`, tun: 'Gerät kontrollieren und bei Bedarf neu starten.', schritt: 'Nicht mehr antwortende Geräte kontrollieren', ips: still });
  }
  return { funde, zeilen };
}

// ── HTML-Bausteine ───────────────────────────────────────────────────────────
const FONTS: [string, number, string][] = [
  ['Space Grotesk', 500, groteskw500],
  ['Space Grotesk', 700, groteskw700],
  ['JetBrains Mono', 400, monow400],
  ['JetBrains Mono', 500, monow500],
  ['Inter', 400, interw400],
  ['Inter', 500, interw500],
  ['Inter', 600, interw600],
  ['Inter', 700, interw700],
];
export const fontface = () => FONTS.map(([fam, w, url]) => `@font-face{font-family:'${fam}';font-weight:${w};src:url(${url}) format('woff2')}`).join('');

export const CSS = `
@page{size:1123px 794px;margin:0}
*{box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact}
html,body{margin:0;background:#EDF2FA;color:#0F172A;font-family:Inter,system-ui,sans-serif}
.seite{position:relative;width:1123px;height:794px;overflow:hidden;background:#EDF2FA;padding:34px 56px 0;page-break-after:always;break-after:page}
.seite:last-child{page-break-after:auto;break-after:auto}
.streifen{position:absolute;left:0;top:0;width:1123px;height:16px;background:#0A1730}
.kicker{font-family:'JetBrains Mono',monospace;font-size:11px;letter-spacing:.06em;color:#1D4ED8;text-transform:uppercase;margin-top:6px}
h1{font-family:'Space Grotesk',Inter,sans-serif;font-size:40px;line-height:48px;font-weight:700;letter-spacing:-.02em;margin:0}
h1.klein{font-size:32px;line-height:40px;margin-top:4px}
.sub{font-size:13.5px;line-height:21px;color:#55657E;white-space:nowrap}
.kopf{display:flex;justify-content:space-between;align-items:flex-start}
.kopf-r{font-size:12.5px;color:#55657E;margin-top:28px}
.stats{display:flex;gap:10px}
.stat{padding:8px 14px;border:1px solid #D6DFEC;background:#F8FAFE;border-radius:12px;text-align:right}
.stat b{display:block;font-family:'Space Grotesk',Inter,sans-serif;font-size:24px;line-height:28px}
.stat span{font-size:12px;color:#55657E}
.stat.hi{border:1.5px solid #2563EB;background:#EAF1FF}.stat.hi b,.stat.hi span{color:#1D4ED8}
.fuss{position:absolute;left:56px;right:56px;bottom:28px;display:flex;justify-content:space-between;padding-top:12px;border-top:1px solid #E2E8F2;font-size:12px;color:#55657E}
.fuss b{color:#0F172A}
/* Plan */
.plan{position:relative;margin-top:22px}
.inet{margin:0 auto;width:240px;height:38px;border:1.5px dashed #55657E;border-radius:20px;background:#F8FAFE;display:flex;align-items:center;justify-content:center;font-family:'Space Grotesk',sans-serif;font-size:16px;font-weight:500;color:#55657E}
.vline{width:2px;background:#2563EB;margin:0 auto}
.router{margin:0 auto;width:340px;padding:10px 12px;background:#EAF1FF;border:2px solid #1D4ED8;border-radius:18px;text-align:center}
.router b{font-family:'Space Grotesk',sans-serif;font-size:21px;line-height:27px;display:block}
.router span{font-size:12.5px;color:#334155}
.bus{position:relative;height:22px}
.bus .h{position:absolute;top:10px;height:2px;background:#2563EB}
.bus .v{position:absolute;top:10px;width:2px;height:12px;background:#2563EB}
.zonen{display:grid;gap:14px 18px}
.zone{background:#F8FAFE;border:1px solid #D6DFEC;border-top:4px solid #2563EB;border-radius:16px;padding:10px 12px 12px;overflow:hidden}
.zone .zk{font-family:'JetBrains Mono',monospace;font-size:10.5px;letter-spacing:.06em;color:#1D4ED8;font-weight:500;margin:0 2px 8px;text-transform:uppercase}
.kacheln{display:grid;gap:5px}
.kachel{background:#fff;border:1px solid #D6DFEC;border-radius:9px;padding:4px 8px;font-size:12px;line-height:15px;min-width:0}
.kachel b{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.kachel i{font-style:normal;display:block;color:#55657E;font-size:10.5px;font-family:'JetBrains Mono',monospace;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.kachel.hi{border:1.5px solid #1D4ED8}
.mehr{font-size:11px;color:#55657E;padding:4px 2px}
/* Karten */
.karten{display:grid;grid-template-columns:repeat(3,1fr);gap:14px;margin-top:20px}
.karte{background:#fff;border:1px solid #D6DFEC;border-top:4px solid #2563EB;border-radius:14px;padding:12px 15px;display:flex;flex-direction:column;gap:4px;min-width:0}
.karte .kk{font-family:'JetBrains Mono',monospace;font-size:10px;letter-spacing:.06em;color:#1D4ED8;text-transform:uppercase}
.karte h2{margin:0;font-family:'Space Grotesk',Inter,sans-serif;font-size:17px;line-height:22px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.karte p{margin:0 0 2px;font-size:11.5px;line-height:15px;color:#55657E;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.eng{gap:10px;margin-top:14px}
.eng .karte{padding:7px 15px;gap:2px}
.eng .karte .chip{margin-top:2px}
.zeile{display:flex;gap:10px;font-size:11px;line-height:15px}
.zeile span:first-child{flex:none;width:62px;color:#55657E}
.zeile span:last-child{min-width:0;overflow-wrap:anywhere}
.mono{font-family:'JetBrains Mono',monospace;font-size:10.5px}
.chip{align-self:flex-start;margin-top:5px;background:#0A1730;color:#fff;border-radius:999px;padding:2px 9px;font-family:'JetBrains Mono',monospace;font-size:9.5px;letter-spacing:.06em}
/* Sicherheit */
.sgrid{display:grid;grid-template-columns:1fr 1fr 290px;gap:12px;margin-top:16px}
.fund{background:#fff;border:1px solid #D6DFEC;border-radius:14px;padding:9px 13px}
.fund.emp{border:1.5px solid #2563EB}
.fund .st{display:inline-block;font-family:'JetBrains Mono',monospace;font-size:9.5px;letter-spacing:.06em;border-radius:6px;padding:2px 7px}
.fund.emp .st{background:#0A1730;color:#fff}
.fund.pr .st{background:#EAF1FF;color:#1D4ED8;border:1px solid #2563EB}
.fund h3{font-family:'Space Grotesk',Inter,sans-serif;font-size:15px;line-height:19px;margin:5px 0 3px}
.fund p{margin:0 0 3px;font-size:11px;line-height:15px;color:#55657E}
.fund p.tun{color:#0F172A}
.seitenbox{background:#fff;border:1px solid #D6DFEC;border-top:4px solid #2563EB;border-radius:14px;padding:14px 16px;font-size:12px;line-height:18px}
.seitenbox.hell{background:#EAF1FF;border:1px solid #D6DFEC;border-top:1px solid #D6DFEC;color:#334155;margin-top:14px}
.seitenbox h3{font-family:'Space Grotesk',Inter,sans-serif;font-size:17px;margin:0 0 8px}
.seitenbox ol{margin:0;padding-left:18px}
.ok{grid-column:1 / 3;background:#fff;border:1px solid #D6DFEC;border-radius:12px;padding:9px 14px;font-size:12px;display:flex;gap:10px;align-items:center}
.liste{width:100%;margin-top:16px;border-collapse:collapse;background:#fff;border:1px solid #D6DFEC;font-size:11px;line-height:15px;table-layout:fixed}
.liste th{text-align:left;font-family:'JetBrains Mono',monospace;font-size:9.5px;letter-spacing:.06em;text-transform:uppercase;color:#1D4ED8;padding:6px 10px;border-bottom:1px solid #D6DFEC}
.liste td{padding:5px 10px;border-bottom:1px solid #E7EDF6;vertical-align:top;overflow-wrap:anywhere;max-height:30px}
.liste td div{max-height:30px;overflow:hidden}
.ok span{border:1px solid #55657E;border-radius:999px;padding:1px 9px;font-family:'JetBrains Mono',monospace;font-size:10px;color:#55657E}
`;

const seite = (inhalt: string, nr: number, gesamt: number, fuss: string) =>
  `<section class="seite"><div class="streifen"></div>${inhalt}<div class="fuss"><span><b>${FIRMA}</b> · ${fuss}</span><span>Seite ${nr} von ${gesamt}</span></div></section>`;

const ipKey = (ip: string) => ip.split('.').map(Number);
const cmpIp = (a: Geraet, b: Geraet) => {
  const x = ipKey(a.ip);
  const y = ipKey(b.ip);
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? -1) !== (y[i] ?? -1)) return (x[i] ?? -1) - (y[i] ?? -1);
  return 0;
};

/** „2026-12-18T14:32:10“ → „18.12.2026, 14:32“ (Uhrzeit wie im Scan, ohne Umrechnung) */
export function standVon(erstellt: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/.exec(erstellt);
  if (!m) throw new Error('Zeitpunkt des Scans fehlt oder ist ungültig.');
  return `${m[3]}.${m[2]}.${m[1]}, ${m[4]}:${m[5]}`;
}

/** Prüft die Grundstruktur einer inventur.json; wirft mit verständlicher Meldung */
export function pruefeInventur(x: unknown): Inventur {
  const o = x as any;
  if (!o || typeof o !== 'object' || !Array.isArray(o.geraete) || !o.netz || typeof o.netz.cidr !== 'string' || typeof o.erstellt !== 'string')
    throw new Error('Die Datei ist kein Ergebnis von cmx-netscan (inventur.json mit Netz, Zeitpunkt und Geräten erwartet).');
  if (o.geraete.some((d: any) => !d || typeof d.ip !== 'string' || !/^\d{1,3}(\.\d{1,3}){3}$/.test(d.ip))) throw new Error('Die inventur.json enthält Geräte ohne gültige IP-Adresse.');
  standVon(o.erstellt);
  return o as Inventur;
}

export interface Doku {
  html: string;
  name: string;
  geraete: number;
  hinweise: number;
}

/** Hauptfunktion: HTML aller Seiten */
export function baueDoku(daten: Inventur, fallbackName = 'Netz', vergleich?: Versionsvergleich | null): Doku {
  const name = daten.name || fallbackName || 'Netz';
  const stand = standVon(daten.erstellt);
  const netz = daten.netz.cidr;
  const gw = daten.netz.router ?? '';
  const scanner = daten.scanner?.rechner ?? 'Rechner';
  const geraete = daten.geraete;
  const namen: Record<string, string> = {};
  for (const d of geraete) namen[d.ip] = nameVon(d, scanner);
  const router = geraete.find((d) => d.ist_router) ?? null;
  const luecken = lueckenFunde(daten, namen, vergleich);
  // nennt der Vergleich dasselbe Samba schon mit seinen Lücken, braucht es die allgemeine Karte nicht
  const samba = new Set((vergleich?.treffer ?? []).filter((t) => t.produkt === 'Samba').map((t) => t.ip));
  const regeln = pruefe(geraete, namen, daten.aussen).filter((f) => f.titel !== 'Veraltetes Samba' || !f.ips.every((ip) => samba.has(ip)));
  const vorne = regeln.filter((f) => f.titel === 'Fernzugriff von aussen offen');
  const funde = [...vorne, ...luecken.funde, ...regeln.filter((f) => !vorne.includes(f))];
  const hinweisIps = new Set(funde.filter((f) => f.stufe === 'EMPFOHLEN').flatMap((f) => f.ips));

  // Router-Bezeichnung
  let rmod = '';
  const rdienste: string[] = [];
  if (router) {
    for (const line of skript(router, 'upnp-info').split(/\r\n|\r|\n/)) if (line.trim().startsWith('modelName:') && !rmod) rmod = line.split(':').slice(1).join(':').trim();
    rmod = [hersteller(router), rmod].filter(Boolean).join(' ');
    for (const [x, p] of [['DNS', 53], ['Web', 80], ['Samba', 445]] as const) if (ports(router).includes(p)) rdienste.push(x);
    if (ports(router, 'udp').includes(1900)) rdienste.push('UPnP');
  }
  const zonen = new Map<ZoneKey, Geraet[]>();
  for (const d of geraete) {
    if (d.ist_router) continue;
    const z = zoneVon(d);
    if (!zonen.has(z)) zonen.set(z, []);
    zonen.get(z)!.push(d);
  }
  for (const z of zonen.values()) z.sort(cmpIp);
  const zliste = ZONEN.filter(([k]) => zonen.get(k)?.length).map(([k, t]) => [k, t, zonen.get(k)!] as const);

  // Seitenplanung: Zonen-Seiten à 9 Karten (Router kommt zur ersten Zone)
  const zseiten: [number, string, Geraet[], number, number][] = [];
  zliste.forEach(([, t, ds], i) => {
    const karten = [...(i === 0 && router ? [router] : []), ...ds];
    for (let j = 0; j < karten.length; j += 9) zseiten.push([i + 1, t, karten.slice(j, j + 9), Math.floor(j / 9) + 1, Math.floor((karten.length + 8) / 9)]);
  });
  const fseiten: Fund[][] = [];
  // die Karten zu bekannten Lücken haben mehr Text
  const jeSeite = luecken.funde.length ? 6 : 8;
  for (let i = 0; i < Math.max(funde.length, 1); i += jeSeite) fseiten.push(funde.slice(i, i + jeSeite));
  const JE_LISTE = 15;
  const lseiten: string[][][] = [];
  for (let i = 0; i < luecken.zeilen.length; i += JE_LISTE) lseiten.push(luecken.zeilen.slice(i, i + JE_LISTE));
  const gesamt = 1 + zseiten.length + fseiten.length + lseiten.length;
  const fuss = `Netzwerkdokumentation ${e(name)} · Stand ${stand}`;
  const out: string[] = [];

  // Seite 1 – Netzwerkplan
  const n = zliste.length;
  const spalten = n <= 5 ? Math.max(n, 1) : 3;
  const reihen = Math.floor((n + spalten - 1) / spalten);
  const hoehe = reihen === 1 ? 438 : 212;
  let zhtml = '';
  zliste.forEach(([, t, ds], i) => {
    let kspalten = spalten >= 4 ? 1 : spalten >= 2 ? 2 : 4;
    if (reihen > 1) kspalten = 2;
    const kh = 37;
    const platz = Math.max(1, Math.floor((hoehe - 44) / (kh + 5)) * kspalten);
    const sicht = ds.length <= platz ? ds : ds.slice(0, platz - 1);
    let kach = sicht.map((d) => `<div class="kachel${hinweisIps.has(d.ip) ? ' hi' : ''}"><b>${e(namen[d.ip])}</b><i>${letzte(d.ip)} · ${e(kurzart(d))}</i></div>`).join('');
    if (sicht.length < ds.length) kach += `<div class="mehr">+ ${ds.length - sicht.length} weitere</div>`;
    zhtml += `<div class="zone" style="height:${hoehe}px"><div class="zk">Zone ${i + 1} · ${e(t)} · ${ds.length}</div><div class="kacheln" style="grid-template-columns:repeat(${kspalten},1fr)">${kach}</div></div>`;
  });
  const breite = 1011;
  const zb = (breite - 18 * (spalten - 1)) / spalten;
  const xs = Array.from({ length: Math.min(spalten, n) }, (_, c) => zb / 2 + c * (zb + 18));
  let bus = '';
  if (xs.length) {
    const alle = [...xs, breite / 2];
    bus = `<div class="h" style="left:${Math.min(...alle)}px;width:${Math.max(...alle) - Math.min(...alle)}px"></div>` + xs.map((x) => `<div class="v" style="left:${x - 1}px"></div>`).join('');
  }
  const rtext = router ? `<b>Router · ${letzte(router.ip)}</b><span>${e(rmod)}${rdienste.length ? ' · ' + rdienste.join(' · ') : ''}</span>` : '<b>Router</b>';
  const anzEmp = funde.filter((f) => f.stufe === 'EMPFOHLEN').length;
  const s1 = `<div class="kopf"><div><h1>Netzwerkplan ${e(name)}</h1><div class="sub">Netz-Inventur vom ${stand} · Netz ${e(netz)} · Router ${e(gw)}</div></div>
<div class="stats"><div class="stat"><b>${geraete.length}</b><span>Geräte online</span></div><div class="stat"><b>${n}</b><span>Zonen</span></div><div class="stat hi"><b>${funde.length}</b><span>Hinweise</span></div></div></div>
<div class="plan"><div class="inet">Internet</div><div class="vline" style="height:16px"></div><div class="router">${rtext}</div><div class="vline" style="height:12px"></div>
<div class="bus">${bus}</div><div class="zonen" style="grid-template-columns:repeat(${spalten},1fr)">${zhtml}</div></div>`;
  out.push(seite(s1, 1, gesamt, `Netzwerkdokumentation ${e(name)} · blau umrandet = Hinweis`));

  // Zonen-Seiten
  const karte = (d: Geraet, znr: number) => {
    const kk = d.ist_router ? 'Netzwerk · Router' : `Zone ${znr} · ${e(art(d))}`;
    const mt = modell(d) || titelAusWeb(d);
    const h = hersteller(d);
    const hw = h ? h.split(' ')[0]!.toLowerCase() : '';
    let geraet = mt ? (!h || mt.toLowerCase().includes(hw) || h.toLowerCase().replace(/\//g, ' ').split(/\s+/).filter(Boolean).some((w) => mt.toLowerCase().includes(w)) ? mt : `${h} ${mt}`) : '';
    if (!geraet && art(d).includes('NAS')) geraet = art(d);
    let sysinfo = '';
    if (!geraet && Number(d.system_genauigkeit || 0) >= 95) sysinfo = (d.system || '').split(/ \(| or /)[0]!;
    let unter = [geraet, sysinfo].filter(Boolean);
    if (d.ist_router && rmod) unter = [rmod];
    if (d.ist_scanner) unter = ['Rechner, auf dem der Scan lief'];
    const tp = ports(d).map(String).join(', ') || '–';
    let chip = '';
    const f = funde.find((f) => f.ips.includes(d.ip) && f.stufe === 'EMPFOHLEN');
    if (f) chip = `<div class="chip">HINWEIS · ${e(f.titel.toUpperCase())}</div>`;
    const zeilen: [string, string, boolean][] = [
      ['IP', d.ip, true],
      ['MAC', d.mac || '–', true],
      ['Hersteller', h || (d.mac && privat(d.mac) ? 'privat (zufällig)' : '–'), false],
      ['Ports', tp, true],
      ['Dienste', diensteText(d), false],
    ];
    const z = zeilen.map(([a, b, m]) => `<div class="zeile"><span>${a}</span><span${m ? ' class=mono' : ''}>${e(b)}</span></div>`).join('');
    return `<div class="karte"><div class="kk">${kk}</div><h2>${e(namen[d.ip])}</h2><p>${e(unter.join(' · ') || art(d))}</p>${z}${chip}</div>`;
  };
  let nr = 2;
  for (const [znr, t, teil, tnr, tges] of zseiten) {
    const titel = znr === 1 && tnr === 1 && router ? 'Router & ' + t : t;
    const info = `${zonen.get(zliste[znr - 1]![0])?.length ?? 0} Geräte` + (tges > 1 ? ` · Teil ${tnr} von ${tges}` : '');
    const s = `<div class="kopf"><div><div class="kicker">Zone ${znr}</div><h1 class="klein">${e(titel)}</h1></div><div class="kopf-r">${info}</div></div><div class="karten${teil.length > 6 ? ' eng' : ''}">${teil.map((d) => karte(d, znr)).join('')}</div>`;
    out.push(seite(s, nr, gesamt, fuss));
    nr++;
  }

  // Sicherheits-Check
  let schritte: string[] = [];
  for (const f of [...funde.filter((f) => f.stufe === 'EMPFOHLEN'), ...funde.filter((f) => f.stufe !== 'EMPFOHLEN')]) if (!schritte.includes(f.schritt)) schritte.push(f.schritt);
  schritte = [...schritte.slice(0, 5), 'Scan wiederholen und vergleichen'];
  const anzPr = funde.length - anzEmp;
  const au = daten.aussen ?? null;
  const aussenOk = au?.oeffentliche_ip && !au.ports?.length ? ' Von aussen sind keine offenen Ports bekannt.' : '';
  const aussenInfo = au && Object.keys(au).length ? '<br>Aussenansicht: Shodan InternetDB' + (au.upnp_lesbar ? ', UPnP-Weiterleitungen gelesen' : '') : '';
  const web = daten.luecken;
  const lueckenInfo =
    (web ? `<br>Weboberflächen auf Lücken getestet: ${web.geprueft?.length ?? 0}${web.fehler ? ' (unvollständig)' : ''}` : '') +
    (vergleich ? `<br>Versionen mit der Lücken-Datenbank NVD verglichen: ${vergleich.geprueft}${vergleich.offen ? `, ${vergleich.offen} ohne Antwort` : ''}. Viele Geräte zeigen ihre Version nicht, dort am Gerät nachsehen. Der Bericht nutzt Daten der NVD-Schnittstelle, ist aber nicht von der NVD geprüft oder bestätigt.` : '');
  fseiten.forEach((teil, i) => {
    let fh = teil.map((f) => `<div class="fund ${f.stufe === 'EMPFOHLEN' ? 'emp' : 'pr'}"><span class="st">${f.stufe}</span><h3>${e(f.titel)}</h3><p>${e(f.text)}</p><p class="tun"><b>Was tun:</b> ${e(f.tun)}</p></div>`).join('');
    if (!funde.length) fh = '<div class="fund pr" style="grid-column:1/3"><span class="st">OK</span><h3>Keine auffälligen Punkte</h3><p>Der Scan hat keine der geprüften Schwachstellen gefunden.</p></div>';
    const ok = i === fseiten.length - 1 && teil.length <= 6 ? `<div class="ok"><span>OK</span>Alle anderen Geräte zeigen nur die für ihre Art üblichen Dienste.${aussenOk}</div>` : '';
    const links = `<div style="grid-column:1/3;display:grid;grid-template-columns:1fr 1fr;gap:10px;align-content:start">${fh}${ok}</div>`;
    const rechts =
      i === 0
        ? `<div><div class="seitenbox"><h3>Nächste Schritte</h3><ol>${schritte.map((s) => `<li>${e(s)}</li>`).join('')}</ol></div>
<div class="seitenbox hell"><h3>Über diesen Scan</h3>Werkzeug: ${e((daten.erstellt_von ?? 'cmx-netscan').split(' · ')[0])} (nmap, arp-scan)<br>Netz: ${e(name)}, ${e(netz)}<br>Zeitpunkt: ${stand}<br>Geprüft: rund 65 wichtige Ports pro Gerät, Bonjour, UPnP, SNMP<br>Erfasst: nur eingeschaltete Geräte${aussenInfo}${lueckenInfo}</div></div>`
        : '<div></div>';
    const s = `<div class="kopf"><div><h1>Sicherheits-Check</h1></div><div class="kopf-r">${funde.length} Hinweise · ${anzEmp} empfohlen, ${anzPr} prüfen</div></div><div class="sgrid">${links}${rechts}</div>`;
    out.push(seite(s, nr, gesamt, fuss));
    nr++;
  });

  lseiten.forEach((teil, i) => {
    const zeilen = teil.map((z) => `<tr>${z.map((x) => `<td><div>${e(x)}</div></td>`).join('')}</tr>`).join('');
    const s = `<div class="kopf"><div><h1>Gefundene Lücken</h1></div><div class="kopf-r">${lseiten.length > 1 ? `Teil ${i + 1} von ${lseiten.length}` : ''}</div></div><table class="liste"><colgroup><col style="width:21%"><col style="width:29%"><col style="width:38%"><col style="width:12%"></colgroup><tr><th>Gerät</th><th>Software</th><th>Lücken</th><th>Schweregrad</th></tr>${zeilen}</table>
<p style="font-size:11px;color:#55657E;margin:10px 0 0">Automatisch erkannt, vor grösseren Eingriffen nachprüfen. Bei einer Versionsnummer kann der Hersteller eine Lücke schon geschlossen haben, ohne die Nummer zu ändern.</p>`;
    out.push(seite(s, nr, gesamt, fuss));
    nr++;
  });

  const html = `<!doctype html><html lang="de"><head><meta charset="utf-8"><title>Netzwerkdokumentation ${e(name)}</title><style>${fontface()}${CSS}</style></head><body>${out.join('')}</body></html>`;
  return { html, name, geraete: geraete.length, hinweise: funde.length };
}
