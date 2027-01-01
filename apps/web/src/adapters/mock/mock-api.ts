/**
 * Mock-Adapter: erfüllt den Vertrag `CmxApi` vollständig mit simulierten Daten.
 * Ausschliesslich für isolierte Entwicklung und Tests. Simulierte Schnittstellen sind in der UI gekennzeichnet.
 */
import {
  articleCode,
  articleLabelNumber,
  articleLinkIssues,
  countryTimeZone,
  REGION_COUNTRIES,
  withHomeCountry,
  billsServices,
  claimIssue,
  fixedShareOf,
  openServices,
  projectBillingIssues,
  recipientBlock,
  servicePickIssues,
  servicePositions,
  withoutSource,
  asReceiptType,
  checkCopyTypes,
  receiptLinks,
  saveWithOpenServices,
  workItemIssues,
  pickBillingAddress,
  pickMainAddress,
  normalizeDeliveryFlag,
  normalizePortal,
  round2,
  type IsoDate,
  type OpenServices,
  type OpenServicesQuery,
  type ReceiptPosition,
  type WorkItem,
  type WorkItemInput,
  joinLight,
  lightEmpty,
  assistantText,
  cleanLight,
  lightPreview,
  lightToPlain,
  EMAIL_SIMPLE_RE,
  DEFAULT_WP_TEMPLATE,
  wpTemplateIssues,
  type WpSetupChoice,
  INSTANCE_HOSTED_TEXT,
  isWordPress,
  wpUpdateCount,
  DEVICE_LINK_HOURS,
  type DeviceWatch,
  type FleetHost,
  type WpRun,
  type WpSite,
  capabilityOf,
  hostingDomain,
  stageDomainFor,
  SITE_FILE_EXT,
  sitePasswordIssue,
  type SiteExport,
  parsePublicKeys,
  prepareIssues,
  type HostingRun,
  type HostingStep,
  DEPLOY_TRIGGER_TEXT,
  normalizeDomain,
  siteSlug,
  WEBSITE_APPLICATION,
  websiteCreateIssues,
  websiteSettingsIssues,
  websiteFormsIssues,
  type Website,
  type WebsiteDeploy,
  DEFAULT_SITE_POLICY,
  sitePolicyIssues,
  type SiteSecurityPolicy,
  PLAYABLE_VIDEO,
  GEO_MODE_TEXT,
  SERVER_JOB_TEXT,
  WAF_MODE_TEXT,
  wafEffective,
  PLATFORM_STATE_TEXT,
  SUPPORT_GRANT_MINUTES,
  shownState,
  supportGrantIssues,
  SSH_USER_RE,
  snippetExecutable,
  sshAddress,
  backupEndpoint,
  backupPrefix, backupReady,
  backupSettingsIssues,
  smsNumber,
  NETSCAN_STATE_TEXT,
  type Netscan,
  type NetscanInput,
  type NetscanStatus,
  type NetscanTarget,
  type NetscanTargets,
  WEBSCAN_STATE_TEXT,
  webscanEntries,
  type Webscan,
  type WebscanInput,
  sitescanAddress,
  sitescanScore,
  SITESCAN_POINTS,
  SITESCAN_SEO,
  SITESCAN_STATE_TEXT,
  type Sitescan,
  type SitescanInput,
  type SitescanResult,
  type SitescanStatus,
  isAlarmSource,
  SMS_NUMBER_RE,
  smsSendIssues,
  smsSettingsIssues,
  claudeSettingsIssues,
  BRIEF_LANGUAGE,
  claudeModelLabel,
  siteBriefIssues,
  type SiteBriefImage,
  type SiteGenerationInfo,
  htmlText,
  officeText,
  readZip,
  writeZip,
  TextExtractionError,
  textFormat,
  validText,
  type FileProcessing,
  type SnippetExecution,
  type TerminalObject,
  type HostSecurity,
  type ServerJob,
  type PlatformAction,
  type PlatformRun,
  type PlatformServiceKey,
  type SupportGrant,
  addressPointIssues,
  aiFitFacts,
  AI_SIMILAR_MIN,
  AI_TASK_MODULE,
  simulatedInterpretation,
  textSimilarity,
  type AiAnalysis,
  type AssistantChat,
  type AssistantMessage,
  ASSISTANT_LIMITS,
  type AiSource,
  type AiTask,
  DEFAULT_MAP_SETTINGS,
  type MapSettings,
  mapSettingsIssues,
  ROUTE_PROVIDER_TEXT,
  type AddressDirectory,
  ApiError,
  DEFAULT_WEATHER_PLACE,
  mailboxIssues,
  placeIssues,
  worstHealth,
  type MailboxSettings,
  type SystemCheck,
  type WeatherSettings,
  inboxIssues,
  isEmail,
  ticketSubject,
  type TicketInbox,
  DELIVERY_STATE_TEXT,
  localToUtc,
  mailSettingsIssues,
  nextOccurrence,
  ruleIssues,
  sendIssues,
  type DeliveryRule,
  type DeliveryState,
  type MailSettings,
  type ReceiptDelivery,
  allowedOrUnchanged,
  isReceiptOverdue,
  ORIGINAL_RECEIPT_MIME,
  RECEIPT_ORIGIN_TEXT,
  type Folder,
  favoriteLinkIssue,
  MAX_DASHBOARD_TILES,
  TILE_SIZES,
  customValueIssue,
  mergeSecretValues,
  redactSecretValues,
  SECRET_FIELD_PERMISSION,
  type CustomFieldValue,
  ticketTiming,
  withVariantCost,
  refreshedOwners,
  partInUseError,
  variantInUseError,
  VARIANT_IN_USE_HINT,
  partIssues,
  partOrderOk,
  partArticleIds,
  completePositions,
  completeArticle,
  articleStructureIssues,
  articleShape,
  variantName,
  articleVariantTitle,
  assignArticleNumbers,
  articleNumberRows,
  nextArticleNumber,
  hasParts,
  checkCountrySelection,
  COUNTRY_MODULES,
  PACKAGE_KEYS,
  withRequired,
  type AiSize,
  type PackageKey,
  type SystemPackagesOverview,
  countryName,
  currenciesFor,
  selectedCountries,
  LOOKUP_DESCRIBED,
  LOOKUP_TYPES,
  can,
  contactListName,
  contactChannels,
  CONTACT_REPORT_DEFAULT_SECTIONS,
  CONTACT_REPORT_SECTIONS,
  SECURITY_NOTICE_PAGES,
  RECEIPT_STATUS_TEXT,
  RECEIPT_TYPE_TEXT,
  PAYMENT_STATUS_TEXT,
  normalizeLookupLabel,
  parsePublicSshKey,
  permissionsForRole,
  receiptNumberBase,
  retypeReceiptNumber,
  repeatsReceiptNumber,
  RECEIPT_RENUMBER_STATUS,
  uniqueReceiptNumber,
  formatInventoryNumber,
  formatSetNumber,
  HANDOVER_KIND_TEXT,
  INVENTORY_STICKY_STATUSES,
  PART_STATUS_TEXT,
  SET_STATE_TEXT,
  VARIANT_STATUS_TEXT,
  defaultVariant,
  HEALTH_TEXT,
  PROJECT_STATUS_TEXT,
  PRIORITY_TEXT,
  TASK_STATUS_TEXT,
  TICKET_STATUS_TEXT,
  SNIPPET_SCOPE_TEXT,
  ENTITY_LABEL,
  INTEGRATION_SERVICES,
  parseCamt,
  buildPain001,
  checkPaymentOrder,
  PAYMENT_FILE_VOID,
  paymentCandidates,
  paymentFileNames,
  withPaymentDetails,
  type PaymentDetails,
  type PaymentOrder,
  matchBills,
  matchInvoice,
  openBills,
  receiptFolderPath,
  receiptTotals,
  CamtParseError,
  type CamtEntry,
  type OpenInvoice,
  type AuditEntry,
  type CmxApi,
  type Contact,
  type FieldError,
  type Id,
  type ListQuery,
  type ListResult,
  type LookupType,
  type LookupValue,
  type ModuleKey,
  type RecordMeta,
  type ResourceService,
  type SaveCommand,
  type SearchHit,
  type Session,
  type SessionUser,
  type TrashEntry,
  TRASH_RETENTION_DAYS,
  trashPurgeAt,
  type ExternalServiceStatus,
  type Receipt,
  type InventoryItem,
  type FileRecord,
  type Article,
  type ArticleInput,
  type ArticleVariant,
  type InventoryDevice,
  type InventoryDeviceInput,
  type InventoryHandover,
  type InventoryHandoverInput,
  type Server,
  type ServerInput,
  type Instance,
  type InstanceInput,
  type Project,
  type ProjectInput,
  type Task,
  type TaskInput,
  type Ticket,
  type TicketInput,
  type Snippet,
  type SnippetInput,
  type SshPublicKey,
  type SshPublicKeyInput,
  type BankAccount,
  type BankAccountInput,
  type PortableImportResult,
  type PaymentTransaction,
  type PaymentTransactionInput,
  type Credential,
  type CredentialInput,
  qrStandardOptions,
  isValidBic,
  isQrIban,
  isSepaIban,
  LETTER_PROFILES,
  RECEIPT_TYPE_ORDER,
  isValidPayrexxTerminalId,
  PAYREXX_INSTANCE_ERROR,
  payrexxInstance,
  CONTACT_STATUS,
  TRANSACTION_STATE_TEXT,
  transactionState,
  allocationIssues,
  amountIssues,
  allocationSummary,
  GRANT_LEVEL_TEXT,
  GRANT_LEVELS,
  E2E_TOKEN_RE,
  isE2EFile,
  base64ToBytes,
  bytesToBase64,
  createSelfSignedCertificate,
  PdfSignError,
  signPdf,
  toPem,
  type SignCrypto,
  type SigningStatus,
  GRANT_RANK,
  DEFAULT_VAT_PERCENT,
  moduleDefaultCurrency,
  appointmentIssues,
  runningMinutes,
  timeBillingIssues,
  timeEntryIssues,
  timePositions,
  type Appointment,
  type AppointmentInput,
  type TimeEntry,
  type TimeEntryInput,
  recordAccess,
  type CommentEntity,
  type GrantEntity,
  type GrantLevel,
  isStatusLookup,
  isKindLookup,
  normalizeArticleBilling,
  normalizeBookingFields,
  normalizeBookingVariants,
  BOOKING_DEFAULTS,
  bookingCalendarUrl,
  bookingSettingsIssues,
  bookingFieldIssues,
  parseSurcharge,
  LOOKUP_KIND_TEXT,
  resolveStatus,
  STATUS_CATEGORY_TEXT,
  type StatusLookupType,
  richTextToPlain,
  sanitizeRichText,
  RICH_TEXT_MAX,
  derivedPaymentStatus,
  freeInvoiceStatus,
  PAYREXX_LOOK_ERROR,
  PAYREXX_LOOK_RE,
  receiptMailIssues,
  isOnlineReceipt,
  receiptPageUrl,
  sanitizeMailHtml,
  notesText,
  type Note,
  type RecordComment,
  DEFAULT_ADDRESS_BOOK_ID,
  meetingInputIssues,
  meetingInviteIssues,
  meetingJoinUrl,
  meetingMinutes,
  type Meeting,
  addressBookIssues,
  davCollectionUrl,
  syncInputIssues,
  type AddressBook,
  simulatedServerMonitoring,
  simulatedReachability,
  simulatedCameras,
  simulatedStill,
  simulatedVideoEvents,
  displayDeviceIssues,
  displayScreenTitle,
  normalizeDisplayOptions,
  DISPLAY_CODE_RE,
  type DisplayDevice,
  BACKUP_EXTRACT_MAX_BYTES,
  isBackupEntryName,
  type BackupEntry,
  API_KEY_SCOPES,
  type Agreement,
  type AgreementInput,
  type KnowledgeEntry,
  type KnowledgeEntryInput,
  knowledgeIssues,
  SLA_DEFAULT_TIMES,
  slaTimesIssues,
  slaCalendarIssues,
  SLA_DEFAULT_CALENDAR,
  agreementIssues,
  agreementState,
  agreementPeriodAmount,
  agreementReceiptPositions,
  agreementArticleIssues,
  AGREEMENT_STATE_TEXT,
  AGREEMENT_INTERVAL_TEXT,
  type BudgetItem,
  type BudgetItemInput,
  budgetIssues,
  budgetBookingIssues,
  budgetSuggestions,
  autoBudgetBookings,
  type BudgetSuggestContext,
  BUDGET_INTERVAL_TEXT,
  BUDGET_KIND_TEXT,
  formatAgreementNumber,
  periodOf,
  nextPeriodStart,
  agreementDueDate,
  siteBackupState,
  yearArchive,
  accountingBankRows,
  accountingFileName,
  accountingIssues,
  accountingItems,
  accountingReady,
  abacusArchive,
  bananaArchive,
  EMPTY_ACCOUNTING,
  type AccountingArchiveSource,
  type AccountingScope,
  type AccountingSettings,
  yearArchiveName,
  exemptPayments,
  cleanIban,
  buildReceiptPdf,
  positionIssues,
  renderReceiptPdf,
  NO_SERVICE_PERIOD,
  wholeMonths,
  receiptInboxIssues,
  isSesHost,
  NEWSLETTER_NEEDS_SES,
  senderAccountIssues,
  type SenderAccount,
  type SenderAccountInput,
  type SenderOverview,
  type ReceiptInbox,
  NO_MAILBOX,
  NO_SYSTEM_MAILBOX,
  addDays,
  type WebsiteStatsPeriod,
  zoneDay,
  zoneFileStamp,
  zoneTime,
  zoneParts,
  csvFile,
  csvReadme,
} from '@cmx/contracts';
import { MockDb, type Collections, type DbState, type MockAddressBook, type MockNetscan, type MockSitescan } from './db';
import { mockDisplayTiles } from './display-tiles';
import { MOCK_AI_MODEL, mockEmployee } from './employee';
import { MAILSCAN_STATE_TEXT, mailscanIssues, mailscanSameLogin, type Mailscan, type MailscanInput, type MailscanState } from '@cmx/contracts';
import { MAIL as MOCK_MAIL, mockSpam, type MockMailscan } from './spam';
import { mockBusinessCard } from './business-card';
import { MOCK_PLACES, MOCK_UNREAD, simulatedForecast, simulatedMailHistory, simulatedMailOverview } from './dashboard-sim';
import { SIM_FLEET_HOSTS, simulatedFleetDetail, simulatedMonitorDetail, simulatedMonitorOverview } from './monitor-sim';
import { MOCK_ADDRESSES, simulatedLocate, simulatedSearch, simulatedTile } from './geo-sim';
import { HOSTING_READY_SERVERS, USER_ADMIN, users } from '@cmx/fixtures';

/** Vollständige Länderauswahl aller Fachbereiche (ältere gespeicherte Mockdaten ohne Auswahl → Anfangsauswahl). */
const selectedAll = (sel: Partial<Record<'contacts' | 'articles' | 'receipts', string[]>> | undefined) => ({
  contacts: selectedCountries(sel, 'contacts'),
  articles: selectedCountries(sel, 'articles'),
  receipts: selectedCountries(sel, 'receipts'),
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const now = () => new Date().toISOString();
/** Heutiges Datum in Zürich (wie Backend) */
const todayIso = () => zoneDay();
const uuid = () => crypto.randomUUID();
const norm = (s: unknown) => (typeof s === 'string' ? lightToPlain(s) : String(s ?? '')).toLocaleLowerCase('de-CH');

type AnyRecord = RecordMeta & Record<string, unknown>;

/** takeover: Import oder Duplikat, id: künftige ID des Datensatzes (wie Backend HookCtx) */
interface SaveCtx {
  id: Id;
  takeover: boolean;
}
type MockService<T extends RecordMeta, I> = Omit<ResourceService<T, I>, 'save' | 'duplicate'> & {
  save(cmd: SaveCommand<I>, opts?: Partial<SaveCtx>): Promise<T>;
  /** `adjust`/`saveWith`: Kopie vor dem Speichern anpassen, eigener Ablauf ums Speichern (Beleg als anderer Typ) */
  duplicate(id: Id, adjust?: (data: I) => I, saveWith?: (data: I, save: (data: I) => Promise<T>) => Promise<T>): Promise<T>;
};

interface ResourceOpts<T extends RecordMeta, I> {
  entity: string;
  coll: keyof Collections;
  module: ModuleKey;
  title: (t: T, db: DbState) => string;
  text?: (t: T, key: string, db: DbState) => string;
  /** abweichender Text nur zum Sortieren */
  sortText?: (t: T, key: string) => string | undefined;
  searchKeys: string[];
  /** wie Backend: Filter mit Mehrfachauswahl („a,b“ = genau a oder b) */
  anyOfFilters?: string[];
  /** Eingabe vor der Prüfung ergänzen (wie Backend complete); `input` ist eine Kopie */
  complete?: (input: I, existing: T | null, db: DbState, ctx: SaveCtx) => void;
  validate?: (input: I, existing: T | null, db: DbState, ctx: SaveCtx) => FieldError[];
  prepare?: (input: I, existing: T | null, db: DbState) => Partial<T>;
  /** Folgeänderungen innerhalb derselben Transaktion (z. B. Zuordnungen synchronisieren). */
  after?: (rec: T, db: DbState, existing: T | null) => void;
  /** Folgeänderungen nach Papierkorb/Wiederherstellen (wie Backend afterTouch) */
  afterTouch?: (rec: T, db: DbState) => void;
  /** Lesend berechnete Felder (wie Backend decorate) */
  decorate?: (rec: T, db: DbState) => T;
  /** Freigaben je Eintrag (wie Backend rowAccess): eigene Zugriffsstufe, null = kein Zugriff */
  access?: (rec: T, db: DbState) => GrantLevel | null;
  href: (t: T) => string;
}

/** Dateiinhalte der Sitzung (Frontend Edition speichert keine Dateien dauerhaft) */
const mockFileContent = new Map<string, Blob>();

export function createMockApi(db: MockDb = new MockDb()): CmxApi & { db: MockDb } {
  const user = (): SessionUser => ({
    id: USER_ADMIN,
    displayName: 'Testbenutzer',
    email: 'testbenutzer@example.invalid',
    role: db.controls.role,
    permissions: permissionsForRole(db.controls.role),
  });

  // Newsletter-Simulation (Listmonk nicht angebunden): drei Listen, Abonnements je E-Mail im Speicher
  const NL_LISTS = [
    { id: 1, name: 'RZ Berlin', optin: 'double' as const, type: 'public' as const, subscriberCount: 0 },
    { id: 2, name: 'RZ Zürich', optin: 'double' as const, type: 'public' as const, subscriberCount: 0 },
    { id: 3, name: 'Kunden-Info', optin: 'single' as const, type: 'private' as const, subscriberCount: 0 },
  ];
  // Geräte pro Kunde (FleetDM): Zuweisung von Hand, sonst Seriennummer im Inventar (genau ein Kunde)
  const fleetManual = new Map<number, Id | null>();
  const fleetHosts = (): FleetHost[] =>
    SIM_FLEET_HOSTS.map((h) => {
      const manual = fleetManual.get(h.id);
      if (manual && db.state.collections.contacts.some((c) => c.id === manual && !c.deletedAt)) return { ...h, contactId: manual, assignment: 'manual' as const };
      const key = h.serial.trim().toUpperCase();
      const owners = new Set(db.state.collections.inventory.filter((i) => !i.deletedAt && i.contactId && key && i.serialNumber.trim().toUpperCase() === key).map((i) => i.contactId!));
      return owners.size === 1 ? { ...h, contactId: [...owners][0]!, assignment: 'serial' as const } : h;
    });
  const simDevices = new Map<Id, DeviceWatch>();
  /** Antwort des PCs etwas später */
  const deviceLater = (id: Id, w: DeviceWatch, ms: number, change: Partial<DeviceWatch>) => {
    simDevices.set(id, w);
    setTimeout(() => simDevices.get(id) === w && Object.assign(w, change, { lastSeen: now() }), ms);
  };
  const deviceGate = async (id: Id, kind: 'read' | 'write') => {
    await gate('inventory.write', kind);
    if (user().role !== 'admin') throw new ApiError('forbidden', 'Nur für die Administration.');
    if (!db.state.collections.inventory.some((i) => i.id === id && !i.deletedAt)) throw new ApiError('not_found', 'Gerät nicht gefunden.');
  };
  const deviceState = (id: Id): DeviceWatch => {
    const w = simDevices.get(id);
    if (!w) return { configured: false, simulated: true, state: 'off', command: null, commandUntil: null, online: null, lastSeen: null, net: 'connected', netAt: null, netBy: null, netFailed: false, blocked: [] };
    return structuredClone(w);
  };
  const nlSubs = new Map<string, { lists: { id: number; name: string; status: 'unconfirmed' | 'confirmed' | 'unsubscribed' }[] }>();
  const nlState = (id: string) => {
    const c = db.state.collections.contacts.find((x) => x.id === id && !x.deletedAt);
    if (!c) throw new ApiError('not_found', 'Kontakt nicht gefunden.');
    const email = contactChannels(c).find((ch) => ch.type === 'email' && ch.value.includes('@'))?.value.trim().toLowerCase() ?? null;
    const sub = email ? nlSubs.get(email) : undefined;
    const history = sub?.lists.some((l) => l.id === 1) ? [{ kind: 'view' as const, campaign: 'Dezember-News RZ Berlin', at: '2026-12-02T09:14:00Z', detail: '' }] : [];
    return { configured: false, simulated: true, url: '', email, status: sub ? ('enabled' as const) : null, lists: sub?.lists ?? [], available: NL_LISTS, history };
  };
  async function gate(perm: `${ModuleKey}.${string}` | null, kind: 'read' | 'write') {
    await sleep(db.controls.latency);
    if (!db.controls.signedIn) throw new ApiError('unauthenticated', 'Sitzung abgelaufen. Bitte erneut anmelden.');
    if (perm && !can(user(), perm as never)) throw new ApiError('forbidden', 'Für diese Aktion fehlt die Berechtigung.');
    if (kind === 'read' && db.controls.failure === 'lists') throw new ApiError('unavailable', 'Simulierter Serverfehler beim Laden (Mock-Steuerung).');
    if (kind === 'write' && db.controls.failure === 'save') throw new ApiError('internal', 'Simulierter Serverfehler beim Speichern (Mock-Steuerung).');
  }

  /** 6.4 Inhalt ersetzen: bisheriger Inhalt wird frühere Version (Metadaten im Zustand, Inhalt nur in der Sitzung) */
  const replaceMockContent = (id: Id, expectedVersion: number, content: Blob | null, mime: string | null, summary: (n: number) => string, size?: number): FileRecord =>
    db.transaction(() => {
      const f = db.state.collections.files.find((x) => x.id === id && !x.deletedAt);
      if (!f) throw new ApiError('not_found', 'Datei nicht gefunden.');
      if (f.version !== expectedVersion) throw new ApiError('conflict', `„${f.name}“ wurde inzwischen geändert. Bitte neu laden und erneut versuchen.`);
      const list = ((db.state.fileRevisions ??= {})[id] ??= []);
      const last = list[list.length - 1];
      list.push({ revision: f.revision, mimeType: f.mimeType, sizeBytes: f.sizeBytes, createdAt: last?.replacedAt ?? f.uploadedAt, createdByName: last?.replacedByName ?? 'Testbenutzer', replacedAt: now(), replacedByName: user().displayName });
      const prev = mockFileContent.get(id);
      if (prev) mockFileContent.set(`${id}@${f.revision}`, prev);
      while (list.length > 20) mockFileContent.delete(`${id}@${list.shift()!.revision}`);
      if (content) mockFileContent.set(id, content);
      else mockFileContent.delete(id);
      f.mimeType = mime || f.mimeType;
      f.sizeBytes = size ?? content?.size ?? f.sizeBytes;
      f.revision++;
      f.version++;
      f.modifiedAt = now();
      f.updatedAt = now();
      f.previewUrl = content && (f.mimeType.startsWith('image/') || PLAYABLE_VIDEO.test(f.mimeType)) && typeof URL !== 'undefined' && 'createObjectURL' in URL ? URL.createObjectURL(content) : null;
      audit('file', id, 'update', summary(f.revision));
      scheduleMockText(id);
      return structuredClone(f);
    });

  /* 6.4 Texterkennung (simuliert): Text- und Office-Dateien wie Server (gemeinsame Regeln), PDF/Bilder nur mit Server */
  const mockProcessing = (f: FileRecord): FileProcessing => {
    const t = db.state.fileTexts?.[f.id];
    if (!t || t.revision !== f.revision) return { status: textFormat(f.name, f.mimeType) ? 'queued' : 'unsupported', revision: f.revision, attempts: 0, error: null, updatedAt: null, chars: 0 };
    return { status: t.status, revision: t.revision, attempts: t.attempts, error: t.error, updatedAt: t.updatedAt, chars: t.content.length };
  };
  function scheduleMockText(id: Id, forceOcr = false) {
    const f = db.state.collections.files.find((x) => x.id === id);
    if (!f) return;
    (db.state.fileTexts ??= {})[id] = { revision: f.revision, status: 'queued', content: '', attempts: 0, error: null, updatedAt: now(), forceOcr };
    const rev = f.revision;
    setTimeout(() => void runMockText(id, rev), Math.max(60, db.controls.latency));
  }
  async function runMockText(id: Id, rev: number) {
    const f = db.state.collections.files.find((x) => x.id === id && !x.deletedAt);
    const t = db.state.fileTexts?.[id];
    if (!f || !t || t.revision !== rev || f.revision !== rev || t.status !== 'queued') return;
    const set = (status: FileProcessing['status'], content: string, error: string | null) => {
      Object.assign(t, { status, content: content.slice(0, 200_000), error, attempts: t.attempts + 1, updatedAt: now() });
      db.persist();
    };
    const format = textFormat(f.name, f.mimeType);
    if (!format) return set('unsupported', '', null);
    if (format === 'pdf' || format === 'image') return set('unsupported', '', 'Texterkennung (OCR) ist in der Frontend Edition nicht verfügbar.');
    const blob = mockFileContent.get(id);
    if (!blob) return set('unsupported', '', 'In der Frontend Edition ist kein Dateiinhalt vorhanden (nur Metadaten).');
    try {
      const bytes = new Uint8Array(await blob.arrayBuffer());
      if (format === 'text' || format === 'html') {
        const s = new TextDecoder().decode(bytes);
        return set('not_needed', format === 'html' ? htmlText(s) : validText(s), null);
      }
      const entries = await readZip(bytes);
      const dec = new TextDecoder();
      const map = new Map(entries.map((e) => [e.name, e.data]));
      return set('not_needed', officeText(format, [...map.keys()], (n) => (map.has(n) ? dec.decode(map.get(n)) : null)), null);
    } catch (e) {
      return set('failed', '', e instanceof TextExtractionError ? e.message : 'Dokument konnte nicht sicher verarbeitet werden.');
    }
  }
  /* Kopia (simuliert): Aufträge werden sofort „ausgeführt“; kein S3, keine Daten verlassen den Browser */
  /* 7.2 Plattformdienste (simuliert): feste Dienste der Frontend Edition, Prüfungen bestätigt der „Worker“ beim nächsten Abruf */
  const MOCK_SERVICES: { key: PlatformServiceKey; name: string; endpoint: string; version: string | null }[] = [
    { key: 'cmx-one', name: 'CMX One', endpoint: 'https://one.example.invalid', version: '0.1.0' },
    { key: 'pocket-id', name: 'Pocket ID (Anmeldung)', endpoint: 'https://login.example.invalid', version: null },
    { key: 'termix', name: 'Termix (Terminal)', endpoint: 'https://terminal.example.invalid', version: null },
    { key: 'ollama', name: 'KI (Ollama)', endpoint: 'http://ollama:11434', version: '0.40.8' },
    { key: 'backup', name: 'Sicherungsdienst (Kopia)', endpoint: 'Dienst „backup“ (ohne Port)', version: null },
  ];
  const platformState = () =>
    (db.state.platform ??= {
      services: MOCK_SERVICES.map((m, i) => ({ id: `00000000-0000-4000-8000-0000000072${String(i).padStart(2, '0')}`, key: m.key, name: m.name, endpoint: m.endpoint, state: 'not_configured', observedVersion: null, checkedAt: null, resultCode: '', version: 1 })),
      actions: [],
      runs: [],
      grants: [],
      workerSeenAt: null,
    });
  const mockIntent = (s: { id: string; version: number }) => sha256(`health.check|${s.id}|${s.version}`);
  /** simulierter Worker: wartende Prüfungen bestätigen */
  const platformWork = () => {
    const p = platformState();
    p.workerSeenAt = now();
    for (const a of p.actions.filter((x) => x.state === 'queued')) {
      const svc = p.services.find((x) => x.id === a.serviceId)!;
      const def = MOCK_SERVICES.find((m) => m.key === svc.key)!;
      const code = svc.key === 'ollama' ? 'model_approved' : svc.key === 'backup' ? 'heartbeat_recent' : 'ok';
      Object.assign(a, { state: 'succeeded', resultCode: code, startedAt: now(), finishedAt: now() });
      Object.assign(svc, { state: svc.key === 'ollama' ? 'authorized' : 'reachable', observedVersion: def.version, checkedAt: now(), resultCode: code });
    }
  };
  const platformAdmin = async () => {
    await gate('servers.read', 'read');
    if (user().role !== 'admin') throw new ApiError('forbidden', 'Nur für die Administration.');
  };
  const svcDto = (s: import('@cmx/contracts').PlatformService) => ({ ...structuredClone(s), state: shownState(s) });
  const actionOut = (a: PlatformAction & { actorId: string | null; requestKey: string | null; grantId: string | null }): PlatformAction => {
    const { actorId: _a, requestKey: _r, grantId: _g, ...x } = a;
    return structuredClone(x);
  };
  const runOut = (r: { id: string; createdAt: string }): PlatformRun => {
    const latest = new Map<string, string>();
    for (const a of [...platformState().actions].reverse()) if (a.runId === r.id) latest.set(a.serviceId, a.state);
    const states = [...latest.values()];
    const completed = states.filter((x) => x === 'succeeded').length;
    const pending = states.filter((x) => x === 'queued' || x === 'running').length;
    const failed = states.length - completed - pending;
    return { id: r.id, createdAt: r.createdAt, completed, failed, pending, canResume: failed > 0 && pending === 0 };
  };
  const grantOut = (g: SupportGrant & { requestKey: string; createdBy: string }): SupportGrant => {
    const { requestKey: _r, createdBy: _c, ...x } = g;
    return { ...structuredClone(x), state: x.state === 'revoked' ? 'revoked' : Date.parse(x.expiresAt) <= Date.now() ? 'expired' : 'active' };
  };
  const queueCheck = (serviceId: string, extra: Partial<PlatformAction & { actorId: string | null; requestKey: string | null; grantId: string | null }>) => {
    const p = platformState();
    const svc = p.services.find((x) => x.id === serviceId)!;
    const a = { id: uuid(), actionKey: 'health.check' as const, serviceId, serviceName: svc.name, state: 'queued' as const, resultCode: '', createdAt: now(), startedAt: null, finishedAt: null, origin: user().displayName, runId: null, actorId: user().id, requestKey: null, grantId: null, ...extra };
    p.actions.unshift(a);
    return a;
  };

  /* 7.3 CMX-Zugang je Server (simuliert) */
  const MOCK_CMX_KEY = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAISimuliertSimuliertSimuliertSimuliert cmx-one@example.invalid';
  const MOCK_HOST_FP = 'SHA256:SimuliertSimuliertSimuliertSimuliertSimul00';

  /* Modul „Websites“ (simuliert): Builds der CI und Auslieferungen; der „Worker“ liefert beim nächsten Abruf aus */
  const fakeCommit = (seed: string) => Array.from({ length: 40 }, (_, i) => '0123456789abcdef'[(seed.charCodeAt(i % seed.length) * (i + 7)) % 16]).join('');
  const siteState = (instanceId: string) => {
    const all = (db.state.websites ??= {});
    const inst = db.state.collections.instances.find((x) => x.id === instanceId && !x.deletedAt);
    if (!inst || inst.application !== WEBSITE_APPLICATION) return null;
    // nur Testdaten (feste IDs) bekommen automatisch eine Website; neue Astro-Instanzen ohne Website wie im Backend (17.12.2026)
    if (!all[instanceId] && !instanceId.startsWith('00000000-')) return null;
    if (!all[instanceId]) {
      // Testdaten: Astro-Instanzen bekommen Repo, zwei Builds und die ältere Fassung live
      const owner = siteSlug(contactName(db.state, inst.contactId) || '') || 'cmx-websites';
      const b1 = fakeCommit(inst.id + 'a');
      const b2 = fakeCommit(inst.id + 'b');
      const t = Date.parse('2026-12-01T09:00:00Z');
      all[instanceId] = {
        repoOwner: owner,
        repoName: inst.domain || siteSlug(inst.name),
        domains: inst.domain ? [inst.domain] : [],
        version: 1,
        builds: [
          { commit: b2, builtAt: new Date(t + 86_400_000).toISOString(), result: 'success', log: '' },
          { commit: b1, builtAt: new Date(t).toISOString(), result: 'success', log: '' },
        ],
        deploys: inst.serverId
          ? [{ id: uuid(), instanceId, commit: b1, trigger: 'build', state: 'succeeded', label: `${DEPLOY_TRIGGER_TEXT.build} · ${b1.slice(0, 8)}`, exitCode: 0, output: `CMX_SITE_LIVE:${b1}`, error: null, actorName: 'CI (Forgejo)', createdAt: new Date(t + 60_000).toISOString(), startedAt: new Date(t + 61_000).toISOString(), finishedAt: new Date(t + 75_000).toISOString(), actorId: null, requestKey: null }]
          : [],
      };
    }
    return all[instanceId]!;
  };
  /* Website mit Claude generieren (simuliert): Anthropic, Forgejo und Server werden nie angesprochen */
  const siteGen = (instanceId: string) => {
    const i = db.state.collections.instances.find((x) => x.id === instanceId && !x.deletedAt);
    const kind = capabilityOf(i?.application ?? '');
    if (!i || !['astro', 'wordpress'].includes(kind)) throw new ApiError('not_found', 'Website nicht gefunden.');
    const g = ((db.state.siteGeneration ??= {})[instanceId] ??= { brief: { description: '', pages: '', style: '', language: BRIEF_LANGUAGE, contact: '', images: [], version: 0 }, runs: [] });
    return { i, kind: kind as 'astro' | 'wordpress', g };
  };
  const mockImages = new Map<string, { url: string; meta: SiteBriefImage }>();
  const generationCost = () => Object.values(db.state.siteGeneration ?? {}).reduce((n, g) => n + g.runs.reduce((m, r) => m + r.costUsd, 0), 0);
  /** je Abruf ein Schritt, wie bei den Hosting-Läufen */
  const advanceGeneration = (instanceId: string) => {
    const { i, g } = siteGen(instanceId);
    const r = g.runs[0];
    if (r?.state !== 'running') return;
    const cur = r.steps.at(-1);
    if (cur?.state === 'running') cur.state = 'ok';
    else if (r.pending.length) r.steps.push({ ...r.pending.shift()!, state: 'running' });
    if (r.steps.at(-1)?.step === 'gen_design') Object.assign(r, { costUsd: 1.37, servedModel: r.model });
    if (!r.pending.length && r.steps.at(-1)?.state === 'ok') {
      const commit = fakeCommit(r.id);
      Object.assign(r, { state: 'succeeded', finishedAt: now(), commit, versionNo: g.runs.filter((x) => x.versionNo).length + 1, summary: 'Startseite, Angebot und Kontakt in hellen Farben, dazu Impressum und Datenschutz als Gerüst.', placeholders: ['Telefonnummer', 'Angaben im Impressum'] });
      const w = siteState(instanceId);
      w?.builds.unshift({ commit, builtAt: now(), result: 'success', log: '' });
      w?.deploys.unshift({ id: uuid(), instanceId, commit, trigger: 'build', state: 'succeeded', label: `${DEPLOY_TRIGGER_TEXT.build} · ${commit.slice(0, 8)}`, exitCode: 0, output: '', error: null, actorName: 'CI (Forgejo)', createdAt: now(), startedAt: now(), finishedAt: now(), actorId: null, requestKey: null });
      audit('instance', i.id, 'update', `Website mit Claude generiert (Version ${r.versionNo})`);
    }
    db.persist();
  };
  const generationInfo = (instanceId: string): SiteGenerationInfo => {
    const { i, kind, g } = siteGen(instanceId);
    const h = hostingState();
    const c = claudeState();
    const stage = h.stages?.[instanceId]?.domain ?? null;
    const sh = i.serverId ? h.servers[i.serverId] : undefined;
    const done = h.runs.filter((r) => r.instanceId === instanceId && ['create', 'remove'].includes(r.kind) && r.state === 'ok').at(-1);
    const blocker: SiteGenerationInfo['blocker'] =
      g.runs[0]?.state === 'running' ? { text: 'Es läuft gerade eine Generierung.', where: null }
      : !i.serverId ? { text: 'Zuerst einen Server wählen und speichern.', where: 'server' }
      : sh?.state !== 'ready' || !sh.capabilities.includes(kind) ? { text: 'Der Server ist noch nicht vorbereitet („Server vorbereiten“ im Server).', where: 'server' }
      : done?.kind !== 'create' ? { text: 'Die Website ist auf dem Server noch nicht angelegt („Auf Server anlegen“).', where: 'hosting' }
      : !stage ? { text: 'Diese Website hat keine Temp-Domain. Neue Fassungen kommen immer zuerst dorthin, darum geht es hier nicht.', where: 'hosting' }
      : lightEmpty(g.brief.description) ? { text: 'Zuerst eine Beschreibung eintragen und speichern.', where: 'brief' }
      : !c.enabled || !c.apiKeyConfigured || !c.termsAccepted ? { text: 'Claude ist noch nicht eingerichtet (Einstellungen → KI-Zugang).', where: 'settings' }
      : generationCost() >= c.monthLimitUsd ? { text: 'Die Höchstkosten für diesen Monat sind erreicht (Einstellungen → KI-Zugang).', where: 'settings' }
      : null;
    return { kind, blocker, model: claudeModelLabel(c.model), runLimitUsd: c.runLimitUsd, monthLimitUsd: c.monthLimitUsd, monthUsedUsd: generationCost(), stageDomain: stage, runs: structuredClone(g.runs).map(({ pending: _, ...r }) => r) };
  };
  const siteWork = () => {
    for (const [instanceId, w] of Object.entries(db.state.websites ?? {})) {
      for (const d of w.deploys.filter((x) => x.state === 'queued')) {
        const inst = db.state.collections.instances.find((x) => x.id === instanceId);
        const ok = !!inst?.serverId && !!db.state.cmxAccess?.[inst.serverId];
        Object.assign(d, ok ? { state: 'succeeded', exitCode: 0, startedAt: now(), finishedAt: now(), output: `CMX_SITE_LIVE:${d.commit} (simuliert)` } : { state: 'failed', startedAt: now(), finishedAt: now(), error: 'CMX-Zugang des Servers ist noch nicht geprüft.' });
        if (inst) Object.assign(inst, ok ? { status: 'active', appVersion: d.commit.slice(0, 8) } : { status: 'error' });
      }
    }
    db.persist();
  };
  const siteOut = (d: WebsiteDeploy & { actorId: string | null; requestKey: string | null }): WebsiteDeploy => {
    const { actorId: _a, requestKey: _r, ...x } = d;
    return structuredClone(x);
  };
  const siteDto = (instanceId: string): Website | null => {
    const w = siteState(instanceId);
    const inst = db.state.collections.instances.find((x) => x.id === instanceId)!;
    if (!w) return null;
    const live = w.deploys.find((d) => d.state === 'succeeded');
    return {
      instanceId,
      name: inst.name,
      status: inst.status,
      domains: [...w.domains],
      serverId: inst.serverId,
      serverName: db.state.collections.servers.find((x) => x.id === inst.serverId && !x.deletedAt)?.name ?? '',
      contactId: inst.contactId,
      repo: { owner: w.repoOwner, name: w.repoName, url: `https://git.example.invalid/${w.repoOwner}/${w.repoName}`, defaultBranch: 'main' },
      repoError: null,
      builds: structuredClone(w.builds),
      liveCommit: live?.commit ?? null,
      liveAt: live?.finishedAt ?? null,
      lastDeploy: w.deploys[0] ? siteOut(w.deploys[0]) : null,
    };
  };
  const siteIntent = (instanceId: string, commit: string) => {
    const w = siteState(instanceId);
    const inst = db.state.collections.instances.find((x) => x.id === instanceId && !x.deletedAt);
    if (!w || !inst) throw new ApiError('not_found', 'Website nicht gefunden.');
    if (!inst.serverId) throw new ApiError('validation', 'Der Website ist kein Server zugeordnet.');
    if (!db.state.cmxAccess?.[inst.serverId]) throw new ApiError('validation', 'Zuerst am Server den CMX-Zugang prüfen.');
    if (!w.builds.some((b) => b.commit === commit)) throw new ApiError('validation', 'Für diesen Commit liegt kein Build vor.');
    if (!w.domains.length) throw new ApiError('validation', 'Die Website braucht mindestens eine Domain.');
    return { w, inst, hash: sha256(JSON.stringify(['site_deploy', instanceId, commit, inst.serverId, w.domains, w.version])) };
  };

  /* 7.4 Host-Sicherheit (simuliert): Status nach „Abrufen“, ein gestoppter Container, Richtlinien */
  const hsState = () => (db.state.hostSec ??= { checked: {}, jobs: [], started: [], policies: {} });
  const MOCK_CONTAINER = { containerId: 'c0ffee'.padEnd(64, '0'), imageId: 'sha256:' + 'ab'.repeat(32), name: 'website-shop', project: 'shop', service: 'web', state: 'exited' };
  const hsJob = (serverId: string, action: ServerJob['action'], requestKey: string | null = null, windowEnd: string | null = null) => {
    const j = { id: uuid(), serverId, action, label: SERVER_JOB_TEXT[action], state: 'queued' as const, exitCode: null, output: '', error: null, actorName: user().displayName, createdAt: now(), finishedAt: null, windowEnd, requestKey };
    hsState().jobs.unshift(j);
    return j;
  };
  const hsOut = (j: ServerJob & { requestKey: string | null }): ServerJob => {
    const { requestKey: _r, ...x } = j;
    return structuredClone(x);
  };
  const hsWork = () => {
    const st = hsState();
    for (const j of st.jobs.filter((x) => x.state === 'queued')) {
      if (j.action === 'security_status') st.checked[j.serverId] = now();
      if (j.action === 'container_start') st.started.push(j.serverId);
      Object.assign(j, { state: 'succeeded', exitCode: 0, finishedAt: now(), output: j.action === 'container_start' ? 'Zustand: running|healthy\nCMX_STARTED (simuliert)' : j.action === 'waf_apply' ? 'CMX_WAF_APPLIED (simuliert)' : '' });
    }
    db.persist();
  };
  const hostingState = () =>
    (db.state.hosting ??= {
      servers: Object.fromEntries(HOSTING_READY_SERVERS.map((h) => [h.id, { state: 'ready' as const, ipv6: '', os: h.os, version: h.version, capabilities: [...h.capabilities], keysOk: true }])),
      runs: [],
      removals: {},
    });
  /** Website exportieren und importieren (Regel 134), nur im Speicher */
  const siteFiles = { exports: new Map<string, { x: SiteExport; text: string }>(), uploads: new Map<string, string>() };
  const hostingRunOut = (r: NonNullable<DbState['hosting']>['runs'][number]): HostingRun => ({ id: r.id, kind: r.kind, target: r.target, state: r.state, steps: r.steps, error: r.error, startedAt: r.startedAt, finishedAt: r.finishedAt });
  /** simulierter Fortschritt: je Abruf ein Schritt (läuft → ok) */
  const advanceRun = <R extends NonNullable<DbState['hosting']>['runs'][number]>(r: R | undefined): R | undefined => {
    if (!r || r.state !== 'running') return r;
    const cur = r.steps.at(-1);
    if (cur?.state === 'running') cur.state = 'ok';
    else if (r.pending.length) {
      const next = r.pending.shift()!;
      r.steps.push({ ...next, state: 'running' });
    }
    if (!r.pending.length && r.steps.at(-1)?.state !== 'running') {
      Object.assign(r, { state: 'ok', finishedAt: now() });
      const h = hostingState();
      if (r.kind === 'bootstrap') {
        Object.assign(h.servers[r.serverId]!, { state: 'ready', os: 'ubuntu 24.04', version: '1.0.0', capabilities: ['astro', 'wordpress'] });
        const s = db.state.collections.servers.find((x) => x.id === r.serverId);
        if (s) Object.assign(s, { sshUser: 'cloudmeister', status: 'active', version: s.version + 1, updatedAt: now() });
        audit('server', r.serverId, 'update', 'Server vorbereitet (simuliert, Setup-Protokoll in Dateien)');
      }
      const inst = r.instanceId ? db.state.collections.instances.find((x) => x.id === r.instanceId) : undefined;
      const st = r.instanceId ? h.stages?.[r.instanceId] : undefined;
      if (inst && r.kind === 'create') Object.assign(inst, { status: 'active', url: `https://${st && !st.liveAt ? st.domain : inst.domain}`, installPath: `/srv/cmx/${capabilityOf(inst.application)}/${inst.domain}` });
      if (inst && st && r.kind === 'promote') {
        st.liveAt ??= now();
        inst.url = `https://${inst.domain}`;
      }
      if (inst && r.kind === 'remove') Object.assign(inst, { status: 'unknown', installPath: '' });
    }
    db.persist();
    return r;
  };
  const instanceTarget = (id: Id) => {
    const i = db.state.collections.instances.find((x) => x.id === id && !x.deletedAt);
    if (!i) throw new ApiError('not_found', 'Instanz nicht gefunden.');
    const h = hostingState();
    if (!i.serverId) throw new ApiError('validation', 'Zuerst einen Server wählen.', [{ field: 'serverId', message: 'Server wählen.' }]);
    if (!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(i.domain)) throw new ApiError('validation', 'Gültige Domain eingeben, z. B. kunde.ch.', [{ field: 'domain', message: 'Gültige Domain.' }]);
    const cap = capabilityOf(i.application);
    if (!['astro', 'wordpress'].includes(cap)) throw new ApiError('validation', 'Typ Astro oder WordPress wählen.', [{ field: 'application', message: 'Astro oder WordPress.' }]);
    const sh = h.servers[i.serverId];
    if (sh?.state !== 'ready' || !sh.capabilities.includes(cap)) throw new ApiError('validation', `Der Server ist nicht bereit für ${i.application}.`, [{ field: 'serverId', message: 'Server nicht bereit.' }]);
    return { i, h };
  };
  const hsAdmin = async (perm: 'servers.write' | 'instances.write') => {
    await gate(perm, 'write');
    if (user().role !== 'admin') throw new ApiError('forbidden', 'Nur für die Administration.');
  };
  const hsAccess = (serverId: string) => {
    if (!db.state.cmxAccess?.[serverId]) throw new ApiError('validation', 'Zuerst am Server den CMX-Zugang prüfen.');
  };
  const domainsOf = (serverId: string) => db.state.collections.instances.filter((i) => i.serverId === serverId && !i.deletedAt && !!i.domain);

  /** 7.1 wie Backend: nur Administration mit Schreibrecht auf Server; Instanz → zugeordneter Server */
  const terminalTarget = async (kind: TerminalObject, id: Id) => {
    await gate('servers.write', 'write');
    if (user().role !== 'admin') throw new ApiError('forbidden', 'Terminal und Snippet-Ausführung sind der Administration vorbehalten.');
    let serverId = id;
    if (kind === 'instance') {
      const inst = db.state.collections.instances.find((x) => x.id === id && !x.deletedAt);
      if (!inst) throw new ApiError('not_found', 'Instanz nicht gefunden.');
      if (!inst.serverId) throw new ApiError('validation', 'Der Instanz ist kein Server zugeordnet.');
      serverId = inst.serverId;
    }
    const server = db.state.collections.servers.find((x) => x.id === serverId && !x.deletedAt);
    if (!server) throw new ApiError('not_found', 'Server nicht gefunden.');
    if (!sshAddress(server) || !server.sshUser) throw new ApiError('validation', 'Für das Terminal Hostname bzw. IP-Adresse und SSH-Benutzer am Server ergänzen.');
    return { server };
  };
  const backupSettingsState = () =>
    (db.state.backupSettings ??= { endpoint: '', region: '', bucket: '', prefix: 'cmx-one/', accessKeyId: '', secretKeyConfigured: false, passwordConfigured: false, scheduleEnabled: true, scheduleTime: '03:30', retention: 'protected', objectLock: true, connected: false, version: 0 });
  const mockBackup = () => {
    const b = db.state.backup;
    const s = backupSettingsState();
    b.configured = s.connected;
    if (s.bucket) b.repository = `s3://${s.bucket}/${s.prefix}${s.endpoint ? ` · ${s.endpoint}` : ''}`;
    b.schedule = s.scheduleEnabled ? `täglich ${s.scheduleTime} Uhr` : 'aus';
    b.workerSeenAt = now();
    b.lock = { enabled: s.objectLock, provedAt: s.connected && s.objectLock ? (b.lock?.provedAt ?? now()) : null };
    b.jobs ??= [];
    // Regel 186: je eine WordPress- und Astro-Website der Beispieldaten mit zwei Ständen
    b.sites ??= ['WordPress', 'Astro']
      .flatMap((a) => db.state.collections.instances.filter((i) => !i.deletedAt && i.application === a && i.domain).slice(0, 1))
      .map((i) => ({
        domain: i.domain,
        type: i.application === 'Astro' ? ('astro' as const) : ('wordpress' as const),
        instanceId: i.id,
        stands: ['2026-11-26T03:17:00.000Z', '2026-11-25T03:17:00.000Z'].map((at) => ({ id: uuid(), at, sizeBytes: 96 * 1024 ** 2, files: 4120 })),
        error: null,
        restore: null,
      }));
    return b;
  };
  const mockBackupJob = async (kind: 'backup' | 'connect' | 'verify') => {
    const s = backupSettingsState();
    if (kind !== 'connect' && !s.connected) throw new ApiError('validation', 'Zuerst das Repository verbinden.');
    await sleep(Math.max(200, db.controls.latency));
    return db.transaction(() => {
      if (kind === 'connect') s.connected = true;
      const b = mockBackup();
      const at = now();
      const id = uuid();
      const message = kind === 'backup' ? '2 Snapshots (database, storage), simuliert' : kind === 'connect' ? 'Repository verbunden (simuliert)' : 'Zurückspielen geprobt (simuliert)';
      b.jobs!.unshift({ id, kind, state: 'succeeded', scheduled: false, createdAt: at, startedAt: at, finishedAt: at, message, error: null, requestedByName: user().displayName });
      if (kind === 'backup') {
        b.snapshots.unshift({ id: uuid(), at, sizeBytes: 815 * 1024 ** 2, source: 'Dateiablage', status: 'ok', runId: id, files: 1240 }, { id: uuid(), at, sizeBytes: 12 * 1024 ** 2, source: 'Datenbank', status: 'ok', runId: id, files: 1 });
        b.lastRunAt = at;
      }
      if (kind === 'verify') b.verifiedAt = at;
      audit('backup', id, 'create', `${kind === 'backup' ? 'Sicherung' : kind === 'connect' ? 'Repository verbinden' : 'Prüfung'} (simuliert)`);
      return structuredClone(b);
    });
  };
  // G01: simulierter Dateibaum je Snapshot-Quelle (Auflistung und Bereitstellung sofort fertig)
  const MOCK_TREE: Record<string, Record<string, { kind: 'dir' | 'file'; size: number }>> = {
    wordpress: { 'wp-content': { kind: 'dir', size: 0 }, 'wp-content/uploads': { kind: 'dir', size: 0 }, 'wp-content/uploads/titelbild.jpg': { kind: 'file', size: 240_120 }, 'db.sql': { kind: 'file', size: 3_200_410 } },
    astro: { current: { kind: 'dir', size: 0 }, 'current/index.html': { kind: 'file', size: 18_220 } },
    Datenbank: { 'cmx.dump': { kind: 'file', size: 12 * 1024 ** 2 } },
    Dateiablage: { objects: { kind: 'dir', size: 0 }, 'objects/3f': { kind: 'dir', size: 0 }, 'objects/3f/3fa9c1e2.bin': { kind: 'file', size: 48_211 }, 'objects/a7': { kind: 'dir', size: 0 }, 'objects/a7/a71b0d44.bin': { kind: 'file', size: 1_204_331 }, 'LIESMICH.txt': { kind: 'file', size: 412 } },
  };
  const backupRequests = new Map<string, { kind: 'browse' | 'extract'; snapshotId: string; path: string[]; entries: BackupEntry[]; name: string; size: number | null; userId: string }>();
  const mockListing = (source: string, path: string[]): BackupEntry[] => {
    const tree = MOCK_TREE[source] ?? {};
    const prefix = path.length ? `${path.join('/')}/` : '';
    return Object.entries(tree)
      .filter(([k]) => k.startsWith(prefix) && !k.slice(prefix.length).includes('/'))
      .map(([k, v]) => ({ name: k.slice(prefix.length), kind: v.kind, sizeBytes: v.size, modifiedAt: '2026-11-25T02:30:00.000Z' }))
      .sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name, 'de-CH') : a.kind === 'dir' ? -1 : 1));
  };
  const ownBackupRequest = (id: string, kind: 'browse' | 'extract') => {
    const r = backupRequests.get(id);
    if (!r || r.kind !== kind || r.userId !== user().id) throw new ApiError('not_found', 'Auftrag nicht gefunden oder abgelaufen.');
    return r;
  };
  const alarmState = () => (db.state.alarms ??= { settings: { email: '', phone: '', mailSenderName: null, version: 0 }, keys: [] });
  const shopState = () => (db.state.shop ??= { settings: { enabled: false, url: `${location.origin}/shop`, senderUserId: null, paymentDays: 30, payrexxConfigured: false, payrexxInstance: '', payrexxWebhookUrl: `${location.origin}/api/v1/payrexx/webhook`, version: 1 } });
  const accountingState = () => (db.state.accounting ??= { settings: { ...structuredClone(EMPTY_ACCOUNTING), bexio: { clientId: '', secretConfigured: false, company: null, redirectUrl: `${location.origin}/auth/bexio` }, version: 0 }, done: [] });
  const accountingDto = (): AccountingSettings => {
    const s = accountingState().settings;
    return { ...structuredClone(s), banks: accountingBankRows(db.state.collections.bankAccounts, s.banks) };
  };
  /** Regel 135: dieselbe Auswahl und dieselbe Datei wie das Backend */
  const accountingSource = (year: number, scope: AccountingScope): AccountingArchiveSource => {
    if (!Number.isInteger(year) || year < 2000 || year > 2100) throw new ApiError('validation', 'Bitte ein Jahr wählen.');
    const st = db.state;
    const { settings, done } = accountingState();
    const mine = done.filter((d) => d.program === settings.program);
    return {
      year, scope, settings, currency: st.settings.defaultCurrency,
      receipts: st.collections.receipts.map((r) => withAssigned(st, r)),
      transactions: st.collections.transactions,
      contactName: (id) => contactName(st, id),
      done: new Map(mine.filter((d) => d.kind === 'receipt').map((d) => [d.id, d])),
      donePayments: new Set(mine.filter((d) => d.kind === 'payment').map((d) => d.id)),
      ...receiptSource(st),
    };
  };
  /** PDFs eines Belegs; Dateiinhalte gibt es hier nur für Dateien dieser Sitzung */
  const receiptSource = (st: typeof db.state): Pick<AccountingArchiveSource, 'readFile' | 'render'> => ({
    readFile: async (id) => {
      const f = st.collections.files.find((x) => x.id === id && !x.deletedAt);
      const blob = mockFileContent.get(id);
      return f && blob ? { name: f.name, data: new Uint8Array(await blob.arrayBuffer()) } : null;
    },
    render: async (r) => {
      const date = (v: string | null | undefined) => (v ? v.slice(0, 10).split('-').reverse().join('.') : '');
      const pdf = buildReceiptPdf(r, { contacts: st.collections.contacts, banks: st.collections.bankAccounts, servers: st.collections.servers, instances: st.collections.instances, articles: st.collections.articles, lookupLabel: (id) => (id ? lookupLabel(st, id) : ''), date, print: st.settings.receiptPrint, logo: null });
      return pdf.missingIssuer ? null : { name: pdf.fileName, data: renderReceiptPdf(pdf.data) };
    },
  });
  const claudeState = () => (db.state.claude ??= { enabled: false, apiKeyConfigured: false, model: 'claude-opus-5-6', runLimitUsd: 5, monthLimitUsd: 50, termsAccepted: null, version: 0 });
  const claudeGate = async (kind: 'read' | 'write') => {
    await gate(null, kind);
    if (user().role !== 'admin') throw new ApiError('forbidden', 'Nur für die Administration.');
  };
  const smsState = () => (db.state.sms ??= { settings: { sender: '', apiKeyConfigured: false, configured: false, version: 0 }, messages: [] });
  const audit = (entity: string, entityId: Id, action: AuditEntry['action'], summary: string) => {
    const u = user();
    db.state.audit.unshift({ id: uuid(), at: now(), actorId: u.id, actorName: u.displayName, entity, entityId, action, summary });
    if (db.state.audit.length > 500) db.state.audit.length = 500;
  };

  /** Display: zwei Testgeräte (eins online, eins seit einer Stunde offline) */
  const displays = (): DisplayDevice[] => {
    if (!db.state.displayDevices) {
      const t = Date.now();
      const iso = (ms: number) => new Date(t - ms).toISOString();
      const o = normalizeDisplayOptions({ greeting: 'Willkommen', wifiSsid: 'Gaeste' });
      db.state.displayDevices = [
        { id: 'd1500000-0000-4000-8000-000000000001', name: 'Empfang', screen: 'empfang', templates: [], design: 'dark', options: o, contactId: null, responsibleUserId: null, notes: [], online: true, lastSeenAt: iso(40_000), userAgent: 'Chromium 131 (Raspberry Pi)', createdAt: iso(864e5 * 9), updatedAt: iso(864e5 * 2), version: 3 },
        { id: 'd1500000-0000-4000-8000-000000000002', name: 'Serverraum', screen: 'it-wechsel', templates: [], design: 'dark', options: normalizeDisplayOptions({}), contactId: null, responsibleUserId: null, notes: [], online: false, lastSeenAt: iso(3_600_000), userAgent: 'Chromium 131 (Raspberry Pi)', createdAt: iso(864e5 * 9), updatedAt: iso(864e5 * 9), version: 1 },
      ];
    }
    // gespeicherter Stand der Demo von vor dem 25.12.2026
    for (const d of db.state.displayDevices) d.design ??= 'dark';
    return db.state.displayDevices;
  };

  /** R13: vorgemerkte Nachschlagewerte atomar anlegen bzw. gleichwertige wiederverwenden. */
  function resolvePendingLookups<I>(data: I, pending: SaveCommand<I>['pendingLookups']): I {
    if (!pending?.length) return data;
    let json = JSON.stringify(data);
    for (const p of pending) {
      if (!(p.type in LOOKUP_TYPES) || isStatusLookup(p.type)) throw new ApiError('validation', `Nachschlagetyp „${p.type}“ ist nicht erweiterbar.`);
      if (!json.includes(p.tempId)) continue; // vorgemerkt, aber nicht mehr verwendet → nicht anlegen
      if (!can(user(), 'lookups.write')) throw new ApiError('forbidden', 'Keine Berechtigung, neue Auswahlwerte anzulegen.');
      const label = p.label.trim().replace(/\s+/g, ' ');
      if (!label) throw new ApiError('validation', 'Leerer Auswahlwert.');
      const n = normalizeLookupLabel(label);
      let lv = db.state.lookups.find((l) => l.type === p.type && l.normalized === n);
      if (!lv) {
        lv = { id: uuid(), type: p.type as LookupType, label, normalized: n, sortOrder: db.state.lookups.filter((l) => l.type === p.type).length, active: true };
        db.state.lookups.push(lv);
        audit('lookup', lv.id, 'create', `Auswahlwert „${label}“ (${LOOKUP_TYPES[p.type as LookupType]}) angelegt`);
      } else if (!lv.active) {
        lv.active = true;
        audit('lookup', lv.id, 'update', `Auswahlwert „${lv.label}“ aktiviert`);
      }
      json = json.split(p.tempId).join(lv.id);
    }
    if (json.includes('"tmp:')) throw new ApiError('validation', 'Unaufgelöster vorgemerkter Auswahlwert.');
    return JSON.parse(json) as I;
  }

  /* Zusatzfelder wie Backend: Typprüfung, geschützte Werte nur mit Berechtigung */
  const cfDefs = (module: ModuleKey) => (module === 'contacts' || module === 'articles' ? db.state.customFields.filter((f) => f.module === module) : []);
  const customIssues = (module: ModuleKey, data: unknown): FieldError[] => {
    const list = (data as { customFields?: CustomFieldValue[] }).customFields;
    if (!Array.isArray(list)) return [];
    const defs = cfDefs(module);
    return list.flatMap((cf, i) => {
      const d = defs.find((x) => x.id === cf.fieldId);
      const issue = d ? customValueIssue(d.type, cf.value) : 'Zusatzfeld existiert nicht.';
      return issue ? [{ field: `customFields.${i}`, message: issue }] : [];
    });
  };
  const withSecrets = <I,>(module: ModuleKey, data: I, existing: RecordMeta | null): I => {
    const list = (data as { customFields?: CustomFieldValue[] }).customFields;
    if (!Array.isArray(list)) return data;
    const prev = ((existing as { customFields?: CustomFieldValue[] } | null)?.customFields ?? []) as CustomFieldValue[];
    const { values, denied } = mergeSecretValues(list, prev, cfDefs(module), can(user(), SECRET_FIELD_PERMISSION));
    if (denied.length) throw new ApiError('forbidden', 'Keine Berechtigung, geschützte Werte zu ändern.');
    return { ...data, customFields: values };
  };
  const redact = <T,>(module: ModuleKey, rec: T): T => {
    const r = rec as { customFields?: CustomFieldValue[] };
    if (!Array.isArray(r.customFields) || can(user(), SECRET_FIELD_PERMISSION)) return rec;
    return { ...rec, customFields: redactSecretValues(r.customFields, cfDefs(module)) };
  };

  /** wie Backend: Verfasser und Zeitpunkt setzt der Server; bestehende bleiben */
  const stampNotes = (notes: Note[], before: Note[] | undefined): Note[] =>
    notes.map((n) => {
      const old = before?.find((x) => x.id === n.id);
      return { ...n, authorUserId: old ? (old.authorUserId ?? null) : user().id, createdAt: old ? (old.createdAt ?? null) : now() };
    });
  /** Eigene Kacheln und Vorlagen (Regel 113) */
  const { deviceTemplates, ...tileApi } = mockDisplayTiles({ db, gate, user, audit, stampNotes, displays, fleetHosts });

  /** Datensätze mit der Kachel „Interne Notizen“ (Regel 106) */
  const NOTE_COLLS = new Set<keyof Collections>(['contacts', 'articles', 'receipts', 'servers', 'instances', 'projects', 'tasks', 'tickets', 'knowledge', 'appointments', 'inventory', 'devices', 'handovers', 'agreements', 'budgetItems', 'bankAccounts', 'transactions', 'timeEntries', 'snippets', 'netscans', 'webscans', 'sitescans', 'mailscans']);
  const NOTES_NOT_COPIED = new Set<keyof Collections>(['transactions', 'projects', 'tasks', 'tickets', 'netscans', 'webscans', 'sitescans']);

  function resource<T extends RecordMeta, I>(o: ResourceOpts<T, I>): MockService<T, I> {
    const hasNotes = NOTE_COLLS.has(o.coll);
    const searchKeys = hasNotes ? [...o.searchKeys, 'internalNotes'] : o.searchKeys;
    const rows = () => db.state.collections[o.coll] as unknown as T[];
    const text = (t: T, key: string) => (key === 'internalNotes' ? norm(lightToPlain(notesText((t as { notes?: Note[] }).notes))) : o.text ? o.text(t, key, db.state) : norm((t as unknown as AnyRecord)[key]));
    const level = (t: T) => (o.access ? o.access(t, db.state) : 'manage');
    const may = (t: T, mode: 'read' | 'comment' | 'write') => {
      const l = level(t);
      return !!l && GRANT_RANK[l] >= (mode === 'read' ? 1 : mode === 'comment' ? 2 : 3);
    };
    /** wie Backend: unsichtbar → nicht gefunden, nur lesbar → keine Berechtigung */
    const requireAccess = (t: T, mode: 'read' | 'comment' | 'write') => {
      if (!may(t, 'read')) throw new ApiError('not_found', 'Datensatz nicht gefunden.');
      if (mode !== 'read' && !may(t, mode)) throw new ApiError('forbidden', mode === 'comment' ? 'Für diesen Eintrag fehlt die Freigabe zum Kommentieren.' : 'Für diesen Eintrag fehlt die Freigabe zum Bearbeiten.');
    };
    const out = (t: T): T => {
      const c = o.decorate ? o.decorate(structuredClone(t), db.state) : structuredClone(t);
      if (hasNotes) (c as { notes?: Note[] }).notes ??= [];
      if (o.access) (c as unknown as { myAccess?: GrantLevel }).myAccess = level(t) ?? 'read';
      return redact(o.module, c);
    };
    const find = (id: Id) => {
      const r = rows().find((x) => x.id === id);
      if (!r) throw new ApiError('not_found', 'Datensatz nicht gefunden.');
      return r;
    };
    const svc: MockService<T, I> = {
      async list(q: ListQuery): Promise<ListResult<T>> {
        await gate(`${o.module}.read`, 'read');
        if (db.controls.empty) return { items: [], total: 0, page: 1, pageSize: q.pageSize };
        let items = rows().filter((r) => !r.deletedAt && (q.archivedOnly ? !!r.archived : q.includeArchived || !r.archived) && may(r, 'read'));
        const orKeys = new Set(q.orFilters ?? []);
        const anyOf: [string, string][] = [];
        for (const [k, v] of Object.entries(q.filters ?? {})) {
          if (!v?.trim()) continue;
          if (o.anyOfFilters?.includes(k)) {
            const set = v.split(',').map((x) => norm(x.trim())).filter(Boolean);
            items = items.filter((r) => set.includes(text(r, k)));
            continue;
          }
          const needle = norm(v.trim());
          if (orKeys.has(k)) anyOf.push([k, needle]);
          else items = items.filter((r) => text(r, k).includes(needle));
        }
        if (anyOf.length) items = items.filter((r) => anyOf.some(([k, n]) => text(r, k).includes(n)));
        if (q.search?.trim()) {
          const s = norm(q.search.trim());
          items = items.filter((r) => searchKeys.some((k) => text(r, k).includes(s)));
        }
        if (q.sort) {
          const { field, direction } = q.sort;
          const sortText = (r: T, k: string) => o.sortText?.(r, k) ?? text(r, k);
          items = [...items].sort((a, b) => sortText(a, field).localeCompare(sortText(b, field), 'de-CH', { numeric: true }) * (direction === 'asc' ? 1 : -1));
        }
        const total = items.length;
        const start = (q.page - 1) * q.pageSize;
        return { items: items.slice(start, start + q.pageSize).map(out), total, page: q.page, pageSize: q.pageSize };
      },
      async get(id) {
        await gate(`${o.module}.read`, 'read');
        const r = find(id);
        requireAccess(r, 'read');
        return out(r);
      },
      async save(cmd, opts) {
        await gate(`${o.module}.write`, 'write');
        return db.transaction(() => {
          const existing = cmd.id ? find(cmd.id) : null;
          const ctx: SaveCtx = { id: existing?.id ?? cmd.id ?? opts?.id ?? uuid(), takeover: !!opts?.takeover };
          if (existing && existing.deletedAt) throw new ApiError('not_found', 'Datensatz liegt im Papierkorb.');
          if (existing) requireAccess(existing, 'write');
          if (existing && cmd.expectedVersion !== undefined && existing.version !== cmd.expectedVersion)
            throw new ApiError('conflict', 'Der Datensatz wurde inzwischen von jemand anderem geändert. Bitte neu laden und Änderungen erneut anwenden.');
          if (o.complete) {
            cmd = { ...cmd, data: structuredClone(cmd.data) };
            o.complete(cmd.data, existing, db.state, ctx);
          }
          const pre = [...(o.validate?.(cmd.data, existing, db.state, ctx) ?? []), ...customIssues(o.module, cmd.data)];
          if (pre.length) throw new ApiError('validation', 'Bitte Eingaben prüfen.', pre);
          cmd = { ...cmd, data: withSecrets(o.module, cmd.data, existing) };
          if (hasNotes) {
            // fehlt = unverändert (wie Backend)
            const before = (existing as { notes?: Note[] } | null)?.notes;
            cmd = { ...cmd, data: { ...cmd.data, notes: stampNotes((cmd.data as { notes?: Note[] }).notes ?? before ?? [], before) } };
          }
          const data = resolvePendingLookups(cmd.data, cmd.pendingLookups);
          const u = user();
          const extra = o.prepare?.(data, existing, db.state) ?? {};
          let rec: T;
          if (existing) {
            rec = { ...existing, ...data, ...extra, id: existing.id, version: existing.version + 1, updatedAt: now(), updatedBy: u.id } as T;
            rows().splice(rows().indexOf(existing), 1, rec);
            audit(o.entity, rec.id, 'update', `${o.title(rec, db.state)} geändert`);
          } else {
            rec = { ...data, ...extra, id: ctx.id, version: 1, createdAt: now(), updatedAt: now(), createdBy: u.id, updatedBy: u.id, deletedAt: null, archived: false } as unknown as T;
            rows().push(rec);
            audit(o.entity, rec.id, 'create', `${o.title(rec, db.state)} angelegt`);
          }
          o.after?.(rec, db.state, existing);
          return out(rec);
        });
      },
      async remove(id, expectedVersion) {
        await gate(`${o.module}.delete`, 'write');
        db.transaction(() => {
          const r = find(id);
          requireAccess(r, 'write');
          if (expectedVersion !== undefined && r.version !== expectedVersion) throw new ApiError('conflict', 'Datensatz wurde inzwischen geändert.');
          r.deletedAt = now();
          r.version++;
          o.afterTouch?.(r, db.state);
          audit(o.entity, id, 'delete', `${o.title(r, db.state)} in den Papierkorb verschoben`);
        });
      },
      async restore(id) {
        await gate(`${o.module}.write`, 'write');
        return db.transaction(() => {
          const r = find(id);
          r.deletedAt = null;
          r.version++;
          o.afterTouch?.(r, db.state);
          audit(o.entity, id, 'restore', `${o.title(r, db.state)} wiederhergestellt`);
          return out(r);
        });
      },
      async setArchived(id, archived) {
        await gate(`${o.module}.write`, 'write');
        return db.transaction(() => {
          const r = find(id);
          requireAccess(r, 'write');
          r.archived = archived;
          r.version++;
          audit(o.entity, id, 'archive', `${o.title(r, db.state)} ${archived ? 'archiviert' : 'aus Archiv geholt'}`);
          return structuredClone(r);
        });
      },
      async duplicate(id, adjust, saveWith = (data, save) => save(data)) {
        await gate(`${o.module}.write`, 'write');
        const src = find(id);
        requireAccess(src, 'read');
        const copy = structuredClone(src) as unknown as AnyRecord;
        for (const k of ['id', 'version', 'createdAt', 'updatedAt', 'createdBy', 'updatedBy', 'deletedAt', 'archived']) delete copy[k];
        // Unterdatensätze neue IDs geben
        const moved = new Map<string, string>();
        const json = JSON.stringify(copy)
          .replace(/"id":"([^"]+)"/g, (_, old: string) => (moved.set(old, uuid()), `"id":"${moved.get(old)}"`))
          .replace(/"parentId":"([^"]+)"/g, (all, old: string) => (o.coll === 'receipts' ? `"parentId":"${moved.get(old) ?? old}"` : all));
        const data = JSON.parse(json) as AnyRecord;
        if ('isOwnCompany' in data) data.isOwnCompany = false;
        if ('isMe' in data) data.isMe = false;
        if (o.coll === 'contacts') for (const x of [data, ...((data.persons as AnyRecord[]) ?? [])]) for (const ch of (x.channels as AnyRecord[]) ?? []) ch.portal = false; // Zugang zum Kundenportal bleibt beim Ursprung
        if (NOTES_NOT_COPIED.has(o.coll)) data.notes = [];
        if (o.coll === 'receipts' && repeatsReceiptNumber(data as unknown as Receipt)) data.subject = ''; // wie Backend: neue Nummer als Betreff
        if ('number' in data && o.coll === 'receipts') data.number = '';
        if ('originalFileId' in data) data.originalFileId = null; // Originalbeleg gehört nur zum Ursprungsbeleg
        if (o.coll === 'receipts') Object.assign(data, { intake: null, filingYear: null });
        if (o.coll === 'receipts') data.positions = (data.positions as ReceiptPosition[]).map(withoutSource); // die Leistungen bleiben beim Ursprungsbeleg
        if (o.coll === 'articles') {
          // Nummern sind eindeutig: das Duplikat erhält eigene
          data.number = '';
          for (const v of data.variants as ArticleVariant[]) v.number = '';
        }
        if (o.coll === 'netscans') data.autoInvoice = false;
        if (o.coll === 'transactions') Object.assign(data, { allocations: [], receiptId: null }); // Kopie = neue Zahlung ohne Zuordnung
        if (o.coll === 'receipts') for (const k of ['sourceReceiptId', 'createdFrom', 'copies', 'related']) delete data[k]; // Verweise gehören nur zum Ursprungsbeleg
        const input = data as unknown as I;
        const saved = await saveWith(adjust ? adjust(input) : input, (x) => svc.save({ data: x }, { takeover: true }));
        if (!hasNotes || NOTES_NOT_COPIED.has(o.coll)) return saved;
        // wie Backend: kopierte Notizen behalten Verfasser und Zeitpunkt
        const rec = find(saved.id) as { notes?: Note[] };
        const from = (src as { notes?: Note[] }).notes ?? [];
        rec.notes = (rec.notes ?? []).map((n, i) => ({ ...n, authorUserId: from[i]?.authorUserId ?? null, createdAt: from[i]?.createdAt ?? null }));
        db.persist();
        return out(find(saved.id));
      },
    };
    entityRegistry.push({ entity: o.entity, coll: o.coll, module: o.module, title: (t) => o.title(t as unknown as T, db.state), href: (t) => o.href(t as unknown as T), searchKeys, text: (t, k) => text(t as unknown as T, k), may: (t, mode) => may(t as unknown as T, mode) });
    return svc;
  }

  const entityRegistry: Array<{ entity: string; coll: keyof Collections; module: ModuleKey; title: (t: RecordMeta) => string; href: (t: RecordMeta) => string; searchKeys: string[]; text: (t: RecordMeta, k: string) => string; may: (t: RecordMeta, mode: 'read' | 'comment' | 'write') => boolean }> = [];

  const lookupLabel = (st: DbState, id: Id | null | undefined) => (id ? st.lookups.find((l) => l.id === id)?.label ?? '' : '');
  /** Verknüpfte Personen einer Organisation in Ansprechpartner-Reihenfolge (erste = Hauptkontakt). */
  /** Statushistorie eines Tickets; Bestand ohne Historie wie im Backend: offen ab Erstellung, aktueller Status ab letzter Änderung. */
  const ticketHistory = (st: DbState, t: Ticket) => {
    st.ticketHistory ??= {};
    return (st.ticketHistory[t.id] ??= [{ status: 'open', at: t.createdAt }, ...(t.status !== 'open' ? [{ status: t.status, at: t.updatedAt }] : [])]);
  };
  const orgPeopleOf = (orgId: Id) => {
    const order = db.state.orgPeople?.[orgId] ?? [];
    const pos = (id: Id) => (order.includes(id) ? order.indexOf(id) : Number.MAX_SAFE_INTEGER);
    return structuredClone(
      db.state.collections.contacts
        .filter((c) => c.organizationId === orgId && c.kind === 'person' && !c.deletedAt)
        .sort((a, b) => pos(a.id) - pos(b.id) || contactListName(a).localeCompare(contactListName(b), 'de-CH') || a.id.localeCompare(b.id)),
    );
  };
  const contactName = (st: DbState, id: Id | null | undefined) => {
    const c = id ? st.collections.contacts.find((x) => x.id === id) : undefined;
    return c ? contactListName(c) : '';
  };
  const emailRe = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  /* ------------------------------------------------------------------ Kontakte */
  /* 1.12 Adressbücher: Standardbuch immer vorhanden; Sichtbarkeit wie Backend (Privat nur Eigentümer, auch nicht Administration) */
  const mockBooks = (st: DbState): MockAddressBook[] =>
    (st.addressBooks ??= [{ id: DEFAULT_ADDRESS_BOOK_ID, name: 'Firmenadressbuch', kind: 'global', groupId: null, ownerUserId: null, isDefault: true, version: 1, sync: null }]);
  const bookVisible = (st: DbState, id: Id | undefined) => {
    const b = mockBooks(st).find((x) => x.id === (id || DEFAULT_ADDRESS_BOOK_ID));
    if (!b) return false;
    if (b.kind === 'global') return true;
    if (b.kind === 'private') return b.ownerUserId === user().id;
    return user().role === 'admin' || (st.groupMembers?.[b.groupId ?? ''] ?? []).includes(user().id);
  };

  /* R16: nicht verrechenbare Tätigkeit „Videokonferenz“ (wie Backend addVideoActivity) */
  const videoActivity = (c: Contact, startedAt: string, durationMinutes: number, info = 'Meeting') => {
    c.activities.unshift({
      id: uuid(),
      service: '',
      product: '',
      durationHours: Math.round((durationMinutes / 60) * 100) / 100,
      info,
      date: zoneDay(startedAt),
      time: zoneTime(startedAt),
      billable: false,
      billed: false,
      source: 'videoconference',
      articleId: null,
    });
    c.version++;
    c.updatedAt = now();
    audit('contact', c.id, 'update', `Meeting (${durationMinutes} min) erfasst`);
  };
  /* 1.13 Videokonferenzen: simulierte MiroTalk-Instanz (wird nie geladen) */
  const MOCK_MEET = 'https://meet.example.invalid';
  const meetingsOf = () => (db.state.meetings ??= []);
  /** Papierkorb für Meetings (15.12.2026): Löschmarke nur im Mock-Zustand, nicht Teil des Vertrags */
  type MockMeeting = Meeting & { deletedAt?: string | null };
  const isDeleted = (m: Meeting) => !!(m as MockMeeting).deletedAt;
  const ownMeeting = (id: Id) => {
    const m = meetingsOf().find((x) => x.id === id && x.ownerUserId === user().id && !isDeleted(x));
    if (!m) throw new ApiError('not_found', 'Meeting nicht gefunden.');
    return m;
  };
  const meetingContacts = (ids: Id[]) => {
    for (const cid of ids) {
      const c = db.state.collections.contacts.find((x) => x.id === cid && !x.deletedAt);
      if (!c || !bookVisible(db.state, c.addressBookId)) throw new ApiError('validation', 'Bitte Eingaben prüfen.', [{ field: 'contactIds', message: 'Kontakt nicht gefunden.' }]);
    }
  };

  const bookOrder = (a: MockAddressBook, b: MockAddressBook) =>
    Number(b.isDefault) - Number(a.isDefault) || ['global', 'team', 'private'].indexOf(a.kind) - ['global', 'team', 'private'].indexOf(b.kind) || a.name.localeCompare(b.name, 'de-CH');
  const bookDto = (b: MockAddressBook): AddressBook => {
    const manage = b.kind === 'private' ? b.ownerUserId === user().id : user().role === 'admin';
    return {
      ...structuredClone(b),
      contactCount: db.state.collections.contacts.filter((c) => !c.deletedAt && (c.addressBookId || DEFAULT_ADDRESS_BOOK_ID) === b.id).length,
      canManage: manage,
      sync: b.sync ? { ...structuredClone(b.sync), url: manage ? b.sync.url : '', username: manage ? b.sync.username : '', conflicts: 0, failed: 0 } : null,
    };
  };
  const manageable = (id: Id) => {
    const b = mockBooks(db.state).find((x) => x.id === id && bookVisible(db.state, x.id));
    if (!b) throw new ApiError('not_found', 'Adressbuch nicht gefunden.');
    if (!(b.kind === 'private' ? b.ownerUserId === user().id : user().role === 'admin'))
      throw new ApiError('forbidden', b.kind === 'private' ? 'Nur der Eigentümer verwaltet ein privates Adressbuch.' : 'Globale und Team-Adressbücher verwaltet die Administration.');
    return b;
  };

  const contactsBase = resource<Contact, Omit<Contact, keyof RecordMeta>>({
    entity: 'contact',
    coll: 'contacts',
    module: 'contacts',
    title: (c) => contactListName(c),
    href: (c) => `#/contacts/${c.id}?module=start`,
    searchKeys: ['name', 'organization', 'email', 'phone', 'info'],
    text: (c, key, st) => {
      const p = c.persons.find((x) => x.isDefault) ?? c.persons[0];
      switch (key) {
        case 'name':
          return norm(contactListName(c));
        case 'organization':
          return norm(c.kind === 'person' ? contactName(st, c.organizationId) : '');
        case 'email': // G11: allgemeine Kontaktdaten der Organisation zuerst
          return norm([...(c.channels ?? []), ...(p?.channels ?? [])].find((ch) => ch.type === 'email' && ch.value.trim())?.value);
        case 'phone':
          return norm([...(c.channels ?? []), ...(p?.channels ?? [])].find((ch) => (ch.type === 'phone' || ch.type === 'mobile') && ch.value.trim())?.value);
        case 'categories':
          return norm(c.categoryIds.map((id) => lookupLabel(st, id)).join(' '));
        case 'status':
          return norm(`${CONTACT_STATUS[c.status]?.label ?? ''} ${c.status}`);
        case 'level':
          return norm(lookupLabel(st, c.levelId));
        case 'birthday':
          return norm(p?.birthday);
        case 'info':
          return norm([...c.persons, ...c.addresses].map((x) => x.label).filter(Boolean).join(' '));
        case 'kind':
          return c.kind === 'person' ? 'person' : 'organisation';
        case 'addressBookId':
          return c.addressBookId || DEFAULT_ADDRESS_BOOK_ID;
        default:
          return norm((c as unknown as AnyRecord)[key]);
      }
    },
    validate: (c, existing, st) => {
      const errs: FieldError[] = [];
      if (c.kind === 'person' && !c.firstName.trim() && !c.lastName.trim() && !c.displayName.trim()) errs.push({ field: 'displayName', message: 'Name ist erforderlich.' });
      if (c.kind === 'organization' && !c.companyName.trim() && !c.displayName.trim()) errs.push({ field: 'displayName', message: 'Firmenname ist erforderlich.' });
      if (c.kind === 'organization' && c.isMe) errs.push({ field: 'isMe', message: '„Das bin ich“ gilt nur für Personen.' });
      if (!bookVisible(st, c.addressBookId || DEFAULT_ADDRESS_BOOK_ID)) errs.push({ field: 'addressBookId', message: 'Adressbuch existiert nicht oder ist für dich nicht sichtbar.' });
      if (c.kind === 'person' && c.isOwnCompany) errs.push({ field: 'isOwnCompany', message: '„Unsere Firma / Belegaussteller“ gilt nur für Organisationen.' });
      const others = st.collections.contacts.filter((x) => x.id !== existing?.id && !x.deletedAt);
      if (c.isOwnCompany && others.some((x) => x.isOwnCompany))
        errs.push({ field: 'isOwnCompany', message: 'Es ist bereits eine andere Organisation als Belegaussteller markiert. Bitte dort zuerst entfernen.' });
      if (c.isMe && others.some((x) => x.isMe)) errs.push({ field: 'isMe', message: 'Eine andere Person ist bereits als „Das bin ich“ markiert.' });
      if (c.kind === 'person' && (c.channels ?? []).length) errs.push({ field: 'channels', message: 'Allgemeine Kontaktdaten gelten nur für Organisationen; bei Personen gehören sie zum Ansprechpartner.' });
      (c.channels ?? []).forEach((ch, j) => {
        if (ch.type === 'email' && ch.value.trim() && !emailRe.test(ch.value.trim())) errs.push({ field: `channels.${j}`, message: 'Ungültige E-Mail-Adresse.' });
      });
      c.persons.forEach((p, i) =>
        p.channels.forEach((ch, j) => {
          if (ch.type === 'email' && ch.value.trim() && !emailRe.test(ch.value.trim())) errs.push({ field: `persons.${i}.channels.${j}`, message: 'Ungültige E-Mail-Adresse.' });
        }),
      );
      const allowed = selectedCountries(st.settings.moduleCountries, 'contacts');
      const previous = (existing?.addresses ?? []).map((a) => a.countryCode);
      c.addresses.forEach((a, i) => {
        if (a.countryCode && !/^[A-Z]{2}$/.test(a.countryCode)) errs.push({ field: `addresses.${i}.countryCode`, message: 'Ländercode muss zweistellig sein (ISO 3166-1).' });
        else if (a.countryCode && !allowedOrUnchanged(a.countryCode, allowed, previous))
          errs.push({ field: `addresses.${i}.countryCode`, message: `${countryName(a.countryCode)} ist nicht in der Länderauswahl der Kontakte.` });
        errs.push(...addressPointIssues(a, `addresses.${i}.`));
      });
      return errs;
    },
    prepare: (c) => ({ addresses: normalizeDeliveryFlag(c.addresses), channels: normalizePortal(c.channels ?? []), persons: c.persons.map((p) => ({ ...p, channels: normalizePortal(p.channels) })), displayName: c.displayName.trim() || contactListName({ ...c, displayName: '' }), addressBookId: c.addressBookId || DEFAULT_ADDRESS_BOOK_ID }) as Partial<Contact>,
    // 1.12 Sichtbarkeit über das Adressbuch (wie Backend book_visible)
    access: (c, st) => (bookVisible(st, c.addressBookId) ? 'manage' : null),
    decorate: (c, st) => {
      c.addressBookId ||= DEFAULT_ADDRESS_BOOK_ID;
      const b = mockBooks(st).find((x) => x.id === c.addressBookId);
      if (b?.sync) c.sync = { bookName: b.name, state: 'synced', conflict: null, error: null, syncedAt: b.sync.lastSuccessAt };
      else delete c.sync;
      return c;
    },
  });

  /* ------------------------------------------------------------------ übrige Ressourcen */
  const liveArticle = (st: DbState) => (id: Id) => st.collections.articles.find((x) => x.id === id && !x.deletedAt);
  const partsOf = (a: Article) => a.variants.flatMap((v) => v.parts ?? []);
  /** Artikel (nicht im Papierkorb), in deren Stückliste dieser Artikel steht */
  const partOwners = (st: DbState, id: Id) => st.collections.articles.filter((x) => !x.deletedAt && partsOf(x).some((p) => p.articleId === id));
  /** Verzeichnis der Artikelnummern samt den heutigen; einmal eingetragene bleiben */
  const numberBook = (st: DbState) => {
    const seen = new Map([...(st.articleNumbers ?? []), ...st.collections.articles.flatMap(articleNumberRows)].map((r) => [`${r.key}|${r.ownerId}`, r]));
    return [...seen.values()].map((r) => ({ ...r, title: st.collections.articles.find((x) => x.id === r.articleId)?.title ?? null }));
  };
  const onReceipt = (st: DbState, id: Id) => st.collections.receipts.some((r) => r.positions.some((p) => p.articleId === id || p.parts?.some((x) => x.articleId === id)));
  /** Eine verwendete Variante bleibt; die Meldung nennt die Fundstelle (wie Backend) */
  const checkVariantUnused = (st: DbState, a: Article, id: Id) => {
    const v = { id, title: articleVariantTitle(a, a.variants.find((x) => x.id === id)) };
    const owners = st.collections.articles.filter((x) => partsOf(x).some((p) => p.variantId === id)).sort((x, y) => x.title.localeCompare(y.title));
    const places = [
      ...st.collections.receipts.filter((r) => r.positions.some((p) => p.variantId === id || p.parts?.some((x) => x.variantId === id))).map((r) => `Beleg ${r.number || r.subject || 'ohne Nummer'}${r.deletedAt ? ' im Papierkorb' : ''}`),
      ...st.collections.workItems.filter((x) => x.variantId === id).map((x) => `erfasster Artikel «${x.title}»`),
      ...owners.filter((o) => o.deletedAt).map((o) => `Stückliste von «${o.title}» im Papierkorb`),
    ];
    if (places.length) throw variantInUseError(v, [...owners.filter((o) => !o.deletedAt).map((o) => `Stückliste von «${o.title}»`), ...places]);
    if (owners.length) throw partInUseError(v, owners, VARIANT_IN_USE_HINT);
  };
  let numberIssues: FieldError[] = [];
  const articleStatusText = (a: Article) => {
    const v = defaultVariant(a);
    const s = v && (a.active ? v.status : 'discontinued');
    return s ? norm(`${VARIANT_STATUS_TEXT[s]} ${s}`) : '';
  };
  const articles = resource<Article, ArticleInput>({
    entity: 'article',
    coll: 'articles',
    module: 'articles',
    title: (a) => a.title,
    href: (a) => `#/articles/${a.id}?module=business`,
    searchKeys: ['title', 'number', 'description'],
    text: (a, k, st) =>
      k === 'category' ? norm(a.categoryIds.map((id) => lookupLabel(st, id)).join(' ')) : k === 'kind' ? norm(a.kind === 'product' ? 'Produkt product' : 'Dienstleistung service') : k === 'brand' ? norm(lookupLabel(st, a.brandId)) : k === 'supplier' ? norm(a.suppliers.map((s) => contactName(st, s.supplierContactId)).join(', ')) : k === 'title' ? norm([a.title, ...(a.variants.length > 1 ? a.variants.map(variantName) : [])].filter(Boolean).join(', ')) : k === 'structure' ? articleShape(a) : k === 'status' ? articleStatusText(a) : k === 'number' ? norm([a.number, ...a.variants.map((v) => v.number)].filter(Boolean).join(', ')) : k === 'notes' || k === 'description' ? norm(richTextToPlain(a.description)) : norm((a as unknown as AnyRecord)[k]),
    sortText: (a, k) => (k === 'title' ? norm(a.title) : undefined),
    decorate: (a, st) => ({ ...a, numberLocked: onReceipt(st, a.id) }),
    complete: (a, existing, st, ctx) => {
      completeArticle(a, existing, liveArticle(st), uuid);
      const rows = numberBook(st);
      const { issues, ...numbers } = assignArticleNumbers(a, existing, { id: ctx.id, rows, nextMain: nextArticleNumber((k) => rows.some((r) => r.key === k)), locked: !!existing && onReceipt(st, existing.id), takeover: ctx.takeover });
      Object.assign(a, numbers);
      numberIssues = issues;
    },
    validate: (a, existing, st, ctx) => [
      ...(a.title.trim() ? [] : [{ field: 'title', message: 'Titel ist erforderlich.' }]),
      ...(allowedOrUnchanged(a.currency, currenciesFor(selectedCountries(st.settings.moduleCountries, 'articles')), existing ? [existing.currency] : [])
        ? []
        : [{ field: 'currency', message: `Währung ${a.currency} gehört zu keinem Land der Artikel-Länderauswahl.` }]),
      ...(sanitizeRichText(a.description).length > RICH_TEXT_MAX ? [{ field: 'description', message: 'Beschreibung ist zu lang.' }] : []),
      ...(a.vatPercent != null && !(a.vatPercent >= 0 && a.vatPercent <= 100) ? [{ field: 'vatPercent', message: 'MWST muss zwischen 0 und 100 % liegen.' }] : []),
      ...articleStructureIssues(a, existing, { id: ctx.id, byId: liveArticle(st), takeover: ctx.takeover }),
      ...numberIssues,
      ...partOwners(st, ctx.id).filter((x) => x.currency !== a.currency).slice(0, 1).map((x) => ({ field: 'currency', message: `Dieser Artikel ist Teil der Stückliste von «${x.title}» in ${x.currency}.` })),
      ...articleLinkIssues(a.links),
      ...bookingFieldIssues(a),
    ],
    prepare: (a, existing, st) => {
      for (const v of existing?.variants ?? []) if (!a.variants.some((x) => x.id === v.id)) checkVariantUnused(st, existing!, v.id);
      st.articleNumbers = numberBook(st).map(({ title: _t, ...r }) => r); // auch die bisherigen Nummern bleiben vergeben
      delete (a as { parts?: unknown }).parts;
      delete (a as { partsPrice?: unknown }).partsPrice;
      return { publicFileIds: (a.publicFileIds ?? []).filter((f) => a.fileIds.includes(f)), variants: normalizeBookingVariants(a).map(withVariantCost), description: sanitizeRichText(a.description), ...normalizeArticleBilling(a), ...normalizeBookingFields(a) };
    },
    // neue Preise: alle Artikel darüber nachführen, über alle Stufen (wie Backend refreshPartOwners)
    after: (a, st) => {
      const up = new Set<Id>();
      const visit = (id: Id) => {
        for (const x of st.collections.articles) if (!up.has(x.id) && partArticleIds(x).includes(id)) (up.add(x.id), visit(x.id));
      };
      visit(a.id);
      const byId = (id: Id) => st.collections.articles.find((x) => x.id === id);
      for (const o of refreshedOwners([...up].map((id) => byId(id)!), byId)) byId(o.articleId)!.variants = o.variants;
    },
    afterTouch: (a, st) => {
      const owners = a.deletedAt ? partOwners(st, a.id).sort((x, y) => x.title.localeCompare(y.title)) : [];
      if (owners.length) throw partInUseError(a, owners);
      if (a.deletedAt) st.articleNumbers = numberBook(st).map(({ title: _t, ...r }) => r);
      const [issue] = !a.deletedAt && a.variants.some(hasParts) ? partIssues(a, a.id, liveArticle(st)) : [];
      if (issue) throw new ApiError('conflict', `Stückliste: ${issue.message}`);
    },
  });

  const bookingPeople = () => users.map((u) => ({ id: u.id, name: u.displayName, ready: !!db.state.booking?.[u.id]?.enabled && db.state.booking[u.id]!.hours.length > 0, surcharge: db.state.bookingSurcharges?.[u.id] ?? null }));

  /** Zugeordnete Bankzahlungen eines Belegs (wie Backend decorate; Zahlungen im Papierkorb zählen nicht). */
  const assignedOf = (st: DbState, receiptId: Id) =>
    st.collections.transactions
      .filter((t) => !t.deletedAt)
      .flatMap((t) => (t.allocations ?? []).filter((a) => a.receiptId === receiptId).map((a) => ({ transactionId: t.id, date: t.bookingDate, amount: a.amount, counterparty: t.counterparty })))
      .sort((a, b) => a.date.localeCompare(b.date));
  const withAssigned = (st: DbState, r: Receipt): Receipt => ({ ...r, assignedPayments: assignedOf(st, r.id) });
  /** Offene Lieferantenrechnungen für den Bankabgleich, mit den Angaben aus der Zahlungsdatei (Regel 155) */
  const activePayments = (st: DbState) => (st.paymentOrders ?? []).flatMap((o) => o.items.filter((i) => !i.releasedAt).map((item) => ({ order: o, item, contactId: st.collections.receipts.find((r) => r.id === item.receiptId)?.contactId ?? null })));
  const billsOf = (st: DbState) => withPaymentDetails(openBills(st.collections.receipts.map((r) => withAssigned(st, r))), new Map(activePayments(st).map((p) => [p.item.receiptId, p.item.details])));
  const paymentCandidatesOf = (st: DbState) => {
    const purchase = st.collections.receipts.filter((r) => !r.deletedAt && r.area === 'purchase' && (r.type === 'invoice' || r.type === 'receipt') && r.status !== 'cancelled' && r.status !== 'draft');
    const active = activePayments(st);
    const last = new Map<Id, PaymentDetails>();
    const known = new Map<Id, string[]>();
    const add = (contactId: Id | null | undefined, iban: string) => contactId && iban && known.set(contactId, [...new Set([...(known.get(contactId) ?? []), iban])]);
    for (const p of active) {
      if (p.contactId && !last.has(p.contactId)) last.set(p.contactId, p.item.details);
      add(p.contactId, p.item.details.iban);
    }
    for (const t of st.collections.transactions) if (!t.deletedAt && t.amount < 0) for (const a of t.allocations ?? []) add(purchase.find((r) => r.id === a.receiptId)?.contactId, t.counterpartyIban ?? '');
    return paymentCandidates({
      receipts: purchase.map((r) => withAssigned(st, r)).sort((a, b) => (a.dueDate ?? '9').localeCompare(b.dueDate ?? '9') || a.receiptDate.localeCompare(b.receiptDate) || a.number.localeCompare(b.number)),
      contacts: new Map(st.collections.contacts.filter((c) => bookVisible(st, c.addressBookId)).map((c) => [c.id, c])),
      active: new Map(active.map((p) => [p.item.receiptId, { orderId: p.order.id, fileName: p.order.fileName, createdAt: p.order.createdAt }])),
      last,
      known,
      all: purchase.map((r) => {
        const sent = active.find((p) => p.item.receiptId === r.id)?.item.details;
        return { receiptId: r.id, contactId: r.contactId, number: r.number, externalNumber: r.intake?.externalNumber ?? '', iban: sent?.iban || (r.intake?.iban ?? ''), reference: sent?.reference || (r.intake?.reference ?? '') };
      }),
    });
  };
  const paymentOrderOut = (st: DbState, { xml: _xml, ...o }: PaymentOrder & { xml: string }): PaymentOrder =>
    structuredClone({ ...o, items: o.items.map((i) => ({ ...i, paid: st.collections.receipts.find((r) => r.id === i.receiptId)?.paymentStatus === 'paid' })) });
  const paymentOrderOf = (st: DbState, id: Id) => {
    const o = st.paymentOrders?.find((x) => x.id === id);
    if (!o) throw new ApiError('not_found', 'Zahlungsdatei nicht gefunden.');
    return o;
  };
  const PAYMENT_STATUS_LABEL = { not_recorded: 'nicht erfasst', open: 'offen', partial: 'teilweise bezahlt', paid: 'bezahlt', overdue: 'überfällig' } as const;
  /** Zahlungsstatus betroffener Belege nachführen (gleiche Regel wie Backend). */
  const syncReceiptPayments = (st: DbState, ids: (Id | null | undefined)[]) => {
    for (const id of new Set(ids.filter(Boolean))) {
      const r = st.collections.receipts.find((x) => x.id === id);
      if (!r) continue;
      const next = derivedPaymentStatus(withAssigned(st, r));
      if (!next) continue;
      Object.assign(r, next, { version: r.version + 1, updatedAt: now() });
      audit('receipt', r.id, 'update', `${r.number || r.subject}: Zahlungsstatus ${PAYMENT_STATUS_LABEL[next.paymentStatus]} (Zahlungszuordnung)`);
    }
  };

  /** Zahlungsstatus, wie ihn die Liste zeigt: überfällig ergibt sich aus der Fälligkeit */
  const paymentText = (r: Receipt) => {
    const s = isReceiptOverdue(r, todayIso()) ? 'overdue' : r.paymentStatus;
    return `${PAYMENT_STATUS_TEXT[s]} ${s}`;
  };

  /** Verweise zwischen Original und Kopie mit anderem Typ (Regel 165), ohne Belege im Papierkorb */
  const linksOf = (st: DbState, r: Receipt) =>
    receiptLinks(r.id, (st.collections.receipts as (Receipt & { sourceReceiptId?: Id })[]).map((x) => ({ id: x.id, type: x.type, number: x.number, sourceId: x.sourceReceiptId ?? null, deleted: !!x.deletedAt })));

  const receipts = resource<Receipt, Omit<Receipt, keyof RecordMeta>>({
    decorate: (r, st) => ({ ...withAssigned(st, r), ...linksOf(st, r), filingYear: r.filingYear ?? null, intake: r.intake ?? null, sentFileIds: [], filedIn: r.intake && r.originalFileId ? `Business / ${receiptFolderPath(r).join(' / ')}` : null, recurringTemplate: (st.deliveryRules ?? []).some((x) => x.receiptId === r.id && x.mode === 'invoice' && (x.state === 'active' || x.state === 'blocked')) }),
    entity: 'receipt',
    coll: 'receipts',
    module: 'receipts',
    title: (r) => `${r.number || 'Beleg'} ${r.subject}`.trim(),
    href: (r) => `#/receipts/${r.id}?module=business`,
    searchKeys: ['subject', 'number', 'customer'],
    text: (r, k, st) =>
      k === 'customer' ? norm(contactName(st, r.contactId)) : k === 'notes' ? norm(r.introText) : k === 'status' ? norm(`${RECEIPT_STATUS_TEXT[r.status]} ${r.status}`) : k === 'type' ? norm(`${RECEIPT_TYPE_TEXT[r.type]} ${r.type}`) : k === 'paymentStatus' ? norm(paymentText(withAssigned(st, r))) : k === 'origin' ? norm(`${RECEIPT_ORIGIN_TEXT[r.origin ?? 'created']} ${r.origin ?? 'created'}`) : norm((r as unknown as AnyRecord)[k]),
    complete: (r, existing, st, { takeover }) => completePositions(r, existing, (id) => st.collections.articles.find((x) => x.id === id), uuid, takeover),
    validate: (r, existing, st) => {
      const errs: FieldError[] = [];
      if (r.originalFileId) {
        const f = st.collections.files.find((x) => x.id === r.originalFileId && !x.deletedAt);
        if (r.origin !== 'received') errs.push({ field: 'originalFileId', message: 'Ein Originalbeleg kann nur bei einem Fremdbeleg hinzugefügt werden.' });
        if (!f) errs.push({ field: 'originalFileId', message: 'Originalbeleg nicht gefunden.' });
        else if (!(ORIGINAL_RECEIPT_MIME as readonly string[]).includes(f.mimeType)) errs.push({ field: 'originalFileId', message: 'Originalbeleg muss PDF, PNG oder JPEG sein.' });
      }
      if (!allowedOrUnchanged(r.currency, currenciesFor(selectedCountries(st.settings.moduleCountries, 'receipts')), existing ? [existing.currency] : []))
        errs.push({ field: 'currency', message: `Währung ${r.currency} gehört zu keinem Land der Beleg-Länderauswahl.` });
      if (r.filingYear && !(r.filingYear >= 2000 && r.filingYear <= 2100)) errs.push({ field: 'filingYear', message: 'Bitte ein Jahr wählen.' });
      if (r.serviceFrom && r.serviceTo && r.serviceTo < r.serviceFrom) errs.push({ field: 'serviceTo', message: '„Leistung bis“ liegt vor „Leistung von“.' });
      if (r.contactId && !st.collections.contacts.some((c) => c.id === r.contactId && !c.deletedAt)) errs.push({ field: 'contactId', message: 'Kontakt existiert nicht.' });
      r.positions.forEach((p, i) => {
        if (p.vatPercent != null && (p.vatPercent < 0 || p.vatPercent > 100)) errs.push({ field: `positions.${i}.vatPercent`, message: 'MWST muss zwischen 0 und 100 % liegen.' });
        p.parts?.forEach((x, k) => x.quantity! < 0 && errs.push({ field: `positions.${i}.parts.${k}.quantity`, message: 'Menge darf nicht negativ sein.' }));
        if (p.parts && !partOrderOk(p.parts)) errs.push({ field: `positions.${i}.parts`, message: 'Ein Unterteil gehört zu keiner Komponente dieser Position.' });
      });
      // G03: manuell gewählter QR-Standard muss zu Bankverbindung und Währung passen (wie Server)
      if (r.qrStandard === 'swiss' || r.qrStandard === 'epc') {
        const b = st.collections.bankAccounts.find((x) => x.id === r.bankAccountId && !x.deletedAt);
        if (!b) errs.push({ field: 'qrStandard', message: 'Für einen Zahlungs-QR ist eine Bankverbindung nötig.' });
        else {
          const o = qrStandardOptions({ iban: b.iban, currency: r.currency, sepaEnabled: b.sepaEnabled !== false, bic: b.bic });
          if (!o.allowed.includes(r.qrStandard)) errs.push({ field: 'qrStandard', message: o.blocked[r.qrStandard] ?? 'QR-Standard nicht zulässig.' });
        }
      }
      return errs;
    },
    prepare: (r, existing, st) => {
      const qr = { qrStandard: r.qrStandard || 'auto', positions: r.positions.map((p) => ({ ...p, articleNumber: p.articleNumber ?? '', parts: p.parts ?? [], showParts: p.showParts ?? false, partsCalculated: p.partsCalculated ?? false })) } as Partial<Receipt>; // ältere Sicherungen ohne Feld
      // Betreff leer → Belegnummer (wie Backend)
      // Rechnung über 0 ist sofort erledigt (Regel 151)
      const free = freeInvoiceStatus(r, existing);
      const subj = (n: string) => ({ ...(r.subject.trim() ? {} : { subject: n }), ...free });
      if (existing?.number) {
        const base = RECEIPT_RENUMBER_STATUS.includes(existing.status) ? retypeReceiptNumber(existing.number, r.type) : null;
        if (!base) return { ...qr, number: existing.number, ...subj(existing.number) } as Partial<Receipt>; // G18: sonst unveränderlich
        const taken = new Set(st.collections.receipts.filter((x) => x.id !== existing.id).map((x) => x.number));
        const number = uniqueReceiptNumber(base, (n) => taken.has(n));
        return { ...qr, number, ...free, ...(!r.subject.trim() || r.subject.trim() === existing.number ? { subject: number } : {}) } as Partial<Receipt>;
      }
      if (r.number) return { ...qr, ...subj(r.number) };
      // G18: Typkürzel + JJMMTT + hhmmss der Erstellung (Zürich), gleiche Sekunde → „-2“ …
      const taken = new Set(st.collections.receipts.map((x) => x.number));
      const number = uniqueReceiptNumber(receiptNumberBase(r.type, new Date(now())), (n) => taken.has(n));
      return { ...qr, number, ...subj(number) } as Partial<Receipt>;
    },
    after: (r, st, existing) => syncServiceClaims(st, r, existing),
    afterTouch: (r, st) => syncServiceClaims(st, r, { ...r, deletedAt: r.deletedAt ?? now() }),
  });

  const inventory = resource<InventoryItem, Omit<InventoryItem, keyof RecordMeta | 'inventoryNumber'>>({
    entity: 'inventory',
    coll: 'inventory',
    module: 'inventory',
    title: (i) => `${i.inventoryNumber} ${i.name}`,
    href: (i) => `#/inventory/${i.id}?module=inventory`,
    searchKeys: ['inventoryNumber', 'name', 'serialNumber', 'model'],
    text: (i, k, st) => (k === 'category' ? norm(lookupLabel(st, i.categoryId)) : k === 'condition' ? norm(lookupLabel(st, i.conditionId)) : k === 'partStatus' ? norm(PART_STATUS_TEXT[i.partStatus]) : k === 'supplier' ? norm(contactName(st, i.supplierContactId)) : k === 'contact' ? norm(contactName(st, i.contactId)) : k === 'assigned' ? norm(users.find((u) => u.id === i.assignedToUserId)?.displayName) : k === 'set' ? norm(st.collections.devices.find((d) => d.id === i.deviceId)?.name ?? '') : norm((i as unknown as AnyRecord)[k])),
    validate: (i) => {
      const e: FieldError[] = [];
      if (!i.name.trim()) e.push({ field: 'name', message: 'Bezeichnung ist erforderlich.' });
      if (i.sizeGb != null && (Number.isNaN(i.sizeGb) || i.sizeGb < 0)) e.push({ field: 'sizeGb', message: 'Grösse muss eine positive Zahl sein.' });
      if (i.ipAddress && !/^(\d{1,3}\.){3}\d{1,3}$|^[0-9a-fA-F:]+$/.test(i.ipAddress)) e.push({ field: 'ipAddress', message: 'Ungültige IP-Adresse.' });
      if (i.purchasePrice != null && i.purchasePrice < 0) e.push({ field: 'purchasePrice', message: 'Kaufpreis darf nicht negativ sein.' });
      if (i.purchaseDate && i.warrantyUntil && i.warrantyUntil < i.purchaseDate) e.push({ field: 'warrantyUntil', message: 'Garantie endet vor dem Kaufdatum.' });
      return e;
    },
    prepare: (_i, existing, st) => {
      if (existing) return {};
      st.counters.inventory += 1;
      return { inventoryNumber: formatInventoryNumber(st.counters.inventory), pageKey: crypto.randomUUID().replace(/-/g, '').slice(0, 12) } as Partial<InventoryItem>;
    },
  });

  // Verträge und Abos (20.12.2026)
  const agreementsBase = resource<Agreement, AgreementInput>({
    entity: 'agreement',
    coll: 'agreements',
    module: 'receipts',
    title: (a) => `${a.number} ${a.title}`,
    href: (a) => `#/agreements/${a.id}?module=business`,
    searchKeys: ['number', 'title', 'contact', 'article'],
    decorate: (a) => ({ ...a, state: agreementState(a, todayIso()), periodAmount: agreementPeriodAmount(a) }),
    text: (a, k, st) =>
      k === 'contact' ? norm(contactName(st, a.contactId)) : k === 'article' ? norm(a.positions.map((p) => `${p.title} ${st.collections.articles.find((x) => x.id === p.articleId)?.title ?? ''}`).join(', ')) : k === 'state' ? norm(`${AGREEMENT_STATE_TEXT[agreementState(a, todayIso())]} ${agreementState(a, todayIso())}`) : k === 'interval' ? norm(`${AGREEMENT_INTERVAL_TEXT[a.interval]} ${a.interval}`) : k === 'periodAmount' ? String(agreementPeriodAmount(a)).padStart(14, '0') : norm((a as unknown as AnyRecord)[k]),
    validate: (a, existing, st) => [...agreementIssues(a), ...agreementArticleIssues(a.positions, existing?.positions ?? [], (id) => st.collections.articles.find((x) => x.id === id)?.billing)],
    prepare: (_a, existing, st) => {
      if (existing) return {};
      st.counters.agreements = (st.counters.agreements ?? st.collections.agreements.length) + 1;
      return { number: formatAgreementNumber(st.counters.agreements, zoneParts(now()).year) } as Partial<Agreement>;
    },
  });
  // Budgetposten (22.12.2026, Regel 114)
  const budgetItems = resource<BudgetItem, BudgetItemInput>({
    entity: 'budget',
    coll: 'budgetItems',
    module: 'budget',
    title: (b) => b.title,
    href: (b) => `#/budget/${b.id}?module=business`,
    searchKeys: ['title', 'category', 'contact'],
    text: (b, k, st) =>
      k === 'contact' ? norm(b.contactIds.map((id) => contactName(st, id)).join(', ')) : k === 'kind' ? norm(`${BUDGET_KIND_TEXT[b.kind]} ${b.kind}`) : k === 'interval' ? norm(`${BUDGET_INTERVAL_TEXT[b.interval]} ${b.interval}`) : k === 'amount' ? b.amount.toFixed(2).padStart(14, '0') : norm((b as unknown as AnyRecord)[k]),
    validate: (b, existing, st) => budgetIssues(b, st.collections.budgetItems.filter((x) => !x.archived && !x.deletedAt && x.id !== existing?.id)),
    prepare: (b) => ({ title: b.title.trim(), category: b.category.trim(), contactIds: b.source === 'contacts' ? b.contactIds : [] }) as Partial<BudgetItem>,
  });
  // Bankbuchungen im Budget (22.12.2026, Regel 115): dieselben Regeln wie das Backend
  const budgetContext = (st: DbState): BudgetSuggestContext => {
    const from = new Date(Date.parse(now()) - 400 * 86_400_000).toISOString().slice(0, 10);
    const linked = new Set(st.collections.transactions.filter((t) => !t.deletedAt).flatMap((t) => (t.allocations ?? []).map((a) => a.receiptId)));
    return {
      transactions: st.collections.transactions
        .filter((t) => !t.deletedAt && (st.budgetBookings?.[t.id] || t.bookingDate > from))
        .map((t) => ({ id: t.id, bankAccountId: t.bankAccountId, bookingDate: t.bookingDate, amount: t.amount, currency: t.currency, counterparty: t.counterparty, counterpartyIban: t.counterpartyIban ?? '', contactId: t.contactId ?? null, reversalOfId: t.reversalOfId, allocations: (t.allocations ?? []).map(({ receiptId, amount }) => ({ receiptId, amount })), booking: st.budgetBookings?.[t.id] ?? null })),
      items: st.collections.budgetItems.filter((b) => !b.archived && !b.deletedAt),
      receipts: st.collections.receipts.filter((r) => !r.archived && !r.deletedAt && !linked.has(r.id)),
      ownAccounts: st.collections.bankAccounts.filter((a) => !a.deletedAt).map((a) => ({ id: a.id, iban: a.iban.replace(/\s+/g, '').toUpperCase() })),
      currency: st.settings.defaultCurrency || 'CHF',
    };
  };
  const autoBudget = (st: DbState): number => {
    const c = budgetContext(st);
    if (!c.items.length) return 0;
    const found = autoBudgetBookings(c);
    for (const { transactionId, booking } of found) {
      (st.budgetBookings ??= {})[transactionId] = booking;
      const date = c.transactions.find((t) => t.id === transactionId)!.bookingDate.split('-').reverse().join('.');
      for (const s of booking.shares) audit('budget', s.budgetItemId, 'update', `Bankbuchung vom ${date} automatisch zugeordnet`);
    }
    return found.length;
  };
  const budgetBookings: CmxApi['budgetBookings'] = {
    async list() {
      await gate('budget.read', 'read');
      await gate('payments.read', 'read');
      return structuredClone(budgetSuggestions(budgetContext(db.state)));
    },
    async save(transactionId, input) {
      await gate('payments.read', 'read');
      await gate('budget.write', 'write');
      return db.transaction(() => {
        const st = db.state;
        const t = st.collections.transactions.find((x) => x.id === transactionId && !x.deletedAt);
        if (!t) throw new ApiError('not_found', 'Buchung nicht gefunden.');
        const shares = input.state === 'assigned' ? input.shares.map((s) => ({ ...s })) : [];
        const issues = budgetBookingIssues({ state: input.state, shares }, t, st.collections.budgetItems, st.settings.defaultCurrency || 'CHF');
        if (issues.length) throw new ApiError('validation', issues[0]!.message, issues);
        const booking = { state: input.state, shares, origin: 'manual' as const, sourceTransactionId: null };
        const before = st.budgetBookings?.[transactionId]?.shares ?? [];
        (st.budgetBookings ??= {})[transactionId] = booking;
        const date = t.bookingDate.split('-').reverse().join('.');
        for (const s of shares) audit('budget', s.budgetItemId, 'update', `Bankbuchung vom ${date} zugeordnet`);
        for (const s of before) if (!shares.some((x) => x.budgetItemId === s.budgetItemId)) audit('budget', s.budgetItemId, 'update', `Bankbuchung vom ${date} entfernt`);
        return structuredClone({ booking, also: input.state === 'assigned' ? autoBudget(st) : 0 });
      });
    },
  };
  // Wissen (20.12.2026): Textbausteine und Anleitungen
  const knowledge = resource<KnowledgeEntry, KnowledgeEntryInput>({
    entity: 'knowledge',
    coll: 'knowledge',
    module: 'tickets',
    title: (k) => k.title,
    href: (k) => `#/knowledge/${k.id}?module=tickets`,
    searchKeys: ['title', 'keywords', 'body'],
    text: (k, key, st) => (key === 'category' ? norm(lookupLabel(st, k.categoryId)) : key === 'body' ? norm(richTextToPlain(k.body)) : key === 'public' ? norm(k.public ? 'ja true sichtbar' : 'nein false intern') : norm((k as unknown as AnyRecord)[key])),
    validate: (k) => knowledgeIssues(k),
    prepare: (k) => ({ title: k.title.trim(), keywords: k.keywords.trim(), body: sanitizeRichText(k.body) }) as Partial<KnowledgeEntry>,
  });
  const slaTimesOf = () => {
    const st = db.state;
    if (!st.slaTimes) st.slaTimes = st.lookups.filter((l) => l.type === 'ticket.slaLevel').map((l) => ({ levelId: l.id, times: structuredClone(SLA_DEFAULT_TIMES) }));
    return st.slaTimes;
  };
  async function invoiceAgreementPeriod(a: Agreement, period: { from: string; to: string }): Promise<Receipt> {
    const st = db.state;
    const currency = moduleDefaultCurrency(st.settings, 'receipts');
    const saved = await receipts.save({
      data: {
        area: 'sales', type: 'invoice', origin: 'created', originalFileId: null, vatIncluded: false, manualAmount: null,
        subject: `${a.title} ${a.number}`, number: '', introText: '', projectId: null, contactId: a.contactId,
        billingAddressId: null, postalAddress: '',
        positions: agreementReceiptPositions(a, period, (id) => st.collections.articles.find((x) => x.id === id)?.vatPercent ?? null, uuid),
        receiptDate: todayIso(), dueDate: agreementDueDate(period.from, todayIso(), a.paymentDays), validUntil: null, servicePeriod: '',
        serviceFrom: period.from, serviceTo: period.to, currency,
        bankAccountId: st.collections.bankAccounts.find((b) => b.isDefault && b.active && !b.deletedAt && b.currency === currency)?.id ?? null,
        qrStandard: 'auto', paidOn: null, paymentStatus: 'not_recorded', paymentMethod: '', paymentReason: '', paymentTerms: '', status: 'draft',
        partialPayments: [], fileIds: [], notes: [], responsibleUserId: a.responsibleUserId ?? user().id,
      },
    });
    db.transaction(() => {
      (st.agreementInvoices ??= []).push({ agreementId: a.id, from: period.from, to: period.to, receiptId: saved.id });
      audit('agreement', a.id, 'update', `Rechnung ${saved.number} für ${period.from}–${period.to}`);
    });
    return saved;
  }
  const agreements: CmxApi['agreements'] = {
    ...agreementsBase,
    async invoiceNow(id) {
      await gate('receipts.write', 'write');
      const a = db.state.collections.agreements.find((x) => x.id === id && !x.deletedAt);
      if (!a) throw new ApiError('not_found', 'Vertrag nicht gefunden.');
      if (a.archived) throw new ApiError('validation', 'Archivierte Verträge werden nicht verrechnet.');
      if (!a.contactId) throw new ApiError('validation', 'Dem Vertrag fehlt der Kunde.');
      if (!a.nextInvoiceDate || (a.endDate && a.nextInvoiceDate > a.endDate)) throw new ApiError('validation', 'Der Vertrag ist bis zum Ende verrechnet.');
      const saved = await invoiceAgreementPeriod(a, periodOf(a, a.nextInvoiceDate));
      const n = nextPeriodStart(a.interval, a.nextInvoiceDate);
      db.transaction(() => Object.assign(a, { nextInvoiceDate: a.endDate && n > a.endDate ? null : n, version: a.version + 1, updatedAt: now() }));
      return saved;
    },
    async invoices(id) {
      await gate('receipts.read', 'read');
      const st = db.state;
      if (!st.collections.agreements.some((x) => x.id === id && !x.deletedAt)) throw new ApiError('not_found', 'Vertrag nicht gefunden.');
      return (st.agreementInvoices ?? [])
        .filter((x) => x.agreementId === id)
        .map((x) => { const r = st.collections.receipts.find((y) => y.id === x.receiptId); return { receiptId: x.receiptId, number: r?.number ?? '', from: x.from, to: x.to, status: r?.status ?? 'draft' }; })
        .sort((a, b) => b.from.localeCompare(a.from));
    },
  };

  // Netzscans (28.12.2026, Regel 150): Versand und Verlauf wie das Backend; Scan und Bericht gibt es nur mit dem echten Server
  const articleLabel = (st: DbState, n: Pick<Netscan, 'articleId' | 'variantId'>) => {
    const a = st.collections.articles.find((x) => x.id === n.articleId);
    const v = a?.variants.find((x) => x.id === n.variantId);
    return a ? [(v?.number ?? a.number).trim(), articleVariantTitle(a, v)].filter(Boolean).join(' · ') : '';
  };
  const netscansBase = resource<MockNetscan, NetscanInput>({
    entity: 'netscan',
    coll: 'netscans',
    module: 'files',
    title: (n, st) => `NetScan ${contactName(st, n.contactId)}`.trim(),
    href: (n) => `#/netscan/${n.id}?module=system`,
    searchKeys: ['customer', 'article'],
    text: (n, k, st) =>
      k === 'customer' ? norm(contactName(st, n.contactId)) : k === 'state' ? norm(`${NETSCAN_STATE_TEXT[n.state]} ${n.state}`) : k === 'article' ? norm(articleLabel(st, n)) : norm((n as unknown as AnyRecord)[k]),
    access: () => (user().role === 'admin' ? 'manage' : null),
    decorate: ({ linkToken: _t, log: _l, ...n }, st) => ({ ...n, customer: contactName(st, n.contactId), article: articleLabel(st, n) }) as MockNetscan,
    validate: (n, existing) => {
      if (user().role !== 'admin') throw new ApiError('forbidden', 'Nur für die Administration.');
      if (!n.contactId) return [{ field: 'contactId', message: 'Bitte einen Kontakt wählen.' }];
      if (existing && existing.contactId !== n.contactId && existing.state !== 'new') return [{ field: 'contactId', message: 'Der Link ist schon verschickt. Für einen anderen Kunden bitte einen neuen Netzscan anlegen.' }];
      return n.autoInvoice && !n.articleId ? [{ field: 'autoInvoice', message: 'Ohne Artikel entsteht keine Rechnung.' }] : [];
    },
    prepare: (_n, existing) => (existing ? { state: existing.state, finishedAt: existing.finishedAt } : { state: 'new', finishedAt: null, linkToken: uuid(), log: [] }),
  });
  const netscanOf = (id: Id) => {
    const n = db.state.collections.netscans.find((x) => x.id === id && !x.deletedAt);
    if (!n || user().role !== 'admin') throw new ApiError('not_found', 'Netzscan nicht gefunden.');
    return n;
  };
  const netscanUrl = (n: MockNetscan) => `${window.location.origin}/netscan/${n.linkToken}`;
  const netscanState = (n: MockNetscan): NetscanStatus => structuredClone({ state: n.state, finishedAt: n.finishedAt, url: netscanUrl(n), consent: { id: null, scope: null, required: true, signer: '', signedAt: null, file: null }, open: true, log: n.log, report: null, receipt: null, ticket: null });
  const netscanTargetsOf = (id: Id): NetscanTargets => {
    const c = db.state.collections.contacts.find((x) => x.id === id && !x.deletedAt);
    const all = c ? [...(c.channels ?? []).map((x) => ({ ...x, name: '' })), ...c.persons.flatMap((p) => p.channels.map((x) => ({ ...x, name: `${p.firstName} ${p.lastName}`.trim() })))] : [];
    const team = c ? db.state.collections.contacts.filter((x) => x.organizationId === id && !x.deletedAt && !x.archived).flatMap((x) => [...(x.channels ?? []), ...x.persons.flatMap((p) => p.channels)].map((y) => ({ ...y, name: x.displayName }))) : [];
    const unique = (list: NetscanTarget[]) => list.filter((x, i) => x.value && list.findIndex((y) => y.value === x.value) === i);
    return {
      invoice: all.some((x) => x.type === 'email' && !!x.value.trim()),
      emails: unique([...all, ...team].filter((x) => x.type === 'email').map((x) => ({ value: x.value.trim(), name: x.name }))),
      mobiles: unique([...all, ...team].filter((x) => x.type !== 'email').flatMap((x) => { const n = smsNumber(x.value); return n && (x.type === 'mobile' || /^\+417[5-9]/.test(n)) ? [{ value: n, name: x.name }] : []; })),
    };
  };
  const netscans: CmxApi['netscans'] = {
    ...(netscansBase as unknown as ResourceService<Netscan, NetscanInput>),
    async status(id) {
      await gate('files.read', 'read');
      return netscanState(netscanOf(id));
    },
    async targets(contactId) {
      await gate('files.write', 'read');
      return structuredClone(netscanTargetsOf(contactId));
    },
    async send(id, via, to = '') {
      await gate('files.write', 'write');
      const n = netscanOf(id);
      const t = netscanTargetsOf(n.contactId!);
      if (via !== 'copy' && !(via === 'email' ? t.emails : t.mobiles).some((x) => x.value === to)) throw new ApiError('validation', 'Diese Adresse steht nicht beim Kontakt.');
      const text = via === 'copy' ? 'Link kopiert' : `Link per ${via === 'email' ? 'E-Mail' : 'SMS'} an ${to} verschickt`;
      db.transaction(() => {
        n.log.unshift({ id: uuid(), at: now(), text, link: netscanUrl(n) });
        n.state = 'running';
        audit('netscan', id, 'update', text);
      });
      return netscanState(n);
    },
    async newLink(id) {
      await gate('files.write', 'write');
      const n = netscanOf(id);
      db.transaction(() => {
        Object.assign(n, { linkToken: uuid(), state: 'new' });
        n.log.unshift({ id: uuid(), at: now(), text: 'Neuer Link erzeugt, der bisherige gilt nicht mehr', link: netscanUrl(n) });
      });
      return netscanState(n);
    },
    async upload() {
      await gate('files.write', 'write');
      throw new ApiError('unavailable', 'Die Netzwerkdokumentation entsteht nur mit dem echten Server.');
    },
    async createReceipt() {
      await gate('receipts.write', 'write');
      throw new ApiError('validation', 'Es gibt noch kein Ergebnis.');
    },
  };

  // WebScan (Regeln 123 und 169): Datensatz wie das Backend; Adressen prüfen, Unterschrift und Scan gibt es nur mit dem echten Server
  const webscansBase = resource<Webscan, WebscanInput>({
    entity: 'webscan',
    coll: 'webscans',
    module: 'files',
    title: (n, st) => `WebScan ${contactName(st, n.contactId)}`.trim(),
    href: (n) => `#/webscan/${n.id}?module=system`,
    searchKeys: ['customer', 'targets', 'article'],
    text: (n, k, st) =>
      k === 'customer' ? norm(contactName(st, n.contactId)) : k === 'state' ? norm(`${WEBSCAN_STATE_TEXT[n.state]} ${n.state}`) : k === 'article' ? norm(articleLabel(st, n)) : k === 'targets' ? norm(`${n.targets} ${n.domains}`) : norm((n as unknown as AnyRecord)[k]),
    access: () => (user().role === 'admin' ? 'manage' : null),
    decorate: (n, st) => ({ ...n, customer: contactName(st, n.contactId), article: articleLabel(st, n) }),
    validate: (n) => {
      if (user().role !== 'admin') throw new ApiError('forbidden', 'Nur für die Administration.');
      const e = [];
      if (!n.contactId) e.push({ field: 'contactId', message: 'Bitte einen Kontakt wählen.' });
      if (!n.targets.trim() && !n.domains.trim()) e.push({ field: 'targets', message: 'Bitte eine IP-Adresse oder eine Domain angeben.' });
      return e;
    },
    prepare: (n) => ({ targets: webscanEntries(n.targets).join(', '), domains: webscanEntries(n.domains).join(', '), state: 'new' as const, finishedAt: null }),
  });
  const webscanOnlyReal = async (): Promise<never> => {
    await gate('servers.write', 'write');
    throw new ApiError('unavailable', 'WebScan läuft nur mit dem echten Server.');
  };
  const webscans: CmxApi['webscans'] = {
    ...(webscansBase as unknown as ResourceService<Webscan, WebscanInput>),
    async status(id) {
      await gate('servers.read', 'read');
      const n = db.state.collections.webscans.find((x) => x.id === id && !x.deletedAt);
      if (!n || user().role !== 'admin') throw new ApiError('not_found', 'WebScan nicht gefunden.');
      return { state: n.state, step: '', error: '', scanner: '', checked: null, consentNeeded: true, consent: null, report: null, data: null, receipt: null, ports: 0, findings: 0, urgent: 0, blocked: false, log: [] };
    },
    async setup() {
      await gate('servers.read', 'read');
      if (user().role !== 'admin') throw new ApiError('forbidden', 'Nur für die Administration.');
      return { scanner: null, publicKey: '' };
    },
    check: webscanOnlyReal,
    sendConsent: webscanOnlyReal,
    start: webscanOnlyReal,
    send: webscanOnlyReal,
    createReceipt: webscanOnlyReal,
    addScanner: webscanOnlyReal,
  };

  // MailScan (Regeln 125 und 169): Datensatz wie das Backend; Postfach und KI sind simuliert
  const mailscan = mockSpam({ db, gate, user, audit, mailbox: () => mailboxOf(user().id) });
  const mailscanState = (n: Mailscan): MailscanState => (!n.active ? 'paused' : (db.state.spam?.mode ?? 'off') === 'off' ? 'off' : 'active');
  const mailscansBase = resource<MockMailscan, MailscanInput>({
    entity: 'mailscan',
    coll: 'mailscans',
    module: 'files',
    title: (n) => `MailScan ${n.username}`.trim(),
    href: (n) => `#/mailscan/${n.id}?module=system`,
    searchKeys: ['username', 'customer'],
    text: (n, k, st) => (k === 'customer' ? norm(contactName(st, n.contactId)) : k === 'state' ? norm(MAILSCAN_STATE_TEXT[mailscanState(n)]) : norm((n as unknown as AnyRecord)[k])),
    access: () => (user().role === 'admin' ? 'manage' : null),
    decorate: (n, st) => ({ ...n, own: false, external: n.imapHost !== MOCK_MAIL.imapHost, customer: contactName(st, n.contactId), state: mailscanState(n), checkedAt: mailscan.checkedAt(n.active), ...mailscan.numbers(mailscan.itemsOf(n.id, n.active)) }),
    validate: (n, existing, st) => {
      if (user().role !== 'admin') throw new ApiError('forbidden', 'Nur für die Administration.');
      const e = mailscanIssues(n);
      if (!n.password && !(existing && mailscanSameLogin(existing, n))) e.push({ field: 'password', message: existing ? 'Anderer Server oder Benutzer: Kennwort neu eingeben.' : 'Bitte das Kennwort eingeben.' });
      if (!e.length && st.collections.mailscans.some((b) => b.id !== existing?.id && !b.deletedAt && b.imapHost.toLowerCase() === n.imapHost.toLowerCase() && b.username.toLowerCase() === n.username.toLowerCase() && b.folder === n.folder)) e.push({ field: 'username', message: 'Dieses Postfach gibt es schon.' });
      if (!e.length && n.active && db.controls.servicesDown) throw new ApiError('validation', 'Verbindung fehlgeschlagen: Server nicht erreichbar (simuliert).');
      return e;
    },
    // das Kennwort wird nie abgelegt
    prepare: () => ({ password: undefined }) as Partial<MockMailscan>,
  });
  const mailscans: CmxApi['mailscans'] = {
    ...(mailscansBase as unknown as ResourceService<Mailscan, MailscanInput>),
    async status(id) {
      const n = await mailscansBase.get(id);
      return structuredClone({ state: n.state, error: '', checkedAt: n.checkedAt, checkedWeek: n.checkedWeek, spamWeek: n.spamWeek, phishingWeek: n.phishingWeek, items: mailscan.itemsOf(id, n.active), allowed: mailscan.allowed(id) });
    },
  };

  // SiteScan (Regel 160): fester Musterscan, damit sich die Seite ohne Server bedienen lässt; das PDF entsteht nur mit dem echten Server
  const sampleSitescan = (address: string): SitescanResult => ({
    url: `https://${address}/`,
    measures: {
      phone: { scores: { performance: 58, accessibility: 91, bestPractices: 96, seo: 83 }, metrics: { fcp: 2400, lcp: 4600, tbt: 560, cls: 0.14, si: 4900 } },
      desktop: { scores: { performance: 91, accessibility: 93, bestPractices: 96, seo: 83 }, metrics: { fcp: 820, lcp: 1700, tbt: 60, cls: 0.05, si: 1500 } },
    },
    trackers: ['Google Analytics'],
    findings: [
      { area: 'seo', ok: true, title: SITESCAN_SEO.index, detail: 'Suchmaschinen dürfen die Seite aufnehmen.' },
      { area: 'seo', ok: false, title: SITESCAN_SEO.description, detail: 'Es fehlt eine Beschreibung für die Google-Suche.' },
      { area: 'hint', ok: false, title: 'Bildelemente haben keine Breite und Höhe', detail: '' },
    ],
    points: SITESCAN_POINTS.map(({ key }) => ({ key, suggested: key === 'offer' ? null : key === 'what' || key === 'who' || key === 'order', quote: key === 'what' ? 'Frisches Brot aus Musterdorf' : key === 'order' ? 'Formular auf /kontakt' : '', answer: null })),
    improvements: [],
    ai: true,
  });
  const sitescansBase = resource<MockSitescan, SitescanInput>({
    entity: 'sitescan',
    coll: 'sitescans',
    module: 'files',
    title: (n) => `SiteScan ${n.address}`.trim(),
    href: (n) => `#/sitescan/${n.id}?module=system`,
    searchKeys: ['address', 'customer', 'article'],
    text: (n, k, st) => (k === 'article' ? norm(articleLabel(st, n)) : k === 'customer' ? norm(contactName(st, n.contactId)) : k === 'state' ? norm(`${SITESCAN_STATE_TEXT[n.state]} ${n.state}`) : norm((n as unknown as AnyRecord)[k])),
    access: () => (user().role === 'admin' ? 'manage' : null),
    decorate: ({ now: _n, ...n }, st) => ({ ...n, customer: contactName(st, n.contactId), article: articleLabel(st, n) }) as MockSitescan,
    validate: (n, existing) => {
      if (user().role !== 'admin') throw new ApiError('forbidden', 'Nur für die Administration.');
      const fixed = !!existing && existing.state !== 'new' && existing.state !== 'failed';
      const e = [];
      if (!n.contactId) e.push({ field: 'contactId', message: 'Bitte einen Kontakt wählen.' });
      else if (fixed && existing.contactId !== n.contactId) e.push({ field: 'contactId', message: 'Die Website ist schon gescannt. Für einen anderen Kunden bitte einen neuen SiteScan anlegen.' });
      if (!sitescanAddress(n.address)) e.push({ field: 'address', message: 'Bitte eine Webadresse angeben, z. B. muster.ch.' });
      else if (fixed && existing.address !== n.address) e.push({ field: 'address', message: 'Diese Website ist schon gescannt. Für eine andere bitte einen neuen SiteScan anlegen.' });
      return e;
    },
    prepare: (n, existing) => ({ address: sitescanAddress(n.address)!, ...(existing ? { state: existing.state, score: existing.score, scannedAt: existing.scannedAt } : { state: 'new', score: null, scannedAt: null, now: { result: null, log: [] } }) }),
  });
  const sitescanOf = (id: Id) => {
    const n = db.state.collections.sitescans.find((x) => x.id === id && !x.deletedAt);
    if (!n || user().role !== 'admin') throw new ApiError('not_found', 'SiteScan nicht gefunden.');
    return n;
  };
  const sitescanState = (n: MockSitescan): SitescanStatus => structuredClone({ state: n.state, step: '', error: '', previous: null, report: null, receipt: null, ...n.now });
  const sitescanLog = (n: MockSitescan, text: string) => {
    n.now.log.unshift({ id: uuid(), at: now(), text });
    audit('sitescan', n.id, 'update', text);
  };
  const sitescans: CmxApi['sitescans'] = {
    ...(sitescansBase as unknown as ResourceService<Sitescan, SitescanInput>),
    async status(id) {
      await gate('files.read', 'read');
      return sitescanState(sitescanOf(id));
    },
    async start(id) {
      await gate('files.write', 'write');
      const n = sitescanOf(id);
      if (n.state === 'done') throw new ApiError('conflict', 'Dieser SiteScan ist abgeschlossen. Für einen weiteren Scan bitte duplizieren.');
      db.transaction(() => {
        n.state = 'review';
        n.scannedAt = now();
        n.now.result = sampleSitescan(n.address);
        sitescanLog(n, 'Website gemessen, Punkte bereit zum Bestätigen');
      });
      return sitescanState(n);
    },
    async confirm(id, x) {
      await gate('files.write', 'write');
      const n = sitescanOf(id);
      if (!n.now.result) throw new ApiError('conflict', 'Bitte zuerst die Website scannen.');
      db.transaction(() => {
        n.state = 'done';
        n.score = sitescanScore(x.answers);
        Object.assign(n.now.result!, { improvements: x.improvements, points: n.now.result!.points.map((p) => ({ ...p, answer: x.answers[p.key] })) });
        sitescanLog(n, `Punkte bestätigt, Bericht erstellt: ${n.score} von ${SITESCAN_POINTS.length} Punkten`);
      });
      return sitescanState(n);
    },
    async send() {
      await gate('files.write', 'write');
      throw new ApiError('unavailable', 'Der Bericht entsteht nur mit dem echten Server.');
    },
    async createReceipt() {
      await gate('receipts.write', 'write');
      throw new ApiError('unavailable', 'Der Bericht entsteht nur mit dem echten Server.');
    },
  };

  const devices = resource<InventoryDevice, InventoryDeviceInput>({
    entity: 'device',
    coll: 'devices',
    module: 'inventory',
    title: (d) => `${d.setNumber} ${d.name}`,
    href: (d) => `#/inventory-sets/${d.id}?module=inventory`,
    searchKeys: ['setNumber', 'name'],
    text: (d, k, st) => {
      if (k !== 'state') return norm((d as unknown as AnyRecord)[k]);
      const states = [...new Set(st.collections.inventory.filter((i) => i.deviceId === d.id && !i.deletedAt && !i.archived).map((i) => i.partStatus))];
      const s = !states.length ? 'empty' : states.length === 1 ? states[0]! : 'mixed';
      return norm(`${SET_STATE_TEXT[s]} ${s}`);
    },
    validate: (d, existing, st) => {
      const e: FieldError[] = d.name.trim() ? [] : [{ field: 'name', message: 'Name ist erforderlich.' }];
      const taken = st.collections.inventory.filter((i) => d.componentIds.includes(i.id) && i.deviceId && i.deviceId !== existing?.id);
      if (taken.length) e.push({ field: 'componentIds', message: `${taken.map((t) => t.inventoryNumber).join(', ')} gehört bereits zu einem anderen Gerät.` });
      return e;
    },
    // Komponentenzuordnung synchron halten (Teil der Transaktion); neue Sets erhalten eine Nummer
    prepare: (d, existing, st) => {
      const devId = existing?.id;
      for (const i of st.collections.inventory) {
        if (devId && i.deviceId === devId && !d.componentIds.includes(i.id)) i.deviceId = null;
      }
      if (existing) return {};
      st.counters.sets = (st.counters.sets ?? st.collections.devices.length) + 1;
      return { setNumber: formatSetNumber(st.counters.sets, zoneParts(now()).year) } as Partial<InventoryDevice>;
    },
    after: (dev, st) => {
      for (const i of st.collections.inventory) if (dev.componentIds.includes(i.id)) i.deviceId = dev.id;
    },
  });
  const handovers = resource<InventoryHandover, InventoryHandoverInput>({
    entity: 'handover',
    coll: 'handovers',
    module: 'inventory',
    title: (h) => `${HANDOVER_KIND_TEXT[h.kind]} ${h.actualDate ?? h.plannedDate ?? ''}`,
    href: () => `#/inventory-handovers?module=inventory`,
    searchKeys: ['accessories', 'note'],
    text: (h, k, st) => {
      const person = (id: Id | null) => users.find((u) => u.id === id)?.displayName ?? '';
      if (k === 'contact') return norm([h.contactId ? contactName(st, h.contactId) : '', person(h.userId)].filter(Boolean).join(' · '));
      if (k === 'performer') return norm(person(h.performedByUserId));
      if (k === 'kind') return norm(`${HANDOVER_KIND_TEXT[h.kind]} ${h.kind}`);
      return norm((h as unknown as AnyRecord)[k]);
    },
    validate: (h) => {
      const e: FieldError[] = h.itemIds.length || h.deviceId ? [] : [{ field: 'itemIds', message: 'Mindestens ein Gerät oder ein Set auswählen.' }];
      if (h.kind === 'sale' && !h.contactId) e.push({ field: 'contactId', message: 'Für einen Verkauf einen Kunden wählen.' });
      return e;
    },
    // wie Server (O6, erweitert 17.12.2026): erst mit tatsächlichem Termin ändert sich der Gerätestatus
    prepare: (h, _e, st) => {
      if (h.userId === undefined) (h as { userId: string | null }).userId = null;
      if (!h.actualDate) return {};
      for (const i of st.collections.inventory) {
        if (!h.itemIds.includes(i.id)) continue;
        if (INVENTORY_STICKY_STATUSES.includes(i.partStatus)) continue;
        i.partStatus = h.kind === 'issue' ? 'lent' : h.kind === 'sale' ? 'sold' : 'stock';
        i.contactId = h.kind === 'return' ? null : h.contactId;
        i.assignedToUserId = h.kind === 'issue' ? h.userId : null;
        i.version++;
      }
      return {};
    },
  });

  /** «contact:<id>» → Titel des Datensatzes */
  const linkTitleOf = (st: DbState, link: string): string => {
    const [entity, id] = link.split(':');
    const coll = ({ article: 'articles', contact: 'contacts', inventory: 'inventory', knowledge: 'knowledge', project: 'projects', receipt: 'receipts', server: 'servers', ticket: 'tickets' } as Record<string, keyof Collections>)[entity!];
    const r = coll && (st.collections[coll] as unknown as { id: Id; displayName?: string; number?: string; title?: string; name?: string; subject?: string }[]).find((x) => x.id === id);
    return r ? (r.displayName ?? r.number ?? r.title ?? r.name ?? r.subject ?? '') : '';
  };
  const files = resource<FileRecord, Omit<FileRecord, keyof RecordMeta>>({
    entity: 'file',
    anyOfFilters: ['kind'],
    coll: 'files',
    module: 'files',
    title: (f) => f.name,
    href: (f) => `#/files?module=business&id=${f.id}`,
    searchKeys: ['name', 'correspondent', 'description', 'content'],
    // wie Backend decorate: Verknüpfungen aus den Dateilisten der Datensätze, „Zugeordnet“ = Titel des ersten
    decorate: (f, st) => {
      if (f.links.length) return f;
      const c = st.collections as unknown as Record<string, { id: Id; fileIds?: Id[]; displayName?: string; title?: string; name?: string; number?: string; subject?: string }[] | undefined>;
      const src: [string, string][] = [['article', 'articles'], ['contact', 'contacts'], ['inventory', 'inventory'], ['knowledge', 'knowledge'], ['project', 'projects'], ['receipt', 'receipts'], ['server', 'servers'], ['ticket', 'tickets']];
      const hits = src.flatMap(([entity, coll]) => (c[coll] ?? []).filter((r) => r.fileIds?.includes(f.id)).map((r) => ({ entity, r })));
      if (!hits.length) return f;
      const first = hits[0]!.r;
      return { ...f, links: hits.map((h) => `${h.entity}:${h.r.id}`), linkTitle: first.displayName ?? first.number ?? first.title ?? first.name ?? first.subject ?? '' };
    },
    text: (f, k, st) =>
      k === 'content' ? norm(st.fileTexts?.[f.id]?.revision === f.revision ? st.fileTexts[f.id]!.content : '') : k === 'documentType' ? norm(f.documentTypeId ? lookupLabel(st, f.documentTypeId) : '') : k === 'type' ? norm(f.name.split('.').pop()) : k === 'size' ? String(f.sizeBytes) : k === 'tags' ? norm(f.tagIds.map((id) => lookupLabel(st, id)).join(' ')) : k === 'folder' ? (f.folderId ?? 'root') : k === 'kind' ? (f.mimeType.startsWith('image/') ? 'bild' : f.mimeType.startsWith('video/') ? 'video' : 'dokument') : k === 'linked' ? norm(f.links.length ? `ja ${f.links.map((l) => linkTitleOf(st, l)).join(' ')}` : 'nein') : k === 'modifiedAt' || k === 'uploadedAt' ? f[k] : norm((f as unknown as AnyRecord)[k]),
  });

  const servers = resource<Server, ServerInput>({
    entity: 'server',
    coll: 'servers',
    module: 'servers',
    title: (s) => s.name,
    href: (s) => `#/servers/${s.id}?module=server`,
    searchKeys: ['name', 'hostname', 'ipAddress'],
    // wie Backend (Migration 0066): Provider/Tags optional, Tags ohne Leere
    prepare: (s) => ({ provider: s.provider ?? '', tags: (s.tags ?? []).map((x) => x.trim()).filter(Boolean), external: !!s.external, ...(s.external ? { status: 'unknown' as const, ramUsagePercent: null, diskUsagePercent: null } : {}) }),
    decorate: (s) => ({ ...s, provider: s.provider ?? '', tags: s.tags ?? [], external: !!s.external }),
    text: (s, k, st) => (k === 'external' ? norm(s.external ? 'Extern' : 'Verwaltet') : k === 'tags' ? norm((s.tags ?? []).join(', ')) : k === 'customer' ? norm(contactName(st, s.contactId)) : k === 'status' ? norm(HEALTH_TEXT[s.status]) : k === 'ram' ? String(s.ramUsagePercent ?? '') : k === 'disk' ? String(s.diskUsagePercent ?? '') : norm((s as unknown as AnyRecord)[k])),
    validate: (s) => {
      const e: FieldError[] = s.name.trim() ? [] : [{ field: 'name', message: 'Name ist erforderlich.' }];
      if (!Number.isInteger(s.sshPort) || s.sshPort < 1 || s.sshPort > 65535) e.push({ field: 'sshPort', message: 'Port 1–65535.' });
      if (s.sshUser && !SSH_USER_RE.test(s.sshUser)) e.push({ field: 'sshUser', message: 'Ungültiger SSH-Benutzer.' });
      return e;
    },
  });
  /** Beispielzahlen der Besucherstatistik (Regel 153): die Summe des Zeitraums, auf Tage bzw. Stunden verteilt */
  const visitorSample = (period: WebsiteStatsPeriod, share = 1) => {
    const f = { today: 0.04, '7d': 0.25, '14d': 0.5, '30d': 1, '3m': 2.8 }[period] * share;
    const [visitors, pageviews] = [Math.round(1284 * f), Math.round(3967 * f)];
    const days = { today: 1, '7d': 7, '14d': 14, '30d': 30, '3m': 91 }[period];
    const at = period === 'today' ? Array.from({ length: 24 }, (_, h) => String(h)) : Array.from({ length: days }, (_, k) => addDays(todayIso(), k - days + 1));
    const weight = at.map((_, k) => (period === 'today' ? (k < 7 ? 0 : 8 - Math.abs(14 - k) / 2) : 5 + ((k * 7) % 5) - (k % 7 > 4 ? 3 : 0)));
    const all = weight.reduce((n, x) => n + x, 0);
    let done = 0;
    // laufend gerundet, damit die Summe stimmt
    const series = at.map((x, k) => {
      const before = done;
      done += weight[k]!;
      const part = (n: number) => Math.round((n * done) / all) - Math.round((n * before) / all);
      return { at: x, visitors: part(visitors), pageviews: part(pageviews) };
    });
    return { visitors, pageviews, series };
  };
  /** wie Backend (Regel 149): auf dem zugeordneten Server angelegt und dort nicht wieder entfernt */
  const isHosted = (i: { id: Id; serverId: Id | null }, st: DbState) => {
    if (!i.serverId || !st.collections.servers.some((s) => s.id === i.serverId && !s.deletedAt)) return false;
    const last = (st.hosting?.runs ?? []).filter((r) => r.instanceId === i.id && r.serverId === i.serverId && (r.kind === 'create' || (r.kind === 'remove' && r.state === 'ok'))).at(-1);
    return last?.kind === 'create';
  };
  const instances = resource<Instance, InstanceInput>({
    entity: 'instance',
    coll: 'instances',
    module: 'instances',
    title: (s) => s.name,
    href: (s) => `#/instances/${s.id}?module=server`,
    searchKeys: ['name', 'domain'],
    prepare: (s) => ({ url: s.url ?? '', tags: (s.tags ?? []).map((x) => x.trim()).filter(Boolean) }),
    decorate: (s, st) => ({ ...s, url: s.url ?? '', tags: s.tags ?? [], hosted: isHosted(s, st) || undefined }),
    text: (s, k, st) =>
      k === 'tags' ? norm((s.tags ?? []).join(', ')) : k === 'server' ? norm(st.collections.servers.find((x) => x.id === s.serverId)?.name) : k === 'customer' ? norm(contactName(st, s.contactId)) : k === 'status' ? norm(HEALTH_TEXT[s.status]) : norm((s as unknown as AnyRecord)[k]),
    validate: (s, existing, st) => {
      const e: FieldError[] = s.name.trim() ? [] : [{ field: 'name', message: 'Name ist erforderlich.' }];
      if (existing && s.serverId !== existing.serverId && isHosted(existing, st)) e.push({ field: 'serverId', message: INSTANCE_HOSTED_TEXT });
      if (s.installPath && (!s.installPath.startsWith('/') || s.installPath.length > 2048 || /[\u0000-\u001f\u007f]|(^|\/)\.\.(\/|$)/.test(s.installPath))) e.push({ field: 'installPath', message: 'Absoluter Pfad, z. B. /srv/www/kunde.' });
      if (s.url && (s.url.length > 2048 || !/^https?:\/\/[^\s/$.?#][^\s]*$/i.test(s.url))) e.push({ field: 'url', message: 'Adresse mit http:// oder https://.' });
      return e;
    },
  });

  /** Konfigurierter Status: Bezeichnung für Listen/Filter, Zusammenführung wie Backend (contracts/labels.ts). */
  const statusLabel = (st: DbState, id: Id | null | undefined, fallback: string) => (id ? st.lookups.find((l) => l.id === id)?.label : undefined) ?? fallback;
  const statusPrepare = <S extends string>(type: StatusLookupType) => (input: { status: S; statusId?: Id | null }, existing: { status: S; statusId?: Id | null } | null, st: DbState) => {
    // wie Backend (Nachschlagetyp-Prüfung): Status muss zur Tabelle gehören
    if (input.statusId && st.lookups.find((l) => l.id === input.statusId)?.type !== type) throw new ApiError('validation', 'Bitte Eingaben prüfen.', [{ field: 'statusId', message: 'Ungültiger Auswahlwert.' }]);
    return resolveStatus(st.lookups, type, input, existing);
  };
  /* E-Mail-Eingänge (Mock) */
  const tm = () => (db.state.ticketMail ??= { inboxes: [], inbound: [], contacts: [], messages: [] });
  const geoDirectoryOf = (): AddressDirectory => ({
    ...(db.state.geoDirectory ?? { state: 'ready', rows: MOCK_ADDRESSES.length, importedAt: '2026-11-01T03:00:00.000Z', sourceModified: '2026-11-01T02:00:00.000Z', startedAt: null, progress: 0, error: null, failedAt: null }),
    country: 'CH',
  });
  const mapsOf = (): MapSettings => ({ ...DEFAULT_MAP_SETTINGS, ...db.state.maps, countries: [...(db.state.maps?.countries ?? [])] });
  /** Weitere Länder (Frontend Edition): kein Download, gelten sofort als geladen (ohne simulierte Adressen) */
  const countryDirectoryOf = (country: string): AddressDirectory =>
    db.state.geoCountries?.[country] ?? { country, state: 'empty', rows: 0, importedAt: null, sourceModified: null, startedAt: null, progress: 0, error: null, failedAt: null };
  const weatherOf = (): WeatherSettings => db.state.weather ?? { enabled: true, place: DEFAULT_WEATHER_PLACE };
  const mailboxOf = (uid: Id): MailboxSettings => {
    const m = db.state.mailbox?.[uid] ?? { imapHost: '', imapPort: 993, imapTls: 'imaps' as const, username: '', folder: 'INBOX', webmailUrl: '', passwordConfigured: false, version: 0 };
    return { ...structuredClone(m), configured: !!(m.imapHost && m.username && m.passwordConfigured) };
  };
  /* E-Mail-Versand (Mock) */
  const mailSettingsOf = (uid: Id): MailSettings => {
    const m = db.state.mail?.[uid];
    if (!m) return { smtpHost: '', smtpPort: 587, smtpTls: 'starttls', fromAddress: '', fromName: '', smtpUser: '', passwordConfigured: false, timezone: db.state.settings.timeZone, version: 0, configured: false };
    return { ...m, configured: !!(m.smtpHost && m.fromAddress) };
  };
  /* E-Mail-Absender (Mock): gleiche Regeln wie das Backend, verschickt wird nichts */
  const sendersState = () => (db.state.senders ??= { accounts: [], choice: { standard: null, reports: null, alarms: null, shop: null, newsletter: null }, version: 1 });
  const senderOverview = (): SenderOverview => {
    const st = sendersState();
    const of = (id: Id | null) => st.accounts.find((a) => a.id === id)?.fromAddress ?? null;
    const mine = mailSettingsOf(user().id);
    const personal = mine.configured ? { name: user().displayName, address: mine.fromAddress } : null;
    const standard = st.choice.standard ? of(st.choice.standard) : (personal?.address ?? null);
    const shopUser = shopState().settings.senderUserId;
    const shopOwn = shopUser && mailSettingsOf(shopUser).configured ? mailSettingsOf(shopUser).fromAddress : null;
    const news = of(st.choice.newsletter);
    return structuredClone({
      accounts: [...st.accounts].sort((a, b) => a.label.localeCompare(b.label, 'de-CH')),
      personal,
      choice: st.choice,
      version: st.version,
      from: { standard, reports: of(st.choice.reports) ?? standard, alarms: of(st.choice.alarms) ?? standard, shop: of(st.choice.shop) ?? shopOwn ?? standard },
      newsletter: { state: news ? 'on' : 'off', from: news ?? '', existing: false },
    });
  };
  const senderInput = (id: Id | null, input: SenderAccountInput) => {
    const v = { ...input, label: input.label.trim() || input.fromAddress.trim(), smtpHost: input.smtpHost.trim().toLowerCase(), smtpUser: input.smtpUser.trim() };
    const issues = senderAccountIssues(v);
    if (issues.length) throw new ApiError('validation', issues[0]!.message, issues);
    const cur = id ? sendersState().accounts.find((a) => a.id === id) : undefined;
    if (id && !cur) throw new ApiError('not_found', 'Konto nicht gefunden.');
    const same = !!cur && cur.smtpHost === v.smtpHost && cur.smtpPort === v.smtpPort && cur.smtpUser === v.smtpUser;
    if (v.smtpUser && !v.password && !(same && cur.passwordConfigured)) throw new ApiError('validation', cur ? 'Bitte das Passwort für die geänderten Angaben eingeben.' : 'Passwort angeben.', [{ field: 'password', message: 'Erforderlich.' }]);
    return { v, cur };
  };
  const requireMail = () => {
    if (!mailSettingsOf(user().id).configured) throw new ApiError('validation', NO_MAILBOX);
  };
  const deliveryTarget = (receiptId: Id, version: number) => {
    const r = db.state.collections.receipts.find((x) => x.id === receiptId && !x.deletedAt);
    if (!r) throw new ApiError('not_found', 'Beleg nicht gefunden.');
    if (r.archived) throw new ApiError('validation', 'Archivierte Belege werden nicht versendet.');
    if (r.version !== version) throw new ApiError('conflict', 'Der Beleg wurde inzwischen geändert. Bitte speichern bzw. neu laden und das PDF erneut prüfen.');
  };
  /** Sofortversand mit Frist: nach Ablauf gilt er als übergeben (im Backend der Worker) */
  const settleDeliveries = () => {
    for (const d of db.state.deliveries ?? []) if (d.state === 'pending' && d.dueAt && d.dueAt <= now()) Object.assign(d, { state: 'accepted', acceptedAt: now(), attempts: 1, dueAt: undefined });
    db.persist();
  };
  const publicDelivery = ({ userId: _u, requestId: _r, fingerprint: _f, dueAt: _d, ...d }: NonNullable<DbState['deliveries']>[number]): ReceiptDelivery => ({ ...d });
  const publicRule = ({ userId: _u, ...r }: NonNullable<DbState['deliveryRules']>[number]): DeliveryRule => ({ ...r });
  /* PDF-Signatur (Mock): WebCrypto statt Node-Crypto, gleiche Zertifikats-/CMS-/PDF-Logik aus contracts */
  const webCrypto = (key: CryptoKey): SignCrypto => ({
    sha256: async (d) => new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', d as BufferSource)),
    sign: async (d) => new Uint8Array(await globalThis.crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, d as BufferSource)),
  });
  const signingStatus = (): SigningStatus => {
    const s = db.state.signing;
    if (!s) return { certificate: null, enabled: false };
    return { enabled: s.enabled, certificate: { subject: s.subject, serial: s.serial, notBefore: s.notBefore, notAfter: s.notAfter, fingerprint: s.fingerprint, pem: toPem(base64ToBytes(s.certB64)), createdAt: s.createdAt } };
  };
  /* Freigaben je Eintrag: gleiche Regel wie SQL record_level (contracts recordAccess) */
  const GRANT_MODULE: Record<GrantEntity, 'projects' | 'tasks' | 'tickets'> = { project: 'projects', task: 'tasks', ticket: 'tickets' };
  const grantTarget = (entity: GrantEntity, id: Id, mode: 'read' | 'comment') => {
    const rec = (db.state.collections[GRANT_MODULE[entity]] as unknown as { id: Id; deletedAt: string | null; responsibleUserId: Id | null; projectId?: Id | null }[]).find((x) => x.id === id && !x.deletedAt);
    const lvl = rec ? accessOf(db.state, entity, rec) : null;
    if (!rec || !lvl) throw new ApiError('not_found', 'Datensatz nicht gefunden.');
    if (mode === 'comment' && GRANT_RANK[lvl] < 2) throw new ApiError('forbidden', 'Für diesen Eintrag fehlt die Freigabe zum Kommentieren.');
    return rec;
  };
  const commentAccess = (entity: CommentEntity, id: Id, mode: 'read' | 'comment') => grantTarget(entity, id, mode);
  const groupsOf = (st: DbState, uid: Id) => Object.entries(st.groupMembers ?? {}).filter(([, ids]) => ids.includes(uid)).map(([g]) => g);
  const accessOf = (st: DbState, entity: GrantEntity, rec: { id: Id; responsibleUserId: Id | null; projectId?: Id | null }): GrantLevel | null => {
    const u = user();
    const proj = entity !== 'project' && rec.projectId ? st.collections.projects.find((p) => p.id === rec.projectId) : undefined;
    return recordAccess(u, rec, st.grants?.[`${entity}:${rec.id}`], proj ? { responsibleUserId: proj.responsibleUserId, grants: st.grants?.[`project:${proj.id}`] } : null, groupsOf(st, u.id));
  };
  /** Status-Tabellen: Grundbedeutung Pflicht und gültig; andere Tabellen: keine (wie Backend). */
  const statusCategory = (type: string, category: unknown): string | null => {
    if (isKindLookup(type)) {
      // Artikelkategorie: Art (Produkt/Dienstleistung) oder ohne Zuordnung für beide
      if (category === undefined || category === null || category === '') return null;
      if (typeof category !== 'string' || !(category in LOOKUP_KIND_TEXT[type])) throw new ApiError('validation', 'Bitte Produkt oder Dienstleistung wählen.');
      return category;
    }
    if (!isStatusLookup(type)) {
      if (category !== undefined && category !== null) throw new ApiError('validation', 'Eine Grundbedeutung gibt es nur bei Status-Tabellen.');
      return null;
    }
    if (typeof category !== 'string' || !(category in STATUS_CATEGORY_TEXT[type])) throw new ApiError('validation', 'Bitte eine gültige Grundbedeutung wählen.');
    return category;
  };
  const projects = resource<Project, ProjectInput>({
    access: (p, st) => accessOf(st, 'project', p),
    prepare: (p, existing, st) => ({
      ...statusPrepare<Project['status']>('project.status')(p, existing, st),
      // wie Backend (normalize): Originalfelder optional, Pocket-ID-Gruppen ohne Leerzeilen
      priority: p.priority || 'normal',
      estimateMinutes: p.estimateMinutes ?? 0,
      participantIds: p.participantIds ?? [],
      responsibleGroups: (p.responsibleGroups ?? []).map((g) => g.trim()).filter(Boolean),
      billingMode: p.billingMode ?? 'effort',
      fixedPrice: p.fixedPrice ?? null,
      fixedBilled: undefined,
    }),
    entity: 'project',
    coll: 'projects',
    module: 'projects',
    title: (p) => p.name,
    href: (p) => `#/projects/${p.id}?module=projects`,
    searchKeys: ['name', 'description'],
    text: (p, k, st) =>
      k === 'responsible' ? norm(users.find((u) => u.id === p.responsibleUserId)?.displayName) : k === 'customer' ? norm(contactName(st, p.contactId)) : k === 'status' ? norm(statusLabel(st, p.statusId, PROJECT_STATUS_TEXT[p.status])) : k === 'progress' ? String(p.progress).padStart(3, '0') : k === 'priority' ? norm(PRIORITY_TEXT[p.priority ?? 'normal']) : norm((p as unknown as AnyRecord)[k]),
    // ältere gespeicherte Testdaten ohne die Originalfelder (Priorität, Schätzung, Beteiligte, Pocket-ID-Gruppen)
    decorate: (p, st) => ({ ...p, priority: p.priority ?? 'normal', estimateMinutes: p.estimateMinutes ?? 0, participantIds: p.participantIds ?? [], responsibleGroups: p.responsibleGroups ?? [], billingMode: p.billingMode ?? 'effort', fixedPrice: p.fixedPrice ?? null, ...(p.billingMode === 'fixed' ? { fixedBilled: fixedBilled(st, p.id) } : {}) }),
    validate: (p) => {
      const e: FieldError[] = [];
      if (!p.name.trim()) e.push({ field: 'name', message: 'Name ist erforderlich.' });
      if (p.startDate && p.dueDate && p.dueDate < p.startDate) e.push({ field: 'dueDate', message: 'Fälligkeit liegt vor dem Start.' });
      if (p.estimateMinutes != null && (!Number.isInteger(p.estimateMinutes) || p.estimateMinutes < 0 || p.estimateMinutes > 10_000_000)) e.push({ field: 'estimateMinutes', message: 'Geschätzte Arbeitszeit 0–10 000 000 Minuten.' });
      e.push(...projectBillingIssues(p));
      return e;
    },
  });
  const tasks = resource<Task, TaskInput>({
    access: (t, st) => accessOf(st, 'task', t),
    entity: 'task',
    coll: 'tasks',
    module: 'tasks',
    title: (t) => t.title,
    href: (t) => `#/tasks/${t.id}?module=projects`,
    searchKeys: ['title'],
    text: (t, k, st) =>
      k === 'project'
        ? norm(st.collections.projects.find((p) => p.id === t.projectId)?.name)
        : k === 'responsible'
          ? norm(users.find((u) => u.id === t.responsibleUserId)?.displayName)
          : k === 'parent'
            ? norm(st.collections.tasks.find((p) => p.id === t.parentTaskId)?.title)
            : k === 'status'
              ? norm(statusLabel(st, t.statusId, TASK_STATUS_TEXT[t.status]))
              : k === 'priority'
                ? norm(PRIORITY_TEXT[t.priority]) // wie Backend: Filter über die Bezeichnung
                : norm((t as unknown as AnyRecord)[k]),
    // G26: erfasste Zeit = Summe der Zeiteinträge (nur lesend, gleiche Regel wie das Backend)
    prepare: (t, existing, st) => ({
      ...statusPrepare<Task['status']>('project.taskStatus')(t, existing, st),
      timeSpentMinutes: existing?.timeSpentMinutes ?? 0,
      // wie Backend (normalize, Migration 0066): Originalfelder optional
      estimateMinutes: t.estimateMinutes ?? 0,
      participantIds: t.participantIds ?? [],
      responsibleGroups: (t.responsibleGroups ?? []).map((g) => g.trim()).filter(Boolean),
    }),
    decorate: (t) => ({ ...t, estimateMinutes: t.estimateMinutes ?? 0, participantIds: t.participantIds ?? [], responsibleGroups: t.responsibleGroups ?? [] }),
    validate: (t, existing, st) => {
      const e: FieldError[] = t.title.trim() ? [] : [{ field: 'title', message: 'Titel ist erforderlich.' }];
      if (t.estimateMinutes != null && (!Number.isInteger(t.estimateMinutes) || t.estimateMinutes < 0 || t.estimateMinutes > 10_000_000)) e.push({ field: 'estimateMinutes', message: 'Geschätzte Arbeitszeit 0–10 000 000 Minuten.' });
      const id = existing?.id;
      const byId = new Map(st.collections.tasks.map((x) => [x.id, x]));
      if (t.parentTaskId && id) {
        if (t.parentTaskId === id) e.push({ field: 'parentTaskId', message: 'Eine Aufgabe kann nicht ihre eigene Unteraufgabe sein.' });
        else {
          for (let cur = byId.get(t.parentTaskId), n = 0; cur && n < 1000; cur = cur.parentTaskId ? byId.get(cur.parentTaskId) : undefined, n++)
            if (cur.id === id) {
              e.push({ field: 'parentTaskId', message: 'Diese Zuordnung würde einen Kreis bilden.' });
              break;
            }
        }
      }
      if (id && t.dependsOnIds.length) {
        if (t.dependsOnIds.includes(id)) e.push({ field: 'dependsOnIds', message: 'Eine Aufgabe kann nicht von sich selbst abhängen.' });
        else {
          const seen = new Set<string>();
          const stack = [...t.dependsOnIds];
          while (stack.length) {
            const cur = stack.pop()!;
            if (cur === id) {
              e.push({ field: 'dependsOnIds', message: 'Die Abhängigkeit würde einen Kreis bilden.' });
              break;
            }
            if (seen.has(cur)) continue;
            seen.add(cur);
            stack.push(...(byId.get(cur)?.dependsOnIds ?? []));
          }
        }
      }
      return e;
    },
  });
  const tickets = resource<Ticket, TicketInput>({
    access: (t, st) => accessOf(st, 'ticket', t),
    entity: 'ticket',
    coll: 'tickets',
    module: 'tickets',
    title: (t) => t.subject,
    href: (t) => `#/tickets/${t.id}?module=tickets`,
    searchKeys: ['number', 'subject', 'description'],
    text: (t, k, st) =>
      k === 'status'
        ? norm(statusLabel(st, t.statusId, TICKET_STATUS_TEXT[t.status]))
        : k === 'attachments'
          ? String(t.fileIds.length)
          : k === 'contact'
            ? norm(contactName(st, t.contactId))
            : k === 'responsible'
              ? norm(users.find((u) => u.id === t.responsibleUserId)?.displayName)
              : k === 'priority'
                ? norm(PRIORITY_TEXT[t.priority]) // wie Backend: Filter über die Bezeichnung
                : norm((t as unknown as AnyRecord)[k]),
    validate: (t) => (t.subject.trim() ? [] : [{ field: 'subject', message: 'Betreff ist erforderlich.' }]),
    // Altversion: Ticketnummer T-000001 wird beim Anlegen vergeben und bleibt fest; G26: Zeit nur aus Zeiteinträgen
    prepare: (t, existing, st) => ({
      ...statusPrepare<Ticket['status']>('project.ticketStatus')(t, existing, st),
      timeSpentMinutes: existing?.timeSpentMinutes ?? 0,
      dueDate: t.dueDate ?? null,
      number: existing ? (existing.number ?? null) : `T-${String(Math.max(0, ...st.collections.tickets.map((x) => Number(x.number?.slice(2) ?? 0))) + 1).padStart(6, '0')}`,
    }),
    decorate: (t, st) => ({ ...t, closedAt: t.status === 'closed' ? (ticketHistory(st, t).filter((h) => h.status === 'closed').at(-1)?.at ?? t.updatedAt) : null }),
    // Altversion: Statuswechsel festhalten (Durchlauf-/Wartezeit)
    after: (t, st, existing) => {
      // Verlauf aus dem Stand vor der Änderung anlegen, sonst ginge der erste Wechsel verloren
      const h = ticketHistory(st, existing ?? t);
      if (h[h.length - 1]?.status !== t.status) h.push({ status: t.status, at: now(), userId: user().id });
    },
  });
  /* G25 Termine (wie Backend: Datum und Uhrzeit lokal, ganztägig ohne Uhrzeit) */
  const appointments = resource<Appointment, AppointmentInput>({
    entity: 'appointment',
    coll: 'appointments',
    module: 'tasks',
    title: (a) => a.title,
    href: (a) => `#/appointments/${a.id}?module=projects`,
    searchKeys: ['title', 'location', 'description'],
    text: (a, k, st) =>
      k === 'contact'
        ? norm(contactName(st, a.contactId))
        : k === 'project'
          ? norm(st.collections.projects.find((p) => p.id === a.projectId)?.name)
          : k === 'userIds' || k === 'contactIds'
            ? a[k].join(' ')
            : k === 'start'
              ? `${a.startDate}T${a.allDay ? '00:00' : a.startTime}`
              : norm((a as unknown as AnyRecord)[k]),
    validate: (a) => appointmentIssues(a.allDay ? { ...a, startTime: '', endTime: '' } : a),
    prepare: (a) => (a.allDay ? { startTime: '', endTime: '' } : {}),
  });

  /* G26 Zeiterfassung (Zugriff über den Bezug wie Backend; Summen an Aufgabe/Ticket nachführen) */
  type ServiceRef = Pick<TimeEntry, 'taskId' | 'ticketId' | 'projectId'>;
  const teProject = (st: DbState, x: ServiceRef) =>
    x.projectId ?? (x.taskId ? st.collections.tasks.find((t) => t.id === x.taskId)?.projectId : x.ticketId ? st.collections.tickets.find((t) => t.id === x.ticketId)?.projectId : null) ?? null;
  const teContact = (st: DbState, x: ServiceRef) => {
    const tk = x.ticketId ? st.collections.tickets.find((t) => t.id === x.ticketId) : undefined;
    if (tk?.contactId) return tk.contactId;
    const pid = teProject(st, x);
    return (pid ? st.collections.projects.find((p) => p.id === pid)?.contactId : null) ?? null;
  };
  const teTarget = (st: DbState, x: ServiceRef) => {
    if (x.taskId) return st.collections.tasks.find((t) => t.id === x.taskId)?.title ?? '';
    if (x.ticketId) {
      const t = st.collections.tickets.find((y) => y.id === x.ticketId);
      return t ? `${t.number ? `${t.number} ` : ''}${t.subject}` : '';
    }
    return st.collections.projects.find((p) => p.id === x.projectId)?.name ?? '';
  };
  const teLevel = (st: DbState, x: Pick<TimeEntry, 'taskId' | 'ticketId' | 'projectId' | 'userId'>): GrantLevel | null => {
    const t = x.taskId ? st.collections.tasks.find((y) => y.id === x.taskId) : undefined;
    const k = x.ticketId ? st.collections.tickets.find((y) => y.id === x.ticketId) : undefined;
    const p = x.projectId ? st.collections.projects.find((y) => y.id === x.projectId) : undefined;
    const l = t ? accessOf(st, 'task', t) : k ? accessOf(st, 'ticket', k) : p ? accessOf(st, 'project', p) : 'manage';
    // eigene Einträge mit Kommentarrecht änderbar
    return l === 'comment' && x.userId === user().id ? 'edit' : l;
  };
  const syncTimeSums = (st: DbState) => {
    const live = st.collections.timeEntries.filter((x) => !x.deletedAt);
    for (const t of st.collections.tasks) t.timeSpentMinutes = live.filter((x) => x.taskId === t.id).reduce((a, x) => a + x.minutes, 0);
    for (const t of st.collections.tickets) t.timeSpentMinutes = live.filter((x) => x.ticketId === t.id).reduce((a, x) => a + x.minutes, 0);
  };
  const timeEntriesBase = resource<TimeEntry, TimeEntryInput>({
    access: (x, st) => teLevel(st, x),
    entity: 'timeEntry',
    coll: 'timeEntries',
    module: 'tasks',
    title: (x, st) => `${x.date.split('-').reverse().join('.')} ${teTarget(st, x)}`.trim(),
    href: (x) => `#/time/${x.id}?module=projects`,
    searchKeys: ['description', 'target'],
    text: (x, k, st) =>
      k === 'target'
        ? norm(teTarget(st, x))
        : k === 'effectiveProjectId'
          ? norm(teProject(st, x))
          : k === 'project'
            ? norm(st.collections.projects.find((p) => p.id === teProject(st, x))?.name)
            : k === 'contactId'
              ? norm(teContact(st, x))
              : k === 'contact'
                ? norm(contactName(st, teContact(st, x)))
                : k === 'user'
                  ? norm(users.find((u) => u.id === x.userId)?.displayName)
                  : k === 'minutes'
                    ? String(x.minutes).padStart(5, '0')
                    : k === 'billable'
                      ? `${x.billable ? 'ja verrechenbar true' : 'nein nicht verrechenbar false'} =${x.runningSince ? 'läuft' : x.receiptId ? 'verrechnet' : teCovered(st, x) ? 'festpreis' : x.billable ? 'verrechenbar' : 'intern'}`
                      : k === 'billed'
                        ? x.receiptId
                          ? 'verrechnet'
                          : teCovered(st, x)
                            ? 'festpreis'
                            : 'offen'
                        : k === 'receipt'
                          ? norm(st.collections.receipts.find((r) => r.id === x.receiptId)?.number)
                          : k === 'running'
                            ? x.runningSince
                              ? 'läuft'
                              : ''
                            : norm((x as unknown as AnyRecord)[k]),
    decorate: (x, st) => ({ ...x, targetTitle: teTarget(st, x), effectiveProjectId: teProject(st, x), contactId: teContact(st, x), covered: teCovered(st, x) }),
    validate: (x, existing, st) => {
      const e = timeEntryIssues(x, !!existing?.runningSince);
      if (existing?.receiptId) e.push({ field: 'receiptId', message: 'Verrechnete Zeit kann nicht mehr geändert werden.' });
      const exists = x.taskId ? st.collections.tasks.some((t) => t.id === x.taskId && !t.deletedAt) : x.ticketId ? st.collections.tickets.some((t) => t.id === x.ticketId && !t.deletedAt) : x.projectId ? st.collections.projects.some((p) => p.id === x.projectId && !p.deletedAt) : true;
      if (!exists) e.push({ field: 'target', message: 'Bezug nicht gefunden.' });
      else if (user().role !== 'admin') {
        const l = teLevel(st, x);
        if (!l || GRANT_RANK[l] < 3) e.push({ field: 'target', message: 'Für diesen Bezug fehlt die Freigabe.' });
      }
      return e;
    },
    // nur lesend: Timer und Verrechnung; abgeleitete Anzeigefelder nicht speichern
    prepare: (_x, existing) => ({ runningSince: existing?.runningSince ?? null, receiptId: existing?.receiptId ?? null, targetTitle: undefined, effectiveProjectId: undefined, contactId: undefined, covered: undefined }),
    after: (_x, st) => syncTimeSums(st),
    afterTouch: (_x, st) => syncTimeSums(st),
  });
  const teOut = (x: TimeEntry) => timeEntriesBase.get(x.id);
  const stopTimer = (x: TimeEntry) => {
    if (!x.runningSince) throw new ApiError('validation', 'Der Timer läuft nicht.');
    x.minutes = runningMinutes(x.runningSince, now());
    x.runningSince = null;
    x.version++;
    x.updatedAt = now();
    syncTimeSums(db.state);
    audit('timeEntry', x.id, 'update', `Timer gestoppt (${x.minutes} min)`);
  };
  const timeEntries: CmxApi['timeEntries'] = {
    ...timeEntriesBase,
    async running() {
      await gate('tasks.read', 'read');
      const x = db.state.collections.timeEntries.find((y) => !y.deletedAt && y.runningSince && y.userId === user().id);
      return x ? teOut(x) : null;
    },
    async start(target, description) {
      await gate('tasks.write', 'write');
      const prev = db.state.collections.timeEntries.find((y) => !y.deletedAt && y.runningSince && y.userId === user().id);
      if (prev) db.transaction(() => stopTimer(prev));
      const t = target as Partial<Record<'taskId' | 'ticketId' | 'projectId', string>>;
      const saved = await timeEntriesBase.save({ data: { userId: user().id, date: todayIso(), minutes: 1, description: description.slice(0, 2000), billable: false, rate: null, taskId: t.taskId ?? null, ticketId: t.ticketId ?? null, projectId: t.projectId ?? null } });
      db.transaction(() => {
        const x = db.state.collections.timeEntries.find((y) => y.id === saved.id)!;
        Object.assign(x, { minutes: 0, runningSince: now() });
        syncTimeSums(db.state);
      });
      return teOut(saved);
    },
    async stop(id) {
      await gate('tasks.write', 'write');
      const x = db.state.collections.timeEntries.find((y) => y.id === id && !y.deletedAt);
      if (!x || !teLevel(db.state, x)) throw new ApiError('not_found', 'Datensatz nicht gefunden.');
      db.transaction(() => stopTimer(x));
      return teOut(x);
    },
    async bill(ids, receiptId) {
      await gate('receipts.write', 'write');
      const st = db.state;
      const entries = [...new Set(ids)].map((id) => {
        const x = st.collections.timeEntries.find((y) => y.id === id);
        if (!x || !teLevel(st, x)) throw new ApiError('not_found', 'Zeiteintrag nicht gefunden.');
        return { ...structuredClone(x), targetTitle: teTarget(st, x), effectiveProjectId: teProject(st, x), contactId: teContact(st, x), covered: teCovered(st, x) };
      });
      const target = receiptId ? st.collections.receipts.find((r) => r.id === receiptId && !r.deletedAt) : null;
      if (receiptId && !target) throw new ApiError('not_found', 'Beleg nicht gefunden.');
      if (target && (target.status !== 'draft' || !billsServices(target))) throw new ApiError('validation', 'Zeit kann nur in eine Rechnung oder Quittung im Entwurf übernommen werden.');
      const issues = timeBillingIssues(entries, target?.contactId ?? null);
      if (issues.length) throw new ApiError('validation', issues.join(' '));
      const positions = timePositions(entries, { newId: uuid, userName: (id) => users.find((u) => u.id === id)?.displayName ?? '', vatPercent: DEFAULT_VAT_PERCENT });
      // Das Speichern des Belegs verbucht die Zeit (syncServiceClaims)
      if (target) {
        const { id, version, createdAt: _c, updatedAt: _u, createdBy: _cb, updatedBy: _ub, deletedAt: _d, archived: _a, ...data } = structuredClone(target);
        return receipts.save({ id, expectedVersion: version, data: { ...data, positions: [...data.positions, ...positions] } });
      }
      const projects = new Set(entries.map((x) => x.effectiveProjectId ?? null));
      const projectId = projects.size === 1 ? [...projects][0]! : null;
      const projectName = projectId ? st.collections.projects.find((p) => p.id === projectId)?.name : undefined;
      return draftInvoice({ subject: projectName ? `Arbeitszeit ${projectName}` : 'Arbeitszeit', projectId, contactId: entries[0]!.contactId ?? null, positions, dates: entries.map((x) => x.date) });
    },
  };

  /* Artikel an Aufgabe, Ticket oder Projekt (22.12.2026): Zugriff wie Zeiterfassung */
  const itemRef = (x: WorkItem) => ({ ...x, userId: x.createdBy });
  const workItems = resource<WorkItem, WorkItemInput>({
    access: (x, st) => teLevel(st, itemRef(x)),
    entity: 'workItem',
    coll: 'workItems',
    module: 'tasks',
    title: (x, st) => `${x.title} (${teTarget(st, x)})`,
    href: () => '#/time?module=projects',
    searchKeys: ['title', 'target'],
    text: (x, k, st) => (k === 'target' ? norm(teTarget(st, x)) : k === 'effectiveProjectId' ? norm(teProject(st, x)) : k === 'contactId' ? norm(teContact(st, x)) : k === 'billed' ? (x.receiptId ? 'verrechnet' : 'offen') : norm((x as unknown as AnyRecord)[k])),
    decorate: (x, st) => ({ ...x, targetTitle: teTarget(st, x), effectiveProjectId: teProject(st, x), contactId: teContact(st, x) }),
    validate: (x, existing, st) => {
      const e = workItemIssues(x);
      if (existing?.receiptId) e.push({ field: 'receiptId', message: 'Verrechnete Artikel können nicht mehr geändert werden.' });
      const article = x.articleId ? st.collections.articles.find((a) => a.id === x.articleId) : undefined;
      if (x.articleId && !article) e.push({ field: 'variantId', message: 'Artikel nicht gefunden.' });
      if (x.variantId && !article?.variants.some((v) => v.id === x.variantId)) e.push({ field: 'variantId', message: 'Artikelnummer gehört nicht zum Artikel.' });
      const exists = x.taskId ? st.collections.tasks.some((t) => t.id === x.taskId && !t.deletedAt) : x.ticketId ? st.collections.tickets.some((t) => t.id === x.ticketId && !t.deletedAt) : x.projectId ? st.collections.projects.some((p) => p.id === x.projectId && !p.deletedAt) : true;
      if (!exists) e.push({ field: 'target', message: 'Bezug nicht gefunden.' });
      else if (user().role !== 'admin') {
        const l = teLevel(st, { ...x, userId: existing ? existing.createdBy : user().id });
        if (!l || GRANT_RANK[l] < 3) e.push({ field: 'target', message: 'Für diesen Bezug fehlt die Freigabe.' });
      }
      return e;
    },
    prepare: (_x, existing) => ({ receiptId: existing?.receiptId ?? null, targetTitle: undefined, effectiveProjectId: undefined, contactId: undefined }),
  });

  /* Leistungen abrechnen (22.12.2026), wie Backend service-claims.ts und routes/services.ts */
  const teCovered = (st: DbState, x: ServiceRef) => st.collections.projects.find((p) => p.id === teProject(st, x))?.billingMode === 'fixed';
  const withOrganization = (st: DbState, ids: (Id | null | undefined)[]): Id[] => [
    ...new Set(ids.flatMap((id) => (id ? [id, st.collections.contacts.find((c) => c.id === id)?.organizationId] : [])).filter((x): x is Id => !!x)),
  ];
  const serviceContacts = (st: DbState, x: ServiceRef) => withOrganization(st, [st.collections.tickets.find((t) => t.id === x.ticketId)?.contactId, st.collections.projects.find((p) => p.id === teProject(st, x))?.contactId]);
  const fixedBilled = (st: DbState, projectId: Id, except: Id | null = null) => round2(st.collections.receipts.filter((r) => r.id !== except && billsServices(r)).reduce((a, r) => a + fixedShareOf(r.positions, projectId), 0));
  function syncServiceClaims(st: DbState, rec: Receipt, existing: Receipt | null) {
    const active = billsServices(rec);
    const errs: FieldError[] = [];
    const fail = (f: 'timeEntryId' | 'workItemId' | 'fixedProjectId', id: Id, message: string, nth = 0) => {
      const at = rec.positions.map((p, i) => (p[f] === id ? i : -1)).filter((i) => i >= 0);
      errs.push({ field: `positions.${at[nth] ?? at[0] ?? 0}.service`, message });
    };
    const newContact = rec.contactId !== (existing?.contactId ?? null);
    const ids = (positions: ReceiptPosition[] | undefined, f: 'timeEntryId' | 'workItemId' | 'fixedProjectId') => (positions ?? []).map((p) => p[f]).filter((x): x is Id => !!x);
    for (const f of ['timeEntryId', 'workItemId'] as const) {
      const time = f === 'timeEntryId';
      const what = time ? 'Arbeitszeit' : 'Artikel';
      const rows = (time ? st.collections.timeEntries : st.collections.workItems) as (TimeEntry | WorkItem)[];
      const listed = ids(rec.positions, f);
      const before = ids(existing?.positions, f);
      const wanted = active ? [...new Set(listed)] : [];
      for (const id of new Set(listed)) if (listed.filter((x) => x === id).length > 1) fail(f, id, `${what} steht mehrfach auf diesem Beleg.`, 1);
      const claim: (TimeEntry | WorkItem)[] = [];
      for (const id of wanted) {
        const x = rows.find((y) => y.id === id);
        const own = x?.receiptId === rec.id;
        if (own && !newContact) continue;
        const visible = x && (before.includes(id) || (can(user(), 'tasks.read') && !!teLevel(st, 'userId' in x ? x : itemRef(x))));
        const issue = claimIssue(
          visible
            ? {
                what,
                deleted: !own && !!x.deletedAt,
                billedIn: own || !x.receiptId ? null : (st.collections.receipts.find((r) => r.id === x.receiptId)?.number ?? ''),
                billable: 'billable' in x ? x.billable : true,
                running: 'runningSince' in x && !!x.runningSince,
                covered: !own && time && teCovered(st, x),
                contactIds: serviceContacts(st, x),
              }
            : undefined,
          rec.contactId,
        );
        if (issue) fail(f, id, issue);
        else if (!own) claim.push(x!);
      }
      if (errs.length) continue;
      for (const x of claim) {
        Object.assign(x, { receiptId: rec.id, version: x.version + 1, updatedAt: now() });
        audit(time ? 'timeEntry' : 'workItem', x.id, 'update', `In Beleg ${rec.number} übernommen`);
      }
      for (const x of rows) {
        if (x.receiptId !== rec.id || wanted.includes(x.id) || (active && !before.includes(x.id))) continue;
        Object.assign(x, { receiptId: null, version: x.version + 1, updatedAt: now() });
        audit(time ? 'timeEntry' : 'workItem', x.id, 'update', `Wieder offen (Beleg ${rec.number})`);
      }
    }
    for (const id of active ? new Set(ids(rec.positions, 'fixedProjectId')) : []) {
      const p = st.collections.projects.find((x) => x.id === id);
      const fresh = !ids(existing?.positions, 'fixedProjectId').includes(id);
      if (!p || (fresh && (!can(user(), 'projects.read') || !accessOf(st, 'project', p)))) {
        fail('fixedProjectId', id, 'Das Projekt gibt es nicht mehr oder die Freigabe dafür fehlt.');
        continue;
      }
      const contacts = withOrganization(st, [p.contactId]);
      if ((fresh || newContact) && rec.contactId && contacts.length && !contacts.includes(rec.contactId)) fail('fixedProjectId', id, 'Das Projekt gehört zu einem anderen Kontakt als der Beleg.');
      const own = fixedShareOf(rec.positions, id);
      const was = existing && billsServices(existing) ? fixedShareOf(existing.positions, id) : 0;
      if (own <= was + 0.004) continue;
      const billed = fixedBilled(st, id, rec.id);
      if (p.billingMode !== 'fixed' || p.fixedPrice == null) fail('fixedProjectId', id, 'Für dieses Projekt ist kein Festpreis vereinbart.');
      else if (own + billed > p.fixedPrice + 0.004) fail('fixedProjectId', id, `Vom Festpreis sind noch CHF ${Math.max(0, p.fixedPrice - billed).toFixed(2)} offen.`);
    }
    if (errs.length) throw new ApiError('validation', [...new Set(errs.map((e) => e.message))].join(' '), errs);
  }
  const draftInvoice = (o: { subject: string; projectId: Id | null; contactId: Id | null; positions: ReceiptPosition[]; dates: IsoDate[] }): Promise<Receipt> => {
    const st = db.state;
    const currency = moduleDefaultCurrency(st.settings, 'receipts');
    const contact = st.collections.contacts.find((c) => c.id === o.contactId);
    const addr = contact ? pickBillingAddress(contact.addresses) : null;
    const dates = [...o.dates].sort();
    return receipts.save({
      data: {
        area: 'sales', type: 'invoice', origin: 'created', originalFileId: null, vatIncluded: false, manualAmount: null,
        subject: o.subject.slice(0, 255), number: '', introText: '', projectId: o.projectId, contactId: o.contactId,
        billingAddressId: addr?.id ?? null, postalAddress: contact ? recipientBlock(contact, st.collections.contacts, (id) => lookupLabel(st, id), addr).join('\n') : '',
        positions: o.positions, receiptDate: todayIso(), dueDate: null, validUntil: null,
        ...(dates[0] ? wholeMonths(dates[0], dates.at(-1)) : NO_SERVICE_PERIOD), currency,
        bankAccountId: st.collections.bankAccounts.find((b) => b.isDefault && b.active && !b.deletedAt && b.currency === currency)?.id ?? null,
        qrStandard: 'auto', paidOn: null, paymentStatus: 'not_recorded', paymentMethod: '', paymentReason: '', paymentTerms: '', status: 'draft',
        partialPayments: [], fileIds: [], notes: [], responsibleUserId: user().id,
      },
    });
  };
  const loadOpenServices = (query: OpenServicesQuery): OpenServices => {
    const st = db.state;
    const byContact = 'contactId' in query;
    const target = query as Partial<ServiceRef>;
    const receiptId = byContact ? (query.receiptId ?? null) : null;
    const inScope = (x: ServiceRef) => {
      if (!byContact) return target.projectId ? teProject(st, x) === target.projectId : target.taskId ? x.taskId === target.taskId : x.ticketId === target.ticketId;
      const contacts = serviceContacts(st, x);
      return contacts.includes(query.contactId) || (!!query.withoutContact && !contacts.length);
    };
    const mayTasks = can(user(), 'tasks.read');
    const open = <T extends TimeEntry | WorkItem>(rows: T[]) =>
      rows
        .filter((x) => mayTasks && !x.deletedAt && inScope(x) && (!x.receiptId || x.receiptId === receiptId) && !!teLevel(st, 'userId' in x ? x : itemRef(x)))
        .map((x) => ({ ...structuredClone(x), targetTitle: teTarget(st, x), effectiveProjectId: teProject(st, x), contactId: teContact(st, x) }));
    const time = open(st.collections.timeEntries).filter((x) => !x.runningSince && (x.billable || teCovered(st, x)));
    const items = open(st.collections.workItems);
    const fixedProjectIds = byContact
      ? st.collections.projects.filter((p) => can(user(), 'projects.read') && !p.deletedAt && !p.archived && p.billingMode === 'fixed' && !!accessOf(st, 'project', p) && withOrganization(st, [p.contactId]).includes(query.contactId)).map((p) => p.id)
      : target.projectId
        ? [target.projectId]
        : [];
    const row = target.projectId ?? (target.taskId ? st.collections.tasks.find((t) => t.id === target.taskId)?.projectId : st.collections.tickets.find((t) => t.id === target.ticketId)?.projectId);
    const own = (target.ticketId && st.collections.tickets.find((t) => t.id === target.ticketId)?.contactId) || st.collections.projects.find((p) => p.id === row)?.contactId || null;
    const common = new Set([...time, ...items].map((x) => x.contactId).filter((x): x is Id => !!x));
    return {
      services: openServices({
        entries: time.filter((x) => !teCovered(st, x)),
        items,
        projects: st.collections.projects.map((p) => ({ id: p.id, name: p.name, billingMode: p.billingMode ?? 'effort', fixedPrice: p.fixedPrice ?? null, billed: fixedBilled(st, p.id, receiptId) })),
        fixedProjectIds,
        vatPercent: DEFAULT_VAT_PERCENT,
        articleVat: (id) => st.collections.articles.find((a) => a.id === id)?.vatPercent,
        userName: (id) => users.find((u) => u.id === id)?.displayName ?? '',
      }),
      coveredMinutes: time.filter((x) => teCovered(st, x)).reduce((a, x) => a + x.minutes, 0),
      contactId: byContact ? query.contactId : (own ?? (target.projectId && common.size === 1 ? [...common][0]! : null)),
    };
  };
  /** Bezug muss sichtbar sein; Titel wird Betreff der Rechnung */
  const serviceTarget = async (t: Partial<ServiceRef>) => {
    if (t.projectId) return { projectId: t.projectId, title: (await projects.get(t.projectId)).name };
    if (t.taskId) {
      const x = await tasks.get(t.taskId);
      return { projectId: x.projectId, title: x.title };
    }
    const x = await tickets.get(t.ticketId!);
    return { projectId: x.projectId ?? null, title: `${x.number ?? ''} ${x.subject}`.trim() };
  };
  const services: CmxApi['services'] = {
    async open(query) {
      await gate('receipts.write', 'read');
      if (!('contactId' in query)) await serviceTarget(query);
      return loadOpenServices(query);
    },
    async invoice(target, picks) {
      await gate('receipts.write', 'write');
      const { projectId, title } = await serviceTarget(target);
      const { services: list, contactId } = loadOpenServices(target);
      const issues = servicePickIssues(list, picks);
      if (!contactId) issues.push('Es ist kein Kontakt hinterlegt. Bitte zuerst am Ticket oder Projekt den Kunden wählen.');
      if (issues.length) throw new ApiError('validation', issues.join(' '));
      const chosen = new Set(picks.map((p) => p.key));
      return draftInvoice({ subject: title, projectId, contactId, positions: servicePositions(list, picks, uuid), dates: list.filter((x) => chosen.has(x.key) && x.date).map((x) => x.date!) });
    },
  };

  const snippets = resource<Snippet, SnippetInput>({
    entity: 'snippet',
    coll: 'snippets',
    module: 'snippets',
    title: (s) => s.name,
    href: (s) => `#/snippets/${s.id}?module=server`,
    searchKeys: ['name', 'content'],
    text: (s, k) =>
      k === 'scope' ? norm(SNIPPET_SCOPE_TEXT[s.scope]) : norm((s as unknown as AnyRecord)[k]),
    validate: (s) => (s.name.trim() && s.content.trim() ? [] : [{ field: 'name', message: 'Name und Inhalt sind erforderlich.' }]),
    prepare: (s) => ({ contactId: s.contactId ?? null, responsibleUserId: s.responsibleUserId ?? null }),
  });
  const sshKeysBase = resource<SshPublicKey, SshPublicKeyInput>({
    entity: 'sshkey',
    coll: 'sshKeys',
    module: 'sshkeys',
    title: (k) => k.name,
    href: (k) => `#/keys/${k.id}?module=server`,
    searchKeys: ['name', 'fingerprint'],
    validate: (k) => {
      const r = parsePublicSshKey(k.publicKey);
      return 'error' in r ? [{ field: 'publicKey', message: r.error }] : k.name.trim() ? [] : [{ field: 'name', message: 'Name ist erforderlich.' }];
    },
    prepare: (k) => {
      const r = parsePublicSshKey(k.publicKey);
      return { contactId: k.contactId ?? null, responsibleUserId: k.responsibleUserId ?? null, ...('error' in r ? {} : { keyType: r.keyType }) };
    },
  });
  const bankAccounts = resource<BankAccount, BankAccountInput>({
    entity: 'bankaccount',
    coll: 'bankAccounts',
    module: 'payments',
    title: (b) => b.label,
    href: (b) => `#/bank-accounts/${b.id}?module=business`,
    searchKeys: ['label', 'iban'],
    text: (b, k) =>
      norm(
        k === 'active' ? (b.active ? 'ja true' : 'nein false') : k === 'kind' ? (isQrIban(b.iban) ? 'QR-IBAN qr' : b.sepaEnabled !== false && isSepaIban(b.iban) ? 'IBAN · SEPA sepa' : 'IBAN iban') : (b as unknown as AnyRecord)[k],
      ),
    validate: (b) => [
      ...(b.label.trim() && b.iban.trim() ? [] : [{ field: 'iban', message: 'Bezeichnung und IBAN sind erforderlich.' }]),
      ...(b.isDefault && !b.active ? [{ field: 'isDefault', message: 'Eine inaktive Bank kann nicht Standard sein.' }] : []),
      ...((b.bic ?? '').trim() && !isValidBic(b.bic) ? [{ field: 'bic', message: 'BIC ungültig (8 oder 11 Zeichen, z. B. UBSWCHZH80A).' }] : []),
    ],
    prepare: (b) => ({ sepaEnabled: b.sepaEnabled ?? true, bic: b.bic ?? '' }),
    // G39: neue Standardbank löst die bisherige ab
    after: (rec, st) => {
      if (!rec.isDefault) return;
      for (const o of st.collections.bankAccounts) if (o.id !== rec.id && o.isDefault && !o.deletedAt) Object.assign(o, { isDefault: false, version: o.version + 1, updatedAt: now() });
    },
  });
  /** Wie Backend normalize: ältere Clients setzen nur receiptId; sonst ist receiptId der erste zugeordnete Beleg. */
  const normalizeAllocations = (t: PaymentTransactionInput) => {
    if (!Array.isArray(t.allocations)) t.allocations = [];
    if (!t.allocations.length && t.receiptId && t.amount) t.allocations = [{ id: uuid(), receiptId: t.receiptId, amount: t.amount }];
    t.receiptId = t.allocations[0]?.receiptId ?? null;
  };
  let touchedReceipts: Id[] = [];
  const transactionText = (t: PaymentTransaction, k: string) => (k === 'state' ? norm(TRANSACTION_STATE_TEXT[transactionState(t)]) : k === 'remaining' ? norm(allocationSummary(t).remaining) : norm((t as unknown as AnyRecord)[k]));
  const transactions = resource<PaymentTransaction, PaymentTransactionInput>({
    entity: 'transaction',
    coll: 'transactions',
    module: 'payments',
    title: (t) => `${t.bookingDate} ${t.counterparty}`,
    href: (t) => `#/payments/${t.id}?module=business`,
    searchKeys: ['counterparty', 'reference', 'purpose'],
    text: (t, k, st) => {
      if (k === 'bankAccount') return norm(st.collections.bankAccounts.find((b) => b.id === t.bankAccountId)?.label);
      if (k !== 'receipt') return transactionText(t, k);
      const r = st.collections.receipts.find((x) => x.id === t.receiptId);
      return norm(r ? [r.number, r.subject].filter(Boolean).join(' · ') : '');
    },
    validate: (t, existing, st) => {
      normalizeAllocations(t);
      const e: FieldError[] = [...amountIssues(t, existing), ...allocationIssues(t, st.collections.receipts.filter((r) => !r.deletedAt))];
      if (t.reversalOfId) {
        if (existing && t.reversalOfId === existing.id) e.push({ field: 'reversalOfId', message: 'Eine Transaktion kann sich nicht selbst zurückbuchen.' });
        if (!st.collections.transactions.some((x) => x.id === t.reversalOfId && !x.deletedAt)) e.push({ field: 'reversalOfId', message: 'Ursprüngliche Zahlung nicht gefunden.' });
        else if (t.amount >= 0) e.push({ field: 'amount', message: 'Eine Rückbuchung ist eine Belastung (negativer Betrag).' });
      }
      return e;
    },
    prepare: (t, existing) => {
      touchedReceipts = (existing?.allocations ?? []).map((a) => a.receiptId);
      normalizeAllocations(t);
      return { allocations: t.allocations, receiptId: t.receiptId, valueDate: t.valueDate ?? null, purpose: t.purpose ?? '', contactId: t.contactId ?? null, responsibleUserId: t.responsibleUserId ?? null };
    },
    decorate: (t) => ({ ...t, valueDate: t.valueDate ?? null, purpose: t.purpose ?? '' }),
    after: (rec, st) => {
      syncReceiptPayments(st, [...touchedReceipts, ...rec.allocations.map((a) => a.receiptId)]);
      touchedReceipts = [];
    },
    afterTouch: (rec, st) => syncReceiptPayments(st, (rec.allocations ?? []).map((a) => a.receiptId)),
  });

  /* O10/O14: Zugangsdaten. Mock: ein Benutzer, Passwort getrennt vom Datensatz, Abruf protokolliert. */
  const credentialsBase = resource<Credential, CredentialInput>({
    entity: 'credential',
    coll: 'credentials',
    module: 'credentials',
    title: (c) => c.title,
    href: (c) => `#/credentials/${c.id}?module=server`,
    searchKeys: ['title'],
    text: (c, k, st) => (k === 'target' ? norm(st.collections.servers.find((x) => x.id === c.serverId)?.name ?? st.collections.instances.find((x) => x.id === c.instanceId)?.name) : norm((c as unknown as AnyRecord)[k])),
    validate: (c) => {
      const e: FieldError[] = c.title.trim() ? [] : [{ field: 'title', message: 'Bezeichnung ist erforderlich.' }];
      if (c.serverId && c.instanceId) e.push({ field: 'instanceId', message: 'Entweder Server oder Instanz zuordnen.' });
      if (c.port != null && (c.port < 1 || c.port > 65535)) e.push({ field: 'port', message: 'Port 1–65535.' });
      return e;
    },
    prepare: (c, existing) => ({ contactId: c.contactId ?? null, responsibleUserId: c.responsibleUserId ?? null, ...(existing ? {} : { ownerUserId: user().id, canEdit: true }) }) as Partial<Credential>,
    after: (rec, st) => {
      const r = rec as unknown as Record<string, unknown>;
      if (typeof r.password === 'string') {
        if (r.password) st.credentialSecrets[rec.id] = r.password;
        else delete st.credentialSecrets[rec.id];
      }
      delete r.password;
      rec.hasPassword = !!st.credentialSecrets[rec.id];
    },
  });

  /* 1.14 Quellen wie Backend (vereinfacht), gelesen über die eigenen Dienste → gleiche Rechte/Sichtbarkeit */
  async function mockAiSources(task: AiTask, targetId: Id): Promise<{ sources: AiSource[]; similar: AiAnalysis['similar'] }> {
    if (task === 'contact') {
      const c = await api.contacts.get(targetId);
      const out: AiSource[] = [{ kind: 'Kontakt', title: c.kind === 'person' ? [c.firstName, c.lastName].filter(Boolean).join(' ') || c.displayName : c.companyName || c.displayName, detail: `${c.kind === 'person' ? 'Person' : 'Organisation'} · Status ${c.status}`, at: c.updatedAt }];
      if (c.activities.length) out.push({ kind: 'Tätigkeiten', title: `Letzte ${Math.min(8, c.activities.length)} Tätigkeit(en)`, detail: c.activities.slice(0, 8).map((a) => `- ${a.date}: ${[a.service, a.product, lightPreview(a.info)].filter(Boolean).join(' · ')}`).join('\n'), at: null });
      if (c.notes.length) out.push({ kind: 'Notizen', title: `Letzte ${Math.min(5, c.notes.length)} Notiz(en)`, detail: c.notes.slice(0, 5).map((n) => `- ${n.date}: ${lightPreview(n.text)}`).join('\n'), at: null });
      return { sources: out, similar: [] };
    }
    if (task === 'ticket') {
      const t = await api.tickets.get(targetId);
      const out: AiSource[] = [{ kind: 'Ticket', title: `${t.number ? `${t.number} ` : ''}${t.subject}`, detail: lightToPlain(t.description), at: t.createdAt }];
      for (const n of (t.notes ?? []).slice(0, 3).reverse()) out.push({ kind: 'Interne Notiz', title: `Interne Notiz vom ${n.date}`, detail: lightToPlain(n.text), at: n.createdAt ?? null });
      for (const c of (db.state.comments ?? []).filter((x) => x.entity === 'ticket' && x.entityId === t.id).slice(-3)) out.push({ kind: c.visibility === 'public' ? 'Kommentar (öffentlich)' : 'Kommentar (intern)', title: `Kommentar von ${c.authorName}`, detail: lightToPlain(c.text), at: c.createdAt });
      const others = (await api.tickets.list({ page: 1, pageSize: 200 })).items.filter((x) => x.id !== t.id);
      const similar = others
        .map((x) => ({ id: x.id, title: `${x.number ? `${x.number} ` : ''}${x.subject}`, similarity: Math.round(textSimilarity(`${t.subject} ${lightToPlain(t.description)}`, `${x.subject} ${lightToPlain(x.description)}`) * 1000) / 1000 }))
        .filter((x) => x.similarity >= AI_SIMILAR_MIN)
        .sort((a, b) => b.similarity - a.similarity)
        .slice(0, 5);
      return { sources: out, similar };
    }
    const sv = await api.servers.get(targetId);
    return { sources: [{ kind: 'Server', title: sv.name, detail: [sv.hostname, sv.os, `RAM ${sv.ramUsagePercent ?? '–'} %`, `Festplatte ${sv.diskUsagePercent ?? '–'} %`, lightPreview(notesText(sv.notes))].filter(Boolean).join(' · '), at: sv.updatedAt }], similar: [] };
  }
  /** simulierte Laufzeit: bei der ersten Abfrage nach dem Start abgeschlossen (unabhängig von der Uhr) */
  function mockChat(id: Id) {
    const c = (db.state.assistantChats ?? []).find((x) => x.id === id && x.userId === user().id);
    if (!c) throw new ApiError('not_found', 'Gespräch nicht gefunden.');
    return c;
  }
  const mockChatOut = (c: AssistantChat & { userId: Id }): AssistantChat => {
    const { userId: _u, ...out } = c;
    return structuredClone(out);
  };

  function mockAiFinish(a: AiAnalysis) {
    if (a.state !== 'running') return;
    a.state = 'succeeded';
    a.interpretation = simulatedInterpretation(a.task, a.facts);
    a.facts = a.facts.map((f, i) => ({ ...f, cited: i === 0 }));
    a.elapsedMs = 600;
    a.finishedAt = now();
    db.persist();
  }

  const api: CmxApi & { db: MockDb } = {
    kind: 'mock',
    db,
    auth: {
      async session(): Promise<Session | null> {
        await sleep(Math.min(db.controls.latency, 100));
        return db.controls.signedIn ? { user: user(), simulated: true, expiresAt: new Date(Date.now() + 8 * 3600e3).toISOString() } : null;
      },
      async login() {
        await sleep(db.controls.latency);
        db.setControls({ signedIn: true });
        audit('session', USER_ADMIN, 'login', 'Simulierte Anmeldung');
        return { user: user(), simulated: true, expiresAt: new Date(Date.now() + 8 * 3600e3).toISOString() };
      },
      async logout() {
        await sleep(db.controls.latency);
        audit('session', USER_ADMIN, 'logout', 'Abmeldung');
        db.setControls({ signedIn: false });
      },
    },
    users: {
      list: async () => (
        await gate(null, 'read'),
        users.map((u) => ({ ...u, contactId: u.id === USER_ADMIN ? db.state.collections.contacts.find((c) => c.isMe && !c.deletedAt)?.id ?? null : null }))
      ),
    },
    articlePages: {
      async codes(ids) {
        await gate('articles.read', 'read');
        return db.state.collections.articles.filter((a) => ids.includes(a.id) && !a.deletedAt).map((a) => {
          const code = articleCode(articleLabelNumber(a)) || null;
          return { id: a.id, code, url: code ? `${window.location.origin}/artikel/${code}` : null };
        });
      },
    },
    businessCard: mockBusinessCard({ db, gate, user, requireMail, audit }),
    contacts: {
      ...contactsBase,
      async netscan() {
        await gate('contacts.write', 'write');
        throw new ApiError('unavailable', 'Die Netzwerkdokumentation entsteht nur mit dem echten Server.');
      },
      async report() {
        await gate('contacts.read', 'read');
        if (user().role !== 'admin') throw new ApiError('forbidden', 'Nur für die Administration.');
        throw new ApiError('unavailable', 'Berichte entstehen nur mit dem echten Server.');
      },
      async reportSettings(id) {
        await gate('contacts.read', 'read');
        if (user().role !== 'admin') throw new ApiError('forbidden', 'Nur für die Administration.');
        const c = db.state.collections.contacts.find((x) => x.id === id && !x.deletedAt);
        if (!c) throw new ApiError('not_found', 'Kontakt nicht gefunden.');
        const s = db.state.contactReports?.[id] ?? { enabled: false, sections: [...CONTACT_REPORT_DEFAULT_SECTIONS] };
        const email = contactChannels(c).find((ch) => ch.type === 'email' && ch.value.trim())?.value.trim() ?? null;
        return { ...s, sections: [...s.sections], email };
      },
      async sendReport() {
        await gate('contacts.read', 'read');
        if (user().role !== 'admin') throw new ApiError('forbidden', 'Nur für die Administration.');
        if (!senderOverview().from.reports) throw new ApiError('unavailable', `Bericht nicht gesendet: ${NO_SYSTEM_MAILBOX}`);
        throw new ApiError('unavailable', 'Berichte entstehen nur mit dem echten Server.');
      },
      async setReportSettings(id, input) {
        await gate('contacts.write', 'write');
        if (user().role !== 'admin') throw new ApiError('forbidden', 'Nur für die Administration.');
        if (input.enabled && !input.sections.length) throw new ApiError('validation', 'Mindestens einen Abschnitt wählen.', [{ field: 'sections', message: 'Mindestens einen Abschnitt wählen.' }]);
        db.state.contactReports = { ...(db.state.contactReports ?? {}), [id]: { enabled: input.enabled, sections: CONTACT_REPORT_SECTIONS.filter((x) => input.sections.includes(x)) } };
        db.persist();
        return this.reportSettings(id);
      },
      async duplicates() {
        await gate('contacts.read', 'read');
        const live = db.state.collections.contacts.filter((c) => !c.deletedAt && bookVisible(db.state, c.addressBookId));
        const groups = new Map<string, { reason: 'email' | 'name' | 'phone'; value: string; ids: Set<string> }>();
        const add = (reason: 'email' | 'name' | 'phone', value: string, id: string) => {
          if (!value) return;
          const k = `${reason}|${value}`;
          const g = groups.get(k) ?? { reason, value, ids: new Set<string>() };
          g.ids.add(id);
          groups.set(k, g);
        };
        for (const c of live) {
          add('name', contactListName(c).trim().replace(/\s+/g, ' ').toLowerCase(), c.id);
          for (const ch of contactChannels(c)) {
              if (ch.type === 'email') add('email', ch.value.trim().toLowerCase(), c.id);
              if (ch.type === 'phone' || ch.type === 'mobile') {
                const digits = ch.value.replace(/\D/g, '');
                if (digits.length >= 7) add('phone', digits, c.id);
              }
            }
        }
        const name = (id: string) => contactListName(live.find((c) => c.id === id)!);
        return [...groups.values()]
          .filter((g) => g.ids.size > 1)
          .sort((a, b) => a.reason.localeCompare(b.reason) || a.value.localeCompare(b.value))
          .map((g) => ({ reason: g.reason, value: g.value, contacts: [...g.ids].map((id) => ({ id, name: name(id) })) }));
      },
      async people(orgId) {
        await gate('contacts.read', 'read');
        return orgPeopleOf(orgId);
      },
      async setPeople(orgId, personIds) {
        await gate('contacts.write', 'write');
        const want = personIds.map((x) => x.toLowerCase());
        if (new Set(want).size !== want.length) throw new ApiError('validation', 'Eine Person ist doppelt aufgeführt.');
        return db.transaction(() => {
          const all = db.state.collections.contacts;
          const org = all.find((c) => c.id === orgId && !c.deletedAt);
          if (!org) throw new ApiError('not_found', 'Organisation nicht gefunden.');
          if (org.kind !== 'organization') throw new ApiError('validation', 'Ansprechpartner lassen sich nur einer Organisation zuordnen.');
          const errs: FieldError[] = [];
          want.forEach((id, i) => {
            const p = all.find((c) => c.id === id && !c.deletedAt);
            if (!p) errs.push({ field: `personIds.${i}`, message: 'Person nicht gefunden.' });
            else if (p.kind !== 'person') errs.push({ field: `personIds.${i}`, message: `„${contactListName(p)}“ ist keine Person.` });
          });
          if (errs.length) throw new ApiError('validation', 'Ansprechpartner ungültig.', errs);
          const stamp = (c: Contact) => {
            c.version += 1;
            c.updatedAt = new Date().toISOString();
            c.updatedBy = user().id;
          };
          for (const id of want) {
            const p = all.find((c) => c.id === id)!;
            if (p.organizationId !== orgId) {
              p.organizationId = orgId;
              stamp(p);
              audit('contact', id, 'update', 'Als Ansprechpartner mit Organisation verknüpft');
            }
          }
          for (const p of all.filter((c) => c.organizationId === orgId && c.kind === 'person' && !c.deletedAt && !want.includes(c.id))) {
            p.organizationId = null;
            stamp(p);
            audit('contact', p.id, 'update', 'Verknüpfung als Ansprechpartner gelöst (Kontakt bleibt erhalten)');
          }
          db.state.orgPeople = { ...(db.state.orgPeople ?? {}), [orgId]: want };
          audit('contact', orgId, 'update', 'Ansprechpartner geändert');
          return orgPeopleOf(orgId);
        });
      },
      async merge({ keepId, expectedVersion, removeId, data, pendingLookups }) {
        await gate('contacts.delete', 'write');
        if (keepId === removeId) throw new ApiError('validation', 'Ein Kontakt kann nicht mit sich selbst zusammengeführt werden.');
        const b = db.state.collections.contacts.find((x) => x.id === removeId && !x.deletedAt);
        if (!b) throw new ApiError('not_found', 'Einer der Kontakte ist nicht mehr vorhanden.');
        const own = new Set<string>([...(b.channels ?? []).map((ch) => ch.id), ...b.persons.flatMap((p) => [p.id, ...p.channels.map((ch) => ch.id)]), ...b.addresses.map((x) => x.id), ...b.activities.map((x) => x.id), ...b.relations.map((x) => x.id), ...b.notes.map((x) => x.id)]);
        const fresh = <T,>(v: T): T => (Array.isArray(v) ? (v.map(fresh) as T) : v && typeof v === 'object' ? (Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === 'id' && typeof x === 'string' && own.has(x) ? uuid() : fresh(x)])) as T) : v);
        const merged = { ...data, channels: fresh(data.channels ?? []), persons: fresh(data.persons), addresses: fresh(data.addresses), activities: fresh(data.activities), notes: fresh(data.notes), relations: fresh(data.relations).filter((r) => r.relatedContactId !== removeId), organizationId: data.organizationId === removeId ? null : data.organizationId };
        const saved = await contactsBase.save({ id: keepId, expectedVersion, data: merged, pendingLookups });
        // Alle Verweise anderer Datensätze von B auf A umhängen (gleiche Regel wie der Server: Fremdschlüssel auf Kontakte)
        const REF = /^(contactId|organizationId|relatedContactId|issuerContactId|supplierContactId)$/;
        const walk = (v: unknown, owner: unknown): void => {
          if (Array.isArray(v)) return v.forEach((x) => walk(x, owner));
          if (!v || typeof v !== 'object') return;
          for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
            if (REF.test(k) && x === removeId && !(owner === v && (v as { id?: string }).id === keepId && k === 'organizationId')) (v as Record<string, unknown>)[k] = keepId;
            else if (x && typeof x === 'object') walk(x, owner);
          }
        };
        db.transaction(() => {
          for (const [key, coll] of Object.entries(db.state.collections)) {
            for (const rec of coll as unknown as Record<string, unknown>[]) {
              if (key === 'contacts' && (rec.id === removeId || rec.id === keepId)) continue;
              walk(rec, rec);
            }
          }
          audit('contact', keepId, 'update', `Kontakt „${contactListName(b)}“ zusammengeführt`);
        });
        await contactsBase.remove(removeId);
        return structuredClone(db.state.collections.contacts.find((x) => x.id === keepId) ?? saved);
      },
      async recordVideoConference(contactId, startedAt, durationMinutes) {
        await gate('contacts.write', 'write');
        return db.transaction(() => {
          const c = db.state.collections.contacts.find((x) => x.id === contactId);
          if (!c) throw new ApiError('not_found', 'Kontakt nicht gefunden.');
          videoActivity(c, startedAt, durationMinutes);
          return structuredClone(c);
        });
      },
    },
    articles,
    receipts: {
      ...receipts,
      // Eingaben im Beleg: nur ausgewählte Artikel, Server und Instanzen (vom System erzeugte Belege gehen an receipts.save vorbei)
      async save(cmd) {
        const errs = positionIssues(cmd.data.positions, db.state.collections.receipts.find((x) => x.id === cmd.id)?.positions);
        if (errs.length) throw new ApiError('validation', 'Bitte Eingaben prüfen.', errs);
        return receipts.save(cmd);
      },
      duplicate: (id) => receipts.duplicate(id),
      async duplicateAs(id, types) {
        await gate('receipts.write', 'write');
        const src = db.state.collections.receipts.find((r) => r.id === id && !r.deletedAt);
        if (!src) throw new ApiError('not_found', 'Datensatz nicht gefunden.');
        const made: Receipt[] = [];
        for (const type of checkCopyTypes(src.type, types)) {
          const all = db.state.collections.contacts;
          const to = { contact: all.find((c) => c.id === src.contactId) ?? null, contacts: all, lookupLabel: (x: Id | null) => lookupLabel(db.state, x) };
          const { id: copyId } = await receipts.duplicate(id, (data) => ({ ...asReceiptType(data, src, type, todayIso(), to), sourceReceiptId: src.id }), saveWithOpenServices);
          made.push(await receipts.get(copyId));
        }
        return made;
      },
    },
    agreements,
    budgetItems,
    budgetBookings,
    /* Regel 185: vier der mitgelieferten Handbücher; ohne Server gibt es den Ordner und die PDF nicht */
    handbooks: {
      async list() {
        await gate('files.read', 'read');
        const seen = db.state.handbookViews ?? {};
        const items = MOCK_HANDBOOKS.map(([id, title]) => ({ id, title, url: mockHandbookUrl(id, title), viewedAt: seen[id] ?? null }));
        return { folder: null, items: items.sort((a, b) => (b.viewedAt ?? '').localeCompare(a.viewedAt ?? '') || a.title.localeCompare(b.title, 'de-CH')) };
      },
      async viewed(id) {
        await gate('files.read', 'read');
        if (!MOCK_HANDBOOKS.some(([x]) => x === id)) return;
        (db.state.handbookViews ??= {})[id] = new Date().toISOString();
        db.persist();
      },
    },
    knowledge: { ...knowledge, info: async () => (await gate('tickets.read', 'read'), { helpUrl: `${window.location.origin}/help` }) },
    slaTimes: {
      list: async () => structuredClone(slaTimesOf()),
      async save(levelId, times) {
        await gate('lookups.write', 'write');
        const issues = slaTimesIssues(times);
        if (issues.length) throw new ApiError('validation', issues[0]!);
        if (!db.state.lookups.some((l) => l.id === levelId && l.type === 'ticket.slaLevel')) throw new ApiError('not_found', 'Service-Level nicht gefunden.');
        const all = slaTimesOf().filter((x) => x.levelId !== levelId);
        const next = { levelId, times: structuredClone(times) };
        db.state.slaTimes = [...all, next];
        db.persist();
        return structuredClone(next);
      },
    },
    slaCalendar: {
      get: async () => (await gate('tickets.read', 'read'), structuredClone(db.state.slaCalendar ?? SLA_DEFAULT_CALENDAR)),
      async save(c) {
        await gate('settings.manage', 'write');
        const issues = slaCalendarIssues(c);
        if (issues.length) throw new ApiError('validation', issues[0]!);
        db.state.slaCalendar = { days: [...new Set(c.days)].sort(), start: c.start, end: c.end, holidays: [...new Set(c.holidays)] };
        db.persist();
        return structuredClone(db.state.slaCalendar);
      },
    },
    bankAccounts,
    transactions: {
      ...transactions,
      imports: async () => (await gate('payments.read', 'read'), structuredClone(db.state.camtImports)),
      /** Gleiche Auswertung und Zuordnungsregel wie das Backend (packages/contracts/src/camt.ts). */
      async previewCamt(file) {
        await gate('payments.import', 'read');
        if (!/\.(xml|camt|053|054)$/i.test(file.name)) throw new ApiError('validation', 'Bitte eine CAMT-Datei (XML) wählen.');
        const content = await file.text();
        const hash = await sha256(content);
        let entries: CamtEntry[];
        try {
          entries = parseCamt(content);
        } catch (e) {
          throw new ApiError('validation', e instanceof CamtParseError ? e.message : 'CAMT-Datei konnte nicht gelesen werden.');
        }
        const st = db.state;
        let open: OpenInvoice[] = st.collections.receipts
          .filter((r) => !r.deletedAt && r.type === 'invoice' && r.area !== 'purchase' && r.status !== 'cancelled' && r.paymentStatus !== 'paid' && r.number)
          .map((r) => ({ id: r.id, number: r.number, currency: r.currency, open: receiptTotals(withAssigned(st, r)).open }));
        let bills = billsOf(st);
        const out = entries.map((e) => {
          const account = st.collections.bankAccounts.find((b) => b.iban.replace(/\s+/g, '').toUpperCase() === e.accountIban) ?? null;
          const duplicate = !!e.externalRef && st.collections.transactions.some((t) => t.externalRef === e.externalRef && t.bankAccountId === (account?.id ?? null));
          const hit = duplicate ? null : (matchInvoice(e, open) ?? matchBills(e, bills).find((m) => m.sure)?.bill ?? null);
          if (hit) {
            open = open.filter((i) => i.id !== hit.id);
            bills = bills.filter((b) => b.id !== hit.id);
          }
          return { bookingDate: e.bookingDate, amount: e.amount, currency: e.currency, counterparty: e.counterparty, reference: e.reference, status: duplicate ? ('duplicate' as const) : ('new' as const), match: hit ? { id: hit.id, number: hit.number } : null, account: account ? account.iban.replace(/\s+/g, '').toUpperCase() : '' };
        });
        return {
          fileName: file.name,
          sha256: hash,
          alreadyImported: !!db.state.camtHashes?.includes(hash),
          entries: out,
          newCount: out.filter((x) => x.status === 'new').length,
          duplicateCount: out.filter((x) => x.status === 'duplicate').length,
          matchedCount: out.filter((x) => x.match).length,
        };
      },
      async importCamt(file) {
        await gate('payments.import', 'write');
        if (!/\.(xml|camt|053|054)$/i.test(file.name)) throw new ApiError('validation', 'Bitte eine CAMT-Datei (XML) wählen.');
        const content = await file.text();
        const hash = await sha256(content);
        if (db.state.camtHashes?.includes(hash)) throw new ApiError('duplicate', `Diese Datei wurde bereits importiert (${file.name}).`);
        let entries: CamtEntry[];
        try {
          entries = parseCamt(content);
        } catch (e) {
          throw new ApiError('validation', e instanceof CamtParseError ? e.message : 'CAMT-Datei konnte nicht gelesen werden.');
        }
        return db.transaction(() => {
          const st = db.state;
          const imp = { id: uuid(), fileName: file.name, importedAt: now(), transactionCount: 0, matchedCount: 0, duplicateCount: 0, simulated: false };
          const u = user();
          for (const e of entries) {
            const account = st.collections.bankAccounts.find((b) => b.iban.replace(/\s+/g, '').toUpperCase() === e.accountIban) ?? null;
            if (e.externalRef && st.collections.transactions.some((t) => t.externalRef === e.externalRef && t.bankAccountId === (account?.id ?? null))) {
              imp.duplicateCount++;
              continue;
            }
            const open: OpenInvoice[] = st.collections.receipts
              .filter((r) => !r.deletedAt && r.type === 'invoice' && r.area !== 'purchase' && r.status !== 'cancelled' && r.paymentStatus !== 'paid' && r.number)
              .map((r) => ({ id: r.id, number: r.number, currency: r.currency, open: receiptTotals(withAssigned(st, r)).open }));
            const hit = matchInvoice(e, open) ?? matchBills(e, billsOf(st)).find((m) => m.sure)?.bill ?? null;
            st.collections.transactions.push({
              allocations: hit ? [{ id: uuid(), receiptId: hit.id, amount: e.amount }] : [],
              id: uuid(), version: 1, createdAt: now(), updatedAt: now(), createdBy: u.id, updatedBy: u.id, deletedAt: null, archived: false,
              bankAccountId: account?.id ?? null, bookingDate: e.bookingDate, amount: e.amount, currency: e.currency, counterparty: e.counterparty, counterpartyIban: e.counterpartyIban, reference: e.reference,
              receiptId: hit?.id ?? null, externalRef: e.externalRef, camtImportId: imp.id, reversalOfId: null, valueDate: e.valueDate, purpose: e.purpose, contactId: null, responsibleUserId: null,
            });
            imp.transactionCount++;
            if (hit) {
              imp.matchedCount++;
              audit('receipt', hit.id, 'update', `${hit.number} per CAMT zugeordnet`);
              syncReceiptPayments(st, [hit.id]);
            }
          }
          autoBudget(st);
          st.camtImports.unshift(imp);
          st.camtHashes = [...(st.camtHashes ?? []), hash];
          audit('payments', imp.id, 'import', `CAMT ${file.name}: ${imp.transactionCount} Buchungen, ${imp.matchedCount} zugeordnet, ${imp.duplicateCount} Duplikate`);
          return imp;
        });
      },
    },
    /* Regel 155: gleiche Prüfung und gleiche Datei wie das Backend */
    paymentOrders: {
      async candidates() {
        for (const p of ['payments.read', 'receipts.read'] as const) await gate(p, 'read');
        return structuredClone(paymentCandidatesOf(db.state));
      },
      async list() {
        for (const p of ['payments.read', 'receipts.read'] as const) await gate(p, 'read');
        return (db.state.paymentOrders ?? []).map((o) => paymentOrderOut(db.state, o));
      },
      async create(input) {
        for (const p of ['payments.write', 'payments.export', 'receipts.read'] as const) await gate(p, 'write');
        return db.transaction(() => {
          const st = db.state;
          const account = st.collections.bankAccounts.find((b) => b.id === input.bankAccountId);
          const payments = checkPaymentOrder(input, account, paymentCandidatesOf(st), todayIso());
          const id = uuid();
          const createdAt = now();
          const { messageId, fileName } = paymentFileNames(createdAt, input.executionDate, uuid().replaceAll('-', '').slice(0, 10).toUpperCase());
          const o = {
            id, fileName, createdAt, bankAccountId: account!.id, bankAccount: account!.label, executionDate: input.executionDate,
            items: payments.map((p) => ({ receiptId: p.candidate.receiptId, number: p.candidate.number, amount: p.amount, currency: p.currency, details: p.details, releasedAt: null, paid: false })),
            xml: buildPain001({ messageId, createdAt, softwareVersion: 'Vorschau', debtor: { name: account!.holder || account!.label, iban: account!.iban }, executionDate: input.executionDate, payments }),
          };
          st.paymentOrders = [o, ...(st.paymentOrders ?? [])];
          for (const p of payments) audit('receipt', p.candidate.receiptId, 'update', `${p.candidate.number} in Zahlungsdatei ${fileName}${p.overruled ? ' (Warnung bestätigt)' : ''}`);
          audit('payments', id, 'export', `Zahlungsdatei ${fileName}: ${payments.length} Zahlungen`);
          return paymentOrderOut(st, o);
        });
      },
      async file(id) {
        for (const p of ['payments.export', 'receipts.read'] as const) await gate(p, 'read');
        const o = paymentOrderOf(db.state, id);
        if (o.items.some((i) => i.releasedAt)) throw new ApiError('conflict', PAYMENT_FILE_VOID);
        return { fileName: o.fileName, blob: new Blob([o.xml], { type: 'application/xml' }) };
      },
      async release(id, receiptIds) {
        for (const p of ['payments.write', 'receipts.read'] as const) await gate(p, 'write');
        return db.transaction(() => {
          const st = db.state;
          const o = paymentOrderOf(st, id);
          const items = o.items.filter((i) => receiptIds.includes(i.receiptId));
          if (!items.length) throw new ApiError('validation', 'Bitte mindestens eine Zahlung wählen.');
          if (paymentOrderOut(st, o).items.some((i) => receiptIds.includes(i.receiptId) && i.paid)) throw new ApiError('conflict', 'Eine bezahlte Rechnung lässt sich nicht zurücknehmen.');
          for (const i of items.filter((x) => !x.releasedAt)) {
            i.releasedAt = now();
            audit('receipt', i.receiptId, 'update', `${i.number} aus Zahlungsdatei ${o.fileName} zurückgenommen`);
          }
          return paymentOrderOut(st, o);
        });
      },
    },
    /* Regel 133: dieselbe Zusammenstellung wie das Backend; Dateiinhalte gibt es hier nur für Dateien dieser Sitzung */
    bookkeeping: {
      async yearZip(year) {
        for (const p of ['payments.read', 'receipts.read', 'files.read'] as const) await gate(p, 'read');
        if (!Number.isInteger(year) || year < 2000 || year > 2100) throw new ApiError('validation', 'Bitte ein Jahr wählen.');
        const st = db.state;
        const recs = st.collections.receipts.filter((r) => !r.deletedAt).map((r) => withAssigned(st, r));
        const accounts = st.collections.bankAccounts;
        const budget = user().permissions.includes('budget.read') ? budgetContext(st) : null;
        const { entries } = await yearArchive({
          year,
          receipts: recs,
          transactions: st.collections.transactions.filter((t) => !t.deletedAt),
          accounts,
          contactName: (id) => contactName(st, id),
          proof: { receipts: new Map(recs.map((r) => [r.id, r])), ownIbans: new Set(accounts.map((a) => cleanIban(a.iban)).filter(Boolean)), exempt: budget ? exemptPayments(budget.transactions, budget.items) : new Set() },
          ...receiptSource(st),
        });
        return { fileName: yearArchiveName(year), blob: new Blob([(await writeZip(entries)) as BlobPart], { type: 'application/zip' }) };
      },
      async settings() {
        await claudeGate('read');
        return accountingDto();
      },
      async saveSettings(input) {
        await claudeGate('write');
        const cur = accountingState().settings;
        if (cur.version !== input.expectedVersion) throw new ApiError('conflict', 'Die Einstellungen wurden inzwischen geändert. Bitte neu laden.');
        const errs = accountingIssues(input, cur.bexio.secretConfigured);
        if (errs.length) throw new ApiError('validation', 'Bitte Eingaben prüfen.', errs);
        const { bexioClientId, bexioClientSecret, expectedVersion, ...rest } = structuredClone(input);
        db.state.accounting!.settings = { ...rest, bexio: { ...cur.bexio, clientId: bexioClientId, secretConfigured: cur.bexio.secretConfigured || !!bexioClientSecret }, version: expectedVersion + 1 };
        audit('settings', '00000000-0000-0000-0000-000000000005', 'update', 'Buchhaltung geändert');
        db.persist();
        return accountingDto();
      },
      async status(year) {
        for (const p of ['payments.read', 'receipts.read'] as const) await gate(p, 'read');
        const x = accountingSource(year, 'new');
        const { items, notes } = accountingItems(x);
        const s = accountingState().settings;
        return { program: s.program, ready: accountingReady(s), open: items.length, done: accountingState().done.filter((d) => d.kind === 'receipt' && d.program === s.program && Number(d.bookedOn.slice(0, 4)) === year).length, notes };
      },
      async exportFile(year, scope) {
        for (const p of ['payments.read', 'receipts.read', 'files.read'] as const) await gate(p, 'read');
        await gate('receipts.write', 'write');
        const x = accountingSource(year, scope);
        const program = accountingState().settings.program;
        if (!program || program === 'bexio' || !accountingReady(accountingState().settings)) throw new ApiError('validation', 'Zuerst unter Einstellungen → Buchhaltung die Konten eintragen.');
        const numbered = accountingState().done.filter((d) => d.program === 'abacus');
        const abacus = program === 'abacus' ? await abacusArchive({ ...x, contacts: new Map(db.state.collections.contacts.map((c) => [c.id, c])), knownPartners: new Map(Object.entries(accountingState().partners ?? {})), knownNumbers: new Map(numbered.flatMap((d) => (d.number ? [[d.id, d.number] as const] : []))) }) : null;
        const { entries, items, payments } = abacus ? { ...abacus, payments: [] } : await bananaArchive(x);
        if (!entries.length) throw new ApiError('validation', 'Für dieses Jahr gibt es nichts Neues zu übergeben.');
        const at = now();
        const st = accountingState();
        const add = (kind: 'receipt' | 'payment', id: string, gross: number, bookedOn: string) => (st.done = [...st.done.filter((d) => d.id !== id || d.program !== program), { program, kind, id, gross, bookedOn, at, number: abacus?.numbers.get(id) }]);
        if (abacus) st.partners = { ...st.partners, ...Object.fromEntries(abacus.partners) };
        for (const i of items) add('receipt', i.receipt.id, receiptTotals(i.receipt).gross, i.bookedOn);
        for (const p of payments) add('payment', p.transaction.id, p.transaction.amount, p.transaction.bookingDate);
        db.persist();
        return { fileName: accountingFileName(program, year, at.slice(0, 10)), blob: new Blob([(await writeZip(entries)) as BlobPart], { type: 'application/zip' }) };
      },
      /* nie eine echte Verbindung */
      bexioConnect: () => Promise.reject(new ApiError('unavailable', 'In der Vorschau gibt es keine Verbindung zu bexio.')),
      bexioDisconnect: async () => (await claudeGate('write'), accountingDto()),
      bexioTransfer: () => Promise.reject(new ApiError('unavailable', 'In der Vorschau gibt es keine Verbindung zu bexio.')),
    },
    /* Belegeingang (Frontend Edition): Verwaltung echt, Abruf simuliert – nie eine echte Verbindung */
    senders: {
      overview: async () => (await gate('settings.manage', 'read'), senderOverview()),
      async save(id, input) {
        await gate('settings.manage', 'write');
        const { v, cur } = senderInput(id, input);
        const st = sendersState();
        if ((cur?.version ?? 0) !== v.expectedVersion) throw new ApiError('conflict', 'Das Konto wurde inzwischen geändert. Bitte neu laden.');
        if (st.accounts.some((a) => a.id !== id && a.label.toLowerCase() === v.label.toLowerCase())) throw new ApiError('conflict', 'Ein Konto mit dieser Bezeichnung gibt es schon.', [{ field: 'label', message: 'Schon vergeben.' }]);
        if (id && st.choice.newsletter === id && !isSesHost(v.smtpHost)) throw new ApiError('validation', NEWSLETTER_NEEDS_SES, [{ field: 'smtpHost', message: 'Der Newsletter braucht ein Konto bei Amazon SES.' }]);
        const { password, expectedVersion, ...rest } = v;
        const next: SenderAccount = { id: cur?.id ?? uuid(), version: expectedVersion + 1, ...rest, passwordConfigured: !!password || (!!rest.smtpUser && !!cur?.passwordConfigured) };
        db.transaction(() => {
          if (!cur && !st.choice.standard && !senderOverview().personal) (st.choice.standard = next.id), st.version++;
          st.accounts = cur ? st.accounts.map((a) => (a.id === id ? next : a)) : [...st.accounts, next];
          audit('settings', next.id, cur ? 'update' : 'create', `Absender-Konto ${next.label} (${next.fromAddress}) ${cur ? 'geändert' : 'angelegt'}`);
        });
        return structuredClone(next);
      },
      async remove(id) {
        await gate('settings.manage', 'write');
        const st = sendersState();
        const cur = st.accounts.find((a) => a.id === id);
        if (!cur) throw new ApiError('not_found', 'Konto nicht gefunden.');
        const text = { standard: 'Standard', reports: 'Berichte', alarms: 'Systemmeldungen und Alarme', shop: 'Online-Shop', newsletter: 'Newsletter' };
        const used = (Object.keys(text) as (keyof typeof text)[]).filter((k) => st.choice[k] === id).map((k) => text[k]);
        if (used.length) throw new ApiError('conflict', `Dieses Konto wird noch gebraucht für: ${used.join(', ')}. Wähle dort zuerst ein anderes.`);
        db.transaction(() => {
          st.accounts = st.accounts.filter((a) => a.id !== id);
          audit('settings', id, 'delete', `Absender-Konto ${cur.label} entfernt`);
        });
      },
      async test(id, input) {
        await gate('settings.manage', 'write');
        senderInput(id, input);
        return { sentTo: user().email };
      },
      async choose({ expectedVersion, ...choice }) {
        await gate('settings.manage', 'write');
        const st = sendersState();
        if (st.version !== expectedVersion) throw new ApiError('conflict', 'Die Absender wurden inzwischen geändert. Bitte neu laden.');
        for (const [k, id] of Object.entries(choice)) {
          const a = id ? st.accounts.find((x) => x.id === id) : null;
          if (id && !a) throw new ApiError('validation', 'Dieses Konto gibt es nicht mehr.', [{ field: k, message: 'Bitte neu wählen.' }]);
          if (a && k === 'newsletter' && !isSesHost(a.smtpHost)) throw new ApiError('validation', NEWSLETTER_NEEDS_SES, [{ field: k, message: 'Nur ein Konto bei Amazon SES.' }]);
        }
        db.transaction(() => {
          st.choice = { ...choice };
          st.version++;
          audit('settings', '00000000-0000-0000-0000-000000000002', 'update', 'E-Mail-Absender gewählt');
        });
        return senderOverview();
      },
    },
    receiptInboxes: {
      list: async () => (await gate('settings.manage', 'read'), structuredClone(db.state.receiptInboxes ?? []).sort((a, b) => a.label.localeCompare(b.label, 'de-CH'))),
      defaults: async () => (await gate('settings.manage', 'read'), { imapHost: '', imapPort: 993 }),
      async save(id, input) {
        await gate('settings.manage', 'write');
        const issues = receiptInboxIssues(input);
        if (issues.length) throw new ApiError('validation', issues[0]!.message, issues);
        const all = (db.state.receiptInboxes ??= []);
        const cur = id ? all.find((b) => b.id === id) : null;
        if (id && !cur) throw new ApiError('not_found', 'Postfach nicht gefunden.');
        if ((cur?.version ?? 0) !== input.expectedVersion) throw new ApiError('conflict', 'Das Postfach wurde inzwischen geändert. Bitte neu laden.');
        const host = input.imapHost.trim().toLowerCase();
        const moved = !cur || cur.imapHost !== host || cur.imapPort !== input.imapPort || cur.username !== input.username.trim();
        if (moved && !input.password) throw new ApiError('validation', 'Passwort des Postfachs angeben.', [{ field: 'password', message: 'Erforderlich.' }]);
        if (all.some((b) => b.id !== id && b.imapHost === host && b.username.toLowerCase() === input.username.trim().toLowerCase() && b.imapFolder === (input.imapFolder.trim() || 'INBOX')))
          throw new ApiError('conflict', 'Dieses Postfach ist schon eingetragen.', [{ field: 'username', message: 'Schon eingetragen.' }]);
        const { password, expectedVersion, ...rest } = input;
        void password;
        const next: ReceiptInbox = { id: cur?.id ?? uuid(), lastPollAt: cur?.lastPollAt ?? null, lastError: '', ...rest, label: rest.label.trim(), imapHost: host, imapFolder: rest.imapFolder.trim() || 'INBOX', username: rest.username.trim(), version: expectedVersion + 1, passwordConfigured: true };
        db.transaction(() => {
          db.state.receiptInboxes = cur ? all.map((b) => (b.id === id ? next : b)) : [...all, next];
          audit('settings', next.id, cur ? 'update' : 'create', `Belegeingang ${next.label} ${cur ? 'geändert' : 'angelegt'}`);
        });
        return structuredClone(next);
      },
      async remove(id) {
        await gate('settings.manage', 'write');
        const cur = db.state.receiptInboxes?.find((b) => b.id === id);
        if (!cur) throw new ApiError('not_found', 'Postfach nicht gefunden.');
        db.transaction(() => {
          db.state.receiptInboxes = db.state.receiptInboxes!.filter((b) => b.id !== id);
          audit('settings', id, 'delete', `Belegeingang ${cur.label} entfernt`);
        });
      },
    },
    inventory,
    devices,
    handovers,
    files: {
      ...files,
      async move(ids, folderId) {
        await gate('files.write', 'write');
        return db.transaction(() => {
          const folder = folderId ? (db.state.folders ?? []).find((f) => f.id === folderId) : null;
          if (folderId && !folder) throw new ApiError('validation', 'Ordner nicht gefunden.');
          const recs = ids.map((id) => db.state.collections.files.find((f) => f.id === id && !f.deletedAt));
          if (recs.some((r) => !r)) throw new ApiError('not_found', 'Eine Datei ist nicht mehr vorhanden.');
          let n = 0;
          for (const r of recs) {
            if (r!.folderId === folderId && (!folder || r!.area === folder.area)) continue;
            r!.folderId = folderId;
            // Verschieben in einen Ordner übernimmt dessen Bereich (Ablage)
            if (folder) r!.area = folder.area;
            r!.version++;
            r!.updatedAt = now();
            n++;
            audit('file', r!.id, 'update', folder ? `In Ordner „${folder.name}“ verschoben` : 'Auf oberste Ebene verschoben');
          }
          return n;
        });
      },
      async upload(file, meta, onProgress, signal) {
        await gate('files.write', 'write');
        if (file.size > 50 * 1024 * 1024) throw new ApiError('validation', `${file.name}: Datei ist grösser als 50 MB.`);
        if (/\.(exe|bat|cmd|sh|ps1|msi|com|scr|js|jar)$/i.test(file.name)) throw new ApiError('validation', `${file.name}: Dateityp ist aus Sicherheitsgründen nicht erlaubt.`);
        for (let p = 0; p <= 100; p += 20) {
          if (signal?.aborted) throw new ApiError('unavailable', 'Upload abgebrochen.');
          onProgress?.(p);
          await sleep(Math.max(40, db.controls.latency / 3));
        }
        if (signal?.aborted) throw new ApiError('unavailable', 'Upload abgebrochen.');
        const isImg = file.type.startsWith('image/');
        const isVid = file.type.startsWith('video/');
        const playable = isImg || PLAYABLE_VIDEO.test(file.type);
        if (meta.id && db.state.collections.files.some((f) => f.id === meta.id)) throw new ApiError('conflict', `${file.name}: Datei mit dieser ID existiert bereits.`);
        const saved = await files.save({
          data: {
            name: file.name,
            mimeType: file.type || 'application/octet-stream',
            sizeBytes: file.size,
            area: meta.area ?? (isImg ? 'images' : isVid ? 'videos' : 'files'),
            folderId: meta.folderId ?? null,
            tagIds: meta.tagIds ?? [],
            links: meta.links ?? [],
            uploadedAt: now(),
            modifiedAt: now(),
            previewUrl: playable && typeof URL !== 'undefined' && 'createObjectURL' in URL ? URL.createObjectURL(file) : null,
            revision: 1,
            documentTypeId: meta.documentTypeId ?? null,
            correspondent: meta.correspondent ?? '',
            documentDate: meta.documentDate ?? null,
            description: meta.description ?? '',
          },
        });
        // G37: Wiederherstellung mit fester ID; Inhalt für spätere Exporte in der Sitzung behalten
        const id = meta.id ?? saved.id;
        const row = db.state.collections.files.find((f) => f.id === saved.id)!;
        row.id = id;
        mockFileContent.set(id, file);
        scheduleMockText(id);
        db.persist();
        return { ...saved, id };
      },
      async content(id) {
        await gate('files.read', 'read');
        const f = db.state.collections.files.find((x) => x.id === id && !x.deletedAt);
        if (!f) throw new ApiError('not_found', 'Datei nicht gefunden.');
        const kept = mockFileContent.get(id);
        if (kept) return kept;
        if (f.previewUrl) return await (await fetch(f.previewUrl)).blob();
        throw new ApiError('not_found', `${f.name}: In der Frontend Edition ist kein Dateiinhalt vorhanden (nur Metadaten).`);
      },
      /* 6.4 Versionen wie Backend: früherer Inhalt bleibt (in der Sitzung) erhalten, höchstens 20 frühere Versionen */
      async replaceContent(id, file, expectedVersion, onProgress, signal) {
        await gate('files.write', 'write');
        if (file.size > 50 * 1024 * 1024) throw new ApiError('validation', `${file.name}: Datei ist grösser als 50 MB.`);
        for (let p = 0; p <= 100; p += 25) {
          if (signal?.aborted) throw new ApiError('unavailable', 'Upload abgebrochen.');
          onProgress?.(p);
          await sleep(Math.max(30, db.controls.latency / 4));
        }
        return replaceMockContent(id, expectedVersion, file, file.type || null, (n) => `Neue Version ${n} hochgeladen`);
      },
      async revisions(id) {
        await gate('files.read', 'read');
        const f = db.state.collections.files.find((x) => x.id === id && !x.deletedAt);
        if (!f) throw new ApiError('not_found', 'Datei nicht gefunden.');
        const old = db.state.fileRevisions?.[id] ?? [];
        const last = old[old.length - 1];
        return [
          { revision: f.revision, current: true, mimeType: f.mimeType, sizeBytes: f.sizeBytes, createdAt: last?.replacedAt ?? f.uploadedAt, createdByName: last?.replacedByName ?? 'Testbenutzer' },
          ...[...old].reverse().map(({ replacedAt: _a, replacedByName: _b, ...r }) => ({ ...r, current: false })),
        ];
      },
      async revisionContent(id, revision) {
        await gate('files.read', 'read');
        const r = db.state.fileRevisions?.[id]?.find((x) => x.revision === revision);
        if (!r) throw new ApiError('not_found', 'Version nicht gefunden.');
        const kept = mockFileContent.get(`${id}@${revision}`);
        if (!kept) throw new ApiError('not_found', 'In der Frontend Edition ist der Inhalt dieser Version nicht mehr vorhanden (nur Metadaten).');
        return kept;
      },
      async restoreRevision(id, revision, expectedVersion) {
        await gate('files.write', 'write');
        const r = db.state.fileRevisions?.[id]?.find((x) => x.revision === revision);
        if (!r) throw new ApiError('not_found', 'Version nicht gefunden.');
        const kept = mockFileContent.get(`${id}@${revision}`) ?? null;
        return replaceMockContent(id, expectedVersion, kept, r.mimeType, (n) => `Version ${revision} wiederhergestellt (neue Version ${n})`, r.sizeBytes);
      },
      async processing(id) {
        await gate('files.read', 'read');
        const f = db.state.collections.files.find((x) => x.id === id && !x.deletedAt);
        if (!f) throw new ApiError('not_found', 'Datei nicht gefunden.');
        return mockProcessing(f);
      },
      async reprocess(id, forceOcr) {
        await gate('files.write', 'write');
        const f = db.state.collections.files.find((x) => x.id === id && !x.deletedAt);
        if (!f) throw new ApiError('not_found', 'Datei nicht gefunden.');
        scheduleMockText(id, !!forceOcr);
        audit('file', id, 'update', forceOcr ? 'Texterkennung erzwungen' : 'Erneut verarbeiten');
        db.persist();
        return mockProcessing(f);
      },
      /** Ohne Server gibt es keinen Virenschutz */
      async releaseVirus() {
        await gate('files.write', 'write');
        throw new ApiError('conflict', 'Diese Datei ist nicht gesperrt.');
      },
    },
    /* Claude für Websites (simuliert): Anthropic wird nie angesprochen */
    claude: {
      async settings() {
        await claudeGate('read');
        return { ...claudeState(), monthUsedUsd: generationCost() };
      },
      async saveSettings(input) {
        await claudeGate('write');
        const st = claudeState();
        if (st.version !== input.expectedVersion) throw new ApiError('conflict', 'Die Einstellungen wurden inzwischen geändert. Bitte neu laden.');
        const errs = claudeSettingsIssues(input, st.apiKeyConfigured, !!st.termsAccepted);
        if (errs.length) throw new ApiError('validation', 'Bitte Eingaben prüfen.', errs);
        db.state.claude = { enabled: input.enabled, apiKeyConfigured: input.clearApiKey ? false : !!input.apiKey || st.apiKeyConfigured, model: input.model, runLimitUsd: input.runLimitUsd, monthLimitUsd: input.monthLimitUsd, termsAccepted: st.termsAccepted ?? (input.acceptTerms ? { at: now(), by: user().displayName } : null), version: st.version + 1 };
        audit('settings', '00000000-0000-0000-0000-000000000004', 'update', 'Claude für Websites gespeichert');
        db.persist();
        return { ...claudeState(), monthUsedUsd: generationCost() };
      },
      async check() {
        await claudeGate('write');
        if (!claudeState().apiKeyConfigured) throw new ApiError('validation', 'Zuerst einen API-Schlüssel speichern.');
        return { model: claudeState().model };
      },
    },
    netscan: {
      async overview() {
        await gate('files.read', 'read');
        if (user().role !== 'admin') throw new ApiError('forbidden', 'Nur für die Administration.');
        return { networks: [], older: [] };
      },
    },
    netscans,
    webscans,
    sitescans,
    mailscans,
    scanConsents: {
      async revoke() {
        await gate('files.write', 'write');
        throw new ApiError('not_found', 'Einverständnis nicht gefunden.');
      },
    },
    /* 8.5 SMS (simuliert): SMSly wird nie angesprochen; Regeln wie Backend (Versandkennung, Tätigkeit beim Kontakt) */
    sms: {
      async settings() {
        await gate('contacts.read', 'read');
        return structuredClone(smsState().settings);
      },
      async saveSettings(input) {
        await gate('settings.manage', 'write');
        const errs = smsSettingsIssues(input);
        if (errs.length) throw new ApiError('validation', 'Bitte Eingaben prüfen.', errs);
        const st = smsState();
        if (st.settings.version !== input.expectedVersion) throw new ApiError('conflict', 'Die SMS-Einstellungen wurden inzwischen geändert. Bitte neu laden.');
        const keyed = input.clearApiKey ? false : !!input.apiKey?.trim() || st.settings.apiKeyConfigured;
        st.settings = { sender: input.sender.trim(), apiKeyConfigured: keyed, configured: keyed && !!input.sender.trim(), version: st.settings.version + 1 };
        audit('settings', '00000000-0000-0000-0000-000000000001', 'update', 'SMS-Einstellungen gespeichert');
        db.persist();
        return structuredClone(st.settings);
      },
      async check() {
        await gate('settings.manage', 'write');
        if (!smsState().settings.configured) throw new ApiError('validation', 'Zuerst API-Schlüssel und Absender speichern.');
        return { credits: 500 };
      },
      async send(input) {
        await gate('contacts.write', 'write');
        const errs = smsSendIssues(input);
        if (errs.length) throw new ApiError('validation', 'Bitte Eingaben prüfen.', errs);
        const st = smsState();
        const prev = st.messages.find((m) => m.key === input.idempotencyKey);
        if (prev) {
          if (prev.recipient !== input.recipient || prev.message !== input.message) throw new ApiError('conflict', 'Diese Versandkennung wurde bereits für eine andere Nachricht verwendet.');
          const { key: _k, userId: _u, ...dto } = prev;
          return structuredClone(dto);
        }
        if (!st.settings.configured) throw new ApiError('unavailable', 'SMS ist noch nicht eingerichtet (Einstellungen → SMS).');
        const msg = { id: uuid(), createdAt: now(), recipient: input.recipient, message: input.message, state: 'accepted' as const, purpose: 'manual' as const, providerId: String(100000 + st.messages.length), error: null, contactId: input.contactId ?? null, userName: user().displayName, key: input.idempotencyKey, userId: user().id };
        st.messages.unshift(msg);
        audit('sms', msg.id, 'create', `SMS an ${input.recipient}: vom Anbieter angenommen`);
        const c = input.contactId ? db.state.collections.contacts.find((x) => x.id === input.contactId) : undefined;
        if (c) {
          c.activities.unshift({ id: uuid(), service: '', product: '', durationHours: 0, info: `SMS an ${input.recipient}: ${input.message}`.slice(0, 2000), date: zoneDay(), time: zoneTime(), billable: false, billed: false, source: 'sms', articleId: null });
          c.version++;
          c.updatedAt = now();
        }
        db.persist();
        const { key: _k, userId: _u, ...dto } = msg;
        return structuredClone(dto);
      },
      async outbox() {
        await gate('contacts.read', 'read');
        const admin = user().role === 'admin';
        return structuredClone(smsState().messages.filter((m) => admin || m.userId === user().id).slice(0, 200).map(({ key: _k, userId: _u, ...m }) => m));
      },
    },
    /* Online-Shop (simuliert): nur Einstellungen, Schaufenster braucht den Server */
    /* Payrexx (simuliert): Schlüssel nur als „hinterlegt“; Prüfung und Zahlungslink brauchen den Server */
    payrexx: {
      async settings() {
        await gate('settings.manage', 'read');
        const st = shopState().settings;
        return { instance: db.state.settings.receiptPrint?.payrexxInstance ?? '', configured: st.payrexxConfigured, lookAndFeel: shopState().look ?? '', webhookUrl: st.payrexxWebhookUrl, version: st.version };
      },
      async saveSecret(input) {
        await gate('settings.manage', 'write');
        const st = shopState();
        if (input.secret.length > 200 || /[\s\u0000-\u001f]/.test(input.secret.trim())) throw new ApiError('validation', 'Payrexx-API-Schlüssel ungültig.', [{ field: 'secret', message: 'API-Schlüssel ungültig.' }]);
        if (st.settings.version !== input.version) throw new ApiError('conflict', 'Die Einstellungen wurden inzwischen geändert. Bitte neu laden.');
        st.settings = { ...st.settings, payrexxConfigured: input.secret.trim() !== '', version: st.settings.version + 1 };
        audit('settings', user().id, 'update', input.secret.trim() ? 'Payrexx-API-Schlüssel gesetzt' : 'Payrexx-API-Schlüssel entfernt');
        db.persist();
        return this.settings();
      },
      async saveLook(input) {
        await gate('settings.manage', 'write');
        const st = shopState();
        const look = input.lookAndFeel.trim();
        if (!PAYREXX_LOOK_RE.test(look)) throw new ApiError('validation', PAYREXX_LOOK_ERROR, [{ field: 'lookAndFeel', message: PAYREXX_LOOK_ERROR }]);
        if (st.settings.version !== input.version) throw new ApiError('conflict', 'Die Einstellungen wurden inzwischen geändert. Bitte neu laden.');
        st.look = look;
        st.settings = { ...st.settings, version: st.settings.version + 1 };
        audit('settings', user().id, 'update', look ? 'Payrexx Look & Feel gesetzt' : 'Payrexx Look & Feel entfernt');
        db.persist();
        return this.settings();
      },
      async check() {
        await gate('settings.manage', 'write');
        throw new ApiError('unavailable', 'Die Verbindung zu Payrexx lässt sich nur mit dem Server prüfen.');
      },
      async link() {
        return { api: false, url: null };
      },
    },
    shop: {
      // Bestellungen gibt es nur mit dem Backend (das Schaufenster läuft nicht gegen den Mock)
      async order() {
        await gate('receipts.read', 'read');
        throw new ApiError('not_found', 'Zu diesem Beleg gibt es keine Bestellung.');
      },
      async setDelivered() {
        await gate('receipts.write', 'write');
        throw new ApiError('not_found', 'Zu diesem Beleg gibt es keine Bestellung.');
      },
      async settings() {
        await gate('settings.manage', 'read');
        return structuredClone(shopState().settings);
      },
      async saveSettings(input) {
        await gate('settings.manage', 'write');
        const st = shopState();
        const errs: FieldError[] = [];
        if (!Number.isInteger(input.paymentDays) || input.paymentDays < 0 || input.paymentDays > 120) errs.push({ field: 'paymentDays', message: 'Zahlungsfrist 0 bis 120 Tage.' });
        if (input.enabled && !input.senderUserId) errs.push({ field: 'senderUserId', message: 'Bitte wählen.' });
        if (errs.length) throw new ApiError('validation', 'Bitte Eingaben prüfen.', errs);
        if (st.settings.version !== input.version) throw new ApiError('conflict', 'Die Shop-Einstellungen wurden inzwischen geändert. Bitte neu laden.');
        const payrexxConfigured = input.payrexxSecret === undefined ? st.settings.payrexxConfigured : input.payrexxSecret.trim() !== '';
        st.settings = { ...st.settings, enabled: input.enabled, senderUserId: input.senderUserId, paymentDays: input.paymentDays, payrexxConfigured, version: st.settings.version + 1 };
        audit('settings', user().id, 'update', 'Online-Shop-Einstellungen gespeichert');
        db.persist();
        return structuredClone(st.settings);
      },
    },
    /* 8.5 Alarmierung (simuliert): Regeln wie Backend; Monitoring-Eingang nur mit Server */
    alarms: {
      async settings() {
        await gate('settings.manage', 'read');
        const from = senderOverview();
        const acc = from.accounts.find((a) => a.id === (from.choice.alarms ?? from.choice.standard));
        return { ...structuredClone(alarmState().settings), mailSenderName: acc?.label ?? from.personal?.name ?? null };
      },
      async saveSettings(input) {
        await gate('settings.manage', 'write');
        const st = alarmState();
        const email = input.email.trim();
        const phone = input.phone.trim() ? (smsNumber(input.phone) ?? input.phone.trim()) : '';
        const errs: FieldError[] = [];
        if (email && !/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(email)) errs.push({ field: 'email', message: 'Bitte eine gültige E-Mail-Adresse eingeben.' });
        if (phone && !SMS_NUMBER_RE.test(phone)) errs.push({ field: 'phone', message: 'Mobiltelefonnummer im internationalen Format eingeben, z. B. +41791234567.' });
        if (errs.length) throw new ApiError('validation', 'Bitte Eingaben prüfen.', errs);
        if (st.settings.version !== input.expectedVersion) throw new ApiError('conflict', 'Die Alarm-Einstellungen wurden inzwischen geändert. Bitte neu laden.');
        st.settings = { email, phone, mailSenderName: st.settings.mailSenderName, version: st.settings.version + 1 };
        audit('settings', '00000000-0000-0000-0000-000000000002', 'update', 'Alarmempfänger gespeichert');
        db.persist();
        return structuredClone(st.settings);
      },
      async test(channel) {
        await gate('settings.manage', 'write');
        const st = alarmState();
        const last = st.lastTest?.[channel] ?? 0;
        if (Date.now() - last < 30_000) throw new ApiError('conflict', 'Bitte 30 Sekunden bis zum nächsten Test warten.');
        (st.lastTest ??= {})[channel] = Date.now();
        const recipient = channel === 'email' ? st.settings.email : st.settings.phone;
        if (!recipient) return { state: 'not_configured' as const, error: channel === 'email' ? 'Kein E-Mail-Empfänger hinterlegt.' : 'Keine Mobilnummer hinterlegt.' };
        if (channel === 'sms' && !smsState().settings.configured) return { state: 'not_configured' as const, error: 'SMS ist nicht eingerichtet (Einstellungen → SMS).' };
        return { state: 'accepted' as const, error: null };
      },
      async keys() {
        await gate('settings.manage', 'read');
        return structuredClone(alarmState().keys);
      },
      async createKey(label, source) {
        await gate('settings.manage', 'write');
        const clean = label.replace(/[\u0000-\u001f\u007f]/g, '').trim();
        if (!clean || clean.length > 80) throw new ApiError('validation', 'Bezeichnung (1–80 Zeichen) ist erforderlich.', [{ field: 'label', message: 'Bezeichnung ist erforderlich.' }]);
        if (!isAlarmSource(source)) throw new ApiError('validation', 'Unbekannte Quelle.', [{ field: 'source', message: 'Unbekannte Quelle.' }]);
        const bytes = crypto.getRandomValues(new Uint8Array(32));
        const key = `cmxa_${btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`;
        const item = { id: uuid(), label: clean, source, createdAt: now(), lastUsedAt: null };
        alarmState().keys.unshift(item);
        audit('alarm_key', item.id, 'create', `Alarm-Schlüssel „${clean}“ (${source}) erstellt`);
        db.persist();
        return { item: structuredClone(item), key };
      },
      async revokeKey(id) {
        await gate('settings.manage', 'write');
        const st = alarmState();
        const k = st.keys.find((x) => x.id === id);
        if (!k) throw new ApiError('not_found', 'Alarm-Schlüssel nicht gefunden.');
        st.keys = st.keys.filter((x) => x.id !== id);
        audit('alarm_key', id, 'delete', `Alarm-Schlüssel „${k.label}“ widerrufen`);
        db.persist();
      },
      async incidents() {
        await gate('settings.manage', 'read');
        return [];
      },
    },
    /* 8.5 Fernwartung (simuliert): kein RustDesk-Server in der Frontend Edition */
    remoteSupport: {
      async info() {
        await gate('tickets.read', 'read');
        return { configured: true, host: 'remote.example.invalid', publicKey: 'U2ltdWxpZXJ0ZXJTY2hsdWVzc2VsRnVlckN4bU9uZTA=', serverActive: null, simulated: true };
      },
    },
    hostSecurity: {
      // Offene Ports liest nur der Server
      async ports(serverId) {
        await gate('servers.read', 'read');
        return { serverId, ports: [] };
      },
      async decidePort() {
        throw new ApiError('not_found', 'Dieser Port ist auf dem Server nicht (mehr) offen.');
      },
      async ticketPorts() {
        return null;
      },
      async status(serverId) {
        await gate('servers.read', 'read');
        hsWork();
        const at = hsState().checked[serverId] ?? null;
        const domains = domainsOf(serverId).map((i) => {
          const p = hsState().policies[i.id];
          return { domain: i.domain, wafMode: (p?.appliedVersion ? p.policy.wafMode : 'detection') as HostSecurity['domains'][number]['wafMode'], geo: p?.appliedVersion && p.policy.geoMode !== 'off' ? `${p.policy.geoMode}:${p.policy.geoCountries.join(',')}` : 'off', imported: true };
        });
        const known = !!at;
        const v = (x: string) => (known ? x : 'unknown');
        return {
          checkedAt: at, caddy: v('active'), coraza: v('installed'), geoip: v('installed'), cmxLayout: v('writable'), crowdsec: v('active'), crowdsecBouncers: known ? 1 : null,
          wazuh: v('active'), wazuhConnection: v('connected'), wazuhFim: v('enabled'), firewall: v('active'), sshPasswordAuth: v('no'), sshRootLogin: v('no'),
          securityUpdates: known ? 3 : null, rebootRequired: known ? false : null, sudo: known ? true : null, geoDbAt: known ? now() : null,
          domains: known ? domains : [],
          events: known ? [{ at: now(), domain: domains[0]?.domain ?? null, ruleId: 941100, message: 'XSS Attack Detected via libinjection (simuliert)', uri: '/?s=<script>' }] : [],
          decisions: known ? [{ value: '203.0.113.7', scope: 'Ip', origin: 'crowdsec', scenario: 'crowdsecurity/http-probing', duration: '3h12m' }] : [],
          error: null, effectiveness: 'unverified', own: false,
        };
      },
      // Reparaturen gibt es nur auf dem eigenen CMX-Server mit Reparatur-Dienst – in der Vorschau nicht
      async actions() {
        await gate('servers.read', 'read');
        return { available: false, reason: null, runs: [] };
      },
      async runAction() {
        await hsAdmin('servers.write');
        throw new ApiError('validation', 'Reparaturen sind nur auf dem eigenen CMX-Server möglich.');
      },
      async refresh(serverId) {
        await hsAdmin('servers.write');
        hsAccess(serverId);
        const j = hsJob(serverId, 'security_status');
        db.persist();
        return hsOut(j);
      },
      async jobs(serverId) {
        await gate('servers.read', 'read');
        hsWork();
        return hsState().jobs.filter((j) => j.serverId === serverId && !(['security_status', 'containers'].includes(j.action) && j.state === 'succeeded')).slice(0, 20).map(hsOut);
      },
      async job(id) {
        await gate('servers.read', 'read');
        hsWork();
        const j = hsState().jobs.find((x) => x.id === id);
        if (!j) throw new ApiError('not_found', 'Auftrag nicht gefunden.');
        return hsOut(j);
      },
      async cancel(id) {
        await hsAdmin('servers.write');
        const j = hsState().jobs.find((x) => x.id === id);
        if (!j || j.state !== 'queued') throw new ApiError('conflict', 'Der Auftrag läuft bereits oder ist abgeschlossen.');
        Object.assign(j, { state: 'cancelled', finishedAt: now() });
        db.persist();
        return hsOut(j);
      },
      async containers(serverId) {
        await gate('servers.read', 'read');
        hsWork();
        return hsState().checked[`c:${serverId}`] && !hsState().started.includes(serverId) ? [{ ...MOCK_CONTAINER, observedAt: hsState().checked[`c:${serverId}`]! }] : [];
      },
      async refreshContainers(serverId) {
        await hsAdmin('servers.write');
        hsAccess(serverId);
        hsState().checked[`c:${serverId}`] = now();
        const j = hsJob(serverId, 'containers');
        db.persist();
        return hsOut(j);
      },
      async previewRepair(serverId, containerId) {
        await hsAdmin('servers.write');
        hsAccess(serverId);
        if (containerId !== MOCK_CONTAINER.containerId) throw new ApiError('not_found', 'Container nicht (mehr) als gestoppt bekannt. Bitte neu lesen.');
        const start = new Date(Date.now());
        const end = new Date(start.getTime() + 5 * 60_000);
        return { intentHash: await sha256(`repair|${serverId}|${containerId}|${start.toISOString()}`), effects: `Startet den gestoppten Container „${MOCK_CONTAINER.name}“ (Compose-Projekt ${MOCK_CONTAINER.project}, Dienst ${MOCK_CONTAINER.service}) – simuliert.`, steps: [`docker inspect ${containerId.slice(0, 12)} – Abbild muss übereinstimmen`, `docker start ${containerId.slice(0, 12)}`, 'Zustand nach 5 Sekunden prüfen (laufend, ggf. gesund)'], window: { start: start.toISOString(), end: end.toISOString() } };
      },
      async repair(serverId, containerId, window, intentHash, requestKey) {
        await hsAdmin('servers.write');
        const prev = hsState().jobs.find((j) => j.requestKey === requestKey);
        if (prev) return hsOut(prev);
        if ((await sha256(`repair|${serverId}|${containerId}|${window.start}`)) !== intentHash) throw new ApiError('conflict', 'Der Reparaturplan hat sich geändert. Bitte neu vorbereiten.');
        const j = hsJob(serverId, 'container_start', requestKey, window.end);
        j.label += ` ${containerId.slice(0, 12)}`;
        audit('server', serverId, 'update', 'Host-Reparatur freigegeben (simuliert)');
        db.persist();
        return hsOut(j);
      },
      async site(instanceId) {
        await gate('instances.read', 'read');
        hsWork();
        const inst = db.state.collections.instances.find((x) => x.id === instanceId && !x.deletedAt);
        if (!inst) throw new ApiError('not_found', 'Instanz nicht gefunden.');
        const p = hsState().policies[instanceId] ?? { policy: structuredClone(DEFAULT_SITE_POLICY), wafStage: 0, version: 0, appliedVersion: null, appliedAt: null };
        const at = inst.serverId ? hsState().checked[inst.serverId] : null;
        return {
          ...structuredClone(p),
          domain: inst.domain,
          observed: at ? { domain: inst.domain, wafMode: p.appliedVersion ? wafEffective(p.policy, 0).mode : 'detection', geo: p.appliedVersion && p.policy.geoMode !== 'off' ? `${p.policy.geoMode}:${p.policy.geoCountries.join(',')}` : 'off', imported: true } : null,
        };
      },
      async savePolicy(instanceId, policy, expectedVersion) {
        await hsAdmin('instances.write');
        const clean: SiteSecurityPolicy = { ...policy, geoCountries: policy.geoCountries.map((c) => c.trim().toUpperCase()), exclusions: policy.exclusions.map((x) => ({ ruleId: Number(x.ruleId), exactPath: x.exactPath.trim(), reason: x.reason.trim() })) };
        const errs = sitePolicyIssues(clean);
        if (errs.length) throw new ApiError('validation', 'Bitte Eingaben prüfen.', errs);
        const cur = hsState().policies[instanceId];
        if ((cur?.version ?? 0) !== expectedVersion) throw new ApiError('conflict', 'Die Richtlinie wurde inzwischen geändert. Bitte neu laden.');
        hsState().policies[instanceId] = { policy: clean, wafStage: 0, version: (cur?.version ?? 0) + 1, appliedVersion: cur?.appliedVersion ?? null, appliedAt: cur?.appliedAt ?? null };
        audit('instance', instanceId, 'update', `Sicherheitsrichtlinie gespeichert: WAF ${WAF_MODE_TEXT[clean.wafMode]}, GeoBlocking ${GEO_MODE_TEXT[clean.geoMode]}`);
        db.persist();
        return structuredClone(hsState().policies[instanceId]!);
      },
      async previewPolicy(instanceId) {
        await hsAdmin('instances.write');
        const inst = db.state.collections.instances.find((x) => x.id === instanceId && !x.deletedAt);
        if (!inst?.serverId) throw new ApiError('validation', 'Der Instanz ist kein Server zugeordnet.');
        hsAccess(inst.serverId);
        const p = hsState().policies[instanceId];
        if (!p) throw new ApiError('validation', 'Zuerst die Richtlinie speichern.');
        return {
          intentHash: await sha256(JSON.stringify(['waf_apply', instanceId, p.version])),
          effects: `Wendet die gespeicherte Richtlinie (Fassung ${p.version}) für ${inst.domain} auf dem Server an (simuliert).`,
          steps: [`Datei /etc/caddy/cmx/${inst.domain}.caddy schreiben (vorherige Fassung wird gesichert)`, `WAF (Coraza mit OWASP CRS): ${WAF_MODE_TEXT[p.policy.wafMode]}`, `GeoBlocking: ${GEO_MODE_TEXT[p.policy.geoMode]}${p.policy.geoCountries.length ? ` (${p.policy.geoCountries.join(', ')})` : ''}`, 'caddy reload – lehnt Caddy die Konfiguration ab, wird die vorherige Datei wiederhergestellt'],
          window: null,
        };
      },
      async applyPolicy(instanceId, intentHash, requestKey) {
        await hsAdmin('instances.write');
        const prev = hsState().jobs.find((j) => j.requestKey === requestKey);
        if (prev) return hsOut(prev);
        const inst = db.state.collections.instances.find((x) => x.id === instanceId && !x.deletedAt)!;
        const p = hsState().policies[instanceId];
        if (!p || (await sha256(JSON.stringify(['waf_apply', instanceId, p.version]))) !== intentHash) throw new ApiError('conflict', 'Die Richtlinie wurde inzwischen geändert. Bitte die Vorschau neu öffnen.');
        const j = hsJob(inst.serverId!, 'waf_apply', requestKey);
        Object.assign(p, { appliedVersion: p.version, appliedAt: now() });
        db.persist();
        return hsOut(j);
      },
    },
    wordpress: (() => {
      /** simulierter Zustand: ein Plugin mit bekannter Sicherheitslücke, Update behebt sie */
      const wpInst = (id: Id) => {
        const inst = db.state.collections.instances.find((x) => x.id === id && !x.deletedAt);
        if (!inst) throw new ApiError('not_found', 'Instanz nicht gefunden.');
        if (!isWordPress(inst.application)) throw new ApiError('validation', 'Nur für WordPress-Instanzen.');
        return inst;
      };
      const wpOf = (id: Id): WpSite => {
        const inst = wpInst(id);
        const all = (db.state.wordpress ??= {});
        return (all[id] ??= {
          instanceId: id,
          domain: inst.domain,
          checkedAt: now(),
          error: null,
          core: '6.7.1',
          coreUpdate: null,
          php: '8.3.14',
          db: '11.4.4-MariaDB',
          admins: 2,
          debugDisplay: false,
          oidc: false,
          diskBytes: 182_000_000,
          plugins: [
            { kind: 'plugin', slug: 'akismet', name: 'Akismet Anti-spam', version: '5.3.5', active: true, update: null },
            { kind: 'plugin', slug: 'contact-form-7', name: 'Contact Form 7', version: '5.9.0', active: true, update: '5.9.8' },
          ],
          themes: [{ kind: 'theme', slug: 'twentytwentyfour', name: 'Twenty Twenty-Four', version: '1.3', active: true, update: null }],
          errors24h: { fatal: 0, total: 0, recent: [] },
          health: { home: 200, login: 200, ms: 180, errorPage: false, php: true },
          vulnerabilities: [{ kind: 'plugin', slug: 'contact-form-7', version: '5.9.0', title: 'Contact Form 7 < 5.9.5 – Open Redirect (simuliert)', cve: 'CVE-2024-4704', cvss: 6.1, severity: 'medium', fixedIn: '5.9.5', link: 'https://www.cve.org/CVERecord?id=CVE-2024-4704', firstSeenAt: now() }],
          scan: null,
          runs: [],
          reportEmail: '',
          visual: [],
          backups: { count: 14, latest: now() },
          reports: [],
        });
      };
      const out = (id: Id) => structuredClone(wpOf(id));
      const run = (id: Id, kind: WpRun['kind'], summary: string, steps: WpRun['steps'], snapshot: string | null = null): { runId: Id } => {
        const r: WpRun = { id: uuid(), kind, state: 'ok', summary, startedAt: now(), finishedAt: now(), snapshot, visualDiff: kind === 'update' ? 0.4 : null, steps, error: null };
        wpOf(id).runs.unshift(r);
        return { runId: r.id };
      };
      return {
        async site(id) {
          await gate('instances.read', 'read');
          return out(id);
        },
        async refresh(id) {
          await hsAdmin('instances.write');
          wpOf(id).checkedAt = now();
          db.persist();
          return out(id);
        },
        async update(id, input) {
          await hsAdmin('instances.write');
          const s = wpOf(id);
          const slugs = new Set(input.plugins ?? []);
          if (!input.core && !slugs.size && !input.themes?.length) throw new ApiError('validation', 'Nichts zum Aktualisieren gewählt.');
          for (const p of s.plugins) if (slugs.has(p.slug) && p.update) [p.version, p.update] = [p.update, null];
          s.vulnerabilities = s.vulnerabilities.filter((v) => !slugs.has(v.slug));
          s.visual = [{ path: '/', diff: 0.4 }];
          const snap = `update-${now().replace(/\D/g, '').slice(0, 14)}`;
          const r = run(id, 'update', `Update: ${slugs.size} Plugin(s)`, [
            { step: 'before', state: 'ok', msg: 'Startseite 200, Anmeldung 200 (simuliert)' },
            { step: 'backup', state: 'ok', msg: snap },
            { step: 'plugins', state: 'ok', msg: [...slugs].join(', ') },
            { step: 'after', state: 'ok', msg: 'Startseite 200, Anmeldung 200' },
            { step: 'shots_after', state: 'ok', msg: 'Keine sichtbaren Unterschiede (höchstens 0.4 %)' },
          ], snap);
          audit('instance', id, 'update', 'Sicheres Update (simuliert)');
          db.persist();
          return r;
        },
        async restore(id, snapshot) {
          await hsAdmin('instances.write');
          if (!wpOf(id).runs.some((r) => r.snapshot === snapshot)) throw new ApiError('not_found', 'Sicherung nicht gefunden.');
          const r = run(id, 'restore', `Zurückspielen: Stand vor ${snapshot.slice(7, 15)}`, [{ step: 'rollback', state: 'ok', msg: 'Zurückgespielt (simuliert)' }], snapshot);
          db.persist();
          return r;
        },
        async scan(id) {
          await hsAdmin('instances.write');
          wpOf(id).scan = { checkedAt: now(), coreModified: [], pluginModified: [], uploadsPhp: [], patterns: [], clamav: [], clamavNote: '' };
          const r = run(id, 'scan', 'Malware-Prüfung: nichts gefunden', [{ step: 'core', state: 'ok', msg: 'Alle Core-Dateien unverändert' }]);
          db.persist();
          return r;
        },
        async login(id) {
          await hsAdmin('instances.write');
          const s = wpOf(id);
          const setup = !s.oidc;
          s.oidc = true;
          db.persist();
          return { url: `https://${s.domain}/wp-login.php?force_redirect=1&redirect_to=${encodeURIComponent(`https://${s.domain}/wp-admin/`)}`, setup };
        },
        async setReportEmail(id, email) {
          await hsAdmin('instances.write');
          const e = email.trim();
          if (e && !EMAIL_SIMPLE_RE.test(e)) throw new ApiError('validation', 'Ungültige E-Mail-Adresse.', [{ field: 'reportEmail', message: 'Gültige E-Mail-Adresse, z. B. info@kunde.ch.' }]);
          wpOf(id).reportEmail = e;
          db.persist();
          return out(id);
        },
        async report() {
          await hsAdmin('instances.write');
          throw new ApiError('unavailable', 'Berichte entstehen nur mit dem echten Server.');
        },
        async overview() {
          await gate('instances.read', 'read');
          const sites = Object.values(db.state.wordpress ?? {}).filter((s) => db.state.collections.instances.some((i) => i.id === s.instanceId && !i.deletedAt));
          return { sites: sites.length, vulnerable: sites.filter((s) => s.vulnerabilities.length).length, vulnerabilities: sites.reduce((n, s) => n + s.vulnerabilities.length, 0), updates: sites.reduce((n, s) => n + wpUpdateCount(s), 0), vulnerableIds: sites.filter((s) => s.vulnerabilities.length).map((s) => s.instanceId), updateIds: sites.filter((s) => wpUpdateCount(s)).map((s) => s.instanceId) };
        },
        async template() {
          await gate('instances.read', 'read');
          return structuredClone(db.state.wpTemplate ?? DEFAULT_WP_TEMPLATE);
        },
        async saveTemplate(t) {
          await hsAdmin('instances.write');
          const issues = wpTemplateIssues(t);
          if (issues.length) throw new ApiError('validation', issues[0]!.message, issues);
          db.state.wpTemplate = structuredClone(t);
          db.persist();
          return structuredClone(t);
        },
        async searchPlugins(q) {
          await hsAdmin('instances.write');
          // simuliertes Verzeichnis wordpress.org
          const all = [
            { slug: 'elementor', name: 'Elementor Website Builder', version: '3.26.0', activeInstalls: 10_000_000 },
            { slug: 'wp-seopress', name: 'SEOPress', version: '8.4', activeInstalls: 300_000 },
            { slug: 'fluent-smtp', name: 'FluentSMTP', version: '2.2.80', activeInstalls: 400_000 },
            { slug: 'fluentform', name: 'Fluent Forms', version: '5.2.8', activeInstalls: 500_000 },
            { slug: 'fluent-crm', name: 'FluentCRM', version: '2.9.30', activeInstalls: 40_000 },
            { slug: 'contact-form-7', name: 'Contact Form 7', version: '6.0.2', activeInstalls: 10_000_000 },
          ];
          const n = q.trim().toLowerCase();
          return n.length < 2 ? [] : all.filter((p) => p.slug.includes(n) || p.name.toLowerCase().includes(n));
        },
      } satisfies CmxApi['wordpress'];
    })(),
    platform: {
      async overview() {
        await gate('servers.read', 'read');
        platformWork();
        db.persist();
        return { services: platformState().services.map(svcDto), workerSeenAt: platformState().workerSeenAt, canManage: user().role === 'admin', simulated: true };
      },
      async sync() {
        await platformAdmin();
        audit('platform', '00000000-0000-0000-0000-000000000072', 'update', 'Dienste aus der Installation übernommen (simuliert)');
        db.persist();
        return { services: platformState().services.map(svcDto), workerSeenAt: platformState().workerSeenAt, canManage: true, simulated: true };
      },
      async preview(id) {
        await gate('servers.read', 'read');
        const s = platformState().services.find((x) => x.id === id);
        if (!s) throw new ApiError('not_found', 'Dienst nicht gefunden.');
        return { intentHash: await mockIntent(s), serviceVersion: s.version, effects: `Liest den Zustand von „${s.name}“ (${s.endpoint}) über die in der Installation hinterlegte Adresse. Es wird nichts verändert; das Ergebnis meldet der Plattform-Worker.` };
      },
      async check(id, intentHash, requestKey) {
        await gate('servers.read', 'write');
        const p = platformState();
        const prev = p.actions.find((a) => a.actorId === user().id && a.requestKey === requestKey);
        if (prev) return actionOut(prev);
        const s = p.services.find((x) => x.id === id);
        if (!s) throw new ApiError('not_found', 'Dienst nicht gefunden.');
        if ((await mockIntent(s)) !== intentHash) throw new ApiError('conflict', 'Der Dienst wurde inzwischen geändert. Bitte die Prüfung neu vorbereiten.');
        const a = queueCheck(s.id, { requestKey });
        audit('platform', s.id, 'access', `Prüfung von „${s.name}“ eingeplant`);
        db.persist();
        return actionOut(a);
      },
      async actions() {
        await gate('servers.read', 'read');
        platformWork();
        db.persist();
        const admin = user().role === 'admin';
        return platformState().actions.filter((a) => a.actorId === user().id || (admin && a.grantId)).slice(0, 50).map(actionOut);
      },
      async cancel(id) {
        await gate('servers.read', 'write');
        const a = platformState().actions.find((x) => x.id === id && x.actorId === user().id);
        if (!a) throw new ApiError('not_found', 'Auftrag nicht gefunden.');
        if (a.state !== 'queued') throw new ApiError('conflict', 'Der Auftrag läuft bereits oder ist abgeschlossen.');
        Object.assign(a, { state: 'cancelled', finishedAt: now() });
        db.persist();
        return actionOut(a);
      },
      async previewRun() {
        await gate('servers.read', 'read');
        const list = platformState().services;
        return { previewHash: await sha256(`existing-services.health|${list.map((s) => `${s.id}:${s.version}`).sort().join(',')}`), serviceIds: list.map((s) => s.id), effects: `Plant je eine lesende Prüfung für ${list.length} Dienste (${list.map((s) => s.name).join(', ')}). Es wird nichts verändert.` };
      },
      async startRun(previewHash, serviceIds, requestKey) {
        await gate('servers.read', 'write');
        const p = platformState();
        const prev = p.runs.find((r) => r.actorId === user().id && r.requestKey === requestKey);
        if (prev) return runOut(prev);
        const hash = await sha256(`existing-services.health|${p.services.map((s) => `${s.id}:${s.version}`).sort().join(',')}`);
        if (hash !== previewHash || [...serviceIds].sort().join() !== p.services.map((s) => s.id).sort().join()) throw new ApiError('conflict', 'Die Dienste haben sich geändert. Bitte den Prüfablauf neu vorbereiten.');
        const run = { id: uuid(), actorId: user().id, requestKey, createdAt: now() };
        p.runs.unshift(run);
        for (const s of p.services) queueCheck(s.id, { runId: run.id, origin: `Prüfablauf · ${user().displayName}` });
        audit('platform', run.id, 'access', `Prüfablauf für ${p.services.length} Dienste eingeplant`);
        db.persist();
        return runOut(run);
      },
      async runs() {
        await gate('servers.read', 'read');
        platformWork();
        return platformState().runs.filter((r) => r.actorId === user().id).slice(0, 20).map(runOut);
      },
      async resumeRun(id) {
        await gate('servers.read', 'write');
        const run = platformState().runs.find((r) => r.id === id && r.actorId === user().id);
        if (!run) throw new ApiError('not_found', 'Prüfablauf nicht gefunden.');
        const r = runOut(run);
        if (!r.canResume) throw new ApiError('validation', 'Keine fehlgeschlagenen Schritte zum Wiederholen.');
        db.persist();
        return r;
      },
      async grants() {
        await platformAdmin();
        return platformState().grants.map(grantOut);
      },
      async createGrant(input) {
        await platformAdmin();
        const p = platformState();
        const prev = p.grants.find((g) => g.createdBy === user().id && g.requestKey === input.requestKey);
        if (prev) return { grant: grantOut(prev), token: null };
        const clean = { managerId: input.managerId.trim(), managerOrigin: input.managerOrigin.trim().toLowerCase().replace(/\/$/, ''), managerSubject: input.managerSubject.trim(), serviceId: input.serviceId };
        const errs = supportGrantIssues(clean);
        if (errs.length) throw new ApiError('validation', 'Bitte Eingaben prüfen.', errs);
        const s = p.services.find((x) => x.id === clean.serviceId);
        if (!s) throw new ApiError('not_found', 'Dienst nicht gefunden.');
        const token = Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, '0')).join('');
        const g = { id: uuid(), ...clean, serviceName: s.name, createdAt: now(), expiresAt: new Date(Date.now() + SUPPORT_GRANT_MINUTES * 60_000).toISOString(), lastUsedAt: null, state: 'active' as const, requestKey: input.requestKey, createdBy: user().id };
        p.grants.unshift(g);
        audit('platform', g.id, 'create', `Supportzugang für ${clean.managerId} (${clean.managerOrigin}) auf „${s.name}“ für ${SUPPORT_GRANT_MINUTES} Minuten freigegeben`);
        db.persist();
        return { grant: grantOut(g), token };
      },
      async revokeGrant(id) {
        await platformAdmin();
        const g = platformState().grants.find((x) => x.id === id);
        if (!g) throw new ApiError('not_found', 'Freigabe nicht gefunden.');
        g.state = 'revoked';
        db.persist();
        return grantOut(g);
      },
      async report() {
        await platformAdmin();
        const p = platformState();
        const to = new Date(Date.now());
        const from = new Date(to.getTime() - 24 * 3600_000);
        return {
          from: from.toISOString(),
          to: to.toISOString(),
          interpretation: 'Gespeicherte Prüfaufträge der letzten 24 Stunden (simuliert). Verfügbarkeit, SLA und eingesparte Arbeitszeit sind damit nicht gemessen.',
          items: p.services.map((s) => {
            const list = p.actions.filter((a) => a.serviceId === s.id);
            return { serviceId: s.id, serviceName: s.name, actions: list.length, succeeded: list.filter((a) => a.state === 'succeeded').length, failed: list.filter((a) => a.state === 'failed' || a.state === 'unknown_result').length, supportChecks: list.filter((a) => a.grantId).length, meanSeconds: list.some((a) => a.state === 'succeeded') ? 0 : null, state: shownState(s) };
          }),
        };
      },
      async reportCsv() {
        const r = await this.report();
        const q = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
        const rows = [['Dienst', 'Zustand', 'Aufträge', 'Bestätigt', 'Fehlgeschlagen/unklar', 'Über Supportzugang', 'Mittlere Dauer (s)', 'Von', 'Bis'], ...r.items.map((i) => [i.serviceName, PLATFORM_STATE_TEXT[i.state], i.actions, i.succeeded, i.failed, i.supportChecks, i.meanSeconds ?? '', r.from, r.to])];
        return { filename: 'cmx-plattformnachweise.csv', content: '\ufeff' + rows.map((l) => l.map(q).join(';')).join('\r\n') + '\r\n' };
      },
    },
    /* 7.1 Terminal (simuliert): ohne Termix kein echtes SSH; Freigabe, Prüfsumme und Protokoll wie Backend */
    terminal: {
      async status() {
        await gate('servers.read', 'read');
        return { configured: true, publicUrl: 'https://terminal.example.invalid', simulated: !db.controls.terminal };
      },
      async open(kind, id) {
        const t = await terminalTarget(kind, id);
        audit('server', t.server.id, 'access', 'Terminal in Termix geöffnet (simuliert)');
        db.persist();
        return { url: 'https://terminal.example.invalid/?view=terminal&hostId=1#cmx-server', hostId: 1 };
      },
      async snippets(kind) {
        await gate('snippets.read', 'read');
        return structuredClone(
          db.state.collections.snippets
            .filter((x) => !x.deletedAt && !x.archived && (x.scope === 'general' || x.scope === kind) && snippetExecutable(x.content))
            .sort((a, b) => a.name.localeCompare(b.name, 'de')),
        );
      },
      async execute(kind, id, snippetId, contentSha256) {
        const t = await terminalTarget(kind, id);
        await gate('snippets.read', 'write');
        const sn = db.state.collections.snippets.find((x) => x.id === snippetId && !x.deletedAt && !x.archived);
        if (!sn) throw new ApiError('not_found', 'Snippet nicht gefunden.');
        if (sn.scope !== 'general' && sn.scope !== kind) throw new ApiError('validation', 'Das Snippet gehört nicht zu diesem Ziel.');
        if (!snippetExecutable(sn.content)) throw new ApiError('validation', 'Das Snippet ist leer, zu lang oder enthält Steuerzeichen.');
        const digest = await sha256(sn.content);
        if (digest !== contentSha256) throw new ApiError('conflict', 'Das Snippet wurde inzwischen geändert. Bitte den aktuellen Inhalt prüfen und erneut freigeben.');
        const execution: SnippetExecution = {
          id: uuid(), snippetId: sn.id, snippetName: sn.name, objectType: kind, objectId: id, serverId: t.server.id, state: 'prepared', exitCode: null,
          contentSha256: digest, createdAt: now(), startedAt: null, finishedAt: null, actorName: user().displayName,
        };
        (db.state.snippetExecutions ??= []).unshift(execution);
        audit(kind, id, 'update', `Snippet „${sn.name}“ zur Ausführung freigegeben (SHA-256 ${digest.slice(0, 12)}…)`);
        db.persist();
        return { execution: structuredClone(execution), url: '' };
      },
      async execution(id) {
        await gate('servers.read', 'read');
        const x = (db.state.snippetExecutions ?? []).find((e) => e.id === id);
        if (!x) throw new ApiError('not_found', 'Ausführung nicht gefunden.');
        // Simulation: beim ersten Abfragen beendet; Exit-Code 0, ausser das Snippet endet mit „exit N“
        if (x.state === 'prepared' || x.state === 'running') {
          const exitCode = Number(/(?:^|\n)exit (\d{1,3})\s*$/.exec(db.state.collections.snippets.find((s) => s.id === x.snippetId)?.content ?? '')?.[1] ?? 0);
          Object.assign(x, { state: exitCode ? 'failed' : 'succeeded', exitCode, startedAt: x.startedAt ?? now(), finishedAt: now() });
          audit(x.objectType, x.objectId, 'update', `Snippet „${x.snippetName}“: ${x.state} (Exit-Code ${exitCode})`);
          db.persist();
        }
        return structuredClone(x);
      },
      async executions(kind, id) {
        await gate('servers.read', 'read');
        return structuredClone((db.state.snippetExecutions ?? []).filter((e) => e.objectType === kind && e.objectId === id).slice(0, 20));
      },
    },
    /* 6.4 Anwendungspasswörter (simuliert): Passwort nur bei der Erstellung, WebDAV selbst nur mit Server */
    appPasswords: {
      async list() {
        await gate('files.read', 'read');
        return structuredClone((db.state.appPasswords ?? []).filter((p) => p.userId === user().id).map(({ userId: _u, ...p }) => p)).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      },
      async create(label) {
        await gate('files.read', 'write');
        const clean = label.replace(/[\u0000-\u001f\u007f]/g, '').trim();
        if (!clean || clean.length > 80) throw new ApiError('validation', 'Bezeichnung (1–80 Zeichen) ist erforderlich.', [{ field: 'label', message: 'Bezeichnung ist erforderlich.' }]);
        const mine = (db.state.appPasswords ?? []).filter((p) => p.userId === user().id);
        if (mine.length >= 20) throw new ApiError('conflict', 'Höchstens 20 Anwendungspasswörter je Benutzer. Bitte ein nicht mehr benötigtes widerrufen.');
        const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
        const bytes = crypto.getRandomValues(new Uint8Array(25));
        const password = Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('').match(/.{5}/g)!.join('-');
        const item = { id: uuid(), label: clean, createdAt: now(), lastUsedAt: null };
        (db.state.appPasswords ??= []).push({ ...item, userId: user().id });
        audit('app_password', item.id, 'create', `Anwendungspasswort „${clean}“ erstellt`);
        db.persist();
        return { item, password, username: user().email };
      },
      async revoke(id) {
        await gate('files.read', 'write');
        const list = db.state.appPasswords ?? [];
        const i = list.findIndex((p) => p.id === id && p.userId === user().id);
        if (i < 0) throw new ApiError('not_found', 'Anwendungspasswort nicht gefunden.');
        const [p] = list.splice(i, 1);
        audit('app_password', id, 'delete', `Anwendungspasswort „${p!.label}“ widerrufen`);
        db.persist();
      },
    },
    /* KI-Zugang (simuliert): Schlüssel nur bei der Erstellung, MCP selbst nur mit Server */
    /* Backup-Überwachung (simuliert): bereite Hosting-Server zeigen ihre Websites mit einer Sicherung von heute Nacht */
    siteBackups: {
      async server(serverId) {
        await gate('servers.read', 'read');
        const server = db.state.collections.servers.find((x) => x.id === serverId && !x.deletedAt);
        if (!server) throw new ApiError('not_found', 'Server nicht gefunden.');
        if (hostingState().servers[serverId]?.state !== 'ready') return { serverId, checkedAt: null, error: null, cron: null, sites: [] };
        const latest = new Date(Date.now() - 8 * 3600_000).toISOString();
        const sites = db.state.collections.instances
          .filter((i) => i.serverId === serverId && !i.deletedAt && i.domain)
          .map((i) => ({ domain: i.domain.toLowerCase(), type: /wordpress/i.test(i.application) ? ('wordpress' as const) : ('astro' as const), serverId, serverName: server.name, instanceId: i.id, instanceName: i.name, count: 14, latestAt: latest, bytes: 96_000_000, lastRunAt: latest, lastOk: true, lastError: null, ...siteBackupState({ latestAt: latest, lastOk: true, lastError: null, since: null }, Date.now()) }));
        return { serverId, checkedAt: new Date(Date.now() - 20 * 60_000).toISOString(), error: null, cron: true, sites };
      },
    },
    monitor: {
      async overview() {
        await gate('servers.read', 'read');
        const o = simulatedMonitorOverview();
        const fleet = simulatedFleetDetail(fleetHosts()).tile;
        return { ...o, tiles: o.tiles.map((t) => (t.key === 'fleet' ? fleet : t)) };
      },
      async detail(key) {
        await gate('servers.read', 'read');
        if (key === 'fleet') return simulatedFleetDetail(fleetHosts());
        return simulatedMonitorDetail(key);
      },
    },
    apiKeys: {
      async list() {
        await gate('files.read', 'read');
        return structuredClone((db.state.apiKeys ?? []).filter((k) => k.userId === user().id).map(({ userId: _u, ...k }) => k)).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      },
      async create(input) {
        await gate('files.read', 'write');
        const clean = input.label.replace(/[\u0000-\u001f\u007f]/g, '').trim();
        const errs = [];
        if (!clean || clean.length > 80) errs.push({ field: 'label', message: 'Bezeichnung (1–80 Zeichen) ist erforderlich.' });
        if (!API_KEY_SCOPES.includes(input.scope)) errs.push({ field: 'scope', message: 'Bitte Rechte wählen.' });
        if (input.expiresInDays !== null && (!Number.isInteger(input.expiresInDays) || input.expiresInDays < 1 || input.expiresInDays > 730)) errs.push({ field: 'expiresInDays', message: 'Gültigkeit 1–730 Tage oder unbegrenzt.' });
        if (errs.length) throw new ApiError('validation', 'Bitte Eingaben prüfen.', errs);
        if (input.scope !== 'read' && user().role !== 'admin') throw new ApiError('forbidden', 'Schlüssel mit Schreibrechten kann nur die Administration erstellen.');
        const mine = (db.state.apiKeys ?? []).filter((k) => k.userId === user().id);
        if (mine.length >= 10) throw new ApiError('conflict', 'Höchstens 10 API-Schlüssel je Benutzer. Bitte einen nicht mehr benötigten widerrufen.');
        const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
        const pick = (n: number) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => alphabet[b % alphabet.length]).join('');
        const p = pick(6);
        const token = `cmx_${p}_${pick(40)}`;
        const item = { id: uuid(), label: clean, scope: input.scope, prefix: `cmx_${p}`, expiresAt: input.expiresInDays ? new Date(Date.now() + input.expiresInDays * 86_400_000).toISOString() : null, createdAt: now(), lastUsedAt: null };
        (db.state.apiKeys ??= []).push({ ...item, userId: user().id });
        audit('api_key', item.id, 'create', `API-Schlüssel „${clean}“ (${input.scope}) erstellt`);
        db.persist();
        return { item, token };
      },
      async revoke(id) {
        await gate('files.read', 'write');
        const list = db.state.apiKeys ?? [];
        const i = list.findIndex((k) => k.id === id && k.userId === user().id);
        if (i < 0) throw new ApiError('not_found', 'API-Schlüssel nicht gefunden.');
        const [k] = list.splice(i, 1);
        audit('api_key', id, 'delete', `API-Schlüssel „${k!.label}“ widerrufen`);
        db.persist();
      },
    },
    vault: {
      folders: {
        async list(ownerId) {
          await gate('vault.read', 'read');
          const owner = ownerId ?? user().id;
          return structuredClone((db.state.vaultFolders ?? []).filter((f) => f.ownerUserId === owner).map(({ ownerUserId: _o, ...f }) => f)).sort((a, b) => a.name.localeCompare(b.name, 'de-CH'));
        },
        async save(f) {
          await gate('vault.write', 'write');
          if (!f.name.trim() || f.name.length > 120) throw new ApiError('validation', 'Ordnername (1–120 Zeichen) ist erforderlich.');
          const list = (db.state.vaultFolders ??= []);
          if (f.id) {
            const cur = list.find((x) => x.id === f.id && x.ownerUserId === user().id);
            if (!cur) throw new ApiError('validation', 'Ordner nicht gefunden.');
            Object.assign(cur, { name: f.name.trim(), parentId: f.parentId });
            db.persist();
            return { id: cur.id, name: cur.name, parentId: cur.parentId };
          }
          const n = { id: uuid(), name: f.name.trim(), parentId: f.parentId, ownerUserId: user().id };
          list.push(n);
          db.persist();
          return { id: n.id, name: n.name, parentId: n.parentId };
        },
        async remove(id) {
          await gate('vault.write', 'write');
          const list = db.state.vaultFolders ?? [];
          const gone = new Set([id]);
          for (let grew = true; grew; ) {
            grew = false;
            for (const f of list) if (f.parentId && gone.has(f.parentId) && !gone.has(f.id)) (gone.add(f.id), (grew = true));
          }
          db.state.vaultFolders = list.filter((f) => !gone.has(f.id));
          for (const v of db.state.vault) if (v.folderId && gone.has(v.folderId)) v.folderId = null;
          db.persist();
        },
        async move(ids, folderId) {
          await gate('vault.write', 'write');
          let n = 0;
          for (const v of db.state.vault) if (ids.includes(v.id) && v.ownerUserId === user().id) (v.folderId = folderId, n++);
          db.persist();
          return n;
        },
      },
      async list(ownerId) {
        await gate('vault.read', 'read');
        if (ownerId && ownerId !== user().id) {
          if (user().role !== 'admin') throw new ApiError('forbidden', 'Nur Admins dürfen fremde Tresore einsehen.');
          audit('vault', ownerId, 'access', 'Admin-Zugriff auf Tresor (Übersicht)');
        }
        const owner = ownerId ?? user().id;
        return structuredClone(db.state.vault.filter((v) => v.ownerUserId === owner).map(({ text: _t, contentB64: _c, ...v }) => v)).sort((a, b) => a.title.localeCompare(b.title, 'de-CH', { numeric: true }));
      },
      async getNote(id) {
        await gate('vault.read', 'read');
        const v = db.state.vault.find((x) => x.id === id && x.kind === 'note');
        if (!v) throw new ApiError('not_found', 'Notiz nicht gefunden.');
        const { contentB64: _c, ...rest } = v;
        return structuredClone({ ...rest, kind: 'note' as const, text: v.text ?? '' });
      },
      async saveNote(cmd) {
        await gate('vault.write', 'write');
        const e2e = cmd.data.e2e === true;
        // wie Backend: E2E nimmt nur Chiffretext an
        if (e2e) {
          const errs = [...(E2E_TOKEN_RE.test(cmd.data.title) ? [] : [{ field: 'title', message: 'Verschlüsselter Titel erwartet.' }]), ...(E2E_TOKEN_RE.test(cmd.data.text) ? [] : [{ field: 'text', message: 'Verschlüsselter Text erwartet.' }])];
          if (errs.length) throw new ApiError('validation', 'Bitte Eingaben prüfen.', errs);
          if (!db.state.vaultE2E?.[user().id]) throw new ApiError('validation', 'Zuerst den Ende-zu-Ende-Tresor einrichten.');
        } else if (!cmd.data.title.trim()) throw new ApiError('validation', 'Bitte Eingaben prüfen.', [{ field: 'title', message: 'Titel ist erforderlich.' }]);
        return db.transaction(() => {
          if (cmd.id) {
            const v = db.state.vault.find((x) => x.id === cmd.id);
            if (!v) throw new ApiError('not_found', 'Notiz nicht gefunden.');
            if (cmd.expectedVersion !== undefined && v.version !== cmd.expectedVersion) throw new ApiError('conflict', 'Der Eintrag wurde inzwischen geändert. Bitte neu laden.');
            if (!!v.e2e !== e2e) throw new ApiError('validation', 'Die Verschlüsselungsart einer Notiz kann nicht geändert werden.');
            Object.assign(v, { title: e2e ? cmd.data.title : cmd.data.title.trim(), text: e2e ? cmd.data.text : cleanLight(cmd.data.text), version: v.version + 1, updatedAt: now() });
            audit('vault', v.id, 'update', 'Tresornotiz geändert');
            return structuredClone({ ...v, kind: 'note' as const, text: v.text ?? '' });
          }
          const v = { id: uuid(), version: 1, kind: 'note' as const, title: e2e ? cmd.data.title : cmd.data.title.trim(), text: e2e ? cmd.data.text : cleanLight(cmd.data.text), ownerUserId: user().id, mimeType: null, sizeBytes: null, createdAt: now(), updatedAt: now(), e2e };
          db.state.vault.push(v);
          audit('vault', v.id, 'create', e2e ? 'Tresornotiz (Ende-zu-Ende) angelegt' : 'Tresornotiz angelegt');
          return structuredClone(v);
        });
      },
      async upload(file, onProgress, _signal, o) {
        await gate('vault.write', 'write');
        const e2e = !!o?.e2eTitle;
        if (file.size > 50 * 1024 * 1024) throw new ApiError('validation', `${file.name}: Datei ist grösser als 50 MB.`);
        if (e2e) {
          if (!E2E_TOKEN_RE.test(o!.e2eTitle!)) throw new ApiError('validation', 'Verschlüsselter Dateiname erwartet.');
          if (!db.state.vaultE2E?.[user().id]) throw new ApiError('validation', 'Zuerst den Ende-zu-Ende-Tresor einrichten.');
        } else if (/\.(exe|bat|cmd|sh|ps1|msi|com|scr|js|jar|vbs|hta|dll)$/i.test(file.name)) throw new ApiError('validation', `${file.name}: Dateityp ist aus Sicherheitsgründen nicht erlaubt.`);
        onProgress?.(0);
        const bytes = new Uint8Array(await file.arrayBuffer());
        if (e2e && !isE2EFile(bytes)) throw new ApiError('validation', 'Verschlüsselter Dateiinhalt erwartet.');
        let bin = '';
        for (const b of bytes) bin += String.fromCharCode(b);
        onProgress?.(100);
        return db.transaction(() => {
          const v = { id: uuid(), version: 1, kind: 'file' as const, title: e2e ? o!.e2eTitle! : file.name, ownerUserId: user().id, mimeType: e2e ? 'application/octet-stream' : file.type || 'application/octet-stream', sizeBytes: file.size, createdAt: now(), updatedAt: now(), contentB64: btoa(bin), e2e };
          db.state.vault.push(v);
          audit('vault', v.id, 'create', e2e ? 'Tresordatei (Ende-zu-Ende) hochgeladen' : 'Tresordatei hochgeladen');
          const { contentB64: _c, ...item } = v;
          return structuredClone(item);
        });
      },
      async download(id) {
        await gate('vault.read', 'read');
        const v = db.state.vault.find((x) => x.id === id && x.kind === 'file' && (x.ownerUserId === user().id || user().role === 'admin'));
        if (!v?.contentB64) throw new ApiError('not_found', 'Datei nicht gefunden.');
        return new Blob([Uint8Array.from(atob(v.contentB64), (c) => c.charCodeAt(0))], { type: 'application/octet-stream' });
      },
      async remove(id, expectedVersion) {
        await gate('vault.delete', 'write');
        db.transaction(() => {
          const v = db.state.vault.find((x) => x.id === id);
          if (!v) throw new ApiError('not_found', 'Eintrag nicht gefunden.');
          if (expectedVersion !== undefined && v.version !== expectedVersion) throw new ApiError('conflict', 'Der Eintrag wurde inzwischen geändert. Bitte neu laden.');
          db.state.vault = db.state.vault.filter((x) => x.id !== id);
          audit('vault', id, 'delete', v.kind === 'file' ? 'Tresordatei gelöscht' : 'Tresornotiz gelöscht');
        });
      },
      e2e: {
        async get() {
          await gate('vault.read', 'read');
          return structuredClone(db.state.vaultE2E?.[user().id] ?? null);
        },
        async save(setup, expectedVersion) {
          await gate('vault.write', 'write');
          if (!/^[A-Za-z0-9_-]{16,64}$/.test(setup.salt) || !/^[A-Za-z0-9_-]{40,200}$/.test(setup.wrappedKey) || !Number.isInteger(setup.iterations) || setup.iterations < 100_000) throw new ApiError('validation', 'Ungültige Tresor-Einrichtung.');
          return db.transaction(() => {
            const uid = user().id;
            const cur = db.state.vaultE2E?.[uid];
            if (cur && expectedVersion === undefined) throw new ApiError('conflict', 'Der Ende-zu-Ende-Tresor ist bereits eingerichtet.');
            if (cur && cur.version !== expectedVersion) throw new ApiError('conflict', 'Die Passphrase wurde inzwischen geändert. Bitte neu laden.');
            if (!cur && expectedVersion !== undefined) throw new ApiError('not_found', 'Kein Ende-zu-Ende-Tresor eingerichtet.');
            const next = { salt: setup.salt, iterations: setup.iterations, wrappedKey: setup.wrappedKey, version: cur ? cur.version + 1 : 1 };
            db.state.vaultE2E = { ...(db.state.vaultE2E ?? {}), [uid]: next };
            audit('vault', uid, 'update', cur ? 'Tresor-Passphrase geändert (Ende-zu-Ende)' : 'Ende-zu-Ende-Tresor eingerichtet');
            return structuredClone(next);
          });
        },
        async reset() {
          await gate('vault.delete', 'write');
          return db.transaction(() => {
            const uid = user().id;
            const removed = db.state.vault.filter((x) => x.ownerUserId === uid && x.e2e).length;
            db.state.vault = db.state.vault.filter((x) => !(x.ownerUserId === uid && x.e2e));
            const rest = { ...(db.state.vaultE2E ?? {}) };
            delete rest[uid];
            db.state.vaultE2E = rest;
            audit('vault', uid, 'delete', `Ende-zu-Ende-Tresor zurückgesetzt (${removed} Einträge gelöscht)`);
            return { removed };
          });
        },
      },
    },
    credentials: {
      ...credentialsBase,
      async reveal(id, purpose) {
        await gate('credentials.read', 'write');
        const c = db.state.collections.credentials.find((x) => x.id === id && !x.deletedAt);
        if (!c) throw new ApiError('not_found', 'Datensatz nicht gefunden.');
        audit('credential', id, 'access', `Passwort von „${c.title}“ ${purpose === 'copy' ? 'kopiert' : 'angezeigt'}`);
        db.persist();
        return { password: db.state.credentialSecrets[id] ?? '' };
      },
    },
    projects,
    tasks,
    appointments,
    timeEntries,
    workItems,
    services,
    tickets: {
      ...tickets,
      async timing(id) {
        await gate('tickets.read', 'read');
        const t = db.state.collections.tickets.find((x) => x.id === id && !x.deletedAt);
        if (!t || !accessOf(db.state, 'ticket', t)) throw new ApiError('not_found', 'Ticket nicht gefunden.');
        const h = structuredClone(ticketHistory(db.state, t));
        db.persist();
        return ticketTiming(t.createdAt, h, t.timeSpentMinutes, now());
      },
      // Rohdaten entstehen nur im Alarm-Eingang des Servers
      async raw(id) {
        await gate('tickets.read', 'read');
        const t = db.state.collections.tickets.find((x) => x.id === id && !x.deletedAt);
        if (!t || !accessOf(db.state, 'ticket', t)) throw new ApiError('not_found', 'Ticket nicht gefunden.');
        return null;
      },
    },
    servers,
    instances,
    snippets,
    sshKeys: {
      ...sshKeysBase,
      // Fingerprint wird „serverseitig“ berechnet, nie vom Client übernommen
      async save(cmd) {
        const r = parsePublicSshKey(cmd.data.publicKey);
        const fp = 'error' in r ? '' : await sshFingerprint(r.body);
        return sshKeysBase.save({ ...cmd, data: { ...cmd.data, fingerprint: fp } as typeof cmd.data });
      },
    },
    /* E-Mail-Versand: gleiche Prüfungen wie das Backend; die SMTP-Übergabe ist simuliert (sofort „An SMTP übergeben“). */
    mail: {
      async settings() {
        await gate('receipts.read', 'read');
        return mailSettingsOf(user().id);
      },
      async saveSettings(input) {
        await gate('receipts.write', 'write');
        const issues = mailSettingsIssues(input);
        if (issues.length) throw new ApiError('validation', issues[0]!.message, issues);
        const cur = db.state.mail?.[user().id];
        if ((cur?.version ?? 0) !== input.expectedVersion) throw new ApiError('conflict', 'Die Versandeinstellungen wurden inzwischen geändert. Bitte neu laden.');
        db.transaction(() => {
          db.state.mail = { ...(db.state.mail ?? {}) };
          db.state.mail[user().id] = {
            smtpHost: input.smtpHost.trim(),
            smtpPort: input.smtpPort,
            smtpTls: input.smtpTls,
            fromAddress: input.fromAddress.trim(),
            fromName: input.fromName.trim(),
            smtpUser: input.smtpUser,
            timezone: input.timezone,
            passwordConfigured: input.password ? true : input.clearPassword ? false : !!cur?.passwordConfigured,
            version: (cur?.version ?? 0) + 1,
          };
          audit('settings', user().id, cur ? 'update' : 'create', `E-Mail-Versand eingerichtet (${input.smtpHost || 'ohne Server'})`);
        });
        return mailSettingsOf(user().id);
      },
    },
    deliveries: {
      async list(receiptId) {
        await gate('receipts.read', 'read');
        settleDeliveries();
        return (db.state.deliveries ?? []).filter((d) => d.userId === user().id && d.receiptId === receiptId).map(publicDelivery);
      },
      async send(cmd) {
        await gate('receipts.write', 'write');
        const issues = sendIssues({ ...cmd, to: cmd.to.trim() });
        if (issues.length) throw new ApiError('validation', issues[0]!.message, issues);
        const fingerprint = JSON.stringify([cmd.receiptId, cmd.receiptVersion, cmd.to.trim(), cmd.subject, cmd.body, cmd.sendLocal ?? null, cmd.timezone ?? null, cmd.pdf.content.length, cmd.attachments.map((a) => [a.name, a.content.length])]);
        const prev = (db.state.deliveries ?? []).find((d) => d.userId === user().id && d.requestId === cmd.requestId);
        if (prev) {
          if (prev.fingerprint !== fingerprint) throw new ApiError('conflict', 'Diese Versandanfrage wurde bereits mit anderem Inhalt gestellt.');
          return publicDelivery(prev);
        }
        deliveryTarget(cmd.receiptId, cmd.receiptVersion);
        requireMail();
        const at = cmd.sendLocal ? localToUtc(cmd.sendLocal.slice(0, 10), cmd.sendLocal.slice(11), cmd.timezone!, true)! : null;
        if (at && at.getTime() < Date.now() - 60_000) throw new ApiError('validation', 'Der Versandtermin liegt in der Vergangenheit.', [{ field: 'sendLocal', message: 'Termin in der Zukunft wählen.' }]);
        const waits = !!at || !!cmd.delaySeconds;
        const d = {
          id: uuid(), userId: user().id, requestId: cmd.requestId, fingerprint, receiptId: cmd.receiptId, receiptVersion: cmd.receiptVersion, recipient: cmd.to.trim(), subject: cmd.subject, body: cmd.body,
          pdfName: cmd.pdf.name, attachments: cmd.attachments.map((a) => a.name), state: (waits ? 'pending' : 'accepted') as DeliveryState, scheduledAt: at?.toISOString() ?? null, acceptedAt: waits ? null : now(), createdAt: now(), attempts: waits ? 0 : 1, error: '', ruleId: null,
          ...(!at && cmd.delaySeconds ? { dueAt: new Date(Date.parse(now()) + cmd.delaySeconds * 1000).toISOString() } : {}),
        };
        db.transaction(() => {
          db.state.deliveries = [d, ...(db.state.deliveries ?? [])];
          audit('receipt', cmd.receiptId, 'export', `Versand ${at ? 'eingeplant' : 'beauftragt'} an ${d.recipient}: ${d.subject}`);
        });
        return publicDelivery(d);
      },
      async cancel(id) {
        await gate('receipts.write', 'write');
        settleDeliveries();
        const d = (db.state.deliveries ?? []).find((x) => x.id === id && x.userId === user().id);
        if (!d) throw new ApiError('not_found', 'Versandauftrag nicht gefunden.');
        if (d.state !== 'pending') throw new ApiError('conflict', `Nicht mehr abbrechbar (${DELIVERY_STATE_TEXT[d.state]}).`);
        db.transaction(() => {
          d.state = 'cancelled';
          audit('receipt', d.receiptId, 'update', 'Eingeplanten Versand abgebrochen');
        });
        return publicDelivery(d);
      },
      async rule(receiptId) {
        await gate('receipts.read', 'read');
        const r = (db.state.deliveryRules ?? []).find((x) => x.userId === user().id && x.receiptId === receiptId);
        return r ? publicRule(r) : null;
      },
      async saveRule(receiptId, input) {
        await gate('receipts.write', 'write');
        const issues = ruleIssues({ ...input, to: input.to.trim() });
        if (issues.length) throw new ApiError('validation', issues[0]!.message, issues);
        if (input.frequency === 'every5min' && user().role !== 'admin') throw new ApiError('validation', '„Alle 5 Minuten“ ist ein Test nur für die Administration.', [{ field: 'frequency', message: 'Nur für die Administration.' }]);
        const list = db.state.deliveryRules ?? [];
        const cur = list.find((x) => x.userId === user().id && x.receiptId === receiptId);
        if ((cur?.version ?? 0) !== input.expectedVersion) throw new ApiError('conflict', 'Der Versandplan wurde inzwischen geändert. Bitte neu laden.');
        if (input.frequency === 'never') {
          if (!cur) throw new ApiError('not_found', 'Kein Versandplan vorhanden.');
          db.transaction(() => {
            Object.assign(cur, { frequency: 'never', state: 'paused', nextAt: null, version: cur.version + 1 });
            audit('receipt', receiptId, 'update', 'Wiederkehrenden Versand gestoppt');
          });
          return publicRule(cur);
        }
        deliveryTarget(receiptId, input.receiptVersion);
        const mode = input.mode ?? 'resend';
        if (mode === 'invoice') {
          const t = db.state.collections.receipts.find((x) => x.id === receiptId);
          if (t?.area !== 'sales' || t?.type !== 'invoice') throw new ApiError('validation', 'Neue Rechnungen je Termin gehen nur aus einer Rechnung (Verkauf).', [{ field: 'mode', message: 'Nur bei Rechnungen.' }]);
        }
        requireMail();
        const next = nextOccurrence(input, new Date());
        if (!next) throw new ApiError('validation', 'Im gewählten Zeitraum liegt kein künftiger Versandtermin.', [{ field: 'endDate', message: 'Kein künftiger Termin.' }]);
        const pdfSha = [...new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', base64ToBytes(input.pdf.content) as BufferSource))].map((b) => b.toString(16).padStart(2, '0')).join('');
        const rule = {
          id: cur?.id ?? uuid(), userId: user().id, receiptId, receiptVersion: input.receiptVersion, version: (cur?.version ?? 0) + 1, frequency: input.frequency, mode, runs: 0, startDate: input.startDate, endDate: input.endDate, sendTime: input.sendTime, timezone: input.timezone,
          to: input.to.trim(), subject: input.subject, body: input.body, nextAt: next.toISOString(), lastAt: cur?.lastAt ?? null, state: 'active' as const, lastError: '', pdfSha256: pdfSha, attachments: input.attachments.map((a) => a.name),
        };
        db.transaction(() => {
          db.state.deliveryRules = [rule, ...list.filter((x) => x !== cur)];
          audit('receipt', receiptId, cur ? 'update' : 'create', `Wiederkehrender Versand (${input.frequency}) an ${rule.to} bestätigt`);
        });
        return publicRule(rule);
      },
      async online(receiptId) {
        await gate('receipts.read', 'read');
        settleDeliveries();
        const r = db.state.collections.receipts.find((x) => x.id === receiptId && !x.deletedAt);
        const sent = r && (r.status === 'sent' || r.status === 'accepted' || (db.state.deliveries ?? []).some((d) => d.receiptId === r.id && d.state === 'accepted'));
        return sent && isOnlineReceipt(r) ? { url: receiptPageUrl(window.location.origin, r.id), views: [] } : null;
      },
    },
    signing: {
      async status() {
        await gate('receipts.read', 'read');
        return signingStatus();
      },
      async renew() {
        await gate('settings.manage', 'write');
        const subtle = globalThis.crypto.subtle;
        const pair = (await subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: Uint8Array.of(1, 0, 1), hash: 'SHA-256' }, true, ['sign', 'verify'])) as CryptoKeyPair;
        const spki = new Uint8Array(await subtle.exportKey('spki', pair.publicKey));
        const own = db.state.collections.contacts.find((c) => c.isOwnCompany && !c.deletedAt);
        const cn = own ? contactListName(own) : 'CMX One';
        const country = pickMainAddress(own?.addresses ?? [])?.countryCode;
        const serial = globalThis.crypto.getRandomValues(new Uint8Array(16));
        serial[0] = serial[0]! & 0x7f;
        const notBefore = new Date(Date.now() - 60_000);
        const notAfter = new Date(notBefore);
        notAfter.setUTCFullYear(notAfter.getUTCFullYear() + 5);
        const crypto = webCrypto(pair.privateKey);
        const pkcs8 = await subtle.exportKey('pkcs8', pair.privateKey);
        const der = await createSelfSignedCertificate({ subject: { commonName: cn, organization: own ? cn : undefined, country }, spki, serial, notBefore, notAfter, crypto });
        const fp = [...(await crypto.sha256(der))].map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join(':');
        const prev = db.state.signing;
        db.transaction(() => {
          db.state.signing = { certB64: bytesToBase64(der), keyB64: bytesToBase64(new Uint8Array(pkcs8)), enabled: prev ? prev.enabled : true, subject: `${country ? `C=${country}, ` : ''}CN=${cn}`, serial: [...serial].map((b) => b.toString(16).padStart(2, '0')).join('').toUpperCase(), notBefore: notBefore.toISOString(), notAfter: notAfter.toISOString(), fingerprint: fp, createdAt: now() };
          audit('settings', 'signing', prev ? 'update' : 'create', `Signaturzertifikat ${prev ? 'erneuert' : 'erzeugt'} (${cn})`);
        });
        return signingStatus();
      },
      async setEnabled(enabled) {
        await gate('settings.manage', 'write');
        const s = db.state.signing;
        if (!s) throw new ApiError('validation', 'Zuerst ein Signaturzertifikat erzeugen.');
        db.transaction(() => {
          s.enabled = enabled;
          audit('settings', 'signing', 'update', `PDF-Signatur ${enabled ? 'eingeschaltet' : 'ausgeschaltet'}`);
        });
        return signingStatus();
      },
      async sign(pdf, info) {
        await gate('receipts.write', 'write');
        const s = db.state.signing;
        if (!s) throw new ApiError('validation', 'Noch kein Signaturzertifikat – bitte in den Einstellungen erzeugen.');
        if (!s.enabled) throw new ApiError('validation', 'Die PDF-Signatur ist ausgeschaltet.');
        if (new Date(s.notAfter) < new Date()) throw new ApiError('validation', 'Das Signaturzertifikat ist abgelaufen. Bitte erneuern.');
        const key = await globalThis.crypto.subtle.importKey('pkcs8', base64ToBytes(s.keyB64) as BufferSource, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
        try {
          const out = await signPdf(pdf, { certificate: base64ToBytes(s.certB64), crypto: webCrypto(key), reason: info.reason.slice(0, 200), signer: /CN=(.+)$/.exec(s.subject)?.[1] });
          audit('settings', 'signing', 'update', `PDF signiert: ${info.fileName}`);
          return out;
        } catch (e) {
          if (e instanceof PdfSignError) throw new ApiError('validation', e.message);
          throw e;
        }
      },
    },
    grants: {
      async list(entity, id) {
        await gate(`${GRANT_MODULE[entity]}.read`, 'read');
        grantTarget(entity, id, 'read');
        return structuredClone(db.state.grants?.[`${entity}:${id}`] ?? []);
      },
      async set(entity, id, grants) {
        await gate(`${GRANT_MODULE[entity]}.write`, 'write');
        return db.transaction(() => {
          const rec = grantTarget(entity, id, 'read');
          if (accessOf(db.state, entity, rec) !== 'manage') throw new ApiError('forbidden', 'Freigaben ändern verlangt die Stufe „Verwalten“.');
          if (grants.length > 200) throw new ApiError('validation', 'Höchstens 200 Freigaben.');
          if (new Set(grants.map((g) => `${g.subjectType}:${g.subjectId}`)).size !== grants.length) throw new ApiError('validation', 'Jeder Benutzer und jede Gruppe nur einmal.');
          for (const g of grants) {
            if (!GRANT_LEVELS.includes(g.level)) throw new ApiError('validation', 'Ungültige Freigabe.');
            if (g.subjectType === 'user' ? !users.some((u) => u.id === g.subjectId) : !db.state.lookups.some((l) => l.id === g.subjectId && l.type === 'project.group')) throw new ApiError('validation', g.subjectType === 'user' ? 'Benutzer nicht gefunden.' : 'Gruppe nicht gefunden.');
          }
          db.state.grants = { ...(db.state.grants ?? {}), [`${entity}:${id}`]: structuredClone(grants) };
          audit(entity, id, 'update', grants.length ? `Freigaben geändert: ${grants.map((g) => `${g.subjectType === 'group' ? 'Gruppe' : 'Benutzer'} ${GRANT_LEVEL_TEXT[g.level]}`).join(', ')}` : 'Freigaben entfernt (für alle sichtbar)');
          return structuredClone(grants);
        });
      },
    },
    groups: {
      async members(groupId) {
        await gate('projects.read', 'read');
        if (!db.state.lookups.some((l) => l.id === groupId && l.type === 'project.group')) throw new ApiError('not_found', 'Gruppe nicht gefunden.');
        return [...(db.state.groupMembers?.[groupId] ?? [])].sort();
      },
      async setMembers(groupId, userIds) {
        await gate('settings.manage', 'write');
        return db.transaction(() => {
          const g = db.state.lookups.find((l) => l.id === groupId && l.type === 'project.group');
          if (!g) throw new ApiError('not_found', 'Gruppe nicht gefunden.');
          const ids = [...new Set(userIds)];
          if (ids.some((id) => !users.some((u) => u.id === id))) throw new ApiError('validation', 'Benutzer nicht gefunden.');
          db.state.groupMembers = { ...(db.state.groupMembers ?? {}), [groupId]: ids };
          audit('lookup', groupId, 'update', `Gruppe „${g.label}“: ${ids.length} Mitglieder`);
          return [...ids].sort();
        });
      },
    },
    lookups: {
      async list(type) {
        await gate(null, 'read');
        return structuredClone(db.state.lookups.filter((l) => l.type === type && l.active).sort((a, b) => a.sortOrder - b.sortOrder || a.label.localeCompare(b.label, 'de-CH')));
      },
      async all() {
        await gate(null, 'read');
        return structuredClone(db.state.lookups);
      },
      async create(type, label, opts) {
        await gate('lookups.write', 'write');
        return db.transaction(() => {
          const n = normalizeLookupLabel(label);
          if (!n) throw new ApiError('validation', 'Bezeichnung ist erforderlich.');
          const category = statusCategory(type, opts?.category);
          const ex = db.state.lookups.find((l) => l.type === type && l.normalized === n);
          if (ex?.active) throw new ApiError('duplicate', `„${ex.label}“ existiert bereits.`);
          if (ex) {
            ex.active = true;
            audit('lookup', ex.id, 'update', `Auswahlwert „${ex.label}“ aktiviert`);
            return structuredClone(ex);
          }
          const lv: LookupValue = { id: uuid(), type, label: label.trim().replace(/\s+/g, ' '), normalized: n, sortOrder: 999, active: true, ...(category ? { category } : {}) };
          db.state.lookups.push(lv);
          audit('lookup', lv.id, 'create', `Auswahlwert „${lv.label}“ angelegt`);
          return lv;
        });
      },
      async rename(id, label) {
        await gate('lookups.write', 'write');
        return db.transaction(() => {
          const lv = db.state.lookups.find((l) => l.id === id);
          if (!lv) throw new ApiError('not_found', 'Auswahlwert nicht gefunden.');
          const n = normalizeLookupLabel(label);
          if (db.state.lookups.some((l) => l.id !== id && l.type === lv.type && l.normalized === n)) throw new ApiError('duplicate', 'Gleichwertiger Auswahlwert existiert bereits.');
          lv.label = label.trim();
          lv.normalized = n;
          audit('lookup', id, 'update', `Auswahlwert umbenannt in „${lv.label}“`);
          return structuredClone(lv);
        });
      },
      async update(id, patch) {
        await gate('lookups.write', 'write');
        return db.transaction(() => {
          const lv = db.state.lookups.find((l) => l.id === id);
          if (!lv) throw new ApiError('not_found', 'Auswahlwert nicht gefunden.');
          if (patch.label !== undefined) {
            const n = normalizeLookupLabel(patch.label);
            if (!n) throw new ApiError('validation', 'Bezeichnung ist erforderlich.');
            if (db.state.lookups.some((l) => l.id !== id && l.type === lv.type && l.normalized === n)) throw new ApiError('duplicate', 'Gleichwertiger Auswahlwert existiert bereits.');
            lv.label = patch.label.trim().replace(/\s+/g, ' ');
            lv.normalized = n;
          }
          if (patch.active !== undefined) lv.active = patch.active;
          // Grundbedeutung eines verwendeten Status bleibt (wie Backend)
          if (patch.category !== undefined && patch.category !== lv.category) {
            const cat = statusCategory(lv.type, patch.category);
            const used = (['projects', 'tasks', 'tickets'] as const).some((c) => (db.state.collections[c] as { statusId?: Id | null }[]).some((r) => r.statusId === id));
            if (used) throw new ApiError('conflict', 'Die Grundbedeutung eines verwendeten Status kann nicht geändert werden. Bitte einen neuen Status anlegen.');
            lv.category = cat ?? undefined;
          }
          if (patch.parentId !== undefined) {
            if (patch.parentId !== null) {
              if (lv.type !== 'inventory.subcategory') throw new ApiError('validation', 'Nur Unterkategorien gehören zu einer Kategorie.');
              if (db.state.lookups.find((l) => l.id === patch.parentId)?.type !== 'inventory.category') throw new ApiError('validation', 'Kategorie nicht gefunden.');
            }
            lv.parentId = patch.parentId;
          }
          if (patch.description !== undefined) {
            if (patch.description.length > 4000) throw new ApiError('validation', 'Beschreibung ist zu lang (höchstens 4000 Zeichen).');
            if (patch.description.trim() && !LOOKUP_DESCRIBED.includes(lv.type)) throw new ApiError('validation', 'Diese Nachschlagetabelle hat keine Beschreibungen.');
            lv.description = cleanLight(patch.description.trim());
          }
          if (patch.sortOrder !== undefined) {
            if (!Number.isInteger(patch.sortOrder) || patch.sortOrder < 0) throw new ApiError('validation', 'Ungültige Reihenfolge.');
            lv.sortOrder = patch.sortOrder;
          }
          audit('lookup', id, 'update', `Auswahlwert „${lv.label}“ geändert`);
          return structuredClone(lv);
        });
      },
      async usage() {
        await gate('lookups.write', 'read');
        // gleiche Bedeutung wie das Backend: Verweise aus nicht gelöschten Datensätzen
        const counts: Record<string, number> = {};
        const ids = new Set(db.state.lookups.map((l) => l.id));
        const walk = (v: unknown) => {
          if (typeof v === 'string') {
            if (ids.has(v)) counts[v] = (counts[v] ?? 0) + 1;
          } else if (Array.isArray(v)) v.forEach(walk);
          else if (v && typeof v === 'object') Object.values(v).forEach(walk);
        };
        for (const coll of Object.values(db.state.collections)) for (const rec of coll as unknown as { deletedAt?: string | null }[]) if (!rec.deletedAt) walk(rec);
        return counts;
      },
      async remove(id) {
        await gate('lookups.delete', 'write');
        db.transaction(() => {
          const lv = db.state.lookups.find((l) => l.id === id);
          if (!lv) throw new ApiError('not_found', 'Auswahlwert nicht gefunden.');
          const used = JSON.stringify(db.state.collections).includes(`"${id}"`);
          if (used) throw new ApiError('conflict', `„${lv.label}“ wird noch verwendet und kann nicht gelöscht werden.`);
          db.state.lookups = db.state.lookups.filter((l) => l.id !== id);
          audit('lookup', id, 'delete', `Auswahlwert „${lv.label}“ gelöscht`);
        });
      },
    },
    customFields: {
      list: async (module) => (await gate(null, 'read'), structuredClone(db.state.customFields.filter((f) => f.module === module).sort((a, b) => a.sortOrder - b.sortOrder))),
      async save(def) {
        await gate('settings.manage', 'write');
        return db.transaction(() => {
          if (!def.label.trim()) throw new ApiError('validation', 'Bezeichnung ist erforderlich.');
          const d = { ...def, id: def.id ?? uuid() };
          const i = db.state.customFields.findIndex((f) => f.id === d.id);
          if (i >= 0) db.state.customFields[i] = d;
          else db.state.customFields.push(d);
          return d;
        });
      },
      async remove(id) {
        await gate('settings.manage', 'write');
        db.transaction(() => {
          db.state.customFields = db.state.customFields.filter((f) => f.id !== id);
        });
      },
    },
    settings: {
      get: async () => (await gate(null, 'read'), structuredClone(db.state.settings)),
      async update(patch) {
        await gate('settings.manage', 'write');
        const rp = patch.receiptPrint;
        if (rp) {
          const bad = Object.entries(rp.types ?? {}).some(([t, v]) => !RECEIPT_TYPE_ORDER.includes(t as never) || !LETTER_PROFILES.some((p) => p.value === v?.profile) || typeof v?.footer !== 'string' || v.footer.length > 4000);
          if (bad || (rp.exemptNote ?? '').length > 20000 || (rp.terms ?? '').length > 20000) throw new ApiError('validation', 'Ungültige Druckvorlage.');
          // 3.6 Payrexx wie Server: Instanz normalisieren, Terminal-ID begrenzen
          if (rp.payrexxInstance !== undefined) {
            const inst = payrexxInstance(rp.payrexxInstance);
            if (inst === null) throw new ApiError('validation', PAYREXX_INSTANCE_ERROR, [{ field: 'receiptPrint.payrexxInstance', message: PAYREXX_INSTANCE_ERROR }]);
            patch = { ...patch, receiptPrint: { ...rp, payrexxInstance: inst } };
          }
          if (rp.payrexxTerminalId !== undefined) {
            if (!isValidPayrexxTerminalId(rp.payrexxTerminalId.trim())) throw new ApiError('validation', 'Ungültige Payrexx-Terminal-ID.', [{ field: 'receiptPrint.payrexxTerminalId', message: 'Höchstens 255 Zeichen ohne Steuerzeichen.' }]);
            patch = { ...patch, receiptPrint: { ...patch.receiptPrint!, payrexxTerminalId: rp.payrexxTerminalId.trim() } };
          }
        }
        if (patch.receiptMail) {
          const issues = receiptMailIssues(patch.receiptMail);
          if (issues.length) throw new ApiError('validation', issues[0]!.message, issues);
          const old = db.state.settings.receiptMail;
          patch = { ...patch, receiptMail: { types: { ...old.types, ...(patch.receiptMail.types ?? {}) }, signature: patch.receiptMail.signature === undefined ? old.signature : sanitizeMailHtml(patch.receiptMail.signature) } };
        }
        for (const [m, codes] of Object.entries(patch.moduleCountries ?? {})) {
          const msg = m in COUNTRY_MODULES ? checkCountrySelection(codes) : 'Ungültiger Fachbereich für die Länderauswahl.';
          if (msg) throw new ApiError('validation', msg, [{ field: `moduleCountries.${m}`, message: msg }]);
        }
        for (const [m, cur] of Object.entries(patch.moduleCurrencies ?? {})) {
          if ((m !== 'articles' && m !== 'receipts') || !currenciesFor(selectedCountries(db.state.settings.moduleCountries, m)).includes(cur))
            throw new ApiError('validation', 'Die Standardwährung muss zu einem Land der Länderauswahl gehören.', [{ field: `moduleCurrencies.${m}`, message: 'Währung nicht in der Länderauswahl.' }]);
        }
        const home = patch.defaultCountry;
        if (home !== undefined && !REGION_COUNTRIES.includes(home)) throw new ApiError('validation', 'Unbekanntes Land.', [{ field: 'defaultCountry', message: 'Bitte ein Land aus der Liste wählen.' }]);
        if (home !== undefined && home !== db.state.settings.defaultCountry) {
          const { currency, defaultCountries, moduleCountries } = withHomeCountry(home, db.state.settings.defaultCountries, selectedAll(db.state.settings.moduleCountries));
          patch = { defaultCurrency: currency, defaultCountries, moduleCountries, moduleCurrencies: { articles: currency, receipts: currency }, ...patch, timeZone: countryTimeZone(home) };
        }
        return db.transaction(() => {
          if (patch.moduleCurrencies) patch = { ...patch, moduleCurrencies: { ...{ articles: 'CHF', receipts: 'CHF' }, ...db.state.settings.moduleCurrencies, ...patch.moduleCurrencies } };
          if (patch.moduleCountries) patch = { ...patch, moduleCountries: { ...selectedAll(db.state.settings.moduleCountries), ...patch.moduleCountries } };
          const rpn = patch.receiptPrint;
          db.state.settings = { ...db.state.settings, ...patch, ...(rpn ? { receiptPrint: { ...db.state.settings.receiptPrint, ...rpn, types: { ...db.state.settings.receiptPrint.types, ...(rpn.types ?? {}) } } } : {}) };
          audit('settings', 'system', 'update', 'Systemeinstellungen geändert');
          return structuredClone(db.state.settings);
        });
      },
    },
    preferences: {
      get: async () => (await sleep(10), structuredClone(db.state.preferences)),
      async update(patch) {
        for (const [i, l] of (patch.favoriteLinks ?? []).entries()) {
          const issue = favoriteLinkIssue(l);
          if (issue) throw new ApiError('validation', issue, [{ field: `favoriteLinks.${i}`, message: issue }]);
        }
        if ((patch.favoriteLinks?.length ?? 0) > 50) throw new ApiError('validation', 'Höchstens 50 Lieblinks.');
        if (Object.values(patch.tileSizes ?? {}).some((v) => !TILE_SIZES.includes(v))) throw new ApiError('validation', 'Ungültige Kachelgrösse.');
        if (Object.values(patch.dashboardTiles ?? {}).some((v) => v.length > MAX_DASHBOARD_TILES)) throw new ApiError('validation', `Höchstens ${MAX_DASHBOARD_TILES} Kacheln je Dashboard.`);
        if (patch.favoriteLinks) patch = { ...patch, favoriteLinks: patch.favoriteLinks.map((l) => ({ id: l.id || uuid(), title: l.title.trim(), url: l.url })) };
        db.state.preferences = { ...db.state.preferences, ...patch };
        db.persist();
        return structuredClone(db.state.preferences);
      },
    },
    notifications: {
      list: async () => (await gate(null, 'read'), structuredClone(db.state.notifications)),
      async markRead(id) {
        db.state.notifications.forEach((n) => {
          if (id === 'all' || n.id === id) n.read = true;
        });
        db.persist();
      },
      async tickets(since) {
        await gate('tickets.read', 'read');
        const t = Date.parse(since);
        return db.state.collections.tickets
          .filter((x: (typeof db.state.collections.tickets)[number]) => Date.parse(x.createdAt) > t && !x.deletedAt)
          .slice(0, 20)
          .map((x: (typeof db.state.collections.tickets)[number]) => ({ id: x.id, number: (x as { number?: string }).number ?? '', subject: x.subject, system: x.subject.startsWith('[System]'), priority: x.priority, createdAt: x.createdAt }));
      },
      // SLA-Fristen werden im Mock nicht überwacht
      sla: async () => [],
    },
    /* E-Mail-Eingänge (Frontend Edition): Verwaltung echt, Abruf und Versand simuliert – nie eine echte Verbindung */
    ticketMail: {
      async inboxes() {
        await gate('settings.manage', 'read');
        return structuredClone(tm().inboxes);
      },
      async saveInbox(id, input) {
        await gate('settings.manage', 'write');
        const clean = { ...input, address: input.address.trim().toLowerCase(), allowedSenders: [...new Set(input.allowedSenders.map((a) => a.trim().toLowerCase()).filter(Boolean))] };
        const issues = inboxIssues(clean);
        if (issues.length) throw new ApiError('validation', issues[0]!.message, issues);
        const cur = id ? tm().inboxes.find((b) => b.id === id) : null;
        if (id && !cur) throw new ApiError('not_found', 'Eingang nicht gefunden.');
        if ((cur?.version ?? 0) !== input.expectedVersion) throw new ApiError('conflict', 'Der Eingang wurde inzwischen geändert. Bitte neu laden.');
        if (tm().inboxes.some((b) => b.address === clean.address && b.id !== id)) throw new ApiError('conflict', 'Diese Adresse ist bereits einem Eingang zugeordnet.', [{ field: 'address', message: 'Bereits vergeben.' }]);
        if (!cur && !input.password) throw new ApiError('validation', 'Passwort des Postfachs angeben.', [{ field: 'password', message: 'Erforderlich.' }]);
        const { password, expectedVersion, ...rest } = clean;
        void expectedVersion;
        const next: TicketInbox = { ...(cur ?? { id: uuid(), lastPollAt: null, lastError: '' }), ...rest, version: (cur?.version ?? 0) + 1, passwordConfigured: !!password || !!cur?.passwordConfigured };
        db.transaction(() => {
          const st = tm();
          st.inboxes = cur ? st.inboxes.map((b) => (b.id === id ? next : b)) : [...st.inboxes, next];
          audit('settings', next.id, cur ? 'update' : 'create', `E-Mail-Eingang ${next.label} <${next.address}> ${cur ? 'geändert' : 'angelegt'}`);
        });
        return structuredClone(next);
      },
      async removeInbox(id) {
        await gate('settings.manage', 'write');
        const cur = tm().inboxes.find((b) => b.id === id);
        if (!cur) throw new ApiError('not_found', 'Eingang nicht gefunden.');
        db.transaction(() => {
          tm().inboxes = tm().inboxes.filter((b) => b.id !== id);
          audit('settings', id, 'delete', `E-Mail-Eingang ${cur.label} <${cur.address}> entfernt`);
        });
      },
      async testInbox(id) {
        await gate('settings.manage', 'read');
        if (!tm().inboxes.some((b) => b.id === id)) throw new ApiError('not_found', 'Eingang nicht gefunden.');
        return { ok: true, message: 'Simuliert: In der Frontend Edition wird keine Verbindung aufgebaut.' };
      },
      async poll(id) {
        await gate('settings.manage', 'write');
        const b = tm().inboxes.find((x) => x.id === id);
        if (!b) throw new ApiError('not_found', 'Eingang nicht gefunden.');
        db.transaction(() => {
          b.lastPollAt = now();
        });
        return { processed: 0, quarantined: 0, message: 'Simuliert: keine neuen Nachrichten (Frontend Edition).' };
      },
      async inbound(state) {
        await gate('settings.manage', 'read');
        return structuredClone(tm().inbound.filter((m) => !state || m.state === state));
      },
      async resolveInbound(id, action) {
        await gate('settings.manage', 'write');
        const m = tm().inbound.find((x) => x.id === id && x.state === 'quarantined');
        if (!m) throw new ApiError('not_found', 'Zurückgestellte Nachricht nicht gefunden.');
        db.transaction(() => {
          if (action === 'discard') {
            m.state = 'discarded';
            m.retryable = false;
          }
          audit('settings', id, 'update', `Zurückgestellte E-Mail ${action === 'discard' ? 'verworfen' : 'geprüft (simuliert)'}`);
        });
        return structuredClone(m);
      },
      async conversation(ticketId) {
        await gate('tickets.read', 'read');
        const t = db.state.collections.tickets.find((x) => x.id === ticketId && !x.deletedAt);
        if (!t) throw new ApiError('not_found', 'Ticket nicht gefunden.');
        const contact = t.contactId ? db.state.collections.contacts.find((c) => c.id === t.contactId) : null;
        const suggestions = [...new Set((contact ? contactChannels(contact) : []).filter((ch) => ch.type === 'email').map((ch) => ch.value.trim().toLowerCase()).filter(isEmail))];
        return {
          inboxes: tm().inboxes.filter((b) => b.enabled).map((b) => ({ id: b.id, label: b.label, address: b.address })),
          contacts: tm().contacts.filter((c) => c.ticketId === ticketId).map(({ inboxId, address }) => ({ inboxId, address })),
          suggestions,
          messages: structuredClone(tm().messages.filter((m) => m.ticketId === ticketId)).map(({ ticketId: _t, ...m }) => (void _t, m)),
          canStart: can(user(), 'tickets.write'),
        };
      },
      async reply(ticketId, cmd) {
        await gate('tickets.write', 'write');
        const t = db.state.collections.tickets.find((x) => x.id === ticketId && !x.deletedAt);
        if (!t) throw new ApiError('not_found', 'Ticket nicht gefunden.');
        const inbox = tm().inboxes.find((b) => b.id === cmd.inboxId && b.enabled);
        if (!inbox) throw new ApiError('validation', 'E-Mail-Eingang ist nicht aktiv.');
        const c = (db.state.comments ?? []).find((x) => x.id === cmd.commentId && x.entity === 'ticket' && x.entityId === ticketId && x.visibility === 'public' && !x.externalEmail);
        if (!c) throw new ApiError('validation', 'Nur öffentliche Antworten des Teams können per E-Mail versandt werden.');
        const recipient = cmd.recipient.trim().toLowerCase();
        if (!isEmail(recipient)) throw new ApiError('validation', 'Ungültiger Empfänger.', [{ field: 'recipient', message: 'Gültige E-Mail-Adresse angeben.' }]);
        const prev = tm().messages.find((m) => m.commentId === c.id && m.inboxId === inbox.id && m.recipient === recipient);
        if (prev) return structuredClone(prev);
        const msg = { id: uuid(), ticketId, inboxId: inbox.id, kind: 'reply' as const, commentId: c.id, recipient, subject: `Re: ${ticketSubject(t.number, t.subject)}`, state: 'accepted' as const, lastError: '', createdAt: now(), acceptedAt: now() };
        db.transaction(() => {
          const st = tm();
          if (!st.contacts.some((x) => x.ticketId === ticketId && x.inboxId === inbox.id && x.address === recipient)) st.contacts.push({ ticketId, inboxId: inbox.id, address: recipient });
          st.messages.push(msg);
          audit('ticket', ticketId, 'export', `Öffentliche Antwort per E-Mail an ${recipient} (${inbox.label}) – simuliert`);
        });
        return structuredClone(msg);
      },
    },
    comments: {
      async list(entity, entityId) {
        await gate('tickets.read', 'read');
        commentAccess(entity, entityId, 'read');
        return structuredClone((db.state.comments ?? []).filter((c) => c.entity === entity && c.entityId === entityId).sort((a, b) => a.createdAt.localeCompare(b.createdAt)));
      },
      async add(entity, entityId, text) {
        await gate('tickets.write', 'write');
        if (lightEmpty(text) || text.length > 20000) throw new ApiError('validation', 'Kommentar ist leer oder zu lang.');
        const coll = db.state.collections.tickets;
        if (!coll.some((x) => x.id === entityId && !x.deletedAt)) throw new ApiError('not_found', 'Datensatz nicht gefunden.');
        commentAccess(entity, entityId, 'comment');
        const u = user();
        const c: RecordComment = { id: uuid(), entity, entityId, authorUserId: u.id, authorName: u.displayName, createdAt: now(), editedAt: null, text, visibility: 'public' };
        db.transaction(() => {
          db.state.comments = [...(db.state.comments ?? []), c];
          audit(entity, entityId, 'update', 'Öffentlicher Kommentar hinzugefügt');
        });
        return structuredClone(c);
      },
      async edit(id, text) {
        const c = (db.state.comments ?? []).find((x) => x.id === id);
        if (!c) throw new ApiError('not_found', 'Kommentar nicht gefunden.');
        await gate('tickets.write', 'write');
        commentAccess(c.entity, c.entityId, 'comment');
        if (c.authorUserId !== user().id && user().role !== 'admin') throw new ApiError('forbidden', 'Nur eigene Kommentare können geändert werden.');
        if (lightEmpty(text) || text.length > 20000) throw new ApiError('validation', 'Kommentar ist leer oder zu lang.');
        db.transaction(() => {
          c.text = text;
          c.editedAt = now();
          audit(c.entity, c.entityId, 'update', 'Kommentar bearbeitet');
        });
        return structuredClone(c);
      },
      async remove(id) {
        const c = (db.state.comments ?? []).find((x) => x.id === id);
        if (!c) throw new ApiError('not_found', 'Kommentar nicht gefunden.');
        await gate('tickets.write', 'write');
        if (c.authorUserId !== user().id && user().role !== 'admin') throw new ApiError('forbidden', 'Nur eigene Kommentare können geändert werden.');
        db.transaction(() => {
          db.state.comments = (db.state.comments ?? []).filter((x) => x.id !== id);
          audit(c.entity, c.entityId, 'update', 'Kommentar gelöscht');
        });
      },
    },
    /* Freigabe „Kommentieren“: nur eigene interne Notizen (Regel 106), fremde bleiben unverändert */
    notes: {
      async save(entity, id, notes, opts) {
        await gate(`${GRANT_MODULE[entity]}.write`, 'write');
        grantTarget(entity, id, 'comment');
        db.transaction(() => {
          const rec = (db.state.collections[GRANT_MODULE[entity]] as unknown as (RecordMeta & { notes?: Note[] })[]).find((x) => x.id === id)!;
          if (opts?.expectedVersion !== undefined && rec.version !== opts.expectedVersion) throw new ApiError('conflict', 'Der Datensatz wurde inzwischen von jemand anderem geändert. Bitte neu laden und Änderungen erneut anwenden.');
          const sent = resolvePendingLookups({ notes }, opts?.pendingLookups).notes;
          const foreign = (rec.notes ?? []).filter((n) => n.authorUserId !== user().id);
          const ids = new Set(sent.map((n) => n.id));
          rec.notes = stampNotes([...sent.map((n) => foreign.find((f) => f.id === n.id) ?? n), ...foreign.filter((f) => !ids.has(f.id))], rec.notes);
          Object.assign(rec, { version: rec.version + 1, updatedAt: now(), updatedBy: user().id });
          audit(entity, id, 'update', 'Interne Notizen geändert');
        });
        const svc = entity === 'task' ? api.tasks : entity === 'ticket' ? api.tickets : api.projects;
        return (await svc.get(id)) as never;
      },
    },
    async search(q, only) {
      await gate(null, 'read');
      const s = norm(q.trim());
      if (s.length < 2) return [];
      const u = user();
      const hits: SearchHit[] = [];
      for (const e of entityRegistry) {
        if (!can(u, `${e.module}.read`)) continue;
        if (e.entity === 'handover' || e.entity === 'device' || e.entity === 'transaction' || e.entity === 'bankaccount') continue;
        if (only && e.entity !== only) continue;
        for (const r of db.state.collections[e.coll] as unknown as RecordMeta[]) {
          if (r.deletedAt || !e.may(r, 'read')) continue;
          if (e.searchKeys.some((k) => e.text(r, k).includes(s))) {
            // wie Backend: nur Titel und Art des Treffers, kein Textausschnitt
            hits.push({ entity: e.entity as SearchHit['entity'], id: r.id, title: e.title(r), subtitle: ENTITY_LABEL[e.entity] ?? e.entity, href: e.href(r) });
            if (hits.length >= 30) return hits;
          }
        }
      }
      return hits;
    },
    async audit(entity, entityId) {
      await gate(null, 'read');
      return structuredClone(db.state.audit.filter((a) => (!entity || a.entity === entity) && (!entityId || a.entityId === entityId)));
    },
    folders: {
      async list(area) {
        await gate('files.read', 'read');
        return structuredClone((db.state.folders ?? []).filter((f) => f.area === area).sort((a, b) => a.name.localeCompare(b.name, 'de-CH')));
      },
      async save(f) {
        await gate('files.write', 'write');
        const name = f.name.normalize('NFC').replace(/[\u0000-\u001f\u007f/\\]/g, '').trim();
        if (!name || name.length > 120) throw new ApiError('validation', 'Ordnername (1–120 Zeichen) ist erforderlich.', [{ field: 'name', message: 'Ordnername ist erforderlich.' }]);
        return db.transaction(() => {
          const all = (db.state.folders ??= []);
          if (f.parentId) {
            const p = all.find((x) => x.id === f.parentId);
            if (!p || p.area !== f.area) throw new ApiError('validation', 'Übergeordneter Ordner nicht gefunden.');
            for (let cur: Folder | undefined = p; cur; cur = all.find((x) => x.id === cur!.parentId)) if (f.id && cur.id === f.id) throw new ApiError('validation', 'Ein Ordner kann nicht in sich selbst verschoben werden.');
          }
          if (all.some((x) => x.id !== f.id && x.area === f.area && x.parentId === (f.parentId ?? null) && x.name.toLowerCase() === name.toLowerCase()))
            throw new ApiError('duplicate', `Ein Ordner „${name}“ existiert hier bereits.`, [{ field: 'name', message: 'Name bereits vergeben.' }]);
          let rec = f.id ? all.find((x) => x.id === f.id) : undefined;
          if (f.id && !rec) throw new ApiError('not_found', 'Ordner nicht gefunden.');
          if (rec) Object.assign(rec, { name, parentId: f.parentId ?? null });
          else all.push((rec = { id: uuid(), name, parentId: f.parentId ?? null, area: f.area }));
          audit('folder', rec.id, f.id ? 'update' : 'create', `Ordner „${name}“ ${f.id ? 'geändert' : 'angelegt'}`);
          return structuredClone(rec);
        });
      },
      async remove(id) {
        await gate('files.delete', 'write');
        db.transaction(() => {
          const all = db.state.folders ?? [];
          const f = all.find((x) => x.id === id);
          if (!f) throw new ApiError('not_found', 'Ordner nicht gefunden.');
          if (all.some((x) => x.parentId === id) || db.state.collections.files.some((x) => x.folderId === id && !x.deletedAt)) throw new ApiError('conflict', `Ordner „${f.name}“ ist nicht leer.`);
          db.state.collections.files.forEach((x) => {
            if (x.folderId === id) x.folderId = null;
          });
          db.state.folders = all.filter((x) => x.id !== id);
          audit('folder', id, 'delete', `Ordner „${f.name}“ gelöscht`);
        });
      },
    },
    trash: {
      async empty() {
        // G33: „Papierkorb leeren“ nur für Admins
        await gate('settings.manage', 'write');
        let purged = 0;
        db.transaction(() => {
          for (const e of entityRegistry) {
            if (!can(user(), `${e.module}.delete` as never)) continue;
            const arr = db.state.collections[e.coll] as unknown as RecordMeta[];
            for (const r of arr.filter((x) => x.deletedAt)) {
              arr.splice(arr.indexOf(r), 1);
              mockFileContent.delete(r.id);
              purged++;
            }
          }
          if (can(user(), 'contacts.delete' as never)) {
            const gone = meetingsOf().filter((m) => m.ownerUserId === user().id && isDeleted(m));
            db.state.meetings = meetingsOf().filter((m) => !gone.includes(m));
            purged += gone.length;
          }
          audit('trash', user().id, 'delete', `Papierkorb geleert: ${purged} endgültig gelöscht`);
        });
        return { purged, skipped: 0 };
      },
      async list() {
        await gate(null, 'read');
        // G33: wie der Server-Worker – nach 90 Tagen endgültig entfernt
        const cutoff = new Date(Date.parse(now()) - TRASH_RETENTION_DAYS * 86_400_000).toISOString();
        db.transaction(() => {
          for (const e of entityRegistry) {
            const arr = db.state.collections[e.coll] as unknown as RecordMeta[];
            for (const r of arr.filter((x) => x.deletedAt && x.deletedAt < cutoff)) {
              arr.splice(arr.indexOf(r), 1);
              mockFileContent.delete(r.id);
              audit(e.entity, r.id, 'delete', `${e.title(r)} nach ${TRASH_RETENTION_DAYS} Tagen im Papierkorb automatisch gelöscht`);
            }
          }
        });
        db.state.meetings = meetingsOf().filter((m) => !((m as MockMeeting).deletedAt && (m as MockMeeting).deletedAt! < cutoff));
        const out: TrashEntry[] = [];
        for (const e of entityRegistry.filter((x) => can(user(), `${x.module}.read`)))
          for (const r of db.state.collections[e.coll] as unknown as RecordMeta[]) if (r.deletedAt) out.push({ entity: e.entity, id: r.id, title: e.title(r), deletedAt: r.deletedAt, purgeAt: trashPurgeAt(r.deletedAt) });
        if (can(user(), 'contacts.read' as never))
          for (const m of meetingsOf() as MockMeeting[]) if (m.deletedAt && m.ownerUserId === user().id) out.push({ entity: 'meeting', id: m.id, title: m.title, deletedAt: m.deletedAt, purgeAt: trashPurgeAt(m.deletedAt) });
        return out.sort((a, b) => b.deletedAt.localeCompare(a.deletedAt));
      },
      async restore(entity, id) {
        if (entity === 'meeting') {
          await gate('contacts.write', 'write');
          const m = meetingsOf().find((x) => x.id === id && x.ownerUserId === user().id && isDeleted(x)) as MockMeeting | undefined;
          if (!m) throw new ApiError('not_found', 'Nicht gefunden.');
          Object.assign(m, { deletedAt: null, version: m.version + 1 });
          audit('meeting', id, 'restore', `Meeting „${m.title}“ wiederhergestellt`);
          db.persist();
          return;
        }
        const e = entityRegistry.find((x) => x.entity === entity);
        if (!e) throw new ApiError('not_found', 'Unbekannter Typ.');
        await gate(`${e.module}.write`, 'write');
        db.transaction(() => {
          const r = (db.state.collections[e.coll] as unknown as RecordMeta[]).find((x) => x.id === id);
          if (!r) throw new ApiError('not_found', 'Nicht gefunden.');
          r.deletedAt = null;
          r.version++;
          audit(entity, id, 'restore', `${e.title(r)} wiederhergestellt`);
        });
      },
      async purge(entity, id) {
        if (entity === 'meeting') {
          await gate('contacts.delete', 'write');
          const m = meetingsOf().find((x) => x.id === id && x.ownerUserId === user().id && isDeleted(x));
          if (!m) throw new ApiError('not_found', 'Nicht gefunden.');
          db.state.meetings = meetingsOf().filter((x) => x !== m);
          audit('meeting', id, 'delete', `Meeting „${m.title}“ endgültig gelöscht`);
          db.persist();
          return;
        }
        const e = entityRegistry.find((x) => x.entity === entity);
        if (!e) throw new ApiError('not_found', 'Unbekannter Typ.');
        await gate(`${e.module}.delete`, 'write');
        db.transaction(() => {
          const arr = db.state.collections[e.coll] as unknown as RecordMeta[];
          const i = arr.findIndex((x) => x.id === id);
          if (i < 0) throw new ApiError('not_found', 'Nicht gefunden.');
          const [r] = arr.splice(i, 1);
          mockFileContent.delete(id);
          audit(entity, id, 'delete', `${e.title(r!)} endgültig gelöscht`);
        });
      },
    },
    portability: {
      async exportCsv(resource, scope) {
        const e = entityRegistry.find((x) => x.coll === resource);
        if (!e) throw new ApiError('not_found', 'Unbekannte Ressource.');
        await gate(`${e.module}.export`, 'read');
        let rows = (db.state.collections[e.coll] as unknown as AnyRecord[]).filter((r) => !r.deletedAt);
        // G34: markierte → nur diese; gefiltert → Ergebnis der Liste mit denselben Filtern; sonst alle
        if (scope && 'ids' in scope) {
          const ids = new Set(scope.ids);
          rows = rows.filter((r) => ids.has(r.id as string));
        } else if (scope && 'query' in scope) {
          const svc = (api as unknown as Record<string, { list: (q: ListQuery) => Promise<ListResult<AnyRecord>> }>)[resource];
          if (!svc) throw new ApiError('not_found', 'Unbekannte Ressource.');
          rows = (await svc.list({ ...scope.query, page: 1, pageSize: 100_000 })).items;
        }
        const keys = Array.from(new Set(rows.flatMap((r) => Object.keys(r)))).filter((k) => {
          const v = rows.find((r) => r[k] != null)?.[k];
          return v == null || typeof v !== 'object' || (Array.isArray(v) && v.every((x) => typeof x !== 'object'));
        });
        const esc = (v: unknown) => {
          const s = Array.isArray(v) ? v.join('|') : v == null ? '' : String(v);
          return /[",;\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
        };
        const content = [keys.join(';'), ...rows.map((r) => keys.map((k) => esc(r[k])).join(';'))].join('\n');
        const what = scope && 'ids' in scope ? 'markierte' : scope ? 'gefilterte' : 'alle';
        audit(e.entity, 'export', 'export', `${rows.length} Datensätze als CSV exportiert (${what})`);
        db.persist();
        return { fileName: `cmx-${resource}-${now().slice(0, 10)}.csv`, content, count: rows.length };
      },
      async existing(resource, ids) {
        const e = entityRegistry.find((x) => x.coll === resource);
        if (!e) throw new ApiError('not_found', 'Unbekannte Ressource.');
        await gate(e.entity === 'file' ? 'files.write' : `${e.module}.import`, 'read');
        const set = new Set(ids);
        return (db.state.collections[e.coll] as unknown as AnyRecord[]).filter((r) => set.has(r.id as string)).map((r) => ({ id: r.id as string, title: e.title(r as never), deleted: !!r.deletedAt }));
      },
      async importRecords(resource, records, mode) {
        const e = entityRegistry.find((x) => x.coll === resource);
        if (!e) throw new ApiError('not_found', 'Unbekannte Ressource.');
        await gate(`${e.module}.import`, 'write');
        await gate(`${e.module}.write`, 'write');
        const svc = (api as unknown as Record<string, MockService<AnyRecord & RecordMeta, unknown>>)[resource]!;
        const rows = () => db.state.collections[e.coll] as unknown as AnyRecord[];
        const META = ['id', 'version', 'createdAt', 'updatedAt', 'createdBy', 'updatedBy', 'deletedAt', 'archived', 'isMe'];
        const res: PortableImportResult = { created: 0, updated: 0, skipped: 0, errors: [], failed: [], lost: [], notes: [] };
        const off: string[] = [];
        let pending = records as AnyRecord[];
        // Durchgänge, solange etwas gelingt: Bezüge innerhalb derselben Sicherung (z. B. Person → Organisation) lösen sich auf
        while (pending.length) {
          const failed: { rec: AnyRecord; msg: string }[] = [];
          for (const rec of pending) {
            const id = String(rec.id ?? '');
            const data: Record<string, unknown> = Object.fromEntries(Object.entries(rec).filter(([k]) => !META.includes(k)));
            try {
              const ex = rows().find((r) => r.id === id);
              // „Das bin ich“ ist benutzergebunden: aktuelle Zuordnung bleibt, wird nie aus der Sicherung übernommen
              if (e.entity === 'contact') data.isMe = !!ex?.isMe;
              if (ex && mode === 'skip') {
                res.skipped++;
                continue;
              }
              // wie Backend: nie von selbst verrechnen, was die andere Installation vielleicht auch verrechnet
              if (e.entity === 'agreement' && data.autoInvoice && !ex?.autoInvoice) {
                Object.assign(data, { autoInvoice: false, autoSend: false });
                off.push(e.title(rec));
              }
              // wie Backend: alte Übergaben ändern den heutigen Stand der Geräte nicht
              const devices = e.entity === 'handover' ? structuredClone(db.state.collections.inventory) : null;
              if (ex) {
                if (ex.deletedAt) await svc.restore(id);
                const cur = rows().find((r) => r.id === id)!;
                await svc.save({ id, expectedVersion: cur.version as number, data }, { takeover: true });
                if (typeof rec.archived === 'boolean') rows().find((r) => r.id === id)!.archived = rec.archived;
                res.updated++;
              } else {
                const saved = await svc.save({ data }, { takeover: true, ...(/^[0-9a-f-]{36}$/i.test(id) ? { id } : {}) });
                const row = rows().find((r) => r.id === saved.id)!;
                if (/^[0-9a-f-]{36}$/i.test(id)) row.id = id;
                if (typeof rec.archived === 'boolean') row.archived = rec.archived;
                if (typeof rec.createdAt === 'string') row.createdAt = rec.createdAt;
                res.created++;
              }
              if (devices) db.state.collections.inventory = devices;
            } catch (err) {
              failed.push({ rec, msg: `${e.title(rec)}: ${err instanceof ApiError && err.fieldErrors.length ? err.fieldErrors.map((f) => f.message).join(' ') : err instanceof Error ? err.message : String(err)}` });
            }
          }
          if (failed.length === pending.length) {
            res.errors.push(...failed.map((f) => f.msg));
            res.failed.push(...failed.map((f) => String(f.rec.id)));
            break;
          }
          pending = failed.map((f) => f.rec);
        }
        if (off.length) res.notes.push(`Automatisch verrechnen ist ausgeschaltet bei: ${off.join(', ')}. So stellen nicht zwei Installationen dieselbe Rechnung. Im Vertrag wieder einschalten, wenn er hier verrechnet werden soll.`);
        db.persist();
        return res;
      },
      async linkFiles(list) {
        await gate('files.write', 'write');
        let linked = 0;
        for (const { id, links } of list) {
          const f = db.state.collections.files.find((x) => x.id === id);
          for (const l of f ? links : []) {
            const [entity, target] = l.split(':');
            const e = entityRegistry.find((x) => x.entity === entity);
            if (!e || f!.links.includes(l) || !(db.state.collections[e.coll] as unknown as RecordMeta[]).some((r) => r.id === target)) continue;
            f!.links = [...f!.links, l];
            linked++;
          }
        }
        db.persist();
        return { linked };
      },
      async importCsv(resource, content) {
        if (resource !== 'contacts') throw new ApiError('validation', 'CSV-Import ist in der Frontend Edition nur für Kontakte umgesetzt.');
        await gate('contacts.import', 'write');
        const lines = content.split(/\r?\n/).filter((l) => l.trim());
        if (!lines.length) throw new ApiError('validation', 'Datei ist leer.');
        const sep = lines[0]!.includes(';') ? ';' : ',';
        const head = lines[0]!.split(sep).map((h) => h.trim().toLowerCase());
        const idx = (n: string[]) => head.findIndex((h) => n.includes(h));
        const iFirst = idx(['firstname', 'vorname']);
        const iLast = idx(['lastname', 'nachname']);
        const iCompany = idx(['companyname', 'firma', 'organisation']);
        const iEmail = idx(['email', 'e-mail']);
        const iPhone = idx(['phone', 'telefon']);
        if (iFirst < 0 && iLast < 0 && iCompany < 0) throw new ApiError('validation', 'Spalten „Vorname“, „Nachname“ oder „Firma“ fehlen.');
        let created = 0;
        let skipped = 0;
        const errors: string[] = [];
        for (const [n, line] of lines.slice(1).entries()) {
          const cols = line.split(sep).map((c) => c.trim().replace(/^"|"$/g, ''));
          const first = iFirst >= 0 ? cols[iFirst] ?? '' : '';
          const last = iLast >= 0 ? cols[iLast] ?? '' : '';
          const company = iCompany >= 0 ? cols[iCompany] ?? '' : '';
          const email = iEmail >= 0 ? cols[iEmail] ?? '' : '';
          if (!first && !last && !company) {
            skipped++;
            continue;
          }
          if (email && !emailRe.test(email)) {
            errors.push(`Zeile ${n + 2}: ungültige E-Mail „${email}“`);
            continue;
          }
          const isPerson = !!(first || last);
          const chans = () => [...(email ? [{ id: uuid(), type: 'email' as const, value: email, isDefault: true }] : []), ...(iPhone >= 0 && cols[iPhone] ? [{ id: uuid(), type: 'phone' as const, value: cols[iPhone]!, isDefault: true }] : [])];
          db.state.collections.contacts.push({
            id: uuid(),
            version: 1,
            createdAt: now(),
            updatedAt: now(),
            createdBy: USER_ADMIN,
            updatedBy: USER_ADMIN,
            deletedAt: null,
            archived: false,
            kind: isPerson ? 'person' : 'organization',
            displayName: isPerson ? `${first} ${last}`.trim() : company,
            firstName: first,
            lastName: last,
            companyName: isPerson ? '' : company,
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
            channels: isPerson ? [] : chans(),
            persons: isPerson ? [{ id: uuid(), isDefault: true, salutationId: null, firstName: first, lastName: last, jobTitle: '', department: '', role: '', greeting: '', birthday: null, label: '', channels: chans() }] : [],
            addresses: [],
            relations: [],
            categoryIds: [],
            levelId: null,
            projectIds: [],
            activities: [],
            notes: [],
            fileIds: [],
            customFields: [],
            responsibleUserId: user().id,
            addressBookId: DEFAULT_ADDRESS_BOOK_ID,
          });
          created++;
        }
        audit('contact', 'import', 'import', `${created} Kontakte importiert`);
        db.persist();
        return { created, skipped, errors };
      },
    },
    systemData: {
      async summary() {
        if (user().role !== 'admin') throw new ApiError('forbidden', 'Nur für die Administration.');
        const cols = db.state.collections as unknown as Record<string, unknown[]>;
        // Tabellennamen wie der Server: timeEntries → time_entry, sonst abweichende Namen
        const names: Record<string, string> = { knowledge: 'knowledge_entry', transactions: 'payment_transaction', inventory: 'inventory_item', devices: 'inventory_device', handovers: 'inventory_handover', sshKeys: 'ssh_public_key' };
        const table = (k: string) => names[k] ?? k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`).replace(/ies$/, 'y').replace(/s$/, '');
        const counts = Object.fromEntries(Object.entries(cols).filter(([, v]) => Array.isArray(v)).map(([k, v]) => [table(k), v.length]));
        return { tables: Object.keys(counts).length, rows: Object.values(counts).reduce((a, b) => a + b, 0), files: counts.file ?? 0, fileBytes: 0, counts };
      },
      async exportZip() {
        if (user().role !== 'admin') throw new ApiError('forbidden', 'Nur für die Administration.');
        const enc = new TextEncoder();
        const cols = db.state.collections as unknown as Record<string, unknown[]>;
        const entries = Object.entries(cols).filter(([, v]) => Array.isArray(v)).map(([k, v]) => ({ name: `data/${k}.json`, data: enc.encode(JSON.stringify(v)) }));
        entries.unshift({ name: 'manifest.json', data: enc.encode(JSON.stringify({ format: 'cmx-one-data', version: 1, createdAt: new Date().toISOString(), mock: true })) });
        // Vorschau: nur Kontakte; alle Bereiche schreibt der Server (data-csv.ts)
        entries.push(csvReadme(), csvFile('Kontakte', ['Kundennummer', 'Name', 'Website'], db.state.collections.contacts.filter((c) => !c.deletedAt).map((c) => [c.customerNumber ?? '', c.displayName, c.website ?? ''])));
        const zip = await writeZip(entries);
        return { fileName: `cmx-daten-${zoneFileStamp()}.zip`, blob: new Blob([zip as BlobPart], { type: 'application/zip' }) };
      },
      async deleteAll(confirm: string) {
        if (user().role !== 'admin') throw new ApiError('forbidden', 'Nur für die Administration.');
        if (confirm !== 'ALLES LÖSCHEN') throw new ApiError('validation', 'Bestätigung fehlt: „ALLES LÖSCHEN“ eingeben.');
        const cols = db.state.collections as unknown as Record<string, unknown[]>;
        let n = 0;
        for (const k of Object.keys(cols)) if (Array.isArray(cols[k])) ((n += cols[k].length), (cols[k] = []));
        db.persist();
        return { deleted: n };
      },
      async importZip(file: File, mode: 'replace' | 'merge') {
        if (user().role !== 'admin') throw new ApiError('forbidden', 'Nur für die Administration.');
        const entries = await readZip(new Uint8Array(await file.arrayBuffer())).catch(() => {
          throw new ApiError('validation', 'Die Datei ist kein gültiges ZIP-Archiv.');
        });
        const dec = new TextDecoder();
        const man = entries.find((e) => e.name === 'manifest.json');
        if (!man || (JSON.parse(dec.decode(man.data)) as { format?: string }).format !== 'cmx-one-data') throw new ApiError('validation', 'Das ist keine Datensicherung aus „System → Daten“.');
        const cols = db.state.collections as unknown as Record<string, { id?: string }[]>;
        let rows = 0;
        for (const e of entries) {
          const m = /^data\/(.+)\.json$/.exec(e.name);
          if (!m || !Array.isArray(cols[m[1]!])) continue;
          const incoming = JSON.parse(dec.decode(e.data)) as { id?: string }[];
          if (mode === 'replace') ((cols[m[1]!] = incoming), (rows += incoming.length));
          else {
            const have = new Set(cols[m[1]!]!.map((x) => x.id));
            const add = incoming.filter((x) => !have.has(x.id));
            cols[m[1]!]!.push(...add);
            rows += add.length;
          }
        }
        db.persist();
        return { mode, rows, files: 0, errors: [], skippedTables: [] };
      },
    },
    /** Vorschau: feste Versionen, Auftrag wird nur vorgemerkt (kein Server) */
    systemUpdates: {
      async overview() {
        if (user().role !== 'admin') throw new ApiError('forbidden', 'Nur für die Administration.');
        return mockUpdates();
      },
      async start(version: string) {
        if (user().role !== 'admin') throw new ApiError('forbidden', 'Nur für die Administration.');
        const o = mockUpdates();
        if (!o.releases.some((r) => r.version === version)) throw new ApiError('validation', `Version ${version} ist nicht veröffentlicht.`);
        if (version === o.installed) throw new ApiError('conflict', `Version ${version} ist bereits installiert.`);
        if (o.run?.state === 'requested' || o.run?.state === 'running') throw new ApiError('conflict', `Es läuft bereits ein Update auf ${o.run.version}.`);
        mockUpdateRun = { state: 'requested', target: 'cmx', targetLabel: 'CMX One', action: 'update', version, from: o.installed, startedAt: null, finishedAt: null, log: '' };
        return mockUpdates();
      },
      async startService(key: string, version: string | null, restore?: boolean) {
        if (user().role !== 'admin') throw new ApiError('forbidden', 'Nur für die Administration.');
        const o = mockUpdates();
        const svc = o.services.find((x) => x.key === key);
        if (!svc) throw new ApiError('not_found', 'Dienst nicht gefunden.');
        if (o.run?.state === 'requested' || o.run?.state === 'running') throw new ApiError('conflict', `Es läuft bereits ein Update (${o.run.targetLabel}).`);
        if (restore && !svc.canRestore) throw new ApiError('conflict', `Für ${svc.label} gibt es keine Sicherung vom letzten Update.`);
        const v = version === 'tested' ? svc.tested : (version ?? '');
        if (!restore && !svc.versions.some((x) => x.version === v)) throw new ApiError('validation', `Version ${v} ist für ${svc.label} nicht verfügbar.`);
        mockUpdateRun = { state: 'requested', target: key, targetLabel: svc.label, action: restore ? 'restore' : 'update', version: restore ? '' : v, from: svc.installed, startedAt: null, finishedAt: null, log: '' };
        return mockUpdates();
      },
    },
    /** Vorschau ohne Server: Die Auswahl gilt beim nächsten Nachfragen */
    systemPackages: {
      async overview() {
        if (user().role !== 'admin') throw new ApiError('forbidden', 'Nur für die Administration.');
        const w = mockPackages;
        if (w && mockUpdateRun?.state === 'requested') {
          db.state.settings.packages = w.packages.length === PACKAGE_KEYS.length ? null : w.packages;
          mockAi = w.ai;
          mockVirus = w.virus;
          mockUpdateRun = { ...mockUpdateRun, state: 'succeeded', finishedAt: now(), log: 'Fertig.\n' };
          mockPackages = null;
          db.persist();
        }
        return mockPackagesOverview(db.state.settings.packages);
      },
      async change(packages: PackageKey[], ai: AiSize, virus: boolean) {
        if (user().role !== 'admin') throw new ApiError('forbidden', 'Nur für die Administration.');
        if (mockUpdateRun?.state === 'requested') throw new ApiError('conflict', `Es läuft bereits ein Auftrag (${mockUpdateRun.targetLabel}).`);
        mockPackages = { packages: withRequired(packages), ai, virus };
        mockUpdateRun = { state: 'requested', target: 'pakete', targetLabel: 'Pakete', action: 'update', version: '', from: null, startedAt: null, finishedAt: null, log: '' };
        return mockPackagesOverview(db.state.settings.packages);
      },
    },
    /** Vorschau ohne Server: Auftrag gilt beim nächsten Nachfragen als erledigt */
    systemVpn: {
      async overview() {
        if (user().role !== 'admin') throw new ApiError('forbidden', 'Nur für die Administration.');
        if (mockUpdateRun?.target === 'vpn' && mockUpdateRun.state === 'requested') {
          mockUpdateRun = { ...mockUpdateRun, state: 'succeeded', finishedAt: now(), log: 'Fertig.\n' };
          Object.assign(mockVpn, mockVpnNext);
        }
        return { ...mockVpn, run: mockUpdateRun?.target === 'vpn' ? mockUpdateRun : null };
      },
      emergency: (open: boolean) => mockVpnOrder({ emergency: open ? { ip: '203.0.113.7', until: new Date(Date.now() + 30 * 60_000).toISOString() } : null }),
      async join(code: string) {
        if (!/^CMXVPN1\.[A-Za-z0-9_-]{40,1900}$/.test(code.replace(/\s+/g, ''))) throw new ApiError('validation', 'Das ist kein vollständiger Beitrittscode. Kopiere ihn nochmals ganz.');
        return mockVpnOrder({ shared: true, confirmed: false, url: 'https://netz.example.ch' });
      },
      leave: () => mockVpnOrder({ shared: false, confirmed: false, url: 'https://vpn.example.ch' }),
      prepareWebsite: async () => ({ ...mockVpn }),
    },
    integrations: {
      async status(): Promise<ExternalServiceStatus[]> {
        await sleep(Math.min(db.controls.latency, 100));
        const st = db.controls.servicesDown ? 'unavailable' : 'simulated';
        // Regel 97: ohne Server gibt es keine Tool-Gruppen – Nicht-Administratoren sehen keine Tools
        if (user().role !== 'admin') return [];
        return INTEGRATION_SERVICES.map((i) => ({ ...i, url: null, state: st, detail: st === 'unavailable' ? 'Dienst nicht erreichbar (simuliert)' : 'Simulierte Schnittstelle (Vorschau ohne Server)' }));
      },
    },
    /* Aktuelle Warnungen (Frontend Edition): Beispiele, keine Verbindung nach aussen */
    securityNotices: {
      async list() {
        await gate(null, 'read');
        const day = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
        return {
          items: [
            { url: SECURITY_NOTICE_PAGES.weekly, kind: 'weekly' as const, title: 'Beispiel: Gefälschte Paketmeldungen per SMS', publishedOn: day(2) },
            { url: SECURITY_NOTICE_PAGES.warning, kind: 'warning' as const, title: 'Beispiel: Phishing im Namen einer Behörde', publishedOn: day(5) },
          ],
          updatedAt: now(),
        };
      },
    },
    /* 8.3 Wetter (Frontend Edition): Ort echt gespeichert, Vorhersage simuliert – keine Verbindung nach aussen */
    weather: {
      async get() {
        await gate(null, 'read');
        const s = weatherOf();
        if (!s.enabled) return { enabled: false, place: s.place, current: null, hourly: [], fetchedAt: null, stale: false, error: null };
        if (db.controls.servicesDown) return { enabled: true, place: s.place, current: null, hourly: [], fetchedAt: null, stale: false, error: 'Der Wetterdienst ist derzeit nicht erreichbar (simuliert).' };
        return { enabled: true, place: s.place, ...simulatedForecast(new Date()), fetchedAt: now(), stale: false, error: null };
      },
      async settings() {
        await gate(null, 'read');
        return structuredClone(weatherOf());
      },
      async saveSettings(v) {
        await gate('settings.manage', 'write');
        const issues = placeIssues(v.place);
        if (typeof v.enabled !== 'boolean' || issues.length) throw new ApiError('validation', issues[0]?.message ?? 'Wettereinstellungen erwartet.', issues);
        db.state.weather = structuredClone(v);
        audit('settings', 'system', 'update', `Wetter: ${v.enabled ? `angezeigt für ${v.place.name}` : 'ausgeblendet'}`);
        db.persist();
        return structuredClone(v);
      },
      async searchPlaces(q) {
        await gate('settings.manage', 'read');
        const t = q.trim().toLocaleLowerCase('de');
        if (t.length < 2) throw new ApiError('validation', 'Mindestens zwei Zeichen eingeben.');
        return MOCK_PLACES.filter((p) => p.name.toLocaleLowerCase('de').startsWith(t)).map((p) => ({ ...p }));
      },
    },
    /* 8.3 Persönliches Postfach (Frontend Edition): Einstellungen echt, Postfach simuliert */
    mailbox: {
      async settings() {
        await gate(null, 'read');
        return mailboxOf(user().id);
      },
      async save(input) {
        await gate(null, 'write');
        const issues = mailboxIssues(input);
        if (issues.length) throw new ApiError('validation', issues[0]!.message, issues);
        const cur = mailboxOf(user().id);
        if (cur.version !== input.expectedVersion) throw new ApiError('conflict', 'Die Postfach-Einstellungen wurden inzwischen geändert. Bitte neu laden.');
        const { password, clearPassword, expectedVersion: _v, ...rest } = input;
        (db.state.mailbox ??= {})[user().id] = { ...rest, passwordConfigured: password ? true : clearPassword ? false : cur.passwordConfigured, version: cur.version + 1 };
        audit('settings', user().id, cur.version ? 'update' : 'create', `Persönliches Postfach eingerichtet (${input.imapHost || 'ohne Server'})`);
        db.persist();
        return mailboxOf(user().id);
      },
      async test() {
        await gate(null, 'write');
        if (!mailboxOf(user().id).configured) throw new ApiError('validation', 'Zuerst Server, Benutzername und Passwort speichern.');
        if (db.controls.servicesDown) throw new ApiError('validation', 'Verbindung fehlgeschlagen: Server nicht erreichbar (simuliert).');
        return { ok: true as const, message: `Verbindung erfolgreich (simuliert): ${MOCK_UNREAD.length} ungelesene Nachrichten.` };
      },
      async unread() {
        await gate(null, 'read');
        const m = mailboxOf(user().id);
        if (!m.configured) return { configured: false, unread: 0, items: [], checkedAt: null, webmailUrl: '', error: null };
        if (db.controls.servicesDown) return { configured: true, unread: 0, items: [], checkedAt: now(), webmailUrl: m.webmailUrl, error: 'Postfach nicht erreichbar (simuliert).' };
        const base = Date.now();
        return { configured: true, unread: MOCK_UNREAD.length, items: MOCK_UNREAD.map((x, i) => ({ ...x, uid: 100 - i, date: new Date(base - (i + 1) * 47 * 60_000).toISOString() })), checkedAt: now(), webmailUrl: m.webmailUrl, error: null };
      },
      async overview() {
        await gate(null, 'read');
        const m = mailboxOf(user().id);
        const vips = db.state.preferences.vipMails ?? [];
        if (!m.configured) return { ...simulatedMailOverview(Date.now(), '', '', []), configured: false, vip: vips.map((v) => ({ ...v, unread: 0, total: 0, last: null, items: [] })) };
        if (db.controls.servicesDown) return { ...simulatedMailOverview(Date.now(), m.username, m.webmailUrl, []), error: 'Postfach nicht erreichbar (simuliert).' };
        return simulatedMailOverview(Date.now(), m.username, m.webmailUrl, vips);
      },
      async history(address) {
        await gate(null, 'read');
        const m = mailboxOf(user().id);
        if (!m.configured) return { configured: false, address, error: null, lastIn: null, lastOut: null, items: [] };
        return simulatedMailHistory(Date.now(), address.trim().toLowerCase(), m.username);
      },
      async password() {
        await gate(null, 'read');
        const m = mailboxOf(user().id);
        if (!m.passwordConfigured) throw new ApiError('not_found', 'Für dich ist kein Postfach mit Passwort hinterlegt.');
        return { address: m.username, password: 'simuliert-geheim' };
      },
      async webmailLogin() {
        await gate(null, 'read');
        throw new ApiError('not_found', 'Automatische Webmail-Anmeldung ist nicht eingerichtet.');
      },
    },
    meetings: {
      async config() {
        await gate('contacts.read', 'read');
        return { configured: true, origin: MOCK_MEET, simulated: true };
      },
      async list() {
        await gate('contacts.read', 'read');
        return structuredClone(meetingsOf().filter((m) => m.ownerUserId === user().id && !isDeleted(m)).map((m) => ({ ...m, archived: !!m.archived }))).sort((a, b) => (b.startedAt ?? b.plannedAt ?? b.createdAt).localeCompare(a.startedAt ?? a.plannedAt ?? a.createdAt));
      },
      async get(id) {
        await gate('contacts.read', 'read');
        return structuredClone(ownMeeting(id));
      },
      async save(id, input, expectedVersion) {
        await gate('contacts.write', 'write');
        const errs = meetingInputIssues(input);
        if (errs.length) throw new ApiError('validation', 'Bitte Eingaben prüfen.', errs);
        meetingContacts(input.contactIds);
        const at = now();
        if (!id) {
          // Neustart (16.12.2026): Raum eines eigenen Meetings übernehmen (wie Backend)
          const room = input.reuseRoomOf ? ownMeeting(input.reuseRoomOf).room : `cmx-${uuid().replace(/-/g, '')}`;
          const m: Meeting = { id: uuid(), version: 1, title: input.title.trim(), state: 'planned', plannedAt: input.plannedAt, startedAt: null, endedAt: null, durationMinutes: null, notes: stampNotes(input.notes ?? [], []), contactIds: [...input.contactIds], room, inviteUrl: meetingJoinUrl(MOCK_MEET, room), invites: [], ownerUserId: user().id, articleId: input.articleId ?? null, receiptId: null, archived: false, createdAt: at, updatedAt: at };
          meetingsOf().push(m);
          audit('meeting', m.id, 'create', `Meeting „${m.title}“ angelegt`);
          db.persist();
          return structuredClone(m);
        }
        const m = ownMeeting(id);
        if (expectedVersion !== undefined && m.version !== expectedVersion) throw new ApiError('conflict', 'Das Meeting wurde inzwischen geändert. Bitte neu laden.');
        // Beendet (15.12.2026): Teilnehmende nachtragen (Tätigkeit nachträglich), erfasste nicht entfernen
        const late = m.state === 'ended' ? input.contactIds.filter((c) => !m.contactIds.includes(c)) : [];
        if (m.state === 'ended' && m.contactIds.some((c) => !input.contactIds.includes(c))) throw new ApiError('validation', 'Bereits erfasste Teilnehmende eines beendeten Meetings lassen sich nicht entfernen (Tätigkeit ist gebucht). Nachtragen ist möglich.');
        const notes = input.notes ? stampNotes(input.notes, m.notes) : m.notes;
        for (const cid of late) {
          const c = db.state.collections.contacts.find((x) => x.id === cid && !x.deletedAt);
          if (c && bookVisible(db.state, c.addressBookId)) videoActivity(c, m.startedAt!, m.durationMinutes!, joinLight([`Meeting: ${input.title.trim()}`, notesText(notes)].filter(Boolean)));
        }
        if (late.length) audit('meeting', m.id, 'update', `Teilnehmende nachgetragen (${late.length})`);
        Object.assign(m, { title: input.title.trim(), plannedAt: input.plannedAt, notes, contactIds: [...input.contactIds], articleId: input.articleId ?? null, version: m.version + 1, updatedAt: at });
        db.persist();
        return structuredClone(m);
      },
      async bill(id, receiptId) {
        await gate('receipts.write', 'write');
        const m = ownMeeting(id);
        if (receiptId && !db.state.collections.receipts.some((r) => r.id === receiptId && !r.deletedAt)) throw new ApiError('validation', 'Beleg nicht gefunden.');
        Object.assign(m, { receiptId, version: m.version + 1, updatedAt: now() });
        audit('meeting', m.id, 'update', receiptId ? 'Meeting abgerechnet (Beleg verknüpft)' : 'Abrechnung des Meetings aufgehoben');
        db.persist();
        return structuredClone(m);
      },
      async start(id) {
        await gate('contacts.write', 'write');
        const m = ownMeeting(id);
        if (m.state === 'ended') throw new ApiError('validation', 'Dieses Meeting ist bereits beendet. Bitte ein neues anlegen.');
        if (m.state === 'planned') Object.assign(m, { state: 'running', startedAt: now(), plannedAt: m.plannedAt ?? now(), version: m.version + 1, updatedAt: now() });
        db.persist();
        return structuredClone(m);
      },
      async end(id, input, expectedVersion) {
        await gate('contacts.write', 'write');
        const m = ownMeeting(id);
        if (m.version !== expectedVersion) throw new ApiError('conflict', 'Das Meeting wurde inzwischen geändert. Bitte neu laden.');
        if (m.state !== 'running') throw new ApiError('validation', m.state === 'planned' ? 'Das Meeting wurde noch nicht gestartet.' : 'Das Meeting ist bereits beendet.');
        const ended = now();
        const minutes = meetingMinutes(m.startedAt!, ended);
        const notes = stampNotes(input, m.notes);
        const info = joinLight([`Meeting: ${m.title}`, notesText(notes)].filter(Boolean));
        for (const cid of m.contactIds) {
          const c = db.state.collections.contacts.find((x) => x.id === cid && !x.deletedAt);
          if (c && bookVisible(db.state, c.addressBookId)) videoActivity(c, m.startedAt!, minutes, info);
        }
        Object.assign(m, { state: 'ended', endedAt: ended, durationMinutes: minutes, notes, version: m.version + 1, updatedAt: ended });
        db.persist();
        return structuredClone(m);
      },
      async invite(id, input) {
        await gate('contacts.write', 'write');
        const errs = meetingInviteIssues(input);
        if (errs.length) throw new ApiError('validation', 'Bitte Eingaben prüfen.', errs);
        const m = ownMeeting(id);
        if (m.state === 'ended') throw new ApiError('validation', 'Das Meeting ist bereits beendet.');
        for (const r of input.recipients) m.invites.push({ email: r.email.trim(), name: r.name, state: 'sent', error: null, sentAt: now() });
        audit('meeting', id, 'update', `Einladung zu „${m.title}“ an ${input.recipients.length} Empfänger versandt (simuliert)`);
        db.persist();
        return structuredClone(m);
      },
      async joinUrl(id) {
        await gate('contacts.read', 'read');
        return { url: meetingJoinUrl(MOCK_MEET, ownMeeting(id).room, { name: user().displayName }) };
      },
      async remove(id) {
        await gate('contacts.write', 'write');
        const m = ownMeeting(id);
        if (m.state === 'running') throw new ApiError('validation', 'Ein laufendes Meeting zuerst beenden.');
        Object.assign(m as MockMeeting, { deletedAt: now(), version: m.version + 1, updatedAt: now() });
        audit('meeting', id, 'delete', `Meeting „${m.title}“ in den Papierkorb verschoben`);
        db.persist();
      },
      async setArchived(id, archived) {
        await gate('contacts.write', 'write');
        const m = ownMeeting(id);
        Object.assign(m, { archived, version: m.version + 1, updatedAt: now() });
        audit('meeting', id, 'archive', `Meeting „${m.title}“ ${archived ? 'archiviert' : 'aus Archiv geholt'}`);
        db.persist();
        return structuredClone(m);
      },
      async duplicate(id) {
        await gate('contacts.write', 'write');
        const src = ownMeeting(id);
        const at = now();
        const room = `cmx-${uuid().replace(/-/g, '')}`;
        const m: Meeting = { id: uuid(), version: 1, title: src.title, state: 'planned', plannedAt: null, startedAt: null, endedAt: null, durationMinutes: null, notes: src.notes.map((n) => ({ ...n, id: uuid() })), contactIds: [...src.contactIds], room, inviteUrl: meetingJoinUrl(MOCK_MEET, room), invites: [], ownerUserId: user().id, articleId: src.articleId ?? null, receiptId: null, archived: false, createdAt: at, updatedAt: at };
        meetingsOf().push(m);
        audit('meeting', m.id, 'create', `Meeting „${m.title}“ dupliziert`);
        db.persist();
        return structuredClone(m);
      },
    },
    /* 1.14 KI-Auswertung: deterministische Beispielauswertung statt Modell (deutlich als simuliert gekennzeichnet) */
    assistant: {
      async list() {
        await gate(null, 'read');
        return (db.state.assistantChats ?? [])
          .filter((c) => c.userId === user().id)
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
          .map(({ id, title, state, updatedAt }) => ({ id, title, state, updatedAt }));
      },
      async get(id) {
        await gate(null, 'read');
        return mockChatOut(mockChat(id));
      },
      async send(text, chatId) {
        await gate(null, 'read');
        const t = assistantText(text);
        if (t === null) throw new ApiError('validation', `Bitte eine Nachricht mit höchstens ${ASSISTANT_LIMITS.textMax} Zeichen eingeben.`);
        const list = (db.state.assistantChats ??= []);
        let c = chatId ? mockChat(chatId) : null;
        if (!c) {
          c = { id: uuid(), title: lightPreview(t).replace(/\s+/g, ' ').slice(0, 80), state: 'idle', updatedAt: now(), model: MOCK_AI_MODEL, error: '', messages: [], userId: user().id };
          list.push(c);
        }
        for (const m of c.messages) if (m.actionState === 'pending') Object.assign(m, { actionState: 'rejected', content: 'Übergangen (neue Nachricht).', decidedBy: user().displayName, decidedAt: now() });
        const msg = (role: AssistantMessage['role'], content: string, extra: Partial<AssistantMessage> = {}): AssistantMessage => ({ id: uuid(), role, content, toolName: null, toolTitle: null, toolArgs: null, actionState: null, decidedBy: null, decidedAt: null, createdAt: now(), ...extra });
        c.messages.push(msg('user', t));
        // simulierte Qwen-Antwort: nachschlagen, bei Rechnungen einen Vorschlag zur Freigabe
        const contacts = db.state.collections.contacts.filter((x) => !x.deletedAt);
        c.messages.push(msg('tool', JSON.stringify({ total: contacts.length }), { toolName: 'list_records', toolTitle: 'Datensätze suchen', toolArgs: JSON.stringify({ resource: 'contacts', search: lightPreview(t).slice(0, 30) }) }));
        if (/rechnung|offerte|ticket|aufgabe/i.test(t)) {
          const kind = /rechnung/i.test(t) ? 'receipts' : /offerte/i.test(t) ? 'receipts' : /ticket/i.test(t) ? 'tickets' : 'tasks';
          c.messages.push(msg('assistant', 'Ich habe einen Entwurf vorbereitet. Bitte prüfen und freigeben.'));
          c.messages.push(msg('action', '', { toolName: 'create_record', toolTitle: 'Datensatz anlegen', toolArgs: JSON.stringify({ resource: kind, data: { status: 'draft', title: lightPreview(t).slice(0, 60) } }), actionState: 'pending' }));
          c.state = 'waiting';
        } else {
          c.messages.push(msg('assistant', `Simulierte KI: In CMX One sind ${contacts.length} Kontakte erfasst. Im echten Betrieb antwortet hier das Qwen-Modell deiner Installation.`));
          c.state = 'idle';
        }
        c.updatedAt = now();
        db.persist();
        return mockChatOut(c);
      },
      async approve(chatId, messageId) {
        await gate(null, 'write');
        const c = mockChat(chatId);
        const m = c.messages.find((x) => x.id === messageId && x.actionState === 'pending');
        if (!m) throw new ApiError('conflict', 'Dieser Vorschlag wurde bereits entschieden.');
        Object.assign(m, { actionState: 'approved', content: JSON.stringify({ ok: true, simulated: true }), decidedBy: user().displayName, decidedAt: now() });
        c.messages.push({ id: uuid(), role: 'assistant', content: 'Erledigt (simuliert). Der Entwurf liegt bereit.', toolName: null, toolTitle: null, toolArgs: null, actionState: null, decidedBy: null, decidedAt: null, createdAt: now() });
        c.state = 'idle';
        c.updatedAt = now();
        db.persist();
        return mockChatOut(c);
      },
      async reject(chatId, messageId) {
        await gate(null, 'read');
        const c = mockChat(chatId);
        const m = c.messages.find((x) => x.id === messageId && x.actionState === 'pending');
        if (!m) throw new ApiError('conflict', 'Dieser Vorschlag wurde bereits entschieden.');
        Object.assign(m, { actionState: 'rejected', content: 'Abgelehnt.', decidedBy: user().displayName, decidedAt: now() });
        c.state = 'idle';
        c.updatedAt = now();
        db.persist();
        return mockChatOut(c);
      },
    },
    spam: mailscan.spam,
    employee: mockEmployee({ db, gate, user, audit, api: () => api, sources: async (id) => (await mockAiSources('ticket', id)).sources }),
    ai: {
      async config() {
        await gate(null, 'read');
        return { configured: true, model: MOCK_AI_MODEL, simulated: true };
      },
      async start(task, targetId) {
        await gate(`${AI_TASK_MODULE[task]}.read`, 'read');
        const list = (db.state.aiAnalyses ??= []);
        if (list.filter((x) => x.userId === user().id && x.state === 'running').length >= 2) throw new ApiError('conflict', 'Es laufen bereits zwei KI-Auswertungen. Bitte warten, bis eine abgeschlossen ist.');
        const { sources, similar } = await mockAiSources(task, targetId);
        const { facts, skipped } = aiFitFacts(sources);
        if (!facts.length) throw new ApiError('validation', skipped ? 'Die Quellen enthalten Zugangsdaten und werden der KI nicht vorgelegt.' : 'Keine geeigneten Quellen für die KI vorhanden.');
        const a: AiAnalysis & { userId: Id } = { id: uuid(), task, targetId, state: 'running', model: MOCK_AI_MODEL, facts, interpretation: null, similar, skipped, error: '', elapsedMs: null, createdAt: now(), finishedAt: null, userId: user().id };
        list.push(a);
        audit(task, targetId, 'access', `KI-Auswertung mit ${facts.length} Quelle(n) (simuliert)`);
        db.persist();
        const { userId: _u, ...out } = a;
        return structuredClone(out);
      },
      async get(id) {
        await gate(null, 'read');
        const a = (db.state.aiAnalyses ?? []).find((x) => x.id === id && x.userId === user().id);
        if (!a) throw new ApiError('not_found', 'KI-Auswertung nicht gefunden.');
        await gate(`${AI_TASK_MODULE[a.task]}.read`, 'read');
        mockAiFinish(a);
        const { userId: _u, ...out } = a;
        return structuredClone(out);
      },
      async latest(task, targetId) {
        await gate(`${AI_TASK_MODULE[task]}.read`, 'read');
        const a = (db.state.aiAnalyses ?? []).filter((x) => x.userId === user().id && x.task === task && x.targetId === targetId).sort((x, y) => y.createdAt.localeCompare(x.createdAt))[0];
        if (!a) return null;
        mockAiFinish(a);
        const { userId: _u, ...out } = a;
        return structuredClone(out);
      },
    },
    calendarSync: {
      async get() {
        await gate('tasks.read', 'read');
        return structuredClone(db.state.calendarSync?.[user().id] ?? null);
      },
      async save(input) {
        await gate('tasks.write', 'write');
        const all = (db.state.calendarSync ??= {});
        const cur = all[user().id];
        const errs = syncInputIssues(input, !!cur?.hasPassword, false, 'CalDAV-Adresse');
        if (errs.length) throw new ApiError('validation', 'Bitte Eingaben prüfen.', errs);
        if (!input.enabled && !input.url.trim()) delete all[user().id];
        else {
          const url = davCollectionUrl(input.url);
          const fresh = !cur || cur.url !== url;
          all[user().id] = {
            enabled: input.enabled,
            url,
            username: input.username.trim(),
            hasPassword: input.password === undefined ? !!cur?.hasPassword : input.password !== '',
            state: fresh ? 'never' : cur!.state,
            lastRunAt: fresh ? null : cur!.lastRunAt,
            lastSuccessAt: fresh ? null : cur!.lastSuccessAt,
            error: null,
            conflicts: 0,
            failed: 0,
            skipped: 0,
            last: fresh ? null : cur!.last,
          };
        }
        audit('calendar_sync', user().id, 'update', all[user().id] ? `Kalender-Abgleich ${input.enabled ? 'aktiviert' : 'gespeichert (inaktiv)'}` : 'Kalender-Abgleich entfernt');
        db.persist();
        return structuredClone(all[user().id] ?? null);
      },
      async test() {
        await gate('tasks.write', 'write');
        if (!db.state.calendarSync?.[user().id]) throw new ApiError('validation', 'Bitte zuerst CalDAV-Adresse und Zugangsdaten speichern.');
        return { ok: true, message: 'Simulation: Verbindung in Ordnung (in der Frontend-Edition wird Stalwart nicht kontaktiert).' };
      },
      async run() {
        await gate('tasks.write', 'write');
        const s = db.state.calendarSync?.[user().id];
        if (!s?.enabled) throw new ApiError('validation', 'Der Kalender-Abgleich ist nicht aktiv.');
        const at = new Date().toISOString();
        Object.assign(s, { state: 'ok', lastRunAt: at, lastSuccessAt: at, error: null, last: { at, pulled: 0, pushed: 0, deleted: 0, conflicts: 0, failed: 0, message: 'Simulation: keine Termine übertragen' } });
        db.persist();
        return structuredClone(s);
      },
      async resolveConflict() {
        await gate('tasks.write', 'write');
        throw new ApiError('not_found', 'Kein offener Konflikt für diesen Termin.');
      },
    },
    booking: {
      async settings() {
        await gate('tasks.read', 'read');
        return structuredClone(db.state.booking?.[user().id] ?? BOOKING_DEFAULTS);
      },
      async save(input) {
        await gate('tasks.write', 'write');
        const errs = bookingSettingsIssues(input);
        if (errs.length) throw new ApiError('validation', 'Bitte Eingaben prüfen.', errs);
        const cur = db.state.booking?.[user().id]?.calendars ?? [];
        const calendars = input.calendars.map((c) => {
          const old = cur.find((x) => x.id === c.id);
          return { id: old?.id ?? uuid(), label: c.label.trim(), host: c.url !== undefined ? new URL(bookingCalendarUrl(c.url)!).hostname : (old?.host ?? ''), lastSuccessAt: c.url !== undefined ? new Date().toISOString() : (old?.lastSuccessAt ?? null), error: null };
        });
        const hours = [...input.hours].sort((a, b) => a.day - b.day || a.start.localeCompare(b.start));
        (db.state.booking ??= {})[user().id] = { enabled: input.enabled, leadHours: input.leadHours, hours, calendars };
        audit('booking_settings', user().id, 'update', `Terminbuchung ${input.enabled ? 'eingeschaltet' : 'ausgeschaltet'}, buchbare Zeiten gespeichert`);
        db.persist();
        return structuredClone(db.state.booking![user().id]!);
      },
      async people() {
        await gate('articles.read', 'read');
        return bookingPeople();
      },
      async saveSurcharges(input) {
        await gate('settings.manage', 'write');
        const parsed = input.map((x) => ({ ...x, value: parseSurcharge(x.surcharge) }));
        const bad = parsed.filter((x) => x.value === undefined);
        if (bad.length) throw new ApiError('validation', 'Bitte Eingaben prüfen.', bad.map((x) => ({ field: `surcharge.${x.userId}`, message: 'Zum Beispiel 50% oder 50.' })));
        for (const x of parsed) {
          db.state.bookingSurcharges ??= {};
          if (x.value) db.state.bookingSurcharges[x.userId] = x.value;
          else delete db.state.bookingSurcharges[x.userId];
        }
        audit('booking_settings', user().id, 'update', 'Zuschläge je Mitarbeiter gespeichert');
        db.persist();
        return bookingPeople();
      },
    },
    addressBooks: {
      async list() {
        await gate('contacts.read', 'read');
        return mockBooks(db.state).filter((b) => bookVisible(db.state, b.id)).sort(bookOrder).map(bookDto);
      },
      async save(id, input, expectedVersion) {
        await gate('contacts.write', 'write');
        const errs = addressBookIssues(input);
        if (input.kind === 'team' && input.groupId && !db.state.lookups.some((l) => l.id === input.groupId && l.type === 'project.group')) errs.push({ field: 'groupId', message: 'Gruppe existiert nicht.' });
        if (errs.length) throw new ApiError('validation', 'Bitte Eingaben prüfen.', errs);
        const books = mockBooks(db.state);
        if (!id) {
          if (input.kind !== 'private' && user().role !== 'admin') throw new ApiError('forbidden', 'Globale und Team-Adressbücher legt die Administration an.');
          const b: MockAddressBook = { id: uuid(), name: input.name.trim(), kind: input.kind, groupId: input.kind === 'team' ? input.groupId : null, ownerUserId: input.kind === 'private' ? user().id : null, isDefault: false, version: 1, sync: null };
          books.push(b);
          audit('address_book', b.id, 'create', `Adressbuch „${b.name}“ angelegt`);
          db.persist();
          return bookDto(b);
        }
        const b = manageable(id);
        if (expectedVersion !== undefined && b.version !== expectedVersion) throw new ApiError('conflict', 'Das Adressbuch wurde inzwischen geändert. Bitte neu laden.');
        if (input.kind !== b.kind) throw new ApiError('validation', 'Die Art eines Adressbuchs lässt sich nicht ändern (Sichtbarkeit aller Kontakte). Bitte ein neues Buch anlegen und Kontakte verschieben.', [{ field: 'kind', message: 'Art ist fest.' }]);
        Object.assign(b, { name: input.name.trim(), groupId: input.kind === 'team' ? input.groupId : null, version: b.version + 1 });
        audit('address_book', b.id, 'update', `Adressbuch „${b.name}“ geändert`);
        db.persist();
        return bookDto(b);
      },
      async remove(id, moveTo) {
        await gate('contacts.write', 'write');
        const b = manageable(id);
        if (b.isDefault) throw new ApiError('validation', 'Das Standardadressbuch kann nicht gelöscht werden.');
        if (moveTo === id) throw new ApiError('validation', 'Zielbuch muss ein anderes Adressbuch sein.');
        const target = mockBooks(db.state).find((x) => x.id === moveTo && bookVisible(db.state, x.id));
        if (!target) throw new ApiError('not_found', 'Zieladressbuch nicht gefunden.');
        let n = 0;
        for (const c of db.state.collections.contacts)
          if ((c.addressBookId || DEFAULT_ADDRESS_BOOK_ID) === id) {
            c.addressBookId = target.id;
            c.version++;
            n++;
          }
        db.state.addressBooks = mockBooks(db.state).filter((x) => x.id !== id);
        audit('address_book', id, 'delete', `Adressbuch „${b.name}“ gelöscht, ${n} Kontakt(e) nach „${target.name}“ verschoben`);
        db.persist();
      },
      async saveSync(id, input) {
        await gate('contacts.write', 'write');
        const b = manageable(id);
        const errs = syncInputIssues(input, !!b.sync?.hasPassword);
        if (errs.length) throw new ApiError('validation', 'Bitte Eingaben prüfen.', errs);
        if (!input.enabled && !input.url.trim()) b.sync = null;
        else {
          const url = davCollectionUrl(input.url);
          const fresh = !b.sync || b.sync.url !== url;
          b.sync = {
            enabled: input.enabled,
            url,
            username: input.username.trim(),
            hasPassword: input.password === undefined ? !!b.sync?.hasPassword : input.password !== '',
            state: fresh ? 'never' : b.sync!.state,
            lastRunAt: fresh ? null : b.sync!.lastRunAt,
            lastSuccessAt: fresh ? null : b.sync!.lastSuccessAt,
            error: null,
            last: fresh ? null : b.sync!.last,
          };
        }
        audit('address_book', id, 'update', b.sync ? `Abgleich für „${b.name}“ ${input.enabled ? 'aktiviert' : 'gespeichert (inaktiv)'}` : `Abgleich für „${b.name}“ entfernt`);
        db.persist();
        return bookDto(b);
      },
      async testSync(id) {
        await gate('contacts.write', 'write');
        const b = manageable(id);
        if (!b.sync) throw new ApiError('validation', 'Bitte zuerst CardDAV-Adresse und Zugangsdaten speichern.');
        return { ok: true, message: 'Simulation: Verbindung in Ordnung (in der Frontend-Edition wird Stalwart nicht kontaktiert).' };
      },
      async runSync(id) {
        await gate('contacts.write', 'write');
        const b = manageable(id);
        if (!b.sync?.enabled) throw new ApiError('validation', 'Der Abgleich ist für dieses Adressbuch nicht aktiv.');
        const at = new Date().toISOString();
        b.sync = { ...b.sync, state: 'ok', lastRunAt: at, lastSuccessAt: at, error: null, last: { at, pulled: 0, pushed: 0, deleted: 0, conflicts: 0, failed: 0, message: 'Simulation: keine Änderungen übertragen' } };
        db.persist();
        return bookDto(b);
      },
      async resolveConflict() {
        await gate('contacts.write', 'write');
        throw new ApiError('not_found', 'Kein offener Konflikt für diesen Kontakt.');
      },
    },
    siteGeneration: {
      async brief(id) {
        await gate('instances.read', 'read');
        return structuredClone(siteGen(id).g.brief);
      },
      async saveBrief(id, input) {
        await gate('instances.write', 'write');
        const { g } = siteGen(id);
        if (g.brief.version !== input.expectedVersion) throw new ApiError('conflict', 'Die Beschreibung wurde inzwischen geändert. Bitte neu laden.');
        const errs = siteBriefIssues(input);
        if (errs.length) throw new ApiError('validation', 'Bitte Eingaben prüfen.', errs);
        const known = new Map([...g.brief.images.map((x) => [x.id, x] as const), ...[...mockImages].map(([k, v]) => [k, v.meta] as const)]);
        const { expectedVersion, images, ...text } = input;
        g.brief = { ...text, images: images.filter((x) => known.has(x.id)).map((x) => ({ ...known.get(x.id)!, alt: x.alt })), version: expectedVersion + 1 };
        db.persist();
        return structuredClone(g.brief);
      },
      async uploadImage(id, file) {
        await gate('instances.write', 'write');
        siteGen(id);
        const meta = { id: uuid(), name: file.name, mime: file.type, size: file.size, alt: '' };
        mockImages.set(meta.id, { url: URL.createObjectURL(file), meta });
        return { ...meta };
      },
      imageUrl: (_id, image) => mockImages.get(image)?.url ?? 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg"/%3E',
      async info(id) {
        await gate('instances.read', 'read');
        advanceGeneration(id);
        return generationInfo(id);
      },
      async preview(id) {
        await hsAdmin('instances.write');
        siteGen(id);
        return { manualCommits: 0 };
      },
      async start(id, { changeRequest }) {
        await hsAdmin('instances.write');
        const x = generationInfo(id);
        if (x.blocker) throw new ApiError('validation', x.blocker.text);
        const step = (s: string, msg: string) => ({ step: s, state: 'ok' as const, msg });
        const model = claudeState().model;
        siteGen(id).g.runs.unshift({ id: uuid(), state: 'running', versionNo: null, model, servedModel: '', changeRequest, costUsd: 0, commit: null, summary: '', placeholders: [], error: null, actorName: user().displayName, startedAt: now(), finishedAt: null, steps: [], pending: [step('gen_prepare', 'Dateien gelesen'), step('gen_design', '14 Dateien geschrieben'), step('gen_check', 'Regeln eingehalten'), step('gen_save', 'Ein Commit'), step('gen_build', 'Gebaut'), step('gen_deliver', x.stageDomain ?? ''), step('gen_done', 'Fertig')] });
        db.persist();
        return generationInfo(id);
      },
      async cancel(id) {
        await hsAdmin('instances.write');
        const r = siteGen(id).g.runs[0];
        if (r?.state === 'running') {
          const cur = r.steps.at(-1);
          if (cur?.state === 'running') cur.state = 'fail';
          Object.assign(r, { state: 'cancelled', finishedAt: now(), error: 'Abgebrochen. Die Website ist unverändert.', pending: [] });
        }
        db.persist();
        return generationInfo(id);
      },
    },
    websites: {
      async list() {
        await gate('instances.read', 'read');
        siteWork();
        return db.state.collections.instances
          .filter((i) => !i.deletedAt && i.application === WEBSITE_APPLICATION)
          .sort((a, b) => a.name.localeCompare(b.name, 'de-CH'))
          .map((i) => siteDto(i.id)!)
          .filter(Boolean);
      },
      async get(instanceId) {
        await gate('instances.read', 'read');
        siteWork();
        const w = siteDto(instanceId);
        if (!w) throw new ApiError('not_found', 'Website nicht gefunden.');
        return w;
      },
      async create(input, requestKey) {
        await hsAdmin('instances.write');
        const domain = normalizeDomain(input.domain);
        const errs = websiteCreateIssues({ ...input, domain });
        if (errs.length) throw new ApiError('validation', 'Bitte Eingaben prüfen.', errs);
        void requestKey;
        if (Object.values(db.state.websites ?? {}).some((w) => w.domains.includes(domain))) throw new ApiError('validation', 'Bitte Eingaben prüfen.', [{ field: 'domain', message: 'Diese Domain gehört schon zu einer Website.' }]);
        const base = { name: input.name.trim(), status: 'unknown' as const, serverId: input.serverId, domain, application: WEBSITE_APPLICATION, appVersion: '', contactId: input.contactId, notes: [], responsibleUserId: user().id, installPath: `/srv/cmx/astro/${domain}`, url: `https://${domain}`, tags: [] as string[] };
        // Nachholen (17.12.2026): bestehende Instanz ohne Website übernehmen
        let inst;
        if (input.instanceId) {
          const old = await instances.get(input.instanceId);
          if (db.state.websites?.[old.id]) throw new ApiError('validation', 'Bitte Eingaben prüfen.', [{ field: 'name', message: 'Diese Instanz ist schon eine Website.' }]);
          inst = await instances.save({ id: old.id, expectedVersion: old.version, data: { ...base, status: old.status, appVersion: old.appVersion, notes: old.notes, responsibleUserId: old.responsibleUserId, tags: old.tags, installPath: old.installPath || base.installPath } });
        } else inst = await instances.save({ data: base });
        (db.state.websites ??= {})[inst.id] = { repoOwner: 'cmx-websites', repoName: domain, domains: [domain], version: 1, builds: [], deploys: [] };
        audit('instance', inst.id, 'create', 'Website angelegt (simuliert)');
        db.persist();
        return siteDto(inst.id)!;
      },
      async repairRepo(instanceId) {
        await hsAdmin('instances.write');
        return this.get(instanceId);
      },
      async settings(instanceId) {
        await gate('instances.read', 'read');
        const w = siteState(instanceId);
        if (!w) throw new ApiError('not_found', 'Website nicht gefunden.');
        return { domains: [...w.domains], version: w.version };
      },
      async saveSettings(instanceId, input) {
        await hsAdmin('instances.write');
        const w = siteState(instanceId);
        if (!w) throw new ApiError('not_found', 'Website nicht gefunden.');
        const clean = { ...input, domains: input.domains.map(normalizeDomain) };
        const errs = websiteSettingsIssues(clean);
        if (errs.length) throw new ApiError('validation', 'Bitte Eingaben prüfen.', errs);
        if (w.version !== input.expectedVersion) throw new ApiError('conflict', 'Die Einstellungen wurden inzwischen geändert. Bitte neu laden.');
        const taken = clean.domains.filter((d) => Object.entries(db.state.websites ?? {}).some(([id, x]) => id !== instanceId && x.domains.includes(d)));
        if (taken.length) throw new ApiError('validation', 'Bitte Eingaben prüfen.', [{ field: 'domains', message: `Schon bei einer anderen Website: ${taken.join(', ')}` }]);
        w.domains = clean.domains;
        w.version++;
        const inst = db.state.collections.instances.find((x) => x.id === instanceId)!;
        Object.assign(inst, { domain: w.domains[0], url: `https://${w.domains[0]}` });
        audit('instance', instanceId, 'update', 'Website-Domains gespeichert (simuliert)');
        db.persist();
        return this.settings(instanceId);
      },
      async forms(instanceId) {
        await gate('instances.read', 'read');
        const fi = db.state.collections.instances.find((x) => x.id === instanceId);
        const kind = siteState(instanceId) ? 'astro' : fi && isWordPress(fi.application) ? 'wordpress' : null;
        if (!kind) throw new ApiError('not_found', 'Website nicht gefunden.');
        const f = ((db.state.websiteForms ??= {})[instanceId] ??= { key: `sim${instanceId.replace(/-/g, '').slice(0, 21)}`, mode: 'stalwart', mailbox: null, smtpHost: '', smtpPort: 587, smtpTls: 'starttls', smtpUser: '', passwordConfigured: false, fromAddress: '', fromName: '', recipients: [], version: 1 });
        const { key, ...rest } = f;
        return { ...rest, kind, recipients: [...f.recipients], endpoint: kind === 'astro' ? `https://forms.example.invalid/f/${key}` : null, mailServer: true };
      },
      async saveForms(instanceId, input) {
        await hsAdmin('instances.write');
        const cur = await this.forms(instanceId);
        const clean = { ...input, recipients: input.recipients.map((x) => x.trim()).filter(Boolean), password: input.password || undefined };
        const wp = cur.kind === 'wordpress';
        const errs = websiteFormsIssues(clean, !wp);
        if (wp && clean.mode === 'custom' && clean.smtpPort !== 465 && clean.smtpPort !== 587) errs.push({ field: 'smtpPort', message: 'Für WordPress Port 465 oder 587.' });
        if (errs.length) throw new ApiError('validation', 'Bitte Eingaben prüfen.', errs);
        if (cur.version !== input.expectedVersion) throw new ApiError('conflict', 'Die Formular-Einstellungen wurden inzwischen geändert. Bitte neu laden.');
        const f = db.state.websiteForms![instanceId]!;
        const inst = db.state.collections.instances.find((x) => x.id === instanceId)!;
        Object.assign(f, {
          mode: clean.mode,
          smtpHost: clean.smtpHost.trim(),
          smtpPort: clean.smtpPort,
          smtpTls: clean.smtpTls,
          smtpUser: clean.smtpUser.trim(),
          passwordConfigured: f.passwordConfigured || !!clean.password,
          fromAddress: clean.fromAddress.trim(),
          fromName: clean.fromName.trim(),
          recipients: clean.recipients,
          mailbox: f.mailbox ?? (clean.mode === 'stalwart' ? `web-${inst.domain.replace(/[^a-z0-9]+/g, '-')}@example.invalid` : null),
          version: f.version + 1,
        });
        audit('instance', instanceId, 'update', wp ? 'Mailversand gespeichert (simuliert)' : 'Formulare gespeichert (simuliert)');
        db.persist();
        const saved = await this.forms(instanceId);
        return wp ? { ...saved, applied: { ok: true, message: 'WordPress sendet jetzt so (simuliert).' } } : saved;
      },
      async testForms(instanceId, input) {
        await hsAdmin('instances.write');
        const f = await this.forms(instanceId);
        const wp = f.kind === 'wordpress';
        if (input) {
          const errs = websiteFormsIssues({ ...input, recipients: input.recipients.map((x) => x.trim()).filter(Boolean) }, !wp);
          if (errs.length) throw new ApiError('validation', 'Bitte Eingaben prüfen.', errs);
          if (input.mode === 'stalwart' && !f.mailbox) throw new ApiError('validation', 'Das Absender-Postfach wird beim Speichern angelegt – zuerst speichern.');
        }
        const to = wp ? [user().email] : (input?.recipients ?? f.recipients).map((x) => x.trim()).filter(Boolean);
        if (!to.length) throw new ApiError('validation', 'Zuerst mindestens einen Empfänger eintragen.');
        return { sentTo: to };
      },
      async stats(instanceId, period) {
        await this.forms(instanceId); // prüft Recht und Art der Instanz
        const i = db.state.collections.instances.find((x) => x.id === instanceId)!;
        const st = hostingState().stages?.[instanceId];
        const live = !st || !!st.liveAt;
        const available = isHosted(i, db.state);
        const t = visitorSample(period);
        const f = t.visitors / 1284;
        const list = (x: [string, number][]) => x.map(([name, n]) => ({ name, visitors: Math.round(n * f) }));
        const counts = (x: [string, number][]) => x.map(([name, n]) => ({ name, count: Math.round(n * f) }));
        const sources = list([['google.com', 534], ['instagram.com', 97], ['local.ch', 64], ['bing.com', 41]]);
        const otherSources = Math.round(58 * f);
        return {
          available,
          installed: available,
          live,
          numbers:
            available && live
              ? {
                  ...t,
                  pages: list([['/', 1012], ['/angebot', 431], ['/kontakt', 208]]),
                  sources,
                  otherSources,
                  direct: t.visitors - otherSources - sources.reduce((n, x) => n + x.visitors, 0),
                  links: counts([['instagram.com/blumio', 86], ['+41 44 000 00 00', 52], ['/preisliste.pdf', 31]]),
                  events: counts([['Link angeklickt', 104], ['Telefonnummer angeklickt', 52], ['Datei heruntergeladen', 31], ['Formular abgeschickt', 24]]),
                }
              : null,
          error: null,
          url: available ? 'https://stats.example.invalid/' : null,
        };
      },
      async visitors(scope, period) {
        await gate('instances.read', 'read');
        const hosted = db.state.collections.instances.filter((x) => !x.archived && !x.deletedAt && isHosted(x, db.state) && ('serverId' in scope ? x.serverId === scope.serverId : 'contactId' in scope ? x.contactId === scope.contactId : true));
        const sites = hosted.map((x, n) => ({ instanceId: x.id, name: x.name, domain: x.domain, url: 'https://stats.example.invalid/', ...visitorSample(period, 1 / (n + 1)) })).sort((a, b) => b.visitors - a.visitors);
        const series = visitorSample(period).series.map((p, k) => ({ at: p.at, visitors: sites.reduce((n, x) => n + x.series[k]!.visitors, 0), pageviews: sites.reduce((n, x) => n + x.series[k]!.pageviews, 0) }));
        return { available: sites.length > 0, visitors: sites.reduce((n, x) => n + x.visitors, 0), pageviews: sites.reduce((n, x) => n + x.pageviews, 0), series, sites: sites.map(({ series: _, ...x }) => x), error: null };
      },
      async deploys(instanceId) {
        await gate('instances.read', 'read');
        siteWork();
        return (siteState(instanceId)?.deploys ?? []).slice(0, 30).map(siteOut);
      },
      async previewDeploy(instanceId, commit) {
        await hsAdmin('instances.write');
        const { w, inst, hash } = siteIntent(instanceId, commit);
        const server = db.state.collections.servers.find((x) => x.id === inst.serverId)?.name ?? '';
        return {
          intentHash: await hash,
          effects: `Liefert „${inst.name}“ mit Commit ${commit.slice(0, 8)} auf ${server} aus (simuliert).`,
          steps: [`Build ${commit.slice(0, 8)} (site.tar.zst) aus der Forgejo-Registry laden`, `cmx-instance deploy astro ${w.domains[0]}: neues Release unter /srv/cmx/astro/${w.domains[0]}/releases entpacken`, '„current“ ohne Unterbruch umschalten'],
        };
      },
      async deploy(instanceId, commit, intentHash, requestKey) {
        await hsAdmin('instances.write');
        const w0 = siteState(instanceId);
        const prev = w0?.deploys.find((d) => d.actorId === user().id && d.requestKey === requestKey);
        if (prev) return siteOut(prev);
        const { w, hash } = siteIntent(instanceId, commit);
        if ((await hash) !== intentHash) throw new ApiError('conflict', 'Website, Server oder Einstellungen haben sich geändert. Bitte die Vorschau neu öffnen.');
        if (w.deploys.some((d) => d.state === 'running')) throw new ApiError('conflict', 'Auf dieser Website läuft gerade eine Auslieferung.');
        for (const d of w.deploys.filter((x) => x.state === 'queued')) Object.assign(d, { state: 'cancelled', finishedAt: now(), error: 'Durch eine neuere Auslieferung ersetzt.' });
        const live = w.deploys.find((d) => d.state === 'succeeded');
        const trigger = live && w.builds[0]?.commit !== commit ? 'rollback' : 'manual';
        const d = { id: uuid(), instanceId, commit, trigger: trigger as WebsiteDeploy['trigger'], state: 'queued' as const, label: `${DEPLOY_TRIGGER_TEXT[trigger]} · ${commit.slice(0, 8)}`, exitCode: null, output: '', error: null, actorName: user().displayName, createdAt: now(), startedAt: null, finishedAt: null, actorId: user().id, requestKey };
        w.deploys.unshift(d);
        audit('instance', instanceId, 'update', `Auslieferung freigegeben: ${DEPLOY_TRIGGER_TEXT[trigger]} (${commit.slice(0, 8)}, simuliert)`);
        db.persist();
        return siteOut(d);
      },
      async cancel(deployId) {
        await hsAdmin('instances.write');
        for (const w of Object.values(db.state.websites ?? {})) {
          const d = w.deploys.find((x) => x.id === deployId);
          if (!d) continue;
          if (d.state !== 'queued') throw new ApiError('conflict', 'Die Auslieferung läuft bereits oder ist abgeschlossen.');
          Object.assign(d, { state: 'cancelled', finishedAt: now() });
          db.persist();
          return siteOut(d);
        }
        throw new ApiError('not_found', 'Auslieferung nicht gefunden.');
      },
    },
    /* Hosting-Server (simuliert): jeder Abruf schaltet den Lauf einen Schritt weiter (Live-Fortschritt im Test) */
    hosting: {
      async get(serverId) {
        await gate('servers.read', 'read');
        const s = db.state.collections.servers.find((x) => x.id === serverId && !x.deletedAt);
        if (!s) throw new ApiError('not_found', 'Server nicht gefunden.');
        const h = hostingState();
        const run = advanceRun(h.runs.filter((r) => r.serverId === serverId && r.kind === 'bootstrap').at(-1));
        const sh = h.servers[serverId];
        return { configured: true, state: sh?.state ?? 'none', ipv6: sh?.ipv6 ?? '', os: sh?.os ?? null, bootstrapVersion: sh?.version ?? null, capabilities: sh?.capabilities ?? [], fingerprint: db.state.cmxAccess?.[serverId]?.fingerprint ?? null, run: run ? hostingRunOut(run) : null };
      },
      async prepare(serverId, input) {
        await hsAdmin('servers.write');
        const s = db.state.collections.servers.find((x) => x.id === serverId && !x.deletedAt);
        if (!s) throw new ApiError('not_found', 'Server nicht gefunden.');
        const h = hostingState();
        const sh = (h.servers[serverId] ??= { state: 'none', ipv6: '', os: null, version: null, capabilities: [], keysOk: false });
        // geprüfter CMX-Zugang reicht (bestehender Hosting-Server nach einer Neuinstallation, Regel 87)
        const known = db.state.cmxAccess?.[serverId]?.fingerprint;
        const issues = prepareIssues({ name: s.name, ipAddress: s.ipAddress }, input, !sh.keysOk && !known);
        if (issues.length) throw new ApiError('validation', issues[0]!.message, issues.map((i) => ({ field: i.field, message: i.message })));
        if (!known && input.fingerprint !== MOCK_HOST_FP) {
          if (input.fingerprint) throw new ApiError('conflict', 'Der Host-Schlüssel des Servers stimmt nicht mit dem bestätigten Fingerabdruck überein. Verbindung abgelehnt.');
          return { state: 'confirm', fingerprint: MOCK_HOST_FP };
        }
        if (h.runs.some((r) => r.serverId === serverId && r.state === 'running')) throw new ApiError('conflict', 'Auf diesem Server läuft bereits ein Auftrag.');
        (db.state.cmxAccess ??= {})[serverId] = { fingerprint: MOCK_HOST_FP, verifiedAt: now() };
        const keys = parsePublicKeys(input.publicKeys).keys.length + 1;
        Object.assign(sh, { state: 'running', ipv6: input.ipv6 ?? '', keysOk: true });
        const steps = (msg: string): HostingStep[] => [
          { step: 'connect', state: 'ok', msg: `Host-Schlüssel ${MOCK_HOST_FP} bestätigt` },
          { step: 'keys', state: 'ok', msg },
        ];
        const plan: [string, string][] = [['upload', 'Skripte übertragen'], ['os', 'Ubuntu 24.04'], ['resources', '2 vCPU, 4 GB RAM, 80 GB Disk'], ['network', 'Nur IPv4, Resolver 9.9.9.9 (Ausweich 1.1.1.1)'], ['user', 'Benutzer cloudmeister mit sudo'], ['firewall', 'ufw: nur 22, 80, 443'], ['docker', 'Docker mit Compose'], ['caddy', 'Caddy läuft (HTTPS automatisch)'], ['mariadb', 'MariaDB läuft (intern)'], ['monitoring', 'Beszel ok; Wazuh ok; PatchMon ok'], ['lockout_test', 'cloudmeister mit Schlüssel und sudo bestätigt'], ['ssh_harden', 'Kennwort- und Root-Login abgeschaltet.'], ['state_read', 'Bereit: astro, wordpress']];
        h.runs.push({ id: uuid(), serverId, instanceId: null, kind: 'bootstrap', target: s.name, state: 'running', steps: steps(input.password ? `${keys} Schlüssel eingetragen (${input.username}, cloudmeister)` : 'Schlüssel bereits eingetragen'), pending: plan.map(([step, msg]) => ({ step, state: 'ok', msg })), error: null, startedAt: now(), finishedAt: null });
        audit('server', serverId, 'update', 'Server vorbereiten gestartet (simuliert)');
        db.persist();
        return { state: 'started', hosting: await this.get(serverId) };
      },
      async readyServers(type) {
        await gate('servers.read', 'read');
        const h = hostingState();
        const cap = capabilityOf(type);
        return db.state.collections.servers
          .filter((s) => !s.deletedAt && h.servers[s.id]?.state === 'ready' && h.servers[s.id]!.capabilities.includes(cap))
          .sort((a, b) => a.name.localeCompare(b.name))
          .map((s) => ({ id: s.id, name: s.name }));
      },
      async instance(id) {
        await gate('instances.read', 'read');
        const i = db.state.collections.instances.find((x) => x.id === id && !x.deletedAt);
        if (!i) throw new ApiError('not_found', 'Instanz nicht gefunden.');
        const h = hostingState();
        const run = advanceRun(h.runs.filter((r) => r.instanceId === id).at(-1));
        const st = h.stages?.[id];
        return { serverReady: !!i.serverId && h.servers[i.serverId]?.state === 'ready', run: run ? hostingRunOut(run) : null, removalRequestedAt: h.removals[id] ?? null, stageDomain: st?.domain ?? null, liveAt: st?.liveAt ?? null, rollback: capabilityOf(i.application) === 'astro' || (db.state.siteGeneration?.[id]?.runs ?? []).filter((x) => x.versionNo).length > 1 };
      },
      async provision(id, options) {
        await hsAdmin('instances.write');
        // WordPress fertig einrichten (20.12.2026): Installation, Vorlage (getrennt wählbar), Temp-Domain ohne Suchmaschinen, Mail, Pocket ID
        const wpSetupSteps = (c?: WpSetupChoice, onStage = true) => {
          const tpl = db.state.wpTemplate ?? DEFAULT_WP_TEMPLATE;
          return [
            { step: 'install', state: 'ok' as const, msg: 'WordPress installiert' },
            { step: 'admin', state: 'ok' as const, msg: 'Administrator mit den hinterlegten Zugangsdaten' },
            ...(onStage ? [{ step: 'visibility', state: 'ok' as const, msg: 'Temp-Domain: Suchmaschinen ausgeschlossen' }] : []),
            ...(c?.settings ? [{ step: 'settings', state: 'ok' as const, msg: '6 Grundeinstellungen gesetzt' }] : []),
            ...(c?.plugins && tpl.plugins.length ? [{ step: 'plugins', state: 'ok' as const, msg: `Aktiv: ${tpl.plugins.map((p) => p.slug).join(' ')}` }] : []),
            { step: 'mail', state: 'ok' as const, msg: 'Absender web-…@ (simuliert)' },
            { step: 'login', state: 'ok' as const, msg: 'Anmeldung über Pocket ID („Im WordPress anmelden“)' },
          ];
        };
        const { i, h } = instanceTarget(id);
        if (h.runs.some((r) => r.serverId === i.serverId && r.state === 'running')) throw new ApiError('conflict', 'Auf diesem Server läuft bereits ein Auftrag.');
        const names = [i.domain, ...(options?.aliases ?? [])].join(', ');
        // Temp-Domain (20.12.2026): neue Astro- und WordPress-Instanz zuerst unter <domain-mit-bindestrichen>.<Domain des Servers>
        const sName = db.state.collections.servers.find((x) => x.id === i.serverId)?.name ?? '';
        const stage = ['astro', 'wordpress'].includes(capabilityOf(i.application) ?? '') && !h.runs.some((r) => r.instanceId === id && r.kind === 'create' && r.state === 'ok') ? (h.stages?.[id]?.domain ?? stageDomainFor(i.domain, hostingDomain(sName) ?? '')) : null;
        if (stage) (h.stages ??= {})[id] ??= { domain: stage, liveAt: null };
        if (stage) {
          h.runs.push({ id: uuid(), serverId: i.serverId!, instanceId: id, kind: 'create', target: i.domain, state: 'running', steps: [], pending: [{ step: 'dns', state: 'ok', msg: `${stage} zeigt auf den Server (zuständige Nameserver)` }, { step: 'files', state: 'ok', msg: 'Verzeichnisse bereit' }, ...(capabilityOf(i.application) === 'wordpress' ? [{ step: 'db', state: 'ok' as const, msg: 'Eigene Datenbank und eigener Benutzer' }, { step: 'container', state: 'ok' as const, msg: 'Container bereit' }, ...wpSetupSteps(options?.wpTemplate)] : []), { step: 'cert', state: 'ok', msg: "Zertifikat von Let's Encrypt (vorher Staging)" }, { step: 'proxy', state: 'ok', msg: `HTTPS für ${stage}` }], error: null, startedAt: now(), finishedAt: null });
          db.persist();
          return this.instance(id);
        }
        h.runs.push({ id: uuid(), serverId: i.serverId!, instanceId: id, kind: 'create', target: i.domain, state: 'running', steps: [], pending: [{ step: 'dns', state: 'ok', msg: 'Alle Namen zeigen auf den Server (zuständige Nameserver)' }, { step: 'files', state: 'ok', msg: 'Verzeichnisse bereit' }, ...(capabilityOf(i.application) === 'wordpress' ? [{ step: 'db', state: 'ok' as const, msg: 'Eigene Datenbank und eigener Benutzer' }, { step: 'container', state: 'ok' as const, msg: 'Container bereit' }, ...wpSetupSteps(options?.wpTemplate, false)] : []), { step: 'settle', state: 'ok', msg: 'Wartezeit vorbei' }, { step: 'cert', state: 'ok', msg: 'Zertifikat von Let\'s Encrypt (vorher Staging)' }, { step: 'proxy', state: 'ok', msg: `HTTPS für ${names}` }], error: null, startedAt: now(), finishedAt: null });
        db.persist();
        return this.instance(id);
      },
      async promote(id) {
        await hsAdmin('instances.write');
        const { i, h } = instanceTarget(id);
        const st = h.stages?.[id];
        if (!st) throw new ApiError('validation', 'Diese Instanz hat keine Temp-Domain (Stage).');
        if (h.runs.some((r) => r.serverId === i.serverId && r.state === 'running')) throw new ApiError('conflict', 'Auf diesem Server läuft bereits ein Auftrag.');
        const first = !st.liveAt;
        // WordPress (Entscheid 20.12.2026): erster Livegang mit allem, danach nur Dateien, die Daten auf Live bleiben
        const wp = capabilityOf(i.application) === 'wordpress';
        const done = wp ? (first ? [{ step: 'copy', state: 'ok' as const, msg: 'Dateien kopiert' }, { step: 'db', state: 'ok' as const, msg: `Datenbank übernommen, Adressen auf ${i.domain}` }] : [{ step: 'backup', state: 'ok' as const, msg: 'Sicherung von Live' }, { step: 'copy', state: 'ok' as const, msg: 'Dateien übernommen' }]) : [{ step: 'switch', state: 'ok' as const, msg: 'Live: Stand von Stage (simuliert)' }];
        h.runs.push({ id: uuid(), serverId: i.serverId!, instanceId: id, kind: 'promote', target: i.domain, state: 'running', steps: [], pending: [...(first ? [{ step: 'dns', state: 'ok' as const, msg: `${i.domain} zeigt auf den Server (zuständige Nameserver)` }, { step: 'proxy', state: 'ok' as const, msg: `HTTPS für ${i.domain}` }] : []), ...done], error: null, startedAt: now(), finishedAt: null });
        db.persist();
        return this.instance(id);
      },
      async rollback(id, input) {
        await hsAdmin('instances.write');
        const { i, h } = instanceTarget(id);
        const pages = capabilityOf(i.application) === 'wordpress' && input?.content ? [{ step: 'content', state: 'ok' as const, msg: 'Seiten zurückgeholt' }] : [];
        h.runs.push({ id: uuid(), serverId: i.serverId!, instanceId: id, kind: 'rollback', target: i.domain, state: 'ok', steps: [{ step: 'rollback', state: 'ok', msg: 'Aktiv: früheres Release (simuliert)' }, ...pages], pending: [], error: null, startedAt: now(), finishedAt: now() });
        db.persist();
        return this.instance(id);
      },
      async dns(id) {
        await gate('instances.read', 'read');
        const { i } = instanceTarget(id);
        // simuliert: zuständige Nameserver aktuell, ein öffentlicher Resolver hat noch den alten Stand im Cache
        const ip = db.state.collections.servers.find((x) => x.id === i.serverId)?.ipAddress || '203.0.113.10';
        const zone = i.domain.split('.').slice(-2).join('.');
        const check = {
          domain: i.domain,
          expected: ip,
          status: 'ok' as const,
          zone,
          ttl: 3600,
          authoritative: [
            { ns: `ns1.${zone}`, ip: '192.0.2.53', a: [ip], cname: null, ok: true },
            { ns: `ns2.${zone}`, ip: '192.0.2.54', a: [ip], cname: null, ok: true },
          ],
          public: [
            { resolver: '9.9.9.9', a: [ip], ttlRest: 1840 },
            { resolver: '1.1.1.1', a: [ip], ttlRest: 2210 },
            { resolver: '8.8.8.8', a: ['198.51.100.7'], ttlRest: 910 },
          ],
        };
        return { domain: i.domain, expected: ip, status: 'ok', checks: [check], checkedAt: now() };
      },
      async remove(id, confirm) {
        await hsAdmin('instances.write');
        const { i, h } = instanceTarget(id);
        if (confirm !== i.domain) throw new ApiError('validation', `Zum Bestätigen die Domain „${i.domain}“ eingeben.`, [{ field: 'confirm', message: 'Domain eingeben.' }]);
        h.runs.push({ id: uuid(), serverId: i.serverId!, instanceId: id, kind: 'remove', target: i.domain, state: 'running', steps: [], pending: [{ step: 'backup', state: 'ok', msg: `/srv/cmx/backups/${i.domain}/ (simuliert)` }], error: null, startedAt: now(), finishedAt: null });
        delete h.removals[id];
        db.persist();
        return this.instance(id);
      },
    },
    siteTransfer: {
      // simuliert (Regel 134): Die „Export-Datei“ ist Text im Speicher, Kennwort und Ablauf wie im Backend
      async startExport(instanceId, password) {
        await hsAdmin('instances.write');
        const issue = sitePasswordIssue(password);
        if (issue) throw new ApiError('validation', 'Bitte Eingaben prüfen.', [{ field: 'password', message: issue }]);
        const i = await instances.get(instanceId);
        const kind = capabilityOf(i.application);
        if (!['astro', 'wordpress'].includes(kind)) throw new ApiError('validation', 'Exportieren geht für Astro und WordPress.');
        const text = JSON.stringify({ cmxsite: 1, password, application: i.application, name: i.name, domain: i.domain });
        const x: SiteExport = { id: uuid(), state: 'running', step: kind === 'astro' ? 'Quellcode wird gelesen' : 'Dateien und Datenbank werden gepackt', error: null, fileName: `${i.domain} ${now().slice(0, 10)}${SITE_FILE_EXT}`, bytes: 0, expiresAt: new Date(Date.now() + 24 * 3600_000).toISOString() };
        siteFiles.exports.set(x.id, { x, text });
        return { ...x };
      },
      async getExport(id) {
        await hsAdmin('instances.write');
        const e = siteFiles.exports.get(id);
        if (!e) throw new ApiError('not_found', 'Export nicht gefunden.');
        if (e.x.state === 'running') {
          Object.assign(e.x, { state: 'ready', step: '', bytes: e.text.length });
          audit('instance', id, 'access', 'Website exportiert (simuliert)');
        }
        return { ...e.x };
      },
      exportUrl: (id) => `data:application/octet-stream,${encodeURIComponent(siteFiles.exports.get(id)?.text ?? '')}`,
      async upload(file, onProgress) {
        await hsAdmin('instances.write');
        const text = await file.text();
        onProgress?.(100);
        if (!text.startsWith('{"cmxsite":1,')) throw new ApiError('validation', 'Das ist keine Export-Datei einer Website aus CMX One.', [{ field: 'file', message: `Datei mit der Endung ${SITE_FILE_EXT} wählen.` }]);
        const id = uuid();
        siteFiles.uploads.set(id, text);
        return { id };
      },
      async importSite(uploadId, input) {
        await hsAdmin('instances.write');
        const text = siteFiles.uploads.get(uploadId);
        if (!text) throw new ApiError('not_found', 'Die hochgeladene Datei gibt es nicht mehr. Bitte erneut hochladen.');
        const m = JSON.parse(text) as { password: string; application: string; name: string; domain: string };
        if (m.password !== input.password) throw new ApiError('validation', 'Das Kennwort stimmt nicht oder die Datei ist beschädigt.', [{ field: 'password', message: 'Kennwort prüfen.' }]);
        const h = hostingState();
        const kind = capabilityOf(m.application);
        const srv = db.state.collections.servers.find((x) => x.id === input.serverId);
        if (!srv || h.servers[srv.id]?.state !== 'ready' || !h.servers[srv.id]!.capabilities.includes(kind)) throw new ApiError('validation', `Der Server ist nicht bereit für ${m.application}.`, [{ field: 'serverId', message: 'Server nicht bereit.' }]);
        if (db.state.collections.instances.some((x) => x.domain === m.domain && !x.deletedAt)) throw new ApiError('validation', `Eine Website mit der Domain ${m.domain} gibt es in diesem CMX One schon.`, [{ field: 'file', message: 'Domain schon vorhanden.' }]);
        const inst = await instances.save({ data: { name: m.name, status: 'unknown', serverId: srv.id, domain: m.domain, application: m.application, appVersion: '', contactId: null, notes: [], responsibleUserId: user().id, installPath: `/srv/cmx/${kind}/${m.domain}`, url: `https://${m.domain}`, tags: [] } });
        if (kind === 'astro') (db.state.websites ??= {})[inst.id] = { repoOwner: 'cmx-websites', repoName: m.domain, domains: [m.domain], version: 1, builds: [], deploys: [] };
        const stage = stageDomainFor(m.domain, hostingDomain(srv.name) ?? '')!;
        (h.stages ??= {})[inst.id] = { domain: stage, liveAt: null };
        const steps = kind === 'astro' ? [{ step: 'proxy', state: 'ok' as const, msg: `HTTPS für ${stage}` }, { step: 'repo', state: 'ok' as const, msg: '24 Dateien übernommen, die Website wird jetzt gebaut' }] : [{ step: 'fetch', state: 'ok' as const, msg: '120 MB' }, { step: 'unpack', state: 'ok' as const, msg: 'Dateien eingespielt' }, { step: 'db', state: 'ok' as const, msg: `Datenbank eingespielt, Adressen auf ${stage}` }, { step: 'proxy', state: 'ok' as const, msg: `HTTPS für ${stage}` }];
        h.runs.push({ id: uuid(), serverId: srv.id, instanceId: inst.id, kind: 'create', target: m.domain, state: 'running', steps: [], pending: [{ step: 'dns', state: 'ok', msg: `${stage} zeigt auf den Server (zuständige Nameserver)` }, ...steps], error: null, startedAt: now(), finishedAt: null });
        siteFiles.uploads.delete(uploadId);
        audit('instance', inst.id, 'create', 'Website aus Export-Datei importiert (simuliert)');
        db.persist();
        return { instanceId: inst.id };
      },
    },
    serverAccess: {
      async get(serverId) {
        await gate('servers.read', 'read');
        const s = db.state.collections.servers.find((x) => x.id === serverId && !x.deletedAt);
        if (!s) throw new ApiError('not_found', 'Server nicht gefunden.');
        const a = db.state.cmxAccess?.[serverId];
        return { configured: true, publicKey: MOCK_CMX_KEY, installCommand: `mkdir -p ~/.ssh && chmod 700 ~/.ssh && echo '${MOCK_CMX_KEY}' >> ~/.ssh/authorized_keys`, sshUser: s.sshUser, fingerprint: a?.fingerprint ?? null, verifiedAt: a?.verifiedAt ?? null };
      },
      async verify(serverId, fingerprint) {
        await hsAdmin('servers.write');
        if (!fingerprint && !db.state.cmxAccess?.[serverId]) return { state: 'confirm', fingerprint: MOCK_HOST_FP };
        if (fingerprint && fingerprint !== MOCK_HOST_FP) throw new ApiError('conflict', 'Der Host-Schlüssel des Servers stimmt nicht mit dem bestätigten Fingerabdruck überein. Verbindung abgelehnt.');
        (db.state.cmxAccess ??= {})[serverId] = { fingerprint: MOCK_HOST_FP, verifiedAt: now() };
        audit('server', serverId, 'update', `CMX-Zugang geprüft (Host-Schlüssel ${MOCK_HOST_FP}, simuliert)`);
        db.persist();
        return { state: 'verified', access: await this.get(serverId) };
      },
    },
    /* 1.4/1.5 Karte und Adresssuche (Frontend Edition): simuliertes Verzeichnis und simulierte Kacheln */
    geo: {
      async settings() {
        await gate(null, 'read');
        return mapsOf();
      },
      async saveSettings(v) {
        await gate('settings.manage', 'write');
        const issues = mapSettingsIssues(v);
        if (issues.length) throw new ApiError('validation', issues[0]!.message, issues);
        const countries = v.countries ?? mapsOf().countries;
        const dirs = (db.state.geoCountries ??= {});
        for (const c of Object.keys(dirs)) if (!countries.includes(c)) delete dirs[c];
        for (const c of countries) dirs[c] ??= { country: c, state: 'ready', rows: 0, importedAt: now(), sourceModified: now(), startedAt: null, progress: 0, error: null, failedAt: null };
        db.state.maps = { enabled: v.enabled, routeProvider: v.routeProvider, autoUpdate: v.autoUpdate, countries: [...countries] };
        audit('settings', 'system', 'update', `Karte: Vorschau ${v.enabled ? 'an' : 'aus'}, Route über ${ROUTE_PROVIDER_TEXT[v.routeProvider]}`);
        db.persist();
        return mapsOf();
      },
      async directory() {
        await gate(null, 'read');
        return structuredClone(geoDirectoryOf());
      },
      async directories() {
        await gate(null, 'read');
        return [geoDirectoryOf(), ...mapsOf().countries.map(countryDirectoryOf)].map((d) => structuredClone(d));
      },
      async importDirectory(country) {
        await gate('settings.manage', 'write');
        if (country && country !== 'CH') {
          if (!mapsOf().countries.includes(country)) throw new ApiError('validation', 'Dieses Land ist für die Adresssuche nicht gewählt.');
          (db.state.geoCountries ??= {})[country] = { country, state: 'ready', rows: 0, importedAt: now(), sourceModified: now(), startedAt: null, progress: 0, error: null, failedAt: null };
          db.persist();
          return structuredClone(countryDirectoryOf(country));
        }
        const cur = geoDirectoryOf();
        if (db.controls.servicesDown) {
          db.state.geoDirectory = { ...cur, state: cur.importedAt ? 'ready' : 'failed', error: 'Die Adressdatei ist nicht abrufbar (simuliert).', failedAt: now() };
        } else {
          await sleep(400);
          db.state.geoDirectory = { ...cur, state: 'ready', rows: MOCK_ADDRESSES.length, importedAt: now(), sourceModified: now(), error: null, failedAt: null };
          audit('settings', 'system', 'update', 'Adressverzeichnis: Aktualisierung gestartet (simuliert)');
        }
        db.persist();
        return structuredClone(geoDirectoryOf());
      },
      async searchAddresses(q, country) {
        await gate('contacts.read', 'read');
        if (db.controls.servicesDown) throw new ApiError('unavailable', 'Die Adresssuche ist derzeit nicht verfügbar (simuliert).');
        return country && country !== 'CH' ? [] : simulatedSearch(q);
      },
      async locate(a) {
        await gate('contacts.read', 'read');
        return simulatedLocate(a);
      },
      tileUrl: (z, x, y) => (db.controls.servicesDown ? 'data:image/png;base64,' : simulatedTile(z, x, y)),
    },
    async systemStatus() {
      await gate('settings.manage', 'read');
      const down = db.controls.servicesDown;
      const checks: SystemCheck[] = [
        { key: 'database', label: 'Datenbank', state: down ? 'critical' : 'healthy', detail: down ? 'Nicht erreichbar (simuliert)' : 'Lokaler Testspeicher (simuliert)' },
        { key: 'storage', label: 'Dateiablage', state: 'healthy', detail: `${(db.state.settings.storageUsedBytes / 1048576).toFixed(1)} MB belegt (simuliert)` },
        { key: 'memory', label: 'Arbeitsspeicher', state: 'healthy', detail: 'Simuliert' },
        { key: 'load', label: 'Prozessorlast', state: 'healthy', detail: 'Simuliert' },
        { key: 'encryption', label: 'Verschlüsselung', state: 'healthy', detail: 'Simuliert' },
        { key: 'ticketInbox', label: 'Ticket-E-Mail-Eingang', state: 'healthy', detail: `${tm().inboxes.filter((i) => i.enabled).length} Eingänge aktiv (simuliert)` },
      ];
      return { state: worstHealth(checks.map((c) => c.state)), checkedAt: now(), version: 'mock', uptimeSeconds: Math.round(performance.now() / 1000), checks };
    },
    // G32: Überwachung (Beszel/Uptime Kuma) – simuliert aus den Stammdaten, nur lesend
    monitoring: {
      async server(id) {
        await gate('servers.read', 'read');
        const s = db.state.collections.servers.find((x) => x.id === id && !x.deletedAt);
        if (!s) throw new ApiError('not_found', 'Server nicht gefunden.');
        return simulatedServerMonitoring(s);
      },
      async instance(id) {
        await gate('instances.read', 'read');
        const i = db.state.collections.instances.find((x) => x.id === id && !x.deletedAt);
        if (!i) throw new ApiError('not_found', 'Instanz nicht gefunden.');
        return simulatedReachability(i);
      },
      async status() {
        await gate('servers.read', 'read');
        const none = { configured: false, endpoint: '', lastRunAt: null, lastOkAt: null, errorCode: null, matched: 0, total: 0 };
        return { beszel: none, uptimeKuma: none, simulated: true };
      },
    },
    // G04: Video (Frigate) – Testdaten, nur Administration, Zugriffe protokolliert
    video: {
      async config() {
        await gate('settings.manage', 'read');
        return { configured: false, simulated: true, frigateUrl: '' };
      },
      async cameras() {
        await gate('settings.manage', 'read');
        audit('video', 'cameras', 'export', 'Kameraübersicht abgerufen (simuliert)');
        return simulatedCameras(new Date()).map((c) => ({ ...c, isPublic: db.state.publicCameras?.includes(c.id) ?? false }));
      },
      async setPublic(id, isPublic) {
        await gate('settings.manage', 'write');
        if (!simulatedCameras(new Date()).some((c) => c.id === id)) throw new ApiError('not_found', 'Kamera nicht gefunden.');
        db.transaction(() => {
          db.state.publicCameras = [...(db.state.publicCameras ?? []).filter((x) => x !== id), ...(isPublic ? [id] : [])];
          audit('video', id, 'update', `Kamera ${id} ${isPublic ? 'darf öffentlich gezeigt werden' : 'nur noch intern'} (simuliert)`);
        });
      },
      async snapshot(id) {
        await gate('settings.manage', 'read');
        const c = simulatedCameras(new Date()).find((x) => x.id === id);
        if (!c) throw new ApiError('not_found', 'Kamera nicht gefunden.');
        const at = new Date();
        return { cameraId: id, at: at.toISOString(), image: simulatedStill(c.label, at, c.state === 'offline', c.id) };
      },
      async events(f = {}) {
        await gate('settings.manage', 'read');
        audit('video', 'events', 'export', 'Aufnahmen abgerufen (simuliert)');
        return simulatedVideoEvents(new Date()).filter((e) => (!f.cameraId || e.cameraId === f.cameraId) && (!f.label || e.label === f.label));
      },
    },
    // Newsletter (Listmonk, 16.12.2026) – Testdaten: drei Listen, Abonnements je E-Mail im Speicher
    // Linux-PC überwachen (Regel 189): Der nachgebildete PC meldet sich nach vier Sekunden und bestätigt Aufträge nach zwei
    deviceWatch: {
      async get(id) {
        await deviceGate(id, 'read');
        return deviceState(id);
      },
      async link(id) {
        await deviceGate(id, 'write');
        if (deviceState(id).net !== 'connected') throw new ApiError('conflict', 'Der PC ist vom Netz getrennt. Bitte zuerst wieder verbinden.');
        deviceLater(id, { ...deviceState(id), state: 'link', command: `wget -qO- https://one.example.invalid/pc/${crypto.randomUUID()} | sudo bash`, commandUntil: new Date(Date.now() + DEVICE_LINK_HOURS * 3600_000).toISOString() }, 4_000, { state: 'active', command: null, commandUntil: null, online: true });
        return deviceState(id);
      },
      async separate(id, separated) {
        await deviceGate(id, 'write');
        const w = deviceState(id);
        if (w.state !== 'active') throw new ApiError('conflict', 'Dieses Gerät wird nicht überwacht.');
        deviceLater(id, { ...w, net: separated ? 'separating' : 'reconnecting', netAt: now(), netBy: user().displayName }, 2_000, { net: separated ? 'separated' : 'connected' });
        return deviceState(id);
      },
      async end(id) {
        await deviceGate(id, 'write');
        if (deviceState(id).net !== 'connected') throw new ApiError('conflict', 'Der PC ist vom Netz getrennt. Bitte zuerst wieder verbinden.');
        simDevices.delete(id);
        return deviceState(id);
      },
    },
    fleet: {
      async contactHosts(contactId) {
        await gate('contacts.read', 'read');
        await gate('servers.read', 'read');
        return { configured: false, simulated: true, syncedAt: new Date().toISOString(), hosts: structuredClone(fleetHosts().filter((h) => h.contactId === contactId)) };
      },
      async assign(hostId, contactId) {
        await gate('servers.write', 'write');
        if (!SIM_FLEET_HOSTS.some((h) => h.id === hostId)) throw new ApiError('not_found', 'Gerät nicht gefunden.');
        if (contactId && !db.state.collections.contacts.some((c) => c.id === contactId && !c.deletedAt)) throw new ApiError('not_found', 'Kontakt nicht gefunden.');
        fleetManual.set(hostId, contactId);
      },
    },
    newsletter: {
      async overview() {
        await gate('settings.manage', 'read');
        const subs = [...nlSubs.values()];
        return {
          configured: false, simulated: true, url: '', sending: !!sendersState().choice.newsletter,
          lists: NL_LISTS.map((l) => ({ ...l, subscriberCount: subs.filter((s) => s.lists.some((x) => x.id === l.id && x.status !== 'unsubscribed')).length })),
          campaigns: [
            { id: 2, name: 'Dezember-News RZ Berlin', status: 'finished', sent: 412, views: 188, clicks: 41, at: '2026-12-02T08:00:00Z' },
            { id: 3, name: 'Wartungsfenster Januar', status: 'draft', sent: 0, views: 0, clicks: 0, at: null },
          ],
          subscribers: subs.length,
          unsubscribed: subs.filter((s) => s.lists.some((l) => l.status === 'unsubscribed')).length,
          blocklisted: 0,
        };
      },
      async contact(id) {
        await gate('contacts.read', 'read');
        return nlState(id);
      },
      async setContact(id, input) {
        await gate('contacts.write', 'write');
        const st = nlState(id);
        if (!st.email) throw new ApiError('validation', 'Der Kontakt hat keine E-Mail-Adresse.');
        if (input.listIds.some((x) => !NL_LISTS.some((l) => l.id === x))) throw new ApiError('validation', 'Unbekannte Liste.');
        const cur = nlSubs.get(st.email)?.lists ?? [];
        const keep = cur.filter((l) => l.status === 'unsubscribed' || input.listIds.includes(l.id));
        const add = input.listIds.filter((x) => !cur.some((l) => l.id === x)).map((x) => ({ id: x, name: NL_LISTS.find((l) => l.id === x)!.name, status: 'unconfirmed' as const }));
        nlSubs.set(st.email, { lists: [...keep, ...add] });
        audit('contact', id, 'update', 'Newsletter-Listen geändert (simuliert)');
        return nlState(id);
      },
    },
    ...tileApi,
    // Display (20.12.2026): Bildschirme direkt in CMX – Testdaten; ein Code „123456“ meldet ein Gerät an
    displays: {
      async list() {
        await gate('settings.manage', 'read');
        return [...displays()].sort((x, y) => x.name.localeCompare(y.name, 'de-CH'));
      },
      async get(id) {
        await gate('settings.manage', 'read');
        const d = displays().find((x) => x.id === id);
        if (!d) throw new ApiError('not_found', 'Bildschirm nicht gefunden.');
        return d;
      },
      async claim(input) {
        await gate('settings.manage', 'write');
        const code = String(input.code ?? '').replace(/\s+/g, '');
        const issues = [...(DISPLAY_CODE_RE.test(code) ? [] : [{ field: 'code', message: 'Bitte den 6-stelligen Code vom Bildschirm eingeben.' }]), ...displayDeviceIssues(input)];
        if (issues.length) throw new ApiError('validation', issues[0]!.message, issues);
        if (code !== '123456') throw new ApiError('validation', 'Diesen Code gibt es nicht (mehr). Der Bildschirm zeigt nach einem Neustart einen neuen.', [{ field: 'code', message: 'Code unbekannt oder abgelaufen.' }]);
        return db.transaction(() => {
          const at = now();
          const d: DisplayDevice = { id: uuid(), name: input.name.trim(), screen: input.screen, templates: deviceTemplates(input), design: input.design ?? 'dark', options: normalizeDisplayOptions(input.options), contactId: input.contactId ?? null, responsibleUserId: input.responsibleUserId ?? null, notes: stampNotes(input.notes ?? [], []), online: true, lastSeenAt: at, userAgent: 'Chromium (simuliert)', createdAt: at, updatedAt: at, version: 1 };
          displays().push(d);
          audit('display', d.id, 'create', `Bildschirm angemeldet: ${d.name} (${displayScreenTitle(d.screen)})`);
          return d;
        });
      },
      async save(id, input, version) {
        await gate('settings.manage', 'write');
        const issues = displayDeviceIssues(input);
        if (issues.length) throw new ApiError('validation', issues[0]!.message, issues);
        return db.transaction(() => {
          const d = displays().find((x) => x.id === id);
          if (!d) throw new ApiError('not_found', 'Bildschirm nicht gefunden.');
          if (version !== undefined && version !== d.version) throw new ApiError('conflict', 'Der Bildschirm wurde inzwischen geändert. Bitte neu laden.');
          Object.assign(d, { name: input.name.trim(), screen: input.screen, templates: deviceTemplates(input), design: input.design ?? d.design, options: normalizeDisplayOptions(input.options), contactId: input.contactId ?? null, responsibleUserId: input.responsibleUserId ?? null, notes: input.notes ? stampNotes(input.notes, d.notes) : (d.notes ?? []), updatedAt: now(), version: d.version + 1 });
          audit('display', d.id, 'update', `Bildschirm geändert: ${d.name} (${displayScreenTitle(d.screen)})`);
          return { ...d };
        });
      },
      async reload(id) {
        await gate('settings.manage', 'write');
        const d = displays().find((x) => x.id === id);
        if (!d) throw new ApiError('not_found', 'Bildschirm nicht gefunden.');
        audit('display', d.id, 'update', `Neu laden: ${d.name} (simuliert)`);
        return { ...d };
      },
      async remove(id) {
        await gate('settings.manage', 'write');
        db.transaction(() => {
          const list = displays();
          const i = list.findIndex((x) => x.id === id);
          if (i < 0) throw new ApiError('not_found', 'Bildschirm nicht gefunden.');
          audit('display', id, 'delete', `Bildschirm abgemeldet: ${list[i]!.name}`);
          list.splice(i, 1);
        });
      },
    },
    backup: {
      async browse(snapshotId, from) {
        await gate('settings.manage', 'write');
        const find = (sid: string): { id: string; source: string } | undefined => {
          const b = mockBackup();
          const w = b.sites?.find((x) => x.stands.some((y) => y.id === sid));
          return w ? { id: sid, source: w.type } : b.snapshots.find((x) => x.id === sid);
        };
        let snap = find(snapshotId);
        let path: string[] = [];
        if (from) {
          const parent = ownBackupRequest(from.requestId, 'browse');
          const e = parent.entries.find((x) => x.name === from.name);
          if (!e) throw new ApiError('not_found', 'Eintrag nicht gefunden.');
          if (e.kind !== 'dir') throw new ApiError('validation', 'Nur Ordner lassen sich öffnen.');
          snap = find(parent.snapshotId);
          path = [...parent.path, e.name];
        }
        if (!snap) throw new ApiError('not_found', 'Snapshot nicht gefunden.');
        const id = uuid();
        const entries = mockListing(snap.source, path);
        backupRequests.set(id, { kind: 'browse', snapshotId: snap.id, path, entries, name: '', size: null, userId: user().id });
        return { id, snapshotId: snap.id, path, state: 'succeeded', error: null, entries };
      },
      async browseStatus(id) {
        await gate('settings.manage', 'read');
        const r = ownBackupRequest(id, 'browse');
        return { id, snapshotId: r.snapshotId, path: r.path, state: 'succeeded', error: null, entries: r.entries };
      },
      async extract(requestId, name) {
        await gate('settings.manage', 'write');
        const parent = ownBackupRequest(requestId, 'browse');
        if (!isBackupEntryName(name)) throw new ApiError('validation', 'Ungültiger Eintrag.');
        const e = parent.entries.find((x) => x.name === name);
        if (!e) throw new ApiError('not_found', 'Eintrag nicht gefunden.');
        if (e.kind !== 'file') throw new ApiError('validation', 'Nur Dateien lassen sich herunterladen.');
        if (e.sizeBytes > BACKUP_EXTRACT_MAX_BYTES) throw new ApiError('validation', 'Die Datei ist zu gross – bitte vollständig wiederherstellen.');
        const id = uuid();
        backupRequests.set(id, { kind: 'extract', snapshotId: parent.snapshotId, path: [...parent.path, name], entries: [], name, size: e.sizeBytes, userId: user().id });
        audit('backup', id, 'export', `Datei „${[...parent.path, name].join('/')}“ aus Sicherung angefordert (simuliert)`);
        return { id, name, state: 'succeeded', error: null, sizeBytes: e.sizeBytes };
      },
      async extractStatus(id) {
        await gate('settings.manage', 'read');
        const r = ownBackupRequest(id, 'extract');
        return { id, name: r.name, state: 'succeeded', error: null, sizeBytes: r.size };
      },
      async download(id) {
        await gate('settings.manage', 'read');
        const r = ownBackupRequest(id, 'extract');
        audit('backup', id, 'export', `Datei „${r.path.join('/')}“ aus Sicherung heruntergeladen (simuliert)`);
        return new Blob([`Simulierter Inhalt von ${r.path.join('/')}`], { type: 'application/octet-stream' });
      },
      async overview() {
        await gate('backup.read', 'read');
        if (db.controls.servicesDown) throw new ApiError('unavailable', 'Der Sicherungsdienst (Kopia) ist nicht erreichbar.');
        return structuredClone(mockBackup());
      },
      async restoreSite(snapshotId) {
        await gate('settings.manage', 'write');
        const w = mockBackup().sites?.find((x) => x.stands.some((y) => y.id === snapshotId));
        if (!w) throw new ApiError('not_found', 'Diesen Stand gibt es nicht mehr.');
        return db.transaction(() => {
          w.restore = { state: 'succeeded', error: null, at: now() };
          audit('instance', w.instanceId!, 'update', `Website zurückgesetzt (${w.domain}, simuliert)`);
          return structuredClone(mockBackup());
        });
      },
      async runNow() {
        await gate('backup.manage', 'write');
        if (db.controls.servicesDown) throw new ApiError('unavailable', 'Der Sicherungsdienst (Kopia) ist nicht erreichbar.');
        return mockBackupJob('backup');
      },
      async settings() {
        await gate('backup.manage', 'read');
        return structuredClone(backupSettingsState());
      },
      async saveSettings(input) {
        await gate('backup.manage', 'write');
        const cur = backupSettingsState();
        if (cur.version !== input.expectedVersion) throw new ApiError('conflict', 'Die Sicherungseinstellungen wurden inzwischen geändert. Bitte neu laden.');
        input = { ...input, prefix: backupPrefix(input.prefix, cur.prefix) };
        const errs = backupSettingsIssues(input, cur);
        if (errs.length) throw new ApiError('validation', 'Bitte Eingaben prüfen.', errs);
        const endpoint = backupEndpoint(input.endpoint)!;
        const moved = cur.connected && (endpoint !== cur.endpoint || input.bucket !== cur.bucket || input.prefix !== cur.prefix || input.objectLock !== cur.objectLock);
        db.state.backupSettings = {
          endpoint,
          region: input.region.trim(),
          bucket: input.bucket.trim(),
          prefix: input.prefix.trim(),
          accessKeyId: input.accessKeyId.trim(),
          secretKeyConfigured: cur.secretKeyConfigured || !!input.secretKey,
          passwordConfigured: cur.passwordConfigured || !!input.repositoryPassword,
          scheduleEnabled: input.scheduleEnabled,
          scheduleTime: input.scheduleTime,
          retention: input.retention,
          objectLock: input.objectLock,
          connected: cur.connected && !moved,
          version: cur.version + 1,
        };
        audit('backup', '00000000-0000-0000-0000-000000000003', 'update', 'Sicherungseinstellungen gespeichert');
        db.persist();
        return structuredClone(db.state.backupSettings);
      },
      async connect() {
        await gate('backup.manage', 'write');
        if (!backupReady(backupSettingsState())) throw new ApiError('validation', 'Zuerst S3-Endpunkt, Bucket, Zugangsschlüssel und Repository-Passwort speichern.');
        return mockBackupJob('connect');
      },
      async verify() {
        await gate('backup.manage', 'write');
        return mockBackupJob('verify');
      },
    },
  };
  return api;
}

async function sshFingerprint(b64: string): Promise<string> {
  const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', bin));
  return `SHA256:${btoa(String.fromCharCode(...h)).replace(/=+$/, '')}`;
}

async function sha256(s: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
}


declare const __CMX_VERSION__: string;
/** Vorschau für System → Updates: installierte Version plus zwei fiktive neuere und zwei ältere */
const MOCK_HANDBOOKS: [id: string, title: string][] = [
  ['5b1f0c52-6d0e-4a53-9a55-3f1f5a6f0001', 'Alarmregeln CMX One'],
  ['5b1f0c52-6d0e-4a53-9a55-3f1f5a6f0002', 'CMX One installieren'],
  ['5b1f0c52-6d0e-4a53-9a55-3f1f5a6f0003', 'Globaler Netzwerkplan'],
  ['5b1f0c52-6d0e-4a53-9a55-3f1f5a6f0005', 'Sicherung und Wiederherstellung'],
  ['5b1f0c52-6d0e-4a53-9a55-3f1f5a6f0004', 'Web-Firewall, Ports und Sicherheits-Tickets'],
];
const mockHandbookUrls = new Map<string, string>();
/** Platzhalter statt PDF: ohne Server gibt es keinen Dateiinhalt */
function mockHandbookUrl(id: string, title: string): string {
  if (!mockHandbookUrls.has(id)) mockHandbookUrls.set(id, URL.createObjectURL(new Blob([`${title} (Vorschau ohne Server)`], { type: 'text/plain;charset=utf-8' })));
  return mockHandbookUrls.get(id)!;
}
let mockUpdateRun: import('@cmx/contracts').SystemUpdateRun | null = null;
let mockPackages: { packages: PackageKey[]; ai: AiSize; virus: boolean } | null = null;
let mockVirus = true;
let mockAi: AiSize = 'gross';
const mockVpn: import('@cmx/contracts').SystemVpnOverview = { installed: true, available: true, unavailableReason: null, shared: false, confirmed: false, url: 'https://vpn.example.ch', connected: true, downSince: null, locked: true, off: false, emergency: null, myIp: '203.0.113.7', websites: [], run: null };
let mockVpnNext: Partial<typeof mockVpn> = {};
async function mockVpnOrder(next: Partial<typeof mockVpn>) {
  mockVpnNext = next;
  mockUpdateRun = { state: 'requested', target: 'vpn', targetLabel: 'VPN', action: 'update', version: '', from: null, startedAt: null, finishedAt: null, log: '' };
  return { ...mockVpn, run: mockUpdateRun };
}
const mockPackagesOverview = (packages: PackageKey[] | null | undefined): SystemPackagesOverview => ({
  packages: packages ?? PACKAGE_KEYS, ai: mockAi, virus: mockVirus, available: true, unavailableReason: null, server: { memMb: 24_000, cpus: 8, diskFreeGb: 240 }, run: mockUpdateRun?.target === 'pakete' ? mockUpdateRun : null,
});
function mockUpdates(): import('@cmx/contracts').SystemUpdateOverview {
  const installed = String(__CMX_VERSION__);
  const [a, b, c] = installed.split('.').map(Number) as [number, number, number];
  const vs = [`${a}.${b}.${c + 2}`, `${a}.${b}.${c + 1}`, installed, ...(c > 0 ? [`${a}.${b}.${c - 1}`] : []), ...(c > 1 ? [`${a}.${b}.${c - 2}`] : [])];
  const day = 86_400_000;
  const releases = vs.map((version, i) => ({ version, publishedAt: new Date(Date.now() - (i + 1) * 2 * day).toISOString(), notes: `Änderungen in Version ${version}.`, url: `https://github.com/reinhardjung/cmx-one/releases/tag/v${version}` }));
  const svc = (key: string, label: string, repo: string, tags: string[], installedTag: string, extra: Partial<import('@cmx/contracts').SystemServiceUpdate> = {}): import('@cmx/contracts').SystemServiceUpdate => ({
    key,
    label,
    repo,
    installed: installedTag,
    tested: installedTag,
    override: false,
    health: 'healthy',
    versions: tags.map((v) => ({ version: v, tested: v === installedTag, major: v.replace(/^v/, '').split('.')[0] !== installedTag.replace(/^v/, '').split('.')[0] })),
    versionsError: null,
    watchUntil: null,
    history: [],
    canRestore: false,
    ...extra,
  });
  const services = [
    svc('pocketid', 'Pocket ID', 'pocketid/pocket-id', ['v2.20.0', 'v2.19.2', 'v2.19.1', 'v2.19.0'], 'v2.19.1'),
    svc('stalwart', 'Stalwart (Mailserver)', 'stalwartlabs/stalwart', ['v1.3.0', 'v1.2.5', 'v1.2.4', 'v1.2.3'], 'v1.2.4', {
      history: [{ at: new Date(Date.now() - 3 * day).toISOString(), from: 'v1.2.3', to: 'v1.2.4', state: 'ok', backup: 'stalwart-20261214-101500' }],
      canRestore: true,
    }),
    svc('wazuh', 'Wazuh', 'wazuh/wazuh-manager', ['5.0.0', '4.14.12', '4.14.11', '4.14.10'], '4.14.11', {
      history: [{ at: new Date(Date.now() - day).toISOString(), from: '4.14.11', to: '4.14.12', state: 'rolled_back', backup: 'wazuh-20261216-220000' }],
    }),
    svc('uptime', 'Uptimes', 'louislam/uptime-kuma', ['2.5.6', '2.5.5'], '2.5.6'),
  ];
  return { installed, latest: releases[0]!.version, releases, releasesError: null, available: true, unavailableReason: null, run: mockUpdateRun, services };
}
