/**
 * 7.4 Host-Sicherheit wie Altversion: Sicherheitsstatus je Server (nur lesend), Host-Reparatur mit Freigabe im
 * 5-Minuten-Fenster, WAF/GeoBlocking je WordPress-Domain (Sollwert speichern, nach Freigabe anwenden), Schwachstellen
 * (Wordfence Intelligence). Ein aktiver Dienst allein belegt keine Blockierung.
 */
import {
  COMPONENT_STATE_TEXT,
  GEO_MODE_TEXT,
  hostIssues,
  parseCountries,
  SERVER_JOB_STATE_TEXT,
  WAF_MODE_TEXT,
  WORDFENCE_NOTICE,
  type GeoMode,
  type HostIntent,
  type ServerJob,
  type ServerJobState,
  type WafExclusion,
  type WafMode,
  type WpSecurityPolicy,
} from '@cmx/contracts';
import { AlertTriangle, Button, Dialog, FormGrid, IconButton, NumberField, notify, RefreshCw, SectionCard, SelectField, ShieldCheck, StatusChip, TextField, useFormat, X, type Tone } from '@cmx/core';
import { useEffect, useState } from 'react';
import { useApp, useCan } from '../../app/context';
import { errorMessage, useLoad } from '../../app/hooks';

const JOB_TONE: Record<ServerJobState, Tone> = { queued: 'neutral', running: 'accent', succeeded: 'success', failed: 'danger', unknown_result: 'warning', cancelled: 'neutral', expired: 'neutral' };
const STATE_TONE: Record<string, Tone> = { active: 'success', installed: 'success', connected: 'success', enabled: 'success', writable: 'success', no: 'success', inactive: 'warning', disconnected: 'warning', pending: 'warning', disabled: 'warning', readonly: 'warning', missing: 'warning', yes: 'warning', not_installed: 'neutral', unknown: 'neutral', no_permission: 'neutral', error: 'danger' };
const state = (v: string) => <StatusChip tone={STATE_TONE[v] ?? 'neutral'}>{COMPONENT_STATE_TEXT[v] ?? v}</StatusChip>;

function useAdmin(perm: 'servers.write' | 'instances.write' | 'settings.manage') {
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

/** Server-Editor: Sicherheitsstatus, Host-Reparatur, Aufträge */
export function HostSecurityCard({ serverId, dirty }: { serverId: string; dirty: boolean }) {
  const { api } = useApp();
  const fmt = useFormat();
  const admin = useAdmin('servers.write');
  const [tick, setTick] = useState(0);
  const reload = () => setTick((n) => n + 1);
  const st = useLoad(() => api.hostSecurity.status(serverId), [api, serverId, tick]);
  const jobs = useLoad(() => api.hostSecurity.jobs(serverId), [api, serverId, tick]);
  const containers = useLoad(() => api.hostSecurity.containers(serverId), [api, serverId, tick]);
  const [intent, setIntent] = useState<(HostIntent & { containerId: string; key: string }) | null>(null);
  const [busy, setBusy] = useState(false);
  const open = (jobs.value ?? []).some((j) => j.state === 'queued' || j.state === 'running');
  useEffect(() => {
    if (!open) return;
    const t = setTimeout(reload, 2500);
    return () => clearTimeout(t);
  }, [open, tick]);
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
  const issues = h?.checkedAt ? hostIssues(h) : [];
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
                  <li key={i.text} className="flex items-start gap-2">
                    <AlertTriangle size={14} className={`mt-0.5 shrink-0 ${i.tone === 'danger' ? 'text-[var(--danger)]' : 'text-[var(--warning)]'}`} aria-hidden />
                    {i.text}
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

/** WordPress-Detail: WAF/GeoBlocking-Richtlinie und Schwachstellen */
export function WpSecurityTab({ instanceId }: { instanceId: string }) {
  const { api } = useApp();
  const fmt = useFormat();
  const admin = useAdmin('instances.write');
  const [tick, setTick] = useState(0);
  const data = useLoad(() => api.hostSecurity.wordpress(instanceId), [api, instanceId, tick]);
  const [draft, setDraft] = useState<WpSecurityPolicy | null>(null);
  const [countries, setCountries] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [intent, setIntent] = useState<(HostIntent & { key: string }) | null>(null);
  useEffect(() => {
    if (data.value && !draft) {
      setDraft(structuredClone(data.value.policy));
      setCountries(data.value.policy.geoCountries.join(', '));
    }
  }, [data.value, draft]);
  const d = data.value;
  if (!d || !draft) return <p className="text-sm text-[var(--muted)]">{data.status === 'error' ? data.error : 'Wird geladen …'}</p>;
  const policy = { ...draft, geoCountries: parseCountries(countries) };
  const dirty = JSON.stringify(policy) !== JSON.stringify(d.policy);
  const save = async () => {
    setBusy(true);
    try {
      const saved = await api.hostSecurity.savePolicy(instanceId, policy, d.version);
      setErrors({});
      setDraft(structuredClone(saved.policy));
      setCountries(saved.policy.geoCountries.join(', '));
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
    <div className="space-y-4 text-sm" data-testid="wp-security">
      <div>
        <h3 className="mb-1 font-semibold">WAF und GeoBlocking für {d.domain || '(keine Domain)'}</h3>
        <p className="text-xs text-[var(--muted)]">
          Gespeichert: Fassung {d.version || '–'} · Angewendet: {d.appliedVersion ? `Fassung ${d.appliedVersion}, ${fmt.dateTime(d.appliedAt!)}` : 'noch nie'}
          {d.observed ? ` · Auf dem Server gelesen: WAF ${COMPONENT_STATE_TEXT[d.observed.wafMode] ?? d.observed.wafMode}, GeoBlocking ${d.observed.geo === 'off' ? 'aus' : d.observed.geo}${d.observed.imported ? '' : ', nicht eingebunden'}` : ''}
        </p>
      </div>
      <FormGrid cols={2}>
        <SelectField label="WAF-Modus" value={draft.wafMode} onChange={(v) => v && setDraft({ ...draft, wafMode: v as WafMode })} options={(Object.keys(WAF_MODE_TEXT) as WafMode[]).map((k) => ({ value: k, label: WAF_MODE_TEXT[k] }))} isDisabled={!admin} />
        <NumberField label="Anomalielimit (OWASP CRS)" value={draft.anomalyThreshold} onChange={(v) => setDraft({ ...draft, anomalyThreshold: v ?? 5 })} error={errors.anomalyThreshold} disabled={!admin} hint="Vorgabe 5; höher = toleranter" />
        <SelectField label="GeoBlocking" value={draft.geoMode} onChange={(v) => v && setDraft({ ...draft, geoMode: v as GeoMode })} options={(Object.keys(GEO_MODE_TEXT) as GeoMode[]).map((k) => ({ value: k, label: GEO_MODE_TEXT[k] }))} isDisabled={!admin} data-testid="wp-sec-geo" />
        <TextField label="Länder (ISO-Codes)" value={countries} onChange={setCountries} error={errors.geoCountries} disabled={!admin || draft.geoMode === 'off'} placeholder="CH, DE, AT" data-testid="wp-sec-countries" />
      </FormGrid>
      <details open={draft.exclusions.length > 0}>
        <summary className="cursor-pointer">Eng begrenzte WAF-Ausnahmen ({draft.exclusions.length})</summary>
        <div className="mt-2 space-y-2">
          {draft.exclusions.map((x, i) => (
            <div key={i} className="grid grid-cols-[110px_1fr_1fr_auto] items-end gap-2">
              <NumberField label="CRS-Regel" value={x.ruleId} onChange={(v) => setEx(i, { ruleId: v ?? 0 })} error={errors[`exclusions.${i}.ruleId`]} disabled={!admin} />
              <TextField label="Genauer Pfad" value={x.exactPath} onChange={(v) => setEx(i, { exactPath: v })} error={errors[`exclusions.${i}.exactPath`]} placeholder="/wp-admin/post.php" disabled={!admin} />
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
          <Button onPress={() => void save()} isPending={busy} isDisabled={!dirty} data-testid="wp-sec-save">
            Richtlinie speichern
          </Button>
          <Button
            variant="primary"
            isDisabled={dirty || !d.version || d.appliedVersion === d.version}
            onPress={() => void api.hostSecurity.previewPolicy(instanceId).then((i) => setIntent({ ...i, key: crypto.randomUUID() }), (e) => notify.error('Nicht möglich', errorMessage(e)))}
            data-testid="wp-sec-apply"
          >
            Auf Server anwenden …
          </Button>
        </div>
      ) : null}
      <p className="text-xs text-[var(--muted)]">Die gespeicherte Richtlinie ist ein Sollwert. Angewendet wird sie erst nach Freigabe; lehnt Caddy die Konfiguration ab, bleibt die vorherige aktiv. Blockieren erst nach einer Testphase im Erkennungsmodus.</p>

      <div className="border-t border-[var(--border)] pt-3">
        <h3 className="mb-1 font-semibold">Schwachstellen</h3>
        <p className="text-xs text-[var(--muted)]">
          Wordfence Intelligence: {d.source.state === 'not_configured' ? 'nicht eingerichtet (Einstellungen → WordPress)' : d.source.state === 'available' ? `Stand ${d.source.checkedAt ? fmt.dateTime(d.source.checkedAt) : '–'}` : d.source.error ?? d.source.state}
        </p>
        {d.findings.length ? (
          <ul className="mt-2 space-y-2" data-testid="wp-findings">
            {d.findings.map((f) => (
              <li key={`${f.advisoryId}:${f.slug}`} data-testid="wp-finding">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{f.title}</span>
                  {f.cvss !== null ? <StatusChip tone={f.cvss >= 7 ? 'danger' : 'warning'}>CVSS {f.cvss}</StatusChip> : null}
                </div>
                <div className="text-xs text-[var(--muted)]">
                  {f.slug} {f.detectedVersion}
                  {f.cve ? ` · ${f.cve}` : ''}
                  {f.fixVersions.length ? ` · behoben in ${f.fixVersions.join(', ')}` : ' · noch keine behobene Version'} ·{' '}
                  <a href={f.referenceUrl} target="_blank" rel="noopener noreferrer" className="underline">
                    Original-Hinweis
                  </a>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-1 text-xs text-[var(--muted)]">Keine Befunde im geladenen Datenstand. Das ist kein Nachweis von Schwachstellenfreiheit.</p>
        )}
        {d.source.state !== 'not_configured' ? <p className="mt-2 text-xs text-[var(--muted)]">{WORDFENCE_NOTICE}</p> : null}
      </div>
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
  );
}

/** Einstellungen → WordPress: Wordfence-Schlüssel (global für alle Instanzen) */
export function VulnSettingsPanel() {
  const { api } = useApp();
  const fmt = useFormat();
  const [tick, setTick] = useState(0);
  const s = useLoad(() => api.hostSecurity.vulnSettings(), [api, tick]);
  const [key, setKey] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const v = s.value;
  if (!v) return <p className="text-sm text-[var(--muted)]">{s.status === 'error' ? s.error : 'Wird geladen …'}</p>;
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    try {
      await fn();
      setKey('');
      setErr('');
      notify.success(ok);
      setTick((n) => n + 1);
    } catch (e) {
      const fe = (e as { fieldErrors?: { field: string; message: string }[] }).fieldErrors ?? [];
      setErr(fe[0]?.message ?? '');
      if (!fe.length) notify.error('Nicht möglich', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-3 text-sm" data-testid="vuln-settings">
      <h3 className="font-semibold">Schwachstellendaten (Wordfence Intelligence)</h3>
      <p className="text-[var(--muted)]">Der API-Schlüssel gilt für alle WordPress-Instanzen dieser Installation. CMX lädt den Feed täglich und behält nur Hinweise zu installierten Plugins, Themes und WordPress selbst.</p>
      <TextField
        label="Wordfence-API-Schlüssel"
        type="password"
        value={key}
        onChange={setKey}
        error={err}
        placeholder={v.keyConfigured ? 'Gespeichert – leer lassen, um ihn zu behalten' : ''}
        data-testid="vuln-key"
      />
      <div className="flex flex-wrap gap-2">
        <Button onPress={() => void run(() => api.hostSecurity.saveVulnSettings({ apiKey: key.trim(), expectedVersion: v.version }), 'Schlüssel gespeichert')} isDisabled={!key.trim()} isPending={busy} data-testid="vuln-save">
          Speichern
        </Button>
        {v.keyConfigured ? (
          <>
            <Button variant="ghost" onPress={() => void run(() => api.hostSecurity.refreshVulns(), 'Schwachstellendaten abgerufen')} isDisabled={busy}>
              Jetzt abrufen
            </Button>
            <Button variant="ghost" onPress={() => void run(() => api.hostSecurity.saveVulnSettings({ remove: true, expectedVersion: v.version }), 'Schlüssel entfernt')} isDisabled={busy}>
              Schlüssel entfernen
            </Button>
          </>
        ) : null}
      </div>
      <p className="text-xs text-[var(--muted)]" data-testid="vuln-state">
        Zustand: {v.state === 'not_configured' ? 'nicht eingerichtet' : v.state === 'available' ? `aktuell (${v.advisories} relevante Hinweise${v.checkedAt ? `, ${fmt.dateTime(v.checkedAt)}` : ''})` : v.state === 'unavailable' ? `nicht erreichbar – ${v.error ?? ''}` : v.state === 'fetching' ? 'wird geladen' : 'eingerichtet, noch nicht abgerufen'}
      </p>
      <p className="text-xs text-[var(--muted)]">{v.notice}</p>
    </div>
  );
}
