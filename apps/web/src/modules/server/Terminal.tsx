/**
 * 7.1 Terminal und Snippets wie Altversion (CMX Server: SshButton, SnippetExecution): „Per SSH öffnen“ mit Menü –
 * Terminal in CMX One (eingebettetes Termix) oder in Termix, darunter die passenden Snippets. Snippets laufen nur nach
 * ausdrücklicher Freigabe des angezeigten Inhalts (SHA-256) in einer neuen, echten Termix-Sitzung; Ergebnis mit Exit-Code.
 */
import { SNIPPET_EXECUTION_TEXT, type Snippet, type SnippetExecution, type SnippetExecutionState, type TerminalObject } from '@cmx/contracts';
import { ActionMenu, Button, Dialog, ExternalLink, IconButton, notify, Play, SectionCard, SimulatedBadge, StatusChip, Terminal, useFormat, type MenuAction, type Tone } from '@cmx/core';
import { useEffect, useRef, useState } from 'react';
import { useApp, useCan } from '../../app/context';
import { errorMessage, useLoad } from '../../app/hooks';

const FINAL: SnippetExecutionState[] = ['succeeded', 'failed', 'unknown', 'expired'];
export const EXECUTION_TONE: Record<SnippetExecutionState, Tone> = { prepared: 'neutral', running: 'accent', succeeded: 'success', failed: 'danger', unknown: 'warning', expired: 'neutral' };
type Mode = 'cmx' | 'termix';

const sha256Hex = async (s: string) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, '0')).join('');

/** Termix-Adresse prüfen wie Altversion (nur https, ohne Zugangsdaten, erwartete Ansicht) */
function checkedUrl(url: string, executionId: string | null): string {
  const u = new URL(url);
  if (u.protocol !== 'https:' || u.username || u.password) throw new Error('Ungültige Terminal-Adresse.');
  const frag = new URLSearchParams(u.hash.slice(1));
  if (!frag.has('cmx-server')) throw new Error('Ungültige Terminal-Adresse.');
  if (executionId !== null && (u.searchParams.get('view') !== 'cmx-server-terminal' || frag.get('execution') !== executionId.replace(/-/g, ''))) throw new Error('Ungültige Terminalfreigabe.');
  return u.href;
}

/** Nur Administration mit Schreibrecht auf Server (wie Backend) */
export function useTerminalAllowed() {
  const { session } = useApp();
  const can = useCan();
  return session.user.role === 'admin' && can('servers.write');
}

interface Session {
  url: string | null;
  execution: SnippetExecution | null;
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
  /** direkt mit der Freigabe dieses Snippets beginnen (z. B. „Ausführen“ in der Snippet-Liste) */
  autoRun?: Snippet;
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
  const [approve, setApprove] = useState<{ snippet: Snippet; mode: Mode; sha: string } | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [busy, setBusy] = useState(false);
  const [pollError, setPollError] = useState('');
  const frame = useRef<HTMLIFrameElement>(null);
  const simulated = !!status.value?.simulated;
  const executionId = session?.execution?.id ?? null;

  // autoRun: Freigabe sofort zeigen; sind danach alle Dialoge zu, melden wir „fertig“
  const started = useRef(false);
  useEffect(() => {
    if (!autoRun || started.current) return;
    started.current = true;
    void sha256Hex(autoRun.content).then((sha) => setApprove({ snippet: autoRun, mode: 'cmx', sha }));
  }, [autoRun]);
  const shown = useRef(false);
  useEffect(() => {
    if (approve || session) shown.current = true;
    if (autoRun && shown.current && !approve && !session && !busy) onDone?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [approve, session, busy]);

  // Ergebnis abfragen, bis es feststeht (Termix meldet über das CMX-Plugin)
  useEffect(() => {
    if (!executionId) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const x = await api.terminal.execution(executionId);
        if (!alive) return;
        setPollError('');
        setSession((s) => (s ? { ...s, execution: x } : s));
        if (FINAL.includes(x.state)) {
          onExecuted?.();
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
  const newTab = () => {
    const w = window.open('', '_blank');
    if (w) w.opener = null;
    return w;
  };
  const go = (w: Window | null, url: string) => (w ? w.location.replace(url) : window.open(url, '_blank', 'noopener,noreferrer'));

  const openTerminal = async (mode: Mode) => {
    setBusy(true);
    const tab = mode === 'termix' && !simulated ? newTab() : null;
    try {
      const t = await api.terminal.open(kind, id);
      if (simulated) notify.info('Terminal simuliert', 'In der Frontend Edition wird keine SSH-Verbindung aufgebaut.');
      else if (mode === 'termix') go(tab, checkedUrl(t.url, null));
      else setSession({ url: checkedUrl(t.url, null), execution: null });
    } catch (e) {
      tab?.close();
      notify.error('Terminal konnte nicht geöffnet werden', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const ask = async (snippet: Snippet, mode: Mode) => setApprove({ snippet, mode, sha: await sha256Hex(snippet.content) });

  const execute = async () => {
    if (!approve) return;
    setBusy(true);
    const tab = approve.mode === 'termix' && !simulated ? newTab() : null;
    try {
      const r = await api.terminal.execute(kind, id, approve.snippet.id, approve.sha);
      setApprove(null);
      const url = r.url ? checkedUrl(r.url, r.execution.id) : null;
      if (url && approve.mode === 'termix') {
        go(tab, url);
        return;
      }
      tab?.close();
      setPollError('');
      setSession({ url, execution: r.execution });
    } catch (e) {
      notify.error('Snippet nicht gestartet', errorMessage(e));
    } finally {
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

  const x = session?.execution ?? null;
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
        title="Snippet ausführen?"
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
            <p className="text-sm">
              <strong>{approve.snippet.name}</strong> läuft in einer neuen SSH-Sitzung mit dem in Termix hinterlegten Zugang. Die Freigabe gilt genau für diesen Inhalt.
            </p>
            <pre className="max-h-72 overflow-auto rounded-lg bg-[var(--surface-secondary)] p-3 text-xs whitespace-pre-wrap break-all" data-testid="snippet-approve-content">
              {approve.snippet.content}
            </pre>
            <p className="text-xs text-[var(--muted)] break-all">SHA-256: {approve.sha}</p>
          </div>
        ) : null}
      </Dialog>
      <Dialog
        open={!!session}
        onClose={() => setSession(null)}
        title={`Terminal · ${name}`}
        size={session?.url ? 'full' : 'md'}
        testId="terminal-session"
        footer={
          <Button variant="ghost" onPress={() => setSession(null)}>
            Schliessen
          </Button>
        }
      >
        {session ? (
          <div className="flex flex-col gap-2 h-full">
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
            {session.url ? (
              <>
                <p className="text-xs text-[var(--muted)]">
                  Falls Termix eine Anmeldung verlangt:{' '}
                  <a href={new URL(session.url).origin} target="_blank" rel="noopener noreferrer" className="underline">
                    Termix anmelden
                  </a>
                  , danach{' '}
                  <button type="button" className="underline" onClick={() => frame.current && session.url && (frame.current.src = session.url)}>
                    Terminal neu laden
                  </button>
                  . Weitere Befehle bleiben möglich; Schliessen beendet keine bereits gestarteten Prozesse.
                </p>
                <iframe ref={frame} title={`Interaktives Terminal für ${name}`} src={session.url} referrerPolicy="no-referrer" allow="clipboard-read; clipboard-write" className="block w-full flex-1 min-h-[60vh] border-0 rounded-lg bg-black" data-testid="terminal-iframe" />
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

/** Protokoll der Snippet-Ausführungen am Server bzw. an der Instanz */
export function ExecutionsCard({ kind, id, reloadKey }: { kind: TerminalObject; id: string; reloadKey: number }) {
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
