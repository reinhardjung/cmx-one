import type { Credential, CredentialInput, Instance, Server } from '@cmx/contracts';
import { Checkbox, Copy, EditorHeader, ErrorState, Eye, EyeOff, ForbiddenState, FormGrid, IconButton, LoadingState, LockKeyhole, NotebookPen, notify, NumberField, SectionCard, SelectField, Share2, TextField, Users } from '@cmx/core';
import { useEffect, useState } from 'react';
import { useApp, useCan, useUserName } from '../../app/context';
import { errorMessage } from '../../app/hooks';
import { href, navigate, useRoute } from '../../app/router';
import { EditorActions } from '../shared/EditorActions';
import { EditorAside } from '../shared/EditorAside';
import { ContactCard, UserField } from '../shared/fields';
import { LightTextField } from '../shared/RichTextField';
import { useEditor } from '../shared/useEditor';
import { RecordLabel } from '../shared/RecordLabel';

/**
 * Zugangsdaten auf eigener Seite (Regel 107). Ändern darf nur der Besitzer; Freigegebene und Administration lesen.
 * Kontakt und Zuständig sind reine Zuordnungen und geben keinen Zugriff. Das Passwort steht nie im Datensatz: Es kommt
 * nur auf Abruf (Anzeigen/Kopieren), und jeder Abruf wird protokolliert.
 */
export function CredentialEditor({ id }: { id: string }) {
  const { api, session, users } = useApp();
  const can = useCan();
  const userName = useUserName();
  const route = useRoute();
  const mod = route.params.get('module') ?? 'server';
  const [servers, setServers] = useState<Server[]>([]);
  const [instances, setInstances] = useState<Instance[]>([]);
  const [revealed, setRevealed] = useState<string | null>(null);
  useEffect(() => {
    Promise.all([api.servers.list({ page: 1, pageSize: 500 }), api.instances.list({ page: 1, pageSize: 500 })]).then(
      ([s, i]) => (setServers(s.items), setInstances(i.items)),
      () => undefined,
    );
  }, [api]);
  const ed = useEditor<Credential, CredentialInput>(api.credentials, id, () => ({ title: '', serverId: null, instanceId: null, username: '', address: '', port: null, notes: '', contactId: null, responsibleUserId: session.user.id, sharedWithUserIds: [] }));
  const back = () => navigate(href('credentials', mod));
  if (ed.status === 'loading') return <LoadingState rows={6} />;
  if (ed.status === 'forbidden') return <ForbiddenState what="diese Zugangsdaten" />;
  if (ed.status === 'error') return <ErrorState message={ed.loadError} onRetry={ed.reload} />;
  const rec = ed.record;
  const d = ed.draft;
  const set = ed.update;
  const write = can('credentials.write');
  const ro = !write || (rec !== null && !rec.canEdit);
  const reveal = async () => {
    if (!rec) return;
    if (revealed !== null) return setRevealed(null);
    try {
      setRevealed((await api.credentials.reveal(rec.id, 'show')).password);
    } catch (e) {
      notify.error('Anzeigen fehlgeschlagen', errorMessage(e));
    }
  };
  const copy = async () => {
    if (!rec) return;
    try {
      const { password } = await api.credentials.reveal(rec.id, 'copy');
      await navigator.clipboard?.writeText(password);
      notify.success('Passwort kopiert', 'Der Abruf wurde protokolliert.');
    } catch (e) {
      notify.error('Kopieren fehlgeschlagen', errorMessage(e));
    }
  };
  const targetValue = d.serverId ? `s:${d.serverId}` : d.instanceId ? `i:${d.instanceId}` : null;
  const others = users.filter((u) => u.id !== (rec?.ownerUserId ?? session.user.id));
  return (
    <div className="pb-6" data-testid="credential-editor">
      <EditorHeader
        title={d.title || (ed.isNew ? 'Neue Zugangsdaten' : 'Zugangsdaten')}
        subtitle={rec ? <span data-testid="credential-owner">{`Besitzer: ${userName(rec.ownerUserId)}${rec.canEdit ? '' : ' · nur lesen'}`}</span> : 'Zugangsdaten'}
        onAdd={write ? (ed.isNew ? ed.reset : () => navigate(href('credentials/new', mod), { force: true })) : undefined}
        addLabel="Zugangsdaten: neu anlegen"
        extraActions={
          <EditorActions
            record={rec}
            noun="Zugangsdaten"
            readOnly={ro}
            canDelete={can('credentials.delete') && !ro}
            dirty={ed.dirty}
            onDuplicate={(rid) => api.credentials.duplicate(rid)}
            onArchive={(rid, a) => api.credentials.setArchived(rid, a)}
            onRemove={(rid, v) => api.credentials.remove(rid, v)}
            onDuplicated={(nid) => navigate(href(`credentials/${nid}`, mod))}
            onDone={back}
            testIdPrefix="credential"
          />
        }
        dirty={ed.dirty}
        onBack={back}
        onCancel={() => (ed.dirty ? (ed.reset(), notify.info('Änderungen verworfen')) : back())}
        onSave={
          ro
            ? undefined
            : async () => {
                const s = await ed.save();
                if (!s) return;
                setRevealed(null);
                if (ed.isNew) navigate(href(`credentials/${s.id}`, mod), { replace: true });
              }
        }
        saving={ed.saving}
      />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_360px] items-start">
        <div className="space-y-4 min-w-0">
          <SectionCard title="Zugangsdaten" icon={LockKeyhole}>
            <FormGrid cols={2}>
              <TextField label="Bezeichnung" required value={d.title} onChange={(v) => set({ title: v })} error={ed.fieldErrors.title} disabled={ro} data-testid="credential-title" />
              <SelectField
                label={<RecordLabel kind={d.instanceId ? 'instance' : 'server'} id={d.instanceId ?? d.serverId}>Server / Instanz</RecordLabel>}
                aria-label="Server / Instanz"
                value={targetValue}
                onChange={(v) => set({ serverId: v?.startsWith('s:') ? v.slice(2) : null, instanceId: v?.startsWith('i:') ? v.slice(2) : null })}
                options={[...servers.map((s) => ({ value: `s:${s.id}`, label: `Server · ${s.name}` })), ...instances.map((i) => ({ value: `i:${i.id}`, label: `Instanz · ${i.name}` }))]}
                error={ed.fieldErrors.instanceId}
                isDisabled={ro}
                data-testid="credential-target"
              />
              <TextField label="Adresse (URL/Host)" value={d.address} onChange={(v) => set({ address: v })} error={ed.fieldErrors.address} disabled={ro} data-testid="credential-address" />
              <NumberField label="Port" value={d.port} onChange={(v) => set({ port: v })} error={ed.fieldErrors.port} disabled={ro} />
              <TextField label="Benutzername" className={rec?.hasPassword && !ro ? 'sm:col-span-2' : undefined} value={d.username} onChange={(v) => set({ username: v })} error={ed.fieldErrors.username} disabled={ro} autoComplete="off" data-testid="credential-username" />
              {rec?.hasPassword ? (
                <TextField
                  label="Passwort"
                  value={revealed ?? '••••••••••••'}
                  onChange={() => undefined}
                  readOnly
                  data-testid="credential-password-view"
                  endContent={
                    <span className="flex">
                      <IconButton icon={revealed !== null ? EyeOff : Eye} label={revealed !== null ? 'Passwort verbergen' : 'Passwort anzeigen (wird protokolliert)'} size="sm" onPress={() => void reveal()} tooltip={false} data-testid="credential-reveal" />
                      <IconButton icon={Copy} label="Passwort kopieren (wird protokolliert)" size="sm" onPress={() => void copy()} tooltip={false} />
                    </span>
                  }
                />
              ) : null}
              {!ro ? (
                <TextField
                  label={rec?.hasPassword ? 'Neues Passwort' : 'Passwort'}
                  type="password"
                  autoComplete="new-password"
                  hint={rec?.hasPassword ? 'Leer lassen, um das bisherige Passwort zu behalten.' : undefined}
                  value={d.password ?? ''}
                  // leer = Feld weglassen: das bisherige Passwort bleibt, und der Eintrag gilt nicht als geändert
                  onChange={(v) => set({ password: v || undefined })}
                  error={ed.fieldErrors.password}
                  data-testid="credential-password"
                />
              ) : null}
            </FormGrid>
          </SectionCard>
          <SectionCard title="Notiz" icon={NotebookPen}>
            <LightTextField label={undefined} aria-label="Notiz" rows={4} value={d.notes} onChange={(v) => set({ notes: v })} error={ed.fieldErrors.notes} disabled={ro} data-testid="credential-notes" />
          </SectionCard>
        </div>
        <EditorAside>
          <SectionCard title="Zuständig" icon={Users}>
            <UserField label="Verantwortlich" value={d.responsibleUserId ?? null} onChange={(v) => set({ responsibleUserId: v })} disabled={ro} />
            {!ro ? <p className="mt-2 text-xs text-[var(--muted)]">Gibt keinen Zugriff auf das Passwort – dafür „Freigeben für“.</p> : null}
          </SectionCard>
          <ContactCard value={d.contactId ?? null} onChange={(v) => set({ contactId: v })} disabled={ro} />
          {!ro ? (
            <SectionCard title="Freigeben für (nur lesen)" icon={Share2}>
              <div data-testid="credential-shares">
                {others.length ? (
                  <div className="grid justify-items-start gap-1">
                    {others.map((u) => (
                      <Checkbox
                        key={u.id}
                        label={u.displayName}
                        checked={d.sharedWithUserIds.includes(u.id)}
                        onChange={(v) => set({ sharedWithUserIds: v ? [...d.sharedWithUserIds, u.id] : d.sharedWithUserIds.filter((x) => x !== u.id) })}
                      />
                    ))}
                  </div>
                ) : (
                  <p className="text-sm text-[var(--muted)]">Keine weiteren Benutzer vorhanden.</p>
                )}
                {ed.fieldErrors.sharedWithUserIds ? <p className="text-sm text-[var(--danger)] mt-1">{ed.fieldErrors.sharedWithUserIds}</p> : null}
              </div>
            </SectionCard>
          ) : null}
        </EditorAside>
      </div>
    </div>
  );
}
