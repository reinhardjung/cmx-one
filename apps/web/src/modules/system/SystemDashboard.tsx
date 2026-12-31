import { NETSCAN_STATE_TEXT, regionNumber, SITESCAN_STATE_TEXT, WEBSCAN_STATE_TEXT, type RecordMeta, type ListQuery, type ListResult } from '@cmx/contracts';
import { BookOpen, Files, formatBytes, LayoutDashboard, PageHeader, Radar, TileBadge, useFormat } from '@cmx/core';
import { useApp, useCan } from '../../app/context';
import { useLoad } from '../../app/hooks';
import { PAGE_TEXT, pageInstalled } from '../../app/nav';
import { href, navigate } from '../../app/router';
import { openTile } from '../../app/tile-filters';
import { EmptyBox } from '../dashboard/DashboardParts';
import { lastBackup } from '../dashboard/last-backup';
import { Lines, type Line } from '../employee/KiDashboard';
import { whenText } from '../employee/when';
import { listAll } from '../projects/boards';
import { statTile, useModuleOverview, type OverviewTileDef, type StatValue } from '../shared/ModuleOverview';
import { HandbooksTile } from './HandbooksTile';
import { updateFigures } from './SystemUpdates';

/** ab hier wird der freie Platz auf dem Server knapp (GB) */
const DISK_WARN = 20;
const DISK_CRIT = 5;
const NEWEST: ListQuery = { page: 1, pageSize: 6, sort: { field: 'createdAt', direction: 'desc' } };
const FAILED: StatValue = { value: '–', hint: 'gerade nicht abrufbar' };

/** Dashboard im Bereich System (31.12.2026, Regel 185): Zustand der Installation, Handbücher, Dateien und Scans */
export function SystemDashboard() {
  const { api, lookups, settings } = useApp();
  const can = useCan();
  const fmt = useFormat();
  const installed = (page: string) => pageInstalled(page, settings.packages);
  const seesFiles = can('files.read');
  const seesTickets = can('tickets.read') && installed('tickets');
  const group = lookups.find((l) => l.type === 'ticket.group' && l.active && l.label.toLocaleLowerCase('de-CH') === 'system')?.id;

  const updates = useLoad(() => api.systemUpdates.overview(), [api]);
  const backup = useLoad(async () => (can('backup.read') ? await api.backup.overview() : null), [api]);
  const server = useLoad(async () => (await api.systemPackages.overview()).server, [api]);
  const tickets = useLoad(async () => (seesTickets && group ? (await listAll(api.tickets, {})).filter((t) => t.groupId === group && t.status !== 'closed') : null), [api, seesTickets, group]);
  const handbooks = useLoad(async () => (seesFiles ? await api.handbooks.list() : null), [api]);
  const files = useLoad(async () => (seesFiles ? await api.files.list({ ...NEWEST, sort: { field: 'modifiedAt', direction: 'desc' } }) : null), [api]);
  const scans = useLoad(async () => {
    const newest = async <T extends RecordMeta & { customer: string }>(page: string, name: string, svc: { list(q: ListQuery): Promise<ListResult<T>> }, state: (x: T) => string) =>
      installed(page) ? (await svc.list(NEWEST)).items.map((x) => ({ key: x.id, at: x.createdAt, title: x.customer || 'Ohne Kunde', detail: `${name} · ${state(x)}`, to: href(`${page}/${x.id}`, 'system') })) : [];
    if (!seesFiles) return [];
    const all = await Promise.all([
      newest('netscan', 'NetScan', api.netscans, (x) => NETSCAN_STATE_TEXT[x.state]),
      newest('webscan', 'WebScan', api.webscans, (x) => WEBSCAN_STATE_TEXT[x.state]),
      newest('sitescan', 'SiteScan', api.sitescans, (x) => SITESCAN_STATE_TEXT[x.state]),
    ]);
    return all.flat().sort((a, b) => b.at.localeCompare(a.at)).slice(0, 6).map(({ at, ...l }): Line => ({ ...l, value: whenText(at) }));
  }, [api, settings.packages]);

  const viewed = (id: string) => void api.handbooks.viewed(id).then(handbooks.reload, () => undefined);
  const folder = handbooks.value?.folder;
  const folderPage = !folder || folder.area === 'support' ? 'files-support' : folder.area === 'files' || folder.area === 'images' || folder.area === 'videos' ? folder.area : `files-${folder.area}`;

  const tiles: OverviewTileDef[] = [
    statTile('updates', 'Updates', () => {
      if (!updates.value) return updates.error ? FAILED : null;
      const f = updateFigures(updates.value);
      const badge = f.broken ? <TileBadge state="crit">{f.broken === 1 ? '1 Dienst läuft nicht' : `${f.broken} Dienste laufen nicht`}</TileBadge> : f.newer ? <TileBadge state="neutral">Verfügbar</TileBadge> : <TileBadge state="ok">Aktuell</TileBadge>;
      return { value: f.newer, badge, hint: `CMX One ${updates.value.installed} installiert` };
    }, undefined, () => navigate(href('system-updates', 'system'))),
    ...(can('backup.read')
      ? [
          statTile('backup', 'Letzte Sicherung', () => {
            if (!backup.value) return backup.error ? FAILED : null;
            const b = lastBackup(backup.value);
            return { value: b.age, badge: b.badge, hint: b.at ? fmt.dateTime(b.at) : 'noch keine gelaufen' };
          }, undefined, () => navigate(href('backup', 'system'))),
        ]
      : []),
    statTile('disk', 'Freier Speicher', () => {
      if (!server.value) return server.error ? FAILED : null;
      const free = server.value.diskFreeGb;
      if (free === null) return { value: '–', hint: 'vom Server nicht gemeldet' };
      return { value: `${regionNumber(free)} GB`, badge: free < DISK_CRIT ? <TileBadge state="crit">Fast voll</TileBadge> : free < DISK_WARN ? <TileBadge state="warn">Knapp</TileBadge> : <TileBadge state="ok">In Ordnung</TileBadge>, hint: 'auf diesem Server' };
    }),
    ...(seesTickets && group
      ? [
          statTile('tickets', 'System-Tickets', () => {
            if (!tickets.value) return tickets.error ? FAILED : null;
            const urgent = tickets.value.filter((t) => t.priority === 'urgent' || t.priority === 'high').length;
            const badge = urgent ? <TileBadge state="warn">{`${urgent} dringend oder hoch`}</TileBadge> : tickets.value.length ? undefined : <TileBadge state="ok">Erledigt</TileBadge>;
            return { value: tickets.value.length, badge, hint: tickets.value.length ? 'offen' : 'keine offenen' };
          }, undefined, openTile('tickets', `open,group:${group}`)),
        ]
      : []),
    ...(seesFiles
      ? [
          {
            key: 'handbooks',
            label: 'Handbücher',
            icon: BookOpen,
            color: 'violet' as const,
            hint: 'zuletzt angesehen',
            onOpen: folder ? () => navigate(href(folderPage, 'business', { folder: folder.id })) : undefined,
            render: () => <HandbooksTile value={handbooks.value} error={!!handbooks.error} onViewed={viewed} />,
          },
          {
            key: 'files',
            label: 'Dateien',
            icon: Files,
            color: 'blue' as const,
            hint: files.value ? `${regionNumber(files.value.total)} insgesamt, zuletzt geänderte zuerst` : 'zuletzt geändert',
            onOpen: openTile('files', 'recent'),
            render: () =>
              files.value ? (
                <Lines empty="Noch keine Dateien." items={files.value.items.map((f) => ({ key: f.id, title: f.name, detail: formatBytes(f.sizeBytes), value: whenText(f.modifiedAt), to: href('files', 'business', { file: f.id }) }))} />
              ) : files.error ? (
                <EmptyBox>Dateien sind gerade nicht abrufbar.</EmptyBox>
              ) : null,
          },
        ]
      : []),
    ...(seesFiles && ['netscan', 'webscan', 'sitescan'].some(installed)
      ? [
          {
            key: 'scans',
            label: 'Letzte Scans',
            icon: Radar,
            color: 'teal' as const,
            hint: ['NetScan', 'WebScan', 'SiteScan'].filter((n) => installed(n.toLowerCase())).join(', '),
            render: () => (scans.value ? <Lines empty="Noch keine Scans." items={scans.value} /> : scans.error ? <EmptyBox>Scans sind gerade nicht abrufbar.</EmptyBox> : null),
          },
        ]
      : []),
  ];
  const o = useModuleOverview('system', tiles);
  return (
    <div data-testid="page-system">
      <PageHeader title={PAGE_TEXT.system!.title} subtitle={PAGE_TEXT.system!.subtitle} icon={LayoutDashboard} iconSlot={o.menu} />
      {o.view}
    </div>
  );
}
