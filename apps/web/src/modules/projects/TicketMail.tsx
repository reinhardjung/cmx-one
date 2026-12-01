import {
  ApiError,
  INBOUND_STATE_TEXT,
  TICKET_MAIL_STATE_TEXT,
  type InboundAction,
  type InboundMail,
  type RecordComment,
  type TicketConversation,
  type TicketInbox,
  type TicketInboxInput,
} from '@cmx/contracts';
import { Button, Checkbox, ConfirmDialog, Dialog, FormGrid, IconButton, Inbox, Mail, notify, Pencil, Plus, RefreshCw, SectionCard, SelectField, Send, StatusChip, Tabs, TextArea, TextField, useFormat, type Tone } from '@cmx/core';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useApp } from '../../app/context';
import { errorMessage } from '../../app/hooks';
import { navigate } from '../../app/router';
import { UserField } from '../shared/fields';

/**
 * Altversion „E-Mail-Eingänge“ (CMX Projects, 5.7): Support-Postfächer erzeugen Tickets, Kundenantworten landen
 * eindeutig zugeordnet als öffentliche Kommentare, Unklares in der Quarantäne (Eingangsprotokoll). Öffentliche
 * Antworten gehen nur auf ausdrücklichen Wunsch per E-Mail an freigegebene Empfänger – interne Kommentare nie.
 */
const fieldError = (e: unknown, field: string) => (e instanceof ApiError ? e.fieldErrors.find((f) => f.field === field)?.message : undefined);

const EMPTY: TicketInboxInput = {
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
  allowedSenders: [],
  responsibleUserId: null,
  responsibleGroupIds: [],
  autoAck: true,
  expectedVersion: 0,
};

/* ------------------------------------------------------------------------------- Einstellungen → Tickets */
export function TicketInboxesPanel() {
  const { api } = useApp();
  const fmt = useFormat();
  const [items, setItems] = useState<TicketInbox[] | null>(null);
  const [edit, setEdit] = useState<TicketInbox | 'new' | null>(null);
  const [busy, setBusy] = useState('');
  const load = useCallback(() => api.ticketMail.inboxes().then(setItems, (e) => notify.error('E-Mail-Eingänge nicht geladen', errorMessage(e))), [api]);
  useEffect(() => void load(), [load]);
  const run = async (id: string, what: 'test' | 'poll') => {
    setBusy(`${what}:${id}`);
    try {
      if (what === 'test') {
        const r = await api.ticketMail.testInbox(id);
        (r.ok ? notify.success : notify.error)(r.ok ? 'Verbindung in Ordnung' : 'Verbindung fehlgeschlagen', r.message);
      } else {
        const r = await api.ticketMail.poll(id);
        notify.success('Abruf ausgeführt', `${r.message}${r.processed || r.quarantined ? ` Übernommen: ${r.processed}, zurückgestellt: ${r.quarantined}.` : ''}`);
      }
      await load();
    } catch (e) {
      notify.error(what === 'test' ? 'Test fehlgeschlagen' : 'Abruf fehlgeschlagen', errorMessage(e));
    } finally {
      setBusy('');
    }
  };
  return (
    <section className="space-y-3" data-testid="ticket-inboxes">
      <div className="flex items-center gap-2">
        <h3 className="font-semibold flex items-center gap-2">
          <Inbox size={18} className="text-[var(--accent)]" aria-hidden /> E-Mail-Eingänge
        </h3>
        <span className="flex-1" />
        <Button size="sm" variant="primary" onPress={() => setEdit('new')} data-testid="inbox-add">
          <Plus size={16} aria-hidden /> E-Mail-Eingang
        </Button>
      </div>
      <p className="text-sm text-[var(--muted)]">
        Neue Nachrichten an ein Support-Postfach werden zu Tickets, Antworten werden dem richtigen Ticket zugeordnet. Das Postfach wird nur gelesen; übernommen werden Nachrichten, die nach der Aktivierung eintreffen. Unklare Nachrichten werden zurückgestellt und erscheinen im Eingangsprotokoll.
      </p>
      {!items ? null : !items.length ? (
        <p className="text-sm text-[var(--muted)]">Noch kein E-Mail-Eingang eingerichtet.</p>
      ) : (
        <ul className="space-y-2">
          {items.map((b) => (
            <li key={b.id} className="rounded-xl border border-[var(--border)] p-3 flex flex-wrap items-center gap-x-3 gap-y-1" data-testid="inbox-item">
              <div className="min-w-0 flex-1">
                <div className="font-medium flex items-center gap-2">
                  {b.label}
                  <StatusChip tone={!b.enabled ? 'neutral' : b.lastError ? 'danger' : 'success'}>{!b.enabled ? 'Deaktiviert' : b.lastError ? 'Fehler' : 'Aktiv'}</StatusChip>
                  {b.autoAck ? <StatusChip>Eingangsbestätigung</StatusChip> : null}
                </div>
                <div className="text-sm text-[var(--muted)] break-all">
                  {b.address} · IMAP {b.imapHost} · {b.lastPollAt ? `zuletzt abgerufen ${fmt.dateTime(b.lastPollAt)}` : 'noch nie abgerufen'}
                </div>
                {b.lastError ? <div className="text-sm text-[var(--danger)]">{b.lastError}</div> : null}
              </div>
              <Button size="sm" onPress={() => void run(b.id, 'test')} isPending={busy === `test:${b.id}`} data-testid="inbox-test">
                Verbindung testen
              </Button>
              <Button size="sm" onPress={() => void run(b.id, 'poll')} isPending={busy === `poll:${b.id}`} isDisabled={!b.enabled} data-testid="inbox-poll">
                <RefreshCw size={14} aria-hidden /> Jetzt abrufen
              </Button>
              <IconButton icon={Pencil} label={`${b.label} bearbeiten`} onPress={() => setEdit(b)} />
            </li>
          ))}
        </ul>
      )}
      <InboxDialog
        value={edit}
        onClose={() => setEdit(null)}
        onSaved={async () => {
          setEdit(null);
          await load();
        }}
      />
      <InboundLog />
    </section>
  );
}

function InboxDialog({ value, onClose, onSaved }: { value: TicketInbox | 'new' | null; onClose: () => void; onSaved: () => Promise<void> }) {
  const { api, lookups } = useApp();
  const [d, setD] = useState<TicketInboxInput>(EMPTY);
  const [senders, setSenders] = useState('');
  const [password, setPassword] = useState('');
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const existing = value && value !== 'new' ? value : null;
  useEffect(() => {
    if (!value) return;
    const base = existing ? { ...EMPTY, ...existing, expectedVersion: existing.version } : EMPTY;
    setD(base);
    setSenders(base.allowedSenders.join('\n'));
    setPassword('');
    setErr(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  const groups = useMemo(() => lookups.filter((l) => l.type === 'project.group').sort((a, b) => a.sortOrder - b.sortOrder || a.label.localeCompare(b.label, 'de-CH')), [lookups]);
  const set = (p: Partial<TicketInboxInput>) => setD((x) => ({ ...x, ...p }));
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      const allowedSenders = senders
        .split(/[\n,;]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      await api.ticketMail.saveInbox(existing?.id ?? null, { ...d, allowedSenders, password: password || undefined });
      notify.success('E-Mail-Eingang gespeichert', d.enabled ? 'Der erste Abruf setzt den Startpunkt.' : 'Eingang ist deaktiviert.');
      await onSaved();
    } catch (e) {
      setErr(e);
      notify.error('Nicht gespeichert', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open={!!value}
      onClose={onClose}
      title={existing ? `E-Mail-Eingang ${existing.label}` : 'Neuer E-Mail-Eingang'}
      size="lg"
      testId="inbox-dialog"
      footer={
        <>
          <Button onPress={onClose}>Abbrechen</Button>
          <Button variant="primary" onPress={() => void save()} isPending={busy} data-testid="inbox-save">
            Speichern
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <FormGrid cols={2}>
          <TextField label="Bezeichnung" required value={d.label} onChange={(v) => set({ label: v })} error={fieldError(err, 'label')} data-testid="inbox-label" />
          <TextField label="E-Mail-Adresse des Postfachs" required type="email" value={d.address} onChange={(v) => set({ address: v })} error={fieldError(err, 'address')} data-testid="inbox-address" placeholder="support@example.ch" />
          <TextField label="Benutzername" required value={d.username} onChange={(v) => set({ username: v })} autoComplete="off" error={fieldError(err, 'username')} data-testid="inbox-user" />
          <TextField
            label="Passwort"
            required={!existing}
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={setPassword}
            error={fieldError(err, 'password')}
            placeholder={existing?.passwordConfigured ? 'Gespeichert – leer lassen zum Beibehalten' : ''}
            data-testid="inbox-password"
          />
        </FormGrid>
        <FormGrid cols={4}>
          <TextField label="IMAP-Server" required value={d.imapHost} onChange={(v) => set({ imapHost: v })} error={fieldError(err, 'imapHost')} data-testid="inbox-imap-host" className="col-span-2" />
          <TextField label="IMAP-Port" type="number" value={String(d.imapPort)} onChange={(v) => set({ imapPort: Number(v) })} error={fieldError(err, 'imapPort')} />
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
          <TextField label="SMTP-Server" required value={d.smtpHost} onChange={(v) => set({ smtpHost: v })} error={fieldError(err, 'smtpHost')} data-testid="inbox-smtp-host" className="col-span-2" />
          <TextField label="SMTP-Port" type="number" value={String(d.smtpPort)} onChange={(v) => set({ smtpPort: Number(v) })} error={fieldError(err, 'smtpPort')} />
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
          <TextField label="Ordner" value={d.imapFolder} onChange={(v) => set({ imapFolder: v })} error={fieldError(err, 'imapFolder')} className="col-span-2" />
          <TextField label="Absendername der Antworten" value={d.fromName} onChange={(v) => set({ fromName: v })} className="col-span-2" />
        </FormGrid>
        <div className="space-y-3">
          <h4 className="font-semibold text-sm">Neue Tickets</h4>
          <FormGrid cols={2}>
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
            <UserField label="Zuständige Person" value={d.responsibleUserId} onChange={(v) => set({ responsibleUserId: v })} />
          </FormGrid>
          {d.senderPolicy === 'allowlist' ? (
            <TextArea label="Zugelassene Absender (Adresse oder @domain, je Zeile)" rows={3} value={senders} onChange={setSenders} error={fieldError(err, 'allowedSenders')} data-testid="inbox-senders" />
          ) : null}
          {groups.length ? (
            <div>
              <div className="text-sm font-medium mb-1">Projektgruppen mit Freigabe „Bearbeiten“</div>
              <div className="flex flex-wrap gap-x-4 gap-y-1">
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
          {fieldError(err, 'responsibleUserId') ? <p className="text-sm text-[var(--danger)]">{fieldError(err, 'responsibleUserId')}</p> : null}
          <div className="flex flex-wrap gap-x-6 gap-y-2">
            <Checkbox label="Eingangsbestätigung mit Ticketnummer senden" checked={d.autoAck} onChange={(v) => set({ autoAck: v })} />
            <Checkbox label="Eingang aktiv" checked={d.enabled} onChange={(v) => set({ enabled: v })} data-testid="inbox-enabled" />
          </div>
        </div>
        <p className="text-xs text-[var(--muted)]">
          Nur verschlüsselte Verbindungen (IMAPS/STARTTLS, SMTPS/STARTTLS) mit Zertifikatsprüfung. Das Passwort wird verschlüsselt gespeichert und nie angezeigt. Die Zuständigkeit legt die Administration fest – nie die Absenderadresse.
        </p>
      </div>
    </Dialog>
  );
}

const STATE_TONE: Record<InboundMail['state'], Tone> = { processed: 'success', quarantined: 'warning', discarded: 'neutral' };

function InboundLog() {
  const { api } = useApp();
  const fmt = useFormat();
  const [tab, setTab] = useState<'quarantined' | 'all'>('quarantined');
  const [items, setItems] = useState<InboundMail[] | null>(null);
  const [confirm, setConfirm] = useState<InboundMail | null>(null);
  const load = useCallback(() => api.ticketMail.inbound(tab === 'all' ? undefined : tab).then(setItems, (e) => notify.error('Eingangsprotokoll nicht geladen', errorMessage(e))), [api, tab]);
  useEffect(() => void load(), [load]);
  const act = async (m: InboundMail, action: InboundAction) => {
    try {
      const r = await api.ticketMail.resolveInbound(m.id, action);
      notify.success(action === 'discard' ? 'Nachricht verworfen' : r.state === 'processed' ? 'Nachricht übernommen' : 'Weiterhin zurückgestellt', r.reason);
      await load();
    } catch (e) {
      notify.error('Aktion fehlgeschlagen', errorMessage(e));
    }
  };
  return (
    <div className="space-y-2 pt-2" data-testid="inbound-log">
      <h3 className="font-semibold">Eingangsprotokoll</h3>
      <Tabs
        label="Eingangsprotokoll"
        selected={tab}
        onChange={setTab}
        tabs={[
          { key: 'quarantined', label: 'Zurückgestellt' },
          { key: 'all', label: 'Alle Nachrichten' },
        ]}
      />
      {!items ? null : !items.length ? (
        <p className="text-sm text-[var(--muted)]">{tab === 'quarantined' ? 'Keine zurückgestellten Nachrichten.' : 'Noch keine Nachrichten abgerufen.'}</p>
      ) : (
        <ul className="space-y-2">
          {items.map((m) => (
            <li key={m.id} className="rounded-xl border border-[var(--border)] p-3 text-sm" data-testid="inbound-item">
              <div className="flex flex-wrap items-center gap-2">
                <StatusChip tone={STATE_TONE[m.state]}>{INBOUND_STATE_TEXT[m.state]}</StatusChip>
                <span className="font-medium break-all">{m.subject || '(Ohne Betreff)'}</span>
                <span className="text-[var(--muted)] break-all">
                  {m.sender || 'unbekannt'} · {m.inboxLabel} · {fmt.dateTime(m.receivedAt)}
                </span>
              </div>
              {m.reason ? <div className="text-[var(--muted)] mt-1">{m.reason}</div> : null}
              <div className="flex flex-wrap gap-2 mt-2">
                {m.ticketId ? (
                  <Button size="sm" onPress={() => navigate(`#/tickets/${m.ticketId}?module=tickets`)}>
                    Ticket {m.ticketNumber} öffnen
                  </Button>
                ) : null}
                {m.state === 'quarantined' ? (
                  <>
                    {m.retryable ? (
                      <>
                        <Button size="sm" onPress={() => void act(m, 'retry')} data-testid="inbound-retry">
                          Erneut prüfen
                        </Button>
                        <Button size="sm" variant="primary" onPress={() => void act(m, 'create')} data-testid="inbound-create">
                          Als neues Ticket übernehmen
                        </Button>
                      </>
                    ) : null}
                    <Button size="sm" variant="danger" onPress={() => setConfirm(m)} data-testid="inbound-discard">
                      Verwerfen
                    </Button>
                  </>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
      <ConfirmDialog
        open={!!confirm}
        title="Nachricht verwerfen?"
        message="Die zurückgestellte Nachricht wird nicht übernommen. Das Original bleibt im Postfach."
        confirmLabel="Verwerfen"
        onClose={() => setConfirm(null)}
        onConfirm={async () => {
          const m = confirm!;
          setConfirm(null);
          await act(m, 'discard');
        }}
      />
    </div>
  );
}

/* ------------------------------------------------------------------------------- Ticket: Konversation */
export interface CommentMail {
  /** unter dem Eingabefeld, nur bei öffentlicher Antwort */
  compose: ReactNode;
  afterAdd: (c: RecordComment) => Promise<void>;
  badge: (c: RecordComment) => ReactNode;
  action: (c: RecordComment) => ReactNode;
}

/** E-Mail-Konversation eines Tickets: Empfängerwahl beim Kommentieren, Versandstatus je Antwort, Übersichtskarte */
export function useTicketMail(ticketId: string | undefined, canWrite: boolean, version?: number): { mail: CommentMail | undefined; card: ReactNode } {
  const { api } = useApp();
  const fmt = useFormat();
  const [conv, setConv] = useState<TicketConversation | null>(null);
  const [send, setSend] = useState(true);
  const [target, setTarget] = useState<string | null>(null);
  const load = useCallback(() => (ticketId ? api.ticketMail.conversation(ticketId).then(setConv, () => setConv(null)) : Promise.resolve()), [api, ticketId]);
  useEffect(() => {
    void load();
  }, [load, version]);
  // offene Versandaufträge: Status nachladen, bis der Worker sie übergeben hat
  const pending = conv?.messages.some((m) => m.state === 'pending' || m.state === 'leased' || m.state === 'sending');
  useEffect(() => {
    if (!pending) return;
    const t = setInterval(() => void load(), 5000);
    return () => clearInterval(t);
  }, [pending, load]);

  const targets = useMemo(() => {
    if (!conv) return [];
    const label = (id: string) => conv.inboxes.find((b) => b.id === id)?.label ?? '';
    const out = conv.contacts.filter((c) => conv.inboxes.some((b) => b.id === c.inboxId)).map((c) => ({ value: `${c.inboxId}|${c.address}`, label: `${c.address} (über ${label(c.inboxId)})` }));
    if (conv.canStart)
      for (const b of conv.inboxes)
        for (const s of conv.suggestions) if (!out.some((o) => o.value === `${b.id}|${s}`)) out.push({ value: `${b.id}|${s}`, label: `${s} (über ${b.label}, neue Konversation)` });
    return out;
  }, [conv]);
  useEffect(() => {
    if (!targets.some((t) => t.value === target)) setTarget(targets[0]?.value ?? null);
  }, [targets, target]);

  if (!ticketId || !conv) return { mail: undefined, card: null };
  const reply = async (c: RecordComment, to: string) => {
    const [inboxId, recipient] = to.split('|') as [string, string];
    try {
      await api.ticketMail.reply(ticketId, { commentId: c.id, inboxId, recipient });
      notify.success('Antwort wird per E-Mail versandt', recipient);
    } catch (e) {
      notify.error('E-Mail nicht beauftragt', errorMessage(e));
    }
    await load();
  };
  const sentFor = (c: RecordComment) => conv.messages.filter((m) => m.commentId === c.id);
  const mail: CommentMail = {
    compose: !canWrite ? null : targets.length ? (
      <div className="flex flex-wrap items-center gap-2" data-testid="comment-mail">
        <Checkbox label="Per E-Mail senden an" checked={send} onChange={setSend} data-testid="comment-mail-send" />
        <SelectField aria-label="Empfänger" required value={target} onChange={setTarget} options={targets} isDisabled={!send} className="min-w-64" data-testid="comment-mail-to" />
      </div>
    ) : (
      <span className="text-xs text-[var(--muted)]">Keine E-Mail-Konversation – die Antwort bleibt im Ticket.</span>
    ),
    afterAdd: async (c) => {
      if (c.visibility === 'public' && send && target && targets.length) await reply(c, target);
    },
    badge: (c) =>
      c.externalEmail ? (
        <StatusChip tone="accent">
          <Mail size={12} aria-hidden /> per E-Mail
        </StatusChip>
      ) : (
        sentFor(c).map((m) => (
          <StatusChip key={m.id} tone={m.state === 'accepted' ? 'success' : m.state === 'failed' || m.state === 'unknown' ? 'danger' : 'neutral'}>
            <span data-testid="comment-mail-state" title={m.lastError || m.recipient}>
              {TICKET_MAIL_STATE_TEXT[m.state]}
            </span>
          </StatusChip>
        ))
      ),
    action: (c) =>
      canWrite && c.visibility === 'public' && !c.externalEmail && !sentFor(c).length && target ? <IconButton icon={Send} size="sm" label="Per E-Mail senden" onPress={() => void reply(c, target)} tooltip={false} /> : null,
  };
  const label = (id: string) => conv.inboxes.find((b) => b.id === id)?.label ?? 'Eingang deaktiviert';
  const card =
    conv.contacts.length || conv.messages.length ? (
      <SectionCard title="E-Mail-Konversation" icon={Mail}>
        <div className="space-y-3 text-sm" data-testid="ticket-mail-card">
          <div>
            <div className="text-xs text-[var(--muted)] mb-1">Freigegebene Gesprächspartner</div>
            {conv.contacts.length ? (
              <ul>
                {conv.contacts.map((c) => (
                  <li key={`${c.inboxId}|${c.address}`} className="break-all">
                    {c.address} <span className="text-[var(--muted)]">({label(c.inboxId)})</span>
                  </li>
                ))}
              </ul>
            ) : (
              <span className="text-[var(--muted)]">–</span>
            )}
          </div>
          {conv.messages.length ? (
            <div>
              <div className="text-xs text-[var(--muted)] mb-1">Versand</div>
              <ul className="space-y-1">
                {[...conv.messages].reverse().map((m) => (
                  <li key={m.id} data-testid="ticket-mail-message">
                    <span className="font-medium">{m.kind === 'ack' ? 'Eingangsbestätigung' : 'Antwort'}</span> an {m.recipient} · {fmt.dateTime(m.acceptedAt ?? m.createdAt)}
                    <div className={m.state === 'failed' || m.state === 'unknown' ? 'text-[var(--danger)]' : 'text-[var(--muted)]'}>
                      {TICKET_MAIL_STATE_TEXT[m.state]}
                      {m.lastError && m.state !== 'accepted' ? ` – ${m.lastError}` : ''}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          <p className="text-xs text-[var(--muted)]">Eine SMTP-Annahme bestätigt keine Zustellung beim Empfänger.</p>
        </div>
      </SectionCard>
    ) : null;
  return { mail, card };
}
