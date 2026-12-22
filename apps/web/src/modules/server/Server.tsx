import { isApiError, isWordPress, type WpOverview, WEBSITE_APPLICATION, MONITORING_ERROR_TEXT, parsePublicSshKey, snippetExecutable, type MonitoringStatus, type HealthStatus, type Instance, type InstanceInput, type Server, type ServerInput, type Snippet, type SnippetInput, type SnippetScope, type SshPublicKey } from '@cmx/contracts';
import {
  ActionMenu,
  Activity,
  Boxes,
  ExternalLink,
  Play,
  Server as ServerIcon,
  Button,
  Copy,
  Dialog,
  EditorHeader,
  ErrorState,
  Eye,
  FileDropArea,
  ForbiddenState,
  FormGrid,
  LoadingState,
  MiniProgress,
  notify,
  NumberField,
  PageHeader,
  SectionCard,
  SelectField,
  SimulatedBadge,
  useFormat,
  StatusChip,
  TextArea,
  TextField,
  Terminal,
  IconButton,
  type ColumnDef,
  type Tone, Globe, Users, LogIn, CircleArrowUp, FileText,
} from '@cmx/core';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useApp, useCan } from '../../app/context';
import { OverviewLockButton } from '../../app/dashboard-config';
import { errorMessage, useDraftBaseline, useLoad } from '../../app/hooks';
import { href, leaveGuard, navigate, useRoute } from '../../app/router';
import { ContactField, TagsField, useContactOptions, useCreateLookup, UserField } from '../shared/fields';
import { defaultOverviewTiles, statTile, useModuleOverview, type OverviewTileDef, type StatValue } from '../shared/ModuleOverview';
import { InstanceHostingCard, ServerHostingCard } from './Hosting';
import { LinkedCredentialsCard, MonitoringCard, ReachabilityCard, ServerInstancesCard, ServerSiteBackupsCard, ServerTicketsCard, SshKeysCard } from './ServerCards';
import { ResourceListPage } from '../shared/ResourceListPage';
import { useEditor } from '../shared/useEditor';
import { EditorActions } from '../shared/EditorActions';
import { EditorAside } from '../shared/EditorAside';
import { AiCard } from '../shared/AiCard';
import { CopyField } from '../shared/CopyField';
import { ExecutionsCard, SshButton, useTerminalAllowed } from './Terminal';
import { CmxAccessCard } from './CmxAccess';
import { WebsiteCards } from './Websites';
import { WebsiteFormsCard } from './WebsiteForms';
import { HostSecurityCard, SiteSecurityCard } from './HostSecurity';
import { downloadWordPressReport, openWordPressLogin, WordPressCards } from './WordPress';
import { NotesCard } from '../shared/NotesCard';
import { LightTextField } from '../shared/RichTextField';

export const HEALTH: Record<HealthStatus, { label: string; tone: Tone }> = {
  active: { label: 'Aktiv', tone: 'success' },
  warning: { label: 'Warnung', tone: 'warning' },
  error: { label: 'Fehler', tone: 'danger' },
  unknown: { label: 'Unbekannt', tone: 'neutral' },
};
/** Tags als kleine Chips in Listen */
const TagChips = ({ tags }: { tags?: string[] }) => <span className="flex flex-wrap gap-1">{(tags ?? []).map((t) => <StatusChip key={t} tone="neutral">{t}</StatusChip>)}</span>;
const healthOptions = Object.entries(HEALTH).map(([value, h]) => ({ value: value as HealthStatus, label: h.label }));

/**
 * Status direkt in der Liste ändern (Server und Instanzen, 15.12.2026): Klick auf den Status öffnet die Auswahl,
 * gespeichert wird der ganze Datensatz mit Versionsprüfung.
 */
function HealthStatusCell<T extends { id: string; version: number; status: HealthStatus; name: string }>({ rec, save, write, onSaved }: { rec: T; save: (cmd: { id: string; expectedVersion: number; data: never }) => Promise<unknown>; write: boolean; onSaved: () => void }) {
  const chip = <StatusChip tone={HEALTH[rec.status].tone}>{HEALTH[rec.status].label}</StatusChip>;
  if (!write) return chip;
  const change = async (status: HealthStatus) => {
    try {
      const { id, version, createdAt: _c, updatedAt: _u, createdBy: _cb, updatedBy: _ub, deletedAt: _d, archived: _a, ...rest } = rec as unknown as Record<string, unknown> & { id: string; version: number };
      await save({ id, expectedVersion: version, data: { ...rest, status } as never });
      notify.success('Status geändert', `${rec.name}: ${HEALTH[status].label}`);
      onSaved();
    } catch (e) {
      notify.error('Status nicht geändert', errorMessage(e));
    }
  };
  return (
    <span onClick={(e) => e.stopPropagation()} className="inline-flex">
      <ActionMenu
        label={`Status von „${rec.name}“ ändern`}
        trigger={<span className="inline-flex items-center">{chip}</span>}
        triggerClassName="inline-flex items-center rounded-lg px-1 py-0.5 hover:bg-[var(--default)] cursor-pointer"
        testId="status-menu"
        actions={healthOptions.map((o) => ({ key: o.value, label: o.label, isDisabled: o.value === rec.status, onAction: () => void change(o.value) }))}
      />
    </span>
  );
}

export function ServersList() {
  const { api } = useApp();
  const can = useCan();
  const [tick, setTick] = useState(0);
  const route = useRoute();
  const mod = route.params.get('module') ?? 'server';
  const contacts = useContactOptions();
  const columns: ColumnDef<Server>[] = [
    // Original CMX One 1.17.39 (apps/server Collection.tsx): Name, Hostname / IP, Status, RAM, Festplatte, Betriebssystem, Kunde / Organisation
    { key: 'name', label: 'Name', width: 200, primary: true, render: (s) => s.name },
    { key: 'hostname', label: 'Hostname / IP', width: 180, render: (s) => s.hostname },
    { key: 'status', label: 'Status', width: 150, filter: 'select', filterOptions: healthOptions.map((o) => ({ value: o.label, label: o.label })), render: (s) => <HealthStatusCell rec={s} save={(c) => api.servers.save(c)} write={can('servers.write')} onSaved={() => setTick((t) => t + 1)} /> },
    { key: 'ram', label: 'RAM', width: 150, filter: 'none', render: (s) => <MiniProgress value={s.ramUsagePercent} label={`RAM ${s.name}`} /> },
    { key: 'disk', label: 'Festplatte', width: 150, filter: 'none', render: (s) => <MiniProgress value={s.diskUsagePercent} label={`Festplatte ${s.name}`} /> },
    { key: 'os', label: 'Betriebssystem', width: 170, render: (s) => s.os },
    { key: 'provider', label: 'Provider', width: 150, render: (s) => s.provider },
    { key: 'customer', label: 'Kunde / Organisation', width: 190, render: (s) => contacts.find((c) => c.value === s.contactId)?.label ?? '' },
    { key: 'tags', label: 'Tags', width: 150, sortable: false, render: (s) => <TagChips tags={s.tags} /> },
    { key: 'ipAddress', label: 'Öffentliche IP', width: 150, defaultVisible: false, render: (s) => s.ipAddress },
  ];
  return (
    <ResourceListPage<Server>
      reloadKey={tick}
      listKey="servers"
      pageKey="servers"
      perm="servers"
      entity="server"
      backup="servers"
      service={api.servers}
      columns={columns}
      rowLabel={(s) => s.name}
      defaultSort={{ field: 'name', direction: 'asc' }}
      onOpen={(s) => navigate(href(`servers/${s.id}`, mod))}
      onNew={() => navigate(href('servers/new', mod))}
      overview={(defaults) => [...defaults, usageTile]}
    />
  );
}

/** Inhalt der Kachel „Auslastung“ (Regel 103): Herkunft der Messwerte in der Liste – Beszel (Zuordnung, Stand, Fehler) bzw. Testdaten */
export function usageStat(st: MonitoringStatus, dateTime: (iso: string) => string): StatValue {
  const testId = 'servers-kpi-usage';
  const b = st.beszel;
  if (!b.configured) {
    return {
      value: '–',
      hint: st.simulated ? <SimulatedBadge>Auslastung aus simulierter Überwachung (Beszel-Anbindung folgt)</SimulatedBadge> : 'Beszel ist noch nicht angebunden – Auslastung ohne Messwerte.',
      testId,
    };
  }
  const at = b.lastOkAt ? dateTime(b.lastOkAt) : '';
  if (b.errorCode) {
    return {
      value: 'Fehler',
      hint: (
        <>
          <span className="block text-[var(--danger)]">Beszel: {MONITORING_ERROR_TEXT[b.errorCode] ?? b.errorCode}</span>
          {at ? <span className="block">Letzte Werte <span className="whitespace-nowrap">{at}</span></span> : null}
        </>
      ),
      tone: 'danger',
      testId,
    };
  }
  return {
    value: `${b.matched} von ${b.total}`,
    hint: (
      <>
        <span className="block">Systemen zugeordnet · Beszel</span>
        {at ? <span className="block whitespace-nowrap">Stand {at}</span> : null}
      </>
    ),
    testId,
  };
}
const usageTile: OverviewTileDef = statTile('usage', 'Auslastung', () => {
  const { api } = useApp();
  const fmt = useFormat();
  const { value, status, error } = useLoad(() => api.monitoring.status(), [api]);
  if (value) return usageStat(value, fmt.dateTime);
  return status === 'loading' ? null : { value: '–', hint: error };
});

/** Auswahl aus einer Nachschlagetabelle, gespeichert wird die Bezeichnung (Server: Provider, Betriebssystem; 15.12.2026) */
function LabelLookupSelect({ label, type, value, onChange, disabled, testId }: { label: string; type: 'server.provider' | 'server.os'; value: string; onChange: (v: string) => void; disabled?: boolean; testId?: string }) {
  const { lookups } = useApp();
  const createLookup = useCreateLookup();
  const list = lookups.filter((l) => l.type === type && l.active).sort((a, b) => a.sortOrder - b.sortOrder || a.label.localeCompare(b.label, 'de-CH'));
  return (
    <SelectField
      searchable
      label={label}
      value={value || null}
      onChange={(v) => onChange(v ?? '')}
      options={[...list.map((l) => ({ value: l.label, label: l.label })), ...(value && !list.some((l) => l.label === value) ? [{ value, label: value }] : [])]}
      isDisabled={disabled}
      onCreate={disabled ? undefined : createLookup(type, 'label')}
      data-testid={testId}
    />
  );
}

export function ServerEditor({ id }: { id: string }) {
  const { api, session } = useApp();
  const can = useCan();
  const route = useRoute();
  const mod = route.params.get('module') ?? 'server';
  const [keys, setKeys] = useState<SshPublicKey[]>([]);
  useEffect(() => {
    api.sshKeys.list({ page: 1, pageSize: 200 }).then((r) => setKeys(r.items), () => undefined);
  }, [api]);
  const ed = useEditor<Server, ServerInput>(api.servers, id, () => ({ name: '', status: 'unknown', hostname: '', ipAddress: '', os: 'Ubuntu 24.04 LTS', ramUsagePercent: null, diskUsagePercent: null, contactId: null, sshKeyIds: [], notes: '', responsibleUserId: session.user.id, sshPort: 22, sshUser: '', provider: '', tags: [] }));
  const ro = !can('servers.write');
  const isAdmin = session.user.role === 'admin';
  const [runs, setRuns] = useState(0);
  const back = () => navigate(href('servers', mod));
  if (ed.status === 'loading') return <LoadingState />;
  if (ed.status === 'forbidden') return <ForbiddenState what="diesen Server" />;
  if (ed.status === 'error') return <ErrorState message={ed.loadError} onRetry={ed.reload} />;
  const d = ed.draft;
  const set = ed.update;
  return (
    <div className="pb-6" data-testid="server-editor">
      <EditorHeader
        title={d.name || 'Neuer Server'}
        subtitle={d.hostname}
        onAdd={ro ? undefined : ed.isNew ? ed.reset : () => navigate(href('servers/new', mod), { force: true })}
        addLabel="Server: neu anlegen"
        extraActions={
          <EditorActions
            record={ed.record}
            noun="Server"
            readOnly={ro}
            canDelete={can('servers.delete')}
            dirty={ed.dirty}
            actions={
              <>
                {ed.record ? <SshButton kind="server" id={ed.record.id} name={ed.record.name} iconOnly isDisabled={ed.dirty} onExecuted={() => setRuns((n) => n + 1)} /> : null}
                {can('instances.write') ? <IconButton icon={Boxes} label="Instanz auf diesem Server anlegen" isDisabled={!ed.record || ed.dirty} onPress={() => navigate(href('instances/new', mod, { server: ed.record!.id }))} data-testid="server-new-instance" /> : null}
                {isAdmin ? <IconButton icon={Activity} label="Im Monitor öffnen (Beszel)" isDisabled={!ed.record} onPress={() => navigate(href('monitoring/beszel', 'monitoring'))} data-testid="server-monitor" /> : null}
              </>
            }
            onDuplicate={(rid) => api.servers.duplicate(rid)}
            onArchive={(rid, a) => api.servers.setArchived(rid, a)}
            onRemove={(rid, v) => api.servers.remove(rid, v)}
            onDuplicated={(nid) => navigate(href(`servers/${nid}`, mod))}
            onDone={back}
            testIdPrefix="server"
          />
        }
        dirty={ed.dirty}
        onBack={back}
        onCancel={() => (ed.dirty ? ed.reset() : back())}
        onSave={ro ? undefined : async () => {
          const s = await ed.save();
          if (s && ed.isNew) navigate(href(`servers/${s.id}`, mod), { replace: true });
        }}
        saving={ed.saving}
      />
      <div className="grid gap-4 xl:grid-cols-[1fr_360px] items-start">
        <div className="space-y-4">
          {/* Original CMX One 1.17.39 (apps/server Editor.tsx): Name; Kunde / Organisation, Hostname / IP, Öffentliche IP; SSH-Port, SSH-Benutzer, Betriebssystem; Notizen */}
          <SectionCard title="Server" icon={ServerIcon}>
            <TextField label="Name" required value={d.name} onChange={(v) => set({ name: v })} error={ed.fieldErrors.name} disabled={ro} data-testid="field-name" />
            <FormGrid cols={3} className="mt-3">
              <ContactField label="Kunde / Organisation" value={d.contactId} onChange={(v) => set({ contactId: v })} disabled={ro} testId="field-contact" />
              <TextField label="Hostname / IP" value={d.hostname} onChange={(v) => set({ hostname: v })} disabled={ro} />
              <TextField label="Öffentliche IP" value={d.ipAddress} onChange={(v) => set({ ipAddress: v })} disabled={ro} />
              <NumberField label="SSH-Port" value={d.sshPort} onChange={(v) => set({ sshPort: v ?? 22 })} error={ed.fieldErrors.sshPort} disabled={ro} data-testid="field-sshPort" />
              <TextField label="SSH-Benutzer" value={d.sshUser} onChange={(v) => set({ sshUser: v.trim() })} error={ed.fieldErrors.sshUser} disabled={ro} hint="Anmeldung und Schlüssel verwaltet Termix." data-testid="field-sshUser" />
              <LabelLookupSelect label="Betriebssystem" type="server.os" value={d.os} onChange={(v) => set({ os: v })} disabled={ro} testId="field-os" />
              <LabelLookupSelect label="Provider" type="server.provider" value={d.provider ?? ''} onChange={(v) => set({ provider: v })} disabled={ro} testId="field-provider" />
              <SelectField label="Status" required value={d.status} onChange={(v) => v && set({ status: v })} options={healthOptions} isDisabled={ro} />
              <TagsField value={d.tags} onChange={(tags) => set({ tags })} disabled={ro} testId="field-tags" />
            </FormGrid>
            <LightTextField label="Notizen" className="mt-3" rows={4} value={d.notes} onChange={(v) => set({ notes: v })} disabled={ro} />
          </SectionCard>
          {/* G32: Monitoring nur lesend (Beszel) */}
          {ed.record ? <MonitoringCard serverId={ed.record.id} reloadKey={ed.record.version} /> : null}
          {ed.record ? <ServerInstancesCard serverId={ed.record.id} mod={mod} /> : null}
          {ed.record ? <ServerSiteBackupsCard serverId={ed.record.id} mod={mod} /> : null}
          {ed.record ? <ServerTicketsCard serverId={ed.record.id} /> : null}
          {/* Notizen wie bei Kontakten (17.12.2026); Aktionen am Server (Reparaturen, Doctor) legt CMX hier selbst ab */}
          <NotesCard notes={d.noteEntries ?? []} onChange={(noteEntries) => set({ noteEntries })} pending={ed.pending} setPending={ed.setPending} disabled={ro} origin={`Server „${d.name}“`} serverId={ed.record?.id ?? null} />
        </div>
        <EditorAside>
          <SectionCard title="Zuständig" icon={Users}>
            <UserField label="Verantwortlich" value={d.responsibleUserId} onChange={(v) => set({ responsibleUserId: v })} disabled={ro} />
          </SectionCard>
          <SshKeysCard keys={keys} value={d.sshKeyIds} onChange={(ids) => set({ sshKeyIds: ids })} disabled={ro} />
          {ed.record ? <LinkedCredentialsCard serverId={ed.record.id} mod={mod} /> : null}
          {ed.record ? <CmxAccessCard serverId={ed.record.id} dirty={ed.dirty} hostname={ed.record.hostname} ipAddress={ed.record.ipAddress} sshPort={ed.record.sshPort} /> : null}
          {/* Hosting und Aktionen in der rechten Spalte (Entscheid 17.12.2026) */}
          {ed.record ? <ServerHostingCard serverId={ed.record.id} name={ed.record.name} hostname={ed.record.hostname} ipAddress={ed.record.ipAddress} sshPort={ed.record.sshPort} sshUser={ed.record.sshUser} dirty={ed.dirty} onReady={() => (ed.dirty ? undefined : void ed.reload())} /> : null}
          <SectionCard title="Aktionen" icon={Terminal} actions={<SimulatedBadge />}>
            <p className="text-sm text-[var(--muted)] mb-3">Serveraktionen (Neustart, Updates) laufen künftig ausschliesslich serverseitig, berechtigt und protokolliert. Snippets: Terminal-Symbol oben.</p>
            <div className="flex flex-wrap gap-2">
              {['Neustart', 'Updates prüfen'].map((a) => (
                <Button key={a} isDisabled={ro || ed.isNew} onPress={() => notify.info(`„${a}“ ist simuliert`, 'Keine Verbindung zu echten Servern in der Frontend Edition.')}>
                  {a}
                </Button>
              ))}
            </div>
          </SectionCard>
          {ed.record ? <HostSecurityCard serverId={ed.record.id} dirty={ed.dirty} onChanged={() => (ed.dirty ? undefined : void ed.reload())} /> : null}
          {ed.record ? <ExecutionsCard kind="server" id={ed.record.id} reloadKey={runs} /> : null}
          {ed.record ? <AiCard task="server" targetId={ed.record.id} /> : null}
        </EditorAside>
      </div>
    </div>
  );
}

export function InstancesList() {
  const { api } = useApp();
  const can = useCan();
  const [tick, setTick] = useState(0);
  const route = useRoute();
  const mod = route.params.get('module') ?? 'server';
  const contacts = useContactOptions();
  const [servers, setServers] = useState<Server[]>([]);
  useEffect(() => {
    api.servers.list({ page: 1, pageSize: 500 }).then((r) => setServers(r.items), () => undefined);
  }, [api]);
  const columns: ColumnDef<Instance>[] = [
    // Original CMX One 1.17.39 (apps/server Collection.tsx): Name, Server, Status, Instanztyp, Kunde / Organisation, Domain, URL, Tags,
    // Installierte Version (WordPress-Messwerte entfernt, Entscheid 07.12.2026)
    { key: 'name', label: 'Name', width: 200, primary: true, render: (s) => s.name },
    { key: 'server', label: 'Server', width: 160, render: (s) => servers.find((x) => x.id === s.serverId)?.name ?? '' },
    { key: 'status', label: 'Status', width: 150, filter: 'select', filterOptions: healthOptions.map((o) => ({ value: o.label, label: o.label })), render: (s) => <HealthStatusCell rec={s} save={(c) => api.instances.save(c)} write={can('instances.write')} onSaved={() => setTick((t) => t + 1)} /> },
    { key: 'application', label: 'Instanztyp', width: 150, render: (s) => s.application },
    { key: 'customer', label: 'Kunde / Organisation', width: 190, render: (s) => contacts.find((c) => c.value === s.contactId)?.label ?? '–' },
    { key: 'domain', label: 'Domain', width: 220, render: (s) => s.domain },
    { key: 'url', label: 'URL', width: 220, render: (s) => (s.url ? <a href={s.url} target="_blank" rel="noopener noreferrer" className="text-[var(--accent)] hover:underline" onClick={(e) => e.stopPropagation()}>{s.url}</a> : '') },
    { key: 'tags', label: 'Tags', width: 150, sortable: false, render: (s) => <TagChips tags={s.tags} /> },
    { key: 'appVersion', label: 'Installierte Version', width: 150, render: (s) => s.appVersion },
  ];
  return (
    <ResourceListPage<Instance>
      reloadKey={tick}
      listKey="instances"
      pageKey="instances"
      perm="instances"
      entity="instance"
      backup="instances"
      service={api.instances}
      columns={columns}
      rowLabel={(s) => s.name}
      defaultSort={{ field: 'name', direction: 'asc' }}
      onOpen={(s) => navigate(href(`instances/${s.id}`, mod))}
      onNew={() => navigate(href('instances/new', mod))}
      overview={(defaults) => [...defaults, ...wpTiles]}
    />
  );
}

/** WordPress-Wartung (20.12.2026): je Kennzahl eine Kachel über der Instanzliste (Regel 31) */
const wpOverviewStat = (pick: (o: WpOverview) => StatValue) => () => {
  const { api } = useApp();
  const { value } = useLoad(() => api.wordpress.overview(), [api]);
  return value ? pick(value) : null;
};
const wpTiles: OverviewTileDef[] = [
  statTile('wp-vulns', 'Sicherheitslücken', wpOverviewStat((o) => ({ value: o.vulnerabilities, hint: o.vulnerabilities ? `in ${o.vulnerable} von ${o.sites} WordPress-Websites` : `${o.sites} WordPress-Websites geprüft`, tone: o.vulnerabilities ? 'danger' : undefined, testId: 'instances-kpi-wp-vulns' }))),
  statTile('wp-updates', 'Updates offen', wpOverviewStat((o) => ({ value: o.updates, hint: 'WordPress, Plugins und Themes', testId: 'instances-kpi-wp-updates' }))),
];

export function InstanceEditor({ id }: { id: string }) {
  const { api, session, lookups } = useApp();
  const createLookup = useCreateLookup();
  const can = useCan();
  const route = useRoute();
  const mod = route.params.get('module') ?? 'server';
  const [servers, setServers] = useState<Server[]>([]);
  useEffect(() => {
    api.servers.list({ page: 1, pageSize: 500 }).then((r) => setServers(r.items), () => undefined);
  }, [api]);
  const ed = useEditor<Instance, InstanceInput>(api.instances, id, () => ({ name: '', status: 'unknown', serverId: route.params.get('server'), domain: '', application: '', appVersion: '', contactId: null, notes: '', responsibleUserId: session.user.id, installPath: '', url: '', tags: [] }));
  // Hosting (16.12.2026): Für Astro und WordPress nur Server mit Status „Bereit“, die den Typ in den capabilities haben
  const hostingType = ['astro', 'wordpress'].includes((ed.draft?.application ?? '').trim().toLowerCase()) ? ed.draft.application : '';
  const [readyServers, setReadyServers] = useState<{ id: string; name: string }[] | null>(null);
  useEffect(() => {
    if (!hostingType) return setReadyServers(null);
    let alive = true;
    api.hosting.readyServers(hostingType).then((r) => alive && setReadyServers(r), () => alive && setReadyServers(null));
    return () => {
      alive = false;
    };
  }, [api, hostingType]);
  const serverOptions = (readyServers ?? servers).map((s) => ({ value: s.id, label: s.name }));
  if (readyServers && ed.draft?.serverId && !readyServers.some((s) => s.id === ed.draft.serverId)) {
    const cur = servers.find((s) => s.id === ed.draft.serverId);
    if (cur) serverOptions.push({ value: cur.id, label: `${cur.name} (nicht bereit)` });
  }
  const ro = !can('instances.write');
  const isAdmin = session.user.role === 'admin';
  const [runs, setRuns] = useState(0);
  // WordPress-Wartung (20.12.2026): Aktionen in der Aktionsleiste, Auswahl der Updates im Dialog der Karte
  const [wpUpdate, setWpUpdate] = useState(false);
  const [wpBusy, setWpBusy] = useState('');
  // Entscheid 14.12.2026: Websites sind Instanzen vom Typ „Astro“ – neue Astro-Instanz legt beim Speichern auch das Repo an
  const [createKey] = useState(() => crypto.randomUUID());
  const [creatingSite, setCreatingSite] = useState(false);
  const back = () => navigate(href('instances', mod));
  // Fehler der Website-Anlage am Feld (Name, Domain), damit klar ist, was fehlt (17.12.2026)
  const [siteErrors, setSiteErrors] = useState<Record<string, string>>({});
  const createWebsite = async () => {
    const x = ed.draft;
    setCreatingSite(true);
    setSiteErrors({});
    // Server noch nicht bereit: kein Hindernis fürs Speichern, nur Hinweis (ausgeliefert wird erst nach „Server vorbereiten“)
    const notReady = !!(readyServers && x.serverId && !readyServers.some((r) => r.id === x.serverId));
    const readyHint = notReady ? 'Der gewählte Server ist noch nicht bereit – im Server-Editor „Server vorbereiten“.' : undefined;
    try {
      const w = await api.websites.create({ name: x.name, domain: x.domain, contactId: x.contactId, serverId: x.serverId }, createKey);
      if (w.repoError) notify.error('Website angelegt, Repo fehlt', w.repoError);
      else notify.success('Website angelegt', [w.repo ? `Repo ${w.repo.owner}/${w.repo.name} aus der Vorlage erstellt.` : '', readyHint ?? ''].filter(Boolean).join(' ') || undefined);
      leaveGuard.markSaved();
      navigate(href(`instances/${w.instanceId}`, mod), { replace: true });
    } catch (e) {
      const errs = isApiError(e) ? e.fieldErrors : [];
      setSiteErrors(Object.fromEntries(errs.map((f) => [f.field, f.message])));
      const reasons = errs.length ? errs.map((f) => f.message).join(' ') : errorMessage(e);
      // Ohne Name lässt sich gar nichts speichern; sonst die Instanz trotzdem sichern und die Website später nachholen
      if (!x.name.trim()) {
        notify.error('Nicht gespeichert', [reasons, readyHint].filter(Boolean).join(' '));
        return;
      }
      const saved = await ed.save();
      if (saved) {
        notify.warning('Instanz gespeichert, Website noch nicht angelegt', `${reasons} Im Instanz-Editor unter „Website“ nachholen.`);
        navigate(href(`instances/${saved.id}`, mod), { replace: true });
      }
    } finally {
      setCreatingSite(false);
    }
  };
  if (ed.status === 'loading') return <LoadingState />;
  if (ed.status === 'forbidden') return <ForbiddenState what="diese Instanz" />;
  if (ed.status === 'error') return <ErrorState message={ed.loadError} onRetry={ed.reload} />;
  const d = ed.draft;
  const set = ed.update;
  // Vorschläge aus der Domain (Reiny 17.12.2026): Installationsverzeichnis und URL folgen der Domain, solange man sie nicht selbst überschrieben hat
  const setDomain = (domain: string) => {
    const cur = ed.draft;
    if (!cur) return;
    const patch: Partial<InstanceInput> = { domain };
    if (!cur.installPath || cur.installPath === suggestedInstallPath(cur.domain, cur.application)) patch.installPath = suggestedInstallPath(domain, cur.application);
    if (!cur.url || cur.url === suggestedUrl(cur.domain)) patch.url = suggestedUrl(domain);
    set(patch);
  };
  const setApplication = (application: string) => {
    const cur = ed.draft;
    if (!cur) return;
    const patch: Partial<InstanceInput> = { application };
    if (cur.installPath && cur.installPath === suggestedInstallPath(cur.domain, cur.application)) patch.installPath = suggestedInstallPath(cur.domain, application);
    set(patch);
  };
  // „Website öffnen“: URL der Instanz, sonst die Domain (gespeicherter Stand)
  const wp = !!ed.record && isWordPress(ed.record.application);
  const siteUrl = ed.record ? (ed.record.url.trim() || (ed.record.domain.trim() ? `https://${ed.record.domain.trim()}` : '')) || null : null;
  return (
    <div className="pb-6" data-testid="instance-editor">
      <EditorHeader
        title={d.name || 'Neue Instanz'}
        subtitle={d.domain}
        onAdd={ro ? undefined : ed.isNew ? ed.reset : () => navigate(href('instances/new', mod), { force: true })}
        addLabel="Instanz: neu anlegen"
        extraActions={
          <EditorActions
            record={ed.record}
            noun="Instanz"
            readOnly={ro}
            canDelete={can('instances.delete')}
            dirty={ed.dirty}
            actions={
              <>
                {ed.record?.serverId ? <SshButton kind="instance" id={ed.record.id} name={ed.record.name} iconOnly isDisabled={ed.dirty} onExecuted={() => setRuns((n) => n + 1)} /> : null}
                <IconButton icon={ExternalLink} label="Website öffnen" isDisabled={!siteUrl} onPress={() => window.open(siteUrl!, '_blank', 'noopener,noreferrer')} data-testid="instance-open-site" />
                {isAdmin ? <IconButton icon={Activity} label="Im Monitor öffnen (Uptime Kuma)" isDisabled={!ed.record} onPress={() => navigate(href('monitoring/uptime-kuma', 'monitoring'))} data-testid="instance-monitor" /> : null}
                {isAdmin && wp ? (
                  <>
                    <IconButton icon={LogIn} label="Im WordPress anmelden" isDisabled={ed.dirty || !!wpBusy} onPress={() => (setWpBusy('login'), void openWordPressLogin(api, ed.record!.id).finally(() => setWpBusy('')))} data-testid="instance-wp-login" />
                    <IconButton icon={CircleArrowUp} label="Sichere Updates …" isDisabled={ed.dirty} onPress={() => setWpUpdate(true)} data-testid="instance-wp-update" />
                    <IconButton icon={FileText} label="Bericht als PDF" isDisabled={ed.dirty || !!wpBusy} onPress={() => (setWpBusy('report'), void downloadWordPressReport(api, ed.record!.id, ed.record!.domain).finally(() => setWpBusy('')))} data-testid="instance-wp-report" />
                  </>
                ) : null}
              </>
            }
            onDuplicate={(rid) => api.instances.duplicate(rid)}
            onArchive={(rid, a) => api.instances.setArchived(rid, a)}
            onRemove={(rid, v) => api.instances.remove(rid, v)}
            onDuplicated={(nid) => navigate(href(`instances/${nid}`, mod))}
            onDone={back}
            testIdPrefix="instance"
          />
        }
        dirty={ed.dirty}
        onBack={back}
        onCancel={() => (ed.dirty ? ed.reset() : back())}
        onSave={ro ? undefined : async () => {
          if (ed.isNew && ed.draft.application === WEBSITE_APPLICATION) return void createWebsite();
          const s = await ed.save();
          if (s && ed.isNew) navigate(href(`instances/${s.id}`, mod), { replace: true });
        }}
        saving={ed.saving || creatingSite}
      />
      {(() => {
        const isSite = !!ed.record && ed.record.application === WEBSITE_APPLICATION;
        const hostingCard = ed.record ? <InstanceHostingCard instanceId={ed.record.id} domain={ed.record.domain} type={ed.record.application} dirty={ed.dirty} narrow={isSite} /> : null;
        const grid = (site: { main: ReactNode; side: ReactNode }) => (
          <div className="grid gap-4 xl:grid-cols-[1fr_360px] items-start">
            {/* Original CMX One 1.17.39 (apps/server Editor.tsx): Name, Server, Instanztyp, Kunde / Organisation, Domain, Installationsverzeichnis, Installierte Version, Notizen */}
            <div className="space-y-4">
              <SectionCard title="Instanz" icon={Boxes}>
                <TextField label="Name" required value={d.name} onChange={(v) => set({ name: v })} error={ed.fieldErrors.name ?? siteErrors.name} disabled={ro} data-testid="field-name" />
                <FormGrid cols={3} className="mt-3">
                  <SelectField searchable label="Server" value={d.serverId} onChange={(v) => set({ serverId: v })} options={serverOptions} isDisabled={ro} data-testid="field-server" />
                  {/* Instanztyp aus den Nachschlagetabellen (Server → Instanztypen), gespeichert wird die Bezeichnung */}
                  <SelectField searchable
                    label="Instanztyp"
                    value={d.application || null}
                    onChange={(v) => setApplication(v ?? '')}
                    options={[
                      ...lookups.filter((l) => l.type === 'instance.type' && l.active).sort((a, b) => a.sortOrder - b.sortOrder).map((l) => ({ value: l.label, label: l.label })),
                      ...(d.application && !lookups.some((l) => l.type === 'instance.type' && l.label === d.application) ? [{ value: d.application, label: d.application }] : []),
                    ]}
                    isDisabled={ro}
                    onCreate={ro ? undefined : createLookup('instance.type', 'label')}
                    data-testid="field-application"
                  />
                  <ContactField label="Kunde / Organisation" value={d.contactId} onChange={(v) => set({ contactId: v })} disabled={ro} testId="field-contact" />
                  <TextField label="Domain" value={d.domain} onChange={setDomain} error={siteErrors.domain} disabled={ro} data-testid="field-domain" />
                  <TextField label="Installationsverzeichnis" value={d.installPath} onChange={(v) => set({ installPath: v.trim() })} error={ed.fieldErrors.installPath} disabled={ro} hint="Snippets der Instanz starten in diesem Verzeichnis." data-testid="field-installPath" />
                  <TextField label="URL" value={d.url ?? ''} onChange={(v) => set({ url: v.trim() })} error={ed.fieldErrors.url} disabled={ro} placeholder="https://" data-testid="field-url" />
                  <TextField label="Installierte Version" value={d.appVersion} onChange={(v) => set({ appVersion: v })} disabled={ro} />
                  <SelectField label="Status" required value={d.status} onChange={(v) => v && set({ status: v })} options={healthOptions} isDisabled={ro} />
                  <TagsField value={d.tags} onChange={(tags) => set({ tags })} disabled={ro} testId="field-tags" />
                </FormGrid>
                <LightTextField label="Notizen" className="mt-3" rows={4} value={d.notes} onChange={(v) => set({ notes: v })} disabled={ro} />
              </SectionCard>
              {ed.isNew && d.application === WEBSITE_APPLICATION ? (
                <SectionCard title="Website" icon={Globe}>
                  <p className="text-xs text-[var(--muted)]">
                    Beim Speichern wird zusätzlich das Repo aus der Starter-Vorlage in Forgejo angelegt (Name, Domain, Kunde und Server werden übernommen). Die Website wird statisch gebaut und vom Hosting-Server ausgeliefert. Weitere Felder danach ergänzen.
                  </p>
                </SectionCard>
              ) : null}
              {site.main}
              {isSite ? null : hostingCard}
              {wp ? <WordPressCards instanceId={ed.record!.id} dirty={ed.dirty} updateOpen={wpUpdate} onUpdateClose={() => setWpUpdate(false)} /> : null}
              {ed.record ? <SiteSecurityCard instanceId={ed.record.id} dirty={ed.dirty} /> : null}
            </div>
            <EditorAside>
              <SectionCard title="Zuständig" icon={Users}>
                <UserField label="Verantwortlich" value={d.responsibleUserId} onChange={(v) => set({ responsibleUserId: v })} disabled={ro} />
              </SectionCard>
              {/* WordPress: Mailversand über die SMTP-Zugangsdaten der Instanz (Regel 91) */}
              {wp ? <WebsiteFormsCard instanceId={ed.record!.id} admin={isAdmin && can('instances.write')} /> : null}
              {/* Astro-Website: Auslieferungen, Domains und „Auf dem Server“ rechts (Regel 90) */}
              {site.side}
              {isSite ? hostingCard : null}
              {ed.record ? <ReachabilityCard instanceId={ed.record.id} /> : null}
              {ed.record ? <LinkedCredentialsCard instanceId={ed.record.id} mod={mod} /> : null}
              {ed.record ? <ExecutionsCard kind="instance" id={ed.record.id} reloadKey={runs} /> : null}
            </EditorAside>
          </div>
        );
        return isSite ? (
          <WebsiteCards instanceId={ed.record!.id} dirty={ed.dirty} instance={ed.record!} onCreated={ed.reload}>
            {grid}
          </WebsiteCards>
        ) : (
          grid({ main: null, side: null })
        );
      })()}
    </div>
  );
}

interface RunTarget {
  id: string;
  name: string;
  kind: 'server' | 'instance';
}

/** Spalte „Ausführen“: passende Server/Instanzen zur Auswahl, danach Freigabe und Ausführung über Termix */
function SnippetRunCell({ snippet, targets }: { snippet: Snippet; targets: RunTarget[] }) {
  const [sel, setSel] = useState<RunTarget | null>(null);
  if (!snippetExecutable(snippet.content)) return <span className="text-xs text-[var(--muted)]">—</span>;
  const list = snippet.targetId
    ? targets.filter((t) => t.id === snippet.targetId)
    : targets.filter((t) => snippet.scope === 'general' || t.kind === snippet.scope);
  return (
    <span onClick={(e) => e.stopPropagation()} className="inline-flex">
      <ActionMenu
        label={`${snippet.name} ausführen auf …`}
        testId="snippet-run"
        triggerClassName="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 text-sm font-medium hover:bg-[var(--default)]"
        trigger={
          <>
            <Play size={13} aria-hidden /> Ausführen
          </>
        }
        actions={
          list.length
            ? list.map((t) => ({ key: `${t.kind}:${t.id}`, label: `${t.name} · ${t.kind === 'server' ? 'Server' : 'Instanz'}`, icon: t.kind === 'server' ? ServerIcon : Boxes, onAction: () => setSel(t) }))
            : [{ key: 'none', label: 'Kein passender Server / keine Instanz', isDisabled: true, onAction: () => undefined }]
        }
      />
      {sel ? <SshButton key={`${sel.kind}:${sel.id}`} kind={sel.kind} id={sel.id} name={sel.name} hideTrigger autoRun={snippet} onDone={() => setSel(null)} /> : null}
    </span>
  );
}

const SCOPES: { value: SnippetScope; label: string }[] = [
  { value: 'general', label: 'Allgemein' },
  { value: 'server', label: 'Server' },
  { value: 'instance', label: 'Instanz' },
];

export function SnippetsList() {
  const { api } = useApp();
  const [edit, setEdit] = useState<Snippet | 'new' | null>(null);
  const [k, setK] = useState(0);
  const [targets, setTargets] = useState<RunTarget[]>([]);
  const runAllowed = useTerminalAllowed();
  useEffect(() => {
    Promise.all([api.servers.list({ page: 1, pageSize: 500 }), api.instances.list({ page: 1, pageSize: 500 })]).then(
      ([s, i]) => setTargets([...s.items.map((x) => ({ id: x.id, name: x.name, kind: 'server' as const })), ...i.items.map((x) => ({ id: x.id, name: x.name, kind: 'instance' as const }))]),
      () => undefined,
    );
  }, [api]);
  const columns: ColumnDef<Snippet>[] = [
    { key: 'name', label: 'Name', width: 200, primary: true, render: (s) => s.name },
    { key: 'scope', label: 'Verfügbar für', width: 140, render: (s) => SCOPES.find((x) => x.value === s.scope)?.label },
    { key: 'target', label: 'Zuordnung', width: 180, render: (s) => (s.targetId ? targets.find((t) => t.id === s.targetId)?.name ?? '' : 'Alle Server') },
    { key: 'content', label: 'Inhalt', width: 280, render: (s) => <code className="text-xs">{s.content}</code> },
    // Entscheid 14.12.2026: Ausführen als eigene Spalte (nicht im Menü) – Ziel wählen, Zugang kommt vom Server/der Instanz (Termix)
    ...(runAllowed ? [{ key: 'run', label: 'Ausführen', width: 150, filter: 'none' as const, sortable: false, render: (s: Snippet) => <SnippetRunCell snippet={s} targets={targets} /> }] : []),
  ];
  return (
    <>
      <ResourceListPage<Snippet>
        listKey="snippets"
        pageKey="snippets"
        perm="snippets"
        entity="snippet"
        backup="snippets"
        service={api.snippets}
        columns={columns}
        rowLabel={(s) => s.name}
        onOpen={setEdit}
        onNew={() => setEdit('new')}
        reloadKey={k}
        extraRowActions={(s) => [{ key: 'copy', label: 'Befehl kopieren', icon: Copy, onAction: () => void navigator.clipboard?.writeText(s.content).then(() => notify.success('In die Zwischenablage kopiert')) }]}
      />
      <SnippetDialog value={edit} onNew={() => setEdit('new')} targets={targets} onClose={() => setEdit(null)} onSaved={() => (setEdit(null), setK((x) => x + 1))} />
    </>
  );
}

function SnippetDialog({ value, onNew, targets, onClose, onSaved }: { value: Snippet | 'new' | null; onNew: () => void; targets: { id: string; name: string }[]; onClose: () => void; onSaved: () => void }) {
  const { api } = useApp();
  const can = useCan();
  const [d, setD] = useState<SnippetInput>({ name: '', scope: 'general', targetId: null, content: '' });
  const [err, setErr] = useState('');
  const base = useDraftBaseline(d);
  const load = (v: Snippet | 'new') => {
    setErr('');
    const next: SnippetInput = v === 'new' ? { name: '', scope: 'general', targetId: null, content: '' } : { name: v.name, scope: v.scope, targetId: v.targetId, content: v.content };
    setD(next);
    base.mark(next);
  };
  useEffect(() => {
    if (value) load(value);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  const ro = !can('snippets.write');
  return (
    <Dialog
      open={!!value}
      onClose={onClose}
      title={value === 'new' ? 'Neues Snippet' : 'Snippet bearbeiten'}
      onAdd={ro ? undefined : () => (value === 'new' ? load('new') : onNew())}
      addLabel="Snippet: neu anlegen"
      dirty={base.dirty}
      size="lg"
      testId="snippet-dialog"
      footer={
        <>
          <Button onPress={onClose}>Abbrechen</Button>
          {!ro ? (
            <Button
              variant="primary"
              onPress={async () => {
                try {
                  await api.snippets.save({ id: value !== 'new' ? value?.id : undefined, expectedVersion: value !== 'new' ? value?.version : undefined, data: d });
                  notify.success('Snippet gespeichert');
                  onSaved();
                } catch (e) {
                  setErr(errorMessage(e));
                }
              }}
            >
              Speichern
            </Button>
          ) : null}
        </>
      }
    >
      <FormGrid cols={2}>
        <TextField label="Name" required value={d.name} onChange={(v) => setD({ ...d, name: v })} disabled={ro} />
        <SelectField label="Verfügbar für" required value={d.scope} onChange={(v) => v && setD({ ...d, scope: v, targetId: null })} options={SCOPES} isDisabled={ro} />
        {d.scope !== 'general' ? <SelectField searchable label="Zuordnung" value={d.targetId} onChange={(v) => setD({ ...d, targetId: v })} options={targets.map((t) => ({ value: t.id, label: t.name }))} isDisabled={ro} className="sm:col-span-2" /> : null}
      </FormGrid>
      <TextArea label="Inhalt" required className="mt-3 font-mono" rows={6} value={d.content} onChange={(v) => setD({ ...d, content: v })} disabled={ro} />
      <p className="mt-2 text-xs text-[var(--muted)]">Snippets sind Vorlagen. Eine Ausführung erfolgt nie direkt aus dem Browser.</p>
      {err ? <p role="alert" className="mt-2 text-sm text-[var(--danger)]">{err}</p> : null}
    </Dialog>
  );
}

/** Öffentliche SSH-Schlüssel (Fixture „Sicherheit“). Private Schlüssel werden abgewiesen. */
export function SshKeysPage() {
  const { api } = useApp();
  const can = useCan();
  const [k, setK] = useState(0);
  const [view, setView] = useState<SshPublicKey | null>(null);
  const [err, setErr] = useState('');
  const columns: ColumnDef<SshPublicKey>[] = [
    { key: 'name', label: 'Name', width: 200, primary: true, render: (s) => s.name },
    { key: 'keyType', label: 'Typ', width: 140, render: (s) => s.keyType },
    { key: 'fingerprint', label: 'Fingerprint', width: 300, render: (s) => <code className="text-xs">{s.fingerprint}</code> },
    { key: 'fileName', label: 'Dateiname', width: 180, render: (s) => s.fileName },
  ];
  const upload = async (files: File[]) => {
    setErr('');
    for (const f of files) {
      const text = await f.text();
      const parsed = parsePublicSshKey(text);
      if ('error' in parsed) {
        setErr(`${f.name}: ${parsed.error}`);
        continue;
      }
      try {
        await api.sshKeys.save({ data: { name: parsed.comment || f.name.replace(/\.pub$/, ''), fileName: f.name, publicKey: text.trim() } });
        notify.success('Schlüssel hinzugefügt', f.name);
        setK((x) => x + 1);
      } catch (e) {
        setErr(errorMessage(e));
      }
    }
  };
  // G32: Schlüssel nicht doppelt – die Liste darunter zeigt sie; Übersicht nur mit dem Bestand
  const keysOverview = useModuleOverview('sshkeys', defaultOverviewTiles({ service: api.sshKeys, label: (k) => k.name, onOpen: setView }).filter((t) => t.key === 'count'));
  // Entscheid 14.12.2026: keine eigene Ablagefläche – die ganze Seite nimmt .pub-Dateien per Drag & Drop an, „+“ öffnet die Auswahl.
  // „Verbundene Dienste“ gehört nicht hierher (Zustand der Dienste steht im Monitoring).
  const pickRef = useRef<HTMLInputElement>(null);
  const write = can('sshkeys.write');
  return (
    <FileDropArea onFiles={(f) => void upload(f)} isDisabled={!write} hint="Öffentlichen Schlüssel (.pub) hier ablegen – private Schlüssel werden abgewiesen">
      <div data-testid="page-keys">
        <input
          ref={pickRef}
          type="file"
          accept=".pub,text/plain"
          multiple
          className="sr-only"
          aria-label="Öffentlichen Schlüssel auswählen"
          data-testid="sshkey-input"
          onChange={(e) => {
            const picked = Array.from(e.target.files ?? []);
            e.target.value = '';
            if (picked.length) void upload(picked);
          }}
        />
        <PageHeader
          title="SSH-Keys"
          subtitle="Öffentliche Schlüssel (.pub) einfach auf die Liste ziehen oder mit „+“ auswählen – private Schlüssel werden abgewiesen."
          iconSlot={keysOverview.menu}
          actions={<OverviewLockButton />}
          onAdd={write ? () => pickRef.current?.click() : undefined}
          addLabel="Öffentlichen Schlüssel hinzufügen"
        />
        {keysOverview.view}
        {err ? <p role="alert" className="mb-3 text-sm text-[var(--danger)]" data-testid="sshkey-error">{err}</p> : null}
        <ResourceListPage<SshPublicKey> hideHeader backup="sshKeys" listKey="sshkeys" pageKey="keys" perm="sshkeys" entity="sshkey" service={api.sshKeys} columns={columns} rowLabel={(s) => s.name} onOpen={setView} reloadKey={k} hideToolbar extraRowActions={(s) => [{ key: 'view', label: 'Schlüssel anzeigen', icon: Eye, onAction: () => setView(s) }]} />
        <Dialog open={!!view} onClose={() => setView(null)} title={view?.name ?? ''} size="lg" evenPadding>
          <CopyField value={view?.publicKey ?? ''} label="Kopieren" className="py-3 pl-3" testId="sshkey-public" />
        </Dialog>
      </div>
    </FileDropArea>
  );
}

/** Vorschlag Installationsverzeichnis aus der Domain (nur bei gültiger Domain, sonst leer): Astro/WordPress wie cmx-instance (/srv/cmx/<typ>/<domain>), sonst /srv/www/<domain>. */
export function suggestedInstallPath(domain: string, application: string): string {
  const d = domain.trim().toLowerCase();
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d)) return '';
  const t = application.trim().toLowerCase();
  return t === 'astro' || t === 'wordpress' ? `/srv/cmx/${t}/${d}` : `/srv/www/${d}`;
}

/** Vorschlag URL aus der Domain. */
export function suggestedUrl(domain: string): string {
  const d = domain.trim().toLowerCase();
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d) ? `https://${d}` : '';
}
