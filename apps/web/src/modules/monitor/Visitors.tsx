/**
 * Monitor → Umami (Regel 153, Reiny 28.12.2026): eine Website oder alle zusammen wählen, dazu den Zeitraum. Eine
 * Website zeigt hier alle Einzelheiten; von ihr geht es zur Instanz und mit demselben Zeitraum nach Umami.
 */
import type { VisitorsOverview, WebsiteStats, WebsiteStatsPeriod } from '@cmx/contracts';
import { BarChart3, ErrorState, ExternalLink, FileText, ForbiddenState, formatNumber, Globe, IconButton, List, LoadingState, PieChart, SelectField, Users } from '@cmx/core';
import { useState } from 'react';
import { useApp } from '../../app/context';
import { DashboardScope, DashGrid } from '../../app/dashboard-config';
import { href, navigate, useRoute } from '../../app/router';
import { EmptyBox, Metric, Panel } from '../dashboard/DashboardParts';
import { barsTitle, CountList, countLists, OriginDonut, PeriodField, SitesDonut, VisitorChart } from '../server/WebsiteStats';
import { Header, usePolled } from './Monitor';

const pick = (id: string | null) => navigate(href('monitoring/umami', 'monitoring', id ? { site: id } : {}));

/** alles zu einer Website */
function SiteDetail({ id, name, period }: { id: string; name: string; period: WebsiteStatsPeriod }) {
  const { api } = useApp();
  const d = usePolled<{ at: string; value: WebsiteStats }>(() => api.websites.stats(id, period).then((value) => ({ at: `${id} ${period}`, value })), [api, id, period]);
  const s = d.value?.at === `${id} ${period}` ? d.value.value : null;
  const error = s?.error ?? d.error?.text;
  if (error) return <ErrorState message={error} onRetry={d.reload} />;
  if (!s) return <LoadingState rows={6} />;
  if (!s.live || !s.numbers) return <EmptyBox>{s.live ? 'Das Zählen wird eingerichtet.' : 'Gezählt wird, sobald die Website live ist.'}</EmptyBox>;
  const n = s.numbers;
  return (
    <div data-testid="visitors-site">
      <div className="mb-4 flex flex-wrap gap-x-5 gap-y-1 text-sm">
        <a href={href(`instances/${id}`, 'server')} className="text-[var(--accent)] hover:underline">
          {name} öffnen
        </a>
        {s.url ? (
          <a href={s.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-[var(--accent)] hover:underline" data-testid="visitors-site-umami">
            In Umami öffnen <ExternalLink size={13} aria-hidden />
          </a>
        ) : null}
      </div>
      <div className="grid gap-4 grid-cols-[repeat(auto-fit,minmax(170px,1fr))] mb-5">
        <Metric id="visitors" label="Besucher" icon={Users} color="blue" value={formatNumber(n.visitors)} testId="visitors-total" />
        <Metric id="pageviews" label="Seitenaufrufe" icon={FileText} color="blue" value={formatNumber(n.pageviews)} testId="visitors-pageviews" />
      </div>
      <DashGrid gap={20} className="mb-5">
        <Panel id="bars" icon={BarChart3} color="blue" title={barsTitle(n.series)} testId="visitors-bars">
          <VisitorChart series={n.series} height={220} />
        </Panel>
        <Panel id="origin" icon={PieChart} color="blue" title="Herkunft" testId="visitors-origin">
          {n.visitors ? <OriginDonut value={n} /> : <EmptyBox>Keine Besucher.</EmptyBox>}
        </Panel>
        {countLists(n).map((l) => (
          <Panel key={l.key} id={l.key} icon={List} color="blue" title={l.title} testId={`visitors-${l.key}`}>
            <div className="text-sm">{l.rows.length ? <CountList rows={l.rows} /> : <p className="text-[var(--muted)]">{l.empty}</p>}</div>
          </Panel>
        ))}
      </DashGrid>
    </div>
  );
}

export function VisitorsPage() {
  const { api } = useApp();
  const [period, setPeriod] = useState<WebsiteStatsPeriod>('30d');
  const d = usePolled(() => api.monitor.detail('umami'), [api]);
  // der Zeitraum steht beim Ergebnis: beim Wechsel erscheinen nie die Zahlen des vorigen unter dem neuen Namen
  const list = usePolled(() => api.websites.visitors({ all: true }, period).then((value) => ({ period, value })), [api, period]);
  const v: VisitorsOverview | null = list.value?.period === period ? list.value.value : null;
  // die Auswahl steht in der Adresse, damit „Zurück“ wieder zu allen Websites führt
  const id = useRoute().params.get('site');
  const sites = [...(list.value?.value.sites ?? [])].sort((a, b) => a.name.localeCompare(b.name, 'de'));
  const site = sites.find((x) => x.instanceId === id);
  const tile = d.value?.tile;
  const error = v?.error ?? list.error?.text;
  return (
    <div data-testid="page-monitoring-detail">
      <Header
        title="Umami"
        onTitle={() => navigate(href('monitoring', 'monitoring'))}
        subtitle="Besucher aller Websites, die CMX One hostet"
        actions={
          tile?.externalUrl ? (
            <a className="inline-flex items-center gap-1 text-xs text-[var(--muted)] hover:text-[var(--accent)]" href={tile.externalUrl} target="_blank" rel="noopener noreferrer">
              Umami öffnen <ExternalLink size={12} aria-hidden />
            </a>
          ) : null
        }
      />
      <DashboardScope id="monitoring:umami" label="Umami">
        {list.error?.forbidden ? (
          <ForbiddenState what="den Monitor" />
        ) : v && !v.available ? (
          <EmptyBox>{tile?.health === 'off' ? tile.note : 'Noch wird keine Website gezählt.'}</EmptyBox>
        ) : (
          <>
            <div className="mb-5 grid gap-4 sm:grid-cols-2 max-w-[640px]">
              <SelectField label="Website" value={site?.instanceId ?? 'all'} onChange={(x) => pick(x === 'all' ? null : x)} options={[{ value: 'all', label: 'Alle Websites' }, ...sites.map((x) => ({ value: x.instanceId, label: x.name }))]} allowEmpty={false} data-testid="visitors-pick" />
              <PeriodField value={period} onChange={setPeriod} />
            </div>
            {site ? (
              <SiteDetail id={site.instanceId} name={site.name} period={period} />
            ) : error ? (
              <ErrorState message={error} onRetry={list.reload} />
            ) : !v ? (
              <LoadingState rows={6} />
            ) : (
              <>
                <div className="grid gap-4 grid-cols-[repeat(auto-fit,minmax(170px,1fr))] mb-5" data-testid="monitor-facts">
                  <Metric id="visitors" label="Besucher" icon={Users} color="blue" value={formatNumber(v.visitors)} testId="visitors-total" />
                  <Metric id="pageviews" label="Seitenaufrufe" icon={FileText} color="blue" value={formatNumber(v.pageviews)} testId="visitors-pageviews" />
                  <Metric id="sites" label="Websites" icon={Globe} color="blue" value={formatNumber(v.sites.length)} testId="visitors-count" />
                </div>
                <DashGrid gap={20} className="mb-5">
                  <Panel id="bars" icon={BarChart3} color="blue" title={barsTitle(v.series)} testId="visitors-bars">
                    <VisitorChart series={v.series} height={220} />
                  </Panel>
                  <Panel id="share" icon={PieChart} color="blue" title="Besucher je Website" testId="visitors-share">
                    <SitesDonut value={v} onOpen={pick} />
                  </Panel>
                </DashGrid>
                <Panel id="list" icon={Globe} color="blue" title="Websites" testId="visitors-list">
                  <div className="overflow-x-auto -mx-5">
                    <table className="w-full text-xs">
                      <caption className="sr-only">Websites</caption>
                      <thead>
                        <tr className="text-left text-xs text-[var(--muted)] border-y border-[var(--border)]">
                          <th className="py-2.5 pl-5 pr-3 font-medium">Website</th>
                          <th className="py-2.5 px-3 font-medium">Domain</th>
                          <th className="py-2.5 px-3 font-medium text-right">Besucher</th>
                          <th className="py-2.5 px-3 font-medium text-right">Seitenaufrufe</th>
                          <th className="w-12 pr-5" aria-label="Umami" />
                        </tr>
                      </thead>
                      <tbody>
                        {v.sites.map((x) => (
                          <tr key={x.instanceId} className="border-b border-[var(--border)] last:border-0">
                            <td className="py-3 pl-5 pr-3">
                              <a href={href('monitoring/umami', 'monitoring', { site: x.instanceId })} className="hover:text-[var(--accent)] hover:underline">
                                {x.name}
                              </a>
                            </td>
                            <td className="py-3 px-3">{x.domain}</td>
                            <td className="py-3 px-3 text-right tabular-nums">{formatNumber(x.visitors)}</td>
                            <td className="py-3 px-3 text-right tabular-nums">{formatNumber(x.pageviews)}</td>
                            <td className="pr-5 py-1.5 text-right">{x.url ? <IconButton icon={ExternalLink} size="sm" variant="ghost" label={`${x.name} in Umami öffnen`} onPress={() => window.open(x.url!, '_blank', 'noopener,noreferrer')} /> : null}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </Panel>
              </>
            )}
          </>
        )}
      </DashboardScope>
    </div>
  );
}
