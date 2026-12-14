/**
 * Bereich „Monitoring“ im Design des CMX-Dashboards (Entscheid 14.12.2026): dieselben Bausteine wie das Start-Dashboard –
 * Kennzahl-Kacheln (Titel, grosse Zahl, kurze Angabe), Karten mit Titel und Beschreibung, Ring mit Legende,
 * „Benötigt Aufmerksamkeit“, Statusmarken, × zum Ausblenden und „Dashboard konfigurieren“.
 * Klick auf eine Kachel öffnet die CMX-eigene Detailansicht des Dienstes. Aktualisiert sich jede Minute.
 */
import { isApiError, MONITOR_HEALTH_TEXT, type MonitorDetail, type MonitorHealth, type MonitorOverview, type MonitorSourceKey, type MonitorTable, type MonitorTile } from '@cmx/contracts';
import { ArrowUpRight, Check, CircleAlert, ErrorState, ExternalLink, ForbiddenState, LoadingState, PageHeader, SimulatedBadge } from '@cmx/core';
import { useEffect, useState, type ReactNode } from 'react';
import { useApp } from '../../app/context';
import { DashboardLockButton, DashboardScope, DashboardSettingsButton } from '../../app/dashboard-config';
import { errorMessage } from '../../app/hooks';
import { href, navigate } from '../../app/router';
import { Badge, DOT, EmptyBox, Metric, Panel, TONE_CLS } from '../dashboard/Dashboard';

const REFRESH_MS = 60_000;
const T: Record<MonitorHealth, string> = { ok: 'success', warning: 'warning', critical: 'danger', unknown: 'neutral', off: 'neutral' };
const STROKE: Record<string, string> = { success: 'var(--success)', warning: 'var(--warning)', danger: 'var(--danger)', neutral: 'var(--muted)' };
const BADGE: Record<MonitorHealth, string> = { ok: 'OK', warning: 'Beobachten', critical: 'Handeln', unknown: 'Keine Daten', off: 'Nicht eingerichtet' };
const detailHref = (key: MonitorSourceKey) => href(`monitoring/${key}`, 'monitoring');

/** Laden mit stiller Aktualisierung (die letzte Anzeige bleibt stehen, kein Flackern) */
function usePolled<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [value, setValue] = useState<T | null>(null);
  const [error, setError] = useState<{ text: string; forbidden: boolean } | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    fn().then(
      (v) => alive && (setValue(v), setError(null)),
      (e) => alive && setError({ text: errorMessage(e), forbidden: isApiError(e) && e.code === 'forbidden' }),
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
  return { value, error, reload: () => setTick((x) => x + 1) };
}

/** Ring mit Legende wie „Serverstatus“ im Start-Dashboard */
function HealthChart({ tiles }: { tiles: MonitorTile[] }) {
  const groups = [
    { label: 'Im grünen Bereich', t: 'success', n: tiles.filter((x) => x.health === 'ok').length },
    { label: 'Beobachten', t: 'warning', n: tiles.filter((x) => x.health === 'warning').length },
    { label: 'Handeln', t: 'danger', n: tiles.filter((x) => x.health === 'critical').length },
  ];
  const unknown = tiles.filter((x) => x.health === 'unknown').length;
  if (unknown) groups.push({ label: 'Keine Daten', t: 'neutral', n: unknown });
  const total = tiles.length;
  const r = 59;
  const c = 2 * Math.PI * r;
  let off = 0;
  return (
    <div className="grid grid-cols-[minmax(140px,0.95fr)_minmax(115px,1fr)] items-center gap-5 min-h-[166px]" data-testid="monitor-chart">
      <svg viewBox="0 0 160 160" className="block w-full h-[170px] overflow-visible" role="img" aria-label={`${groups[0]!.n} von ${total} Diensten im grünen Bereich`}>
        <circle cx="80" cy="80" r={r} fill="none" stroke="var(--background)" strokeWidth="13" />
        {groups.map((g) => {
          const len = total ? (g.n / total) * c : 0;
          const start = off;
          off += len;
          return g.n ? <circle key={g.label} cx="80" cy="80" r={r} fill="none" stroke={STROKE[g.t]} strokeWidth="13" strokeDasharray={`${Math.max(0, len - 4)} ${c}`} strokeDashoffset={-start} transform="rotate(-90 80 80)" /> : null;
        })}
        <text x="80" y="79" textAnchor="middle" fontSize="28" fontWeight="650" fill="currentColor">
          {groups[0]!.n}
          <tspan fontSize="16" fontWeight="400" fill="var(--muted)">
            {' '}
            / {total}
          </tspan>
        </text>
        <text x="80" y="99" textAnchor="middle" fontSize="11" fill="var(--muted)">
          grün
        </text>
      </svg>
      <div className="grid gap-3 min-w-0">
        {groups.map((g) => (
          <div key={g.label} className="flex items-center gap-[9px] text-xs">
            <span className={`size-[7px] rounded-full ${DOT[g.t]}`} aria-hidden />
            <span>{g.label}</span>
            <strong className="ml-auto text-[13px] font-semibold">{g.n}</strong>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Zeile wie „Benötigt Aufmerksamkeit“ im Start-Dashboard */
function AttentionRow({ t }: { t: MonitorTile }) {
  return (
    <button type="button" className="flex w-full items-center gap-[11px] py-3 text-left hover:bg-[var(--default)] rounded-md" onClick={() => navigate(t.detail ? detailHref(t.key) : t.route ? `#/${t.route}` : detailHref(t.key))} data-testid="monitor-attention">
      <span className={`inline-flex size-[31px] items-center justify-center rounded-lg ${TONE_CLS[T[t.health]]}`} aria-hidden>
        <CircleAlert size={18} />
      </span>
      <span className="flex-1 min-w-0 flex flex-col gap-1.5">
        <strong className="text-xs font-semibold">{t.name}</strong>
        <small className="text-[10px] text-[var(--muted)]">
          {t.label} · {t.headline}
        </small>
      </span>
      <ArrowUpRight size={16} className="text-[var(--muted)]" aria-hidden />
    </button>
  );
}

const Header = ({ title, subtitle, simulated, actions }: { title: string; subtitle: string; simulated?: boolean; actions?: ReactNode }) => (
  <PageHeader
    title={title}
    subtitle={subtitle}
    iconSlot={<DashboardSettingsButton rootId="monitoring" />}
    badge={simulated ? <SimulatedBadge>Testdaten</SimulatedBadge> : undefined}
    actions={
      <>
        {actions}
        <DashboardLockButton />
      </>
    }
  />
);

export function MonitorDashboard() {
  const { api } = useApp();
  const ov = usePolled<MonitorOverview>(() => api.monitor.overview(), [api]);
  const o = ov.value;
  const rank: Record<MonitorHealth, number> = { critical: 0, warning: 1, unknown: 2, ok: 3, off: 4 };
  const main = o ? o.tiles.filter((t) => t.detail) : [];
  const others = o ? o.tiles.filter((t) => !t.detail) : [];
  const active = o ? o.tiles.filter((t) => t.health !== 'off') : [];
  const attention = [...active].filter((t) => t.health === 'critical' || t.health === 'warning').sort((a, b) => rank[a.health] - rank[b.health]);
  return (
    <div data-testid="page-monitoring">
      <Header title="Monitoring" subtitle="Dein Überblick über alle eingebundenen Dienste – ein Klick auf eine Kachel zeigt die Details." simulated={o?.simulated} />
      <DashboardScope id="monitoring" label="Monitoring" kind="dashboard">
        {ov.error?.forbidden ? (
          <ForbiddenState what="das Monitoring" />
        ) : !o && ov.error ? (
          <ErrorState message={ov.error.text} onRetry={ov.reload} />
        ) : !o ? (
          <LoadingState rows={6} />
        ) : (
          <>
            {/* Kennzahlen nebeneinander in einer Zeile (feste Kachelbreite – auch eine einzelne Kachel wird nie seitenbreit),
                darunter Gesamtlage und Aufmerksamkeit nebeneinander */}
            <div className="grid gap-4 mb-5 grid-cols-[repeat(auto-fill,minmax(200px,1fr))]" data-testid="monitor-tiles">
              {main.map((t) => (
                <Metric
                  key={t.key}
                  id={t.key}
                  label={t.name}
                  value={t.figure}
                  detail={t.caption}
                  testId={`monitor-tile-${t.key}`}
                  onPress={() => navigate(detailHref(t.key))}
                  footer={<Badge label={BADGE[t.health]} t={T[t.health]} />}
                />
              ))}
            </div>
            <div className="grid gap-5 mb-5 lg:grid-cols-2">
              <Panel id="health" title="Gesamtlage" description={`${active.length} eingerichtete Dienste · ${MONITOR_HEALTH_TEXT[o.health]}.`} testId="monitor-pulse">
                <HealthChart tiles={active} />
              </Panel>
              <Panel id="attention" title="Benötigt Aufmerksamkeit" description={attention.length ? `${attention.length} ${attention.length === 1 ? 'Dienst fällt' : 'Dienste fallen'} auf.` : 'Keine Warnungen aus den eingebundenen Diensten.'}>
                {attention.length ? (
                  <div className="grid divide-y divide-[var(--border)]">
                    {attention.slice(0, 6).map((t) => (
                      <AttentionRow key={t.key} t={t} />
                    ))}
                  </div>
                ) : (
                  <div className="grid justify-items-center text-center py-6">
                    <span className={`size-[46px] rounded-full grid place-items-center mb-3 ${TONE_CLS.success}`} aria-hidden>
                      <Check size={24} />
                    </span>
                    <strong className="text-[13px]">Alles im grünen Bereich</strong>
                    <p className="mt-2 text-[11px] text-[var(--muted)]">Alle Dienste melden keine Probleme.</p>
                  </div>
                )}
              </Panel>
            </div>
            <Panel id="others" title="Weitere Dienste" description="Erreichbarkeit der übrigen eingebundenen Dienste." className="mb-5">
              <div className="grid gap-x-8 sm:grid-cols-2">
                {others.map((t, i) => (
                  // Trennlinie nur zwischen Einträgen: letzter Eintrag ohne Linie, bei 2 Spalten auch der unterste der anderen Spalte
                  <div
                    key={t.key}
                    className={`flex items-center gap-3 py-3 min-w-0 ${i === others.length - 1 ? '' : i === others.length - 2 ? 'border-b border-[var(--border)] sm:border-b-0' : 'border-b border-[var(--border)]'}`}
                    data-testid={`monitor-tile-${t.key}`}
                  >
                    <span className={`size-[7px] rounded-full shrink-0 ${DOT[T[t.health]]}`} aria-hidden />
                    <span className="min-w-0 flex-1">
                      <strong className="block text-xs font-semibold">{t.name}</strong>
                      <small className="text-[10px] text-[var(--muted)]">{t.label}</small>
                    </span>
                    <Badge label={t.health === 'off' ? 'Nicht eingerichtet' : t.health === 'ok' ? 'Erreichbar' : 'Nicht erreichbar'} t={T[t.health]} />
                    {t.route ? (
                      <a href={`#/${t.route}`} aria-label={`${t.name} in CMX öffnen`} className="text-[var(--muted)] hover:text-[var(--accent)]">
                        <ArrowUpRight size={16} aria-hidden />
                      </a>
                    ) : (
                      <span className="w-4" />
                    )}
                  </div>
                ))}
              </div>
            </Panel>
          </>
        )}
      </DashboardScope>
    </div>
  );
}

/* ------------------------------------------------------------------------------- Detail */
function Table({ t, i }: { t: MonitorTable; i: number }) {
  return (
    <Panel id={`table-${i}`} title={t.title} description={t.rows.length ? `${t.rows.length} ${t.rows.length === 1 ? 'Eintrag' : 'Einträge'}` : undefined} className="mb-5" testId="monitor-table">
      {t.rows.length ? (
        <div className="overflow-x-auto -mx-5">
          <table className="w-full text-xs">
            <caption className="sr-only">{t.title}</caption>
            <thead>
              <tr className="text-left text-[11px] text-[var(--muted)] border-y border-[var(--border)]">
                <th className="w-8 py-2.5 pl-5" aria-label="Zustand" />
                {t.columns.map((c) => (
                  <th key={c.key} className={`py-2.5 px-3 font-medium last:pr-5 ${c.align === 'right' ? 'text-right' : ''}`}>
                    {c.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {t.rows.map((r, n) => (
                <tr key={n} className="border-b border-[var(--border)] last:border-0">
                  <td className="py-3 pl-5">{r.health ? <span className={`inline-block size-[7px] rounded-full ${DOT[T[r.health]]}`} aria-label={BADGE[r.health]} /> : null}</td>
                  {t.columns.map((c) => (
                    <td key={c.key} className={`py-3 px-3 last:pr-5 ${c.align === 'right' ? 'text-right tabular-nums' : ''}`}>
                      {r.cells[c.key] ?? '—'}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <EmptyBox>{t.empty}</EmptyBox>
      )}
    </Panel>
  );
}

export function MonitorDetailPage({ source }: { source: string }) {
  const { api } = useApp();
  const d = usePolled<MonitorDetail>(() => api.monitor.detail(source as MonitorSourceKey), [api, source]);
  const v = d.value;
  const tile = v?.tile;
  return (
    <div data-testid="page-monitoring-detail">
      <Header
        title={tile?.name ?? 'Monitoring'}
        subtitle={tile ? `${tile.label} · ${tile.headline}${tile.note ? ` · ${tile.note}` : ''}` : 'Wird geladen …'}
        actions={
          tile?.externalUrl ? (
            <a className="inline-flex items-center gap-1 text-xs text-[var(--muted)] hover:text-[var(--accent)]" href={tile.externalUrl} target="_blank" rel="noopener noreferrer">
              {tile.name} öffnen <ExternalLink size={12} aria-hidden />
            </a>
          ) : null
        }
      />
      <DashboardScope id={`monitoring:${source}`} label={tile?.name ?? source}>
        {d.error?.forbidden ? (
          <ForbiddenState what="das Monitoring" />
        ) : !v && d.error ? (
          <ErrorState message={d.error.text} onRetry={d.reload} />
        ) : !v ? (
          <LoadingState rows={6} />
        ) : (
          <>
            {v.facts.length ? (
              <div className="grid gap-4 grid-cols-[repeat(auto-fit,minmax(170px,1fr))] mb-5" data-testid="monitor-facts">
                {v.facts.map((f) => (
                  <Metric key={f.label} id={f.label} label={f.label} value={f.value} detail="" testId="monitor-fact" footer={f.health ? <Badge label={BADGE[f.health]} t={T[f.health]} /> : undefined} />
                ))}
              </div>
            ) : null}
            {v.tables.map((t, i) => (
              <Table key={t.title} t={t} i={i} />
            ))}
            {!v.facts.length && !v.tables.length ? <EmptyBox>{v.tile.note ?? 'Für diesen Dienst liegen noch keine Daten vor.'}</EmptyBox> : null}
          </>
        )}
      </DashboardScope>
    </div>
  );
}
