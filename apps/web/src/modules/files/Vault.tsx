import { decryptE2EBytes, decryptE2EText, encryptE2EBytes, encryptE2EText, type ListQuery, type ListResult, type RecordMeta, type ResourceService, type VaultItem } from '@cmx/contracts';
import {
  Button,
  Checkbox,
  KeyRound,
  Dialog,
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
  TextArea,
  TextField,
  useFormat,
  type ColumnDef,
} from '@cmx/core';
import { useMemo, useRef, useState } from 'react';
import { useApp, useCan } from '../../app/context';
import { errorMessage, useLoad, useDraftBaseline } from '../../app/hooks';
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
  const isAdmin = session.user.role === 'admin';
  const [owner, setOwner] = useState<string>(session.user.id);
  const own = owner === session.user.id;
  const { value, reload } = useLoad<VaultItem[]>(() => api.vault.list(own ? undefined : owner), [api, owner]);
  const [note, setNote] = useState<{ id?: string; version?: number; title: string; text: string; e2e?: boolean } | null>(null);
  // Ende-zu-Ende (Entscheid 01.12.2026): nur entsperrt lesbar, Verschlüsselung im Browser
  const e2eKey = useE2EKey();
  const titleOf = useE2ETitles(value);
  const [e2eFiles, setE2eFiles] = useState(true);
  const [noteErr, setNoteErr] = useState<Record<string, string>>({});
  const noteBase = useDraftBaseline(note && { title: note.title, text: note.text });
  const showNote = (n: { id?: string; version?: number; title: string; text: string; e2e?: boolean }) => {
    setNoteErr({});
    setNote(n);
    noteBase.mark({ title: n.title, text: n.text });
  };
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const writable = own && can('vault.write');

  const openNote = async (it: VaultItem) => {
    try {
      const n = await api.vault.getNote(it.id);
      if (n.e2e) {
        if (!e2eKey) return notify.info('Verschlüsselte Notiz', 'Bitte zuerst den Ende-zu-Ende-Tresor entsperren.');
        return showNote({ id: n.id, version: n.version, title: await decryptE2EText(e2eKey, n.title, 'title'), text: await decryptE2EText(e2eKey, n.text, 'text'), e2e: true });
      }
      showNote({ id: n.id, version: n.version, title: n.title, text: n.text });
    } catch (e) {
      notify.error('Notiz konnte nicht geöffnet werden', errorMessage(e));
    }
  };
  const saveNote = async () => {
    if (!note) return;
    setBusy(true);
    try {
      if (note.e2e) {
        if (!e2eKey) throw new Error('Der Ende-zu-Ende-Tresor ist gesperrt.');
        if (!note.title.trim()) return setNoteErr({ title: 'Titel ist erforderlich.' });
        await api.vault.saveNote({
          id: note.id,
          expectedVersion: note.version,
          data: { title: await encryptE2EText(e2eKey, note.title.trim(), 'title'), text: await encryptE2EText(e2eKey, note.text, 'text'), e2e: true },
        });
      } else await api.vault.saveNote({ id: note.id, expectedVersion: note.version, data: { title: note.title, text: note.text } });
      notify.success('Gespeichert');
      setNote(null);
      reload();
    } catch (e) {
      const fe = (e as { fieldErrors?: { field: string; message: string }[] }).fieldErrors ?? [];
      setNoteErr(Object.fromEntries(fe.map((f) => [f.field, f.message])));
      notify.error('Speichern fehlgeschlagen', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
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
          await api.vault.upload(new File([enc as BlobPart], 'verschluesselt.cmxe2e', { type: 'application/octet-stream' }), undefined, undefined, {
            e2eTitle: await encryptE2EText(e2eKey, f.name, 'title'),
          });
          notify.success('Ende-zu-Ende verschlüsselt gespeichert', f.name);
        } else {
          await api.vault.upload(f);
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
  rows.current = (value ?? []).map((it) => ({ ...it, label: titleOf(it), createdBy: it.ownerUserId, updatedBy: it.ownerUserId, deletedAt: null, archived: false }));
  const signature = rows.current.map((r) => `${r.id}:${r.version}:${r.label}`).join('|');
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
        <span className="inline-flex items-center gap-2 min-w-0">
          {r.kind === 'note' ? <StickyNote size={16} className="text-[var(--muted)] shrink-0" aria-hidden /> : <FileText size={16} className="text-[var(--muted)] shrink-0" aria-hidden />}
          <span className={`truncate${r.e2e && !e2eKey ? ' italic text-[var(--muted)]' : ''}`}>{r.label}</span>
          {r.e2e ? (
            <span title="Ende-zu-Ende verschlüsselt" data-testid="vault-item-e2e">
              <KeyRound size={14} className="text-[var(--accent)]" aria-label="Ende-zu-Ende verschlüsselt" />
            </span>
          ) : null}
        </span>
      ),
    },
    { key: 'kind', label: 'Art', width: 110, render: (r) => (r.kind === 'note' ? 'Notiz' : 'Datei') },
    { key: 'size', label: 'Grösse', width: 110, filter: 'none', render: (r) => (r.kind === 'file' ? formatBytes(r.sizeBytes) : '–') },
    { key: 'updatedAt', label: 'Geändert', width: 170, filter: 'date', render: (r) => fmt.dateTime(r.updatedAt) },
    { key: 'createdAt', label: 'Angelegt', width: 170, filter: 'date', render: (r) => fmt.dateTime(r.createdAt) },
  ];
  const stateTile: OverviewTileDef = {
    key: 'state',
    label: 'Tresorstatus',
    icon: ShieldCheck,
    render: () => <p className="text-sm">{e2eKey ? 'Entsperrt – Ende-zu-Ende-Einträge werden ausschliesslich auf deinem Gerät entschlüsselt.' : 'Normale Einträge sind serverseitig verschlüsselt; Ende-zu-Ende-Einträge erst nach dem Entsperren lesbar.'}</p>,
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
        onOpen={(r) => void (r.kind === 'note' ? openNote(r) : download(r))}
        onNew={writable ? () => showNote({ title: '', text: '', e2e: !!e2eKey }) : undefined}
        headerBadge={<Lock size={16} aria-hidden />}
        overview={(defaults) => [stateTile, ...defaults]}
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
        emptyDescription={writable ? 'Mit „+“ eine Notiz anlegen oder Dateien einfach hierher ziehen.' : undefined}
        above={
          <div className="space-y-4 mb-4">
            <div className="cmx-card p-4 flex flex-wrap items-center gap-3 text-sm" data-testid="vault-info">
              <ShieldCheck size={18} className="text-[var(--accent)]" aria-hidden />
              <p className="flex-1 min-w-60 text-[var(--muted)]">
                Einträge werden auf dem Server mit deinem persönlichen Schlüssel verschlüsselt. Lesen können nur du und Administratoren; jeder Zugriff eines Administrators wird protokolliert.
              </p>
              {e2eKey && writable ? <Checkbox label="Dateien Ende-zu-Ende verschlüsseln" checked={e2eFiles} onChange={setE2eFiles} data-testid="vault-e2e-files" /> : null}
              {isAdmin ? (
                <SelectField
                  aria-label="Tresor von"
                  className="w-60"
                  value={owner}
                  onChange={(v) => v && setOwner(v)}
                  options={users.map((u) => ({ value: u.id, label: u.id === session.user.id ? `${u.displayName} (ich)` : u.displayName }))}
                  data-testid="vault-owner"
                />
              ) : null}
            </div>
            {own ? <VaultE2EPanel writable={writable} onChanged={reload} /> : null}
            {!own ? (
              <p role="status" className="text-sm text-[var(--warning)]" data-testid="vault-admin-notice">
                Admin-Ansicht eines fremden Tresors – nur lesen, dieser Zugriff wird protokolliert.
              </p>
            ) : null}
          </div>
        }
        renderCard={(r) => (
          <div className="flex items-start gap-3">
            <span className="size-10 rounded-lg grid place-items-center bg-[var(--cmx-icon-tile)] text-[var(--accent)] shrink-0" aria-hidden>
              {r.kind === 'note' ? <StickyNote size={18} /> : <FileText size={18} />}
            </span>
            <div className="min-w-0">
              <div className="font-medium truncate">{r.label}</div>
              <div className="text-xs text-[var(--muted)]">
                {r.kind === 'file' ? formatBytes(r.sizeBytes) : 'Notiz'} · {fmt.date(r.updatedAt.slice(0, 10))}
              </div>
            </div>
          </div>
        )}
      />
        <Dialog
          open={!!note}
          onClose={() => setNote(null)}
          title={note?.id ? (own ? 'Notiz bearbeiten' : 'Notiz') : 'Neue Notiz'}
          onAdd={writable ? () => showNote({ title: '', text: '', e2e: !!e2eKey }) : undefined}
          addLabel="Notiz: neu anlegen"
          dirty={noteBase.dirty}
          size="lg"
          testId="vault-note-dialog"
          footer={
            own ? (
              <>
                <Button onPress={() => setNote(null)}>Abbrechen</Button>
                <Button variant="primary" isPending={busy} onPress={() => void saveNote()} data-testid="vault-note-save">
                  Speichern
                </Button>
              </>
            ) : (
              <Button onPress={() => setNote(null)}>Schliessen</Button>
            )
          }
        >
          {note ? (
            <div className="space-y-3">
              {note.e2e ? (
                <p className="text-sm flex items-center gap-2 text-[var(--accent)]" data-testid="vault-note-e2e">
                  <KeyRound size={14} aria-hidden /> Ende-zu-Ende verschlüsselt – nur mit deiner Passphrase lesbar.
                </p>
              ) : null}
              {!note.id && e2eKey ? <Checkbox label="Ende-zu-Ende verschlüsseln" checked={!!note.e2e} onChange={(v) => setNote({ ...note, e2e: v })} data-testid="vault-note-e2e-toggle" /> : null}
              <TextField label="Titel" required value={note.title} onChange={(v) => setNote({ ...note, title: v })} error={noteErr.title} disabled={!own} data-testid="vault-note-title" />
              <TextArea label="Inhalt" rows={10} value={note.text} onChange={(v) => setNote({ ...note, text: v })} error={noteErr.text} disabled={!own} data-testid="vault-note-text" />
            </div>
          ) : null}
        </Dialog>
    </FileDropArea>
  );
}

type VaultRow = VaultItem & RecordMeta & { label: string };

/** Tresor als Listendienst für die gemeinsame Listenseite: Filter, Suche, Sortierung und Seiten im Browser (persönlicher, kleiner Bestand). */
function vaultService(rows: () => VaultRow[], remove: (id: string, version?: number) => Promise<void>): ResourceService<VaultRow, never> {
  const text = (r: VaultRow, k: string): string =>
    k === 'title' ? r.label : k === 'kind' ? (r.kind === 'note' ? 'Notiz' : 'Datei') : k === 'size' ? String(r.sizeBytes ?? '') : k === 'updatedAt' ? r.updatedAt : k === 'createdAt' ? r.createdAt : String((r as unknown as Record<string, unknown>)[k] ?? '');
  const unsupported = () => Promise.reject(new Error('Für Tresoreinträge nicht verfügbar.'));
  return {
    async list(q: ListQuery): Promise<ListResult<VaultRow>> {
      const norm = (v: string) => v.toLocaleLowerCase('de-CH');
      const match = (r: VaultRow, k: string, v: string) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? text(r, k).startsWith(v) : norm(text(r, k)).includes(norm(v)));
      const filters = Object.entries(q.filters ?? {}).filter(([, v]) => v);
      const or = new Set(q.orFilters ?? []);
      let items = rows().filter((r) => {
        const and = filters.filter(([k]) => !or.has(k));
        const any = filters.filter(([k]) => or.has(k));
        return and.every(([k, v]) => match(r, k, v)) && (!any.length || any.some(([k, v]) => match(r, k, v))) && (!q.search || norm(r.label).includes(norm(q.search)));
      });
      if (q.sort) {
        const { field, direction } = q.sort;
        const val = (r: VaultRow) => (field === 'size' ? (r.sizeBytes ?? -1) : text(r, field));
        items = [...items].sort((a, b) => {
          const x = val(a);
          const y = val(b);
          const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'de-CH', { numeric: true });
          return direction === 'desc' ? -c : c;
        });
      }
      const start = (q.page - 1) * q.pageSize;
      return { items: items.slice(start, start + q.pageSize), total: items.length, page: q.page, pageSize: q.pageSize };
    },
    async get(id) {
      const r = rows().find((x) => x.id === id);
      if (!r) throw new Error('Eintrag nicht gefunden.');
      return r;
    },
    save: unsupported,
    remove,
    restore: unsupported,
    setArchived: unsupported,
    duplicate: unsupported,
  };
}
