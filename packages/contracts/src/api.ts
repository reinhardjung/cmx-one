import type { AuditEntry, Id, ListQuery, ListResult, SaveCommand } from './common';
import type {
  Article,
  ArticleInput,
  BackupOverview,
  BankAccount,
  BankAccountInput,
  CamtImport,
  Contact,
  ContactInput,
  CustomFieldDefinition,
  ExternalServiceStatus,
  FileInput,
  FileRecord,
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
  VaultState,
} from './domain';
import type { Session } from './identity';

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
  };
  articles: ResourceService<Article, ArticleInput>;
  receipts: ResourceService<Receipt, ReceiptInput>;
  bankAccounts: ResourceService<BankAccount, BankAccountInput>;
  transactions: ResourceService<PaymentTransaction, PaymentTransactionInput> & {
    imports(): Promise<CamtImport[]>;
    /** CAMT.053/.054 importieren und offene Rechnungen automatisch zuordnen (Entscheidung O7). */
    importCamt(file: File): Promise<CamtImport>;
  };
  inventory: ResourceService<InventoryItem, InventoryItemInput>;
  devices: ResourceService<InventoryDevice, InventoryDeviceInput>;
  handovers: ResourceService<InventoryHandover, InventoryHandoverInput>;
  files: ResourceService<FileRecord, FileInput> & {
    upload(file: File, meta: Partial<FileInput>, onProgress?: (pct: number) => void, signal?: AbortSignal): Promise<FileRecord>;
  };
  vault: {
    state(): Promise<VaultState>;
    setup(passphrase: string): Promise<VaultState>;
    unlock(passphrase: string): Promise<VaultState>;
    lock(): Promise<VaultState>;
  };
  projects: ResourceService<Project, ProjectInput>;
  tasks: ResourceService<Task, TaskInput>;
  tickets: ResourceService<Ticket, TicketInput>;
  servers: ResourceService<Server, ServerInput>;
  instances: ResourceService<Instance, InstanceInput>;
  snippets: ResourceService<Snippet, SnippetInput>;
  sshKeys: ResourceService<SshPublicKey, SshPublicKeyInput>;

  lookups: {
    list(type: LookupType): Promise<LookupValue[]>;
    all(): Promise<LookupValue[]>;
    create(type: LookupType, label: string): Promise<LookupValue>;
    rename(id: Id, label: string): Promise<LookupValue>;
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
  };
  search(q: string): Promise<SearchHit[]>;
  audit(entity?: string, entityId?: Id): Promise<AuditEntry[]>;
  trash: {
    list(): Promise<TrashEntry[]>;
    restore(entity: string, id: Id): Promise<void>;
    purge(entity: string, id: Id): Promise<void>;
  };
  portability: {
    /** R17: CSV je Ressource, stabile IDs. */
    exportCsv(resource: string): Promise<{ fileName: string; content: string }>;
    importCsv(resource: string, content: string): Promise<{ created: number; skipped: number; errors: string[] }>;
  };
  integrations: { status(): Promise<ExternalServiceStatus[]> };
  backup: { overview(): Promise<BackupOverview>; runNow(): Promise<BackupOverview> };
}
