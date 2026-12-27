/**
 * Wohin eine freigegebene Kachel (Display → Kacheln) im Dashboard führt (Regel 132): Titel und Fläche in die Liste mit
 * allem, was sie zählt, Zeilen und Diagrammteile nur zu diesem Teil. Auf Bildschirmen gibt es keine Klicks.
 */
import {
  regionCurrency,
  PART_STATUS_TEXT,
  PRIORITY_TEXT,
  PROJECT_STATUS_TEXT,
  tileBuckets,
  weekRange,
  zurichDay,
  addDays,
  type DashboardTile,
  type IsoDate,
  type LookupValue,
  type TileView,
} from '@cmx/contracts';
import { href, navigate } from './router';
import { named, openTile, span, type TileList } from './tile-filters';

export interface ReleasedLink {
  open: () => void;
  /** Klick auf eine Zeile; `undefined`: Die Zeile hat keine eigene Liste und gehört zur ganzen Kachel */
  part: (label: string) => (() => void) | undefined;
}
interface Context {
  lookups: LookupValue[];
  users: { id: string; displayName: string }[];
  now?: Date;
}
/** Filter der ganzen Kachel und je Zeile die Einschränkung dazu */
interface Target {
  list: TileList;
  tile?: string[];
  parts?: Record<string, string>;
  row?: (label: string) => string | undefined;
}

const PAGES: Record<string, string> = {
  reachability: href('monitoring/uptime-kuma', 'monitoring'),
  updates: href('monitoring/patchmon', 'monitoring'),
  security: href('monitoring/wazuh', 'monitoring'),
  incidents: href('monitoring/alarms', 'tickets'),
  devices: href('monitoring/fleet', 'monitoring'),
};
const byLabel = (texts: Record<string, string>, filter: string) => Object.fromEntries(Object.entries(texts).map(([k, l]) => [l, `${filter}:${k}`]));
/** Zeile «Nummer · Betreff» oder «Kontakt · Nummer» */
const first = (label: string) => named(label.split(' · ')[0]!);
const last = (label: string) => named(label.split(' · ').at(-1)!);

function target(t: DashboardTile, currency: string, x: Context, today: IsoDate): Target | null {
  const range = span(tileBuckets(t.period, today)[0]!.from, today);
  const [monday, sunday] = weekRange(today);
  const money = currency ? [`currency:${currency}`] : [];
  const subjects = (filter: string) => (t.subjects.length ? [`${filter}:${t.subjects.map((s) => s.id).join('|')}`] : []);
  switch (t.source) {
    case 'receipts': {
      const only = subjects('contacts');
      const list = (...tile: string[]): Target => ({ list: 'receipts', tile: [...tile, ...only], row: first });
      switch (t.metric) {
        case 'revenue':
          return list(`invoiced:${range}`, ...money);
        case 'revenue-years':
          return list(`invoiced:${span(`${Number(today.slice(0, 4)) - 1}-01-01`, today)}`, ...money);
        case 'open':
          return { ...list('open'), parts: { Überfällig: 'overdue', 'Diese Woche fällig': `due:${span(today, sunday)}`, 'Später fällig': `later:${sunday}` } };
        case 'open-amount':
          return list('open', ...money);
        case 'largest':
          return { ...list('open', ...money), row: t.type === 'table' ? first : last };
        case 'due-week':
          return list('open', `due:${span(monday, sunday)}`);
        case 'due-week-amount':
          return list('open', `due:${span(monday, sunday)}`, ...money);
        case 'overdue':
          return list('overdue');
        case 'overdue-amount':
          return list('overdue', ...money);
        case 'ageing':
          return { ...list('overdue', ...money), row: undefined, parts: { 'Bis 30 Tage': `due:${span(addDays(today, -30), addDays(today, -1))}`, '31 bis 60 Tage': `due:${span(addDays(today, -60), addDays(today, -31))}`, 'Über 60 Tage': `due:${span('', addDays(today, -61))}` } };
        case 'supplier-open':
          return list('supplier');
        case 'supplier-amount':
          return list('supplier', ...money);
        case 'forecast':
          return { ...list('unpaid', ...money), row: undefined };
        case 'quotes':
          return list('quotes-sent');
        case 'quotes-amount':
          return list('quotes-sent', ...money);
        default:
          return { ...list(`dated:${range}`), row: undefined, parts: { Offerte: 'type:quote', Auftragsbestätigung: 'type:order_confirmation', Lieferschein: 'type:delivery_note', Rechnung: 'type:invoice', Gutschrift: 'type:credit_note', Quittung: 'type:receipt' } };
      }
    }
    case 'payments': {
      const f = { incoming: `incoming:${range}`, 'incoming-count': `incoming:${range}`, outgoing: `outgoing:${range}`, 'in-out': `booked:${range}` }[t.metric] ?? 'unassigned';
      return { list: 'transactions', tile: [f, ...money, ...subjects('account')] };
    }
    case 'articles':
      return t.metric === 'count'
        ? { list: 'articles', tile: subjects('ids'), parts: { Produkte: 'kind:product', Dienstleistungen: 'kind:service' } }
        : { list: 'articles', tile: [`sold:${range}${t.metric === 'revenue' && currency ? `:${currency}` : ''}`, ...subjects('ids')], row: named };
    case 'contacts':
      return t.metric === 'top'
        ? { list: 'contacts', tile: [`buyers:${currency || regionCurrency()}:${range}`, ...subjects('book')] }
        : { list: 'contacts', tile: [...(t.metric === 'new' ? [`created:${range}`] : []), ...subjects('book')], parts: { Personen: 'kind:person', Organisationen: 'kind:organization' } };
    case 'agreements':
      return { list: 'agreements', tile: ['active', ...(t.metric === 'ending' ? [`ending:${span(today, addDays(today, 90))}`] : []), ...subjects('contacts')], parts: { Jährlich: 'interval:year', Monatlich: 'interval:month' } };
    case 'servers':
      return { list: 'servers', tile: subjects('ids'), row: named };
    case 'instances':
      return { list: 'instances', tile: [...(t.metric === 'wp-updates' ? ['wp-updates'] : []), ...subjects('ids')], row: named };
    case 'files':
      return { list: 'files', tile: [...(t.metric === 'new' ? [`uploaded:${range}`] : t.metric === 'recent' ? ['recent'] : []), ...subjects('area')], row: t.metric === 'recent' ? named : (l) => `kind:${encodeURIComponent(l)}` };
    case 'tickets': {
      const only = subjects('group');
      const f = { new: `opened:${range}`, unread: 'status:open', closed: `closed:${range}`, flow: `active:${range}`, overdue: 'overdue', due: 'open,due' }[t.metric] ?? 'open';
      const parts =
        t.metric === 'priority'
          ? byLabel(PRIORITY_TEXT, 'priority')
          : t.metric === 'group'
            ? { 'Ohne Gruppe': 'group:none', ...Object.fromEntries(x.lookups.filter((l) => l.type === 'ticket.group').map((l) => [l.label, `group:${l.id}`])) }
            : { Neu: 'status:open', 'In Arbeit': 'status:in_progress', Wartet: 'status:waiting' };
      return { list: 'tickets', tile: [f, ...only], parts, row: t.metric === 'group' || t.metric === 'priority' ? undefined : first };
    }
    case 'projects':
      return {
        list: 'projects',
        tile: [...(t.metric === 'overdue' ? ['overdue'] : t.metric === 'running' || (t.metric === 'progress' && !t.subjects.length) ? ['status:in_progress'] : []), ...subjects('ids')],
        ...(t.metric === 'state' ? { parts: { ...byLabel(PROJECT_STATUS_TEXT, 'status'), Geplant: 'status:planned', 'In Arbeit': 'status:in_progress', Pausiert: 'status:on_hold', Abgeschlossen: 'status:done' } } : { row: named }),
      };
    case 'tasks':
      return { list: 'tasks', tile: [{ overdue: 'overdue', week: `due:${span(monday, sunday)}` }[t.metric] ?? 'open', ...subjects('project')], parts: { Offen: 'status:open', 'In Arbeit': 'status:in_progress' }, row: named };
    case 'time':
      return {
        list: 'time',
        tile: [`date:${range}`, ...(t.metric === 'billable' ? ['billable'] : []), ...subjects('user')],
        row: (l) => {
          const id = t.metric === 'projects' ? undefined : x.users.find((u) => u.displayName === l)?.id;
          return id && `user:${id}`;
        },
      };
    case 'calendar':
      return { list: 'calendar' };
    case 'inventory':
      return { list: 'inventory', tile: subjects('category'), parts: byLabel(PART_STATUS_TEXT, 'status') };
    default:
      return null;
  }
}

/** `null`: Die Kachel gehört zu keiner Liste (Uhr, Wetter, Text, Kamera) */
export function releasedLink(t: DashboardTile, view: TileView | undefined, x: Context): ReleasedLink | null {
  const page = t.source === 'backups' ? href(t.metric === 'websites' ? 'monitoring/site-backups' : 'monitoring/backup', 'monitoring') : PAGES[t.source];
  if (page) return { open: () => navigate(page), part: () => undefined };
  const to = target(t, view?.data.currency ?? '', x, zurichDay(x.now ?? new Date()));
  if (!to) return null;
  const tile = to.tile ?? [];
  return {
    open: openTile(to.list, tile.join(',') || 'all'),
    part: (label) => {
      // zusammengefasste Reste des Diagramms haben keine eigene Liste
      const filter = label === 'Übrige' ? undefined : (to.parts && Object.hasOwn(to.parts, label) ? to.parts[label] : to.row?.(label));
      return filter ? openTile(to.list, [...tile, filter].join(',')) : undefined;
    },
  };
}
