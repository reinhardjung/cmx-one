import { ApiError, type RecordMeta, type TicketInbox, type TicketInboxInput } from '@cmx/contracts';
import { Checkbox, EditorHeader, ErrorState, FormGrid, Inbox, LoadingState, notify, SectionCard, SelectField, Server, Settings, TextArea, TextField, Ticket, Users } from '@cmx/core';
import { useMemo } from 'react';
import { useApp } from '../../app/context';
import { href, navigate, useRoute } from '../../app/router';
import { useBackToSettings } from '../shared/backTo';
import { EditorActions } from '../shared/EditorActions';
import { EditorAside } from '../shared/EditorAside';
import { UserField } from '../shared/fields';
import { useEditor } from '../shared/useEditor';

type InboxRecord = TicketInbox & RecordMeta;
/** Zugelassene Absender als Text (je Zeile einer); aufgeteilt wird erst beim Speichern, damit das Tippen nicht springt */
type InboxDraft = Omit<TicketInboxInput, 'expectedVersion' | 'allowedSenders'> & { senders: string };

const EMPTY: InboxDraft = {
  label: '',
  address: '',
  enabled: true,
  imapHost: '',
  imapPort: 993,
  imapTls: 'imaps',
  imapFolder: 'INBOX',
  smtpHost: '',
  smtpPort: 587,
  smtpTls: 'starttls',
  username: '',
  fromName: '',
  senderPolicy: 'any',
  senders: '',
  responsibleUserId: null,
  responsibleGroupIds: [],
  autoAck: true,
};

const asRecord = (b: TicketInbox) => ({ ...b, senders: b.allowedSenders.join('\n') }) as unknown as InboxRecord;

/** Ticket-E-Mail-Eingang auf eigener Seite (Regel 111), geöffnet aus Einstellungen → Tickets. Nur Administration. */
export function TicketInboxEditor({ id }: { id: string }) {
  const { api, lookups } = useApp();
  const mod = useRoute().params.get('module') ?? 'start';
  const { back, extra } = useBackToSettings('tickets');
  const service = useMemo(
    () => ({
      get: async (rid: string) => {
        const b = (await api.ticketMail.inboxes()).find((x) => x.id === rid);
        if (!b) throw new ApiError('not_found', 'E-Mail-Eingang nicht gefunden.');
        return asRecord(b);
      },
      save: async ({ id: rid, expectedVersion, data }: { id?: string; expectedVersion?: number; data: InboxDraft }) => {
        const { label, address, enabled, imapHost, imapPort, imapTls, imapFolder, smtpHost, smtpPort, smtpTls, username, password, fromName, senderPolicy, senders, responsibleUserId, responsibleGroupIds, autoAck } = data;
        const allowedSenders = senders
          .split(/[\n,;]+/)
          .map((s) => s.trim())
          .filter(Boolean);
        return asRecord(
          await api.ticketMail.saveInbox(rid ?? null, {
            ...{ label, address, enabled, imapHost, imapPort, imapTls, imapFolder, smtpHost, smtpPort, smtpTls, username, password, fromName, senderPolicy, allowedSenders, responsibleUserId, responsibleGroupIds, autoAck },
            expectedVersion: expectedVersion ?? 0,
          }),
        );
      },
    }),
    [api],
  );
  const ed = useEditor<InboxRecord, InboxDraft>(service, id, () => EMPTY);
  const groups = useMemo(() => lookups.filter((l) => l.type === 'project.group').sort((a, b) => a.sortOrder - b.sortOrder || a.label.localeCompare(b.label, 'de-CH')), [lookups]);
  if (ed.status === 'loading') return <LoadingState rows={6} />;
  if (ed.status !== 'ready') return <ErrorState message={ed.loadError} onRetry={ed.reload} />;
  const rec = ed.record;
  const d = ed.draft;
  const set = ed.update;
  return (
    <div className="pb-6" data-testid="inbox-editor">
      <EditorHeader
        title={d.label || (ed.isNew ? 'Neuer E-Mail-Eingang' : 'E-Mail-Eingang')}
        subtitle="E-Mail-Eingang"
        onAdd={ed.isNew ? ed.reset : () => navigate(href('ticket-inboxes/new', mod, extra), { force: true })}
        addLabel="E-Mail-Eingang: neu anlegen"
        extraActions={
          <EditorActions
            record={rec}
            noun="E-Mail-Eingang"
            readOnly={false}
            canDelete
            dirty={ed.dirty}
            onRemove={(rid) => api.ticketMail.removeInbox(rid)}
            onDuplicated={() => undefined}
            onDone={back}
            permanent={{ label: 'E-Mail-Eingang entfernen', question: 'E-Mail-Eingang entfernen?', message: 'Nachrichten an dieses Postfach werden nicht mehr zu Tickets, und Antworten gehen nicht mehr darüber hinaus. Vorhandene Tickets samt Verlauf und das Postfach selbst bleiben. Für eine Pause genügt es, „Eingang aktiv“ auszuschalten.', done: 'E-Mail-Eingang entfernt' }}
            testIdPrefix="inbox"
          />
        }
        dirty={ed.dirty}
        onBack={back}
        onCancel={() => (ed.dirty ? (ed.reset(), notify.info('Änderungen verworfen')) : back())}
        onSave={async () => {
          const s = await ed.save();
          if (s && ed.isNew) navigate(href(`ticket-inboxes/${s.id}`, mod, extra), { replace: true });
        }}
        saving={ed.saving}
      />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_360px] items-start">
        <div className="space-y-4 min-w-0">
          <SectionCard title="Postfach" icon={Inbox}>
            <FormGrid cols={2}>
              <TextField label="Bezeichnung" required value={d.label} onChange={(v) => set({ label: v })} error={ed.fieldErrors.label} data-testid="inbox-label" />
              <TextField label="E-Mail-Adresse des Postfachs" required type="email" value={d.address} onChange={(v) => set({ address: v })} error={ed.fieldErrors.address} data-testid="inbox-address" placeholder="support@example.ch" />
              <TextField label="Benutzername" required value={d.username} onChange={(v) => set({ username: v })} autoComplete="off" error={ed.fieldErrors.username} data-testid="inbox-user" />
              <TextField
                label="Passwort"
                required={ed.isNew}
                type="password"
                autoComplete="new-password"
                value={d.password ?? ''}
                onChange={(v) => set({ password: v || undefined })}
                error={ed.fieldErrors.password}
                placeholder={rec?.passwordConfigured ? 'Gespeichert – leer lassen zum Beibehalten' : ''}
                data-testid="inbox-password"
              />
            </FormGrid>
          </SectionCard>
          <SectionCard title="Server" icon={Server}>
            <FormGrid cols={4}>
              <TextField label="IMAP-Server" required value={d.imapHost} onChange={(v) => set({ imapHost: v })} error={ed.fieldErrors.imapHost} data-testid="inbox-imap-host" className="col-span-2" />
              <TextField label="IMAP-Port" type="number" value={String(d.imapPort)} onChange={(v) => set({ imapPort: Number(v) })} error={ed.fieldErrors.imapPort} />
              <SelectField
                label="IMAP-Verschlüsselung"
                required
                value={d.imapTls}
                onChange={(v) => v && set({ imapTls: v, imapPort: v === 'imaps' ? 993 : 143 })}
                options={[
                  { value: 'imaps', label: 'IMAPS' },
                  { value: 'starttls', label: 'STARTTLS' },
                ]}
              />
              <TextField label="SMTP-Server" required value={d.smtpHost} onChange={(v) => set({ smtpHost: v })} error={ed.fieldErrors.smtpHost} data-testid="inbox-smtp-host" className="col-span-2" />
              <TextField label="SMTP-Port" type="number" value={String(d.smtpPort)} onChange={(v) => set({ smtpPort: Number(v) })} error={ed.fieldErrors.smtpPort} />
              <SelectField
                label="SMTP-Verschlüsselung"
                required
                value={d.smtpTls}
                onChange={(v) => v && set({ smtpTls: v, smtpPort: v === 'smtps' ? 465 : 587 })}
                options={[
                  { value: 'starttls', label: 'STARTTLS' },
                  { value: 'smtps', label: 'SMTPS' },
                ]}
              />
              <TextField label="Ordner" value={d.imapFolder} onChange={(v) => set({ imapFolder: v })} error={ed.fieldErrors.imapFolder} className="col-span-2" />
              <TextField label="Absendername der Antworten" value={d.fromName} onChange={(v) => set({ fromName: v })} className="col-span-2" />
            </FormGrid>
            <p className="mt-3 text-xs text-[var(--muted)]">
              Nur verschlüsselte Verbindungen (IMAPS/STARTTLS, SMTPS/STARTTLS) mit Zertifikatsprüfung. Das Passwort wird verschlüsselt gespeichert und nie angezeigt.
            </p>
          </SectionCard>
          <SectionCard title="Neue Tickets" icon={Ticket}>
            <div className="space-y-3">
              <SelectField
                label="Absender für neue Tickets"
                required
                value={d.senderPolicy}
                onChange={(v) => v && set({ senderPolicy: v })}
                options={[
                  { value: 'any', label: 'Alle Absender' },
                  { value: 'allowlist', label: 'Nur zugelassene Absender' },
                ]}
                data-testid="inbox-policy"
              />
              {d.senderPolicy === 'allowlist' ? (
                <TextArea label="Zugelassene Absender (Adresse oder @domain, je Zeile)" rows={3} value={d.senders} onChange={(v) => set({ senders: v })} error={ed.fieldErrors.allowedSenders} data-testid="inbox-senders" />
              ) : null}
            </div>
          </SectionCard>
        </div>
        <EditorAside>
          <SectionCard title="Zuständig" icon={Users}>
            <UserField label="Verantwortlich" value={d.responsibleUserId} onChange={(v) => set({ responsibleUserId: v })} />
            {groups.length ? (
              <div className="mt-3">
                <div className="cmx-label">Projektgruppen mit Freigabe „Bearbeiten“</div>
                <div className="grid justify-items-start gap-1">
                  {groups.map((g) => (
                    <Checkbox
                      key={g.id}
                      label={g.label}
                      checked={d.responsibleGroupIds.includes(g.id)}
                      onChange={(on) => set({ responsibleGroupIds: on ? [...d.responsibleGroupIds, g.id] : d.responsibleGroupIds.filter((x) => x !== g.id) })}
                    />
                  ))}
                </div>
              </div>
            ) : null}
            {ed.fieldErrors.responsibleUserId ? <p className="mt-2 text-sm text-[var(--danger)]">{ed.fieldErrors.responsibleUserId}</p> : null}
            <p className="mt-2 text-xs text-[var(--muted)]">Die Zuständigkeit legt die Administration fest – nie die Absenderadresse.</p>
          </SectionCard>
          <SectionCard title="Betrieb" icon={Settings}>
            <div className="grid justify-items-start gap-2">
              <Checkbox label="Eingang aktiv" checked={d.enabled} onChange={(v) => set({ enabled: v })} data-testid="inbox-enabled" />
              <Checkbox label="Eingangsbestätigung mit Ticketnummer senden" checked={d.autoAck} onChange={(v) => set({ autoAck: v })} />
            </div>
          </SectionCard>
        </EditorAside>
      </div>
    </div>
  );
}
