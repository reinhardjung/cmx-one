import type { VaultItem } from '@cmx/contracts';
import {
  Button,
  ConfirmDialog,
  Dialog,
  Download,
  EmptyState,
  ErrorState,
  FileDrop,
  FileText,
  formatBytes,
  IconButton,
  LoadingState,
  Lock,
  notify,
  PageHeader,
  SelectField,
  ShieldCheck,
  StickyNote,
  TextArea,
  TextField,
  Trash2,
  useFormat,
} from '@cmx/core';
import { useState } from 'react';
import { useApp, useCan } from '../../app/context';
import { errorMessage, useLoad, useDraftBaseline } from '../../app/hooks';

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
  const { value, status, error, reload } = useLoad<VaultItem[]>(() => api.vault.list(own ? undefined : owner), [api, owner]);
  const [note, setNote] = useState<{ id?: string; version?: number; title: string; text: string } | null>(null);
  const [noteErr, setNoteErr] = useState<Record<string, string>>({});
  const noteBase = useDraftBaseline(note && { title: note.title, text: note.text });
  const showNote = (n: { id?: string; version?: number; title: string; text: string }) => {
    setNoteErr({});
    setNote(n);
    noteBase.mark({ title: n.title, text: n.text });
  };
  const [busy, setBusy] = useState(false);
  const [del, setDel] = useState<VaultItem | null>(null);
  const [uploading, setUploading] = useState(false);
  const writable = own && can('vault.write');

  const openNote = async (it: VaultItem) => {
    try {
      const n = await api.vault.getNote(it.id);
      showNote({ id: n.id, version: n.version, title: n.title, text: n.text });
    } catch (e) {
      notify.error('Notiz konnte nicht geöffnet werden', errorMessage(e));
    }
  };
  const saveNote = async () => {
    if (!note) return;
    setBusy(true);
    try {
      await api.vault.saveNote({ id: note.id, expectedVersion: note.version, data: { title: note.title, text: note.text } });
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
      const blob = await api.vault.download(it.id);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = it.title;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      notify.error('Download fehlgeschlagen', errorMessage(e));
    }
  };

  return (
    <div data-testid="page-vault">
      <PageHeader title="Tresor" badge={<Lock size={16} aria-hidden />} subtitle="Persönliche Notizen und Dateien, verschlüsselt gespeichert." />
      <div className="cmx-card p-4 mb-4 flex flex-wrap items-start gap-3 text-sm" data-testid="vault-info">
        <ShieldCheck size={18} className="mt-0.5 text-[var(--accent)]" aria-hidden />
        <p className="flex-1 min-w-60 text-[var(--muted)]">
          Einträge werden auf dem Server mit deinem persönlichen Schlüssel verschlüsselt. Lesen können nur du und Administratoren; jeder Zugriff eines Administrators wird protokolliert.
        </p>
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
      {!own ? (
        <p role="status" className="mb-4 text-sm text-[var(--warning)]" data-testid="vault-admin-notice">
          Admin-Ansicht eines fremden Tresors – nur lesen, dieser Zugriff wird protokolliert.
        </p>
      ) : null}
      {writable ? (
        <div className="grid gap-4 md:grid-cols-[auto_1fr] items-start mb-4">
          <Button variant="primary" icon={StickyNote} onPress={() => showNote({ title: '', text: '' })} data-testid="vault-new-note">
            Neue Notiz
          </Button>
          <FileDrop
            compact
            hint="Dateien hier ablegen – sie werden verschlüsselt im Tresor gespeichert"
            isDisabled={uploading}
            onFiles={async (files) => {
              setUploading(true);
              for (const f of files) {
                try {
                  await api.vault.upload(f);
                  notify.success('Im Tresor gespeichert', f.name);
                } catch (e) {
                  notify.error(`${f.name}`, errorMessage(e));
                }
              }
              setUploading(false);
              reload();
            }}
          />
        </div>
      ) : null}
      {status === 'loading' ? (
        <LoadingState />
      ) : status === 'error' || !value ? (
        <ErrorState message={error} onRetry={reload} />
      ) : value.length === 0 ? (
        <div className="cmx-card">
          <EmptyState title="Der Tresor ist leer." description={writable ? 'Lege eine Notiz an oder ziehe Dateien in das Feld oben.' : undefined} icon={Lock} />
        </div>
      ) : (
        <ul className="cmx-card divide-y divide-[var(--border)]" data-testid="vault-items">
          {value.map((it) => (
            <li key={it.id} className="flex items-center gap-3 px-4 py-3" data-testid="vault-item">
              {it.kind === 'note' ? <StickyNote size={18} aria-hidden /> : <FileText size={18} aria-hidden />}
              <button type="button" className="flex-1 min-w-0 text-left truncate font-medium hover:underline" onClick={() => void (it.kind === 'note' ? openNote(it) : download(it))}>
                {it.title}
              </button>
              <span className="text-xs text-[var(--muted)] whitespace-nowrap">
                {it.kind === 'file' ? `${formatBytes(it.sizeBytes)} · ` : 'Notiz · '}
                {fmt.dateTime(it.updatedAt)}
              </span>
              {it.kind === 'file' ? <IconButton icon={Download} label={`${it.title} herunterladen`} size="sm" onPress={() => void download(it)} /> : null}
              {own && can('vault.delete') ? <IconButton icon={Trash2} label={`${it.title} löschen`} size="sm" onPress={() => setDel(it)} /> : null}
            </li>
          ))}
        </ul>
      )}

      <Dialog
        open={!!note}
        onClose={() => setNote(null)}
        title={note?.id ? (own ? 'Notiz bearbeiten' : 'Notiz') : 'Neue Notiz'}
        onAdd={writable ? () => showNote({ title: '', text: '' }) : undefined}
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
            <TextField label="Titel" required value={note.title} onChange={(v) => setNote({ ...note, title: v })} error={noteErr.title} disabled={!own} data-testid="vault-note-title" />
            <TextArea label="Inhalt" rows={10} value={note.text} onChange={(v) => setNote({ ...note, text: v })} error={noteErr.text} disabled={!own} data-testid="vault-note-text" />
          </div>
        ) : null}
      </Dialog>
      <ConfirmDialog
        open={!!del}
        title="Tresoreintrag löschen?"
        message={`„${del?.title ?? ''}“ wird endgültig gelöscht und kann nicht wiederhergestellt werden.`}
        confirmLabel="Endgültig löschen"
        danger
        onClose={() => setDel(null)}
        onConfirm={async () => {
          try {
            await api.vault.remove(del!.id, del!.version);
            notify.success('Gelöscht');
          } catch (e) {
            notify.error('Löschen fehlgeschlagen', errorMessage(e));
          }
          setDel(null);
          reload();
        }}
      />
    </div>
  );
}
