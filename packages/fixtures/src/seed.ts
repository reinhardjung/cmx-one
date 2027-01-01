/**
 * Deterministische, synthetische Testdaten (keine echten Personen, Domains auf .example.invalid).
 * Grundlage für reproduzierbare UI-, E2E- und visuelle Tests.
 */
import type {
  Address,
  Article,
  BankAccount,
  Contact,
  ContactPerson,
  FileRecord,
  Instance,
  InventoryDevice,
  InventoryHandover,
  InventoryItem,
  LookupType,
  LookupValue,
  PaymentTransaction,
  Project,
  Receipt,
  RecordMeta,
  Server,
  Snippet,
  SshPublicKey,
  Task,
  Ticket,
  UserSummary,
  Appointment,
  TimeEntry,
} from '@cmx/contracts';
import { DEFAULT_ADDRESS_BOOK_ID, normalizeLookupLabel, plainTextToHtml, type Agreement, type BudgetItem } from '@cmx/contracts';

const hex = (n: number, len: number) => n.toString(16).padStart(len, '0');
/** Deterministische UUID-v4-förmige ID: Segment 2 kodiert den Entitätstyp. */
export const sid = (entity: number, n: number) => `00000000-${hex(entity, 4)}-4000-8000-${hex(n, 12)}`;

export const SEED_AT = '2026-10-15T09:00:00.000Z';
export const USER_ADMIN = sid(1, 1);
export const USER_ALEX = sid(1, 2);
export const USER_KIM = sid(1, 3);

export const users: UserSummary[] = [
  { id: USER_ADMIN, displayName: 'Testbenutzer' },
  { id: USER_ALEX, displayName: 'Alex Sommer' },
  { id: USER_KIM, displayName: 'Kim Berger' },
];

const meta = (id: string, updatedAt = SEED_AT): RecordMeta => ({
  id,
  version: 1,
  createdAt: SEED_AT,
  updatedAt,
  createdBy: USER_ADMIN,
  updatedBy: USER_ADMIN,
  deletedAt: null,
  archived: false,
});

/* ---------------------------------------------------------------- Nachschlagewerte */
let lk = 0;
const lookupDefs: Array<[LookupType, string[]]> = [
  ['contact.category', ['Lieferant', 'Reseller', 'Kunde', 'Mitarbeiter']],
  ['contact.level', ['A', 'B', 'C']],
  ['contact.legalForm', ['AG', 'GmbH', 'Einzelunternehmen', 'Verein', 'Stiftung', 'Genossenschaft']],
  ['contact.salutation', ['Frau', 'Herr', 'Divers']],
  ['contact.relationType', ['Mitarbeitende', 'Geschäftsleitung', 'Ansprechperson', 'Partnerfirma']],
  ['contact.noteSubject', ['Meeting', 'Telefonat', 'E-Mail', 'Allgemein']],
  ['article.category', ['Hosting', 'Dienstleistung', 'Support']],
  ['article.type', ['Abonnement', 'Einmalig']],
  ['article.brand', ['CMX']],
  ['article.unit', ['Stück', 'Stunde', 'Monat', 'Jahr']],
  ['inventory.category', ['Notebook', 'Monitor', 'Server', 'Netzwerk', 'Zubehör']],
  ['inventory.subcategory', ['Arbeitsplatz', 'Rack', 'Mobil']],
  ['inventory.tag', ['Produktion', 'Test', 'Kritisch']],
  ['inventory.manufacturer', ['Lenovo', 'Dell', 'Apple', 'Ubiquiti']],
  ['inventory.condition', ['Neu', 'Gut', 'Gebraucht', 'Reparaturbedürftig']],
  ['inventory.os', ['Ubuntu 24.04 LTS', 'Windows 11', 'macOS']],
  ['instance.type', ['WordPress', 'Astro']],
  ['ticket.group', ['System', 'Mitarbeiter', 'Support']],
  ['server.provider', ['hosttech', 'Hetzner']],
  ['server.os', ['Ubuntu 24.04 LTS', 'Ubuntu 26.04 LTS']],
  ['inventory.location', ['Büro Zürich', 'Lager', 'Rechenzentrum']],
  ['file.tag', ['Foto', 'Entwurf', 'Projekt', 'Vertrag']],
  ['project.group', ['Kundenprojekte', 'Intern']],
  // Am Ende angehängt, damit bestehende Seed-IDs stabil bleiben
  ['contact.channelPurpose', ['Geschäftlich', 'Privat', 'Sonstige', 'Rechnung']],
  ['contact.messenger', ['WhatsApp', 'Signal', 'Telegram', 'Matrix', 'Skype']],
  ['contact.social', ['LinkedIn', 'X', 'Facebook', 'Instagram', 'Mastodon']],
  ['article.size', ['1TB', '512GB', '8GB', '16GB', '100GB', '300GB']],
  ['article.color', ['schwarz', 'weiss', 'silber', 'rot', 'grün', 'blau']],
  ['receipt.vatRate', ['0 %', '2,6 %', '3,8 %', '8,1 %']],
  ['receipt.paymentTerms', ['Bis Ende Monat', '30 % bei Auftragsannahme, 40 % bei Abgabe, 30 % bei Abnahme', '50 % bei Auftragsannahme, 50 % bei Auftragsabgabe']],
  ['receipt.paymentMethod', ['Bank', 'Bar', 'Kreditkarte', 'TWINT']],
  ['receipt.paymentReason', ['Vollzahlung', 'Anzahlung', 'Teilzahlung', 'Restzahlung', 'Rückerstattung', 'Verrechnung mit Gutschrift']],
  // Altversion: konfigurierbare Status (Startwerte = bisherige feste Status)
  ['project.status', ['Geplant', 'In Arbeit', 'Abgeschlossen', 'Pausiert']],
  ['project.taskStatus', ['Offen', 'In Arbeit', 'Abgeschlossen']],
  ['project.ticketStatus', ['Offen', 'In Bearbeitung', 'Wartet', 'Abgeschlossen']],
  // Artikelkategorien je Art (16.12.2026)
  ['article.category', ['Hardware', 'Software', 'Büromaterial', 'Beratung', 'Programmierung', 'Schulung', 'Wartung', 'Administration']],
  // Online-Shop (20.12.2026): Versandarten
  ['article.shipping', ['Post', 'DPD']],
  // Wissen und SLAs (20.12.2026)
  ['ticket.slaLevel', ['Standard']],
  ['ticket.knowledgeCategory', ['E-Mail', 'Geräte', 'Konto und Zugang', 'Allgemein']],
];
const LEVEL_TEXT: Record<string, string> = {
  A: 'Sehr guter Kunde',
  B: 'Angenehmer Kunde',
  C: 'Ausbaufähig',
};
export const lookups: LookupValue[] = lookupDefs.flatMap(([type, labels]) =>
  labels.map((label, i) => ({ id: sid(2, ++lk), type, label, normalized: normalizeLookupLabel(label), sortOrder: i, active: true, description: type === 'contact.level' ? LEVEL_TEXT[label] ?? '' : '' })),
);
export const lk$ = (type: LookupType, label: string) => lookups.find((l) => l.type === type && l.label === label)!.id;
// Altversion: Grundbedeutung der Status (Reihenfolge wie oben)
for (const [type, cats] of [['project.status', ['planned', 'in_progress', 'done', 'on_hold']], ['project.taskStatus', ['open', 'in_progress', 'done']], ['project.ticketStatus', ['open', 'in_progress', 'waiting', 'closed']]] as const)
  lookups.filter((l) => l.type === type).forEach((l, i) => (l.category = cats[i]));
// Artikelkategorien: Art (ohne Zuordnung = für beide)
const ARTICLE_CATEGORY_KIND: Record<string, 'product' | 'service'> = { Hardware: 'product', Software: 'product', Büromaterial: 'product', Beratung: 'service', Programmierung: 'service', Schulung: 'service', Support: 'service', Wartung: 'service', Administration: 'service' };
lookups.filter((l) => l.type === 'article.category' && ARTICLE_CATEGORY_KIND[l.label]).forEach((l) => (l.category = ARTICLE_CATEGORY_KIND[l.label]));
/** Konfigurierter Startstatus zu einer Grundbedeutung */
const st$ = (type: 'project.status' | 'project.taskStatus' | 'project.ticketStatus', category: string) => lookups.find((l) => l.type === type && l.category === category)!.id;
// Altversion: Unterkategorien gehören zu einer Kategorie
for (const [sub, cat] of [['Arbeitsplatz', 'Notebook'], ['Mobil', 'Notebook'], ['Rack', 'Server']] as const) lookups.find((l) => l.type === 'inventory.subcategory' && l.label === sub)!.parentId = lk$('inventory.category', cat);

/* ---------------------------------------------------------------- Kontakte */
const addr = (n: number, p: Partial<Address>): Address => ({
  id: sid(31, n),
  kind: 'business',
  isDelivery: false,
  street: '',
  houseNumber: '',
  addition: '',
  poBox: '',
  postalCode: '',
  city: '',
  countryCode: 'CH',
  region: '',
  label: '',
  latitude: null,
  longitude: null,
  ...p,
});

const person = (n: number, p: Partial<ContactPerson>): ContactPerson => ({
  id: sid(32, n),
  isDefault: true,
  salutationId: null,
  firstName: '',
  lastName: '',
  jobTitle: '',
  department: '',
  role: '',
  greeting: '',
  birthday: null,
  label: '',
  channels: [],
  ...p,
});

const baseContact = (): Omit<Contact, keyof RecordMeta> => ({
  kind: 'person',
  displayName: '',
  firstName: '',
  lastName: '',
  companyName: '',
  legalFormId: null,
  website: '',
  foundedOn: null,
  customerSince: null,
  customerNumber: '',
  hrId: '',
  status: 'active',
  isMe: false,
  isOwnCompany: false,
  vatNumber: '',
  logoFileId: null,
  photoFileId: null,
  organizationId: null,
  channels: [],
  persons: [],
  addresses: [],
  relations: [],
  categoryIds: [],
  levelId: null,
  projectIds: [],
  activities: [],
  notes: [],
  fileIds: [],
  customFields: [],
  addressBookId: DEFAULT_ADDRESS_BOOK_ID,
  responsibleUserId: USER_ADMIN,
});

export const ORG = {
  atelier: sid(3, 101),
  bergwerk: sid(3, 102),
  nordlicht: sid(3, 103),
  garten: sid(3, 104),
  buero: sid(3, 105),
  eigener: sid(3, 106),
};

const orgs: Array<[string, string, string, string, string, string]> = [
  [ORG.atelier, 'Atelier Nord', 'GmbH', 'Seestrasse', '12', '8002 Zürich'],
  [ORG.bergwerk, 'Bergwerk Studio', 'AG', 'Bahnhofstrasse', '3', '8049 Zürich'],
  [ORG.nordlicht, 'Nordlicht', 'GmbH', 'Mühleweg', '8', '3011 Bern'],
  [ORG.garten, 'Gartenraum', 'Einzelunternehmen', 'Rosenweg', '21', '4051 Basel'],
  [ORG.buero, 'Büro Blau', 'AG', 'Limmatquai', '50', '8001 Zürich'],
  [ORG.eigener, 'Eigener Betrieb', 'GmbH', 'Werkstrasse', '5', '8049 Zürich'],
];

const people: Array<[string, string, string, string, string, string]> = [
  ['Alex', 'Sommer', ORG.atelier, 'alex@atelier.example.invalid', '+41 44 555 01 10', 'Kunde'],
  ['Kim', 'Berger', ORG.bergwerk, 'kim@bergwerk.example.invalid', '+41 44 555 01 11', 'Kunde'],
  ['Nico', 'Meier', ORG.nordlicht, 'nico@nordlicht.example.invalid', '+41 44 555 01 15', 'Kunde'],
  ['Robin', 'Baum', ORG.garten, 'robin@garten.example.invalid', '+41 44 555 01 13', 'Kunde'],
  ['Sam', 'Winter', ORG.buero, 'sam@buero.example.invalid', '+41 44 555 01 12', 'Kunde'],
  ['Toni', 'Fischer', ORG.eigener, 'toni@intern.example.invalid', '+41 44 555 01 14', 'Mitarbeiter'],
];

export const contacts: Contact[] = [
  ...people.map(([first, last, org, email, phone, cat], i): Contact => ({
    ...meta(sid(3, i + 1), `2026-10-${String(20 + i).padStart(2, '0')}T10:00:00.000Z`),
    ...baseContact(),
    kind: 'person',
    displayName: `${first} ${last}`,
    firstName: first,
    lastName: last,
    organizationId: org,
    isMe: i === 5,
    categoryIds: [lk$('contact.category', cat)],
    persons: [
      person(i + 1, {
        firstName: first,
        lastName: last,
        salutationId: lk$('contact.salutation', i % 2 ? 'Herr' : 'Frau'),
        greeting: `Liebe:r ${first}`,
        birthday: `198${i}-0${(i % 9) + 1}-1${i}`,
        channels: [
          { id: sid(33, i * 2 + 1), type: 'email', value: email, isDefault: true, label: 'Geschäftlich', portal: false },
          { id: sid(33, i * 2 + 2), type: 'phone', value: phone, isDefault: true, label: i % 3 === 2 ? 'Privat' : 'Geschäftlich', portal: false },
        ],
      }),
    ],
  })),
  ...orgs.map(([id, name, lf, street, no, plzCity], i): Contact => {
    const [plz, city] = [plzCity.slice(0, 4), plzCity.slice(5)];
    return {
      ...meta(id),
      ...baseContact(),
      kind: 'organization',
      displayName: name,
      companyName: name,
      legalFormId: lk$('contact.legalForm', lf),
      website: `https://${name.toLowerCase().replace(/[^a-z]/g, '')}.example.invalid`,
      customerNumber: id === ORG.eigener ? '' : `K-${1000 + i}`,
      // Rechnung ENT-02 vom 02.11.2026 → Kunde seit (Regel „erste Rechnung“, 17.12.2026)
      customerSince: id === ORG.bergwerk ? '2026-11-02' : null,
      isOwnCompany: id === ORG.eigener,
      vatNumber: id === ORG.eigener ? 'CHE-123.456.789 MWST' : '',
      categoryIds: [lk$('contact.category', id === ORG.eigener ? 'Mitarbeiter' : 'Kunde')],
      levelId: lk$('contact.level', i % 2 ? 'B' : 'A'),
      // G11: allgemeine Kontaktdaten der Organisation (Beispiel)
      channels:
        id === ORG.bergwerk
          ? [
              { id: sid(34, 1), type: 'phone', value: '+41 44 555 02 00', isDefault: true, label: 'Geschäftlich', portal: false },
              { id: sid(34, 2), type: 'email', value: 'zentrale@bw-studio.example.invalid', isDefault: true, label: 'Geschäftlich', portal: false },
            ]
          : [],
      addresses: [
        addr(i * 2 + 1, { street, houseNumber: no, postalCode: plz, city, label: 'Hauptsitz' }),
        ...(id === ORG.bergwerk
          ? [addr(i * 2 + 2, { kind: 'billing', street: 'Postgasse', houseNumber: '7', postalCode: '8049', city: 'Zürich', label: 'Buchhaltung' })]
          : []),
      ],
    };
  }),
];
// Personen sollen in der Standardliste (6 Einträge wie Referenz) erscheinen; Organisationen sind über Filter „Art“ sichtbar.

/* ---------------------------------------------------------------- Artikel */
const variant = (n: number, number: string, vk: number, unit: string): Article['variants'][number] => ({
  id: sid(41, n),
  isDefault: true,
  name: '',
  number,
  quantity: null,
  size: '',
  color: '',
  unitId: lk$('article.unit', unit),
  purchasePrice: null,
  effort: null,
  salesPrice: vk,
  costPrice: null,
  status: 'available',
  receiptDescription: '',
  onlineShop: n !== 2,
  parts: [],
  partsPrice: 'calculated',
  bookingUsers: [],
});

const article = (n: number, title: string, number: string, cat: string, desc: string, vk: number, unit: string, kind: Article['kind']): Article => ({
  ...meta(sid(4, n)),
  title,
  number,
  description: plainTextToHtml(desc),
  kind,
  billing: unit === 'Stunde' ? 'effort' : unit === 'Monat' ? 'subscription' : 'once',
  billingUnit: unit === 'Stunde' ? 'hour' : unit === 'Monat' ? 'month' : null,
  currency: 'CHF',
  vatPercent: null,
  active: true,
  imageFileId: null,
  categoryIds: [lk$('article.category', cat)],
  typeIds: [],
  brandId: null,
  digital: false,
  shippingMethodId: null,
  shippingCost: null,
  slaLevelId: null,
  structure: 'variants',
  variants: [variant(n, number, vk, unit)],
  suppliers: [],
  fileIds: [],
  pageEnabled: false,
  bookingMinutes: null,
  bookingMeet: false,
  bookingOpen: false,
  bookingUserIds: [],
  publicFileIds: [],
  links: [],
  notes: [],
  customFields: [],
  responsibleUserId: USER_ADMIN,
});

export const articles: Article[] = [
  article(1, 'Managed Hosting', 'A-110', 'Hosting', 'Monatliche Betreuung einer Website.', 49, 'Monat', 'service'),
  article(2, 'Support-Stunde', 'A-100', 'Dienstleistung', 'Technische Betreuung nach Aufwand.', 140, 'Stunde', 'service'),
  article(3, 'Wartung', 'A-120', 'Support', 'Regelmässige Aktualisierung und Kontrolle.', 90, 'Monat', 'service'),
];

/* ---------------------------------------------------------------- Projekte */
export const PROJ = { archiv: sid(6, 1), umzug: sid(6, 2), portal: sid(6, 3), website: sid(6, 4) };
const project = (id: string, name: string, status: Project['status'], resp: string, progress: number, start: string, due: string, contactId: string, extra: Partial<Pick<Project, 'priority' | 'estimateMinutes' | 'participantIds' | 'responsibleGroups'>> = {}): Project => ({
  ...meta(id),
  name,
  description: '',
  status,
  statusId: st$('project.status', status),
  progress,
  startDate: start,
  dueDate: due,
  contactId,
  groupId: lk$('project.group', contactId === ORG.eigener ? 'Intern' : 'Kundenprojekte'),
  responsibleUserId: resp,
  fileIds: [],
  priority: 'normal',
  estimateMinutes: 0,
  billingMode: 'effort',
  fixedPrice: null,
  participantIds: [],
  responsibleGroups: [],
  ...extra,
});
export const projects: Project[] = [
  project(PROJ.archiv, 'Archiv aufräumen', 'planned', USER_ADMIN, 15, '2026-11-02', '2026-11-13', ORG.eigener, { priority: 'low', estimateMinutes: 240 }),
  project(PROJ.umzug, 'Büro-Umzug', 'done', USER_ALEX, 100, '2026-10-01', '2026-11-17', ORG.buero),
  project(PROJ.portal, 'Kundenportal', 'in_progress', USER_KIM, 43, '2026-10-12', '2026-11-09', ORG.bergwerk, { priority: 'high', estimateMinutes: 2400, participantIds: [USER_ALEX], responsibleGroups: ['cmx-projekte'] }),
  project(PROJ.website, 'Website Atelier', 'in_progress', USER_ALEX, 72, '2026-10-05', '2026-11-05', ORG.atelier),
];

/* ---------------------------------------------------------------- Belege */
const POSTAL: Record<number, [string, string]> = {
  1: [sid(31, 1), 'Atelier Nord GmbH\nSeestrasse 12\nCH 8002 Zürich'],
  2: [sid(31, 4), 'Bergwerk Studio AG\nPostgasse 7\nCH 8049 Zürich'],
};
const receipt = (n: number, subject: string, number: string, contactId: string, status: Receipt['status'], intro: string): Receipt => ({
  ...meta(sid(5, n)),
  area: 'sales',
  type: n === 1 ? 'quote' : 'invoice',
  origin: 'created',
  originalFileId: null,
  vatIncluded: false,
  manualAmount: null,
  assignedPayments: [],
  templateReceiptId: null,
  recurringTemplate: false,
  subject,
  number,
  introText: intro,
  projectId: n === 1 ? PROJ.website : PROJ.portal,
  contactId,
  billingAddressId: POSTAL[n]![0],
  postalAddress: POSTAL[n]![1],
  positions: [
    { id: sid(51, n * 10 + 1), kind: 'section', title: 'Leistungen', articleId: null, variantId: null, articleNumber: '', serverId: null, instanceId: null, quantity: null, unitPrice: null, discountPercent: null, discountAmount: null, unitId: null, timeEntryId: null, workItemId: null, fixedProjectId: null, vatPercent: null, note: '', parts: [], showParts: false, partsCalculated: false },
    { id: sid(51, n * 10 + 2), kind: 'article', title: 'Managed Hosting', articleId: sid(4, 1), variantId: sid(41, 1), articleNumber: 'A-110', serverId: null, instanceId: null, quantity: 12, unitPrice: 49, discountPercent: null, discountAmount: null, unitId: null, timeEntryId: null, workItemId: null, fixedProjectId: null, vatPercent: 8.1, note: '', parts: [], showParts: false, partsCalculated: false },
    { id: sid(51, n * 10 + 3), kind: 'server', title: '', articleId: null, variantId: null, articleNumber: '', serverId: sid(7, 2), instanceId: null, quantity: 1, unitPrice: 120, discountPercent: null, discountAmount: null, unitId: null, timeEntryId: null, workItemId: null, fixedProjectId: null, vatPercent: 8.1, note: '', parts: [], showParts: false, partsCalculated: false },
  ],
  receiptDate: '2026-11-02',
  dueDate: '2026-12-02',
  validUntil: null,
  servicePeriod: '2026-11',
  filingYear: null,
  serviceFrom: null,
  serviceTo: null,
  currency: 'CHF',
  bankAccountId: sid(8, 1),
  qrStandard: 'auto',
  paidOn: null,
  paymentStatus: 'not_recorded',
  paymentMethod: '',
  paymentReason: '',
  paymentTerms: 'Zahlbar innert 30 Tagen netto.',
  status,
  partialPayments: [],
  fileIds: [],
  notes: [],
  responsibleUserId: USER_ADMIN,
});
export const receipts: Receipt[] = [
  receipt(1, 'Website-Konzept', 'ENT-01', ORG.atelier, 'draft', 'Besprechungsgrundlage.'),
  receipt(2, 'Hosting Übersicht', 'ENT-02', ORG.bergwerk, 'review', 'Leistungsübersicht zur Abstimmung.'),
];

/* ---------------------------------------------------------------- Zahlungen */
export const bankAccounts: BankAccount[] = [
  { ...meta(sid(8, 1)), label: 'Geschäftskonto', bankName: 'Testbank Zürich', iban: 'CH93 0076 2011 6238 5295 7', currency: 'CHF', holder: 'Eigener Betrieb GmbH', active: true, isDefault: true, sepaEnabled: true, bic: 'CMXTCHZZXXX' },
  // Offizielles Beispiel der Swiss Payment Standards für eine QR-IBAN (Institut 31999)
  { ...meta(sid(8, 2)), label: 'QR-Konto', bankName: 'Testbank QR', iban: 'CH44 3199 9123 0008 8901 2', currency: 'CHF', holder: 'Eigener Betrieb GmbH', active: true, isDefault: false, sepaEnabled: false, bic: '' },
];
export const transactions: PaymentTransaction[] = [];

/* ---------------------------------------------------------------- Server & Instanzen */
/** Hosting (16.12.2026): Demo-Server mit Status „Bereit“ für Astro und WordPress (Bergwerk Apps) */
export const HOSTING_READY_SERVERS = [{ id: sid(7, 2), capabilities: ['astro', 'wordpress'], os: 'ubuntu 24.04', version: '1.0.0' }];
const server = (n: number, name: string, status: Server['status'], ram: number, disk: number, contactId: string): Server => ({
  ...meta(sid(7, n)),
  name,
  status,
  hostname: `node-${n}.example.invalid`,
  ipAddress: `192.0.2.${10 + n}`,
  os: 'Ubuntu 24.04 LTS',
  ramUsagePercent: ram,
  diskUsagePercent: disk,
  contactId,
  sshKeyIds: [sid(9, 1)],
  notes: [],
  responsibleUserId: USER_ADMIN,
  sshPort: 22,
  sshUser: 'cmx',
  provider: n === 6 ? 'Eigenes Rechenzentrum' : 'Hetzner',
  tags: n === 5 ? ['staging'] : ['produktiv'],
  external: false,
});
export const servers: Server[] = [
  server(6, 'Archiv', 'active', 19, 63, ORG.eigener),
  server(1, 'Atelier Web', 'active', 46, 27, ORG.atelier),
  server(2, 'Bergwerk Apps', 'warning', 84, 76, ORG.bergwerk),
  server(3, 'Büro Cloud', 'active', 34, 41, ORG.buero),
  server(4, 'Interne Dienste', 'active', 52, 35, ORG.eigener),
  server(5, 'Staging', 'error', 94, 92, ORG.eigener),
];

const inst = (n: number, name: string, status: Instance['status'], serverN: number, app: string): Instance => ({
  ...meta(sid(10, n)),
  name,
  status,
  serverId: sid(7, serverN),
  domain: `projekt-${n}.example.invalid`,
  application: app,
  appVersion: '5.16',
  contactId: null,
  notes: [],
  responsibleUserId: USER_ADMIN,
  installPath: `/srv/projekt-${n}`,
  url: `https://projekt-${n}.example.invalid`,
  tags: [],
});
export const instances: Instance[] = [
  inst(7, 'Atelier Magazin', 'active', 1, 'Astro'),
  inst(1, 'Atelier Website', 'active', 1, 'Astro'),
  inst(2, 'Bergwerk Shop', 'warning', 2, 'Astro'),
  inst(6, 'Bildarchiv', 'active', 6, 'Nextcloud'),
  inst(3, 'Büro Intranet', 'active', 3, 'Nextcloud'),
  inst(8, 'Kundenbereich', 'active', 2, 'Astro'),
  inst(9, 'Projektseite', 'active', 3, 'Astro'),
  inst(4, 'Team Wiki', 'active', 4, 'Wiki'),
  inst(5, 'Website Staging', 'error', 5, 'Astro'),
];

export const snippets: Snippet[] = [
  { ...meta(sid(11, 1)), name: 'Dienststatus', scope: 'server', content: 'systemctl status nginx', contactId: null, responsibleUserId: null },
  { ...meta(sid(11, 2)), name: 'Speicherplatz prüfen', scope: 'general', content: 'df -h', contactId: null, responsibleUserId: null },
  { ...meta(sid(11, 3)), name: 'Build-Ausgabe auflisten', scope: 'instance', content: 'ls -la dist', contactId: null, responsibleUserId: null },
];

export const sshKeys: SshPublicKey[] = [
  {
    ...meta(sid(9, 1)),
    name: 'Testschlüssel',
    keyType: 'ssh-ed25519',
    fingerprint: 'SHA256:Fixture',
    fileName: 'id_ed25519.pub',
    publicKey: 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIFixtureFixtureFixtureFixtureFixture test@example.invalid',
    contactId: null,
    responsibleUserId: null,
  },
];

/* ---------------------------------------------------------------- Dateien */
const svg = (c1: string, c2: string) =>
  `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 48"><rect width="64" height="48" fill="${c1}"/><path d="M0 40 L22 18 L36 32 L46 24 L64 40 V48 H0Z" fill="${c2}"/></svg>`)}`;
const file = (n: number, name: string, mime: string, kb: number, area: FileRecord['area'], tag: string, mod: string, preview: string | null): FileRecord => ({
  ...meta(sid(12, n)),
  name,
  mimeType: mime,
  sizeBytes: Math.round(kb * 1024),
  area,
  folderId: null,
  tagIds: [lk$('file.tag', tag)],
  links: [],
  uploadedAt: '2026-10-15T09:00:00.000Z',
  modifiedAt: mod,
  previewUrl: preview,
  revision: 1,
  documentTypeId: null,
  correspondent: '',
  documentDate: null,
  description: '',
});
export const files: FileRecord[] = [
  file(1, 'Abendlicht.svg', 'image/svg+xml', 5.7, 'images', 'Foto', '2026-10-24T09:00:00.000Z', svg('#c4b5fd', '#7c3aed')),
  file(2, 'Alpen am Morgen.svg', 'image/svg+xml', 3.3, 'images', 'Foto', '2026-10-26T09:00:00.000Z', svg('#bfdbfe', '#2563eb')),
  file(3, 'Angebotsentwurf.pdf', 'application/pdf', 98.4, 'business', 'Entwurf', '2026-10-24T09:00:00.000Z', null),
  file(4, 'Architektur.svg', 'image/svg+xml', 8, 'images', 'Foto', '2026-10-22T09:00:00.000Z', svg('#bbf7d0', '#15803d')),
  file(5, 'Bergsee.svg', 'image/svg+xml', 4.5, 'images', 'Foto', '2026-10-25T08:00:00.000Z', svg('#a7f3d0', '#0f766e')),
  file(6, 'Besprechungsnotizen.pdf', 'application/pdf', 80.5, 'projects', 'Projekt', '2026-10-25T08:00:00.000Z', null),
  file(7, 'Checkliste.pdf', 'application/pdf', 152.3, 'projects', 'Projekt', '2026-10-21T09:00:00.000Z', null),
  file(8, 'Leistungsübersicht.pdf', 'application/pdf', 134.4, 'business', 'Projekt', '2026-10-22T09:00:00.000Z', null),
  file(9, 'Neues Erscheinungsbild.svg', 'image/svg+xml', 10.4, 'images', 'Entwurf', '2026-10-20T09:00:00.000Z', svg('#bae6fd', '#0369a1')),
  file(10, 'Projektfarben.svg', 'image/svg+xml', 11.5, 'images', 'Entwurf', '2026-10-19T09:00:00.000Z', svg('#d9f99d', '#4d7c0f')),
  file(11, 'Waldweg.svg', 'image/svg+xml', 6.8, 'images', 'Foto', '2026-10-23T09:00:00.000Z', svg('#bbf7d0', '#166534')),
  file(12, 'Winterlandschaft.svg', 'image/svg+xml', 9.2, 'images', 'Foto', '2026-10-21T09:00:00.000Z', svg('#e9d5ff', '#6d28d9')),
  file(13, 'Teamfoto.svg', 'image/svg+xml', 7.1, 'images', 'Foto', '2026-10-18T09:00:00.000Z', svg('#fde68a', '#b45309')),
  file(14, 'Rahmenvertrag.pdf', 'application/pdf', 210.2, 'office', 'Vertrag', '2026-10-17T09:00:00.000Z', null),
  file(15, 'Support-Protokoll.pdf', 'application/pdf', 44.0, 'support', 'Projekt', '2026-10-16T09:00:00.000Z', null),
  file(16, 'Kundenmail.eml', 'message/rfc822', 12.0, 'emails', 'Projekt', '2026-10-16T09:00:00.000Z', null),
];

/* ---------------------------------------------------------------- Aufgaben & Tickets */
const task = (n: number, title: string, status: Task['status'], prio: Task['priority'], projectId: string | null, start: string, due: string, resp: string | null): Task => ({
  ...meta(sid(13, n)),
  title,
  description: '',
  status,
  statusId: st$('project.taskStatus', status),
  priority: prio,
  projectId,
  startDate: start,
  dueDate: due,
  progress: status === 'done' ? 100 : 0,
  responsibleUserId: resp,
  timeSpentMinutes: 0,
  parentTaskId: null,
  isMilestone: false,
  dependsOnIds: [],
  estimateMinutes: 0,
  participantIds: [],
  responsibleGroups: [],
});
export const tasks: Task[] = [
  task(1, 'Inhalte migrieren', 'open', 'normal', PROJ.website, '2026-11-20', '2026-11-30', USER_ADMIN),
  task(2, 'Rollen abstimmen', 'in_progress', 'high', PROJ.portal, '2026-11-16', '2026-11-27', USER_KIM),
  task(3, 'Kisten beschriften', 'done', 'low', PROJ.umzug, '2026-10-20', '2026-10-28', USER_ALEX),
  task(4, 'Altdaten sichten', 'open', 'normal', PROJ.archiv, '2026-11-24', '2026-12-04', USER_ADMIN),
];
// G26: erfasste Zeit = Summe der Zeiteinträge (siehe timeEntries)
tasks[0]!.timeSpentMinutes = 90;
tasks[1]!.timeSpentMinutes = 60;
tasks[0]!.estimateMinutes = 240;
tasks[1]!.estimateMinutes = 120;

export const tickets: Ticket[] = [
  {
    ...meta(sid(14, 1)),
    subject: 'Zertifikat läuft ab',
    description: 'Das TLS-Zertifikat der Staging-Instanz läuft in 10 Tagen ab.',
    status: 'open',
    statusId: st$('project.ticketStatus', 'open'),
    priority: 'high',
    contactId: ORG.eigener,
    projectId: null,
    // G32: betrifft den Server „Staging“
    serverId: sid(7, 5),
    fileIds: [],
    responsibleUserId: USER_ADMIN,
    timeSpentMinutes: 0,
    dueDate: '2026-12-15',
  },
  {
    ...meta(sid(14, 2)),
    subject: 'Neues Postfach',
    description: 'Bitte ein Postfach für die Buchhaltung einrichten.',
    status: 'closed',
    statusId: st$('project.ticketStatus', 'closed'),
    priority: 'normal',
    contactId: ORG.bergwerk,
    projectId: PROJ.portal,
    serverId: null,
    fileIds: [],
    responsibleUserId: USER_KIM,
    timeSpentMinutes: 45,
    dueDate: null,
  },
];
// Altversion: Ticketnummer T-000001 (Backend vergibt sie selbst; hier für die Frontend Edition)
tickets.forEach((t, i) => {
  t.sla = null; // SLA berechnet nur der Server (Regel 84)
  t.number = `T-${String(i + 1).padStart(6, '0')}`;
  t.groupId = t.groupId ?? null; // Ticketgruppe (1.0.14), Server liefert null
});

/* ---------------------------------------------------------------- G25 Termine, G26 Zeiterfassung */
export const appointments: Appointment[] = [
  {
    ...meta(sid(18, 1)),
    title: 'Kick-off Kundenportal',
    description: 'Rollen und nächste Schritte besprechen.',
    location: 'Bergwerk Studio, Zürich',
    allDay: false,
    startDate: '2026-11-26',
    startTime: '14:00',
    endDate: '2026-11-26',
    endTime: '15:30',
    userIds: [USER_ADMIN, USER_KIM],
    contactIds: [sid(3, 2)],
    contactId: ORG.bergwerk,
    projectId: PROJ.portal,
    meetingId: null,
    reminderMinutes: 30,
  },
  {
    ...meta(sid(18, 2)),
    title: 'Workshop Website',
    description: '',
    location: '',
    allDay: true,
    startDate: '2026-11-30',
    startTime: '',
    endDate: '2026-12-01',
    endTime: '',
    userIds: [USER_ALEX],
    contactIds: [],
    contactId: ORG.atelier,
    projectId: PROJ.website,
    meetingId: null,
    reminderMinutes: null,
  },
];

const te = (n: number, userId: string, date: string, minutes: number, description: string, billable: boolean, rate: number | null, target: Partial<Pick<TimeEntry, 'taskId' | 'ticketId' | 'projectId'>>): TimeEntry => ({
  ...meta(sid(19, n)),
  userId,
  date,
  minutes,
  description,
  billable,
  rate,
  taskId: null,
  ticketId: null,
  projectId: null,
  ...target,
  runningSince: null,
  receiptId: null,
});
export const timeEntries: TimeEntry[] = [
  te(1, USER_ADMIN, '2026-11-24', 90, 'Inhalte gesichtet', true, 150, { taskId: sid(13, 1) }),
  te(2, USER_KIM, '2026-11-25', 60, 'Workshop Rollen', true, 150, { taskId: sid(13, 2) }),
  te(3, USER_KIM, '2026-11-10', 45, 'Postfach eingerichtet', false, null, { ticketId: sid(14, 2) }),
  te(4, USER_ADMIN, '2026-11-20', 30, 'Abstimmung mit Kunde', true, null, { projectId: PROJ.website }),
];

/* ---------------------------------------------------------------- Inventar */
const inv = (n: number, name: string, cat: string, manu: string, model: string, serial: string, status: InventoryItem['partStatus'], deviceId: string | null, extra: Partial<InventoryItem> = {}): InventoryItem => ({
  ...meta(sid(15, n)),
  inventoryNumber: `INV-${String(n).padStart(5, '0')}`,
  name,
  categoryId: lk$('inventory.category', cat),
  subcategoryId: null,
  manufacturerId: lk$('inventory.manufacturer', manu),
  model,
  serialNumber: serial,
  description: '',
  conditionId: lk$('inventory.condition', 'Gut'),
  partStatus: status,
  purchaseDate: null,
  purchasePrice: null,
  supplierContactId: null,
  warrantyUntil: null,
  fileIds: [],
  articleId: null,
  contactId: null,
  locationId: lk$('inventory.location', 'Büro Zürich'),
  assignedToUserId: null,
  responsibleUserId: USER_ADMIN,
  tags: [],
  notes: [],
  diskCount: null,
  sizeGb: null,
  osId: null,
  ipAddress: '',
  deviceId,
  ...extra,
});
export const DEVICE_1 = sid(16, 1);
export const inventory: InventoryItem[] = [
  inv(1, 'Notebook Arbeitsplatz 1', 'Notebook', 'Lenovo', 'ThinkPad T14', 'SN-T14-0001', 'lent', DEVICE_1, { diskCount: 1, sizeGb: 512, osId: lk$('inventory.os', 'Ubuntu 24.04 LTS'), contactId: sid(3, 6), purchaseDate: '2024-12-10', purchasePrice: 1490, warrantyUntil: '2026-12-10' }),
  inv(2, 'Monitor 27"', 'Monitor', 'Dell', 'U2724D', 'SN-U27-0002', 'lent', DEVICE_1, { contactId: sid(3, 6) }),
  inv(3, 'Netzteil 65 W', 'Zubehör', 'Lenovo', 'USB-C 65W', 'SN-PSU-0003', 'stock', null),
  inv(4, 'Access Point', 'Netzwerk', 'Ubiquiti', 'U6 Lite', 'SN-AP-0004', 'defective', null, { ipAddress: '192.0.2.40' }),
];
export const devices: InventoryDevice[] = [{ ...meta(DEVICE_1), setNumber: 'DV-26-0001', name: 'Arbeitsplatz Toni', description: 'Notebook mit Monitor', componentIds: [sid(15, 1), sid(15, 2)] }];
// Kachel „Interne Notizen“ (Regel 106): leer, wie der Server sie liefert
for (const x of [...projects, ...tasks, ...tickets, ...devices, ...snippets, ...bankAccounts]) x.notes = [];
for (const x of [...devices, ...bankAccounts]) x.responsibleUserId = null;
export const handovers: InventoryHandover[] = [
  {
    ...meta(sid(17, 1)),
    kind: 'issue',
    deviceId: DEVICE_1,
    itemIds: [sid(15, 1), sid(15, 2)],
    contactId: sid(3, 6),
    userId: null,
    plannedDate: '2026-10-14',
    actualDate: '2026-10-15',
    performedByUserId: USER_ADMIN,
    accessories: 'Netzteil, Tasche',
    note: '',
  },
];

/** Verträge und Abos (20.12.2026): ein jährlicher Vertrag mit Jahresrabatt (12 für 11) */
export const agreements: Agreement[] = [
  {
    ...meta(sid(60, 1)),
    number: 'VT-26-0001',
    title: 'Managed Hosting',
    contactId: sid(3, 1),
    positions: [{ id: sid(61, 1), title: 'Managed Hosting', articleId: sid(4, 1), quantity: 1, monthlyPrice: 49, vatPercent: null }],
    interval: 'year',
    freeMonths: 1,
    discountPercent: 0,
    startDate: '2026-01-01',
    noticeMonths: 3,
    cancelledOn: null,
    endDate: null,
    nextInvoiceDate: '2027-01-01',
    autoInvoice: true,
    autoSend: false,
    paymentDays: 30,
    notes: [],
    responsibleUserId: USER_ADMIN,
  },
];

/** Budgetposten (22.12.2026, Regel 114): je einer ohne Beleg, mit Kontakt und für alle übrigen Einnahmen */
const budget = (n: number, b: Partial<BudgetItem> & Pick<BudgetItem, 'title' | 'amount'>): BudgetItem => ({
  ...meta(sid(62, n)), kind: 'expense', category: '', interval: 'month', startDate: '2026-01-01', endDate: null, source: 'none', contactIds: [], notes: [], responsibleUserId: USER_ADMIN, ...b,
});
export const budgetItems: BudgetItem[] = [
  budget(1, { title: 'Miete Büro', category: 'Miete', amount: 2400 }),
  budget(2, { title: 'Wareneinkauf', category: 'Einkauf', amount: 800, source: 'rest' }),
  budget(3, { title: 'Versicherungen', category: 'Versicherung', amount: 1100, interval: 'quarter', startDate: '2026-02-28' }),
  budget(4, { title: 'Dienstleistungen', category: 'Verkauf', kind: 'income', amount: 5000, source: 'rest' }),
];
