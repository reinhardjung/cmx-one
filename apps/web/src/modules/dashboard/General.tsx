import { PROJECT_STATUS_TEXT, type HealthStatus, type Server } from '@cmx/contracts';
import {
  Activity,
  ArrowUpRight,
  Check,
  CircleAlert,
  Clock,
  DonutChart,
  Files,
  FolderKanban,
  Layers,
  Package,
  Receipt,
  Server as ServerIcon,
  Ticket as TicketIcon,
  Users,
  useFormat,
} from '@cmx/core';
import { type ReactNode } from 'react';
import { useUserName } from '../../app/context';
import { DashGrid, DashTile } from '../../app/dashboard-config';
import { href, navigate } from '../../app/router';
import { openTile, serverNeedsAttention, tileHref } from '../../app/tile-filters';
import { TONE_CLS, Badge, NameLink, Metric, Panel, EmptyBox, Resource } from './DashboardParts';
import { type StartData } from './startData';

/* ------------------------------------------------------------------------------- Allgemein */
function StatusChart({ servers }: { servers: Server[] }) {
  const n = (st: HealthStatus) => servers.filter((s) => s.status === st).length;
  const [active, warning, error] = [n('active'), n('warning'), n('error')];
  const other = servers.length - active - warning - error;
  const to = (st: HealthStatus) => openTile('servers', `managed,status:${st}`);
  return (
    <DonutChart
      label="Serverstatus"
      center={`${active} / ${servers.length}`}
      sub="aktiv"
      parts={[
        { name: 'Aktiv', value: active, color: 'fill-ok', onOpen: to('active') },
        { name: 'Warnung', value: warning, color: 'fill-warn', onOpen: to('warning') },
        { name: 'Fehler', value: error, color: 'fill-crit', onOpen: to('error') },
        ...(other > 0 ? [{ name: 'Weitere', value: other, color: 'prev' as const, onOpen: to('unknown') }] : []),
      ]}
    >
      <li className="pt-2">
        <a href={tileHref('servers', 'managed')} className="inline-flex items-center gap-1 text-xs font-medium text-[var(--accent)]">
          Server ansehen <ArrowUpRight size={14} aria-hidden />
        </a>
      </li>
    </DonutChart>
  );
}

export function General({ d, extras }: { d: StartData; extras: ReactNode }) {
  const go = (p: string, m: string) => navigate(href(p, m));
  const fmt = useFormat();
  const userName = useUserName();
  const { servers, instances, projects } = d;
  const active = (xs: { status: HealthStatus }[]) => xs.filter((x) => x.status === 'active').length;
  const done = projects.filter((p) => p.status === 'done').length;
  const open = projects.filter((p) => p.status !== 'done');
  const progress = projects.length ? Math.round(projects.reduce((s, p) => s + p.progress, 0) / projects.length) : 0;
  const incomplete = [...servers, ...instances].some((x) => x.status === 'unknown') || servers.some((s) => s.ramUsagePercent == null || s.diskUsagePercent == null);
  const attention = [...servers.map((row) => ({ row, area: 'servers', kind: 'Server', ram: row.ramUsagePercent, disk: row.diskUsagePercent })), ...instances.map((row) => ({ row, area: 'instances', kind: 'Instanz', ram: null as number | null, disk: null as number | null }))]
    .filter((x) => x.row.status === 'error' || x.row.status === 'warning' || (x.ram ?? 0) >= 90 || (x.disk ?? 0) >= 90)
    .sort((a, b) => (a.row.status === 'error' ? 0 : 1) - (b.row.status === 'error' ? 0 : 1));
  const badServers = servers.filter(serverNeedsAttention).length;
  const badInstances = attention.length - badServers;
  const groups = [
    { label: 'In Arbeit', status: 'in_progress', n: projects.filter((p) => p.status === 'in_progress').length, t: 'accent' },
    { label: 'Geplant', status: 'planned', n: projects.filter((p) => p.status === 'planned').length, t: 'neutral' },
    { label: 'Abgeschlossen', status: 'done', n: done, t: 'success' },
  ];
  const seg: Record<string, string> = { accent: 'bg-[var(--t-now)]', neutral: 'bg-[var(--t-prev)]', success: 'bg-[var(--t-in)]' };
  return (
    <>
      <DashGrid minStat={190} className="mb-5" testId="dashboard-tiles">
        <Metric id="servers" label="Server" value={servers.length} detail={`${active(servers)} aktiv · ${servers.length - active(servers)} mit anderem Status`} icon={ServerIcon} onPress={openTile('servers', 'managed')} />
        <Metric id="instances" label="Instanzen" value={instances.length} detail={`${active(instances)} aktiv · ${instances.length - active(instances)} mit anderem Status`} icon={Layers} onPress={() => go('instances', 'server')} />
        <Metric id="projects" label="Projekte" value={projects.length} detail={`${done} abgeschlossen · ${projects.length - done} offen`} icon={FolderKanban} onPress={() => go('projects', 'projects')} />
        <Metric id="contacts" label="Kontakte" value={d.contacts.length} detail="Personen und Organisationen" icon={Users} onPress={() => go('contacts', 'start')} />
        <Metric id="receipts" label="Belege" value={d.receipts} detail="Erfasste Belege und Referenzen" icon={Receipt} onPress={() => go('receipts', 'business')} />
        <Metric id="articles" label="Artikel" value={d.articles.length} detail="Artikel im Bestand" icon={Package} onPress={() => go('articles', 'business')} />
        <Metric id="files" label="Dateien" value={d.files.length} detail="Dateien in Deinen Ablagen" icon={Files} onPress={() => go('files', 'business')} />
        <Metric id="tickets" label="Tickets" value={d.tickets.length} detail="Erfasste Support-Anfragen" icon={TicketIcon} onPress={() => go('tickets', 'tickets')} />
      </DashGrid>
      <DashGrid gap={20} className="mb-5" testId="overview-cards-original">
        <Panel id="status" title="Serverstatus" description="So steht Deine Infrastruktur da." onTitlePress={openTile('servers', 'managed')} testId="tile-serverStatus">
          <StatusChart servers={servers} />
        </Panel>
        <Panel id="projects" title="Projekte im Blick" description={`${done} von ${projects.length} Projekten abgeschlossen.`} onTitlePress={() => go('projects', 'projects')} testId="tile-projectsOverview">
          <div className="flex flex-col gap-[7px] mt-2 mb-5">
            <strong className="text-[34px] font-semibold tracking-[-0.04em] tabular-nums">
              {progress}
              <small className="text-lg font-medium text-[var(--muted)]">%</small>
            </strong>
            <span className="text-xs text-[var(--muted)]">durchschnittlicher Fortschritt</span>
          </div>
          <div className="flex gap-0.5 h-3 mb-[15px] rounded-full overflow-hidden" role="img" aria-label={groups.map((g) => `${g.label}: ${g.n}`).join(', ')}>
            {groups
              .filter((g) => g.n)
              .map((g) => (
                <span key={g.label} className={`min-w-1.5 ${seg[g.t]}`} style={{ flex: g.n }} />
              ))}
          </div>
          <div className="flex flex-wrap gap-x-[15px] gap-y-[9px]">
            {groups.map((g) => (
              <button key={g.label} type="button" className="inline-flex items-center gap-[5px] text-xs text-[var(--muted)] hover:underline" onClick={openTile('projects', `status:${g.status}`)}>
                <i className={`size-[11px] rounded-[3px] ${seg[g.t]}`} aria-hidden />
                {g.label}
                <strong className="font-medium text-[var(--foreground)]">{g.n}</strong>
              </button>
            ))}
          </div>
        </Panel>
        <Panel
          id="attention"
          title="Benötigt Aufmerksamkeit"
          description={attention.length ? `${attention.length} ${attention.length === 1 ? 'Eintrag fällt' : 'Einträge fallen'} auf.` : incomplete ? 'Status oder Messdaten sind noch unvollständig.' : 'Keine Warnungen in den vorhandenen Daten.'}
          // Server und Instanzen haben eigene Listen: zuerst die Server, sonst die Instanzen
          onTitlePress={badServers || !badInstances ? openTile('servers', badServers ? 'managed,attention' : 'managed') : openTile('instances', 'status:error|warning')}
        >
          {attention.length ? (
            <div className="grid divide-y divide-[var(--border)]">
              {attention.slice(0, 6).map(({ row, area, kind, ram, disk }) => (
                <button key={`${area}-${row.id}`} type="button" className="flex items-center gap-[11px] py-3 text-left hover:bg-[var(--default)]" onClick={() => go(`${area}/${row.id}`, 'server')} data-testid="attention-item">
                  <span className={`inline-flex size-[31px] items-center justify-center rounded-lg ${TONE_CLS[row.status === 'error' ? 'danger' : 'warning']}`} aria-hidden>
                    <CircleAlert size={18} />
                  </span>
                  <span className="flex-1 min-w-0 flex flex-col gap-1.5">
                    <strong className="text-xs font-semibold">{row.name}</strong>
                    <small className="text-xs text-[var(--muted)]">
                      {kind} · {[row.status === 'error' ? 'Fehler gemeldet' : row.status === 'warning' ? 'Warnung gemeldet' : '', (ram ?? 0) >= 90 ? `RAM ${Math.round(ram!)} %` : '', (disk ?? 0) >= 90 ? `Festplatte ${Math.round(disk!)} %` : ''].filter(Boolean).join(' · ')}
                    </small>
                  </span>
                </button>
              ))}
            </div>
          ) : incomplete ? (
            <EmptyBox>
              <strong className="block text-[var(--foreground)]">Keine vollständigen Messdaten</strong>
              Der Zustand aller Server und Instanzen kann noch nicht beurteilt werden.
            </EmptyBox>
          ) : (
            <div className="grid justify-items-center text-center py-6">
              <span className={`size-[46px] rounded-full grid place-items-center mb-3 ${TONE_CLS.success}`} aria-hidden>
                <Check size={24} />
              </span>
              <strong className="text-[13px]">Alles im grünen Bereich</strong>
              <p className="mt-2 text-xs text-[var(--muted)]">Server und Instanzen melden keine Probleme.</p>
            </div>
          )}
        </Panel>
        <Panel id="stock" title="Dein Bestand" description="Server und Instanzen zusammengefasst." onTitlePress={openTile('servers', 'managed')}>
          <div className="grid gap-4">
            {[
              { area: 'servers', label: 'Server', n: servers.length, icon: ServerIcon, open: openTile('servers', 'managed') },
              { area: 'instances', label: 'Instanzen', n: instances.length, icon: Layers, open: openTile('instances') },
            ].map((x) => (
              <div key={x.area}>
                <button type="button" className="flex w-full justify-between items-center min-h-7 text-xs" onClick={x.open}>
                  <span className="inline-flex items-center gap-2">
                    <x.icon size={16} className="text-[var(--muted)]" aria-hidden />
                    {x.label}
                  </span>
                  <strong className="inline-flex items-center gap-2 text-[13px] font-semibold">
                    {x.n}
                  </strong>
                </button>
                <div className="h-1.5 rounded-full overflow-hidden bg-[var(--background)] mt-1">
                  <span className="block h-full rounded-full bg-[color-mix(in_srgb,var(--accent)_55%,var(--surface))]" style={{ width: `${servers.length + instances.length ? (x.n / (servers.length + instances.length)) * 100 : 0}%` }} />
                </div>
              </div>
            ))}
          </div>
          <div className="grid grid-cols-4 gap-2 border-t border-[var(--border)] pt-3.5 mt-[22px]">
            {[
              { p: 'files', m: 'files', label: 'Dateien', n: d.files.length },
              { p: 'articles', m: 'business', label: 'Artikel', n: d.articles.length },
              { p: 'receipts', m: 'business', label: 'Belege', n: d.receipts },
            ].map((x) => (
              <button key={x.p} type="button" className="flex flex-col gap-[5px] py-[7px] text-xs text-[var(--muted)] hover:bg-[var(--default)] rounded-md" onClick={() => go(x.p, x.m)}>
                <strong className="text-lg font-semibold text-[var(--foreground)] tracking-[-0.02em]">{x.n}</strong>
                {x.label}
              </button>
            ))}
          </div>
        </Panel>
      </DashGrid>
      {open.length ? (
        <Panel id="ongoing-projects" title="Laufende Projekte" description="Fortschritt und nächste Schritte." onTitlePress={openTile('projects', 'open')} className="mb-5">
          <div className="grid gap-4 grid-cols-[repeat(auto-fit,minmax(min(100%,240px),1fr))]">
            {open.slice(0, 6).map((p) => (
              <DashTile key={p.id} id={`project-${p.id}`} label={p.name} transient>
                <article className="p-[15px] border border-[var(--border)] rounded-[9px] min-w-0">
                  <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-2 mb-[22px] pr-8">
                    <span className="size-[29px] inline-flex items-center justify-center rounded-[7px] text-[var(--accent)] bg-[var(--background)]" aria-hidden>
                      <FolderKanban size={18} />
                    </span>
                    <span className="text-xs font-semibold leading-normal">
                      <NameLink onPress={() => go(`projects/${p.id}`, 'projects')}>{p.name}</NameLink>
                    </span>
                    <span className="col-start-2 justify-self-start">
                      <Badge label={PROJECT_STATUS_TEXT[p.status]} t={p.status === 'done' ? 'success' : 'neutral'} />
                    </span>
                  </div>
                  <Resource label="Fortschritt" value={p.progress} icon={Activity} progress />
                  <footer className="flex justify-between flex-wrap gap-2 text-xs text-[var(--muted)] mt-3">
                    <span>{p.responsibleUserId ? userName(p.responsibleUserId) : 'Nicht zugewiesen'}</span>
                    {p.dueDate ? (
                      <span className="inline-flex items-center gap-1">
                        <Clock size={13} aria-hidden />
                        {fmt.date(p.dueDate)}
                      </span>
                    ) : null}
                  </footer>
                </article>
              </DashTile>
            ))}
          </div>
        </Panel>
      ) : null}
      {extras}
    </>
  );
}
