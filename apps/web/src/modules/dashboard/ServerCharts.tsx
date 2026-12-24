/** Server-Dashboard (Regel 112): Kennzahlen mit Zustand, Festplatte je Server, Vorfälle je Tag, Dienste */
import { MONITOR_HEALTH_TEXT, perDay, type MonitorHealth } from '@cmx/contracts';
import { BarChart3, BarList, ColumnChart, Download, HardDrive, Layers, List, Server as ServerIcon, ShieldCheck, StatTile, TileBadge, TileCard, todayIso, useFormat, type TileState } from '@cmx/core';
import { useApp, useCan } from '../../app/context';
import { DashGrid, DashTile } from '../../app/dashboard-config';
import { useLoad } from '../../app/hooks';
import { href, navigate } from '../../app/router';
import { openTile } from '../../app/tile-filters';
import { StateRow } from './Business';
import { EmptyBox } from './DashboardParts';
import type { StartData } from './startData';

const DISK_WARN = 80;
const STATE: Record<MonitorHealth, TileState> = { ok: 'ok', warning: 'warn', critical: 'crit', unknown: 'neutral', off: 'neutral' };

export function ServerCharts({ d }: { d: StartData }) {
  const { api } = useApp();
  const can = useCan();
  const fmt = useFormat();
  const today = todayIso();
  const manage = can('settings.manage');
  // Monitor und Vorfälle gehören der Administration; ohne dieses Recht fehlen die Kacheln
  const monitor = useLoad(async () => (manage ? await api.monitor.overview().catch(() => null) : null), [api]);
  const incidents = useLoad(async () => (manage ? await api.alarms.incidents().catch(() => []) : []), [api]);
  const backup = useLoad(async () => (can('backup.read') ? await api.backup.overview().catch(() => null) : null), [api]);
  const go = (p: string) => () => navigate(href(p, 'server'));
  const state = (xs: { status: string; name: string }[], all: string) => {
    const bad = xs.filter((x) => x.status === 'error');
    const warn = xs.filter((x) => x.status === 'warning');
    if (bad.length) return { badge: <TileBadge state="crit">{bad.length === 1 ? '1 Fehler' : `${bad.length} Fehler`}</TileBadge>, hint: bad[0]!.name };
    if (warn.length) return { badge: <TileBadge state="warn">{warn.length === 1 ? '1 Warnung' : `${warn.length} Warnungen`}</TileBadge>, hint: warn[0]!.name };
    return xs.length && xs.every((x) => x.status === 'active') ? { badge: <TileBadge state="ok">{all}</TileBadge>, hint: null } : { badge: null, hint: 'noch keine vollständigen Messdaten' };
  };
  const count = (xs: { status: string }[]) => (
    <>
      {xs.filter((x) => x.status === 'active').length}
      <span className="ml-1.5 text-sm font-medium tracking-normal text-[var(--t-sec)]">von {xs.length}</span>
    </>
  );
  const servers = state(d.servers, 'Alle laufen');
  const instances = state(d.instances, 'Alle laufen');
  const patch = monitor.value?.tiles.find((t) => t.key === 'patchmon' && t.health !== 'off');
  const services = (monitor.value?.tiles ?? []).filter((t) => t.health !== 'off');
  const rank: Record<MonitorHealth, number> = { critical: 0, warning: 1, unknown: 2, ok: 3, off: 4 };
  const last = backup.value ? ([...backup.value.snapshots].sort((a, b) => b.at.localeCompare(a.at))[0] ?? null) : null;
  const lastAt = last?.at ?? backup.value?.lastRunAt ?? null;
  const hours = lastAt ? Math.max(0, Math.floor((Date.now() - Date.parse(lastAt)) / 3_600_000)) : null;
  const disks = d.servers.filter((s) => s.diskUsagePercent != null).sort((a, b) => b.diskUsagePercent! - a.diskUsagePercent!).slice(0, 6);
  const days = perDay((incidents.value ?? []).map((i) => i.lastEventAt), today);
  return (
    <>
      <DashGrid className="mb-4" testId="server-kpis">
        {can('servers.read') ? (
          <DashTile id="kpi-servers" label="Server">
            <StatTile testId="kpi-servers" label="Server" sub="aktiv" icon={ServerIcon} color="green" value={count(d.servers)} badge={servers.badge} hint={servers.hint} onPress={openTile('servers', 'managed')} />
          </DashTile>
        ) : null}
        {can('instances.read') ? (
          <DashTile id="kpi-instances" label="Instanzen">
            <StatTile testId="kpi-instances" label="Instanzen" sub="aktiv" icon={Layers} color="blue" value={count(d.instances)} badge={instances.badge} hint={instances.hint} onPress={openTile('instances')} />
          </DashTile>
        ) : null}
        {patch ? (
          <DashTile id="kpi-updates" label="Updates">
            <StatTile testId="kpi-updates" label="Updates" sub={patch.caption} icon={Download} color="orange" value={patch.figure} badge={<TileBadge state={STATE[patch.health]}>{MONITOR_HEALTH_TEXT[patch.health]}</TileBadge>} onPress={() => navigate(href('monitoring/patchmon', 'monitoring'))} />
          </DashTile>
        ) : null}
        {backup.value ? (
          <DashTile id="kpi-backup" label="Letzte Sicherung">
            <StatTile
              testId="kpi-backup"
              label="Letzte Sicherung"
              sub={lastAt ? fmt.dateTime(lastAt) : 'noch keine gelaufen'}
              icon={ShieldCheck}
              color="teal"
              value={hours == null ? 'keine' : hours < 48 ? `${hours} Std.` : `${Math.floor(hours / 24)} Tage`}
              badge={last && last.status !== 'ok' ? <TileBadge state="crit">Fehlgeschlagen</TileBadge> : hours == null || hours >= 48 ? <TileBadge state="warn">Prüfen</TileBadge> : <TileBadge state="ok">In Ordnung</TileBadge>}
              onPress={() => navigate(href('backup', 'system'))}
            />
          </DashTile>
        ) : null}
      </DashGrid>
      <DashGrid className="mb-4" testId="server-charts">
        {can('servers.read') ? (
          <DashTile id="chart-disk" label="Festplatte je Server" kind="list">
            <TileCard testId="chart-disk" title="Festplatte je Server" icon={HardDrive} color="violet" hint={`Strich: Warnung ab ${DISK_WARN} %`} onOpen={openTile('servers', 'managed,disk')}>
              {disks.length ? (
                <BarList max={100} mark={DISK_WARN} items={disks.map((s) => ({ key: s.id, name: s.name, value: s.diskUsagePercent!, text: `${Math.round(s.diskUsagePercent!)} %`, color: s.diskUsagePercent! >= 90 ? 'fill-crit' : s.diskUsagePercent! >= DISK_WARN ? 'fill-warn' : 'now', onOpen: go(`servers/${s.id}`) }))} />
              ) : (
                <EmptyBox>Noch keine Messdaten.</EmptyBox>
              )}
            </TileCard>
          </DashTile>
        ) : null}
        {manage ? (
          <DashTile id="chart-incidents" label="Vorfälle je Tag" kind="list">
            <TileCard testId="chart-incidents" title="Vorfälle je Tag" icon={BarChart3} color="pink" hint="letzte 14 Tage, nach letzter Meldung" onOpen={() => navigate(href('monitoring/alarms', 'tickets'))}>
              <ColumnChart label="Vorfälle je Tag" labels={days.days.map((x) => `${Number(x.slice(8))}.`)} titles={days.days.map((x) => fmt.date(x))} series={[{ name: 'Vorfälle', color: 'now', values: days.counts }]} />
            </TileCard>
          </DashTile>
        ) : null}
        {services.length ? (
          <DashTile id="server-services" label="Dienste" kind="list">
            <TileCard testId="server-services" title="Dienste" icon={List} color="blue" hint="aus dem Monitor, die auffälligen zuerst" onOpen={() => navigate(href('monitoring', 'monitoring'))}>
              <ul>
                {[...services]
                  .sort((a, b) => rank[a.health] - rank[b.health])
                  .slice(0, 6)
                  .map((t) => (
                    <StateRow key={t.key} state={t.health === 'ok' ? 'ok' : t.health === 'critical' ? 'crit' : 'warn'} title={t.name} detail={t.label} right={t.figure} onOpen={() => navigate(t.key === 'alarms' ? href('monitoring/alarms', 'tickets') : t.route ? `#/${t.route}` : href(`monitoring/${t.key}`, 'monitoring'))} />
                  ))}
              </ul>
            </TileCard>
          </DashTile>
        ) : null}
      </DashGrid>
    </>
  );
}
