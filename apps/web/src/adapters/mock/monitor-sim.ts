/** Frontend Edition: Testdaten für den Bereich Monitoring (keine Verbindung zu den Diensten). */
import { MONITOR_SOURCES, worstMonitorHealth, type FleetHost, type MonitorDetail, type MonitorFact, type MonitorHealth, type MonitorOverview, type MonitorPatchHost, type MonitorSourceKey, type MonitorTable, type MonitorTile } from '@cmx/contracts';

const at = () => new Date().toISOString();
const ago = (h: number) => new Date(Date.now() - h * 3600_000).toLocaleString('de-CH', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const patch = (updates: number, security: number, reboot: boolean): MonitorPatchHost => ({ updates, security, reboot, overdue: false, stale: false, server: null, reason: 'In der Vorschau gibt es keinen echten Server.', run: null });
type Sim = { health: MonitorHealth; headline: string; figure?: string; caption?: string; facts: MonitorFact[]; detail: boolean; route?: string; extra?: MonitorFact[]; tables?: MonitorTable[]; note?: string };

const SIM: Record<MonitorSourceKey, Sim> = {
  'uptime-kuma': {
    health: 'warning',
    headline: '23 / 24 online',
    figure: '23 / 24', caption: 'online · 0 Ausfall',
    route: 'instances?module=server',
    detail: true,
    facts: [
      { label: 'Online', value: '23', health: 'ok' },
      { label: 'Ausfall', value: '0', health: 'ok' },
      { label: 'Ø Antwortzeit', value: '184 ms' },
    ],
    extra: [{ label: 'Langsam (> 2 s)', value: '1', health: 'warning' }],
    tables: [
      {
        title: 'Monitore',
        columns: [
          { key: 'name', label: 'Name' },
          { key: 'target', label: 'Ziel' },
          { key: 'state', label: 'Status' },
          { key: 'ms', label: 'Antwort (ms)', align: 'right' },
        ],
        rows: [
          { health: 'warning', cells: { name: 'shop.sohn-ag.ch', target: 'https://shop.sohn-ag.ch', state: 'Online', ms: 2410 } },
          { health: 'ok', cells: { name: 'one.cloudmeister.one', target: 'https://one.cloudmeister.one', state: 'Online', ms: 96 } },
          { health: 'ok', cells: { name: 'apfelfreund.ch', target: 'https://apfelfreund.ch', state: 'Online', ms: 142 } },
          { health: 'ok', cells: { name: 'login.cloudmeister.one', target: 'https://login.cloudmeister.one', state: 'Online', ms: 71 } },
        ],
        empty: '',
      },
    ],
  },
  beszel: {
    health: 'warning',
    headline: '6 / 6 Server aktiv',
    figure: '6 / 6', caption: 'Server aktiv · Disk max. 84 %',
    route: 'servers?module=server',
    detail: true,
    facts: [
      { label: 'Max. CPU', value: '41 %', health: 'ok' },
      { label: 'Max. RAM', value: '72 %', health: 'ok' },
      { label: 'Max. Disk', value: '84 %', health: 'warning' },
    ],
    tables: [
      {
        title: 'Systeme',
        columns: [
          { key: 'name', label: 'System' },
          { key: 'host', label: 'Host' },
          { key: 'state', label: 'Status' },
          { key: 'cpu', label: 'CPU', align: 'right' },
          { key: 'ram', label: 'RAM', align: 'right' },
          { key: 'disk', label: 'Disk', align: 'right' },
          { key: 'uptime', label: 'Laufzeit', align: 'right' },
        ],
        rows: [
          { health: 'warning', cells: { name: 'web-02', host: '185.12.4.22', state: 'Aktiv', cpu: '12 %', ram: '58 %', disk: '84 %', uptime: '41 T 3 h' } },
          { health: 'ok', cells: { name: 'cmx-one', host: '185.12.4.10', state: 'Aktiv', cpu: '41 %', ram: '72 %', disk: '48 %', uptime: '12 T 7 h' } },
          { health: 'ok', cells: { name: 'web-01', host: '185.12.4.21', state: 'Aktiv', cpu: '8 %', ram: '44 %', disk: '39 %', uptime: '41 T 3 h' } },
        ],
        empty: '',
      },
    ],
  },
  wazuh: {
    health: 'warning',
    headline: '3 wichtige Meldungen (24 h)',
    figure: '3', caption: 'wichtige Meldungen (24 h) · 0 kritisch',
    detail: true,
    facts: [
      { label: 'Kritisch', value: '0', health: 'ok' },
      { label: 'Hoch', value: '3', health: 'warning' },
      { label: 'Agents aktiv', value: '6 / 6', health: 'ok' },
    ],
    extra: [{ label: 'Schwachstellen kritisch', value: '2', health: 'warning' }],
    tables: [
      {
        title: 'Neueste wichtige Meldungen (24 h)',
        columns: [
          { key: 'at', label: 'Zeit' },
          { key: 'agent', label: 'Agent' },
          { key: 'level', label: 'Stufe' },
          { key: 'description', label: 'Meldung' },
        ],
        rows: [
          { health: 'warning', cells: { at: ago(2), agent: 'web-02', level: 'Hoch', description: 'sshd: brute force trying to get access to the system.' } },
          { health: 'warning', cells: { at: ago(9), agent: 'cmx-one', level: 'Hoch', description: 'Multiple authentication failures.' } },
        ],
        empty: '',
      },
    ],
  },
  patchmon: {
    health: 'warning',
    headline: '6 / 6 Hosts melden sich',
    figure: '4', caption: 'Sicherheitsupdates offen · 6 Hosts',
    detail: true,
    facts: [
      { label: 'Sicherheitsupdates', value: '4', health: 'warning', tile: 'security' },
      { label: 'Updates gesamt', value: '27', tile: 'updates' },
      { label: 'Neustart nötig', value: '1', health: 'warning', tile: 'reboot' },
    ],
    tables: [
      {
        title: 'Hosts',
        columns: [
          { key: 'name', label: 'Host' },
          { key: 'os', label: 'System' },
          { key: 'updates', label: 'Updates', align: 'right' },
          { key: 'security', label: 'Sicherheit', align: 'right' },
          { key: 'reboot', label: 'Neustart' },
        ],
        rows: [
          { health: 'warning', patch: patch(14, 4, true), cells: { name: 'web-02', os: 'Ubuntu 24.04', updates: 14, security: 4, reboot: 'Ja' } },
          { health: 'ok', patch: patch(3, 0, false), cells: { name: 'cmx-one', os: 'Ubuntu 24.04', updates: 3, security: 0, reboot: 'Nein' } },
        ],
        empty: '',
      },
    ],
  },
  backup: {
    health: 'ok',
    headline: 'Gesichert vor 7 h',
    figure: '7 h', caption: 'seit der letzten Sicherung',
    route: 'backup?module=system',
    detail: true,
    facts: [
      { label: 'Letzte Sicherung', value: ago(7).replace(/\.\d{4},/, ''), health: 'ok' },
      { label: 'Zeitplan', value: 'täglich 02:00' },
      { label: 'Snapshots', value: '42' },
    ],
  },
  'site-backups': {
    health: 'ok',
    headline: 'Alle Websites gesichert',
    figure: '3 / 3', caption: 'aktuell gesichert',
    route: 'servers?module=server',
    detail: true,
    facts: [
      { label: 'Websites', value: '3' },
      { label: 'Nicht aktuell', value: '0', health: 'ok' },
      { label: 'Älteste Sicherung', value: ago(8).replace(/\.\d{4},/, '') },
    ],
    extra: [{ label: 'Hosting-Server', value: '1' }],
    tables: [
      {
        title: 'Websites',
        columns: [
          { key: 'domain', label: 'Website' },
          { key: 'server', label: 'Server' },
          { key: 'state', label: 'Stand' },
          { key: 'latest', label: 'Jüngste Sicherung' },
          { key: 'count', label: 'Aufbewahrt', align: 'right' },
          { key: 'size', label: 'Grösse', align: 'right' },
        ],
        rows: [
          { health: 'ok', cells: { domain: 'kunde.ch', server: 'kunde.ch · Hosting', state: 'Gesichert vor 8 h', latest: ago(8), count: 14, size: '212 MB' } },
          { health: 'ok', cells: { domain: 'blog.kunde.ch', server: 'kunde.ch · Hosting', state: 'Gesichert vor 8 h', latest: ago(8), count: 14, size: '96 MB' } },
          { health: 'ok', cells: { domain: 'praxis-muster.ch', server: 'kunde.ch · Hosting', state: 'Gesichert vor 8 h', latest: ago(8), count: 9, size: '4 MB' } },
        ],
        empty: '',
      },
    ],
  },
  alarms: {
    health: 'warning',
    headline: '2 offene Vorfälle',
    figure: '2', caption: 'offene Vorfälle · 0 kritisch',
    route: 'tickets?module=tickets',
    detail: true,
    facts: [
      { label: 'Kritisch', value: '0', health: 'ok' },
      { label: 'Warnung', value: '2', health: 'warning' },
      { label: 'Neu (7 Tage)', value: '5' },
    ],
  },
  // Geräte pro Kunde: Kachel und Detail aus simulatedFleetDetail (Zuordnung ändert sich mit dem Inventar)
  fleet: { health: 'ok', headline: '2 / 3 online', figure: '2 / 3', caption: 'online · 2 nicht zugeordnet', detail: true, facts: [] },
  frigate: { health: 'ok', headline: 'Erreichbar', detail: false, route: 'video?module=system', facts: [{ label: 'Adresse', value: 'video.cloudmeister.one' }] },
  umami: { health: 'ok', headline: '51 Besucher heute', figure: '51', caption: 'heute · 1 Website', detail: true, facts: [] },
  mail: { health: 'ok', headline: 'Erreichbar', detail: false, facts: [{ label: 'Adresse', value: 'mail.cloudmeister.one' }] },
  meet: { health: 'ok', headline: 'Erreichbar', detail: false, route: 'meetings?module=meeting', facts: [{ label: 'Adresse', value: 'meet.cloudmeister.one' }] },
  terminal: { health: 'off', headline: 'Nicht eingerichtet', detail: false, facts: [], note: 'Termix ist in dieser Installation nicht eingerichtet.' },
};

function tile(key: MonitorSourceKey): MonitorTile {
  const s = MONITOR_SOURCES.find((x) => x.key === key)!;
  const d = SIM[key];
  return { key, name: s.name, label: s.label, health: d.health, headline: d.headline, figure: d.figure ?? '—', caption: d.caption ?? d.headline, facts: d.facts, detail: d.detail, route: d.route ?? null, externalUrl: null, checkedAt: at(), note: d.note ?? null };
}

export function simulatedMonitorOverview(): MonitorOverview {
  const tiles = MONITOR_SOURCES.map((s) => tile(s.key));
  return { health: worstMonitorHealth(tiles.map((t) => t.health)), tiles, checkedAt: at(), simulated: true };
}

export function simulatedMonitorDetail(key: MonitorSourceKey): MonitorDetail {
  const d = SIM[key];
  return { tile: tile(key), facts: [...d.facts, ...(d.extra ?? [])], tables: d.tables ?? [] };
}

/** Geräte pro Kunde (FleetDM, 20.12.2026): Testgeräte; das erste passt per Seriennummer zum Inventar-Notebook */
export const SIM_FLEET_HOSTS: FleetHost[] = [
  { id: 1, name: 'Toni ThinkPad', os: 'Ubuntu 24.04.1 LTS', platform: 'ubuntu', serial: 'SN-T14-0001', model: 'ThinkPad T14', status: 'online', seenAt: null, failingPolicies: 1, vulnerabilities: 4, url: null, contactId: null, assignment: null },
  { id: 2, name: 'MacBook Empfang', os: 'macOS 15.2', platform: 'darwin', serial: 'C02ZK1ABMD6M', model: 'MacBookAir10,1', status: 'offline', seenAt: new Date(Date.now() - 26 * 3600_000).toISOString(), failingPolicies: 0, vulnerabilities: 0, url: null, contactId: null, assignment: null },
  { id: 3, name: 'WIN-BUERO-02', os: 'Windows 11 Pro 24H2', platform: 'windows', serial: 'PF3XK2Q9', model: 'ThinkCentre M70q', status: 'online', seenAt: null, failingPolicies: 2, vulnerabilities: 11, url: null, contactId: null, assignment: null },
];

export function simulatedFleetDetail(hosts: FleetHost[]): MonitorDetail {
  const online = hosts.filter((h) => h.status === 'online').length;
  const open = hosts.filter((h) => !h.contactId);
  const t = tile('fleet');
  return {
    tile: { ...t, headline: `${online} / ${hosts.length} online`, figure: `${online} / ${hosts.length}`, caption: `online · ${open.length} nicht zugeordnet`, facts: [{ label: 'Geräte', value: String(hosts.length) }, { label: 'Nicht zugeordnet', value: String(open.length) }] },
    facts: [
      { label: 'Geräte', value: String(hosts.length) },
      { label: 'Online', value: String(online) },
      { label: 'Offline', value: String(hosts.length - online) },
      { label: 'Nicht zugeordnet', value: String(open.length) },
      { label: 'Abgleich', value: new Date(Date.now() - 360_000).toLocaleString('de-CH', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) },
    ],
    tables: [
      {
        title: 'Nicht zugeordnet',
        columns: [
          { key: 'name', label: 'Gerät' },
          { key: 'os', label: 'System' },
          { key: 'serial', label: 'Seriennummer' },
          { key: 'seen', label: 'Zuletzt gesehen' },
        ],
        rows: open.map((h) => ({
          health: h.status === 'online' ? ('ok' as const) : undefined,
          cells: { name: h.name, os: h.os, serial: h.serial || '—', seen: h.status === 'online' ? 'Online' : ago(26) },
          assign: { kind: 'fleet-host' as const, id: h.id },
        })),
        empty: 'Alle Geräte sind einem Kunden zugeordnet.',
      },
    ],
  };
}
