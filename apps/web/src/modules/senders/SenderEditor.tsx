import { ApiError, isSesHost, type RecordMeta, type SenderAccount, type SenderAccountInput, type SmtpTls } from '@cmx/contracts';
import { EditorHeader, ErrorState, FormGrid, IconButton, LoadingState, Mail, notify, SectionCard, SelectField, Send, Server, TextField, Users } from '@cmx/core';
import { useMemo, useState } from 'react';
import { useApp } from '../../app/context';
import { errorMessage } from '../../app/hooks';
import { href, navigate, useRoute } from '../../app/router';
import { useBackToSettings } from '../shared/backTo';
import { EditorActions } from '../shared/EditorActions';
import { EditorAside } from '../shared/EditorAside';
import { UserField } from '../shared/fields';
import { useEditor } from '../shared/useEditor';

type Rec = SenderAccount & RecordMeta;
type Draft = Omit<SenderAccountInput, 'expectedVersion'>;
const inputOf = ({ label, fromAddress, fromName, smtpHost, smtpPort, smtpTls, smtpUser, password, responsibleUserId }: Draft, expectedVersion: number): SenderAccountInput => ({
  label: label.trim() || fromAddress.trim(),
  fromAddress: fromAddress.trim(),
  fromName: fromName.trim(),
  smtpHost: smtpHost.trim(),
  smtpPort,
  smtpTls,
  smtpUser: smtpUser.trim(),
  password,
  responsibleUserId: responsibleUserId ?? null,
  expectedVersion,
});
const PORT: Record<SmtpTls, number> = { starttls: 587, smtps: 465 };

/** Absender-Konto auf eigener Seite (Regeln 111 und 146), geöffnet aus Einstellungen → E-Mail-Absender. Nur Administration. */
export function SenderEditor({ id }: { id: string }) {
  const { api, session } = useApp();
  const mod = useRoute().params.get('module') ?? 'start';
  const { back, extra } = useBackToSettings('senders');
  const [testing, setTesting] = useState(false);
  const service = useMemo(
    () => ({
      get: async (rid: string) => {
        const a = (await api.senders.overview()).accounts.find((x) => x.id === rid);
        if (!a) throw new ApiError('not_found', 'Konto nicht gefunden.');
        return a as Rec;
      },
      save: async ({ id: rid, expectedVersion, data }: { id?: string; expectedVersion?: number; data: Draft }) => (await api.senders.save(rid ?? null, inputOf(data, expectedVersion ?? 0))) as Rec,
    }),
    [api],
  );
  const ed = useEditor<Rec, Draft>(service, id, () => ({ label: '', fromAddress: '', fromName: '', smtpHost: '', smtpPort: 587, smtpTls: 'starttls', smtpUser: '', responsibleUserId: session.user.id }));
  if (ed.status === 'loading') return <LoadingState rows={6} />;
  if (ed.status !== 'ready') return <ErrorState message={ed.loadError} onRetry={ed.reload} />;
  const rec = ed.record;
  const d = ed.draft;
  const set = ed.update;
  const test = async () => {
    setTesting(true);
    try {
      const r = await api.senders.test(rec?.id ?? null, inputOf(d, rec?.version ?? 0));
      notify.success('Testmail gesendet', `An ${r.sentTo}. Schau auch im Spam-Ordner nach.`);
    } catch (e) {
      notify.error('Testmail nicht gesendet', errorMessage(e));
    } finally {
      setTesting(false);
    }
  };
  return (
    <div className="pb-6" data-testid="sender-editor">
      <EditorHeader
        title={d.label || d.fromAddress || (ed.isNew ? 'Neues Konto' : 'Konto')}
        subtitle="E-Mail-Absender"
        onAdd={ed.isNew ? ed.reset : () => navigate(href('senders/new', mod, extra), { force: true })}
        addLabel="Konto: neu anlegen"
        extraActions={
          <EditorActions
            record={rec}
            noun="Konto"
            readOnly={false}
            canDelete
            dirty={ed.dirty}
            actions={<IconButton icon={Send} label="Testmail an mich senden" isDisabled={testing || !d.smtpHost.trim() || !d.fromAddress.trim()} onPress={() => void test()} data-testid="sender-test" />}
            onRemove={(rid) => api.senders.remove(rid)}
            onDuplicated={() => undefined}
            onDone={back}
            permanent={{ label: 'Konto entfernen', question: 'Konto entfernen?', message: 'CMX One verschickt danach nichts mehr von diesem Konto. Das Postfach selbst bleibt bestehen.', done: 'Konto entfernt' }}
            testIdPrefix="sender"
          />
        }
        dirty={ed.dirty}
        onBack={back}
        onCancel={() => (ed.dirty ? (ed.reset(), notify.info('Änderungen verworfen')) : back())}
        onSave={async () => {
          const s = await ed.save();
          if (s && ed.isNew) navigate(href(`senders/${s.id}`, mod, extra), { replace: true });
        }}
        saving={ed.saving}
      />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_360px] items-start">
        <div className="space-y-4 min-w-0">
          <SectionCard title="Absender" icon={Mail}>
            <FormGrid cols={3}>
              <TextField label="Absender-E-Mail" required type="email" value={d.fromAddress} onChange={(v) => set({ fromAddress: v })} error={ed.fieldErrors.fromAddress} hint="Diese Adresse sehen die Empfänger." data-testid="sender-from" />
              <TextField label="Absendername" value={d.fromName} onChange={(v) => set({ fromName: v })} error={ed.fieldErrors.fromName} hint="Zum Beispiel deine Firma." data-testid="sender-name" />
              <TextField label="Bezeichnung" value={d.label} onChange={(v) => set({ label: v })} error={ed.fieldErrors.label} hint="Nur für dich. Leer = Absender-E-Mail." data-testid="sender-label" />
            </FormGrid>
          </SectionCard>
          <SectionCard title="Postausgang (SMTP)" icon={Server}>
            <FormGrid cols={3}>
              <TextField label="SMTP-Server" required value={d.smtpHost} onChange={(v) => set({ smtpHost: v })} error={ed.fieldErrors.smtpHost} placeholder="z. B. mail.example.ch" hint="Adresse des Postausgangs bei deinem Anbieter." data-testid="sender-host" />
              <SelectField<SmtpTls>
                label="Verschlüsselung"
                required
                value={d.smtpTls}
                onChange={(v) => v && set({ smtpTls: v, smtpPort: d.smtpPort === PORT[d.smtpTls] ? PORT[v] : d.smtpPort })}
                options={[
                  { value: 'starttls', label: 'STARTTLS' },
                  { value: 'smtps', label: 'SMTPS' },
                ]}
                data-testid="sender-tls"
              />
              <TextField label="Port" type="number" value={String(d.smtpPort)} onChange={(v) => set({ smtpPort: Number(v) })} error={ed.fieldErrors.smtpPort} hint="Meist 587 bei STARTTLS, 465 bei SMTPS." data-testid="sender-port" />
              <TextField label="Benutzername" value={d.smtpUser} onChange={(v) => set({ smtpUser: v })} autoComplete="off" error={ed.fieldErrors.smtpUser} hint="Meist die ganze E-Mail-Adresse." data-testid="sender-user" />
              <TextField
                label="Passwort"
                type="password"
                autoComplete="new-password"
                value={d.password ?? ''}
                onChange={(v) => set({ password: v || undefined })}
                error={ed.fieldErrors.password}
                placeholder={rec?.passwordConfigured ? 'Gespeichert – leer lassen zum Beibehalten' : ''}
                hint="Das Passwort dieses Postfachs. Manche Anbieter verlangen ein App-Passwort."
                data-testid="sender-password"
              />
            </FormGrid>
            <p className="mt-3 text-xs text-[var(--muted)]">
              {isSesHost(d.smtpHost)
                ? 'Amazon SES: Benutzername und Passwort sind die „SMTP-Zugangsdaten“ aus der SES-Verwaltung, nicht deine AWS-Anmeldung. Die Absender-Adresse muss dort bestätigt sein.'
                : 'Für den Newsletter: ein Konto bei Amazon SES, zum Beispiel mit dem Server email-smtp.eu-central-1.amazonaws.com. Für alles andere genügt ein gewöhnliches Postfach.'}
            </p>
          </SectionCard>
        </div>
        <EditorAside>
          <SectionCard title="Zuständig" icon={Users}>
            <UserField label="Verantwortlich" value={d.responsibleUserId ?? null} onChange={(v) => set({ responsibleUserId: v })} error={ed.fieldErrors.responsibleUserId} />
          </SectionCard>
        </EditorAside>
      </div>
    </div>
  );
}
