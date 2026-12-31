import type { AuditEntry, ExportScope, ListQuery, ListResult, ListView, ModuleKey, RecordMeta, ResourceService } from '@cmx/contracts';
import {
  ActionMenu,
  Archive,
  Button,
  ColumnConfigDialog,
  ChevronsDownUp,
  ChevronsUpDown,
  Columns3,
  ConfirmDialog,
  Copy,
  DataTable,
  Dialog,
  Download,
  EmptyState,
  History,
  IconButton,
  LayoutGrid,
  List,
  mergeColumnState,
  notify,
  PageHeader,
  Plus,
  SquarePen,
  Toolbar,
  Trash2,
  Upload,
  useFormat,
  type ColumnDef,
  type ColumnState,
  type MenuAction,
  type TableQueryState,
  type LucideIcon,
  type SubRow,
  resolveFilters,
  useIsNarrow,
} from '@cmx/core';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useApp, useCan } from '../../app/context';
import { downloadText, errorMessage, useResourceList } from '../../app/hooks';
import { PAGE_TEXT } from '../../app/nav';
import { navigate, useRoute } from '../../app/router';
import { clearTile } from '../../app/tile-filters';
import { listAll } from './backup';
import { BackupImportPanel, useBackupExport } from './DataBackup';
import { defaultOverviewTiles, useModuleOverview, type OverviewTileDef } from './ModuleOverview';
import { OverviewLockButton, useDashboardConfig } from '../../app/dashboard-config';
import { InlineChoice } from './InlineChoice';
import { useTileFilter } from './useTileFilter';

export interface ResourceListPageProps<T extends RecordMeta> {
  listKey: string;
  pageKey: string;
  perm: ModuleKey;
  /** Sammlung für CSV-Export (Datenportabilität R17) – nur noch ohne `backup` (z. B. Dateien). */
  exportResource?: string;
  /** Zusätzlich CSV-Import im Import-Bereich (bisher nur Kontakte). */
  importResource?: string;
  /** G37: API-Schlüssel für Datensicherung als ZIP (Export und Import mit Teiltabellen und Dateien). */
  backup?: string;
  /** G38: eigener Inhalt des Import-Bereichs (z. B. Ablagefläche in Dateien); Symbol blendet ihn ein/aus. */
  /** Eigener Import-Bereich; als Funktion erhält er „neu laden“ und „schliessen“. */
  importPanel?: ReactNode | ((ctx: { onDone: () => void; onClose: () => void }) => ReactNode);
  service: ResourceService<T, never> | ResourceService<T, unknown>;
  columns: ColumnDef<T>[];
  /** Spalte „Bestand“ standardmässig ausgeblendet (Filter bleibt wirksam, über „Spalten konfigurieren“ einblendbar). */
  stockColumnHidden?: boolean;
  rowLabel: (r: T) => string;
  /** Eintrag öffnen; ohne Angabe die Seite aus `rowHref` */
  onOpen?: (r: T) => void;
  /** Adresse der Seite des Eintrags (Regel 171); ohne Seite, z. B. nur ein Fenster, weglassen oder undefined liefern */
  rowHref?: (r: T) => string | undefined;
  onNew?: () => void;
  /** Feste Filter (z. B. Dateibereich), nicht sichtbar. */
  baseFilters?: Record<string, string>;
  /** Spaltenfilter beim Öffnen (z. B. aus der Adresse: Kontakte mit Kategorie „Lieferant“); danach frei änderbar */
  initialFilters?: Record<string, string>;
  /** Inhalte zwischen Kopf und Tabelle (z. B. Reiter, Kennzahlen). */
  /** Bereich über der Liste; als Funktion erhält er aktive Filter, Markierung und Neuladen (z. B. Kontakt-Dashboard). */
  above?: ReactNode | ((ctx: ListExtraViewContext & { selected: string[] }) => ReactNode);
  renderCard?: (r: T) => ReactNode;
  /** G22: Ansicht ohne gespeicherte Wahl (z. B. Bilder/Videos als Kacheln) */
  defaultView?: 'list' | 'grid';
  /** G22: Spalte links neben Werkzeugleiste und Liste (z. B. Ordnerbaum); erhält Markierung und Neuladen */
  asideStart?: ReactNode | ((ctx: { selected: string[]; reload: () => void }) => ReactNode);
  /** G22: Seitenleiste rechts (z. B. Vorschau); unter 2xl als Schublade über der Liste */
  asideEnd?: ReactNode;
  extraRowActions?: (r: T) => MenuAction[];
  emptyTitle?: string;
  emptyDescription?: ReactNode;
  entity: string;
  headerBadge?: ReactNode;
  /** Untertitel statt des Standardtexts der Seite (z. B. mit Status) */
  subtitle?: ReactNode;
  /** Freitextsuche über alle Suchfelder (z. B. Suchfeld im Seitenkopf) */
  search?: string;
  /** zusätzliche Elemente rechts im Seitenkopf (vor dem Schloss) */
  headerActions?: ReactNode;
  /** + öffnet eine Auswahl statt direkt „neu“ (z. B. Meetings: jetzt starten / planen) */
  addActions?: MenuAction[];
  /** Symbol links vom Modulnamen (Dashboard-Kacheln ein-/ausblenden) */
  headerIcon?: ReactNode;
  /**
   * Modulübersicht wie CMX One (Kacheln über der Liste, ein-/ausblendbar am Symbol links vom Modulnamen).
   * Standard: „Bestand“ und „Zuletzt geändert“; Funktion erweitert/ordnet die Standardkacheln; false = keine.
   */
  overview?: false | ((defaults: OverviewTileDef[]) => OverviewTileDef[]);
  /** G24: Übersicht als kompakte Zeile(n) statt Kacheln */
  overviewCompact?: boolean;
  /** Ersetzt die Standard-Leerdarstellung, z. B. Ablagefläche für Uploads. */
  emptyAction?: ReactNode;
  defaultSort?: { field: string; direction: 'asc' | 'desc' };
  reloadKey?: unknown;
  hideToolbar?: boolean;
  /** Seitenkopf unterdrücken, wenn die Liste in eine Seite mit eigenem Kopf eingebettet ist. */
  hideHeader?: boolean;
  /**
   * G21: Bei hideHeader „+“ neben dem Titel der umgebenden Seite statt rundem Knopf in der Werkzeugleiste – die Liste
   * meldet ihre Anlegen-Aktion (oder null ohne Schreibrecht) an die Seite. Muss eine stabile Funktion sein.
   */
  registerNew?: (fn: (() => void) | null) => void;
  /** Zusätzliche Ansichten im Umschalter (Kanban, Zeitleiste) – gleiche Seite, gleiche Filter. */
  views?: ListExtraView[];
  /** Links in der Werkzeugleiste, z. B. Schalter „Nur meine“. */
  /** links in der Werkzeugleiste (auf Höhe der Symbole), z. B. Ordnerpfad */
  toolbarStart?: ReactNode | ((ctx: { selected: string[]; reload: () => void }) => ReactNode);
  /** Original (z. B. Kontakte): Bestand als beschriftete Auswahl links über der Liste statt in der Symbolleiste */
  stockLabel?: string;
  /** Zusätzliche Werkzeuge rechts vor Import/Export (z. B. Dubletten prüfen). */
  toolbarEnd?: ReactNode | ((ctx: ListScopeContext) => ReactNode);
  /** Zeilen unter einem Eintrag (Varianten in der Artikelliste, Regel 167); `hit`: ein Filter trifft nur eine davon, der Eintrag klappt auf */
  subRows?: { noun: string; of: (r: T) => SubRow[]; hit?: (r: T, filters: Record<string, string>) => boolean };
  /** Einträge ohne Duplizieren/Archiv (z. B. Tresor); Standard: beides vorhanden */
  noDuplicate?: boolean;
  /** weitere Arten zu duplizieren, im Zeilenmenü direkt unter „Duplizieren“ (Belege, Regel 165) */
  duplicateAs?: (r: T) => { label: string; run: (id: string) => Promise<T> }[];
  noArchive?: boolean;
  /** Löschen ist endgültig (kein Papierkorb), Texte entsprechend */
  permanentDelete?: boolean;
  /** eigene Reaktion auf abgelehntes Löschen (z. B. zur Fundstelle führen); liefert die Fehler zurück, die wie üblich gemeldet werden */
  onRemoveFailed?: (errors: unknown[]) => unknown[];
}

/** Umfang wie beim Export (Regel 161): markierte, sonst gefilterte, sonst alle */
export interface ListScopeContext {
  exportScope: () => Promise<ExportScope | undefined>;
  exportWhat: string;
}

export interface ListExtraViewContext {
  /** Aktive Filter (Spaltenfilter der Liste + feste Filter der Seite). */
  filters: Record<string, string>;
  /** Liste wie in der Tabelle, eingegrenzt auf die Kachel, von der man kommt (Regel 132) */
  service: { list(q: ListQuery): Promise<ListResult<any>> };
  reloadKey: unknown;
  reload: () => void;
}

export interface ListExtraView {
  key: Extract<ListView, 'kanban' | 'timeline'>;
  label: string;
  icon: LucideIcon;
  render: (ctx: ListExtraViewContext) => ReactNode;
}

/**
 * Ansicht wechseln mit nur einem Knopf (15.12.2026): bei zwei Ansichten ein Umschalter, der das Symbol der
 * anderen Ansicht zeigt (Liste ↔ Kacheln); bei mehr Ansichten (Kanban, Zeitleiste) zeigt er die aktuelle und
 * öffnet eine Auswahl.
 */
function ViewSwitch({ views, current, onChange }: { views: { key: ListView; label: string; icon: LucideIcon }[]; current: ListView; onChange: (v: ListView) => void }) {
  const cur = views.find((v) => v.key === current) ?? views[0]!;
  if (views.length <= 2) {
    const next = views.find((v) => v.key !== cur.key) ?? cur;
    return <IconButton icon={next.icon} label={`${next.label}-Ansicht`} variant="outline" onPress={() => onChange(next.key)} data-testid={`tb-view-${next.key}`} />;
  }
  return (
    <ActionMenu
      label={`Ansicht: ${cur.label}`}
      trigger={<cur.icon size={18} aria-hidden />}
      triggerClassName="inline-flex size-10 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface)] text-[var(--foreground)] hover:bg-[var(--default)] cursor-pointer"
      testId="tb-view"
      actions={views.map((v) => ({ key: v.key, label: v.label, icon: v.icon, isDisabled: v.key === cur.key, onAction: () => onChange(v.key) }))}
    />
  );
}

/** Listenseite nach Referenz „Kontakte“: Kopf, Werkzeugleiste, Spaltenfilter, Auswahl, Zeilenmenü, Pagination. */
export function ResourceListPage<T extends RecordMeta>(p: ResourceListPageProps<T>) {
  const { prefs, updatePrefs, api } = useApp();
  const can = useCan();
  const { rowHref } = p;
  const onOpen = p.onOpen ?? (rowHref && ((r: T) => {
    const to = rowHref(r);
    if (to) navigate(to);
  }));
  const fmt = useFormat();
  const text = PAGE_TEXT[p.pageKey] ?? { title: p.pageKey, subtitle: '' };
  // Spaltenfilter aus der Adresse (#/articles?module=…&f.category=Hardware), z. B. von der KI geöffnet
  const route = useRoute();
  const urlFilters = useMemo(() => Object.fromEntries([...route.params].filter(([k]) => k.startsWith('f.')).map(([k, v]) => [k.slice(2), v])), [route.hash]);
  const urlKey = JSON.stringify(urlFilters);
  const [query, setQuery] = useState<TableQueryState>({ page: 1, pageSize: 25, filters: { ...(p.initialFilters ?? {}), ...urlFilters }, sort: p.defaultSort });
  // neue Suche beginnt auf Seite 1
  useEffect(() => setQuery((q) => (q.page === 1 ? q : { ...q, page: 1 })), [p.search]);
  useEffect(() => {
    if (Object.keys(urlFilters).length) setQuery((q) => ({ ...q, page: 1, filters: urlFilters }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urlKey]);
  const [selected, setSelected] = useState<string[]>([]);
  const [colsOpen, setColsOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [bulkDelete, setBulkDelete] = useState<string[] | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [confirm, setConfirm] = useState<T | null>(null);
  const [busy, setBusy] = useState(false);
  const narrow = useIsNarrow();
  const savedView = prefs.listView[p.listKey] ?? p.defaultView ?? 'list';
  const extra = narrow ? undefined : p.views?.find((v) => v.key === savedView);
  const view: 'list' | 'grid' = savedView === 'grid' ? 'grid' : 'list';
  const setView = (v: ListView) => void updatePrefs({ listView: { ...prefs.listView, [p.listKey]: v } });
  // Untereinträge: „alle auf/zu“ merkt sich der Browser, einzelne gelten bis zum nächsten Filter
  const allOpenKey = `cmx.list.open.${p.listKey}`;
  const [allOpen, setAllOpen] = useState(() => !!p.subRows && typeof localStorage !== 'undefined' && localStorage.getItem(allOpenKey) === '1');
  const [openRows, setOpenRows] = useState<Record<string, boolean>>({});
  const filterKey = JSON.stringify(query.filters);
  useEffect(() => setOpenRows({}), [filterKey]);
  const toggleAll = () => {
    setAllOpen(!allOpen);
    setOpenRows({});
    try {
      localStorage.setItem(allOpenKey, allOpen ? '0' : '1');
    } catch {
      /* privater Modus */
    }
  };
  const [extraTick, setExtraTick] = useState(0);
  const exportBackup = useBackupExport(); // Telefon: immer Karten (G07), Umschalter ausgeblendet

  // Altversion: „Alle Bedingungen (UND)“ / „Mindestens eine Bedingung (ODER)“ für die Spaltenfilter; feste Filter bleiben UND
  const [filterMode, setFilterMode] = useState<'and' | 'or'>('and');
  // Bestand (aktiv/archiviert/alle) als Spaltenfilter „Bestand“ in der Tabelle statt als eigene Auswahl über der Liste
  const bumpRef = useRef<() => void>(() => undefined);
  const STOCK_KEY = '__stock';
  const stockRaw = query.filters[STOCK_KEY];
  const stock: 'active' | 'archived' | 'all' = stockRaw === 'archived' || stockRaw === 'all' ? stockRaw : 'active';
  const { [STOCK_KEY]: _stockFilter, ...dataFilters } = query.filters;
  void _stockFilter;
  const activeFilterKeys = Object.entries(dataFilters)
    .filter(([k, v]) => v?.trim() && !(p.baseFilters && k in p.baseFilters))
    .map(([k]) => k);
  const listQuery = {
    page: query.page,
    pageSize: query.pageSize,
    sort: query.sort,
    filters: { ...resolveFilters(p.columns, dataFilters), ...(p.baseFilters ?? {}) },
    ...(p.search?.trim() ? { search: p.search.trim() } : {}),
    ...(stock === 'archived' ? { archivedOnly: true } : stock === 'all' ? { includeArchived: true } : {}),
    ...(filterMode === 'or' && activeFilterKeys.length > 1 ? { orFilters: activeFilterKeys } : {}),
  };
  const columns: ColumnDef<T>[] = useMemo(
    () =>
      p.noArchive || p.columns.some((c) => c.key === STOCK_KEY)
        ? p.columns
        : [
            ...p.columns,
            {
              key: STOCK_KEY,
              label: 'Bestand',
              width: 130,
              filter: 'select',
              filterEmptyLabel: 'Aktiv',
              filterOptions: [
                { value: 'archived', label: 'Archiviert' },
                { value: 'all', label: 'Alle' },
              ],
              sortable: false,
              ...(p.stockColumnHidden ? { defaultVisible: false } : {}),
              // Bestand direkt in der Liste umschalten (15.12.2026)
              render: (r: T) => {
                const archived = !!(r as { archived?: boolean }).archived;
                const display = <span className="text-[var(--muted)]">{archived ? 'Archiviert' : 'Aktiv'}</span>;
                const svcA = p.service as unknown as { setArchived?: (id: string, a: boolean) => Promise<unknown> };
                return (
                  <InlineChoice
                    display={display}
                    label={`Bestand von „${p.rowLabel(r)}“`}
                    current={archived ? 'archived' : 'active'}
                    options={[
                      { value: 'active', label: 'Aktiv' },
                      { value: 'archived', label: 'Archiviert' },
                    ]}
                    write={!!svcA.setArchived && can(`${p.perm}.write`)}
                    onPick={async (v) => {
                      await svcA.setArchived!(r.id, v === 'archived');
                      bumpRef.current();
                    }}
                    testId="stock-menu"
                  />
                );
              },
            },
          ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [p.columns, p.noArchive, p.stockColumnHidden],
  );
  const columnState: ColumnState[] = useMemo(() => mergeColumnState(columns, prefs.listColumns[p.listKey]), [columns, prefs.listColumns, p.listKey]);
  const svc = p.service as ResourceService<T, unknown>;
  // Kachel, von der man kommt: eigener, sichtbarer Filter zusätzlich zu den Spaltenfiltern (Regel 132)
  const [listReady, setListReady] = useState(false);
  const tile = useTileFilter<T>(p.listKey, svc, listReady, (recent) => {
    setFilterMode('and');
    setQuery((q) => ({ ...q, page: 1, filters: urlFilters, sort: recent ? { field: 'updatedAt', direction: 'desc' } : p.defaultSort }));
  });
  const { data, status, error, reload } = useResourceList<T>(tile.service, listQuery, [p.reloadKey, tile.key]);
  // Board und Zeitleiste zeigen dieselben Einträge wie die Liste, auch mit Bestand, ODER und Suche
  const { page: _p, pageSize: _ps, filters: _f, sort: _s, ...narrowing } = listQuery;
  void _p, _ps, _f, _s;
  const extraService = { list: (q: ListQuery) => tile.service.list({ ...narrowing, ...q }) };
  useEffect(() => setListReady(status !== 'loading'), [status]);
  bumpRef.current = reload;
  const write = can(`${p.perm}.write`);
  const del = can(`${p.perm}.delete`);
  const newRef = useRef(p.onNew);
  newRef.current = p.onNew;
  const { registerNew } = p;
  const canNew = write && !!p.onNew;
  useEffect(() => {
    if (!registerNew) return;
    registerNew(canNew ? () => newRef.current?.() : null);
    return () => registerNew(null);
  }, [registerNew, canNew]);

  const rowActions = (r: T): MenuAction[] => [
    ...(onOpen ? [{ key: 'open', label: write ? 'Bearbeiten' : 'Ansehen', icon: SquarePen, onAction: () => onOpen(r) }] : []),
    ...(p.extraRowActions?.(r) ?? []),
    ...(p.noDuplicate ? [] : [{ key: 'dup', label: 'Duplizieren', icon: Copy, isDisabled: !write, onAction: () => void duplicateAndOpen(r) }, ...(p.duplicateAs?.(r) ?? []).map((x) => ({ key: x.label, label: x.label, icon: Copy, isDisabled: !write, onAction: () => void duplicateAndOpen(r, x.run) }))]),
    ...(p.noArchive && !r.archived
      ? []
      : [{ key: 'archive', label: r.archived ? 'Aus Archiv holen' : 'Archivieren', icon: Archive, isDisabled: !write, onAction: () => void run(() => svc.setArchived(r.id, !r.archived), r.archived ? 'Aus Archiv geholt' : 'Archiviert') }]),
    { key: 'delete', label: p.permanentDelete ? 'Endgültig löschen' : 'In Papierkorb', icon: Trash2, danger: true, isDisabled: !del, onAction: () => setConfirm(r) },
  ];
  const gone = p.permanentDelete ? 'endgültig gelöscht' : 'in den Papierkorb verschoben';

  /** Markierte (auch über mehrere Seiten) einzeln in den Papierkorb; Teilfehler werden gemeldet, Erfolgreiche bleiben verschoben. */
  async function bulkRemove(ids: string[]) {
    setBusy(true);
    let failedIds: string[] = [];
    let errors: unknown[] = [];
    // hing ein Eintrag nur an einem anderen, der eben mit verschoben wurde, gelingt er im nächsten Anlauf
    for (let open = ids; ; open = failedIds) {
      failedIds = [];
      errors = [];
      for (const id of open) {
        try {
          await svc.remove(id);
        } catch (e) {
          failedIds.push(id);
          errors.push(e);
        }
      }
      if (!p.onRemoveFailed || !failedIds.length || failedIds.length === open.length) break;
    }
    setBusy(false);
    const ok = ids.length - failedIds.length;
    setSelected(failedIds); // nicht Verschobene bleiben markiert
    if (ok) notify.success(ok === 1 ? `1 Eintrag ${gone}` : `${ok} Einträge ${gone}`);
    const rest = p.onRemoveFailed && errors.length ? p.onRemoveFailed(errors) : errors;
    if (rest.length) notify.error(`${rest.length} nicht ${p.permanentDelete ? 'gelöscht' : 'verschoben'} (bleiben markiert)`, errorMessage(rest[0]));
    reload();
  }

  /**
   * G34: Umfang des Exports. Gefiltert heisst alles, was die Liste eingrenzt: Spalten, Bestand, UND/ODER, Suche, Schalter der
   * Seite und Kachel. Markierte → nur diese, innerhalb des Filters; sonst gefilterte; sonst alle (inkl. Archiv).
   */
  const columnFilter = Object.values(query.filters).some((v) => v?.trim());
  const hasFilter = tile.on || columnFilter;
  const narrowed = hasFilter || !!p.search?.trim() || Object.values(p.baseFilters ?? {}).some((v) => v?.trim());
  const exportScope = async (): Promise<ExportScope | undefined> => {
    if (!narrowed) return selected.length ? { ids: selected } : undefined;
    const { page: _page, pageSize: _size, ...shown } = listQuery;
    void _page, _size;
    if (!selected.length && !tile.on) return { query: shown };
    const ids = (await listAll<T>(tile.service, shown)).map((r) => r.id);
    if (!selected.length) return { ids };
    const inFilter = new Set(ids);
    const marked = selected.filter((id) => inFilter.has(id));
    if (!marked.length) throw new Error('Keiner der markierten Einträge passt zum Filter. Bitte den Filter oder die Markierung aufheben.');
    return { ids: marked };
  };
  const exportWhat = selected.length ? `${selected.length} markierte` : narrowed ? 'gefilterte' : 'alle';
  const exportDone = (n: number) => `Export erstellt: ${n} ${n === 1 ? 'Eintrag' : 'Einträge'} (${selected.length ? 'markierte' : narrowed ? 'gefilterte' : 'alle'})`;

  async function run(fn: () => Promise<unknown>, ok: string, onFailed?: (errors: unknown[]) => unknown[]) {
    setBusy(true);
    try {
      await fn();
      notify.success(ok);
      reload();
    } catch (e) {
      if (!onFailed || onFailed([e]).length) notify.error('Aktion fehlgeschlagen', errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  /** Regel 88: Nach dem Duplizieren direkt die Kopie im Editor öffnen (wie das Duplizieren-Symbol im Editor). */
  async function duplicateAndOpen(r: T, duplicate = (id: string) => svc.duplicate(id)) {
    setBusy(true);
    try {
      const copy = await duplicate(r.id);
      notify.success('Duplikat angelegt');
      reload();
      if (onOpen && copy?.id) onOpen(copy);
    } catch (e) {
      notify.error('Aktion fehlgeschlagen', errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  // Spalten nur bei offenem Schloss verschieben (15.12.2026)
  const layoutUnlocked = useDashboardConfig().editing;
  const overviewOn = p.overview !== false && !p.hideHeader && !p.headerIcon;
  const defaults = defaultOverviewTiles<T>({ service: svc as never, filters: p.baseFilters, reloadKey: `${String(p.reloadKey)}-${extraTick}`, label: p.rowLabel, onOpen, rowHref });
  const overview = useModuleOverview(p.listKey, overviewOn ? (typeof p.overview === 'function' ? p.overview(defaults) : defaults) : [], { compact: p.overviewCompact });

  const isOpen = (r: T) => openRows[r.id] ?? (allOpen || !!p.subRows?.hit?.(r, dataFilters));
  const subRows = p.subRows && { noun: p.subRows.noun, of: p.subRows.of, isOpen, onToggle: (r: T) => setOpenRows((o) => ({ ...o, [r.id]: !isOpen(r) })) };

  // Symbolleiste: bei Ordner-/Seitenspalte über beiden Spalten, damit Ordnerkachel und Liste auf gleicher Höhe beginnen (15.12.2026)
  const toolbarNode = (
        <Toolbar className="mb-4">
          {p.toolbarStart || tile.chip ? (
            <div className="mr-auto flex min-w-0 flex-wrap items-end gap-3">
              {typeof p.toolbarStart === 'function' ? p.toolbarStart({ selected, reload }) : p.toolbarStart}
              {tile.chip}
            </div>
          ) : null}
          {p.hideHeader && p.onNew && write && !registerNew ? <IconButton icon={Plus} label="Neu anlegen" variant="primary" onPress={p.onNew} data-testid="page-add" /> : null}
          {activeFilterKeys.length > 1 ? (
            <Button
              size="sm"
              variant="outline"
              onPress={() => setFilterMode((m) => (m === 'and' ? 'or' : 'and'))}
              aria-label={filterMode === 'and' ? 'Alle aktiven Filter müssen zutreffen. Klicken wechselt zu ODER.' : 'Ein aktiver Filter genügt. Klicken wechselt zu UND.'}
              data-testid="tb-filter-mode"
            >
              {filterMode === 'and' ? 'Alle Bedingungen (UND)' : 'Mindestens eine Bedingung (ODER)'}
            </Button>
          ) : null}
          {typeof p.toolbarEnd === 'function' ? p.toolbarEnd({ exportScope, exportWhat }) : p.toolbarEnd}
          {p.backup || p.importPanel ? (
            <IconButton
              icon={Upload}
              label={importOpen ? 'Import-Bereich ausblenden' : p.importPanel ? 'Ablagebereich einblenden' : 'Importieren (Datensicherung)'}
              variant="outline"
              isActive={importOpen}
              onPress={() => setImportOpen((o) => !o)}
              isDisabled={!p.importPanel && !can(`${p.perm}.import`)}
              data-testid="tb-import"
            />
          ) : null}
          {p.backup ? (
            <IconButton
              icon={Download}
              label={`Exportieren (ZIP): ${exportWhat}`}
              variant="outline"
              isDisabled={!can(`${p.perm}.export`) || busy}
              data-testid="tb-export"
              onPress={async () => {
                setBusy(true);
                try {
                  const r = await exportBackup(p.backup!, p.entity, svc as never, await exportScope());
                  if (r.missingFiles) notify.warning(`${exportDone(r.count)}, ${r.missingFiles === 1 ? '1 Datei fehlt' : `${r.missingFiles} Dateien fehlen`}`, 'Sie liegen im Papierkorb, oder Dir fehlt das Recht auf Dateien.');
                  else notify.success(exportDone(r.count), r.fileName);
                } catch (e) {
                  notify.error('Export fehlgeschlagen', errorMessage(e));
                } finally {
                  setBusy(false);
                }
              }}
            />
          ) : p.exportResource ? (
            <IconButton
              icon={Download}
              label={`Exportieren (CSV): ${exportWhat}`}
              variant="outline"
              isDisabled={!can(`${p.perm}.export`)}
              data-testid="tb-export"
              onPress={async () => {
                try {
                  const f = await api.portability.exportCsv(p.exportResource!, await exportScope());
                  downloadText(f.fileName, f.content);
                  notify.success(exportDone(f.count), f.fileName);
                } catch (e) {
                  notify.error('Export fehlgeschlagen', errorMessage(e));
                }
              }}
            />
          ) : null}
          <IconButton icon={History} label="Änderungsverlauf" variant="outline" onPress={() => setHistoryOpen(true)} data-testid="tb-history" />
          {p.subRows && !extra ? <IconButton icon={allOpen ? ChevronsDownUp : ChevronsUpDown} label={`Alle ${p.subRows.noun} ${allOpen ? 'zuklappen' : 'aufklappen'}`} variant="outline" onPress={toggleAll} data-testid="tb-subrows" /> : null}
          {narrow ? null : (
            <ViewSwitch
              current={extra?.key ?? view}
              onChange={setView}
              views={[{ key: 'list', label: 'Liste', icon: List }, { key: 'grid', label: 'Kacheln', icon: LayoutGrid }, ...(p.views ?? []).map((v) => ({ key: v.key, label: v.label, icon: v.icon }))]}
            />
          )}
          <IconButton icon={Columns3} label="Spalten konfigurieren" variant="outline" onPress={() => setColsOpen(true)} data-testid="tb-columns" />
        </Toolbar>
  );

  return (
    <div data-testid={`page-${p.pageKey}`}>
      {p.hideHeader ? null : <PageHeader title={text.title} subtitle={p.subtitle ?? text.subtitle} onAdd={p.onNew && write && !p.addActions?.length ? p.onNew : undefined} addActions={write ? p.addActions : undefined} addLabel={`${text.title}: neu anlegen`} badge={p.headerBadge} iconSlot={p.headerIcon ?? overview.menu} actions={<>{p.headerActions}<OverviewLockButton always /></>} />}
      {overview.view}
      {typeof p.above === 'function' ? p.above({ filters: listQuery.filters, service: tile.service as never, reloadKey: `${String(p.reloadKey)}-${extraTick}`, reload: () => setExtraTick((x) => x + 1), selected }) : p.above}
      {importOpen ? ((typeof p.importPanel === 'function' ? p.importPanel({ onDone: reload, onClose: () => setImportOpen(false) }) : p.importPanel) ?? (p.backup ? <BackupImportPanel resource={p.backup} perm={p.perm} csvResource={p.importResource} onDone={reload} onClose={() => setImportOpen(false)} /> : null)) : null}
      <div ref={tile.top} className="scroll-mt-4" />
      {p.asideStart && !p.hideToolbar ? toolbarNode : null}
      <div className={p.asideStart || p.asideEnd ? `grid gap-4 items-start ${p.asideStart ? (p.asideEnd ? 'lg:grid-cols-[220px_minmax(0,1fr)] 2xl:grid-cols-[220px_minmax(0,1fr)_380px]' : 'lg:grid-cols-[220px_minmax(0,1fr)]') : '2xl:grid-cols-[minmax(0,1fr)_380px]'}` : undefined} data-testid={p.asideStart || p.asideEnd ? 'list-layout' : undefined}>
      {p.asideStart ? <div className="min-w-0 lg:sticky lg:top-4">{typeof p.asideStart === 'function' ? p.asideStart({ selected, reload }) : p.asideStart}</div> : null}
      <div className="min-w-0">
      {p.hideToolbar || p.asideStart ? null : toolbarNode}
      {extra ? (
        <div data-testid={`view-${extra.key}`}>{extra.render({ filters: listQuery.filters, service: extraService as never, reloadKey: `${String(p.reloadKey)}-${extraTick}-${tile.key}-${JSON.stringify(listQuery)}`, reload: () => setExtraTick((x) => x + 1) })}</div>
      ) : (
      <DataTable<T>
        rowMuted={(r) => !!(r as unknown as { archived?: boolean }).archived}
        listKey={p.listKey}
        caption={text.title}
        columns={columns}
        columnState={columnState}
        onColumnStateChange={(s) => void updatePrefs({ listColumns: { ...prefs.listColumns, [p.listKey]: s } })}
        columnsMovable={layoutUnlocked}
        rows={data.items}
        total={data.total}
        rowKey={(r) => r.id}
        rowLabel={p.rowLabel}
        query={query}
        onQueryChange={setQuery}
        status={status}
        errorMessage={error}
        onRetry={reload}
        onOpen={onOpen}
        rowHref={p.rowHref}
        rowActions={rowActions}
        subRows={subRows}
        selected={selected}
        onSelectedChange={setSelected}
        onDeleteSelected={(ids) => setBulkDelete(ids)}
        deleteSelectedLabel={p.permanentDelete ? (n) => `${n} markierte endgültig löschen` : undefined}
        deleteDisabled={!del || busy}
        view={view}
        renderCard={p.renderCard}
        empty={
          hasFilter ? (
            <EmptyState title="Keine Treffer" description="Kein Eintrag passt zu den Filtern." action={<Button onPress={() => (setQuery({ ...query, filters: {}, page: 1 }), tile.on && clearTile())}>Filter zurücksetzen</Button>} />
          ) : (
            // Entscheid 14.12.2026: leere Liste ohne Symbol, Titel und Knopf – angelegt wird nur über „+“ beim Titel.
            // Nur wo man Einträge hineinziehen kann (z. B. Dateien), steht ein kurzer Hinweis (emptyDescription).
            p.emptyAction ? (
              <EmptyState title={p.emptyTitle ?? 'Noch keine Einträge'} description={p.emptyDescription} action={p.emptyAction} />
            ) : p.emptyDescription ? (
              <p className="py-8 text-center text-sm text-[var(--muted)]" data-testid="list-empty">
                {p.emptyDescription}
              </p>
            ) : (
              <div className="py-4" data-testid="list-empty">
                <span className="sr-only">{p.emptyTitle ?? 'Noch keine Einträge'}</span>
              </div>
            )
          )
        }
      />
      )}
      </div>
      {p.asideEnd ?? null}
      </div>
      <ColumnConfigDialog open={colsOpen} onClose={() => setColsOpen(false)} columns={columns} state={columnState} onSave={(s) => void updatePrefs({ listColumns: { ...prefs.listColumns, [p.listKey]: s } })} />
      <ConfirmDialog
        open={!!confirm}
        title={p.permanentDelete ? 'Endgültig löschen?' : 'In den Papierkorb verschieben?'}
        message={confirm ? (p.permanentDelete ? <>„{p.rowLabel(confirm)}“ wird endgültig gelöscht. Das kann nicht rückgängig gemacht werden.</> : <>„{p.rowLabel(confirm)}“ wird in den Papierkorb verschoben und kann dort wiederhergestellt werden.</>) : null}
        confirmLabel={p.permanentDelete ? 'Endgültig löschen' : 'In Papierkorb'}
        danger
        pending={busy}
        onClose={() => setConfirm(null)}
        onConfirm={() => {
          const r = confirm!;
          setConfirm(null);
          void run(() => svc.remove(r.id, r.version), p.permanentDelete ? 'Endgültig gelöscht' : 'In den Papierkorb verschoben', p.onRemoveFailed);
        }}
      />
      <HistoryDialog open={historyOpen} onClose={() => setHistoryOpen(false)} entity={p.entity} fmt={fmt.dateTime} />
      <ConfirmDialog
        open={!!bulkDelete}
        title={p.permanentDelete ? 'Markierte endgültig löschen?' : 'Markierte in den Papierkorb verschieben?'}
        message={bulkDelete ? <>{bulkDelete.length === 1 ? '1 Eintrag wird' : `${bulkDelete.length} Einträge werden`} {p.permanentDelete ? 'endgültig gelöscht. Das kann nicht rückgängig gemacht werden.' : 'in den Papierkorb verschoben und können dort wiederhergestellt werden.'}</> : null}
        confirmLabel={p.permanentDelete ? 'Endgültig löschen' : 'In Papierkorb'}
        danger
        pending={busy}
        onClose={() => setBulkDelete(null)}
        onConfirm={() => {
          const ids = bulkDelete!;
          setBulkDelete(null);
          void bulkRemove(ids);
        }}
      />
    </div>
  );
}

function HistoryDialog({ open, onClose, entity, fmt }: { open: boolean; onClose: () => void; entity: string; fmt: (v: string) => string }) {
  const { api } = useApp();
  const [items, setItems] = useState<AuditEntry[] | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    if (open) api.audit(entity).then(setItems, (e) => setErr(errorMessage(e)));
  }, [open, api, entity]);
  return (
    <Dialog open={open} onClose={() => (onClose(), setItems(null), setErr(''))} title="Änderungsverlauf" size="md" testId="history-dialog">
      {err ? <p role="alert" className="text-sm text-[var(--danger)]">{err}</p> : null}
      {items && items.length === 0 ? <p className="text-sm text-[var(--muted)]">Noch keine Änderungen in dieser Sitzung protokolliert.</p> : null}
      <ul className="space-y-2">
        {(items ?? []).map((a) => (
          <li key={a.id} className="text-sm border-b border-[var(--separator)] pb-2">
            <div className="font-medium">{a.summary}</div>
            <div className="text-xs text-[var(--muted)]">
              {fmt(a.at)} · {a.actorName}
            </div>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}


