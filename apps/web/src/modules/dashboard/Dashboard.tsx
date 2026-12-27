/**
 * Dashboard wie CMX One 1.17 (tools/control-center-preview/src/Dashboard.tsx und ModuleDashboard.tsx):
 * Start mit Reitern (Allgemein, Server, Instanzen, Kontakte, Artikel, Dateien, Tickets), je Reiter eigene Kennzahlen
 * und Karten; Server-Modul mit Allgemein/Server/Instanzen; übrige Module mit einer Karte je Bereich.
 * Jede Kachel ist über × und den Dialog „Dashboard konfigurieren“ ausblendbar. G09-Kacheln folgen nach den Originalkarten.
 */
import { CountTile, notify, ErrorState, LoadingState, PageHeader, StatTile, Tabs, TileCard, type TileColor, type Tone, useFormat } from '@cmx/core';
import { useMemo, useState, type ReactNode } from 'react';
import { useApp, useCan } from '../../app/context';
import { startMeetingWith } from '../misc/Meetings';
import { ReleasedTiles } from '../../app/released-tiles';
import { DayTile } from '../employee/DayTile';
import { DashboardLockButton, DashboardScope, DashboardSettingsButton, DashGrid, DashTile, useDashboardConfig } from '../../app/dashboard-config';
import { errorMessage, useLoad } from '../../app/hooks';
import { installedModule, moduleByKey, type ModuleDef } from '../../app/nav';
import { href, navigate, useRoute } from '../../app/router';
import { BusinessTiles } from './Business';
import { useModuleCards } from './ModuleCards';
import { ServerCharts } from './ServerCharts';
import { OverviewCards } from './OverviewCards';
import { areaOf, GENERAL_EXTRA_TILES, START_TABS, type StartTab } from './registry';
import { type Svc } from './DashboardParts';
import { type StartData, useStartData } from './startData';
import { EntryUnit } from '../shared/ModuleOverview';
import { General } from './General';
import { ServersTab, InstancesTab } from './ServerTabs';
import { ContactsTab, ArticlesTab, FilesTab, TicketsTab } from './RecordTabs';

/* ------------------------------------------------------------------------------- G09- und Portalkarten */
/** Zusatzkarten im Originalstil (Panel); Inhalt aus ModuleCards (G09) */
function ExtraPanels({ keys }: { keys: string[] }) {
  const cards = useModuleCards().filter((c) => keys.includes(c.key));
  if (!cards.length) return null;
  return (
    <DashGrid gap={20} className="mb-5">
      {cards.map((c) => (
        <DashTile key={c.key} id={c.key} label={c.title} kind="list">
          <TileCard title={c.title} icon={c.icon} hint={c.hint} onOpen={c.onOpen} testId={`tile-${c.key}`}>
            {c.render('medium')}
          </TileCard>
        </DashTile>
      ))}
    </DashGrid>
  );
}

/** Altversion Portal (8.3): Nächste Termine, Jahrestage, Aktuelle Kontakte, Neue E-Mails, Lieblinks, Letzte Belege, Offene Rechnungen */
function PortalCards({ scope }: { scope: string }) {
  const cfg = useDashboardConfig();
  const keys = GENERAL_EXTRA_TILES.map(([k]) => k).filter((k) => !['todayAppointments', 'todayTasks', 'openTickets'].includes(k));
  const visible = new Set(keys.filter((k) => cfg.visible(`${scope}:${k}`)));
  if (!visible.size) return null;
  return <OverviewCards visible={visible} onRemove={(k) => void cfg.setVisible([`${scope}:${k}`], false)} />;
}

/* ------------------------------------------------------------------------------- Seite */
function useTabCounts(d: StartData | null): Record<StartTab, number | undefined> {
  return {
    general: undefined,
    servers: d?.servers.length,
    instances: d?.instances.length,
    contacts: d?.contacts.length,
    articles: d?.articles.length,
    files: d?.files.length,
    tickets: d?.tickets.length,
  };
}

function TabbedDashboard({ mod, tabs, general }: { mod: ModuleDef; tabs: StartTab[]; general: (d: StartData) => ReactNode }) {
  const cfg = useDashboardConfig();
  const { value, status, error, reload } = useStartData();
  const counts = useTabCounts(value);
  const [tab, setTab] = useState<StartTab>('general');
  const [serverFilter, setServerFilter] = useState<string | null>(null);
  const [instanceServer, setInstanceServer] = useState<string | null>(null);
  const shown = START_TABS.filter((t) => tabs.includes(t.key) && cfg.visible(`${mod.key}:${t.key}`));
  const active = shown.some((t) => t.key === tab) ? tab : shown[0]?.key;
  const change = (t: StartTab) => {
    setServerFilter(null);
    setInstanceServer(null);
    setTab(t);
  };
  if (status === 'loading') return <LoadingState rows={6} />;
  if (status === 'error' || !value) return <ErrorState message={error} onRetry={reload} />;
  const content = (k: StartTab) =>
    k === 'general' ? (
      general(value)
    ) : k === 'servers' ? (
      <ServersTab
        d={value}
        filter={serverFilter}
        onFilter={setServerFilter}
        onInstances={(id) => {
          setInstanceServer(id);
          setTab('instances');
        }}
      />
    ) : k === 'instances' ? (
      <InstancesTab d={value} serverId={instanceServer} onClear={() => setInstanceServer(null)} />
    ) : k === 'contacts' ? (
      <ContactsTab d={value} />
    ) : k === 'articles' ? (
      <ArticlesTab d={value} />
    ) : k === 'files' ? (
      <FilesTab d={value} />
    ) : (
      <TicketsTab d={value} />
    );
  return (
    <>
      {shown.length ? (
        <div className="mb-6 border-b border-[var(--border)]">
          <Tabs label="Dashboard-Bereiche" selected={active!} onChange={(k) => change(k as StartTab)} tabs={shown.map((t) => ({ key: t.key, label: t.title, count: counts[t.key] }))} />
        </div>
      ) : null}
      {active ? (
        <DashboardScope key={active} id={`${mod.key}:${active}`} label={START_TABS.find((t) => t.key === active)!.title}>
          <div data-testid={`dash-tab-${active}`}>{content(active)}</div>
        </DashboardScope>
      ) : null}
    </>
  );
}

/** feste Farbe je Bereich, in allen Modulen gleich */
const AREA_COLOR: Record<string, TileColor> = {
  contacts: 'blue', articles: 'teal', receipts: 'violet', agreements: 'pink', payments: 'green', budget: 'violet', projects: 'orange', servers: 'indigo', instances: 'teal', files: 'blue',
  tasks: 'violet', calendar: 'teal', time: 'green', tickets: 'pink', credentials: 'orange', keys: 'violet', snippets: 'pink', inventory: 'teal', knowledge: 'green',
};

/** Original ModuleDashboard: eine Karte je Bereich des Moduls mit Anzahl Einträge */
function AreaCards({ mod }: { mod: ModuleDef }) {
  const { api, session } = useApp();
  const can = useCan();
  const areas = mod.items.filter((i) => !i.external && (!i.adminOnly || session.user.role === 'admin')).map((i) => ({ ...i, area: areaOf(i.path) })).filter((i) => i.area !== 'dashboard' && i.area !== 'websites');
  const svc: Record<string, [string, Svc<unknown>] | undefined> = {
    contacts: ['contacts', api.contacts],
    articles: ['articles', api.articles],
    receipts: ['receipts', api.receipts],
    agreements: ['receipts', api.agreements],
    payments: ['payments', api.transactions],
    budget: ['budget', api.budgetItems],
    inventory: ['inventory', api.inventory],
    files: ['files', api.files],
    projects: ['projects', api.projects],
    tasks: ['tasks', api.tasks],
    tickets: ['tickets', api.tickets],
    servers: ['servers', api.servers],
    instances: ['instances', api.instances],
    snippets: ['snippets', api.snippets],
    credentials: ['credentials', api.credentials],
    keys: ['sshkeys', api.sshKeys],
    calendar: ['tasks', api.appointments],
    time: ['tasks', api.timeEntries],
  };
  const { value } = useLoad(
    async () =>
      Object.fromEntries(
        await Promise.all(
          areas.map(async (a) => {
            const s = svc[a.area];
            if (!s || !can(`${s[0]}.read` as never)) return [a.area, null] as const;
            return [a.area, await s[1].list({ page: 1, pageSize: 1 }).then((r) => r.total, () => null)] as const;
          }),
        ),
      ) as Record<string, number | null>,
    [api, mod.key],
  );
  return (
    <DashGrid minStat={150} className="mb-5" testId="dashboard-tiles">
      {areas.map((a) => (
        <DashboardScope key={a.key} id={`${mod.key}:${a.area}`} label={a.label}>
          <DashTile id="summary" label={a.label}>
            <CountTile
              label={a.label}
              icon={a.icon}
              color={AREA_COLOR[a.area]}
              value={
                value && value[a.area] != null ? (
                  <>
                    {value[a.area]}
                    <EntryUnit n={value[a.area]!} />
                  </>
                ) : null
              }
              onPress={() => navigate(href(a.path, mod.key))}
              testId={`tile-${a.key}`}
            />
          </DashTile>
        </DashboardScope>
      ))}
    </DashGrid>
  );
}

/** Backup-Dashboard: kleine Kacheln wie überall (Speicher, Letzte Sicherung, Sicherungen, Sicherungsdienst); Klick öffnet die Sicherungen */
function BackupTiles({ mod }: { mod: ModuleDef }) {
  const { api } = useApp();
  const fmt = useFormat();
  const { value } = useLoad(() => api.backup.overview(), [api]);
  const workerOk = value?.workerSeenAt ? Date.now() - new Date(value.workerSeenAt).getTime() < 120_000 : false;
  const tiles: { key: string; label: string; value: ReactNode; hint: ReactNode; tone?: Tone }[] = [
    { key: 'storage', label: 'Speicher', value: value ? (value.configured ? 'Verbunden' : 'Offen') : '…', hint: value?.repository || 'Noch nicht eingerichtet', tone: value ? (value.configured ? 'success' : 'warning') : undefined },
    { key: 'last', label: 'Letzte Sicherung', value: value?.lastRunAt ? fmt.date(value.lastRunAt.slice(0, 10)) : value ? 'keine' : '…', hint: `Zeitplan: ${value?.schedule ?? 'aus'}` },
    { key: 'snapshots', label: 'Sicherungen', value: value ? value.snapshots.length : '…', hint: 'gespeicherte Stände' },
    { key: 'worker', label: 'Sicherungsdienst', value: value ? (workerOk ? 'Läuft' : 'Aus') : '…', hint: workerOk ? 'meldet sich regelmässig' : 'nicht aktiv', tone: value ? (workerOk ? 'success' : 'danger') : undefined },
  ];
  return (
    <DashGrid className="mb-5" testId="dashboard-tiles">
      {tiles.map((t) => (
        <DashboardScope key={t.key} id={`${mod.key}:${t.key}`} label={t.label}>
          <DashTile id="summary" label={t.label}>
            <StatTile label={t.label} value={t.value} hint={t.hint} tone={t.tone} onPress={() => navigate(href('backup', mod.key))} testId={`tile-backup-${t.key}`} />
          </DashTile>
        </DashboardScope>
      ))}
    </DashGrid>
  );
}

/** Bereiche mit eigener Neu-Ansicht (#/<pfad>/new) – Auswahl hinter „+“ auf dem Dashboard */
const NEW_PATHS = new Set(['appointments', 'articles', 'contacts', 'instances', 'inventory', 'meetings', 'projects', 'receipts', 'servers', 'tasks', 'tickets']);

export function Dashboard() {
  const { api, settings } = useApp();
  const route = useRoute();
  const can = useCan();
  const cfg = useDashboardConfig();
  const mod = useMemo(() => installedModule(moduleByKey(route.params.get('module')), settings.packages), [route.params, settings.packages]);
  const description = mod.key === 'start' ? 'Dein zentraler Überblick über Bestand, Auslastung und laufende Projekte.' : `Dein Überblick für ${mod.label}.`;
  const hidden = !cfg.visible(mod.key);
  const extras = useMemo(() => (mod.key === 'server' ? ['monitoring', 'lastBackup'] : mod.key === 'start' ? ['todayAppointments', 'todayTasks', 'openTickets'] : []), [mod.key]);
  const released = (
    <DashGrid className="mb-5" testId="released-tiles">
      <ReleasedTiles board={mod.key} />
    </DashGrid>
  );
  return (
    <div data-testid="page-dashboard">
      <PageHeader
        title="Dashboard"
        subtitle={description}
        iconSlot={<DashboardSettingsButton rootId={mod.key} board={mod.key} />}
        actions={<DashboardLockButton />}
        addActions={mod.items
          .filter((i) => NEW_PATHS.has(i.path) && (!i.perm || can(`${i.perm}.write`)))
          .map((i) => ({
            key: i.path,
            label: i.path === 'meetings' ? 'Meeting jetzt starten' : i.label,
            icon: i.icon,
            // Meetings: direkt starten statt planen (14.12.2026)
            onAction: () => (i.path === 'meetings' ? void startMeetingWith(api, null).catch((e) => notify.error('Meeting nicht gestartet', errorMessage(e))) : navigate(href(`${i.path}/new`, mod.key))),
          }))}
      />
      <DashboardScope id={mod.key} label={mod.label} kind="dashboard">
        {hidden ? (
          <div className="cmx-card p-8 text-center text-sm text-[var(--muted)]" data-testid="dashboard-empty">
            Dieses Dashboard ist ausgeblendet. Über das Symbol links vom Titel kannst Du es wieder einblenden.
          </div>
        ) : mod.key === 'start' ? (
          <TabbedDashboard
            mod={mod}
            tabs={START_TABS.map((t) => t.key)}
            general={(d) => (
              <>
                <DayTile />
                <General
                  d={d}
                  extras={
                    <>
                      {released}
                      <ExtraPanels keys={extras} />
                      <PortalCards scope="start:general" />
                    </>
                  }
                />
              </>
            )}
          />
        ) : mod.key === 'server' ? (
          <TabbedDashboard
            mod={mod}
            tabs={['general', 'servers', 'instances']}
            general={(d) => (
              <>
                <ServerCharts d={d} />
                {released}
                <AreaCards mod={mod} />
                <ExtraPanels keys={extras} />
              </>
            )}
          />
        ) : (
          mod.key === 'backup' ? (
            <>
              <BackupTiles mod={mod} />
              {released}
            </>
          ) : (
            <>
              {/* Business: Modul-Kacheln zuoberst, danach Umsatz usw. (24.12.2026, Reiny) */}
              {mod.key === 'business' ? (
                <>
                  <AreaCards mod={mod} />
                  <BusinessTiles mod={mod.key} />
                  {released}
                </>
              ) : (
                <>
                  {released}
                  <AreaCards mod={mod} />
                </>
              )}
              <ExtraPanels keys={mod.key === 'business' ? ['revenue', 'lentInventory'] : mod.key === 'projects' ? ['overdueTasks', 'weekTasks', 'projectDeadlines'] : mod.key === 'meeting' ? ['meetingToday', 'meetingNext', 'recentCalls'] : []} />
            </>
          )
        )}
      </DashboardScope>
    </div>
  );
}
