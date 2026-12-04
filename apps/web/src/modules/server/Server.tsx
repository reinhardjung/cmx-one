import { parsePublicSshKey, type HealthStatus, type Instance, type InstanceInput, type Server, type ServerInput, type Snippet, type SnippetInput, type SnippetScope, type SshPublicKey } from '@cmx/contracts';
import {
  Button,
  Checkbox,
  Copy,
  Dialog,
  EditorHeader,
  ErrorState,
  Eye,
  KeyRound,
  FileDrop,
  ForbiddenState,
  FormGrid,
  LoadingState,
  MiniProgress,
  notify,
  NumberField,
  PageHeader,
  SectionCard,
  SelectField,
  ServerCog,
  SimulatedBadge,
  StatusChip,
  TextArea,
  TextField,
  Terminal,
  IconButton,
  type ColumnDef,
  type Tone,
} from '@cmx/core';
import { useEffect, useState } from 'react';
import { useApp, useCan } from '../../app/context';
import { errorMessage, useLoad, useDraftBaseline } from '../../app/hooks';
import { href, navigate, useRoute } from '../../app/router';
import { ContactCard, useContactOptions, UserField } from '../shared/fields';
import { useModuleOverview } from '../shared/ModuleOverview';
import { ResourceListPage } from '../shared/ResourceListPage';
import { useEditor } from '../shared/useEditor';
import { AiCard } from '../shared/AiCard';
import { ExecutionsCard, SshButton } from './Terminal';
import { PlatformSection } from './Platform';
import { CmxAccessCard } from './WordPressJobs';
import { HostSecurityCard } from './HostSecurity';

export const HEALTH: Record<HealthStatus, { label: string; tone: Tone }> = {
  active: { label: 'Aktiv', tone: 'success' },
  warning: { label: 'Warnung', tone: 'warning' },
  error: { label: 'Fehler', tone: 'danger' },
  unknown: { label: 'Unbekannt', tone: 'neutral' },
};
const healthOptions = Object.entries(HEALTH).map(([value, h]) => ({ value: value as HealthStatus, label: h.label }));

export function ServersList() {
  const { api } = useApp();
  const route = useRoute();
  const mod = route.params.get('module') ?? 'server';
  const contacts = useContactOptions();
  const columns: ColumnDef<Server>[] = [
    { key: 'name', label: 'Name', width: 180, primary: true, render: (s) => s.name },
    { key: 'status', label: 'Status', width: 120, render: (s) => <StatusChip tone={HEALTH[s.status].tone}>{HEALTH[s.status].label}</StatusChip> },
    { key: 'hostname', label: 'Hostname', width: 200, render: (s) => s.hostname },
    { key: 'ram', label: 'RAM', width: 110, filter: 'none', render: (s) => <MiniProgress value={s.ramUsagePercent} label={`RAM ${s.name}`} /> },
    { key: 'disk', label: 'Festplatte', width: 120, filter: 'none', render: (s) => <MiniProgress value={s.diskUsagePercent} label={`Festplatte ${s.name}`} /> },
    { key: 'customer', label: 'Kunde / Organisation', width: 190, render: (s) => contacts.find((c) => c.value === s.contactId)?.label ?? '' },
    { key: 'ipAddress', label: 'IP-Adresse', width: 140, defaultVisible: false, render: (s) => s.ipAddress },
  ];
  return (
    <ResourceListPage<Server>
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
      above={<p className="-mt-3 mb-3"><SimulatedBadge>Auslastung aus simulierter Überwachung (Beszel-Anbindung folgt)</SimulatedBadge></p>}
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
  const ed = useEditor<Server, ServerInput>(api.servers, id, () => ({ name: '', status: 'unknown', hostname: '', ipAddress: '', os: 'Ubuntu 24.04 LTS', ramUsagePercent: null, diskUsagePercent: null, contactId: null, sshKeyIds: [], notes: '', responsibleUserId: session.user.id, sshPort: 22, sshUser: '' }));
  const ro = !can('servers.write');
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
        onAdd={ro ? undefined : ed.isNew ? ed.reset : () => navigate(href('servers/new', mod))}
        addLabel="Server: neu anlegen"
        extraActions={ed.record ? <SshButton kind="server" id={ed.record.id} name={ed.record.name} isDisabled={ed.dirty} onExecuted={() => setRuns((n) => n + 1)} /> : null}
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
          <SectionCard title="Technische Daten">
            <FormGrid cols={3}>
              <TextField label="Name" required value={d.name} onChange={(v) => set({ name: v })} error={ed.fieldErrors.name} disabled={ro} data-testid="field-name" />
              <TextField label="Hostname" value={d.hostname} onChange={(v) => set({ hostname: v })} disabled={ro} />
              <TextField label="IP-Adresse" value={d.ipAddress} onChange={(v) => set({ ipAddress: v })} disabled={ro} />
              <TextField label="Betriebssystem" value={d.os} onChange={(v) => set({ os: v })} disabled={ro} />
              <SelectField label="Status" required value={d.status} onChange={(v) => v && set({ status: v })} options={healthOptions} isDisabled={ro} />
              <NumberField label="SSH-Port" value={d.sshPort} onChange={(v) => set({ sshPort: v ?? 22 })} error={ed.fieldErrors.sshPort} disabled={ro} data-testid="field-sshPort" />
              <TextField label="SSH-Benutzer" value={d.sshUser} onChange={(v) => set({ sshUser: v.trim() })} error={ed.fieldErrors.sshUser} disabled={ro} hint="Anmeldung und Schlüssel verwaltet Termix." data-testid="field-sshUser" />
            </FormGrid>
            <TextArea label="Notizen" className="mt-3" rows={4} value={d.notes} onChange={(v) => set({ notes: v })} disabled={ro} />
          </SectionCard>
          <SectionCard title="Monitoring" actions={<SimulatedBadge />}>
            <div className="grid gap-4 sm:grid-cols-2">
              <NumberField label="RAM-Auslastung (%)" value={d.ramUsagePercent} onChange={(v) => set({ ramUsagePercent: v })} disabled={ro} hint="Wird später automatisch aus der Überwachung übernommen." />
              <NumberField label="Festplatten-Auslastung (%)" value={d.diskUsagePercent} onChange={(v) => set({ diskUsagePercent: v })} disabled={ro} />
            </div>
          </SectionCard>
          <SectionCard title="Aktionen" icon={Terminal} actions={<SimulatedBadge />}>
            <p className="text-sm text-[var(--muted)] mb-3">Serveraktionen (Neustart, Updates) laufen künftig ausschliesslich serverseitig, berechtigt und protokolliert. Snippets: „Per SSH öffnen“ oben.</p>
            <div className="flex flex-wrap gap-2">
              {['Neustart', 'Updates prüfen'].map((a) => (
                <Button key={a} isDisabled={ro || ed.isNew} onPress={() => notify.info(`„${a}“ ist simuliert`, 'Keine Verbindung zu echten Servern in der Frontend Edition.')}>
                  {a}
                </Button>
              ))}
            </div>
          </SectionCard>
        </div>
        <div className="space-y-4">
          <SectionCard title="SSH-Schlüssel" icon={ServerCog}>
            {keys.length === 0 ? <p className="text-sm text-[var(--muted)]">Noch keine öffentlichen Schlüssel hinterlegt.</p> : null}
            <div className="flex flex-col gap-2">
              {keys.map((k) => (
                <Checkbox key={k.id} label={`${k.name} (${k.keyType})`} checked={d.sshKeyIds.includes(k.id)} onChange={(v) => set({ sshKeyIds: v ? [...d.sshKeyIds, k.id] : d.sshKeyIds.filter((x) => x !== k.id) })} isDisabled={ro} />
              ))}
            </div>
          </SectionCard>
          <SectionCard title="Zuständig">
            <UserField value={d.responsibleUserId} onChange={(v) => set({ responsibleUserId: v })} disabled={ro} />
          </SectionCard>
          <ContactCard value={d.contactId} onChange={(v) => set({ contactId: v })} disabled={ro} />
          {ed.record ? <CmxAccessCard serverId={ed.record.id} dirty={ed.dirty} /> : null}
          {ed.record ? <HostSecurityCard serverId={ed.record.id} dirty={ed.dirty} /> : null}
          {ed.record ? <ExecutionsCard kind="server" id={ed.record.id} reloadKey={runs} /> : null}
          {ed.record ? <AiCard task="server" targetId={ed.record.id} /> : null}
        </div>
      </div>
    </div>
  );
}

export function InstancesList() {
  const { api } = useApp();
  const route = useRoute();
  const mod = route.params.get('module') ?? 'server';
  const contacts = useContactOptions();
  const [servers, setServers] = useState<Server[]>([]);
  useEffect(() => {
    api.servers.list({ page: 1, pageSize: 500 }).then((r) => setServers(r.items), () => undefined);
  }, [api]);
  const columns: ColumnDef<Instance>[] = [
    { key: 'name', label: 'Name', width: 180, primary: true, render: (s) => s.name },
    { key: 'status', label: 'Status', width: 120, render: (s) => <StatusChip tone={HEALTH[s.status].tone}>{HEALTH[s.status].label}</StatusChip> },
    { key: 'server', label: 'Server', width: 160, render: (s) => servers.find((x) => x.id === s.serverId)?.name ?? '' },
    { key: 'domain', label: 'Domain', width: 220, render: (s) => s.domain },
    { key: 'customer', label: 'Kunde / Organisation', width: 190, render: (s) => contacts.find((c) => c.value === s.contactId)?.label ?? '–' },
    { key: 'application', label: 'Anwendung', width: 140, defaultVisible: false, render: (s) => `${s.application} ${s.appVersion}`.trim() },
  ];
  return (
    <ResourceListPage<Instance>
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
    />
  );
}

export function InstanceEditor({ id }: { id: string }) {
  const { api, session } = useApp();
  const can = useCan();
  const route = useRoute();
  const mod = route.params.get('module') ?? 'server';
  const [servers, setServers] = useState<Server[]>([]);
  useEffect(() => {
    api.servers.list({ page: 1, pageSize: 500 }).then((r) => setServers(r.items), () => undefined);
  }, [api]);
  const ed = useEditor<Instance, InstanceInput>(api.instances, id, () => ({ name: '', status: 'unknown', serverId: null, domain: '', application: '', appVersion: '', contactId: null, notes: '', responsibleUserId: session.user.id, installPath: '' }));
  const ro = !can('instances.write');
  const [runs, setRuns] = useState(0);
  const back = () => navigate(href('instances', mod));
  if (ed.status === 'loading') return <LoadingState />;
  if (ed.status === 'forbidden') return <ForbiddenState what="diese Instanz" />;
  if (ed.status === 'error') return <ErrorState message={ed.loadError} onRetry={ed.reload} />;
  const d = ed.draft;
  const set = ed.update;
  return (
    <div className="pb-6" data-testid="instance-editor">
      <EditorHeader
        title={d.name || 'Neue Instanz'}
        subtitle={d.domain}
        onAdd={ro ? undefined : ed.isNew ? ed.reset : () => navigate(href('instances/new', mod))}
        addLabel="Instanz: neu anlegen"
        extraActions={ed.record?.serverId ? <SshButton kind="instance" id={ed.record.id} name={ed.record.name} isDisabled={ed.dirty} onExecuted={() => setRuns((n) => n + 1)} /> : null}
        dirty={ed.dirty}
        onBack={back}
        onCancel={() => (ed.dirty ? ed.reset() : back())}
        onSave={ro ? undefined : async () => {
          const s = await ed.save();
          if (s && ed.isNew) navigate(href(`instances/${s.id}`, mod), { replace: true });
        }}
        saving={ed.saving}
      />
      <div className="grid gap-4 xl:grid-cols-[1fr_360px] items-start">
        <SectionCard title="Instanz">
          <FormGrid cols={3}>
            <TextField label="Name" required value={d.name} onChange={(v) => set({ name: v })} error={ed.fieldErrors.name} disabled={ro} data-testid="field-name" />
            <SelectField label="Status" required value={d.status} onChange={(v) => v && set({ status: v })} options={healthOptions} isDisabled={ro} />
            <SelectField label="Server" value={d.serverId} onChange={(v) => set({ serverId: v })} options={servers.map((s) => ({ value: s.id, label: s.name }))} isDisabled={ro} />
            <TextField label="Domain" value={d.domain} onChange={(v) => set({ domain: v })} disabled={ro} />
            <TextField label="Anwendung" value={d.application} onChange={(v) => set({ application: v })} disabled={ro} />
            <TextField label="Version" value={d.appVersion} onChange={(v) => set({ appVersion: v })} disabled={ro} />
            <TextField label="Installationspfad" value={d.installPath} onChange={(v) => set({ installPath: v.trim() })} error={ed.fieldErrors.installPath} disabled={ro} hint="Snippets der Instanz starten in diesem Verzeichnis." data-testid="field-installPath" />
          </FormGrid>
          <TextArea label="Notizen" className="mt-3" rows={4} value={d.notes} onChange={(v) => set({ notes: v })} disabled={ro} />
          <p className="mt-3 text-xs text-[var(--muted)]">Hinweis: Die mandantenfähige WordPress-Provisionierung wurde ausdrücklich zurückgenommen (R10) und ist nicht Bestandteil.</p>
        </SectionCard>
        <div className="space-y-4">
          <SectionCard title="Zuständig">
            <UserField value={d.responsibleUserId} onChange={(v) => set({ responsibleUserId: v })} disabled={ro} />
          </SectionCard>
          <ContactCard value={d.contactId} onChange={(v) => set({ contactId: v })} disabled={ro} />
          {ed.record ? <ExecutionsCard kind="instance" id={ed.record.id} reloadKey={runs} /> : null}
        </div>
      </div>
    </div>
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
  const [targets, setTargets] = useState<{ id: string; name: string }[]>([]);
  useEffect(() => {
    Promise.all([api.servers.list({ page: 1, pageSize: 500 }), api.instances.list({ page: 1, pageSize: 500 })]).then(([s, i]) => setTargets([...s.items, ...i.items]), () => undefined);
  }, [api]);
  const columns: ColumnDef<Snippet>[] = [
    { key: 'name', label: 'Name', width: 200, primary: true, render: (s) => s.name },
    { key: 'scope', label: 'Verfügbar für', width: 140, render: (s) => SCOPES.find((x) => x.value === s.scope)?.label },
    { key: 'target', label: 'Zuordnung', width: 180, render: (s) => (s.targetId ? targets.find((t) => t.id === s.targetId)?.name ?? '' : 'Alle Server') },
    { key: 'content', label: 'Inhalt', width: 280, render: (s) => <code className="text-xs">{s.content}</code> },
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
        {d.scope !== 'general' ? <SelectField label="Zuordnung" value={d.targetId} onChange={(v) => setD({ ...d, targetId: v })} options={targets.map((t) => ({ value: t.id, label: t.name }))} isDisabled={ro} className="sm:col-span-2" /> : null}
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
  const { value } = useLoad(() => api.sshKeys.list({ page: 1, pageSize: 200 }), [api, k]);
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
  // Modulübersicht wie CMX One: „Meine Public SSH Keys“ als ein-/ausblendbare Kachel
  const keysOverview = useModuleOverview('sshkeys', [
    {
      key: 'keys',
      label: 'Meine Public SSH Keys',
      icon: KeyRound,
      render: () =>
        value?.items.length ? (
          <ul className="space-y-2 text-sm">
            {value.items.slice(0, 6).map((s) => (
              <li key={s.id}>
                <button type="button" className="font-medium hover:text-[var(--accent)] hover:underline text-left" onClick={() => setView(s)}>
                  {s.name}
                </button>
                <span className="block text-xs text-[var(--muted)]">{s.keyType}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-[var(--muted)]">Noch keine Schlüssel.</p>
        ),
    },
  ]);
  return (
    <div data-testid="page-keys">
      <PageHeader title="Sicherheit" subtitle="Deine Public SSH Keys hochladen und bei Deinen Servern auswählen." iconSlot={keysOverview.menu} />
      {keysOverview.view}
      <div className="cmx-card p-5 mb-4">
        <div className="max-w-md">
          <FileDrop accept=".pub,text/plain" onFiles={(f) => void upload(f)} isDisabled={!can('sshkeys.write')} compact hint="Öffentlichen Schlüssel (.pub) hier ablegen – private Schlüssel werden abgewiesen" />
          {err ? <p role="alert" className="mt-2 text-sm text-[var(--danger)]" data-testid="sshkey-error">{err}</p> : null}
        </div>
      </div>
      <ResourceListPage<SshPublicKey> hideHeader backup="sshKeys" listKey="sshkeys" pageKey="keys" perm="sshkeys" entity="sshkey" service={api.sshKeys} columns={columns} rowLabel={(s) => s.name} onOpen={setView} reloadKey={k} hideToolbar extraRowActions={(s) => [{ key: 'view', label: 'Schlüssel anzeigen', icon: Eye, onAction: () => setView(s) }]} />
      <Dialog open={!!view} onClose={() => setView(null)} title={view?.name ?? ''} size="lg">
        <code className="block break-all text-xs bg-[var(--default)] rounded-lg p-3">{view?.publicKey}</code>
        <IconButton icon={Copy} label="Kopieren" onPress={() => void navigator.clipboard?.writeText(view?.publicKey ?? '')} />
      </Dialog>
      <PlatformSection />
    </div>
  );
}

