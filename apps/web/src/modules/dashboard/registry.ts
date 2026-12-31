/**
 * Dashboard-Baum wie CMX One 1.17 (dashboardRegistry.ts): Dashboard (Modul der Rail) → Modul/Bereich → Kachel.
 * IDs: `<modul>` · `<modul>:<bereich>` · `<modul>:<bereich>:<kachel>`. Ein ausgeblendeter Elternknoten blendet alles
 * darunter aus; Datensatz-Karten (z. B. einzelne Server) melden sich zur Laufzeit an.
 */
import { MODULES } from '../../app/nav';

export type DashKind = 'dashboard' | 'module' | 'tile';
export interface DashEntry {
  id: string;
  parentId?: string;
  label: string;
  kind: DashKind;
}

/** Reiter des Start-Dashboards mit ihren festen Kacheln (Original: dashboardStructuralTiles) */
export type StartTab = 'general' | 'servers' | 'instances' | 'contacts' | 'articles' | 'files' | 'tickets';
export const START_TABS: { key: StartTab; title: string }[] = [
  { key: 'general', title: 'Allgemein' },
  { key: 'servers', title: 'Server' },
  { key: 'instances', title: 'Instanzen' },
  { key: 'contacts', title: 'Kontakte' },
  { key: 'articles', title: 'Artikel' },
  { key: 'files', title: 'Dateien' },
  { key: 'tickets', title: 'Tickets' },
];
/** Altversion Portal (8.3) und G09: zusätzliche Karten unter „Allgemein“ (nach den Originalkarten) */
export const GENERAL_EXTRA_TILES: [string, string][] = [
  ['todayAppointments', 'Termine heute'],
  ['todayTasks', 'Fällige Aufgaben'],
  ['openTickets', 'Offene Tickets'],
  ['appointments', 'Nächste Termine'],
  ['anniversaries', 'Jahrestage'],
  ['recentContacts', 'Aktuelle Kontakte'],
  ['unreadMail', 'Neue E-Mails'],
  ['favoriteLinks', 'Lieblinks'],
  ['recentReceipts', 'Letzte Belege'],
  ['unpaidInvoices', 'Offene Rechnungen'],
  ['securityNotices', 'Aktuelle Warnungen'],
];
export const START_TAB_TILES: Record<StartTab, [string, string][]> = {
  general: [
    ['panel-day', 'Tagesüberblick'],
    ['metric-servers', 'Server'],
    ['metric-instances', 'Instanzen'],
    ['metric-projects', 'Projekte'],
    ['metric-contacts', 'Kontakte'],
    ['metric-receipts', 'Belege'],
    ['metric-articles', 'Artikel'],
    ['metric-files', 'Dateien'],
    ['metric-tickets', 'Tickets'],
    ['panel-status', 'Serverstatus'],
    ['panel-projects', 'Projekte im Blick'],
    ['panel-attention', 'Benötigt Aufmerksamkeit'],
    ['panel-stock', 'Dein Bestand'],
    ['panel-ongoing-projects', 'Laufende Projekte'],
    ...GENERAL_EXTRA_TILES,
  ],
  servers: [
    ['metric-servers', 'Server'],
    ['metric-ram', 'Arbeitsspeicher belegt'],
    ['metric-disk', 'Festplatte belegt'],
  ],
  instances: [
    ['metric-instances', 'Instanzen'],
    ['metric-active', 'Aktive Instanzen'],
    ['metric-plugins', 'Installierte Erweiterungen'],
  ],
  contacts: [
    ['metric-contacts', 'Kontakte'],
    ['metric-customers', 'Kunden'],
    ['metric-birthdays', 'Geburtstage'],
    ['panel-birthdays', 'Nächste Geburtstage'],
    ['panel-recent', 'Letzte Kontakte'],
    ['panel-customers', 'Kunden'],
  ],
  articles: [
    ['metric-articles', 'Artikel'],
    ['metric-categories', 'Kategorien'],
    ['metric-priced', 'Mit Verkaufspreis'],
    ['panel-recent', 'Zuletzt bearbeitete Artikel'],
  ],
  files: [
    ['metric-files', 'Dateien'],
    ['metric-recent-storage', 'Speicher der gezeigten Dateien'],
    ['metric-storage', 'Gesamter Dateibestand'],
    ['panel-recent', 'Letzte Dateien'],
  ],
  tickets: [
    ['metric-open', 'Offene Tickets'],
    ['metric-with-contact', 'Mit Kontakt'],
    ['metric-with-attachment', 'Mit Anhang'],
    ['panel-recent', 'Neueste offene Tickets'],
  ],
};

/** G09: zusätzliche Kacheln der Modul-Dashboards (nach den Bereichskarten) */
export const MODULE_EXTRA_TILES: Record<string, [string, string][]> = {
  business: [
    ['kpi-income', 'Umsatz'],
    ['kpi-expenses', 'Ausgaben'],
    ['kpi-profit', 'Gewinn'],
    ['fin-open', 'Offene Rechnungen'],
    ['kpi-quotes', 'Offene Offerten'],
    ['kpi-customers', 'Neue Kunden'],
    ['chart-cash', 'Einnahmen und Ausgaben'],
    ['chart-years', 'Umsatz gegen Vorjahr'],
    ['chart-age', 'Offene Rechnungen nach Alter'],
    ['chart-expected', 'Erwartete Ein- und Ausgänge'],
    ['biz-hints', 'Hinweise'],
    ['biz-largest', 'Grösste offene Posten'],
    ['revenue', 'Fakturiert und eingegangen'],
    ['lentInventory', 'Verliehenes Inventar'],
  ],
  projects: [
    ['overdueTasks', 'Überfällige Aufgaben'],
    ['weekTasks', 'Diese Woche fällig'],
    ['projectDeadlines', 'Nächste Projektfälligkeiten'],
  ],
  meeting: [
    ['meetingToday', 'Heute'],
    ['meetingNext', 'Nächste 7 Tage'],
    ['recentCalls', 'Letzte Gespräche'],
  ],
  server: [
    ['kpi-servers', 'Server'],
    ['kpi-instances', 'Instanzen'],
    ['kpi-updates', 'Updates'],
    ['kpi-backup', 'Letzte Sicherung'],
    ['chart-disk', 'Festplatte je Server'],
    ['chart-incidents', 'Vorfälle je Tag'],
    ['server-services', 'Dienste'],
    ['monitoring', 'Überwachungswarnungen'],
    ['lastBackup', 'Letzte Sicherung'],
  ],
  backup: [['lastBackup', 'Letzte Sicherung']],
};

const COUNT_RECENT: [string, string][] = [
  ['count', 'Bestand'],
  ['recent', 'Zuletzt geändert'],
];
/** Übersicht über den Listen (Original: nativeTiles); Bereiche ohne Eintrag zeigen Bestand und Zuletzt geändert */
export const LIST_TILES: Record<string, [string, string][]> = {
  contacts: [
    ['events', 'Kontakttermine'],
    ['receipts', 'Belege'],
    ['infra', 'Infrastruktur'],
  ],
  articles: [
    ['top-articles', 'Meistverkaufte Artikel'],
    ['top-customers', 'Kunden mit dem höchsten Artikelumsatz'],
  ],
  receipts: [
    ['recent', 'Zuletzt bearbeitete Belege'],
    ['unpaid', 'Offene Rechnungen'],
  ],
  projects: [
    ['metrics', 'Kennzahlen'],
    ['upcoming', 'Anstehende Aufgaben'],
    ['recent', 'Zuletzt geändert'],
  ],
  tasks: [
    ['metrics', 'Kennzahlen'],
    ['upcoming', 'Anstehende Aufgaben'],
  ],
  calendar: [['metrics', 'Kennzahlen']],
  tickets: [
    ['metrics', 'Kennzahlen'],
    ['open', 'Offene Tickets'],
    ['recent', 'Zuletzt geändert'],
  ],
  support: [
    ['per-day', 'Tickets je Tag'],
    ['by-status', 'Nach Status'],
    ['deadlines', 'Nächste Fristen'],
    ['by-group', 'Nach Gruppe'],
    ['open', 'Offene Tickets'],
    ['recent', 'Zuletzt aktualisiert'],
  ],
  ki: [
    ['open', 'Offene Freigaben'],
    ['today', 'Heute vorbereitet'],
    ['used', 'Übernommen'],
    ['queue', 'Warteschlange'],
    ['prepared', 'Vorbereitet'],
    ['result', 'Was daraus wurde'],
    ['days', 'Vorschläge je Tag'],
    ['chats', 'Letzte Gespräche'],
    ['ai', 'KI auf deinem Server'],
  ],
  system: [
    ['updates', 'Updates'],
    ['backup', 'Letzte Sicherung'],
    ['disk', 'Freier Speicher'],
    ['tickets', 'System-Tickets'],
    ['handbooks', 'Handbücher'],
    ['files', 'Dateien'],
    ['scans', 'Letzte Scans'],
  ],
  assistant: [],
  keys: [['count', 'Bestand']],
  vault: [['state', 'Tresorstatus'], ...COUNT_RECENT],
  time: [],
  'remote-support': [],
  meetings: [],
  video: [],
  newsletter: [],
  displays: [
    ['state', 'Online/Offline'],
    ['down', 'Ausgefallen'],
  ],
  'display-templates': [],
  'display-tiles': [],
  backup: [],
  websites: [],
};
export const listTilesOf = (area: string): [string, string][] => LIST_TILES[area] ?? COUNT_RECENT;

const tileLabel = (area: string) => MODULES.flatMap((m) => m.items).find((i) => i.key === area || i.path === area)?.label ?? area;

/** Bereich (Seite) einer Navigationszeile – entspricht dem ersten Pfadsegment */
export const areaOf = (path: string) => path.split('/')[0] ?? path;

/** Statische Einträge aller Module (vor dem ersten Besuch konfigurierbar) */
export function staticEntries(): DashEntry[] {
  const out = new Map<string, DashEntry>();
  const add = (e: DashEntry) => {
    if (!out.has(e.id)) out.set(e.id, e);
  };
  for (const m of MODULES) {
    add({ id: m.key, label: m.label, kind: 'dashboard' });
    const tabs = m.key === 'start' ? START_TABS : m.key === 'server' ? START_TABS.filter((t) => ['general', 'servers', 'instances'].includes(t.key)) : [];
    for (const t of tabs) {
      add({ id: `${m.key}:${t.key}`, parentId: m.key, label: t.title, kind: 'module' });
      // Server-Modul: „Allgemein“ zeigt die Bereichskarten des Moduls statt der Start-Übersicht
      const tiles = m.key === 'server' && t.key === 'general' ? [] : START_TAB_TILES[t.key];
      for (const [k, l] of tiles) add({ id: `${m.key}:${t.key}:${k}`, parentId: `${m.key}:${t.key}`, label: l, kind: 'tile' });
    }
    for (const item of m.items) {
      const area = areaOf(item.path);
      if (area === 'dashboard' || area === 'support') {
        if (area === 'support') for (const [k, l] of listTilesOf(area)) add({ id: `${m.key}:${area}:${k}`, parentId: m.key, label: l, kind: 'tile' });
        continue;
      }
      if (area === 'monitoring' && m.key !== 'monitoring') {
        // Alarme im Bereich Tickets: Bereichskarte wie überall, die Seite behält ihre Kennung aus dem Monitor (keine Liste)
        const id = `${m.key}:${area}`;
        add({ id, parentId: m.key, label: item.label, kind: 'module' });
        add({ id: `${id}:summary`, parentId: id, label: item.label, kind: 'tile' });
        add({ id: item.path.replace('/', ':'), parentId: id, label: item.label, kind: 'module' });
        continue;
      }
      const id = `${m.key}:${area}`;
      add({ id, parentId: m.key, label: item.label, kind: 'module' });
      if (m.key !== 'start') add({ id: `${id}:summary`, parentId: id, label: item.label, kind: 'tile' });
      for (const [k, l] of listTilesOf(area)) add({ id: `${id}:${k}`, parentId: id, label: l, kind: 'tile' });
    }
    const extraParent = m.key === 'server' ? `${m.key}:general` : m.key;
    for (const [k, l] of MODULE_EXTRA_TILES[m.key] ?? []) add({ id: `${extraParent}:${k}`, parentId: extraParent, label: l, kind: 'tile' });
  }
  return [...out.values()];
}
export { tileLabel };
