import { regionNumber, AI_CATEGORY_TEXT, AI_TASK_LABEL, aiHealthOf, aiServerMetrics, PRIORITY_TEXT, type AiAnalysis, type AiConfig, type AiHealth, type AiTask } from '@cmx/contracts';
import { Button, ChevronDown, ChevronRight, Copy, notify, SectionCard, SimulatedBadge, Sparkles, useFormat } from '@cmx/core';
import { useEffect, useRef, useState } from 'react';
import { useApp } from '../../app/context';
import { errorMessage } from '../../app/hooks';
import { href } from '../../app/router';

let cfgCache: Promise<AiConfig> | null = null;
function useAiConfig(): AiConfig | null {
  const { api } = useApp();
  const [cfg, setCfg] = useState<AiConfig | null>(null);
  useEffect(() => {
    let alive = true;
    (cfgCache ??= api.ai.config()).then(
      (c) => alive && setCfg(c),
      () => {
        cfgCache = null;
        if (alive) setCfg({ configured: false, model: '', simulated: false });
      },
    );
    return () => {
      alive = false;
    };
  }, [api]);
  return cfg;
}

const POLL_MS = 2000;
/** Altversion: die Anzeige endet nach fünf Minuten; der Auftrag läuft serverseitig weiter */
const SHOW_MS = 5 * 60_000;

/**
 * 1.14 KI-Auswertung (gemeinsam für Kontakt, Ticket, Server – wie Altversion AiAnalysisPanel): ausdrücklicher Start,
 * Abfrage bis zum Ergebnis, Quelleninformationen getrennt von der Interpretation, nur Vorschläge.
 */
export function AiCard({ task, targetId, module }: { task: AiTask; targetId: string; module?: string }) {
  const { api } = useApp();
  const fmt = useFormat();
  const cfg = useAiConfig();
  const [value, setValue] = useState<AiAnalysis | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [showSources, setShowSources] = useState(false);
  const gen = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    const g = ++gen.current;
    setValue(null);
    setError('');
    if (!cfg?.configured) return;
    api.ai.latest(task, targetId).then(
      (a) => {
        if (g !== gen.current) return;
        setValue(a);
        if (a?.state === 'running') void poll(a.id, g, Date.now());
      },
      () => undefined,
    );
    return () => {
      gen.current++;
      clearTimeout(timer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, task, targetId, cfg?.configured]);

  async function poll(id: string, g: number, began: number) {
    setBusy(true);
    try {
      const a = await api.ai.get(id);
      if (g !== gen.current) return;
      setValue(a);
      if (a.state !== 'running') return setBusy(false);
      if (Date.now() - began >= SHOW_MS) {
        setError('Die Anzeige wurde nach fünf Minuten beendet. Die Auswertung läuft auf dem Server weiter; das Ergebnis erscheint beim nächsten Öffnen.');
        return setBusy(false);
      }
      timer.current = setTimeout(() => void poll(id, g, began), POLL_MS);
    } catch (e) {
      if (g !== gen.current) return;
      setError(errorMessage(e));
      setBusy(false);
    }
  }

  async function start() {
    const g = ++gen.current;
    clearTimeout(timer.current);
    setError('');
    setBusy(true);
    try {
      const a = await api.ai.start(task, targetId);
      if (g !== gen.current) return;
      setValue(a);
      await poll(a.id, g, Date.now());
    } catch (e) {
      if (g !== gen.current) return;
      setError(errorMessage(e));
      setBusy(false);
    }
  }

  const it = value?.interpretation;
  const copy = async () => {
    if (!it) return;
    const text = [it.summary, `Klassifikation: ${AI_CATEGORY_TEXT[it.category]}`, `Prioritätsvorschlag: ${PRIORITY_TEXT[it.priority]}`, `Mögliche Ursache: ${it.possibleCause}`, `Empfehlung: ${it.recommendation}`, `(KI-Vorschlag, Modell ${value!.model})`].join('\n');
    try {
      await navigator.clipboard.writeText(text);
      notify.success('Auswertung kopiert');
    } catch {
      notify.info('Auswertung', text);
    }
  };

  // Gesamtzustand der letzten Auswertung: Knopf grün/gelb/rot mit passender Meldung (15.12.2026)
  const rank: Record<AiHealth, number> = { ok: 0, warning: 1, critical: 2 };
  const fromPriority: AiHealth | null = it ? (it.priority === 'urgent' || it.priority === 'high' ? 'critical' : it.priority === 'normal' ? 'warning' : 'ok') : null;
  const fromMetrics = task === 'server' && value ? aiHealthOf(aiServerMetrics(value.facts)) : null;
  const health: AiHealth | null = [fromPriority, fromMetrics].filter((x): x is AiHealth => !!x).sort((a, b) => rank[b] - rank[a])[0] ?? null;
  const HEALTH: Record<AiHealth, { cls: string; text: string }> = {
    ok: { cls: 'border-[var(--success)] text-[var(--success)] bg-[color-mix(in_srgb,var(--success)_10%,var(--surface))]', text: 'Alles in Ordnung – kein Handlungsbedarf.' },
    warning: { cls: 'border-[var(--warning)] text-[var(--warning)] bg-[color-mix(in_srgb,var(--warning)_12%,var(--surface))]', text: 'Beobachten – eine Prüfung ist empfohlen.' },
    critical: { cls: 'border-[var(--danger)] text-[var(--danger)] bg-[color-mix(in_srgb,var(--danger)_10%,var(--surface))]', text: 'Handlungsbedarf – bitte zeitnah prüfen.' },
  };
  return (
    <SectionCard title="KI-Auswertung" icon={Sparkles} actions={cfg?.simulated ? <SimulatedBadge>Simulierte KI</SimulatedBadge> : undefined}>
      <div data-testid="ai-card">
        <p className="text-xs text-[var(--muted)]">Selbst betriebenes Qwen · Vorschläge anhand berechtigter Quellen · keine automatischen Änderungen</p>
        {cfg && !cfg.configured ? (
          <p className="mt-2 text-sm text-[var(--muted)]" data-testid="ai-not-configured">
            Die KI ist nicht eingerichtet. Die Administration hinterlegt Ollama und das freigegebene Qwen-Modell (CMX_AI_URL, CMX_AI_MODEL, CMX_AI_MODEL_DIGEST).
          </p>
        ) : (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button size="sm" icon={Sparkles} onPress={() => void start()} isPending={busy} isDisabled={!cfg || busy} className={health && !busy ? HEALTH[health].cls : undefined} data-testid="ai-start" data-health={health ?? undefined}>
              {value ? 'Neu auswerten' : AI_TASK_LABEL[task]}
            </Button>
            {health && !busy ? (
              <span className={`text-sm font-medium ${HEALTH[health].cls.split(' ').find((c) => c.startsWith('text-'))}`} data-testid="ai-health">
                {HEALTH[health].text}
              </span>
            ) : null}
          </div>
        )}
        {busy ? (
          <p role="status" className="mt-2 text-sm text-[var(--muted)]" data-testid="ai-running">
            Die lokale KI wertet die Quellen aus …
          </p>
        ) : null}
        {error ? (
          <p role="alert" className="mt-2 text-sm text-[var(--danger)]" data-testid="ai-error">
            {error}
          </p>
        ) : null}
        {value?.state === 'failed' && !busy ? (
          <p role="alert" className="mt-2 text-sm text-[var(--danger)]" data-testid="ai-failed">
            {value.error || 'Die KI-Auswertung ist fehlgeschlagen.'}
          </p>
        ) : null}
        {it ? (
          <div className="mt-3 space-y-2 text-sm" data-testid="ai-result">
            <p className="whitespace-pre-line" data-testid="ai-summary">
              {it.summary}
            </p>
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
              <dt className="text-[var(--muted)]">Klassifikation</dt>
              <dd>{AI_CATEGORY_TEXT[it.category]}</dd>
              <dt className="text-[var(--muted)]">Prioritätsvorschlag</dt>
              <dd data-testid="ai-priority">{PRIORITY_TEXT[it.priority]}</dd>
              <dt className="text-[var(--muted)]">Mögliche Ursache</dt>
              <dd className="whitespace-pre-line">{it.possibleCause}</dd>
              <dt className="text-[var(--muted)]">Empfehlung</dt>
              <dd className="whitespace-pre-line">{it.recommendation}</dd>
            </dl>
            <p className="text-xs text-[var(--muted)]">
              Vorschlag der KI · Modell {value!.model}
              {value!.elapsedMs != null ? ` · ${regionNumber(value!.elapsedMs / 1000, { maximumFractionDigits: 1 })} s` : ''} · {fmt.dateTime(value!.finishedAt ?? value!.createdAt)}
            </p>
            <Button size="sm" variant="ghost" icon={Copy} onPress={() => void copy()} data-testid="ai-copy">
              Text kopieren
            </Button>
          </div>
        ) : null}
        {value?.similar.length ? (
          <div className="mt-3 text-sm" data-testid="ai-similar">
            <p className="font-medium">Ähnliche Tickets</p>
            <ul className="mt-1 space-y-1">
              {value.similar.map((s) => (
                <li key={s.id}>
                  <a className="text-[var(--accent)] hover:underline" href={href(`tickets/${s.id}`, module ?? 'tickets')}>
                    {s.title}
                  </a>{' '}
                  <span className="text-xs text-[var(--muted)]">· Textähnlichkeit {Math.round(s.similarity * 100)} %</span>
                </li>
              ))}
            </ul>
            <p className="mt-1 text-xs text-[var(--muted)]">Ähnlicher Text, keine bestätigte gleiche Ursache.</p>
          </div>
        ) : null}
        {value?.facts.length ? (
          <div className="mt-3">
            <button type="button" className="inline-flex items-center gap-1 text-sm text-[var(--accent)]" onClick={() => setShowSources((v) => !v)} aria-expanded={showSources} data-testid="ai-sources-toggle">
              {showSources ? <ChevronDown size={14} aria-hidden /> : <ChevronRight size={14} aria-hidden />}
              Quelleninformationen ({value.facts.length})
            </button>
            {showSources ? (
              <ul className="mt-2 space-y-2 text-sm" data-testid="ai-sources">
                {value.facts.map((f) => (
                  <li key={f.ref} className="rounded-md bg-[var(--cmx-icon-tile)] p-2">
                    <p className="font-medium">
                      {f.kind}: {f.title}
                      {f.cited ? <span className="ml-1 text-xs text-[var(--accent)]">· zitiert</span> : null}
                    </p>
                    {f.detail ? <p className="whitespace-pre-line text-[var(--muted)] mt-1">{f.detail}</p> : null}
                  </li>
                ))}
              </ul>
            ) : null}
            {value.skipped ? <p className="mt-1 text-xs text-[var(--muted)]">{value.skipped} Quelle(n) mit Zugangsdaten wurden der KI nicht vorgelegt.</p> : null}
          </div>
        ) : null}
      </div>
    </SectionCard>
  );
}
