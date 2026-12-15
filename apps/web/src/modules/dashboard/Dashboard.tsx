/**
 * Dashboard wie CMX One 1.17 (tools/control-center-preview/src/Dashboard.tsx und ModuleDashboard.tsx):
 * Start mit Reitern (Allgemein, Server, Instanzen, Kontakte, Artikel, Dateien, Tickets), je Reiter eigene Kennzahlen
 * und Karten; Server-Modul mit Allgemein/Server/Instanzen; übrige Module mit einer Karte je Bereich.
 * Jede Kachel ist über × und den Dialog „Dashboard konfigurieren“ ausblendbar. G09-Kacheln folgen nach den Originalkarten.
 */
import {
  contactChannels,
  contactListName,
  HEALTH_TEXT,
  PROJECT_STATUS_TEXT,
  TICKET_STATUS_TEXT,
  type Article,
  type Contact,
  type FileRecord,
  type HealthStatus,
  type Instance,
  type ListQuery,
  type ListResult,
  type Project,
  type Server,
  type Ticket,
} from '@cmx/contracts';
import {
  Activity,
  notify,
  ArrowUpRight,
  Check,
  CircleAlert,
  Clock,
  Copy,
  Cpu,
  Database,
  ErrorState,
  FileText,
  Files,
  FolderKanban,
  formatBytes,
  formatMoney,
  HardDrive,
  Layers,
  LoadingState,
  Mail,
  MemoryStick,
  Package,
  PageHeader,
  Paperclip,
  Phone,
  Plug,
  Receipt,
  Server as ServerIcon,
  Tabs,
  Ticket as TicketIcon,
  todayIso,
  Users,
  useFormat,
  X,
  type LucideIcon,
} from '@cmx/core';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useApp, useCan, useLookupLabel, useUserName } from '../../app/context';
import { startMeetingWith } from '../misc/Meetings';
import { DashboardLockButton, DashboardScope, DashboardSettingsButton, DashTile, useDashboardConfig } from '../../app/dashboard-config';
import { errorMessage, useLoad } from '../../app/hooks';
import { moduleByKey, openMailCompose, type ModuleDef } from '../../app/nav';
import { href, navigate, useRoute } from '../../app/router';
import { contactEvents } from '../contacts/ContactDashboard';
import { listAll } from '../projects/boards';
import { useFinanceTiles, useModuleCards } from './ModuleCards';
import { OverviewCards } from './OverviewCards';
import { areaOf, GENERAL_EXTRA_TILES, START_TABS, type StartTab } from './registry';

const ALL = { page: 1, pageSize: 1000 };
type Svc<T> = { list(q: ListQuery): Promise<ListResult<T>> };

/* ------------------------------------------------------------------------------- Bausteine */
const tone = (s: HealthStatus | string) => (s === 'active' || s === 'done' ? 'success' : s === 'warning' ? 'warning' : s === 'error' ? 'danger' : 'neutral');
export const TONE_CLS: Record<string, string> = {
  success: 'text-[var(--success)] bg-[color-mix(in_srgb,var(--success)_8%,var(--surface))]',
  warning: 'text-[var(--warning)] bg-[color-mix(in_srgb,var(--warning)_8%,var(--surface))]',
  danger: 'text-[var(--danger)] bg-[color-mix(in_srgb,var(--danger)_8%,var(--surface))]',
  neutral: 'text-[var(--muted)] bg-[var(--background)]',
  accent: 'text-[var(--accent)] bg-[color-mix(in_srgb,var(--accent)_8%,var(--surface))]',
};
export const DOT: Record<string, string> = { success: 'bg-[var(--success)]', warning: 'bg-[var(--warning)]', danger: 'bg-[var(--danger)]', neutral: 'bg-[var(--muted)]', accent: 'bg-[var(--accent)]' };

export function Badge({ label, t }: { label: string; t: string }) {
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-md px-[7px] py-1 text-[10px] font-medium whitespace-nowrap ${TONE_CLS[t]}`} data-testid="dash-badge">
      <span className={`size-[7px] rounded-full ${DOT[t]}`} aria-hidden />
      {label}
    </span>
  );
}
export const IconBox = ({ icon: Icon, size = 19 }: { icon: LucideIcon; size?: number }) => (
  <span className="inline-flex size-[35px] shrink-0 items-center justify-center rounded-[9px] text-[var(--accent)] bg-[var(--cmx-icon-tile)]" aria-hidden>
    <Icon size={size} />
  </span>
);
export function NameLink({ children, onPress, label }: { children: ReactNode; onPress: () => void; label?: string }) {
  return (
    <button type="button" aria-label={label} className="text-left max-w-full hover:text-[var(--accent)] hover:underline underline-offset-[3px]" onClick={onPress}>
      {children}
    </button>
  );
}

/** Kennzahl (Original: Metric); ohne onPress als reine Anzeige, footer für eine Statusmarke */
export function Metric({ id, label, value, detail, onPress, footer, testId }: { id: string; label: string; value: ReactNode; detail: string; icon?: LucideIcon; onPress?: () => void; footer?: ReactNode; testId?: string }) {
  const body = (
    <>
      <strong className="text-sm font-semibold pr-6">{label}</strong>
      <b className="text-[32px] leading-[1.1] tabular-nums">{value}</b>
      <small className="text-xs text-[var(--muted)]">{detail}</small>
      {footer ? <span className="mt-auto pt-1">{footer}</span> : null}
    </>
  );
  return (
    <DashTile id={`metric-${id}`} label={label} hideLabel={`Kachel ${label} ausblenden`}>
      {/* gleiche Kachel wie die Modul-Dashboards (ModuleDashboard): Titel, grosse Zahl, kurze Angabe */}
      {onPress ? (
        <button type="button" className="cmx-card w-full h-full min-h-[145px] p-5 flex flex-col gap-2.5 text-left hover:border-[var(--accent)] hover:bg-[var(--default)]" onClick={onPress} data-testid={testId ?? `tile-${id}`}>
          {body}
        </button>
      ) : (
        <div className="cmx-card w-full h-full min-h-[145px] p-5 flex flex-col gap-2.5" data-testid={testId ?? `tile-${id}`}>
          {body}
        </div>
      )}
    </DashTile>
  );
}

/** Karte mit Titel und Beschreibung (Original: Panel) */
export function Panel({ id, title, description, onTitlePress, children, className = '', testId }: { id: string; title: string; description?: string; onTitlePress?: () => void; children: ReactNode; className?: string; testId?: string }) {
  return (
    <DashTile id={`panel-${id}`} label={title} className={className}>
      <section className="cmx-card p-5 min-w-0 h-full" aria-label={title} data-testid={testId ?? `panel-${id}`}>
        <header className="mb-[18px] pr-8">
          <h2 className="text-[15px] font-semibold tracking-[-0.02em]">{onTitlePress ? <NameLink onPress={onTitlePress}>{title}</NameLink> : title}</h2>
          {description ? <p className="mt-[7px] text-xs text-[var(--muted)] leading-normal">{description}</p> : null}
        </header>
        {children}
      </section>
    </DashTile>
  );
}
export const EmptyBox = ({ children }: { children: ReactNode }) => <div className="rounded-xl border border-[var(--border)] p-6 text-center text-sm text-[var(--muted)]">{children}</div>;

function Resource({ label, value, icon: Icon, progress = false }: { label: string; value: number | null | undefined; icon: LucideIcon; progress?: boolean }) {
  const v = value == null ? null : Math.max(0, Math.min(100, Math.round(value)));
  const t = v == null ? 'neutral' : progress ? 'accent' : v >= 90 ? 'danger' : v >= 70 ? 'warning' : 'success';
  return (
    <div className="py-1.5" title={v == null ? 'Keine aktuelle Messung' : `${v} %`}>
      <div className="flex items-center justify-between text-[11px] text-[var(--muted)]">
        <span className="inline-flex items-center gap-1.5">
          <Icon size={13} aria-hidden />
          {label}
        </span>
        <strong className={v == null ? 'text-[var(--muted)]' : 'text-[var(--foreground)]'}>{v == null ? '—' : `${v} %`}</strong>
      </div>
      <div className="mt-1.5 h-1.5 rounded-full bg-[var(--background)] overflow-hidden" role={v == null ? undefined : 'meter'} aria-label={v == null ? undefined : label} aria-valuenow={v ?? undefined} aria-valuemin={0} aria-valuemax={100}>
        <span className={`block h-full rounded-full ${DOT[t]}`} style={{ width: `${v ?? 0}%` }} />
      </div>
    </div>
  );
}

function Hostname({ value }: { value: string }) {
  const [copied, setCopied] = useState<'idle' | 'ok' | 'err'>('idle');
  return (
    <div className="group flex items-center gap-1.5 mt-[7px] text-[11px] text-[var(--muted)] min-w-0">
      <span className="truncate">{value || 'Kein Hostname'}</span>
      {value ? (
        <button
          type="button"
          aria-label={`Hostname ${value} kopieren`}
          title={copied === 'ok' ? 'Kopiert' : 'Hostname kopieren'}
          className="opacity-0 group-hover:opacity-100 focus:opacity-100 hover:text-[var(--accent)]"
          onClick={() =>
            navigator.clipboard.writeText(value).then(
              () => setCopied('ok'),
              () => setCopied('err'),
            )
          }
        >
          {copied === 'ok' ? <Check size={13} /> : <Copy size={13} />}
        </button>
      ) : null}
      {copied === 'err' ? <span className="text-[var(--danger)]">Kopieren nicht möglich.</span> : null}
    </div>
  );
}

function RecordTime({ label, value }: { label: string; value: string | null | undefined }) {
  const fmt = useFormat();
  return (
    <span className="inline-flex items-center gap-1.5 text-[10px] text-[var(--muted)]">
      <Clock size={12} aria-hidden />
      {label} {value ? fmt.dateTime(value) : 'nicht hinterlegt'}
    </span>
  );
}

/* ------------------------------------------------------------------------------- Daten */
interface StartData {
  servers: Server[];
  instances: Instance[];
  projects: Project[];
  contacts: Contact[];
  receipts: number;
  articles: Article[];
  files: FileRecord[];
  tickets: Ticket[];
}
function useStartData() {
  const { api, session } = useApp();
  const perms = new Set(session.user.permissions);
  const all = <T,>(p: string, svc: Svc<T>) => (perms.has(`${p}.read` as never) ? listAll(svc, {}) : Promise.resolve([] as T[]));
  return useLoad(async (): Promise<StartData> => {
    const [servers, instances, projects, contacts, receipts, articles, files, tickets] = await Promise.all([
      all('servers', api.servers),
      all('instances', api.instances),
      all('projects', api.projects),
      all('contacts', api.contacts),
      perms.has('receipts.read' as never) ? api.receipts.list({ page: 1, pageSize: 1 }).then((r) => r.total) : Promise.resolve(0),
      all('articles', api.articles),
      perms.has('files.read' as never) ? api.files.list({ ...ALL, sort: { field: 'modifiedAt', direction: 'desc' } }).then((r) => r.items) : Promise.resolve([] as FileRecord[]),
      all('tickets', api.tickets),
    ]);
    return { servers, instances, projects, contacts, receipts, articles, files, tickets };
  }, [api]);
}

/* ------------------------------------------------------------------------------- Allgemein */
function StatusChart({ servers }: { servers: Server[] }) {
  const groups = [
    { label: 'Aktiv', t: 'success', n: servers.filter((s) => s.status === 'active').length },
    { label: 'Warnung', t: 'warning', n: servers.filter((s) => s.status === 'warning').length },
    { label: 'Fehler', t: 'danger', n: servers.filter((s) => s.status === 'error').length },
  ];
  const other = servers.length - groups.reduce((s, g) => s + g.n, 0);
  if (other > 0) groups.push({ label: 'Weitere', t: 'neutral', n: other });
  const r = 59;
  const c = 2 * Math.PI * r;
  let off = 0;
  const stroke: Record<string, string> = { success: 'var(--success)', warning: 'var(--warning)', danger: 'var(--danger)', neutral: 'var(--muted)' };
  return (
    <div className="grid grid-cols-[minmax(140px,0.95fr)_minmax(115px,1fr)] items-center gap-5 min-h-[166px]">
      <svg viewBox="0 0 160 160" className="block w-full h-[170px] overflow-visible" role="img" aria-label={`${groups[0]!.n} von ${servers.length} Servern aktiv`}>
        <circle cx="80" cy="80" r={r} fill="none" stroke="var(--background)" strokeWidth="13" />
        {groups.map((g) => {
          const len = servers.length ? (g.n / servers.length) * c : 0;
          const start = off;
          off += len;
          return g.n ? <circle key={g.label} cx="80" cy="80" r={r} fill="none" stroke={stroke[g.t]} strokeWidth="13" strokeDasharray={`${Math.max(0, len - 4)} ${c}`} strokeDashoffset={-start} transform="rotate(-90 80 80)" /> : null;
        })}
        <text x="80" y="79" textAnchor="middle" fontSize="28" fontWeight="650" fill="currentColor">
          {groups[0]!.n}
          <tspan fontSize="16" fontWeight="400" fill="var(--muted)">
            {' '}
            / {servers.length}
          </tspan>
        </text>
        <text x="80" y="99" textAnchor="middle" fontSize="11" fill="var(--muted)">
          aktiv
        </text>
      </svg>
      <div className="grid gap-3 min-w-0">
        {groups.map((g) => (
          <div key={g.label} className="flex items-center gap-[9px] text-xs">
            <span className={`size-[7px] rounded-full ${DOT[g.t]}`} aria-hidden />
            <span>{g.label}</span>
            <strong className="ml-auto text-[13px] font-semibold">{g.n}</strong>
          </div>
        ))}
        <a href={href('servers', 'server')} className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--accent)]">
          Server ansehen <ArrowUpRight size={14} aria-hidden />
        </a>
      </div>
    </div>
  );
}

function General({ d, extras }: { d: StartData; extras: ReactNode }) {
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
  const groups = [
    { label: 'In Arbeit', n: projects.filter((p) => p.status === 'in_progress').length, t: 'accent' },
    { label: 'Geplant', n: projects.filter((p) => p.status === 'planned').length, t: 'neutral' },
    { label: 'Abgeschlossen', n: done, t: 'success' },
  ];
  const seg: Record<string, string> = { accent: 'bg-[var(--accent)] text-white', neutral: 'bg-[var(--border)] text-[var(--muted)]', success: 'bg-[var(--success)] text-white' };
  return (
    <>
      <div className="grid gap-4 grid-cols-2 md:grid-cols-4 2xl:grid-cols-8 mb-5" data-testid="dashboard-tiles">
        <Metric id="servers" label="Server" value={servers.length} detail={`${active(servers)} aktiv · ${servers.length - active(servers)} mit anderem Status`} icon={ServerIcon} onPress={() => go('servers', 'server')} />
        <Metric id="instances" label="Instanzen" value={instances.length} detail={`${active(instances)} aktiv · ${instances.length - active(instances)} mit anderem Status`} icon={Layers} onPress={() => go('instances', 'server')} />
        <Metric id="projects" label="Projekte" value={projects.length} detail={`${done} abgeschlossen · ${projects.length - done} offen`} icon={FolderKanban} onPress={() => go('projects', 'projects')} />
        <Metric id="contacts" label="Kontakte" value={d.contacts.length} detail="Personen und Organisationen" icon={Users} onPress={() => go('contacts', 'start')} />
        <Metric id="receipts" label="Belege" value={d.receipts} detail="Erfasste Belege und Referenzen" icon={Receipt} onPress={() => go('receipts', 'business')} />
        <Metric id="articles" label="Artikel" value={d.articles.length} detail="Artikel im Bestand" icon={Package} onPress={() => go('articles', 'business')} />
        <Metric id="files" label="Dateien" value={d.files.length} detail="Dateien in Deinen Ablagen" icon={Files} onPress={() => go('files', 'files')} />
        <Metric id="tickets" label="Tickets" value={d.tickets.length} detail="Erfasste Support-Anfragen" icon={TicketIcon} onPress={() => go('tickets', 'tickets')} />
      </div>
      <div className="grid gap-5 lg:grid-cols-2 mb-5" data-testid="overview-cards-original">
        <Panel id="status" title="Serverstatus" description="So steht Deine Infrastruktur da." onTitlePress={() => go('servers', 'server')} testId="tile-serverStatus">
          <StatusChart servers={servers} />
        </Panel>
        <Panel id="projects" title="Projekte im Blick" description={`${done} von ${projects.length} Projekten abgeschlossen.`} onTitlePress={() => go('projects', 'projects')} testId="tile-projectsOverview">
          <div className="flex flex-col gap-[7px] mt-2 mb-5">
            <strong className="text-[34px] font-semibold tracking-[-0.04em] tabular-nums">
              {progress}
              <small className="text-lg font-medium text-[var(--muted)]">%</small>
            </strong>
            <span className="text-[11px] text-[var(--muted)]">durchschnittlicher Fortschritt</span>
          </div>
          <div className="flex gap-1 h-[27px] mb-[15px] rounded-[5px] overflow-hidden bg-[var(--background)]" role="img" aria-label={groups.map((g) => `${g.label}: ${g.n}`).join(', ')}>
            {groups
              .filter((g) => g.n)
              .map((g) => (
                <span key={g.label} className={`flex items-center justify-center min-w-5 text-[11px] font-semibold ${seg[g.t]}`} style={{ flex: g.n }}>
                  {g.n}
                </span>
              ))}
          </div>
          <div className="flex flex-wrap gap-x-[15px] gap-y-[9px]">
            {groups.map((g) => (
              <span key={g.label} className="inline-flex items-center gap-[5px] text-[10px] text-[var(--muted)]">
                <i className={`size-1.5 rounded-[2px] ${DOT[g.t]}`} aria-hidden />
                {g.label}
                <strong className="font-medium text-[var(--foreground)]">{g.n}</strong>
              </span>
            ))}
          </div>
        </Panel>
        <Panel
          id="attention"
          title="Benötigt Aufmerksamkeit"
          description={attention.length ? `${attention.length} ${attention.length === 1 ? 'Eintrag fällt' : 'Einträge fallen'} auf.` : incomplete ? 'Status oder Messdaten sind noch unvollständig.' : 'Keine Warnungen in den vorhandenen Daten.'}
        >
          {attention.length ? (
            <div className="grid divide-y divide-[var(--border)]">
              {attention.slice(0, 6).map(({ row, area, kind, ram, disk }) => (
                <button key={`${area}-${row.id}`} type="button" className="flex items-center gap-[11px] py-3 text-left hover:bg-[var(--default)] rounded-md" onClick={() => go(`${area}/${row.id}`, 'server')} data-testid="attention-item">
                  <span className={`inline-flex size-[31px] items-center justify-center rounded-lg ${TONE_CLS[row.status === 'error' ? 'danger' : 'warning']}`} aria-hidden>
                    <CircleAlert size={18} />
                  </span>
                  <span className="flex-1 min-w-0 flex flex-col gap-1.5">
                    <strong className="text-xs font-semibold">{row.name}</strong>
                    <small className="text-[10px] text-[var(--muted)]">
                      {kind} · {[row.status === 'error' ? 'Fehler gemeldet' : row.status === 'warning' ? 'Warnung gemeldet' : '', (ram ?? 0) >= 90 ? `RAM ${Math.round(ram!)} %` : '', (disk ?? 0) >= 90 ? `Festplatte ${Math.round(disk!)} %` : ''].filter(Boolean).join(' · ')}
                    </small>
                  </span>
                  <ArrowUpRight size={16} className="text-[var(--muted)]" aria-hidden />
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
              <p className="mt-2 text-[11px] text-[var(--muted)]">Server und Instanzen melden keine Probleme.</p>
            </div>
          )}
        </Panel>
        <Panel id="stock" title="Dein Bestand" description="Server und Instanzen zusammengefasst.">
          <div className="grid gap-4">
            {[
              { area: 'servers', label: 'Server', n: servers.length, icon: ServerIcon },
              { area: 'instances', label: 'Instanzen', n: instances.length, icon: Layers },
            ].map((x) => (
              <div key={x.area}>
                <button type="button" className="flex w-full justify-between items-center min-h-7 text-xs" onClick={() => go(x.area, 'server')}>
                  <span className="inline-flex items-center gap-2">
                    <x.icon size={16} className="text-[var(--muted)]" aria-hidden />
                    {x.label}
                  </span>
                  <strong className="inline-flex items-center gap-2 text-[13px] font-semibold">
                    {x.n}
                    <ArrowUpRight size={14} className="text-[var(--muted)]" aria-hidden />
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
              <button key={x.p} type="button" className="flex flex-col gap-[5px] py-[7px] text-[10px] text-[var(--muted)] hover:bg-[var(--default)] rounded-md" onClick={() => go(x.p, x.m)}>
                <strong className="text-lg font-semibold text-[var(--foreground)] tracking-[-0.02em]">{x.n}</strong>
                {x.label}
              </button>
            ))}
          </div>
        </Panel>
      </div>
      {open.length ? (
        <Panel id="ongoing-projects" title="Laufende Projekte" description="Fortschritt und nächste Schritte." onTitlePress={() => go('projects', 'projects')} className="mb-5">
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
                  <footer className="flex justify-between flex-wrap gap-2 text-[10px] text-[var(--muted)] mt-3">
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

/* ------------------------------------------------------------------------------- Server, Instanzen */
const avg = (xs: (number | null)[]) => {
  const v = xs.filter((x): x is number => x != null);
  return v.length ? { value: Math.round(v.reduce((s, x) => s + x, 0) / v.length), n: v.length } : null;
};
function ServersTab({ d, filter, onFilter, onInstances }: { d: StartData; filter: string | null; onFilter: (f: string | null) => void; onInstances: (serverId: string) => void }) {
  const name = (id: string | null) => {
    const c = id ? d.contacts.find((x) => x.id === id) : undefined;
    return c ? contactListName(c) : '';
  };
  const servers = filter ? d.servers.filter((s) => name(s.contactId) === filter) : d.servers;
  const ram = avg(servers.map((s) => s.ramUsagePercent));
  const disk = avg(servers.map((s) => s.diskUsagePercent));
  const go = (p: string) => navigate(href(p, 'server'));
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-3 mb-5">
        <Metric id="servers" label="Server" value={servers.length} detail={`${servers.filter((s) => s.status === 'active').length} mit Status Aktiv`} icon={ServerIcon} onPress={() => go('servers')} />
        <Metric id="ram" label="Arbeitsspeicher belegt" value={ram ? `${ram.value} %` : '—'} detail={ram ? `Durchschnitt aus ${ram.n} von ${servers.length} Servern` : 'Keine aktuelle Messung'} icon={MemoryStick} onPress={() => go('servers')} />
        <Metric id="disk" label="Festplatte belegt" value={disk ? `${disk.value} %` : '—'} detail={disk ? `Durchschnitt aus ${disk.n} von ${servers.length} Servern` : 'Keine aktuelle Messung'} icon={HardDrive} onPress={() => go('servers')} />
      </div>
      {filter ? <ActiveFilter label={`Kontakt: ${filter}`} onClear={() => onFilter(null)} /> : null}
      <div className="grid gap-4 grid-cols-[repeat(auto-fill,minmax(min(100%,230px),1fr))] items-start">
        {servers.map((s) => {
          const n = d.instances.filter((i) => i.serverId === s.id).length;
          return (
            <DashTile key={s.id} id={`server-${s.id}`} label={s.name} transient>
              <article className="cmx-card p-[18px] min-w-0" data-testid="dash-server-card">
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
                <div className="mt-3.5 flex flex-wrap gap-x-2.5 gap-y-1.5 text-[10px] text-[var(--muted)]">
                  <span>{s.os || 'Kein Betriebssystem'}</span>
                  <span aria-hidden>·</span>
                  <span>{name(s.contactId) ? <NameLink label={`Server nach Kontakt ${name(s.contactId)} filtern`} onPress={() => onFilter(name(s.contactId))}>{name(s.contactId)}</NameLink> : 'Kein Kunde'}</span>
                </div>
                <div className="mt-3 pt-2 border-t border-[var(--border)]">
                  <Resource label="CPU" value={null} icon={Cpu} />
                  <Resource label="RAM" value={s.ramUsagePercent} icon={MemoryStick} />
                  <Resource label="Festplatte" value={s.diskUsagePercent} icon={HardDrive} />
                </div>
                <footer className="mt-3 pt-3 border-t border-[var(--border)] text-[11px] text-[var(--muted)]">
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

function InstancesTab({ d, serverId, onClear }: { d: StartData; serverId: string | null; onClear: () => void }) {
  const serverName = (id: string | null) => d.servers.find((s) => s.id === id)?.name ?? '';
  const instances = serverId ? d.instances.filter((i) => i.serverId === serverId) : d.instances;
  const go = (p: string) => navigate(href(p, 'server'));
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-3 mb-5">
        <Metric id="instances" label="Instanzen" value={instances.length} detail={serverId ? `Server: ${serverName(serverId)}` : `auf ${d.servers.length} Servern`} icon={Layers} onPress={() => go('instances')} />
        <Metric id="active" label="Aktive Instanzen" value={instances.filter((i) => i.status === 'active').length} detail={`${instances.filter((i) => i.status !== 'active').length} mit anderem Status`} icon={Activity} onPress={() => go('instances')} />
        <Metric id="plugins" label="Installierte Erweiterungen" value={0} detail="Summe der erfassten Erweiterungslisten" icon={Plug} onPress={() => go('instances')} />
      </div>
      {serverId ? <ActiveFilter label={`Server: ${serverName(serverId)}`} onClear={onClear} /> : null}
      <div className="grid gap-4 grid-cols-[repeat(auto-fill,minmax(min(100%,230px),1fr))] items-start">
        {instances.map((i) => (
          <DashTile key={i.id} id={`instance-${i.id}`} label={i.name} transient>
            <article className="cmx-card p-[18px] min-w-0" data-testid="dash-instance-card">
              <header className="flex items-center gap-[9px] mb-4 pr-8">
                <IconBox icon={Layers} />
                <span className="ml-auto">
                  <Badge label={i.status === 'unknown' ? 'Ohne aktuelle Messung' : HEALTH_TEXT[i.status]} t={tone(i.status)} />
                </span>
              </header>
              <h3 className="text-[15px] font-semibold break-words">
                <NameLink onPress={() => go(`instances/${i.id}`)}>{i.name}</NameLink>
              </h3>
              <p className="mt-[7px] text-[11px] text-[var(--muted)] break-words">{i.domain || 'Keine Domain'}</p>
              <div className="mt-2 inline-flex items-center gap-1.5 text-[10px] text-[var(--muted)]">
                <ServerIcon size={13} aria-hidden />
                {serverName(i.serverId) || 'Kein Server'}
              </div>
              {i.application ? (
                <div className="mt-2.5 flex flex-wrap gap-1.5 text-[10px]">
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
              <details className="mt-3 pt-3 border-t border-[var(--border)] text-[11px]">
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

/* ------------------------------------------------------------------------------- Kontakte, Artikel, Dateien, Tickets */
function ContactDetails({ c }: { c: Contact | null; fallback?: string }) {
  if (!c) return <span className="text-[10px] text-[var(--muted)]">Keine Kontaktdaten hinterlegt</span>;
  const ch = contactChannels(c);
  const email = ch.find((x) => x.type === 'email')?.value;
  const phone = ch.find((x) => x.type === 'phone' || x.type === 'mobile')?.value;
  return (
    <div className="flex flex-wrap gap-x-3 gap-y-1 text-[10px] text-[var(--muted)] min-w-0">
      {email ? (
        <a className="inline-flex items-center gap-1 hover:text-[var(--accent)] truncate" href={`mailto:${email}`} onClick={(e) => (e.preventDefault(), openMailCompose(email))}>
          <Mail size={12} aria-hidden />
          {email}
        </a>
      ) : null}
      {phone ? (
        <a className="inline-flex items-center gap-1 hover:text-[var(--accent)]" href={`tel:${phone.replace(/[^\d+*#,;]/g, '')}`}>
          <Phone size={12} aria-hidden />
          {phone}
        </a>
      ) : null}
      {!email && !phone ? <span>Keine Kontaktdaten hinterlegt</span> : null}
    </div>
  );
}

function ContactsTab({ d }: { d: StartData }) {
  const label = useLookupLabel();
  const fmt = useFormat();
  const today = todayIso();
  const contacts = d.contacts.filter((c) => !c.archived);
  const customers = contacts.filter((c) => c.categoryIds.some((id) => label(id).toLocaleLowerCase('de-CH') === 'kunde'));
  const birthdays = contactEvents(contacts, today).filter((e) => e.type === 'Geburtstag');
  const recent = [...contacts].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 6);
  const recentCustomers = [...customers].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 6);
  const days = (date: string) => Math.round((Date.parse(`${date}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86_400_000);
  const row = (c: Contact, extra: ReactNode) => {
    const name = contactListName(c);
    const initials = name
      .split(/\s+/)
      .map((p) => Array.from(p)[0])
      .slice(0, 2)
      .join('');
    return (
      <article key={c.id} className="flex gap-3 py-3 border-b border-[var(--border)] last:border-0 min-w-0" data-testid="dash-contact-row">
        <span className="size-8 shrink-0 rounded-lg grid place-items-center text-[11px] font-semibold text-[var(--accent)] bg-[var(--cmx-icon-tile)]" aria-hidden>
          {initials || <Users size={16} />}
        </span>
        <div className="min-w-0 flex flex-col gap-1.5">
          <h3 className="text-[13px] font-semibold">
            <NameLink onPress={() => navigate(href(`contacts/${c.id}`, 'start'))}>{name}</NameLink>
          </h3>
          <ContactDetails c={c} />
          {extra}
        </div>
      </article>
    );
  };
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-3 mb-5">
        <Metric id="contacts" label="Kontakte" value={contacts.length} detail="Menschen und Organisationen" icon={Users} onPress={() => navigate(href('contacts', 'start'))} />
        <Metric id="customers" label="Kunden" value={customers.length} detail="Kontakte mit der Kategorie Kunde" icon={Users} onPress={() => navigate(href('contacts', 'start'))} />
        <Metric id="birthdays" label="Geburtstage" value={birthdays.length} detail="Hinterlegte Geburtstage" icon={Clock} onPress={() => navigate(href('contacts', 'start'))} />
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        <Panel id="birthdays" title="Nächste Geburtstage" description="Die nächsten sechs Geburtstage." onTitlePress={() => navigate(href('contacts', 'start'))}>
          {birthdays.length ? (
            birthdays.slice(0, 6).map((e) =>
              row(
                contacts.find((c) => c.id === e.contactId)!,
                <span className="text-[10px] text-[var(--accent)]">
                  {fmt.date(e.date)} · <span className="text-[var(--muted)]">{days(e.date) === 0 ? 'Heute' : days(e.date) === 1 ? 'Morgen' : `in ${days(e.date)} Tagen`} · {e.years} Jahre</span>
                </span>,
              ),
            )
          ) : (
            <EmptyBox>Noch keine Geburtstage hinterlegt. Du kannst sie im Kontakt ergänzen.</EmptyBox>
          )}
        </Panel>
        <Panel id="recent" title="Zuletzt bearbeitete Kontakte" description="Deine sechs letzten Kontakte im Überblick." onTitlePress={() => navigate(href('contacts', 'start'))}>
          {recent.length ? recent.map((c) => row(c, <RecordTime label="Bearbeitet" value={c.updatedAt} />)) : <EmptyBox>Noch keine Kontakte vorhanden.</EmptyBox>}
        </Panel>
        <Panel id="customers" title="Kunden" description="Die sechs zuletzt bearbeiteten Kundenkontakte." onTitlePress={() => navigate(href('contacts', 'start'))}>
          {recentCustomers.length ? (
            recentCustomers.map((c) =>
              row(
                c,
                <span className="flex flex-wrap gap-1">
                  {c.categoryIds.map((id) => (
                    <span key={id} className="rounded-md bg-[var(--background)] px-1.5 py-0.5 text-[10px] text-[var(--muted)]">
                      {label(id)}
                    </span>
                  ))}
                </span>,
              ),
            )
          ) : (
            <EmptyBox>Noch keine Kundenkontakte mit Bearbeitungsdatum vorhanden.</EmptyBox>
          )}
        </Panel>
      </div>
    </>
  );
}

function RecordCard({ id, label, icon, tag, children, footer, testId }: { id: string; label: string; icon: LucideIcon; tag?: ReactNode; children: ReactNode; footer: ReactNode; testId: string }) {
  return (
    <DashTile id={id} label={label} transient>
      <article className="rounded-xl border border-[var(--border)] p-4 min-w-0 h-full flex flex-col" data-testid={testId}>
        <header className="flex items-center gap-2 mb-3 pr-8">
          <IconBox icon={icon} />
          {tag ? <span className="ml-auto">{tag}</span> : null}
        </header>
        <div className="flex-1 min-w-0">{children}</div>
        <footer className="mt-3">{footer}</footer>
      </article>
    </DashTile>
  );
}
const Dl = ({ items }: { items: [string, ReactNode, boolean?][] }) => (
  <dl className="mt-3 grid gap-2">
    {items.map(([k, v, big]) => (
      <div key={k}>
        <dt className="text-[10px] text-[var(--muted)]">{k}</dt>
        <dd className={big ? 'text-[15px] font-semibold' : 'text-xs'}>{v}</dd>
      </div>
    ))}
  </dl>
);
const Tag = ({ children }: { children: ReactNode }) => <span className="rounded-md bg-[var(--background)] px-1.5 py-0.5 text-[10px] text-[var(--muted)]">{children}</span>;

function ArticlesTab({ d }: { d: StartData }) {
  const label = useLookupLabel();
  const articles = d.articles.filter((a) => !a.archived);
  const price = (a: Article) => (a.variants.find((v) => v.isDefault) ?? a.variants[0])?.salesPrice ?? null;
  const recent = [...articles].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 6);
  const go = () => navigate(href('articles', 'business'));
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-3 mb-5">
        <Metric id="articles" label="Artikel" value={articles.length} detail="Artikel in Deinem Bestand" icon={Package} onPress={go} />
        <Metric id="categories" label="Kategorien" value={new Set(articles.flatMap((a) => a.categoryIds)).size} detail="Im Artikelstamm verwendet" icon={Layers} onPress={go} />
        <Metric id="priced" label="Mit Verkaufspreis" value={articles.filter((a) => price(a) != null).length} detail="Artikel mit hinterlegtem Preis" icon={Receipt} onPress={go} />
      </div>
      <Panel id="recent" title="Zuletzt bearbeitete Artikel" description="Die sechs zuletzt bearbeiteten Artikel." onTitlePress={go}>
        {recent.length ? (
          <div className="grid gap-4 grid-cols-[repeat(auto-fill,minmax(min(100%,220px),1fr))]">
            {recent.map((a) => {
              const v = a.variants.find((x) => x.isDefault) ?? a.variants[0];
              return (
                <RecordCard key={a.id} id={`article-${a.id}`} label={a.title} icon={Package} tag={a.categoryIds[0] ? <Tag>{label(a.categoryIds[0])}</Tag> : null} footer={<RecordTime label="Bearbeitet" value={a.updatedAt} />} testId="dash-article-card">
                  <h3 className="text-[13px] font-semibold">
                    <NameLink onPress={() => navigate(href(`articles/${a.id}`, 'business'))}>{a.title}</NameLink>
                  </h3>
                  <Dl
                    items={[
                      ['Artikelnummer', v?.number || a.number || 'Nicht hinterlegt'],
                      ['Verkaufspreis', price(a) != null ? formatMoney(price(a), a.currency) : 'Nicht hinterlegt', true],
                    ]}
                  />
                </RecordCard>
              );
            })}
          </div>
        ) : (
          <EmptyBox>Noch keine Artikel mit Bearbeitungsdatum vorhanden.</EmptyBox>
        )}
      </Panel>
    </>
  );
}

function FilesTab({ d }: { d: StartData }) {
  const label = useLookupLabel();
  const files = d.files;
  const recent = files.slice(0, 6);
  const sum = (xs: FileRecord[]) => xs.reduce((s, f) => s + (f.sizeBytes || 0), 0);
  const go = () => navigate(href('files', 'files'));
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-3 mb-5">
        <Metric id="files" label="Dateien" value={files.length} detail="Dateien in Deinen Ablagen" icon={Files} onPress={go} />
        <Metric id="recent-storage" label="Speicher der gezeigten Dateien" value={formatBytes(sum(recent))} detail={`${recent.length} ${recent.length === 1 ? 'Datei' : 'Dateien'} im Überblick`} icon={HardDrive} onPress={go} />
        <Metric id="storage" label="Gesamter Dateibestand" value={formatBytes(sum(files))} detail="Speicher aller erfassten Dateien" icon={Database} onPress={go} />
      </div>
      <Panel id="recent" title="Zuletzt geänderte Dateien" description="Die sechs zuletzt geänderten Dateien." onTitlePress={go} testId="tile-recentFiles">
        {recent.length ? (
          <div className="grid gap-4 grid-cols-[repeat(auto-fill,minmax(min(100%,200px),1fr))]">
            {recent.map((f) => (
              <RecordCard key={f.id} id={`file-${f.id}`} label={f.name} icon={FileText} tag={<Tag>{f.mimeType.split('/')[1]?.toUpperCase() ?? f.mimeType}</Tag>} footer={<RecordTime label="Geändert" value={f.modifiedAt} />} testId="dash-file-card">
                {f.previewUrl && f.mimeType.startsWith('image/') ? <img className="mb-2 h-24 w-full rounded-lg object-cover bg-[var(--background)]" src={f.previewUrl} alt="" loading="lazy" /> : null}
                <h3 className="text-[13px] font-semibold break-words">
                  <NameLink onPress={go}>{f.name}</NameLink>
                </h3>
                <Dl items={[['Grösse', formatBytes(f.sizeBytes)]]} />
                {f.tagIds.length ? (
                  <div className="mt-2 flex flex-wrap gap-1">
                    {f.tagIds.map((t) => (
                      <Tag key={t}>{label(t)}</Tag>
                    ))}
                  </div>
                ) : null}
              </RecordCard>
            ))}
          </div>
        ) : (
          <EmptyBox>Noch keine Dateien mit einem Zeitpunkt vorhanden.</EmptyBox>
        )}
      </Panel>
    </>
  );
}

function TicketsTab({ d }: { d: StartData }) {
  const open = d.tickets.filter((t) => t.status !== 'closed');
  const recent = [...open].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 6);
  const contact = (id: string | null) => (id ? d.contacts.find((c) => c.id === id) ?? null : null);
  const go = () => navigate(href('tickets', 'tickets'));
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-3 mb-5">
        <Metric id="open" label="Offene Tickets" value={open.length} detail="Noch nicht abgeschlossene Vorgänge" icon={TicketIcon} onPress={go} />
        <Metric id="with-contact" label="Mit Kontakt" value={open.filter((t) => t.contactId).length} detail="Offene Tickets mit Kontaktdaten" icon={Users} onPress={go} />
        <Metric id="with-attachment" label="Mit Anhang" value={open.filter((t) => t.fileIds.length).length} detail="Offene Tickets mit einer Datei" icon={Paperclip} onPress={go} />
      </div>
      <Panel id="recent" title="Neueste offene Tickets" description="Die sechs zuletzt erstellten offenen Vorgänge." onTitlePress={go}>
        {recent.length ? (
          <div className="grid gap-4 grid-cols-[repeat(auto-fill,minmax(min(100%,200px),1fr))]">
            {recent.map((t) => {
              const c = contact(t.contactId);
              return (
                <RecordCard key={t.id} id={`ticket-${t.id}`} label={t.subject} icon={TicketIcon} tag={<Badge label={TICKET_STATUS_TEXT[t.status]} t="neutral" />} footer={<RecordTime label="Erstellt" value={t.createdAt} />} testId="dash-ticket-card">
                  <h3 className="text-[13px] font-semibold break-words">
                    <NameLink onPress={() => navigate(href(`tickets/${t.id}`, 'tickets'))}>{t.subject}</NameLink>
                  </h3>
                  {t.description ? <p className="mt-2 text-[11px] text-[var(--muted)] line-clamp-3">{t.description.replace(/<[^>]*>/g, ' ')}</p> : null}
                  <div className="mt-3 pt-3 border-t border-[var(--border)] grid gap-1">
                    <span className="inline-flex items-center gap-1.5 text-[10px] text-[var(--muted)]">
                      <Users size={13} aria-hidden />
                      Kontakt
                    </span>
                    {c ? (
                      <span className="text-xs font-semibold">
                        <NameLink onPress={() => navigate(href(`contacts/${c.id}`, 'start'))}>{contactListName(c)}</NameLink>
                      </span>
                    ) : (
                      <strong className="text-xs">Kein Kontakt zugeordnet</strong>
                    )}
                    <ContactDetails c={c} />
                  </div>
                  {t.fileIds.length ? (
                    <span className="mt-2 inline-flex items-center gap-1.5 text-[10px] text-[var(--muted)]">
                      <Paperclip size={13} aria-hidden />
                      {t.fileIds.length} {t.fileIds.length === 1 ? 'Anhang' : 'Anhänge'}
                    </span>
                  ) : null}
                </RecordCard>
              );
            })}
          </div>
        ) : (
          <EmptyBox>{open.length ? 'Offene Tickets haben noch kein gültiges Erstellungsdatum.' : 'Keine offenen Tickets. Alles erledigt.'}</EmptyBox>
        )}
      </Panel>
    </>
  );
}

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
  const { api } = useApp();
  const can = useCan();
  const areas = mod.items.filter((i) => !i.external).map((i) => ({ ...i, area: areaOf(i.path) })).filter((i) => i.area !== 'dashboard' && i.area !== 'websites');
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
