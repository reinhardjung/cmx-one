import type { FileArea, Folder } from '@cmx/contracts';
import { ActionMenu, ArrowLeft, Check, ChevronRight, ConfirmDialog, FolderOpen, FolderPlus, Folder as FolderIcon, IconButton, notify, Pencil, Trash2, X } from '@cmx/core';
import { useEffect, useState } from 'react';
import { useApp, useCan } from '../../app/context';
import { errorMessage } from '../../app/hooks';

/** Pfad vom obersten Ordner bis zum aktuellen. */
export function folderPath(folders: Folder[], id: string | null): Folder[] {
  const out: Folder[] = [];
  for (let cur = folders.find((f) => f.id === id); cur && out.length < 50; cur = folders.find((f) => f.id === cur!.parentId)) out.unshift(cur);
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

/**
 * Altversion CMX Files: Ordner je Bereich. Pfad „Alle Dateien › …“ mit Zurück, Unterordner als Kacheln (Menü: öffnen,
 * umbenennen, löschen – nur leer), „Neuer Ordner“ als letzte Kachel. Markierte Dateien lassen sich verschieben.
 */
export function FolderBar({ area, current, onOpen, folders, onChanged, selected, onMoved }: { area: FileArea; current: string | null; onOpen: (id: string | null) => void; folders: Folder[]; onChanged: () => void; selected: string[]; onMoved: () => void }) {
  const { api } = useApp();
  const can = useCan();
  const [edit, setEdit] = useState<{ id?: string; name: string } | null>(null);
  const [confirm, setConfirm] = useState<Folder | null>(null);
  const path = folderPath(folders, current);
  const children = folders.filter((f) => f.parentId === current);
  const here = path[path.length - 1] ?? null;

  const save = async () => {
    if (!edit) return;
    try {
      const f = await api.folders.save({ id: edit.id, name: edit.name, parentId: edit.id ? (folders.find((x) => x.id === edit.id)?.parentId ?? null) : current, area });
      setEdit(null);
      onChanged();
      notify.success(edit.id ? 'Ordner umbenannt' : `Ordner „${f.name}“ angelegt`);
    } catch (e) {
      notify.error('Ordner nicht gespeichert', errorMessage(e));
    }
  };
  const move = async (folderId: string | null, label: string) => {
    try {
      const n = await api.files.move(selected, folderId);
      notify.success(`${n === 1 ? '1 Datei' : `${n} Dateien`} nach „${label}“ verschoben`);
      onMoved();
    } catch (e) {
      notify.error('Verschieben fehlgeschlagen', errorMessage(e));
    }
  };

  const moveTargets = folders
    .map((f) => ({ id: f.id, label: folderPath(folders, f.id).map((x) => x.name).join(' / ') }))
    .sort((a, b) => a.label.localeCompare(b.label, 'de-CH'));
  const nameForm = (
    <form
      className="flex items-center gap-2 min-w-0"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <input
        className="cmx-field h-9 min-h-9 flex-1 min-w-0"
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
  const tile = 'flex items-center gap-3 rounded-xl border bg-[var(--surface)] px-3 py-2.5 min-w-0 transition-colors';

  return (
    <div className="mb-4" data-testid="folder-bar">
      {/* Pfad: Alle Dateien › Ordner › Unterordner, rechts Verschieben markierter Dateien */}
      <div className="flex flex-wrap items-center gap-2 mb-3">
        {current ? <IconButton icon={ArrowLeft} size="sm" variant="ghost" label="Übergeordneter Ordner" onPress={() => onOpen(here?.parentId ?? null)} tooltip={false} data-testid="folder-up" /> : null}
        <nav aria-label="Ordnerpfad" className="flex flex-wrap items-center gap-1 font-semibold min-w-0">
          <button type="button" className={current ? 'text-[var(--accent)] hover:underline' : ''} onClick={() => onOpen(null)} data-testid="folder-root">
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
                if (!v) return;
                const target = v === 'root' ? null : v;
                void move(target, target ? folderPath(folders, target).map((f) => f.name).join(' / ') : 'Alle Dateien');
              }}
              data-testid="folder-move-target"
            >
              <option value="">Ordner wählen …</option>
              <option value="root">Oberste Ebene</option>
              {moveTargets.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.label}
                </option>
              ))}
            </select>
          </span>
        ) : null}
      </div>
      {/* Ordner als Kacheln; „Neuer Ordner“ als letzte Kachel */}
      {children.length || can('files.write') ? (
        <div className="grid gap-3 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-5" data-testid="folder-grid">
          {children.map((f) =>
            edit?.id === f.id ? (
              <div key={f.id} className={`${tile} border-[var(--accent)]`}>
                {nameForm}
              </div>
            ) : (
              <div key={f.id} className={`${tile} border-[var(--border)] hover:border-[var(--accent)] group`}>
                <button type="button" onClick={() => onOpen(f.id)} className="flex flex-1 items-center gap-3 min-w-0 text-left" data-testid="folder-item">
                  <span className="size-9 rounded-lg grid place-items-center bg-[var(--cmx-icon-tile)] text-[var(--accent)] shrink-0" aria-hidden>
                    <FolderIcon size={18} />
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate font-medium text-sm">{f.name}</span>
                    <span className="block text-xs text-[var(--muted)]">{folders.filter((x) => x.parentId === f.id).length ? `${folders.filter((x) => x.parentId === f.id).length} Unterordner` : 'Ordner'}</span>
                  </span>
                </button>
                {can('files.write') || can('files.delete') ? (
                  <ActionMenu
                    label={`Ordner ${f.name}`}
                    actions={[
                      { key: 'open', label: 'Öffnen', icon: FolderOpen, onAction: () => onOpen(f.id) },
                      { key: 'rename', label: 'Umbenennen', icon: Pencil, isDisabled: !can('files.write'), onAction: () => setEdit({ id: f.id, name: f.name }) },
                      { key: 'delete', label: 'Löschen (nur leer)', icon: Trash2, danger: true, isDisabled: !can('files.delete'), onAction: () => setConfirm(f) },
                    ]}
                    testId="folder-menu"
                  />
                ) : null}
              </div>
            ),
          )}
          {can('files.write') ? (
            edit && !edit.id ? (
              <div className={`${tile} border-[var(--accent)]`}>{nameForm}</div>
            ) : (
              <button type="button" onClick={() => setEdit({ name: '' })} className={`${tile} border-dashed border-[var(--border)] text-[var(--muted)] hover:text-[var(--accent)] hover:border-[var(--accent)]`} data-testid="folder-new">
                <span className="size-9 rounded-lg grid place-items-center border border-dashed border-current shrink-0" aria-hidden>
                  <FolderPlus size={18} />
                </span>
                <span className="text-sm font-medium">Neuer Ordner</span>
              </button>
            )
          ) : null}
        </div>
      ) : null}
      <ConfirmDialog
        open={!!confirm}
        title="Ordner löschen?"
        message={`Ordner „${confirm?.name ?? ''}“ löschen? Das geht nur, wenn er leer ist.`}
        confirmLabel="Löschen"
        onClose={() => setConfirm(null)}
        onConfirm={async () => {
          const f = confirm!;
          setConfirm(null);
          try {
            await api.folders.remove(f.id);
            if (current === f.id) onOpen(f.parentId);
            onChanged();
            notify.success('Ordner gelöscht');
          } catch (e) {
            notify.error('Ordner nicht gelöscht', errorMessage(e));
          }
        }}
      />
    </div>
  );
}
