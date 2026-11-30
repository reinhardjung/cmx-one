import type { FileArea, FileRecord } from '@cmx/contracts';
import {
  Button,
  Dialog,
  FileDrop,
  FileText,
  FileVideo,
  formatBytes,
  notify,
  SelectField,
  StatusChip,
  TextField,
  useFormat,
  type ColumnDef,
} from '@cmx/core';
import { useState } from 'react';
import { useApp, useCan, useLookupLabel } from '../../app/context';
import { errorMessage } from '../../app/hooks';
import { LookupField } from '../shared/fields';
import { useUploads } from '../shared/RecordFiles';
import { ResourceListPage } from '../shared/ResourceListPage';
import { FolderBar, folderPath, useFolders } from './FolderBar';

export const FILE_AREAS: Record<string, FileArea | null> = {
  files: null,
  images: 'images',
  videos: 'videos',
  'files-projects': 'projects',
  'files-support': 'support',
  'files-emails': 'emails',
  'files-business': 'business',
  'files-office': 'office',
  'files-dms': 'dms',
};

const ext = (name: string) => (name.includes('.') ? name.split('.').pop()!.toUpperCase() : '–');

function Thumb({ f, size = 28 }: { f: FileRecord; size?: number }) {
  if (f.previewUrl && f.mimeType.startsWith('image/')) return <img src={f.previewUrl} alt="" width={size} height={size} className="rounded object-cover shrink-0" style={{ width: size, height: size }} />;
  const Icon = f.mimeType.startsWith('video/') ? FileVideo : FileText;
  return (
    <span className="rounded bg-[var(--cmx-icon-tile)] text-[var(--accent)] grid place-items-center shrink-0" style={{ width: size, height: size }} aria-hidden>
      <Icon size={size * 0.55} />
    </span>
  );
}

export function FilesPage({ pageKey }: { pageKey: string }) {
  const { api } = useApp();
  const can = useCan();
  const fmt = useFormat();
  const lookupLabel = useLookupLabel();
  const area = FILE_AREAS[pageKey] ?? null;
  const [k, setK] = useState(0);
  const [detail, setDetail] = useState<FileRecord | null>(null);
  // Altversion CMX Files: Ordner je Bereich (Hauptseite „Dateien“ = Bereich „files“)
  const folderArea: FileArea = area ?? 'files';
  const [folder, setFolder] = useState<string | null>(null);
  const [folderTick, setFolderTick] = useState(0);
  const folders = useFolders(folderArea, folderTick);
  const { uploads, start, cancel } = useUploads(() => setK((x) => x + 1), { area: area ?? undefined, folderId: folder ?? undefined });
  const columns: ColumnDef<FileRecord>[] = [
    {
      key: 'name',
      label: 'Name',
      width: 260,
      primary: true,
      render: (f) => (
        <span className="inline-flex items-center gap-2 min-w-0">
          <Thumb f={f} />
          <span className="truncate">{f.name}</span>
        </span>
      ),
    },
    { key: 'type', label: 'Dateityp', width: 100, render: (f) => ext(f.name) },
    { key: 'size', label: 'Grösse', width: 100, filter: 'none', render: (f) => formatBytes(f.sizeBytes) },
    { key: 'modifiedAt', label: 'Letzte Änderung', width: 160, filter: 'date', render: (f) => fmt.dateTime(f.modifiedAt) },
    { key: 'uploadedAt', label: 'Hochgeladen', width: 160, filter: 'date', render: (f) => fmt.dateTime(f.uploadedAt) },
    {
      key: 'tags',
      label: 'Tags',
      width: 160,
      render: (f) => (
        <span className="flex flex-wrap gap-1">
          {f.tagIds.map((t) => (
            <StatusChip key={t} tone="accent">
              {lookupLabel(t)}
            </StatusChip>
          ))}
        </span>
      ),
    },
  ];
  const dropZone = (
    <div className="mb-4">
      <FileDrop onFiles={start} uploads={uploads} onCancel={cancel} isDisabled={!can('files.write')} compact hint="Dateien hier ablegen – sie werden sofort hochgeladen" />
    </div>
  );
  return (
    <>
      <ResourceListPage<FileRecord>
        listKey={`files-${pageKey}`}
        pageKey={pageKey}
        perm="files"
        entity="file"
        exportResource="files"
        service={api.files}
        columns={columns}
        rowLabel={(f) => f.name}
        baseFilters={area || folder ? { ...(area ? { area } : {}), ...(folder ? { folder } : {}) } : undefined}
        reloadKey={`${k}-${pageKey}-${folder ?? 'all'}`}
        above={(ctx) => (
          <FolderBar
            area={folderArea}
            current={folder}
            onOpen={setFolder}
            folders={folders}
            onChanged={() => setFolderTick((x) => x + 1)}
            selected={ctx.selected}
            onMoved={() => setK((x) => x + 1)}
          />
        )}
        defaultSort={{ field: 'name', direction: 'asc' }}
        onOpen={setDetail}
        importPanel={dropZone}
        emptyTitle="Noch keine Einträge"
        emptyDescription="Lege Dateien hier ab."
        renderCard={(f) => (
          <div>
            <div className="aspect-[4/3] rounded-lg overflow-hidden bg-[var(--default)] grid place-items-center mb-2">
              {f.previewUrl && f.mimeType.startsWith('image/') ? <img src={f.previewUrl} alt="" className="w-full h-full object-cover" /> : <Thumb f={f} size={40} />}
            </div>
            {/* R08: Name und Grösse auf einer Zeile */}
            <div className="flex items-center gap-2 text-sm">
              <span className="truncate font-medium flex-1">{f.name}</span>
              <span className="text-xs text-[var(--muted)] whitespace-nowrap">{formatBytes(f.sizeBytes)}</span>
            </div>
          </div>
        )}
      />
      <FileDetailDialog file={detail} onClose={() => setDetail(null)} onSaved={() => (setDetail(null), setK((x) => x + 1))} />
    </>
  );
}

function FileDetailDialog({ file, onClose, onSaved }: { file: FileRecord | null; onClose: () => void; onSaved: () => void }) {
  const { api } = useApp();
  const can = useCan();
  const fmt = useFormat();
  const [name, setName] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  const [area, setArea] = useState<FileArea>('files');
  const [folderId, setFolderId] = useState<string | null>(null);
  const folders = useFolders(area, file?.id);
  const [pending, setPending] = useState<{ tempId: string; type: string; label: string }[]>([]);
  const [lastId, setLastId] = useState<string | null>(null);
  if (file && file.id !== lastId) {
    setLastId(file.id);
    setName(file.name);
    setTags(file.tagIds);
    setArea(file.area);
    setFolderId(file.folderId);
    setPending([]);
  }
  const ro = !can('files.write');
  return (
    <Dialog
      open={!!file}
      onClose={() => (onClose(), setLastId(null))}
      title={file?.name ?? ''}
      size="lg"
      testId="file-dialog"
      footer={
        <>
          <Button onPress={onClose}>Schliessen</Button>
          {!ro ? (
            <Button
              variant="primary"
              onPress={async () => {
                if (!file) return;
                try {
                  const { id, version, createdAt, updatedAt, createdBy, updatedBy, deletedAt, archived, ...rest } = file;
                  void createdAt, updatedAt, createdBy, updatedBy, deletedAt, archived;
                  await api.files.save({ id, expectedVersion: version, data: { ...rest, name, tagIds: tags, area, folderId, modifiedAt: new Date().toISOString() }, pendingLookups: pending });
                  notify.success('Datei gespeichert');
                  onSaved();
                } catch (e) {
                  notify.error('Speichern fehlgeschlagen', errorMessage(e));
                }
              }}
            >
              Speichern
            </Button>
          ) : null}
        </>
      }
    >
      {file ? (
        <div className="grid gap-4 md:grid-cols-[220px_1fr]">
          <div className="aspect-square rounded-xl bg-[var(--default)] grid place-items-center overflow-hidden">
            {file.previewUrl && file.mimeType.startsWith('image/') ? <img src={file.previewUrl} alt={`Vorschau ${file.name}`} className="w-full h-full object-contain" /> : <Thumb f={file} size={64} />}
          </div>
          <div className="space-y-3">
            <TextField label="Dateiname" value={name} onChange={setName} disabled={ro} />
            <SelectField
              label="Ablage"
              required
              value={area}
              onChange={(v) => v && (setArea(v), v !== area && setFolderId(null))}
              isDisabled={ro}
              options={[
                { value: 'files', label: 'Dateien' },
                { value: 'images', label: 'Bilder' },
                { value: 'videos', label: 'Videos' },
                { value: 'projects', label: 'Projekte' },
                { value: 'support', label: 'Support' },
                { value: 'emails', label: 'E-Mails' },
                { value: 'business', label: 'Business' },
                { value: 'office', label: 'Office' },
                { value: 'dms', label: 'DMS' },
              ]}
            />
            <SelectField
              label="Ordner"
              value={folderId ?? 'root'}
              onChange={(v) => setFolderId(!v || v === 'root' ? null : v)}
              isDisabled={ro}
              options={[{ value: 'root', label: 'Oberste Ebene' }, ...folders.map((f) => ({ value: f.id, label: folderPath(folders, f.id).map((x) => x.name).join(' / ') })).sort((a, b) => a.label.localeCompare(b.label, 'de-CH'))]}
              data-testid="file-folder"
            />
            <LookupField label="Tags" type="file.tag" multiple value={tags} onChange={(v) => setTags((v as string[]) ?? [])} pending={pending} setPending={setPending} disabled={ro} />
            <dl className="text-sm grid grid-cols-[140px_1fr] gap-y-1">
              <dt className="text-[var(--muted)]">Grösse</dt>
              <dd>{formatBytes(file.sizeBytes)}</dd>
              <dt className="text-[var(--muted)]">Typ</dt>
              <dd>{file.mimeType}</dd>
              <dt className="text-[var(--muted)]">Hochgeladen</dt>
              <dd>{fmt.dateTime(file.uploadedAt)}</dd>
              <dt className="text-[var(--muted)]">Verknüpfungen</dt>
              <dd>{file.links.length ? file.links.join(', ') : 'keine'}</dd>
            </dl>
          </div>
        </div>
      ) : null}
    </Dialog>
  );
}

/** Tresor: Einrichtung / gesperrt / entsperrt (Fixture-Referenz). Kryptografie selbst folgt mit dem Backend und ist hier simuliert. */

export { VaultPage } from './Vault';
