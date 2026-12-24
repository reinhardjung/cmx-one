/**
 * Mitgelieferte Vorlagen (Regeln 113 und 130): Jede Installation erhält sie einmal als gewöhnliche Vorlagen samt Kacheln,
 * danach sind sie frei änderbar und löschbar. Das Menü neben „+“ legt sie bei Bedarf frisch an. Die fertigen Bildschirme (DISPLAY_SCREENS) bleiben daneben unverändert wählbar.
 */
import { EMPTY_TILE, normalizeTile, tileMetric, type DisplayTileInput, type TemplateDesign, type TemplateFormat, type TemplateUsage } from './display-tiles';

export interface ReadyTile {
  x: number;
  y: number;
  w: number;
  h: number;
  tile: DisplayTileInput;
}
export interface ReadyTemplate {
  key: string;
  name: string;
  text: string;
  usage: TemplateUsage;
  design: TemplateDesign;
  format: TemplateFormat;
  tiles: ReadyTile[];
}

type Extra = Partial<Omit<DisplayTileInput, 'source' | 'metric' | 'type' | 'name'>>;
/** Name = Bezeichnung des Messwerts, Überschrift bleibt leer; Vergleich nur, wo es einen gibt */
function at([x, y, w, h]: [number, number, number, number], source: string, metric: string, type: DisplayTileInput['type'], extra: Extra = {}, name = ''): ReadyTile {
  const def = tileMetric(source, metric)!;
  return { x, y, w, h, tile: normalizeTile({ ...EMPTY_TILE, name: name || extra.title || def.label, source, metric, type, better: def.better, period: 'last30', compare: def.kind !== 'now' && type === 'number', ...extra }) };
}
const LOAD: Extra = { warn: 80, crit: 90, period: 'last24h' };
const RED: Extra = { crit: 1 };

export const READY_TEMPLATES: readonly ReadyTemplate[] = [
  {
    key: 'it-lage',
    name: 'IT-Lage',
    text: 'Dienste, Server, Updates, Vorfälle und Tickets auf einen Blick',
    usage: 'public',
    design: 'dark',
    format: 'landscape',
    tiles: [
      at([0, 0, 3, 2], 'reachability', 'online', 'number'),
      at([3, 0, 3, 2], 'servers', 'online', 'number'),
      at([6, 0, 3, 2], 'incidents', 'open', 'number'),
      at([9, 0, 3, 2], 'updates', 'security', 'number', { warn: 1, period: 'last7' }),
      at([0, 2, 7, 4], 'reachability', 'response', 'line', { period: 'last24h' }),
      at([7, 2, 5, 2], 'tickets', 'open', 'number', { period: 'last7' }),
      at([7, 4, 5, 2], 'backups', 'age', 'number'),
    ],
  },
  {
    key: 'geschaeft',
    name: 'Geschäft',
    text: 'Offene Rechnungen, Tickets, Projekte und Stunden ohne Beträge und Namen',
    usage: 'public',
    design: 'dark',
    format: 'landscape',
    tiles: [
      at([0, 0, 3, 2], 'receipts', 'open', 'number'),
      at([3, 0, 3, 2], 'tickets', 'open', 'number'),
      at([6, 0, 3, 2], 'projects', 'running', 'number'),
      at([9, 0, 3, 2], 'tasks', 'open', 'number'),
      at([0, 2, 7, 4], 'time', 'hours', 'stacked', { period: 'last7' }),
      at([7, 2, 5, 4], 'projects', 'state', 'donut'),
    ],
  },
  {
    key: 'buchhaltung',
    name: 'Buchhaltung',
    text: 'Offene, fällige und überfällige Belege, Zahlungen, Umsatz und Lieferanten',
    usage: 'internal',
    design: 'dark',
    format: 'landscape',
    tiles: [
      at([0, 0, 3, 1], 'receipts', 'open-amount', 'number'),
      at([3, 0, 3, 1], 'receipts', 'due-week-amount', 'number', { title: 'Diese Woche fällig' }, 'Diese Woche fälliger Betrag'),
      at([6, 0, 3, 1], 'receipts', 'overdue-amount', 'number', { crit: 0.01 }),
      at([9, 0, 3, 1], 'payments', 'incoming', 'number', { period: 'week', title: 'Eingänge diese Woche' }),
      at([0, 1, 3, 1], 'receipts', 'open', 'number'),
      at([3, 1, 3, 1], 'receipts', 'due-week', 'number', { title: 'Fällige Rechnungen diese Woche' }),
      at([6, 1, 3, 1], 'receipts', 'overdue', 'number', RED),
      at([9, 1, 3, 1], 'receipts', 'supplier-amount', 'number', { title: 'Offen an Lieferanten' }),
      at([0, 2, 7, 2], 'receipts', 'revenue-years', 'columns'),
      at([7, 2, 5, 2], 'receipts', 'ageing', 'bars'),
      at([0, 4, 4, 2], 'receipts', 'largest', 'rank'),
      at([4, 4, 4, 2], 'payments', 'in-out', 'columns', { period: 'last12m' }),
      at([8, 4, 4, 2], 'receipts', 'forecast', 'table'),
    ],
  },
  {
    key: 'tickets',
    name: 'Support',
    text: 'Offene Tickets, Fristen und Verlauf',
    usage: 'internal',
    design: 'dark',
    format: 'landscape',
    tiles: [
      at([0, 0, 3, 2], 'tickets', 'open', 'number'),
      at([3, 0, 3, 2], 'tickets', 'unread', 'number', { warn: 1 }),
      at([6, 0, 3, 2], 'tickets', 'overdue', 'number', RED),
      at([9, 0, 3, 2], 'tickets', 'closed', 'number', { period: 'week' }),
      at([0, 2, 7, 4], 'tickets', 'flow', 'columns', { period: 'last7' }),
      at([7, 2, 5, 4], 'tickets', 'due', 'status'),
    ],
  },
  {
    key: 'server',
    name: 'Server',
    text: 'Auslastung und Updates aller Server mit Namen',
    usage: 'internal',
    design: 'dark',
    format: 'landscape',
    tiles: [
      at([0, 0, 3, 2], 'servers', 'online', 'number'),
      at([3, 0, 3, 2], 'servers', 'cpu', 'gauge', LOAD),
      at([6, 0, 3, 2], 'servers', 'ram', 'gauge', LOAD),
      at([9, 0, 3, 2], 'servers', 'disk', 'gauge', LOAD),
      at([0, 2, 7, 4], 'servers', 'overview', 'table'),
      at([7, 2, 5, 4], 'servers', 'updates', 'bars', { period: 'last7' }),
    ],
  },
  {
    key: 'erreichbarkeit',
    name: 'Erreichbarkeit',
    text: 'Dienste, Websites und Antwortzeiten mit Namen',
    usage: 'internal',
    design: 'dark',
    format: 'landscape',
    tiles: [
      at([0, 0, 4, 2], 'reachability', 'online', 'number'),
      at([4, 0, 4, 2], 'reachability', 'response', 'number', { period: 'last24h' }),
      at([8, 0, 4, 2], 'instances', 'availability', 'number', { period: 'last30' }),
      at([0, 2, 7, 4], 'reachability', 'response', 'area', { period: 'last24h' }, 'Antwortzeit Verlauf'),
      at([7, 2, 5, 4], 'reachability', 'online', 'status', {}, 'Dienste einzeln'),
    ],
  },
  {
    key: 'sicherheit',
    name: 'Sicherheit',
    text: 'Meldungen der Sicherheitsüberwachung nach Stufe',
    usage: 'internal',
    design: 'dark',
    format: 'landscape',
    tiles: [
      at([0, 0, 4, 2], 'security', 'critical', 'number', { ...RED, period: 'last7' }),
      at([4, 0, 4, 2], 'security', 'high', 'number', { warn: 1, period: 'last7' }),
      at([8, 0, 4, 2], 'security', 'agents', 'number'),
      at([0, 2, 5, 4], 'security', 'levels', 'donut'),
      at([5, 2, 7, 4], 'security', 'rules', 'bars'),
    ],
  },
  {
    key: 'patches',
    name: 'Patches',
    text: 'Offene Updates je Host',
    usage: 'internal',
    design: 'dark',
    format: 'landscape',
    tiles: [
      at([0, 0, 4, 2], 'updates', 'security', 'number', { warn: 1, period: 'last7' }),
      at([4, 0, 4, 2], 'updates', 'updates', 'number', { period: 'last7' }),
      at([8, 0, 4, 2], 'updates', 'reboot', 'number', { warn: 1 }),
      at([0, 2, 7, 4], 'updates', 'updates', 'table', { period: 'last7' }, 'Updates je Host'),
      at([7, 2, 5, 4], 'updates', 'security', 'bars', { period: 'last7' }, 'Sicherheitsupdates je Host'),
    ],
  },
  {
    key: 'sicherungen',
    name: 'Sicherungen',
    text: 'Letzte Sicherung, aufbewahrte Stände und Websites',
    usage: 'internal',
    design: 'dark',
    format: 'landscape',
    tiles: [
      at([0, 0, 4, 2], 'backups', 'age', 'number'),
      at([4, 0, 4, 2], 'backups', 'snapshots', 'number'),
      at([8, 0, 4, 2], 'backups', 'websites', 'number'),
      at([0, 2, 5, 4], 'backups', 'snapshots', 'donut', {}, 'Sicherungen nach Art'),
      at([5, 2, 7, 4], 'backups', 'websites', 'status', {}, 'Websites einzeln'),
    ],
  },
  {
    key: 'vorfaelle',
    name: 'Vorfälle',
    text: 'Offene Vorfälle und Verlauf',
    usage: 'internal',
    design: 'dark',
    format: 'landscape',
    tiles: [
      at([0, 0, 4, 2], 'incidents', 'open', 'number'),
      at([4, 0, 4, 2], 'incidents', 'new', 'number', { period: 'last7' }),
      at([8, 0, 4, 2], 'incidents', 'new', 'columns', { period: 'last7' }, 'Vorfälle pro Tag'),
      at([0, 2, 12, 4], 'incidents', 'open', 'table', {}, 'Offene Vorfälle einzeln'),
    ],
  },
  {
    key: 'geraete',
    name: 'Geräte',
    text: 'Verwaltete Geräte und bekannte Schwachstellen',
    usage: 'internal',
    design: 'dark',
    format: 'landscape',
    tiles: [
      at([0, 0, 6, 2], 'devices', 'online', 'number'),
      at([6, 0, 6, 2], 'devices', 'vulnerabilities', 'number', { warn: 1 }),
      at([0, 2, 5, 4], 'devices', 'platform', 'donut'),
      at([5, 2, 7, 4], 'devices', 'online', 'status', {}, 'Geräte einzeln'),
    ],
  },
  {
    key: 'empfang',
    name: 'Empfang',
    text: 'Begrüssung, Uhr und Wetter im Hochformat',
    usage: 'public',
    design: 'light',
    format: 'portrait',
    tiles: [at([0, 0, 6, 4], 'general', 'clock', 'clock'), at([0, 4, 6, 4], 'general', 'text', 'text', { text: 'Willkommen' }, 'Begrüssung'), at([0, 8, 6, 4], 'general', 'weather', 'weather')],
  },
];
export const readyTemplate = (key: string) => READY_TEMPLATES.find((t) => t.key === key);
/** freier Name für eine frische Vorlage: „Sicherheit“, „Sicherheit 2“ … */
export function freeTemplateName(name: string, taken: readonly string[]): string {
  const used = new Set(taken.map((x) => x.trim().toLocaleLowerCase('de-CH')));
  let n = 1;
  while (used.has((n > 1 ? `${name} ${n}` : name).toLocaleLowerCase('de-CH'))) n++;
  return n > 1 ? `${name} ${n}` : name;
}
