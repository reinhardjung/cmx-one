/**
 * Gemeinsame Vertragsbausteine für alle Module.
 * Diese Typen sind die verbindliche Schnittstelle zwischen UI und Adaptern (Mock / HTTP).
 * Datenbankseitig werden sie relational abgebildet (keine JSON/JSONB-Spalten), siehe docs/phase-0/02-datenmodell.sql.
 */

/** Stabile, global eindeutige ID (UUID v4 als String). */
export type Id = string;

/** ISO-8601-Datum (YYYY-MM-DD) ohne Zeitzone. */
export type IsoDate = string;
/** ISO-8601-Zeitstempel in UTC. */
export type IsoDateTime = string;

/** Basisfelder jedes fachlichen Hauptdatensatzes. */
export interface RecordMeta {
  id: Id;
  /** Optimistische Sperre: wird bei jeder Änderung erhöht. Speichern mit veraltetem Stand → Fehler `conflict`. */
  version: number;
  createdAt: IsoDateTime;
  updatedAt: IsoDateTime;
  createdBy: Id | null;
  updatedBy: Id | null;
  /** Papierkorb: gesetzt = gelöscht, wiederherstellbar. */
  deletedAt: IsoDateTime | null;
  archived: boolean;
}

export type SortDirection = 'asc' | 'desc';

export interface ListQuery {
  page: number;
  pageSize: number;
  sort?: { field: string; direction: SortDirection };
  /** Spaltenfilter: Feldname → Suchtext (enthält, ohne Gross-/Kleinschreibung). */
  filters?: Record<string, string>;
  /**
   * Altversion „Mindestens eine Bedingung (ODER)“: diese Filterschlüssel werden untereinander mit ODER verknüpft,
   * alle übrigen Filter (z. B. feste Reiter) weiterhin mit UND.
   */
  orFilters?: string[];
  /** Freitextsuche über die durchsuchbaren Felder. */
  search?: string;
  includeArchived?: boolean;
  /** Original „Archivierte …“: nur archivierte Einträge (überstimmt includeArchived) */
  archivedOnly?: boolean;
}

/**
 * Umfang eines Exports (G34): markierte Datensätze (ids), sonst die gefilterte Liste (query),
 * sonst alle (kein Umfang). Die Liste wählt nach dieser Reihenfolge; Rechte prüft der Server.
 */
export type ExportScope = { ids: Id[] } | { query: Pick<ListQuery, 'filters' | 'search' | 'sort' | 'includeArchived' | 'archivedOnly' | 'orFilters'> };

export interface ListResult<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export type ApiErrorCode =
  | 'unauthenticated'
  | 'forbidden'
  /** Regel 182: Passkey nochmals nötig (HTTP-Adapter zeigt das Fenster und wiederholt die Anfrage) */
  | 'confirmation_required'
  | 'not_found'
  | 'validation'
  | 'conflict'
  | 'duplicate'
  | 'unavailable'
  | 'internal';

export interface FieldError {
  field: string;
  message: string;
}

/** Einheitliches Fehlermodell aller Adapter. */
export class ApiError extends Error {
  readonly code: ApiErrorCode;
  readonly fieldErrors: FieldError[];
  constructor(code: ApiErrorCode, message: string, fieldErrors: FieldError[] = []) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.fieldErrors = fieldErrors;
  }
}

export const isApiError = (e: unknown): e is ApiError => e instanceof ApiError;

/** Speicherbefehl mit erwarteter Version (Konkurrenzschutz). */
export interface SaveCommand<TInput> {
  id?: Id;
  expectedVersion?: number;
  data: TInput;
  /** Neue Nachschlagewerte, die atomar mit dem Hauptdatensatz angelegt werden (R13). */
  pendingLookups?: PendingLookup[];
}

export interface PendingLookup {
  /** Temporäre Client-ID, die im Datensatz anstelle der späteren Lookup-ID steht. */
  tempId: string;
  type: string;
  label: string;
}

/** Audit-Eintrag (Änderungsverlauf). */
export interface AuditEntry {
  id: Id;
  at: IsoDateTime;
  actorId: Id | null;
  actorName: string;
  entity: string;
  entityId: Id;
  action: 'create' | 'update' | 'delete' | 'restore' | 'archive' | 'login' | 'logout' | 'export' | 'import' | 'access';
  summary: string;
}
