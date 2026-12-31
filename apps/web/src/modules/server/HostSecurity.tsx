/**
 * 7.4 Host-Sicherheit wie Altversion: Sicherheitsstatus je Server (nur lesend), Host-Reparatur mit Freigabe im
 * 5-Minuten-Fenster, WAF/GeoBlocking je Instanz-Domain (Sollwert speichern, nach Freigabe anwenden). Ein aktiver
 * Dienst allein belegt keine Blockierung.
 */
import {
  COMPONENT_STATE_TEXT,
  HOST_ACTION_STATE_TEXT,
  HOST_ACTIONS,
  hostActionConfirm,
  type HostActionKind,
  type HostActionRun,
  GEO_MODE_TEXT,
  hostIssues,
  COUNTRY_CATALOG,
  countryName,
  SERVER_JOB_STATE_TEXT,
  WAF_MODE_TEXT,
  WAF_STAGE_TEXT,
  type GeoMode,
  type HostIntent,
  type ServerJob,
  type ServerJobState,
  type WafExclusion,
  type WafMode,
  type SiteSecurityPolicy,
} from '@cmx/contracts';
import { useLiveErrors } from '../../app/live-errors';
import { AlertTriangle, Button, Dialog, FormGrid, IconButton, NumberField, notify, RefreshCw, SectionCard, SelectField, ShieldCheck, StatusChip, TextField, useFormat, X, type Tone } from '@cmx/core';
import { useEffect, useState } from 'react';
import { useApp, useCan } from '../../app/context';
import { errorMessage, useLoad } from '../../app/hooks';
import { PortList } from './HostPorts';

const JOB_TONE: Record<ServerJobState, Tone> = { queued: 'neutral', running: 'accent', succeeded: 'success', failed: 'danger', unknown_result: 'warning', cancelled: 'neutral', expired: 'neutral' };
const STATE_TONE: Record<string, Tone> = { active: 'success', installed: 'success', connected: 'success', enabled: 'success', writable: 'success', no: 'success', inactive: 'warning', disconnected: 'warning', pending: 'warning', disabled: 'warning', readonly: 'warning', missing: 'warning', yes: 'warning', not_installed: 'neutral', unknown: 'neutral', no_permission: 'neutral', error: 'danger' };
const state = (v: string) => <StatusChip tone={STATE_TONE[v] ?? 'neutral'}>{COMPONENT_STATE_TEXT[v] ?? v}</StatusChip>;

function useAdmin(perm: 'servers.write' | 'instances.write') {
  const { session } = useApp();
  const can = useCan();
  return session.user.role === 'admin' && can(perm);
}

/** Freigabe mit Wirkung, Schritten und ggf. Zeitfenster */
function ApproveDialog({ intent, title, busy, onClose, onConfirm }: { intent: HostIntent | null; title: string; busy: boolean; onClose: () => void; onConfirm: () => void }) {
  const fmt = useFormat();
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!intent?.window) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [intent]);
  const left = intent?.window ? Math.max(0, Math.round((Date.parse(intent.window.end) - now) / 1000)) : null;
  return (
    <Dialog
      open={!!intent}
      onClose={onClose}
      title={title}
      testId="host-approve"
      footer={
        <>
          <Button variant="ghost" onPress={onClose}>
            Abbrechen
          </Button>
          <Button variant="primary" isPending={busy} isDisabled={left === 0} onPress={onConfirm} data-testid="host-approve-run">
            Freigeben und ausführen
          </Button>
        </>
      }
    >
      {intent ? (
        <div className="space-y-3 text-sm">
          <p>{intent.effects}</p>
          <ol className="list-decimal space-y-1 pl-5 font-mono text-xs" data-testid="host-approve-steps">
            {intent.steps.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ol>
          {intent.window ? (
            <p className="text-xs text-[var(--muted)]">
              Ausführung nur im Fenster {fmt.dateTime(intent.window.start)} – {fmt.dateTime(intent.window.end)}
              {left !== null ? ` (noch ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')} Min.)` : ''}. Danach verfällt die Freigabe.
            </p>
          ) : null}
        </div>
      ) : null}
    </Dialog>
  );
}

function JobList({ jobs, onCancel }: { jobs: ServerJob[]; onCancel?: (j: ServerJob) => void }) {
  const fmt = useFormat();
  if (!jobs.length) return <p className="text-sm text-[var(--muted)]">Noch keine Aufträge.</p>;
  return (
    <ul className="divide-y divide-[var(--separator)] text-sm" data-testid="server-jobs">
      {jobs.map((j) => (
        <li key={j.id} className="py-2" data-testid="server-job">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium">{j.label}</span>
            <StatusChip tone={JOB_TONE[j.state]}>{SERVER_JOB_STATE_TEXT[j.state]}</StatusChip>
            <span className="text-xs text-[var(--muted)]">
              {fmt.dateTime(j.createdAt)} · {j.actorName}
            </span>
            {onCancel && j.state === 'queued' ? <IconButton icon={X} size="sm" label={`${j.label} abbrechen`} onPress={() => onCancel(j)} /> : null}
          </div>
          {j.error ? <div className="text-[var(--danger)]">{j.error}</div> : null}
          {j.output ? (
            <details className="mt-1">
              <summary className="cursor-pointer text-xs text-[var(--muted)]">Ausgabe</summary>
              <pre className="mt-1 max-h-60 overflow-auto rounded-lg bg-[var(--surface-secondary)] p-2 text-xs whitespace-pre-wrap break-all">{j.output}</pre>
            </details>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

const RUN_TONE: Record<HostActionRun['state'], Tone> = { queued: 'neutral', running: 'accent', succeeded: 'success', failed: 'danger', unknown_result: 'warning' };

/** Rückfrage vor einer Reparatur (Wirkung in einem Satz); `hosting` = Hosting-Server statt eigener CMX-Server */
function ActionConfirm({ action, hosting, busy, onClose, onConfirm }: { action: HostActionKind | null; hosting: boolean; busy: boolean; onClose: () => void; onConfirm: () => void }) {
  return (
    <Dialog
      open={!!action}
      onClose={onClose}
      title={action ? HOST_ACTIONS[action].label : ''}
      testId="host-action-confirm"
      footer={
        <>
          <Button variant="ghost" onPress={onClose}>
            Abbrechen
          </Button>
          <Button variant="primary" isPending={busy} onPress={onConfirm} data-testid="host-action-run">
            Ausführen
          </Button>
        </>
      }
    >
      {action ? <p className="text-sm">{hostActionConfirm(action, !hosting)}</p> : null}
    </Dialog>
  );
}

/** Server-Editor: Sicherheitsstatus, Reparaturen (eigener Server), Host-Reparatur, Aufträge */
export function HostSecurityCard({ serverId, dirty, onChanged }: { serverId: string; dirty: boolean; onChanged?: () => void }) {
  const { api } = useApp();
  const fmt = useFormat();
  const admin = useAdmin('servers.write');
  const [tick, setTick] = useState(0);
  const reload = () => setTick((n) => n + 1);
  const st = useLoad(() => api.hostSecurity.status(serverId), [api, serverId, tick]);
  const jobs = useLoad(() => api.hostSecurity.jobs(serverId), [api, serverId, tick]);
  const containers = useLoad(() => api.hostSecurity.containers(serverId), [api, serverId, tick]);
  const ports = useLoad(() => api.hostSecurity.ports(serverId), [api, serverId, tick]);
  const [intent, setIntent] = useState<(HostIntent & { containerId: string; key: string }) | null>(null);
  const [busy, setBusy] = useState(false);
  const repairs = useLoad(() => api.hostSecurity.actions(serverId), [api, serverId, tick]);
  const [confirm, setConfirm] = useState<HostActionKind | null>(null);
  const runningRepair = (repairs.value?.runs ?? []).some((r) => r.state === 'queued' || r.state === 'running');
  const open = (jobs.value ?? []).some((j) => j.state === 'queued' || j.state === 'running') || runningRepair;
  useEffect(() => {
    if (!open) return;
    const t = setTimeout(reload, 2500);
    return () => clearTimeout(t);
  }, [open, tick]);
  // fertige Reparatur: Notizen im Editor neu laden
  const [wasRunning, setWasRunning] = useState(false);
  useEffect(() => {
    if (wasRunning && !runningRepair) onChanged?.();
    setWasRunning(runningRepair);
  }, [runningRepair]); // eslint-disable-line react-hooks/exhaustive-deps
  const canRepair = (k: HostActionKind) => admin && !!repairs.value?.available && (!repairs.value.kinds || repairs.value.kinds.includes(k));
  const runAction = async () => {
    if (!confirm) return;
    const a = confirm;
    setBusy(true);
    try {
      await api.hostSecurity.runAction(serverId, a);
      notify.success(`${HOST_ACTIONS[a].label}: gestartet`, 'Das Ergebnis erscheint gleich als Notiz am Server.');
      setConfirm(null);
      reload();
    } catch (e) {
      notify.error('Nicht möglich', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const act = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    try {
      await fn();
      notify.success(ok);
      reload();
    } catch (e) {
      notify.error('Nicht möglich', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const h = st.value;
  const issues = h?.checkedAt ? hostIssues(h, !!h.own) : [];
  return (
    <SectionCard
      title="Sicherheit"
      icon={ShieldCheck}
      actions={
        admin ? (
          <Button size="sm" icon={RefreshCw} isDisabled={dirty || busy} onPress={() => void act(() => api.hostSecurity.refresh(serverId), 'Sicherheitsstatus wird abgerufen')} data-testid="host-sec-refresh">
            Status abrufen
          </Button>
        ) : null
      }
    >
      <div className="space-y-3 text-sm" data-testid="host-security">
        {h?.error ? <p className="text-[var(--danger)]">Letzte Abfrage fehlgeschlagen: {h.error}</p> : null}
        {!h?.checkedAt ? (
          <p className="text-[var(--muted)]">Noch kein Sicherheitsstatus. Wird über den CMX-Zugang nur lesend vom Server gelesen.</p>
        ) : (
          <>
            <p className="text-xs text-[var(--muted)]">Quelle: Zielserver · {fmt.dateTime(h.checkedAt)}</p>
            <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5">
              {(
                [
                  ['Caddy', h.caddy],
                  ['Coraza (OWASP CRS)', h.coraza],
                  ['GeoIP', h.geoip],
                  ['CMX-Layout', h.cmxLayout],
                  ['CrowdSec', h.crowdsec],
                  ['Wazuh-Agent', h.wazuh],
                  ['Wazuh-Verbindung', h.wazuhConnection],
                  ['Wazuh-Dateiintegrität', h.wazuhFim],
                  ['Firewall', h.firewall],
                  ['SSH mit Passwort', h.sshPasswordAuth],
                  ['SSH als root', h.sshRootLogin],
                ] as const
              ).map(([k, v]) => (
                <div key={k} className="contents">
                  <dt className="text-[var(--muted)]">{k}</dt>
                  <dd>{state(v)}</dd>
                </div>
              ))}
              <dt className="text-[var(--muted)]">Sicherheitsupdates</dt>
              <dd>{h.securityUpdates ?? 'unbekannt'}</dd>
              <dt className="text-[var(--muted)]">Neustart nötig</dt>
              <dd>{h.rebootRequired === null ? 'unbekannt' : h.rebootRequired ? 'ja' : 'nein'}</dd>
            </dl>
            <p className="text-xs text-[var(--muted)]">Wirksamkeit im produktiven Anfragepfad: nicht nachgewiesen. Ein aktiver Dienst allein bestätigt keine Blockierung.</p>
            {issues.length ? (
              <ul className="space-y-1" data-testid="host-issues">
                {issues.map((i) => (
                  <li key={i.key} className="flex items-start gap-2" data-testid={`host-issue-${i.key}`}>
                    <AlertTriangle size={14} className={`mt-0.5 shrink-0 ${i.tone === 'danger' ? 'text-[var(--danger)]' : 'text-[var(--warning)]'}`} aria-hidden />
                    <span className="flex-1">{i.text}</span>
                    {/* Reparatur per Knopf: eigener CMX-Server mit Reparatur-Dienst (17.12.2026), Hosting-Server nur Neustart (22.12.2026) */}
                    {i.fix && canRepair(i.fix) ? (
                      <Button size="sm" variant="ghost" className="-my-1" isDisabled={dirty || busy || runningRepair} onPress={() => setConfirm(i.fix!)} data-testid={`host-fix-${i.fix}`}>
                        {HOST_ACTIONS[i.fix].label}
                      </Button>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : null}
            {h.domains.length ? (
              <ul className="space-y-1" data-testid="host-domains">
                {h.domains.map((d) => (
                  <li key={d.domain}>
                    <span className="font-medium">{d.domain}</span> · WAF {COMPONENT_STATE_TEXT[d.wafMode] ?? d.wafMode} · GeoBlocking {d.geo === 'off' ? 'aus' : d.geo}
                    {d.imported ? '' : ' · nicht eingebunden'}
                  </li>
                ))}
              </ul>
            ) : null}
            {h.events.length ? (
              <details>
                <summary className="cursor-pointer">Coraza-Ereignisse ({h.events.length})</summary>
                <ul className="mt-1 space-y-1 text-xs">
                  {h.events.map((e, i) => (
                    <li key={i}>
                      {fmt.dateTime(e.at)} · {e.domain ?? 'Domain nicht zugeordnet'} · Regel {e.ruleId} · {e.message} <span className="text-[var(--muted)]">{e.uri}</span>
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
            {h.decisions.length ? (
              <details>
                <summary className="cursor-pointer">CrowdSec-Entscheidungen ({h.decisions.length}, serverweit)</summary>
                <ul className="mt-1 space-y-1 text-xs">
                  {h.decisions.map((d, i) => (
                    <li key={i}>
                      {d.value} · {d.scenario} · Quelle {d.origin} · Restdauer {d.duration}
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
          </>
        )}
        {ports.value?.ports.length ? (
          <div className="border-t border-[var(--border)] pt-3">
            <span className="font-semibold">Offene Ports</span>
            <PortList value={ports.value} onChange={ports.setValue} />
          </div>
        ) : null}
        {repairs.value && (canRepair('doctor') || repairs.value.reason || repairs.value.runs.length) ? (
          <div className="border-t border-[var(--border)] pt-3" data-testid="host-repairs">
            <div className="mb-2 flex items-center gap-2">
              <span className="font-semibold">Reparaturen</span>
              {canRepair('doctor') ? (
                <Button size="sm" variant="ghost" isDisabled={dirty || busy || runningRepair} onPress={() => setConfirm('doctor')} data-testid="host-fix-doctor">
                  {HOST_ACTIONS.doctor.label}
                </Button>
              ) : null}
            </div>
            {repairs.value.reason ? <p className="text-[var(--muted)]">{repairs.value.reason}</p> : null}
            {repairs.value.runs.length ? (
              <ul className="divide-y divide-[var(--separator)]" data-testid="host-repair-runs">
                {repairs.value.runs.slice(0, 5).map((r) => (
                  <li key={r.id} className="flex flex-wrap items-center gap-2 py-1.5">
                    <span className="font-medium">{r.label}</span>
                    <StatusChip tone={RUN_TONE[r.state]}>{HOST_ACTION_STATE_TEXT[r.state]}</StatusChip>
                    <span className="text-xs text-[var(--muted)]">
                      {fmt.dateTime(r.requestedAt)} · {r.actorName}
                    </span>
                  </li>
                ))}
              </ul>
            ) : canRepair('doctor') ? (
              <p className="text-[var(--muted)]">Noch keine Reparaturen. Ergebnisse stehen als Notiz am Server.</p>
            ) : null}
          </div>
        ) : null}
        <ActionConfirm action={confirm} hosting={!!repairs.value?.kinds} busy={busy} onClose={() => setConfirm(null)} onConfirm={() => void runAction()} />
        <div className="border-t border-[var(--border)] pt-3">
          <div className="mb-2 flex items-center gap-2">
            <span className="font-semibold">Host-Reparatur</span>
            {admin ? (
              <Button size="sm" variant="ghost" isDisabled={dirty || busy} onPress={() => void act(() => api.hostSecurity.refreshContainers(serverId), 'Gestoppte Container werden gelesen')} data-testid="host-containers-refresh">
                Gestoppte Container lesen
              </Button>
            ) : null}
          </div>
          {(containers.value ?? []).length ? (
            <ul className="space-y-1" data-testid="host-containers">
              {containers.value!.map((c) => (
                <li key={c.containerId} className="flex flex-wrap items-center gap-2" data-testid="host-container">
                  <span className="font-medium">{c.name}</span>
                  <span className="text-xs text-[var(--muted)]">
                    {c.project ? `${c.project}/${c.service} · ` : ''}
                    {c.state} · {c.containerId.slice(0, 12)}
                  </span>
                  {admin ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      onPress={() => void api.hostSecurity.previewRepair(serverId, c.containerId).then((i) => setIntent({ ...i, containerId: c.containerId, key: crypto.randomUUID() }), (e) => notify.error('Nicht möglich', errorMessage(e)))}
                      data-testid="host-container-start"
                    >
                      Starten …
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-[var(--muted)]">Keine gestoppten Container bekannt.</p>
          )}
        </div>
        <details className="border-t border-[var(--border)] pt-3" open={open}>
          <summary className="cursor-pointer font-semibold">Serveraufträge</summary>
          <div className="mt-2">
            <JobList jobs={jobs.value ?? []} onCancel={admin ? (j) => void act(() => api.hostSecurity.cancel(j.id), 'Auftrag abgebrochen') : undefined} />
          </div>
        </details>
      </div>
      <ApproveDialog
        intent={intent}
        title="Host-Reparatur freigeben?"
        busy={busy}
        onClose={() => setIntent(null)}
        onConfirm={() =>
          void act(async () => {
            await api.hostSecurity.repair(serverId, intent!.containerId, intent!.window!, intent!.intentHash, intent!.key);
            setIntent(null);
          }, 'Host-Reparatur eingeplant')
        }
      />
    </SectionCard>
  );
}

/** WAF und GeoBlocking je Instanz-Domain (Caddy mit Coraza/OWASP CRS), angewendet nur nach Freigabe */
export function SiteSecurityCard({ instanceId, dirty: editorDirty }: { instanceId: string; dirty: boolean }) {
  const { api } = useApp();
  const fmt = useFormat();
  const admin = useAdmin('instances.write');
  const [tick, setTick] = useState(0);
  const data = useLoad(() => api.hostSecurity.site(instanceId), [api, instanceId, tick]);
  const [draft, setDraft] = useState<SiteSecurityPolicy | null>(null);
  const [saveErrors, setErrors] = useState<Record<string, string>>({});
  const errors = useLiveErrors(saveErrors, draft);
  const [busy, setBusy] = useState(false);
  const [intent, setIntent] = useState<(HostIntent & { key: string }) | null>(null);
  useEffect(() => {
    if (data.value && !draft) setDraft(structuredClone(data.value.policy));
  }, [data.value, draft]);
  const d = data.value;
  if (!d || !draft)
    return (
      <SectionCard title="WAF und GeoBlocking" icon={ShieldCheck}>
        <p className="text-sm text-[var(--muted)]">{data.status === 'error' ? data.error : 'Wird geladen …'}</p>
      </SectionCard>
    );
  const policy = draft;
  const dirty = JSON.stringify(policy) !== JSON.stringify(d.policy);
  const save = async () => {
    setBusy(true);
    try {
      const saved = await api.hostSecurity.savePolicy(instanceId, policy, d.version);
      setErrors({});
      setDraft(structuredClone(saved.policy));
      data.setValue({ ...d, ...saved });
      setTick((n) => n + 1);
      notify.success('Richtlinie gespeichert', 'Sie wirkt erst nach „Auf Server anwenden“.');
    } catch (e) {
      const fe = (e as { fieldErrors?: { field: string; message: string }[] }).fieldErrors ?? [];
      setErrors(Object.fromEntries(fe.map((x) => [x.field, x.message])));
      if (!fe.length) notify.error('Nicht gespeichert', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const setEx = (i: number, x: Partial<WafExclusion>) => setDraft({ ...draft, exclusions: draft.exclusions.map((e, j) => (j === i ? { ...e, ...x } : e)) });
  return (
    <SectionCard title="WAF und GeoBlocking" icon={ShieldCheck}>
      <div className="space-y-4 text-sm" data-testid="site-security">
        <div>
          <p className="mb-1 font-medium">{d.domain || '(keine Domain)'}</p>
          <p className="text-xs text-[var(--muted)]">
            Gespeichert: Fassung {d.version || '–'} · Angewendet: {d.appliedVersion ? `Fassung ${d.appliedVersion}, ${fmt.dateTime(d.appliedAt!)}` : 'noch nie'}
            {d.observed ? ` · Auf dem Server gelesen: WAF ${COMPONENT_STATE_TEXT[d.observed.wafMode] ?? d.observed.wafMode}, GeoBlocking ${d.observed.geo === 'off' ? 'aus' : d.observed.geo}${d.observed.imported ? '' : ', nicht eingebunden'}` : ''}
          </p>
        </div>
        {/* GeoBlocking einfach (Reiny 20.12.2026): Länder mit der bestehenden Suchauswahl anklicken, WAF-Feinheiten unter „Erweitert“ */}
        <FormGrid cols={2}>
          <SelectField label="GeoBlocking" value={draft.geoMode} onChange={(v) => v && setDraft({ ...draft, geoMode: v as GeoMode })} options={(Object.keys(GEO_MODE_TEXT) as GeoMode[]).map((k) => ({ value: k, label: GEO_MODE_TEXT[k] }))} isDisabled={!admin} data-testid="site-sec-geo" />
          <SelectField
            label="Land hinzufügen"
            value={null}
            onChange={(c) => c && !draft.geoCountries.includes(c) && setDraft({ ...draft, geoCountries: [...draft.geoCountries, c] })}
            options={COUNTRY_CATALOG.filter((c) => !draft.geoCountries.includes(c.code)).map((c) => ({ value: c.code, label: `${c.name} (${c.code})` }))}
            placeholder="Land suchen …"
            error={errors.geoCountries}
            isDisabled={!admin || draft.geoMode === 'off'}
            data-testid="site-sec-countries"
          />
        </FormGrid>
        {draft.geoCountries.length ? (
          <div className="flex flex-wrap gap-1.5" data-testid="site-sec-country-list" aria-label="Gewählte Länder">
            {draft.geoCountries.map((c) => (
              <span key={c} className="inline-flex items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--surface-secondary)] py-0.5 pl-3 pr-1 text-sm" data-testid="site-sec-country">
                {countryName(c)} ({c})
                {admin ? <IconButton icon={X} size="sm" label={`${countryName(c)} entfernen`} onPress={() => setDraft({ ...draft, geoCountries: draft.geoCountries.filter((x) => x !== c) })} /> : null}
              </span>
            ))}
          </div>
        ) : draft.geoMode !== 'off' ? (
          <p className="text-xs text-[var(--muted)]">Noch kein Land gewählt.</p>
        ) : null}
        <details open={draft.exclusions.length > 0}>
          <summary className="cursor-pointer">Erweitert: WAF ({draft.wafMode === 'auto' ? `Automatisch, ${WAF_STAGE_TEXT[d.wafStage as 0]}` : WAF_MODE_TEXT[draft.wafMode]}{draft.exclusions.length ? `, ${draft.exclusions.length} Ausnahmen` : ''})</summary>
          <div className="mt-2 space-y-3">
            <FormGrid cols={2}>
              <SelectField label="WAF-Modus" value={draft.wafMode} onChange={(v) => v && setDraft({ ...draft, wafMode: v as WafMode })} options={(Object.keys(WAF_MODE_TEXT) as WafMode[]).map((k) => ({ value: k, label: WAF_MODE_TEXT[k] }))} isDisabled={!admin} />
              <NumberField label="Anomalielimit (OWASP CRS)" value={draft.anomalyThreshold} onChange={(v) => setDraft({ ...draft, anomalyThreshold: v ?? 5 })} error={errors.anomalyThreshold} disabled={!admin} hint="Vorgabe 5; höher = toleranter" />
            </FormGrid>
            <p className="text-sm font-medium">Eng begrenzte WAF-Ausnahmen ({draft.exclusions.length})</p>
            {draft.exclusions.map((x, i) => (
              <div key={i} className="grid grid-cols-[110px_1fr_1fr_auto] items-end gap-2">
                <NumberField label="CRS-Regel" value={x.ruleId} onChange={(v) => setEx(i, { ruleId: v ?? 0 })} error={errors[`exclusions.${i}.ruleId`]} disabled={!admin} />
                <TextField label="Genauer Pfad" value={x.exactPath} onChange={(v) => setEx(i, { exactPath: v })} error={errors[`exclusions.${i}.exactPath`]} placeholder="/admin/login" disabled={!admin} />
                <TextField label="Begründung" value={x.reason} onChange={(v) => setEx(i, { reason: v })} error={errors[`exclusions.${i}.reason`]} disabled={!admin} />
                {admin ? <IconButton icon={X} label="Ausnahme entfernen" onPress={() => setDraft({ ...draft, exclusions: draft.exclusions.filter((_, j) => j !== i) })} /> : null}
              </div>
            ))}
            {admin ? (
              <Button size="sm" variant="ghost" isDisabled={draft.exclusions.length >= 50} onPress={() => setDraft({ ...draft, exclusions: [...draft.exclusions, { ruleId: 942100, exactPath: '', reason: '' }] })}>
                Ausnahme hinzufügen
              </Button>
            ) : null}
            <p className="text-xs text-[var(--muted)]">Nur eine einzelne CRS-Regel für einen genauen Pfad dieser Domain. Keine Platzhalter oder globalen Ausnahmen.</p>
          </div>
        </details>
        {admin ? (
          <div className="flex flex-wrap gap-2">
            <Button onPress={() => void save()} isPending={busy} isDisabled={!dirty} data-testid="site-sec-save">
              Richtlinie speichern
            </Button>
            <Button
              variant="primary"
              isDisabled={dirty || editorDirty || !d.version || d.appliedVersion === d.version}
              onPress={() => void api.hostSecurity.previewPolicy(instanceId).then((i) => setIntent({ ...i, key: crypto.randomUUID() }), (e) => notify.error('Nicht möglich', errorMessage(e)))}
              data-testid="site-sec-apply"
            >
              Auf Server anwenden …
            </Button>
          </div>
        ) : null}
        <p className="text-xs text-[var(--muted)]">Die gespeicherte Richtlinie ist ein Sollwert. Angewendet wird sie erst nach Freigabe; lehnt Caddy die Konfiguration ab, bleibt die vorherige aktiv. Im Modus «Automatisch» beobachtet die Web-Firewall zuerst nur und blockiert dann in drei Stufen. Weist sie wahrscheinlich echte Besucher ab, stellt CMX One sie sofort zurück.</p>
  
        <ApproveDialog
          intent={intent}
          title="Richtlinie auf dem Server anwenden?"
          busy={busy}
          onClose={() => setIntent(null)}
          onConfirm={() => {
            setBusy(true);
            void api.hostSecurity
              .applyPolicy(instanceId, intent!.intentHash, intent!.key)
              .then(
                () => (setIntent(null), notify.success('Anwendung eingeplant'), setTick((n) => n + 1)),
                (e) => notify.error('Nicht eingeplant', errorMessage(e)),
              )
              .finally(() => setBusy(false));
          }}
        />
      </div>
    </SectionCard>
  );
}
