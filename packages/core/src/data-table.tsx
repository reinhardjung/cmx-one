import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Button, Checkbox, IconButton } from './controls';
import { DateField } from './date-field';
import { ActionMenu, Dialog, EmptyState, ErrorState, ForbiddenState, LoadingState, type MenuAction } from './feedback';
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, GripVertical, Trash2 } from './icons';
import { cx } from './util';

export interface ColumnDef<T> {
  key: string;
  label: string;
  /** Standardbreite in px. */
  width?: number;
  render: (row: T) => ReactNode;
  /** Filtertyp im Spaltenkopf; 'none' = kein Filter. */
  filter?: 'text' | 'date' | 'none';
  sortable?: boolean;
  /** Primärspalte (fett, immer sichtbar, nicht ausblendbar). */
  primary?: boolean;
  defaultVisible?: boolean;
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

export const defaultColumnState = <T,>(cols: ColumnDef<T>[]): ColumnState[] =>
  cols.map((c) => ({ key: c.key, visible: c.primary || c.defaultVisible !== false, width: c.width ?? 180 }));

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
  deleteDisabled?: boolean;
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
  deleteDisabled,
}: DataTableProps<T>) {
  const narrow = useIsNarrow();
  if (narrow) view = 'grid';
  const visibleCols = columnState
    .filter((s) => s.visible)
    .map((s) => ({ def: columns.find((c) => c.key === s.key)!, width: s.width }))
    .filter((c) => c.def);
  const pageIds = rows.map(rowKey);
  const allSelected = pageIds.length > 0 && pageIds.every((id) => selected.includes(id));
  const someSelected = pageIds.some((id) => selected.includes(id));
  const pages = Math.max(1, Math.ceil(total / query.pageSize));
  const from = total === 0 ? 0 : (query.page - 1) * query.pageSize + 1;
  const to = Math.min(total, query.page * query.pageSize);
  const labelOf = (r: T) => rowLabel?.(r) ?? rowKey(r);

  const setFilter = (key: string, v: string) => onQueryChange({ ...query, page: 1, filters: { ...query.filters, [key]: v } });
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
      <div className="cmx-card overflow-hidden">
        <div className="overflow-x-auto cmx-scrollbar-thin" hidden={narrow}>
          <table className="cmx-table" style={{ minWidth: view === 'list' ? undefined : '100%' }} aria-label={caption} aria-rowcount={total}>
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
                  <th key={def.key} style={{ width, minWidth: width }} aria-sort={query.sort?.field === def.key ? (query.sort.direction === 'asc' ? 'ascending' : 'descending') : undefined}>
                    {def.sortable !== false ? (
                      <button type="button" className="inline-flex items-center gap-1 hover:text-[var(--accent)]" onClick={() => toggleSort(def.key)}>
                        {def.label}
                        {query.sort?.field === def.key ? query.sort.direction === 'asc' ? <ArrowUp size={12} aria-hidden /> : <ArrowDown size={12} aria-hidden /> : null}
                      </button>
                    ) : (
                      def.label
                    )}
                    {def.filter === 'date' ? (
                      <DateField
                        compact
                        className="mt-2"
                        aria-label={`${def.label} filtern`}
                        value={query.filters[def.key] ?? ''}
                        onChange={(v) => setFilter(def.key, v)}
                        data-testid={`filter-${def.key}`}
                      />
                    ) : def.filter !== 'none' ? (
                      <input
                        type="text"
                        aria-label={`${def.label} filtern`}
                        className="cmx-field mt-2 h-9 min-h-9"
                        value={query.filters[def.key] ?? ''}
                        onChange={(e) => setFilter(def.key, e.target.value)}
                        data-testid={`filter-${def.key}`}
                      />
                    ) : (
                      <div className="h-9 mt-2" />
                    )}
                  </th>
                ))}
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
                        label={`${selected.length} markierte in den Papierkorb`}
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
                  return (
                    <tr key={id} data-selected={isSel} data-testid="row" data-muted={rowMuted?.(r) || undefined} className={cx(onOpen && 'cursor-pointer', rowMuted?.(r) && 'opacity-60')} onClick={() => onOpen?.(r)}>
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
                      {visibleCols.map(({ def }) => (
                        <td key={def.key} className={cx(def.primary && 'cmx-primary-cell')}>
                          {def.primary && onOpen ? (
                            <a
                              href="#"
                              className="hover:text-[var(--accent)] focus-visible:text-[var(--accent)]"
                              onClick={(e) => {
                                e.preventDefault();
                                e.stopPropagation();
                                onOpen(r);
                              }}
                            >
                              {def.render(r)}
                            </a>
                          ) : (
                            def.render(r)
                          )}
                        </td>
                      ))}
                      <td className="cmx-sticky-actions text-center" onClick={(e) => e.stopPropagation()}>
                        {rowActions ? <ActionMenu actions={rowActions(r)} label={`Aktionen für ${labelOf(r)}`} testId="row-menu" /> : null}
                      </td>
                    </tr>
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
                            {def.render(r)}
                          </div>
                        ))}
                      </div>
                    )}
                  </button>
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

/** Einträge pro Seite: beliebige Zahl eintippen (1–500) oder Vorschlag wählen; übernimmt bei Enter, Verlassen oder Vorschlag. */
function PageSizeField({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const commit = (raw: string) => {
    const n = Math.round(Number(raw));
    if (!Number.isFinite(n) || n < 1) return setText(String(value));
    const v = Math.min(500, n);
    setText(String(v));
    if (v !== value) onChange(v);
  };
  return (
    <label className="flex items-center gap-2">
      Einträge pro Seite
      <input
        type="number"
        inputMode="numeric"
        min={1}
        max={500}
        list="cmx-page-sizes"
        className="cmx-field w-24"
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          // Auswahl eines Vorschlags aus der Liste sofort übernehmen
          if ((e.nativeEvent as InputEvent).inputType === undefined || (e.nativeEvent as InputEvent).inputType === 'insertReplacementText') commit(e.target.value);
        }}
        onBlur={(e) => commit(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && commit((e.target as HTMLInputElement).value)}
        data-testid="page-size"
      />
      <datalist id="cmx-page-sizes">
        {[10, 25, 50, 100].map((n) => (
          <option key={n} value={n} />
        ))}
      </datalist>
    </label>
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
              <label className="flex items-center gap-2 text-xs text-[var(--muted)]">
                Breite
                <input
                  type="number"
                  min={60}
                  max={800}
                  className="cmx-field w-20 h-9 min-h-9"
                  value={s.width}
                  onChange={(e) => setDraft(draft.map((d) => (d.key === s.key ? { ...d, width: Math.max(60, Number(e.target.value) || 60) } : d)))}
                  aria-label={`Breite ${def.label}`}
                />
              </label>
              <IconButton icon={ArrowUp} label={`${def.label} nach oben`} size="sm" onPress={() => move(i, -1)} isDisabled={i === 0} tooltip={false} />
              <IconButton icon={ArrowDown} label={`${def.label} nach unten`} size="sm" onPress={() => move(i, 1)} isDisabled={i === draft.length - 1} tooltip={false} />
            </li>
          );
        })}
      </ul>
    </Dialog>
  );
}
