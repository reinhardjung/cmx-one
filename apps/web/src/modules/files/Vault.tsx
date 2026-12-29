import { type Folder, decryptE2EBytes, encryptE2EBytes, encryptE2EText, type RecordMeta, type ResourceService, type VaultItem } from '@cmx/contracts';
import { localListService } from '../shared/localList';
import {
  Checkbox,
  KeyRound,
  Download,
  FileDrop,
  FileText,
  formatBytes,
  FileDropArea,
  Lock,
  notify,
  SelectField,
  ShieldCheck,
  StickyNote,
  useFormat,
  type ColumnDef, labelOptions,
} from '@cmx/core';
import { useMemo, useRef, useState, type DragEvent } from 'react';
import { DRAG_FILES, FolderTree, type FolderOps } from './FolderBar';
import { useApp, useCan } from '../../app/context';
import { errorMessage, useLoad } from '../../app/hooks';
import { href, navigate, useRoute } from '../../app/router';
import { useE2EKey, useE2ETitles, VaultE2EPanel } from './vaultE2E';
import type { OverviewTileDef } from '../shared/ModuleOverview';
import { ResourceListPage } from '../shared/ResourceListPage';

/**
 * Persönlicher Tresor (Entscheidung O14, 27.11.2026): Notizen und Dateien.
 * Ohne Passphrase; serverseitig verschlüsselt mit dem Schlüssel des Besitzers. Lesen: Besitzer und Admins
 * (jeder Admin-Zugriff wird protokolliert), andere Benutzer nie. Ändern/Löschen nur durch den Besitzer.
 */
export function VaultPage() {
  const { api, session, users } = useApp();
  const can = useCan();
  const fmt = useFormat();
  const route = useRoute();
  const isAdmin = session.user.role === 'admin';
  const [owner, setOwner] = useState<string>(() => (isAdmin && route.params.get('owner')) || session.user.id);
  const own = owner === session.user.id;
  const mod = route.params.get('module') ?? 'meeting';
  const { value, reload } = useLoad<VaultItem[]>(() => api.vault.list(own ? undefined : owner), [api, owner]);
  // Ordner (15.12.2026): gleicher Ordnerbaum wie bei den Dateien
  const [folder, setFolder] = useState<string | null>(route.params.get('folder'));
  const [folderTick, setFolderTick] = useState(0);
  const { value: vfolders } = useLoad(() => api.vault.folders.list(own ? undefined : owner), [api, owner, folderTick]);
  const folders: Folder[] = (vfolders ?? []).map((f) => ({ ...f, area: 'files' as const }));
  const selectedRef = useRef<string[]>([]);
  const intoFolder = async (id: string) => {
    if (folder) await api.vault.folders.move([id], folder);
  };
  // Ende-zu-Ende (Entscheid 01.12.2026): nur entsperrt lesbar, Verschlüsselung im Browser
  const e2eKey = useE2EKey();
  const titleOf = useE2ETitles(value);
  const [e2eFiles, setE2eFiles] = useState(true);
  const [uploading, setUploading] = useState(false);
  // gewählter Tresor und Ordner bleiben beim Öffnen einer Notiz und zurück erhalten
  const keep: Record<string, string> = { ...(own ? {} : { owner }), ...(folder ? { folder } : {}) };
  const writable = own && can('vault.write');

  const download = async (it: VaultItem) => {
    try {
      let blob = await api.vault.download(it.id);
      if (it.e2e) {
        if (!e2eKey) return notify.info('Verschlüsselte Datei', 'Bitte zuerst den Ende-zu-Ende-Tresor entsperren.');
        blob = new Blob([(await decryptE2EBytes(e2eKey, new Uint8Array(await blob.arrayBuffer()))) as BlobPart], { type: 'application/octet-stream' });
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = titleOf(it);
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      notify.error('Download fehlgeschlagen', errorMessage(e));
    }
  };

  const uploadFiles = async (files: File[]) => {
    setUploading(true);
    for (const f of files) {
      try {
        if (e2eKey && e2eFiles) {
          const enc = await encryptE2EBytes(e2eKey, new Uint8Array(await f.arrayBuffer()));
          const up = await api.vault.upload(new File([enc as BlobPart], 'verschluesselt.cmxe2e', { type: 'application/octet-stream' }), undefined, undefined, {
            e2eTitle: await encryptE2EText(e2eKey, f.name, 'title'),
          });
          await intoFolder(up.id);
          notify.success('Ende-zu-Ende verschlüsselt gespeichert', f.name);
        } else {
          await intoFolder((await api.vault.upload(f)).id);
          notify.success('Im Tresor gespeichert', f.name);
        }
      } catch (e) {
        notify.error(`${f.name}`, errorMessage(e));
      }
    }
    setUploading(false);
    reload();
  };

  // Liste wie in den übrigen Modulen (gemeinsame Listenseite): Daten aus dem geladenen Tresor, Filter/Sortierung im Browser
  const latestTitle = useRef(titleOf);
  latestTitle.current = titleOf;
  const rows = useRef<VaultRow[]>([]);
  rows.current = (value ?? []).filter((it) => !folder || it.folderId === folder).map((it) => ({ ...it, label: titleOf(it), createdBy: it.ownerUserId, updatedBy: it.ownerUserId, deletedAt: null, archived: false }));
  const signature = `${folder ?? 'all'}|${rows.current.map((r) => `${r.id}:${r.version}:${r.label}:${r.folderId ?? ''}`).join('|')}`;
  const dragProps = (r: VaultRow) =>
    writable
      ? {
          draggable: true,
          onDragStart: (e: DragEvent) => {
            const ids = selectedRef.current.includes(r.id) ? selectedRef.current : [r.id];
            e.dataTransfer.setData(DRAG_FILES, JSON.stringify(ids));
            e.dataTransfer.effectAllowed = 'move';
          },
        }
      : {};
  const folderOps: FolderOps = {
    save: (f) => api.vault.folders.save(f),
    remove: (id) => api.vault.folders.remove(id),
    moveItems: (ids, folderId) => api.vault.folders.move(ids, folderId),
    write: writable,
    canDelete: writable,
    rootLabel: 'Alle Einträge',
    items: ['Eintrag', 'Einträge'],
    deleteHint: 'Die Einträge darin bleiben erhalten und landen auf der obersten Ebene.',
  };
  const service = useMemo(
    () =>
      vaultService(
        () => rows.current,
        async (id, version) => {
          if (!own) throw new Error('Nur der Besitzer kann Tresoreinträge löschen.');
          await api.vault.remove(id, version);
          reload();
        },
      ),
    [api, own, reload],
  );
  const columns: ColumnDef<VaultRow>[] = [
    {
      key: 'title',
      label: 'Titel',
      width: 320,
      primary: true,
      render: (r) => (
        <span className="inline-flex items-center gap-2 min-w-0" {...dragProps(r)}>
          <span className={`truncate${r.e2e && !e2eKey ? ' italic text-[var(--muted)]' : ''}`}>{r.label}</span>
          {r.e2e ? (
            <span title="Ende-zu-Ende verschlüsselt" data-testid="vault-item-e2e">
              <KeyRound size={14} className="text-[var(--accent)]" aria-label="Ende-zu-Ende verschlüsselt" />
            </span>
          ) : null}
        </span>
      ),
    },
    { key: 'kind', label: 'Art', width: 110, filter: 'suggest', filterOptions: labelOptions(['Notiz', 'Datei']), render: (r) => (r.kind === 'note' ? 'Notiz' : 'Datei') },
    { key: 'size', label: 'Grösse', width: 110, filter: 'none', render: (r) => (r.kind === 'file' ? formatBytes(r.sizeBytes) : '–') },
    { key: 'updatedAt', label: 'Geändert', width: 170, filter: 'date', render: (r) => fmt.dateTime(r.updatedAt) },
    { key: 'createdAt', label: 'Angelegt', width: 170, filter: 'date', render: (r) => fmt.dateTime(r.createdAt) },
  ];
  // Status steht im Untertitel; Verschlüsselung (Hinweis, Tresor-Auswahl, Ende-zu-Ende) als eine eigene Kachel (15.12.2026)
  const stateText = e2eKey ? 'Ende-zu-Ende-Tresor entsperrt – diese Einträge werden nur auf deinem Gerät entschlüsselt.' : 'Normale Einträge serverseitig verschlüsselt, Ende-zu-Ende-Einträge erst nach dem Entsperren lesbar.';
  const securityTile: OverviewTileDef = {
    key: 'security',
    label: 'Verschlüsselung',
    hint: 'Mit deinem persönlichen Schlüssel auf dem Server verschlüsselt. Lesen können nur du und Administratoren; jeder Zugriff eines Administrators wird protokolliert.',
    icon: ShieldCheck,
    render: () => (
      <div className="space-y-3" data-testid="vault-info">
        {isAdmin || (e2eKey && writable) ? (
          <div className="flex flex-wrap items-center gap-3">
            {isAdmin ? (
              <SelectField
                label="Tresor von"
                className="w-60"
                value={owner}
                onChange={(v) => v && (setOwner(v), setFolder(null))}
                options={users.map((u) => ({ value: u.id, label: u.id === session.user.id ? `${u.displayName} (ich)` : u.displayName }))}
                data-testid="vault-owner"
              />
            ) : null}
            {e2eKey && writable ? <Checkbox label="Dateien Ende-zu-Ende verschlüsseln" checked={e2eFiles} onChange={setE2eFiles} data-testid="vault-e2e-files" /> : null}
          </div>
        ) : null}
        {own ? <VaultE2EPanel bare writable={writable} onChanged={reload} /> : null}
      </div>
    ),
  };

  return (
    <FileDropArea onFiles={(f) => void uploadFiles(f)} isDisabled={!writable || uploading} hint="Dateien hier ablegen – sie werden verschlüsselt im Tresor gespeichert">
      <ResourceListPage<VaultRow>
        listKey="vault"
        pageKey="vault"
        perm="vault"
        entity="vault"
        service={service}
        columns={columns}
        rowLabel={(r) => r.label}
        rowHref={(r) => (r.kind === 'note' ? href(`vault/${r.id}`, mod, keep) : undefined)}
        onOpen={(r) => (r.kind === 'note' ? navigate(href(`vault/${r.id}`, mod, keep)) : void download(r))}
        onNew={writable ? () => navigate(href('vault/new', mod, keep)) : undefined}
        headerBadge={<Lock size={16} aria-hidden />}
        overview={(defaults) => [...defaults, securityTile]}
        subtitle={`Persönliche Notizen und Dateien, verschlüsselt gespeichert. ${stateText}`}
        asideStart={(ctx) => {
          selectedRef.current = ctx.selected;
          return <FolderTree area="files" ops={folderOps} current={folder} onOpen={setFolder} folders={folders} onChanged={() => setFolderTick((x) => x + 1)} onFilesMoved={() => (reload(), setFolderTick((x) => x + 1))} />;
        }}
        defaultSort={{ field: 'title', direction: 'asc' }}
        reloadKey={`${owner}|${signature}`}
        noDuplicate
        noArchive
        permanentDelete
        extraRowActions={(r) => (r.kind === 'file' ? [{ key: 'download', label: 'Herunterladen', icon: Download, onAction: () => void download(r) }] : [])}
        importPanel={
          writable ? (
            <div className="mb-4">
              <FileDrop compact hint="Dateien hier ablegen – sie werden verschlüsselt im Tresor gespeichert" isDisabled={uploading} onFiles={(f) => void uploadFiles(f)} />
            </div>
          ) : undefined
        }
        emptyTitle="Der Tresor ist leer."
        emptyDescription={writable ? 'Dateien einfach hierher ziehen.' : undefined}
        above={
          !own ? (
            <p role="status" className="mb-4 text-sm text-[var(--warning)]" data-testid="vault-admin-notice">
              Admin-Ansicht eines fremden Tresors – nur lesen, dieser Zugriff wird protokolliert.
            </p>
          ) : null
        }
        renderCard={(r) => (
          <div className="flex items-start gap-3">
            <span className="size-10 rounded-lg grid place-items-center bg-[var(--cmx-icon-tile)] text-[var(--accent)] shrink-0" aria-hidden>
              {r.kind === 'note' ? <StickyNote size={18} /> : <FileText size={18} />}
            </span>
            <div className="min-w-0">
              <div className="font-medium truncate">{r.label}</div>
              <div className="text-xs text-[var(--muted)]">
                {r.kind === 'file' ? formatBytes(r.sizeBytes) : 'Notiz'} · {fmt.dateTime(r.updatedAt)}
              </div>
            </div>
          </div>
        )}
      />
    </FileDropArea>
  );
}

type VaultRow = VaultItem & RecordMeta & { label: string };

/** Tresor als Listendienst für die gemeinsame Listenseite (persönlicher, kleiner Bestand). */
function vaultService(rows: () => VaultRow[], remove: (id: string, version?: number) => Promise<void>): ResourceService<VaultRow, never> {
  const text = (r: VaultRow, k: string): string =>
    k === 'title' ? r.label : k === 'kind' ? (r.kind === 'note' ? 'Notiz' : 'Datei') : k === 'size' ? String(r.sizeBytes ?? '') : k === 'updatedAt' ? r.updatedAt : k === 'createdAt' ? r.createdAt : String((r as unknown as Record<string, unknown>)[k] ?? '');
  return localListService<VaultRow>({ rows, text, search: (r) => r.label, sortValue: (r, k) => (k === 'size' ? (r.sizeBytes ?? -1) : text(r, k)), remove, what: 'Tresoreinträge' });
}
