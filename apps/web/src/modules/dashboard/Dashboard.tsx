import type { FileRecord, Project, Server } from '@cmx/contracts';
import { ArrowUpRight, Boxes, LayoutGrid, ToggleMenu, ErrorState, FileText, Files, FolderKanban, formatBytes, LoadingState, Package, PageHeader, Receipt, Server as ServerIcon, StatTile, Tabs, Ticket, Users, useFormat, type LucideIcon } from '@cmx/core';
import { useMemo, useState } from 'react';
import { useApp } from '../../app/context';
import { useLoad } from '../../app/hooks';
import { moduleByKey, PAGE_TEXT } from '../../app/nav';
import { href, useRoute } from '../../app/router';
import { LIMIT, OverviewCards } from './OverviewCards';
import { DASHBOARD_TILES, type TileKey } from './tiles';

const ALL = { page: 1, pageSize: 1000 };

export function Dashboard() {
  const { api, prefs, updatePrefs, session } = useApp();
  const fmt = useFormat();
  const route = useRoute();
  const mod = moduleByKey(route.params.get('module'));
  const [tab, setTab] = useState<string>('general');
  const perms = new Set(session.user.permissions);
  const safe = <T,>(p: string, fn: () => Promise<{ items: T[]; total: number }>) => (perms.has(`${p}.read` as never) ? fn() : Promise.resolve({ items: [] as T[], total: 0 }));

  const { value, status, error, reload } = useLoad(
    async () => {
      const [servers, instances, projects, contacts, receipts, articles, files, tickets] = await Promise.all([
        safe<Server>('servers', () => api.servers.list(ALL)),
        safe('instances', () => api.instances.list(ALL)),
        safe<Project>('projects', () => api.projects.list(ALL)),
        safe('contacts', () => api.contacts.list({ page: 1, pageSize: 1 })),
        safe('receipts', () => api.receipts.list({ page: 1, pageSize: 1 })),
        safe('articles', () => api.articles.list({ page: 1, pageSize: 1 })),
        safe<FileRecord>('files', () => api.files.list({ ...ALL, sort: { field: 'modifiedAt', direction: 'desc' } })),
        safe('tickets', () => api.tickets.list({ page: 1, pageSize: 1 })),
      ]);
      return { servers, instances, projects, contacts, receipts, articles, files, tickets };
    },
    [api],
  );

  const visible = useMemo(() => {
    const moduleTiles = mod.key === 'start' ? DASHBOARD_TILES : DASHBOARD_TILES.filter((t) => t.module === mod.key || (mod.key === 'business' && ['contacts', 'receipts', 'articles', 'projects'].includes(t.key)));
    const list = moduleTiles.length ? moduleTiles : DASHBOARD_TILES;
    return new Set<TileKey>(list.filter((t) => !prefs.hiddenTiles.includes(t.key) && !prefs.hiddenModules.includes(t.module)).map((t) => t.key));
  }, [mod.key, prefs.hiddenTiles, prefs.hiddenModules]);

  const hide = (k: string) => void updatePrefs({ hiddenTiles: [...prefs.hiddenTiles, k] });
  // Menü am Symbol links vom Titel: alle Kacheln dieser Ansicht einzeln ein-/ausblenden (auch nach dem Ausblenden per ×)
  const menuTiles = (mod.key === 'start' ? DASHBOARD_TILES : DASHBOARD_TILES.filter((x) => x.module === mod.key || (mod.key === 'business' && ['contacts', 'receipts', 'articles', 'projects'].includes(x.key)))).filter(
    (x) => !prefs.hiddenModules.includes(x.module),
  );
  const menuKeys = menuTiles.map((x) => x.key as string);
  const tileMenu = (
    <ToggleMenu
      icon={LayoutGrid}
      label="Dashboard-Kacheln ein-/ausblenden"
      items={menuTiles.map((x) => ({ key: x.key, label: x.label, on: !prefs.hiddenTiles.includes(x.key) }))}
      onToggle={(k) => void updatePrefs({ hiddenTiles: prefs.hiddenTiles.includes(k) ? prefs.hiddenTiles.filter((x) => x !== k) : [...prefs.hiddenTiles, k] })}
      onSetAll={(on) => void updatePrefs({ hiddenTiles: on ? prefs.hiddenTiles.filter((x) => !menuKeys.includes(x)) : [...new Set([...prefs.hiddenTiles, ...menuKeys])] })}
      onDefault={() => void updatePrefs({ hiddenTiles: [] })}
      testId="dashboard-menu"
    />
  );
  const t = PAGE_TEXT.dashboard!;

  if (status === 'loading') return <LoadingState rows={6} />;
  if (status === 'error' || !value) return <ErrorState message={error} onRetry={reload} />;
  const v = value;
  const srvActive = v.servers.items.filter((s) => s.status === 'active').length;
  const instActive = v.instances.items.filter((s) => (s as { status: string }).status === 'active').length;
  const projDone = v.projects.items.filter((p) => p.status === 'done').length;
  const avgProgress = v.projects.items.length ? Math.round(v.projects.items.reduce((s, p) => s + p.progress, 0) / v.projects.items.length) : 0;

  const tiles: Array<{ key: TileKey; value: number; label: string; hint: string; icon: LucideIcon; link: string }> = [
    { key: 'servers', value: v.servers.total, label: 'Server', hint: `${srvActive} aktiv · ${v.servers.total - srvActive} mit anderem Status`, icon: ServerIcon, link: href('servers', 'server') },
    { key: 'instances', value: v.instances.total, label: 'Instanzen', hint: `${instActive} aktiv · ${v.instances.total - instActive} mit anderem Status`, icon: Boxes, link: href('instances', 'server') },
    { key: 'projects', value: v.projects.total, label: 'Projekte', hint: `${projDone} abgeschlossen · ${v.projects.total - projDone} offen`, icon: FolderKanban, link: href('projects', 'projects') },
    { key: 'contacts', value: v.contacts.total, label: 'Kontakte', hint: 'Personen und Organisationen', icon: Users, link: href('contacts', mod.key) },
    { key: 'receipts', value: v.receipts.total, label: 'Belege', hint: 'Erfasste Belege und Referenzen', icon: Receipt, link: href('receipts', 'business') },
    { key: 'articles', value: v.articles.total, label: 'Artikel', hint: 'Artikel im Bestand', icon: Package, link: href('articles', 'business') },
    { key: 'files', value: v.files.total, label: 'Dateien', hint: 'Dateien in Deinen Ablagen', icon: Files, link: href('files', 'files') },
    { key: 'tickets', value: v.tickets.total, label: 'Tickets', hint: 'Erfasste Support-Anfragen', icon: Ticket, link: href('tickets', 'tickets') },
  ];

  const tabs = [
    { key: 'general', label: 'Allgemein' },
    { key: 'servers', label: 'Server', count: v.servers.total },
    { key: 'instances', label: 'Instanzen', count: v.instances.total },
    { key: 'contacts', label: 'Kontakte', count: v.contacts.total },
    { key: 'articles', label: 'Artikel', count: v.articles.total },
    { key: 'files', label: 'Dateien', count: v.files.total },
    { key: 'tickets', label: 'Tickets', count: v.tickets.total },
  ];
  // Nur Reiter mit sichtbarer Kachel in dieser Ansicht (z. B. Dateien-Dashboard: Allgemein und Dateien)
  const tabsShown = tabs.filter((x) => x.key === 'general' || visible.has(x.key as TileKey));
  const activeTab = tabsShown.some((x) => x.key === tab) ? tab : 'general';
  const shown = tiles.filter((x) => visible.has(x.key) && (activeTab === 'general' || activeTab === x.key));

  return (
    <div data-testid="page-dashboard">
      <PageHeader title={t.title} subtitle={t.subtitle} iconSlot={tileMenu} />
      <div className="mb-5 border-b border-[var(--border)]">
        <Tabs label="Dashboard-Bereiche" selected={activeTab} onChange={setTab} tabs={tabsShown} />
      </div>
      {visible.size === 0 ? (
        <div className="cmx-card p-8 text-center text-sm text-[var(--muted)]" data-testid="dashboard-empty">
          Alle Kacheln sind ausgeblendet. Über das Symbol links vom Titel kannst Du sie wieder einblenden.
        </div>
      ) : null}
      <div className="grid gap-4 grid-cols-1 sm:grid-cols-2 xl:grid-cols-4" data-testid="dashboard-tiles">
        {shown.map((x) => (
          <StatTile key={x.key} testId={`tile-${x.key}`} value={x.value} label={x.label} hint={x.hint} icon={x.icon} onRemove={() => hide(x.key)} onPress={() => (window.location.hash = x.link)} />
        ))}
      </div>
      {activeTab === 'general' ? (
        <OverviewCards
          visible={visible}
          onRemove={hide}
          lead={[
            { key: 'serverStatus', title: 'Serverstatus', icon: ServerIcon, hint: 'So steht Deine Infrastruktur da.', render: () => <ServerStatusBody servers={v.servers.items} /> },
            { key: 'projectsOverview', title: 'Projekte im Blick', icon: FolderKanban, hint: 'Fortschritt aller Projekte', render: () => <ProjectsBody projects={v.projects.items} avg={avgProgress} /> },
            {
              key: 'recentFiles',
              title: 'Zuletzt geänderte Dateien',
              icon: Files,
              render: (size) =>
                v.files.items.length ? (
                  <ul className={`grid gap-x-6 gap-y-2 ${size === 'large' ? 'sm:grid-cols-2' : ''}`}>
                    {v.files.items.slice(0, LIMIT[size]).map((f) => (
                      <li key={f.id} className="flex items-center gap-2 text-sm min-w-0">
                        <FileText size={14} className="text-[var(--muted)] shrink-0" aria-hidden />
                        {/* R08: Name und Grösse auf einer Zeile, keine Trennlinien */}
                        <span className="truncate">{f.name}</span>
                        <span className="text-xs text-[var(--muted)] whitespace-nowrap">{formatBytes(f.sizeBytes)}</span>
                        <span className="ml-auto text-xs text-[var(--muted)] whitespace-nowrap">{fmt.date(f.modifiedAt)}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-[var(--muted)]">Noch keine Dateien.</p>
                ),
            },
          ]}
        />
      ) : null}
    </div>
  );
}

function ServerStatusBody({ servers }: { servers: Server[] }) {
  const counts = { active: 0, warning: 0, error: 0, unknown: 0 };
  servers.forEach((s) => counts[s.status]++);
  const total = servers.length || 1;
  const segs = [
    { k: 'active', label: 'Aktiv', n: counts.active, color: 'var(--success)' },
    { k: 'warning', label: 'Warnung', n: counts.warning, color: 'var(--warning)' },
    { k: 'error', label: 'Fehler', n: counts.error, color: 'var(--danger)' },
  ];
  const r = 52;
  const c = 2 * Math.PI * r;
  let off = 0;
  return (
    <div>
      <div className="flex flex-wrap items-center justify-center gap-6">
        <svg width="150" height="150" viewBox="0 0 150 150" role="img" aria-label={`${counts.active} von ${servers.length} Servern aktiv`}>
          <circle cx="75" cy="75" r={r} fill="none" stroke="var(--default)" strokeWidth="16" />
          {segs.map((s) => {
            const len = (s.n / total) * c;
            const el = <circle key={s.k} cx="75" cy="75" r={r} fill="none" stroke={s.color} strokeWidth="16" strokeDasharray={`${Math.max(len - 3, 0)} ${c}`} strokeDashoffset={-off} transform="rotate(-90 75 75)" />;
            off += len;
            return el;
          })}
          <text x="75" y="78" textAnchor="middle" fontSize="28" fontWeight="600" fill="currentColor">
            {counts.active}
            <tspan fontSize="16" fill="var(--muted)">/{servers.length}</tspan>
          </text>
          <text x="75" y="98" textAnchor="middle" fontSize="12" fill="var(--muted)">
            aktiv
          </text>
        </svg>
        <ul className="flex-1 min-w-[10rem] space-y-3 text-sm">
          {segs.map((s) => (
            <li key={s.k} className="flex items-center gap-2">
              <span className="size-2 rounded-full" style={{ background: s.color }} aria-hidden />
              <span className="flex-1">{s.label}</span>
              <span className="font-semibold tabular-nums">{s.n}</span>
            </li>
          ))}
          <li className="pt-2 text-center">
            <a href={href('servers', 'server')} className="text-[var(--accent)] text-sm inline-flex items-center gap-1">
              Server ansehen <ArrowUpRight size={14} aria-hidden />
            </a>
          </li>
        </ul>
      </div>
    </div>
  );
}

function ProjectsBody({ projects, avg }: { projects: Project[]; avg: number }) {
  const by = { in_progress: 0, planned: 0, done: 0, on_hold: 0 };
  projects.forEach((p) => by[p.status]++);
  const total = projects.length || 1;
  const segs = [
    { k: 'in_progress', label: 'In Arbeit', n: by.in_progress, cls: 'bg-[var(--accent)] text-white' },
    { k: 'planned', label: 'Geplant', n: by.planned, cls: 'bg-[var(--default)]' },
    { k: 'done', label: 'Abgeschlossen', n: by.done, cls: 'bg-[var(--success)] text-white' },
  ];
  return (
    <div>
      <p className="text-sm text-[var(--muted)]">
        {by.done} von {projects.length} Projekten abgeschlossen.
      </p>
      <div className="mt-6 text-5xl font-semibold tabular-nums">
        {avg}
        <span className="text-xl text-[var(--muted)]">%</span>
      </div>
      <p className="text-sm text-[var(--muted)] mt-1">durchschnittlicher Fortschritt</p>
      <div className="mt-5 flex gap-1 h-7" role="img" aria-label={segs.map((s) => `${s.label}: ${s.n}`).join(', ')}>
        {segs
          .filter((s) => s.n)
          .map((s) => (
            <div key={s.k} className={`${s.cls} rounded-md grid place-items-center text-xs font-semibold`} style={{ width: `${(s.n / total) * 100}%` }}>
              {s.n}
            </div>
          ))}
      </div>
      <div className="mt-3 flex flex-wrap gap-4 text-xs text-[var(--muted)]">
        {segs.map((s) => (
          <span key={s.k}>
            {s.label} <strong className="text-[var(--foreground)]">{s.n}</strong>
          </span>
        ))}
      </div>
    </div>
  );
}
