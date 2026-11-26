import type { FileArea, FileRecord, VaultState } from '@cmx/contracts';
import {
  Button,
  Dialog,
  ErrorState,
  Eye,
  EyeOff,
  FileDrop,
  FileText,
  FileVideo,
  formatBytes,
  LoadingState,
  Lock,
  notify,
  PageHeader,
  SelectField,
  StatusChip,
  TextField,
  Unlock,
  useFormat,
  IconButton,
  type ColumnDef,
} from '@cmx/core';
import { useState } from 'react';
import { useApp, useCan, useLookupLabel } from '../../app/context';
import { errorMessage, useLoad } from '../../app/hooks';
import { LookupField } from '../shared/fields';
import { useUploads } from '../shared/RecordFiles';
import { ResourceListPage } from '../shared/ResourceListPage';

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
  const { uploads, start, cancel } = useUploads(() => setK((x) => x + 1), { area: area ?? undefined });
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
        baseFilters={area ? { area } : undefined}
        reloadKey={`${k}-${pageKey}`}
        defaultSort={{ field: 'name', direction: 'asc' }}
        onOpen={setDetail}
        above={dropZone}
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
  const [pending, setPending] = useState<{ tempId: string; type: string; label: string }[]>([]);
  const [lastId, setLastId] = useState<string | null>(null);
  if (file && file.id !== lastId) {
    setLastId(file.id);
    setName(file.name);
    setTags(file.tagIds);
    setArea(file.area);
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
                  await api.files.save({ id, expectedVersion: version, data: { ...rest, name, tagIds: tags, area, modifiedAt: new Date().toISOString() }, pendingLookups: pending });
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
              onChange={(v) => v && setArea(v)}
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
export function VaultPage() {
  const { api } = useApp();
  const { value, setValue, status, error, reload } = useLoad<VaultState>(() => api.vault.state(), [api]);
  const [pass, setPass] = useState('');
  const [pass2, setPass2] = useState('');
  const [show, setShow] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<VaultState>) => {
    setBusy(true);
    setErr('');
    try {
      setValue(await fn());
      setPass('');
      setPass2('');
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  if (status === 'loading') return <LoadingState />;
  if (status === 'error' || !value) return <ErrorState message={error} onRetry={reload} />;
  const eye = <IconButton icon={show ? EyeOff : Eye} label={show ? 'Passphrase verbergen' : 'Passphrase anzeigen'} size="sm" onPress={() => setShow(!show)} tooltip={false} />;
  return (
    <div data-testid="page-vault">
      <PageHeader title="Tresor" badge={<span className="inline-flex items-center gap-1 text-sm text-[var(--muted)]">{value.unlocked ? <Unlock size={14} aria-hidden /> : <Lock size={14} aria-hidden />}{value.unlocked ? 'Entsperrt' : 'Gesperrt'}</span>} subtitle="Deine Dateien werden auf deinem Gerät verschlüsselt." />
      <div className="cmx-card p-5 mb-4">
        <h2 className="font-semibold">Tresorstatus</h2>
        <p className="mt-2 text-sm font-medium" data-testid="vault-status">
          {value.unlocked ? 'Entsperrt' : 'Gesperrt'}
        </p>
        <p className="text-xs text-[var(--muted)]">{value.unlocked ? 'Der Tresor ist geöffnet. Sperre ihn, wenn Du fertig bist.' : 'Entsperre den Tresor, um Deine Einträge anzuzeigen.'}</p>
        {value.unlocked ? (
          <Button className="mt-3" icon={Lock} onPress={() => void run(() => api.vault.lock())} data-testid="vault-lock">
            Tresor sperren
          </Button>
        ) : null}
      </div>
      {!value.configured ? (
        <div className="cmx-card p-6 max-w-md" data-testid="vault-setup">
          <Lock size={24} aria-hidden />
          <h2 className="text-xl font-semibold mt-3">Persönlichen Tresor einrichten</h2>
          <p className="text-sm text-[var(--muted)] mt-2">Pocket ID bestätigt deine Identität. Für den Tresor benötigst du zusätzlich deine eigene Tresor-Passphrase oder den Wiederherstellungsschlüssel.</p>
          <TextField label="Neue Tresor-Passphrase" className="mt-4" type={show ? 'text' : 'password'} value={pass} onChange={setPass} endContent={eye} autoComplete="new-password" data-testid="vault-pass" />
          <TextField label="Passphrase wiederholen" className="mt-3" type={show ? 'text' : 'password'} value={pass2} onChange={setPass2} autoComplete="new-password" error={pass2 && pass !== pass2 ? 'Passphrasen stimmen nicht überein.' : undefined} data-testid="vault-pass2" />
          <p className="text-sm text-[var(--muted)] mt-4">Verwende eine lange, einzigartige Passphrase. Ohne Entsperrdaten und Wiederherstellungsschlüssel können auch Administratoren deine Daten nicht wiederherstellen.</p>
          {err ? <p role="alert" className="mt-2 text-sm text-[var(--danger)]">{err}</p> : null}
          <Button variant="primary" className="mt-4" isPending={busy} isDisabled={!pass || pass !== pass2} onPress={() => void run(() => api.vault.setup(pass))} data-testid="vault-setup-submit">
            Tresor einrichten
          </Button>
        </div>
      ) : !value.unlocked ? (
        <div className="cmx-card p-6 max-w-md" data-testid="vault-unlock">
          <h2 className="text-xl font-semibold">Tresor entsperren</h2>
          <TextField label="Tresor-Passphrase" className="mt-4" type={show ? 'text' : 'password'} value={pass} onChange={setPass} endContent={eye} autoComplete="current-password" data-testid="vault-unlock-pass" />
          {err ? <p role="alert" className="mt-2 text-sm text-[var(--danger)]">{err}</p> : null}
          <Button variant="primary" className="mt-4" isPending={busy} isDisabled={!pass} onPress={() => void run(() => api.vault.unlock(pass))} data-testid="vault-unlock-submit">
            Entsperren
          </Button>
        </div>
      ) : (
        <div className="cmx-card p-6 text-sm text-[var(--muted)]" data-testid="vault-content">
          Der Tresor ist leer. Ablage verschlüsselter Einträge folgt mit dem Datei-Backend (Phase 4) – die Clientverschlüsselung ist in der Frontend Edition simuliert.
        </div>
      )}
    </div>
  );
}
