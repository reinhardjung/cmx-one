import type { AuditEntry, FileArea, FileRecord } from '@cmx/contracts';
import { Button, DateField, Dialog, FileDrop, IconButton, Plug, TextArea, FileDropArea, UploadList, FileText, FileVideo, formatBytes, notify, SelectField, StatusChip, TextField, useFormat, type ColumnDef } from '@cmx/core';
import { useEffect, useRef, useState } from 'react';
import { useApp, useCan, useLookupLabel } from '../../app/context';
import { errorMessage } from '../../app/hooks';
import { LookupField } from '../shared/fields';
import { useUploads } from '../shared/RecordFiles';
import { ResourceListPage } from '../shared/ResourceListPage';
import { FileContentActions, FileProcessingStatus, FileRevisions, VideoPlayer } from './FileContent';
import { WebDavAccessDialog } from './WebDavAccess';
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
  if (f.previewUrl && f.mimeType.startsWith('image/'))
    return <img src={f.previewUrl} alt="" width={size} height={size} className="rounded object-cover shrink-0" style={{ width: size, height: size }} />;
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
  const [dav, setDav] = useState(false);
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
  // Hochladen: „+“ öffnet die Dateiauswahl; Ablegen funktioniert überall auf der Seite (Hinweis erst beim Darüberziehen)
  const pickRef = useRef<HTMLInputElement>(null);
  const canUpload = can('files.write');
  // Ablagebereich zum Einblenden (Upload-Symbol der Werkzeugleiste) bleibt erhalten
  const dropZone = (
    <div className="mb-4">
      <FileDrop onFiles={start} onCancel={cancel} isDisabled={!canUpload} compact hint="Dateien hier ablegen – sie werden sofort hochgeladen" />
    </div>
  );
  return (
    <FileDropArea onFiles={start} isDisabled={!canUpload}>
      <input
        ref={pickRef}
        type="file"
        multiple
        className="sr-only"
        aria-label="Dateien auswählen"
        data-testid="file-input"
        onChange={(e) => {
          const picked = Array.from(e.target.files ?? []);
          e.target.value = '';
          if (picked.length) start(picked);
        }}
      />
      <UploadList uploads={uploads} onCancel={cancel} className="mb-3" />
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
          <FolderBar area={folderArea} current={folder} onOpen={setFolder} folders={folders} onChanged={() => setFolderTick((x) => x + 1)} selected={ctx.selected} onMoved={() => setK((x) => x + 1)} />
        )}
        defaultSort={{ field: 'name', direction: 'asc' }}
        onOpen={setDetail}
        onNew={canUpload ? () => pickRef.current?.click() : undefined}
        toolbarEnd={<IconButton icon={Plug} label="WebDAV-Zugang" variant="outline" onPress={() => setDav(true)} data-testid="tb-webdav" />}
        importPanel={dropZone}
        emptyTitle="Noch keine Einträge"
        emptyDescription="Mit „+“ Dateien auswählen oder einfach hierher ziehen."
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
      <WebDavAccessDialog open={dav} onClose={() => setDav(false)} initialArea={folderArea} />
      <FileDetailDialog file={detail} onClose={() => setDetail(null)} onSaved={() => (setDetail(null), setK((x) => x + 1))} onChanged={(f) => (setDetail(f), setK((x) => x + 1))} />
    </FileDropArea>
  );
}

function FileDetailDialog({ file, onClose, onSaved, onChanged }: { file: FileRecord | null; onClose: () => void; onSaved: () => void; onChanged: (f: FileRecord) => void }) {
  const { api } = useApp();
  const can = useCan();
  const fmt = useFormat();
  const [name, setName] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  // 6.4 DMS-Angaben wie Altversion (Metadaten)
  const [docType, setDocType] = useState<string | null>(null);
  const [correspondent, setCorrespondent] = useState('');
  const [docDate, setDocDate] = useState('');
  const [description, setDescription] = useState('');
  const [area, setArea] = useState<FileArea>('files');
  const [folderId, setFolderId] = useState<string | null>(null);
  const folders = useFolders(area, file?.id);
  const [pending, setPending] = useState<{ tempId: string; type: string; label: string }[]>([]);
  const [lastId, setLastId] = useState<string | null>(null);
  if (file && file.id !== lastId) {
    setLastId(file.id);
    setName(file.name);
    setTags(file.tagIds);
    setDocType(file.documentTypeId);
    setCorrespondent(file.correspondent);
    setDocDate(file.documentDate ?? '');
    setDescription(file.description);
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
                  (void createdAt, updatedAt, createdBy, updatedBy, deletedAt, archived);
                  await api.files.save({ id, expectedVersion: version, data: { ...rest, name, tagIds: tags, area, folderId, documentTypeId: docType, correspondent: correspondent.trim(), documentDate: docDate || null, description, modifiedAt: new Date().toISOString() }, pendingLookups: pending });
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
          <VideoPlayer file={file} />
          <div className="aspect-square rounded-xl bg-[var(--default)] grid place-items-center overflow-hidden">
            {file.previewUrl && file.mimeType.startsWith('image/') ? (
              <img src={file.previewUrl} alt={`Vorschau ${file.name}`} className="w-full h-full object-contain" />
            ) : (
              <Thumb f={file} size={64} />
            )}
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
              options={[
                { value: 'root', label: 'Oberste Ebene' },
                ...folders
                  .map((f) => ({
                    value: f.id,
                    label: folderPath(folders, f.id)
                      .map((x) => x.name)
                      .join(' / '),
                  }))
                  .sort((a, b) => a.label.localeCompare(b.label, 'de-CH')),
              ]}
              data-testid="file-folder"
            />
            <div className="grid gap-3 sm:grid-cols-2">
              <LookupField label="Dokumenttyp" type="file.documentType" value={docType} onChange={(v) => setDocType((v as string | null) ?? null)} pending={pending} setPending={setPending} disabled={ro} testId="file-document-type" />
              <TextField label="Korrespondent" value={correspondent} onChange={setCorrespondent} disabled={ro} maxLength={255} data-testid="file-correspondent" />
              <DateField label="Dokumentdatum" value={docDate} onChange={setDocDate} disabled={ro} data-testid="file-document-date" />
              <LookupField label="Tags" type="file.tag" multiple value={tags} onChange={(v) => setTags((v as string[]) ?? [])} pending={pending} setPending={setPending} disabled={ro} />
            </div>
            <TextArea label="Beschreibung" value={description} onChange={setDescription} disabled={ro} maxLength={10000} data-testid="file-description" />
            <dl className="text-sm grid grid-cols-[140px_1fr] gap-y-1">
              <dt className="text-[var(--muted)]">Grösse</dt>
              <dd>{formatBytes(file.sizeBytes)}</dd>
              <dt className="text-[var(--muted)]">Typ</dt>
              <dd>{file.mimeType}</dd>
              <dt className="text-[var(--muted)]">Hochgeladen</dt>
              <dd>{fmt.dateTime(file.uploadedAt)}</dd>
              <dt className="text-[var(--muted)]">Letzte Änderung</dt>
              <dd>{fmt.dateTime(file.modifiedAt)}</dd>
              <dt className="text-[var(--muted)]">Version</dt>
              <dd data-testid="file-revision">{file.revision}</dd>
              <dt className="text-[var(--muted)]">Verknüpfungen</dt>
              <dd>{file.links.length ? file.links.join(', ') : 'keine'}</dd>
            </dl>
          </div>
          <FileContentActions file={file} onReplaced={onChanged} />
          <FileProcessingStatus file={file} />
          <FileRevisions file={file} onRestored={onChanged} />
          <FileHistory id={file.id} version={file.version} />
        </div>
      ) : null}
    </Dialog>
  );
}

/** Änderungsverlauf je Datei (hochgeladen, umbenannt, verschoben, Tags, Papierkorb …), neueste zuerst. */
function FileHistory({ id, version }: { id: string; version: number }) {
  const { api } = useApp();
  const fmt = useFormat();
  const [items, setItems] = useState<AuditEntry[] | null>(null);
  useEffect(() => {
    let alive = true;
    api.audit('file', id).then(
      (r) => alive && setItems(r),
      () => alive && setItems([]),
    );
    return () => {
      alive = false;
    };
  }, [api, id, version]);
  return (
    <section className="md:col-span-2 border-t border-[var(--border)] pt-3" data-testid="file-history">
      <h3 className="text-sm font-semibold mb-2">Änderungsverlauf</h3>
      {items === null ? (
        <p className="text-sm text-[var(--muted)]">Wird geladen …</p>
      ) : items.length ? (
        <ul className="divide-y divide-[var(--separator)] text-sm">
          {items.slice(0, 20).map((h) => (
            <li key={h.id} className="py-1.5">
              <div>{h.summary}</div>
              <div className="text-xs text-[var(--muted)]">
                {fmt.dateTime(h.at)} · {h.actorName}
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-[var(--muted)]">Noch keine Einträge.</p>
      )}
    </section>
  );
}

/** Tresor: Einrichtung / gesperrt / entsperrt (Fixture-Referenz). Kryptografie selbst folgt mit dem Backend und ist hier simuliert. */

export { VaultPage } from './Vault';
