import { ApiError, decryptE2EText, encryptE2EText, type RecordMeta, type VaultNote } from '@cmx/contracts';
import { Checkbox, EditorHeader, ErrorState, ForbiddenState, KeyRound, LoadingState, notify, SectionCard, ShieldCheck, StickyNote, TextField } from '@cmx/core';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useApp, useCan, useUserName } from '../../app/context';
import { href, navigate, useRoute } from '../../app/router';
import { EditorActions } from '../shared/EditorActions';
import { EditorAside } from '../shared/EditorAside';
import { LightTextField } from '../shared/RichTextField';
import { useEditor } from '../shared/useEditor';
import { useE2EKey, VaultE2EPanel } from './vaultE2E';

type NoteRecord = VaultNote & RecordMeta;
interface NoteDraft {
  title: string;
  text: string;
  e2e?: boolean;
}

/**
 * Tresor-Notiz auf eigener Seite (Regel 111). Zugriff wie bisher: Lesen Besitzer und Administration (protokolliert),
 * ändern nur der Besitzer. Ende-zu-Ende-Notizen werden nur im Browser ver- und entschlüsselt; Klartext verlässt ihn nie.
 */
export function VaultNoteEditor({ id }: { id: string }) {
  const { api, session } = useApp();
  const can = useCan();
  const userName = useUserName();
  const route = useRoute();
  const mod = route.params.get('module') ?? 'meeting';
  const folder = route.params.get('folder');
  const owner = route.params.get('owner');
  const keep: Record<string, string> = { ...(owner ? { owner } : {}), ...(folder ? { folder } : {}) };
  const key = useE2EKey();
  const keyRef = useRef(key);
  keyRef.current = key;
  const [locked, setLocked] = useState(false);
  const service = useMemo(() => {
    const open = async (n: VaultNote): Promise<NoteRecord> => {
      let { title, text } = n;
      if (n.e2e) {
        const k = keyRef.current;
        setLocked(!k);
        if (!k) throw new ApiError('validation', 'Der Ende-zu-Ende-Tresor ist gesperrt.');
        [title, text] = await Promise.all([decryptE2EText(k, title, 'title'), decryptE2EText(k, text, 'text')]);
      }
      return { ...n, title, text, e2e: !!n.e2e, createdBy: n.ownerUserId, updatedBy: n.ownerUserId, deletedAt: null, archived: false };
    };
    return {
      get: async (rid: string) => open(await api.vault.getNote(rid)),
      save: async ({ id: rid, expectedVersion, data }: { id?: string; expectedVersion?: number; data: NoteDraft }) => {
        let { title, text } = data;
        if (data.e2e) {
          const k = keyRef.current;
          if (!k) throw new ApiError('validation', 'Der Ende-zu-Ende-Tresor ist gesperrt.');
          if (!title.trim()) throw new ApiError('validation', 'Titel ist erforderlich.', [{ field: 'title', message: 'Titel ist erforderlich.' }]);
          [title, text] = await Promise.all([encryptE2EText(k, title.trim(), 'title'), encryptE2EText(k, text, 'text')]);
        }
        const saved = await api.vault.saveNote({ id: rid, expectedVersion, data: data.e2e ? { title, text, e2e: true } : { title, text } });
        if (!rid && folder) await api.vault.folders.move([saved.id], folder).catch(() => notify.error('Notiz gespeichert, aber nicht in den Ordner verschoben'));
        return open(saved);
      },
    };
  }, [api, folder]);
  const ed = useEditor<NoteRecord, NoteDraft>(service, id, () => ({ title: '', text: '', e2e: !!keyRef.current }));
  const { reload } = ed;
  // nach dem Entsperren die Notiz laden
  useEffect(() => {
    if (key && locked) reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const back = () => navigate(href('vault', mod, keep));
  if (ed.status === 'loading') return <LoadingState rows={6} />;
  if (ed.status === 'forbidden') return <ForbiddenState what="diese Notiz" />;
  if (ed.status === 'error' && locked)
    return (
      <div className="pb-6" data-testid="vault-note-locked">
        <EditorHeader title="Verschlüsselte Notiz" subtitle="Bitte zuerst den Ende-zu-Ende-Tresor entsperren." onBack={back} onCancel={back} />
        <SectionCard title="Verschlüsselung" icon={ShieldCheck}>
          <VaultE2EPanel bare writable={can('vault.write')} onChanged={() => undefined} />
        </SectionCard>
      </div>
    );
  if (ed.status === 'error') return <ErrorState message={ed.loadError} onRetry={ed.reload} />;
  const rec = ed.record;
  const own = !rec || rec.ownerUserId === session.user.id;
  const ro = !own || !can('vault.write');
  const d = ed.draft;
  const set = ed.update;
  return (
    <div className="pb-6" data-testid="vault-note-editor">
      <EditorHeader
        title={d.title || (ed.isNew ? 'Neue Notiz' : 'Notiz')}
        subtitle={own ? 'Tresor' : `Tresor von ${userName(rec.ownerUserId)} · nur lesen, dieser Zugriff wird protokolliert`}
        onAdd={ro ? undefined : ed.isNew ? ed.reset : () => navigate(href('vault/new', mod, keep), { force: true })}
        addLabel="Notiz: neu anlegen"
        extraActions={
          <EditorActions
            record={rec}
            noun="Notiz"
            readOnly={ro}
            canDelete={can('vault.delete') && !ro}
            dirty={ed.dirty}
            onRemove={(rid, v) => api.vault.remove(rid, v)}
            onDuplicated={() => undefined}
            onDone={back}
            permanent={{ label: 'Endgültig löschen', question: 'Notiz endgültig löschen?', message: 'Die Notiz wird sofort gelöscht und lässt sich nicht wiederherstellen.', done: 'Notiz gelöscht' }}
            testIdPrefix="vault-note"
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
                if (s && ed.isNew) navigate(href(`vault/${s.id}`, mod, keep), { replace: true });
              }
        }
        saving={ed.saving}
      />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_360px] items-start">
        <SectionCard title="Notiz" icon={StickyNote}>
          <div className="space-y-3">
            <TextField label="Titel" required value={d.title} onChange={(v) => set({ title: v })} error={ed.fieldErrors.title} disabled={ro} data-testid="vault-note-title" />
            <LightTextField label="Inhalt" rows={14} value={d.text} onChange={(v) => set({ text: v })} error={ed.fieldErrors.text} disabled={ro} data-testid="vault-note-text" />
          </div>
        </SectionCard>
        <EditorAside>
          <SectionCard title="Verschlüsselung" icon={ShieldCheck}>
            {d.e2e ? (
              <p className="text-sm flex items-start gap-2 text-[var(--accent)]" data-testid="vault-note-e2e">
                <KeyRound size={14} className="mt-0.5 shrink-0" aria-hidden /> Ende-zu-Ende verschlüsselt – nur mit deiner Passphrase lesbar.
              </p>
            ) : (
              <p className="text-sm text-[var(--muted)]">Auf dem Server verschlüsselt. Lesen können nur der Besitzer und Administratoren; jeder Zugriff eines Administrators wird protokolliert.</p>
            )}
            {ed.isNew && key ? (
              <div className="mt-3">
                <Checkbox label="Ende-zu-Ende verschlüsseln" checked={!!d.e2e} onChange={(v) => set({ e2e: v })} data-testid="vault-note-e2e-toggle" />
              </div>
            ) : null}
          </SectionCard>
        </EditorAside>
      </div>
    </div>
  );
}
