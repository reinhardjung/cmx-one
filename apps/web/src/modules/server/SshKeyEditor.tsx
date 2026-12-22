import { parsePublicSshKey, type SshPublicKey, type SshPublicKeyInput } from '@cmx/contracts';
import { Copy, EditorHeader, ErrorState, ForbiddenState, FormGrid, IconButton, KeyRound, LoadingState, notify, SectionCard, TextField, Users } from '@cmx/core';
import { useRef, useState } from 'react';
import { useApp, useCan } from '../../app/context';
import { errorMessage } from '../../app/hooks';
import { href, navigate, useRoute } from '../../app/router';
import { EditorActions } from '../shared/EditorActions';
import { EditorAside } from '../shared/EditorAside';
import { ContactCard, UserField } from '../shared/fields';
import { useEditor } from '../shared/useEditor';

/** Öffentliche Schlüssel (.pub) aus Dateien anlegen – Liste (Ziehen, „+“) und Editor („+“). Private werden abgewiesen. */
export function useSshKeyUpload(onAdded: (k: SshPublicKey) => void) {
  const { api, session } = useApp();
  const [err, setErr] = useState('');
  const upload = async (files: File[]) => {
    setErr('');
    for (const f of files) {
      const text = await f.text();
      const parsed = parsePublicSshKey(text);
      if ('error' in parsed) {
        setErr(`${f.name}: ${parsed.error}`);
        continue;
      }
      try {
        const saved = await api.sshKeys.save({ data: { name: parsed.comment || f.name.replace(/\.pub$/, ''), fileName: f.name, publicKey: text.trim(), contactId: null, responsibleUserId: session.user.id } });
        notify.success('Schlüssel hinzugefügt', f.name);
        onAdded(saved);
      } catch (e) {
        setErr(errorMessage(e));
      }
    }
  };
  return { upload, err };
}

/**
 * SSH-Key auf eigener Seite (Regel 107). Der Schlüssel selbst ist fest: Typ und Fingerprint berechnet der Server;
 * ein anderer Schlüssel ist ein neuer Eintrag. Kein Duplizieren – derselbe Fingerprint ist nur einmal erlaubt.
 */
export function SshKeyEditor({ id }: { id: string }) {
  const { api } = useApp();
  const can = useCan();
  const route = useRoute();
  const mod = route.params.get('module') ?? 'server';
  const pickRef = useRef<HTMLInputElement>(null);
  const { upload, err } = useSshKeyUpload((k) => navigate(href(`keys/${k.id}`, mod), { force: true }));
  const ed = useEditor<SshPublicKey, SshPublicKeyInput>(api.sshKeys, id, () => ({ name: '', fileName: '', publicKey: '' }));
  const back = () => navigate(href('keys', mod));
  if (ed.status === 'loading') return <LoadingState rows={6} />;
  if (ed.status === 'forbidden') return <ForbiddenState what="diesen SSH-Key" />;
  if (ed.status === 'error' || !ed.record) return <ErrorState message={ed.loadError || 'SSH-Key nicht gefunden.'} onRetry={ed.reload} />;
  const ro = !can('sshkeys.write');
  const rec = ed.record;
  const d = ed.draft;
  const set = ed.update;
  return (
    <div className="pb-6" data-testid="sshkey-editor">
      <input
        ref={pickRef}
        type="file"
        accept=".pub,text/plain"
        className="sr-only"
        aria-label="Öffentlichen Schlüssel auswählen"
        tabIndex={-1}
        onChange={(e) => {
          const picked = Array.from(e.target.files ?? []);
          e.target.value = '';
          if (picked.length) void upload(picked);
        }}
      />
      <EditorHeader
        title={d.name || 'SSH-Key'}
        subtitle="SSH-Key"
        onAdd={ro ? undefined : () => pickRef.current?.click()}
        addLabel="Öffentlichen Schlüssel hinzufügen"
        extraActions={
          <EditorActions
            record={rec}
            noun="SSH-Key"
            readOnly={ro}
            canDelete={can('sshkeys.delete')}
            dirty={ed.dirty}
            onArchive={(rid, a) => api.sshKeys.setArchived(rid, a)}
            onRemove={(rid, v) => api.sshKeys.remove(rid, v)}
            onDuplicated={() => undefined}
            onDone={back}
            testIdPrefix="sshkey"
          />
        }
        dirty={ed.dirty}
        onBack={back}
        onCancel={() => (ed.dirty ? (ed.reset(), notify.info('Änderungen verworfen')) : back())}
        onSave={ro ? undefined : () => void ed.save()}
        saving={ed.saving}
      />
      {err ? <p role="alert" className="mb-3 text-sm text-[var(--danger)]" data-testid="sshkey-error">{err}</p> : null}
      <div className="grid gap-4 xl:grid-cols-[1fr_360px] items-start">
        <div className="space-y-4 min-w-0">
          <SectionCard title="SSH-Key" icon={KeyRound}>
            <FormGrid cols={2}>
              <TextField label="Name" required value={d.name} onChange={(v) => set({ name: v })} error={ed.fieldErrors.name} disabled={ro} data-testid="sshkey-name" />
              <TextField label="Dateiname" value={d.fileName} onChange={(v) => set({ fileName: v })} error={ed.fieldErrors.fileName} disabled={ro} data-testid="sshkey-filename" />
              <TextField label="Typ" value={rec.keyType} onChange={() => undefined} readOnly />
              <TextField label="Fingerprint" value={rec.fingerprint} onChange={() => undefined} readOnly data-testid="sshkey-fingerprint" />
            </FormGrid>
            <p className="cmx-label mt-3">Öffentlicher Schlüssel</p>
            <div className="flex items-start gap-2">
              <code className="block flex-1 min-w-0 break-all text-xs bg-[var(--default)] rounded-lg p-3" data-testid="sshkey-public">{rec.publicKey}</code>
              <IconButton icon={Copy} label="Kopieren" onPress={() => void navigator.clipboard?.writeText(rec.publicKey)} />
            </div>
          </SectionCard>
        </div>
        <EditorAside>
          <ContactCard value={d.contactId ?? null} onChange={(v) => set({ contactId: v })} disabled={ro} />
          <SectionCard title="Zuständig" icon={Users}>
            <UserField label="Verantwortlich" value={d.responsibleUserId ?? null} onChange={(v) => set({ responsibleUserId: v })} disabled={ro} />
          </SectionCard>
        </EditorAside>
      </div>
    </div>
  );
}
