import type { AuditEntry, ModuleKey, RecordMeta, ResourceService } from '@cmx/contracts';
import {
  Archive,
  Button,
  ColumnConfigDialog,
  Columns3,
  ConfirmDialog,
  Copy,
  DataTable,
  Dialog,
  Download,
  EmptyState,
  FileDrop,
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
  useIsNarrow,
} from '@cmx/core';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useApp, useCan } from '../../app/context';
import { downloadText, errorMessage, useResourceList } from '../../app/hooks';
import { PAGE_TEXT } from '../../app/nav';

export interface ResourceListPageProps<T extends RecordMeta> {
  listKey: string;
  pageKey: string;
  perm: ModuleKey;
  /** Sammlung für CSV-Export (Datenportabilität R17). */
  exportResource?: string;
  importResource?: string;
  service: ResourceService<T, never> | ResourceService<T, unknown>;
  columns: ColumnDef<T>[];
  rowLabel: (r: T) => string;
  onOpen?: (r: T) => void;
  onNew?: () => void;
  /** Feste Filter (z. B. Dateibereich), nicht sichtbar. */
  baseFilters?: Record<string, string>;
  /** Inhalte zwischen Kopf und Tabelle (z. B. Reiter, Kennzahlen). */
  above?: ReactNode;
  renderCard?: (r: T) => ReactNode;
  extraRowActions?: (r: T) => MenuAction[];
  emptyTitle?: string;
  emptyDescription?: ReactNode;
  entity: string;
  headerBadge?: ReactNode;
  /** Ersetzt die Standard-Leerdarstellung, z. B. Ablagefläche für Uploads. */
  emptyAction?: ReactNode;
  defaultSort?: { field: string; direction: 'asc' | 'desc' };
  reloadKey?: unknown;
  hideToolbar?: boolean;
  /** Seitenkopf unterdrücken, wenn die Liste in eine Seite mit eigenem Kopf eingebettet ist. */
  hideHeader?: boolean;
}

/** Listenseite nach Referenz „Kontakte“: Kopf, Werkzeugleiste, Spaltenfilter, Auswahl, Zeilenmenü, Pagination. */
export function ResourceListPage<T extends RecordMeta>(p: ResourceListPageProps<T>) {
  const { prefs, updatePrefs, api } = useApp();
  const can = useCan();
  const fmt = useFormat();
  const text = PAGE_TEXT[p.pageKey] ?? { title: p.pageKey, subtitle: '' };
  const [query, setQuery] = useState<TableQueryState>({ page: 1, pageSize: 25, filters: {}, sort: p.defaultSort });
  const [selected, setSelected] = useState<string[]>([]);
  const [colsOpen, setColsOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [confirm, setConfirm] = useState<T | null>(null);
  const [busy, setBusy] = useState(false);
  const view = prefs.listView[p.listKey] ?? 'list';
  const narrow = useIsNarrow(); // Telefon: immer Karten (G07), Umschalter ausgeblendet
  const columnState: ColumnState[] = useMemo(() => mergeColumnState(p.columns, prefs.listColumns[p.listKey]), [p.columns, prefs.listColumns, p.listKey]);

  const listQuery = { page: query.page, pageSize: query.pageSize, sort: query.sort, filters: { ...query.filters, ...(p.baseFilters ?? {}) } };
  const svc = p.service as ResourceService<T, unknown>;
  const { data, status, error, reload } = useResourceList<T>(svc, listQuery, [p.reloadKey]);
  const write = can(`${p.perm}.write`);
  const del = can(`${p.perm}.delete`);

  const rowActions = (r: T): MenuAction[] => [
    ...(p.onOpen ? [{ key: 'open', label: write ? 'Bearbeiten' : 'Ansehen', icon: SquarePen, onAction: () => p.onOpen!(r) }] : []),
    ...(p.extraRowActions?.(r) ?? []),
    { key: 'dup', label: 'Duplizieren', icon: Copy, isDisabled: !write, onAction: () => void run(() => svc.duplicate(r.id), 'Duplikat angelegt') },
    { key: 'archive', label: r.archived ? 'Aus Archiv holen' : 'Archivieren', icon: Archive, isDisabled: !write, onAction: () => void run(() => svc.setArchived(r.id, !r.archived), r.archived ? 'Aus Archiv geholt' : 'Archiviert') },
    { key: 'delete', label: 'In Papierkorb', icon: Trash2, danger: true, isDisabled: !del, onAction: () => setConfirm(r) },
  ];

  async function run(fn: () => Promise<unknown>, ok: string) {
    setBusy(true);
    try {
      await fn();
      notify.success(ok);
      reload();
    } catch (e) {
      notify.error('Aktion fehlgeschlagen', errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div data-testid={`page-${p.pageKey}`}>
      {p.hideHeader ? null : <PageHeader title={text.title} subtitle={text.subtitle} onAdd={p.onNew && write ? p.onNew : undefined} addLabel={`${text.title}: neu anlegen`} badge={p.headerBadge} />}
      {p.above}
      {p.hideToolbar ? null : (
        <Toolbar className="mb-4">
          {p.hideHeader && p.onNew && write ? <IconButton icon={Plus} label="Neu anlegen" variant="primary" onPress={p.onNew} data-testid="page-add" /> : null}
          {p.importResource ? <IconButton icon={Upload} label="Importieren (CSV)" variant="outline" onPress={() => setImportOpen(true)} isDisabled={!can(`${p.perm}.import`)} data-testid="tb-import" /> : null}
          {p.exportResource ? (
            <IconButton
              icon={Download}
              label="Exportieren (CSV)"
              variant="outline"
              isDisabled={!can(`${p.perm}.export`)}
              data-testid="tb-export"
              onPress={async () => {
                try {
                  const f = await api.portability.exportCsv(p.exportResource!);
                  downloadText(f.fileName, f.content);
                  notify.success('Export erstellt', f.fileName);
                } catch (e) {
                  notify.error('Export fehlgeschlagen', errorMessage(e));
                }
              }}
            />
          ) : null}
          <IconButton icon={History} label="Änderungsverlauf" variant="outline" onPress={() => setHistoryOpen(true)} data-testid="tb-history" />
          <IconButton icon={SquarePen} label={selected.length ? `Mehrfachbearbeitung (${selected.length})` : 'Mehrfachbearbeitung (zuerst Einträge auswählen)'} variant="outline" isDisabled={!selected.length || !write} onPress={() => setBulkOpen(true)} data-testid="tb-bulk" />
          {narrow ? null : (
            <div className="inline-flex rounded-xl border border-[var(--border)] bg-[var(--surface)] p-0.5" role="group" aria-label="Ansicht">
              <IconButton icon={List} label="Listenansicht" isActive={view === 'list'} onPress={() => void updatePrefs({ listView: { ...prefs.listView, [p.listKey]: 'list' } })} size="sm" data-testid="tb-view-list" />
              <IconButton icon={LayoutGrid} label="Kachelansicht" isActive={view === 'grid'} onPress={() => void updatePrefs({ listView: { ...prefs.listView, [p.listKey]: 'grid' } })} size="sm" data-testid="tb-view-grid" />
            </div>
          )}
          <IconButton icon={Columns3} label="Spalten konfigurieren" variant="outline" onPress={() => setColsOpen(true)} data-testid="tb-columns" />
        </Toolbar>
      )}
      <DataTable<T>
        listKey={p.listKey}
        caption={text.title}
        columns={p.columns}
        columnState={columnState}
        rows={data.items}
        total={data.total}
        rowKey={(r) => r.id}
        rowLabel={p.rowLabel}
        query={query}
        onQueryChange={setQuery}
        status={status}
        errorMessage={error}
        onRetry={reload}
        onOpen={p.onOpen}
        rowActions={rowActions}
        selected={selected}
        onSelectedChange={setSelected}
        view={view}
        renderCard={p.renderCard}
        empty={
          Object.values(query.filters).some((v) => v?.trim()) ? (
            <EmptyState title="Keine Treffer" description="Kein Eintrag passt zu den Filtern." action={<Button onPress={() => setQuery({ ...query, filters: {}, page: 1 })}>Filter zurücksetzen</Button>} />
          ) : (
            <EmptyState title={p.emptyTitle ?? 'Noch keine Einträge'} description={p.emptyDescription} action={p.emptyAction ?? (p.onNew && write ? <Button variant="primary" onPress={p.onNew}>Ersten Eintrag anlegen</Button> : undefined)} />
          )
        }
      />
      <ColumnConfigDialog open={colsOpen} onClose={() => setColsOpen(false)} columns={p.columns} state={columnState} onSave={(s) => void updatePrefs({ listColumns: { ...prefs.listColumns, [p.listKey]: s } })} />
      <ConfirmDialog
        open={!!confirm}
        title="In den Papierkorb verschieben?"
        message={confirm ? <>„{p.rowLabel(confirm)}“ wird in den Papierkorb verschoben und kann dort wiederhergestellt werden.</> : null}
        confirmLabel="In Papierkorb"
        danger
        pending={busy}
        onClose={() => setConfirm(null)}
        onConfirm={() => {
          const r = confirm!;
          setConfirm(null);
          void run(() => svc.remove(r.id, r.version), 'In den Papierkorb verschoben');
        }}
      />
      <HistoryDialog open={historyOpen} onClose={() => setHistoryOpen(false)} entity={p.entity} fmt={fmt.dateTime} />
      <BulkDialog
        open={bulkOpen}
        count={selected.length}
        canDelete={del}
        onClose={() => setBulkOpen(false)}
        onArchive={() => void run(async () => {
          for (const id of selected) await svc.setArchived(id, true);
          setSelected([]);
        }, `${selected.length} Einträge archiviert`).then(() => setBulkOpen(false))}
        onDelete={() => void run(async () => {
          for (const id of selected) await svc.remove(id);
          setSelected([]);
        }, `${selected.length} Einträge in den Papierkorb verschoben`).then(() => setBulkOpen(false))}
      />
      {p.importResource ? <ImportDialog open={importOpen} onClose={() => setImportOpen(false)} resource={p.importResource} onDone={reload} /> : null}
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

function BulkDialog({ open, count, canDelete, onClose, onArchive, onDelete }: { open: boolean; count: number; canDelete: boolean; onClose: () => void; onArchive: () => void; onDelete: () => void }) {
  return (
    <Dialog open={open} onClose={onClose} title="Mehrfachbearbeitung" size="sm" testId="bulk-dialog" footer={<Button onPress={onClose}>Schliessen</Button>}>
      <p className="text-sm mb-4">{count} Einträge ausgewählt.</p>
      <div className="flex flex-col gap-2">
        <Button icon={Archive} onPress={onArchive}>
          Alle archivieren
        </Button>
        <Button icon={Trash2} variant="danger-soft" onPress={onDelete} isDisabled={!canDelete} data-testid="bulk-delete">
          Alle in den Papierkorb
        </Button>
      </div>
    </Dialog>
  );
}

function ImportDialog({ open, onClose, resource, onDone }: { open: boolean; onClose: () => void; resource: string; onDone: () => void }) {
  const { api } = useApp();
  const [result, setResult] = useState<{ created: number; skipped: number; errors: string[] } | null>(null);
  const [err, setErr] = useState('');
  return (
    <Dialog open={open} onClose={() => (onClose(), setResult(null), setErr(''))} title="CSV importieren" size="md" testId="import-dialog">
      <p className="text-sm text-[var(--muted)] mb-3">Spalten: Vorname; Nachname; Firma; E-Mail; Telefon (Trennzeichen ; oder ,). Bestehende Daten werden nicht überschrieben.</p>
      <FileDrop
        accept=".csv,text/csv"
        multiple={false}
        hint="CSV-Datei hier ablegen – der Import startet sofort"
        onFiles={async ([f]) => {
          setErr('');
          try {
            const r = await api.portability.importCsv(resource, await f!.text());
            setResult(r);
            onDone();
          } catch (e) {
            setErr(errorMessage(e));
          }
        }}
      />
      {err ? <p role="alert" className="mt-3 text-sm text-[var(--danger)]">{err}</p> : null}
      {result ? (
        <div className="mt-3 text-sm" data-testid="import-result">
          <p>
            {result.created} angelegt, {result.skipped} übersprungen.
          </p>
          {result.errors.map((e) => (
            <p key={e} className="text-[var(--danger)]">
              {e}
            </p>
          ))}
        </div>
      ) : null}
    </Dialog>
  );
}

