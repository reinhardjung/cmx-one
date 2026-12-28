/**
 * Kachel „Besucher“ (Regel 153, Reiny 28.12.2026): CMX One zählt jede Website, die es hostet, von selbst (Astro und
 * WordPress, ohne Plugin). Zeitraum wählbar, immer inklusive heute; dazu Besucher, Seitenaufrufe, beliebteste Seiten,
 * Herkunft und der Link zur Website in Umami. Kein Schalter, kein Text zum Datenschutz. Sonst keine Kachel.
 */
import { WEBSITE_STATS_PERIODS, type WebsiteStatsPeriod } from '@cmx/contracts';
import { BarChart3, ExternalLink, IconButton, SectionCard, SelectField, formatNumber } from '@cmx/core';
import { useEffect, useState } from 'react';
import { useApp } from '../../app/context';
import { useLoad } from '../../app/hooks';

function TopList({ title, rows, empty, testId }: { title: string; rows: { name: string; visitors: number }[]; empty: string; testId: string }) {
  return (
    <div data-testid={testId}>
      <p className="mb-1 font-medium">{title}</p>
      {rows.length ? (
        <ul className="space-y-1">
          {rows.map((r) => (
            <li key={r.name} className="flex items-baseline justify-between gap-3">
              <span className="min-w-0 truncate" title={r.name}>
                {r.name}
              </span>
              <span className="shrink-0 tabular-nums text-[var(--muted)]">{formatNumber(r.visitors)}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-[var(--muted)]">{empty}</p>
      )}
    </div>
  );
}

export function WebsiteStatsCard({ instanceId }: { instanceId: string }) {
  const { api } = useApp();
  const [period, setPeriod] = useState<WebsiteStatsPeriod>('30d');
  const data = useLoad(() => api.websites.stats(instanceId, period), [api, instanceId, period]);
  // auf dem Server angelegt, live geschaltet oder entfernt: Karte „Auf dem Server“ meldet es
  const { reload } = data;
  useEffect(() => {
    const changed = () => reload();
    window.addEventListener('cmx:site-changed', changed);
    return () => window.removeEventListener('cmx:site-changed', changed);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const s = data.value;
  if (!s?.available) return null;
  const failed = data.status === 'error' ? data.error : null; // dann nicht die Zahlen des vorigen Zeitraums stehen lassen
  const { url } = s;
  const n = failed ? null : s.numbers;
  const error = failed ?? s.error;
  return (
    <SectionCard title="Besucher" icon={BarChart3} actions={url ? <IconButton icon={ExternalLink} size="sm" label="In Umami öffnen" onPress={() => window.open(url, '_blank', 'noopener,noreferrer')} data-testid="website-stats-umami" /> : null}>
      <div className="space-y-4 text-sm" data-testid="website-stats">
        {s.installed && s.live ? <SelectField<WebsiteStatsPeriod> label="Zeitraum" value={period} onChange={(v) => v && setPeriod(v)} options={[...WEBSITE_STATS_PERIODS]} allowEmpty={false} data-testid="website-stats-period" /> : null}
        {!s.installed ? <p className="text-xs text-[var(--muted)]">Das Zählen wird eingerichtet.</p> : !s.live ? <p className="text-xs text-[var(--muted)]">Gezählt wird, sobald die Website live ist.</p> : null}
        {error ? <p className="text-xs text-[var(--danger)]">{error}</p> : null}
        {s.live && n ? (
          <>
            <dl className="grid grid-cols-2 gap-3">
              <div>
                <dt className="text-xs text-[var(--muted)]">Besucher</dt>
                <dd className="text-2xl font-semibold tabular-nums" data-testid="website-stats-visitors">
                  {formatNumber(n.visitors)}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-[var(--muted)]">Seitenaufrufe</dt>
                <dd className="text-2xl font-semibold tabular-nums" data-testid="website-stats-pageviews">
                  {formatNumber(n.pageviews)}
                </dd>
              </div>
            </dl>
            <TopList title="Beliebteste Seiten" rows={n.pages} empty="Keine Aufrufe." testId="website-stats-pages" />
            <TopList title="Herkunft" rows={n.sources} empty="Niemand kam über eine andere Website." testId="website-stats-sources" />
          </>
        ) : null}
      </div>
    </SectionCard>
  );
}
