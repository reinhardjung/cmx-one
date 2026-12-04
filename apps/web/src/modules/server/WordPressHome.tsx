import { phpSupport, PHP_SUPPORT_TEXT, sslDaysLeft, wpIssues, wpState, wpUpdateCount, type WpComponent, type WpJobInput, type WpSite } from '@cmx/contracts';
import {
  AlertTriangle,
  ArrowUpRight,
  Button,
  Dialog,
  EmptyState,
  ErrorState,
  ExternalLink,
  formatBytes,
  Globe,
  LoadingState,
  notify,
  PageHeader,
  RefreshCw,
  SimulatedBadge,
  StatTile,
  StatusChip,
  Tabs,
  TextField,
  todayIso,
  useFormat,
  type Tone,
} from '@cmx/core';
import { useMemo, useState } from 'react';
import { useApp } from '../../app/context';
import { errorMessage, useLoad } from '../../app/hooks';
import { BackupsList, InstallComponent, JobsList, useWpAdmin, useWpApproval } from './WordPressJobs';
import { WpSecurityTab } from './HostSecurity';
import { href, navigate, useRoute } from '../../app/router';

type Filter = 'all' | 'attention' | 'updates' | 'errors' | 'nodata';
const STATE_TONE: Record<ReturnType<typeof wpState>, Tone> = { ok: 'success', warning: 'warning', danger: 'danger', unknown: 'neutral' };
const STATE_TEXT: Record<ReturnType<typeof wpState>, string> = { ok: 'In Ordnung', warning: 'Handlungsbedarf', danger: 'Kritisch', unknown: 'Keine Messwerte' };
const ORDER: Record<ReturnType<typeof wpState>, number> = { danger: 0, warning: 1, ok: 2, unknown: 3 };
const PHP_TONE = { supported: 'success', ending: 'warning', eol: 'danger', unknown: 'neutral' } as const;

/** Shop → Home: alle WordPress-Websites mit den wichtigsten Kennzahlen (WordPress, PHP, Plugins, Themes, Fehler …). */
export function WordPressHome() {
  const { api } = useApp();
  const route = useRoute();
  const mod = route.params.get('module') ?? 'shop';
  const today = todayIso();
  const [filter, setFilter] = useState<Filter>('all');
  const [q, setQ] = useState('');
  const [detail, setDetail] = useState<WpSite | null>(null);
  const { value: sites, status, error, reload } = useLoad(() => api.wordpress.sites(), [api]);

  const all = useMemo(() => [...(sites ?? [])].sort((a, b) => ORDER[wpState(a, today)] - ORDER[wpState(b, today)] || a.name.localeCompare(b.name, 'de-CH')), [sites, today]);
  const measured = all.filter((s) => s.site);
  const counts = {
    attention: all.filter((s) => ['warning', 'danger'].includes(wpState(s, today))).length,
    updates: measured.reduce((n, s) => n + wpUpdateCount(s.site!), 0),
    errors: measured.reduce((n, s) => n + s.site!.phpErrors24h, 0),
    fatal: measured.reduce((n, s) => n + s.site!.phpFatal24h, 0),
    oldPhp: measured.filter((s) => phpSupport(s.site!.phpVersion, today) !== 'supported').length,
    nodata: all.length - measured.length,
  };
  const shown = all
    .filter((s) =>
      filter === 'attention'
        ? ['warning', 'danger'].includes(wpState(s, today))
        : filter === 'updates'
          ? !!s.site && wpUpdateCount(s.site) > 0
          : filter === 'errors'
            ? !!s.site && s.site.phpErrors24h > 0
            : filter === 'nodata'
              ? !s.site
              : true,
    )
    .filter((s) => !q.trim() || `${s.name} ${s.domain} ${s.serverName}`.toLowerCase().includes(q.trim().toLowerCase()));

  return (
    <div data-testid="wp-home">
      <PageHeader
        title="Home"
        icon={Globe}
        subtitle="Alle WordPress-Websites auf einen Blick: Versionen, Plugins, Themes, PHP-Fehler und Handlungsbedarf."
        badge={api.kind === 'mock' ? <SimulatedBadge>Simulierte Messwerte</SimulatedBadge> : undefined}
        actions={
          <Button icon={RefreshCw} onPress={reload} data-testid="wp-reload">
            Aktualisieren
          </Button>
        }
      />
      {status === 'loading' ? (
        <LoadingState rows={6} />
      ) : status === 'error' ? (
        <ErrorState message={error} onRetry={reload} />
      ) : !all.length ? (
        <div className="cmx-card">
          <EmptyState
            icon={Globe}
            title="Noch keine WordPress-Instanzen"
            description="Instanzen mit der Anwendung „WordPress“ erscheinen hier automatisch."
            action={<Button onPress={() => navigate(href('instances/new', 'server'))}>Instanz erfassen</Button>}
          />
        </div>
      ) : (
        <>
          <div className="grid gap-4 grid-cols-2 xl:grid-cols-4" data-testid="wp-kpis">
            <StatTile icon={Globe} value={all.length} label="Websites" hint={counts.attention ? `${counts.attention} mit Handlungsbedarf` : 'Kein Handlungsbedarf'} testId="wp-kpi-sites" />
            <StatTile icon={RefreshCw} value={counts.updates} label="Updates verfügbar" hint="WordPress, Plugins und Themes" testId="wp-kpi-updates" />
            <StatTile icon={AlertTriangle} value={counts.errors} label="PHP-Fehler (24 h)" hint={counts.fatal ? `${counts.fatal} davon schwer` : 'Keine schweren Fehler'} testId="wp-kpi-errors" />
            <StatTile icon={Globe} value={counts.oldPhp} label="PHP veraltet" hint="Sicherheitsupdates enden bald oder sind beendet" testId="wp-kpi-php" />
          </div>
          <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
            <Tabs
              label="Websites filtern"
              variant="pills"
              selected={filter}
              onChange={setFilter}
              tabs={[
                { key: 'all', label: 'Alle', count: all.length },
                { key: 'attention', label: 'Handlungsbedarf', count: counts.attention },
                { key: 'updates', label: 'Updates', count: measured.filter((s) => wpUpdateCount(s.site!) > 0).length },
                { key: 'errors', label: 'PHP-Fehler', count: measured.filter((s) => s.site!.phpErrors24h > 0).length },
                ...(counts.nodata ? [{ key: 'nodata' as const, label: 'Ohne Messwerte', count: counts.nodata }] : []),
              ]}
            />
            <div className="w-full sm:w-72">
              <TextField aria-label="Websites durchsuchen" placeholder="Name, Domain oder Server …" value={q} onChange={setQ} data-testid="wp-search" />
            </div>
          </div>
          {shown.length ? (
            <div className="mt-4 grid gap-4 md:grid-cols-2 2xl:grid-cols-3" data-testid="wp-sites">
              {shown.map((s) => (
                <SiteCard key={s.instanceId} s={s} today={today} onDetail={() => setDetail(s)} onOpen={() => navigate(href(`instances/${s.instanceId}`, mod))} />
              ))}
            </div>
          ) : (
            <div className="cmx-card mt-4">
              <EmptyState title="Keine passenden Websites" description="Filter oder Suche anpassen." />
            </div>
          )}
        </>
      )}
      <SiteDetail site={detail} today={today} onClose={() => setDetail(null)} onChanged={reload} />
    </div>
  );
}

function Metric({ label, children, testId }: { label: string; children: React.ReactNode; testId?: string }) {
  return (
    <div className="min-w-0" data-testid={testId}>
      <div className="text-xs text-[var(--muted)]">{label}</div>
      <div className="mt-0.5 text-sm font-medium flex flex-wrap items-center gap-1.5">{children}</div>
    </div>
  );
}

function SiteCard({ s, today, onDetail, onOpen }: { s: WpSite; today: string; onDetail: () => void; onOpen: () => void }) {
  const fmt = useFormat();
  const state = wpState(s, today);
  const w = s.site;
  const issues = w ? wpIssues(w, today) : [];
  const php = w ? phpSupport(w.phpVersion, today) : 'unknown';
  const ssl = w ? sslDaysLeft(w, today) : null;
  const pluginUpdates = w ? w.plugins.filter((p) => p.updateVersion).length : 0;
  const themeUpdates = w ? w.themes.filter((t) => t.updateVersion).length : 0;
  const activeTheme = w?.themes.find((t) => t.active);
  return (
    <section className="cmx-card p-5 min-w-0 flex flex-col" data-testid="wp-site" data-state={state} aria-label={s.name}>
      <header className="flex items-start gap-3">
        <span className="size-9 rounded-lg grid place-items-center bg-[var(--cmx-icon-tile)] text-[var(--accent)] shrink-0" aria-hidden>
          <Globe size={18} />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="font-semibold truncate">{s.name}</h2>
          {s.domain ? (
            <a href={`https://${s.domain}`} target="_blank" rel="noopener noreferrer" className="text-sm text-[var(--accent)] hover:underline inline-flex items-center gap-1 max-w-full">
              <span className="truncate">{s.domain}</span> <ExternalLink size={12} aria-hidden />
            </a>
          ) : (
            <span className="text-sm text-[var(--muted)]">Keine Domain hinterlegt</span>
          )}
        </div>
        <StatusChip tone={STATE_TONE[state]} dot>
          {STATE_TEXT[state]}
        </StatusChip>
      </header>
      {w ? (
        <>
          <div className="mt-4 grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-3">
            <Metric label="WordPress" testId="wp-version">
              {w.wpVersion}
              {w.wpUpdate ? <StatusChip tone="warning">→ {w.wpUpdate}</StatusChip> : null}
            </Metric>
            <Metric label="PHP" testId="wp-php">
              {w.phpVersion}
              {php !== 'supported' ? <StatusChip tone={PHP_TONE[php]}>{php === 'eol' ? 'veraltet' : php === 'ending' ? 'endet bald' : '?'}</StatusChip> : null}
            </Metric>
            <Metric label="Datenbank">{w.dbVersion || '–'}</Metric>
            <Metric label="Plugins" testId="wp-plugins">
              {w.plugins.length}
              <span className="text-xs text-[var(--muted)] font-normal">{w.plugins.filter((p) => p.active).length} aktiv</span>
              {pluginUpdates ? <StatusChip tone="warning">{pluginUpdates} Updates</StatusChip> : null}
            </Metric>
            <Metric label="Themes" testId="wp-themes">
              {w.themes.length}
              {activeTheme ? <span className="text-xs text-[var(--muted)] font-normal truncate">{activeTheme.name}</span> : null}
              {themeUpdates ? <StatusChip tone="warning">{themeUpdates} Updates</StatusChip> : null}
            </Metric>
            <Metric label="PHP-Fehler 24 h" testId="wp-errors">
              <span className={w.phpFatal24h ? 'text-[var(--danger)]' : w.phpErrors24h ? 'text-[var(--warning)]' : ''}>{w.phpErrors24h}</span>
              {w.phpFatal24h ? <StatusChip tone="danger">{w.phpFatal24h} schwer</StatusChip> : null}
            </Metric>
            <Metric label="Antwort">
              {w.httpStatus === null ? '–' : <span className={w.httpStatus >= 500 || w.httpStatus === 0 ? 'text-[var(--danger)]' : ''}>{w.httpStatus || 'keine'}</span>}
              {w.responseMs !== null ? <span className="text-xs text-[var(--muted)] font-normal">{w.responseMs} ms</span> : null}
            </Metric>
            <Metric label="TLS-Zertifikat">
              {ssl === null ? '–' : <span className={ssl < 0 ? 'text-[var(--danger)]' : ssl <= 14 ? 'text-[var(--warning)]' : ''}>{ssl < 0 ? 'abgelaufen' : `${ssl} Tage`}</span>}
            </Metric>
            <Metric label="Letzte Sicherung">{w.lastBackupAt ? fmt.date(w.lastBackupAt.slice(0, 10)) : <span className="text-[var(--warning)]">keine</span>}</Metric>
          </div>
          {issues.length ? (
            <ul className="mt-4 space-y-1 text-sm" data-testid="wp-issues">
              {issues.slice(0, 3).map((i) => (
                <li key={i.text} className="flex items-start gap-2">
                  <AlertTriangle size={14} className={`mt-0.5 shrink-0 ${i.tone === 'danger' ? 'text-[var(--danger)]' : 'text-[var(--warning)]'}`} aria-hidden />
                  <span>{i.text}</span>
                </li>
              ))}
              {issues.length > 3 ? <li className="text-xs text-[var(--muted)] pl-6">+ {issues.length - 3} weitere</li> : null}
            </ul>
          ) : (
            <p className="mt-4 text-sm text-[var(--success)]">Alles aktuell – kein Handlungsbedarf.</p>
          )}
        </>
      ) : (
        <p className="mt-4 text-sm text-[var(--muted)]" data-testid="wp-nodata">
          Noch keine Messwerte. Versionen, Plugins, Themes und PHP-Fehler liest CMX per WP-CLI über den CMX-Zugang des Servers (Server → CMX-Zugang prüfen, Installationspfad an der Instanz).
        </p>
      )}
      {s.error ? (
        <p className="mt-2 text-xs text-[var(--danger)]" role="alert">
          Letzte Abfrage fehlgeschlagen: {s.error}
        </p>
      ) : null}
      <footer className="mt-auto pt-4 flex flex-wrap items-center gap-2 text-xs text-[var(--muted)]">
        <span className="truncate">
          {s.serverName ? `Server ${s.serverName}` : 'Ohne Server'}
          {w ? ` · geprüft ${fmt.dateTime(w.checkedAt)}` : ''}
          {w?.diskBytes ? ` · ${formatBytes(w.diskBytes)}` : ''}
        </span>
        <span className="ml-auto flex gap-1">
          <Button size="sm" variant="ghost" onPress={onDetail} data-testid="wp-detail-open">
            {w ? 'Details' : 'Verwalten'}
          </Button>
          <Button size="sm" variant="ghost" icon={ArrowUpRight} onPress={onOpen} data-testid="wp-instance-open">
            Instanz
          </Button>
        </span>
      </footer>
    </section>
  );
}

function ComponentTable({ items, kind, onAction }: { items: WpComponent[]; kind: string; onAction?: (input: WpJobInput) => void }) {
  const k = kind === 'Plugins' ? 'plugin' : 'theme';
  if (!items.length) return <p className="text-sm text-[var(--muted)]">Keine {kind}.</p>;
  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="text-left text-xs text-[var(--muted)]">
          <th className="py-1 font-medium">Name</th>
          <th className="py-1 font-medium">Version</th>
          <th className="py-1 font-medium">Status</th>
          <th className="py-1 font-medium">Update</th>
          {onAction ? <th aria-label="Aktionen" /> : null}
        </tr>
      </thead>
      <tbody className="divide-y divide-[var(--separator)]">
        {[...items]
          .sort((a, b) => Number(!!b.updateVersion) - Number(!!a.updateVersion) || Number(b.active) - Number(a.active) || a.name.localeCompare(b.name, 'de-CH'))
          .map((p) => (
            <tr key={p.slug} data-testid="wp-component">
              <td className="py-1.5 pr-2">
                <div className="font-medium">{p.name}</div>
                <div className="text-xs text-[var(--muted)]">{p.slug}</div>
              </td>
              <td className="py-1.5 pr-2 tabular-nums">{p.version}</td>
              <td className="py-1.5 pr-2">{p.active ? <StatusChip tone="success">aktiv</StatusChip> : <StatusChip>inaktiv</StatusChip>}</td>
              <td className="py-1.5">{p.updateVersion ? <StatusChip tone="warning">{p.updateVersion}</StatusChip> : <span className="text-[var(--muted)]">–</span>}</td>
              {onAction ? (
                <td className="py-1.5 text-right whitespace-nowrap">
                  {p.updateVersion ? (
                    <Button size="sm" variant="ghost" onPress={() => onAction({ action: k === 'plugin' ? 'plugin.update' : 'theme.update', slug: p.slug })} aria-label={`${p.name} aktualisieren`}>
                      Aktualisieren
                    </Button>
                  ) : null}
                  {k === 'plugin' ? (
                    <Button size="sm" variant="ghost" onPress={() => onAction({ action: p.active ? 'plugin.deactivate' : 'plugin.activate', slug: p.slug })} aria-label={`${p.name} ${p.active ? 'deaktivieren' : 'aktivieren'}`}>
                      {p.active ? 'Deaktivieren' : 'Aktivieren'}
                    </Button>
                  ) : !p.active ? (
                    <Button size="sm" variant="ghost" onPress={() => onAction({ action: 'theme.activate', slug: p.slug })} aria-label={`${p.name} aktivieren`}>
                      Aktivieren
                    </Button>
                  ) : null}
                </td>
              ) : null}
            </tr>
          ))}
      </tbody>
    </table>
  );
}

function SiteDetail({ site, today, onClose, onChanged }: { site: WpSite | null; today: string; onClose: () => void; onChanged: () => void }) {
  const { api } = useApp();
  const fmt = useFormat();
  const admin = useWpAdmin();
  const [tab, setTab] = useState<'overview' | 'plugins' | 'themes' | 'errors' | 'jobs' | 'backups' | 'security'>('overview');
  const [runs, setRuns] = useState(0);
  const approval = useWpApproval(site?.instanceId ?? '', () => (setRuns((n) => n + 1), setTab('jobs'), onChanged()));
  const w = site?.site;
  const act = admin ? (i: WpJobInput) => void approval.ask(i) : undefined;
  const refresh = () =>
    void api.wordpress.refresh(site!.instanceId).then(
      () => (notify.success('Messwerte werden abgerufen'), setRuns((n) => n + 1), setTab('jobs')),
      (e) => notify.error('Abruf nicht möglich', errorMessage(e)),
    );
  const updates = w ? [...(w.wpUpdate ? ['core'] : []), ...w.plugins.filter((p) => p.updateVersion).map((p) => `plugin:${p.slug}`), ...w.themes.filter((t) => t.updateVersion).map((t) => `theme:${t.slug}`)].slice(0, 20) : [];
  return (
    <Dialog open={!!site} onClose={() => (setTab('overview'), onClose())} title={site?.name ?? ''} description={site?.domain} size="lg" testId="wp-detail">
      {site ? (
        <>
          {admin ? (
            <div className="mb-3 flex flex-wrap gap-2" data-testid="wp-actions">
              <Button size="sm" icon={RefreshCw} onPress={refresh} data-testid="wp-refresh">
                Messwerte abrufen
              </Button>
              {w?.wpUpdate ? (
                <Button size="sm" variant="ghost" onPress={() => act?.({ action: 'core.update' })} data-testid="wp-core-update">
                  WordPress {w.wpUpdate} einspielen
                </Button>
              ) : null}
              {updates.length > 1 ? (
                <Button size="sm" variant="ghost" onPress={() => act?.({ action: 'updates', slugs: updates })} data-testid="wp-all-updates">
                  Alle {updates.length} Updates
                </Button>
              ) : null}
              <Button size="sm" variant="ghost" onPress={() => act?.({ action: 'backup' })} data-testid="wp-backup-create">
                Sicherung erstellen
              </Button>
              <Button size="sm" variant="ghost" onPress={() => act?.({ action: 'checksums' })}>
                Prüfsummen prüfen
              </Button>
              <InstallComponent onInstall={(kind, slug) => act?.({ action: kind === 'plugin' ? 'plugin.install' : 'theme.install', slug })} />
            </div>
          ) : null}
          {approval.dialog}
          <Tabs
            label="Bereiche"
            selected={tab}
            onChange={setTab}
            tabs={[
              { key: 'overview', label: 'Übersicht' },
              ...(w
                ? [
                    { key: 'plugins' as const, label: 'Plugins', count: w.plugins.length },
                    { key: 'themes' as const, label: 'Themes', count: w.themes.length },
                    { key: 'errors' as const, label: 'PHP-Fehler', count: w.phpErrors24h },
                  ]
                : []),
              { key: 'jobs', label: 'Aufträge' },
              { key: 'backups', label: 'Sicherungen' },
              { key: 'security', label: 'Sicherheit' },
            ]}
          />
          <div className="mt-4">
            {tab === 'security' ? (
              <WpSecurityTab instanceId={site.instanceId} />
            ) : tab === 'jobs' ? (
              <JobsList instanceId={site.instanceId} reloadKey={runs} />
            ) : tab === 'backups' ? (
              <BackupsList instanceId={site.instanceId} reloadKey={runs} onRestore={(stamp, scope) => act?.({ action: 'restore', stamp, scope })} />
            ) : !w ? (
              <p className="text-sm text-[var(--muted)]">{site.error ? `Letzte Abfrage fehlgeschlagen: ${site.error}` : 'Noch keine Messwerte.'}</p>
            ) : tab === 'overview' ? (
              <div className="space-y-4">
                <dl className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-3 text-sm">
                  {[
                    ['WordPress', `${w.wpVersion}${w.wpUpdate ? ` (Update ${w.wpUpdate})` : ''}`],
                    ['PHP', `${w.phpVersion} – ${PHP_SUPPORT_TEXT[phpSupport(w.phpVersion, today)]}`],
                    ['Datenbank', w.dbVersion || '–'],
                    ['Automatische Updates', w.autoUpdates ? 'aktiv' : 'aus'],
                    ['Administratoren', String(w.adminUsers)],
                    ['Fehleranzeige öffentlich', w.debugDisplay ? 'ja (WP_DEBUG_DISPLAY)' : 'nein'],
                    ['TLS-Zertifikat bis', w.sslValidUntil ? fmt.date(w.sslValidUntil) : '–'],
                    ['Letzte Sicherung', w.lastBackupAt ? fmt.dateTime(w.lastBackupAt) : 'keine'],
                    ['Speicher', w.diskBytes ? formatBytes(w.diskBytes) : '–'],
                  ].map(([k, v]) => (
                    <div key={k}>
                      <dt className="text-xs text-[var(--muted)]">{k}</dt>
                      <dd className="font-medium">{v}</dd>
                    </div>
                  ))}
                </dl>
                <div>
                  <h3 className="text-sm font-semibold mb-1">Handlungsbedarf</h3>
                  {wpIssues(w, today).length ? (
                    <ul className="space-y-1 text-sm">
                      {wpIssues(w, today).map((i) => (
                        <li key={i.text} className="flex items-start gap-2">
                          <AlertTriangle size={14} className={`mt-0.5 shrink-0 ${i.tone === 'danger' ? 'text-[var(--danger)]' : 'text-[var(--warning)]'}`} aria-hidden />
                          {i.text}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-sm text-[var(--success)]">Kein Handlungsbedarf.</p>
                  )}
                </div>
              </div>
            ) : tab === 'plugins' ? (
              <ComponentTable items={w.plugins} kind="Plugins" onAction={act} />
            ) : tab === 'themes' ? (
              <ComponentTable items={w.themes} kind="Themes" onAction={act} />
            ) : w.recentErrors.length ? (
              <ul className="divide-y divide-[var(--separator)] text-sm" data-testid="wp-error-list">
                {w.recentErrors.map((e, i) => (
                  <li key={i} className="py-2">
                    <div className="flex items-center gap-2">
                      <StatusChip tone={e.level === 'fatal' || e.level === 'error' ? 'danger' : 'warning'}>{e.level}</StatusChip>
                      <span className="text-xs text-[var(--muted)]">{fmt.dateTime(e.at)}</span>
                    </div>
                    <div className="mt-1 font-mono text-xs break-words">{e.message}</div>
                    <div className="text-xs text-[var(--muted)]">{e.source}</div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-[var(--muted)]">Keine PHP-Fehler in den letzten 24 Stunden.</p>
            )}
          </div>
        </>
      ) : null}
    </Dialog>
  );
}
