import type { AssistantChat, SearchHit } from '@cmx/contracts';
import { ASSISTANT_LIMITS, ASSISTANT_STATE_TEXT, lightFromPlain } from '@cmx/contracts';
import { IconButton, Mic, MicOff, notify, Search, Send, Sparkles, StatusChip, X, cx } from '@cmx/core';
import { useEffect, useId, useRef, useState, type RefObject } from 'react';
import { useApp } from '../app/context';
import { errorMessage } from '../app/hooks';
import { MODULES } from '../app/nav';
import { href, navigate } from '../app/router';
import { useDictation } from '../app/useDictation';
import { MessageView } from '../modules/assistant/Assistant';

const POLL_MS = 1500;

/** Klingt der Text nach einem Auftrag oder einer Frage an die KI (statt nach einem Suchbegriff)? */
const COMMAND_RE = /^(bitte|erstell|leg|lege|schreib|mach|starte?|erfass|füg|füge|trag|ändere?|änder|setz|send|schick|plane?|buch|zeig|such|finde?|wie|was|welche[rsmn]?|wer|wo|wann|warum|gib|hol|neue[rsn]?|neu)\b/i;
const looksLikeCommand = (t: string) => COMMAND_RE.test(t.trim()) || t.trim().split(/\s+/).length >= 5 || t.includes('?');

/** Gruppentitel in der Mehrzahl (Treffer liefern die Einzahl, z. B. „Kontakt“) */
const PLURAL: Record<string, string> = { Kontakt: 'Kontakte', Beleg: 'Belege', Projekt: 'Projekte', Aufgabe: 'Aufgaben', Ticket: 'Tickets', Datei: 'Dateien', Instanz: 'Instanzen', Zugangsdaten: 'Zugangsdaten', Snippet: 'Snippets', 'SSH-Key': 'SSH-Keys' };
const plural = (l: string) => PLURAL[l] ?? l;

type Row = { kind: 'ai' } | { kind: 'hit'; hit: SearchHit };

/**
 * Globale Suche und KI-Befehlszeile (14.12.2026).
 * Suchbegriff → Treffer über alle berechtigten Module (Rechte filtert der Adapter/Server).
 * Auftrag (getippt oder per Mikrofon diktiert) → geht an die lokale KI (KI-Assistent). Sie schlägt nach und legt
 * Änderungen (Kontakt, Artikel, Rechnung …) als Vorschlag vor; ausgeführt wird erst nach „Freigeben“ im Panel.
 */
export function GlobalSearch() {
  const { api } = useApp();
  const id = useId();
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<SearchHit[]>([]);
  // „nur hier suchen“ (16.12.2026): Suche auf ein Modul eingegrenzt; ✕ oder leeres Feld hebt es auf
  const [only, setOnly] = useState<{ entity: SearchHit['entity']; label: string } | null>(null);
  const [open, setOpen] = useState(false);
  const [focused, setFocused] = useState(false);
  const [active, setActive] = useState(0);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [aiReady, setAiReady] = useState(false);
  const [chat, setChat] = useState<AssistantChat | null>(null);
  const [panel, setPanel] = useState(false);
  const [sending, setSending] = useState(false);
  const [reply, setReply] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const endRef = useRef<HTMLDivElement | null>(null);
  const deskRef = useRef<HTMLInputElement>(null);
  const mobRef = useRef<HTMLInputElement>(null);
  const focus = () => {
    if (window.matchMedia('(min-width: 1280px)').matches) deskRef.current?.focus();
    else {
      setMobileOpen(true);
      setTimeout(() => mobRef.current?.focus(), 0);
    }
  };

  useEffect(() => {
    api.ai.config().then(
      (c) => setAiReady(c.configured),
      () => setAiReady(false),
    );
    return () => clearTimeout(timer.current);
  }, [api]);

  useEffect(() => {
    endRef.current?.scrollIntoView?.({ block: 'end' });
  }, [chat?.messages.length, chat?.state]);

  useEffect(() => {
    if (q.trim().length < 2) {
      setHits([]);
      if (!q.trim()) setOnly(null);
      return;
    }
    let alive = true;
    setBusy(true);
    const t = setTimeout(() => {
      api.search(q, only?.entity).then(
        (h) => alive && (setHits(h), setErr(''), setActive(0), setBusy(false)),
        (e) => alive && (setErr(errorMessage(e)), setBusy(false)),
      );
    }, 200);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [q, api, only]);

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        focus();
      }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);

  /* ------------------------------------------------------------ KI */

  /** KI hat open_page aufgerufen: Seite öffnen, Panel bleibt offen (jede Anweisung nur einmal) */
  const handled = useRef(new Set<string>());
  function openPages(c: AssistantChat) {
    for (const m of c.messages) {
      if (m.toolName !== 'open_page' || m.role !== 'tool' || handled.current.has(m.id)) continue;
      handled.current.add(m.id);
      try {
        const o = (JSON.parse(m.content) as { open?: { page: string; filters?: Record<string, string> } }).open;
        if (!o) continue;
        const mod = MODULES.find((x) => x.items.some((i) => i.path === o.page))?.key ?? 'start';
        const extra = Object.fromEntries(Object.entries(o.filters ?? {}).map(([k, v]) => [`f.${k}`, v]));
        navigate(href(o.page, mod, extra));
      } catch {
        /* keine gültige Anweisung */
      }
    }
  }

  function show(c: AssistantChat) {
    setChat(c);
    openPages(c);
    clearTimeout(timer.current);
    if (c.state === 'running')
      timer.current = setTimeout(() => {
        api.assistant.get(c.id).then(show, (e) => notify.error('KI', errorMessage(e)));
      }, POLL_MS);
  }

  async function act(fn: () => Promise<AssistantChat>) {
    setSending(true);
    try {
      show(await fn());
    } catch (e) {
      notify.error('KI', errorMessage(e));
    } finally {
      setSending(false);
    }
  }

  /** Auftrag an die KI: neues Gespräch, oder Fortsetzung, solange das Panel offen ist */
  function ask(text: string, continueChat = false) {
    const t = text.trim();
    if (!t || sending || chat?.state === 'running') return;
    if (t.length > ASSISTANT_LIMITS.textMax) {
      notify.error('KI', `Bitte höchstens ${ASSISTANT_LIMITS.textMax} Zeichen.`);
      return;
    }
    // bereits vorhandene Anweisungen nicht erneut ausführen
    for (const m of chat?.messages ?? []) handled.current.add(m.id);
    setPanel(true);
    setOpen(false);
    setMobileOpen(false);
    setQ('');
    setReply('');
    void act(() => api.assistant.send(lightFromPlain(t), continueChat ? (chat?.id ?? null) : null));
  }

  const dict = useDictation({
    // Diktat bleibt im Feld zum Nachbearbeiten; abgeschickt wird mit Enter (15.12.2026)
    onText: (t) => (setQ(t), setOpen(true)),
    onError: (m) => notify.error('Mikrofon', m),
  });
  const replyDict = useDictation({
    onText: setReply,
    onError: (m) => notify.error('Mikrofon', m),
  });

  /* ------------------------------------------------------------ Trefferliste */

  const term = q.trim();
  const showAi = aiReady && term.length >= 2;
  const aiFirst = showAi && looksLikeCommand(term);
  // Treffer nach Modul gruppiert (Reihenfolge des ersten Auftretens), damit sofort klar ist, woher sie kommen
  const order = [...new Set(hits.map((h) => h.entity))];
  const grouped = order.flatMap((e) => hits.filter((h) => h.entity === e));
  const rows: Row[] = [...(aiFirst ? [{ kind: 'ai' } as Row] : []), ...grouped.map((hit) => ({ kind: 'hit', hit }) as Row), ...(showAi && !aiFirst ? [{ kind: 'ai' } as Row] : [])];

  const go = (h: SearchHit) => {
    navigate(h.href);
    setOpen(false);
    setMobileOpen(false);
    setQ('');
    setOnly(null);
  };
  const pick = (r: Row | undefined) => (r ? (r.kind === 'ai' ? ask(term) : go(r.hit)) : undefined);

  const aiRow = (i: number) => (
    <li
      key="ai"
      id={`${id}-h${i}`}
      role="option"
      aria-selected={i === active}
      className={cx('px-3 py-2 rounded-lg cursor-pointer flex items-center gap-3', i === active && 'bg-[var(--default)]')}
      onMouseDown={(e) => e.preventDefault()}
      onMouseEnter={() => setActive(i)}
      onClick={() => ask(term)}
      data-testid="search-ai"
    >
      <Sparkles size={16} className="text-[var(--accent)] shrink-0" aria-hidden />
      <span className="truncate text-sm">
        <span className="font-medium">KI erledigen lassen:</span> „{term}“
      </span>
    </li>
  );

  const box = (ref: RefObject<HTMLInputElement | null>) => (
    <div className="relative w-full max-w-xl">
      <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--muted)]" aria-hidden />
      <input
        ref={ref}
        type="text"
        role="combobox"
        aria-expanded={open && term.length >= 2}
        aria-controls={`${id}-results`}
        aria-activedescendant={open && rows[active] ? `${id}-h${active}` : undefined}
        aria-label="Alle Daten durchsuchen oder der KI einen Auftrag geben"
        placeholder={dict.listening ? 'Ich höre zu …' : focused && aiReady ? 'Suchen oder Auftrag geben, z. B. „Erstelle einen Kontakt …“' : 'Alle Daten durchsuchen …'}
        className={cx('cmx-field pl-9 h-10 bg-[var(--surface)]', focused && (dict.supported || q) ? 'pr-20' : 'pr-3')}
        value={q}
        onChange={(e) => (setQ(e.target.value), setOpen(true))}
        onFocus={() => (setOpen(true), setFocused(true))}
        onBlur={() => setTimeout(() => (setOpen(false), setFocused(false)), 150)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') (e.preventDefault(), setActive((a) => Math.min(a + 1, rows.length - 1)));
          else if (e.key === 'ArrowUp') (e.preventDefault(), setActive((a) => Math.max(a - 1, 0)));
          else if (e.key === 'Enter') (e.preventDefault(), pick(rows[active]));
          else if (e.key === 'Escape') (setOpen(false), setMobileOpen(false), dict.stop());
        }}
        data-testid="global-search"
      />
      {focused || dict.listening ? (
        <div className="absolute right-1.5 top-1/2 -translate-y-1/2 flex items-center gap-0.5">
          {q ? (
            <button type="button" aria-label="Eingabe leeren" className="p-1.5 rounded-md text-[var(--muted)] hover:bg-[var(--default)]" onMouseDown={(e) => e.preventDefault()} onClick={() => setQ('')}>
              <X size={15} aria-hidden />
            </button>
          ) : null}
          {dict.supported && aiReady ? (
            <button
              type="button"
              aria-label={dict.listening ? 'Zuhören beenden' : 'Auftrag sprechen'}
              aria-pressed={dict.listening}
              className={cx('p-1.5 rounded-md', dict.listening ? 'bg-[var(--danger)] text-white animate-pulse' : 'text-[var(--muted)] hover:bg-[var(--default)] hover:text-[var(--accent)]')}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => dict.toggle(q)}
              data-testid="search-mic"
            >
              {dict.listening ? <MicOff size={16} aria-hidden /> : <Mic size={16} aria-hidden />}
            </button>
          ) : null}
        </div>
      ) : null}
      {open && term.length >= 2 ? (
        <ul id={`${id}-results`} role="listbox" className="absolute z-50 mt-1 w-full max-h-96 overflow-auto rounded-xl border border-[var(--border)] bg-[var(--overlay)] p-1 shadow-lg" data-testid="search-results">
          {err ? (
            <li className="px-3 py-2 text-sm text-[var(--danger)]" role="alert">
              {err}
            </li>
          ) : null}
          {only ? (
            <li role="presentation" className="flex items-center gap-2 px-3 pt-1.5 pb-1 text-xs text-[var(--muted)]">
              <span className="inline-flex items-center gap-1 rounded-full bg-[var(--cmx-icon-tile)] px-2 py-0.5 text-[var(--accent)]" data-testid="search-scope">
                nur {only.label}
                <button type="button" aria-label="Wieder in allen Modulen suchen" onMouseDown={(e) => e.preventDefault()} onClick={() => setOnly(null)} data-testid="search-scope-clear">
                  <X size={12} aria-hidden />
                </button>
              </span>
            </li>
          ) : null}
          {rows.map((r, i) => {
            if (r.kind === 'ai') return aiRow(i);
            const prev = rows[i - 1];
            const first = !prev || prev.kind !== 'hit' || prev.hit.entity !== r.hit.entity;
            const groupHead =
              first && !only ? (
                <li key={`g-${r.hit.entity}`} role="presentation" className="flex items-center justify-between gap-2 px-3 pt-2 pb-0.5 text-xs text-[var(--muted)]" data-testid="search-group">
                  <span>{plural(r.hit.subtitle)}</span>
                  {order.length > 1 ? (
                    <button
                      type="button"
                      className="text-[var(--accent)] hover:underline"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => setOnly({ entity: r.hit.entity, label: plural(r.hit.subtitle) })}
                      data-testid={`search-only-${r.hit.entity}`}
                    >
                      nur hier suchen
                    </button>
                  ) : null}
                </li>
              ) : null;
            return [
              groupHead,
              <li
                key={`${r.hit.entity}-${r.hit.id}`}
                id={`${id}-h${i}`}
                role="option"
                aria-selected={i === active}
                className={cx('px-3 py-2 rounded-lg cursor-pointer flex items-center justify-between gap-3', i === active && 'bg-[var(--default)]')}
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => setActive(i)}
                onClick={() => go(r.hit)}
              >
                <span className="truncate text-sm font-medium min-w-0">{r.hit.title}</span>
              </li>,
            ];
          })}
          {!err && busy && !hits.length ? <li className="px-3 py-2 text-sm text-[var(--muted)]">Suche …</li> : null}
          {!err && !busy && !hits.length ? <li className="px-3 py-2 text-sm text-[var(--muted)]">Keine Treffer für „{q}“</li> : null}
        </ul>
      ) : null}
    </div>
  );

  /* ------------------------------------------------------------ KI-Panel */

  const running = chat?.state === 'running';
  const aiPanel = panel ? (
    <aside className="fixed right-3 top-[72px] bottom-3 z-40 w-[min(440px,calc(100vw-1.5rem))] flex flex-col rounded-2xl border border-[var(--border)] bg-[var(--surface)] shadow-xl" role="complementary" aria-label="KI-Auftrag" data-testid="ai-panel">
      <header className="flex items-center gap-2 px-4 py-3 border-b border-[var(--border)]">
        <Sparkles size={18} className="text-[var(--accent)]" aria-hidden />
        <h2 className="text-sm font-semibold truncate flex-1">{chat?.title ?? 'KI-Auftrag'}</h2>
        {chat ? (
          <StatusChip tone={chat.state === 'failed' ? 'danger' : chat.state === 'waiting' ? 'warning' : 'neutral'}>{ASSISTANT_STATE_TEXT[chat.state]}</StatusChip>
        ) : null}
        <IconButton icon={X} label="KI-Panel schliessen" size="sm" onPress={() => (clearTimeout(timer.current), setPanel(false))} data-testid="ai-panel-close" />
      </header>
      <div className="flex-1 overflow-y-auto px-4 py-3 space-y-3" data-testid="ai-panel-messages">
        {chat?.messages.map((m) => (
          <MessageView
            key={m.id}
            m={m}
            busy={sending || running}
            onApprove={() => void act(() => api.assistant.approve(chat.id, m.id))}
            onReject={() => void act(() => api.assistant.reject(chat.id, m.id))}
          />
        ))}
        {!chat || running ? (
          <p role="status" className="text-sm text-[var(--muted)] flex items-center gap-2">
            <span className="inline-block h-2 w-2 rounded-full bg-[var(--accent)] animate-pulse" aria-hidden />
            Die lokale KI arbeitet …
          </p>
        ) : null}
        {chat?.state === 'failed' ? (
          <p role="alert" className="text-sm text-[var(--danger)]">
            {chat.error || 'Die KI ist fehlgeschlagen.'}
          </p>
        ) : null}
        <div ref={endRef} />
      </div>
      <footer className="border-t border-[var(--border)] p-3 space-y-2">
        <div className="relative">
          <input
            type="text"
            aria-label="Weiterer Auftrag an die KI"
            placeholder={replyDict.listening ? 'Ich höre zu …' : 'Weiter, z. B. „Und jetzt eine Rechnung dazu“'}
            className="cmx-field h-10 pr-20"
            value={reply}
            maxLength={ASSISTANT_LIMITS.textMax}
            disabled={running}
            onChange={(e) => setReply(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') (e.preventDefault(), ask(reply, true));
            }}
            data-testid="ai-panel-input"
          />
          <div className="absolute right-1.5 top-1/2 -translate-y-1/2 flex items-center gap-0.5">
            {replyDict.supported ? (
              <button
                type="button"
                aria-label={replyDict.listening ? 'Zuhören beenden' : 'Auftrag sprechen'}
                aria-pressed={replyDict.listening}
                disabled={running}
                className={cx('p-1.5 rounded-md', replyDict.listening ? 'bg-[var(--danger)] text-white animate-pulse' : 'text-[var(--muted)] hover:bg-[var(--default)] hover:text-[var(--accent)]')}
                onClick={() => replyDict.toggle(reply)}
              >
                {replyDict.listening ? <MicOff size={16} aria-hidden /> : <Mic size={16} aria-hidden />}
              </button>
            ) : null}
            <button type="button" aria-label="Senden" disabled={!reply.trim() || running || sending} className="p-1.5 rounded-md text-[var(--accent)] hover:bg-[var(--default)] disabled:opacity-40" onClick={() => ask(reply, true)}>
              <Send size={16} aria-hidden />
            </button>
          </div>
        </div>
        <button type="button" className="text-xs text-[var(--muted)] hover:underline" onClick={() => (setPanel(false), navigate(href('assistant', 'assistant')))}>
          Alle Gespräche im KI-Assistenten öffnen
        </button>
      </footer>
    </aside>
  ) : null;

  return (
    <>
      <div className="hidden xl:flex w-full justify-center">{box(deskRef)}</div>
      <div className="xl:hidden">
        <IconButton icon={Search} label="Suche öffnen" onPress={focus} data-testid="open-search" />
      </div>
      {mobileOpen ? (
        <div className="xl:hidden fixed inset-x-0 top-0 z-50 p-3 bg-[var(--cmx-chrome)] border-b border-[var(--border)] flex items-center gap-2 shadow" role="search">
          {box(mobRef)}
          <IconButton icon={X} label="Suche schliessen" onPress={() => setMobileOpen(false)} />
        </div>
      ) : null}
      {aiPanel}
    </>
  );
}
