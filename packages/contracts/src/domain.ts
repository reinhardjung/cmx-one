import type { PackageKey } from './packages';
import type { ReceiptIntake } from './receipt-intake';
import type { NotifyEvent, NotifyRule, VipMail } from './mail-dashboard';
import type { Id, IsoDate, IsoDateTime, RecordMeta } from './common';
import { joinLight, lightEmpty } from './light-text';

/** Felder, die nachträglich ergänzt wurden (Original 1.17.39, Migrationen 0065/0066): beim Speichern optional, damit ältere Aufrufer und Sicherungen gültig bleiben; gelesen immer vorhanden. */
export type OptionalKeys<T, K extends keyof T> = Omit<T, K> & Partial<Pick<T, K>>;

/* =========================================================================================
 * Nachschlagewerte (R13)
 * ======================================================================================= */

/**
 * Verwaltbare Nachschlagetypen. Nur diese Typen dürfen über die Creatable-Select-Komponente
 * erweitert werden. Feste System-, Workflow- und Sicherheitswerte (z. B. Belegstatus, Rollen)
 * sind bewusst NICHT enthalten.
 */
export const LOOKUP_TYPES = {
  'contact.category': 'Kontaktkategorien',
  'contact.level': 'Kontaktstufen',
  'contact.legalForm': 'Gesellschaftsformen',
  'contact.salutation': 'Anreden',
  'contact.relationType': 'Beziehungsarten',
  'contact.noteSubject': 'Notiz-Betreffe',
  'contact.channelPurpose': 'Kommunikationsarten',
  'contact.messenger': 'Messenger-Dienste',
  'contact.social': 'Soziale Netzwerke',
  'article.category': 'Artikelkategorien',
  'article.type': 'Artikeltypen',
  'article.brand': 'Marken',
  'article.unit': 'Einheiten',
  'article.size': 'Artikelgrössen',
  'article.color': 'Artikelfarben',
  /** Online-Shop (20.12.2026): Versandart je Artikel, z. B. Post, DPD */
  'article.shipping': 'Versandarten',
  'receipt.vatRate': 'MWST-Sätze',
  'receipt.paymentTerms': 'Zahlungsbedingungen',
  'receipt.paymentMethod': 'Zahlungsarten',
  'receipt.paymentReason': 'Zahlungsgründe',
  /** Vorlagen für Belegpositionen (27.12.2026): Bezeichnung = Titel, Beschreibung = zusätzliche Notiz; der Beleg übernimmt eine Kopie */
  'receipt.section': 'Abschnitte',
  'receipt.text': 'Texte',
  'inventory.category': 'Inventarkategorien',
  'inventory.subcategory': 'Inventar-Unterkategorien',
  'inventory.manufacturer': 'Hersteller',
  'inventory.condition': 'Zustände',
  'inventory.os': 'Betriebssysteme',
  'inventory.location': 'Standorte',
  'inventory.tag': 'Inventar-Tags',
  'file.tag': 'Datei-Tags',
  /** 6.4 DMS wie Altversion CMX Files (Metadaten „Dokumenttyp“) */
  'file.documentType': 'Dokumenttypen',
  'project.group': 'Projektgruppen',
  /** Altversion „Status je Bereich“: konfigurierbar, jeder Status hat eine feste Grundbedeutung (category). */
  'project.status': 'Projektstatus',
  'project.taskStatus': 'Aufgabenstatus',
  'project.ticketStatus': 'Ticketstatus',
  /** Tickets (15.12.2026): Gruppen – Vorgaben System (automatisch erstellte Tickets), Mitarbeiter, Support */
  'ticket.group': 'Ticketgruppen',
  /** SLAs (20.12.2026): Stufen mit Reaktions- und Lösungszeit je Priorität; gewählt am Abo-Artikel */
  'ticket.slaLevel': 'Service-Level',
  /** Wissen (20.12.2026): Kategorien der Textbausteine und Anleitungen */
  'ticket.knowledgeCategory': 'Wissenskategorien',
  /** Instanztyp (z. B. WordPress, Astro) – Instanz speichert die Bezeichnung (Websites setzen „Astro“) */
  /** Server: Provider und Betriebssystem (15.12.2026) – der Server speichert die Bezeichnung */
  'server.provider': 'Provider',
  'server.os': 'Betriebssysteme (Server)',
  'instance.type': 'Instanztypen',
  /** Stundensätze für die Zeiterfassung (15.12.2026): Bezeichnung = Betrag (Zahl), Beschreibung = wofür er gilt */
  'time.hourlyRate': 'Stundensätze',
} as const;
export type LookupType = keyof typeof LOOKUP_TYPES;

export interface LookupValue {
  id: Id;
  type: LookupType;
  label: string;
  /** Normalisierte Form für Duplikatprüfung (trim, Kleinschreibung, Mehrfachleerzeichen). */
  normalized: string;
  sortOrder: number;
  active: boolean;
  /** Altversion: Beschreibung – nur für Kontaktstufen (Bedeutung der Stufe), sonst leer. */
  description?: string;
  /** Altversion Inventar: Unterkategorie gehört zu einer Kategorie (nur inventory.subcategory). */
  parentId?: Id | null;
  /** Nur Status-Tabellen: Grundbedeutung (z. B. open, waiting, done) – steuert Fortschritt, Wartezeit, Abschluss. */
  category?: string;
}

/** Nachschlagetypen, deren Werte eine Beschreibung tragen dürfen. */
export const LOOKUP_DESCRIBED: readonly LookupType[] = ['contact.level', 'time.hourlyRate', 'receipt.section', 'receipt.text'];
/** Stundensatz als Bezeichnung: nur eine Zahl (z. B. 150 oder 162.50), damit damit gerechnet werden kann */
export const HOURLY_RATE_RE = /^\d{1,6}(\.\d{1,2})?$/;

export const normalizeLookupLabel = (label: string): string =>
  label.normalize('NFC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('de-CH');

/* =========================================================================================
 * Kontakte (R04, R05, R16, R19)
 * ======================================================================================= */

export type ContactKind = 'person' | 'organization';
/** R19: Kontaktstatus „Aktiv“ statt „Start“. */
/** Kontaktstatus wie CMX One (Altversion): Pause, Stop und Kontakt-Verbot zusätzlich zu Aktiv/Inaktiv. */
export type ContactStatus = 'active' | 'inactive' | 'pause' | 'stop' | 'blocked';
export const CONTACT_STATUS: Record<ContactStatus, { label: string; hint: string }> = {
  active: { label: 'Aktiv', hint: 'Für neue Geschäftsvorgänge' },
  inactive: { label: 'Inaktiv', hint: 'Keine neuen Geschäftsvorgänge' },
  pause: { label: 'Pause', hint: 'Vorübergehend ruhend' },
  stop: { label: 'Stop', hint: 'Kontakt-Stop: nicht mehr kontaktieren' },
  blocked: { label: 'Kontakt-Verbot', hint: 'Jede Kontaktaufnahme untersagt' },
};

export type ChannelType = 'email' | 'phone' | 'mobile' | 'fax' | 'website' | 'messenger' | 'social' | 'other';

export interface CommunicationChannel {
  id: Id;
  type: ChannelType;
  value: string;
  isDefault: boolean;
  /**
   * Art (E-Mail, Telefon, Web: Geschäftlich/Privat/Sonstige) bzw. Dienst (Messenger: WhatsApp …, soziale Netzwerke:
   * LinkedIn …). Werte aus den Nachschlagetabellen, als Bezeichnung gespeichert wie in der Altversion.
   */
  label?: string;
  /** Kundenportal (Regel 152): diese E-Mail-Adresse darf sich anmelden und sieht die Rechnungen des Kontakts */
  portal?: boolean;
}

/** Nachschlagetabelle für die Art bzw. den Dienst eines Kanals. */
export const channelLabelLookup = (type: ChannelType): LookupType | null =>
  type === 'messenger' ? 'contact.messenger' : type === 'social' ? 'contact.social' : type === 'other' ? null : 'contact.channelPurpose';

/** Ansprechpartner / Kommunikationsblock („Kommunikation“ im Kontakteditor). */
export interface ContactPerson {
  id: Id;
  isDefault: boolean;
  salutationId: Id | null;
  firstName: string;
  lastName: string;
  jobTitle: string;
  department: string;
  role: string;
  /** „Ansprache“, z. B. „Liebe Ada“. */
  greeting: string;
  birthday: IsoDate | null;
  /** „Kurzinfo“, wie bei der Adresse */
  label: string;
  channels: CommunicationChannel[];
}

/**
 * Alle Kanäle eines Kontakts in Vorrangreihenfolge: allgemeine Kontaktdaten der Organisation (G11), danach die der
 * Ansprechpartner (Standard zuerst), jeweils Standardkanal zuerst.
 */
export function contactChannels(c: { channels?: CommunicationChannel[]; persons?: ContactPerson[] }): CommunicationChannel[] {
  const byDefault = <T extends { isDefault: boolean }>(xs: T[]) => [...xs].sort((a, b) => Number(b.isDefault) - Number(a.isDefault));
  return [...byDefault(c.channels ?? []), ...byDefault(c.persons ?? []).flatMap((p) => byDefault(p.channels))];
}

/** Art „Rechnung“ (28.12.2026, Regel 151): beim Kunden geht der Beleg dorthin, bei der eigenen Firma steht der Kanal im Briefkopf */
export const BILLING_CHANNEL = 'Rechnung';
const isBillingChannel = (c: CommunicationChannel) => c.label?.trim().toLowerCase() === BILLING_CHANNEL.toLowerCase();
/** Kanäle für Belege: die der Art „Rechnung“ zuerst, danach die übliche Reihenfolge */
export function billingChannels(c: { channels?: CommunicationChannel[]; persons?: ContactPerson[] }): CommunicationChannel[] {
  const all = contactChannels(c);
  return [...all.filter(isBillingChannel), ...all.filter((x) => !isBillingChannel(x))];
}
/** E-Mail-Adressen eines Kontakts für Belege, ohne Doppelte; die erste ist der vorgewählte Empfänger */
export const receiptEmails = (c: { channels?: CommunicationChannel[]; persons?: ContactPerson[] } | null | undefined): string[] =>
  [...new Set((c ? billingChannels(c) : []).filter((x) => x.type === 'email').map((x) => x.value.trim()).filter(Boolean))];

export type AddressKind = 'business' | 'billing' | 'delivery' | 'private' | 'other';

export interface Address {
  id: Id;
  /** bestimmt allein, wofür die Adresse gilt (Regel 141): `pickBillingAddress`, `pickMainAddress` */
  kind: AddressKind;
  /** „Auch Lieferadresse“: höchstens eine je Kontakt und nur ohne Adresse der Art „Lieferung“ (`normalizeDeliveryFlag`) */
  isDelivery: boolean;
  street: string;
  houseNumber: string;
  addition: string;
  poBox: string;
  postalCode: string;
  city: string;
  /** ISO-3166-1 alpha-2, z. B. CH, DE, EE (R19). */
  countryCode: string;
  region: string;
  /** „Kurzinfo“ */
  label: string;
  /** 1.4 Kartenpunkt (WGS84) aus der Adresssuche; wird bei Änderung von Strasse/Nummer/PLZ/Ort/Land verworfen */
  latitude: number | null;
  longitude: number | null;
}

export interface ContactRelation {
  id: Id;
  relatedContactId: Id;
  relationTypeId: Id | null;
  note: string;
}

export interface Activity {
  id: Id;
  service: string;
  product: string;
  durationHours: number | null;
  info: string;
  date: IsoDate;
  time: string; // HH:mm
  billable: boolean;
  billed: boolean;
  /** Herkunft, z. B. 'videoconference' für kontaktgestartete Videokonferenzen (R16). */
  source: 'manual' | 'videoconference' | 'sms';
  /** Altversion „Zugeordneter Artikel“ (Dienstleistung/Produkt aus dem Artikelstamm). */
  articleId: Id | null;
}

export interface Note {
  id: Id;
  subjectId: Id | null;
  date: IsoDate;
  time: string;
  text: string;
  /** nur lesend: Verfasser und Zeitpunkt der Erfassung; leer bei Notizen vom System und aus der Zeit davor */
  authorUserId?: Id | null;
  createdAt?: IsoDateTime | null;
}

export interface CustomFieldValue {
  fieldId: Id;
  value: string;
  /** Geschützter Wert ohne Leseberechtigung: Inhalt ausgeblendet, beim Speichern unverändert übernommen. */
  redacted?: boolean;
}

export interface Contact extends RecordMeta {
  kind: ContactKind;
  displayName: string;
  /** Personen: Vor- und Nachname (Listenanzeige R04). */
  firstName: string;
  lastName: string;
  /** Organisationen: korrekter Firmenname (R05). */
  companyName: string;
  legalFormId: Id | null;
  website: string;
  foundedOn: IsoDate | null;
  customerSince: IsoDate | null;
  customerNumber: string;
  hrId: string;
  status: ContactStatus;
  /** R05: Personenkennzeichen. Höchstens eine Person je Benutzer. */
  isMe: boolean;
  /** R05: Organisationskennzeichen „Unsere Firma / Belegaussteller“. */
  isOwnCompany: boolean;
  /** R05: MWST-Nummer, im Editor rechts neben dem Organisationskennzeichen. */
  vatNumber: string;
  logoFileId: Id | null;
  /** Kontaktbild (Avatar in Editor und Kartenansicht), unabhängig vom Briefkopf-Logo. */
  photoFileId: Id | null;
  /** Organisation einer Person (Listenspalte „Organisation“). */
  organizationId: Id | null;
  /** G11: allgemeine Kontaktdaten der Organisation (Haupttelefon, allgemeine E-Mail …); bei Personen leer. */
  channels: CommunicationChannel[];
  persons: ContactPerson[];
  addresses: Address[];
  relations: ContactRelation[];
  categoryIds: Id[];
  levelId: Id | null;
  projectIds: Id[];
  activities: Activity[];
  notes: Note[];
  fileIds: Id[];
  customFields: CustomFieldValue[];
  responsibleUserId: Id | null;
  /** 1.12 Adressbuch (Global/Team/Privat); bestimmt, wer den Kontakt sieht. */
  addressBookId: Id;
  /** 1.12 Abgleichstatus mit Stalwart (nur lesend; null = Adressbuch ohne Abgleich) */
  sync?: import('./address-books').ContactSyncInfo | null;
}

export type ContactInput = Omit<Contact, keyof RecordMeta>;

/** Gruppe möglicher Dubletten (Altversion: „Duplikate“). */
export interface ContactDuplicateGroup {
  reason: 'email' | 'name' | 'phone';
  /** Gemeinsamer Wert (E-Mail, Name oder Telefonnummer) */
  value: string;
  contacts: { id: Id; name: string }[];
}

/* =========================================================================================
 * Artikel (R06)
 * ======================================================================================= */

export type ArticleKind = 'product' | 'service';
export type ArticleBilling = 'once' | 'subscription' | 'effort';
export type ArticleBillingUnit = 'month' | 'year' | 'hour';
export type VariantStatus = 'available' | 'limited' | 'unavailable' | 'discontinued';

export interface ArticleVariant {
  id: Id;
  isDefault: boolean;
  name: string;
  number: string;
  quantity: number | null;
  size: string;
  color: string;
  unitId: Id | null;
  purchasePrice: number | null; // EK
  effort: number | null; // Aufwand
  salesPrice: number | null; // VK
  costPrice: number | null; // SK
  status: VariantStatus;
  receiptDescription: string;
  onlineShop: boolean;
  /** Stückliste dieser Variante (Regel 147); EK, Aufwand und bei `calculated` auch der VK folgen aus den Komponenten */
  parts?: ArticlePart[];
  partsPrice?: PartsPrice;
  /** wer diese Variante anbietet (Regel 190), leer = wie im Artikel */
  bookingUsers?: { id: Id; userId: Id | null }[];
}

export interface ArticleSupplier {
  id: Id;
  supplierContactId: Id | null;
  supplierArticleNumber: string;
  supplierPrice: number | null;
  source: string;
  leadTimeDays: number | null;
  stock: number | null;
  note: string;
}

/** Aufbau eines Artikels (Regel 147): mit Varianten, oder mit Stückliste und genau einer, nicht sichtbaren Variante */
export type ArticleStructure = 'variants' | 'parts';
/** Komponente einer Stückliste (Regel 147): bestimmte Variante eines anderen Artikels mit Menge je Stück */
export interface ArticlePart {
  id: Id;
  articleId: Id | null;
  variantId: Id | null;
  quantity: number | null;
}
/** Verkaufspreis einer Variante mit Stückliste: Summe der Komponenten oder von Hand */
export type PartsPrice = 'calculated' | 'fixed';
/** Link am Artikel (Handbuch, Video …); public = auf der Kundenseite sichtbar (Regel 148) */
export interface ArticleLink {
  id: Id;
  title: string;
  url: string;
  public: boolean;
}

export interface Article extends RecordMeta {
  title: string;
  /** Hauptartikelnummer; bei genau einer Variante gleich deren Nummer. Leer = der Server vergibt sie (Regel 147) */
  number: string;
  /** nur lesend: Eine Variante steht auf einem Beleg, die Nummern sind gesperrt */
  numberLocked?: boolean;
  description: string;
  kind: ArticleKind;
  /** Abrechnung (16.12.2026, ersetzt die Typen in der Maske) */
  billing: ArticleBilling;
  /** Abo: month|year, nach Aufwand: hour, einmalig: null */
  billingUnit: ArticleBillingUnit | null;
  currency: string;
  /** G13: Standard-MWST-Satz in %; wird in Belegpositionen übernommen (dort änderbar). null = Standardsatz der Belege. */
  vatPercent: number | null;
  active: boolean;
  imageFileId: Id | null;
  categoryIds: Id[];
  typeIds: Id[];
  brandId: Id | null;
  /** Online-Shop (20.12.2026): digital = kein Versand; sonst Versandart (Nachschlagetabelle) und Versandkosten (ohne MWST) */
  digital: boolean;
  shippingMethodId: Id | null;
  shippingCost: number | null;
  /** Terminbuchung (Regel 190), nur bei Dienstleistungen: Dauer in Minuten (null = kein Termin), Online-Meeting, auch ohne Kauf buchbar */
  bookingMinutes?: number | null;
  bookingMeet?: boolean;
  bookingOpen?: boolean;
  /** wer die Dienstleistung anbietet (Benutzer) */
  bookingUserIds?: Id[];
  /** SLAs (20.12.2026): Service-Level bei Abo-Artikeln (Nachschlagetabelle „Service-Level“, Tickets) */
  slaLevelId?: Id | null;
  structure?: ArticleStructure;
  /** immer mindestens eine */
  variants: ArticleVariant[];
  suppliers: ArticleSupplier[];
  fileIds: Id[];
  /** Kundenseite (Regel 148): eingeschaltet, dort sichtbare Dateien (Teil von fileIds) und Links */
  pageEnabled?: boolean;
  publicFileIds?: Id[];
  links?: ArticleLink[];
  notes: Note[];
  customFields: CustomFieldValue[];
  responsibleUserId: Id | null;
}
export type ArticleInput = Omit<Article, keyof RecordMeta>;

/* =========================================================================================
 * Belege (R06, R07)
 * ======================================================================================= */

export type BusinessArea = 'sales' | 'purchase' | 'other';
export type ReceiptType = 'quote' | 'order_confirmation' | 'delivery_note' | 'invoice' | 'credit_note' | 'receipt';
export type ReceiptStatus = 'draft' | 'review' | 'sent' | 'accepted' | 'cancelled';
export type PaymentStatus = 'not_recorded' | 'open' | 'partial' | 'paid' | 'overdue';

/** Positionstypen. Server- und Instanzposition haben KEIN Titelfeld (R06). */
export type PositionKind = 'section' | 'article' | 'server' | 'instance' | 'text';

export type PartGroup = 'material' | 'work' | 'service';
/** Teil einer Belegposition (Regel 147): Kopie aus der Stückliste der Variante, spätere Änderungen am Artikel wirken nicht */
export interface ReceiptPart {
  id: Id;
  /** Unterteil: gehört zu dieser Komponente derselben Position und steht in der Liste nach ihr; leer = direkte Komponente */
  parentId?: Id | null;
  articleId: Id | null;
  variantId: Id | null;
  title: string;
  number: string;
  /** Menge je Stück der Position (Unterteil: je Stück der übergeordneten Komponente); bei direkten Komponenten für diesen Beleg änderbar */
  quantity: number | null;
  /** Menge laut Stückliste des Artikels beim Übernehmen */
  baseQuantity: number | null;
  unitId: Id | null;
  group: PartGroup;
  /** Selbstkosten und Verkaufspreis je Einheit */
  cost: number | null;
  salesPrice: number | null;
}

export interface ReceiptPosition {
  id: Id;
  kind: PositionKind;
  /** Nur für section/article/text. Für server/instance bewusst nicht vorhanden bzw. ignoriert. */
  title: string;
  articleId: Id | null;
  variantId: Id | null;
  /** Artikelnummer beim Übernehmen (Regel 147); bleibt, auch wenn der Artikel später eine andere hat */
  articleNumber?: string | null;
  serverId: Id | null;
  /** Instanz der Position (27.12.2026), wie serverId */
  instanceId?: Id | null;
  quantity: number | null;
  unitPrice: number | null;
  discountPercent: number | null;
  /** Rabatt als Betrag in Belegwährung (Issue 9, 20.12.2026); schliesst discountPercent aus. */
  discountAmount?: number | null;
  /** Einheit (Nachschlagetabelle „Einheiten“); beim Wählen einer Artikelnummer aus der Variante vorbelegt (14.12.2026). */
  unitId?: Id | null;
  /** Entscheidung O7 (27.11.2026): MWST-Satz je Position; bei section/text ohne Bedeutung (null). */
  vatPercent: number | null;
  note: string;
  /** Verrechnete Leistung (22.12.2026): Zeiteintrag, Artikel oder Festpreis eines Projekts – höchstens eine */
  timeEntryId?: Id | null;
  workItemId?: Id | null;
  fixedProjectId?: Id | null;
  /** Stückliste (Regel 147), nur intern sichtbar */
  parts?: ReceiptPart[];
  /** Teile ohne Preise auf dem Beleg aufführen */
  showParts?: boolean;
  /** Einzelpreis stammt aus den Teilen und folgt geänderten Mengen */
  partsCalculated?: boolean;
}

export interface PartialPayment {
  id: Id;
  date: IsoDate;
  amount: number;
  note: string;
}

export type ReceiptOrigin = 'created' | 'received';
/** Altversion „Belegherkunft“: Verkauf → Eigenbeleg, Einkauf → Fremdbeleg (manuell änderbar). */
export const defaultReceiptOrigin = (area: BusinessArea): ReceiptOrigin => (area === 'purchase' ? 'received' : 'created');
/** Originalbeleg (Fremdbeleg): genau eine PDF-, PNG- oder JPEG-Datei. */
export const ORIGINAL_RECEIPT_MIME = ['application/pdf', 'image/png', 'image/jpeg'] as const;

export interface Receipt extends RecordMeta {
  area: BusinessArea;
  type: ReceiptType;
  /** Altversion: Eigenbeleg (selbst erstellt) oder Fremdbeleg (erhalten). */
  origin: ReceiptOrigin;
  /** Originalbeleg des Fremdbelegs (nur bei origin = received). */
  originalFileId: Id | null;
  /** Altversion: Preise inkl. MWST („davon MWST“) statt zuzüglich. */
  vatIncluded?: boolean;
  /** Altversion „Belegbetrag“: Betrag ohne Positionen (z. B. Fremdbeleg). */
  manualAmount?: number | null;
  subject: string;
  /** Wird beim ersten Speichern vergeben. */
  number: string;
  introText: string;
  projectId: Id | null;
  contactId: Id | null;
  /** ID der gewählten Rechnungsadresse (R07); Postanschrift wird daraus abgeleitet. */
  billingAddressId: Id | null;
  postalAddress: string;
  positions: ReceiptPosition[];
  receiptDate: IsoDate;
  dueDate: IsoDate | null;
  validUntil: IsoDate | null;
  servicePeriod: string; // YYYY-MM
  /** Altversion „Leistung von/bis“; hat im PDF Vorrang vor dem Leistungsmonat. */
  serviceFrom: IsoDate | null;
  serviceTo: IsoDate | null;
  currency: string;
  bankAccountId: Id | null;
  /** G03: Zahlungs-QR-Standard; „auto“ = Vorschlag aus IBAN, Währung, SEPA-Fähigkeit und Zahlerland */
  qrStandard: 'auto' | 'swiss' | 'epc' | 'none';
  paidOn: IsoDate | null;
  paymentStatus: PaymentStatus;
  /** Altversion „Zahlungszuordnung“: zugeordnete Bankzahlungen (nur lesend, aus den Transaktionen berechnet). */
  assignedPayments?: AssignedPayment[];
  paymentMethod: string;
  paymentReason: string;
  paymentTerms: string;
  status: ReceiptStatus;
  partialPayments: PartialPayment[];
  fileIds: Id[];
  notes: Note[];
  responsibleUserId: Id | null;
  /** Wiederkehrender Versand „Jedes Mal neue Rechnung“ (22.12.2026): Ursprungsbeleg dieser automatisch erstellten Rechnung (nur lesend) */
  templateReceiptId?: Id | null;
  /** berechnet: dieser Beleg ist Vorlage eines aktiven Plans „Jedes Mal neue Rechnung“ */
  recurringTemplate?: boolean;
  /** berechnet, Regel 191: Lieferstand einer Bestellung aus dem Online-Shop; fehlt bei allen anderen Belegen */
  shopDelivery?: import('./shop').ShopDelivery;
  /** Regel 133: von Hand gewähltes Jahr der Ablage; null = aus Leistungszeitraum und Belegdatum (filingYear) */
  filingYear?: number | null;
  /** berechnet: Angaben aus dem Belegeingang; null = nicht aus einem Postfach */
  intake?: ReceiptIntake | null;
  /** berechnet: beim Versenden abgelegte PDFs, die neuste zuerst */
  sentFileIds?: Id[];
  /** berechnet: Ordner, in dem das PDF jetzt liegt («Business / 2026 / Lieferanten / Rechnungen») */
  filedIn?: string | null;
  /** berechnet, Regel 165: Beleg, aus dem dieser als anderer Typ dupliziert wurde; fehlt ohne Ursprung */
  createdFrom?: ReceiptRef;
  /** berechnet, Regel 165: aus diesem Beleg als anderer Typ duplizierte Belege; fehlt, wenn es keine gibt */
  copies?: ReceiptRef[];
  /** berechnet, Regel 165: übrige Belege derselben Kette (z. B. Offerte zur Rechnung aus dem Lieferschein); fehlt, wenn es keine gibt */
  related?: ReceiptRef[];
}
/** Verweis auf einen anderen Beleg («Erstellt aus Offerte OF-…») */
export type ReceiptRef = Pick<Receipt, 'id' | 'type' | 'number'>;
export type ReceiptInput = Omit<Receipt, keyof RecordMeta>;

/* =========================================================================================
 * Zahlungen
 * ======================================================================================= */

export interface BankAccount extends RecordMeta {
  /** Kachel „Interne Notizen“ (Regel 106); nur fürs Team, nie für Kunden */
  notes?: Note[];
  /** Zuständige Person (Regel 176) */
  responsibleUserId?: Id | null;
  label: string;
  bankName: string;
  iban: string;
  currency: string;
  holder: string;
  active: boolean;
  /** G39: Standardbank – wird bei neuen Belegen vorbelegt (höchstens eine) */
  isDefault: boolean;
  /** G03: Konto nimmt SEPA-Überweisungen in EUR an (Voraussetzung für EPC-QR) */
  sepaEnabled: boolean;
  /** BIC/SWIFT; Pflicht für EPC-QR mit IBAN ausserhalb des EWR (z. B. CH) */
  bic: string;
}
export type BankAccountInput = Omit<BankAccount, keyof RecordMeta>;

/** Altversion „Zuordnung“: Teil einer Zahlung, der einem Beleg zugeordnet ist (mehrere je Zahlung möglich). */
export interface PaymentAllocation {
  id: Id;
  receiptId: Id;
  /** Gleiches Vorzeichen wie die Zahlung (Rückbuchung: negativ). */
  amount: number;
}

/** Zugeordnete Zahlung aus Sicht des Belegs. */
export interface AssignedPayment {
  transactionId: Id;
  date: IsoDate;
  amount: number;
  counterparty: string;
}

export interface PaymentTransaction extends RecordMeta {
  /** Kachel „Interne Notizen“ (Regel 106); nur fürs Team, nie für Kunden */
  notes?: Note[];
  bankAccountId: Id | null;
  bookingDate: IsoDate;
  amount: number;
  currency: string;
  counterparty: string;
  /** IBAN der Gegenpartei aus dem Kontoauszug (nur lesend) */
  counterpartyIban?: string;
  reference: string;
  /** Erster zugeordneter Beleg (abgeleitet aus allocations; ältere Clients setzen nur dieses Feld). */
  receiptId: Id | null;
  /** Altversion: eine Zahlung kann auf mehrere Belege verteilt werden; der Rest bleibt offen. */
  allocations: PaymentAllocation[];
  /** Bankreferenz aus CAMT (Duplikaterkennung, Nachvollziehbarkeit); leer bei manueller Erfassung */
  externalRef: string;
  /** Herkunft: CAMT-Import, aus dem die Buchung stammt */
  camtImportId: Id | null;
  /** Altversion „Rückbuchung einer ursprünglichen Zahlung“: Verweis auf die zurückgebuchte Transaktion */
  reversalOfId: Id | null;
  /** Original 1.17.39: Valutadatum und Verwendungszweck */
  valueDate: IsoDate | null;
  purpose: string;
  /** Kontakt und Verantwortliche: freiwillig (22.12.2026) */
  contactId: Id | null;
  responsibleUserId: Id | null;
}

/** Zustand einer Transaktion (Listenspalte, Reiter) – gleiche Texte in UI, Mock und Backend. */
export const TRANSACTION_STATE_TEXT = { open: 'Ungeklärt', partial: 'Teilzuordnung', assigned: 'Zugeordnet', reversal: 'Rückbuchung' } as const;
const r2 = (n: number) => Math.round(n * 100) / 100;
/** Zugeordneter Betrag und offener Rest einer Zahlung (Beträge mit Vorzeichen der Zahlung). */
export const allocationSummary = (t: Pick<PaymentTransaction, 'amount' | 'allocations'>) => {
  const allocated = r2((t.allocations ?? []).reduce((s, a) => s + a.amount, 0));
  return { allocated, remaining: r2(t.amount - allocated) };
};
export const transactionState = (t: Pick<PaymentTransaction, 'receiptId' | 'reversalOfId' | 'amount'> & { allocations?: PaymentAllocation[] }): keyof typeof TRANSACTION_STATE_TEXT => {
  if (t.reversalOfId) return 'reversal';
  const list = t.allocations ?? (t.receiptId ? [{ id: '', receiptId: t.receiptId, amount: t.amount }] : []);
  if (!list.length) return 'open';
  return allocationSummary({ amount: t.amount, allocations: list }).remaining === 0 ? 'assigned' : 'partial';
};
export type PaymentTransactionInput = OptionalKeys<Omit<PaymentTransaction, keyof RecordMeta>, 'valueDate' | 'purpose' | 'contactId' | 'responsibleUserId'>;

/** Altversion „Importvorschau“: Ergebnis der Prüfung vor dem Import (nichts wird gebucht). */
export interface CamtPreviewEntry {
  bookingDate: IsoDate;
  amount: number;
  currency: string;
  counterparty: string;
  reference: string;
  /** neu = wird angelegt, duplicate = gleiche Bankreferenz bereits vorhanden (wird übersprungen) */
  status: 'new' | 'duplicate';
  /** Automatisch erkannte offene Rechnung (O7) */
  match: { id: Id; number: string } | null;
  /** Bekanntes Bankkonto (IBAN), sonst leer */
  account: string;
}
export interface CamtPreview {
  fileName: string;
  /** SHA-256 der Datei (Altversion „Dateiprüfsumme“) */
  sha256: string;
  /** Datei wurde bereits importiert → Import nicht möglich */
  alreadyImported: boolean;
  entries: CamtPreviewEntry[];
  newCount: number;
  duplicateCount: number;
  matchedCount: number;
}

export interface CamtImport {
  id: Id;
  fileName: string;
  importedAt: IsoDateTime;
  /** Neu angelegte Buchungen */
  transactionCount: number;
  /** Automatisch offenen Rechnungen zugeordnet (O7) */
  matchedCount: number;
  /** Bereits vorhandene Buchungen (gleiche Bankreferenz), übersprungen */
  duplicateCount: number;
  simulated: boolean;
}

/* =========================================================================================
 * Inventar (R11, R12)
 * ======================================================================================= */

/**
 * Gerätestatus (R11, erweitert 17.12.2026 mit dem Bereich „Inventar“): Lager, verliehen, verkauft, in Reparatur,
 * defekt, verloren, gestohlen, Daten gelöscht, entsorgt.
 */
export type InventoryPartStatus = 'stock' | 'lent' | 'sold' | 'repair' | 'defective' | 'lost' | 'stolen' | 'wiped' | 'disposed';
export const INVENTORY_PART_STATUSES: readonly InventoryPartStatus[] = ['stock', 'lent', 'sold', 'repair', 'defective', 'lost', 'stolen', 'wiped', 'disposed'];
/** Status, die eine Ausgabe, ein Verkauf oder eine Rückgabe nicht automatisch überschreibt (O6, erweitert 17.12.2026). */
export const INVENTORY_STICKY_STATUSES: readonly InventoryPartStatus[] = ['stolen', 'defective', 'lost', 'disposed', 'repair'];

export interface InventoryItem extends RecordMeta {
  /** Automatisch vergeben, z. B. INV-00012. */
  inventoryNumber: string;
  name: string;
  categoryId: Id | null;
  subcategoryId: Id | null;
  manufacturerId: Id | null;
  model: string;
  serialNumber: string;
  description: string;
  /** G20: „Zustand“ (pflegbar, z. B. Gut). */
  conditionId: Id | null;
  /** G20: „Status“ (fest, R11: Lager, verliehen, gestohlen, defekt; Übergänge nach O6). */
  partStatus: InventoryPartStatus;
  /** G21: Kaufdaten, Lieferant (Kontakt) und Garantie */
  purchaseDate: IsoDate | null;
  purchasePrice: number | null;
  supplierContactId: Id | null;
  warrantyUntil: IsoDate | null;
  /** G21: Kaufbeleg, Fotos, Handbücher */
  fileIds: Id[];
  contactId: Id | null;
  locationId: Id | null;
  assignedToUserId: Id | null;
  responsibleUserId: Id | null;
  tags: string[];
  /** Kachel „Interne Notizen“ (Regel 106); nur fürs Team, nie für Kunden */
  notes?: Note[];
  diskCount: number | null;
  /** Numerische Grösse in GB. */
  sizeGb: number | null;
  osId: Id | null;
  ipAddress: string;
  /** Zugehöriges Gerät (Zusammenstellung), falls Komponente. */
  deviceId: Id | null;
  /** Artikel, dessen Kundenseite das QR-Etikett zeigt (Regel 148) */
  articleId?: Id | null;
  /** Nicht erratbarer Teil der Adresse auf dem QR-Etikett; vergibt der Server */
  pageKey?: string;
}
export type InventoryItemInput = Omit<InventoryItem, keyof RecordMeta | 'inventoryNumber' | 'pageKey'>;

/** Set (bis 16.12.2026 „Gerät“): mehrere Geräte, die zusammen ausgegeben werden, z. B. ein Arbeitsplatz. */
export interface InventoryDevice extends RecordMeta {
  /** Kachel „Interne Notizen“ (Regel 106); nur fürs Team, nie für Kunden */
  notes?: Note[];
  /** Automatisch vergeben, Format DV-JJ-NNNN, z. B. DV-26-0008 (steht auf dem QR-Etikett). */
  setNumber: string;
  name: string;
  description: string;
  componentIds: Id[];
  /** Zuständige Person (Regel 176) */
  responsibleUserId?: Id | null;
}
export type InventoryDeviceInput = Omit<InventoryDevice, keyof RecordMeta | 'setNumber'>;

/** Ausgabe (Verleih), Verkauf, Rückgabe */
export type HandoverKind = 'issue' | 'sale' | 'return';

export interface InventoryHandover extends RecordMeta {
  /** Kachel „Interne Notizen“ (Regel 106); nur fürs Team, nie für Kunden */
  notes?: Note[];
  kind: HandoverKind;
  deviceId: Id | null;
  itemIds: Id[];
  contactId: Id | null;
  /** Mitarbeiter als Empfänger (17.12.2026) – setzt „Zugewiesen an“ der Geräte. */
  userId: Id | null;
  plannedDate: IsoDate | null;
  actualDate: IsoDate | null;
  performedByUserId: Id | null;
  accessories: string;
  note: string;
}
export type InventoryHandoverInput = Omit<InventoryHandover, keyof RecordMeta>;

/* =========================================================================================
 * Dateien (R08)
 * ======================================================================================= */

export type FileArea = 'files' | 'images' | 'videos' | 'projects' | 'support' | 'emails' | 'business' | 'office' | 'dms';

export interface FileRecord extends RecordMeta {
  name: string;
  mimeType: string;
  sizeBytes: number;
  area: FileArea;
  folderId: Id | null;
  tagIds: Id[];
  /** Verknüpfungen zu Datensätzen: "<entity>:<id>". Relational als Zuordnungstabelle. */
  links: string[];
  /** Titel des ersten verknüpften Datensatzes („Zugeordnet“, nur lesend) */
  linkTitle?: string;
  uploadedAt: IsoDateTime;
  modifiedAt: IsoDateTime;
  /** Vorschau-/Abspieladresse (Bilder, Videos); Mock: Objekt-URL. */
  previewUrl: string | null;
  /** 6.4 Inhaltsversion (1 = erster Upload); steigt nur mit „Neue Version hochladen“ bzw. WebDAV */
  revision: number;
  /** 6.4 DMS-Angaben wie Altversion (Metadaten) */
  documentTypeId: Id | null;
  correspondent: string;
  documentDate: IsoDate | null;
  description: string;
}

/** 6.4 Anwendungspasswort für WebDAV (Altversion CMX Files „WebDAV-Zugang“); das Passwort selbst wird nur einmal angezeigt */
export interface AppPassword {
  id: Id;
  label: string;
  createdAt: IsoDateTime;
  lastUsedAt: IsoDateTime | null;
}

/** KI-Zugang (MCP): Rechte eines API-Schlüssels – read ⊂ write ⊂ deploy */
export const API_KEY_SCOPES = ['read', 'write', 'deploy'] as const;
export type ApiKeyScope = (typeof API_KEY_SCOPES)[number];
export const API_KEY_SCOPE_TEXT: Record<ApiKeyScope, string> = {
  read: 'Nur lesen',
  write: 'Lesen und anlegen (Belege nur als Entwurf)',
  deploy: 'Lesen, anlegen und Websites ausliefern',
};
/** KI-Zugang (MCP): persönlicher API-Schlüssel; der Schlüssel selbst wird nur einmal angezeigt */
export interface ApiKey {
  id: Id;
  label: string;
  scope: ApiKeyScope;
  /** sichtbarer Anfang, z. B. „cmx_k7mqa2“ */
  prefix: string;
  expiresAt: IsoDateTime | null;
  createdAt: IsoDateTime;
  lastUsedAt: IsoDateTime | null;
}

/** 6.4 WebDAV: Ablagen als Ordner unter /dav/ (Name in der Adresse wie in der Navigation) */
export const DAV_FOLDERS: readonly (readonly [FileArea, string])[] = [
  ['files', 'Dateien'],
  ['images', 'Bilder'],
  ['videos', 'Videos'],
  ['projects', 'Projekte'],
  ['support', 'Support'],
  ['emails', 'E-Mails'],
  ['business', 'Business'],
  ['office', 'Office'],
  ['dms', 'DMS'],
];

/** 6.4 Verarbeitungsstatus (Texterkennung/OCR) der aktuellen Inhaltsversion wie Altversion */
export interface FileProcessing {
  status: import('./document-text').ProcessingStatus;
  revision: number;
  attempts: number;
  error: string | null;
  updatedAt: IsoDateTime | null;
  /** Anzahl erkannter Zeichen (0 = kein Text) */
  chars: number;
  /** Virenschutz (Regel 188): Prüfung folgt noch bzw. Datei gesperrt; fehlt = nichts zu melden */
  virus?: { state: 'pending' | 'infected'; signature: string } | null;
}
export type FileInput = Omit<FileRecord, keyof RecordMeta>;

/** 6.4 Frühere bzw. aktuelle Inhaltsversion einer Datei (Altversion CMX Files: Versionen). */
export interface FileRevision {
  revision: number;
  current: boolean;
  mimeType: string;
  sizeBytes: number;
  /** seit wann dieser Inhalt galt */
  createdAt: IsoDateTime;
  createdByName: string;
}

export interface Folder {
  id: Id;
  name: string;
  parentId: Id | null;
  area: FileArea;
}

/* =========================================================================================
 * Tresor und Zugangsdaten (Entscheidungen O10/O14, 27.11.2026)
 * Serverseitig verschlüsselt (Schlüssel je Benutzer, verpackt mit dem Instanzschlüssel).
 * Lesen: Besitzer und Admins (Admin-Zugriff wird protokolliert); Zugangsdaten zusätzlich gezielt freigegeben.
 * ======================================================================================= */

export type VaultItemKind = 'note' | 'file';

export interface VaultItem {
  id: Id;
  version: number;
  kind: VaultItemKind;
  title: string;
  ownerUserId: Id;
  /** Nur bei Dateien */
  mimeType: string | null;
  sizeBytes: number | null;
  createdAt: IsoDateTime;
  updatedAt: IsoDateTime;
  /** Ende-zu-Ende verschlüsselt (Titel/Inhalt nur im Browser mit Passphrase lesbar) */
  e2e?: boolean;
  /** Tresor-Ordner (15.12.2026); null = oberste Ebene */
  folderId?: Id | null;
}

/** Tresor-Ordner (15.12.2026): Name serverseitig mit dem Schlüssel des Besitzers verschlüsselt */
export interface VaultFolder {
  id: Id;
  name: string;
  parentId: Id | null;
}

export interface VaultNote extends VaultItem {
  kind: 'note';
  text: string;
}

export interface VaultNoteInput {
  title: string;
  text: string;
  /** Titel und Text sind bereits im Browser verschlüsselt (e2e1:…); beim Anlegen festgelegt */
  e2e?: boolean;
}

export interface Credential extends RecordMeta {
  title: string;
  serverId: Id | null;
  instanceId: Id | null;
  username: string;
  /** URL oder Host */
  address: string;
  port: number | null;
  notes: string;
  /** Kontakt und Verantwortliche: reine Zuordnung, gibt keinen Zugriff auf den Eintrag oder das Passwort (22.12.2026) */
  contactId: Id | null;
  responsibleUserId: Id | null;
  ownerUserId: Id;
  /** Gezielte Freigaben (nur Lesen) – nur der Besitzer ändert sie */
  sharedWithUserIds: Id[];
  /** Passwort hinterlegt? Der Wert selbst kommt nur über reveal() und wird protokolliert. */
  hasPassword: boolean;
  /** Darf der angemeldete Benutzer bearbeiten (nur Besitzer)? */
  canEdit: boolean;
}

export interface CredentialInput {
  title: string;
  serverId: Id | null;
  instanceId: Id | null;
  username: string;
  address: string;
  port: number | null;
  notes: string;
  contactId?: Id | null;
  responsibleUserId?: Id | null;
  sharedWithUserIds: Id[];
  /** Neues Passwort; null oder weggelassen = unverändert, '' = entfernen */
  password?: string | null;
}

/* =========================================================================================
 * Projekte, Aufgaben, Tickets (R09)
 * ======================================================================================= */

export type ProjectStatus = 'planned' | 'in_progress' | 'done' | 'on_hold';
export type TaskStatus = 'open' | 'in_progress' | 'done';
export type Priority = 'low' | 'normal' | 'high' | 'urgent';

export interface Project extends RecordMeta {
  /** Kachel „Interne Notizen“ (Regel 106); nur fürs Team, nie für Kunden */
  notes?: Note[];
  name: string;
  description: string;
  /** Grundbedeutung des Status (folgt dem konfigurierten Status). */
  status: ProjectStatus;
  /** Altversion: konfigurierter Status (Nachschlagetabelle „Projektstatus“). */
  statusId?: Id | null;
  /** Nur lesend: eigene Zugriffsstufe (Freigaben je Eintrag) */
  myAccess?: GrantLevel;
  progress: number;
  startDate: IsoDate | null;
  dueDate: IsoDate | null;
  contactId: Id | null;
  groupId: Id | null;
  responsibleUserId: Id | null;
  fileIds: Id[];
  /** Original 1.17.39: Priorität, geschätzte Arbeitszeit (Minuten), beteiligte Benutzer, zuständige Pocket-ID-Gruppen (nur Hinweis) */
  priority: Priority;
  estimateMinutes: number;
  participantIds: Id[];
  responsibleGroups: string[];
  /** Abrechnung (22.12.2026): nach Aufwand oder zum vereinbarten Festpreis (Stunden dann nur zur Kontrolle) */
  billingMode?: 'effort' | 'fixed';
  fixedPrice?: number | null;
  /** Nur lesend: bereits verrechneter Teil des Festpreises */
  fixedBilled?: number;
}
export type ProjectInput = OptionalKeys<Omit<Project, keyof RecordMeta>, 'priority' | 'estimateMinutes' | 'participantIds' | 'responsibleGroups'>;

/**
 * Verlauf eines Tickets: Antworten an den Kunden, Kundenantworten und Einträge vom System. Internes steht seit
 * Regel 106 bei allen Datensätzen in der Kachel „Interne Notizen“ (Note), nicht mehr hier.
 */
export type CommentEntity = 'ticket';
export interface RecordComment {
  id: Id;
  entity: CommentEntity;
  entityId: Id;
  authorUserId: Id | null;
  authorName: string;
  createdAt: IsoDateTime;
  editedAt: IsoDateTime | null;
  text: string;
  /** internal = Eintrag vom System (nur Team); public = für den Kunden bestimmt (Versand per E-Mail über den E-Mail-Eingang) */
  visibility: 'internal' | 'public';
  /** Kundenantwort per E-Mail: Absenderadresse (kein Benutzerkonto) */
  externalEmail?: string | null;
}

/** Datensätze mit Freigaben: Wer nur „Kommentieren“ darf, schreibt über `api.notes` eigene interne Notizen */
export type NoteGrantEntity = 'task' | 'ticket' | 'project';
export interface NoteGrantRecord {
  task: Task;
  ticket: Ticket;
  project: Project;
}
/** Alle Notiztexte zusammen (z. B. für die Tätigkeit beim Beenden eines Meetings), neueste zuletzt */
export const notesText = (notes: readonly Note[] | undefined): string => joinLight([...(notes ?? [])].reverse().map((n) => n.text.trim()).filter((t) => !lightEmpty(t)), 1);

export interface Task extends RecordMeta {
  /** Kachel „Interne Notizen“ (Regel 106); nur fürs Team, nie für Kunden */
  notes?: Note[];
  title: string;
  description: string;
  status: TaskStatus;
  /** Altversion: konfigurierter Status (Nachschlagetabelle „Aufgabenstatus“). */
  statusId?: Id | null;
  /** Nur lesend: eigene Zugriffsstufe (Freigaben je Eintrag) */
  myAccess?: GrantLevel;
  priority: Priority;
  projectId: Id | null;
  startDate: IsoDate | null;
  dueDate: IsoDate | null;
  progress: number;
  responsibleUserId: Id | null;
  /** G26: Summe der Zeiteinträge (nur lesend) */
  timeSpentMinutes: number;
  /** Altversion „Unteraufgaben“: übergeordnete Aufgabe */
  parentTaskId: Id | null;
  /** Altversion „Aufgaben und Meilensteine“ */
  isMilestone: boolean;
  /** Altversion „Erforderliche Aufgabe“ (Abhängigkeiten) */
  dependsOnIds: Id[];
  /** Original 1.17.39: geschätzte Arbeitszeit (Minuten), beteiligte Benutzer, zuständige Pocket-ID-Gruppen (nur Hinweis) */
  estimateMinutes: number;
  participantIds: Id[];
  responsibleGroups: string[];
}
export type TaskInput = OptionalKeys<Omit<Task, keyof RecordMeta>, 'estimateMinutes' | 'participantIds' | 'responsibleGroups'>;

export type TicketStatus = 'open' | 'in_progress' | 'waiting' | 'closed';

export interface Ticket extends RecordMeta {
  /** Kachel „Interne Notizen“ (Regel 106); nur fürs Team, nie für Kunden */
  notes?: Note[];
  /** Altversion: eindeutige Ticketnummer T-000001 (vom Server vergeben, nur lesend) */
  number?: string | null;
  subject: string;
  description: string;
  status: TicketStatus;
  /** Altversion: konfigurierter Status (Nachschlagetabelle „Ticketstatus“). */
  statusId?: Id | null;
  /** Nur lesend: eigene Zugriffsstufe (Freigaben je Eintrag) */
  myAccess?: GrantLevel;
  priority: Priority;
  contactId: Id | null;
  projectId: Id | null;
  /** G32: betroffener Server (Server-Editor zeigt seine Tickets) */
  /** Ticketgruppe (Nachschlagetabelle „Ticketgruppen“) */
  groupId?: Id | null;
  serverId?: Id | null;
  fileIds: Id[];
  responsibleUserId: Id | null;
  /** G26: Summe der Zeiteinträge (nur lesend) */
  timeSpentMinutes: number;
  /** Original 1.17.39: Fälligkeit */
  dueDate: IsoDate | null;
  /** SLA (20.12.2026, nur lesend): Service-Level aus dem Abo des Kontakts, null = ohne SLA */
  sla?: import('./sla').TicketSla | null;
  /** Zeitpunkt des letzten Abschlusses aus dem Statusverlauf (nur lesend); null = offen */
  closedAt?: IsoDateTime | null;
}
export type TicketInput = OptionalKeys<Omit<Ticket, keyof RecordMeta | 'sla' | 'closedAt'>, 'dueDate'>;

/** Statuswechsel eines Tickets (Altversion: Historie stabil geordnet). */
export interface TicketStatusChange {
  status: TicketStatus;
  at: IsoDateTime;
  /** G28: wer den Status gesetzt hat (fehlt bei übernommenen Altdaten und dem Anfangsstatus) */
  userId?: Id | null;
}

/**
 * Altversion CMX Projects: Durchlaufzeit (Erstellung bis Abschluss bzw. jetzt) und Wartezeit (Summe der Zeit im Status
 * „Wartet“) werden getrennt von der tatsächlich erfassten Arbeitszeit ausgewiesen – nie verwechseln.
 */
export interface TicketTiming {
  createdAt: IsoDateTime;
  closedAt: IsoDateTime | null;
  elapsedSeconds: number;
  waitingSeconds: number;
  workMinutes: number;
  history: TicketStatusChange[];
}

/** Gemeinsame Berechnung für Server und Mock. Ein wieder geöffnetes Ticket läuft weiter. */
export function ticketTiming(createdAt: IsoDateTime, history: TicketStatusChange[], workMinutes: number, now: IsoDateTime): TicketTiming {
  const h = [...history].sort((a, b) => a.at.localeCompare(b.at));
  const t = (s: string) => new Date(s).getTime();
  let waiting = 0;
  h.forEach((x, i) => {
    if (x.status !== 'waiting') return;
    const end = h[i + 1]?.at ?? now;
    waiting += Math.max(0, t(end) - t(x.at));
  });
  const last = h[h.length - 1];
  const closedAt = last?.status === 'closed' ? last.at : null;
  return {
    createdAt,
    closedAt,
    elapsedSeconds: Math.max(0, Math.round((t(closedAt ?? now) - t(createdAt)) / 1000)),
    waitingSeconds: Math.round(waiting / 1000),
    workMinutes,
    history: h,
  };
}

/** Dauer lesbar: „2 T 3 Std“, „45 Min“. */
export function formatDuration(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const d = Math.floor(m / 1440);
  const hh = Math.floor((m % 1440) / 60);
  const mm = m % 60;
  if (d) return hh ? `${d} T ${hh} Std` : `${d} T`;
  if (hh) return mm ? `${hh} Std ${mm} Min` : `${hh} Std`;
  return `${mm} Min`;
}

/* =========================================================================================
 * Server, Instanzen, Snippets, Schlüssel (R10)
 * ======================================================================================= */

export type HealthStatus = 'active' | 'warning' | 'error' | 'unknown';

export interface Server extends RecordMeta {
  name: string;
  status: HealthStatus;
  hostname: string;
  ipAddress: string;
  os: string;
  ramUsagePercent: number | null;
  diskUsagePercent: number | null;
  contactId: Id | null;
  sshKeyIds: Id[];
  responsibleUserId: Id | null;
  /** 7.1 SSH-Verbindung (Termix): Port und Benutzer; Anmeldung und Schlüssel bleiben in Termix */
  sshPort: number;
  sshUser: string;
  /** Original 1.17.39: Provider und Tags */
  provider: string;
  tags: string[];
  /** nicht von CMX One verwaltet: kein Zugang, keine Updates, keine Überwachung (Regel 123); `hostname` ist dann die Domain */
  external?: boolean;
  /** nur lesend: der Server, auf dem dieses CMX One selbst läuft; er wird nicht verkauft (Belegposition „Server“) */
  own?: boolean;
  /** Kachel „Interne Notizen“ (Regel 106); Aktionen am Server legt CMX hier automatisch ab */
  notes?: Note[];
}
export type ServerInput = OptionalKeys<Omit<Server, keyof RecordMeta | 'own'>, 'provider' | 'tags'>;

export interface Instance extends RecordMeta {
  name: string;
  status: HealthStatus;
  serverId: Id | null;
  domain: string;
  application: string;
  appVersion: string;
  contactId: Id | null;
  /** Kachel „Interne Notizen“ (Regel 106); nur fürs Team, nie für Kunden */
  notes?: Note[];
  responsibleUserId: Id | null;
  /** 7.1 absoluter Installationspfad auf dem Server (Arbeitsverzeichnis für Instanz-Snippets) */
  installPath: string;
  /** Original 1.17.39: URL und Tags */
  url: string;
  tags: string[];
  /** nur lesend: CMX hat die Website auf dem zugeordneten Server angelegt und dort nicht wieder entfernt; der Server ist dann fest (Regel 149) */
  hosted?: boolean;
}
export type InstanceInput = OptionalKeys<Omit<Instance, keyof RecordMeta | 'hosted'>, 'url' | 'tags'>;
/** Grund, warum sich der Server einer betriebenen Website nicht ändern lässt (Regel 149) */
export const INSTANCE_HOSTED_TEXT = 'Die Website läuft auf ihrem Server und zieht durch eine andere Zuordnung nicht um. Zuerst in der Instanz „Vom Server entfernen“ wählen.';

export type SnippetScope = 'general' | 'server' | 'instance';

export interface Snippet extends RecordMeta {
  /** Kachel „Interne Notizen“ (Regel 106); nur fürs Team, nie für Kunden */
  notes?: Note[];
  name: string;
  scope: SnippetScope;
  content: string;
  /** Kontakt und Verantwortliche: freiwillig (22.12.2026) */
  contactId: Id | null;
  responsibleUserId: Id | null;
}
export type SnippetInput = OptionalKeys<Omit<Snippet, keyof RecordMeta>, 'contactId' | 'responsibleUserId'>;

/** Ausschliesslich ÖFFENTLICHE SSH-Schlüssel. Private Schlüssel werden nie angenommen. */
export interface SshPublicKey extends RecordMeta {
  name: string;
  keyType: string;
  fingerprint: string;
  fileName: string;
  publicKey: string;
  /** Kontakt und Verantwortliche: freiwillig (22.12.2026) */
  contactId: Id | null;
  responsibleUserId: Id | null;
}
export type SshPublicKeyInput = Omit<SshPublicKey, keyof RecordMeta | 'fingerprint' | 'keyType' | 'contactId' | 'responsibleUserId'> & Partial<Pick<SshPublicKey, 'contactId' | 'responsibleUserId'>>;

/* =========================================================================================
 * Einstellungen, Dashboard, Zusatzfelder (R14, R15)
 * ======================================================================================= */

export type DateFormat = 'dd.MM.yyyy' | 'dd.MM.yy' | 'yyyy-MM-dd';

/** G40: Briefprofile der Originalvorlage (Fensterkuvert DL/C5/C4, Fenster links oder rechts). */
export type LetterProfile = 'dl_left' | 'dl_right' | 'c5_left' | 'c5_right' | 'c4_left' | 'c4_right';
export interface ReceiptPrintType {
  profile: LetterProfile;
  /** Fusstext; Zeilen in **…** erscheinen fett. Leer = Fusstext der Rechnung (wie im Original). */
  footer: string;
}
/** G40: Druckvorlage der Belege (systemweit). */
export interface ReceiptPrintSettings {
  /** Hinweis für nicht MWST-pflichtige Belege (statt MWST-Nummer) */
  exemptNote: string;
  /** AGB / Steuerhinweis am Belegende */
  terms: string;
  types: Record<ReceiptType, ReceiptPrintType>;
  /** 3.6 Payrexx: Instanzname (leer = aus); offene Verkaufsrechnungen zeigen „Online bezahlen“ mit QR-Code */
  payrexxInstance: string;
  /** 3.6 Payrexx: Terminal-ID des virtuellen Zahlungsterminals (VPOS) */
  payrexxTerminalId: string;
}
/** Betreff und Text der E-Mail je Belegtyp; Platzhalter {Belegart}, {Nummer}, {Betreff} (Regel 151) */
export interface ReceiptMailTemplate {
  subject: string;
  body: string;
}
export interface ReceiptMailSettings {
  types: Record<ReceiptType, ReceiptMailTemplate>;
  /** HTML-Signatur unter jeder Beleg-Mail; leer = aus dem Kontakt „Unsere Firma“ */
  signature: string;
}

export interface SystemSettings {
  dateFormat: DateFormat;
  receiptPrint: ReceiptPrintSettings;
  receiptMail: ReceiptMailSettings;
  /** Land der Installation (Regel 140): Währung, Zahlenformat und Zeitzone folgen daraus */
  defaultCountry: string;
  /** Zeitzone dazu (nur lesen) */
  timeZone: string;
  defaultCurrency: string;
  /** Standardländer (R19: inkl. Estland EE/EUR). */
  defaultCountries: { code: string; name: string; currency: string }[];
  /** Altversion: eigene Länderauswahl je Fachbereich (ISO-Codes, Reihenfolge = Anzeige); Währungen folgen den Ländern. */
  moduleCountries: Record<'contacts' | 'articles' | 'receipts', string[]>;
  /** Altversion „Einstellungen · Artikel/Belege“: Standardwährung für neue Artikel bzw. Belege (aus der Länderauswahl). */
  moduleCurrencies: { articles: string; receipts: string };
  storageQuotaBytes: number;
  storageUsedBytes: number;
  /** Fernwartung: API-Server von RustDesk Pro (leer = RustDesk Server OSS) */
  rustdeskApiServer?: string;
  /** Gewählte Pakete dieser Installation (Regel 136); null oder nicht gesetzt = alles */
  packages?: PackageKey[] | null;
}

export type ThemePreference = 'light' | 'dark' | 'system';

export interface UserPreferences {
  theme: ThemePreference;
  /** Ausgeblendete Module (Navigation + Dashboard). */
  hiddenModules: string[];
  /** Ausgeblendete Dashboard-Kacheln. */
  hiddenTiles: string[];
  /** Listen-Spaltenkonfiguration je Liste: "<listKey>" → Spalten in Reihenfolge. */
  listColumns: Record<string, { key: string; visible: boolean; width: number }[]>;
  listView: Record<string, ListView>;
  /** Altversion Portal: Kachelgrösse je Übersichtskarte (klein/mittel/gross). */
  tileSizes?: Record<string, TileSize>;
  /** Freigegebene Kacheln je Dashboard (Bereich im Dashboard-Baum → Kacheln in Reihenfolge der Auswahl, Regel 112) */
  dashboardTiles?: Record<string, Id[]>;
  /** Altversion Portal „Lieblinks“: persönliche Links in eigener Reihenfolge. */
  favoriteLinks?: FavoriteLink[];
  /** Mail-Dashboard: VIP-Absender, je eine Kachel (15.12.2026) */
  vipMails?: VipMail[];
  /** Signale je Ereignis: Ton (leicht/mittel/hoch) und Hinweisfenster (15.12.2026) */
  notify?: Partial<Record<NotifyEvent, NotifyRule>>;
}

export type TileSize = 'small' | 'medium' | 'large';
export const TILE_SIZES: readonly TileSize[] = ['small', 'medium', 'large'];
export interface FavoriteLink {
  id: Id;
  title: string;
  url: string;
}

/** Lieblink prüfen: Bezeichnung 1–100 Zeichen, nur http(s)-Adressen. Liefert Fehlermeldung oder null. */
export function favoriteLinkIssue(l: { title: unknown; url: unknown }): string | null {
  if (typeof l.title !== 'string' || !l.title.trim() || l.title.length > 100) return 'Bezeichnung (1–100 Zeichen) ist erforderlich.';
  if (typeof l.url !== 'string' || l.url.length > 2000) return 'Ungültiger Link.';
  try {
    const u = new URL(l.url);
    return u.protocol === 'https:' || u.protocol === 'http:' ? null : 'Nur http- und https-Links sind erlaubt.';
  } catch {
    return 'Ungültiger Link.';
  }
}

/** Listenansicht: Tabelle, Kacheln, Kanban oder Zeitleiste (Gantt). */
export type ListView = 'list' | 'grid' | 'kanban' | 'timeline';
export const LIST_VIEWS: readonly ListView[] = ['list', 'grid', 'kanban', 'timeline'];

export type CustomFieldType = 'text' | 'number' | 'integer' | 'date' | 'checkbox' | 'secret';

export interface CustomFieldDefinition {
  id: Id;
  module: 'contacts' | 'articles';
  label: string;
  type: CustomFieldType;
  sortOrder: number;
}

export interface UserSummary {
  id: Id;
  displayName: string;
  /** verknüpfter „Das bin ich“-Kontakt (Label „Verantwortlich“ öffnet ihn, 17.12.2026) */
  contactId?: Id | null;
}

export interface Notification {
  id: Id;
  at: IsoDateTime;
  title: string;
  body: string;
  read: boolean;
  href: string | null;
}

export interface SearchHit {
  entity: 'contact' | 'article' | 'receipt' | 'project' | 'task' | 'ticket' | 'file' | 'server' | 'instance' | 'inventory';
  id: Id;
  title: string;
  subtitle: string;
  href: string;
}

/** Status simulierter externer Dienste (Phase 6 ersetzt durch echte Adapter). */
export interface ExternalServiceStatus {
  key: string;
  label: string;
  integration: string;
  /** connected = antwortet; unavailable = eingerichtet, aber nicht erreichbar; simulated = nur Vorschau-Adapter;
   *  not_installed = in dieser Installation nicht eingerichtet (nur in der Footer-Liste, 17.12.2026) */
  state: 'simulated' | 'connected' | 'unavailable' | 'not_installed';
  detail: string;
  /** Öffentliche Adresse der Oberfläche (https-Ursprung) oder null */
  url: string | null;
  /** installierte Version (aus den laufenden Abbildern), null = unbekannt */
  version?: string | null;
  /** neueste fertige Version des Dienstes (ohne Beta, Alpha, RC), null = unbekannt */
  latestVersion?: string | null;
  /** neuere Vorabversion mit Zusatz, z. B. „7.0.0-beta.3“; reine Zusatzinfo, kein Update (22.12.2026) */
  latestPreview?: string | null;
  /** false = läuft, aber die Anbindung an CMX One ist noch nicht eingerichtet */
  configured?: boolean;
}

export interface BackupSnapshot {
  id: Id;
  at: IsoDateTime;
  sizeBytes: number;
  source: string;
  status: 'ok' | 'failed';
  /** Kopia: Sicherungslauf (Auftrag), zu dem der Snapshot gehört */
  runId?: Id | null;
  files?: number;
}

export interface BackupOverview {
  repository: string;
  lastRunAt: IsoDateTime | null;
  snapshots: BackupSnapshot[];
  /** Repository eingerichtet und verbunden */
  configured?: boolean;
  /** letztes Lebenszeichen des Sicherungsdienstes (null = nie) */
  workerSeenAt?: IsoDateTime | null;
  /** Zeitplan als Text, z. B. „täglich 02:30“ oder „aus“ */
  schedule?: string;
  jobs?: import('./backup').BackupJob[];
  /** Löschsperre: aus, eingeschaltet (noch nicht geprüft) oder zuletzt mit einem Löschversuch geprüft */
  lock?: { enabled: boolean; provedAt: IsoDateTime | null };
  /** Websites im selben Speicher (Regel 186) */
  sites?: import('./backup').SiteInStore[];
  /** letzte bestandene Prüfung mit Probe des Zurückspielens */
  verifiedAt?: IsoDateTime | null;
}

export interface TrashEntry {
  entity: string;
  id: Id;
  title: string;
  deletedAt: IsoDateTime;
  /** G33: wird an diesem Zeitpunkt automatisch endgültig gelöscht */
  purgeAt: IsoDateTime;
}

/** G33: Gelöschte Einträge bleiben 90 Tage im Papierkorb, danach werden sie automatisch endgültig entfernt. */
export const TRASH_RETENTION_DAYS = 90;
export const trashPurgeAt = (deletedAt: IsoDateTime, days = TRASH_RETENTION_DAYS): IsoDateTime => new Date(new Date(deletedAt).getTime() + days * 86_400_000).toISOString();


/* =========================================================================================
 * Freigaben je Eintrag (Altversion CMX Projects)
 * ======================================================================================= */

export type GrantLevel = 'read' | 'comment' | 'edit' | 'manage';
export const GRANT_RANK: Record<GrantLevel, number> = { read: 1, comment: 2, edit: 3, manage: 4 };
export const GRANT_LEVELS: GrantLevel[] = ['read', 'comment', 'edit', 'manage'];
export type GrantEntity = 'project' | 'task' | 'ticket';
/** Freigabe an einen Benutzer oder eine organisatorische Gruppe (Nachschlagetabelle „Projektgruppen“). */
export interface RecordGrant {
  subjectType: 'user' | 'group';
  subjectId: Id;
  level: GrantLevel;
}
const rankLevel = (n: number): GrantLevel | null => (n >= 4 ? 'manage' : n === 3 ? 'edit' : n === 2 ? 'comment' : n === 1 ? 'read' : null);

/**
 * Zugriffsstufe eines Benutzers (gleiche Regel wie die SQL-Funktion record_level):
 * Administration und Verantwortliche (auch des Projekts) → verwalten; ohne Freigaben in der Kette Projekt → Eintrag
 * offen (verwalten); sonst höchste Stufe aus eigenen und Projekt-Freigaben (Benutzer oder Gruppenmitgliedschaft).
 */
export function recordAccess(
  user: { id: Id; role: string },
  rec: { responsibleUserId: Id | null },
  own: RecordGrant[] | undefined,
  project: { responsibleUserId: Id | null; grants: RecordGrant[] | undefined } | null,
  groupsOfUser: Id[],
): GrantLevel | null {
  if (user.role === 'admin' || rec.responsibleUserId === user.id || project?.responsibleUserId === user.id) return 'manage';
  const level = (list: RecordGrant[] | undefined) =>
    !list?.length ? null : Math.max(0, ...list.filter((g) => (g.subjectType === 'user' ? g.subjectId === user.id : groupsOfUser.includes(g.subjectId))).map((g) => GRANT_RANK[g.level]));
  const a = level(own);
  const b = level(project?.grants);
  if (a === null && b === null) return 'manage';
  return rankLevel(Math.max(a ?? 0, b ?? 0));
}

/* =========================================================================================
 * PDF-Signatur mit eigenem Zertifikat (Altversion 3.4)
 * ======================================================================================= */
export interface SigningCertificate {
  subject: string;
  serial: string;
  notBefore: IsoDateTime;
  notAfter: IsoDateTime;
  /** SHA-256 des Zertifikats (zum Abgleich durch Empfänger) */
  fingerprint: string;
  /** Zertifikat im PEM-Format zum Weitergeben (öffentlich, ohne Schlüssel) */
  pem: string;
  createdAt: IsoDateTime;
}
export interface SigningStatus {
  certificate: SigningCertificate | null;
  /** Beleg-PDFs werden beim Erzeugen signiert */
  enabled: boolean;
}
