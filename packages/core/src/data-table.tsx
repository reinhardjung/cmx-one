import { Fragment, useEffect, useId, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { Button, Checkbox, IconButton } from './controls';
import { DateField } from './date-field';
import { ActionMenu, Dialog, EmptyState, ErrorState, ForbiddenState, LoadingState, notify, type MenuAction } from './feedback';
import { ArrowDown, ArrowUp, Check, ChevronDown, ChevronLeft, ChevronRight, GripVertical, Trash2, X, type LucideIcon } from './icons';
import { cx } from './util';

export interface FilterOption {
  value: string;
  label: string;
  match?: string;
  text?: string;
}
/** Vorschläge für Spalten, deren Filterwert gleich dem angezeigten Text ist (ohne Doppelte) */
export const labelOptions = (labels: readonly string[]): FilterOption[] => [...new Set(labels.filter(Boolean))].map((l) => ({ value: l, label: l }));
/** Auswahl fester Werte mit genauem Suchtext („Text Wert“), auch wenn ein Text in einem anderen steckt („Lieferbar“ in „Nicht lieferbar“) */
export const exactOptions = (texts: Record<string, string>): FilterOption[] => Object.entries(texts).map(([value, label]) => ({ value, label, match: `${label} ${value}` }));

export interface ColumnDef<T> {
  key: string;
  label: string;
  /** Symbol statt Text als Spaltenüberschrift (Aktionsspalten wie PDF, E-Mail, Export); Text bleibt für Tooltip, Screenreader und Spaltenauswahl */
  headerIcon?: LucideIcon;
  /** Standardbreite in px. */
  width?: number;
  render: (row: T) => ReactNode;
  /** Echter Link auf einen verknüpften Datensatz (CMD-/Ctrl-Klick = neuer Tab); der Rest der Zeile öffnet weiterhin die Zeile */
  href?: (row: T) => string | undefined;
  /** Filtertyp im Spaltenkopf; 'none' = kein Filter; 'select' = Auswahl (filterOptions, „Alle“ = leer);
   *  'suggest' = Textfeld mit Vorschlagsliste aus filterOptions (Tippen grenzt ein, Pfeiltasten + Enter wählen). */
  filter?: 'text' | 'date' | 'select' | 'suggest' | 'none';
  /** `match`: Suchtext, der bei der Auswahl genau diesen Wert trifft („Bezahlt“ nicht auch „Teilweise bezahlt“); Eintippen sucht weiterhin frei.
   *  `text`: ausführlicher Eintrag in der Vorschlagsliste („CHF – Schweizer Franken“), ins Feld kommt `label`. */
  filterOptions?: FilterOption[];
  /** Beschriftung des leeren Filterwerts bei 'select' (Standard „Alle“). */
  filterEmptyLabel?: string;
  sortable?: boolean;
  /** Primärspalte (fett, immer sichtbar, nicht ausblendbar). */
  primary?: boolean;
  defaultVisible?: boolean;
  /** Betrag (Regel 119): Kopf und Werte rechtsbündig, Ziffern gleich breit, damit die Dezimalzeichen untereinander stehen */
  amount?: boolean;
  /** Reine Symbolspalte (27.12.2026): fest so breit wie die Klickfläche, Symbol im Kopf genau über dem in der Zeile; gespeicherte Breiten gelten hier nicht */
  iconOnly?: boolean;
}

/** Klickfläche eines kleinen Symbolknopfs (32 px) plus 4 px Rand je Seite, siehe `.cmx-icon-col` */
const ICON_COLUMN_WIDTH = 40;

/** Spaltenfilter für die Abfrage: ein ausgewählter Wert wird durch seinen genauen Suchtext (`match`) ersetzt */
export function resolveFilters<T>(cols: ColumnDef<T>[], filters: Record<string, string>): Record<string, string> {
  const norm = (s: string) => s.trim().toLocaleLowerCase('de-CH');
  return Object.fromEntries(Object.entries(filters).map(([k, v]) => [k, cols.find((c) => c.key === k)?.filterOptions?.find((o) => o.match && norm(o.label) === norm(v))?.match ?? v]));
}

export interface ColumnState {
  key: string;
  visible: boolean;
  width: number;
}

export interface TableQueryState {
  page: number;
  pageSize: number;
  filters: Record<string, string>;
  sort?: { field: string; direction: 'asc' | 'desc' };
}

const DEFAULT_COLUMN_WIDTH = 180;

export const defaultColumnState = <T,>(cols: ColumnDef<T>[]): ColumnState[] =>
  cols.map((c) => ({ key: c.key, visible: c.primary || c.defaultVisible !== false, width: c.width ?? DEFAULT_COLUMN_WIDTH }));

/** Spaltenbreite in px; dieselben Grenzen prüft der Server beim Speichern */
export const MIN_COLUMN_WIDTH = 30;
export const MAX_COLUMN_WIDTH = 800;
/** Darunter schrumpfen Innenabstand und Filterfeld, damit auch 30 px sauber aussehen */
const SLIM_COLUMN_WIDTH = 60;
const clampWidth = (w: number) => Math.min(MAX_COLUMN_WIDTH, Math.max(MIN_COLUMN_WIDTH, Math.round(w)));

/** Hat die Person mindestens eine sichtbare Spalte selbst verstellt? Dann gelten alle Breiten genau, freier Platz
 *  bleibt rechts leer. Sonst verteilt sich der freie Platz wie bisher auf die Spalten (Regel 49). */
export function hasOwnWidths<T>(cols: ColumnDef<T>[], state: ColumnState[]): boolean {
  return state.some((s) => {
    const def = cols.find((c) => c.key === s.key);
    return !!def && s.visible && !def.iconOnly && s.width !== (def.width ?? DEFAULT_COLUMN_WIDTH);
  });
}

/** Gespeicherte Konfiguration mit aktuellen Spalten zusammenführen (neue Spalten ergänzen, entfernte verwerfen). */
export function mergeColumnState<T>(cols: ColumnDef<T>[], saved: ColumnState[] | undefined): ColumnState[] {
  const def = defaultColumnState(cols);
  if (!saved?.length) return def;
  const known = saved.filter((s) => cols.some((c) => c.key === s.key));
  const missing = def.filter((d) => !known.some((k) => k.key === d.key));
  return [...known, ...missing].map((s) => (cols.find((c) => c.key === s.key)?.primary ? { ...s, visible: true } : s));
}

/** true bei schmalen Bildschirmen (Telefon): Listen erscheinen dann als Karten (G07). */
export function useIsNarrow(query = '(max-width: 639px)'): boolean {
  const get = () => (typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(query).matches : false);
  const [narrow, setNarrow] = useState(get);
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia(query);
    const on = () => setNarrow(mq.matches);
    on();
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [query]);
  return narrow;
}

/** Zeile unter einem Eintrag, z. B. Variante eines Artikels (Regel 167) */
export interface SubRow {
  key: string;
  label: string;
  href: string;
  onOpen: () => void;
  /** Inhalt je Spalte; die Primärspalte zeigt `label`, fehlende Spalten bleiben leer */
  cells: Record<string, ReactNode>;
  /** Angabe rechts in der Kachelansicht */
  summary?: ReactNode;
}
export interface SubRows<T> {
  /** Mehrzahl für Beschriftungen, z. B. „Varianten“ */
  noun: string;
  /** leer = kein Dreieck */
  of: (row: T) => SubRow[];
  isOpen: (row: T) => boolean;
  onToggle: (row: T) => void;
}

/** Dreieck zum Auf- und Zuklappen: nur das Zeichen, die Klickfläche darum herum ist unsichtbar */
const Triangle = ({ open }: { open: boolean }) => (
  <svg width="8" height="8" viewBox="0 0 8 8" fill="currentColor" aria-hidden className={cx('shrink-0', open && 'rotate-90')}>
    <path d="M1.5 0.5 7 4 1.5 7.5z" />
  </svg>
);
/** Link eines Untereintrags: Klick öffnet hier, mit CMD/Ctrl macht der Browser einen neuen Tab auf */
function SubLink({ row, className }: { row: SubRow; className?: string }) {
  return (
    <a
      href={row.href}
      className={cx('hover:text-[var(--accent)] focus-visible:text-[var(--accent)]', className)}
      onClick={(e) => {
        e.stopPropagation();
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        row.onOpen();
      }}
    >
      {row.label}
    </a>
  );
}

export interface DataTableProps<T> {
  /** Eindeutiger Listenschlüssel (Spaltenkonfiguration, Tests). */
  listKey: string;
  caption: string;
  columns: ColumnDef<T>[];
  columnState: ColumnState[];
  rows: T[];
  total: number;
  rowKey: (row: T) => string;
  query: TableQueryState;
  onQueryChange: (q: TableQueryState) => void;
  status: 'loading' | 'ready' | 'error' | 'forbidden';
  errorMessage?: string;
  onRetry?: () => void;
  onOpen?: (row: T) => void;
  rowActions?: (row: T) => MenuAction[];
  selectable?: boolean;
  selected?: string[];
  onSelectedChange?: (ids: string[]) => void;
  view?: 'list' | 'grid' | 'kanban' | 'timeline';
  renderCard?: (row: T) => ReactNode;
  empty?: ReactNode;
  rowLabel?: (row: T) => string;
  /** Zeile abgeschwächt darstellen (z. B. archivierte Einträge bei „Archiv anzeigen“). */
  rowMuted?: (row: T) => boolean;
  /** Papierkorb im Kopf der Aktionsspalte für alle markierten Einträge (mit Anzahl darüber). */
  onDeleteSelected?: (ids: string[]) => void;
  /** Beschriftung des Löschknopfs (Standard: in den Papierkorb) */
  deleteSelectedLabel?: (n: number) => string;
  deleteDisabled?: boolean;
  /** Spalten per Drag & Drop am Spaltenkopf umordnen (14.12.2026); neue Reihenfolge inkl. ausgeblendeter Spalten */
  onColumnStateChange?: (s: ColumnState[]) => void;
  /** aufklappbare Zeilen unter einem Eintrag */
  subRows?: SubRows<T>;
  /** Spalten nur verschiebbar, solange das Schloss oben offen ist (15.12.2026); Standard: verschiebbar */
  columnsMovable?: boolean;
}

export function DataTable<T>({
  listKey,
  caption,
  columns,
  columnState,
  rows,
  total,
  rowKey,
  query,
  onQueryChange,
  status,
  errorMessage,
  onRetry,
  onOpen,
  rowActions,
  selectable = true,
  selected = [],
  onSelectedChange,
  view = 'list',
  renderCard,
  empty,
  rowLabel,
  rowMuted,
  onDeleteSelected,
  deleteSelectedLabel,
  deleteDisabled,
  onColumnStateChange,
  subRows,
  columnsMovable = true,
}: DataTableProps<T>) {
  const narrow = useIsNarrow();
  // Spalten verschieben: Kopf anfassen, ziehen; während des Ziehens feine Trennlinien, Ziel als farbige Linie
  const [dragCol, setDragCol] = useState<string | null>(null);
  const canMoveCols = !!onColumnStateChange && columnsMovable;
  const [dropAt, setDropAt] = useState<{ key: string; after: boolean } | null>(null);
  const moveColumn = (from: string, to: string, after: boolean) => {
    if (!onColumnStateChange || from === to) return;
    const rest = columnState.filter((c) => c.key !== from);
    const moved = columnState.find((c) => c.key === from);
    const i = rest.findIndex((c) => c.key === to);
    if (!moved || i < 0) return;
    rest.splice(i + (after ? 1 : 0), 0, moved);
    onColumnStateChange(rest);
  };
  // Spalte über den Rand der Liste hinausziehen und loslassen = ausblenden (15.12.2026, nur bei offenem Schloss)
  const cardRef = useRef<HTMLDivElement>(null);
  const [dragOut, setDragOut] = useState<{ x: number; y: number } | null>(null);
  const outside = (x: number, y: number) => {
    const r = cardRef.current?.getBoundingClientRect();
    return !!r && (x < r.left || x > r.right || y < r.top || y > r.bottom);
  };
  const hideColumn = (key: string) => {
    if (!onColumnStateChange) return;
    if (columnState.filter((c) => c.visible).length <= 1) return;
    onColumnStateChange(columnState.map((c) => (c.key === key ? { ...c, visible: false } : c)));
    const label = columns.find((c) => c.key === key)?.label;
    notify.success(`Spalte ${typeof label === 'string' ? `„${label}“ ` : ''}ausgeblendet – über „Spalten konfigurieren“ wieder einblenden`);
  };
  useEffect(() => {
    if (!dragCol) return;
    const over = (e: globalThis.DragEvent) => {
      if (!e.dataTransfer?.types.includes('application/x-cmx-column')) return;
      const out = outside(e.clientX, e.clientY);
      if (out) {
        e.preventDefault(); // Loslassen ausserhalb erlauben
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
      }
      setDragOut(out ? { x: e.clientX, y: e.clientY } : null);
    };
    const drop = (e: globalThis.DragEvent) => {
      if (!e.dataTransfer?.types.includes('application/x-cmx-column') || !outside(e.clientX, e.clientY)) return;
      e.preventDefault();
      hideColumn(dragCol);
      setDragCol(null);
      setDropAt(null);
      setDragOut(null);
    };
    window.addEventListener('dragover', over);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragover', over);
      window.removeEventListener('drop', drop);
      setDragOut(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dragCol, columnState]);
  // Breite verstellen (27.12.2026): am rechten Rand des Spaltenkopfs ziehen, nur bei offenem Schloss. Beim ersten
  // Ruck werden alle Spalten auf ihre angezeigte Breite gesetzt, damit sich nur die gezogene ändert.
  const [resizing, setResizing] = useState<string | null>(null);
  const [liveState, setLiveState] = useState<ColumnState[] | null>(null);
  const resizeRef = useRef<{ key: string; x: number; width: number; state: ColumnState[] | null } | null>(null);
  useEffect(() => {
    if (!resizeRef.current) setLiveState(null); // gespeicherter Stand ist da
  }, [columnState]);
  const headWidth = (key: string) => cardRef.current?.querySelector(`th[data-col="${key}"]`)?.getBoundingClientRect().width;
  const startResize = (e: ReactPointerEvent<HTMLElement>, key: string) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    resizeRef.current = { key, x: e.clientX, width: headWidth(key) ?? MIN_COLUMN_WIDTH, state: null };
    setResizing(key);
  };
  const moveResize = (e: ReactPointerEvent<HTMLElement>) => {
    const r = resizeRef.current;
    if (!r || (!r.state && Math.abs(e.clientX - r.x) < 3)) return;
    const base = r.state ?? columnState.map((c) => (c.visible ? { ...c, width: clampWidth(headWidth(c.key) ?? c.width) } : c));
    r.state = base.map((c) => (c.key === r.key ? { ...c, width: clampWidth(r.width + e.clientX - r.x) } : c));
    setLiveState(r.state);
  };
  const endResize = (save: boolean) => {
    const r = resizeRef.current;
    if (!r) return;
    resizeRef.current = null;
    setResizing(null);
    if (!r.state) return;
    if (!save) return setLiveState(null);
    onColumnStateChange?.(r.state);
  };
  if (narrow) view = 'grid';
  const shownState = liveState ?? columnState;
  const ownWidths = !!liveState || hasOwnWidths(columns, columnState);
  /** Klassen bei selbst verstellten Breiten: abschneiden statt in die Nachbarspalte laufen; schmaler als im Standard = einzeilig */
  const sizeClass = (def: ColumnDef<T>, width: number, cell = false) =>
    ownWidths && !def.iconOnly ? cx('cmx-col-clip', cell && width < (def.width ?? DEFAULT_COLUMN_WIDTH) && 'whitespace-nowrap', width < SLIM_COLUMN_WIDTH && 'cmx-col-slim') : undefined;
  const visibleCols = shownState
    .filter((s) => s.visible)
    .map((s) => ({ def: columns.find((c) => c.key === s.key)!, width: s.width }))
    .filter((c) => c.def)
    .map((c) => (c.def.iconOnly ? { ...c, width: ICON_COLUMN_WIDTH } : c));
  const pageIds = rows.map(rowKey);
  const allSelected = pageIds.length > 0 && pageIds.every((id) => selected.includes(id));
  const someSelected = pageIds.some((id) => selected.includes(id));
  const pages = Math.max(1, Math.ceil(total / query.pageSize));
  const from = total === 0 ? 0 : (query.page - 1) * query.pageSize + 1;
  const to = Math.min(total, query.page * query.pageSize);
  const labelOf = (r: T) => rowLabel?.(r) ?? rowKey(r);

  const setFilter = (key: string, v: string) => onQueryChange({ ...query, page: 1, filters: { ...query.filters, [key]: v } });
  /** Escape leert ein gefülltes Filterfeld im Tabellenkopf (16.12.2026); leer läuft Escape normal weiter */
  const escClearFilter = (e: { key: string; preventDefault(): void; stopPropagation(): void }, key: string) => {
    if (e.key !== 'Escape' || !query.filters[key]) return;
    e.preventDefault();
    e.stopPropagation();
    setFilter(key, '');
  };
  const toggleSort = (key: string) => {
    const cur = query.sort?.field === key ? query.sort.direction : undefined;
    onQueryChange({ ...query, sort: cur === 'asc' ? { field: key, direction: 'desc' } : cur === 'desc' ? undefined : { field: key, direction: 'asc' } });
  };

  const body = () => {
    if (status === 'loading') return <LoadingState rows={Math.min(query.pageSize, 5)} />;
    if (status === 'forbidden') return <ForbiddenState what={caption} />;
    if (status === 'error') return <ErrorState message={errorMessage} onRetry={onRetry} />;
    if (rows.length === 0) return empty ?? <EmptyState />;
    return null;
  };
  const stateBody = body();

  return (
    <div data-testid={`list-${listKey}`}>
      {dragOut && dragCol ? (
        <div className="fixed z-50 pointer-events-none rounded-lg bg-[var(--danger)] px-2 py-1 text-xs font-medium text-white shadow" style={{ left: dragOut.x + 14, top: dragOut.y + 14 }} data-testid="col-drop-hide">
          Loslassen blendet die Spalte aus
        </div>
      ) : null}
      <div ref={cardRef} className="cmx-card overflow-hidden">
        <div className="cmx-table-scroll" hidden={narrow}>
          <table className={cx('cmx-table', ownWidths && 'table-fixed')} style={{ minWidth: view === 'list' ? undefined : '100%' }} aria-label={caption} aria-rowcount={total}>
            <thead>
              <tr>
                {selectable ? (
                  <th style={{ width: 48 }} className="!align-bottom !pb-[1.15rem]">
                    <Checkbox
                      label="Alle Einträge dieser Seite auswählen"
                      hideLabel
                      checked={allSelected}
                      isIndeterminate={!allSelected && someSelected}
                      onChange={(v) => onSelectedChange?.(v ? Array.from(new Set([...selected, ...pageIds])) : selected.filter((id) => !pageIds.includes(id)))}
                    />
                  </th>
                ) : null}
                {visibleCols.map(({ def, width }) => (
                  <th
                    key={def.key}
                    data-col={def.key}
                    className={cx('relative', def.amount && 'cmx-amount', def.iconOnly && 'cmx-icon-col', sizeClass(def, width))}
                    style={{
                      width,
                      minWidth: width,
                      boxShadow:
                        dropAt?.key === def.key
                          ? `inset ${dropAt.after ? '-3px' : '3px'} 0 0 var(--accent)`
                          : dragCol && dragCol !== def.key
                            ? 'inset 1px 0 0 var(--border)'
                            : undefined,
                      opacity: dragCol === def.key ? 0.5 : undefined,
                    }}
                    aria-sort={query.sort?.field === def.key ? (query.sort.direction === 'asc' ? 'ascending' : 'descending') : undefined}
                    onDragOver={(e) => {
                      if (!dragCol || dragCol === def.key) return;
                      e.preventDefault();
                      e.dataTransfer.dropEffect = 'move';
                      const r = e.currentTarget.getBoundingClientRect();
                      const after = e.clientX > r.left + r.width / 2;
                      if (dropAt?.key !== def.key || dropAt.after !== after) setDropAt({ key: def.key, after });
                    }}
                    onDragLeave={(e) => {
                      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropAt((d) => (d?.key === def.key ? null : d));
                    }}
                    onDrop={(e) => {
                      if (!dragCol) return;
                      e.preventDefault();
                      moveColumn(dragCol, def.key, dropAt?.key === def.key ? dropAt.after : false);
                      setDragCol(null);
                      setDropAt(null);
                    }}
                  >
                    <span
                      draggable={canMoveCols}
                      className={cx('cmx-col-label inline-block', canMoveCols && 'cursor-grab active:cursor-grabbing')}
                      title={canMoveCols ? 'Spalte ziehen, um sie zu verschieben' : ownWidths ? def.label : undefined}
                      onDragStart={(e) => {
                        if (!canMoveCols) return e.preventDefault();
                        e.dataTransfer.effectAllowed = 'move';
                        e.dataTransfer.setData('application/x-cmx-column', def.key);
                        setDragCol(def.key);
                      }}
                      onDragEnd={() => {
                        setDragCol(null);
                        setDropAt(null);
                      }}
                      data-testid={`col-drag-${def.key}`}
                    >
                      {def.sortable !== false ? (
                        <button type="button" className="inline-flex items-center gap-1 hover:text-[var(--accent)]" onClick={() => toggleSort(def.key)}>
                          <span>{def.label}</span>
                          {query.sort?.field === def.key ? query.sort.direction === 'asc' ? <ArrowUp size={12} aria-hidden /> : <ArrowDown size={12} aria-hidden /> : null}
                        </button>
                      ) : def.headerIcon ? (
                        <span className="inline-flex items-center text-[var(--muted)]" title={def.label}>
                          <def.headerIcon size={16} aria-hidden />
                          <span className="sr-only">{def.label}</span>
                        </span>
                      ) : (
                        def.label
                      )}
                    </span>
                    {def.filter === 'date' ? (
                      <DateField
                        compact
                        clearOnEscape
                        className="mt-2"
                        aria-label={`${def.label} filtern`}
                        value={query.filters[def.key] ?? ''}
                        onChange={(v) => setFilter(def.key, v)}
                        data-testid={`filter-${def.key}`}
                      />
                    ) : def.filter === 'select' ? (
                      <select
                        aria-label={`${def.label} filtern`}
                        className="cmx-field mt-2 h-9 min-h-9"
                        value={query.filters[def.key] ?? ''}
                        onChange={(e) => setFilter(def.key, e.target.value)}
                        onKeyDown={(e) => escClearFilter(e, def.key)}
                        data-testid={`filter-${def.key}`}
                      >
                        <option value="">{def.filterEmptyLabel ?? 'Alle'}</option>
                        {(def.filterOptions ?? []).map((o) => (
                          <option key={o.value} value={o.value}>
                            {o.label}
                          </option>
                        ))}
                      </select>
                    ) : def.filter === 'suggest' ? (
                      <SuggestFilter label={def.label} value={query.filters[def.key] ?? ''} onChange={(v) => setFilter(def.key, v)} options={def.filterOptions ?? []} testId={`filter-${def.key}`} />
                    ) : def.filter !== 'none' ? (
                      <input
                        type="text"
                        aria-label={`${def.label} filtern`}
                        className="cmx-field mt-2 h-9 min-h-9"
                        value={query.filters[def.key] ?? ''}
                        onChange={(e) => setFilter(def.key, e.target.value)}
                        onKeyDown={(e) => escClearFilter(e, def.key)}
                        data-testid={`filter-${def.key}`}
                      />
                    ) : (
                      <div className="h-9 mt-2" />
                    )}
                    {(canMoveCols || resizing === def.key) && !def.iconOnly ? (
                      <span
                        aria-hidden
                        className="cmx-col-resize"
                        title="Ziehen, um die Breite zu ändern"
                        data-active={resizing === def.key || undefined}
                        onPointerDown={(e) => startResize(e, def.key)}
                        onPointerMove={moveResize}
                        onPointerUp={() => endResize(true)}
                        onPointerCancel={() => endResize(false)}
                        data-testid={`col-resize-${def.key}`}
                      />
                    ) : null}
                  </th>
                ))}
                {ownWidths ? <td aria-hidden className="cmx-col-fill" /> : null}
                <th className="cmx-sticky-actions !align-bottom">
                  <span className="sr-only">Aktionen</span>
                  {/* Anzahl und Papierkorb erscheinen erst ab einem markierten Eintrag (G35) */}
                  {onDeleteSelected && selectable && selected.length ? (
                    <div className="flex flex-col items-center gap-1">
                      <span className="text-xs tabular-nums font-semibold text-[var(--accent)]" aria-live="polite" data-testid="selected-count">
                        {selected.length}
                        <span className="sr-only"> markiert</span>
                      </span>
                      <IconButton
                        icon={Trash2}
                        label={deleteSelectedLabel ? deleteSelectedLabel(selected.length) : `${selected.length} markierte in den Papierkorb`}
                        variant="outline"
                        className="text-[var(--danger)]"
                        size="sm"
                        isDisabled={deleteDisabled}
                        onPress={() => onDeleteSelected(selected)}
                        data-testid="delete-selected"
                      />
                    </div>
                  ) : null}
                </th>
              </tr>
            </thead>
            {view === 'list' && !stateBody ? (
              <tbody>
                {rows.map((r) => {
                  const id = rowKey(r);
                  const isSel = selected.includes(id);
                  const subs = subRows?.of(r) ?? [];
                  const subOpen = subs.length > 0 && subRows!.isOpen(r);
                  return (
                    <Fragment key={id}>
                    <tr data-selected={isSel} data-testid="row" data-muted={rowMuted?.(r) || undefined} className={cx(onOpen && 'cursor-pointer', rowMuted?.(r) && 'opacity-60')} onClick={() => onOpen?.(r)}>
                      {selectable ? (
                        <td onClick={(e) => e.stopPropagation()}>
                          <Checkbox
                            label={`${labelOf(r)} auswählen`}
                            hideLabel
                            checked={isSel}
                            onChange={(v) => onSelectedChange?.(v ? [...selected, id] : selected.filter((x) => x !== id))}
                          />
                        </td>
                      ) : null}
                      {visibleCols.map(({ def, width }) => (
                        <td
                          key={def.key}
                          className={cx(def.primary && 'cmx-primary-cell', def.amount && 'cmx-amount', def.iconOnly && 'cmx-icon-col', sizeClass(def, width, true))}
                        >
                          {def.primary && subs.length ? (
                            <button
                              type="button"
                              className="cmx-row-toggle"
                              aria-expanded={subOpen}
                              aria-label={`${subRows!.noun} von ${labelOf(r)}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                subRows!.onToggle(r);
                              }}
                              data-testid="row-toggle"
                            >
                              <Triangle open={subOpen} />
                            </button>
                          ) : null}
                          {def.href?.(r) ? (
                            <a href={def.href(r)} className="hover:text-[var(--accent)] hover:underline focus-visible:text-[var(--accent)]" onClick={(e) => e.stopPropagation()} data-testid={`link-${def.key}`}>
                              {cellOf(def.render(r))}
                            </a>
                          ) : def.primary && onOpen ? (
                            <a
                              href="#"
                              className="hover:text-[var(--accent)] focus-visible:text-[var(--accent)]"
                              onClick={(e) => {
                                e.preventDefault();
                                e.stopPropagation();
                                onOpen(r);
                              }}
                            >
                              {cellOf(def.render(r))}
                            </a>
                          ) : (
                            cellOf(def.render(r))
                          )}
                        </td>
                      ))}
                      {ownWidths ? <td aria-hidden className="cmx-col-fill" /> : null}
                      <td className="cmx-sticky-actions text-center" onClick={(e) => e.stopPropagation()}>
                        {rowActions ? <ActionMenu actions={rowActions(r)} label={`Aktionen für ${labelOf(r)}`} testId="row-menu" /> : null}
                      </td>
                    </tr>
                    {subOpen
                      ? subs.map((s) => (
                          <tr key={s.key} data-testid="subrow" className={cx('cursor-pointer', rowMuted?.(r) && 'opacity-60')} onClick={s.onOpen}>
                            {selectable ? <td /> : null}
                            {visibleCols.map(({ def, width }) => (
                              <td key={def.key} className={cx(def.amount && 'cmx-amount', def.iconOnly && 'cmx-icon-col', sizeClass(def, width, true))}>
                                {def.primary ? <SubLink row={s} className="pl-3 text-[var(--foreground)]" /> : cellOf(s.cells[def.key])}
                              </td>
                            ))}
                            {ownWidths ? <td aria-hidden className="cmx-col-fill" /> : null}
                            <td className="cmx-sticky-actions" />
                          </tr>
                        ))
                      : null}
                    </Fragment>
                  );
                })}
              </tbody>
            ) : null}
          </table>
        </div>
        {stateBody}
        {view === 'grid' && !stateBody ? (
          <div className="grid gap-3 p-3 grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4" data-testid="grid">
            {rows.map((r) => {
              const id = rowKey(r);
              const subs = subRows?.of(r) ?? [];
              const subOpen = subs.length > 0 && subRows!.isOpen(r);
              return (
                <div key={id} className="cmx-subcard p-4 relative" data-testid="card">
                  <div className="absolute top-2 right-2">{rowActions ? <ActionMenu actions={rowActions(r)} label={`Aktionen für ${labelOf(r)}`} /> : null}</div>
                  <button type="button" className="text-left w-full pr-8" onClick={() => onOpen?.(r)}>
                    {renderCard ? (
                      renderCard(r)
                    ) : (
                      <div className="space-y-1">
                        {visibleCols.slice(0, 4).map(({ def }, i) => (
                          <div key={def.key} className={i === 0 ? 'font-semibold' : 'text-sm text-[var(--muted)]'}>
                            {cellOf(def.render(r))}
                          </div>
                        ))}
                      </div>
                    )}
                  </button>
                  {subs.length ? (
                    <div className="text-sm">
                      <button type="button" className="inline-flex min-h-10 items-center gap-2 text-[var(--muted)] cursor-pointer" aria-expanded={subOpen} aria-label={`${subRows!.noun} von ${labelOf(r)}`} onClick={() => subRows!.onToggle(r)} data-testid="row-toggle">
                        <Triangle open={subOpen} />
                        {subRows!.noun}
                      </button>
                      {subOpen ? (
                        <ul>
                          {subs.map((s) => (
                            <li key={s.key} className="flex justify-between gap-3 py-1.5" data-testid="subrow">
                              <SubLink row={s} className="min-w-0 flex-1" />
                              <span className="tabular-nums whitespace-nowrap">{s.summary}</span>
                            </li>
                          ))}
                        </ul>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        ) : null}
      </div>
      <Pagination
        page={query.page}
        pages={pages}
        pageSize={query.pageSize}
        summary={`${from}–${to} von ${total} ${total === 1 ? 'Eintrag' : 'Einträgen'}`}
        onPage={(p) => onQueryChange({ ...query, page: p })}
        onPageSize={(s) => onQueryChange({ ...query, page: 1, pageSize: s })}
      />
    </div>
  );
}

const PAGE_SIZES = [5, 10, 20, 25, 50, 100];
/**
 * Einträge pro Seite wie in CMX One (ListPageSize): Zahl frei eintippen oder Vorschlag wählen.
 * Pfeil öffnet die Vorschläge (nach oben), Pfeiltasten/Enter wählen, Esc setzt auf 25 zurück.
 */
export function PageSizeField({ value, onChange, disabled = false }: { value: number; onChange: (n: number) => void; disabled?: boolean }) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState(String(value));
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [error, setError] = useState('');
  useEffect(() => {
    setDraft(String(value));
    setError('');
  }, [value]);
  const apply = (text: string) => {
    const next = Number(text);
    if (!/^\d+$/.test(text.trim()) || !Number.isSafeInteger(next) || next < 1) return setError('Gib eine ganze Zahl ab 1 ein.');
    if (next > 1000) return setError('Höchstens 1000 Einträge pro Seite.');
    setError('');
    setDraft(String(next));
    if (next !== value) onChange(next);
  };
  const choose = (n: number) => {
    apply(String(n));
    setOpen(false);
    setActive(-1);
    input.current?.focus();
  };
  return (
    <div className="flex items-center gap-2 relative" data-testid="page-size-field">
      <label htmlFor={id}>Einträge pro Seite</label>
      <div className="relative">
        <input
          id={id}
          ref={input}
          className="cmx-field w-[4.75rem] pr-8 tabular-nums"
          role="combobox"
          aria-expanded={open}
          aria-haspopup="listbox"
          aria-autocomplete="list"
          aria-controls={open ? `${id}-options` : undefined}
          aria-activedescendant={open && active >= 0 ? `${id}-${active}` : undefined}
          inputMode="numeric"
          autoComplete="off"
          disabled={disabled}
          value={draft}
          aria-invalid={!!error || undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          onFocus={(e) => e.currentTarget.select()}
          onClick={() => (setOpen(true), setActive(-1))}
          onChange={(e) => (setDraft(e.target.value), setOpen(false), setActive(-1), setError(''))}
          onBlur={(e) => (setOpen(false), apply(e.target.value))}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              setOpen(true);
              setActive((p) => (p < 0 ? (e.key === 'ArrowDown' ? 0 : PAGE_SIZES.length - 1) : (p + (e.key === 'ArrowDown' ? 1 : -1) + PAGE_SIZES.length) % PAGE_SIZES.length));
            } else if (e.key === 'Enter') {
              e.preventDefault();
              if (open && active >= 0) choose(PAGE_SIZES[active]!);
              else (apply(draft), setOpen(false));
            } else if (e.key === 'Escape') {
              e.preventDefault();
              e.stopPropagation();
              apply('25');
              setOpen(false);
            }
          }}
          data-testid="page-size"
        />
        <button
          type="button"
          tabIndex={-1}
          aria-label="Anzahl auswählen"
          disabled={disabled}
          className="absolute right-0 top-0 h-full w-8 grid place-items-center text-[var(--muted)] hover:text-[var(--foreground)] cursor-pointer"
          onPointerDown={(e) => e.preventDefault()}
          onClick={() => (input.current?.focus(), setOpen(!open), setActive(PAGE_SIZES.indexOf(value)))}
          data-testid="page-size-toggle"
        >
          <ChevronDown size={15} aria-hidden />
        </button>
        {open ? (
          <ul id={`${id}-options`} role="listbox" aria-label="Vorschläge für Einträge pro Seite" className="absolute bottom-full left-0 right-0 mb-1 z-50 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-1 shadow-lg text-[var(--foreground)]">
            {PAGE_SIZES.map((n, i) => (
              <li
                key={n}
                id={`${id}-${i}`}
                role="option"
                aria-selected={active === i}
                className={cx('px-2 py-1.5 rounded-md cursor-pointer tabular-nums', active === i && 'bg-[var(--default)]', n === value && 'font-semibold')}
                onPointerDown={(e) => e.preventDefault()}
                onPointerMove={() => setActive(i)}
                onClick={() => choose(n)}
              >
                {n}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      {error ? (
        <small id={`${id}-error`} role="alert" className="absolute top-full left-0 mt-0.5 text-[var(--danger)] whitespace-nowrap">
          {error}
        </small>
      ) : null}
    </div>
  );
}

export function Pagination({
  page,
  pages,
  pageSize,
  summary,
  onPage,
  onPageSize,
}: {
  page: number;
  pages: number;
  pageSize: number;
  summary: string;
  onPage: (p: number) => void;
  onPageSize: (s: number) => void;
}) {
  return (
    <nav aria-label="Seitennavigation" className="mt-5 flex flex-col md:flex-row md:items-center gap-3 md:justify-between text-sm text-[var(--muted)]">
      <PageSizeField value={pageSize} onChange={onPageSize} />
      <span aria-live="polite" data-testid="page-summary">
        {summary}
      </span>
      <div className="flex items-center gap-2">
        <IconButton icon={ChevronLeft} label="Vorherige Seite" onPress={() => onPage(page - 1)} isDisabled={page <= 1} size="sm" tooltip={false} />
        <span>
          Seite {page} von {pages}
        </span>
        <IconButton icon={ChevronRight} label="Nächste Seite" onPress={() => onPage(page + 1)} isDisabled={page >= pages} size="sm" tooltip={false} />
      </div>
    </nav>
  );
}

/** Spaltenkonfiguration (Referenz „Spalten konfigurieren“): Sichtbarkeit, Breite, Reihenfolge per Ziehen oder Pfeilen. */
export function ColumnConfigDialog<T>({
  open,
  onClose,
  columns,
  state,
  onSave,
}: {
  open: boolean;
  onClose: () => void;
  columns: ColumnDef<T>[];
  state: ColumnState[];
  onSave: (s: ColumnState[]) => void;
}) {
  const [draft, setDraft] = useState<ColumnState[]>(state);
  const [dragKey, setDragKey] = useState<string | null>(null);
  // Breite während des Tippens frei („2“ auf dem Weg zu „240“), begrenzt wird beim Verlassen des Felds
  const [widthDraft, setWidthDraft] = useState<{ key: string; text: string } | null>(null);
  const selectOnUp = useRef(false);
  useEffect(() => {
    if (open) setDraft(state);
  }, [open, state]);
  const byKey = useMemo(() => new Map(columns.map((c) => [c.key, c])), [columns]);
  const move = (i: number, d: -1 | 1) => {
    const j = i + d;
    if (j < 0 || j >= draft.length) return;
    const n = [...draft];
    [n[i], n[j]] = [n[j]!, n[i]!];
    setDraft(n);
  };
  const visibleCount = draft.filter((d) => d.visible).length;
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Spalten konfigurieren"
      size="lg"
      testId="column-config"
      footer={
        <div className="flex w-full items-center justify-between gap-2">
          <div className="flex gap-1">
            <Button variant="ghost" onPress={() => setDraft(draft.map((d) => ({ ...d, visible: true })))} isDisabled={visibleCount === draft.length} data-testid="column-config-all">
              Alle anzeigen
            </Button>
            <Button variant="ghost" onPress={() => setDraft(defaultColumnState(columns))} data-testid="column-config-default">
              Standard
            </Button>
          </div>
          <div className="flex gap-2">
            <Button onPress={onClose}>Abbrechen</Button>
            <Button
              variant="primary"
              onPress={() => {
                onSave(draft);
                onClose();
              }}
              data-testid="column-config-save"
            >
              Speichern
            </Button>
          </div>
        </div>
      }
    >
      <p className="text-sm mb-3">
        {visibleCount} von {draft.length} Spalten sichtbar. Spalten ziehen oder mit den Pfeilen verschieben. „Standard“ stellt Auswahl, Reihenfolge und Breiten wieder her.
      </p>
      <ul className="space-y-2" aria-label="Spaltenreihenfolge">
        {draft.map((s, i) => {
          const def = byKey.get(s.key);
          if (!def) return null;
          return (
            <li
              key={s.key}
              draggable
              onDragStart={() => setDragKey(s.key)}
              onDragOver={(e) => e.preventDefault()}
              onDrop={() => {
                if (!dragKey || dragKey === s.key) return;
                const from = draft.findIndex((d) => d.key === dragKey);
                const n = [...draft];
                const [item] = n.splice(from, 1);
                n.splice(i, 0, item!);
                setDraft(n);
                setDragKey(null);
              }}
              className="flex items-center gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2"
              data-testid={`colcfg-${s.key}`}
            >
              <GripVertical size={16} className="text-[var(--muted)] cursor-grab" aria-hidden />
              <Checkbox
                label={def.label}
                checked={s.visible}
                isDisabled={def.primary}
                onChange={(v) => setDraft(draft.map((d) => (d.key === s.key ? { ...d, visible: v } : d)))}
              />
              <span className="flex-1" />
              {def.iconOnly ? null : (
                <label className="flex items-center gap-2 text-xs text-[var(--muted)]">
                  Breite
                  <input
                    type="number"
                    min={MIN_COLUMN_WIDTH}
                    max={MAX_COLUMN_WIDTH}
                    className="cmx-field w-20 h-9 min-h-9"
                    value={widthDraft?.key === s.key ? widthDraft.text : s.width}
                    onPointerDown={(e) => {
                      // erster Klick markiert die ganze Zahl; ein zweiter setzt den Cursor wie gewohnt (27.12.2026)
                      if (document.activeElement !== e.currentTarget) selectOnUp.current = true;
                    }}
                    onFocus={(e) => e.currentTarget.select()}
                    onMouseUp={(e) => {
                      // Safari hebt die Markierung sonst beim Loslassen der Maustaste wieder auf
                      if (selectOnUp.current) e.preventDefault();
                    }}
                    onClick={(e) => {
                      if (selectOnUp.current) e.currentTarget.select();
                      selectOnUp.current = false;
                    }}
                    onChange={(e) => {
                      const text = e.target.value;
                      setWidthDraft({ key: s.key, text });
                      const n = Number(text);
                      if (n >= MIN_COLUMN_WIDTH && n <= MAX_COLUMN_WIDTH) setDraft(draft.map((d) => (d.key === s.key ? { ...d, width: clampWidth(n) } : d)));
                    }}
                    onBlur={() => {
                      if (widthDraft?.key === s.key && widthDraft.text) setDraft(draft.map((d) => (d.key === s.key ? { ...d, width: clampWidth(Number(widthDraft.text)) } : d)));
                      setWidthDraft(null);
                    }}
                    aria-label={`Breite ${def.label}`}
                  />
                </label>
              )}
              <IconButton icon={ArrowUp} label={`${def.label} nach oben`} size="sm" onPress={() => move(i, -1)} isDisabled={i === 0} tooltip={false} />
              <IconButton icon={ArrowDown} label={`${def.label} nach unten`} size="sm" onPress={() => move(i, 1)} isDisabled={i === draft.length - 1} tooltip={false} />
            </li>
          );
        })}
      </ul>
    </Dialog>
  );
}

/** Leere Zellen bleiben leer – kein „–“ oder „—“ als Platzhalter (Entscheid 15.12.2026) */
const cellOf = (v: ReactNode): ReactNode => (typeof v === 'string' && /^\s*[-–—]?\s*$/.test(v) ? null : v);

/**
 * Spaltenfilter mit Vorschlägen (14.12.2026): Klick oder Tippen öffnet die Liste, Tippen grenzt ein,
 * Pfeiltasten wählen, Enter übernimmt, Esc schliesst. Freitext bleibt möglich. Die Liste liegt fest über der
 * Tabelle, damit sie nicht vom scrollbaren Tabellenrahmen abgeschnitten wird.
 */
function SuggestFilter({ label, value, onChange, options, testId }: { label: string; value: string; onChange: (v: string) => void; options: FilterOption[]; testId: string }) {
  const ref = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const norm = (s: string) => s.trim().toLocaleLowerCase('de-CH');
  const q = norm(value);
  const hit = (o: FilterOption, needle: string) => norm(o.text ?? o.label).includes(needle);
  const exact = options.some((o) => norm(o.label) === q);
  // bei genauem Treffer alle zeigen (zum Wechseln), sonst eingrenzen; „Alle“ nur, wenn ein Filter gesetzt ist
  const items: FilterOption[] = [...(value.trim() ? [{ value: '', label: 'Alle' }] : []), ...options.filter((o) => !q || exact || hit(o, q))];
  const show = () => {
    setRect(ref.current?.getBoundingClientRect() ?? null);
    if (!open) setActive(exact ? items.findIndex((o) => norm(o.label) === q) : 0);
    setOpen(true);
  };
  /** Vorauswahl für Enter: beim Tippen der erste Treffer, nicht „Alle“ (27.12.2026) */
  const firstHit = (v: string) => (norm(v) && options.some((o) => hit(o, norm(v))) ? 1 : 0);
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (listRef.current && e.target instanceof Node && listRef.current.contains(e.target)) return;
      // Beim Hineinspringen rollt der Browser ein angeschnittenes Feld selbst ins Bild: Die Liste folgt dem Feld
      // und schliesst erst, wenn es aus dem sichtbaren Bereich gerollt ist (27.12.2026)
      const field = ref.current?.getBoundingClientRect();
      const area = e.type === 'scroll' && e.target instanceof Element && e.target.contains(ref.current) ? e.target.getBoundingClientRect() : new DOMRect(0, 0, window.innerWidth, window.innerHeight);
      if (e.type === 'scroll' && field && field.right > area.left && field.left < area.right && field.bottom > area.top && field.top < area.bottom) return setRect(field);
      setOpen(false);
    };
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [open]);
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-idx="${active}"]`)?.scrollIntoView?.({ block: 'nearest' });
  }, [active]);
  // Liste am rechten Rand (letzte Spalten) nach links rücken, damit sie ganz im Fenster bleibt
  const listWidth = Math.max(rect?.width ?? 0, 180);
  const listLeft = Math.max(8, Math.min(rect?.left ?? 0, window.innerWidth - listWidth - 8));
  const pick = (o: { label: string; value: string }) => {
    onChange(o.value === '' ? '' : o.label);
    setOpen(false);
  };
  return (
    <span className="relative block mt-2">
      <input
        ref={ref}
        type="text"
        role="combobox"
        aria-label={`${label} filtern`}
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && items[active] ? `${listId}-${active}` : undefined}
        className={cx('cmx-field h-9 min-h-9', value && 'pr-8')}
        placeholder="Alle"
        value={value}
        onFocus={show}
        onClick={show}
        onBlur={() => setTimeout(() => setOpen(false), 120)}
        onChange={(e) => {
          onChange(e.target.value);
          show();
          setActive(firstHit(e.target.value));
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            if (!open) show();
            else setActive((a) => Math.min(a + 1, items.length - 1));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActive((a) => Math.max(a - 1, 0));
          } else if (e.key === 'Enter' && open && items[active]) {
            e.preventDefault();
            pick(items[active]!);
          } else if (e.key === 'Escape') {
            // 1. Escape schliesst die Liste, 2. Escape leert den Filter (15.12.2026)
            if (open) setOpen(false);
            else if (value) {
              e.preventDefault();
              onChange('');
            }
          }
        }}
        data-testid={testId}
      />
      {value ? (
        <button
          type="button"
          aria-label={`Filter ${label} leeren`}
          title="Filter leeren (Escape zweimal)"
          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--muted)] hover:text-[var(--foreground)]"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => (onChange(''), setOpen(false), ref.current?.focus())}
          data-testid={`${testId}-clear`}
        >
          <X size={14} aria-hidden />
        </button>
      ) : null}
      {open && rect && items.length ? (
        <ul
          ref={listRef}
          id={listId}
          role="listbox"
          className="fixed z-50 max-h-64 overflow-auto rounded-xl border border-[var(--border)] bg-[var(--overlay)] p-1 shadow-lg text-sm font-normal normal-case tracking-normal"
          style={{ left: listLeft, top: rect.bottom + 4, minWidth: listWidth, maxWidth: Math.min(360, window.innerWidth - listLeft - 8) }}
          data-testid={`${testId}-options`}
        >
          {items.map((o, i) => {
            const on = o.value === '' ? !value.trim() : norm(o.label) === q;
            return (
              <li
                key={`${o.value}-${o.label}`}
                id={`${listId}-${i}`}
                data-idx={i}
                role="option"
                aria-selected={i === active}
                className={cx('flex items-center justify-between gap-2 rounded-lg px-3 py-2 cursor-pointer text-[var(--foreground)]', i === active && 'bg-[var(--default)]', o.value === '' && 'text-[var(--muted)]')}
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => setActive(i)}
                onClick={() => pick(o)}
              >
                <span className="truncate">{o.text ?? o.label}</span>
                {on && o.value !== '' ? <Check size={14} className="text-[var(--accent)] shrink-0" aria-hidden /> : null}
              </li>
            );
          })}
        </ul>
      ) : null}
    </span>
  );
}
