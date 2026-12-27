/**
 * Eigene Kacheln und Vorlagen für die Displays (Reiny 22.12.2026, Regel 113). Eine Kachel entsteht in vier Schritten:
 * Datenquelle, welche genau (ein, mehrere oder alle Datensätze), was anzeigen (Messwert der Quelle), Typ. Eine Vorlage
 * ordnet Kacheln auf einem Raster an, ein Display zeigt eine oder mehrere Vorlagen im Wechsel.
 *
 * Dieser Katalog ist die einzige Liste der Quellen und Messwerte: Editor, Server und Testdaten lesen ihn. Displays hängen
 * öffentlich. `amount` (Beträge) und `names` (Darstellungen mit Namen, Betreffen, Nummern) sperren einen Messwert auf
 * öffentlichen Vorlagen; die Sperre setzt der Server durch.
 */
import type { IsoDateTime } from './common';
import { cleanLight, lightEmpty, lightTooLong } from './light-text';
import type { Note } from './domain';
import { can, type Permission, type SessionUser } from './identity';

type Issue = { field: string; message: string };

/* ------------------------------------------------------------------------------- Typen der Kacheln */
/** Form der Daten, die ein Typ braucht */
export type TileShape = 'value' | 'series' | 'stack' | 'parts' | 'share' | 'status' | 'table' | 'clock' | 'weather' | 'text' | 'camera';
export const TILE_TYPES = [
  { key: 'number', label: 'Zahl mit Trend', needs: 'value' },
  { key: 'line', label: 'Linie', needs: 'series' },
  { key: 'area', label: 'Fläche', needs: 'series' },
  { key: 'columns', label: 'Säulen', needs: 'series' },
  { key: 'stacked', label: 'Gestapelte Säulen', needs: 'stack' },
  { key: 'bars', label: 'Balken', needs: 'parts' },
  { key: 'donut', label: 'Donut', needs: 'share' },
  { key: 'gauge', label: 'Tacho', needs: 'value' },
  { key: 'rank', label: 'Rangliste', needs: 'parts' },
  { key: 'status', label: 'Statusliste', needs: 'status' },
  { key: 'table', label: 'Tabelle', needs: 'table' },
  { key: 'clock', label: 'Uhr', needs: 'clock' },
  { key: 'weather', label: 'Wetter', needs: 'weather' },
  { key: 'text', label: 'Text', needs: 'text' },
  { key: 'camera', label: 'Kamera', needs: 'camera' },
] as const satisfies readonly { key: string; label: string; needs: TileShape }[];
export type TileType = (typeof TILE_TYPES)[number]['key'];
export const tileTypeLabel = (t: string) => TILE_TYPES.find((x) => x.key === t)?.label ?? t;

/* ------------------------------------------------------------------------------- Zeitraum */
export const TILE_PERIODS = [
  { key: 'today', label: 'Heute' },
  { key: 'last24h', label: 'Letzte 24 Stunden' },
  { key: 'last7', label: 'Letzte 7 Tage' },
  { key: 'last30', label: 'Letzte 30 Tage' },
  { key: 'last12m', label: 'Letzte 12 Monate' },
  { key: 'week', label: 'Diese Woche' },
  { key: 'month', label: 'Dieser Monat' },
  { key: 'year', label: 'Dieses Jahr' },
] as const;
export type TilePeriod = (typeof TILE_PERIODS)[number]['key'];

/* ------------------------------------------------------------------------------- Quellen und Messwerte */
export type TileUnit = 'count' | 'money' | 'percent' | 'hours' | 'ms' | 'bytes';
/**
 * flow = im Zeitraum entstanden (Umsatz, neue Tickets); stock = Bestand, auch rückblickend berechenbar (offene Tickets);
 * sampled = Bestand aus dem gespeicherten Verlauf der Überwachung; now = nur der heutige Stand.
 */
export type TileMetricKind = 'flow' | 'stock' | 'sampled' | 'now';
export interface TileMetric {
  key: string;
  label: string;
  unit: TileUnit;
  kind: TileMetricKind;
  gives: readonly TileShape[];
  /** Vorgabe für „Gut ist“ */
  better: 'more' | 'less';
  /** zeigt Beträge: auf öffentlichen Vorlagen gesperrt */
  amount?: true;
  /** Darstellungen mit Namen, Betreffen oder Nummern: auf öffentlichen Vorlagen gesperrt */
  names?: readonly TileShape[];
  /** zusätzliches Recht im Dashboard, wenn der Messwert Daten eines anderen Bereichs nutzt */
  perm?: Permission;
}
export interface TileSource {
  key: string;
  label: string;
  /** Rechte im Dashboard: wie bei der normalen Liste dieser Daten */
  perms: readonly Permission[];
  /** Farbe der Quelle (Reihe 1 bis 6) für Symbol und erste Datenreihe */
  color: 1 | 2 | 3 | 4 | 5 | 6;
  /** Schritt 2 „Welche genau“; null = die Quelle hat keine Auswahl */
  subject: { label: string; all: string; one: string } | null;
  metrics: readonly TileMetric[];
}

/** Darf diese Person die Werte der Kachel im Dashboard sehen? Der Server prüft damit, die Oberfläche blendet nur aus. */
export const canSeeTile = (user: SessionUser | null | undefined, t: { source: string; metric: string }): boolean => {
  const src = tileSource(t.source);
  const metric = tileMetric(t.source, t.metric);
  return !!user && !!src && !!metric && [...src.perms, ...(metric.perm ? [metric.perm] : [])].every((p) => can(user, p));
};
/** Auswahl im Editor: nur Quellen und Messwerte, zu denen es Werte gibt */
export interface AvailableTileSource {
  key: string;
  /** nur Kameras: diese dürfen öffentlich gezeigt werden */
  publicSubjects?: string[];
  metrics: string[];
  subjects: TileSubject[];
}

const PART_NAMES = ['parts', 'status', 'table'] as const;
const m = (key: string, label: string, unit: TileUnit, kind: TileMetricKind, gives: readonly TileShape[], better: 'more' | 'less' = 'more', extra: Pick<TileMetric, 'amount' | 'names' | 'perm'> = {}): TileMetric => ({ key, label, unit, kind, gives, better, ...extra });
const CONTACT = { label: 'Kunden', all: 'Alle Kunden', one: 'Kunde' };

export const TILE_SOURCES: readonly TileSource[] = [
  {
    key: 'receipts',
    label: 'Belege',
    perms: ['receipts.read'],
    color: 1,
    subject: CONTACT,
    metrics: [
      m('revenue', 'Umsatz', 'money', 'flow', ['value', 'series'], 'more', { amount: true }),
      m('revenue-years', 'Umsatz gegen Vorjahr', 'money', 'now', ['series'], 'more', { amount: true }),
      m('open', 'Offene Rechnungen', 'count', 'stock', ['value', 'series', 'parts', 'share', 'table'], 'less', { names: ['table'] }),
      m('open-amount', 'Offener Betrag', 'money', 'stock', ['value', 'series'], 'less', { amount: true }),
      m('due-week', 'Diese Woche fällig', 'count', 'now', ['value', 'table'], 'less', { names: ['table'] }),
      m('due-week-amount', 'Diese Woche fälliger Betrag', 'money', 'now', ['value'], 'less', { amount: true }),
      m('overdue', 'Überfällige Rechnungen', 'count', 'stock', ['value', 'series', 'table'], 'less', { names: ['table'] }),
      m('overdue-amount', 'Überfälliger Betrag', 'money', 'stock', ['value', 'series'], 'less', { amount: true }),
      m('ageing', 'Alter der überfälligen Rechnungen', 'money', 'now', ['parts', 'share'], 'less', { amount: true }),
      m('largest', 'Grösste offene Posten', 'money', 'now', ['parts', 'table'], 'less', { amount: true, names: PART_NAMES }),
      m('supplier-open', 'Offene Lieferantenrechnungen', 'count', 'stock', ['value', 'series', 'table'], 'less', { names: ['table'] }),
      m('supplier-amount', 'Offener Betrag an Lieferanten', 'money', 'stock', ['value', 'series'], 'less', { amount: true }),
      m('forecast', 'Erwartete Ein- und Ausgänge', 'money', 'now', ['table'], 'more', { amount: true }),
      m('quotes', 'Offene Offerten', 'count', 'now', ['value', 'table'], 'more', { names: ['table'] }),
      m('quotes-amount', 'Betrag offener Offerten', 'money', 'now', ['value'], 'more', { amount: true }),
      m('created', 'Neue Belege', 'count', 'flow', ['value', 'series', 'parts', 'share'], 'more'),
    ],
  },
  {
    key: 'payments',
    label: 'Zahlungen',
    perms: ['payments.read'],
    color: 4,
    subject: { label: 'Bankkonten', all: 'Alle Bankkonten', one: 'Bankkonto' },
    metrics: [
      m('incoming', 'Zahlungseingänge', 'money', 'flow', ['value', 'series', 'table'], 'more', { amount: true, names: ['table'] }),
      m('outgoing', 'Zahlungsausgänge', 'money', 'flow', ['value', 'series'], 'less', { amount: true }),
      m('in-out', 'Einnahmen und Ausgaben', 'money', 'flow', ['series'], 'more', { amount: true }),
      m('incoming-count', 'Anzahl Zahlungseingänge', 'count', 'flow', ['value', 'series'], 'more'),
      m('unassigned', 'Nicht zugeordnete Zahlungen', 'count', 'now', ['value', 'table'], 'less', { names: ['table'] }),
    ],
  },
  {
    key: 'articles',
    label: 'Artikel',
    perms: ['articles.read'],
    color: 3,
    subject: { label: 'Artikel', all: 'Alle Artikel', one: 'Artikel' },
    metrics: [
      m('sold', 'Verkaufte Menge', 'count', 'flow', ['value', 'series', 'parts', 'table'], 'more', { perm: 'receipts.read' }),
      m('revenue', 'Umsatz je Artikel', 'money', 'flow', ['value', 'series', 'parts', 'table'], 'more', { amount: true, perm: 'receipts.read' }),
      m('count', 'Artikel im Stamm', 'count', 'stock', ['value', 'series', 'parts', 'share'], 'more'),
    ],
  },
  {
    key: 'contacts',
    label: 'Kontakte',
    perms: ['contacts.read'],
    color: 5,
    subject: { label: 'Adressbücher', all: 'Alle Adressbücher', one: 'Adressbuch' },
    metrics: [
      m('count', 'Anzahl Kontakte', 'count', 'stock', ['value', 'series', 'parts', 'share'], 'more'),
      m('new', 'Neue Kontakte', 'count', 'flow', ['value', 'series', 'table'], 'more', { names: ['table'] }),
      m('top', 'Umsatzstärkste Kunden', 'money', 'flow', ['parts', 'table'], 'more', { amount: true, names: PART_NAMES, perm: 'receipts.read' }),
    ],
  },
  {
    key: 'agreements',
    label: 'Verträge',
    perms: ['receipts.read'],
    color: 6,
    subject: CONTACT,
    metrics: [
      m('recurring', 'Wiederkehrender Umsatz pro Monat', 'money', 'stock', ['value', 'series'], 'more', { amount: true }),
      m('active', 'Aktive Verträge', 'count', 'stock', ['value', 'series', 'parts', 'share'], 'more'),
      m('ending', 'Auslaufende Verträge (90 Tage)', 'count', 'now', ['value', 'table'], 'less', { names: ['table'] }),
    ],
  },
  {
    key: 'servers',
    label: 'Server (VPS)',
    perms: ['servers.read'],
    color: 1,
    subject: { label: 'Server', all: 'Alle Server', one: 'Server' },
    metrics: [
      m('online', 'Server erreichbar', 'count', 'now', ['value', 'status'], 'more', { names: PART_NAMES }),
      m('cpu', 'CPU', 'percent', 'sampled', ['value', 'series', 'parts', 'status'], 'less', { names: PART_NAMES }),
      m('ram', 'Arbeitsspeicher', 'percent', 'sampled', ['value', 'series', 'parts', 'status'], 'less', { names: PART_NAMES }),
      m('disk', 'Platte', 'percent', 'sampled', ['value', 'series', 'parts', 'status'], 'less', { names: PART_NAMES }),
      m('updates', 'Offene Updates', 'count', 'sampled', ['value', 'series', 'parts'], 'less', { names: PART_NAMES }),
      m('security', 'Offene Sicherheitsupdates', 'count', 'sampled', ['value', 'series', 'parts'], 'less', { names: PART_NAMES }),
      m('overview', 'Übersicht je Server', 'count', 'now', ['table'], 'less', { names: PART_NAMES }),
    ],
  },
  {
    key: 'instances',
    label: 'Instanzen und Websites',
    perms: ['instances.read'],
    color: 4,
    subject: { label: 'Instanzen', all: 'Alle Instanzen', one: 'Instanz' },
    metrics: [
      m('online', 'Instanzen erreichbar', 'count', 'now', ['value', 'status'], 'more', { names: PART_NAMES }),
      m('response', 'Antwortzeit', 'ms', 'sampled', ['value', 'series', 'parts', 'status'], 'less', { names: PART_NAMES }),
      m('availability', 'Verfügbarkeit', 'percent', 'flow', ['value', 'series', 'parts'], 'more', { names: PART_NAMES }),
      m('wp-updates', 'Offene WordPress-Updates', 'count', 'now', ['value', 'parts', 'table'], 'less', { names: PART_NAMES }),
    ],
  },
  {
    key: 'files',
    label: 'Dateien',
    perms: ['files.read'],
    color: 3,
    subject: { label: 'Bereiche', all: 'Alle Bereiche', one: 'Bereich' },
    metrics: [
      m('count', 'Anzahl Dateien', 'count', 'stock', ['value', 'series', 'parts', 'share'], 'more'),
      m('size', 'Speicherplatz', 'bytes', 'stock', ['value', 'series', 'parts', 'share'], 'less'),
      m('new', 'Neue Dateien', 'count', 'flow', ['value', 'series'], 'more'),
      m('recent', 'Zuletzt geändert', 'count', 'now', ['table'], 'more', { names: ['table'] }),
    ],
  },
  {
    key: 'tickets',
    label: 'Tickets',
    perms: ['tickets.read'],
    color: 2,
    subject: { label: 'Gruppen', all: 'Alle Gruppen', one: 'Gruppe' },
    metrics: [
      m('open', 'Offene Tickets', 'count', 'stock', ['value', 'series', 'parts', 'share', 'table'], 'less', { names: ['table'] }),
      m('new', 'Neue Tickets', 'count', 'flow', ['value', 'series'], 'less'),
      m('unread', 'Tickets im Status Neu', 'count', 'now', ['value'], 'less'),
      m('closed', 'Erledigte Tickets', 'count', 'flow', ['value', 'series'], 'more'),
      m('flow', 'Neue und erledigte Tickets', 'count', 'flow', ['series'], 'more'),
      m('overdue', 'Tickets über der Frist', 'count', 'now', ['value', 'table'], 'less', { names: ['table'] }),
      m('due', 'Nächste Fristen', 'count', 'now', ['status', 'table'], 'less', { names: ['status', 'table'] }),
      m('priority', 'Offen nach Priorität', 'count', 'now', ['parts', 'share'], 'less'),
      m('group', 'Offen nach Gruppe', 'count', 'now', ['parts', 'share'], 'less'),
    ],
  },
  {
    key: 'projects',
    label: 'Projekte',
    perms: ['projects.read'],
    color: 5,
    subject: { label: 'Projekte', all: 'Alle Projekte', one: 'Projekt' },
    metrics: [
      m('running', 'Laufende Projekte', 'count', 'now', ['value', 'table'], 'more', { names: ['table'] }),
      m('state', 'Projekte nach Status', 'count', 'now', ['parts', 'share'], 'more'),
      m('progress', 'Fortschritt', 'percent', 'now', ['value', 'parts', 'status'], 'more', { names: PART_NAMES }),
      m('overdue', 'Überfällige Projekte', 'count', 'now', ['value', 'table'], 'less', { names: ['table'] }),
    ],
  },
  {
    key: 'tasks',
    label: 'Aufgaben',
    perms: ['tasks.read'],
    color: 6,
    subject: { label: 'Projekte', all: 'Alle Projekte', one: 'Projekt' },
    metrics: [
      m('open', 'Offene Aufgaben', 'count', 'now', ['value', 'parts', 'share', 'table'], 'less', { names: ['table'] }),
      m('overdue', 'Überfällige Aufgaben', 'count', 'now', ['value', 'table'], 'less', { names: ['table'] }),
      m('week', 'Diese Woche fällige Aufgaben', 'count', 'now', ['value', 'table'], 'less', { names: ['table'] }),
    ],
  },
  {
    key: 'time',
    label: 'Zeiterfassung',
    perms: ['tasks.read'],
    color: 3,
    subject: { label: 'Mitarbeitende', all: 'Alle Mitarbeitenden', one: 'Person' },
    metrics: [
      m('hours', 'Erfasste Stunden', 'hours', 'flow', ['value', 'series', 'stack', 'parts'], 'more', { names: PART_NAMES }),
      m('billable', 'Verrechenbare Stunden', 'hours', 'flow', ['value', 'series', 'parts'], 'more', { names: PART_NAMES }),
      m('share', 'Anteil verrechenbar', 'percent', 'flow', ['value', 'series'], 'more'),
      m('projects', 'Stunden je Projekt', 'hours', 'flow', ['parts'], 'more', { names: PART_NAMES }),
    ],
  },
  {
    key: 'calendar',
    label: 'Kalender',
    perms: ['tasks.read'],
    color: 2,
    subject: { label: 'Mitarbeitende', all: 'Alle Mitarbeitenden', one: 'Person' },
    metrics: [
      m('today', 'Termine heute', 'count', 'now', ['value', 'table'], 'more', { names: ['table'] }),
      m('next', 'Nächste Termine', 'count', 'now', ['table'], 'more', { names: ['table'] }),
    ],
  },
  {
    key: 'inventory',
    label: 'Inventar',
    perms: ['inventory.read'],
    color: 6,
    subject: { label: 'Kategorien', all: 'Alle Kategorien', one: 'Kategorie' },
    metrics: [m('count', 'Geräte im Inventar', 'count', 'stock', ['value', 'series'], 'more'), m('state', 'Inventar nach Status', 'count', 'now', ['parts', 'share'], 'more')],
  },
  {
    key: 'reachability',
    label: 'Erreichbarkeit',
    perms: ['servers.read'],
    color: 4,
    subject: { label: 'Dienste', all: 'Alle Dienste', one: 'Dienst' },
    metrics: [
      m('online', 'Dienste online', 'count', 'now', ['value', 'status'], 'more', { names: PART_NAMES }),
      m('response', 'Antwortzeit', 'ms', 'sampled', ['value', 'series', 'parts', 'status'], 'less', { names: PART_NAMES }),
    ],
  },
  {
    key: 'updates',
    label: 'Updates',
    perms: ['servers.read'],
    color: 3,
    subject: { label: 'Hosts', all: 'Alle Hosts', one: 'Host' },
    metrics: [
      m('security', 'Offene Sicherheitsupdates', 'count', 'sampled', ['value', 'series', 'parts'], 'less', { names: PART_NAMES }),
      m('updates', 'Offene Updates', 'count', 'sampled', ['value', 'series', 'parts', 'table'], 'less', { names: PART_NAMES }),
      m('reboot', 'Neustart nötig', 'count', 'now', ['value', 'table'], 'less', { names: PART_NAMES }),
    ],
  },
  {
    key: 'security',
    label: 'Sicherheit',
    perms: ['servers.read'],
    color: 2,
    subject: null,
    metrics: [
      m('critical', 'Kritische Meldungen (24 h)', 'count', 'sampled', ['value', 'series'], 'less'),
      m('high', 'Wichtige Meldungen (24 h)', 'count', 'sampled', ['value', 'series'], 'less'),
      m('levels', 'Meldungen nach Stufe (24 h)', 'count', 'now', ['parts', 'share'], 'less'),
      m('rules', 'Häufigste Meldungen (24 h)', 'count', 'now', ['parts', 'table'], 'less', { names: PART_NAMES }),
      m('agents', 'Überwachte Systeme aktiv', 'count', 'now', ['value'], 'more'),
    ],
  },
  {
    key: 'incidents',
    label: 'Vorfälle',
    perms: ['servers.read'],
    color: 3,
    subject: null,
    metrics: [
      m('open', 'Offene Vorfälle', 'count', 'now', ['value', 'parts', 'share', 'status', 'table'], 'less', { names: ['status', 'table'] }),
      m('new', 'Neue Vorfälle', 'count', 'flow', ['value', 'series'], 'less'),
    ],
  },
  {
    key: 'backups',
    label: 'Sicherungen',
    perms: ['servers.read'],
    color: 5,
    subject: null,
    metrics: [
      m('age', 'Letzte Sicherung', 'hours', 'now', ['value'], 'less'),
      m('snapshots', 'Aufbewahrte Sicherungen', 'count', 'now', ['value', 'parts', 'share'], 'more'),
      m('websites', 'Websites gesichert', 'count', 'now', ['value', 'status'], 'more', { names: PART_NAMES }),
    ],
  },
  {
    key: 'devices',
    label: 'Geräte',
    perms: ['servers.read', 'contacts.read'],
    color: 1,
    subject: CONTACT,
    metrics: [
      m('online', 'Geräte online', 'count', 'now', ['value', 'status'], 'more', { names: PART_NAMES }),
      m('platform', 'Geräte nach System', 'count', 'now', ['parts', 'share'], 'more'),
      m('vulnerabilities', 'Bekannte Schwachstellen', 'count', 'now', ['value', 'parts'], 'less', { names: PART_NAMES }),
    ],
  },
  {
    key: 'cameras',
    label: 'Kameras',
    perms: ['settings.manage'],
    color: 2,
    subject: { label: 'Kameras', all: 'Bitte wählen', one: 'Kamera' },
    metrics: [m('image', 'Aktuelles Kamerabild', 'count', 'now', ['camera'], 'more', { names: ['camera'] })],
  },
  {
    key: 'general',
    label: 'Uhr, Wetter, Text',
    perms: [],
    color: 5,
    subject: null,
    metrics: [m('clock', 'Uhr und Datum', 'count', 'now', ['clock']), m('weather', 'Wetter', 'count', 'now', ['weather']), m('text', 'Eigener Text', 'count', 'now', ['text'])],
  },
];
export const tileSource = (key: string) => TILE_SOURCES.find((s) => s.key === key);
export const tileMetric = (source: string, metric: string) => tileSource(source)?.metrics.find((x) => x.key === metric);
export const tileTypesFor = (x: Pick<TileMetric, 'gives'>) => TILE_TYPES.filter((t) => x.gives.includes(t.needs));
/** Zeitverläufe brauchen mehr als einen Tag */
const TIME_TYPES: readonly string[] = ['line', 'area', 'columns', 'stacked'];
export function tilePeriodsFor(x: Pick<TileMetric, 'kind'>, type?: TileType): TilePeriod[] {
  const list: TilePeriod[] =
    x.kind === 'now' ? [] : x.kind === 'sampled' ? ['last24h', 'last7', 'last30'] : x.kind === 'stock' ? ['today', 'last7', 'last30', 'last12m'] : ['today', 'week', 'month', 'year', 'last7', 'last30', 'last12m'];
  return type && TIME_TYPES.includes(type) ? list.filter((p) => p !== 'today') : list;
}

/* ------------------------------------------------------------------------------- Kachel */
export const TILE_LIMITS = { name: 80, title: 60, text: 400, subjects: 50, cameras: 4, parts: 12, rows: 12 } as const;
export interface TileSubject {
  id: string;
  /** Bezeichnung beim Speichern: bleibt lesbar, wenn der Datensatz gelöscht wurde */
  label: string;
}
export interface DisplayTileInput {
  name: string;
  /** Überschrift auf dem Bildschirm; leer = Bezeichnung des Messwerts */
  title: string;
  source: string;
  /** leer = alle */
  subjects: TileSubject[];
  metric: string;
  type: TileType;
  period: TilePeriod;
  compare: boolean;
  better: 'more' | 'less';
  warn: number | null;
  crit: number | null;
  /** Ziel bzw. Höchstwert des Tachos */
  target: number | null;
  /** nur Typ „Text“ */
  text: string;
  /** in den Dashboards der Module wählbar; dort gelten die Rechte der angemeldeten Person */
  dashboard: boolean;
  notes?: Note[];
}
export interface DisplayTile extends DisplayTileInput {
  id: string;
  notes?: Note[];
  /** Vorlagen, die diese Kachel zeigen */
  usedIn: { id: string; name: string }[];
  createdAt: IsoDateTime;
  updatedAt: IsoDateTime;
  version: number;
}
/** Höchstens so viele freigegebene Kacheln je Dashboard */
export const MAX_DASHBOARD_TILES = 12;
/** Freigegebene Kachel in der Auswahl eines Dashboards */
export type DashboardTile = Pick<DisplayTile, 'id' | 'name' | 'source' | 'type' | 'metric' | 'period' | 'subjects'>;
export const EMPTY_TILE: DisplayTileInput = { name: '', title: '', source: 'receipts', subjects: [], metric: 'open', type: 'number', period: 'last30', compare: true, better: 'less', warn: null, crit: null, target: null, text: '', dashboard: false, notes: [] };

/** Einstellungen, die zum gewählten Messwert passen: Typ, Zeitraum und Richtung werden bei Bedarf ersetzt */
export function fitTile(t: DisplayTileInput): DisplayTileInput {
  const src = tileSource(t.source) ?? TILE_SOURCES[0]!;
  const metric = src.metrics.find((x) => x.key === t.metric) ?? src.metrics[0]!;
  const types = tileTypesFor(metric);
  const type = types.some((x) => x.key === t.type) ? t.type : types[0]!.key;
  const periods = tilePeriodsFor(metric, type);
  return {
    ...t,
    source: src.key,
    metric: metric.key,
    type,
    subjects: src.subject ? t.subjects : [],
    period: !periods.length || periods.includes(t.period) ? t.period : periods.includes('last30') ? 'last30' : periods[0]!,
    better: metric.key === t.metric && src.key === t.source ? t.better : metric.better,
  };
}

const TYPE_KEYS: readonly string[] = TILE_TYPES.map((t) => t.key);
const PERIOD_KEYS: readonly string[] = TILE_PERIODS.map((t) => t.key);
export function displayTileIssues(v: unknown): Issue[] {
  const out: Issue[] = [];
  const o = (v ?? {}) as Partial<DisplayTileInput>;
  const text = (k: 'name' | 'title', max: number) => {
    if (o[k] !== undefined && (typeof o[k] !== 'string' || o[k].length > max)) out.push({ field: k, message: `Höchstens ${max} Zeichen.` });
  };
  if (typeof o.name !== 'string' || !o.name.trim()) out.push({ field: 'name', message: 'Name ist erforderlich.' });
  text('name', TILE_LIMITS.name);
  text('title', TILE_LIMITS.title);
  // Text aus dem einfachen Editor (Regel 102): gezählt wird der lesbare Text
  if (o.text !== undefined && (typeof o.text !== 'string' || lightTooLong(o.text, TILE_LIMITS.text))) out.push({ field: 'text', message: `Höchstens ${TILE_LIMITS.text} Zeichen.` });
  const src = typeof o.source === 'string' ? tileSource(o.source) : undefined;
  if (!src) return [...out, { field: 'source', message: 'Bitte eine Datenquelle wählen.' }];
  const metric = src.metrics.find((x) => x.key === o.metric);
  if (!metric) return [...out, { field: 'metric', message: 'Bitte wählen, was die Kachel zeigt.' }];
  if (!TYPE_KEYS.includes(String(o.type)) || !tileTypesFor(metric).some((t) => t.key === o.type)) out.push({ field: 'type', message: 'Dieser Typ passt nicht zum gewählten Wert.' });
  const periods: string[] = tilePeriodsFor(metric, o.type);
  if (!PERIOD_KEYS.includes(String(o.period)) || (periods.length && !periods.includes(String(o.period)))) out.push({ field: 'period', message: 'Bitte einen passenden Zeitraum wählen.' });
  if (!Array.isArray(o.subjects) || o.subjects.length > TILE_LIMITS.subjects || o.subjects.some((s) => !s || typeof s.id !== 'string' || !s.id || s.id.length > 200 || typeof s.label !== 'string' || s.label.length > 300))
    out.push({ field: 'subjects', message: `Ungültige Auswahl (höchstens ${TILE_LIMITS.subjects}).` });
  else if (o.subjects.length && !src.subject) out.push({ field: 'subjects', message: 'Diese Datenquelle hat keine Auswahl.' });
  if (src.key === 'cameras' && Array.isArray(o.subjects) && (!o.subjects.length || o.subjects.length > TILE_LIMITS.cameras)) out.push({ field: 'subjects', message: `Bitte 1 bis ${TILE_LIMITS.cameras} Kameras wählen.` });
  if (o.dashboard !== undefined && typeof o.dashboard !== 'boolean') out.push({ field: 'dashboard', message: 'Ja oder Nein.' });
  if (typeof o.compare !== 'boolean') out.push({ field: 'compare', message: 'Ja oder Nein.' });
  if (o.better !== 'more' && o.better !== 'less') out.push({ field: 'better', message: 'Weniger oder Mehr.' });
  for (const k of ['warn', 'crit', 'target'] as const) if (o[k] != null && (typeof o[k] !== 'number' || !Number.isFinite(o[k]) || Math.abs(o[k]) > 1e15)) out.push({ field: k, message: 'Bitte eine Zahl eingeben.' });
  if (typeof o.warn === 'number' && typeof o.crit === 'number' && (o.better === 'less' ? o.crit < o.warn : o.crit > o.warn))
    out.push({ field: 'crit', message: o.better === 'less' ? 'Rot muss bei einem höheren Wert beginnen als Gelb.' : 'Rot muss bei einem tieferen Wert beginnen als Gelb.' });
  if (o.target != null && o.target <= 0) out.push({ field: 'target', message: 'Das Ziel muss grösser als 0 sein.' });
  if (o.type === 'gauge' && metric.unit !== 'percent' && o.target == null) out.push({ field: 'target', message: 'Der Tacho braucht ein Ziel.' });
  if (o.type === 'text' && lightEmpty(String(o.text ?? ''))) out.push({ field: 'text', message: 'Bitte einen Text eingeben.' });
  return out;
}
/** Nur die bekannten Felder, bereinigt */
export function normalizeTile(o: DisplayTileInput): DisplayTileInput {
  const seen = new Set<string>();
  return {
    name: o.name.trim(),
    title: (o.title ?? '').trim(),
    source: o.source,
    subjects: (o.subjects ?? []).filter((s) => !seen.has(s.id) && !!seen.add(s.id)).map((s) => ({ id: s.id, label: s.label })),
    metric: o.metric,
    type: o.type,
    period: o.period,
    compare: o.compare,
    better: o.better,
    warn: o.warn ?? null,
    crit: o.crit ?? null,
    target: o.target ?? null,
    text: o.type === 'text' ? cleanLight((o.text ?? '').trim()) : '',
    dashboard: o.dashboard === true,
  };
}
export const tileTitle = (t: Pick<DisplayTileInput, 'title' | 'source' | 'metric'>) => t.title.trim() || tileMetric(t.source, t.metric)?.label || '';

type Blockable = Pick<DisplayTileInput, 'source' | 'metric' | 'type'> & Partial<Pick<DisplayTileInput, 'subjects'>>;
/**
 * Grund, warum eine Kachel auf einer öffentlichen Vorlage gesperrt ist; null = erlaubt. Kameras sind erlaubt, wenn jede
 * einzeln freigegeben ist („Darf öffentlich gezeigt werden“, Reiny 22.12.2026).
 */
export function publicBlock(t: Blockable, publicCameras: ReadonlySet<string> = new Set()): 'Beträge' | 'Namen' | 'Kamera nicht freigegeben' | null {
  const metric = tileMetric(t.source, t.metric);
  if (!metric) return 'Namen';
  if (t.source === 'cameras') return t.subjects?.length && t.subjects.every((c) => publicCameras.has(c.id)) ? null : 'Kamera nicht freigegeben';
  if (metric.amount) return 'Beträge';
  const needs = TILE_TYPES.find((x) => x.key === t.type)?.needs;
  return needs && metric.names?.includes(needs) ? 'Namen' : null;
}

/* ------------------------------------------------------------------------------- Vorlagen */
export type TemplateFormat = 'landscape' | 'portrait';
export type TemplateUsage = 'public' | 'internal';
/** Hell oder Dunkel: gilt je Display, nicht je Vorlage */
export type TemplateDesign = 'dark' | 'light';
export const TEMPLATE_DESIGNS: readonly { key: TemplateDesign; label: string }[] = [
  { key: 'dark', label: 'Dunkel' },
  { key: 'light', label: 'Hell' },
];
/** Raster: quer 12 × 6, hoch 6 × 12 */
export const templateGrid = (f: TemplateFormat) => (f === 'portrait' ? { cols: 6, rows: 12 } : { cols: 12, rows: 6 });
/** kleinste Grösse, in der ein Typ lesbar bleibt */
export const tileMinSize = (t: TileType) => (t === 'number' || t === 'clock' || t === 'weather' || t === 'text' ? { w: 2, h: 1 } : { w: 2, h: 2 });
export const TEMPLATE_TILES_MAX = 24;
export interface TemplatePlace {
  tileId: string;
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface DisplayTemplateInput {
  name: string;
  usage: TemplateUsage;
  format: TemplateFormat;
  tiles: TemplatePlace[];
  notes?: Note[];
}
export interface DisplayTemplate extends DisplayTemplateInput {
  id: string;
  notes?: Note[];
  /** Displays, die diese Vorlage zeigen */
  usedOn: { id: string; name: string }[];
  createdAt: IsoDateTime;
  updatedAt: IsoDateTime;
  version: number;
}
export const EMPTY_TEMPLATE: DisplayTemplateInput = { name: '', usage: 'public', format: 'landscape', tiles: [], notes: [] };

type Box = Omit<TemplatePlace, 'tileId'>;
export const overlaps = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
export const fitsGrid = (b: Box, f: TemplateFormat) => {
  const g = templateGrid(f);
  return b.x >= 0 && b.y >= 0 && b.w >= 1 && b.h >= 1 && b.x + b.w <= g.cols && b.y + b.h <= g.rows;
};
export const canPlace = (box: Box, others: Box[], f: TemplateFormat) => fitsGrid(box, f) && !others.some((o) => overlaps(box, o));
/** erster freier Platz von oben links; kleiner, wenn die Wunschgrösse nicht passt */
export function freePlace(others: Box[], f: TemplateFormat, type: TileType): Box | null {
  const min = tileMinSize(type);
  const wish = type === 'table' || TIME_TYPES.includes(type) ? { w: f === 'portrait' ? 6 : 6, h: 2 } : { w: 3, h: 2 };
  const g = templateGrid(f);
  for (const s of [wish, { w: 4, h: 2 }, { w: 3, h: 2 }, { w: 2, h: 2 }, min]) {
    if (s.w > wish.w) continue;
    for (let y = 0; y + s.h <= g.rows; y++) for (let x = 0; x + s.w <= g.cols; x++) if (canPlace({ x, y, ...s }, others, f)) return { x, y, ...s };
  }
  return null;
}
/**
 * Kachel verschieben oder in der Grösse ändern; null = dort ist kein Platz. Liegt beim Verschieben genau eine andere
 * Kachel im Weg und passt sie auf den bisherigen Platz, tauschen die beiden.
 */
export function movePlace(tiles: TemplatePlace[], tileId: string, box: Box, f: TemplateFormat): TemplatePlace[] | null {
  const cur = tiles.find((t) => t.tileId === tileId);
  if (!cur) return null;
  const others = tiles.filter((t) => t.tileId !== tileId);
  const put = (moved: TemplatePlace[]) => tiles.map((t) => moved.find((m) => m.tileId === t.tileId) ?? t);
  if (canPlace(box, others, f)) return put([{ tileId, ...box }]);
  const hit = others.filter((o) => overlaps(o, box));
  if (hit.length !== 1 || !fitsGrid(box, f) || box.w !== cur.w || box.h !== cur.h) return null;
  const swap = { ...hit[0]!, x: cur.x, y: cur.y };
  const rest = others.filter((o) => o !== hit[0]);
  // die andere Kachel übernimmt den bisherigen Platz, diese den ihren
  const mine = { ...cur, x: hit[0]!.x, y: hit[0]!.y };
  return canPlace(swap, [...rest, mine], f) && canPlace(mine, rest, f) ? put([mine, swap]) : null;
}
/** Kacheln beim Wechsel des Formats neu anordnen: Reihenfolge bleibt, Breite wird begrenzt; was nicht passt, wird kleiner */
export function rearrange(tiles: TemplatePlace[], f: TemplateFormat, typeOf: (tileId: string) => TileType): TemplatePlace[] {
  const g = templateGrid(f);
  const out: TemplatePlace[] = [];
  for (const t of [...tiles].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const w = Math.min(t.w, g.cols);
    const h = Math.min(t.h, g.rows);
    let box: Box | null = null;
    for (let y = 0; !box && y + h <= g.rows; y++) for (let x = 0; !box && x + w <= g.cols; x++) if (canPlace({ x, y, w, h }, out, f)) box = { x, y, w, h };
    box ??= freePlace(out, f, typeOf(t.tileId));
    if (box) out.push({ tileId: t.tileId, ...box });
  }
  return out;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** `tileOf` liefert die Kachel (für die Sperre bei „Öffentlich“); undefined = gibt es nicht */
export function displayTemplateIssues(v: unknown, tileOf: (id: string) => (Blockable & { name: string }) | undefined, publicCameras?: ReadonlySet<string>): Issue[] {
  const out: Issue[] = [];
  const o = (v ?? {}) as Partial<DisplayTemplateInput>;
  if (typeof o.name !== 'string' || !o.name.trim()) out.push({ field: 'name', message: 'Name ist erforderlich.' });
  else if (o.name.trim().length > TILE_LIMITS.name) out.push({ field: 'name', message: `Höchstens ${TILE_LIMITS.name} Zeichen.` });
  if (o.usage !== 'public' && o.usage !== 'internal') out.push({ field: 'usage', message: 'Öffentlich oder Intern.' });
  if (o.format !== 'landscape' && o.format !== 'portrait') return [...out, { field: 'format', message: 'Quer oder Hoch.' }];
  if (!Array.isArray(o.tiles) || o.tiles.length > TEMPLATE_TILES_MAX || o.tiles.some((t) => !t || !UUID.test(String(t.tileId)) || ![t.x, t.y, t.w, t.h].every(Number.isInteger)))
    return [...out, { field: 'tiles', message: `Ungültige Kacheln (höchstens ${TEMPLATE_TILES_MAX}).` }];
  const tiles = o.tiles;
  if (new Set(tiles.map((t) => t.tileId)).size !== tiles.length) out.push({ field: 'tiles', message: 'Jede Kachel darf nur einmal auf einer Vorlage stehen.' });
  if (tiles.some((t, i) => !canPlace(t, tiles.slice(0, i), o.format!))) out.push({ field: 'tiles', message: 'Kacheln überlappen sich oder liegen ausserhalb des Bildschirms.' });
  if (tiles.some((t) => !tileOf(t.tileId))) out.push({ field: 'tiles', message: 'Eine Kachel gibt es nicht mehr.' });
  if (o.usage === 'public') {
    const bad = tiles.flatMap((t) => {
      const x = tileOf(t.tileId);
      const why = x && publicBlock(x, publicCameras);
      return why ? [`${x.name} (${why})`] : [];
    });
    if (bad.length) out.push({ field: 'usage', message: `Auf öffentlichen Vorlagen gesperrt: ${bad.join(', ')}.` });
  }
  return out;
}

/* ------------------------------------------------------------------------------- Vorlagen auf einem Display */
export const TEMPLATE_SECONDS = { min: 5, max: 3600, default: 60 } as const;
/** Dauer im Wechsel: gespeichert in Sekunden, angezeigt in Minuten. Zwei Stellen genügen, damit jede Sekunde wieder dieselbe ergibt. */
export const secondsToMinutes = (seconds: number): string => (seconds > 0 ? String(Math.round((seconds / 60) * 100) / 100) : '');
/** Freie Eingabe in Minuten mit Komma oder Punkt; leer = 0, null = keine Zahl */
export const minutesToSeconds = (text: string): number | null => {
  const t = text.trim().replace(',', '.');
  return /^\d*\.?\d*$/.test(t) ? Math.round(Number(t === '.' ? 0 : t) * 60) : null;
};
export const DEVICE_TEMPLATES_MAX = 12;
export interface DeviceTemplate {
  templateId: string;
  /** Anzeigedauer im Wechsel */
  seconds: number;
}
