import { inPackages, mainDomain, TICKET_PACKAGES, type ModuleKey, type PackageKey } from '@cmx/contracts';
import {
  Activity,
  BarChart3,
  Cctv,
  CircleArrowUp,
  Network,
  Newspaper,
  Laptop,
  Terminal,
  Radar,
  RefreshCw,
  ShieldCheck,
  Siren,
  Archive,
  Blocks,
  Boxes,
  Briefcase,
  Calendar,
  Code,
  Compass,
  CreditCard,
  Files,
  FolderKanban,
  Gauge,
  Globe,
  LockKeyhole,
  Workflow,
  LayoutDashboard,
  LayoutGrid,
  LayoutTemplate,
  ListChecks,
  Timer,
  Lock,
  Mail,
  Monitor,
  Package,
  QrCode,
  ArrowLeftRight,
  Layers,
  UserCheck,
  ScanLine,
  Receipt,
  ScrollText, Target,
  BookOpen,
  Server,
  ServerCog,
  SlidersHorizontal,
  Database,
  DatabaseBackup,
  ShoppingCart,
  Sparkles,
  Ticket,
  Users,
  Video,
  type LucideIcon,
} from '@cmx/core';

/**
 * Navigationsmodell, abgeleitet aus den Referenzaufnahmen (Icon-Rail + Modulnavigation).
 * Einträge ohne bestätigte Fachansicht sind als `placeholder` markiert und werden ehrlich als
 * „noch nicht spezifiziert“ dargestellt (kein erfundener Funktionsumfang).
 */
export interface NavItem {
  key: string;
  label: string;
  icon: LucideIcon;
  /** Pfad ohne führendes '#/' */
  path: string;
  perm?: ModuleKey;
  /** externes Ziel (z. B. Webmail): öffnet in einem eigenen, benannten Tab, der wiederverwendet wird */
  external?: () => string | null;
  /** nur für die Administration sichtbar (z. B. Newsletter, 16.12.2026) */
  adminOnly?: boolean;
  /** weitere Gruppen im Bereich: davor steht eine feine Trennlinie wie in der Bereichsliste (Regel 101) */
  group?: 2 | 3;
}

/** Webmail der Installation: webmail.<Basisdomain> (one.example.ch → webmail.example.ch); lokal ohne Domain keine Angabe */
export function webmailUrl(): string | null {
  const parts = window.location.hostname.split('.');
  return parts.length >= 3 ? `https://webmail.${parts.slice(1).join('.')}` : null;
}
/** Startseite der Installation: https://<Basisdomain>/ (one.cloudmeister.one → https://cloudmeister.one/); lokal ohne Domain keine Angabe */
export function homepageUrl(hostname: string = window.location.hostname): string | null {
  const domain = mainDomain(hostname);
  return domain ? `https://${domain}/` : null;
}
/** Name des Webmail-Tabs: jeder Klick auf „Mail“ landet im selben Tab (Entscheid 15.12.2026) */
export const WEBMAIL_TAB = 'cmx-webmail';
/** Webmail im eigenen, wiederverwendeten Tab öffnen (Mail-Dashboard, Hinweisfenster) */
export function openWebmail(url?: string | null) {
  const target = url || webmailUrl();
  if (target) window.open(target, WEBMAIL_TAB, 'noopener');
}
/** „Mail an Kontakt“: Webmail-Verfassen (Bulwark mailto-Deep-Link) im Mail-Tab; ohne Webmail das Mailprogramm */
export function openMailCompose(to: string) {
  const base = webmailUrl();
  const mailto = `mailto:${to}`;
  if (!base) return void (window.location.href = mailto);
  window.open(`${base}/protocol/mailto?url=${encodeURIComponent(mailto)}`, WEBMAIL_TAB, 'noopener');
}

export interface ModuleDef {
  key: string;
  label: string;
  heading: string;
  icon: LucideIcon;
  group: 1 | 2 | 3;
  items: NavItem[];
  /** nur für die Administration sichtbar (Entscheid 15.12.2026: Monitoring) */
  adminOnly?: boolean;
}

const dash: NavItem = { key: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, path: 'dashboard', perm: 'dashboard' };
const contacts: NavItem = { key: 'contacts', label: 'Kontakte', icon: Users, path: 'contacts', perm: 'contacts' };
const articles: NavItem = { key: 'articles', label: 'Artikel', icon: Package, path: 'articles', perm: 'articles' };
const receipts: NavItem = { key: 'receipts', label: 'Belege', icon: Receipt, path: 'receipts', perm: 'receipts' };
const agreements: NavItem = { key: 'agreements', label: 'Verträge', icon: ScrollText, path: 'agreements', perm: 'receipts' };
const budget: NavItem = { key: 'budget', label: 'Budget', icon: Target, path: 'budget', perm: 'budget', adminOnly: true };
const payments: NavItem = { key: 'payments', label: 'Zahlungen', icon: CreditCard, path: 'payments', perm: 'payments' };
const inventory: NavItem = { key: 'inventory', label: 'Geräte', icon: Laptop, path: 'inventory', perm: 'inventory' };
const files: NavItem = { key: 'files', label: 'Dateien', icon: Files, path: 'files', perm: 'files' };
const projects: NavItem = { key: 'projects', label: 'Projekte', icon: FolderKanban, path: 'projects', perm: 'projects' };
const servers: NavItem = { key: 'servers', label: 'Server', icon: Server, path: 'servers', perm: 'servers' };
const instances: NavItem = { key: 'instances', label: 'Instanzen', icon: Boxes, path: 'instances', perm: 'instances' };
const vault: NavItem = { key: 'vault', label: 'Tresor', icon: Lock, path: 'vault', perm: 'vault' };
const credentials: NavItem = { key: 'credentials', label: 'Zugangsdaten', icon: LockKeyhole, path: 'credentials', perm: 'credentials' };
const calendar: NavItem = { key: 'calendar', label: 'Kalender', icon: Calendar, path: 'calendar', perm: 'tasks' };

/** Reihenfolge der Punkte je Bereich: DESIGN-DECISIONS.md Nr. 101 */
export const MODULES: ModuleDef[] = [
  { key: 'start', label: 'Start', heading: 'CMX One', icon: Compass, group: 1, items: [dash, contacts, articles, receipts, files, projects, servers, instances] },
  // KI-Assistent (14.12.2026): Qwen als Hauptclient, direkt nach Start
  // Dashboard zum KI-Mitarbeiter und zur KI (22.12.2026, Regel 117)
  { key: 'assistant', label: 'KI', heading: 'KI', icon: Sparkles, group: 1, items: [{ key: 'ki', label: 'Dashboard', icon: LayoutDashboard, path: 'ki' }, { key: 'assistant', label: 'Assistent', icon: Sparkles, path: 'assistant' }] },
  { key: 'business', label: 'Business', heading: 'Business', icon: Briefcase, group: 1, items: [dash, contacts, articles, receipts, agreements, payments, budget, projects, servers, instances, files] },
  {
    key: 'projects',
    label: 'Projekte',
    heading: 'Projekte',
    icon: FolderKanban,
    group: 1,
    items: [
      dash,
      projects,
      { key: 'tasks', label: 'Aufgaben', icon: ListChecks, path: 'tasks', perm: 'tasks' },
      calendar,
      { key: 'time', label: 'Zeiterfassung', icon: Timer, path: 'time', perm: 'tasks' },
      contacts,
      // Dateien zuletzt, auch in Tickets (Reiny 27.12.2026, Regel 101), dieselbe Seite wie in Business
      files,
    ],
  },
  // Bereich „Inventar“ (17.12.2026, vorher Reiter unter Business): Geräte, Sets, wer hat was, Übergaben, Scanner
  {
    key: 'inventory',
    label: 'Inventar',
    heading: 'Inventar',
    icon: QrCode,
    group: 1,
    items: [
      inventory,
      { key: 'inventory-sets', label: 'Sets', icon: Layers, path: 'inventory-sets', perm: 'inventory' },
      { key: 'inventory-usage', label: 'Im Einsatz', icon: UserCheck, path: 'inventory-usage', perm: 'inventory' },
      { key: 'inventory-handovers', label: 'Übergaben', icon: ArrowLeftRight, path: 'inventory-handovers', perm: 'inventory' },
      { key: 'inventory-scan', label: 'Scanner', icon: ScanLine, path: 'inventory-scan', perm: 'inventory' },
      contacts,
    ],
  },
  // G27: Tickets und Support zusammengeführt; die frühere Support-Übersicht ist das Tickets-Dashboard
  {
    key: 'tickets',
    label: 'Tickets',
    heading: 'Tickets',
    icon: Ticket,
    group: 1,
    items: [
      { key: 'support', label: 'Dashboard', icon: LayoutDashboard, path: 'support', perm: 'tickets' },
      { key: 'tickets', label: 'Tickets', icon: Ticket, path: 'tickets', perm: 'tickets' },
      // Wissen (20.12.2026): Textbausteine und Anleitungen für die Hilfeseite
      { key: 'knowledge', label: 'Wissen', icon: BookOpen, path: 'knowledge', perm: 'tickets' },
      { key: 'remote-support', label: 'Fernwartung', icon: Monitor, path: 'remote-support', perm: 'tickets' },
      contacts,
      // Alarme (22.12.2026, vorher unter Monitor): Adresse bleibt monitoring/alarms, weiterhin nur Administration
      { key: 'mon-alarms', label: 'Alarme', icon: Siren, path: 'monitoring/alarms', perm: 'servers', adminOnly: true },
      // Server und Instanzen direkt unter Alarme (Reiny 25.12.2026, Regel 101), dieselben Seiten wie im Bereich Server
      servers,
      instances,
      files,
    ],
  },
  // Bereich „Dateien“ aufgelöst (16.12.2026): Dateien stehen in Business, Projekte, Tickets und Office, Tresor, Zugangsdaten und Newsletter in Office (22.12.2026)
  // „Office“ (15.12.2026): Mail, Meetings und die Kommunikation; Schlüssel bleibt „meeting“ (Lesezeichen, Dashboard-Einstellungen)
  {
    key: 'meeting',
    label: 'Office',
    heading: 'Office',
    icon: Mail,
    group: 1,
    items: [dash, { key: 'mail', label: 'Mail', icon: Mail, path: 'mail', external: webmailUrl /* 17.12.2026: öffnet das Webmail wie früher das Symbol in der Fusszeile; ohne Domain das Mail-Dashboard */ }, { key: 'meetings', label: 'Meetings', icon: Video, path: 'meetings', perm: 'contacts' }, calendar, projects, files, vault, credentials, { key: 'newsletter', label: 'Newsletter', icon: Newspaper, path: 'newsletter', adminOnly: true }, contacts],
  },
  {
    key: 'server',
    label: 'Server',
    heading: 'Server',
    icon: Server,
    group: 2,
    items: [
      dash,
      servers,
      instances,
      credentials,
      { key: 'keys', label: 'SSH-Keys', icon: ServerCog, path: 'keys', perm: 'sshkeys' },
      { key: 'snippets', label: 'Snippets', icon: Code, path: 'snippets', perm: 'snippets' },
      contacts,
    ],
  },
  // Bereich „Backup“ aufgelöst (16.12.2026): eine Seite „Backup“ (Kennzahlen und Sicherungen) unter System
  // Bereich „Video“ aufgelöst (16.12.2026): eine Seite „Video“ (Kennzahlen, Live, Aufnahmen) unter System
  // Bereich „Display“ (22.12.2026, Regel 113): Displays zeigen Vorlagen, Vorlagen bestehen aus Kacheln
  {
    key: 'display',
    label: 'Display',
    heading: 'Display',
    icon: Monitor,
    group: 2,
    adminOnly: true,
    items: [
      { key: 'displays', label: 'Displays', icon: Monitor, path: 'displays' },
      { key: 'display-templates', label: 'Vorlagen', icon: LayoutTemplate, path: 'display-templates' },
      { key: 'display-tiles', label: 'Kacheln', icon: LayoutGrid, path: 'display-tiles' },
    ],
  },
  { key: 'shop', label: 'Shop', heading: 'Shop', icon: ShoppingCart, group: 2, items: [dash, articles, servers, instances, { key: 'meetings', label: 'Meetings', icon: Video, path: 'meetings', perm: 'contacts' }, contacts] },
  // Bereich Monitor (13.12.2026, bis 15.12.2026 „Monitoring“): Leitstand aller eingebundenen Dienste mit CMX-eigener Detailansicht
  {
    key: 'monitoring',
    label: 'Monitor',
    heading: 'Monitor',
    icon: Activity,
    group: 2,
    adminOnly: true,
    items: [
      { key: 'monitoring', label: 'Übersicht', icon: LayoutDashboard, path: 'monitoring', perm: 'servers' },
      { key: 'mon-uptime', label: 'Uptimes', icon: Globe, path: 'monitoring/uptime-kuma', perm: 'servers' },
      { key: 'mon-beszel', label: 'Beszel', icon: Server, path: 'monitoring/beszel', perm: 'servers' },
      { key: 'mon-wazuh', label: 'Wazuh', icon: ShieldCheck, path: 'monitoring/wazuh', perm: 'servers' },
      { key: 'mon-patchmon', label: 'PatchMon', icon: RefreshCw, path: 'monitoring/patchmon', perm: 'servers' },
      { key: 'mon-backup', label: 'Kopia', icon: Archive, path: 'monitoring/backup', perm: 'servers' },
      { key: 'mon-site-backups', label: 'Sites-Backup', icon: DatabaseBackup, path: 'monitoring/site-backups', perm: 'servers' },
      { key: 'mon-fleet', label: 'FleetDM', icon: Laptop, path: 'monitoring/fleet', perm: 'servers' },
      { key: 'mon-frigate', label: 'Frigate', icon: Cctv, path: 'monitoring/frigate', perm: 'servers' },
      { key: 'mon-umami', label: 'Umami', icon: BarChart3, path: 'monitoring/umami', perm: 'servers' },
      { key: 'mon-mail', label: 'Stalwart', icon: Mail, path: 'monitoring/mail', perm: 'servers' },
      { key: 'mon-meet', label: 'MiroTalk', icon: Video, path: 'monitoring/meet', perm: 'servers' },
      { key: 'mon-terminal', label: 'Termix', icon: Terminal, path: 'monitoring/terminal', perm: 'servers' },
    ],
  },
  // System (15.12.2026): unten bündig in der Bereichsliste, nur Administration; Updates seit 17.12.2026
  { key: 'system', label: 'System', heading: 'System', icon: SlidersHorizontal, group: 3, adminOnly: true, items: [{ key: 'system', label: 'Dashboard', icon: LayoutDashboard, path: 'system' }, { key: 'system-data', label: 'Daten', icon: Database, path: 'system-data' }, { key: 'backup', label: 'Backup', icon: Archive, path: 'backup', perm: 'backup' }, { key: 'video', label: 'Video', icon: Cctv, path: 'video' }, { key: 'system-updates', label: 'Updates', icon: CircleArrowUp, path: 'system-updates' }, { key: 'system-packages', label: 'Pakete', icon: Blocks, path: 'system-packages' }, { key: 'system-vpn', label: 'VPN', icon: LockKeyhole, path: 'system-vpn' }, { key: 'netscan', label: 'NetScan', icon: Network, path: 'netscan', perm: 'files', group: 2 }, { key: 'webscan', label: 'WebScan', icon: Radar, path: 'webscan', perm: 'files', group: 2 }, { key: 'sitescan', label: 'SiteScan', icon: Gauge, path: 'sitescan', perm: 'files', group: 2 }, { key: 'mailscan', label: 'MailScan', icon: Mail, path: 'mailscan', group: 2 }, { key: 'system-netplan', label: 'Netzplan', icon: Workflow, path: 'system-netplan', group: 3 }] },
];

/**
 * Pakete (Regel 136): Welche Bereiche und Seiten nur mit einem der genannten Pakete erscheinen – im Menü, in den
 * Dashboards und in der Fusszeile. Was hier fehlt, gehört zum Kern und ist immer da.
 */
const MODULE_NEED: Record<string, PackageKey[]> = { projects: ['team'], inventory: ['business', 'team', 'guard'], tickets: TICKET_PACKAGES, server: ['web', 'guard'], display: ['display'], shop: ['shop'], monitoring: ['guard'] };
const PAGE_NEED: Record<string, PackageKey[]> = {
  articles: ['business'], receipts: ['business'], agreements: ['business'], payments: ['business'], 'bank-accounts': ['business'], budget: ['business'],
  projects: ['team'], tasks: ['team'], time: ['team'], meetings: ['team'], 'remote-support': ['team'],
  tickets: TICKET_PACKAGES, support: TICKET_PACKAGES, knowledge: TICKET_PACKAGES,
  servers: ['web', 'guard'], instances: ['web', 'guard'], keys: ['web', 'guard'], snippets: ['web', 'guard'],
  mail: ['mail'], newsletter: ['web'], video: ['display'], netscan: ['guard'], webscan: ['guard'], sitescan: ['guard', 'web'], mailscan: ['guard'],
  monitoring: ['guard'], 'monitoring/umami': ['web'], 'monitoring/mail': ['mail'], 'monitoring/meet': ['team'], 'monitoring/frigate': ['display'],
};
/** Kacheln, deren Kennung nicht wie ihre Seite heisst */
const TILE_NEED: Record<string, PackageKey[]> = {
  'panel-status': PAGE_NEED.servers!, 'panel-attention': PAGE_NEED.servers!, 'panel-projects': PAGE_NEED.projects!, 'panel-ongoing-projects': PAGE_NEED.projects!, 'panel-stock': PAGE_NEED.articles!,
  todayTasks: PAGE_NEED.tasks!, openTickets: PAGE_NEED.tickets!, unreadMail: PAGE_NEED.mail!, recentReceipts: PAGE_NEED.receipts!, unpaidInvoices: PAGE_NEED.receipts!,
  meetingToday: PAGE_NEED.meetings!, meetingNext: PAGE_NEED.meetings!, recentCalls: PAGE_NEED.meetings!,
};
export type Packages = PackageKey[] | null | undefined;
/** Seite gehört zu einem gewählten Paket oder zum Kern */
export const pageInstalled = (path: string, packages: Packages) => inPackages(PAGE_NEED[path] ?? PAGE_NEED[path.split('/')[0] ?? path], packages);
/** Bereiche dieser Installation, je nur mit ihren Seiten */
export function installedModules(packages: Packages): ModuleDef[] {
  return packages ? MODULES.filter((m) => inPackages(MODULE_NEED[m.key], packages)).map((m) => installedModule(m, packages)) : MODULES;
}
export const installedModule = (m: ModuleDef, packages: Packages): ModuleDef => (packages ? { ...m, items: m.items.filter((i) => pageInstalled(i.path, packages)) } : m);
/** Dashboard, Bereich oder Kachel („start:general:metric-servers“) gehört zu dieser Installation */
export function tileInstalled(id: string, packages: Packages): boolean {
  if (!packages) return true;
  const [root, ...rest] = id.split(':') as [string, ...string[]];
  return inPackages(MODULE_NEED[root], packages) && rest.every((x) => inPackages(TILE_NEED[x] ?? PAGE_NEED[x.replace(/^metric-/, '')], packages));
}
/** Symbole der Fusszeile (INTEGRATION_SERVICES) */
const SERVICE_NEED: Record<string, PackageKey[]> = {
  uptime: ['guard'], servers: ['guard'], patch: ['guard'], security: ['guard'], devices: ['guard'], terminal: ['web', 'guard'],
  meet: ['team'], video: ['display'], display: ['display'], mail: ['mail'], webmail: ['mail'], newsletter: ['web'], visitors: ['web'],
};
/** Bereiche der Einstellungen; alle anderen gehören zum Kern (E-Mail-Absender: Alarme und Berichte; „Belege“ enthält das eigene Postfach) */
const SETTINGS_NEED: Record<string, PackageKey[]> = { articles: PAGE_NEED.articles!, banks: PAGE_NEED.payments!, accounting: PAGE_NEED.payments!, tickets: PAGE_NEED.tickets!, shop: ['shop'], wordpress: PAGE_NEED.instances! };
export const settingsInstalled = (tab: string, packages: Packages) => inPackages(SETTINGS_NEED[tab], packages);
export const serviceInstalled = (key: string, packages: Packages) => inPackages(SERVICE_NEED[key], packages);

/** Frühere Modulschlüssel (Lesezeichen) auf aktuelle abbilden. */
const MODULE_ALIASES: Record<string, string> = { ki: 'assistant', support: 'tickets', files: 'business', backup: 'system', video: 'system' };
export const moduleByKey = (k: string | null | undefined): ModuleDef => MODULES.find((m) => m.key === (k && MODULE_ALIASES[k] ? MODULE_ALIASES[k] : k)) ?? MODULES[0]!;

/** Bereich verschobener Seiten: alte Links und Lesezeichen mit dem früheren `module=…` öffnen den heutigen Bereich (22.12.2026) */
const PAGE_HOME: Record<string, string> = { 'monitoring/alarms': 'tickets', displays: 'display', 'display-templates': 'display', 'display-tiles': 'display', vault: 'meeting', credentials: 'meeting', newsletter: 'meeting' };
/** Bereich einer Adresse: der genannte Bereich, solange die Seite dort steht, sonst der heutige Bereich der Seite */
export function moduleOfRoute(path: string, module: string | null | undefined): ModuleDef {
  const mod = moduleByKey(module);
  const page = PAGE_HOME[path] ? path : (path.split('/')[0] ?? path);
  const home = PAGE_HOME[page];
  return home && !mod.items.some((i) => i.path === page) ? moduleByKey(home) : mod;
}

/** Titel/Untertitel je Listenseite (aus den Referenzaufnahmen übernommen). */
export const PAGE_TEXT: Record<string, { title: string; subtitle: string }> = {
  dashboard: { title: 'Dashboard', subtitle: 'Dein zentraler Überblick über Bestand, Auslastung und laufende Projekte.' },
  contacts: { title: 'Kontakte', subtitle: 'Menschen und Organisationen an einem Ort.' },
  'address-books': { title: 'Adressbücher', subtitle: 'Wer einen Kontakt sieht, und der Abgleich mit Stalwart.' },
  'ticket-inboxes': { title: 'E-Mail-Eingänge', subtitle: 'Support-Postfächer, aus denen Tickets entstehen.' },
  senders: { title: 'E-Mail-Absender', subtitle: 'Konten, von denen CMX One Berichte, Alarme, Shop-Mails und den Newsletter verschickt.' },
  'receipt-inboxes': { title: 'Belegeingang', subtitle: 'Postfächer, aus denen Lieferantenbelege übernommen werden.' },
  articles: { title: 'Artikel', subtitle: 'Dein Artikelstamm, übersichtlich und schnell zur Hand.' },
  receipts: { title: 'Belege', subtitle: 'Entwürfe und Belegreferenzen für Deine tägliche Arbeit.' },
  netscan: { title: 'NetScan', subtitle: 'Netzwerk eines Kunden von innen prüfen. Das Ergebnis ist ein Bericht als PDF.' },
  webscan: { title: 'WebScan', subtitle: 'Internetanschluss und Domain eines Kunden von aussen prüfen. Das Ergebnis ist ein Bericht als PDF.' },
  sitescan: { title: 'SiteScan', subtitle: 'Website eines Kunden prüfen: vier Fragen, Tempo und Google. Das Ergebnis ist ein Bericht als PDF.' },
  'system-netplan': { title: 'Netzplan', subtitle: 'So hängen deine Server zusammen, und welche Ports offen sein müssen.' },
  mailscan: { title: 'MailScan', subtitle: 'Spam und Phishing in den Postfächern deiner Kunden und in den eigenen erkennen.' },
  'bank-accounts': { title: 'Bankkonten', subtitle: 'Deine Bankverbindungen für Rechnungen und Zahlungen.' },
  knowledge: { title: 'Wissen', subtitle: 'Textbausteine für Antworten und Anleitungen für die Hilfeseite.' },
  agreements: { title: 'Verträge', subtitle: 'Abos und Pakete je Kunde – Rechnungen entstehen automatisch als Entwurf.' },
  budget: { title: 'Budget', subtitle: 'Geplante Ausgaben und Einnahmen – das Ist kommt aus Deinen Belegen und Bankbuchungen.' },
  payments: { title: 'Zahlungen', subtitle: 'Offene Posten, Zahlungseingänge und Bankkonten.' },
  inventory: { title: 'Geräte', subtitle: 'Jedes Gerät einzeln – mit Status, Zuordnung und QR-Etikett.' },
  'inventory-sets': { title: 'Sets', subtitle: 'Gebündelte Geräte, die zusammen ausgegeben werden – z. B. ein ganzer Arbeitsplatz.' },
  'inventory-usage': { title: 'Im Einsatz', subtitle: 'Welcher Kunde und welcher Mitarbeiter welches Gerät hat.' },
  'inventory-handovers': { title: 'Übergaben', subtitle: 'Ausgaben, Verkäufe und Rückgaben mit Übergabeprotokoll.' },
  'inventory-scan': { title: 'Scanner', subtitle: 'QR-Etiketten scannen und gesammelt ausgeben, verkaufen oder zurücknehmen.' },
  files: { title: 'Dateien', subtitle: 'Alles an einem Ort. In Listen oder als Kacheln.' },
  images: { title: 'Bilder', subtitle: 'Motive, Entwürfe und Erinnerungen übersichtlich sammeln.' },
  videos: { title: 'Videos', subtitle: 'Aufnahmen und Clips an einem Ort.' },
  'files-projects': { title: 'Projekte', subtitle: 'Dateien Deiner Projekte.' },
  'files-support': { title: 'Support', subtitle: 'Dateien aus Support-Anfragen.' },
  mail: { title: 'Mail', subtitle: 'Dein Postfach auf einen Blick.' },
  'files-emails': { title: 'E-Mails', subtitle: 'Abgelegte E-Mails und Anhänge.' },
  'files-business': { title: 'Business', subtitle: 'Dateien aus Belegen, Artikeln und Kontakten.' },
  'files-office': { title: 'Office', subtitle: 'Dokumente, Tabellen und Präsentationen.' },
  'files-dms': { title: 'DMS', subtitle: 'Zugeordnete Dateien aus Deiner gemeinsamen Dateiablage.' },
  vault: { title: 'Tresor', subtitle: 'Persönliche Notizen und Dateien, verschlüsselt gespeichert.' },
  projects: { title: 'Projekte', subtitle: 'Vorhaben planen und den Fortschritt im Blick behalten – als Liste, Kanban oder Zeitleiste.' },
  tasks: { title: 'Aufgaben', subtitle: 'Aufgaben und nächste Schritte deiner Projekte – als Liste, Kanban oder Zeitleiste.' },
  kanban: { title: 'Kanban', subtitle: 'Aufgaben nach Status organisieren und gemeinsam voranbringen.' },
  calendar: { title: 'Kalender', subtitle: 'Termine, Fälligkeiten und Meilensteine.' },
  appointments: { title: 'Termin', subtitle: 'Termin mit Teilnehmenden, Ort und Meeting.' },
  time: { title: 'Zeiterfassung', subtitle: 'Arbeitszeit je Aufgabe, Ticket und Projekt – offene verrechenbare Zeit in Belege übernehmen.' },
  gantt: { title: 'Zeitleiste', subtitle: 'Zeiträume, Fortschritt und Abhängigkeiten.' },
  tickets: { title: 'Tickets', subtitle: 'Deine Support-Anfragen mit Beschreibung und Anhängen.' },
  support: { title: 'Dashboard', subtitle: 'Alle Tickets im Blick. Gemeinsam weiterkommen.' },
  servers: { title: 'Server', subtitle: 'Status, Ressourcen und die wichtigsten Informationen Deiner Server.' },
  instances: { title: 'Instanzen', subtitle: 'Anwendungen, Versionen und Auslastung auf einen Blick.' },
  snippets: { title: 'Snippets', subtitle: 'Wiederverwendbare Befehle für Deine Server und Instanzen.' },
  keys: { title: 'SSH-Keys', subtitle: 'Deine Public SSH Keys hochladen und bei Deinen Servern zuordnen.' },
  credentials: { title: 'Zugangsdaten', subtitle: 'Zugangsdaten für Server und Instanzen – verschlüsselt gespeichert, sichtbar für Besitzer, Administration und gezielt Freigegebene. Jeder Passwortabruf wird protokolliert.' },
  backup: { title: 'Backup', subtitle: 'Kopia · Verschlüsselte Sicherungen auf Deinem S3-Speicher.' },
  newsletter: { title: 'Newsletter', subtitle: 'Listmonk · Listen, Einwilligungen und Kampagnen.' },
  video: { title: 'Video', subtitle: 'Frigate · Kameras, Live-Standbilder und Aufnahmen. Wiedergabe und Einrichtung in Frigate.' },
  monitoring: { title: 'Monitor', subtitle: 'Alle eingebundenen Dienste auf einen Blick.' },
  displays: { title: 'Displays', subtitle: 'Bildschirme im Büro: Gerät mit Code anmelden, Vorlage wählen.' },
  'display-templates': { title: 'Vorlagen', subtitle: 'Kacheln zu einem Bildschirm zusammenstellen.' },
  'display-tiles': { title: 'Kacheln', subtitle: 'Datenquelle wählen, Darstellung wählen, fertig.' },
  system: { title: 'Dashboard', subtitle: 'Updates, Sicherung, Handbücher und Dateien auf einen Blick.' },
  ki: { title: 'Dashboard', subtitle: 'Was für dich vorbereitet ist und wie die KI läuft.' },
  assistant: { title: 'KI-Assistent', subtitle: 'Deine lokale KI schlägt nach und bereitet vor. Ausgeführt wird erst nach deiner Freigabe.' },
  trash: { title: 'Papierkorb', subtitle: 'Gelöschte Einträge wiederherstellen oder endgültig entfernen.' },
  'remote-support': { title: 'Fernwartung', subtitle: 'Eigener RustDesk-Server für Fernsupport.' },
  meetings: { title: 'Meetings', subtitle: 'Meetings sofort starten, planen und Gäste einladen (MiroTalk).' },
  'meeting-call': { title: 'Meeting', subtitle: 'Laufendes Meeting.' },
  catalog: { title: 'CMX Core Katalog', subtitle: 'Alle zentralen Komponenten und Zustände – Grundlage für visuelle Prüfung.' },
};
