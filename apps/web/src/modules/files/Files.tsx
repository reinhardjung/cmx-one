import type { AuditEntry, FileArea, FileRecord } from '@cmx/contracts';
import { Button, DateField, IconButton, Plug, TextArea, FileDropArea, UploadList, FileText, FileVideo, formatBytes, notify, SelectField, StatusChip, TextField, Upload, useFormat, X, type ColumnDef } from '@cmx/core';
import { useEffect, useRef, useState, type DragEvent } from 'react';
import { useApp, useCan, useLookupLabel } from '../../app/context';
import { errorMessage } from '../../app/hooks';
import { LookupField } from '../shared/fields';
import { useUploads } from '../shared/RecordFiles';
import { ResourceListPage } from '../shared/ResourceListPage';
import { FileContentActions, FileProcessingStatus, FileRevisions, VideoPlayer } from './FileContent';
import { WebDavAccessDialog } from './WebDavAccess';
import { DRAG_FILES, FolderPath, folderPath, FolderTree, useFolders } from './FolderBar';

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
  // G22: Ziehen auf einen Ordner im Baum – markierte Dateien gemeinsam, sonst nur die gezogene
  const selectedRef = useRef<string[]>([]);
  const canUpload = can('files.write');
  const dragProps = (f: FileRecord) =>
    canUpload
      ? {
          draggable: true,
          onDragStart: (e: DragEvent) => {
            const ids = selectedRef.current.includes(f.id) ? selectedRef.current : [f.id];
            e.dataTransfer.setData(DRAG_FILES, JSON.stringify(ids));
            e.dataTransfer.effectAllowed = 'move';
          },
        }
      : {};
  const columns: ColumnDef<FileRecord>[] = [
    {
      key: 'name',
      label: 'Name',
      width: 300,
      primary: true,
      render: (f) => (
        <span className="inline-flex items-center gap-2 min-w-0" {...dragProps(f)}>
          <Thumb f={f} />
          <span className="truncate">{f.name}</span>
        </span>
      ),
    },
    // Original CMX One 1.17.39 (apps/files App.tsx): Name, Dateityp (Endung in Grossbuchstaben), Grösse, Letzte Änderung, Hochgeladen; Tags über die Spaltenauswahl
    { key: 'type', label: 'Dateityp', width: 150, render: (f) => <span className="text-[var(--muted)]">{ext(f.name)}</span> },
    { key: 'size', label: 'Grösse', width: 160, filter: 'none', render: (f) => formatBytes(f.sizeBytes) },
    { key: 'modifiedAt', label: 'Letzte Änderung', width: 220, filter: 'date', render: (f) => fmt.dateTime(f.modifiedAt) },
    { key: 'uploadedAt', label: 'Hochgeladen', width: 180, filter: 'date', render: (f) => fmt.dateTime(f.uploadedAt) },
    {
      key: 'tags',
      label: 'Tags',
      width: 160,
      defaultVisible: false,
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
  // G22: Knopf „Hochladen“ statt grosser Ablagefläche; Ablegen funktioniert überall auf der Seite (Hinweis erst beim Darüberziehen)
  const pickRef = useRef<HTMLInputElement>(null);
  const openFolder = (id: string | null) => setFolder(id);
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
        defaultView={area === 'images' || area === 'videos' ? 'grid' : 'list'}
        asideStart={(ctx) => {
          selectedRef.current = ctx.selected;
          return <FolderTree area={folderArea} current={folder} onOpen={openFolder} folders={folders} onChanged={() => setFolderTick((x) => x + 1)} onFilesMoved={() => setK((x) => x + 1)} />;
        }}
        above={(ctx) => <FolderPath current={folder} onOpen={openFolder} folders={folders} selected={ctx.selected} onMoved={() => setK((x) => x + 1)} />}
        asideEnd={detail ? <FilePanel key={detail.id} file={detail} onClose={() => setDetail(null)} onChanged={(f) => (setDetail(f), setK((x) => x + 1))} /> : undefined}
        defaultSort={{ field: 'name', direction: 'asc' }}
        // ältere Fassung aus der Liste (noch nicht neu geladen) überschreibt die gerade gespeicherte nicht
        onOpen={(f) => setDetail((d) => (d && d.id === f.id && d.version > f.version ? d : f))}
        onNew={canUpload ? () => pickRef.current?.click() : undefined}
        toolbarStart={
          canUpload ? (
            <Button variant="primary" size="sm" icon={Upload} onPress={() => pickRef.current?.click()} data-testid="files-upload">
              Hochladen
            </Button>
          ) : undefined
        }
        toolbarEnd={<IconButton icon={Plug} label="WebDAV-Zugang" variant="outline" onPress={() => setDav(true)} data-testid="tb-webdav" />}
        emptyTitle="Noch keine Einträge"
        emptyDescription="Mit „Hochladen“ Dateien auswählen oder einfach hierher ziehen."
        renderCard={(f) => (
          <div {...dragProps(f)}>
            <div className="aspect-[4/3] rounded-lg overflow-hidden bg-[var(--default)] grid place-items-center mb-2">
              {f.previewUrl && f.mimeType.startsWith('image/') ? <img src={f.previewUrl} alt="" className="w-full h-full object-cover" draggable={false} /> : <Thumb f={f} size={40} />}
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
    </FileDropArea>
  );
}

const TEXT_MIME = /^(text\/|application\/(json|xml|x-yaml|yaml|csv)$)/;
const PREVIEW_TEXT_MAX = 2 * 1024 * 1024;
const PREVIEW_PDF_MAX = 25 * 1024 * 1024;

/**
 * G22: Vorschau je Typ – Bild, Video, PDF (eingebettet) und Text (als reiner Text, nie als HTML ausgeführt).
 * Inhalte werden nur bis zu einer Grösse geladen; sonst Hinweis aufs Herunterladen.
 */
function FilePreview({ file }: { file: FileRecord }) {
  const { api } = useApp();
  const isImage = file.mimeType.startsWith('image/');
  const isPdf = file.mimeType === 'application/pdf';
  const isText = TEXT_MIME.test(file.mimeType);
  const want = (isImage && !file.previewUrl) || (isPdf && file.sizeBytes <= PREVIEW_PDF_MAX) || (isText && file.sizeBytes <= PREVIEW_TEXT_MAX);
  const [state, setState] = useState<{ url?: string; text?: string; failed?: boolean } | null>(null);
  useEffect(() => {
    if (!want) return;
    let alive = true;
    let url: string | undefined;
    setState(null);
    api.files.content(file.id).then(
      async (blob) => {
        if (!alive) return;
        if (isText) return setState({ text: (await blob.text()).slice(0, 20_000) });
        url = URL.createObjectURL(isPdf ? new Blob([blob], { type: 'application/pdf' }) : blob);
        setState({ url });
      },
      () => alive && setState({ failed: true }),
    );
    return () => {
      alive = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [api, file.id, file.revision, want, isText, isPdf]);
  const box = 'rounded-xl bg-[var(--default)] overflow-hidden';
  if (file.mimeType.startsWith('video/')) return <VideoPlayer file={file} />;
  if (isImage && (file.previewUrl || state?.url))
    return (
      <div className={`${box} grid place-items-center`} data-testid="file-preview" data-kind="image">
        <img src={file.previewUrl ?? state!.url} alt={`Vorschau ${file.name}`} className="w-full max-h-[50dvh] object-contain" />
      </div>
    );
  if (want && !state)
    return (
      <div className={`${box} h-40 grid place-items-center text-sm text-[var(--muted)]`} data-testid="file-preview" data-kind="loading">
        Vorschau wird geladen …
      </div>
    );
  if (isPdf && state?.url)
    return (
      <div className={box} data-testid="file-preview" data-kind="pdf">
        <iframe title={`PDF-Vorschau ${file.name}`} src={state.url} className="w-full h-[60dvh] border-0 bg-white" />
      </div>
    );
  if (isText && state?.text !== undefined)
    return (
      <pre className={`${box} p-3 text-xs max-h-[50dvh] overflow-auto whitespace-pre-wrap break-words`} data-testid="file-preview" data-kind="text">
        {state.text || '(leer)'}
      </pre>
    );
  return (
    <div className={`${box} h-40 flex flex-col items-center justify-center gap-2 text-sm text-[var(--muted)] text-center px-4`} data-testid="file-preview" data-kind="none">
      <Thumb f={file} size={48} />
      {state?.failed ? 'Für diese Datei ist kein Inhalt verfügbar.' : want || isImage ? 'Keine Vorschau verfügbar.' : isPdf || isText ? 'Zu gross für die Vorschau – bitte herunterladen.' : 'Keine Vorschau für diesen Dateityp – bitte herunterladen.'}
    </div>
  );
}

/** G22: Seitenleiste rechts mit Vorschau, Details und Tags (ersetzt den Dialog); unter 2xl als Schublade. */
function FilePanel({ file, onClose, onChanged }: { file: FileRecord; onClose: () => void; onChanged: (f: FileRecord) => void }) {
  const { api, refreshLookups } = useApp();
  const can = useCan();
  const fmt = useFormat();
  const [name, setName] = useState(file.name);
  const [tags, setTags] = useState<string[]>(file.tagIds);
  // 6.4 DMS-Angaben wie Altversion (Metadaten)
  const [docType, setDocType] = useState<string | null>(file.documentTypeId);
  const [correspondent, setCorrespondent] = useState(file.correspondent);
  const [docDate, setDocDate] = useState(file.documentDate ?? '');
  const [description, setDescription] = useState(file.description);
  const [area, setArea] = useState<FileArea>(file.area);
  const [folderId, setFolderId] = useState<string | null>(file.folderId);
  const [pending, setPending] = useState<{ tempId: string; type: string; label: string }[]>([]);
  const [saving, setSaving] = useState(false);
  const folders = useFolders(area, file.id);
  // neue Fassung von aussen (Version hochgeladen, wiederhergestellt) → Felder nachführen
  const [seen, setSeen] = useState(file.version);
  if (file.version > seen) {
    setSeen(file.version);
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
  const save = async () => {
    setSaving(true);
    try {
      const { id, version, createdAt, updatedAt, createdBy, updatedBy, deletedAt, archived, ...rest } = file;
      (void createdAt, updatedAt, createdBy, updatedBy, deletedAt, archived);
      const saved = await api.files.save({ id, expectedVersion: version, data: { ...rest, name, tagIds: tags, area, folderId, documentTypeId: docType, correspondent: correspondent.trim(), documentDate: docDate || null, description, modifiedAt: new Date().toISOString() }, pendingLookups: pending });
      // neu angelegte Tags/Dokumenttypen sofort mit Namen anzeigen
      if (pending.length) await refreshLookups();
      notify.success('Datei gespeichert');
      onChanged(saved);
    } catch (e) {
      notify.error('Speichern fehlgeschlagen', errorMessage(e));
    } finally {
      setSaving(false);
    }
  };
  return (
    <aside
      className="fixed inset-y-0 right-0 z-40 w-full max-w-[420px] overflow-y-auto bg-[var(--surface)] border-l border-[var(--border)] shadow-2xl 2xl:z-auto 2xl:max-w-none 2xl:shadow-none 2xl:border 2xl:rounded-2xl 2xl:sticky 2xl:top-4 2xl:bottom-auto 2xl:right-auto 2xl:max-h-[calc(100dvh-2rem)]"
      aria-label={`Datei ${file.name}`}
      data-testid="file-panel"
      onKeyDown={(e) => e.key === 'Escape' && onClose()}
    >
      <div className="sticky top-0 z-10 flex items-center gap-2 bg-[var(--surface)] border-b border-[var(--border)] px-4 py-3">
        <h2 className="font-semibold truncate flex-1" title={file.name}>
          {file.name}
        </h2>
        <IconButton icon={X} size="sm" label="Vorschau schliessen" onPress={onClose} data-testid="file-panel-close" />
      </div>
      <div className="p-4 space-y-4">
        <FilePreview file={file} />
        <FileContentActions file={file} onReplaced={onChanged} />
        <div className="space-y-3">
          <TextField label="Dateiname" value={name} onChange={setName} disabled={ro} />
          <LookupField label="Tags" type="file.tag" multiple value={tags} onChange={(v) => setTags((v as string[]) ?? [])} pending={pending} setPending={setPending} disabled={ro} />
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
          <LookupField label="Dokumenttyp" type="file.documentType" value={docType} onChange={(v) => setDocType((v as string | null) ?? null)} pending={pending} setPending={setPending} disabled={ro} testId="file-document-type" />
          <div className="grid gap-3 sm:grid-cols-2">
            <TextField label="Korrespondent" value={correspondent} onChange={setCorrespondent} disabled={ro} maxLength={255} data-testid="file-correspondent" />
            <DateField label="Dokumentdatum" value={docDate} onChange={setDocDate} disabled={ro} data-testid="file-document-date" />
          </div>
          <TextArea label="Beschreibung" value={description} onChange={setDescription} disabled={ro} maxLength={10000} data-testid="file-description" />
        </div>
        <dl className="text-sm grid grid-cols-[120px_1fr] gap-y-1">
          <dt className="text-[var(--muted)]">Grösse</dt>
          <dd>{formatBytes(file.sizeBytes)}</dd>
          <dt className="text-[var(--muted)]">Typ</dt>
          <dd className="break-all">{file.mimeType}</dd>
          <dt className="text-[var(--muted)]">Hochgeladen</dt>
          <dd>{fmt.dateTime(file.uploadedAt)}</dd>
          <dt className="text-[var(--muted)]">Letzte Änderung</dt>
          <dd>{fmt.dateTime(file.modifiedAt)}</dd>
          <dt className="text-[var(--muted)]">Version</dt>
          <dd data-testid="file-revision">{file.revision}</dd>
          <dt className="text-[var(--muted)]">Verknüpfungen</dt>
          <dd>{file.links.length ? file.links.join(', ') : 'keine'}</dd>
        </dl>
        <FileProcessingStatus file={file} />
        <FileRevisions file={file} onRestored={onChanged} />
        <FileHistory id={file.id} version={file.version} />
      </div>
      <div className="sticky bottom-0 flex justify-end gap-2 bg-[var(--surface)] border-t border-[var(--border)] px-4 py-3">
        <Button onPress={onClose}>Schliessen</Button>
        {!ro ? (
          <Button variant="primary" onPress={() => void save()} isPending={saving} data-testid="file-save">
            Speichern
          </Button>
        ) : null}
      </div>
    </aside>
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
    <section className="border-t border-[var(--border)] pt-3" data-testid="file-history">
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
