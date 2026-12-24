import { contactListName, HEALTH_TEXT } from '@cmx/contracts';
import { Activity, Cpu, Database, HardDrive, Layers, MemoryStick, Plug, Server as ServerIcon, X } from '@cmx/core';
import { useEffect } from 'react';
import { DashGrid, DashTile } from '../../app/dashboard-config';
import { href, navigate } from '../../app/router';
import { openTile } from '../../app/tile-filters';
import { tone, Badge, IconBox, NameLink, Metric, EmptyBox, Resource, Hostname } from './DashboardParts';
import { type StartData } from './startData';

/* ------------------------------------------------------------------------------- Server, Instanzen */
const avg = (xs: (number | null)[]) => {
  const v = xs.filter((x): x is number => x != null);
  return v.length ? { value: Math.round(v.reduce((s, x) => s + x, 0) / v.length), n: v.length } : null;
};
export function ServersTab({ d, filter, onFilter, onInstances }: { d: StartData; filter: string | null; onFilter: (f: string | null) => void; onInstances: (serverId: string) => void }) {
  const name = (id: string | null) => {
    const c = id ? d.contacts.find((x) => x.id === id) : undefined;
    return c ? contactListName(c) : '';
  };
  const servers = filter ? d.servers.filter((s) => name(s.contactId) === filter) : d.servers;
  const ram = avg(servers.map((s) => s.ramUsagePercent));
  const disk = avg(servers.map((s) => s.diskUsagePercent));
  const go = (p: string) => navigate(href(p, 'server'));
  // gewählter Kontakt gilt auch in der Liste; gleiche Namen gehören zusammen wie oben
  const ids = filter ? [...new Set(servers.map((s) => s.contactId))] : [];
  const toList = (extra = '') => openTile('servers', `managed${filter ? `,${ids.length === 1 ? 'contact' : 'contacts'}:${ids.join('|')}` : ''}${extra}`);
  return (
    <>
      <DashGrid className="mb-5">
        <Metric id="servers" label="Server" value={servers.length} detail={`${servers.filter((s) => s.status === 'active').length} mit Status Aktiv`} icon={ServerIcon} onPress={toList()} />
        <Metric id="ram" label="Arbeitsspeicher belegt" value={ram ? `${ram.value} %` : '—'} detail={ram ? `Durchschnitt aus ${ram.n} von ${servers.length} Servern` : 'Keine aktuelle Messung'} icon={MemoryStick} onPress={toList(',ram')} />
        <Metric id="disk" label="Festplatte belegt" value={disk ? `${disk.value} %` : '—'} detail={disk ? `Durchschnitt aus ${disk.n} von ${servers.length} Servern` : 'Keine aktuelle Messung'} icon={HardDrive} onPress={toList(',disk')} />
      </DashGrid>
      {filter ? <ActiveFilter label={`Kontakt: ${filter}`} onClear={() => onFilter(null)} /> : null}
      <div className="grid gap-4 grid-cols-[repeat(auto-fill,minmax(min(100%,230px),1fr))] items-start">
        {servers.map((s) => {
          const n = d.instances.filter((i) => i.serverId === s.id).length;
          return (
            <DashTile key={s.id} id={`server-${s.id}`} label={s.name} transient>
              <article className="cmx-dash-tile p-[18px] min-w-0" data-tile="green" data-testid="dash-server-card">
                <header className="flex items-center gap-[9px] mb-4 pr-8">
                  <IconBox icon={ServerIcon} />
                  <span className="ml-auto">
                    <Badge label={s.status === 'unknown' ? 'Ohne aktuelle Messung' : HEALTH_TEXT[s.status]} t={tone(s.status)} />
                  </span>
                </header>
                <h3 className="text-[15px] font-semibold break-words">
                  <NameLink onPress={() => go(`servers/${s.id}`)}>{s.name}</NameLink>
                </h3>
                <Hostname value={s.hostname || s.ipAddress} />
                <div className="mt-3.5 flex flex-wrap gap-x-2.5 gap-y-1.5 text-xs text-[var(--muted)]">
                  <span>{s.os || 'Kein Betriebssystem'}</span>
                  <span aria-hidden>·</span>
                  <span>{name(s.contactId) ? <NameLink label={`Server nach Kontakt ${name(s.contactId)} filtern`} onPress={() => onFilter(name(s.contactId))}>{name(s.contactId)}</NameLink> : 'Kein Kunde'}</span>
                </div>
                <div className="mt-3 pt-2 border-t border-[var(--border)]">
                  <Resource label="CPU" value={null} icon={Cpu} />
                  <Resource label="RAM" value={s.ramUsagePercent} icon={MemoryStick} />
                  <Resource label="Festplatte" value={s.diskUsagePercent} icon={HardDrive} />
                </div>
                <footer className="mt-3 pt-3 border-t border-[var(--border)] text-xs text-[var(--muted)]">
                  <button type="button" className="inline-flex items-center gap-1.5 hover:text-[var(--accent)]" aria-label={`Instanzen auf ${s.name} anzeigen`} onClick={() => onInstances(s.id)}>
                    <Database size={14} aria-hidden />
                    {n} {n === 1 ? 'Instanz' : 'Instanzen'}
                  </button>
                </footer>
              </article>
            </DashTile>
          );
        })}
      </div>
      {!servers.length ? <EmptyBox>Noch keine Server vorhanden.</EmptyBox> : null}
    </>
  );
}

function ActiveFilter({ label, onClear }: { label: string; onClear: () => void }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !(e.target instanceof Element && e.target.closest('input,textarea,select,[role=dialog]'))) onClear();
    };
    document.addEventListener('keydown', k);
    return () => document.removeEventListener('keydown', k);
  }, [onClear]);
  return (
    <p className="flex items-center gap-1.5 mb-4 text-sm" role="status" data-testid="dash-filter">
      <span>{label}</span>
      <button type="button" aria-label="Filter aufheben" title="Filter aufheben (Esc)" className="text-[var(--muted)] hover:text-[var(--foreground)]" onClick={onClear}>
        <X size={13} />
      </button>
    </p>
  );
}

export function InstancesTab({ d, serverId, onClear }: { d: StartData; serverId: string | null; onClear: () => void }) {
  const serverName = (id: string | null) => d.servers.find((s) => s.id === id)?.name ?? '';
  const instances = serverId ? d.instances.filter((i) => i.serverId === serverId) : d.instances;
  const go = (p: string) => navigate(href(p, 'server'));
  const toList = (tile = '') => openTile('instances', [serverId ? `server:${serverId}` : '', tile].filter(Boolean).join(','));
  return (
    <>
      <DashGrid className="mb-5">
        <Metric id="instances" label="Instanzen" value={instances.length} detail={serverId ? `Server: ${serverName(serverId)}` : `auf ${d.servers.length} Servern`} icon={Layers} onPress={toList()} />
        <Metric id="active" label="Aktive Instanzen" value={instances.filter((i) => i.status === 'active').length} detail={`${instances.filter((i) => i.status !== 'active').length} mit anderem Status`} icon={Activity} onPress={toList('status:active')} />
        <Metric id="plugins" label="Installierte Erweiterungen" value={0} detail="Summe der erfassten Erweiterungslisten" icon={Plug} onPress={toList()} />
      </DashGrid>
      {serverId ? <ActiveFilter label={`Server: ${serverName(serverId)}`} onClear={onClear} /> : null}
      <div className="grid gap-4 grid-cols-[repeat(auto-fill,minmax(min(100%,230px),1fr))] items-start">
        {instances.map((i) => (
          <DashTile key={i.id} id={`instance-${i.id}`} label={i.name} transient>
            <article className="cmx-dash-tile p-[18px] min-w-0" data-tile="indigo" data-testid="dash-instance-card">
              <header className="flex items-center gap-[9px] mb-4 pr-8">
                <IconBox icon={Layers} />
                <span className="ml-auto">
                  <Badge label={i.status === 'unknown' ? 'Ohne aktuelle Messung' : HEALTH_TEXT[i.status]} t={tone(i.status)} />
                </span>
              </header>
              <h3 className="text-[15px] font-semibold break-words">
                <NameLink onPress={() => go(`instances/${i.id}`)}>{i.name}</NameLink>
              </h3>
              <p className="mt-[7px] text-xs text-[var(--muted)] break-words">{i.domain || 'Keine Domain'}</p>
              <div className="mt-2 inline-flex items-center gap-1.5 text-xs text-[var(--muted)]">
                <ServerIcon size={13} aria-hidden />
                {serverName(i.serverId) || 'Kein Server'}
              </div>
              {i.application ? (
                <div className="mt-2.5 flex flex-wrap gap-1.5 text-xs">
                  <span className="rounded-md bg-[var(--background)] px-1.5 py-1 text-[var(--muted)]">
                    {i.application}
                    {i.appVersion ? <strong className="ml-1.5 text-[var(--foreground)]">{i.appVersion}</strong> : null}
                  </span>
                </div>
              ) : null}
              <div className="mt-3 pt-2 border-t border-[var(--border)]">
                <Resource label="RAM" value={null} icon={MemoryStick} />
                <Resource label="Festplatte" value={null} icon={HardDrive} />
              </div>
              <details className="mt-3 pt-3 border-t border-[var(--border)] text-xs">
                <summary className="flex items-center gap-1.5 cursor-pointer font-medium">
                  <Plug size={14} aria-hidden /> 0 Erweiterungen
                </summary>
                <p className="mt-2 text-[var(--muted)]">Keine Erweiterungen erfasst.</p>
              </details>
            </article>
          </DashTile>
        ))}
      </div>
      {!instances.length ? <EmptyBox>Noch keine Instanzen vorhanden.</EmptyBox> : null}
    </>
  );
}
