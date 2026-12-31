import { ASSISTANT_ACTION_TEXT, ASSISTANT_STATE_TEXT, isLightHtml, joinLight, lightEmpty, lightFromPlain, type AiConfig, type AssistantChat, type AssistantChatSummary, type AssistantMessage } from '@cmx/contracts';
import { Button, Check, cx, ErrorState, LoadingState, MessageSquare, Mic, MicOff, notify, PageHeader, SectionCard, Send, SimulatedBadge, Sparkles, StatusChip, SubCard, useFormat, X } from '@cmx/core';
import { useEffect, useRef, useState } from 'react';
import { useApp } from '../../app/context';
import { useDictation } from '../../app/useDictation';
import { errorMessage, useLoad } from '../../app/hooks';
import { PAGE_TEXT } from '../../app/nav';
import { LightText, LightTextField } from '../shared/RichTextField';

const POLL_MS = 1500;

/** Argumente eines Werkzeugs lesbar machen (oberste Ebene als Liste, verschachtelte Daten eingerückt) */
function ArgsView({ json }: { json: string | null }) {
  let v: unknown = null;
  try {
    v = json ? JSON.parse(json) : null;
  } catch {
    return <pre className="text-xs whitespace-pre-wrap break-all">{json}</pre>;
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const entries = Object.entries(v as Record<string, unknown>);
  if (!entries.length) return null;
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
      {entries.map(([k, val]) => (
        <div key={k} className="contents">
          <dt className="text-[var(--muted)]">{k}</dt>
          <dd className="min-w-0">{val !== null && typeof val === 'object' ? <pre className="text-xs whitespace-pre-wrap break-all">{JSON.stringify(val, null, 2)}</pre> : String(val)}</dd>
        </div>
      ))}
    </dl>
  );
}

const TONE = { pending: 'warning', approved: 'success', rejected: 'neutral', failed: 'danger' } as const;

export function MessageView({ m, busy, onApprove, onReject }: { m: AssistantMessage; busy: boolean; onApprove: () => void; onReject: () => void }) {
  const fmt = useFormat();
  if (m.role === 'user')
    return (
      <div className="flex justify-end" data-testid="assistant-msg-user">
        {isLightHtml(m.content) ? (
          <LightText value={m.content} className="cmx-on-accent max-w-[80%] rounded-2xl rounded-br-md bg-[var(--accent)] text-[var(--accent-foreground)] px-4 py-2" />
        ) : (
          <p className="max-w-[80%] rounded-2xl rounded-br-md bg-[var(--accent)] text-[var(--accent-foreground)] px-4 py-2 text-sm whitespace-pre-line">{m.content}</p>
        )}
      </div>
    );
  if (m.role === 'assistant')
    return (
      <div className="flex justify-start" data-testid="assistant-msg-assistant">
        <p className="max-w-[80%] rounded-2xl rounded-bl-md bg-[var(--cmx-icon-tile)] px-4 py-2 text-sm whitespace-pre-line">{m.content}</p>
      </div>
    );
  if (m.role === 'tool')
    return (
      <details className="text-xs text-[var(--muted)] pl-1" data-testid="assistant-msg-tool">
        <summary className="cursor-pointer select-none">Nachgeschlagen: {m.toolTitle ?? m.toolName}</summary>
        <div className="mt-1 space-y-1">
          <ArgsView json={m.toolArgs} />
          <pre className="whitespace-pre-wrap break-all max-h-40 overflow-auto">{m.content}</pre>
        </div>
      </details>
    );
  const state = m.actionState ?? 'pending';
  return (
    <SubCard
      title={`Vorschlag: ${m.toolTitle ?? m.toolName}`}
      icon={Sparkles}
      actions={
        <StatusChip tone={TONE[state]} dot>
          {ASSISTANT_ACTION_TEXT[state]}
        </StatusChip>
      }
      testId="assistant-msg-action"
    >
      <ArgsView json={m.toolArgs} />
      {state === 'pending' ? (
        <div className="mt-3 flex flex-wrap gap-2">
          <Button variant="primary" size="sm" icon={Check} onPress={onApprove} isDisabled={busy} data-testid="assistant-approve">
            Freigeben
          </Button>
          <Button size="sm" icon={X} onPress={onReject} isDisabled={busy} data-testid="assistant-reject">
            Ablehnen
          </Button>
        </div>
      ) : (
        <p className="mt-2 text-xs text-[var(--muted)]">
          {m.decidedBy ? `${m.decidedBy} · ` : ''}
          {m.decidedAt ? fmt.dateTime(m.decidedAt) : ''}
          {state === 'failed' && m.content ? ` · ${m.content}` : ''}
        </p>
      )}
    </SubCard>
  );
}

/**
 * KI-Assistent (14.12.2026): Qwen als Hauptclient. Gespräche mit der lokalen KI; sie schlägt nach und bereitet
 * Änderungen vor, die erst nach „Freigeben“ ausgeführt werden. Aufbau wie die Dashboards (Kacheln, Karten).
 */
export function AssistantPage({ id }: { id?: string }) {
  const { api } = useApp();
  const fmt = useFormat();
  const [cfg, setCfg] = useState<AiConfig | null>(null);
  const list = useLoad<AssistantChatSummary[]>(() => api.assistant.list(), [api]);
  const [chat, setChat] = useState<AssistantChat | null>(null);
  const [text, setText] = useState('');
  // Diktat hängt an den Text an, der beim Start im Feld steht; formatierter Text bekommt dafür eine neue Zeile
  const spoken = useRef('');
  const dictate = () => {
    if (!dict.listening) spoken.current = text.trimEnd();
    dict.toggle();
  };
  const addSpoken = (t: string) => {
    const base = spoken.current;
    setText(isLightHtml(base) ? (t ? joinLight([base, lightFromPlain(t)]) : base) : lightFromPlain([base, t].filter(Boolean).join(' ')));
  };
  const dict = useDictation({ onText: addSpoken, onError: (m) => notify.error("Mikrofon", m) });
  const [busy, setBusy] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    api.ai.config().then(setCfg, () => setCfg({ configured: false, model: '', simulated: false }));
    return () => clearTimeout(timer.current);
  }, [api]);

  useEffect(() => {
    endRef.current?.scrollIntoView?.({ block: 'end' });
  }, [chat?.messages.length, chat?.state]);

  /** Gespräch übernehmen; solange die KI arbeitet, regelmässig nachfragen */
  function show(c: AssistantChat) {
    setChat(c);
    clearTimeout(timer.current);
    if (c.state === 'running')
      timer.current = setTimeout(() => {
        api.assistant.get(c.id).then(
          (n) => {
            show(n);
            if (n.state !== 'running') list.reload();
          },
          (e) => notify.error('KI-Assistent', errorMessage(e)),
        );
      }, POLL_MS);
  }

  async function open(id: string) {
    try {
      show(await api.assistant.get(id));
    } catch (e) {
      notify.error('Gespräch', errorMessage(e));
    }
  }

  // Aus dem Dashboard („Letzte Gespräche“): dieses Gespräch gleich öffnen
  useEffect(() => {
    if (id) void open(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  async function act(fn: () => Promise<AssistantChat>) {
    setBusy(true);
    try {
      show(await fn());
      list.reload();
    } catch (e) {
      notify.error('KI-Assistent', errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const send = () => {
    dict.stop();
    const t = text.trim();
    if (lightEmpty(t) || busy || chat?.state === 'running') return;
    void act(async () => {
      const c = await api.assistant.send(t, chat?.id ?? null);
      setText('');
      return c;
    });
  };

  const chats = list.value ?? [];
  const notConfigured = cfg && !cfg.configured;

  return (
    <div data-testid="page-assistant">
      <PageHeader
        title={PAGE_TEXT.assistant!.title}
        subtitle={PAGE_TEXT.assistant!.subtitle}
        icon={Sparkles}
        onAdd={() => {
          clearTimeout(timer.current);
          setChat(null);
          setText('');
          // Plus = neues Gespräch: Cursor direkt ins Eingabefeld (15.12.2026)
          setTimeout(() => document.querySelector<HTMLElement>('[data-testid="assistant-input"]')?.focus(), 0);
        }}
        addLabel="Neues Gespräch"
        badge={cfg?.simulated ? <SimulatedBadge>Simulierte KI</SimulatedBadge> : undefined}
      />

      <div className="grid gap-4 grid-cols-1 lg:grid-cols-[300px_1fr]">
        <SectionCard title="Gespräche" icon={MessageSquare}>
          {list.status === 'loading' ? (
            <LoadingState rows={3} />
          ) : list.status === 'error' ? (
            <ErrorState message={list.error} onRetry={list.reload} />
          ) : chats.length === 0 ? (
            <p className="text-sm text-[var(--muted)]">Noch keine Gespräche.</p>
          ) : (
            <ul className="-mx-2" data-testid="assistant-chats">
              {chats.map((c, i) => (
                <li key={c.id} className={i < chats.length - 1 ? 'border-b border-[var(--border)]' : undefined}>
                  <button
                    type="button"
                    onClick={() => void open(c.id)}
                    className={`w-full text-left px-2 py-2 rounded-lg hover:bg-[var(--default)] ${chat?.id === c.id ? 'bg-[var(--default)]' : ''}`}
                    data-testid="assistant-chat"
                  >
                    <span className="block text-sm font-medium truncate">{c.title}</span>
                    <span className="block text-xs text-[var(--muted)]">
                      {ASSISTANT_STATE_TEXT[c.state]} · {fmt.dateTime(c.updatedAt)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </SectionCard>

        <SectionCard title={chat?.title ?? 'Neues Gespräch'} icon={Sparkles} actions={chat ? <StatusChip tone={chat.state === 'failed' ? 'danger' : chat.state === 'waiting' ? 'warning' : 'neutral'}>{ASSISTANT_STATE_TEXT[chat.state]}</StatusChip> : undefined}>
          {notConfigured ? (
            <p className="text-sm text-[var(--muted)]" data-testid="assistant-not-configured">
              Die KI ist nicht eingerichtet. Die Administration hinterlegt Ollama und das freigegebene Qwen-Modell (CMX_AI_URL, CMX_AI_MODEL, CMX_AI_MODEL_DIGEST).
            </p>
          ) : (
            <>
              <div className={`space-y-3 overflow-y-auto pr-1 ${chat ? 'min-h-[240px] max-h-[60vh]' : ''}`} data-testid="assistant-messages">
                {!chat ? (
                  // kompakter Hinweis statt grossem Leerzustand – der Platz gehört dem Eingabefeld (15.12.2026)
                  <p className="text-sm text-[var(--muted)]" data-testid="assistant-empty">
                    <strong className="font-semibold text-[var(--foreground)]">Was soll ich erledigen?</strong> Zum Beispiel: „Welche Tickets sind offen?“, „Schreib Kunde Sohn eine Rechnung über die Betreuung Dezember“ oder „Auf welchem Server ist noch Platz für eine Website?“. Änderungen führe ich erst nach deiner Freigabe aus.
                  </p>
                ) : (
                  chat.messages.map((m) => (
                    <MessageView
                      key={m.id}
                      m={m}
                      busy={busy || chat.state === 'running'}
                      onApprove={() => void act(() => api.assistant.approve(chat.id, m.id))}
                      onReject={() => void act(() => api.assistant.reject(chat.id, m.id))}
                    />
                  ))
                )}
                {chat?.state === 'running' ? (
                  <p role="status" className="text-sm text-[var(--muted)]" data-testid="assistant-running">
                    Die lokale KI arbeitet …
                  </p>
                ) : null}
                {chat?.state === 'failed' ? (
                  <p role="alert" className="text-sm text-[var(--danger)]" data-testid="assistant-failed">
                    {chat.error || 'Die KI ist fehlgeschlagen.'}
                  </p>
                ) : null}
                <div ref={endRef} />
              </div>
              <div className={`${chat ? 'mt-4' : 'mt-3'} flex items-end gap-2 max-sm:flex-col max-sm:items-stretch`}>
                <div
                  className="relative flex-1 min-w-0"
                  onKeyDownCapture={(e) => {
                    if (e.key === 'Enter' && e.shiftKey && (e.target as HTMLElement).matches('[contenteditable="true"], textarea')) {
                      e.preventDefault();
                      send();
                    }
                  }}
                >
                <LightTextField
                  aria-label="Nachricht an die KI"
                  fieldClassName="pr-12"
                  rows={chat ? 2 : 9}
                  value={text}
                  onChange={setText}
                  hint="Shift+Enter sendet"
                  data-testid="assistant-input"
                />
                {/* Diktat (15.12.2026): Mikrofon im Textfeld – Klick startet, erneuter Klick beendet; Pausen beenden nicht */}
                {dict.supported ? (
                  <button
                    type="button"
                    aria-label={dict.listening ? 'Diktat beenden' : 'Diktieren'}
                    aria-pressed={dict.listening}
                    title={dict.listening ? 'Diktat beenden' : 'Diktieren – erneut klicken zum Beenden'}
                    onClick={dictate}
                    className={cx(
                      'absolute right-3 top-12 grid size-9 place-items-center rounded-full transition-colors shadow-sm',
                      dict.listening ? 'bg-[var(--danger)] text-white animate-pulse' : 'bg-[var(--accent-soft,var(--default))] text-[var(--accent)] hover:bg-[var(--accent)] hover:text-white',
                    )}
                    data-testid="assistant-mic"
                  >
                    {dict.listening ? <MicOff size={18} aria-hidden /> : <Mic size={18} aria-hidden />}
                  </button>
                ) : null}
                {dict.listening ? <span className="absolute right-14 top-14 text-xs text-[var(--danger)]">Ich höre zu …</span> : null}
                </div>
                <Button variant="primary" icon={Send} onPress={send} isPending={busy} isDisabled={lightEmpty(text) || busy || chat?.state === 'running'} data-testid="assistant-send">
                  Senden
                </Button>
              </div>
            </>
          )}
        </SectionCard>
      </div>
    </div>
  );
}
