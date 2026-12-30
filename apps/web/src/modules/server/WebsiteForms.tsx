/**
 * SMTP pro Instanz (Regel 91, Reiny 20.12.2026). Astro-Website: Karte „Formulare“ mit Formular-Adresse, Versandweg für
 * alle Formulare – eigenes Absender-Postfach in Stalwart (Standard) oder eigener SMTP-Server – und Empfängern; Einsendungen
 * gehen nur als E-Mail an die Empfänger. WordPress: Karte „Mailversand“ mit demselben Versandweg; die normale
 * WordPress-Mailfunktion (wp_mail) sendet damit, ohne SMTP-Plugin. Keine Formular-Adresse, keine Empfänger; die Testmail geht an die angemeldete Person. Die Testmail prüft immer die eingegebenen Werte, auch vor dem Speichern.
 */
import { ApiError, type WebsiteForms, type WebsiteFormMode } from '@cmx/contracts';
import { useLiveErrors } from '../../app/live-errors';
import { Button, Copy, FileText, FormGrid, IconButton, Mail, Plus, SectionCard, SelectField, Send, TextField, X, notify } from '@cmx/core';
import { useEffect, useState } from 'react';
import { useApp } from '../../app/context';
import { errorMessage, useLoad } from '../../app/hooks';

type Draft = Pick<WebsiteForms, 'mode' | 'smtpHost' | 'smtpPort' | 'smtpTls' | 'smtpUser' | 'fromAddress' | 'fromName' | 'recipients'>;
const draftOf = (f: WebsiteForms): Draft => ({
  mode: f.mode,
  smtpHost: f.smtpHost,
  smtpPort: f.smtpPort,
  smtpTls: f.smtpTls,
  smtpUser: f.smtpUser,
  fromAddress: f.fromAddress,
  fromName: f.fromName,
  recipients: f.recipients.length ? [...f.recipients] : [''],
});
const fieldError = (e: unknown, field: string) => (e instanceof ApiError ? e.fieldErrors.find((f) => f.field === field)?.message : undefined);

export function WebsiteFormsCard({ instanceId, admin }: { instanceId: string; admin: boolean }) {
  const { api } = useApp();
  const data = useLoad(() => api.websites.forms(instanceId), [api, instanceId]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [password, setPassword] = useState('');
  const [saveErr, setErr] = useState<unknown>(null);
  const err = useLiveErrors(saveErr, { ...draft, password });
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  useEffect(() => {
    if (data.value && !draft) setDraft(draftOf(data.value));
  }, [data.value, draft]);
  const f = data.value;
  if (!f || !draft) return null;
  const dirty = JSON.stringify(draft) !== JSON.stringify(draftOf(f)) || password !== '';
  const set = (p: Partial<Draft>) => setDraft({ ...draft, ...p });
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      const saved = await api.websites.saveForms(instanceId, {
        ...draft,
        recipients: draft.recipients.map((r) => r.trim()).filter(Boolean),
        password: password || undefined,
        expectedVersion: f.version,
      });
      data.setValue(saved);
      setDraft(draftOf(saved));
      setPassword('');
      const created = saved.mode === 'stalwart' && saved.mailbox && !f.mailbox ? `Absender-Postfach ${saved.mailbox} angelegt.` : '';
      if (saved.kind !== 'wordpress') notify.success('Formulare gespeichert', created || undefined);
      else if (saved.applied && !saved.applied.ok) notify.warning('Mailversand gespeichert', [created, saved.applied.message].filter(Boolean).join(' '));
      else notify.success('Mailversand gespeichert', [created, saved.applied?.message ?? ''].filter(Boolean).join(' ') || undefined);
    } catch (e) {
      setErr(e);
      if (!(e instanceof ApiError && e.fieldErrors.length)) notify.error('Nicht gespeichert', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const test = async () => {
    setTesting(true);
    try {
      // die eingegebenen Werte prüfen, auch vor dem Speichern (Regel 91)
      setErr(null);
      const r = await api.websites.testForms(instanceId, { ...draft, recipients: draft.recipients.map((x) => x.trim()).filter(Boolean), password: password || undefined });
      notify.success('Testmail gesendet', `An ${r.sentTo.join(', ')}.`);
    } catch (e) {
      setErr(e);
      notify.error('Testmail nicht gesendet', e instanceof ApiError && e.fieldErrors.length ? 'Bitte Eingaben prüfen.' : errorMessage(e));
    } finally {
      setTesting(false);
    }
  };
  const copy = async () => {
    if (!f.endpoint) return;
    try {
      await navigator.clipboard.writeText(f.endpoint);
      notify.success('Formular-Adresse kopiert');
    } catch {
      notify.error('Nicht kopiert', 'Die Zwischenablage ist nicht verfügbar.');
    }
  };
  const wp = f.kind === 'wordpress';
  const ready = (wp || draft.recipients.some((x) => x.trim())) && (draft.mode === 'custom' ? !!draft.smtpHost.trim() && !!draft.fromAddress.trim() : !!f.mailbox);
  return (
    <SectionCard
      title={wp ? 'Mailversand' : 'Formulare'}
      icon={wp ? Mail : FileText}
      actions={admin ? <IconButton icon={Send} size="sm" label={wp ? 'Testmail an mich senden' : 'Testmail senden'} isDisabled={!ready || testing} onPress={() => void test()} data-testid="website-forms-test" /> : null}
    >
      <div className="space-y-4 text-sm" data-testid="website-forms">
        {wp ? (
          <p className="text-xs text-[var(--muted)]">WordPress verschickt alle Mails (Formulare, Kennwort vergessen, Benachrichtigungen) mit diesen Zugangsdaten, ohne SMTP-Plugin. Wird beim Speichern auf den Server übernommen.</p>
        ) : (
          <div>
            <p className="mb-1 font-medium">Formular-Adresse</p>
            {f.endpoint ? (
              <div className="flex items-center gap-2">
                <code className="min-w-0 flex-1 truncate rounded bg-[var(--default)] px-2 py-1 text-xs" data-testid="website-forms-endpoint">
                  {f.endpoint}
                </code>
                <IconButton icon={Copy} size="sm" label="Formular-Adresse kopieren" onPress={() => void copy()} />
              </div>
            ) : (
              <p className="text-xs text-[var(--muted)]">forms.&lt;Domain&gt; ist auf dieser Installation noch nicht eingerichtet (deploy/services/setup.sh, DNS-Eintrag forms.&lt;Domain&gt;).</p>
            )}
            <p className="mt-1 text-xs text-[var(--muted)]">
              Im Formular als <code>action</code> mit <code>method=&quot;post&quot;</code> eintragen. Gilt für alle Formulare dieser Website.
            </p>
          </div>
        )}
        <FormGrid cols={1}>
          <SelectField<WebsiteFormMode>
            label="Versand über"
            value={draft.mode}
            onChange={(v) => v && set({ mode: v })}
            options={[
              { value: 'stalwart', label: 'Absender-Postfach der Website' },
              { value: 'custom', label: 'Eigener SMTP-Server' },
            ]}
            isDisabled={!admin}
            data-testid="website-forms-mode"
          />
          <TextField label="Absendername" value={draft.fromName} onChange={(v) => set({ fromName: v })} disabled={!admin} placeholder="Name der Website" error={fieldError(err, 'fromName')} data-testid="website-forms-from-name" />
          {draft.mode === 'stalwart' ? (
            <TextField label="Absender" value={f.mailbox ?? ''} onChange={() => undefined} disabled placeholder={f.mailServer ? 'wird beim Speichern angelegt' : 'kein Mailserver eingerichtet'} error={fieldError(err, 'mode')} />
          ) : (
            <TextField label="Absender-E-Mail" type="email" value={draft.fromAddress} onChange={(v) => set({ fromAddress: v })} disabled={!admin} error={fieldError(err, 'fromAddress')} data-testid="website-forms-from" />
          )}
          {draft.mode === 'custom' ? (
            <>
              <TextField label="SMTP-Server" value={draft.smtpHost} onChange={(v) => set({ smtpHost: v })} disabled={!admin} error={fieldError(err, 'smtpHost')} placeholder="z. B. mail.example.ch" data-testid="website-forms-host" />
              <TextField label="SMTP-Port" type="number" value={String(draft.smtpPort)} onChange={(v) => set({ smtpPort: Number(v) })} disabled={!admin} error={fieldError(err, 'smtpPort')} />
              <SelectField<'starttls' | 'smtps'>
                label="Verschlüsselung"
                value={draft.smtpTls}
                onChange={(v) =>
                  v &&
                  set({
                    smtpTls: v,
                    smtpPort: draft.smtpPort === (draft.smtpTls === 'smtps' ? 465 : 587) ? (v === 'smtps' ? 465 : 587) : draft.smtpPort,
                  })
                }
                options={[
                  { value: 'starttls', label: 'STARTTLS' },
                  { value: 'smtps', label: 'SMTPS' },
                ]}
                isDisabled={!admin}
              />
              <TextField label="Benutzername" value={draft.smtpUser} onChange={(v) => set({ smtpUser: v })} disabled={!admin} autoComplete="off" error={fieldError(err, 'smtpUser')} />
              <TextField
                label="Kennwort"
                type="password"
                autoComplete="new-password"
                value={password}
                onChange={setPassword}
                disabled={!admin}
                placeholder={f.passwordConfigured ? 'Gespeichert – leer lassen zum Beibehalten' : ''}
                error={fieldError(err, 'password')}
                data-testid="website-forms-password"
              />
            </>
          ) : null}
        </FormGrid>
        {wp ? null : (
          <div>
            <p className="mb-1 font-medium">Empfänger</p>
            <div className="space-y-2">
              {draft.recipients.map((r, n) => (
                <div key={n} className="flex items-end gap-2">
                  <TextField
                    aria-label={`Empfänger ${n + 1}`}
                    className="flex-1"
                    type="email"
                    value={r}
                    onChange={(v) =>
                      set({
                        recipients: draft.recipients.map((x, j) => (j === n ? v : x)),
                      })
                    }
                    error={fieldError(err, `recipients.${n}`)}
                    disabled={!admin}
                    data-testid="website-forms-recipient"
                  />
                  {admin && draft.recipients.length > 1 ? (
                    <IconButton
                      icon={X}
                      label="Empfänger entfernen"
                      onPress={() =>
                        set({
                          recipients: draft.recipients.filter((_, j) => j !== n),
                        })
                      }
                    />
                  ) : null}
                </div>
              ))}
              {fieldError(err, 'recipients') ? <p className="text-xs text-[var(--danger)]">{fieldError(err, 'recipients')}</p> : null}
              {admin && draft.recipients.length < 5 ? (
                <Button size="sm" variant="ghost" icon={Plus} onPress={() => set({ recipients: [...draft.recipients, ''] })} data-testid="website-forms-recipient-add">
                  Empfänger hinzufügen
                </Button>
              ) : null}
            </div>
          </div>
        )}
        {admin ? (
          <div className="flex gap-2">
            <Button variant="primary" isDisabled={!dirty} isPending={busy} onPress={() => void save()} data-testid="website-forms-save">
              Speichern
            </Button>
            {dirty ? (
              <Button variant="ghost" onPress={() => (setDraft(draftOf(f)), setPassword(''), setErr(null))}>
                Verwerfen
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
    </SectionCard>
  );
}
