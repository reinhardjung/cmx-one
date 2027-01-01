import type { AiSize, PackageKey } from './packages';
import type { PortableLookup } from './portability/lookups';
import type { PortableImportResult, PortableOrigin } from './portability/import';
import type { PayrexxLinkInfo, PayrexxSettings, ShopReceiptOrder, ShopSettings, ShopSettingsInput } from './shop';
import type { ContactReportSection, ContactReportSettings } from './contact-report';
import type { SecurityNotices } from './security-notices';
import type { Sitescan, SitescanConfirm, SitescanInput, SitescanStatus } from './sitescan';
import type { DeviceWatch } from './device-watch';
import type { Netscan, NetscanDocResult, NetscanInput, NetscanOverview, NetscanStatus, NetscanTargets, NetscanVia } from './netscan';
import type { Webscan, WebscanInput, WebscanScannerInput, WebscanScannerResult, WebscanSetup, WebscanStatus } from './webscan';
import type { MonitorDetail, MonitorOverview, MonitorSourceKey } from './monitor';
import type { VaultE2ESetup } from './vault-e2e';
import type { RemoteSupportInfo } from './remote-support';
import type { PlatformAction, PlatformIntent, PlatformOverview, PlatformReport, PlatformRun, PlatformRunPreview, SupportGrant, SupportGrantCreated, SupportGrantInput } from './platform';
import type { SnippetExecution, SnippetExecutionStart, TerminalObject, TerminalStatus, TerminalTarget } from './terminal';
import type { BackupSettings, BackupSettingsInput } from './backup';
import type { BookingPerson, BookingSettings, BookingSettingsInput } from './booking';
import type { Appointment, AppointmentInput, TimeEntry, TimeEntryInput, TimeTarget } from './work';
import type { OpenServices, OpenServicesQuery, ServicePick, WorkItem, WorkItemInput } from './services';
import type { Agreement, AgreementInput, AgreementInvoice } from './agreements';
import type { BusinessCard, BusinessCardInput } from './business-card';
import type { ArticlePageCode } from './article-page';
import type { BudgetItem, BudgetItemInput } from './budget';
import type { BudgetBankTransaction, BudgetBooking, BudgetBookingInput } from './budget-bank';
import type { HandbookOverview } from './handbooks';
import type { KnowledgeEntry, KnowledgeEntryInput } from './knowledge';
import type { SlaLevelTimes, SlaTime } from './sla';
import type { SlaCalendar } from './sla-calendar';
import type { CalendarSync, CalendarSyncInput } from './calendar-sync';
import type { BackupBrowse, BackupExtract } from './backup';
import type { NewsletterContact, NewsletterContactInput, NewsletterOverview } from './newsletter';
import type { FleetContactHosts } from './fleet';
import type { DisplayClaimInput, DisplayDevice, DisplayDeviceInput } from './display-feeds';
import type { AvailableTileSource, DashboardTile, DisplayTemplate, DisplayTemplateInput, DisplayTile, DisplayTileInput, TemplateUsage } from './display-tiles';
import type { TileView } from './display-tile-data';
import type { InstanceReachability, MonitoringStatus, ServerMonitoring, VideoCamera, VideoConfig, VideoEvent, VideoSnapshot } from './integrations';
import type { PaymentCandidate, PaymentOrder, PaymentOrderInput } from './pain001';
import type { AccountingScope, AccountingSettings, AccountingSettingsInput, AccountingStatus, AccountingTransferResult } from './accounting';
import type { ClaudeSettings, ClaudeSettingsInput } from './claude';
import type { SiteBrief, SiteBriefImage, SiteBriefInput, SiteGenerationInfo, SiteGenerationPreview, SiteGenerationStart } from './site-generation';
import type { SmsMessage, SmsSendInput, SmsSettings, SmsSettingsInput } from './sms';
import type { AlarmDeliveryState, AlarmIncident, AlarmKey, AlarmSettings, AlarmSettingsInput, AlarmSource } from './alerts';
import type { MailHistory, MailOverview, TicketSignal } from './mail-dashboard';
import type { MailboxSettings, MailboxSettingsInput, SystemStatus, UnreadMailbox, Weather, WeatherPlace, WeatherSettings } from './dashboard-info';
import type { AddressDirectory, AddressSuggestion, GeoPoint, LocateInput, MapSettings, MapSource } from './geo';
import type { ReceiptInbox, ReceiptInboxInput } from './receipt-intake';
import type { SenderAccount, SenderAccountInput, SenderChoiceInput, SenderOverview } from './senders';
import type { InboundAction, InboundMail, TicketConversation, TicketInbox, TicketInboxInput, TicketMailMessage, TicketReplyCommand } from './ticket-mail';
import type { ReceiptOnline } from './receipt-page';
import type { DeliveryRule, DeliveryRuleInput, MailSettings, MailSettingsInput, ReceiptDelivery, SendReceiptCommand } from './mail';
import type { AuditEntry, ExportScope, Id, IsoDateTime, ListQuery, ListResult, PendingLookup, SaveCommand } from './common';
import type {
  SigningStatus,
  GrantEntity,
  RecordGrant,
  Article,
  ArticleInput,
  BackupOverview,
  BankAccount,
  BankAccountInput,
  CamtImport,
  CamtPreview,
  CommentEntity,
  Note,
  NoteGrantEntity,
  NoteGrantRecord,
  RecordComment,
  Contact,
  ContactInput,
  ContactDuplicateGroup,
  CustomFieldDefinition,
  ExternalServiceStatus,
  FileInput,
  FileRecord,
  AppPassword,
  ApiKey,
  ApiKeyScope,
  FileProcessing,
  FileRevision,
  Instance,
  InstanceInput,
  InventoryDevice,
  InventoryDeviceInput,
  InventoryHandover,
  InventoryHandoverInput,
  InventoryItem,
  InventoryItemInput,
  LookupType,
  LookupValue,
  Notification,
  VaultFolder,
  PaymentTransaction,
  PaymentTransactionInput,
  Project,
  ProjectInput,
  Receipt,
  ReceiptInput,
  SearchHit,
  Server,
  ServerInput,
  Snippet,
  SnippetInput,
  SshPublicKey,
  SshPublicKeyInput,
  SystemSettings,
  Task,
  TaskInput,
  Ticket,
  TicketInput,
  TrashEntry,
  UserPreferences,
  UserSummary,
  VaultItem,
  VaultNote,
  VaultNoteInput,
  Credential,
  CredentialInput,
  TicketTiming,
  FileArea,
  Folder,
} from './domain';
import type { Session } from './identity';
import type { HostActionKind, HostActionRun, HostActions, HostContainer, HostIntent, HostSecurity, ServerJob, ServerPorts, SiteSecurityPolicy, SiteSecurityState } from './host-security';
import type { WpOverview, WpPluginHit, WpSetupChoice, WpSite, WpTemplate, WpUpdateInput } from './wordpress';
import type { ServerSiteBackups } from './site-backups';
import type { ServerAccess, ServerAccessCheck } from './server-access';
import type { ReceiptCopyType } from './receipt-copy';
import type { SiteExport, SiteImportInput } from './site-transfer';
import type { HostingServerOption, InstanceDns, InstanceHosting, ServerHosting, ServerPrepareInput, ServerPrepareResult } from './hosting';
import type { Website, WebsiteCreateInput, WebsiteDeploy, WebsiteIntent, WebsiteSettings, WebsiteSettingsInput, WebsiteForms, WebsiteFormsInput, VisitorsOverview, VisitorsScope, WebsiteStats, WebsiteStatsPeriod } from './websites';
import type { AddressBook, AddressBookInput, AddressBookSyncInput, SyncResolution } from './address-books';
import type { Meeting, MeetingConfig, MeetingInput, MeetingInviteInput } from './meetings';
import type { Mailscan, MailscanInput, MailscanStatus, SpamCandidates, SpamMode, SpamOverview, SpamStatus } from './spam';
import type { AiAnalysis, AiConfig, AiTask } from './ai';
import type { DayOverview, EmployeeDashboard, EmployeeInfo, EmployeeSettings, EmployeeStatus, TicketPrep, TicketPrepPart } from './employee';
import type { AssistantChat, AssistantChatSummary } from './assistant';

/**
 * Generischer Ressourcenvertrag. REST-Abbildung (Phase 4):
 *   list   → GET    /api/v1/<resource>?page&pageSize&sort&dir&f.<feld>&q&archived
 *   get    → GET    /api/v1/<resource>/<id>
 *   save   → POST   /api/v1/<resource>            (neu)
 *            PUT    /api/v1/<resource>/<id>       (If-Match: <version>)
 *   remove → DELETE /api/v1/<resource>/<id>       (Papierkorb, If-Match)
 *   restore→ POST   /api/v1/<resource>/<id>/restore
 *   archive→ POST   /api/v1/<resource>/<id>/archive
 * Mutationen: CSRF-Token + Origin-Prüfung, serverseitige Rechteprüfung, Audit.
 */
export interface ResourceService<T, TInput> {
  list(query: ListQuery): Promise<ListResult<T>>;
  get(id: Id): Promise<T>;
  save(cmd: SaveCommand<TInput>): Promise<T>;
  remove(id: Id, expectedVersion?: number): Promise<void>;
  restore(id: Id): Promise<T>;
  setArchived(id: Id, archived: boolean): Promise<T>;
  duplicate(id: Id): Promise<T>;
}

export interface CmxApi {
  /** Art des Adapters – UI zeigt bei 'mock' eine deutliche Kennzeichnung. */
  readonly kind: 'mock' | 'http';

  auth: {
    session(): Promise<Session | null>;
    /** Produktiv: Weiterleitung zu Pocket ID (OIDC). Mock: simulierte Anmeldung. */
    login(): Promise<Session>;
    logout(): Promise<void>;
  };

  users: { list(): Promise<UserSummary[]> };

  contacts: ResourceService<Contact, ContactInput> & {
    /** R16: Videokonferenz beendet → nicht verrechenbare Tätigkeit anlegen. */
    recordVideoConference(contactId: Id, startedAt: string, durationMinutes: number): Promise<Contact>;
    /** Altversion: mögliche Dubletten (gleiche E-Mail, gleicher Name oder gleiche Telefonnummer). */
    duplicates(): Promise<ContactDuplicateGroup[]>;
    /** Altversion: Ansprechpartner als verknüpfte Personenkontakte einer Organisation (Reihenfolge; erste Person = Hauptkontakt). */
    people(orgId: Id): Promise<Contact[]>;
    /**
     * Vollständige, geordnete Liste der verknüpften Personen setzen – verknüpfen, lösen und sortieren in einer Transaktion.
     * Gelöste Personen bleiben als eigenständige Kontakte erhalten.
     */
    setPeople(orgId: Id, personIds: Id[]): Promise<Contact[]>;
    /**
     * Altversion „Kontakte zusammenführen“: Kontakt A (keepId) erhält die gewählten Werte, alle Verweise auf B
     * (Belege, Projekte, Aufgaben, Server, Inventar, Beziehungen …) zeigen danach auf A, B liegt im Papierkorb.
     */
    merge(cmd: { keepId: Id; expectedVersion: number; removeId: Id; data: ContactInput; pendingLookups?: PendingLookup[] }): Promise<Contact>;
    /**
     * Netzwerkdokumentation aus cmx-netscan (20.12.2026): ZIP bzw. inventur.json hochladen → PDF in Dateien →
     * „Netzwerkdokumentationen“, dem Kontakt zugeordnet. Nur mit dem echten Server.
     */
    netscan(contactId: Id, file: File): Promise<NetscanDocResult>;
    /** Kundenbericht als PDF (letzter 25. bis heute) in Dateien → „Kundenberichte“ ablegen, ohne Versand; nur Administration (20.12.2026) */
    report(contactId: Id): Promise<{ fileId: Id; name: string }>;
    /** Kundenbericht am Kontakt: aktiv (Lauf am 25.) und Abschnitte; Ändern nur Administration */
    reportSettings(contactId: Id): Promise<ContactReportSettings>;
    setReportSettings(contactId: Id, input: { enabled: boolean; sections: ContactReportSection[] }): Promise<ContactReportSettings>;
    /** Test: Bericht (letzter 25. bis heute) sofort an die Standard-E-Mail senden; zählt nicht als Monatsbericht (22.12.2026) */
    sendReport(contactId: Id): Promise<{ fileId: Id; name: string; sentTo: string }>;
  };
  /** NetScan (24.12.2026): Seite unter System, Netze mit allen Scans; nur Administration */
  netscan: { overview(): Promise<NetscanOverview> };
  /** Netzscans mit Link (28.12.2026, Regel 150); nur Administration */
  netscans: ResourceService<Netscan, NetscanInput> & {
    status(id: Id): Promise<NetscanStatus>;
    /** E-Mail-Adressen und Handynummern des Kontakts samt Ansprechpartnern */
    targets(contactId: Id): Promise<NetscanTargets>;
    /** Link verschicken oder als kopiert vermerken; `to` muss zum Kontakt gehören */
    send(id: Id, via: NetscanVia, to?: string): Promise<NetscanStatus>;
    /** Neuer Link; der alte gilt sofort nicht mehr */
    newLink(id: Id): Promise<NetscanStatus>;
    /** Ergebnisdatei von Hand, falls das automatische Hochladen nicht geklappt hat */
    upload(id: Id, file: File): Promise<NetscanStatus>;
    /** Rechnung als Entwurf */
    createReceipt(id: Id): Promise<{ id: Id; number: string }>;
  };
  /** MailScan (Regeln 125 und 169): geprüfte Postfächer; ein aktives wird beim Speichern zuerst mit dem Zugang geöffnet. Nur Administration */
  mailscans: ResourceService<Mailscan, MailscanInput> & { status(id: Id): Promise<MailscanStatus> };
  /** SiteScan (28.12.2026, Regel 160): Website eines Kunden prüfen; nur Administration, der Scan nur mit dem echten Server */
  sitescans: ResourceService<Sitescan, SitescanInput> & {
    status(id: Id): Promise<SitescanStatus>;
    /** Scan starten oder wiederholen, solange die Punkte nicht bestätigt sind */
    start(id: Id): Promise<SitescanStatus>;
    /** Punkte bestätigen und Bericht erstellen; nochmals = Bericht ersetzen */
    confirm(id: Id, x: SitescanConfirm): Promise<SitescanStatus>;
    /** Link zum Bericht schicken, 14 Tage gültig; `to` muss zum Kontakt gehören */
    send(id: Id, via: 'email' | 'sms', to: string): Promise<SitescanStatus>;
    /** Rechnung als Entwurf */
    createReceipt(id: Id): Promise<{ id: Id; number: string }>;
  };
  /** Dauer-Einverständnis eines Kunden widerrufen (NetScan und WebScan); nur Administration */
  scanConsents: { revoke(id: Id): Promise<void> };
  /** WebScan (24.12.2026): Internetanschluss und Domains eines Kunden von aussen prüfen; nur Administration, der Scan nur mit dem echten Server */
  webscans: ResourceService<Webscan, WebscanInput> & {
    status(id: Id): Promise<WebscanStatus>;
    /** Adressen auflösen und zeigen, wem sie gehören; für einen Kunden entsteht dabei der Link für die Unterschrift */
    check(id: Id): Promise<WebscanStatus>;
    /** Link für die Unterschrift an eine Adresse des Kontakts schicken */
    sendConsent(id: Id, via: 'email' | 'sms', to: string): Promise<WebscanStatus>;
    /** Laufen schon drei Scans oder einer derselben Adresse, wartet er und startet von selbst */
    start(id: Id): Promise<WebscanStatus>;
    /** Link zum Bericht schicken, 14 Tage gültig; `to` muss zum Kontakt gehören */
    send(id: Id, via: 'email' | 'sms', to: string): Promise<WebscanStatus>;
    /** Rechnung als Entwurf, mit dem Link zum Bericht */
    createReceipt(id: Id): Promise<{ id: Id; number: string }>;
    setup(): Promise<WebscanSetup>;
    /** Scanner anlegen und einbinden; zuerst `confirm` mit dem Fingerabdruck, mit bestätigtem Wert dann `ready` */
    addScanner(input: WebscanScannerInput): Promise<WebscanScannerResult>;
  };
  /** 7.3 CMX-Zugang des Servers (öffentlicher CMX-Schlüssel, bestätigter Host-Schlüssel) */
  serverAccess: {
    get(serverId: Id): Promise<ServerAccess>;
    /** ohne Fingerabdruck: liefert beim ersten Kontakt den Fingerabdruck zur Bestätigung */
    verify(serverId: Id, fingerprint?: string): Promise<ServerAccessCheck>;
  };
  /** Hosting-Server: vorbereiten (Bootstrap) und Instanzen über cmx-instance (Entscheid 16.12.2026) */
  hosting: {
    get(serverId: Id): Promise<ServerHosting>;
    /** ohne bestätigten Fingerabdruck: liefert beim ersten Kontakt den Fingerabdruck zur Bestätigung */
    prepare(serverId: Id, input: ServerPrepareInput): Promise<ServerPrepareResult>;
    /** Server mit Status „Bereit“, die den Typ (Nachschlagetabelle „Instanztypen“) in den capabilities haben */
    readyServers(type: string): Promise<HostingServerOption[]>;
    instance(instanceId: Id): Promise<InstanceHosting>;
    /** Instanz auf dem Server anlegen (cmx-instance create), Fortschritt über instance() */
    provision(instanceId: Id, options?: { aliases?: string[]; php?: string; wpTemplate?: WpSetupChoice }): Promise<InstanceHosting>;
    /** content (nur WordPress): auch die Inhalte der Seiten zurückholen */
    rollback(instanceId: Id, input?: { content?: boolean }): Promise<InstanceHosting>;
    /** Stage auf Live übernehmen (Temp-Domain, 20.12.2026) */
    promote(instanceId: Id): Promise<InstanceHosting>;
    /** DNS aller Namen der Instanz beim zuständigen Nameserver prüfen (über SSH, ändert nichts) */
    dns(instanceId: Id): Promise<InstanceDns>;
    /** Entfernen mit Backup; nur ein Mensch bestätigt (confirm = Domain der Instanz) */
    remove(instanceId: Id, confirm: string): Promise<InstanceHosting>;
  };
  /** Website als Datei exportieren und auf einem anderen CMX One importieren (Regel 134), nur Administration */
  siteTransfer: {
    startExport(instanceId: Id, password: string): Promise<SiteExport>;
    getExport(exportId: Id): Promise<SiteExport>;
    /** Adresse zum Herunterladen einer fertigen Export-Datei */
    exportUrl(exportId: Id): string;
    /** Datei hochladen; importiert wird erst mit importSite */
    upload(file: File, onProgress?: (pct: number) => void): Promise<{ id: Id }>;
    /** Website anlegen; der Fortschritt läuft über hosting.instance() */
    importSite(uploadId: Id, input: SiteImportInput): Promise<{ instanceId: Id }>;
  };
  /** Modul „Websites“: Astro-Websites aus Forgejo-Repos, ausgeliefert über den CMX-Zugang */
  websites: {
    list(): Promise<Website[]>;
    get(instanceId: Id): Promise<Website>;
    /** legt Instanz, Repo (aus der Vorlage), CI-Geheimnis und -Variable an */
    create(input: WebsiteCreateInput, requestKey: string): Promise<Website>;
    /** Repo erneut anlegen/einrichten, falls es beim Anlegen fehlschlug */
    repairRepo(instanceId: Id): Promise<Website>;
    settings(instanceId: Id): Promise<WebsiteSettings>;
    saveSettings(instanceId: Id, input: WebsiteSettingsInput): Promise<WebsiteSettings>;
    /** Formulare (Regel 90): Formular-Adresse und Versandweg für alle Formulare der Website */
    forms(instanceId: Id): Promise<WebsiteForms>;
    saveForms(instanceId: Id, input: WebsiteFormsInput): Promise<WebsiteForms>;
    /** Testmail (Regel 91): mit input die eingegebenen Werte, sonst den gespeicherten Versandweg; Astro an die Empfänger, WordPress an die angemeldete Person */
    testForms(instanceId: Id, input?: Omit<WebsiteFormsInput, 'expectedVersion'>): Promise<{ sentTo: string[] }>;
    /** Besucher (Regel 153): Zahlen des Zeitraums */
    stats(instanceId: Id, period: WebsiteStatsPeriod): Promise<WebsiteStats>;
    /** dasselbe zusammen für alle Websites, die eines Servers oder die eines Kunden */
    visitors(scope: VisitorsScope, period: WebsiteStatsPeriod): Promise<VisitorsOverview>;
    deploys(instanceId: Id): Promise<WebsiteDeploy[]>;
    /** Vorschau zum Ausliefern eines gebauten Commits (erneut oder zurücksetzen) */
    previewDeploy(instanceId: Id, commit: string): Promise<WebsiteIntent>;
    deploy(instanceId: Id, commit: string, intentHash: string, requestKey: string): Promise<WebsiteDeploy>;
    cancel(deployId: Id): Promise<WebsiteDeploy>;
  };
  /** 1.13 / G30 Videokonferenzen (MiroTalk SFU): eigene Konferenzen des Benutzers */
  meetings: {
    config(): Promise<MeetingConfig>;
    list(): Promise<Meeting[]>;
    get(id: Id): Promise<Meeting>;
    save(id: Id | null, input: MeetingInput, expectedVersion?: number): Promise<Meeting>;
    /** geplant → läuft (Beginn = jetzt) */
    start(id: Id): Promise<Meeting>;
    /** läuft → beendet; Tätigkeit „Videokonferenz“ mit Dauer und Notiz bei allen beteiligten Kontakten */
    end(id: Id, notes: Note[], expectedVersion: number): Promise<Meeting>;
    /** Einladung per E-Mail über den persönlichen Versand (Einstellungen → Belege) */
    invite(id: Id, input: MeetingInviteInput): Promise<Meeting>;
    /** Beitrittsadresse für den angemeldeten Benutzer (mit Namen) */
    joinUrl(id: Id): Promise<{ url: string }>;
    /** Meeting als abgerechnet markieren (Beleg verknüpfen); null hebt die Verknüpfung auf */
    bill(id: Id, receiptId: Id | null): Promise<Meeting>;
    /** nur geplante oder beendete Konferenzen; legt sie in den Papierkorb (15.12.2026) */
    remove(id: Id): Promise<void>;
    setArchived(id: Id, archived: boolean): Promise<Meeting>;
    /** neues, geplantes Meeting mit Titel, Teilnehmenden, Artikel und Notiz */
    duplicate(id: Id): Promise<Meeting>;
  };
  /** 1.14 KI-Auswertung (selbst betriebenes Ollama mit freigegebenem Qwen-Modell); nur eigene Auswertungen */
  ai: {
    config(): Promise<AiConfig>;
    /** Auswertung starten; läuft im Hintergrund (state 'running'), Ergebnis über get() abfragen */
    start(task: AiTask, targetId: Id): Promise<AiAnalysis>;
    get(id: Id): Promise<AiAnalysis>;
    /** letzte eigene Auswertung zu diesem Datensatz */
    latest(task: AiTask, targetId: Id): Promise<AiAnalysis | null>;
  };
  /** KI-Mitarbeiter „Cemi“ (Regel 117): bereitet vor, ein Mensch gibt frei; alles nur für die angemeldete Person */
  employee: {
    info(): Promise<EmployeeInfo>;
    /** Einstellungen und Stand (nur Administration) */
    status(): Promise<EmployeeStatus>;
    save(input: EmployeeSettings): Promise<EmployeeStatus>;
    day(): Promise<DayOverview>;
    /** Vorschlag zum Ticket; null, wenn nicht zuständig oder nichts vorbereitet */
    ticket(ticketId: Id): Promise<TicketPrep | null>;
    /** neu auswerten; läuft im Hintergrund (state 'queued'/'running'), Ergebnis über ticket() */
    prepare(ticketId: Id): Promise<TicketPrep>;
    /** festhalten, dass ein Vorschlag ins Formular übernommen wurde (ändert das Ticket nicht) */
    used(ticketId: Id, part: TicketPrepPart): Promise<TicketPrep>;
    dashboard(): Promise<EmployeeDashboard>;
  };
  /** KI-Assistent: Gespräche mit der lokalen Qwen-KI; Änderungen nur nach Freigabe (nur eigene Gespräche) */
  assistant: {
    list(): Promise<AssistantChatSummary[]>;
    get(id: Id): Promise<AssistantChat>;
    /** Nachricht senden (ohne chatId: neues Gespräch); die KI arbeitet im Hintergrund (state 'running') */
    send(text: string, chatId?: Id | null): Promise<AssistantChat>;
    approve(chatId: Id, messageId: Id): Promise<AssistantChat>;
    reject(chatId: Id, messageId: Id): Promise<AssistantChat>;
  };
  /** 1.12 Adressbücher (Global/Team/Privat) und Abgleich mit Stalwart (CardDAV) */
  addressBooks: {
    /** Nur die für den Benutzer sichtbaren Bücher */
    list(): Promise<AddressBook[]>;
    save(id: Id | null, input: AddressBookInput, expectedVersion?: number): Promise<AddressBook>;
    /** Buch löschen; seine Kontakte wandern in das Zielbuch */
    remove(id: Id, moveTo: Id): Promise<void>;
    saveSync(id: Id, input: AddressBookSyncInput): Promise<AddressBook>;
    /** Verbindung und Zugriff auf das Stalwart-Adressbuch prüfen, ohne etwas zu verändern */
    testSync(id: Id): Promise<{ ok: boolean; message: string }>;
    /** sofort abgleichen statt auf den nächsten Durchlauf zu warten */
    runSync(id: Id): Promise<AddressBook>;
    /** Konflikt bewusst entscheiden; null = Kontakt liegt danach im Papierkorb */
    resolveConflict(contactId: Id, resolution: SyncResolution): Promise<Contact | null>;
  };
  articles: ResourceService<Article, ArticleInput>;
  receipts: ResourceService<Receipt, ReceiptInput> & {
    /** Regel 165: als andere Typen duplizieren; liefert die neuen Belege in der Reihenfolge von `types` */
    duplicateAs(id: Id, types: ReceiptCopyType[]): Promise<Receipt[]>;
  };
  /** Verträge und Abos (20.12.2026): Rechnungslauf als Entwurf, Jahresrabatt, Kündigungsfrist */
  agreements: ResourceService<Agreement, AgreementInput> & {
    /** Nächste Periode sofort als Rechnung (Entwurf) anlegen; das Datum der nächsten Rechnung rückt vor */
    invoiceNow(id: Id): Promise<Receipt>;
    /** Rechnungen dieses Vertrags, neueste zuerst */
    invoices(id: Id): Promise<AgreementInvoice[]>;
  };
  /** Budgetposten (22.12.2026, Regel 114): Plan je Monat, Quartal oder Jahr; das Ist rechnet budgetMonth aus Belegen und Bankbuchungen */
  budgetItems: ResourceService<BudgetItem, BudgetItemInput>;
  /** Bankbuchungen im Budget (22.12.2026, Regel 115); braucht die Rechte budget und payments.read */
  budgetBookings: {
    /** Buchungen der letzten 400 Tage und alle zugeordneten, mit Vorschlag für offene */
    list(): Promise<BudgetBankTransaction[]>;
    /** Zuordnung einer Buchung ersetzen; gleiche offene Buchungen werden danach automatisch zugeordnet (Anzahl in `also`) */
    save(transactionId: Id, input: BudgetBookingInput): Promise<{ booking: BudgetBooking; also: number }>;
  };
  /** Wissen (20.12.2026): Textbausteine und Anleitungen; sichtbare Einträge erscheinen auf der Hilfeseite help.<Domain> */
  knowledge: ResourceService<KnowledgeEntry, KnowledgeEntryInput> & {
    /** Adresse der Hilfeseite (für {Link}) */
    info(): Promise<{ helpUrl: string }>;
  };
  /** SLAs (20.12.2026): Reaktions- und Lösungszeit je Service-Level und Priorität */
  slaTimes: {
    list(): Promise<SlaLevelTimes[]>;
    save(levelId: Id, times: SlaTime[]): Promise<SlaLevelTimes>;
  };
  /** Bürozeiten der SLA-Uhr (22.12.2026) */
  slaCalendar: {
    get(): Promise<SlaCalendar>;
    save(c: SlaCalendar): Promise<SlaCalendar>;
  };
  bankAccounts: ResourceService<BankAccount, BankAccountInput>;
  transactions: ResourceService<PaymentTransaction, PaymentTransactionInput> & {
    imports(): Promise<CamtImport[]>;
    /** CAMT.053/.054 importieren und offene Rechnungen automatisch zuordnen (Entscheidung O7). */
    importCamt(file: File): Promise<CamtImport>;
    /** Altversion „CAMT-Datei prüfen“: Vorschau ohne Buchung (neu, Duplikat, erkannte Zuordnung). */
    previewCamt(file: File): Promise<CamtPreview>;
  };
  /** Regel 155: Zahlungsdateien (pain.001) für Lieferantenrechnungen, zum Hochladen im E-Banking */
  paymentOrders: {
    /** bestätigte, offene Lieferantenrechnungen mit Vorschlag für die Zahlung */
    candidates(): Promise<PaymentCandidate[]>;
    list(): Promise<PaymentOrder[]>;
    create(input: PaymentOrderInput): Promise<PaymentOrder>;
    file(id: Id): Promise<{ fileName: string; blob: Blob }>;
    /** Zahlungen, die die Bank nicht ausführt, zurücknehmen; die Rechnung ist danach wieder frei */
    release(id: Id, receiptIds: Id[]): Promise<PaymentOrder>;
  };
  /** Regel 133: Download pro Jahr mit allen Beleg-PDFs und der Übersicht Zahlung → Beleg (für den Treuhänder) */
  bookkeeping: {
    yearZip(year: number): Promise<{ fileName: string; blob: Blob }>;
    /** Regel 135: Programm, Konten und MWST-Codes des Treuhänders (nur Administration) */
    settings(): Promise<AccountingSettings>;
    saveSettings(input: AccountingSettingsInput): Promise<AccountingSettings>;
    /** Regel 135: was für ein Jahr noch zu übergeben ist */
    status(year: number): Promise<AccountingStatus>;
    /** Regel 135: Datei für Banana oder Abacus; die enthaltenen Belege gelten danach als übergeben */
    exportFile(year: number, scope: AccountingScope): Promise<{ fileName: string; blob: Blob }>;
    /** Regel 135: Adresse der Anmeldung bei bexio */
    bexioConnect(): Promise<{ url: string }>;
    bexioDisconnect(): Promise<AccountingSettings>;
    /** Regel 135: übergibt die nächsten Belege an bexio; wiederholen, bis nichts mehr übrig ist */
    bexioTransfer(year: number): Promise<AccountingTransferResult>;
  };
  /** Regel 133: Postfächer, aus denen Lieferantenbelege als Entwurf übernommen werden (nur Administration) */
  receiptInboxes: {
    list(): Promise<ReceiptInbox[]>;
    /** Vorschlag für ein neues Postfach: der eigene Mailserver */
    defaults(): Promise<{ imapHost: string; imapPort: number }>;
    /** prüft zuerst die Verbindung; übernommen wird nur, was danach eintrifft */
    save(id: Id | null, input: ReceiptInboxInput): Promise<ReceiptInbox>;
    remove(id: Id): Promise<void>;
  };
  inventory: ResourceService<InventoryItem, InventoryItemInput>;
  /** Linux-PC überwachen und vom Netz trennen (Regel 189), am Gerät im Inventar; nur Administration */
  deviceWatch: {
    get(itemId: Id): Promise<DeviceWatch>;
    /** Befehl zum Aufnehmen; ein früherer gilt sofort nicht mehr */
    link(itemId: Id): Promise<DeviceWatch>;
    /** true = trennen, false = wieder verbinden; der PC bestätigt meist innert einer Minute */
    separate(itemId: Id, separated: boolean): Promise<DeviceWatch>;
    /** Überwachung beenden: Der PC räumt Wazuh und das Programm selbst weg */
    end(itemId: Id): Promise<DeviceWatch>;
  };
  devices: ResourceService<InventoryDevice, InventoryDeviceInput>;
  handovers: ResourceService<InventoryHandover, InventoryHandoverInput>;
  files: ResourceService<FileRecord, FileInput> & {
    /** meta.id: Wiederherstellung mit fester ID (G37); vorhandene ID → Konflikt */
    upload(file: File, meta: Partial<FileInput> & { id?: Id }, onProgress?: (pct: number) => void, signal?: AbortSignal): Promise<FileRecord>;
    /** Altversion CMX Files: markierte Dateien in einen Ordner (oder die oberste Ebene) verschieben. */
    move(ids: Id[], folderId: Id | null): Promise<number>;
    /** Dateiinhalt (G37 Export); in der Frontend Edition nur für in der Sitzung hochgeladene Dateien */
    content(id: Id): Promise<Blob>;
    /** 6.4 Neue Version hochladen (Office lokal bearbeitet): ersetzt den Inhalt, der bisherige bleibt als Version erhalten. */
    replaceContent(id: Id, file: File, expectedVersion: number, onProgress?: (pct: number) => void, signal?: AbortSignal): Promise<FileRecord>;
    /** 6.4 Versionen, neueste zuerst (aktuelle eingeschlossen) */
    revisions(id: Id): Promise<FileRevision[]>;
    /** 6.4 Inhalt einer früheren Version */
    revisionContent(id: Id, revision: number): Promise<Blob>;
    /** 6.4 Frühere Version wiederherstellen (als neue Version; nichts geht verloren) */
    restoreRevision(id: Id, revision: number, expectedVersion: number): Promise<FileRecord>;
    /** 6.4 Status der Texterkennung (OCR) für die aktuelle Version */
    processing(id: Id): Promise<FileProcessing>;
    /** 6.4 Erneut verarbeiten; forceOcr: Texterkennung auch für PDFs mit vorhandenem Text */
    reprocess(id: Id, forceOcr?: boolean): Promise<FileProcessing>;
    /** Virenschutz (Regel 188): Sperre nach einem Fehlalarm aufheben, nur Administration */
    releaseVirus(id: Id): Promise<FileProcessing>;
  };
  /** Website mit Claude generieren: Beschreibung an der Instanz, Läufe (starten nur Administration) */
  siteGeneration: {
    brief(instanceId: Id): Promise<SiteBrief>;
    saveBrief(instanceId: Id, input: SiteBriefInput): Promise<SiteBrief>;
    uploadImage(instanceId: Id, file: File): Promise<SiteBriefImage>;
    /** Adresse der Bildvorschau */
    imageUrl(instanceId: Id, imageId: Id): string;
    info(instanceId: Id): Promise<SiteGenerationInfo>;
    preview(instanceId: Id): Promise<SiteGenerationPreview>;
    start(instanceId: Id, input: SiteGenerationStart): Promise<SiteGenerationInfo>;
    cancel(instanceId: Id): Promise<SiteGenerationInfo>;
  };
  /** Claude für Websites: eigener API-Schlüssel der Installation (nur Administration) */
  claude: {
    settings(): Promise<ClaudeSettings>;
    saveSettings(input: ClaudeSettingsInput): Promise<ClaudeSettings>;
    /** Schlüssel und Modell prüfen (Modell-Liste), ohne Text zu generieren */
    check(): Promise<{ model: string }>;
  };
  /** 8.5 SMS über das SMSly-Konto der Installation (Einstellungen nur Administration) */
  sms: {
    settings(): Promise<SmsSettings>;
    saveSettings(input: SmsSettingsInput): Promise<SmsSettings>;
    /** Zugang und Absender prüfen, ohne SMS zu versenden; liefert das Guthaben */
    check(): Promise<{ credits: number }>;
    send(input: SmsSendInput): Promise<SmsMessage>;
    /** Postausgang: Administration alle, sonst eigene (neueste zuerst, höchstens 200) */
    outbox(): Promise<SmsMessage[]>;
  };
  /** Online-Shop (20.12.2026): Freischaltung, Absender, Zahlungsfrist, Payrexx-API-Schlüssel (nur Administration) */
  shop: {
    settings(): Promise<ShopSettings>;
    saveSettings(input: ShopSettingsInput): Promise<ShopSettings>;
    /** Bestellung zu einer Rechnung (Regel 191) */
    order(receiptId: string): Promise<ShopReceiptOrder>;
    setDelivered(receiptId: string, delivered: boolean): Promise<ShopReceiptOrder>;
  };
  /** Payrexx-Zugang (API-Schlüssel nur schreibend) und Link „Online bezahlen“ je Rechnung */
  payrexx: {
    settings(): Promise<PayrexxSettings>;
    /** '' entfernt den Schlüssel */
    saveSecret(input: { secret: string; version: number }): Promise<PayrexxSettings>;
    /** Look-&-Feel-Profil der Zahlungsseite ('' = Standard von Payrexx) */
    saveLook(input: { lookAndFeel: string; version: number }): Promise<PayrexxSettings>;
    check(): Promise<{ ok: true; instance: string }>;
    link(receiptId: string): Promise<PayrexxLinkInfo>;
  };
  /** 8.5 Alarmierung: Systemalarme als Tickets, Alarmempfänger (nur Administration) */
  alarms: {
    settings(): Promise<AlarmSettings>;
    saveSettings(input: AlarmSettingsInput): Promise<AlarmSettings>;
    /** Testnachricht an den Alarmempfänger (höchstens alle 30 s je Kanal) */
    test(channel: 'email' | 'sms'): Promise<{ state: AlarmDeliveryState; error: string | null }>;
    keys(): Promise<AlarmKey[]>;
    /** Schlüssel wird nur hier einmal geliefert */
    createKey(label: string, source: AlarmSource): Promise<{ item: AlarmKey; key: string }>;
    revokeKey(id: Id): Promise<void>;
    incidents(): Promise<AlarmIncident[]>;
  };
  /** 7.1 Terminal (Termix) und Snippet-Ausführung */
  /** 7.4 Host-Sicherheit: Status je Server, Host-Reparatur, WAF/GeoBlocking je Instanz-Domain */
  hostSecurity: {
    status(serverId: Id): Promise<HostSecurity>;
    refresh(serverId: Id): Promise<ServerJob>;
    jobs(serverId: Id): Promise<ServerJob[]>;
    job(id: Id): Promise<ServerJob>;
    cancel(id: Id): Promise<ServerJob>;
    containers(serverId: Id): Promise<HostContainer[]>;
    refreshContainers(serverId: Id): Promise<ServerJob>;
    previewRepair(serverId: Id, containerId: string): Promise<HostIntent>;
    repair(serverId: Id, containerId: string, window: { start: string; end: string }, intentHash: string, requestKey: string): Promise<ServerJob>;
    site(instanceId: Id): Promise<SiteSecurityState>;
    savePolicy(instanceId: Id, policy: SiteSecurityPolicy, expectedVersion: number): Promise<{ policy: SiteSecurityPolicy; wafStage: number; version: number; appliedVersion: number | null; appliedAt: string | null }>;
    previewPolicy(instanceId: Id): Promise<HostIntent>;
    applyPolicy(instanceId: Id, intentHash: string, requestKey: string): Promise<ServerJob>;
    /** Reparaturen auf dem eigenen CMX-Server (Reparatur-Dienst, 17.12.2026); Hosting-Server: Neustart (22.12.2026) */
    actions(serverId: Id): Promise<HostActions>;
    runAction(serverId: Id, action: HostActionKind): Promise<HostActionRun>;
    /** Offene Ports je Server (Regel 184) und Entscheid „Erlauben“ oder „Schliessen“ */
    ports(serverId: Id): Promise<ServerPorts>;
    decidePort(serverId: Id, port: string, allow: boolean): Promise<ServerPorts>;
    /** Server, dessen Ports ein Ticket betrifft; null = kein solches Ticket */
    ticketPorts(ticketId: Id): Promise<ServerPorts | null>;
  };
  /** WordPress-Wartung (20.12.2026, Ersatz für WP Remote); Ändern nur Administration */
  wordpress: {
    site(instanceId: Id): Promise<WpSite>;
    /** Zustand sofort neu lesen (cmx-wp status, danach Sicherheitslücken) */
    refresh(instanceId: Id): Promise<WpSite>;
    /** sicheres Update starten (Sicherung → Update → Prüfung → bei Fehler zurück) */
    update(instanceId: Id, input: WpUpdateInput): Promise<{ runId: Id }>;
    restore(instanceId: Id, snapshot: string): Promise<{ runId: Id }>;
    scan(instanceId: Id): Promise<{ runId: Id }>;
    /** Anmelde-Adresse (richtet die Anmeldung über Pocket ID beim ersten Mal ein) */
    login(instanceId: Id, renew?: boolean): Promise<{ url: string; setup: boolean }>;
    setReportEmail(instanceId: Id, email: string): Promise<WpSite>;
    /** Bericht als PDF (laufender Monat bzw. JJJJ-MM) in Dateien ablegen, ohne Versand */
    report(instanceId: Id, month?: string): Promise<{ fileId: Id }>;
    overview(): Promise<WpOverview>;
    /** die eine WordPress-Vorlage (Plugins und Grundeinstellungen, 20.12.2026) */
    template(): Promise<WpTemplate>;
    saveTemplate(template: WpTemplate): Promise<WpTemplate>;
    /** Plugins im Verzeichnis wordpress.org suchen */
    searchPlugins(query: string): Promise<WpPluginHit[]>;
  };
  /** Backup-Überwachung der Hosting-Server (20.12.2026): Stand der täglichen Website-Sicherungen, nur lesen */
  siteBackups: {
    server(serverId: Id): Promise<ServerSiteBackups>;
  };
  /** 7.2 Plattformdienste: verbundene Dienste, Prüfaufträge, Prüfabläufe, Supportzugang, Nachweise */
  platform: {
    overview(): Promise<PlatformOverview>;
    /** Dienste aus der Installationskonfiguration übernehmen (Administration) */
    sync(): Promise<PlatformOverview>;
    preview(serviceId: Id): Promise<PlatformIntent>;
    /** Prüfung einplanen; dieselbe requestKey erstellt keinen zweiten Auftrag */
    check(serviceId: Id, intentHash: string, requestKey: string): Promise<PlatformAction>;
    actions(): Promise<PlatformAction[]>;
    cancel(actionId: Id): Promise<PlatformAction>;
    previewRun(): Promise<PlatformRunPreview>;
    startRun(previewHash: string, serviceIds: Id[], requestKey: string): Promise<PlatformRun>;
    runs(): Promise<PlatformRun[]>;
    resumeRun(runId: Id): Promise<PlatformRun>;
    grants(): Promise<SupportGrant[]>;
    createGrant(input: SupportGrantInput): Promise<SupportGrantCreated>;
    revokeGrant(id: Id): Promise<SupportGrant>;
    report(): Promise<PlatformReport>;
    reportCsv(): Promise<{ filename: string; content: string }>;
  };
  terminal: {
    status(): Promise<TerminalStatus>;
    /** Server in Termix abgleichen und Terminal-Adresse liefern */
    open(kind: TerminalObject, id: Id): Promise<TerminalTarget>;
    /** ausführbare Snippets für dieses Ziel (eigene und passende allgemeine) */
    snippets(kind: TerminalObject, id: Id): Promise<Snippet[]>;
    /** Freigabe: Snippet in einer neuen Termix-Sitzung ausführen (Inhalt per Prüfsumme bestätigt) */
    execute(kind: TerminalObject, id: Id, snippetId: Id, contentSha256: string): Promise<SnippetExecutionStart>;
    /** Ausführung abfragen (gleicht den Stand mit Termix ab) */
    execution(id: Id): Promise<SnippetExecution>;
    executions(kind: TerminalObject, id: Id): Promise<SnippetExecution[]>;
  };
  /** 8.5 Fernwartung (RustDesk): Verbindungsdaten und Serverstatus */
  remoteSupport: { info(): Promise<RemoteSupportInfo> };
  /** 6.4 Anwendungspasswörter für den WebDAV-Zugang (eigene; Passwort nur bei der Erstellung) */
  appPasswords: {
    list(): Promise<AppPassword[]>;
    create(label: string): Promise<{ item: AppPassword; password: string; username: string }>;
    revoke(id: Id): Promise<void>;
  };
  /** Bereich Monitoring: Übersicht aller eingebundenen Dienste und Detailansicht je Dienst */
  monitor: {
    overview(): Promise<MonitorOverview>;
    detail(key: MonitorSourceKey): Promise<MonitorDetail>;
  };
  /** KI-Zugang (MCP): eigene API-Schlüssel (Schlüssel nur bei der Erstellung) */
  apiKeys: {
    list(): Promise<ApiKey[]>;
    create(input: { label: string; scope: ApiKeyScope; expiresInDays: number | null }): Promise<{ item: ApiKey; token: string }>;
    revoke(id: Id): Promise<void>;
  };
  /** Persönlicher Tresor (Notizen + Dateien). ownerId nur für Admins (Lesezugriff, protokolliert). */
  vault: {
    list(ownerId?: Id): Promise<VaultItem[]>;
    getNote(id: Id): Promise<VaultNote>;
    saveNote(cmd: { id?: Id; expectedVersion?: number; data: VaultNoteInput }): Promise<VaultNote>;
    /** e2eTitle: bereits verschlüsselter Dateiname; der Inhalt ist dann ebenfalls im Browser verschlüsselt */
    upload(file: File, onProgress?: (pct: number) => void, signal?: AbortSignal, opts?: { e2eTitle?: string }): Promise<VaultItem>;
    /** Datei herunterladen (entschlüsselt) */
    download(id: Id): Promise<Blob>;
    remove(id: Id, expectedVersion?: number): Promise<void>;
    /** Ordner (15.12.2026): Löschen schiebt die Einträge auf die oberste Ebene */
    folders: {
      list(ownerId?: Id): Promise<VaultFolder[]>;
      save(f: { id?: Id; name: string; parentId: Id | null }): Promise<VaultFolder>;
      remove(id: Id): Promise<void>;
      /** Anzahl verschobener Einträge */
      move(ids: Id[], folderId: Id | null): Promise<number>;
    };
    /** Ende-zu-Ende-Tresor: nur Salt, Rundenzahl und verpackter Schlüssel (nie Passphrase oder Klartext) */
    e2e: {
      get(): Promise<VaultE2ESetup | null>;
      /** anlegen (ohne expectedVersion) oder Passphrase ändern (neu verpackt, mit Version) */
      save(setup: Omit<VaultE2ESetup, 'version'>, expectedVersion?: number): Promise<VaultE2ESetup>;
      /** Passphrase vergessen: alle E2E-Einträge und den Schlüssel endgültig löschen */
      reset(): Promise<{ removed: number }>;
    };
  };
  /** Zugangsdaten (Server/Instanzen): Besitzer + Admins + gezielte Freigaben. */
  credentials: ResourceService<Credential, CredentialInput> & {
    /** Passwort im Klartext; jeder Abruf wird protokolliert. */
    reveal(id: Id, purpose: 'show' | 'copy'): Promise<{ password: string }>;
  };
  projects: ResourceService<Project, ProjectInput>;
  tasks: ResourceService<Task, TaskInput>;
  /** G25 Termine im Kalender (lokal; Abgleich mit dem eigenen Stalwart-Kalender über calendarSync) */
  appointments: ResourceService<Appointment, AppointmentInput>;
  /** Phase 6: persönlicher Abgleich der eigenen Termine mit Stalwart (CalDAV) */
  calendarSync: {
    /** eigener Abgleich oder null (nicht eingerichtet) */
    get(): Promise<CalendarSync | null>;
    /** einrichten, ändern oder (enabled=false, url='') entfernen */
    save(input: CalendarSyncInput): Promise<CalendarSync | null>;
    /** Verbindung und Zugriff auf den Kalender prüfen, ohne etwas zu verändern */
    test(): Promise<{ ok: boolean; message: string }>;
    /** sofort abgleichen statt auf den nächsten Durchlauf zu warten */
    run(): Promise<CalendarSync | null>;
    /** Konflikt bewusst entscheiden; null = Termin ist danach für dich nicht mehr vorhanden */
    resolveConflict(appointmentId: Id, resolution: SyncResolution): Promise<Appointment | null>;
  };
  /** Terminbuchung durch Kunden (Regel 190): eigene buchbare Zeiten und weitere Kalender */
  booking: {
    settings(): Promise<BookingSettings>;
    save(input: BookingSettingsInput): Promise<BookingSettings>;
    /** alle Benutzer mit ihrem Zuschlag und ob sie buchbare Zeiten haben */
    people(): Promise<BookingPerson[]>;
    /** Zuschläge je Benutzer, als Text wie eingegeben („50%“ oder „50“, leer = keiner); nur Administration */
    saveSurcharges(input: { userId: Id; surcharge: string }[]): Promise<BookingPerson[]>;
  };
  /** G26 Zeiterfassung je Aufgabe, Ticket oder Projekt */
  timeEntries: ResourceService<TimeEntry, TimeEntryInput> & {
    /** Timer starten (Serverzeit); ein bereits laufender eigener Timer wird dabei gestoppt */
    start(target: TimeTarget, description: string): Promise<TimeEntry>;
    /** Timer stoppen: Dauer = Laufzeit in Minuten (mindestens 1) */
    stop(id: Id): Promise<TimeEntry>;
    /** Eigener laufender Timer oder null */
    running(): Promise<TimeEntry | null>;
    /**
     * Offene verrechenbare Zeit als Positionen übernehmen und als verrechnet markieren (eine Transaktion).
     * receiptId = bestehender Entwurf; null = neue Rechnung (Entwurf) für den Kontakt der Einträge.
     */
    bill(ids: Id[], receiptId: Id | null): Promise<Receipt>;
  };
  /** Artikel an Aufgabe, Ticket oder Projekt (22.12.2026) */
  workItems: ResourceService<WorkItem, WorkItemInput>;
  /** Leistungen abrechnen: offene Zeit, offene Artikel und Festpreise */
  services: {
    open(query: OpenServicesQuery): Promise<OpenServices>;
    /** Rechnungsentwurf für den Kontakt des Bezugs; prüft und sperrt die Leistungen in einer Transaktion */
    invoice(target: TimeTarget, picks: ServicePick[]): Promise<Receipt>;
  };
  tickets: ResourceService<Ticket, TicketInput> & {
    /** Altversion: Durchlauf- und Wartezeit aus der Statushistorie, getrennt von der erfassten Arbeitszeit. */
    timing(id: Id): Promise<TicketTiming>;
    /** Rohdaten der Quelle eines System-Tickets (Regel 163); null = keine */
    raw(id: Id): Promise<string | null>;
  };
  servers: ResourceService<Server, ServerInput>;
  instances: ResourceService<Instance, InstanceInput>;
  snippets: ResourceService<Snippet, SnippetInput>;
  sshKeys: ResourceService<SshPublicKey, SshPublicKeyInput>;

  /** Altversion „PDF-Signatur“: eigenes Zertifikat (erzeugen/erneuern/ein-aus: Administration), Signieren mit Beleg-Schreibrecht. */
  signing: {
    status(): Promise<SigningStatus>;
    renew(): Promise<SigningStatus>;
    setEnabled(enabled: boolean): Promise<SigningStatus>;
    sign(pdf: Uint8Array, info: { reason: string; fileName: string }): Promise<Uint8Array>;
  };
  /** Altversion „Beleg per E-Mail versenden“: persönliche SMTP-Einstellungen (Passwort nur schreibbar). */
  mail: {
    settings(): Promise<MailSettings>;
    saveSettings(input: MailSettingsInput): Promise<MailSettings>;
  };
  /** Konten, von denen CMX One Berichte, Alarme, Shop-Mails und Newsletter verschickt (nur Administration) */
  senders: {
    overview(): Promise<SenderOverview>;
    save(id: Id | null, input: SenderAccountInput): Promise<SenderAccount>;
    /** nur, solange es für nichts gewählt ist */
    remove(id: Id): Promise<void>;
    /** Testmail mit den eingegebenen Werten an die angemeldete Person (leeres Passwort = gespeichertes) */
    test(id: Id | null, input: SenderAccountInput): Promise<{ sentTo: string }>;
    choose(input: SenderChoiceInput): Promise<SenderOverview>;
  };
  /** Bestätigte Versandaufträge (eingefrorenes PDF) und Versandplan je Beleg; sichtbar nur für den Auftraggeber. */
  deliveries: {
    list(receiptId: Id): Promise<ReceiptDelivery[]>;
    send(cmd: SendReceiptCommand): Promise<ReceiptDelivery>;
    /** nur eingeplante, noch nicht übergebene Aufträge */
    cancel(id: Id): Promise<ReceiptDelivery>;
    rule(receiptId: Id): Promise<DeliveryRule | null>;
    saveRule(receiptId: Id, input: DeliveryRuleInput): Promise<DeliveryRule>;
    /** Link „online ansehen“ und seine Aufrufe; null = keine versendete Rechnung oder Offerte im Verkauf */
    online(receiptId: Id): Promise<ReceiptOnline | null>;
  };
  /** Altversion „E-Mail-Eingänge“ (5.7): Postfächer (Administration), Eingangsprotokoll, Konversation je Ticket. */
  ticketMail: {
    inboxes(): Promise<TicketInbox[]>;
    /** Entfernt den Eingang; Tickets und ihr Mailverlauf bleiben */
    removeInbox(id: Id): Promise<void>;
    saveInbox(id: Id | null, input: TicketInboxInput): Promise<TicketInbox>;
    /** Anmeldung an IMAP und SMTP prüfen, ohne etwas zu verändern */
    testInbox(id: Id): Promise<{ ok: boolean; message: string }>;
    /** sofort abrufen statt auf den nächsten Durchlauf zu warten */
    poll(id: Id): Promise<{ processed: number; quarantined: number; message: string }>;
    inbound(state?: InboundMail['state']): Promise<InboundMail[]>;
    resolveInbound(id: Id, action: InboundAction): Promise<InboundMail>;
    conversation(ticketId: Id): Promise<TicketConversation>;
    /** öffentliche Antwort per E-Mail (idempotent je Kommentar, Eingang und Empfänger) */
    reply(ticketId: Id, cmd: TicketReplyCommand): Promise<TicketMailMessage>;
  };
  /** Altversion CMX Projects: Freigaben je Projekt, Aufgabe oder Ticket (Verwalten-Stufe oder Administration). */
  grants: {
    list(entity: GrantEntity, id: Id): Promise<RecordGrant[]>;
    set(entity: GrantEntity, id: Id, grants: RecordGrant[]): Promise<RecordGrant[]>;
  };
  /** Mitglieder der organisatorischen Gruppen (Nachschlagetabelle „Projektgruppen“), nur Administration ändert. */
  groups: {
    members(groupId: Id): Promise<Id[]>;
    setMembers(groupId: Id, userIds: Id[]): Promise<Id[]>;
  };
  lookups: {
    list(type: LookupType): Promise<LookupValue[]>;
    all(): Promise<LookupValue[]>;
    /** Status-Tabellen verlangen eine Grundbedeutung (category). */
    create(type: LookupType, label: string, opts?: { category?: string }): Promise<LookupValue>;
    rename(id: Id, label: string): Promise<LookupValue>;
    /** Altversion: aktiv/inaktiv und Reihenfolge pflegen (inaktive Werte bleiben in bestehenden Datensätzen lesbar). */
    update(id: Id, patch: { label?: string; active?: boolean; sortOrder?: number; description?: string; parentId?: Id | null; category?: string | null }): Promise<LookupValue>;
    /** Altversion „verwendet in“: Anzahl Verweise je Nachschlagewert (nur verwendete Werte). */
    usage(): Promise<Record<Id, number>>;
    remove(id: Id): Promise<void>;
  };
  customFields: {
    list(module: CustomFieldDefinition['module']): Promise<CustomFieldDefinition[]>;
    save(def: Omit<CustomFieldDefinition, 'id'> & { id?: Id }): Promise<CustomFieldDefinition>;
    remove(id: Id): Promise<void>;
  };
  settings: {
    get(): Promise<SystemSettings>;
    update(patch: Partial<SystemSettings>): Promise<SystemSettings>;
  };
  preferences: {
    get(): Promise<UserPreferences>;
    update(patch: Partial<UserPreferences>): Promise<UserPreferences>;
  };
  notifications: {
    list(): Promise<Notification[]>;
    markRead(id: Id | 'all'): Promise<void>;
    /** Signale: seit `since` neu angelegte Tickets (für Ton und Hinweisfenster) */
    tickets(since: IsoDateTime): Promise<TicketSignal[]>;
    /** Signale: seit `since` eigene SLA-Mitteilungen (75 % bzw. überschritten) */
    sla(since: IsoDateTime): Promise<import('./mail-dashboard').SlaSignal[]>;
  };
  /** Verlauf eines Tickets: Antworten an den Kunden; eigene bearbeiten/löschen, Administration alle; jede Änderung im Protokoll. */
  comments: {
    list(entity: CommentEntity, entityId: Id): Promise<RecordComment[]>;
    /** Antwort an den Kunden (öffentlich); Internes gehört in die Kachel „Interne Notizen“ */
    add(entity: CommentEntity, entityId: Id, text: string): Promise<RecordComment>;
    edit(id: Id, text: string): Promise<RecordComment>;
    remove(id: Id): Promise<void>;
  };
  /**
   * Interne Notizen mit der Freigabe „Kommentieren“ (Regel 106): eigene anlegen, ändern und löschen; fremde und alle
   * übrigen Felder bleiben, wie sie sind. Mit der Freigabe „Bearbeiten“ speichert der Editor sie mit dem Datensatz.
   */
  notes: {
    save<E extends NoteGrantEntity>(entity: E, id: Id, notes: Note[], opts?: { expectedVersion?: number; pendingLookups?: PendingLookup[] }): Promise<NoteGrantRecord[E]>;
  };
  /** `entity`: nur in diesem Modul suchen („nur hier suchen“, 16.12.2026) */
  search(q: string, entity?: SearchHit['entity']): Promise<SearchHit[]>;
  audit(entity?: string, entityId?: Id): Promise<AuditEntry[]>;
  /** Altversion CMX Files: Ordner je Bereich mit Unterordnern; Löschen nur leer. */
  folders: {
    list(area: FileArea): Promise<Folder[]>;
    save(f: { id?: Id; name: string; parentId: Id | null; area: FileArea }): Promise<Folder>;
    remove(id: Id): Promise<void>;
  };
  /** Handbücher der Installation (Regel 185); `viewed` merkt nur Dateien aus dem Ordner „Handbücher“, je Person */
  handbooks: {
    list(): Promise<HandbookOverview>;
    viewed(id: Id): Promise<void>;
  };
  trash: {
    list(): Promise<TrashEntry[]>;
    restore(entity: string, id: Id): Promise<void>;
    purge(entity: string, id: Id): Promise<void>;
    /** Papierkorb leeren: alles endgültig löschen, was der Benutzer darf; noch verwendete Einträge bleiben. */
    empty(): Promise<{ purged: number; skipped: number }>;
  };
  portability: {
    /** R17: CSV je Ressource, stabile IDs. G34: Umfang markiert → gefiltert → alle (POST /export/<res>.csv, Body = Umfang). */
    exportCsv(resource: string, scope?: ExportScope): Promise<{ fileName: string; content: string; count: number }>;
    importCsv(resource: string, content: string): Promise<{ created: number; skipped: number; errors: string[] }>;
    /** G37: welche der IDs existieren bereits (auch im Papierkorb) – für die Rückfrage vor dem Import */
    existing(resource: string, ids: Id[]): Promise<{ id: Id; title: string; deleted: boolean }[]>;
    /**
     * G37: Datensätze mit ihren IDs anlegen; vorhandene überschreiben (aus dem Papierkorb geholt) oder überspringen.
     * `lookups`, `origin`: Namen der Herkunft – was es hier unter anderer ID gibt, wird über den Namen zugeordnet. Verknüpfungen auf
     * hier nicht vorhandene Datensätze entfallen und stehen in `lost`.
     */
    importRecords(resource: string, records: unknown[], mode: 'overwrite' | 'skip', lookups?: PortableLookup[], origin?: PortableOrigin): Promise<PortableImportResult>;
    /**
     * Verknüpfungen importierter Dateien (`<art>:<id>`) ergänzen, nachdem die Datensätze da sind. Ziele, die es hier nicht
     * gibt, werden ausgelassen; bestehende Verknüpfungen bleiben. Liefert die Anzahl neuer Verknüpfungen.
     */
    linkFiles(files: { id: Id; links: string[] }[]): Promise<{ linked: number }>;
  };
  /** System → Daten (nur Administration): alle Arbeitsdaten als ZIP sichern, löschen, wieder einspielen */
  systemData: {
    summary(): Promise<SystemDataSummary>;
    exportZip(): Promise<{ fileName: string; blob: Blob }>;
    deleteAll(confirm: string): Promise<{ deleted: number }>;
    importZip(file: File, mode: 'replace' | 'merge', onProgress?: (pct: number) => void): Promise<SystemDataImportResult>;
  };
  /** System → Updates (17.12.2026, nur Administration): veröffentlichte Versionen von GitHub, Update auslösen */
  systemUpdates: {
    overview(): Promise<SystemUpdateOverview>;
    /** Update auf diese Version auslösen (Server führt `deploy/cmx.sh update` aus, mit Sicherung vorher) */
    start(version: string): Promise<SystemUpdateOverview>;
    /**
     * Zusatzdienst auf eine Version (Tag des Abbilds; „tested“ = mit CMX One getestete Version) bzw. mit
     * restore=true Programm und Daten zurück auf den Stand vor dem letzten Update
     */
    startService(key: string, version: string | null, restore?: boolean): Promise<SystemUpdateOverview>;
  };
  /** System → Pakete (Regel 136, nur Administration): Pakete ein- und ausschalten, Grösse der lokalen KI */
  systemPackages: {
    overview(): Promise<SystemPackagesOverview>;
    /** Auftrag an den Server: sichern, Dienste einrichten bzw. anhalten (Daten bleiben), Menüs anpassen */
    change(packages: PackageKey[], ai: AiSize, virus: boolean): Promise<SystemPackagesOverview>;
  };
  /** System → VPN (Regel 181, nur Administration): Zustand der Sperre, Notzugang, gemeinsames VPN */
  systemVpn: {
    overview(): Promise<SystemVpnOverview>;
    /** 30 Minuten ohne VPN, nur für die eigene Internet-Adresse; open=false schliesst sofort */
    emergency(open: boolean): Promise<SystemVpnOverview>;
    /** Beitrittscode des gemeinsamen VPN-Servers einlösen */
    join(code: string): Promise<SystemVpnOverview>;
    /** zurück zum eigenen NetBird */
    leave(): Promise<SystemVpnOverview>;
    /** Website-Server nochmals vorbereiten: vor dem Beitritt für den Rückweg, danach zum Aufnehmen */
    prepareWebsite(serverId: Id): Promise<SystemVpnOverview>;
  };
  integrations: { status(): Promise<ExternalServiceStatus[]> };
  /** 8.3 Wetter neben der Uhr: Daten über den CMX-Server (Open-Meteo), Ort durch die Administration */
  weather: {
    get(): Promise<Weather>;
    settings(): Promise<WeatherSettings>;
    saveSettings(s: WeatherSettings): Promise<WeatherSettings>;
    searchPlaces(query: string): Promise<WeatherPlace[]>;
  };
  /** Aktuelle Warnungen des BACS (Regel 126): Titel, Datum und Link, einmal am Tag vom Server gelesen */
  securityNotices: { list(): Promise<SecurityNotices> };
  /** 8.3 Neue E-Mails: persönliches Postfach (IMAP, nur lesend) */
  mailbox: {
    settings(): Promise<MailboxSettings>;
    save(input: MailboxSettingsInput): Promise<MailboxSettings>;
    test(): Promise<{ ok: true; message: string }>;
    unread(refresh?: boolean): Promise<UnreadMailbox>;
    /** Mail-Dashboard: Kennzahlen, neueste, VIP-Absender (Zwischenspeicher 60 s, `refresh` erzwingt) */
    overview(refresh?: boolean): Promise<MailOverview>;
    /** E-Mail-Verlauf mit einer Adresse (Kontakt) */
    history(address: string): Promise<MailHistory>;
    /** Passwort des eigenen Postfachs (zum Kopieren für die Webmail-Anmeldung) */
    password(): Promise<{ address: string; password: string }>;
    /** Einmal-Adresse, die im Webmail direkt anmeldet (Bulwark-Übergabe); not_found, wenn nicht eingerichtet */
    webmailLogin(): Promise<{ url: string }>;
  };
  /** MailScan (Regel 125): Spamfilter mit Sperrliste und KI-Prüfung für eigene Postfächer und Postfächer von Kunden */
  spam: {
    /** eigenes Postfach */
    status(): Promise<SpamStatus>;
    /** „Kein Spam“: zurück in den Posteingang, Absender künftig nie aussortieren */
    restore(itemId: Id): Promise<void>;
    /** Sperre aufheben (Administration) oder „Kein Spam“ entfernen */
    removeSender(id: Id): Promise<void>;
    /* ab hier nur Administration */
    overview(): Promise<SpamOverview>;
    saveSettings(input: { mode: SpamMode; ticketOnFailure: boolean }): Promise<void>;
    /** Adresse oder Domain für alle sperren */
    block(value: string): Promise<void>;
    /** Postfächer zur Auswahl: eigener Mailserver und E-Mail-Adressen der Kontakte */
    candidates(): Promise<SpamCandidates>;
  };
  /** 8.3 Systemstatus (Administration) */
  systemStatus(): Promise<SystemStatus>;
  /** 1.4/1.5 Karte und Adresssuche: amtliches Adressverzeichnis (swisstopo) lokal, Kartenvorschau über den CMX-Server */
  geo: {
    settings(): Promise<MapSettings>;
    saveSettings(s: MapSettings): Promise<MapSettings>;
    /** Amtliches Verzeichnis der Schweiz */
    directory(): Promise<AddressDirectory>;
    /** Alle Verzeichnisse: Schweiz und die gewählten weiteren Länder */
    directories(): Promise<AddressDirectory[]>;
    /** Verzeichnis eines Landes aktualisieren (ohne Angabe: Schweiz) */
    importDirectory(country?: string): Promise<AddressDirectory>;
    /** Strassensuche im Verzeichnis des Landes (ohne Angabe: Schweiz) */
    searchAddresses(query: string, country?: string): Promise<AddressSuggestion[]>;
    locate(address: LocateInput): Promise<GeoPoint | null>;
    /** Bildadresse einer Kartenkachel (Web-Mercator z/x/y; ohne Quelle: Landeskarte swisstopo) */
    tileUrl(z: number, x: number, y: number, source?: MapSource): string;
  };
  /** G32 Überwachung (Beszel/Uptime Kuma, bis Phase 6 simuliert) – nur lesend */
  monitoring: {
    server(id: Id): Promise<ServerMonitoring>;
    instance(id: Id): Promise<InstanceReachability>;
    /** Phase 6: Anbindung Beszel/Uptime Kuma (Konfiguration der Installation, letzte Abfrage) */
    status(): Promise<MonitoringStatus>;
  };
  /** G04 Video (Frigate, Phase 6) – nur Administration, Zugriffe protokolliert; kein Videostrom durch CMX */
  video: {
    config(): Promise<VideoConfig>;
    cameras(): Promise<VideoCamera[]>;
    snapshot(cameraId: string): Promise<VideoSnapshot>;
    /** „Darf öffentlich gezeigt werden“: Kamera auf öffentlichen Displays erlauben (Standard: nein) */
    setPublic(cameraId: string, isPublic: boolean): Promise<void>;
    events(filter?: { cameraId?: string; label?: string }): Promise<VideoEvent[]>;
  };
  /** Newsletter (Listmonk, 16.12.2026): Übersicht nur Administration; Listen je Kontakt mit Kontaktrechten */
  newsletter: {
    overview(): Promise<NewsletterOverview>;
    contact(contactId: Id): Promise<NewsletterContact>;
    /** Listen eines Kontakts setzen: neue Listen „Bestätigung offen“ (Double-Opt-in), Abmeldungen bleiben bestehen */
    setContact(contactId: Id, input: NewsletterContactInput): Promise<NewsletterContact>;
  };
  /** Geräte-Überwachung pro Kunde (FleetDM, 20.12.2026): Geräte eines Kontakts; Zuweisung von Hand (Server-Rechte) */
  fleet: {
    contactHosts(contactId: Id): Promise<FleetContactHosts>;
    /** Gerät einem Kontakt zuweisen; null entfernt die Zuweisung von Hand (dann gilt wieder die Seriennummer) */
    assign(hostId: number, contactId: Id | null): Promise<void>;
  };
  /** Display: Bildschirme direkt in CMX (20.12.2026) – nur Administration, Änderungen protokolliert */
  displays: {
    list(): Promise<DisplayDevice[]>;
    get(id: Id): Promise<DisplayDevice>;
    /** neues Gerät mit dem Code von seinem Bildschirm anmelden */
    claim(input: DisplayClaimInput): Promise<DisplayDevice>;
    save(id: Id, input: DisplayDeviceInput, version?: number): Promise<DisplayDevice>;
    reload(id: Id): Promise<DisplayDevice>;
    /** abmelden: das Gerät zeigt danach wieder einen Code */
    remove(id: Id): Promise<void>;
  };
  /** Adressen der Kundenseite für QR-Aufkleber (Regel 148); vergibt fehlende Codes, sie bleiben für immer beim Artikel */
  articlePages: { codes(ids: Id[]): Promise<ArticlePageCode[]> };
  /** Visitenkarte am eigenen Kontakt (Regel 116); null, wenn der Kontakt keinem Benutzer gehört oder einem anderen (ausser Administration) */
  businessCard: {
    get(contactId: Id): Promise<BusinessCard | null>;
    save(contactId: Id, input: BusinessCardInput, version: number): Promise<BusinessCard>;
    /** Link und Kontaktdatei an eine Adresse, über das eigene Postfach der angemeldeten Person; nur eingeschaltete Karten */
    send(contactId: Id, to: string): Promise<void>;
  };
  /** Eigene Kacheln der Displays (Regel 113) – nur Administration */
  displayTiles: {
    /** Datenquellen, zu denen CMX hier wirklich Werte hat, mit ihren wählbaren Datensätzen */
    sources(): Promise<AvailableTileSource[]>;
    list(): Promise<DisplayTile[]>;
    get(id: Id): Promise<DisplayTile>;
    /** ohne id neu */
    save(id: Id | undefined, input: DisplayTileInput, version?: number): Promise<DisplayTile>;
    duplicate(id: Id): Promise<DisplayTile>;
    remove(id: Id): Promise<void>;
    /** ungespeicherte Einstellungen in jedem passenden Typ mit echten Werten */
    preview(input: DisplayTileInput): Promise<TileView[]>;
    /** Werte gespeicherter Kacheln; bei „public“ wie auf einem öffentlichen Bildschirm */
    views(ids: Id[], usage: TemplateUsage): Promise<{ id: Id; view: TileView }[]>;
  };
  /** Freigegebene Kacheln in den Dashboards der Module: nur, was die angemeldete Person sehen darf */
  dashboardTiles: {
    list(): Promise<DashboardTile[]>;
    views(ids: Id[]): Promise<{ id: Id; view: TileView }[]>;
  };
  /** Eigene Vorlagen: Kacheln auf einem Raster (Regel 113) */
  displayTemplates: {
    list(): Promise<DisplayTemplate[]>;
    get(id: Id): Promise<DisplayTemplate>;
    save(id: Id | undefined, input: DisplayTemplateInput, version?: number): Promise<DisplayTemplate>;
    duplicate(id: Id): Promise<DisplayTemplate>;
    remove(id: Id): Promise<void>;
    /** fertige Vorlage als eigene anlegen, samt Kacheln */
    copyReady(key: string): Promise<DisplayTemplate>;
  };
  backup: {
    overview(): Promise<BackupOverview>;
    /** Sicherung einplanen (der Sicherungsdienst führt sie aus) */
    runNow(): Promise<BackupOverview>;
    /** Kopia-Sicherung: Einstellungen nur mit backup.manage */
    settings(): Promise<BackupSettings>;
    saveSettings(input: BackupSettingsInput): Promise<BackupSettings>;
    /** Repository verbinden bzw. beim ersten Mal anlegen */
    connect(): Promise<BackupOverview>;
    /** Snapshots prüfen und das Zurückspielen in getrennter Umgebung proben (echte Daten bleiben unberührt) */
    verify(): Promise<BackupOverview>;
    /** G01: Snapshot bzw. Unterordner einer früheren Auflistung durchsuchen (Auftrag an den Sicherungsdienst) */
    browse(snapshotId: string, from?: { requestId: Id; name: string }): Promise<BackupBrowse>;
    browseStatus(requestId: Id): Promise<BackupBrowse>;
    /** G01: Datei aus einer Auflistung bereitstellen lassen, danach herunterladen (nur Administration, protokolliert) */
    extract(requestId: Id, name: string): Promise<BackupExtract>;
    extractStatus(id: Id): Promise<BackupExtract>;
    download(id: Id): Promise<Blob>;
    /** Website auf einen Stand aus dem Speicher zurücksetzen (Regel 186) */
    restoreSite(snapshotId: string): Promise<BackupOverview>;
  };
}

export interface SystemDataSummary {
  tables: number;
  rows: number;
  files: number;
  fileBytes: number;
  counts: Record<string, number>;
}
/** Veröffentlichte Version (GitHub Release vX.Y.Z) */
export interface SystemUpdateRelease {
  version: string;
  publishedAt: string | null;
  /** Änderungen (Text des Releases, gekürzt) */
  notes: string;
  url: string;
}
export type SystemUpdateRunState = 'requested' | 'running' | 'succeeded' | 'watching' | 'failed' | 'unclear';
/** Letzter bzw. laufender Update-Lauf auf dem Server */
export interface SystemUpdateRun {
  state: SystemUpdateRunState;
  /** 'cmx' oder Schlüssel des Zusatzdienstes */
  target: string;
  targetLabel: string;
  action: 'update' | 'restore';
  version: string;
  from: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  /** Protokoll von deploy/cmx.sh update (Ende, höchstens ~64 KB) */
  log: string;
}
export interface SystemUpdateOverview {
  installed: string;
  latest: string | null;
  releases: SystemUpdateRelease[];
  /** Versionen nicht abrufbar (z. B. GitHub nicht erreichbar) */
  releasesError: string | null;
  /** Update-Dienst auf dem Server eingerichtet (sonst nur Anzeige) */
  available: boolean;
  unavailableReason: string | null;
  run: SystemUpdateRun | null;
  /** Zusatzdienste dieser Installation (Stand vom Update-Dienst des Servers, alle 5 Minuten) */
  services: SystemServiceUpdate[];
}
export interface SystemPackagesOverview {
  packages: PackageKey[];
  /** null = eigene KI ausserhalb dieses Servers oder keine: nicht umschaltbar */
  ai: AiSize | null;
  /** Virenschutz (Regel 188) eingeschaltet */
  virus: boolean;
  available: boolean;
  unavailableReason: string | null;
  /** dieser Server; freier Platz unbekannt = null */
  server: { memMb: number; cpus: number; diskFreeGb: number | null };
  /** laufender Auftrag des Update-Dienstes oder letzte Umstellung der Pakete */
  run: SystemUpdateRun | null;
}
export type VpnWebsiteState = 'ok' | 'prepare' | 'running' | 'failed';
export interface SystemVpnOverview {
  /** NetBird auf diesem Server eingerichtet und Stand lesbar */
  installed: boolean;
  available: boolean;
  unavailableReason: string | null;
  /** Mitglied im gemeinsamen VPN-Server statt eigenes NetBird */
  shared: boolean;
  /** gemeinsames VPN: Ein Gerät ist darüber angekommen, das eigene NetBird ist angehalten */
  confirmed: boolean;
  /** Adresse für die NetBird-App */
  url: string | null;
  connected: boolean;
  /** getrennt seit */
  downSince: IsoDateTime | null;
  locked: boolean;
  /** Sperre in deploy/.env ausgeschaltet */
  off: boolean;
  emergency: { ip: string; until: IsoDateTime } | null;
  /** Internet-Adresse, von der diese Anfrage kommt (nur öffentliche IPv4) */
  myIp: string | null;
  /** Website-Server; prepare = vor dem Beitritt bzw. zum Aufnehmen nochmals vorbereiten */
  websites: { id: Id; name: string; state: VpnWebsiteState }[];
  run: SystemUpdateRun | null;
}
export interface SystemServiceVersion {
  /** Tag (1.2.3) oder bei Abbildern ohne Versions-Tags der Digest „@sha256:…“ */
  version: string;
  /** z. B. „latest“ beim Digest */
  label?: string | null;
  /** Stand des Tags (nur Docker Hub) */
  date?: string | null;
  /** mit der installierten CMX-Version getestet (Vorgabe in deren Compose-Dateien) */
  tested: boolean;
  /** andere Hauptversion als die installierte */
  major: boolean;
}
export type SystemServiceUpdateState = 'ok' | 'running' | 'watching' | 'rolled_back' | 'restored';
export interface SystemServiceUpdate {
  key: string;
  label: string;
  /** Abbild ohne Tag, z. B. stalwartlabs/stalwart */
  repo: string;
  /** installierter Tag bzw. „@sha256:…“, wenn das Abbild nur per Digest festgelegt ist */
  installed: string;
  /** getesteter Tag laut installierter CMX-Version */
  tested: string;
  /** andere als die getestete Version gewählt */
  override: boolean;
  health: 'healthy' | 'starting' | 'crashed' | 'stopped';
  /** neueste zuerst, höchstens 15 */
  versions: SystemServiceVersion[];
  versionsError: string | null;
  /** Fallback-Überwachung läuft bis */
  watchUntil: string | null;
  /** letzte Updates (neueste zuerst) */
  history: { at: string; from: string; to: string; state: SystemServiceUpdateState; backup: string | null }[];
  /** Sicherung vom letzten Update vorhanden → Programm und Daten zurück möglich */
  canRestore: boolean;
}
export interface SystemDataImportResult {
  mode: 'replace' | 'merge';
  rows: number;
  files: number;
  errors: string[];
  skippedTables: string[];
}
