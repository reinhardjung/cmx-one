/**
 * Dashboard wie CMX One 1.17 (tools/control-center-preview/src/Dashboard.tsx und ModuleDashboard.tsx):
 * Start mit Reitern (Allgemein, Server, Instanzen, Kontakte, Artikel, Dateien, Tickets), je Reiter eigene Kennzahlen
 * und Karten; Server-Modul mit Allgemein/Server/Instanzen; übrige Module mit einer Karte je Bereich.
 * Jede Kachel ist über × und den Dialog „Dashboard konfigurieren“ ausblendbar. G09-Kacheln folgen nach den Originalkarten.
 */
import { notify, ErrorState, LoadingState, PageHeader, Tabs, useFormat } from '@cmx/core';
import { useMemo, useState, type ReactNode } from 'react';
import { useApp, useCan } from '../../app/context';
import { startMeetingWith } from '../misc/Meetings';
import { DashboardLockButton, DashboardScope, DashboardSettingsButton, DashTile, useDashboardConfig } from '../../app/dashboard-config';
import { errorMessage, useLoad } from '../../app/hooks';
import { moduleByKey, type ModuleDef } from '../../app/nav';
import { href, navigate, useRoute } from '../../app/router';
import { useFinanceTiles, useModuleCards } from './ModuleCards';
import { OverviewCards } from './OverviewCards';
import { areaOf, GENERAL_EXTRA_TILES, START_TABS, type StartTab } from './registry';
import { type Svc } from './DashboardParts';
import { type StartData, useStartData } from './startData';
import { General } from './General';
import { ServersTab, InstancesTab } from './ServerTabs';
import { ContactsTab, ArticlesTab, FilesTab, TicketsTab } from './RecordTabs';

/* ------------------------------------------------------------------------------- G09- und Portalkarten */
/** Zusatzkarten im Originalstil (Panel); Inhalt aus ModuleCards (G09) */
function ExtraPanels({ keys }: { keys: string[] }) {
  const cards = useModuleCards().filter((c) => keys.includes(c.key));
  if (!cards.length) return null;
  return (
    <div className="grid gap-5 grid-cols-[repeat(auto-fit,minmax(340px,1fr))] mb-5">
      {cards.map((c) => (
        <DashTile key={c.key} id={c.key} label={c.title}>
          <section className="cmx-card p-5 min-w-0 h-full" aria-label={c.title} data-testid={`tile-${c.key}`}>
            <header className="mb-[18px] pr-8">
              <h2 className="text-[15px] font-semibold tracking-[-0.02em]">{c.title}</h2>
              {c.hint ? <p className="mt-[7px] text-xs text-[var(--muted)]">{c.hint}</p> : null}
            </header>
            {c.render('medium')}
          </section>
        </DashTile>
      ))}
    </div>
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

/** Original ModuleDashboard: eine Karte je Bereich des Moduls mit Anzahl Einträge */
function AreaCards({ mod }: { mod: ModuleDef }) {
  const { api, session } = useApp();
  const can = useCan();
  const areas = mod.items.filter((i) => !i.external && (!i.adminOnly || session.user.role === 'admin')).map((i) => ({ ...i, area: areaOf(i.path) })).filter((i) => i.area !== 'dashboard' && i.area !== 'websites');
  const svc: Record<string, [string, Svc<unknown>] | undefined> = {
    contacts: ['contacts', api.contacts],
    articles: ['articles', api.articles],
    receipts: ['receipts', api.receipts],
    payments: ['payments', api.transactions],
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
    <div className="grid gap-4 grid-cols-[repeat(auto-fit,minmax(210px,1fr))] mb-5" data-testid="dashboard-tiles">
      {areas.map((a) => (
        <DashboardScope key={a.key} id={`${mod.key}:${a.area}`} label={a.label}>
          <DashTile id="summary" label={a.label}>
            <button type="button" className="cmx-card w-full h-full min-h-[145px] p-5 flex flex-col gap-2.5 text-left hover:border-[var(--accent)] hover:bg-[var(--default)]" onClick={() => navigate(href(a.path, mod.key))} data-testid={`tile-${a.key}`}>
              <strong className="text-sm font-semibold pr-6">{a.label}</strong>
              {value && value[a.area] != null ? (
                <>
                  <b className="text-[32px] leading-[1.1] tabular-nums">{value[a.area]}</b>
                  <small className="text-xs text-[var(--muted)]">{value[a.area] === 1 ? 'Eintrag' : 'Einträge'}</small>
                </>
              ) : (
                <small className="text-xs text-[var(--muted)]">Bereich öffnen</small>
              )}
            </button>
          </DashTile>
        </DashboardScope>
      ))}
    </div>
  );
}

/** Finanz-Kennzahlen im Business-Dashboard: kleine Kacheln wie die Bereichskacheln (eine Zahl je Kachel) */
function FinanceTiles({ mod }: { mod: ModuleDef }) {
  const tiles = useFinanceTiles();
  if (!tiles.length) return null;
  return (
    <div className="grid gap-4 grid-cols-[repeat(auto-fit,minmax(210px,1fr))] mb-5" data-testid="finance-tiles">
      {tiles.map((t) => (
        <DashboardScope key={t.key} id={`${mod.key}:${t.key}`} label={t.label}>
          <DashTile id="summary" label={t.label}>
            <button type="button" className="cmx-card w-full h-full min-h-[145px] p-5 flex flex-col gap-2.5 text-left hover:border-[var(--accent)] hover:bg-[var(--default)]" onClick={t.onOpen} data-testid={t.key}>
              <strong className="text-sm font-semibold pr-6">{t.label}</strong>
              <b className={`text-[32px] leading-[1.1] tabular-nums ${t.tone === 'danger' ? 'text-[var(--danger)]' : ''}`} data-testid={`${t.key}-count`}>
                {t.value}
              </b>
              <small className="text-xs text-[var(--muted)] tabular-nums" data-testid={`${t.key}-amount`}>
                {t.hint}
              </small>
            </button>
          </DashTile>
        </DashboardScope>
      ))}
    </div>
  );
}

/** Backup-Dashboard: kleine Kacheln wie überall (Speicher, Letzte Sicherung, Sicherungen, Sicherungsdienst); Klick öffnet die Sicherungen */
function BackupTiles({ mod }: { mod: ModuleDef }) {
  const { api } = useApp();
  const fmt = useFormat();
  const { value } = useLoad(() => api.backup.overview(), [api]);
  const workerOk = value?.workerSeenAt ? Date.now() - new Date(value.workerSeenAt).getTime() < 120_000 : false;
  const tiles: { key: string; label: string; value: ReactNode; hint: ReactNode }[] = [
    { key: 'storage', label: 'Speicher', value: value ? (value.configured ? 'Verbunden' : 'Offen') : '…', hint: value?.repository || 'Noch nicht eingerichtet' },
    { key: 'last', label: 'Letzte Sicherung', value: value?.lastRunAt ? fmt.date(value.lastRunAt.slice(0, 10)) : value ? 'keine' : '…', hint: `Zeitplan: ${value?.schedule ?? 'aus'}` },
    { key: 'snapshots', label: 'Sicherungen', value: value ? value.snapshots.length : '…', hint: 'gespeicherte Stände' },
    { key: 'worker', label: 'Sicherungsdienst', value: value ? (workerOk ? 'Läuft' : 'Aus') : '…', hint: workerOk ? 'meldet sich regelmässig' : 'nicht aktiv' },
  ];
  return (
    <div className="grid gap-4 grid-cols-[repeat(auto-fit,minmax(210px,1fr))] mb-5" data-testid="dashboard-tiles">
      {tiles.map((t) => (
        <DashboardScope key={t.key} id={`${mod.key}:${t.key}`} label={t.label}>
          <DashTile id="summary" label={t.label}>
            <button type="button" className="cmx-card w-full h-full min-h-[145px] p-5 flex flex-col gap-2.5 text-left hover:border-[var(--accent)] hover:bg-[var(--default)]" onClick={() => navigate(href('backup', mod.key))} data-testid={`tile-backup-${t.key}`}>
              <strong className="text-sm font-semibold pr-6">{t.label}</strong>
              <b className="text-[32px] leading-[1.1] tabular-nums">{t.value}</b>
              <small className="text-xs text-[var(--muted)]">{t.hint}</small>
            </button>
          </DashTile>
        </DashboardScope>
      ))}
    </div>
  );
}

/** Bereiche mit eigener Neu-Ansicht (#/<pfad>/new) – Auswahl hinter „+“ auf dem Dashboard */
const NEW_PATHS = new Set(['appointments', 'articles', 'contacts', 'instances', 'inventory', 'meetings', 'projects', 'receipts', 'servers', 'tasks', 'tickets']);

export function Dashboard() {
  const { api } = useApp();
  const route = useRoute();
  const can = useCan();
  const cfg = useDashboardConfig();
  const mod = moduleByKey(route.params.get('module'));
  const description = mod.key === 'start' ? 'Dein zentraler Überblick über Bestand, Auslastung und laufende Projekte.' : `Dein Überblick für ${mod.label}.`;
  const hidden = !cfg.visible(mod.key);
  const extras = useMemo(() => (mod.key === 'server' ? ['monitoring', 'lastBackup'] : mod.key === 'start' ? ['todayAppointments', 'todayTasks', 'openTickets'] : []), [mod.key]);
  return (
    <div data-testid="page-dashboard">
      <PageHeader
        title="Dashboard"
        subtitle={description}
        iconSlot={<DashboardSettingsButton rootId={mod.key} />}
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
              <General
                d={d}
                extras={
                  <>
                    <ExtraPanels keys={extras} />
                    <PortalCards scope="start:general" />
                  </>
                }
              />
            )}
          />
        ) : mod.key === 'server' ? (
          <TabbedDashboard
            mod={mod}
            tabs={['general', 'servers', 'instances']}
            general={() => (
              <>
                <AreaCards mod={mod} />
                <ExtraPanels keys={extras} />
              </>
            )}
          />
        ) : (
          mod.key === 'backup' ? (
            <BackupTiles mod={mod} />
          ) : (
            <>
              <AreaCards mod={mod} />
              {mod.key === 'business' ? <FinanceTiles mod={mod} /> : null}
              <ExtraPanels keys={mod.key === 'business' ? ['revenue', 'lentInventory'] : mod.key === 'projects' ? ['overdueTasks', 'weekTasks', 'projectDeadlines'] : mod.key === 'meeting' ? ['meetingToday', 'meetingNext', 'recentCalls'] : []} />
            </>
          )
        )}
      </DashboardScope>
    </div>
  );
}
