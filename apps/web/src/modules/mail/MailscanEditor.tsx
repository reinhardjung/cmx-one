import { type Mailscan, type MailscanInput, type MailscanStatus, type SpamCandidates } from '@cmx/contracts';
import { Checkbox, EditorHeader, ErrorState, ForbiddenState, FormGrid, LoadingState, Mail, notify, SectionCard, SelectField, ShieldCheck, StatusChip, TextField, useFormat, Users } from '@cmx/core';
import { useState } from 'react';
import { useApp, useCan } from '../../app/context';
import { useLoad } from '../../app/hooks';
import { href, navigate } from '../../app/router';
import { EditorActions } from '../shared/EditorActions';
import { EditorAside } from '../shared/EditorAside';
import { ContactCard, UserField } from '../shared/fields';
import { NotesCard } from '../shared/NotesCard';
import { useEditor } from '../shared/useEditor';
import { MailscanStateChip, useRun } from './MailScan';
import { SpamItems, SpamSenders } from './SpamResults';

const back = () => navigate(href('mailscan', 'system'));

/**
 * MailScan (Regeln 125 und 169): ein geprüftes Postfach mit Zugang und Ergebnissen. Aufbau wie die anderen Scans; „Verrechnung“
 * und „Dateien“ gibt es nicht, weil je Postfach nichts verrechnet wird und kein Bericht entsteht. Eigene Postfächer
 * der Benutzer zeigen hier nur Zahlen.
 */
export function MailscanEditor({ id }: { id: string }) {
  const { api, session } = useApp();
  const can = useCan();
  const fmt = useFormat();
  const ed = useEditor<Mailscan, MailscanInput>(api.mailscans, id, () => ({ contactId: null, responsibleUserId: session.user.id, imapHost: '', imapPort: 993, imapTls: 'imaps', username: '', folder: 'INBOX', active: true, notes: [] }));
  const rec = ed.record;
  const own = !!rec?.own;
  const { value: now, reload } = useLoad<MailscanStatus | null>(() => (rec && !own ? api.mailscans.status(rec.id) : Promise.resolve(null)), [api, rec?.id, rec?.version, own]);
  const { busy, run } = useRun(reload);
  // Vorschläge nur beim Anlegen; ohne sie lässt sich die Adresse einfach eintippen
  const { value: found } = useLoad<SpamCandidates | null>(() => (ed.isNew ? api.spam.candidates() : Promise.resolve(null)), [api, ed.isNew]);
  const [suggested, setSuggested] = useState('');
  if (ed.status === 'loading') return <LoadingState rows={6} />;
  if (ed.status === 'forbidden') return <ForbiddenState what="dieses Postfach" />;
  if (ed.status === 'error') return <ErrorState message={ed.loadError} onRetry={ed.reload} />;
  const d = ed.draft;
  const err = ed.fieldErrors;
  const ro = own || !can('files.write');
  const week = now ?? rec;

  /** Adresse gewählt oder eingetippt: Kontakt und IMAP-Server ausfüllen, soweit bekannt */
  const choose = (address: string) => {
    const c = found?.items.find((i) => i.address === address.toLowerCase());
    const domain = address.toLowerCase().split('@')[1] ?? '';
    const s = found?.server && (c?.own || domain === found.server.domain) ? { ...found.server, imapTls: 'imaps' as const } : found?.known.find((k) => k.domain === domain);
    // was von Hand als IMAP-Server eingetragen ist, bleibt stehen
    const free = !d.imapHost || d.imapHost === suggested;
    setSuggested(s?.imapHost ?? '');
    ed.update({ username: address, ...(c?.contactId ? { contactId: c.contactId } : {}), ...(!free ? {} : s ? { imapHost: s.imapHost, imapPort: s.imapPort, imapTls: s.imapTls } : { imapHost: '', imapPort: 993, imapTls: 'imaps' as const }) });
  };

  return (
    <div className="pb-6" data-testid="mailscan-editor">
      <EditorHeader
        title={rec ? `MailScan ${rec.username}` : 'Neuer MailScan'}
        subtitle="MailScan"
        onAdd={!can('files.write') ? undefined : ed.isNew ? ed.reset : () => navigate(href('mailscan/new', 'system'), { force: true })}
        addLabel="MailScan: neu anlegen"
        extraActions={
          own ? undefined : (
            <EditorActions
              record={rec}
              noun="MailScan"
              readOnly={ro}
              canDelete={can('files.delete')}
              dirty={ed.dirty}
              onArchive={(x, a) => api.mailscans.setArchived(x, a)}
              onRemove={(x, v) => api.mailscans.remove(x, v)}
              onDuplicated={() => undefined}
              onDone={back}
              archiveHint="Das Postfach wird im Archiv nicht mehr geprüft."
              testIdPrefix="mailscan"
            />
          )
        }
        dirty={ed.dirty}
        onBack={back}
        onCancel={() => (ed.dirty ? (ed.reset(), notify.info('Änderungen verworfen')) : back())}
        onSave={
          ro
            ? undefined
            : async () => {
                const s = await ed.save();
                if (s && ed.isNew) navigate(href(`mailscan/${s.id}`, 'system'), { replace: true });
              }
        }
        saving={ed.saving}
      />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_360px] items-start">
        <div className="space-y-4 min-w-0">
          <SectionCard
            title="Postfach"
            icon={Mail}
            actions={
              rec ? (
                <span className="inline-flex gap-2" data-testid="mailscan-state">
                  {rec.external ? <StatusChip tone="warning">Extern</StatusChip> : null}
                  <MailscanStateChip state={week?.state ?? rec.state} />
                </span>
              ) : undefined
            }
          >
            <div className="space-y-4">
              {now?.error ? (
                <p className="text-sm text-[var(--danger)]" role="alert" data-testid="mailscan-error">
                  {now.error}
                </p>
              ) : null}
              {ed.isNew ? (
                <SelectField
                  label="Welches Postfach soll geprüft werden?"
                  value={d.username || null}
                  onChange={(v) => (v ? choose(v) : ed.update({ username: '' }))}
                  options={[
                    ...(found?.items ?? []).map((i) => ({ value: i.address, label: i.address, description: i.name, group: i.own ? 'Eigener Mailserver' : 'Adressen der Kontakte' })),
                    ...(d.username && !found?.items.some((i) => i.address === d.username) ? [{ value: d.username, label: d.username, group: 'Eingegeben' }] : []),
                  ]}
                  onFreeText={choose}
                  placeholder="Adresse suchen oder eingeben"
                  error={err.username}
                  isDisabled={ro}
                  data-testid="mailscan-user"
                />
              ) : (
                <TextField label="Benutzername" value={d.username} onChange={(username) => ed.update({ username })} error={err.username} placeholder="meist die E-Mail-Adresse" autoComplete="off" readOnly={ro} data-testid="mailscan-user" />
              )}
              {own ? (
                <p className="text-sm text-[var(--muted)]">Eigenes Postfach von {rec!.customer}. Zugang und Ergebnisse sieht nur diese Person, in den Einstellungen unter „MailScan“.</p>
              ) : (
                <>
                  <FormGrid cols={2}>
                    <TextField label="Kennwort" type="password" value={d.password ?? ''} onChange={(v) => ed.update({ password: v || undefined })} error={err.password} placeholder={ed.isNew ? '' : 'Gespeichert, leer lassen zum Behalten'} autoComplete="new-password" required={ed.isNew} readOnly={ro} data-testid="mailscan-password" />
                    <TextField label="IMAP-Server" value={d.imapHost} onChange={(imapHost) => ed.update({ imapHost })} error={err.imapHost} placeholder="z. B. mail.infomaniak.com" required readOnly={ro} data-testid="mailscan-host" />
                  </FormGrid>
                  <details open={!!(err.imapPort || err.imapTls || err.folder) || undefined} data-testid="mailscan-advanced">
                    <summary className="cursor-pointer text-sm">Erweitert</summary>
                    <FormGrid cols={2} className="mt-2">
                      <TextField label="IMAP-Port" type="number" value={String(d.imapPort)} onChange={(v) => ed.update({ imapPort: Number(v) })} error={err.imapPort} readOnly={ro} />
                      <SelectField<Mailscan['imapTls']>
                        label="Verschlüsselung"
                        value={d.imapTls}
                        allowEmpty={false}
                        onChange={(v) => v && ed.update({ imapTls: v, imapPort: d.imapPort === (d.imapTls === 'imaps' ? 993 : 143) ? (v === 'imaps' ? 993 : 143) : d.imapPort })}
                        options={[
                          { value: 'imaps', label: 'IMAPS (SSL/TLS)' },
                          { value: 'starttls', label: 'STARTTLS' },
                        ]}
                        isDisabled={ro}
                      />
                      <TextField label="Ordner" value={d.folder} onChange={(folder) => ed.update({ folder })} error={err.folder} readOnly={ro} />
                    </FormGrid>
                  </details>
                  <Checkbox label="Dieses Postfach prüfen" checked={d.active} onChange={(active) => ed.update({ active })} isDisabled={ro} data-testid="mailscan-active" />
                  <p className="text-xs text-[var(--muted)]">Nur mit schriftlicher Vereinbarung mit dem Kunden. Am besten ein eigenes App-Passwort verwenden, wenn der Anbieter es kann. Das Kennwort wird verschlüsselt gespeichert und nie wieder angezeigt.</p>
                </>
              )}
            </div>
          </SectionCard>
          {rec ? (
            <SectionCard title="Erkannt" icon={ShieldCheck}>
              <p className="text-sm text-[var(--muted)]" data-testid="mailscan-week">
                Letzte 7 Tage: {week!.checkedWeek} geprüft, {week!.spamWeek} erkannt, davon {week!.phishingWeek} Phishing{week!.checkedAt ? ` · zuletzt ${fmt.dateTime(week!.checkedAt)}` : ''}
              </p>
              {now ? (
                <div className="mt-2">
                  <SpamItems items={now.items} busy={busy} onRestore={(x) => void run(() => api.spam.restore(x.id), x.action === 'moved' ? 'Zurück im Posteingang' : 'Als „kein Spam“ gemerkt')} />
                </div>
              ) : null}
            </SectionCard>
          ) : null}
          {now ? (
            <SectionCard title="Nie aussortieren" icon={ShieldCheck}>
              <SpamSenders items={now.allowed} empty="„Kein Spam“ oder das Zurückholen einer Mail merkt den Absender hier." action="wieder prüfen" busy={busy} onRemove={(x) => void run(() => api.spam.removeSender(x.id), `${x.value} wird wieder geprüft`)} />
            </SectionCard>
          ) : null}
          {own ? null : <NotesCard notes={d.notes} onChange={(notes) => ed.update({ notes })} pending={ed.pending} setPending={ed.setPending} disabled={ro} errors={err} origin={rec ? `MailScan ${rec.username}` : 'MailScan'} contactId={d.contactId} />}
        </div>
        {own ? null : (
          <EditorAside>
            <SectionCard title="Zuständig" icon={Users}>
              <UserField label="Verantwortlich" value={d.responsibleUserId ?? null} onChange={(v) => ed.update({ responsibleUserId: v })} disabled={ro} />
            </SectionCard>
            <ContactCard value={d.contactId} onChange={(contactId) => ed.update({ contactId })} disabled={ro}>
              {err.contactId ? <p className="mt-1 text-sm text-[var(--danger)]">{err.contactId}</p> : null}
            </ContactCard>
          </EditorAside>
        )}
      </div>
    </div>
  );
}
