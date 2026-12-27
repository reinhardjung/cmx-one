import {
  INBOUND_STATE_TEXT,
  TICKET_MAIL_STATE_TEXT,
  type InboundAction,
  type InboundMail,
  type RecordComment,
  type TicketConversation,
  type TicketInbox,
} from '@cmx/contracts';
import { Button, Checkbox, ConfirmDialog, IconButton, Inbox, Mail, notify, Pencil, Plus, RefreshCw, SectionCard, SelectField, Send, StatusChip, Tabs, useFormat, type Tone } from '@cmx/core';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useApp } from '../../app/context';
import { errorMessage } from '../../app/hooks';
import { href, navigate, useRoute } from '../../app/router';
import { originParam } from '../shared/backTo';

/**
 * Altversion „E-Mail-Eingänge“ (CMX Projects, 5.7): Support-Postfächer erzeugen Tickets, Kundenantworten landen
 * eindeutig zugeordnet als öffentliche Kommentare, Unklares in der Quarantäne (Eingangsprotokoll). Öffentliche
 * Antworten gehen nur auf ausdrücklichen Wunsch per E-Mail an freigegebene Empfänger – interne Kommentare nie.
 */

/* ------------------------------------------------------------------------------- Einstellungen → Tickets */
/** `onLeave` schliesst die Einstellungen, bevor die Editor-Seite öffnet (Regel 111). */
export function TicketInboxesPanel({ onLeave }: { onLeave: () => void }) {
  const { api } = useApp();
  const fmt = useFormat();
  const [items, setItems] = useState<TicketInbox[] | null>(null);
  const mod = useRoute().params.get('module') ?? 'start';
  const open = (id: string) => (onLeave(), navigate(href(`ticket-inboxes/${id}`, mod, originParam())));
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
        <Button size="sm" variant="primary" onPress={() => open('new')} data-testid="inbox-add">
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
              <IconButton icon={Pencil} label={`${b.label} bearbeiten`} onPress={() => open(b.id)} />
            </li>
          ))}
        </ul>
      )}
      <InboundLog />
    </section>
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
        <SelectField searchable aria-label="Empfänger" required value={target} onChange={setTarget} options={targets} isDisabled={!send} className="min-w-64" data-testid="comment-mail-to" />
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
