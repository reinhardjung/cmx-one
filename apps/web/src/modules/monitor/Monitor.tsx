/**
 * Bereich „Monitoring“ (13.12.2026): Leitstand aller eingebundenen Dienste. Oben die Gesamtlage als Puls-Ring mit
 * Ampelband, darunter eine Kachel je Dienst (LED, Kernaussage, drei Kennwerte). Klick auf eine Kachel öffnet die
 * CMX-eigene Detailansicht – unabhängig von der Oberfläche des Dienstes. Aktualisiert sich jede Minute.
 */
import { isApiError, MONITOR_HEALTH_TEXT, type MonitorDetail, type MonitorFact, type MonitorHealth, type MonitorOverview, type MonitorSourceKey, type MonitorTable, type MonitorTile } from '@cmx/contracts';
import { Activity, ArrowLeft, Button, ErrorState, ExternalLink, ForbiddenState, LoadingState, PageHeader, RefreshCw, SimulatedBadge } from '@cmx/core';
import { useEffect, useState } from 'react';
import { useApp } from '../../app/context';
import { errorMessage } from '../../app/hooks';
import { navigate } from '../../app/router';

const REFRESH_MS = 60_000;

const HEALTH_VAR: Record<MonitorHealth, string> = {
  ok: 'var(--success)',
  warning: 'var(--warning)',
  critical: 'var(--danger)',
  unknown: 'var(--muted)',
  off: 'var(--border)',
};
const HEADLINE: Record<MonitorHealth, string> = {
  ok: 'Alles im grünen Bereich',
  warning: 'Einiges im Auge behalten',
  critical: 'Handlungsbedarf',
  unknown: 'Lage unklar',
  off: 'Noch nichts angebunden',
};

/** Laden mit stiller Aktualisierung: bei Erneuerung bleibt die letzte Anzeige stehen (kein Flackern). */
function usePolled<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [value, setValue] = useState<T | null>(null);
  const [error, setError] = useState<{ text: string; forbidden: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    setBusy(true);
    fn().then(
      (v) => alive && (setValue(v), setError(null), setBusy(false)),
      (e) => alive && (setError({ text: errorMessage(e), forbidden: isApiError(e) && e.code === 'forbidden' }), setBusy(false)),
    );
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);
  useEffect(() => {
    const t = setInterval(() => document.visibilityState === 'visible' && setTick((x) => x + 1), REFRESH_MS);
    return () => clearInterval(t);
  }, []);
  return { value, error, busy, reload: () => setTick((x) => x + 1) };
}

function Led({ health, size = 10 }: { health: MonitorHealth; size?: number }) {
  const c = HEALTH_VAR[health];
  const live = health === 'warning' || health === 'critical';
  return (
    <span className="relative inline-grid place-items-center shrink-0" style={{ width: size, height: size }} aria-hidden>
      {live ? <span className="absolute inset-0 rounded-full motion-safe:animate-ping opacity-60" style={{ background: c }} /> : null}
      <span className="relative rounded-full" style={{ width: size, height: size, background: c, boxShadow: health === 'off' ? 'none' : `0 0 ${size}px ${c}` }} />
    </span>
  );
}

const time = (iso: string) => new Date(iso).toLocaleTimeString('de-CH', { hour: '2-digit', minute: '2-digit' });
const open = (key: MonitorSourceKey) => navigate(`#/monitoring/${key}?module=monitoring`);

/* ------------------------------------------------------------------------------- Gesamtlage */
function Pulse({ o }: { o: MonitorOverview }) {
  const active = o.tiles.filter((t) => t.health !== 'off');
  const count = (h: MonitorHealth) => active.filter((t) => t.health === h).length;
  const ok = count('ok');
  const pct = active.length ? Math.round((ok / active.length) * 100) : 0;
  const c = HEALTH_VAR[o.health];
  const r = 52;
  const circ = 2 * Math.PI * r;
  return (
    <section
      className="relative overflow-hidden rounded-3xl border border-[var(--border)] p-6 sm:p-8 mb-6"
      style={{ background: `radial-gradient(120% 140% at 0% 0%, color-mix(in oklch, ${c} 16%, transparent), transparent 60%), var(--surface)` }}
      data-testid="monitor-pulse"
      data-health={o.health}
    >
      <div className="flex flex-wrap items-center gap-8">
        <div className="relative size-[132px] shrink-0">
          <svg viewBox="0 0 120 120" className="size-full -rotate-90" aria-hidden>
            <circle cx="60" cy="60" r={r} fill="none" stroke="var(--border)" strokeWidth="9" />
            <circle cx="60" cy="60" r={r} fill="none" stroke={c} strokeWidth="9" strokeLinecap="round" strokeDasharray={`${(pct / 100) * circ} ${circ}`} style={{ transition: 'stroke-dasharray .8s ease', filter: `drop-shadow(0 0 6px ${c})` }} />
          </svg>
          <div className="absolute inset-0 grid place-items-center text-center">
            <div>
              <div className="text-3xl font-semibold tabular-nums">
                {ok}
                <span className="text-[var(--muted)] text-lg">/{active.length}</span>
              </div>
              <div className="text-[11px] uppercase tracking-[0.14em] text-[var(--muted)]">grün</div>
            </div>
          </div>
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 text-xs uppercase tracking-[0.18em] text-[var(--muted)]">
            <Led health={o.health} size={8} /> Gesamtlage · {time(o.checkedAt)} Uhr
          </div>
          <h2 className="mt-2 text-3xl sm:text-4xl font-semibold tracking-tight">{HEADLINE[o.health]}</h2>
          <div className="mt-5 flex h-2.5 w-full max-w-xl overflow-hidden rounded-full bg-[var(--default)]" role="img" aria-label={`${ok} grün, ${count('warning')} beobachten, ${count('critical')} handeln, ${count('unknown')} ohne Daten`}>
            {(['critical', 'warning', 'unknown', 'ok'] as const).map((h) => (count(h) ? <span key={h} style={{ width: `${(count(h) / active.length) * 100}%`, background: HEALTH_VAR[h] }} /> : null))}
          </div>
          <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-sm">
            {(['critical', 'warning', 'ok', 'unknown'] as const).map((h) =>
              count(h) ? (
                <span key={h} className="inline-flex items-center gap-2">
                  <Led health={h} size={7} />
                  <span className="tabular-nums font-medium">{count(h)}</span>
                  <span className="text-[var(--muted)]">{MONITOR_HEALTH_TEXT[h]}</span>
                </span>
              ) : null,
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------------------- Kachel */
function FactCell({ f }: { f: MonitorFact }) {
  return (
    <div className="min-w-0">
      <div className="text-[11px] text-[var(--muted)] truncate">{f.label}</div>
      <div className="mt-0.5 text-sm font-semibold tabular-nums truncate" style={f.health && f.health !== 'ok' ? { color: HEALTH_VAR[f.health] } : undefined}>
        {f.value}
      </div>
    </div>
  );
}

function Tile({ t, index }: { t: MonitorTile; index: number }) {
  const c = HEALTH_VAR[t.health];
  const offline = t.health === 'off';
  const content = (
    <>
      <span className="absolute inset-x-0 top-0 h-1" style={{ background: offline ? 'transparent' : `linear-gradient(90deg, ${c}, transparent)` }} aria-hidden />
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[11px] uppercase tracking-[0.14em] text-[var(--muted)]">{t.label}</div>
          <div className="mt-1 text-lg font-semibold tracking-tight truncate">{t.name}</div>
        </div>
        <Led health={t.health} size={11} />
      </div>
      <div className="mt-4 text-[15px] font-medium" style={!offline && t.health !== 'ok' ? { color: c } : undefined}>
        {t.headline}
      </div>
      {t.facts.length ? (
        <div className="mt-4 grid grid-cols-3 gap-3 border-t border-[var(--separator)] pt-3">
          {t.facts.slice(0, 3).map((f) => (
            <FactCell key={f.label} f={f} />
          ))}
        </div>
      ) : null}
      {t.note ? <p className="mt-3 text-xs text-[var(--muted)] line-clamp-2">{t.note}</p> : null}
    </>
  );
  const cls =
    'group relative overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 text-left transition-all duration-300 motion-safe:animate-[cmx-rise_.45s_ease_both]';
  const style = { animationDelay: `${index * 40}ms`, ['--glow' as string]: c };
  return t.detail ? (
    <button
      type="button"
      onClick={() => open(t.key)}
      className={`${cls} hover:-translate-y-0.5 hover:shadow-[0_18px_40px_-24px_var(--glow)] hover:border-[color-mix(in_oklch,var(--glow)_45%,var(--border))] focus-visible:outline-2 focus-visible:outline-[var(--focus)]`}
      style={style}
      data-testid={`monitor-tile-${t.key}`}
      data-health={t.health}
      aria-label={`${t.name}: ${t.headline} – Details öffnen`}
    >
      {content}
    </button>
  ) : (
    <div className={`${cls} ${offline ? 'opacity-60' : ''}`} style={style} data-testid={`monitor-tile-${t.key}`} data-health={t.health}>
      {content}
      {t.route ? (
        <a className="mt-3 inline-block text-xs text-[var(--accent)] hover:underline" href={`#/${t.route}`}>
          In CMX ansehen →
        </a>
      ) : null}
    </div>
  );
}

const RiseKeyframes = () => <style>{'@keyframes cmx-rise{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}'}</style>;

export function MonitorDashboard() {
  const { api } = useApp();
  const ov = usePolled(() => api.monitor.overview(), [api]);
  const o = ov.value;
  const active = o ? o.tiles.filter((t) => t.health !== 'off') : [];
  const inactive = o ? o.tiles.filter((t) => t.health === 'off') : [];
  const rank: Record<MonitorHealth, number> = { critical: 0, warning: 1, unknown: 2, ok: 3, off: 4 };
  return (
    <div data-testid="page-monitoring">
      <RiseKeyframes />
      <PageHeader
        title="Monitoring"
        icon={Activity}
        subtitle="Alle eingebundenen Dienste auf einen Blick – Klick auf eine Kachel zeigt die Details direkt in CMX."
        badge={o?.simulated ? <SimulatedBadge>Testdaten</SimulatedBadge> : null}
        actions={
          <Button size="sm" variant="secondary" onPress={ov.reload} isDisabled={ov.busy} data-testid="monitor-refresh">
            <RefreshCw size={14} className={ov.busy ? 'animate-spin' : ''} aria-hidden /> Aktualisieren
          </Button>
        }
      />
      {ov.error?.forbidden ? (
        <ForbiddenState what="das Monitoring" />
      ) : !o && ov.error ? (
        <ErrorState message={ov.error.text} onRetry={ov.reload} />
      ) : !o ? (
        <LoadingState rows={6} />
      ) : (
        <>
          <Pulse o={o} />
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {[...active]
              .sort((a, b) => rank[a.health] - rank[b.health])
              .map((t, i) => (
                <Tile key={t.key} t={t} index={i} />
              ))}
          </div>
          {inactive.length ? (
            <>
              <h3 className="mt-8 mb-3 text-xs uppercase tracking-[0.14em] text-[var(--muted)]">Nicht eingerichtet</h3>
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                {inactive.map((t, i) => (
                  <Tile key={t.key} t={t} index={active.length + i} />
                ))}
              </div>
            </>
          ) : null}
        </>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------------------- Detail */
function Table({ t }: { t: MonitorTable }) {
  return (
    <section className="cmx-card overflow-hidden" data-testid="monitor-table">
      <h3 className="px-5 pt-4 pb-3 font-semibold">{t.title}</h3>
      {t.rows.length ? (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <caption className="sr-only">{t.title}</caption>
            <thead>
              <tr className="text-left text-xs text-[var(--muted)] border-y border-[var(--border)]">
                <th className="w-6 py-2 pl-5" aria-label="Zustand" />
                {t.columns.map((c) => (
                  <th key={c.key} className={`py-2 px-3 font-medium ${c.align === 'right' ? 'text-right' : ''}`}>
                    {c.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {t.rows.map((r, i) => (
                <tr key={i} className="border-b border-[var(--separator)] last:border-0 hover:bg-[var(--default)]/50">
                  <td className="py-2.5 pl-5">{r.health ? <Led health={r.health} size={7} /> : null}</td>
                  {t.columns.map((c) => (
                    <td key={c.key} className={`py-2.5 px-3 ${c.align === 'right' ? 'text-right tabular-nums' : ''}`}>
                      {r.cells[c.key] ?? '—'}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="px-5 pb-5 text-sm text-[var(--muted)]">{t.empty}</p>
      )}
    </section>
  );
}

export function MonitorDetailPage({ source }: { source: string }) {
  const { api } = useApp();
  const d = usePolled<MonitorDetail>(() => api.monitor.detail(source as MonitorSourceKey), [api, source]);
  const v = d.value;
  const c = v ? HEALTH_VAR[v.tile.health] : 'var(--border)';
  return (
    <div data-testid="page-monitoring-detail">
      <RiseKeyframes />
      <button type="button" className="mb-4 inline-flex items-center gap-1.5 text-sm text-[var(--muted)] hover:text-[var(--foreground)]" onClick={() => navigate('#/monitoring?module=monitoring')} data-testid="monitor-back">
        <ArrowLeft size={15} aria-hidden /> Monitoring
      </button>
      {d.error?.forbidden ? (
        <ForbiddenState what="das Monitoring" />
      ) : !v && d.error ? (
        <ErrorState message={d.error.text} onRetry={d.reload} />
      ) : !v ? (
        <LoadingState rows={6} />
      ) : (
        <>
          <section
            className="relative overflow-hidden rounded-3xl border border-[var(--border)] p-6 sm:p-8 mb-6"
            style={{ background: `radial-gradient(120% 160% at 100% 0%, color-mix(in oklch, ${c} 14%, transparent), transparent 55%), var(--surface)` }}
            data-health={v.tile.health}
          >
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-xs uppercase tracking-[0.18em] text-[var(--muted)]">
                  <Led health={v.tile.health} size={8} /> {v.tile.label} · {MONITOR_HEALTH_TEXT[v.tile.health]}
                </div>
                <h1 className="mt-2 text-3xl sm:text-4xl font-semibold tracking-tight">{v.tile.name}</h1>
                <p className="mt-2 text-lg" style={v.tile.health !== 'ok' ? { color: c } : undefined}>
                  {v.tile.headline}
                </p>
                {v.tile.note ? <p className="mt-2 text-sm text-[var(--muted)]">{v.tile.note}</p> : null}
              </div>
              <div className="flex items-center gap-2">
                <Button size="sm" variant="secondary" onPress={d.reload} isDisabled={d.busy}>
                  <RefreshCw size={14} className={d.busy ? 'animate-spin' : ''} aria-hidden /> Aktualisieren
                </Button>
                {v.tile.route ? (
                  <Button size="sm" variant="secondary" onPress={() => navigate(`#/${v.tile.route}`)}>
                    In CMX
                  </Button>
                ) : null}
                {v.tile.externalUrl ? (
                  <a className="inline-flex items-center gap-1 text-xs text-[var(--muted)] hover:text-[var(--accent)]" href={v.tile.externalUrl} target="_blank" rel="noopener noreferrer">
                    Original <ExternalLink size={12} aria-hidden />
                  </a>
                ) : null}
              </div>
            </div>
            {v.facts.length ? (
              <div className="mt-6 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                {v.facts.map((f, i) => (
                  <div key={f.label} className="rounded-xl border border-[var(--border)] bg-[var(--surface)]/70 backdrop-blur p-3 motion-safe:animate-[cmx-rise_.4s_ease_both]" style={{ animationDelay: `${i * 35}ms` }} data-testid="monitor-fact">
                    <div className="flex items-center gap-1.5 text-[11px] text-[var(--muted)]">
                      {f.health ? <Led health={f.health} size={6} /> : null}
                      <span className="truncate">{f.label}</span>
                    </div>
                    <div className="mt-1 text-xl font-semibold tabular-nums truncate" style={f.health && f.health !== 'ok' ? { color: HEALTH_VAR[f.health] } : undefined}>
                      {f.value}
                    </div>
                  </div>
                ))}
              </div>
            ) : null}
            <p className="mt-4 text-xs text-[var(--muted)]">Stand {time(v.tile.checkedAt)} Uhr · aktualisiert sich jede Minute</p>
          </section>
          <div className="grid gap-5">
            {v.tables.map((t) => (
              <Table key={t.title} t={t} />
            ))}
          </div>
        </>
      )}
    </div>
  );
}
