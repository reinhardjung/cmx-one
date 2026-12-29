import { ApiError, spamCanMove, spamSenderValue, type SpamCandidates, type SpamMailbox, type SpamMailboxDetail, type SpamMailboxInput, type SpamMode, type SpamOverview } from '@cmx/contracts';
import { useLiveErrors } from '../../app/live-errors';
import { Button, Checkbox, ConfirmDialog, Dialog, EmptyState, ErrorState, FormGrid, LoadingState, Mail, notify, PageHeader, Pencil, SectionCard, SelectField, ShieldCheck, StatusChip, TextField, Trash2, useFormat, type Tone } from '@cmx/core';
import { useState } from 'react';
import { useApp } from '../../app/context';
import { errorMessage, useLoad } from '../../app/hooks';
import { href, navigate } from '../../app/router';
import { ContactField } from '../shared/fields';
import { SpamItems, SpamSenders } from './SpamResults';

const HINT: Record<SpamMode, string> = {
  off: 'Neue Mails werden nicht geprüft. Die Sperrliste gilt trotzdem.',
  observe: 'Die KI zeigt je Postfach, was sie aussortieren würde. Verschoben wird nichts.',
  move: 'Spam und Phishing kommen in den Spam-Ordner des Postfachs. Gelöscht wird nichts.',
};
const state = (m: SpamMailbox, mode?: SpamMode): readonly [string, Tone] => (!m.active ? ['Pausiert', 'neutral'] : mode === 'off' ? ['KI-Prüfung aus', 'neutral'] : m.error ? ['Störung', 'danger'] : m.checkedAt ? ['Wird geprüft', 'success'] : ['Noch nicht geprüft', 'neutral']);
const fieldError = (e: unknown, field: string) => (e instanceof ApiError ? e.fieldErrors.find((f) => f.field === field)?.message : undefined);

function useRun(reload: () => void) {
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<unknown>, done: string): Promise<boolean> => {
    setBusy(true);
    try {
      await fn();
      notify.success(done);
      return true;
    } catch (e) {
      notify.error('Nicht gespeichert', errorMessage(e));
      return false;
    } finally {
      setBusy(false);
      reload();
    }
  };
  return { busy, run };
}

/** System → MailScan (Reiny 24.12.2026, Regel 125): alle geprüften Postfächer, KI-Prüfung, Tickets und Sperrliste */
export function MailScanPage() {
  const { api } = useApp();
  const fmt = useFormat();
  const { value: s, error, reload } = useLoad<SpamOverview>(() => api.spam.overview(), [api]);
  const { busy, run } = useRun(reload);
  const [adding, setAdding] = useState(false);
  const [value, setValue] = useState('');
  const valid = spamSenderValue(value);
  const strong = spamCanMove(s?.model);
  const save = (p: Partial<Pick<SpamOverview, 'mode' | 'ticketOnFailure'>>) => void run(() => api.spam.saveSettings({ mode: s!.mode, ticketOnFailure: s!.ticketOnFailure, ...p }), 'MailScan gespeichert');
  return (
    <div className="space-y-4" data-testid="page-mailscan">
      <PageHeader title="MailScan" icon={ShieldCheck} subtitle="Spam und Phishing in den Postfächern deiner Kunden und in den eigenen erkennen." />
      {!s ? (
        error ? <ErrorState message={errorMessage(error)} onRetry={reload} /> : <LoadingState />
      ) : (
        <>
          <SectionCard title="Postfächer" icon={Mail} onAdd={() => setAdding(true)} addLabel="Postfach hinzufügen">
            {s.mailboxes.length ? (
              <ul className="divide-y divide-[var(--separator)] text-sm">
                {s.mailboxes.map((m) => {
                  const [text, tone] = state(m, s.mode);
                  return (
                    <li key={m.id} className="py-2 flex flex-wrap items-center gap-2" data-testid="mailscan-box">
                      <div className="flex-1 min-w-[200px]">
                        <div className="font-medium break-words">
                          {m.own ? (
                            m.username
                          ) : (
                            <a className="text-[var(--accent)] hover:underline" href={href(`mailscan/${m.id}`, 'system')}>
                              {m.username}
                            </a>
                          )}
                        </div>
                        <div className="text-xs text-[var(--muted)] break-words">
                          {m.own ? `Eigenes Postfach · ${m.name}` : m.name || 'Keinem Kunden zugeordnet'}
                          {m.checkedAt ? ` · zuletzt ${fmt.dateTime(m.checkedAt)}` : ''}
                        </div>
                        {m.error ? <div className="text-xs text-[var(--danger)] break-words">{m.error}</div> : null}
                      </div>
                      <span className="text-xs text-[var(--muted)]">
                        7 Tage: {m.checkedWeek} geprüft, {m.spamWeek} erkannt
                      </span>
                      {m.external ? <StatusChip tone="warning">Extern</StatusChip> : null}
                      {m.phishingWeek ? <StatusChip tone="danger">{m.phishingWeek} Phishing</StatusChip> : null}
                      <StatusChip tone={tone}>{text}</StatusChip>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <EmptyState title="Noch keine Postfächer" description="Füge das erste Postfach eines Kunden hinzu. Du brauchst das Kennwort und bei anderen Anbietern den IMAP-Server." />
            )}
          </SectionCard>
          <SectionCard title="KI-Prüfung" icon={ShieldCheck}>
            <div className="space-y-3">
              <div className="max-w-xs">
                <SelectField<SpamMode>
                  label="Neue Mails von unbekannten Absendern"
                  value={s.mode}
                  allowEmpty={false}
                  onChange={(m) => m && m !== s.mode && save({ mode: m })}
                  options={[
                    { value: 'off', label: 'Nicht prüfen' },
                    ...(s.model || s.mode === 'observe' ? [{ value: 'observe' as const, label: 'Nur beobachten' }] : []),
                    ...(strong || s.mode === 'move' ? [{ value: 'move' as const, label: 'Aussortieren' }] : []),
                  ]}
                  isDisabled={busy}
                  data-testid="spam-mode"
                />
              </div>
              <p className="text-sm text-[var(--muted)]">{HINT[s.mode]}</p>
              <p className="text-xs text-[var(--muted)]" data-testid="spam-model">
                {s.model
                  ? strong
                    ? `Modell ${s.model}, läuft auf deinem Server. Kontakte aus CMX und Personen, denen aus dem Postfach schon geschrieben wurde, werden nie geprüft.`
                    : `Das Modell ${s.model} ist zu klein zum Aussortieren. Nötig ist mindestens qwen2.5:7b.`
                  : 'Keine KI eingerichtet. Die Sperrliste funktioniert trotzdem.'}
              </p>
              <Checkbox label="Ticket, wenn ein Kundenpostfach über eine Stunde nicht erreichbar ist" checked={s.ticketOnFailure} onChange={(ticketOnFailure) => save({ ticketOnFailure })} isDisabled={busy} data-testid="ticket-failure" />
              <p className="text-xs text-[var(--muted)]">Was aussortiert wurde, steht jeden Monat im Kundenbericht (Kontakt → Kundenbericht).</p>
            </div>
          </SectionCard>
          <SectionCard title="Gesperrte Absender">
            <div className="space-y-2" data-testid="spam-blocked">
              <form
                className="flex items-end gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (valid) void run(() => api.spam.block(value), `${valid} gesperrt`).then((ok) => ok && setValue(''));
                }}
              >
                <div className="min-w-0 flex-1">
                  <TextField label="Adresse oder Domain" value={value} onChange={setValue} placeholder="z. B. werbung@beispiel.ch oder beispiel.ch" autoComplete="off" />
                </div>
                <Button type="submit" variant="primary" isDisabled={!valid || busy} data-testid="spam-block">
                  Sperren
                </Button>
              </form>
              <SpamSenders items={s.blocked} empty="Noch niemand gesperrt." action="Sperre aufheben" busy={busy} onRemove={(x) => void run(() => api.spam.removeSender(x.id), `Sperre von ${x.value} aufgehoben`)} />
              <p className="text-xs text-[var(--muted)]">
                Gilt für alle Postfächer in der Liste, eine Domain auch für ihre Unterdomains. Solche Mails kommen in den Spam-Ordner.
                {s.server === 'active' ? ' Der eigene Mailserver weist sie schon bei der Annahme ab.' : s.server === 'pending' ? ' Die Liste wird gerade an den eigenen Mailserver übertragen.' : ''}
              </p>
              {s.server === 'error' ? (
                <p className="text-sm text-[var(--danger)]" role="alert">
                  Der Mailserver hat die Sperrliste nicht übernommen: {s.serverError}
                </p>
              ) : null}
            </div>
          </SectionCard>
        </>
      )}
      {adding ? <MailboxDialog onClose={() => setAdding(false)} onSaved={() => (setAdding(false), reload())} /> : null}
    </div>
  );
}

/** Ein Kundenpostfach: Zugang und Ergebnisse */
export function MailScanBoxPage({ id }: { id: string }) {
  const { api } = useApp();
  const fmt = useFormat();
  const { value: m, error, reload } = useLoad<SpamMailboxDetail>(() => api.spam.mailbox(id), [api, id]);
  const { busy, run } = useRun(reload);
  const [editing, setEditing] = useState(false);
  const [removing, setRemoving] = useState(false);
  if (!m) return error ? <ErrorState message={errorMessage(error)} onRetry={reload} /> : <LoadingState />;
  const [text, tone] = state(m);
  const remove = async () => {
    try {
      await api.spam.removeMailbox(id);
      notify.success('Postfach entfernt');
      navigate(href('mailscan', 'system'));
    } catch (e) {
      setRemoving(false);
      notify.error('Nicht entfernt', errorMessage(e));
    }
  };
  return (
    <div className="space-y-4" data-testid="page-mailscan-box">
      <PageHeader
        title={m.username}
        icon={Mail}
        subtitle={
          <>
            <a className="text-[var(--accent)] hover:underline" href={href('mailscan', 'system')}>
              MailScan
            </a>{' '}
            · {m.contactId ? <a className="text-[var(--accent)] hover:underline" href={href(`contacts/${m.contactId}`, 'start')}>{m.name}</a> : 'Keinem Kunden zugeordnet'} · {m.imapHost}
          </>
        }
        badge={
          <span className="inline-flex gap-2">
            {m.external ? <StatusChip tone="warning">Extern</StatusChip> : null}
            <StatusChip tone={tone}>{text}</StatusChip>
          </span>
        }
        actions={
          <div className="flex gap-2">
            <Button icon={Pencil} onPress={() => setEditing(true)} data-testid="mailscan-edit">
              Zugang bearbeiten
            </Button>
            <Button icon={Trash2} onPress={() => setRemoving(true)} data-testid="mailscan-remove">
              Entfernen
            </Button>
          </div>
        }
      />
      {m.error ? (
        <p className="text-sm text-[var(--danger)]" role="alert">
          {m.error}
        </p>
      ) : null}
      <SectionCard title="Erkannt" icon={ShieldCheck}>
        <p className="text-xs text-[var(--muted)] mb-2">
          7 Tage: {m.checkedWeek} geprüft, {m.spamWeek} erkannt, davon {m.phishingWeek} Phishing{m.checkedAt ? ` · zuletzt ${fmt.dateTime(m.checkedAt)}` : ''}
        </p>
        <SpamItems items={m.items} busy={busy} onRestore={(x) => void run(() => api.spam.restore(x.id), x.action === 'moved' ? 'Zurück im Posteingang' : 'Als „kein Spam“ gemerkt')} />
      </SectionCard>
      <SectionCard title="Nie aussortieren">
        <SpamSenders items={m.allowed} empty="„Kein Spam“ oder das Zurückholen einer Mail merkt den Absender hier." action="wieder prüfen" busy={busy} onRemove={(x) => void run(() => api.spam.removeSender(x.id), `${x.value} wird wieder geprüft`)} />
      </SectionCard>
      {editing ? <MailboxDialog box={m} onClose={() => setEditing(false)} onSaved={() => (setEditing(false), reload())} /> : null}
      <ConfirmDialog open={removing} title="Postfach entfernen?" message={`${m.username} wird nicht mehr geprüft. Zugangsdaten und Ergebnisse werden in CMX gelöscht, die Mails im Postfach bleiben.`} confirmLabel="Entfernen" danger onClose={() => setRemoving(false)} onConfirm={() => void remove()} />
    </div>
  );
}

const EMPTY: SpamMailboxInput = { contactId: null, imapHost: '', imapPort: 993, imapTls: 'imaps', username: '', folder: 'INBOX', active: true };

function MailboxDialog({ box, onClose, onSaved }: { box?: SpamMailbox; onClose: () => void; onSaved: () => void }) {
  const { api } = useApp();
  const [d, setD] = useState<SpamMailboxInput>(box ? { contactId: box.contactId, imapHost: box.imapHost, imapPort: box.imapPort, imapTls: box.imapTls, username: box.username, folder: box.folder, active: box.active } : EMPTY);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [saveErr, setErr] = useState<unknown>(null);
  const err = useLiveErrors(saveErr, { ...d, password });
  const set = (p: Partial<SpamMailboxInput>) => setD((x) => ({ ...x, ...p }));
  // Vorschläge nur beim Hinzufügen; ohne sie lässt sich die Adresse einfach eintippen
  const { value: found } = useLoad<SpamCandidates | null>(() => (box ? Promise.resolve(null) : api.spam.candidates()), [api, !box]);
  const [suggested, setSuggested] = useState('');
  /** Adresse gewählt oder eingetippt: Kunde und IMAP-Server ausfüllen, soweit bekannt */
  const choose = (address: string) => {
    const c = found?.items.find((i) => i.address === address.toLowerCase());
    const domain = address.toLowerCase().split('@')[1] ?? '';
    const own = found?.server && (c?.own || domain === found.server.domain) ? { ...found.server, imapTls: 'imaps' as const } : undefined;
    const s = own ?? found?.known.find((k) => k.domain === domain);
    // was von Hand als IMAP-Server eingetragen ist, bleibt stehen
    const free = !d.imapHost || d.imapHost === suggested;
    setSuggested(s?.imapHost ?? '');
    set({ username: address, ...(c ? { contactId: c.contactId } : {}), ...(!free ? {} : s ? { imapHost: s.imapHost, imapPort: s.imapPort, imapTls: s.imapTls } : { imapHost: '', imapPort: 993, imapTls: 'imaps' as const }) });
  };
  const advanced = ['imapPort', 'imapTls', 'folder'].some((f) => fieldError(err, f));
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      await api.spam.saveMailbox(box?.id ?? null, { ...d, password: password || undefined, expectedVersion: box?.version ?? 0 });
      notify.success(d.active ? 'Verbindung in Ordnung, Postfach gespeichert' : 'Postfach gespeichert');
      onSaved();
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title={box ? 'Zugang bearbeiten' : 'Postfach hinzufügen'}
      testId="mailscan-dialog"
      footer={
        <>
          <Button onPress={onClose}>Abbrechen</Button>
          <Button variant="primary" onPress={() => void save()} isPending={busy} isDisabled={!d.imapHost.trim() || !d.username.trim() || (!box && !password)} data-testid="mailscan-save">
            {d.active ? 'Prüfen und speichern' : 'Speichern'}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {box ? (
          <TextField label="Benutzername" value={d.username} onChange={(username) => set({ username })} error={fieldError(err, 'username')} placeholder="meist die E-Mail-Adresse" autoComplete="off" data-testid="mailscan-user" />
        ) : (
          <SelectField
            label="Welches Postfach soll geprüft werden?"
            value={d.username || null}
            onChange={(v) => (v ? choose(v) : set({ username: '' }))}
            options={[
              ...(found?.items ?? []).map((i) => ({ value: i.address, label: i.address, description: i.name, group: i.own ? 'Eigener Mailserver' : 'Adressen der Kontakte' })),
              ...(d.username && !found?.items.some((i) => i.address === d.username) ? [{ value: d.username, label: d.username, group: 'Eingegeben' }] : []),
            ]}
            onFreeText={choose}
            placeholder="Adresse suchen oder eingeben"
            error={fieldError(err, 'username')}
            data-testid="mailscan-user"
          />
        )}
        <ContactField label="Kunde" value={d.contactId} onChange={(contactId) => set({ contactId })} error={fieldError(err, 'contactId')} testId="mailscan-contact" />
        <FormGrid cols={2}>
          <TextField label="Kennwort" type="password" value={password} onChange={setPassword} error={fieldError(err, 'password')} placeholder={box ? 'Gespeichert, leer lassen zum Behalten' : ''} autoComplete="new-password" data-testid="mailscan-password" />
          <TextField label="IMAP-Server" value={d.imapHost} onChange={(imapHost) => set({ imapHost })} error={fieldError(err, 'imapHost')} placeholder="z. B. mail.infomaniak.com" data-testid="mailscan-host" />
        </FormGrid>
        <details open={advanced || undefined} data-testid="mailscan-advanced">
          <summary className="cursor-pointer text-sm">Erweitert</summary>
          <FormGrid cols={2} className="mt-2">
            <TextField label="IMAP-Port" type="number" value={String(d.imapPort)} onChange={(v) => set({ imapPort: Number(v) })} error={fieldError(err, 'imapPort')} />
            <SelectField<SpamMailboxInput['imapTls']>
              label="Verschlüsselung"
              value={d.imapTls}
              allowEmpty={false}
              onChange={(v) => v && set({ imapTls: v, imapPort: d.imapPort === (d.imapTls === 'imaps' ? 993 : 143) ? (v === 'imaps' ? 993 : 143) : d.imapPort })}
              options={[
                { value: 'imaps', label: 'IMAPS (SSL/TLS)' },
                { value: 'starttls', label: 'STARTTLS' },
              ]}
            />
            <TextField label="Ordner" value={d.folder} onChange={(folder) => set({ folder })} error={fieldError(err, 'folder')} />
          </FormGrid>
        </details>
        <Checkbox label="Dieses Postfach prüfen" checked={d.active} onChange={(active) => set({ active })} />
        <p className="text-xs text-[var(--muted)]">Nur mit schriftlicher Vereinbarung mit dem Kunden. Am besten ein eigenes App-Passwort verwenden, wenn der Anbieter es kann. Das Kennwort wird verschlüsselt gespeichert und nie wieder angezeigt.</p>
        {err && !(err instanceof ApiError && err.fieldErrors.length) ? (
          <p className="text-sm text-[var(--danger)]" role="alert" data-testid="mailscan-error">
            {errorMessage(err)}
          </p>
        ) : null}
      </div>
    </Dialog>
  );
}
