import type { FileArea, Folder } from '@cmx/contracts';
import { Button, ChevronRight, ConfirmDialog, FolderPlus, Folder as FolderIcon, IconButton, notify, Pencil, Trash2 } from '@cmx/core';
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
 * Altversion CMX Files: Ordner je Bereich. Brotkrumen „Alle Dateien › …“, Unterordner als Schaltflächen,
 * neuer Ordner, umbenennen, löschen (nur leer). Markierte Dateien lassen sich hierher verschieben.
 */
export function FolderBar({ area, current, onOpen, folders, onChanged, selected, onMoved }: { area: FileArea; current: string | null; onOpen: (id: string | null) => void; folders: Folder[]; onChanged: () => void; selected: string[]; onMoved: () => void }) {
  const { api } = useApp();
  const can = useCan();
  const [edit, setEdit] = useState<{ id?: string; name: string } | null>(null);
  const [confirm, setConfirm] = useState(false);
  const path = folderPath(folders, current);
  const children = folders.filter((f) => f.parentId === current);
  const here = path[path.length - 1] ?? null;

  const save = async () => {
    if (!edit) return;
    try {
      const f = await api.folders.save({ id: edit.id, name: edit.name, parentId: edit.id ? (here?.parentId ?? null) : current, area });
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

  return (
    <div className="mb-3 space-y-2" data-testid="folder-bar">
      <nav aria-label="Ordnerpfad" className="flex flex-wrap items-center gap-1 text-sm">
        <button type="button" className={current ? 'text-[var(--accent)] hover:underline' : 'font-semibold'} onClick={() => onOpen(null)} data-testid="folder-root">
          Alle Dateien
        </button>
        {path.map((f) => (
          <span key={f.id} className="inline-flex items-center gap-1">
            <ChevronRight size={14} className="text-[var(--muted)]" aria-hidden />
            <button type="button" className={f.id === current ? 'font-semibold' : 'text-[var(--accent)] hover:underline'} onClick={() => onOpen(f.id)}>
              {f.name}
            </button>
          </span>
        ))}
        {here && can('files.write') ? <IconButton icon={Pencil} size="sm" variant="ghost" label={`Ordner ${here.name} umbenennen`} onPress={() => setEdit({ id: here.id, name: here.name })} tooltip={false} /> : null}
        {here && can('files.delete') ? <IconButton icon={Trash2} size="sm" variant="ghost" label={`Ordner ${here.name} löschen`} onPress={() => setConfirm(true)} tooltip={false} /> : null}
      </nav>
      <div className="flex flex-wrap items-center gap-2">
        {children.map((f) => (
          <button key={f.id} type="button" onClick={() => onOpen(f.id)} className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] px-2.5 py-1.5 text-sm hover:bg-[var(--default)]" data-testid="folder-item">
            <FolderIcon size={15} className="text-[var(--accent)]" aria-hidden />
            {f.name}
          </button>
        ))}
        {edit ? (
          <form
            className="inline-flex items-center gap-1"
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
          >
            <input className="cmx-field h-9 min-h-9 w-48" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), setEdit(null))} aria-label="Ordnername" placeholder="Ordnername" autoFocus maxLength={120} data-testid="folder-name" />
            <Button size="sm" variant="primary" type="submit" isDisabled={!edit.name.trim()} data-testid="folder-save">
              {edit.id ? 'Umbenennen' : 'Anlegen'}
            </Button>
            <Button size="sm" onPress={() => setEdit(null)}>
              Abbrechen
            </Button>
          </form>
        ) : can('files.write') ? (
          <Button size="sm" variant="ghost" icon={FolderPlus} onPress={() => setEdit({ name: '' })} data-testid="folder-new">
            Neuer Ordner
          </Button>
        ) : null}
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
              {folders
                .map((f) => ({ id: f.id, label: folderPath(folders, f.id).map((x) => x.name).join(' / ') }))
                .sort((a, b) => a.label.localeCompare(b.label, 'de-CH'))
                .map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.label}
                  </option>
                ))}
            </select>
          </span>
        ) : null}
      </div>
      <ConfirmDialog
        open={confirm}
        title="Ordner löschen?"
        message={`Ordner „${here?.name ?? ''}“ löschen? Das geht nur, wenn er leer ist.`}
        confirmLabel="Löschen"
        onClose={() => setConfirm(false)}
        onConfirm={async () => {
          setConfirm(false);
          try {
            await api.folders.remove(here!.id);
            onOpen(here!.parentId);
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
