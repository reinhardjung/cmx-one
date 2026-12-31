/**
 * Netzplan (Regel 187, Reiny 31.12.2026): Kästchen, Verbindungen und Firewall-Regeln dieser Installation. Reine Logik
 * ohne React, damit Plan, Tabellen und draw.io-Datei immer dasselbe zeigen. Ports: Kapitel 5 der Web-Firewall-Anleitung.
 */
import type { PackageKey } from '@cmx/contracts';

export type StatusInfo = { tone: 'ok' | 'warn'; text: string };
export interface NetplanServer {
  name: string;
  ip: string;
}
export interface NetplanData {
  /** Hauptdomain, null = nicht erkennbar (lokal oder IP-Adresse) */
  domain: string | null;
  cmxIp: string;
  /** Internet-Adresse des Büros, '' = nicht angegeben */
  officeIp: string;
  packages: PackageKey[];
  /** gemeinsamer VPN-Server statt eigenes NetBird; host = Name des VPN-Servers */
  shared: boolean;
  /** das eigene NetBird läuft (auch noch während des Wechsels zum gemeinsamen VPN) */
  ownVpn: boolean;
  vpnHost: string;
  webs: NetplanServer[];
  scanner: NetplanServer | null;
  /** Zustand je Kästchen; ohne Eintrag weiss CMX One nichts darüber */
  status: Record<string, StatusInfo | undefined>;
}

export type FirewallKey = 'cmx' | 'web' | 'scan' | 'vpn';
/** Protokoll, Port, Quelle, Wofür */
export type FirewallRule = [string, string, string, string];
export type NodeKind = 'actor' | 'frame' | 'firewall' | 'web' | 'vpn' | 'main' | 'plain';
export interface PlanNode {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  title: string;
  line: string;
  kind: NodeKind;
  info: string[];
  fw?: FirewallKey;
}
export type EdgeColor = 'browser' | 'vpn' | 'ports' | 'out';
export interface PlanEdge {
  id: string;
  from: string;
  to: string;
  color: EdgeColor;
  label: string;
  at: [number, number];
  points: [number, number][];
  group?: 'vpn' | 'customers';
  /** unterbrochen, wenn das VPN ausfällt */
  viaVpn?: boolean;
  info: string[];
}
export const PLAN_SIZE = { w: 1060, h: 832 };
export const SERVER_NAME: Record<FirewallKey, string> = { cmx: 'CMX-Server', web: 'Website-Server', scan: 'Scanner', vpn: 'VPN-Server' };
const OFFICE = 'IP-Adresse deines Büros';
const host = (d: NetplanData, sub: string) => `${sub}.${d.domain ?? 'deine-domain.ch'}`;

/** IPv4 oder IPv6, auch als Netz mit /Länge */
export function isAddress(v: string): boolean {
  const [ip = '', len, more] = v.trim().split('/');
  if (more !== undefined || (len !== undefined && !/^\d{1,3}$/.test(len))) return false;
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
  if (v4) return v4.slice(1).every((n) => Number(n) <= 255) && Number(len ?? 32) <= 32;
  if (!/^[0-9a-f:]+$/i.test(ip) || Number(len ?? 128) > 128) return false;
  const halves = ip.split('::');
  const groups = halves.flatMap((h) => (h ? h.split(':') : []));
  return halves.length <= 2 && groups.every((g) => /^[0-9a-f]{1,4}$/i.test(g)) && (halves.length === 2 ? groups.length < 8 : groups.length === 8);
}

export const firewallKeys = (d: NetplanData): FirewallKey[] => ['cmx', ...(d.webs.length ? ['web' as const] : []), ...(d.scanner ? ['scan' as const] : []), ...(d.shared ? ['vpn' as const] : [])];

export function firewallRules(d: NetplanData, key: FirewallKey): FirewallRule[] {
  const has = (k: PackageKey) => d.packages.includes(k);
  const office = d.officeIp || OFFICE;
  const cmx = d.cmxIp || 'Adresse deines CMX-Servers';
  if (key === 'web')
    return [
      ['TCP', '80, 443', 'alle', 'Websites und Zertifikate'],
      ['UDP', '443', 'alle', 'Websites, schnellere Verbindung'],
      ['TCP', '22', cmx, 'Nur dein CMX-Server'],
    ];
  if (key === 'scan') return [['TCP', '22', cmx, 'Nur dein CMX-Server: Scans starten, Berichte holen']];
  if (key === 'vpn')
    return [
      ['TCP', '80, 443', 'alle', 'Anmelden, Verwaltung, Ausweichweg, Zertifikate'],
      ['UDP', '443, 3478', 'alle', 'Schnellere Verbindung, direkter Weg'],
      ['TCP', '22', office, 'SSH, bis dein erster Computer im VPN ist, danach schliessen'],
    ];
  const out: FirewallRule[] = [
    ['TCP', '80, 443', 'alle', 'CMX One und alle Webadressen, Zertifikate'],
    ['UDP', '443', 'alle', 'dasselbe, schnellere Verbindung'],
  ];
  if (d.ownVpn) out.push(['UDP', '3478', 'alle', 'VPN: Geräte finden den direkten Weg']);
  out.push(['TCP', '22', office, 'SSH für den Notfall, nur du']);
  if (has('mail')) out.push(['TCP', '25', 'alle', 'E-Mails von anderen Mailservern'], ['TCP', '465, 993', 'alle', 'Mail-Apps: senden und lesen'], ['TCP', '4190', 'alle', 'Filterregeln aus Mail-Apps']);
  if (has('team'))
    out.push(['TCP', '40000-40100', 'alle', 'Bild und Ton in Meetings'], ['UDP', '40000-40100', 'alle', 'Bild und Ton in Meetings'], ['TCP', '21115-21117', 'alle', 'Fernwartung'], ['UDP', '21116', 'alle', 'Fernwartung']);
  if (has('guard')) out.push(['TCP', '1514, 1517', 'alle', 'Agenten von Wazuh, auch Linux-PCs von Kunden (1514 nur für alte Agenten)']);
  return out;
}

const PACKAGE_BOX: [PackageKey, string, string, string[]][] = [
  ['guard', 'Guard', 'Überwachung', ['Uptime Kuma, Beszel, PatchMon, Wazuh und FleetDM überwachen Server und Geräte.', 'Die Verwaltung gibt es nur über das VPN. Die Agenten melden sich selbst und brauchen auf ihrem Server keine offene Tür.']],
  ['web', 'Web', 'Git, Newsletter', ['Quellcode der Websites, Newsletter, Formulare und Besucherstatistik.', 'Die Verwaltung liegt hinter dem VPN, Formulare und Abmeldelinks bleiben offen.']],
  ['mail', 'Mail', 'Mail, Webmail', ['Mailserver und Webmail. Andere Mailserver liefern über Port 25, Mail-Apps nutzen 465 und 993.', 'Das Webmail geht ohne VPN, die Verwaltung nur über das VPN.']],
  ['team', 'Team', 'Meetings, Hilfe', ['Meetings mit Gästelink und Fernwartung.', 'Bild und Ton brauchen 40000 bis 40100 als TCP und UDP. Fehlt UDP, bleibt das Bild oft schwarz.']],
  ['business', 'Business', 'Kundenportal', ['Kunden sehen dort ihre Belege und Tickets.', 'Es läuft über Port 443 und braucht keine weiteren Ports.']],
  ['shop', 'Shop', 'Online-Shop', ['Der Shop läuft über Port 443 und ist für alle offen.', 'Er braucht keine weiteren Ports.']],
  ['display', 'Display', 'Bildschirme', ['Anzeigen auf Bildschirmen und Kameras.', 'Die Bildschirme holen ihre Inhalte über Port 443. Die Kameraverwaltung liegt hinter dem VPN.']],
];
const hasTerminal = (d: NetplanData) => d.packages.includes('web') || d.packages.includes('guard');
/** so viele Website-Server stehen einzeln im Plan, der Rest als Zahl */
const WEB_BOXES = 4;

export function planNodes(d: NetplanData): PlanNode[] {
  const N: PlanNode[] = [];
  const n = (id: string, x: number, y: number, w: number, h: number, title: string, line: string, kind: NodeKind, info: string[], fw?: FirewallKey) => N.push({ id, x, y, w, h, title, line, kind, info, fw });
  n('team', 20, 16, 180, 58, 'Dein Team', 'Browser mit Passkey', 'actor', ['Alle Mitarbeitenden öffnen CMX One von überall im Browser und melden sich mit Passkey an.', 'Ein VPN brauchen sie dafür nicht.']);
  n('admin', 220, 16, 180, 58, 'Administration', 'mit NetBird-App', 'actor', ['Nur wer Server verwaltet, braucht die NetBird-App, und nur auf eigenen Geräten.', 'Damit sind Terminal, SSH und die Verwaltung der Dienste erreichbar.']);
  n('apps', 420, 16, 180, 58, 'Geräte und Apps', 'Mail, Meetings, Agenten', 'actor', ['Mail-Apps, Meetings, Fernwartung und Agenten nutzen eigene Ports.', 'Welche offen sein müssen, hängt von deinen Paketen ab.']);
  n('customers', 680, 16, 360, 58, 'Kunden und Besucher', 'Browser, kein VPN nötig', 'actor', ['Kunden öffnen Websites, Shop, Kundenportal und Links zu Belegen im Browser.', 'Geschützt sind sie durch https, Passkey, Rechte und CrowdSec. Ein VPN auf ihrem PC brächte nichts und gäbe einem Virus einen Weg in dein Netz.']);
  const unseen = 'CMX One kann diese Firewall nicht lesen. Vergleiche ihre Regeln mit der Tabelle unten.';
  n('fwcmx', 20, 128, 580, 40, 'Anbieter-Firewall', 'lässt nur die nötigen Ports durch', 'firewall', ['Die erste Tür, direkt beim Anbieter und vor dem Server. Du stellst sie selbst ein.', 'Sie hält auch Ports zu, die Docker an der ufw vorbei öffnet.', unseen], 'cmx');
  n('cmx', 20, 192, 580, 404, 'CMX-Server', d.cmxIp || 'Adresse nicht hinterlegt', 'frame', ['Das Herz der Installation: CMX One, die Anmeldung und alle Zusatzdienste.', 'Von aussen nimmt nur der Webserver Anfragen an. Datenbank und interne Dienste haben keine Tür nach aussen.'], 'cmx');
  n('ufw', 36, 224, 268, 42, 'ufw', 'zweite Tür, auf dem Server', 'firewall', ['Macht dasselbe nochmals, direkt auf dem Server. CMX One stellt sie ein.', 'Zwei Firewalls hintereinander sind Absicht: Ist bei einer etwas falsch eingestellt, hält die andere.']);
  n('crowdsec', 316, 224, 268, 42, 'CrowdSec', 'Türsteher mit Liste', 'firewall', ['Sperrt Adressen, die beim Angreifen auffallen oder als Angreifer bekannt sind.']);
  n('caddy', 36, 276, 548, 38, 'Caddy mit Web-Firewall Coraza', 'Taschenkontrolle für jede Web-Anfrage', 'web', ['Caddy nimmt alle Webadressen an und sorgt für https.', 'Coraza liest die Anfragen und weist eindeutige Angriffe ab.']);
  n('one', 36, 324, 200, 54, 'CMX One', host(d, 'one'), 'main', ['Kontakte, Belege, Tickets, Server und Websites.', 'Von überall mit Passkey erreichbar, auch wenn das VPN ausfällt. Vor heiklen Aktionen wird der Passkey nochmals verlangt.']);
  n('login', 248, 324, 160, 54, 'Pocket ID', host(d, 'login'), 'web', ['Die Anmeldung mit Passkey für CMX One und die Dienste.', 'Richte immer einen zweiten Passkey auf einem anderen Gerät oder USB-Schlüssel ein.']);
  if (d.shared) n('netbird', 420, 324, 164, 54, 'NetBird', 'Mitglied im VPN', 'vpn', ['Der CMX-Server ist Mitglied im gemeinsamen VPN. Der VPN-Server selbst läuft auf einem eigenen kleinen Server.']);
  else n('netbird', 420, 324, 164, 54, 'NetBird', d.vpnHost || host(d, 'vpn'), 'vpn', ['Das eingebaute VPN. Es genügt, wenn du nur einen CMX-Server hast.', 'Fällt es aus, bleibt die Technik zu. CMX One startet es neu und erstellt ein Ticket.']);
  const termix = hasTerminal(d);
  if (termix) n('termix', 36, 388, 268, 42, 'Terminal (Termix)', 'nur über das VPN', 'vpn', ['Der Weg, auf dem CMX One andere Server steuert.', 'Ohne VPN ist es nicht erreichbar.']);
  n('db', termix ? 316 : 36, 388, termix ? 268 : 548, 42, 'Datenbank und Dateien', 'von aussen nie erreichbar', 'plain', ['Liegt im internen Netz des Servers. Es gibt keinen Port nach aussen.']);
  const packs = PACKAGE_BOX.filter(([k]) => d.packages.includes(k));
  const cols = Math.min(4, packs.length);
  packs.forEach(([k, title, line, info], i) => {
    const w = (548 - (cols - 1) * 8) / cols;
    n(`p_${k}`, 36 + (i % 4) * (w + 8), 440 + Math.floor(i / 4) * 50, w, 42, title, line, 'plain', info);
  });
  n('backup', 36, 542, 548, 38, 'Sicherungen, täglich', '14 Tage auf dem Server', 'plain', ['CMX One sichert Datenbank, Dateien und Zusatzdienste jede Nacht.', 'Das genügt nicht allein: Es braucht eine Kopie an einem zweiten Standort und eine Sicherung des ganzen Servers.']);

  if (d.webs.length) {
    const many = d.webs.length > 1;
    const boxes = many ? d.webs.slice(0, d.webs.length > WEB_BOXES ? WEB_BOXES - 1 : WEB_BOXES) : [];
    const rest = many ? d.webs.length - boxes.length : 0;
    const rows = Math.ceil((boxes.length + (rest ? 1 : 0)) / 2);
    n('fwweb', 680, 128, 360, 40, 'Anbieter-Firewall', many ? 'vor jedem Website-Server' : '80, 443 · 22 nur vom CMX-Server', 'firewall', ['Dieselbe Idee wie beim CMX-Server, mit weniger offenen Ports.', unseen], 'web');
    n('web', 680, 192, 360, 290 + rows * 46, many ? `${d.webs.length} Website-Server` : 'Website-Server', many ? 'alle gleich aufgebaut' : d.webs[0]!.ip, 'frame', [
      ...(many ? [`${d.webs.map((w) => `${w.name} (${w.ip || 'ohne Adresse'})`).join(', ')}.`] : [`${d.webs[0]!.name}.`]),
      'Zeigt Websites mit Astro und WordPress. CMX One richtet ihn ein.',
    ], 'web');
    n('ufww', 696, 224, 158, 42, 'ufw', 'zweite Tür', 'firewall', ['Die zweite Tür, direkt auf dem Website-Server. CMX One stellt sie ein.']);
    n('crowdsecw', 866, 224, 158, 42, 'CrowdSec', 'Türsteher mit Liste', 'firewall', ['Sperrt auffällige und bekannte Angreifer, bevor sie eine Website erreichen.']);
    n('caddyw', 696, 276, 328, 38, 'Caddy mit Coraza', 'Web-Firewall je Website', 'web', ['Bei neuen Websites wird zuerst nur beobachtet. Nach 3 Tagen weist die Web-Firewall eindeutige Angriffe ab, danach wird sie in Stufen strenger.']);
    n('astro', 696, 324, 158, 54, 'Astro', 'fertige Seiten', 'main', ['Fertige Seiten ohne Datenbank. Dadurch gibt es wenig Angriffsfläche.']);
    n('wp', 866, 324, 158, 54, 'WordPress', 'je Website abgeschottet', 'main', ['Jede Website hat einen eigenen Bereich und eine eigene Datenbank.', 'Wird eine gehackt, kommt der Angreifer nicht direkt zur nächsten.']);
    n('dbw', 696, 388, 328, 36, 'Datenbank', 'nur intern', 'plain', ['Von aussen nie erreichbar.']);
    n('backupw', 696, 434, 328, 36, 'Sicherungen, täglich', 'auf dem Website-Server', 'plain', ['Dateien und Datenbank jeder Website, jede Nacht.', 'Ist unter System → Backup ein Speicher verbunden, schickt der Server den neusten Stand über Port 443 an CMX One. Nur CMX One spricht mit dem Speicher.']);
    boxes.forEach((w, i) => n(`web_${i}`, 696 + (i % 2) * 170, 480 + Math.floor(i / 2) * 46, 158, 38, w.name, w.ip, 'plain', ['Einer deiner Website-Server. Er ist gleich aufgebaut und bekommt dieselben Firewall-Regeln wie die anderen.'], 'web'));
    if (rest) n('web_rest', 866, 526, 158, 38, `und ${rest} weitere`, 'gleich aufgebaut', 'plain', [`${d.webs.slice(boxes.length).map((w) => `${w.name} (${w.ip || 'ohne Adresse'})`).join(', ')}.`], 'web');
  }
  if (d.scanner) {
    n('fwscan', 20, 668, 200, 40, 'Anbieter-Firewall', '22 nur vom CMX-Server', 'firewall', ['Nur eine Regel: SSH vom CMX-Server. Ausgehend muss alles offen sein, sonst sind die Berichte falsch.', unseen], 'scan');
    n('scan', 20, 718, 200, 60, 'Scanner', d.scanner.ip || d.scanner.name, 'main', ['Prüft Internetanschlüsse und Domains von aussen, mit Einverständnis des Kunden.', 'Er steht bewusst für sich: Sperrt ein Kunde seine Adresse, ist CMX One nicht betroffen.'], 'scan');
  }
  if (d.packages.includes('guard')) n('net', 270, 718, 180, 60, 'Netz des Kunden', 'Router, PCs, NetScan', 'plain', ['Der NetScan läuft auf einem Computer beim Kunden und lädt sein Ergebnis über Port 443 hoch.', 'Beim Kunden muss keine Tür geöffnet werden.']);
  if (d.shared) {
    n('fwvpn', 500, 668, 170, 40, 'Anbieter-Firewall', '443 und UDP 3478', 'firewall', ['Auch der kleine VPN-Server bekommt seine eigene Firewall.', unseen], 'vpn');
    n('vpn', 500, 718, 170, 60, 'VPN-Server', d.vpnHost, 'vpn', ['Ein kleiner eigener Server für Betreiber mit mehreren Servern: eine App, eine Anmeldung für alle.', 'Fällt ein CMX-Server aus, kommst du trotzdem noch an die anderen. Partner und Kunden gehören nicht hinein.'], 'vpn');
  }
  n('s3', 730, 718, 150, 60, 'Zweiter Standort', 'Kopie im S3-Speicher', 'plain', ['Kopia, das Sicherungsprogramm in CMX One, schickt verschlüsselte Kopien von CMX One und den Websites an einen S3-Speicher.', 'Er steht in einem anderen Rechenzentrum, beim gleichen oder bei einem anderen Anbieter, immer mit eigenem Konto und Löschsperre. Ein anderer Anbieter schützt auch, wenn der erste ganz ausfällt.']);
  n('inet', 890, 718, 150, 60, 'Internet', 'Updates, Mailversand', 'plain', ['Updates, Zertifikate und Mailversand gehen vom Server aus nach aussen. Dafür braucht es keine eingehende Regel.']);
  return N;
}

export function planEdges(d: NetplanData): PlanEdge[] {
  const E: PlanEdge[] = [];
  const e = (id: string, from: string, to: string, color: EdgeColor, label: string, at: [number, number], points: [number, number][], info: string[], o: Pick<PlanEdge, 'group' | 'viaVpn'> = {}) => E.push({ id, from, to, color, label, at, points, info, ...o });
  const has = (k: PackageKey) => d.packages.includes(k);
  const vpn = { group: 'vpn', viaVpn: true } as const;
  e('team', 'team', 'fwcmx', 'browser', '443', [118, 104], [[110, 74], [110, 128]], ['CMX One im Browser, verschlüsselt mit https.', 'Bleibt auch offen, wenn das VPN ausfällt.']);
  if (d.shared) e('admin', 'admin', 'fwvpn', 'vpn', 'VPN', [398, 92], [[380, 74], [380, 98], [640, 98], [640, 668]], ['Die NetBird-App verbindet sich mit dem gemeinsamen VPN-Server, über 443 und UDP 3478.'], vpn);
  else e('admin', 'admin', 'fwcmx', 'vpn', 'VPN, 443', [318, 104], [[310, 74], [310, 128]], ['Port 443 und UDP 3478.', 'Die NetBird-App baut einen verschlüsselten Tunnel auf. Darin laufen Terminal, SSH und die Verwaltung der Dienste.'], vpn);
  const own = [has('mail') && 'Mail: 25, 465, 993, 4190', has('team') && 'Team: 40000-40100, 21115-21117', has('guard') && 'Guard: 1514, 1517'].filter(Boolean);
  if (own.length) e('apps', 'apps', 'fwcmx', 'ports', 'eigene Ports', [448, 122], [[440, 74], [440, 128]], [own.join(' · ')]);
  e('customers', 'customers', 'fwcmx', 'browser', '443', [646, 104], [[700, 74], [700, 110], [570, 110], [570, 128]], ['Kundenportal, Shop und Links zu Belegen laufen über den CMX-Server.'], { group: 'customers' });
  if (d.webs.length) {
    e('sites', 'customers', 'fwweb', 'browser', '80, 443', [868, 106], [[860, 74], [860, 128]], ['Besucher öffnen die Websites deiner Kunden.'], { group: 'customers' });
    e('ssh', 'cmx', 'web', 'vpn', 'SSH', [610, 402], [[600, 409], [680, 409]], ['CMX One richtet Websites ein und spielt Updates ein. SSH läuft durch das VPN.'], vpn);
    if (has('guard')) e('agents', 'web', 'cmx', 'ports', 'Agenten', [606, 468], [[680, 454], [600, 454]], ['Die Agenten melden Zustand und Angriffe über 443 und 1517. Der Website-Server fragt selbst an.']);
  }
  if (d.scanner) {
    e('scanner', 'cmx', 'fwscan', 'vpn', 'SSH 22', [128, 636], [[120, 596], [120, 668]], ['CMX One startet Scans und holt die Berichte.', 'Der Weg geht direkt zum Scanner, nicht durch das VPN.']);
    if (has('guard')) e('scan', 'scan', 'net', 'out', '', [232, 738], [[220, 748], [270, 748]], ['Die Prüfung von aussen, nur mit Einverständnis des Kunden.']);
  }
  if (has('guard')) e('netscan', 'net', 'cmx', 'browser', 'NetScan 443', [368, 640], [[360, 718], [360, 596]], ['Der Computer beim Kunden lädt das Ergebnis selbst hoch.'], { group: 'customers' });
  if (d.shared) {
    e('vpncmx', 'cmx', 'fwvpn', 'vpn', 'VPN', [548, 650], [[540, 596], [540, 668]], ['Der CMX-Server verbindet sich selbst mit dem VPN-Server.'], vpn);
    const web = planNodes(d).find((x) => x.id === 'web');
    if (web) e('vpnweb', 'web', 'vpn', 'vpn', 'VPN', [708, web.y + web.h + 20], [[700, web.y + web.h], [700, 748], [670, 748]], ['Die Website-Server sind ebenfalls Mitglied im VPN.'], vpn);
  }
  e('copy', 'cmx', 's3', 'out', 'Kopie, 443', [728, 706], [[565, 596], [565, 636], [805, 636], [805, 718]], ['Verschlüsselt nach aussen. Dafür braucht es keine neue Regel.']);
  e('out', 'cmx', 'inet', 'out', 'ausgehend', [886, 612], [[588, 596], [588, 618], [965, 618], [965, 718]], ['Der Server fragt selbst an. Antworten lässt die Firewall von selbst durch.']);
  return E;
}

export type PlanView = 'all' | 'vpn' | 'customers' | 'down' | 'trace';
export const PLAN_VIEWS: { key: PlanView; label: string }[] = [
  { key: 'all', label: 'Alle Verbindungen' },
  { key: 'vpn', label: 'Nur VPN' },
  { key: 'customers', label: 'Nur Kunden' },
  { key: 'down', label: 'VPN ausgefallen' },
  { key: 'trace', label: 'Anfrage verfolgen' },
];
/** Kästchen, die eine Ansicht hervorhebt */
export const VIEW_NODES: Partial<Record<PlanView, Set<string>>> = {
  customers: new Set(['customers', 'fwcmx', 'cmx', 'ufw', 'crowdsec', 'caddy', 'one', 'login', 'p_business', 'p_shop', 'p_mail', 'p_web', 'p_team', 'fwweb', 'web', 'ufww', 'crowdsecw', 'caddyw', 'astro', 'wp', 'net']),
  vpn: new Set(['admin', 'fwcmx', 'cmx', 'netbird', 'termix', 'p_guard', 'fwweb', 'web', 'ufww', 'fwvpn', 'vpn', 'web_0', 'web_1', 'web_2', 'web_3', 'web_rest']),
};

export interface TraceStep {
  node: string;
  text: string;
  end?: 'ok' | 'stop';
}
const TRACES: { key: string; title: string; steps: TraceStep[] }[] = [
  {
    key: 'team',
    title: 'Dein Team öffnet CMX One',
    steps: [
      { node: 'team', text: 'Jemand aus deinem Team öffnet CMX One im Browser.' },
      { node: 'fwcmx', text: 'Port 443 steht in den Regeln. Die Tür ist offen.' },
      { node: 'ufw', text: 'Auch die zweite Tür lässt 443 durch.' },
      { node: 'crowdsec', text: 'Die Adresse ist nicht als Angreifer bekannt.' },
      { node: 'caddy', text: 'In der Anfrage steckt nichts Verdächtiges.' },
      { node: 'login', text: 'Mit dem Passkey ist klar, wer es ist. CMX One öffnet sich.', end: 'ok' },
    ],
  },
  {
    key: 'terminal',
    title: 'Ein Angreifer probiert das Terminal',
    steps: [
      { node: 'apps', text: 'Jemand aus dem Internet sucht nach Zugängen zur Technik.' },
      { node: 'fwcmx', text: 'Port 443 ist offen, Port 22 dagegen nur für deine Adresse.' },
      { node: 'ufw', text: '443 darf durch.' },
      { node: 'caddy', text: 'Die Adresse des Terminals ist nur aus dem VPN erreichbar. Hier ist Schluss.', end: 'stop' },
    ],
  },
  {
    key: 'known',
    title: 'Ein bekannter Angreifer kommt',
    steps: [
      { node: 'apps', text: 'Die Anfrage kommt von einer Adresse, die schon anderswo angegriffen hat.' },
      { node: 'fwcmx', text: 'Port 443 ist offen, die Firewall schaut nicht auf den Absender.' },
      { node: 'ufw', text: 'Auch hier zählt nur der Port.' },
      { node: 'crowdsec', text: 'Der Türsteher findet die Adresse auf seiner Liste. Hier ist Schluss.', end: 'stop' },
    ],
  },
  {
    key: 'attack',
    title: 'Jemand versteckt einen Angriff in der Adresse',
    steps: [
      { node: 'apps', text: 'Der Absender ist neu und unauffällig.' },
      { node: 'fwcmx', text: 'Port 443 ist offen.' },
      { node: 'ufw', text: '443 darf durch.' },
      { node: 'crowdsec', text: 'Der Absender steht noch auf keiner Liste.' },
      { node: 'caddy', text: 'Coraza erkennt den eindeutigen Angriff und weist die Anfrage ab.', end: 'stop' },
    ],
  },
  {
    key: 'port',
    title: 'Ein unbekanntes Programm öffnet einen Port',
    steps: [
      { node: 'cmx', text: 'Auf dem Server startet versehentlich ein Programm in Docker und öffnet einen neuen Port.' },
      { node: 'ufw', text: 'Docker geht an der ufw vorbei. Sie hält den Port nicht zu.' },
      { node: 'fwcmx', text: 'Beim Anbieter steht der Port nicht in den Regeln. Von aussen bleibt er zu.' },
      { node: 'one', text: 'CMX One erstellt ein Ticket mit «Erlauben» und «Schliessen». Ohne Antwort schliesst es den Port nach 24 Stunden selbst.', end: 'ok' },
    ],
  },
];

export const traces = (d: NetplanData) => TRACES.filter((t) => t.key !== 'terminal' || hasTerminal(d));

/* draw.io: dieselben Kästchen und Linien, Dienste liegen im Rahmen ihres Servers; zweite Seite mit den Regeln */
const FILL: Record<NodeKind, [string, string, string]> = {
  actor: ['#2F7BFF', 'none', '#FFFFFF'], main: ['#2F7BFF', 'none', '#FFFFFF'], frame: ['#F8FAFD', '#B9C6D8', '#172033'], firewall: ['#FFF4DF', '#B7791F', '#172033'],
  web: ['#EAF4FF', '#2F7BFF', '#172033'], vpn: ['#E3F5F1', '#0E8A77', '#172033'], plain: ['#FFFFFF', '#B9C6D8', '#172033'],
};
const LINE: Record<EdgeColor, string> = { browser: '#2F7BFF', vpn: '#0E8A77', ports: '#B7791F', out: '#5B6676' };
// Steuerzeichen sind in XML verboten; Zeilenumbrüche im Attribut als Zeichenreferenz
const esc = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/[&<>"'\n]/g, (c) => `&#${c.charCodeAt(0)};`);

export function drawioXml(d: NetplanData): string {
  const nodes = planNodes(d);
  const frameOf = (n: PlanNode) => (n.kind === 'frame' ? undefined : nodes.find((f) => f.kind === 'frame' && n.x >= f.x && n.y >= f.y && n.x + n.w <= f.x + f.w && n.y + n.h <= f.y + f.h));
  const boxes = [...nodes]
    .sort((a, b) => Number(b.kind === 'frame') - Number(a.kind === 'frame'))
    .map((n) => {
      const p = frameOf(n);
      const [fill, stroke, font] = FILL[n.kind];
      const frame = n.kind === 'frame';
      const label = `<b>${esc(n.title)}</b>${n.line ? `${frame ? ' &nbsp; ' : '<br>'}<font style="font-size:${frame ? 12 : 10}px">${esc(n.line)}</font>` : ''}`;
      const tip = [d.status[n.id] && `Stand: ${d.status[n.id]!.text}`, n.info.join(' '), n.fw && `Offene Ports: ${firewallRules(d, n.fw).map((r) => `${r[0]} ${r[1]} (${r[2]})`).join('; ')}`].filter(Boolean).join('\n');
      return `<UserObject label="${esc(label)}" tooltip="${esc(tip)}" id="${n.id}"><mxCell style="rounded=1;arcSize=${frame ? 3 : 12};whiteSpace=wrap;html=1;fillColor=${fill};strokeColor=${stroke};fontColor=${font};fontSize=${frame ? 15 : 12};${frame ? 'container=1;collapsible=0;verticalAlign=top;align=left;spacingLeft=10;spacingTop=2;' : ''}" vertex="1" parent="${p?.id ?? '1'}"><mxGeometry x="${n.x - (p?.x ?? 0)}" y="${n.y - (p?.y ?? 0)}" width="${n.w}" height="${n.h}" as="geometry"/></mxCell></UserObject>`;
    });
  const anchor = (id: string, [x, y]: [number, number]) => {
    const n = nodes.find((q) => q.id === id)!;
    return [(x - n.x) / n.w, (y - n.y) / n.h].map((v) => Number(Math.min(1, Math.max(0, v)).toFixed(4)));
  };
  const lines = planEdges(d).map((e) => {
    const [ex, ey] = anchor(e.from, e.points[0]!);
    const [ix, iy] = anchor(e.to, e.points.at(-1)!);
    const mid = e.points.slice(1, -1).map(([x, y]) => `<mxPoint x="${x}" y="${y}"/>`).join('');
    return `<UserObject label="${esc(e.label)}" tooltip="${esc(e.info.join(' '))}" id="e_${e.id}"><mxCell style="edgeStyle=orthogonalEdgeStyle;rounded=0;html=1;endArrow=block;endFill=1;strokeWidth=2;strokeColor=${LINE[e.color]};fontColor=${LINE[e.color]};fontSize=11;fontStyle=1;labelBackgroundColor=#FFFFFF;exitX=${ex};exitY=${ey};exitDx=0;exitDy=0;entryX=${ix};entryY=${iy};entryDx=0;entryDy=0;" edge="1" parent="1" source="${e.from}" target="${e.to}"><mxGeometry relative="1" as="geometry">${mid ? `<Array as="points">${mid}</Array>` : ''}</mxGeometry></mxCell></UserObject>`;
  });
  let y = 20;
  const tables = firewallKeys(d).map((k) => {
    const rules = firewallRules(d, k);
    const h = 60 + rules.length * 24;
    const row = (cells: string[], tag: string) => `<tr>${cells.map((c) => `<${tag}>${esc(c)}</${tag}>`).join('')}</tr>`;
    const html = `<b>${SERVER_NAME[k]}</b><table border="1" cellpadding="4" style="border-collapse:collapse;width:100%;font-size:12px">${row(['Protokoll', 'Port', 'Quelle', 'Wofür'], 'th')}${rules.map((r) => row(r, 'td')).join('')}</table>`;
    const cell = `<mxCell id="r_${k}" value="${esc(html)}" style="text;html=1;whiteSpace=wrap;overflow=fill;align=left;verticalAlign=top;fontColor=#172033;" vertex="1" parent="1"><mxGeometry x="20" y="${y}" width="720" height="${h}" as="geometry"/></mxCell>`;
    y += h + 24;
    return cell;
  });
  const page = (id: string, name: string, body: string) => `<diagram id="${id}" name="${name}"><mxGraphModel dx="1200" dy="900" grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1" pageWidth="1169" pageHeight="827" math="0" shadow="0"><root><mxCell id="0"/><mxCell id="1" parent="0"/>${body}</root></mxGraphModel></diagram>`;
  return `<mxfile host="CMX One">${page('plan', 'Netzplan', boxes.join('') + lines.join(''))}${page('regeln', 'Firewall-Regeln', tables.join(''))}</mxfile>`;
}
