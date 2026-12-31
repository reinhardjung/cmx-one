import { ApiError, type ReceiptInbox, type ReceiptInboxInput, type RecordMeta } from '@cmx/contracts';
import { Checkbox, EditorHeader, ErrorState, FormGrid, Inbox, LoadingState, notify, SectionCard, SelectField, Server, Settings, TextField, useFormat, Users } from '@cmx/core';
import { useEffect, useMemo, useState } from 'react';
import { useApp } from '../../app/context';
import { href, navigate, useRoute } from '../../app/router';
import { useBackToSettings } from '../shared/backTo';
import { EditorActions } from '../shared/EditorActions';
import { EditorAside } from '../shared/EditorAside';
import { UserField } from '../shared/fields';
import { useEditor } from '../shared/useEditor';

type InboxRecord = ReceiptInbox & RecordMeta;
type Draft = Omit<ReceiptInboxInput, 'expectedVersion'>;

/** Postfach für den Belegeingang auf eigener Seite (Regel 111 und 133), geöffnet aus Einstellungen → Belege. Nur Administration. */
export function ReceiptInboxEditor({ id }: { id: string }) {
  const { api, session } = useApp();
  const fmt = useFormat();
  const mod = useRoute().params.get('module') ?? 'start';
  const { back, extra } = useBackToSettings('receipts');
  const service = useMemo(
    () => ({
      get: async (rid: string) => {
        const b = (await api.receiptInboxes.list()).find((x) => x.id === rid);
        if (!b) throw new ApiError('not_found', 'Postfach nicht gefunden.');
        return b as InboxRecord;
      },
      save: async ({ id: rid, expectedVersion, data }: { id?: string; expectedVersion?: number; data: Draft }) => {
        const { label, enabled, imapHost, imapPort, imapTls, imapFolder, username, password, responsibleUserId } = data;
        return (await api.receiptInboxes.save(rid ?? null, { label: label.trim() || username.trim(), enabled, imapHost, imapPort, imapTls, imapFolder, username, password, responsibleUserId, expectedVersion: expectedVersion ?? 0 })) as InboxRecord;
      },
    }),
    [api],
  );
  const ed = useEditor<InboxRecord, Draft>(service, id, () => ({ label: '', enabled: true, imapHost: '', imapPort: 993, imapTls: 'imaps', imapFolder: 'INBOX', username: '', responsibleUserId: session.user.id }));
  // Vorschlag: der eigene Mailserver, solange nichts eingegeben ist
  const [own, setOwn] = useState<{ imapHost: string; imapPort: number } | null>(null);
  useEffect(() => void (id === 'new' && api.receiptInboxes.defaults().then(setOwn, () => undefined)), [api, id]);
  useEffect(() => {
    if (own?.imapHost && ed.status === 'ready' && ed.isNew && !ed.draft.imapHost && !ed.dirty) ed.update({ imapHost: own.imapHost, imapPort: own.imapPort });
    // nur einmal, wenn der Vorschlag eintrifft
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [own, ed.status]);
  if (ed.status === 'loading') return <LoadingState rows={6} />;
  if (ed.status !== 'ready') return <ErrorState message={ed.loadError} onRetry={ed.reload} />;
  const rec = ed.record;
  const d = ed.draft;
  const set = ed.update;
  return (
    <div className="pb-6" data-testid="receipt-inbox-editor">
      <EditorHeader
        title={d.label || (ed.isNew ? 'Neues Postfach' : 'Postfach')}
        subtitle={rec?.lastPollAt ? `Belegeingang · zuletzt geprüft ${fmt.dateTime(rec.lastPollAt)}` : 'Belegeingang'}
        onAdd={ed.isNew ? ed.reset : () => navigate(href('receipt-inboxes/new', mod, extra), { force: true })}
        addLabel="Postfach: neu anlegen"
        extraActions={
          <EditorActions
            record={rec}
            noun="Postfach"
            readOnly={false}
            canDelete
            dirty={ed.dirty}
            onRemove={(rid) => api.receiptInboxes.remove(rid)}
            onDuplicated={() => undefined}
            onDone={back}
            permanent={{ label: 'Postfach entfernen', question: 'Postfach entfernen?', message: 'Neue Belege aus diesem Postfach werden nicht mehr übernommen. Vorhandene Belege, Dateien und Mails bleiben.', done: 'Postfach entfernt' }}
            testIdPrefix="receipt-inbox"
          />
        }
        dirty={ed.dirty}
        onBack={back}
        onCancel={() => (ed.dirty ? (ed.reset(), notify.info('Änderungen verworfen')) : back())}
        onSave={async () => {
          const s = await ed.save();
          if (s && ed.isNew) navigate(href(`receipt-inboxes/${s.id}`, mod, extra), { replace: true });
        }}
        saving={ed.saving}
      />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_360px] items-start">
        <div className="space-y-4 min-w-0">
          <SectionCard title="Postfach" icon={Inbox}>
            <FormGrid cols={2}>
              <TextField label="E-Mail-Adresse oder Benutzername" required value={d.username} onChange={(v) => set({ username: v })} autoComplete="off" error={ed.fieldErrors.username} placeholder="belege@example.ch" data-testid="receipt-inbox-user" />
              <TextField
                label="Passwort"
                required={ed.isNew}
                type="password"
                autoComplete="new-password"
                value={d.password ?? ''}
                onChange={(v) => set({ password: v || undefined })}
                error={ed.fieldErrors.password}
                placeholder={rec?.passwordConfigured ? 'Gespeichert – leer lassen zum Beibehalten' : ''}
                data-testid="receipt-inbox-password"
              />
              <TextField label="Bezeichnung" value={d.label} onChange={(v) => set({ label: v })} error={ed.fieldErrors.label} placeholder="Leer = E-Mail-Adresse" className="sm:col-span-2" data-testid="receipt-inbox-label" />
            </FormGrid>
            {rec?.lastError ? (
              <p role="alert" className="mt-3 text-sm text-[var(--danger)]">
                {rec.lastError}
              </p>
            ) : null}
          </SectionCard>
          <SectionCard title="Server" icon={Server}>
            <FormGrid cols={4}>
              <TextField label="IMAP-Server" required value={d.imapHost} onChange={(v) => set({ imapHost: v })} error={ed.fieldErrors.imapHost} data-testid="receipt-inbox-host" className="col-span-2" />
              <TextField label="Port" type="number" value={String(d.imapPort)} onChange={(v) => set({ imapPort: Number(v) })} error={ed.fieldErrors.imapPort} />
              <SelectField
                label="Verschlüsselung"
                required
                value={d.imapTls}
                onChange={(v) => v && set({ imapTls: v, imapPort: v === 'imaps' ? 993 : 143 })}
                options={[
                  { value: 'imaps', label: 'IMAPS' },
                  { value: 'starttls', label: 'STARTTLS' },
                ]}
              />
              <TextField label="Ordner" value={d.imapFolder} onChange={(v) => set({ imapFolder: v })} error={ed.fieldErrors.imapFolder} className="col-span-2" />
            </FormGrid>
            <p className="mt-3 text-xs text-[var(--muted)]">Beim Speichern wird die Verbindung geprüft. Übernommen werden Belege, die danach eintreffen. Die Mails werden nur gelesen, das Passwort wird verschlüsselt gespeichert und nie angezeigt.</p>
          </SectionCard>
        </div>
        <EditorAside>
          <SectionCard title="Zuständig" icon={Users}>
            <UserField label="Verantwortlich" value={d.responsibleUserId} onChange={(v) => set({ responsibleUserId: v })} error={ed.fieldErrors.responsibleUserId} />
            <p className="mt-2 text-xs text-[var(--muted)]">Erhält eine Meldung zu jedem neuen Beleg.</p>
          </SectionCard>
          <SectionCard title="Betrieb" icon={Settings}>
            <Checkbox label="Postfach aktiv" checked={d.enabled} onChange={(v) => set({ enabled: v })} data-testid="receipt-inbox-enabled" />
          </SectionCard>
        </EditorAside>
      </div>
    </div>
  );
}
