/**
 * In-Memory-Datenhaltung des Mock-Adapters.
 * NUR für isolierte Entwicklung/Test (Modus „preview“/„test“). Wird im Produktionsbuild nicht gebündelt.
 *
 * Simuliert serverseitiges Verhalten: Transaktionen mit Rollback, optimistische Sperre, Rechteprüfung,
 * Papierkorb, Audit. Zustand liegt optional im sessionStorage (pro Browser-Tab, nie im Repo).
 */
import { DEFAULT_RECEIPT_MAIL, DEFAULT_RECEIPT_PRINT, DEFAULT_MODULE_COUNTRIES, completeArticle } from '@cmx/contracts';
import type {
  DisplayDevice, AuditEntry, LookupValue, Notification, Role, SystemSettings, UserPreferences, CustomFieldDefinition, CamtImport, BackupOverview, Credential, VaultItem, VaultFolder, RecordComment, TicketStatusChange, Folder } from '@cmx/contracts';
import * as seed from '@cmx/fixtures';

export interface MockControls {
  /** Künstliche Latenz in ms. */
  latency: number;
  /** Fehlersimulation: 'none' | 'lists' (Lesezugriffe schlagen fehl) | 'save' (Speichern schlägt fehl). */
  failure: 'none' | 'lists' | 'save';
  /** Leere Listen simulieren. */
  empty: boolean;
  /** Simulierte Rolle des angemeldeten Benutzers. */
  role: Role;
  /** Externe Dienste (Backup, Monitoring …) erreichbar? */
  servicesDown: boolean;
  /** Terminal nicht simulieren: Erreichbarkeit über das VPN prüfen (nur Tests) */
  terminal?: boolean;
  /** Angemeldet? (Mock-Anmeldung) */
  signedIn: boolean;
}

export const DEFAULT_CONTROLS: MockControls = {
  latency: 120,
  failure: 'none',
  empty: false,
  role: 'admin',
  servicesDown: false,
  signedIn: true,
};

export type MockNetscan = import('@cmx/contracts').Netscan & { linkToken: string; log: import('@cmx/contracts').NetscanEvent[] };
export type MockSitescan = import('@cmx/contracts').Sitescan & { now: Pick<import('@cmx/contracts').SitescanStatus, 'result' | 'log'> };
export type Collections = {
  contacts: typeof seed.contacts;
  articles: typeof seed.articles;
  receipts: typeof seed.receipts;
  agreements: import('@cmx/contracts').Agreement[];
  budgetItems: import('@cmx/contracts').BudgetItem[];
  netscans: MockNetscan[];
  webscans: import('@cmx/contracts').Webscan[];
  sitescans: MockSitescan[];
  mailscans: import('./spam').MockMailscan[];
  knowledge: import('@cmx/contracts').KnowledgeEntry[];
  bankAccounts: typeof seed.bankAccounts;
  transactions: typeof seed.transactions;
  inventory: typeof seed.inventory;
  devices: typeof seed.devices;
  handovers: typeof seed.handovers;
  files: typeof seed.files;
  projects: typeof seed.projects;
  tasks: typeof seed.tasks;
  tickets: typeof seed.tickets;
  appointments: typeof seed.appointments;
  timeEntries: typeof seed.timeEntries;
  workItems: import('@cmx/contracts').WorkItem[];
  servers: typeof seed.servers;
  instances: typeof seed.instances;
  snippets: typeof seed.snippets;
  sshKeys: typeof seed.sshKeys;
  credentials: Credential[];
};

export interface DbState {
  collections: Collections;
  lookups: LookupValue[];
  audit: AuditEntry[];
  notifications: Notification[];
  settings: SystemSettings;
  preferences: UserPreferences;
  customFields: CustomFieldDefinition[];
  camtImports: CamtImport[];
  /** PDF-Signatur (Mock): Zertifikat und Schlüssel nur im lokalen Testspeicher */
  signing?: { certB64: string; keyB64: string; enabled: boolean; subject: string; serial: string; notBefore: string; notAfter: string; fingerprint: string; createdAt: string };
  /** E-Mail-Versand (Mock): Einstellungen je Benutzer ohne Passwort, Versandaufträge ohne PDF-Inhalt (Übergabe simuliert) */
  mail?: Record<string, Omit<import('@cmx/contracts').MailSettings, 'configured'>>;
  deliveries?: (import('@cmx/contracts').ReceiptDelivery & { userId: string; requestId: string; fingerprint: string; /** Sofortversand mit Frist zum Abbrechen */ dueAt?: string })[];
  /** Bankbuchungen im Budget (Regel 115), je Zahlung */
  budgetBookings?: Record<string, import('@cmx/contracts').BudgetBooking>;
  /** Verzeichnis aller je vergebenen Artikelnummern (wie article_number im Backend) */
  articleNumbers?: import('@cmx/contracts').ArticleNumberRow[];
  deliveryRules?: (import('@cmx/contracts').DeliveryRule & { userId: string })[];
  /** E-Mail-Eingänge (Mock): ohne Passwort; Abruf und Versand simuliert */
  ticketMail?: {
    inboxes: import('@cmx/contracts').TicketInbox[];
    inbound: import('@cmx/contracts').InboundMail[];
    contacts: { ticketId: string; inboxId: string; address: string }[];
    messages: (import('@cmx/contracts').TicketMailMessage & { ticketId: string })[];
  };
  /** Belegeingang (Mock): ohne Passwort; Abruf simuliert */
  senders?: { accounts: import('@cmx/contracts').SenderAccount[]; choice: import('@cmx/contracts').SenderChoice; version: number };
  receiptInboxes?: import('@cmx/contracts').ReceiptInbox[];
  /** 8.3 Wetter (Mock): Ort und Anzeige; Vorhersage wird simuliert */
  weather?: import('@cmx/contracts').WeatherSettings;
  /** 8.3 Persönliches Postfach (Mock): ohne Passwort; ungelesene Nachrichten simuliert */
  mailbox?: Record<string, Omit<import('@cmx/contracts').MailboxSettings, 'configured'>>;
  /** 1.4/1.5 Karte und Adresssuche (Mock) */
  maps?: import('@cmx/contracts').MapSettings;
  geoDirectory?: Omit<import('@cmx/contracts').AddressDirectory, 'country'>;
  /** Verzeichnisse weiterer Länder (simuliert) */
  geoCountries?: Record<string, import('@cmx/contracts').AddressDirectory>;
  /** SHA-256 importierter CAMT-Dateien (Duplikaterkennung wie im Backend) */
  camtHashes?: string[];
  /** Regel 155: Zahlungsdateien samt Inhalt, die neuste zuerst */
  paymentOrders?: (import('@cmx/contracts').PaymentOrder & { xml: string })[];
  /** Verlauf der Tickets: Antworten und Einträge vom System */
  comments?: RecordComment[];
  /** Ansprechpartner-Reihenfolge je Organisation (wie org_position im Backend; unbekannte Personen hinten) */
  orgPeople?: Record<string, string[]>;
  /** Statushistorie je Ticket (Durchlauf-/Wartezeit wie Backend) */
  ticketHistory?: Record<string, TicketStatusChange[]>;
  /** Freigaben je Eintrag, Schlüssel „entity:id“ (Altversion CMX Projects) */
  grants?: Record<string, import('@cmx/contracts').RecordGrant[]>;
  /** Mitglieder der organisatorischen Gruppen */
  groupMembers?: Record<string, string[]>;
  /** Ordner (Altversion CMX Files) */
  folders?: Folder[];
  /** zuletzt geöffnete Handbücher (Regel 185) */
  handbookViews?: Record<string, string>;
  /** 8.5 SMS (simuliert, ohne Schlüssel und ohne Versand) */
  /** Claude für Websites (simuliert): Schlüssel wird nie behalten */
  claude?: Omit<import('@cmx/contracts').ClaudeSettings, 'monthUsedUsd'>;
  sms?: { settings: import('@cmx/contracts').SmsSettings; messages: (import('@cmx/contracts').SmsMessage & { key: string; userId: string })[] };
  /** 8.5 Alarmierung (simuliert: kein Alarmeingang, Testversand nur angezeigt) */
  /** Regel 135: Übergabe an das Buchhaltungsprogramm */
  accounting?: { settings: import('@cmx/contracts').AccountingSettings; done: { program: string; kind: 'receipt' | 'payment'; id: string; gross: number; bookedOn: string; at: string; number?: number }[]; partners?: Record<string, number> };
  shop?: { settings: import('@cmx/contracts').ShopSettings; look?: string };
  alarms?: { settings: import('@cmx/contracts').AlarmSettings; keys: import('@cmx/contracts').AlarmKey[]; lastTest?: Record<string, number> };
  /** 6.4 Anwendungspasswörter (simuliert, ohne Passwort) */
  appPasswords?: (import('@cmx/contracts').AppPassword & { userId: string })[];
  apiKeys?: (import('@cmx/contracts').ApiKey & { userId: string })[];
  /** 6.4 erkannter Text je Datei (simuliert) */
  fileTexts?: Record<string, { revision: number; status: import('@cmx/contracts').ProcessingStatus; content: string; attempts: number; error: string | null; updatedAt: string; forceOcr: boolean }>;
  /** 6.4 frühere Dateiversionen (Metadaten; Inhalt nur in der Sitzung) */
  fileRevisions?: Record<string, (Omit<import('@cmx/contracts').FileRevision, 'current'> & { replacedAt: string; replacedByName: string })[]>;
  /** G08 Display (simuliert): Bildschirm ein/aus je Gerät, bereits gemeldete Offline-Zustände */
  /** Bildschirme (Display, 20.12.2026) */
  displayDevices?: DisplayDevice[];
  /** Eigene Kacheln und Vorlagen (Regel 113); Kameras, die öffentlich gezeigt werden dürfen */
  displayTiles?: Omit<import('@cmx/contracts').DisplayTile, 'usedIn'>[];
  displayTemplates?: Omit<import('@cmx/contracts').DisplayTemplate, 'usedOn'>[];
  publicCameras?: string[];
  /** Visitenkarte des eigenen Kontakts (Regel 116) */
  businessCard?: import('@cmx/contracts').BusinessCardInput & { contactId: string; photoFileId: string | null; version: number };
  /** 1.13 Videokonferenzen (Mock): Raum und E-Mail-Versand simuliert */
  meetings?: import('@cmx/contracts').Meeting[];
  /** 1.14 KI-Auswertungen (simuliert) */
  aiAnalyses?: (import('@cmx/contracts').AiAnalysis & { userId: string })[];
  /** KI-Mitarbeiter (Regel 117): Einstellungen und Vorschläge */
  spam?: import('./spam').MockSpam;
  employee?: import('@cmx/contracts').EmployeeSettings;
  ticketPreps?: import('./employee').MockPrep[];
  /** KI-Assistent (simuliert) */
  assistantChats?: (import('@cmx/contracts').AssistantChat & { userId: string })[];
  /** 1.12 Adressbücher (Mock): Abgleich mit Stalwart nur simuliert, ohne Passwort */
  addressBooks?: MockAddressBook[];
  /** Phase 6 Kalender-Abgleich je Benutzer (Mock): nur simuliert, ohne Passwort */
  booking?: Record<string, import('@cmx/contracts').BookingSettings>;
  bookingSurcharges?: Record<string, import('@cmx/contracts').BookingSurcharge>;
  calendarSync?: Record<string, import('@cmx/contracts').CalendarSync>;
  counters: { inventory: number; sets?: number; agreements?: number; receipt: Record<string, number> };
  /** SLAs (Mock): Zeiten je Service-Level */
  slaTimes?: import('@cmx/contracts').SlaLevelTimes[];
  slaCalendar?: import('@cmx/contracts').SlaCalendar;
  /** Verträge (Mock): verrechnete Perioden */
  agreementInvoices?: { agreementId: string; from: string; to: string; receiptId: string }[];
  /** Tresor (simuliert, unverschlüsselt im Browser-Speicher): Notiztext bzw. Dateiinhalt als Base64 */
  vault: (VaultItem & { text?: string; contentB64?: string })[];
  vaultFolders?: (VaultFolder & { ownerUserId: string })[];
  /** Ende-zu-Ende-Tresor je Benutzer (nur verpackter Schlüssel) */
  vaultE2E?: Record<string, import('@cmx/contracts').VaultE2ESetup>;
  /** Passwörter der Zugangsdaten (nie Teil des Datensatzes, nur über reveal) */
  credentialSecrets: Record<string, string>;
  backup: BackupOverview;
  /** Kopia-Einstellungen (simuliert, ohne Geheimnisse) */
  backupSettings?: import('@cmx/contracts').BackupSettings;
  /** 7.1 Snippet-Ausführungen (simuliert, ohne Termix) */
  snippetExecutions?: import('@cmx/contracts').SnippetExecution[];
  /** Hosting-Server (simuliert): Zustand, Fähigkeiten und Läufe je Server bzw. Instanz; nie ein Kennwort */
  hosting?: {
    servers: Record<string, { state: import('@cmx/contracts').HostingState; ipv6: string; os: string | null; version: string | null; capabilities: string[]; keysOk: boolean }>;
    runs: (import('@cmx/contracts').HostingRun & { serverId: string; instanceId: string | null; pending: import('@cmx/contracts').HostingStep[] })[];
    removals: Record<string, string>;
    /** Temp-Domain (Stage) je Instanz, 20.12.2026 */
    stages?: Record<string, { domain: string; liveAt: string | null }>;
  };
  /** 7.3 CMX-Zugang je Server (simuliert) */
  cmxAccess?: Record<string, { fingerprint: string; verifiedAt: string }>;
  /** Modul „Websites“ (simuliert): je Instanz Repo, Domains, Builds, Auslieferungen */
  websites?: Record<
    string,
    {
      repoOwner: string;
      repoName: string;
      domains: string[];
      version: number;
      builds: import('@cmx/contracts').WebsiteBuild[];
      deploys: (import('@cmx/contracts').WebsiteDeploy & { actorId: string | null; requestKey: string | null })[];
    }
  >;
  /** Website mit Claude generieren (simuliert): Beschreibung und Läufe je Instanz */
  siteGeneration?: Record<string, { brief: import('@cmx/contracts').SiteBrief; runs: (import('@cmx/contracts').SiteGeneration & { pending: import('@cmx/contracts').HostingStep[] })[] }>;
  /** Formulare der Websites (simuliert, Regel 90) */
  websiteForms?: Record<string, Omit<import('@cmx/contracts').WebsiteForms, 'endpoint' | 'mailServer' | 'kind' | 'applied'> & { key: string }>;
  /** 7.4 Host-Sicherheit (simuliert) */
  hostSec?: {
    checked: Record<string, string>;
    jobs: (import('@cmx/contracts').ServerJob & { requestKey: string | null })[];
    started: string[];
    policies: Record<string, { policy: import('@cmx/contracts').SiteSecurityPolicy; wafStage: number; version: number; appliedVersion: number | null; appliedAt: string | null }>;
  };
  /** Kundenbericht am Kontakt (aktiv, Abschnitte) */
  contactReports?: Record<string, { enabled: boolean; sections: import('@cmx/contracts').ContactReportSection[] }>;
  /** WordPress-Wartung (simuliert) */
  wordpress?: Record<string, import('@cmx/contracts').WpSite>;
  /** WordPress-Vorlage (simuliert) */
  wpTemplate?: import('@cmx/contracts').WpTemplate;
  /** 7.2 Plattformdienste (simuliert) */
  platform?: {
    services: import('@cmx/contracts').PlatformService[];
    actions: (import('@cmx/contracts').PlatformAction & { actorId: string | null; requestKey: string | null; grantId: string | null })[];
    runs: { id: string; actorId: string; requestKey: string; createdAt: string }[];
    grants: (import('@cmx/contracts').SupportGrant & { requestKey: string; createdBy: string })[];
    workerSeenAt: string | null;
  };
}

export type MockAddressBook = Omit<import('@cmx/contracts').AddressBook, 'contactCount' | 'canManage' | 'sync'> & {
  sync: Omit<import('@cmx/contracts').AddressBookSync, 'conflicts' | 'failed'> | null;
};

const clone = <T,>(v: T): T => structuredClone(v);

export function initialState(): DbState {
  return {
    collections: clone({
      contacts: seed.contacts,
      articles: seed.articles,
      receipts: seed.receipts,
      agreements: seed.agreements,
      budgetItems: seed.budgetItems,
      netscans: [],
      webscans: [],
      sitescans: [],
      mailscans: [],
      knowledge: [],
      bankAccounts: seed.bankAccounts,
      transactions: seed.transactions,
      inventory: seed.inventory,
      devices: seed.devices,
      handovers: seed.handovers,
      files: seed.files,
      projects: seed.projects,
      tasks: seed.tasks,
      tickets: seed.tickets,
      appointments: seed.appointments,
      timeEntries: seed.timeEntries,
      workItems: [],
      servers: seed.servers,
      instances: seed.instances,
      snippets: seed.snippets,
      sshKeys: seed.sshKeys,
      credentials: [
        {
          id: seed.sid(30, 1), version: 1, createdAt: seed.SEED_AT, updatedAt: seed.SEED_AT, createdBy: seed.USER_ADMIN, updatedBy: seed.USER_ADMIN, deletedAt: null, archived: false,
          title: 'Administrator-Zugang', serverId: seed.servers[0]!.id, instanceId: null, username: 'admin', address: 'ssh://node-1.example.invalid', port: 22, notes: 'Synthetischer Testeintrag', contactId: null, responsibleUserId: null,
          ownerUserId: seed.USER_ADMIN, sharedWithUserIds: [], hasPassword: true, canEdit: true,
        },
      ],
    }),
    lookups: clone(seed.lookups),
    audit: [],
    notifications: [
      { id: seed.sid(20, 1), at: '2026-11-25T08:00:00.000Z', title: 'Server „Staging“ meldet Fehler', body: 'RAM 94 %, Festplatte 92 % (simulierte Überwachung).', read: false, href: '#/servers?module=server' },
      { id: seed.sid(20, 2), at: '2026-11-24T16:30:00.000Z', title: 'Beleg ENT-02 wartet auf Prüfung', body: 'Hosting Übersicht für Bergwerk Studio.', read: false, href: '#/receipts?module=business' },
      { id: seed.sid(20, 3), at: '2026-11-20T10:00:00.000Z', title: 'Willkommen in CMX One', body: 'Dies ist die Frontend Edition mit simulierten Daten.', read: true, href: null },
    ],
    settings: {
      dateFormat: 'dd.MM.yyyy',
      receiptPrint: structuredClone(DEFAULT_RECEIPT_PRINT),
      receiptMail: structuredClone(DEFAULT_RECEIPT_MAIL),
      defaultCountry: 'CH',
      timeZone: 'Europe/Zurich',
      defaultCurrency: 'CHF',
      defaultCountries: [
        { code: 'CH', name: 'Schweiz', currency: 'CHF' },
        { code: 'LI', name: 'Liechtenstein', currency: 'CHF' },
        { code: 'DE', name: 'Deutschland', currency: 'EUR' },
        { code: 'AT', name: 'Österreich', currency: 'EUR' },
        { code: 'EE', name: 'Estland', currency: 'EUR' },
        { code: 'FR', name: 'Frankreich', currency: 'EUR' },
        { code: 'IT', name: 'Italien', currency: 'EUR' },
      ],
      moduleCountries: structuredClone(DEFAULT_MODULE_COUNTRIES),
      moduleCurrencies: { articles: 'CHF', receipts: 'CHF' },
      storageQuotaBytes: 100 * 1024 ** 3,
      storageUsedBytes: Math.round(105.6 * 1024 ** 2),
      rustdeskApiServer: '',
    },
    preferences: { theme: 'system', hiddenModules: [], hiddenTiles: [], listColumns: {}, listView: {} },
    customFields: [],
    camtImports: [],
    counters: { inventory: seed.inventory.length, receipt: {} },
    vault: [],
    credentialSecrets: { [seed.sid(30, 1)]: 'beispiel-nur-test' },
    backup: {
      repository: 'Kopia · S3-kompatibler Speicher (simuliert)',
      lastRunAt: '2026-11-26T02:00:00.000Z',
      snapshots: [
        { id: seed.sid(21, 3), at: '2026-11-26T02:00:00.000Z', sizeBytes: 812 * 1024 ** 2, source: 'Datenbank + Dateien', status: 'ok' },
        { id: seed.sid(21, 2), at: '2026-11-25T02:00:00.000Z', sizeBytes: 809 * 1024 ** 2, source: 'Datenbank + Dateien', status: 'ok' },
        { id: seed.sid(21, 1), at: '2026-11-24T02:00:00.000Z', sizeBytes: 0, source: 'Datenbank + Dateien', status: 'failed' },
      ],
    },
  };
}

const STATE_KEY = 'cmx.mock.state.v3';
const CONTROLS_KEY = 'cmx.mock.controls.v1';

function safeStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.sessionStorage : null;
  } catch {
    return null;
  }
}

export class MockDb {
  state: DbState;
  controls: MockControls;
  private listeners = new Set<() => void>();

  constructor() {
    const ss = safeStorage();
    let st: DbState | null = null;
    let ctl: MockControls | null = null;
    try {
      const raw = ss?.getItem(STATE_KEY);
      if (raw) st = JSON.parse(raw) as DbState;
      const rawC = ss?.getItem(CONTROLS_KEY);
      if (rawC) ctl = { ...DEFAULT_CONTROLS, ...(JSON.parse(rawC) as Partial<MockControls>) };
    } catch {
      st = null;
    }
    // Ältere gespeicherte Zustände (vor G40) ergänzen
    if (st?.settings && !st.settings.receiptPrint) st.settings.receiptPrint = structuredClone(DEFAULT_RECEIPT_PRINT);
    if (st?.settings) st.settings.receiptMail ??= structuredClone(DEFAULT_RECEIPT_MAIL);
    if (st?.settings && !st.settings.defaultCountry) Object.assign(st.settings, { defaultCountry: 'CH', timeZone: 'Europe/Zurich' });
    if (st?.settings?.receiptPrint) st.settings.receiptPrint = { ...DEFAULT_RECEIPT_PRINT, ...st.settings.receiptPrint };
    for (const f of st?.collections?.files ?? []) Object.assign(f, { revision: f.revision ?? 1, documentTypeId: f.documentTypeId ?? null, correspondent: f.correspondent ?? '', documentDate: f.documentDate ?? null, description: f.description ?? '' });
    // 7.1 SSH-Zugang und Installationspfad (ältere Zustände)
    for (const x of st?.collections?.servers ?? []) Object.assign(x, { sshPort: x.sshPort ?? 22, sshUser: x.sshUser ?? '' });
    for (const x of st?.collections?.instances ?? []) Object.assign(x, { installPath: x.installPath ?? '' });
    // G25/G26 Termine und Zeiteinträge (ältere Zustände)
    if (st?.collections) {
      st.collections.appointments ??= structuredClone(seed.appointments);
      st.collections.netscans ??= [];
      st.collections.webscans ??= [];
      st.collections.sitescans ??= [];
      st.collections.mailscans ??= [];
      st.collections.budgetItems ??= structuredClone(seed.budgetItems);
      st.collections.timeEntries ??= structuredClone(seed.timeEntries);
      st.collections.workItems ??= [];
      // Stückliste an der Variante (Regel 147)
      const arts = st.collections.articles ?? [];
      for (const a of arts.filter((x) => x.structure === undefined)) {
        completeArticle(a, null, (id) => arts.find((x) => x.id === id), () => crypto.randomUUID());
        delete (a as { parts?: unknown }).parts;
      }
      for (const t of st.collections.tasks ?? []) delete (t as { timeEntries?: unknown }).timeEntries;
    }
    this.state = st ?? initialState();
    this.controls = ctl ?? { ...DEFAULT_CONTROLS };
  }

  persist() {
    const ss = safeStorage();
    try {
      // Objekt-URLs sind nach Reload ungültig → nicht persistieren
      const copy = { ...this.state, collections: { ...this.state.collections, files: this.state.collections.files.map((f) => (f.previewUrl?.startsWith('blob:') ? { ...f, previewUrl: null } : f)) } };
      ss?.setItem(STATE_KEY, JSON.stringify(copy));
      ss?.setItem(CONTROLS_KEY, JSON.stringify(this.controls));
    } catch {
      /* Speicher voll / nicht verfügbar – Mock läuft im Speicher weiter */
    }
    this.listeners.forEach((l) => l());
  }

  setControls(patch: Partial<MockControls>) {
    this.controls = { ...this.controls, ...patch };
    this.persist();
  }

  reset() {
    this.state = initialState();
    this.persist();
  }

  subscribe(fn: () => void) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Atomare Ausführung: bei Fehler vollständiger Rollback (simuliert DB-Transaktion). */
  transaction<R>(fn: () => R): R {
    const snapshot = structuredClone(this.state);
    try {
      const r = fn();
      this.persist();
      return r;
    } catch (e) {
      this.state = snapshot;
      throw e;
    }
  }
}
