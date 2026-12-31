/**
 * 7.1 Terminal und Snippets wie Altversion (CMX Server: SshButton, SnippetExecution): „Per SSH öffnen“ mit Menü –
 * Terminal in CMX One (eingebettetes Termix) oder in Termix, darunter die passenden Snippets. Snippets laufen nur nach
 * ausdrücklicher Freigabe des angezeigten Inhalts (SHA-256) in einer neuen, echten Termix-Sitzung; Ergebnis mit Exit-Code.
 * Mehrere Snippets (Regel 128) laufen nacheinander, je in eigener Sitzung; das nächste erst nach Exit-Code 0.
 */
import { SNIPPET_EXECUTION_TEXT, type Snippet, type SnippetExecution, type SnippetExecutionState, type TerminalObject } from '@cmx/contracts';
import { ActionMenu, Button, Checkbox, Dialog, ExternalLink, IconButton, notify, Play, SectionCard, SimulatedBadge, StatusChip, Terminal, useFormat, type MenuAction, type Tone } from '@cmx/core';
import { useEffect, useRef, useState } from 'react';
import { href } from '../../app/router';
import { useApp, useCan } from '../../app/context';
import { confirmInWindow } from '../../app/step-up';
import { errorMessage, useLoad } from '../../app/hooks';

const FINAL: SnippetExecutionState[] = ['succeeded', 'failed', 'unknown', 'expired'];
export const EXECUTION_TONE: Record<SnippetExecutionState, Tone> = { prepared: 'neutral', running: 'accent', succeeded: 'success', failed: 'danger', unknown: 'warning', expired: 'neutral' };
/** Kurzform für die Schrittleiste mehrerer Snippets */
const STEP_TEXT: Record<SnippetExecutionState, string> = { prepared: 'Startet', running: 'Läuft', succeeded: 'Beendet', failed: 'Fehlgeschlagen', unknown: 'Unklar', expired: 'Abgelaufen' };
type Mode = 'cmx' | 'termix';

const sha256Hex = async (s: string) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, '0')).join('');

const hashed = (list: Snippet[]) => Promise.all(list.map(async (snippet) => ({ snippet, sha: await sha256Hex(snippet.content) })));

/** Termix-Adresse prüfen wie Altversion (nur https, ohne Zugangsdaten, erwartete Ansicht) */
function checkedUrl(url: string, executionId: string | null): string {
  const u = new URL(url);
  if (u.protocol !== 'https:' || u.username || u.password) throw new Error('Ungültige Terminal-Adresse.');
  const frag = new URLSearchParams(u.hash.slice(1));
  if (!frag.has('cmx-server')) throw new Error('Ungültige Terminal-Adresse.');
  if (executionId !== null && (u.searchParams.get('view') !== 'cmx-server-terminal' || frag.get('execution') !== executionId.replace(/-/g, ''))) throw new Error('Ungültige Terminalfreigabe.');
  return u.href;
}

/**
 * Terminal nur über das VPN (Regel 181): vor dem Öffnen nachsehen, ob es von diesem Computer aus erreichbar ist
 * (deploy/Caddyfile.termix). locked = VPN aus, silent = keine Antwort (Verbindung oder Freigabe des Browsers fehlt)
 */
async function terminalAccess(publicUrl: string): Promise<'ok' | 'locked' | 'silent'> {
  try {
    const r = await fetch(new URL('/cmx-zugang', publicUrl), { cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(15_000) });
    return r.status === 403 ? 'locked' : 'ok';
  } catch {
    return 'silent';
  }
}

/** Nur Administration mit Schreibrecht auf Server (wie Backend) */
export function useTerminalAllowed() {
  const { session } = useApp();
  const can = useCan();
  return session.user.role === 'admin' && can('servers.write');
}

interface Step {
  snippet: Snippet;
  sha: string;
  /** null = noch nicht gestartet */
  execution: SnippetExecution | null;
  url: string | null;
}
interface Session {
  /** Terminal ohne Snippet */
  url: string | null;
  steps: Step[];
  /** zuletzt gestarteter bzw. angezeigter Schritt */
  current: number;
  view: number;
  /** Folgeschritt liess sich nicht starten */
  startError: string;
}

export function SshButton({
  kind,
  id,
  name,
  iconOnly = false,
  isDisabled = false,
  onExecuted,
  autoRun,
  hideTrigger = false,
  onDone,
}: {
  kind: TerminalObject;
  id: string;
  name: string;
  iconOnly?: boolean;
  isDisabled?: boolean;
  onExecuted?: () => void;
  /** direkt mit der Freigabe dieser Snippets beginnen, Reihenfolge = Ablauf (z. B. „Ausführen“ in der Snippet-Liste) */
  autoRun?: Snippet[];
  /** nur die Dialoge, ohne eigenen Knopf */
  hideTrigger?: boolean;
  /** alle Dialoge geschlossen (nur mit autoRun) */
  onDone?: () => void;
}) {
  const { api } = useApp();
  const fmt = useFormat();
  const allowed = useTerminalAllowed();
  const status = useLoad(() => (allowed ? api.terminal.status() : Promise.resolve(null)), [api, allowed]);
  const snippets = useLoad(() => (allowed && status.value?.configured ? api.terminal.snippets(kind, id) : Promise.resolve([] as Snippet[])), [api, kind, id, allowed, status.value?.configured]);
  const [approve, setApprove] = useState<{ items: { snippet: Snippet; sha: string }[]; mode: Mode } | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [busy, setBusy] = useState(false);
  const [blocked, setBlocked] = useState<{ why: 'locked' | 'silent'; again: (force: boolean) => void } | null>(null);
  const [pollError, setPollError] = useState('');
  const frames = useRef<(HTMLIFrameElement | null)[]>([]);
  const simulated = !!status.value?.simulated;
  const start = async (s: { snippet: Snippet; sha: string }) => {
    const r = await api.terminal.execute(kind, id, s.snippet.id, s.sha);
    return { execution: r.execution, url: r.url ? checkedUrl(r.url, r.execution.id) : null };
  };
  const executionId = session?.steps[session.current]?.execution?.id ?? null;

  // autoRun: Freigabe sofort zeigen; sind danach alle Dialoge zu, melden wir „fertig“
  const started = useRef(false);
  useEffect(() => {
    if (!autoRun || started.current) return;
    started.current = true;
    void hashed(autoRun).then((items) => setApprove({ items, mode: 'cmx' }));
  }, [autoRun]);
  const shown = useRef(false);
  useEffect(() => {
    if (approve || session) shown.current = true;
    if (autoRun && shown.current && !approve && !session && !busy && !blocked) onDone?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [approve, session, busy, blocked]);

  // Ergebnis abfragen, bis es feststeht (Termix meldet über das CMX-Plugin)
  useEffect(() => {
    if (!executionId || !session) return;
    const { steps, current } = session;
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const x = await api.terminal.execution(executionId);
        if (!alive) return;
        setPollError('');
        setSession((s) => (s ? { ...s, steps: s.steps.map((t, i) => (i === current ? { ...t, execution: x } : t)) } : s));
        if (FINAL.includes(x.state)) {
          onExecuted?.();
          // nächstes Snippet nur nach bestätigtem Erfolg; bei Fehler oder unklarem Ergebnis hält der Ablauf an
          const next = x.state === 'succeeded' ? steps[current + 1] : undefined;
          if (!next) return;
          try {
            const r = await start(next);
            if (alive) setSession((s) => (s ? { ...s, steps: s.steps.map((t, i) => (i === current + 1 ? { ...t, ...r } : t)), current: current + 1, view: current + 1 } : s));
          } catch (e) {
            if (alive) setSession((s) => (s ? { ...s, startError: `„${next.snippet.name}“ nicht gestartet: ${errorMessage(e)}` } : s));
          }
          return;
        }
      } catch (e) {
        if (!alive) return;
        setPollError(errorMessage(e));
      }
      timer = setTimeout(poll, 1200);
    };
    timer = setTimeout(poll, simulated ? 400 : 1200);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, executionId]);

  if (!allowed) return null;

  // Externe Apps immer in einem neuen Tab (15.12.2026). Der Tab wird sofort beim Klick geöffnet (sonst blockt der
  // Browser das Fenster nach der Serverabfrage) und erhält die Adresse, sobald sie feststeht.
  // Verlangt der Server den Passkey (Regel 182), läuft die Bestätigung in diesem Tab; danach erhält er die Adresse.
  const newTab = () => window.open('', '_blank');
  const go = (w: Window | null, url: string) => {
    if (!w) return void window.open(url, '_blank', 'noopener,noreferrer');
    w.opener = null;
    w.location.replace(url);
  };

  /** true = weiter; sonst steht der Hinweis da */
  const reachable = async (force: boolean, again: (force: boolean) => void) => {
    setBlocked(null);
    if (simulated || force) return true;
    const why = await terminalAccess(status.value?.publicUrl ?? '');
    if (why === 'ok') return true;
    setBlocked({ why, again });
    return false;
  };

  const openTerminal = async (mode: Mode, force = false) => {
    setBusy(true);
    const tab = mode === 'termix' && !simulated ? newTab() : null;
    const release = confirmInWindow(tab);
    try {
      if (!(await reachable(force, (f) => void openTerminal(mode, f)))) return void tab?.close();
      const t = await api.terminal.open(kind, id);
      if (simulated) notify.info('Terminal simuliert', 'In der Frontend Edition wird keine SSH-Verbindung aufgebaut.');
      else if (mode === 'termix') go(tab, checkedUrl(t.url, null));
      else setSession({ url: checkedUrl(t.url, null), steps: [], current: 0, view: 0, startError: '' });
    } catch (e) {
      tab?.close();
      notify.error('Terminal konnte nicht geöffnet werden', errorMessage(e));
    } finally {
      release();
      setBusy(false);
    }
  };

  const ask = async (snippet: Snippet, mode: Mode) => setApprove({ items: await hashed([snippet]), mode });

  const execute = async (force = false) => {
    if (!approve) return;
    setBusy(true);
    const tab = approve.mode === 'termix' && !simulated ? newTab() : null;
    const release = confirmInWindow(tab);
    try {
      if (!(await reachable(force, (f) => void execute(f)))) return void tab?.close();
      const first = await start(approve.items[0]!);
      setApprove(null);
      if (first.url && approve.mode === 'termix') {
        go(tab, first.url);
        return;
      }
      tab?.close();
      setPollError('');
      setSession({ url: null, steps: approve.items.map((s, i) => ({ ...s, execution: null, url: null, ...(i === 0 ? first : {}) })), current: 0, view: 0, startError: '' });
    } catch (e) {
      tab?.close();
      notify.error('Snippet nicht gestartet', errorMessage(e));
    } finally {
      release();
      setBusy(false);
    }
  };

  const configured = !!status.value?.configured;
  const list = snippets.value ?? [];
  const actions: MenuAction[] = configured
    ? [
        { key: 'cmx', label: 'In CMX One öffnen', icon: Terminal, onAction: () => void openTerminal('cmx') },
        { key: 'termix', label: 'In Termix öffnen', icon: ExternalLink, onAction: () => void openTerminal('termix') },
        ...(snippets.status === 'loading'
          ? [{ key: 'loading', label: 'Snippets werden geladen …', isDisabled: true, onAction: () => undefined }]
          : snippets.status === 'error'
            ? [{ key: 'error', label: snippets.error, isDisabled: true, onAction: () => undefined }]
            : list.length
              ? list.flatMap((s): MenuAction[] => [
                  { key: `${s.id}-cmx`, label: `${s.name} · In CMX One ausführen`, icon: Play, onAction: () => void ask(s, 'cmx') },
                  { key: `${s.id}-termix`, label: `${s.name} · In Termix ausführen`, icon: Play, onAction: () => void ask(s, 'termix') },
                ])
              : [{ key: 'empty', label: 'Keine passenden Snippets', isDisabled: true, onAction: () => undefined }]),
      ]
    : [{ key: 'off', label: status.status === 'loading' ? 'Wird geladen …' : 'Termix ist nicht eingerichtet (deploy/cmx.sh termix-setup)', isDisabled: true, onAction: () => undefined }];

  const steps = session?.steps ?? [];
  const x = steps[session?.view ?? 0]?.execution ?? null;
  // je gestartetem Schritt ein Terminal; frühere bleiben offen, damit ihre Ausgabe lesbar bleibt
  const urls = session?.url ? [session.url] : steps.map((s) => s.url);
  const view = session?.url ? 0 : (session?.view ?? 0);
  const shownUrl = urls[view] ?? null;
  const last = steps[session?.current ?? 0]?.execution?.state;
  const stopped = !!session?.startError || (!!last && last !== 'succeeded' && FINAL.includes(last));
  const many = (approve?.items.length ?? 0) > 1;
  return (
    <>
      {hideTrigger ? null : (isDisabled || busy) && iconOnly ? (
        <IconButton icon={Terminal} label="Per SSH öffnen" isDisabled data-testid="ssh-menu-disabled" />
      ) : isDisabled || busy ? (
        <Button icon={Terminal} isDisabled aria-label={`${name} per SSH öffnen`}>
          {iconOnly ? null : 'Per SSH öffnen'}
        </Button>
      ) : (
        <ActionMenu
          label={`${name} per SSH öffnen`}
          testId="ssh-menu"
          actions={actions}
          triggerClassName={
            iconOnly
              ? 'inline-flex size-10 items-center justify-center rounded-full hover:bg-[var(--default)] cursor-pointer'
              : 'inline-flex h-10 items-center gap-2 whitespace-nowrap rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 text-sm font-medium hover:bg-[var(--default)]'
          }
          trigger={
            <>
              <Terminal size={iconOnly ? 18 : 17} aria-hidden />
              {iconOnly ? null : 'Per SSH öffnen'}
            </>
          }
        />
      )}
      <Dialog
        open={!!approve}
        onClose={() => setApprove(null)}
        title={many ? `${approve!.items.length} Snippets nacheinander ausführen?` : 'Snippet ausführen?'}
        description={`Ziel: ${name}${approve?.mode === 'termix' ? ' · in Termix' : ' · in CMX One'}`}
        size="lg"
        testId="snippet-approve"
        footer={
          <>
            <Button variant="ghost" onPress={() => setApprove(null)}>
              Abbrechen
            </Button>
            <Button variant="primary" icon={Play} onPress={() => void execute()} isPending={busy} data-testid="snippet-approve-run">
              Freigeben und ausführen
            </Button>
          </>
        }
      >
        {approve ? (
          <div className="space-y-3">
            {many ? (
              <p className="text-sm">
                Die Snippets laufen in dieser Reihenfolge, je in einer neuen SSH-Sitzung mit dem in Termix hinterlegten Zugang. Das nächste startet erst, wenn das vorherige erfolgreich beendet ist; bei einem Fehler hält der Ablauf an. Lass diese Seite bis zum
                Ende offen und im Vordergrund. Die Freigabe gilt genau für diese Inhalte.
              </p>
            ) : (
              <p className="text-sm">
                <strong>{approve.items[0]!.snippet.name}</strong> läuft in einer neuen SSH-Sitzung mit dem in Termix hinterlegten Zugang. Die Freigabe gilt genau für diesen Inhalt.
              </p>
            )}
            {approve.items.map(({ snippet, sha }, i) => (
              <div key={snippet.id} className="space-y-2" data-testid="snippet-approve-item">
                {many ? (
                  <p className="text-sm font-medium">
                    {i + 1}. {snippet.name}
                  </p>
                ) : null}
                <pre className="max-h-72 overflow-auto rounded-lg bg-[var(--surface-secondary)] p-3 text-xs whitespace-pre-wrap break-all" data-testid="snippet-approve-content">
                  {snippet.content}
                </pre>
                <p className="text-xs text-[var(--muted)] break-all">SHA-256: {sha}</p>
              </div>
            ))}
          </div>
        ) : null}
      </Dialog>
      <Dialog
        open={!!blocked}
        onClose={() => setBlocked(null)}
        title={blocked?.why === 'locked' ? 'Das Terminal gibt es nur über das VPN' : 'Das Terminal antwortet nicht'}
        testId="terminal-vpn"
        footer={
          <>
            {blocked?.why === 'silent' ? (
              <Button variant="ghost" onPress={() => blocked.again(true)}>
                Trotzdem öffnen
              </Button>
            ) : null}
            <Button variant="primary" onPress={() => blocked?.again(false)} data-testid="terminal-vpn-retry">
              Erneut versuchen
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-sm">
          <p>Öffne die NetBird-App auf deinem Computer, klicke auf «Verbinden» und versuche es dann erneut.</p>
          {blocked?.why === 'silent' ? <p>Fragt der Browser nach dem Zugriff auf Geräte im lokalen Netzwerk, wähle «Zulassen». Das Terminal hat im VPN eine interne Adresse.</p> : null}
          <p className="text-[var(--muted)]">
            Ist das VPN ausgefallen, öffnest du unter{' '}
            <a href={href('system-vpn', 'system')} className="text-[var(--accent)] hover:underline">
              System → VPN
            </a>{' '}
            für 30 Minuten den Notzugang.
          </p>
        </div>
      </Dialog>
      <Dialog
        open={!!session}
        onClose={() => setSession(null)}
        title={`Terminal · ${name}`}
        size={shownUrl ? 'full' : 'md'}
        testId="terminal-session"
        footer={
          <Button variant="ghost" onPress={() => setSession(null)}>
            Schliessen
          </Button>
        }
      >
        {session ? (
          <div className="flex flex-col gap-2 h-full">
            {steps.length > 1 ? (
              <ol className="flex flex-wrap gap-2 text-sm" data-testid="terminal-steps">
                {steps.map((s, i) => (
                  <li key={s.snippet.id}>
                    <button
                      type="button"
                      disabled={!s.execution}
                      aria-current={i === session.view ? 'step' : undefined}
                      onClick={() => setSession({ ...session, view: i })}
                      className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 ${i === session.view ? 'border-[var(--accent)]' : 'border-[var(--border)]'} ${s.execution ? 'cursor-pointer hover:bg-[var(--default)]' : 'text-[var(--muted)]'}`}
                    >
                      {i + 1}. {s.snippet.name}
                      <span className="text-xs text-[var(--muted)]">{s.execution ? STEP_TEXT[s.execution.state] : stopped ? 'Nicht ausgeführt' : 'Wartet'}</span>
                    </button>
                  </li>
                ))}
              </ol>
            ) : null}
            {session.startError ? (
              <p role="alert" className="text-sm text-[var(--danger)]">
                {session.startError}
              </p>
            ) : null}
            {x ? (
              <p role="status" className="flex flex-wrap items-center gap-2 text-sm" data-testid="terminal-execution-status">
                <span className="font-medium">{x.snippetName}</span>
                <StatusChip tone={EXECUTION_TONE[x.state]}>{SNIPPET_EXECUTION_TEXT[x.state]}</StatusChip>
                {x.exitCode !== null ? <span>Exit-Code {x.exitCode}</span> : null}
                {x.finishedAt ? <span className="text-[var(--muted)]">{fmt.dateTime(x.finishedAt)}</span> : null}
                {simulated ? <SimulatedBadge /> : null}
              </p>
            ) : null}
            {pollError ? (
              <p role="alert" className="text-sm text-[var(--danger)]">
                {pollError}
              </p>
            ) : null}
            {shownUrl ? (
              <>
                <p className="text-xs text-[var(--muted)]">
                  Falls Termix eine Anmeldung verlangt:{' '}
                  <a href={new URL(shownUrl).origin} target="_blank" rel="noopener noreferrer" className="underline">
                    Termix anmelden
                  </a>
                  , danach{' '}
                  <button type="button" className="underline" onClick={() => frames.current[view] && (frames.current[view].src = shownUrl)}>
                    Terminal neu laden
                  </button>
                  . Weitere Befehle bleiben möglich; Schliessen beendet keine bereits gestarteten Prozesse.
                </p>
                <div className="grid flex-1 min-h-[60vh]">
                  {urls.map((url, i) =>
                    url ? (
                      <iframe
                        key={steps[i]?.execution?.id ?? 'terminal'}
                        ref={(el) => {
                          frames.current[i] = el;
                        }}
                        title={`Interaktives Terminal für ${name}${steps.length > 1 ? ` · ${steps[i]!.snippet.name}` : ''}`}
                        src={url}
                        referrerPolicy="no-referrer"
                        // Termix hat im VPN eine interne Adresse: Der Browser fragt einmal, ob CMX One darauf zugreifen darf
                        allow="clipboard-read; clipboard-write; local-network; local-network-access"
                        className={`[grid-area:1/1] block w-full h-full border-0 rounded-lg bg-black ${i === view ? '' : 'invisible'}`}
                        data-testid="terminal-iframe"
                      />
                    ) : null,
                  )}
                </div>
              </>
            ) : (
              <p className="text-sm text-[var(--muted)]">In der Frontend Edition wird keine SSH-Verbindung aufgebaut; Freigabe, Prüfsumme und Protokoll laufen wie im Betrieb.</p>
            )}
          </div>
        ) : null}
      </Dialog>
    </>
  );
}

/** Snippets auswählen (nur am Server, Regel 128): die Zahl zeigt die Reihenfolge, in der sie laufen */
function SnippetPicker({ id, name, dirty, onExecuted }: { id: string; name: string; dirty: boolean; onExecuted: () => void }) {
  const { api } = useApp();
  const list = useLoad(async () => ((await api.terminal.status()).configured ? api.terminal.snippets('server', id) : null), [api, id]);
  const [chosen, setChosen] = useState<string[]>([]);
  const [run, setRun] = useState<Snippet[] | null>(null);
  const [busy, setBusy] = useState(false);
  const ran = useRef(false);
  if (list.status === 'error') return <p className="text-sm text-[var(--danger)] mb-3">{list.error}</p>;
  const items = list.value;
  if (!items) return null;
  if (!items.length) return <p className="text-sm text-[var(--muted)] mb-3">Keine passenden Snippets.</p>;
  const begin = async () => {
    setBusy(true);
    try {
      // aktueller Stand, damit die Freigabe den heutigen Inhalt zeigt
      const fresh = await api.terminal.snippets('server', id);
      const picked = chosen.map((c) => fresh.find((s) => s.id === c)).filter((s): s is Snippet => !!s);
      if (picked.length < chosen.length) {
        notify.error('Snippets nicht gestartet', 'Die Auswahl hat sich geändert. Bitte neu wählen.');
        setChosen([]);
        list.reload();
        return;
      }
      ran.current = false;
      setRun(picked);
    } catch (e) {
      notify.error('Snippets nicht gestartet', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mb-3 border-b border-[var(--separator)] pb-3" data-testid="snippet-picker">
      <ul className="max-h-64 overflow-y-auto divide-y divide-[var(--separator)] mb-3">
        {items.map((s) => {
          const pos = chosen.indexOf(s.id);
          return (
            <li key={s.id} className="flex items-center gap-2 py-1.5">
              <Checkbox label={s.name} checked={pos >= 0} onChange={(v) => setChosen((c) => (v ? [...c.filter((x) => x !== s.id), s.id] : c.filter((x) => x !== s.id)))} className="min-w-0" />
              {pos >= 0 ? (
                <span className="ml-auto inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] text-xs font-medium text-[var(--accent-foreground)]" aria-label={`Position ${pos + 1}`} data-testid="snippet-position">
                  {pos + 1}
                </span>
              ) : null}
            </li>
          );
        })}
      </ul>
      <Button icon={Play} isDisabled={!chosen.length || dirty} isPending={busy} onPress={() => void begin()} data-testid="snippet-picker-run">
        Ausführen
      </Button>
      {run ? (
        <SshButton
          kind="server"
          id={id}
          name={name}
          hideTrigger
          autoRun={run}
          onExecuted={() => {
            ran.current = true;
            onExecuted();
          }}
          onDone={() => {
            setRun(null);
            if (ran.current) setChosen([]);
          }}
        />
      ) : null}
    </div>
  );
}

/** Snippets am Server ausführen und Protokoll der Ausführungen am Server bzw. an der Instanz */
export function ExecutionsCard({ kind, id, name, dirty, reloadKey }: { kind: TerminalObject; id: string; name: string; dirty: boolean; reloadKey: number }) {
  const { api } = useApp();
  const fmt = useFormat();
  const allowed = useTerminalAllowed();
  const can = useCan();
  const list = useLoad(() => (can('servers.read') ? api.terminal.executions(kind, id) : Promise.resolve([] as SnippetExecution[])), [api, kind, id, reloadKey]);
  // offene Ausführungen (z. B. direkt in Termix gestartet) einmal mit Termix abgleichen
  const synced = useRef(new Set<string>());
  useEffect(() => {
    const open = (list.value ?? []).filter((x) => !FINAL.includes(x.state) && !synced.current.has(x.id));
    if (!open.length) return;
    open.forEach((x) => synced.current.add(x.id));
    void Promise.allSettled(open.map((x) => api.terminal.execution(x.id))).then((r) => {
      if (r.some((x) => x.status === 'fulfilled' && FINAL.includes(x.value.state))) list.reload();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list.value]);
  if (!allowed && !(list.value ?? []).length) return null;
  const rows = list.value ?? [];
  return (
    <SectionCard title="Snippet-Ausführungen" icon={Terminal}>
      {allowed && kind === 'server' ? <SnippetPicker key={id} id={id} name={name} dirty={dirty} onExecuted={list.reload} /> : null}
      {list.status === 'error' ? <p className="text-sm text-[var(--danger)]">{list.error}</p> : null}
      {rows.length === 0 && list.status === 'ready' ? <p className="text-sm text-[var(--muted)]">Noch keine Ausführungen.</p> : null}
      {rows.length ? (
        <ul className="flex flex-col gap-2" data-testid="snippet-executions">
          {rows.map((x) => (
            <li key={x.id} className="text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{x.snippetName}</span>
                <StatusChip tone={EXECUTION_TONE[x.state]}>{SNIPPET_EXECUTION_TEXT[x.state]}</StatusChip>
                {x.exitCode !== null ? <span className="text-[var(--muted)]">Exit-Code {x.exitCode}</span> : null}
              </div>
              <div className="text-xs text-[var(--muted)]">
                {fmt.dateTime(x.createdAt)} · {x.actorName || 'System'}
              </div>
            </li>
          ))}
        </ul>
      ) : null}
    </SectionCard>
  );
}
