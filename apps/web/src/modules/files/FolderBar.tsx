import type { FileArea, Folder } from '@cmx/contracts';
import { ActionMenu, ArrowLeft, Button, Check, ChevronDown, ChevronRight, ConfirmDialog, Dialog, FolderInput, FolderOpen, FolderPlus, Folder as FolderIcon, HardDrive, IconButton, notify, Pencil, SelectField, Trash2, X } from '@cmx/core';
import { useEffect, useState, type DragEvent } from 'react';
import { useApp, useCan } from '../../app/context';
import { errorMessage } from '../../app/hooks';

/** Pfad vom obersten Ordner bis zum aktuellen. */
export function folderPath(folders: Folder[], id: string | null): Folder[] {
  const out: Folder[] = [];
  for (let cur = folders.find((f) => f.id === id); cur && out.length < 50; cur = folders.find((f) => f.id === cur!.parentId)) out.unshift(cur);
  return out;
}
const pathLabel = (folders: Folder[], id: string | null, root = 'Alle Dateien') =>
  id
    ? folderPath(folders, id)
        .map((x) => x.name)
        .join(' / ')
    : root;

/** Ordner und alle Unterordner (für „nicht in sich selbst verschieben“). */
function subtree(folders: Folder[], id: string): Set<string> {
  const out = new Set([id]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const f of folders) if (f.parentId && out.has(f.parentId) && !out.has(f.id)) (out.add(f.id), (grew = true));
  }
  return out;
}

export function useFolders(area: FileArea, tick: unknown) {
  const { api } = useApp();
  const [folders, setFolders] = useState<Folder[]>([]);
  useEffect(() => {
    api.folders.list(area).then(setFolders, () => setFolders([]));
  }, [api, area, tick]);
  return folders;
}

/** G22: Ziehen innerhalb von CMX (Dateien aus der Liste, Ordner im Baum) – unabhängig vom Hochladen per „Files“. */
export const DRAG_FILES = 'application/x-cmx-files';
const DRAG_FOLDER = 'application/x-cmx-folder';
const isInternalDrag = (e: DragEvent) => {
  const t = Array.from(e.dataTransfer.types);
  return t.includes(DRAG_FILES) || t.includes(DRAG_FOLDER);
};

/**
 * G22: Ordnerbaum je Ablage. Ordner anlegen, umbenennen, löschen (nur leer) und verschieben – per Ziehen auf einen
 * anderen Ordner oder über das Menü „Verschieben nach …“ (Tastatur). Dateien aus der Liste lassen sich auf einen
 * Ordner ziehen.
 */
/** Ablage eines Ordnerbaums: Dateien (Standard) oder Tresor (15.12.2026) – gleicher Baum, gleiche Bedienung */
export interface FolderOps {
  save(f: { id?: string; name: string; parentId: string | null }): Promise<{ name: string }>;
  remove(id: string): Promise<void>;
  moveItems(ids: string[], folderId: string | null): Promise<number>;
  write: boolean;
  canDelete: boolean;
  rootLabel: string;
  /** Einzahl, Mehrzahl der Einträge („Datei“, „Dateien“) */
  items: [string, string];
  /** Löschen auch mit Inhalt (Einträge wandern nach oben) */
  deleteHint?: string;
}

export function FolderTree({ area, current, onOpen, folders, onChanged, onFilesMoved, ops: given, embedded }: { area: FileArea; current: string | null; onOpen: (id: string | null) => void; folders: Folder[]; onChanged: () => void; onFilesMoved: () => void; ops?: FolderOps; embedded?: boolean }) {
  const { api } = useApp();
  const can = useCan();
  const ops: FolderOps = given ?? {
    save: (f) => api.folders.save({ ...f, area }),
    remove: (id) => api.folders.remove(id),
    moveItems: (ids, folderId) => api.files.move(ids, folderId),
    write: can('files.write'),
    canDelete: can('files.delete'),
    rootLabel: 'Alle Dateien',
    items: ['Datei', 'Dateien'],
  };
  const write = ops.write;
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [edit, setEdit] = useState<{ id?: string; parentId: string | null; name: string } | null>(null);
  const [moving, setMoving] = useState<{ folder: Folder; target: string } | null>(null);
  const [confirm, setConfirm] = useState<Folder | null>(null);
  const [over, setOver] = useState<string | null>(null);
  // Vorfahren des geöffneten Ordners aufklappen
  useEffect(() => {
    const up = folderPath(folders, current).slice(0, -1);
    if (up.length) setExpanded((o) => new Set([...o, ...up.map((f) => f.id)]));
  }, [current, folders]);
  const toggle = (id: string) => setExpanded((o) => (o.has(id) ? new Set([...o].filter((x) => x !== id)) : new Set([...o, id])));

  const save = async () => {
    if (!edit?.name.trim()) return;
    try {
      const f = await ops.save({ id: edit.id, name: edit.name.trim(), parentId: edit.id ? (folders.find((x) => x.id === edit.id)?.parentId ?? null) : edit.parentId });
      if (!edit.id && edit.parentId) setExpanded((o) => new Set([...o, edit.parentId!]));
      setEdit(null);
      onChanged();
      notify.success(edit.id ? 'Ordner umbenannt' : `Ordner „${f.name}“ angelegt`);
    } catch (e) {
      notify.error('Ordner nicht gespeichert', errorMessage(e));
    }
  };
  const moveFolder = async (f: Folder, parentId: string | null) => {
    if (parentId === f.parentId) return;
    if (parentId && subtree(folders, f.id).has(parentId)) return notify.error('Ordner nicht verschoben', 'Ein Ordner kann nicht in sich selbst oder einen seiner Unterordner verschoben werden.');
    try {
      await ops.save({ id: f.id, name: f.name, parentId });
      if (parentId) setExpanded((o) => new Set([...o, parentId]));
      onChanged();
      notify.success(`Ordner „${f.name}“ verschoben`, `nach „${pathLabel(folders, parentId, ops.rootLabel)}“`);
    } catch (e) {
      notify.error('Ordner nicht verschoben', errorMessage(e));
    }
  };
  const moveFiles = async (ids: string[], folderId: string | null) => {
    try {
      const n = await ops.moveItems(ids, folderId);
      notify.success(`${n === 1 ? `1 ${ops.items[0]}` : `${n} ${ops.items[1]}`} nach „${pathLabel(folders, folderId, ops.rootLabel)}“ verschoben`);
      onFilesMoved();
    } catch (e) {
      notify.error('Verschieben fehlgeschlagen', errorMessage(e));
    }
  };
  const dropTarget = (target: string | null) => {
    const key = target ?? 'root';
    return {
      onDragOver: (e: DragEvent) => {
        if (!write || !isInternalDrag(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        if (over !== key) setOver(key);
      },
      onDragLeave: () => setOver((o) => (o === key ? null : o)),
      onDrop: (e: DragEvent) => {
        if (!write || !isInternalDrag(e)) return;
        e.preventDefault();
        e.stopPropagation();
        setOver(null);
        const files = e.dataTransfer.getData(DRAG_FILES);
        const folderId = e.dataTransfer.getData(DRAG_FOLDER);
        if (files) {
          const ids = JSON.parse(files) as unknown;
          if (Array.isArray(ids) && ids.length) void moveFiles(ids.map(String), target);
        } else {
          const f = folders.find((x) => x.id === folderId);
          if (f) void moveFolder(f, target);
        }
      },
      'data-drop-over': over === key || undefined,
    };
  };

  const nameForm = (
    <form
      className="flex items-center gap-1 min-w-0 flex-1"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <input
        className="cmx-field h-8 min-h-8 flex-1 min-w-0 text-sm"
        value={edit?.name ?? ''}
        onChange={(e) => edit && setEdit({ ...edit, name: e.target.value })}
        onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), setEdit(null))}
        aria-label="Ordnername"
        placeholder="Ordnername"
        autoFocus
        maxLength={120}
        data-testid="folder-name"
      />
      <IconButton icon={Check} size="sm" variant="primary" label={edit?.id ? 'Umbenennen' : 'Anlegen'} isDisabled={!edit?.name.trim()} onPress={() => void save()} data-testid="folder-save" tooltip={false} />
      <IconButton icon={X} size="sm" label="Abbrechen" onPress={() => setEdit(null)} tooltip={false} />
    </form>
  );
  const row = (active: boolean, dropOver: boolean) =>
    `group flex items-center gap-1 rounded-lg pr-1 min-h-9 text-sm transition-colors ${dropOver ? 'bg-[var(--accent-soft,var(--default))] ring-2 ring-[var(--accent)]' : active ? 'bg-[var(--cmx-icon-tile)] text-[var(--accent)] font-semibold' : 'hover:bg-[var(--default)]'}`;

  const level = (parentId: string | null, depth: number) => {
    const kids = folders.filter((f) => f.parentId === parentId).sort((a, b) => a.name.localeCompare(b.name, 'de-CH'));
    const adding = edit && !edit.id && edit.parentId === parentId;
    if (!kids.length && !adding) return null;
    return (
      <ul role={depth ? 'group' : undefined} className="space-y-0.5">
        {kids.map((f) => {
          const hasKids = folders.some((x) => x.parentId === f.id) || (edit && !edit.id && edit.parentId === f.id);
          const open = expanded.has(f.id) || !!(edit && !edit.id && edit.parentId === f.id);
          const d = dropTarget(f.id);
          return (
            <li key={f.id} role="treeitem" aria-expanded={hasKids ? open : undefined} aria-selected={current === f.id} data-testid="folder-node" data-folder={f.name}>
              <div
                className={row(current === f.id, !!d['data-drop-over'])}
                style={{ paddingLeft: depth * 14 }}
                draggable={write && edit?.id !== f.id}
                onDragStart={(e) => {
                  e.dataTransfer.setData(DRAG_FOLDER, f.id);
                  e.dataTransfer.effectAllowed = 'move';
                }}
                onDragOver={d.onDragOver}
                onDragLeave={d.onDragLeave}
                onDrop={d.onDrop}
              >
                {hasKids ? (
                  <button type="button" className="size-6 grid place-items-center rounded text-[var(--muted)] hover:text-[var(--foreground)] shrink-0" aria-label={open ? `${f.name} zuklappen` : `${f.name} aufklappen`} onClick={() => toggle(f.id)} data-testid="folder-toggle">
                    {open ? <ChevronDown size={14} aria-hidden /> : <ChevronRight size={14} aria-hidden />}
                  </button>
                ) : (
                  <span className="size-6 shrink-0" aria-hidden />
                )}
                {edit?.id === f.id ? (
                  nameForm
                ) : (
                  <button type="button" onClick={() => onOpen(f.id)} aria-current={current === f.id ? 'true' : undefined} className="flex flex-1 items-center gap-2 min-w-0 text-left py-1.5" data-testid="folder-item">
                    {current === f.id ? <FolderOpen size={16} className="shrink-0" aria-hidden /> : <FolderIcon size={16} className="shrink-0 text-[var(--accent)]" aria-hidden />}
                    <span className="truncate">{f.name}</span>
                  </button>
                )}
                {(write || ops.canDelete) && edit?.id !== f.id ? (
                  <ActionMenu
                    label={`Ordner ${f.name}`}
                    triggerClassName="inline-flex size-7 items-center justify-center rounded-md text-[var(--muted)] hover:bg-[var(--default)] opacity-60 group-hover:opacity-100 focus-visible:opacity-100"
                    actions={[
                      { key: 'new', label: 'Neuer Unterordner', icon: FolderPlus, isDisabled: !write, onAction: () => setEdit({ parentId: f.id, name: '' }) },
                      { key: 'rename', label: 'Umbenennen', icon: Pencil, isDisabled: !write, onAction: () => setEdit({ id: f.id, parentId: f.parentId, name: f.name }) },
                      { key: 'move', label: 'Verschieben nach …', icon: FolderInput, isDisabled: !write, onAction: () => setMoving({ folder: f, target: f.parentId ?? 'root' }) },
                      { key: 'delete', label: ops.deleteHint ? 'Löschen' : 'Löschen (nur leer)', icon: Trash2, danger: true, isDisabled: !ops.canDelete, onAction: () => setConfirm(f) },
                    ]}
                    testId="folder-menu"
                  />
                ) : null}
              </div>
              {open ? level(f.id, depth + 1) : null}
            </li>
          );
        })}
        {adding ? (
          <li className="flex items-center gap-1" style={{ paddingLeft: depth * 14 + 24 }}>
            {nameForm}
          </li>
        ) : null}
      </ul>
    );
  };

  const root = dropTarget(null);
  const moveOptions = moving
    ? [
        { value: 'root', label: 'Oberste Ebene' },
        ...folders
          .filter((f) => !subtree(folders, moving.folder.id).has(f.id))
          .map((f) => ({ value: f.id, label: pathLabel(folders, f.id, ops.rootLabel) }))
          .sort((a, b) => a.label.localeCompare(b.label, 'de-CH')),
      ]
    : [];
  return (
    <nav className={embedded ? '' : 'cmx-card p-2'} aria-label="Ordner" data-testid="folder-tree">
      <div className="flex items-center gap-1 px-1 pb-1">
        <span className="text-xs font-semibold uppercase tracking-wide text-[var(--muted)] flex-1">Ordner</span>
        {write ? <IconButton icon={FolderPlus} size="sm" label={current ? 'Neuer Ordner hier' : 'Neuer Ordner'} onPress={() => setEdit({ parentId: current, name: '' })} data-testid="folder-new" /> : null}
      </div>
      {embedded ? null : (
      <div className={row(current === null, !!root['data-drop-over'])} onDragOver={root.onDragOver} onDragLeave={root.onDragLeave} onDrop={root.onDrop}>
        <button type="button" onClick={() => onOpen(null)} aria-current={current === null ? 'true' : undefined} className="flex flex-1 items-center gap-2 min-w-0 text-left py-1.5 pl-1.5" data-testid="folder-root">
          <HardDrive size={16} className="shrink-0" aria-hidden />
          <span className="truncate">{ops.rootLabel}</span>
        </button>
      </div>
      )}
      <div role="tree" aria-label="Ordnerbaum">
        {level(null, 0)}
      </div>
      {!folders.length && !edit ? <p className="px-2 py-1 text-xs text-[var(--muted)]">Noch keine Ordner.</p> : null}
      {write && folders.length ? <p className="px-2 pt-2 text-xs text-[var(--muted)]">{ops.items[1]} und Ordner lassen sich auf einen Ordner ziehen.</p> : null}
      <Dialog
        open={!!moving}
        onClose={() => setMoving(null)}
        title={`Ordner „${moving?.folder.name ?? ''}“ verschieben`}
        size="sm"
        testId="folder-move-dialog"
        footer={
          <>
            <Button onPress={() => setMoving(null)}>Abbrechen</Button>
            <Button
              variant="primary"
              onPress={() => {
                const m = moving!;
                setMoving(null);
                void moveFolder(m.folder, m.target === 'root' ? null : m.target);
              }}
              data-testid="folder-move-run"
            >
              Verschieben
            </Button>
          </>
        }
      >
        <SelectField searchable label="Ziel" required value={moving?.target ?? 'root'} onChange={(v) => moving && v && setMoving({ ...moving, target: v })} options={moveOptions} data-testid="folder-move-parent" />
      </Dialog>
      <ConfirmDialog
        open={!!confirm}
        title="Ordner löschen?"
        message={`Ordner „${confirm?.name ?? ''}“ löschen? ${ops.deleteHint ?? 'Das geht nur, wenn er leer ist.'}`}
        confirmLabel="Löschen"
        onClose={() => setConfirm(null)}
        onConfirm={async () => {
          const f = confirm!;
          setConfirm(null);
          try {
            await ops.remove(f.id);
            if (current === f.id) onOpen(f.parentId);
            onChanged();
            notify.success('Ordner gelöscht');
          } catch (e) {
            notify.error('Ordner nicht gelöscht', errorMessage(e));
          }
        }}
      />
    </nav>
  );
}

/** Pfad „Alle Dateien › …“ über der Liste; markierte Dateien per Auswahl verschieben (Tastatur-Alternative zum Ziehen). */
export function FolderPath({ current, onOpen, folders, selected, onMoved }: { current: string | null; onOpen: (id: string | null) => void; folders: Folder[]; selected: string[]; onMoved: () => void }) {
  const { api } = useApp();
  const can = useCan();
  const path = folderPath(folders, current);
  const here = path[path.length - 1] ?? null;
  const move = async (folderId: string | null) => {
    try {
      const n = await api.files.move(selected, folderId);
      notify.success(`${n === 1 ? '1 Datei' : `${n} Dateien`} nach „${pathLabel(folders, folderId)}“ verschoben`);
      onMoved();
    } catch (e) {
      notify.error('Verschieben fehlgeschlagen', errorMessage(e));
    }
  };
  const targets = folders.map((f) => ({ id: f.id, label: pathLabel(folders, f.id) })).sort((a, b) => a.label.localeCompare(b.label, 'de-CH'));
  return (
    <div className="flex flex-wrap items-center gap-2 min-h-10" data-testid="folder-bar">
      {current ? <IconButton icon={ArrowLeft} size="sm" variant="ghost" label="Übergeordneter Ordner" onPress={() => onOpen(here?.parentId ?? null)} tooltip={false} data-testid="folder-up" /> : null}
      <nav aria-label="Ordnerpfad" className="flex flex-wrap items-center gap-1 font-semibold min-w-0">
        <button type="button" className={current ? 'text-[var(--accent)] hover:underline' : ''} onClick={() => onOpen(null)} data-testid="folder-path-root">
          Alle Dateien
        </button>
        {path.map((f) => (
          <span key={f.id} className="inline-flex items-center gap-1 min-w-0">
            <ChevronRight size={16} className="text-[var(--muted)] shrink-0" aria-hidden />
            <button type="button" className={`truncate ${f.id === current ? '' : 'text-[var(--accent)] hover:underline'}`} onClick={() => onOpen(f.id)}>
              {f.name}
            </button>
          </span>
        ))}
      </nav>
      {selected.length && can('files.write') ? (
        <span className="ml-auto inline-flex items-center gap-2 text-sm" data-testid="folder-move">
          <span className="text-[var(--muted)]">{selected.length} markiert – verschieben nach</span>
          <select
            className="cmx-field h-9 min-h-9"
            aria-label="Zielordner"
            value=""
            onChange={(e) => {
              const v = e.target.value;
              if (v) void move(v === 'root' ? null : v);
            }}
            data-testid="folder-move-target"
          >
            <option value="">Ordner wählen …</option>
            <option value="root">Oberste Ebene</option>
            {targets.map((f) => (
              <option key={f.id} value={f.id}>
                {f.label}
              </option>
            ))}
          </select>
        </span>
      ) : null}
    </div>
  );
}
