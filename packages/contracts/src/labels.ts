/**
 * Anzeigetexte fester Systemwerte. UI, Mock-Adapter und Backend (Filter/Sortierung/Suche) nutzen dieselben Texte.
 */
import type { HandoverKind, HealthStatus, InventoryPartStatus, PaymentStatus, ProjectStatus, ReceiptStatus, ReceiptType, SnippetScope, TaskStatus, TicketStatus, VariantStatus } from './domain';

export const PART_STATUS_TEXT: Record<InventoryPartStatus, string> = {
  stock: 'Lager',
  lent: 'Verliehen',
  sold: 'Verkauft',
  repair: 'In Reparatur',
  defective: 'Defekt',
  lost: 'Verloren',
  stolen: 'Gestohlen',
  wiped: 'Daten gelöscht',
  disposed: 'Entsorgt',
};
/** Status eines Sets aus seinen Geräten: alle gleich → dieser Status, ohne Gerät „Leer“, sonst „Gemischt“ */
export const SET_STATE_TEXT: Record<InventoryPartStatus | 'empty' | 'mixed', string> = { ...PART_STATUS_TEXT, empty: 'Leer', mixed: 'Gemischt' };
export const VARIANT_STATUS_TEXT: Record<VariantStatus, string> = { available: 'Lieferbar', limited: 'Begrenzt lieferbar', unavailable: 'Nicht lieferbar', discontinued: 'Ausgelaufen' };
export const HANDOVER_KIND_TEXT: Record<HandoverKind, string> = { issue: 'Ausgabe', sale: 'Verkauf', return: 'Rückgabe' };
export const HEALTH_TEXT: Record<HealthStatus, string> = { active: 'Aktiv', warning: 'Warnung', error: 'Fehler', unknown: 'Unbekannt' };
export const PROJECT_STATUS_TEXT: Record<ProjectStatus, string> = { planned: 'Geplant', in_progress: 'In Arbeit', done: 'Abgeschlossen', on_hold: 'Pausiert' };
export const TASK_STATUS_TEXT: Record<TaskStatus, string> = { open: 'Offen', in_progress: 'In Arbeit', done: 'Abgeschlossen' };
export const TICKET_STATUS_TEXT: Record<TicketStatus, string> = { open: 'Offen', in_progress: 'In Bearbeitung', waiting: 'Wartet', closed: 'Abgeschlossen' };
export const SNIPPET_SCOPE_TEXT: Record<SnippetScope, string> = { general: 'Allgemein', server: 'Server', instance: 'Instanz' };
export const RECEIPT_ORIGIN_TEXT = { created: 'Eigenbeleg', received: 'Fremdbeleg' } as const;
export const RECEIPT_STATUS_TEXT: Record<ReceiptStatus, string> = { draft: 'Entwurf', review: 'In Prüfung', sent: 'Versendet', accepted: 'Angenommen', cancelled: 'Storniert' };
export const RECEIPT_TYPE_TEXT: Record<ReceiptType, string> = { quote: 'Offerte', order_confirmation: 'Auftragsbestätigung', delivery_note: 'Lieferschein', invoice: 'Rechnung', credit_note: 'Gutschrift', receipt: 'Quittung' };
export const PAYMENT_STATUS_TEXT: Record<PaymentStatus, string> = { not_recorded: 'Nicht erfasst', open: 'Offen', partial: 'Teilweise bezahlt', paid: 'Bezahlt', overdue: 'Überfällig' };

export const ENTITY_LABEL: Record<string, string> = {
  contact: 'Kontakt',
  article: 'Artikel',
  receipt: 'Beleg',
  project: 'Projekt',
  task: 'Aufgabe',
  ticket: 'Ticket',
  file: 'Datei',
  server: 'Server',
  instance: 'Instanz',
  inventory: 'Inventar',
  device: 'Set',
  handover: 'Übergabe',
  snippet: 'Snippet',
  sshkey: 'SSH-Key',
  bankaccount: 'Bankkonto',
  transaction: 'Buchung',
  credential: 'Zugangsdaten',
  appointment: 'Termin',
  timeEntry: 'Zeiteintrag',
  workItem: 'Erfasster Artikel',
};

/** Footer-Dienste (Entscheidung O8, 27.11.2026 bestätigt; Terminal/Termix ergänzt 02.12.2026). */
/**
 * Footer-Symbole: Dienste dieser Installation (deploy/services). Der Server meldet nur eingerichtete Dienste
 * (CMX_*_HOST) mit Adresse und Erreichbarkeit; Reihenfolge = Reihenfolge im Footer.
 */
export const INTEGRATION_SERVICES = [
  { key: 'uptime', label: 'Verfügbarkeit', integration: 'Uptime Kuma' },
  { key: 'servers', label: 'Serverüberwachung', integration: 'Beszel' },
  { key: 'patch', label: 'Updates', integration: 'PatchMon' },
  { key: 'security', label: 'Sicherheit', integration: 'Wazuh' },
  { key: 'devices', label: 'Geräte', integration: 'FleetDM' },
  { key: 'terminal', label: 'Terminal', integration: 'Termix' },
  { key: 'meet', label: 'Videokonferenz', integration: 'MiroTalk' },
  { key: 'video', label: 'Videoüberwachung', integration: 'Frigate' },
  { key: 'mail', label: 'Mailserver-Verwaltung', integration: 'Stalwart' },
  { key: 'webmail', label: 'Webmail', integration: 'Bulwark' },
  // Newsletter (16.12.2026): Symbol neben der Stalwart-Verwaltung
  { key: 'newsletter', label: 'Newsletter', integration: 'Listmonk' },
  // Besucherstatistik der Websites (Regel 153)
  { key: 'visitors', label: 'Besucherstatistik', integration: 'Umami' },
] as const;
export type IntegrationServiceKey = (typeof INTEGRATION_SERVICES)[number]['key'];

/**
 * Gruppe je Tool (21.12.2026, Reiny, Regel 97): Pocket-ID-Gruppe, deren Mitglieder das Tool sehen und öffnen dürfen, auch
 * ohne Administration. Webmail hat keine Gruppe (eigenes Postfach für alle, öffnet über „Mail“ im Menü). Die Namen sind fest;
 * deploy/cmx.sh tool-groups legt sie mit diesen Anzeigenamen an (deploy/tool-groups.txt, gleich halten – Test prüft das).
 */
export const TOOL_GROUPS: Partial<Record<IntegrationServiceKey, string>> = {
  uptime: 'cmx_tool_uptime',
  servers: 'cmx_tool_servers',
  patch: 'cmx_tool_patch',
  security: 'cmx_tool_security',
  devices: 'cmx_tool_devices',
  terminal: 'cmx_tool_terminal',
  meet: 'cmx_tool_meet',
  video: 'cmx_tool_video',
  mail: 'cmx_tool_mail',
  newsletter: 'cmx_tool_newsletter',
  visitors: 'cmx_tool_visitors',
};

export const PRIORITY_TEXT: Record<import('./domain').Priority, string> = { low: 'Niedrig', normal: 'Normal', high: 'Hoch', urgent: 'Dringend' };

/** Altversion „Status je Bereich“: Grundbedeutungen der konfigurierbaren Status je Tabelle. */
export const STATUS_CATEGORY_TEXT = {
  'project.status': PROJECT_STATUS_TEXT,
  'project.taskStatus': TASK_STATUS_TEXT,
  'project.ticketStatus': TICKET_STATUS_TEXT,
} as const;
export type StatusLookupType = keyof typeof STATUS_CATEGORY_TEXT;
export const isStatusLookup = (t: string): t is StatusLookupType => t in STATUS_CATEGORY_TEXT;

/** Artikel (16.12.2026): Kategorien gehören zu einer Art (Produkt oder Dienstleistung); ohne Zuordnung gelten sie für beide. */
export const LOOKUP_KIND_TEXT = {
  'article.category': { product: 'Produkt', service: 'Dienstleistung' },
} as const;
export type KindLookupType = keyof typeof LOOKUP_KIND_TEXT;
export const isKindLookup = (t: string): t is KindLookupType => t in LOOKUP_KIND_TEXT;

/** Artikel-Abrechnung (16.12.2026) ersetzt die Typen: einmalig, Abo (Monat/Jahr) oder nach Aufwand (Stunde). */
export const ARTICLE_BILLING_TEXT: Record<import('./domain').ArticleBilling, string> = { once: 'Einmalig', subscription: 'Abo', effort: 'Nach Aufwand' };
export const ARTICLE_BILLING_UNIT_TEXT: Record<import('./domain').ArticleBillingUnit, string> = { month: 'Monat', year: 'Jahr', hour: 'Stunde' };
/** zulässige Einheiten je Abrechnung; die erste ist der Standard */
/** Abrechnung vereinheitlichen: unbekannt → einmalig, Einheit passend zur Abrechnung (Server und Mock gleich). */
export function normalizeArticleBilling<T extends { billing?: unknown; billingUnit?: unknown }>(a: T): { billing: import('./domain').ArticleBilling; billingUnit: import('./domain').ArticleBillingUnit | null } {
  const billing = a.billing === 'subscription' || a.billing === 'effort' ? a.billing : 'once';
  const units = ARTICLE_BILLING_UNITS[billing];
  const billingUnit = units.length ? (units.includes(a.billingUnit as never) ? (a.billingUnit as import('./domain').ArticleBillingUnit) : units[0]!) : null;
  return { billing, billingUnit };
}
export const ARTICLE_BILLING_UNITS: Record<import('./domain').ArticleBilling, readonly import('./domain').ArticleBillingUnit[]> = { once: [], subscription: ['month', 'year'], effort: ['hour'] };

/**
 * Konfigurierten Status und Grundbedeutung zusammenführen (gleich in Backend und Mock):
 * - gewählter Status (statusId) bestimmt die Grundbedeutung,
 * - ändert ein Client nur die Grundbedeutung (ältere Clients, Kanban nach Bedeutung), gilt der erste Status dieser Bedeutung.
 */
export function resolveStatus<S extends string>(
  values: { id: string; type: string; category?: string; active: boolean; sortOrder: number }[],
  type: StatusLookupType,
  input: { status: S; statusId?: string | null },
  existing: { status: S; statusId?: string | null } | null,
): { status: S; statusId: string | null } {
  const own = values.filter((v) => v.type === type);
  const chosen = input.statusId ? own.find((v) => v.id === input.statusId) : undefined;
  const onlyCategoryChanged = !!existing && input.status !== existing.status && (input.statusId ?? null) === (existing.statusId ?? null);
  const kept = !input.statusId && existing?.statusId ? own.find((v) => v.id === existing.statusId) : undefined;
  if (kept && kept.category === input.status) return { status: input.status, statusId: kept.id };
  if (chosen?.category && !onlyCategoryChanged) return { status: chosen.category as S, statusId: chosen.id };
  const fallback = own.filter((v) => v.category === input.status).sort((a, b) => Number(b.active) - Number(a.active) || a.sortOrder - b.sortOrder)[0];
  return { status: input.status, statusId: fallback?.id ?? null };
}

/** Altversion CMX Projects: Stufen der Freigaben je Eintrag */
export const GRANT_LEVEL_TEXT = { read: 'Lesen', comment: 'Kommentieren', edit: 'Bearbeiten', manage: 'Verwalten' } as const;
