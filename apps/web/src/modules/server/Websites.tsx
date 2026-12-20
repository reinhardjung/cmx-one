/**
 * Modul „Websites“ (Entscheid 07.12.2026): Astro-Websites aus Forgejo-Repos. Übersicht unter Shop → Websites, neue
 * Website (Repo aus der Vorlage), im Instanz-Editor Repository, Auslieferungen (erneut / zurücksetzen, nur nach
 * Freigabe) sowie Domains, Variablen und Geheimnisse.
 */
import {
  isApiError,
  type Instance,
  DEPLOY_STATE_TEXT,
  shortCommit,
  SITE_TYPE_TEXT,
  websiteIssues,
  type DeployState,
  type SiteType,
  type Website,
  type WebsiteDeploy,
  type WebsiteIntent,
  type WebsiteSettings,
} from '@cmx/contracts';
import {
  Button,
  Dialog,
  EmptyState,
  ErrorState,
  ExternalLink,
  FormGrid,
  GitBranch,
  Globe,
  History,
  IconButton,
  LoadingState,
  Lock,
  notify,
  PageHeader,
  Plus,
  RefreshCw,
  SectionCard,
  SelectField,
  SimulatedBadge,
  StatusChip,
  Tabs,
  TextField,
  Undo2,
  Upload,
  useFormat,
  X,
  type Tone,
} from '@cmx/core';
import { useEffect, useMemo, useState } from 'react';
import { useApp, useCan } from '../../app/context';
import { errorMessage, useLoad } from '../../app/hooks';
import { href, navigate, useRoute } from '../../app/router';
import { ContactField } from '../shared/fields';
import { DashboardSettingsButton } from '../../app/dashboard-config';
import { KpiTiles } from '../shared/ModuleOverview';

export const DEPLOY_TONE: Record<DeployState, Tone> = { queued: 'neutral', running: 'accent', succeeded: 'success', failed: 'danger', unknown_result: 'warning', cancelled: 'neutral' };

function useSiteAdmin() {
  const { session } = useApp();
  const can = useCan();
  return session.user.role === 'admin' && can('instances.write');
}

type Filter = 'all' | 'attention' | 'live';

/** Shop → Websites: alle Astro-Websites mit Repo, Server, Live-Stand und Handlungsbedarf */
export function WebsitesHome() {
  const { api } = useApp();
  const route = useRoute();
  const mod = route.params.get('module') ?? 'shop';
  const admin = useSiteAdmin();
  const [filter, setFilter] = useState<Filter>('all');
  const [q, setQ] = useState('');
  const [creating, setCreating] = useState(false);
  const { value: sites, status, error, reload } = useLoad(() => api.websites.list(), [api]);
  const all = useMemo(() => sites ?? [], [sites]);
  const attention = all.filter((s) => websiteIssues(s).length);
  const live = all.filter((s) => s.liveCommit);
  const failed = all.filter((s) => s.lastDeploy && (s.lastDeploy.state === 'failed' || s.lastDeploy.state === 'unknown_result'));
  const shown = (filter === 'attention' ? attention : filter === 'live' ? live : all).filter(
    (s) => !q.trim() || `${s.name} ${s.domains.join(' ')} ${s.serverName} ${s.repo?.owner ?? ''}/${s.repo?.name ?? ''}`.toLowerCase().includes(q.trim().toLowerCase()),
  );
  return (
    <div data-testid="websites-home">
      <PageHeader
        title="Websites"
        icon={Globe}
        iconSlot={<DashboardSettingsButton rootId="websites" />}
        subtitle="Astro-Websites deiner Kunden: Repo in Forgejo, Build durch die CI, Auslieferung über den CMX-Zugang."
        badge={api.kind === 'mock' ? <SimulatedBadge>Simulierte Builds und Auslieferungen</SimulatedBadge> : undefined}
        onAdd={admin ? () => setCreating(true) : undefined}
        addLabel="Neue Website"
        actions={
          <Button icon={RefreshCw} onPress={reload} data-testid="websites-reload">
            Aktualisieren
          </Button>
        }
      />
      {status === 'loading' ? (
        <LoadingState rows={6} />
      ) : status === 'error' ? (
        <ErrorState message={error} onRetry={reload} />
      ) : !all.length ? (
        <div className="cmx-card">
          <EmptyState icon={Globe} title="Noch keine Websites" description="Eine neue Website legt das Repo aus der Starter-Vorlage in Forgejo an." action={admin ? <Button onPress={() => setCreating(true)}>Neue Website</Button> : undefined} />
        </div>
      ) : (
        <>
          <KpiTiles
            scope="websites"
            label="Websites"
            testId="websites-kpis"
            items={[
              { key: 'sites', label: 'Websites', value: all.length, hint: `${live.length} live`, testId: 'websites-kpi-sites' },
              { key: 'attention', label: 'Handlungsbedarf', value: attention.length, hint: 'Repo, Server oder Auslieferung', testId: 'websites-kpi-attention' },
              { key: 'failed', label: 'Auslieferung fehlgeschlagen', value: failed.length, hint: 'letzter Versuch', testId: 'websites-kpi-failed' },
              { key: 'pending', label: 'Neuer Build bereit', value: all.filter((s) => s.builds[0] && s.builds[0].commit !== s.liveCommit).length, hint: 'noch nicht live', testId: 'websites-kpi-pending' },
            ]}
          />
          <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
            <Tabs
              label="Websites filtern"
              variant="pills"
              selected={filter}
              onChange={setFilter}
              tabs={[
                { key: 'all', label: 'Alle', count: all.length },
                { key: 'attention', label: 'Handlungsbedarf', count: attention.length },
                { key: 'live', label: 'Live', count: live.length },
              ]}
            />
            <div className="w-full sm:w-72">
              <TextField aria-label="Websites durchsuchen" placeholder="Name, Domain, Server oder Repo …" value={q} onChange={setQ} data-testid="websites-search" />
            </div>
          </div>
          {shown.length ? (
            <div className="mt-4 grid gap-4 md:grid-cols-2 2xl:grid-cols-3" data-testid="websites-list">
              {shown.map((s) => (
                <WebsiteCard key={s.instanceId} s={s} onOpen={() => navigate(href(`instances/${s.instanceId}`, mod))} />
              ))}
            </div>
          ) : (
            <div className="cmx-card mt-4">
              <EmptyState title="Keine passenden Websites" description="Filter oder Suche anpassen." />
            </div>
          )}
        </>
      )}
      <NewWebsiteDialog open={creating} onClose={() => setCreating(false)} onCreated={(w) => (setCreating(false), navigate(href(`instances/${w.instanceId}`, mod)))} />
    </div>
  );
}

function WebsiteCard({ s, onOpen }: { s: Website; onOpen: () => void }) {
  const fmt = useFormat();
  const issues = websiteIssues(s);
  const tone: Tone = issues.some((i) => i.tone === 'danger') ? 'danger' : issues.length ? 'warning' : 'success';
  return (
    <section className="cmx-card p-5 min-w-0 flex flex-col gap-3" data-testid="website" data-state={tone} aria-label={s.name}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <button type="button" className="text-left font-semibold hover:underline truncate block max-w-full" onClick={onOpen} data-testid="website-open">
            {s.name}
          </button>
          <div className="text-xs text-[var(--muted)] truncate">{s.domains.join(' · ') || 'keine Domain'}</div>
        </div>
        <StatusChip tone={tone} dot>
          {tone === 'success' ? 'Live' : tone === 'danger' ? 'Fehler' : 'Prüfen'}
        </StatusChip>
      </div>
      <div className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
        <div>
          <div className="text-xs text-[var(--muted)]">Art</div>
          {SITE_TYPE_TEXT[s.siteType]}
        </div>
        <div>
          <div className="text-xs text-[var(--muted)]">Server</div>
          {s.serverName || '–'}
        </div>
        <div>
          <div className="text-xs text-[var(--muted)]">Live</div>
          <span className="font-mono" data-testid="website-live">
            {shortCommit(s.liveCommit)}
          </span>
          {s.liveAt ? <span className="text-xs text-[var(--muted)]"> · {fmt.dateTime(s.liveAt)}</span> : null}
        </div>
        <div>
          <div className="text-xs text-[var(--muted)]">Neuester Build</div>
          <span className="font-mono">{shortCommit(s.builds[0]?.commit)}</span>
        </div>
      </div>
      {issues.length ? (
        <ul className="text-xs space-y-1" data-testid="website-issues">
          {issues.map((i) => (
            <li key={i.text} className={i.tone === 'danger' ? 'text-[var(--danger)]' : 'text-[var(--warning)]'}>
              {i.text}
            </li>
          ))}
        </ul>
      ) : null}
      <div className="mt-auto flex flex-wrap gap-2">
        <Button size="sm" onPress={onOpen}>
          Öffnen
        </Button>
        {s.domains[0] ? (
          <Button size="sm" variant="ghost" icon={ExternalLink} onPress={() => window.open(`https://${s.domains[0]}`, '_blank', 'noopener')}>
            Website
          </Button>
        ) : null}
        {s.repo?.url ? (
          <Button size="sm" variant="ghost" icon={GitBranch} onPress={() => window.open(s.repo!.url, '_blank', 'noopener')}>
            Repo
          </Button>
        ) : null}
      </div>
    </section>
  );
}

export function NewWebsiteDialog({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (w: Website) => void }) {
  const { api } = useApp();
  const [name, setName] = useState('');
  const [domain, setDomain] = useState('');
  const [contactId, setContactId] = useState<string | null>(null);
  const [serverId, setServerId] = useState<string | null>(null);
  const [siteType, setSiteType] = useState<SiteType>('static');
  const [servers, setServers] = useState<{ value: string; label: string }[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [key] = useState(() => crypto.randomUUID());
  // Statisch (20.12.2026): nur vorbereitete Hosting-Server mit Astro (wie im Instanz-Editor)
  useEffect(() => {
    if (!open) return;
    const load = siteType === 'static' ? api.hosting.readyServers('Astro') : api.servers.list({ page: 1, pageSize: 500 }).then((r) => r.items);
    load.then((r) => setServers(r.map((s) => ({ value: s.id, label: s.name }))), () => undefined);
  }, [api, open, siteType]);
  const create = async () => {
    setBusy(true);
    try {
      const w = await api.websites.create({ name, domain, contactId, serverId, siteType }, key);
      setErrors({});
      if (w.repoError) notify.error('Website angelegt, Repo fehlt', w.repoError);
      else notify.success('Website angelegt', w.repo ? `Repo ${w.repo.owner}/${w.repo.name} aus der Vorlage erstellt.` : undefined);
      onCreated(w);
    } catch (e) {
      const fe = (e as { fieldErrors?: { field: string; message: string }[] }).fieldErrors ?? [];
      setErrors(Object.fromEntries(fe.map((x) => [x.field, x.message])));
      if (!fe.length) notify.error('Nicht angelegt', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Neue Website"
      description="Legt die Instanz an und erstellt das Repo aus der Starter-Vorlage in Forgejo (Organisation je Kunde)."
      testId="website-new"
      footer={
        <>
          <Button variant="ghost" onPress={onClose}>
            Abbrechen
          </Button>
          <Button variant="primary" isPending={busy} onPress={() => void create()} data-testid="website-new-create">
            Website anlegen
          </Button>
        </>
      }
    >
      <FormGrid cols={2}>
        <TextField label="Name" required value={name} onChange={setName} error={errors.name} data-testid="website-new-name" />
        <TextField label="Domain" required value={domain} onChange={setDomain} error={errors.domain} placeholder="www.beispiel.ch" hint="Daraus entsteht der Repo-Name." data-testid="website-new-domain" />
        <ContactField label="Kunde" value={contactId} onChange={setContactId} testId="website-new-contact" />
        <SelectField searchable label="Server" value={serverId} onChange={setServerId} options={servers} data-testid="website-new-server" />
        <SelectField
          label="Art"
          required
          value={siteType}
          onChange={(v) => v && setSiteType(v)}
          options={(Object.keys(SITE_TYPE_TEXT) as SiteType[]).map((k) => ({ value: k, label: SITE_TYPE_TEXT[k] }))}
          error={errors.siteType}
          data-testid="website-new-type"
        />
      </FormGrid>
      <p className="mt-3 text-xs text-[var(--muted)]">„Statisch“ liefert Caddy direkt aus. „Mit Server“ läuft als rootless Podman-Dienst (z. B. für Formulare oder einen Shop).</p>
    </Dialog>
  );
}

/** Instanz-Editor einer Website: Repository, Auslieferungen, Domains/Variablen/Geheimnisse */
/**
 * Instanz vom Typ Astro ohne Website (z. B. gespeichert, obwohl die Website-Anlage scheiterte): Website hier nachholen.
 * Name, Domain, Kunde und Server kommen aus der gespeicherten Instanz (17.12.2026).
 */
function WebsiteMissingCard({ instance, dirty, onCreated }: { instance: Instance; dirty: boolean; onCreated: () => void }) {
  const { api } = useApp();
  const admin = useSiteAdmin();
  const [siteType, setSiteType] = useState<SiteType>('static');
  const [key] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const create = async () => {
    setBusy(true);
    try {
      const w = await api.websites.create({ name: instance.name, domain: instance.domain, contactId: instance.contactId, serverId: instance.serverId, siteType, instanceId: instance.id }, key);
      if (w.repoError) notify.error('Website angelegt, Repo fehlt', w.repoError);
      else notify.success('Website angelegt', w.repo ? `Repo ${w.repo.owner}/${w.repo.name} aus der Vorlage erstellt.` : undefined);
      onCreated();
    } catch (e) {
      notify.error('Website nicht angelegt', isApiError(e) && e.fieldErrors.length ? e.fieldErrors.map((f) => f.message).join(' ') : errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <SectionCard title="Website" icon={Globe} actions={<StatusChip tone="warning">Noch nicht angelegt</StatusChip>}>
      <div className="space-y-3 text-sm" data-testid="website-missing">
        <p className="text-[var(--muted)]">Repo und Auslieferung fehlen noch. Name und Domain der Instanz werden übernommen.</p>
        {admin ? (
          <FormGrid cols={2}>
            <SelectField label="Art" required value={siteType} onChange={(v) => v && setSiteType(v)} options={(Object.keys(SITE_TYPE_TEXT) as SiteType[]).map((k) => ({ value: k, label: SITE_TYPE_TEXT[k] }))} data-testid="website-missing-type" />
          </FormGrid>
        ) : null}
        {admin ? (
          <Button size="sm" variant="primary" onPress={() => void create()} isPending={busy} isDisabled={dirty} data-testid="website-missing-create">
            Website anlegen
          </Button>
        ) : null}
      </div>
    </SectionCard>
  );
}

export function WebsiteCards({ instanceId, dirty, instance, onCreated }: { instanceId: string; dirty: boolean; instance?: Instance; onCreated?: () => void }) {
  const { api } = useApp();
  const fmt = useFormat();
  const admin = useSiteAdmin();
  const [tick, setTick] = useState(0);
  const reload = () => setTick((n) => n + 1);
  // keine Website zur Instanz → null (Karte „Website anlegen“)
  const site = useLoad(() => api.websites.get(instanceId).catch((e) => (isApiError(e) && e.code === 'not_found' ? null : Promise.reject(e))), [api, instanceId, tick]);
  const deploys = useLoad(() => api.websites.deploys(instanceId), [api, instanceId, tick]);
  // mit Temp-Domain (20.12.2026) geht jede Auslieferung auf Stage; Live ändert „Auf Live übernehmen“
  const hosting = useLoad(() => api.hosting.instance(instanceId).catch(() => null), [api, instanceId, tick]);
  const target = hosting.value?.stageDomain ? 'Stage' : 'Live';
  const [intent, setIntent] = useState<(WebsiteIntent & { commit: string; key: string }) | null>(null);
  const [busy, setBusy] = useState(false);
  const open = (deploys.value ?? []).some((d) => d.state === 'queued' || d.state === 'running');
  useEffect(() => {
    if (!open) return;
    const t = setTimeout(reload, 2500);
    return () => clearTimeout(t);
  }, [open, tick]);
  const w = site.value;
  if (site.status === 'error') return <ErrorState message={site.error} onRetry={reload} />;
  if (!w && site.status === 'ready' && instance) return <WebsiteMissingCard instance={instance} dirty={dirty} onCreated={() => (reload(), onCreated?.())} />;
  if (!w) return <LoadingState rows={3} />;
  const preview = (commit: string) =>
    void api.websites.previewDeploy(instanceId, commit).then(
      (i) => setIntent({ ...i, commit, key: crypto.randomUUID() }),
      (e) => notify.error('Nicht möglich', errorMessage(e)),
    );
  const run = async () => {
    if (!intent) return;
    setBusy(true);
    try {
      await api.websites.deploy(instanceId, intent.commit, intent.intentHash, intent.key);
      setIntent(null);
      notify.success('Auslieferung eingeplant');
      reload();
    } catch (e) {
      notify.error('Nicht eingeplant', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <SectionCard
        title="Repository"
        icon={GitBranch}
        actions={w.repoError ? <StatusChip tone="danger">Fehlt</StatusChip> : w.repo ? <StatusChip tone="success">Forgejo</StatusChip> : null}
      >
        <div className="space-y-2 text-sm" data-testid="website-repo">
          {w.repo ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono">
                {w.repo.owner}/{w.repo.name}
              </span>
              <span className="text-xs text-[var(--muted)]">Branch {w.repo.defaultBranch}</span>
              {w.repo.url ? <IconButton icon={ExternalLink} size="sm" label="Repo in Forgejo öffnen" onPress={() => window.open(w.repo!.url, '_blank', 'noopener')} /> : null}
            </div>
          ) : null}
          {w.repoError ? <p className="text-[var(--danger)]">{w.repoError}</p> : null}
          <p className="text-xs text-[var(--muted)]">
            {SITE_TYPE_TEXT[w.siteType]}
            {w.port ? ` · Dienst auf 127.0.0.1:${w.port}` : ''}. Push auf den Haupt-Branch → Forgejo Actions baut → CMX liefert automatisch aus.
          </p>
          <div className="flex flex-wrap gap-2">
            {w.domains[0] ? (
              <Button size="sm" icon={ExternalLink} onPress={() => window.open(`https://${w.domains[0]}/admin`, '_blank', 'noopener')} data-testid="website-edit-content">
                Inhalte bearbeiten
              </Button>
            ) : null}
            {admin && w.repoError ? (
              <Button size="sm" isPending={busy} onPress={() => void api.websites.repairRepo(instanceId).then((x) => (site.setValue(x), notify[x.repoError ? 'error' : 'success'](x.repoError ? 'Repo weiterhin fehlerhaft' : 'Repo eingerichtet', x.repoError ?? undefined)), (e) => notify.error('Nicht möglich', errorMessage(e)))}>
                Repo erneut einrichten
              </Button>
            ) : null}
          </div>
        </div>
      </SectionCard>

      <SectionCard title="Auslieferungen" icon={Upload} actions={<IconButton icon={RefreshCw} size="sm" label="Aktualisieren" onPress={reload} />}>
        <div className="space-y-4 text-sm" data-testid="website-deploys">
          <div>
            <h3 className="mb-2 font-medium">Builds</h3>
            {w.builds.length ? (
              <ul className="divide-y divide-[var(--border)]">
                {w.builds.slice(0, 8).map((b, n) => {
                  const isLive = b.commit === w.liveCommit;
                  return (
                    <li key={b.commit} className="flex flex-wrap items-center justify-between gap-2 py-2" data-testid="website-build">
                      <div className="flex items-center gap-2">
                        <span className="font-mono">{shortCommit(b.commit)}</span>
                        <span className="text-xs text-[var(--muted)]">{fmt.dateTime(b.builtAt)}</span>
                        {n === 0 ? <StatusChip tone="accent">Neuester</StatusChip> : null}
                        {isLive ? <StatusChip tone="success">{target}</StatusChip> : null}
                      </div>
                      {admin ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          icon={w.liveCommit && n > 0 && !isLive ? Undo2 : Upload}
                          isDisabled={dirty || open}
                          onPress={() => preview(b.commit)}
                          data-testid="website-build-deploy"
                        >
                          {isLive ? 'Erneut ausliefern' : w.liveCommit && n > 0 ? 'Zurücksetzen auf diesen Stand' : 'Ausliefern'}
                        </Button>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="text-xs text-[var(--muted)]">Noch kein Build gemeldet. Nach dem ersten Push baut Forgejo Actions und meldet den Build an CMX.</p>
            )}
          </div>
          <div>
            <h3 className="mb-2 font-medium flex items-center gap-1">
              <History size={14} /> Verlauf
            </h3>
            {(deploys.value ?? []).length ? (
              <ul className="space-y-2">
                {(deploys.value ?? []).slice(0, 10).map((d) => (
                  <DeployRow key={d.id} d={d} admin={admin} onCancel={() => void api.websites.cancel(d.id).then(reload, (e) => notify.error('Nicht abgebrochen', errorMessage(e)))} />
                ))}
              </ul>
            ) : (
              <p className="text-xs text-[var(--muted)]">Noch keine Auslieferung.</p>
            )}
          </div>
        </div>
      </SectionCard>

      <WebsiteSettingsCard instanceId={instanceId} admin={admin} onSaved={reload} />

      <Dialog
        open={!!intent}
        onClose={() => setIntent(null)}
        title="Auslieferung freigeben?"
        testId="website-approve"
        footer={
          <>
            <Button variant="ghost" onPress={() => setIntent(null)}>
              Abbrechen
            </Button>
            <Button variant="primary" isPending={busy} onPress={() => void run()} data-testid="website-approve-run">
              Freigeben und ausliefern
            </Button>
          </>
        }
      >
        {intent ? (
          <div className="space-y-3 text-sm">
            <p>{intent.effects}</p>
            <ol className="list-decimal pl-5 space-y-1 text-xs" data-testid="website-approve-steps">
              {intent.steps.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ol>
          </div>
        ) : null}
      </Dialog>
    </>
  );
}

function DeployRow({ d, admin, onCancel }: { d: WebsiteDeploy; admin: boolean; onCancel: () => void }) {
  const fmt = useFormat();
  return (
    <li className="rounded-lg border border-[var(--border)] p-2" data-testid="website-deploy">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <StatusChip tone={DEPLOY_TONE[d.state]}>{DEPLOY_STATE_TEXT[d.state]}</StatusChip>
          <span>{d.label}</span>
        </div>
        <div className="flex items-center gap-2 text-xs text-[var(--muted)]">
          {d.actorName} · {fmt.dateTime(d.finishedAt ?? d.createdAt)}
          {admin && d.state === 'queued' ? <IconButton icon={X} size="sm" label="Auslieferung abbrechen" onPress={onCancel} /> : null}
        </div>
      </div>
      {d.error ? <p className="mt-1 text-xs text-[var(--danger)]">{d.error}</p> : null}
      {d.output ? (
        <details className="mt-1">
          <summary className="cursor-pointer text-xs text-[var(--muted)]">Ausgabe</summary>
          <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap rounded bg-[var(--default)] p-2 text-xs">{d.output}</pre>
        </details>
      ) : null}
    </li>
  );
}

function WebsiteSettingsCard({ instanceId, admin, onSaved }: { instanceId: string; admin: boolean; onSaved: () => void }) {
  const { api } = useApp();
  const fmt = useFormat();
  const data = useLoad(() => api.websites.settings(instanceId), [api, instanceId]);
  const [draft, setDraft] = useState<{ domains: string[]; env: { name: string; value: string }[]; secrets: { name: string; value?: string; remove?: boolean; known: boolean }[] } | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const load = (s: WebsiteSettings) => setDraft({ domains: [...s.domains], env: s.env.map((x) => ({ ...x })), secrets: s.secrets.map((x) => ({ name: x.name, known: true })) });
  useEffect(() => {
    if (data.value && !draft) load(data.value);
  }, [data.value, draft]);
  const s = data.value;
  if (!s || !draft) return null;
  const dirty =
    JSON.stringify(draft.domains) !== JSON.stringify(s.domains) ||
    JSON.stringify(draft.env) !== JSON.stringify(s.env) ||
    draft.secrets.some((x) => x.value !== undefined || x.remove || !x.known);
  const save = async () => {
    setBusy(true);
    try {
      const saved = await api.websites.saveSettings(instanceId, {
        domains: draft.domains.map((d) => d.trim()).filter(Boolean),
        env: draft.env.filter((x) => x.name.trim()).map((x) => ({ name: x.name.trim(), value: x.value })),
        secrets: draft.secrets.filter((x) => x.name.trim()).map((x) => ({ name: x.name.trim(), ...(x.value !== undefined ? { value: x.value } : {}), ...(x.remove ? { remove: true } : {}) })),
        expectedVersion: s.version,
      });
      setErrors({});
      data.setValue(saved);
      load(saved);
      notify.success('Einstellungen gespeichert', 'Sie wirken mit der nächsten Auslieferung.');
      onSaved();
    } catch (e) {
      const fe = (e as { fieldErrors?: { field: string; message: string }[] }).fieldErrors ?? [];
      setErrors(Object.fromEntries(fe.map((x) => [x.field, x.message])));
      if (!fe.length) notify.error('Nicht gespeichert', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <SectionCard title="Domains, Variablen und Geheimnisse" icon={Lock}>
      <div className="space-y-4 text-sm" data-testid="website-settings">
        <div>
          <h3 className="mb-2 font-medium">Domains</h3>
          <div className="space-y-2">
            {draft.domains.map((d, n) => (
              <div key={n} className="flex items-end gap-2">
                <TextField
                  aria-label={n === 0 ? 'Haupt-Domain' : `Domain ${n + 1}`}
                  className="flex-1"
                  value={d}
                  onChange={(v) => setDraft({ ...draft, domains: draft.domains.map((x, j) => (j === n ? v : x)) })}
                  error={errors[`domains.${n}`]}
                  disabled={!admin}
                  hint={n === 0 ? 'Haupt-Domain (WAF/GeoBlocking, Inhalte bearbeiten)' : undefined}
                  data-testid="website-domain"
                />
                {admin && draft.domains.length > 1 ? <IconButton icon={X} label="Domain entfernen" onPress={() => setDraft({ ...draft, domains: draft.domains.filter((_, j) => j !== n) })} /> : null}
              </div>
            ))}
            {errors.domains ? <p className="text-xs text-[var(--danger)]">{errors.domains}</p> : null}
            {admin ? (
              <Button size="sm" variant="ghost" icon={Plus} onPress={() => setDraft({ ...draft, domains: [...draft.domains, ''] })} data-testid="website-domain-add">
                Domain hinzufügen
              </Button>
            ) : null}
          </div>
        </div>
        <div>
          <h3 className="mb-2 font-medium">Variablen</h3>
          <div className="space-y-2">
            {draft.env.map((x, n) => (
              <div key={n} className="grid grid-cols-[1fr_2fr_auto] items-end gap-2">
                <TextField aria-label="Name" placeholder="NAME" value={x.name} onChange={(v) => setDraft({ ...draft, env: draft.env.map((y, j) => (j === n ? { ...y, name: v.toUpperCase() } : y)) })} error={errors[`env.${n}.name`]} disabled={!admin} />
                <TextField aria-label="Wert" value={x.value} onChange={(v) => setDraft({ ...draft, env: draft.env.map((y, j) => (j === n ? { ...y, value: v } : y)) })} error={errors[`env.${n}.value`]} disabled={!admin} />
                {admin ? <IconButton icon={X} label="Variable entfernen" onPress={() => setDraft({ ...draft, env: draft.env.filter((_, j) => j !== n) })} /> : null}
              </div>
            ))}
            {admin ? (
              <Button size="sm" variant="ghost" icon={Plus} onPress={() => setDraft({ ...draft, env: [...draft.env, { name: '', value: '' }] })} data-testid="website-env-add">
                Variable hinzufügen
              </Button>
            ) : null}
          </div>
        </div>
        <div>
          <h3 className="mb-2 font-medium">Geheimnisse</h3>
          <div className="space-y-2">
            {draft.secrets.map((x, n) =>
              x.remove ? null : (
                <div key={n} className="grid grid-cols-[1fr_2fr_auto] items-end gap-2">
                  <TextField aria-label="Name" placeholder="NAME" value={x.name} onChange={(v) => setDraft({ ...draft, secrets: draft.secrets.map((y, j) => (j === n ? { ...y, name: v.toUpperCase() } : y)) })} error={errors[`secrets.${n}.name`]} disabled={!admin || x.known} />
                  <TextField
                    aria-label="Wert"
                    type="password"
                    placeholder={x.known ? `Gespeichert ${s.secrets.find((y) => y.name === x.name) ? fmt.dateTime(s.secrets.find((y) => y.name === x.name)!.updatedAt) : ''} – leer lassen zum Behalten` : 'Wert'}
                    value={x.value ?? ''}
                    onChange={(v) => setDraft({ ...draft, secrets: draft.secrets.map((y, j) => (j === n ? { ...y, value: v || undefined } : y)) })}
                    error={errors[`secrets.${n}.value`]}
                    disabled={!admin}
                    data-testid="website-secret-value"
                  />
                  {admin ? <IconButton icon={X} label="Geheimnis entfernen" onPress={() => setDraft({ ...draft, secrets: x.known ? draft.secrets.map((y, j) => (j === n ? { ...y, remove: true, value: undefined } : y)) : draft.secrets.filter((_, j) => j !== n) })} /> : null}
                </div>
              ),
            )}
            {errors.secrets ? <p className="text-xs text-[var(--danger)]">{errors.secrets}</p> : null}
            {admin ? (
              <Button size="sm" variant="ghost" icon={Plus} onPress={() => setDraft({ ...draft, secrets: [...draft.secrets, { name: '', value: '', known: false }] })} data-testid="website-secret-add">
                Geheimnis hinzufügen
              </Button>
            ) : null}
          </div>
          <p className="mt-2 text-xs text-[var(--muted)]">Verschlüsselt gespeichert, nie angezeigt. Nur Websites mit Server erhalten Variablen und Geheimnisse zur Laufzeit; statische Websites nutzen Variablen beim Build in Forgejo.</p>
        </div>
        {admin ? (
          <div className="flex gap-2">
            <Button variant="primary" isDisabled={!dirty} isPending={busy} onPress={() => void save()} data-testid="website-settings-save">
              Speichern
            </Button>
            {dirty ? (
              <Button variant="ghost" onPress={() => load(s)}>
                Verwerfen
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
    </SectionCard>
  );
}
