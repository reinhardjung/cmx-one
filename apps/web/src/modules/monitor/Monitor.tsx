/**
 * Bereich „Monitoring“ im Design des CMX-Dashboards (Entscheid 14.12.2026): dieselben Bausteine wie das Start-Dashboard –
 * Kennzahl-Kacheln (Titel, grosse Zahl, kurze Angabe), Karten mit Titel und Beschreibung, Ring mit Legende,
 * „Benötigt Aufmerksamkeit“, Statusmarken, × zum Ausblenden und „Dashboard konfigurieren“.
 * Klick auf eine Kachel öffnet die CMX-eigene Detailansicht des Dienstes. Aktualisiert sich jede Minute.
 */
import { isApiError, MONITOR_HEALTH_TEXT, type MonitorDetail, type MonitorHealth, type MonitorOverview, type MonitorSourceKey, type MonitorTable, type MonitorTile } from '@cmx/contracts';
import { Check, CircleAlert, Dialog, ErrorState, ExternalLink, ForbiddenState, IconButton, LoadingState, notify, PageHeader, Play, SimulatedBadge } from '@cmx/core';
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useApp, useCan } from '../../app/context';
import { DashboardLockButton, DashboardScope, DashGrid, DashboardSettingsButton } from '../../app/dashboard-config';
import { errorMessage } from '../../app/hooks';
import { href, navigate } from '../../app/router';
import { Badge, DOT, EmptyBox, Metric, Panel, TONE_CLS } from '../dashboard/DashboardParts';
import { startMeetingWith } from '../misc/Meetings';
import { ContactField } from '../shared/fields';

const REFRESH_MS = 60_000;
const T: Record<MonitorHealth, string> = { ok: 'success', warning: 'warning', critical: 'danger', unknown: 'neutral', off: 'neutral' };
const STROKE: Record<string, string> = { success: 'var(--success)', warning: 'var(--warning)', danger: 'var(--danger)', neutral: 'var(--muted)' };
const BADGE: Record<MonitorHealth, string> = { ok: 'OK', warning: 'Beobachten', critical: 'Handeln', unknown: 'Keine Daten', off: 'Nicht eingerichtet' };
const detailHref = (key: MonitorSourceKey) => href(`monitoring/${key}`, key === 'alarms' ? 'tickets' : 'monitoring');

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
    </button>
  );
}

const Header = ({ title, subtitle, simulated, actions, onAdd, addLabel, onTitle, rootId = 'monitoring' }: { rootId?: string; title: string; subtitle: string; simulated?: boolean; actions?: ReactNode; onAdd?: () => void; addLabel?: string; onTitle?: () => void }) => (
  <PageHeader
    title={title}
    onTitle={onTitle}
    subtitle={subtitle}
    onAdd={onAdd}
    addLabel={addLabel}
    iconSlot={<DashboardSettingsButton rootId={rootId} />}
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
  const notSetUp = o ? o.tiles.length - active.length : 0;
  const greenCount = active.filter((t) => t.health === 'ok').length;
  const attention = [...active].filter((t) => t.health === 'critical' || t.health === 'warning').sort((a, b) => rank[a.health] - rank[b.health]);
  return (
    <div data-testid="page-monitoring">
      <Header title="Monitor" subtitle="Dein Überblick über alle eingebundenen Dienste – ein Klick auf eine Kachel zeigt die Details." simulated={o?.simulated} />
      <DashboardScope id="monitoring" label="Monitor" kind="dashboard">
        {ov.error?.forbidden ? (
          <ForbiddenState what="den Monitor" />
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
              {/* Weitere Dienste: je Dienst eine eigene Kachel, einzeln aus-/einblendbar und verschiebbar (15.12.2026) */}
              {others.map((t) => (
                <Metric
                  key={t.key}
                  id={t.key}
                  label={t.name}
                  value={t.health === 'off' ? 'Aus' : t.health === 'ok' ? 'OK' : 'Fehler'}
                  detail={t.label}
                  testId={`monitor-tile-${t.key}`}
                  onPress={t.route ? () => navigate(`#/${t.route}`) : undefined}
                  footer={<Badge label={t.health === 'off' ? 'Nicht eingerichtet' : t.health === 'ok' ? 'Erreichbar' : 'Nicht erreichbar'} t={T[t.health]} />}
                />
              ))}
            </div>
            <DashGrid gap={20} className="mb-5">
              <Panel id="health" title="Gesamtlage" description={`${greenCount} grün${notSetUp ? ` · ${notSetUp} nicht eingerichtet` : ''} · ${MONITOR_HEALTH_TEXT[o.health]}.`} testId="monitor-pulse">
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
                    <p className="mt-2 text-[11px] text-[var(--muted)]" data-testid="monitor-attention-note">
                      {notSetUp ? `Alle eingerichteten Dienste melden keine Probleme. ${notSetUp} ${notSetUp === 1 ? 'Dienst ist' : 'Dienste sind'} nicht eingerichtet.` : 'Alle Dienste melden keine Probleme.'}
                    </p>
                  </div>
                )}
              </Panel>
            </DashGrid>
          </>
        )}
      </DashboardScope>
    </div>
  );
}

/* ------------------------------------------------------------------------------- Detail */
/** ▶ in einer Tabellenzeile: Auswahl der Verbindungsart, jede Wahl in einem neuen Tab (15.12.2026) */
function LaunchButton({ name, options }: { name: string; options: NonNullable<MonitorTable['rows'][number]['launch']> }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <IconButton icon={Play} label={`${name} öffnen …`} size="sm" variant="ghost" onPress={() => setOpen(true)} data-testid="monitor-launch" />
      <Dialog open={open} onClose={() => setOpen(false)} title={`${name} öffnen`} size="sm" testId="monitor-launch-dialog">
        <div className="grid gap-2">
          {options.map((o) => (
            <button
              key={o.url}
              type="button"
              className="cmx-card text-left p-4 hover:border-[var(--accent)] hover:bg-[var(--default)]"
              onClick={() => {
                window.open(o.url, '_blank', 'noopener,noreferrer');
                setOpen(false);
              }}
              data-testid="monitor-launch-option"
            >
              <strong className="block text-sm font-semibold">{o.label}</strong>
              <span className="block mt-1 text-xs text-[var(--muted)]">{o.hint}</span>
            </button>
          ))}
        </div>
      </Dialog>
    </>
  );
}

/** Zeile einem Kontakt zuweisen (FleetDM „Nicht zugeordnet“, 20.12.2026): Auswahl speichert sofort */
function AssignCell({ name, target, onDone }: { name: string; target: NonNullable<MonitorTable['rows'][number]['assign']>; onDone?: () => void }) {
  const { api } = useApp();
  const [busy, setBusy] = useState(false);
  return (
    <ContactField
      label={<span className="sr-only">Kunde für {name}</span>}
      value={null}
      disabled={busy}
      testId="monitor-assign"
      onChange={(contactId) => {
        if (!contactId) return;
        setBusy(true);
        api.fleet
          .assign(target.id, contactId)
          .then(
            () => {
              notify.success('Gerät zugewiesen', `${name} erscheint jetzt beim Kontakt.`);
              onDone?.();
            },
            (e) => notify.error('Gerät nicht zugewiesen', errorMessage(e)),
          )
          .finally(() => setBusy(false));
      }}
    />
  );
}

function Table({ t, i, className, onChanged }: { t: MonitorTable; i: number; className?: string; onChanged?: () => void }) {
  const launch = t.rows.some((r) => r.launch?.length);
  const can = useCan();
  const assign = can('servers.write') && t.rows.some((r) => r.assign);
  return (
    <Panel id={`table-${i}`} title={t.title} description={t.rows.length ? `${t.rows.length} ${t.rows.length === 1 ? 'Eintrag' : 'Einträge'}` : undefined} className={className ?? (t.rows.length && (t.columns.length > 5 || assign) ? 'lg:col-span-2' : undefined)} testId="monitor-table">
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
                {launch ? <th className="w-12 pr-5" aria-label="Öffnen" /> : null}
                {assign ? <th className="py-2.5 px-3 pr-5 font-medium min-w-[220px]">Kunde zuweisen</th> : null}
              </tr>
            </thead>
            <tbody>
              {t.rows.map((r, n) => (
                <tr key={n} className="border-b border-[var(--border)] last:border-0">
                  <td className="py-3 pl-5">{r.health ? <span className={`inline-block size-[7px] rounded-full ${DOT[T[r.health]]}`} aria-label={BADGE[r.health]} /> : null}</td>
                  {t.columns.map((c) => (
                    <td key={c.key} className={`py-3 px-3 last:pr-5 ${c.align === 'right' ? 'text-right tabular-nums' : ''}`}>
                      {r.links?.[c.key] && /^(https?:\/\/|#\/)/i.test(r.links[c.key]!) ? (
                        // externe App immer in einem neuen Tab; CMX-eigene Seiten (#/…) im selben Tab
                        <a
                          href={r.links[c.key]}
                          {...(r.links[c.key]!.startsWith('#/') ? {} : { target: '_blank', rel: 'noopener noreferrer' })}
                          className="hover:text-[var(--accent)] hover:underline"
                          data-testid={`monitor-link-${c.key}`}
                        >
                          {(r.cells[c.key] === '—' ? '' : r.cells[c.key] ?? '')}
                        </a>
                      ) : (
                        ((r.cells[c.key] === '—' ? '' : r.cells[c.key] ?? ''))
                      )}
                    </td>
                  ))}
                  {launch ? <td className="pr-5 py-1.5 text-right">{r.launch?.length ? <LaunchButton name={String(r.cells[t.columns[0]!.key] ?? '')} options={r.launch} /> : null}</td> : null}
                  {assign ? <td className="py-1.5 px-3 pr-5">{r.assign ? <AssignCell name={String(r.cells[t.columns[0]!.key] ?? '')} target={r.assign} onDone={onChanged} /> : null}</td> : null}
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

/**
 * „+“ beim Titel: direkt im Dienst neu erfassen (immer neuer Tab, 15.12.2026). Wo der Dienst keine eigene Adresse
 * für „neu“ hat, führt der Link zur passenden Übersicht, wo der Knopf zum Erfassen ist.
 */
const ADD_TARGET: Partial<Record<MonitorSourceKey, { path: string; label: string }>> = {
  fleet: { path: '/hosts/manage', label: 'Gerät in FleetDM hinzufügen' },
  'uptime-kuma': { path: '/add', label: 'Monitor in Uptime Kuma anlegen' },
  wazuh: { path: '/app/endpoints-summary#/agents-preview/deploy', label: 'Agent in Wazuh hinzufügen' },
  patchmon: { path: '/hosts', label: 'Host in PatchMon hinzufügen' },
  beszel: { path: '/', label: 'System in Beszel hinzufügen' },
  mail: { path: '/', label: 'Postfach in Stalwart anlegen' },
  // Frigate: Kameras werden in der Konfiguration angelegt (Konfigurationseditor)
  frigate: { path: '/config', label: 'Kamera in Frigate anlegen' },
};

/**
 * Freie Spalten rechts neben der letzten Kennzahl-Kachel (Raster wie `monitor-facts`: 170 px, Abstand 16 px). Reicht der
 * Platz nicht für zwei Spalten, belegt die Liste die ganze nächste Zeile (17.12.2026).
 */
function useFreeFactColumns(enabled: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  const [rest, setRest] = useState(1);
  useEffect(() => {
    const el = ref.current;
    if (!enabled || !el) return;
    const update = () => {
      const cols = Math.max(1, Math.floor((el.clientWidth + 16) / (170 + 16)));
      const tiles = [...el.children].filter((c) => !c.querySelector('[data-testid="monitor-table"]')).length;
      const left = cols - (tiles % cols);
      setRest(left >= 2 && left < cols ? left : cols);
    };
    update();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null;
    ro?.observe(el);
    // aus-/eingeblendete Kacheln ändern die Anzahl
    const mo = typeof MutationObserver !== 'undefined' ? new MutationObserver(update) : null;
    mo?.observe(el, { childList: true });
    return () => {
      ro?.disconnect();
      mo?.disconnect();
    };
  }, [enabled]);
  return { ref, rest };
}

export function MonitorDetailPage({ source }: { source: string }) {
  const { api } = useApp();
  const d = usePolled<MonitorDetail>(() => api.monitor.detail(source as MonitorSourceKey), [api, source]);
  const v = d.value;
  const tile = v?.tile;
  // Alarme stehen im Bereich Tickets (22.12.2026); die Kennungen der Kacheln bleiben, damit persönliche Einstellungen gelten
  const inTickets = source === 'alarms';
  // Index bleibt der Platz in `tables` (ein-/ausgeblendete Karten behalten ihre Kennung)
  const indexed = (v?.tables ?? []).map((t, i) => ({ t, i }));
  const beside = v?.facts.length ? indexed.filter((x) => x.t.besideFacts) : [];
  const below = indexed.filter((x) => !beside.includes(x));
  const free = useFreeFactColumns(beside.length > 0);
  return (
    <div data-testid="page-monitoring-detail">
      <Header
        title={tile?.name ?? 'Monitor'}
        rootId={inTickets ? 'tickets' : 'monitoring'}
        onTitle={() => navigate(inTickets ? href('support', 'tickets') : href('monitoring', 'monitoring'))}
        subtitle={tile ? `${tile.label} · ${tile.headline}${tile.note ? ` · ${tile.note}` : ''}` : 'Wird geladen …'}
        onAdd={source === 'meet' ? () => void startMeetingWith(api, null).catch((e) => notify.error('Meeting nicht gestartet', errorMessage(e))) : tile?.externalUrl && ADD_TARGET[source as MonitorSourceKey] ? () => window.open(`${tile.externalUrl!.replace(/\/$/, '')}${ADD_TARGET[source as MonitorSourceKey]!.path}`, '_blank', 'noopener,noreferrer') : undefined}
        addLabel={source === 'meet' ? 'Meeting jetzt starten' : ADD_TARGET[source as MonitorSourceKey]?.label}
        actions={
          tile?.externalUrl ? (
            <a className="inline-flex items-center gap-1 text-xs text-[var(--muted)] hover:text-[var(--accent)]" href={tile.externalUrl} target="_blank" rel="noopener noreferrer">
              {tile.name} öffnen <ExternalLink size={12} aria-hidden />
            </a>
          ) : null
        }
      />
      <DashboardScope id={`monitoring:${source}`} parentId={inTickets ? 'tickets:monitoring' : undefined} label={tile?.name ?? source}>
        {d.error?.forbidden ? (
          <ForbiddenState what="den Monitor" />
        ) : !v && d.error ? (
          <ErrorState message={d.error.text} onRetry={d.reload} />
        ) : !v ? (
          <LoadingState rows={6} />
        ) : (
          <>
            {v.facts.length ? (
              <div ref={beside.length ? free.ref : undefined} style={beside.length ? ({ '--free': free.rest } as CSSProperties) : undefined} className="grid gap-4 grid-cols-[repeat(auto-fit,minmax(170px,1fr))] mb-5" data-testid="monitor-facts">
                {v.facts.map((f) => (
                  <Metric key={f.label} id={f.label} label={f.label} value={f.value} detail="" testId="monitor-fact" footer={f.health ? <Badge label={BADGE[f.health]} t={T[f.health]} /> : undefined} />
                ))}
                {beside.map(({ t, i }) => (
                  <Table key={t.title} t={t} i={i} className="[grid-column:span_var(--free)]" />
                ))}
              </div>
            ) : null}
            {/* Listen nebeneinander, je halbe Breite; breite Tabellen mit Einträgen über die ganze Zeile (15.12.2026) */}
            {below.length ? (
              <div className="grid gap-5 mb-5 lg:grid-cols-2 items-start">
                {below.map(({ t, i }) => (
                  <Table key={t.title} t={t} i={i} onChanged={d.reload} />
                ))}
              </div>
            ) : null}
            {!v.facts.length && !v.tables.length ? <EmptyBox>{v.tile.note ?? 'Für diesen Dienst liegen noch keine Daten vor.'}</EmptyBox> : null}
          </>
        )}
      </DashboardScope>
    </div>
  );
}
