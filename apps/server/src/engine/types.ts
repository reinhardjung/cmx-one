import type { FieldError, LookupType, ModuleKey, RecordMeta, SessionUser } from '@cmx/contracts';
import type { Tx } from '../db/pool';

/**
 * Spaltentypen der relationalen Abbildung.
 * text      → NOT NULL text (null → '')
 * textnull  → text, '' wird als NULL gespeichert (z. B. noch nicht vergebene Belegnummer)
 * inet      → inet, '' ↔ NULL
 * time      → time, '' ↔ NULL, Ausgabe HH:mm
 * bytes     → bytea, nur lesend (z. B. Chiffretexte für decorate), nie aus Eingaben
 */
export type ColType = 'text' | 'textnull' | 'bool' | 'int' | 'num' | 'date' | 'time' | 'uuid' | 'inet' | 'bytes';

export interface Col {
  /** Feldname im Vertrag */
  f: string;
  /** Spaltenname in der Tabelle */
  c: string;
  t: ColType;
  /** Darf null sein (für int/num/date/uuid). */
  nullable?: boolean;
  /** Vom Server verwaltet; Eingaben werden ignoriert. */
  readOnly?: boolean;
  /** Nur beim Anlegen schreibbar. */
  createOnly?: boolean;
  /** Fremdschlüssel auf Nachschlagewert dieses Typs (Typprüfung serverseitig). */
  lookup?: LookupType;
  /** Text aus dem einfachen Editor (Regel 102): HTML wird beim Speichern bereinigt, Suche und Filter sehen nur den Text. */
  light?: boolean;
  /** Höchstlänge eines Textes, wenn sie von MAX_TEXT abweicht (Transkripte in Meetings) */
  max?: number;
  /** Erlaubte Werte (feste Systemwerte). */
  oneOf?: readonly string[];
}

/** 1:n-Unterdatensätze mit eigener ID (Adressen, Positionen, …). Abgleich per ID (keine Lösch-/Neuanlage), damit Verweise stabil bleiben. */
export interface ChildDef {
  f: string;
  table: string;
  /** Fremdschlüsselspalte auf den Elterndatensatz */
  fk: string;
  cols: Col[];
  /** Spalte für die Reihenfolge (Index im Array) */
  position?: string;
  /** Feste Spaltenwerte (polymorphe Besitzer, z. B. owner_type = 'contact') */
  fixed?: Record<string, string>;
  children?: ChildDef[];
  /** Fehlt die Liste beim Ändern, bleibt sie unverändert (sonst gälte „fehlt“ als „alles entfernt“) */
  keepIfMissing?: boolean;
  /** Feld, das auf eine andere Zeile derselben Liste verweist (z. B. Unterteile); zieht mit, wenn Zeilen neue IDs erhalten */
  self?: { f: string; c: string };
  /** Spalte created_by beim Einfügen mit aktuellem Benutzer füllen */
  stampCreatedBy?: string;
}

/** n:m-Zuordnung als Wertliste (IDs oder Texte). */
export interface SetDef {
  f: string;
  table: string;
  fk: string;
  /** Wertspalte */
  vc: string;
  t: 'uuid' | 'text';
  fixed?: Record<string, string>;
  position?: string;
  lookup?: LookupType;
}

export interface Actor {
  user: SessionUser;
  ip: string | null;
  /** Schlüsselbund der App-Instanz (Tresor/Zugangsdaten); fehlt bei Seed/Systemaktionen */
  keys?: import('../auth/keys').KeyRing;
}

export interface HookCtx {
  tx: Tx;
  actor: Actor;
  /** ID des Datensatzes (beim Anlegen bereits vergeben, z. B. für AAD-Bindung von Chiffretexten) */
  recordId: string;
  /** Bestehender Stand wird übernommen (Duplikat, Import, Seed): Auswahlregeln für neue Eingaben gelten nicht */
  takeover: boolean;
  /** Eingabe einer Person (Formular, Schnittstelle), nicht vom Server selbst erzeugt */
  manual: boolean;
  /** Import einer Datensicherung: Folgeänderungen an anderen Datensätzen gab es schon beim Original, sie laufen nicht noch einmal */
  restore: boolean;
}

export type Row = Record<string, unknown>;

export interface EntityDef<T extends RecordMeta = RecordMeta, I = unknown> {
  /** URL-Segment und Exportname, z. B. 'contacts' */
  resource: string;
  /** Audit-/Papierkorb-Name, z. B. 'contact' */
  entity: string;
  module: ModuleKey;
  table: string;
  cols: Col[];
  children?: ChildDef[];
  sets?: SetDef[];
  /** Zusatzfelder (EAV) für dieses Modul */
  customFieldsModule?: 'contacts' | 'articles';
  /** Filter-/Sortier-/Suchschlüssel → SQL-Textausdruck über Alias `t`. Skalare Felder sind automatisch enthalten. */
  listExpr?: Record<string, string>;
  /** abweichender Ausdruck nur zum Sortieren */
  sortExpr?: Record<string, string>;
  /** Filter mit Mehrfachauswahl: Wert „a,b“ = Ausdruck ist genau a oder b (z. B. Dateityp, 15.12.2026) */
  anyOfFilters?: string[];
  searchKeys: string[];
  /** SQL-Ausdruck für Titel (Suche, Papierkorb) */
  titleExpr: string;
  title: (rec: T) => string;
  href: (id: string) => string;
  /** Anlegen über die generische Schnittstelle erlaubt (Dateien nur per Upload). */
  creatable?: boolean;
  validate?: (input: I, existing: T | null, ctx: HookCtx) => Promise<FieldError[]> | FieldError[];
  /** Fehlende Angaben aus anderen Datensätzen ergänzen, vor den Vorgabewerten; die Eingabe ist noch ungeprüft. */
  complete?: (input: Partial<I>, existing: T | null, ctx: HookCtx) => Promise<void> | void;
  /** Eingabe vor der Typprüfung normalisieren (z. B. R06: Serverposition ohne Titel). */
  normalize?: (input: I) => void;
  /** Zusätzliche Spaltenwerte vor dem Schreiben (z. B. Nummernvergabe). Spaltenname → Wert. */
  prepare?: (input: I, existing: T | null, ctx: HookCtx) => Promise<Row> | Row;
  /** Folgeänderungen in derselben Transaktion */
  after?: (rec: T, input: I, existing: T | null, ctx: HookCtx) => Promise<void> | void;
  /** Folgeänderungen nach Papierkorb/Wiederherstellen in derselben Transaktion */
  afterTouch?: (rec: T, action: 'delete' | 'restore' | 'archive', ctx: { tx: Tx; actor: Actor }) => Promise<void> | void;
  /** Lesend berechnete Felder (z. B. isMe je Benutzer) */
  decorate?: (recs: T[], ctx: { tx: Tx | import('../db/pool').Db; actor: Actor }) => Promise<void> | void;
  /**
   * Datensatzrechte: SQL-Bedingung über Alias `t`; `$UID` wird durch die ID des angemeldeten Benutzers ersetzt.
   * null = keine Einschränkung. read: sichtbar (sonst 404); write: änderbar (sonst 403).
   */
  rowAccess?: (actor: Actor, mode: 'read' | 'write' | 'comment') => string | null;
  /** Name einer Sperre: Änderungen dieser Datensätze laufen nacheinander (Prüfungen über mehrere Datensätze) */
  serialize?: string;
  /** Anpassungen beim Duplizieren */
  duplicate?: (data: Row) => void;
}
