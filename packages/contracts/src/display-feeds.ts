/**
 * Bildschirme direkt in CMX (Entscheide Reiny 20.12.2026: fertige Bildschirme zur Auswahl, ScreenTinker entfällt).
 * Ein Gerät (Raspberry Pi mit Chromium im Vollbild, TV-Browser) meldet sich mit einem Code an; die Administration gibt
 * ihm unter Display einen Namen und einen Bildschirm. Alle Datenbildschirme haben dieselbe Form: Kopf, Kacheln (Ampel,
 * grosse Zahl, kurze Angabe), höchstens eine Tabelle.
 */
import type { RegionInfo } from './region';
import type { IsoDateTime } from './common';
import { cleanLight, lightTooLong } from './light-text';
import type { Note } from './domain';
import type { Weather } from './dashboard-info';
import type { MonitorHealth, MonitorSourceKey } from './monitor';
import { DEVICE_TEMPLATES_MAX, TEMPLATE_DESIGNS, TEMPLATE_SECONDS, type DeviceTemplate, type TemplateDesign, type TemplateFormat, type TemplatePlace } from './display-tiles';
import type { TileView } from './display-tile-data';

export const DISPLAY_FEEDS = [
  { key: 'it-lage', title: 'IT-Lage', kind: 'overview' },
  { key: 'geschaeft', title: 'Geschäft', kind: 'overview' },
  { key: 'empfang', title: 'Empfang', kind: 'overview' },
  { key: 'sicherheit', title: 'Sicherheit', kind: 'kpi', monitor: 'wazuh' },
  { key: 'patches', title: 'Patches', kind: 'kpi', monitor: 'patchmon' },
  { key: 'erreichbarkeit', title: 'Erreichbarkeit', kind: 'kpi', monitor: 'uptime-kuma' },
  { key: 'server', title: 'Server', kind: 'kpi', monitor: 'beszel' },
  { key: 'sicherungen', title: 'Sicherungen', kind: 'kpi', monitor: 'backup' },
  { key: 'vorfaelle', title: 'Vorfälle', kind: 'kpi', monitor: 'alarms' },
  { key: 'geraete', title: 'Geräte', kind: 'kpi', monitor: 'fleet' },
  { key: 'tickets', title: 'Tickets', kind: 'kpi' },
] as const satisfies readonly { key: string; title: string; kind: 'overview' | 'kpi'; monitor?: MonitorSourceKey }[];

export type DisplayFeedKey = (typeof DISPLAY_FEEDS)[number]['key'];
export const isDisplayFeed = (k: string): k is DisplayFeedKey => DISPLAY_FEEDS.some((f) => f.key === k);

/** Ampel auf dem Bildschirm: wie im Monitoring, „off“/„unknown“ grau */
export type DisplayHealth = MonitorHealth;

export interface DisplayFeedTile {
  label: string;
  figure: string;
  caption: string;
  health: DisplayHealth;
  /** Hauptwert: steht als Satz neben der Lage, nicht als eigene Kachel */
  main?: boolean;
}
export interface DisplayFeedRow {
  cells: string[];
  health: DisplayHealth;
}
export interface DisplayFeedTable {
  title: string;
  columns: string[];
  rows: DisplayFeedRow[];
  empty: string;
  /** Spalte mit dem Inhalt der Zeile (z. B. Meldung, Betreff); sonst die erste */
  main?: number;
}
export interface DisplayFeed {
  schema: 1;
  feed: DisplayFeedKey;
  title: string;
  subtitle: string;
  health: DisplayHealth;
  /** Firmenname (eigene Organisation, Belegaussteller) für den Kopf; '' = keiner */
  company: string;
  tiles: DisplayFeedTile[];
  /** leer (title '') = keine Tabelle */
  table: DisplayFeedTable;
  checkedAt: string;
}

/** Grenzen, damit ein Feed auf jeden Bildschirm passt */
export const DISPLAY_FEED_LIMITS = { tiles: 12, columns: 6, rows: 12, text: 120 } as const;

/* ------------------------------------------------------------------------------- Bildschirme zur Auswahl */
/** Datenbildschirme (je ein Feed) plus Wetter allein und die IT-Lage im Wechsel */
export const DISPLAY_SCREENS = [
  ...DISPLAY_FEEDS.map((f) => ({ key: f.key as DisplayScreenKey, title: f.title, group: f.kind === 'overview' ? ('Übersichten' as const) : ('Kennzahlen' as const) })),
  { key: 'wetter' as DisplayScreenKey, title: 'Wetter', group: 'Weitere' as const },
  { key: 'it-wechsel' as DisplayScreenKey, title: 'IT-Lage im Wechsel', group: 'Weitere' as const },
];
/** „vorlagen“ = eigene Vorlagen (Regel 113), eine oder mehrere im Wechsel */
export type DisplayScreenKey = DisplayFeedKey | 'wetter' | 'it-wechsel' | 'vorlagen';
export const OWN_TEMPLATES_SCREEN = 'vorlagen';
export const isDisplayScreen = (k: unknown): k is DisplayScreenKey => typeof k === 'string' && (k === OWN_TEMPLATES_SCREEN || DISPLAY_SCREENS.some((s) => s.key === k));
export const displayScreenTitle = (k: string) => (k === OWN_TEMPLATES_SCREEN ? 'Eigene Vorlagen' : (DISPLAY_SCREENS.find((s) => s.key === k)?.title ?? k));
/** „IT-Lage im Wechsel“: Reihenfolge und Dauer je Seite */
export const DISPLAY_ROTATION: readonly DisplayFeedKey[] = ['it-lage', 'sicherheit', 'patches', 'erreichbarkeit', 'server', 'sicherungen', 'vorfaelle'];
export const DISPLAY_ROTATION_SECONDS = 60;
/** Gerät gilt als offline, wenn es sich so lange nicht gemeldet hat (Anzeige holt alle 2 Minuten) */
export const DISPLAY_OFFLINE_MINUTES = 5;
export const DISPLAY_REFRESH_SECONDS = 120;

/** Optionen je Gerät; der Empfang nutzt Begrüssung und WLAN, Tickets die Ticketgruppen */
export interface DisplayOptions {
  /** Ticketgruppen (Nachschlagetabelle, z. B. System, Mitarbeiter, Support); leer = alle */
  ticketGroups: string[];
  greeting: string;
  line: string;
  wifiSsid: string;
  wifiPassword: string;
  wifiShowPassword: boolean;
}
export const DEFAULT_DISPLAY_OPTIONS: DisplayOptions = { ticketGroups: [], greeting: 'Willkommen', line: '', wifiSsid: '', wifiPassword: '', wifiShowPassword: false };

export interface DisplayDevice {
  /** Kachel „Interne Notizen“ (Regel 106); nur fürs Team, nie für Kunden */
  notes?: Note[];
  id: string;
  name: string;
  screen: DisplayScreenKey;
  /** eigene Vorlagen in der Reihenfolge des Wechsels; nur bei screen = „vorlagen“ */
  templates: (DeviceTemplate & { name: string })[];
  /** Hell oder Dunkel für alles, was auf dem Display läuft */
  design: TemplateDesign;
  options: DisplayOptions;
  contactId: string | null;
  responsibleUserId: string | null;
  online: boolean;
  lastSeenAt: IsoDateTime | null;
  /** Browser des Geräts, wie gemeldet (gekürzt) */
  userAgent: string;
  createdAt: IsoDateTime;
  updatedAt: IsoDateTime;
  version: number;
}
export interface DisplayDeviceInput {
  /** Kachel „Interne Notizen“ (Regel 106); nur fürs Team, nie für Kunden */
  notes?: Note[];
  name: string;
  screen: DisplayScreenKey;
  templates?: DeviceTemplate[];
  /** fehlt = unverändert, beim Anmelden dunkel */
  design?: TemplateDesign;
  options: DisplayOptions;
  /** Kontakt und Verantwortliche: freiwillig (Reiny 22.12.2026) */
  contactId?: string | null;
  responsibleUserId?: string | null;
}
/** Anmelden eines neuen Geräts: Code vom Bildschirm + Angaben */
export interface DisplayClaimInput extends DisplayDeviceInput {
  code: string;
}
export const DISPLAY_CODE_RE = /^[0-9]{6}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Antwort an das Gerät beim Start der Anmeldung (secret bleibt im Gerät, nur sein Hash in CMX) */
export interface DisplayPairStart {
  code: string;
  secret: string;
  expiresAt: IsoDateTime;
}
/** Eigene Vorlage, wie sie der Bildschirm erhält: Raster und fertig gerechnete Kacheln, ohne interne Namen */
export interface TemplateView {
  format: TemplateFormat;
  seconds: number;
  tiles: (Omit<TemplatePlace, 'tileId'> & { view: TileView })[];
}
/** Was die Anzeige-Seite vom Server bekommt */
export type DisplayView =
  | { state: 'pairing'; code: string; expiresAt: IsoDateTime }
  | {
      state: 'ready';
      name: string;
      screen: DisplayScreenKey;
      design: TemplateDesign;
      options: DisplayOptions;
      company: string;
      /** ein Feed, bei „IT-Lage im Wechsel“ mehrere */
      feeds: DisplayFeed[];
      weather: Weather | null;
      region: RegionInfo;
      /** eigene Vorlagen, sonst leer */
      templates: TemplateView[];
      /** ändert sich bei „Neu laden“ → Seite lädt neu */
      reloadToken: string;
      serverTime: IsoDateTime;
    };

export function displayDeviceIssues(v: unknown): { field: string; message: string }[] {
  const out: { field: string; message: string }[] = [];
  const o = (v ?? {}) as Partial<DisplayDeviceInput>;
  const name = typeof o.name === 'string' ? o.name.trim() : '';
  if (!name) out.push({ field: 'name', message: 'Name ist erforderlich.' });
  else if (name.length > 80) out.push({ field: 'name', message: 'Name höchstens 80 Zeichen.' });
  if (!isDisplayScreen(o.screen)) out.push({ field: 'screen', message: 'Bitte einen Bildschirm wählen.' });
  if (o.screen === OWN_TEMPLATES_SCREEN) {
    const t = o.templates;
    if (!Array.isArray(t) || !t.length) out.push({ field: 'templates', message: 'Bitte eine Vorlage wählen.' });
    else if (t.length > DEVICE_TEMPLATES_MAX) out.push({ field: 'templates', message: `Höchstens ${DEVICE_TEMPLATES_MAX} Vorlagen im Wechsel.` });
    else if (t.some((x) => !x || !UUID_RE.test(String(x.templateId)))) out.push({ field: 'templates', message: 'Ungültige Vorlage.' });
    else if (t.some((x) => !Number.isInteger(x.seconds) || x.seconds < TEMPLATE_SECONDS.min || x.seconds > TEMPLATE_SECONDS.max)) out.push({ field: 'templates', message: `Dauer zwischen 0.1 und ${TEMPLATE_SECONDS.max / 60} Minuten.` });
  }
  if (o.design !== undefined && !TEMPLATE_DESIGNS.some((d) => d.key === o.design)) out.push({ field: 'design', message: 'Dunkel oder Hell.' });
  if (o.contactId != null && !UUID_RE.test(String(o.contactId))) out.push({ field: 'contactId', message: 'Ungültiger Kontakt.' });
  if (o.responsibleUserId != null && !UUID_RE.test(String(o.responsibleUserId))) out.push({ field: 'responsibleUserId', message: 'Ungültige Person.' });
  const op = (o.options ?? {}) as Partial<DisplayOptions>;
  const str = (k: keyof DisplayOptions, max: number) => {
    const x = op[k];
    if (x !== undefined && (typeof x !== 'string' || x.length > max)) out.push({ field: `options.${k}`, message: `Höchstens ${max} Zeichen.` });
  };
  str('greeting', 80);
  // Zeile darunter aus dem einfachen Editor (Regel 102): gezählt wird der lesbare Text
  if (op.line !== undefined && (typeof op.line !== 'string' || lightTooLong(op.line, 160))) out.push({ field: 'options.line', message: 'Höchstens 160 Zeichen.' });
  str('wifiSsid', 32);
  str('wifiPassword', 63);
  if (op.ticketGroups !== undefined && (!Array.isArray(op.ticketGroups) || op.ticketGroups.length > 20 || op.ticketGroups.some((g) => typeof g !== 'string' || !UUID_RE.test(g))))
    out.push({ field: 'options.ticketGroups', message: 'Ungültige Ticketgruppe.' });
  if (op.wifiShowPassword !== undefined && typeof op.wifiShowPassword !== 'boolean') out.push({ field: 'options.wifiShowPassword', message: 'Ja oder Nein.' });
  return out;
}
export function normalizeDisplayOptions(v: unknown): DisplayOptions {
  const o = (v ?? {}) as Partial<DisplayOptions>;
  const s = (x: unknown, d: string) => (typeof x === 'string' ? x.trim() : d);
  return {
    ticketGroups: Array.isArray(o.ticketGroups) ? [...new Set(o.ticketGroups.filter((g): g is string => typeof g === 'string' && UUID_RE.test(g)))] : [],
    greeting: s(o.greeting, DEFAULT_DISPLAY_OPTIONS.greeting),
    line: cleanLight(s(o.line, '')),
    wifiSsid: s(o.wifiSsid, ''),
    wifiPassword: typeof o.wifiPassword === 'string' ? o.wifiPassword : '',
    wifiShowPassword: o.wifiShowPassword === true,
  };
}
