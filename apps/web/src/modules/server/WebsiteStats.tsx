/**
 * Besucher (Regel 153, Reiny 28.12.2026): CMX One zählt jede Website, die es hostet, von selbst (Astro und WordPress, ohne
 * Plugin). Zeitraum wählbar, immer inklusive heute. Je Website: Verlauf als Balken, Herkunft als Kuchen, beliebteste
 * Seiten, angeklickte Links, Ereignisse und der Link nach Umami. Je Server und je Kunde: alle Websites zusammen, Verlauf
 * als Balken und Anteile als Kuchen. Kein Schalter, kein Text zum Datenschutz; ohne gezählte Website keine Kachel.
 */
import { WEBSITE_STATS_PERIODS, type VisitorSeriesPoint, type VisitorsScope, type WebsiteStatsPeriod } from '@cmx/contracts';
import { BarChart3, ColumnChart, DonutChart, ExternalLink, IconButton, SectionCard, SelectField, formatNumber, useFormat, type ChartColor, type ChartPart } from '@cmx/core';
import { useEffect, useState, type ReactNode } from 'react';
import { useApp } from '../../app/context';
import { useLoad } from '../../app/hooks';
import { href, navigate } from '../../app/router';

const COLORS: ChartColor[] = ['s1', 's2', 's3', 's4'];

const PeriodField = ({ value, onChange }: { value: WebsiteStatsPeriod; onChange: (v: WebsiteStatsPeriod) => void }) => (
  <SelectField<WebsiteStatsPeriod> label="Zeitraum" value={value} onChange={(v) => v && onChange(v)} options={[...WEBSITE_STATS_PERIODS]} allowEmpty={false} data-testid="website-stats-period" />
);

function Totals({ visitors, pageviews }: { visitors: number; pageviews: number }) {
  return (
    <dl className="grid grid-cols-2 gap-3">
      <div>
        <dt className="text-xs text-[var(--muted)]">Besucher</dt>
        <dd className="text-2xl font-semibold tabular-nums" data-testid="website-stats-visitors">
          {formatNumber(visitors)}
        </dd>
      </div>
      <div>
        <dt className="text-xs text-[var(--muted)]">Seitenaufrufe</dt>
        <dd className="text-2xl font-semibold tabular-nums" data-testid="website-stats-pageviews">
          {formatNumber(pageviews)}
        </dd>
      </div>
    </dl>
  );
}

const Block = ({ title, testId, children }: { title: string; testId: string; children: ReactNode }) => (
  <div data-testid={testId}>
    <h3 className="mb-1 font-medium">{title}</h3>
    {children}
  </div>
);

/** Balken je Tag, beim Zeitraum „Heute“ je Stunde */
function VisitorBars({ series }: { series: VisitorSeriesPoint[] }) {
  const fmt = useFormat();
  const hourly = !series[0]?.at.includes('-');
  return (
    <Block title={hourly ? 'Besucher je Stunde' : 'Besucher je Tag'} testId="website-stats-bars">
      <ColumnChart
        label={hourly ? 'Besucher je Stunde' : 'Besucher je Tag'}
        labels={series.map((p) => (hourly ? p.at : `${Number(p.at.slice(8))}.${Number(p.at.slice(5, 7))}.`))}
        titles={series.map((p) => (hourly ? `${p.at} bis ${Number(p.at) + 1} Uhr` : fmt.date(p.at)))}
        series={[{ name: 'Besucher', color: 's1', values: series.map((p) => p.visitors) }]}
        height={150}
      />
    </Block>
  );
}

const List = ({ title, rows, testId }: { title: string; rows: { name: string; n: number }[]; testId: string }) =>
  rows.length ? (
    <Block title={title} testId={testId}>
      <ul className="space-y-1">
        {rows.map((x) => (
          <li key={x.name} className="flex justify-between gap-3">
            <span className="min-w-0 truncate" title={x.name}>
              {x.name}
            </span>
            <span className="shrink-0 tabular-nums text-[var(--muted)]">{formatNumber(x.n)}</span>
          </li>
        ))}
      </ul>
    </Block>
  ) : null;

/** angelegt, live geschaltet oder entfernt: Karte „Auf dem Server“ meldet es */
function useSiteReload(reload: () => void) {
  useEffect(() => {
    window.addEventListener('cmx:site-changed', reload);
    return () => window.removeEventListener('cmx:site-changed', reload);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}

export function WebsiteStatsCard({ instanceId }: { instanceId: string }) {
  const { api } = useApp();
  const [period, setPeriod] = useState<WebsiteStatsPeriod>('30d');
  const data = useLoad(() => api.websites.stats(instanceId, period), [api, instanceId, period]);
  useSiteReload(data.reload);
  const s = data.value;
  if (!s?.available) return null;
  const failed = data.status === 'error' ? data.error : null; // dann nicht die Zahlen des vorigen Zeitraums stehen lassen
  const { url } = s;
  const n = failed ? null : s.numbers;
  const error = failed ?? s.error;
  const origin: ChartPart[] = n
    ? [
        ...n.sources.map((x, i) => ({ name: x.name, value: x.visitors, color: COLORS[i]! })),
        ...(n.otherSources ? [{ name: 'Übrige', value: n.otherSources, color: 's6' as const }] : []),
        ...(n.direct ? [{ name: 'Direkt', value: n.direct, color: 's5' as const }] : []),
      ]
    : [];
  return (
    <SectionCard title="Besucher" icon={BarChart3} actions={url ? <IconButton icon={ExternalLink} size="sm" label="In Umami öffnen" onPress={() => window.open(url, '_blank', 'noopener,noreferrer')} data-testid="website-stats-umami" /> : null}>
      <div className="space-y-4 text-sm" data-testid="website-stats">
        {s.installed && s.live ? <PeriodField value={period} onChange={setPeriod} /> : null}
        {!s.installed ? <p className="text-xs text-[var(--muted)]">Das Zählen wird eingerichtet.</p> : !s.live ? <p className="text-xs text-[var(--muted)]">Gezählt wird, sobald die Website live ist.</p> : null}
        {error ? <p className="text-xs text-[var(--danger)]">{error}</p> : null}
        {s.live && n ? (
          <>
            <Totals visitors={n.visitors} pageviews={n.pageviews} />
            {n.visitors ? <VisitorBars series={n.series} /> : null}
            {origin.length ? (
              <Block title="Herkunft" testId="website-stats-sources">
                <DonutChart label="Herkunft der Besucher" center={formatNumber(n.visitors)} sub="Besucher" parts={origin} />
              </Block>
            ) : null}
            <List title="Beliebteste Seiten" rows={n.pages.map((x) => ({ name: x.name, n: x.visitors }))} testId="website-stats-pages" />
            <List title="Angeklickte Links" rows={n.links.map((x) => ({ name: x.name, n: x.count }))} testId="website-stats-links" />
            <List title="Events" rows={n.events.map((x) => ({ name: x.name, n: x.count }))} testId="website-stats-events" />
          </>
        ) : null}
      </div>
    </SectionCard>
  );
}

/** Server und Kontakt: Besucher aller Websites zusammen */
export function VisitorsCard({ scope }: { scope: VisitorsScope }) {
  const { api } = useApp();
  const [period, setPeriod] = useState<WebsiteStatsPeriod>('30d');
  const data = useLoad(() => api.websites.visitors(scope, period), [api, JSON.stringify(scope), period]);
  const v = data.value;
  if (!v?.available) return null;
  const error = data.status === 'error' ? data.error : v.error;
  const top = v.sites.slice(0, 4);
  const rest = v.sites.slice(4).reduce((n, x) => n + x.visitors, 0);
  const parts: ChartPart[] = [
    ...top.map((x, i) => ({ name: x.name, value: x.visitors, color: COLORS[i]!, onOpen: () => navigate(href(`instances/${x.instanceId}`, 'server')) })),
    ...(v.sites.length > 4 ? [{ name: `${v.sites.length - 4} weitere`, value: rest, color: 's6' as const }] : []),
  ];
  return (
    <SectionCard title="Besucher" icon={BarChart3}>
      <div className="space-y-4 text-sm" data-testid="visitors-overview">
        <PeriodField value={period} onChange={setPeriod} />
        {error ? (
          <p className="text-xs text-[var(--danger)]">{error}</p>
        ) : (
          <>
            <Totals visitors={v.visitors} pageviews={v.pageviews} />
            {v.visitors ? <VisitorBars series={v.series} /> : null}
            <Block title="Besucher je Website" testId="visitors-sites">
              <DonutChart label="Besucher je Website" center={formatNumber(v.visitors)} sub="Besucher" parts={parts} />
            </Block>
          </>
        )}
      </div>
    </SectionCard>
  );
}
