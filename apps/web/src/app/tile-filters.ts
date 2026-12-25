/**
 * Filter hinter den Kacheln (Regel 132): Ein Klick auf eine Kachel öffnet die Liste mit genau den Einträgen, die sie
 * zählt. In der Adresse steht `tile=<Name>[:Angabe…]`, mehrere durch Komma getrennt gelten zusammen. Jeder Filter prüft
 * mit denselben Funktionen, mit denen die Kachel zählt; Zahl und Liste können darum nicht auseinanderlaufen.
 */
import {
  bookings,
  contactListName,
  dueInvoices,
  expectedFlows,
  fileKind,
  HEALTH_TEXT,
  invoicesByAge,
  isReceiptOverdue,
  isUnconfirmedIntake,
  lacksProof,
  openInvoices,
  openQuotes,
  PART_STATUS_TEXT,
  PRIORITY_TEXT,
  PROJECT_STATUS_TEXT,
  RECEIPT_TYPE_TEXT,
  slaBreached,
  slaMainClock,
  TASK_STATUS_TEXT,
  TICKET_STATUS_TEXT,
  transactionState,
  type Agreement,
  type Article,
  type CmxApi,
  type Contact,
  type FileRecord,
  type HealthStatus,
  type Instance,
  type InventoryItem,
  type IsoDate,
  type LookupValue,
  type Meeting,
  type PaymentProofContext,
  type PaymentTransaction,
  type Priority,
  type Project,
  type Receipt,
  type RecordMeta,
  type Server,
  type Task,
  type Ticket,
  type TimeEntry,
} from '@cmx/contracts';
import { articleSales } from '../modules/articles/article-sales';
import { contactEvents } from '../modules/contacts/contact-events';
import { listAll } from '../modules/projects/boards';
import { loadPaymentProof } from './payment-proof';
import { href, navigate, parseHash } from './router';

export interface TileContext {
  today: IsoDate;
  lookups: LookupValue[];
}
export interface TileLabelContext extends TileContext {
  api: CmxApi;
  userName: (id: string) => string;
}
/** `a` = Angaben hinter dem Namen, `data` = Ergebnis von `load` */
export interface TileFilter<T, D = unknown> {
  label: string | ((a: string[], x: TileLabelContext) => string | Promise<string>);
  load?: (api: CmxApi, a: string[], x: TileContext) => Promise<D>;
  match: (r: T, a: string[], x: TileContext & { data: D }) => boolean;
}

/* ------------------------------------------------------------------------------- Bausteine */
const dmy = (d: IsoDate) => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`;
/** Zeitraum «von..bis», jede Seite darf leer sein */
export const span = (from: IsoDate | '' = '', to: IsoDate | '' = from) => `${from}..${to}`;
const within = (day: string | null | undefined, range = '') => {
  const [from = '', to = ''] = range.split('..');
  const d = day?.slice(0, 10);
  return !!d && (!from || d >= from) && (!to || d <= to);
};
const rangeText = (range = '') => {
  const [from = '', to = ''] = range.split('..');
  return from && from === to ? `am ${dmy(from)}` : from && to ? `${dmy(from)} bis ${dmy(to)}` : from ? `ab ${dmy(from)}` : to ? `bis ${dmy(to)}` : '';
};
/** Kalendertag eines Zeitpunkts auf diesem Gerät, wie in den Diagrammen (perDay) */
const localDay = (at: string | null | undefined): IsoDate | null => {
  if (!at) return null;
  const d = new Date(at);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const lookupName = (id: string | undefined, x: TileContext) => x.lookups.find((l) => l.id === id)?.label ?? 'Unbekannt';
const contactName = async (id: string | undefined, x: TileLabelContext) => {
  const c = id ? await x.api.contacts.get(id).catch(() => null) : null;
  return c ? contactListName(c) : 'Kontakt';
};
const def = <T, D = unknown>(f: TileFilter<T, D>) => f as unknown as TileFilter<never, never>;
type Registry = Record<string, TileFilter<never, never>>;

/** Filter für einen Eintrag nach Name oder Nummer; Satzzeichen der Filter werden umschrieben */
export const named = (text: string) => `named:${encodeURIComponent(text)}`;
/** in jeder Liste gleich */
const ANY: Registry = {
  // eine Zeile aus einer Kachel, die nur den Namen oder die Nummer kennt
  named: def<Partial<Record<'number' | 'name' | 'title' | 'subject', string>>>({ label: (a) => decodeURIComponent(a[0]!), match: (r, a) => [r.number, r.name, r.title, r.subject].includes(decodeURIComponent(a[0]!)) }),
  ids: def<RecordMeta>({ label: (a) => `${a[0]!.split('|').length} ausgewählte`, match: (r, a) => a[0]!.split('|').includes(r.id) }),
};
const healthLabel = (a: string[]) => `Status: ${a[0]!.split('|').map((s) => HEALTH_TEXT[s as HealthStatus] ?? s).join(' oder ')}`;
const byContact = { label: async (a: string[], x: TileLabelContext) => `Kontakt: ${await contactName(a[0], x)}`, match: (r: { contactId?: string | null }, a: string[]) => (a[0] === 'none' ? !r.contactId : r.contactId === a[0]) };
/** Kontakt gehört zu einem Kontakt, den die Person sehen darf */
const knownContact = { label: 'Mit Kontakt', load: async (api: CmxApi) => new Set((await listAll(api.contacts, {})).map((c) => c.id)), match: (r: { contactId: string | null }, _a: string[], x: { data: Set<string> }) => !!r.contactId && x.data.has(r.contactId) };
const contactIds = { label: 'Ausgewählte Kontakte', match: (r: { contactId: string | null }, a: string[]) => !!r.contactId && a[0]!.split('|').includes(r.contactId) };

/* ------------------------------------------------------------------------------- Listen */
const openTicket = (t: Ticket) => t.status !== 'closed';
const TICKETS: Registry = {
  open: def<Ticket>({ label: 'Offene Tickets', match: openTicket }),
  status: def<Ticket>({ label: (a) => `Status: ${TICKET_STATUS_TEXT[a[0] as Ticket['status']] ?? a[0]}`, match: (t, a) => t.status === a[0] }),
  opened: def<Ticket>({ label: (a) => `Neu ${rangeText(a[0])}`, match: (t, a) => within(localDay(t.createdAt), a[0]) }),
  closed: def<Ticket>({ label: (a) => `Erledigt ${rangeText(a[0])}`, match: (t, a) => t.status === 'closed' && within(localDay(t.closedAt), a[0]) }),
  // «Tickets je Tag» zählt beides: neu und erledigt
  active: def<Ticket>({ label: (a) => `Neu oder erledigt ${rangeText(a[0])}`, match: (t, a) => within(localDay(t.createdAt), a[0]) || (t.status === 'closed' && within(localDay(t.closedAt), a[0])) }),
  breached: def<Ticket>({ label: 'Über der Frist (Service-Level)', match: (t) => openTicket(t) && slaBreached(t.sla) }),
  deadline: def<Ticket>({ label: 'Offen mit Frist (Service-Level)', match: (t) => openTicket(t) && !!t.sla && !!slaMainClock(t.sla).c.dueAt }),
  group: def<Ticket>({
    label: (a, x) => `Gruppe: ${a[0] === 'none' ? 'Ohne Gruppe' : lookupName(a[0], x)}`,
    match: (t, a, x) => (a[0] === 'none' ? !x.lookups.some((l) => l.type === 'ticket.group' && l.active && l.id === t.groupId) : a[0]!.split('|').includes(t.groupId ?? '')),
  }),
  priority: def<Ticket>({ label: (a) => `Priorität: ${PRIORITY_TEXT[a[0] as Priority] ?? a[0]}`, match: (t, a) => t.priority === a[0] }),
  overdue: def<Ticket>({ label: 'Überfällig', match: (t, _a, x) => openTicket(t) && !!t.dueDate && t.dueDate < x.today }),
  due: def<Ticket>({ label: 'Mit Fälligkeit', match: (t) => !!t.dueDate }),
  contact: def<Ticket>({ label: 'Mit Kontakt', match: (t) => !!t.contactId }),
  attachment: def<Ticket>({ label: 'Mit Anhang', match: (t) => t.fileIds.length > 0 }),
};

const TASKS: Registry = {
  open: def<Task>({ label: 'Offene Aufgaben', match: (t) => t.status !== 'done' }),
  status: def<Task>({ label: (a) => `Status: ${TASK_STATUS_TEXT[a[0] as Task['status']] ?? a[0]}`, match: (t, a) => t.status === a[0] }),
  overdue: def<Task>({ label: 'Überfällige Aufgaben', match: (t, _a, x) => t.status !== 'done' && !!t.dueDate && t.dueDate < x.today }),
  due: def<Task>({ label: (a) => `Offen, fällig ${rangeText(a[0])}`, match: (t, a) => t.status !== 'done' && within(t.dueDate, a[0]) }),
  project: def<Task>({ label: 'Ausgewählte Projekte', match: (t, a) => a[0]!.split('|').includes(t.projectId ?? '') }),
};
const PROJECTS: Registry = {
  status: def<Project>({ label: (a) => `Status: ${PROJECT_STATUS_TEXT[a[0] as Project['status']] ?? a[0]}`, match: (p, a) => p.status === a[0] }),
  open: def<Project>({ label: 'Nicht abgeschlossen', match: (p) => p.status !== 'done' }),
  deadline: def<Project>({ label: 'Nicht abgeschlossen, mit Fälligkeit', match: (p) => p.status !== 'done' && !!p.dueDate }),
  overdue: def<Project>({ label: 'Überfällige Projekte', match: (p, _a, x) => p.status !== 'done' && !!p.dueDate && p.dueDate < x.today }),
};
/** abrechenbar und noch nicht auf einer Rechnung */
export const openBillable = (x: TimeEntry) => x.billable && !x.receiptId && !x.runningSince && !x.covered;
const TIME: Registry = {
  billable: def<TimeEntry>({ label: 'Verrechenbar', match: (x) => x.billable }),
  internal: def<TimeEntry>({ label: 'Nicht verrechenbar', match: (x) => !x.billable }),
  open: def<TimeEntry>({ label: 'Verrechenbar, noch nicht abgerechnet', match: openBillable }),
  date: def<TimeEntry>({ label: (a) => `Datum ${rangeText(a[0])}`, match: (x, a) => within(x.date, a[0]) }),
  user: def<TimeEntry>({ label: (a, x) => a[0]!.split('|').map(x.userName).join(', '), match: (x, a) => a[0]!.split('|').includes(x.userId ?? '') }),
};

const AREA_TEXT: Record<string, string> = { sales: 'Einnahmen', purchase: 'Ausgaben', both: 'Einnahmen und Ausgaben' };
const areas = (a: string | undefined): ('sales' | 'purchase')[] => (a === 'both' ? ['sales', 'purchase'] : [a as 'sales' | 'purchase']);
const AGE = ['nicht fällig', '1 bis 30 Tage fällig', '31 bis 60 Tage fällig', 'über 60 Tage fällig'];
const supplierOpen = (r: Receipt) => r.type === 'invoice' && r.area === 'purchase' && r.status !== 'cancelled' && !isUnconfirmedIntake(r) && r.paymentStatus !== 'paid';
const FLOW_TEXT: Record<string, string> = { in: 'Erwartete Eingänge', out: 'Erwartete Ausgänge', both: 'Erwartete Ein- und Ausgänge' };
const RECEIPTS: Registry = {
  open: def<Receipt>({ label: 'Offene Rechnungen', match: (r) => openInvoices([r]).length > 0 }),
  overdue: def<Receipt>({ label: 'Überfällige Rechnungen', match: (r, _a, x) => openInvoices([r]).length > 0 && isReceiptOverdue(r, x.today) }),
  later: def<Receipt>({ label: (a) => `Fällig nach dem ${dmy(a[0]!)} oder ohne Fälligkeit`, match: (r, a) => !r.dueDate || r.dueDate.slice(0, 10) > a[0]! }),
  type: def<Receipt>({ label: (a) => RECEIPT_TYPE_TEXT[a[0] as Receipt['type']] ?? a[0]!, match: (r, a) => r.type === a[0] }),
  unpaid: def<Receipt>({ label: 'Offene Kunden- und Lieferantenrechnungen', match: (r) => openInvoices([r]).length > 0 || supplierOpen(r) }),
  payable: def<Receipt>({ label: 'Fällige Rechnungen', match: (r, _a, x) => dueInvoices([r], x.today).length > 0 }),
  due: def<Receipt>({ label: (a) => `Fällig ${rangeText(a[0])}`, match: (r, a) => within(r.dueDate, a[0]) }),
  supplier: def<Receipt>({ label: 'Offene Lieferantenrechnungen', match: supplierOpen }),
  quotes: def<Receipt>({ label: 'Offene Offerten', match: (r, _a, x) => openQuotes([r], x.today).open.length > 0 }),
  'quotes-sent': def<Receipt>({ label: 'Versendete, gültige Offerten', match: (r, _a, x) => r.type === 'quote' && r.area !== 'purchase' && r.status === 'sent' && (!r.validUntil || r.validUntil >= x.today) }),
  // Hinweise im Business-Dashboard: überfällig, Offerte läuft bald ab, heute bezahlt
  hints: def<Receipt>({
    label: 'Überfällig, bald ablaufend oder heute bezahlt',
    match: (r, _a, x) => (openInvoices([r]).length > 0 && isReceiptOverdue(r, x.today)) || openQuotes([r], x.today).soon.length > 0 || (r.type === 'invoice' && r.area === 'sales' && r.paymentStatus === 'paid' && r.paidOn?.slice(0, 10) === x.today),
  }),
  // booked:<sales|purchase|both>:<Währung>:<Zeitraum[|Zeitraum]>
  booked: def<Receipt>({
    label: (a) => `${AREA_TEXT[a[0]!] ?? ''} ${(a[2] ?? '').split('|').map(rangeText).join(' und ')}, ${a[1]}`,
    match: (r, a) => areas(a[0]).some((area) => bookings([r], area, a[1]!).some((b) => a[2]!.split('|').some((range) => within(b.date, range)))),
  }),
  // fakturiert inklusive aller Währungen (Tabelle «Fakturiert und eingegangen»)
  invoiced: def<Receipt>({ label: (a) => `Fakturiert ${rangeText(a[0])}`, match: (r, a) => r.area === 'sales' && r.status !== 'cancelled' && (r.type === 'invoice' || r.type === 'credit_note') && within(r.receiptDate, a[0]) }),
  dated: def<Receipt>({ label: (a) => `Belegdatum ${rangeText(a[0])}`, match: (r, a) => within(r.receiptDate, a[0]) }),
  age: def<Receipt>({ label: (a) => `Offene Rechnungen ${AGE[Number(a[0])] ?? ''}, ${a[1]}`, match: (r, a, x) => invoicesByAge([r], x.today, a[1]!)[Number(a[0]) as 0]! > 0 }),
  currency: def<Receipt>({ label: (a) => a[0]!, match: (r, a) => r.currency === a[0] }),
  // expected:<in|out|both>:<0 = überfällig, 1–4 = Monat, all>:<Währung>
  expected: def<Receipt>({
    label: (a, x) => {
      const at = Number(a[1]);
      const month = a[1] === 'all' || !at ? '' : expectedFlows([], [], x.today, a[2]!).months[at - 1]!;
      return `${FLOW_TEXT[a[0]!] ?? ''}${a[1] === '0' ? ', überfällig' : month ? `, fällig ${month.slice(5)}.${month.slice(0, 4)}` : ''}, ${a[2]}`;
    },
    match: (r, a, x) => {
      const f = expectedFlows([r], [], x.today, a[2]!);
      const row = a[0] === 'in' ? f.incoming : a[0] === 'out' ? f.outgoing : f.incoming.map((v, i) => v + f.outgoing[i]!);
      return a[1] === 'all' ? row.some((v) => v > 0) : row[Number(a[1])]! > 0;
    },
  }),
  contact: def<Receipt>(byContact),
  contacts: def<Receipt>(contactIds),
  'known-contact': def<Receipt, Set<string>>(knownContact),
};
const TRANSACTIONS: Registry = {
  // Regel 133: Zahlungen, zu denen ein Beleg oder dessen PDF fehlt
  'missing-receipt': def<PaymentTransaction, PaymentProofContext>({ label: 'Ohne Beleg', load: loadPaymentProof, match: (t, _a, x) => lacksProof(t, x.data) }),
  unassigned: def<PaymentTransaction>({ label: 'Nicht zugeordnet', match: (t) => ['open', 'partial'].includes(transactionState(t)) }),
  incoming: def<PaymentTransaction>({ label: (a) => `Eingänge ${rangeText(a[0])}`, match: (t, a) => t.amount > 0 && !t.reversalOfId && within(t.bookingDate, a[0]) }),
  outgoing: def<PaymentTransaction>({ label: (a) => `Ausgänge ${rangeText(a[0])}`, match: (t, a) => t.amount < 0 && !t.reversalOfId && within(t.bookingDate, a[0]) }),
  booked: def<PaymentTransaction>({ label: (a) => `Buchungen ${rangeText(a[0])}`, match: (t, a) => !t.reversalOfId && within(t.bookingDate, a[0]) }),
  positive: def<PaymentTransaction>({ label: (a) => `Geldeingänge ${rangeText(a[0])}`, match: (t, a) => t.amount > 0 && within(t.bookingDate, a[0]) }),
  currency: def<PaymentTransaction>({ label: (a) => a[0]!, match: (t, a) => t.currency === a[0] }),
  account: def<PaymentTransaction>({ label: 'Ausgewählte Bankkonten', match: (t, a) => a[0]!.split('|').includes(t.bankAccountId ?? '') }),
};
const AGREEMENTS: Registry = {
  active: def<Agreement>({ label: 'Aktive Verträge', match: (a0, _a, x) => a0.startDate <= x.today && (!a0.endDate || a0.endDate >= x.today) }),
  ending: def<Agreement>({ label: (a) => `Endet ${rangeText(a[0])}`, match: (a0, a) => within(a0.endDate, a[0]) }),
  interval: def<Agreement>({ label: (a) => (a[0] === 'year' ? 'Jährlich' : 'Monatlich'), match: (a0, a) => (a0.interval === 'year') === (a[0] === 'year') }),
  contacts: def<Agreement>(contactIds),
};

/** Verkaufspreis der Standardvariante */
export const articlePrice = (a: Article) => (a.variants.find((v) => v.isDefault) ?? a.variants[0])?.salesPrice ?? null;
const ARTICLES: Registry = {
  categorized: def<Article>({ label: 'Mit Kategorie', match: (a) => a.categoryIds.length > 0 }),
  priced: def<Article>({ label: 'Mit Verkaufspreis', match: (a) => articlePrice(a) != null }),
  kind: def<Article>({ label: (a) => (a[0] === 'service' ? 'Dienstleistungen' : 'Produkte'), match: (r, a) => (r.kind === 'service') === (a[0] === 'service') }),
  // «Meistverkaufte Artikel»: alle mit verkaufter Menge, nicht nur die sechs in der Kachel
  sold: def<Article, Set<string>>({
    label: (a) => `Verkaufte Artikel ${rangeText(a[0])}`.trim(),
    load: async (api, a) => new Set(articleSales((await listAll(api.receipts, {})).filter((r) => (!a[0] || within(r.receiptDate, a[0])) && (!a[1] || r.currency === a[1])), Infinity).top.map((t) => t.articleId)),
    match: (a, _a, x) => x.data.has(a.id),
  }),
};

/** Kategorie «Kunde» wie auf dem Dashboard Kontakte */
export const isCustomer = (c: Contact, lookups: LookupValue[]) => c.categoryIds.some((id) => lookups.find((l) => l.id === id)?.label.toLocaleLowerCase('de-CH') === 'kunde');
const CONTACTS: Registry = {
  customers: def<Contact>({ label: 'Kategorie Kunde', match: (c, _a, x) => isCustomer(c, x.lookups) }),
  birthdays: def<Contact>({ label: 'Mit Geburtstag', match: (c, _a, x) => contactEvents([c], x.today).some((e) => e.type === 'Geburtstag') }),
  events: def<Contact>({ label: 'Mit Geburtstag oder Jahrestag', match: (c, _a, x) => contactEvents([c], x.today).length > 0 }),
  since: def<Contact>({ label: (a) => `Kunde seit ${rangeText(a[0])}`, match: (c, a) => within(c.customerSince, a[0]) }),
  created: def<Contact>({ label: (a) => `Erfasst ${rangeText(a[0])}`, match: (c, a) => within(localDay(c.createdAt), a[0]) }),
  kind: def<Contact>({ label: (a) => (a[0] === 'person' ? 'Personen' : 'Organisationen'), match: (c, a) => (c.kind === 'person') === (a[0] === 'person') }),
  book: def<Contact>({ label: 'Ausgewählte Adressbücher', match: (c, a) => a[0]!.split('|').includes(c.addressBookId) }),
  'article-buyers': def<Contact, Set<string>>({ label: 'Mit Artikelumsatz', load: async (api) => new Set(articleSales(await listAll(api.receipts, {}), Infinity).customers.map((t) => t.contactId)), match: (c, _a, x) => x.data.has(c.id) }),
  buyers: def<Contact, Set<string>>({
    label: (a) => `Mit Umsatz ${rangeText(a[1])}`,
    load: async (api, a) => new Set((await listAll(api.receipts, {})).flatMap((r) => bookings([r], 'sales', a[0]!).flatMap((b) => (b.contactId && within(b.date, a[1]) ? [b.contactId] : [])))),
    match: (c, _a, x) => x.data.has(c.id),
  }),
};

const problem = (s: HealthStatus) => s === 'error' || s === 'warning';
/** «Benötigt Aufmerksamkeit» auf dem Start-Dashboard */
export const serverNeedsAttention = (s: Pick<Server, 'status' | 'ramUsagePercent' | 'diskUsagePercent'>) => problem(s.status) || (s.ramUsagePercent ?? 0) >= 90 || (s.diskUsagePercent ?? 0) >= 90;
const SERVERS: Registry = {
  managed: def<Server>({ label: 'Ohne externe Server', match: (s) => !s.external }),
  status: def<Server>({ label: healthLabel, match: (s, a) => a[0]!.split('|').includes(s.status) }),
  attention: def<Server>({ label: 'Benötigt Aufmerksamkeit', match: serverNeedsAttention }),
  ram: def<Server>({ label: 'Mit Messwert zum Arbeitsspeicher', match: (s) => s.ramUsagePercent != null }),
  disk: def<Server>({ label: 'Mit Messwert zur Festplatte', match: (s) => s.diskUsagePercent != null }),
  contact: def<Server>(byContact),
  contacts: def<Server>(contactIds),
  'known-contact': def<Server, Set<string>>(knownContact),
};
const INSTANCES: Registry = {
  status: def<Instance>({ label: healthLabel, match: (i, a) => a[0]!.split('|').includes(i.status) }),
  server: def<Instance>({ label: async (a, x) => `Server: ${(await x.api.servers.get(a[0]!).catch(() => null))?.name ?? 'Unbekannt'}`, match: (i, a) => i.serverId === a[0] }),
  vulnerable: def<Instance, Set<string>>({ label: 'Mit Sicherheitslücken', load: async (api) => new Set((await api.wordpress.overview()).vulnerableIds), match: (i, _a, x) => x.data.has(i.id) }),
  'wp-updates': def<Instance, Set<string>>({ label: 'Mit offenen WordPress-Updates', load: async (api) => new Set((await api.wordpress.overview()).updateIds), match: (i, _a, x) => x.data.has(i.id) }),
  contacts: def<Instance>(contactIds),
  'known-contact': def<Instance, Set<string>>(knownContact),
};

const FILES: Registry = {
  uploaded: def<FileRecord>({ label: (a) => `Hochgeladen ${rangeText(a[0])}`, match: (f, a) => within(localDay(f.uploadedAt), a[0]) }),
  // «Diese Woche hochgeladen» zählt die letzten sieben Tage auf die Minute genau
  week: def<FileRecord>({ label: 'In den letzten 7 Tagen hochgeladen', match: (f) => Date.now() - Date.parse(f.uploadedAt) < 7 * 86_400_000 }),
  unlinked: def<FileRecord>({ label: 'Ohne Zuordnung', match: (f) => !f.links.length }),
  kind: def<FileRecord>({ label: (a) => `Typ: ${decodeURIComponent(a[0]!)}`, match: (f, a) => fileKind(f.mimeType) === decodeURIComponent(a[0]!) }),
  area: def<FileRecord>({ label: 'Ausgewählte Bereiche', match: (f, a) => a[0]!.split('|').includes(f.area) }),
};
const INVENTORY: Registry = {
  status: def<InventoryItem>({ label: (a) => `Status: ${PART_STATUS_TEXT[a[0] as InventoryItem['partStatus']] ?? a[0]}`, match: (i, a) => i.partStatus === a[0] }),
  customer: def<InventoryItem>({ label: 'Bei Kunden', match: (i) => !!i.contactId }),
  staff: def<InventoryItem>({ label: 'Bei Mitarbeitenden', match: (i) => !!i.assignedToUserId }),
  category: def<InventoryItem>({ label: 'Ausgewählte Kategorien', match: (i, a) => a[0]!.split('|').includes(i.categoryId ?? '') }),
};
const MEETINGS: Registry = {
  state: def<Meeting>({ label: (a) => ({ planned: 'Geplante Meetings', running: 'Laufende Meetings', ended: 'Beendete Meetings' })[a[0]!] ?? a[0]!, match: (m, a) => m.state === a[0] }),
};

const DISPLAYS: Registry = {
  down: def<{ lastSeenAt: string | null; online: boolean }>({ label: 'Ausgefallen', match: (d) => !!d.lastSeenAt && !d.online }),
};

const FILTERS: Record<string, Registry> = {
  tickets: TICKETS,
  tasks: TASKS,
  projects: PROJECTS,
  time: TIME,
  receipts: RECEIPTS,
  transactions: TRANSACTIONS,
  agreements: AGREEMENTS,
  articles: ARTICLES,
  contacts: CONTACTS,
  servers: SERVERS,
  instances: INSTANCES,
  'files-all': FILES,
  inventory: INVENTORY,
  meetings: MEETINGS,
  displays: DISPLAYS,
};

/* ------------------------------------------------------------------------------- Adresse */
export interface TilePartFilter {
  key: string;
  args: string[];
  filter: TileFilter<never, never>;
}
/** `all` (alles) und `recent` (nach letzter Änderung) setzen nur Filter und Sortierung der Liste zurück */
export interface ActiveTile {
  raw: string;
  parts: TilePartFilter[];
  recent: boolean;
}
export function parseTile(listKey: string, raw: string | null): ActiveTile {
  const reg = { ...ANY, ...FILTERS[listKey] };
  const tokens = (raw ?? '').split(',').filter(Boolean).map((t) => t.split(':'));
  return {
    raw: raw ?? '',
    recent: tokens.some(([k]) => k === 'recent'),
    parts: tokens.flatMap(([key = '', ...args]) => (Object.hasOwn(reg, key) ? [{ key, args, filter: reg[key]! }] : [])),
  };
}
export const tileLabel = async (tile: ActiveTile, x: TileLabelContext) => (await Promise.all(tile.parts.map((p) => (typeof p.filter.label === 'string' ? p.filter.label : p.filter.label(p.args, x))))).join(' · ');

/** Prüfung für einen Datensatz; lädt vorher, was die Filter dafür brauchen */
export async function tileMatcher(tile: ActiveTile, api: CmxApi, x: TileContext): Promise<(r: unknown) => boolean> {
  const data = await Promise.all(tile.parts.map((p) => p.filter.load?.(api, p.args, x)));
  return (r) => tile.parts.every((p, i) => p.filter.match(r as never, p.args, { ...x, data: data[i] as never }));
}

const LISTS = {
  tickets: ['tickets', 'tickets'],
  tasks: ['tasks', 'projects'],
  projects: ['projects', 'projects'],
  time: ['time', 'projects'],
  calendar: ['calendar', 'projects'],
  receipts: ['receipts', 'business'],
  transactions: ['payments', 'business', { tab: 'transactions' }],
  agreements: ['agreements', 'business'],
  articles: ['articles', 'business'],
  budget: ['budget', 'business'],
  inventory: ['inventory', 'business'],
  contacts: ['contacts', 'start'],
  servers: ['servers', 'server'],
  instances: ['instances', 'server'],
  files: ['files', 'business'],
  meetings: ['meetings', 'meeting'],
} as const satisfies Record<string, readonly [string, string, Record<string, string>?]>;
export type TileList = keyof typeof LISTS;

/** Adresse einer Liste, auf Wunsch mit dem Filter einer Kachel */
export function tileHref(list: TileList, tile = '', module?: string): string {
  const [path, mod, extra] = LISTS[list] as readonly [string, string, Record<string, string>?];
  return href(path, module ?? mod, { ...extra, ...(tile ? { tile } : {}) });
}
/** Klick auf dieselbe Kachel nochmals: Die Adresse bleibt gleich, die Liste soll trotzdem wieder ins Bild */
export const TILE_AGAIN = 'cmx-tile-again';
const go = (target: string) => (window.location.hash === target ? void window.dispatchEvent(new Event(TILE_AGAIN)) : navigate(target));
export const openTile = (list: TileList, tile = '', module?: string) => () => go(tileHref(list, tile, module));
/** Kachel über der eigenen Liste: gleiche Seite, neuer Filter */
export const tileHere = (tile: string, set: Record<string, string> = {}) => () => {
  const r = parseHash(window.location.hash);
  const p = new URLSearchParams([...r.params].filter(([k]) => k !== 'tile' && k !== 'cat' && !k.startsWith('f.')));
  for (const [k, v] of Object.entries(set)) p.set(k, v);
  p.set('tile', tile);
  go(`#/${r.segments.map(encodeURIComponent).join('/')}?${p}`);
};
/** gleiche Adresse ohne den Filter der Kachel */
export function clearTile() {
  const r = parseHash(window.location.hash);
  const p = new URLSearchParams(r.params);
  p.delete('tile');
  navigate(`#/${r.segments.map(encodeURIComponent).join('/')}?${p}`, { replace: true });
}
