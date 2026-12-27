import { ApiError, isIpv4, webscanEntries, type WebscanCandidate, type WebscanCheck, type WebscanOverview, type WebscanRun } from '@cmx/contracts';
import { Button, Dialog, Download, EmptyState, ErrorState, FileText, IconButton, LoadingState, notify, PageHeader, Radar, RotateCcw, SectionCard, SelectField, StatusChip, TextField, useFormat } from '@cmx/core';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useApp, useCan } from '../../app/context';
import { errorMessage, useLoad } from '../../app/hooks';
import { href, navigate, useRoute } from '../../app/router';
import { HostKeyCheck } from './CmxAccess';
import { saveBlob } from '../files/FileContent';
import { CopyField } from '../shared/CopyField';

const HERE = 'cmx';
const FREE = 'free';
type PendingScanner = WebscanOverview['pending'][number];
const DOMAIN = /^([\p{L}\p{N}]([\p{L}\p{N}-]*[\p{L}\p{N}])?\.)+\p{L}{2,}$/u;
const fieldError = (e: unknown, field: string) => (e instanceof ApiError ? e.fieldErrors.find((f) => f.field === field)?.message : undefined);

/**
 * WebScan (Reiny 24.12.2026, Regel 123): eingetragenen Server wählen (IP und Domain sind dann ausgefüllt) oder einen Namen
 * eingeben, prüfen wem die Adresse gehört, scannen. Der Bericht steht danach in der Liste. Der Scan läuft auf dem Server weiter, auch wenn die Seite verlassen wird.
 */
export function WebscanPage() {
  const { api } = useApp();
  const can = useCan();
  const [data, setData] = useState<WebscanOverview | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const preset = useRoute().params.get('server');
  /** gewünschter Scanner; `from` unten weicht aus, wenn er selbst geprüft wird */
  const [scanner, setScanner] = useState<string | null>(null);
  const [target, setTarget] = useState<string | null>(null);
  const [entering, setEntering] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [targets, setTargets] = useState('');
  const [domains, setDomains] = useState('');
  const [found, setFound] = useState<WebscanCheck | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  /** Dialog „Neuer Scanner“; mit Eintrag für einen Server, dem nur der Zugang fehlt */
  const [adding, setAdding] = useState<Partial<PendingScanner> | null>(null);
  const wasRunning = useRef(false);
  const top = useRef<HTMLDivElement>(null);
  const allowed = can('servers.write') && can('files.write');
  const running = data?.runs.find((r) => r.state === 'running');

  const load = useCallback(async () => {
    const d = await api.webscan.overview();
    setData(d);
    setLoadError(null);
    // zuletzt benutzter Scanner, sonst der einzige vorhandene
    const last = d.runs[0] ? (d.runs[0].serverId ?? HERE) : d.servers.length === 1 ? d.servers[0]!.id : HERE;
    setScanner((s) => s ?? (last === HERE || d.servers.some((x) => x.id === last) ? last : HERE));
    const active = d.runs.some((r) => r.state === 'running');
    if (wasRunning.current && !active) {
      const r = d.runs[0];
      if (r?.state === 'succeeded') notify.success('WebScan fertig', `Der Bericht zu ${r.name} steht in der Liste.`);
      else notify.error('WebScan fehlgeschlagen', r?.error ?? undefined);
    }
    wasRunning.current = active;
  }, [api]);

  useEffect(() => {
    load().catch((e) => setLoadError(errorMessage(e)));
  }, [load]);
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => void load().catch(() => undefined), 3000);
    return () => clearInterval(t);
  }, [running, load]);

  const chosen = data?.candidates.find((c) => c.id === target);
  const all = [...(data?.servers ?? []).map((s) => ({ value: s.id, label: s.name })), { value: HERE, label: 'CMX One (dieser Server)' }];
  // nie von dem Server aus, der geprüft wird: Er sähe sich selbst nicht von aussen
  const others = all.filter((o) => !chosen || (o.value !== chosen.id && !(o.value === HERE && chosen.self)));
  const scannerOptions = others.length ? others : all;
  const from = scannerOptions.some((o) => o.value === scanner) ? scanner : scannerOptions[0]!.value;
  // eingetragen, aber ohne geprüften Zugang: steht mit in der Liste, die Wahl führt direkt zum Verbinden
  const pending = allowed ? (data?.pending ?? []).filter((s) => s.id !== chosen?.id) : [];
  const input = { name: name.trim(), targetServerId: chosen?.id ?? null, serverId: from === HERE ? null : from, targets: webscanEntries(targets), domains: webscanEntries(domains) };
  const reset = () => (setFound(null), setErr(null));
  const edit = (set: (v: string) => void) => (v: string) => (set(v), reset());
  const choose = (c: WebscanCandidate | null) => {
    setTarget(c?.id ?? null);
    setName(c?.name ?? '');
    setTargets(c?.target ?? '');
    setDomains(c?.domains.join(', ') ?? '');
    reset();
  };
  /** nicht eingetragen: Der Text ist der Name, eine Adresse steht gleich auch im passenden Feld */
  const typed = (text: string) => {
    if (target) (setTargets(''), setDomains(''));
    setTarget(null);
    setName(text);
    if (isIpv4(text)) setTargets(text);
    else if (DOMAIN.test(text)) setDomains(text);
    reset();
  };
  const applied = useRef(false);
  useEffect(() => {
    const c = data?.candidates.find((x) => x.id === preset);
    if (!c || applied.current) return;
    applied.current = true;
    choose(c);
  });
  const act = async (fn: () => Promise<void>) => {
    setBusy(true);
    setErr(null);
    try {
      await fn();
    } catch (e) {
      setErr(e);
      setFound(null);
    } finally {
      setBusy(false);
    }
  };
  const start = () =>
    act(async () => {
      await api.webscan.start({ ...input, confirmed: found!.targets.map((t) => t.ip) });
      setFound(null);
      await load();
    });
  const again = (r: WebscanRun) => {
    setTarget(data?.candidates.some((c) => c.id === r.targetServerId) ? r.targetServerId : null);
    setName(r.name);
    setTargets(r.targets.join(', '));
    setDomains(r.domains.join(', '));
    const id = r.serverId ?? HERE;
    if (id === HERE || data?.servers.some((s) => s.id === id)) setScanner(id);
    reset();
    top.current?.scrollIntoView({ behavior: 'smooth' });
  };
  const done = data?.runs.filter((r) => r.state !== 'running') ?? [];
  return (
    <div ref={top} className="space-y-4" data-testid="page-webscan">
      <PageHeader title="WebScan" icon={Radar} subtitle="Internetanschluss und Domain eines Kunden von aussen prüfen. Das Ergebnis ist ein Bericht als PDF." />
      {!data ? (
        loadError ? <ErrorState message={loadError} onRetry={() => void load().catch((e) => setLoadError(errorMessage(e)))} /> : <LoadingState />
      ) : (
        <>
          <SectionCard title={running ? 'Scan läuft' : 'Neuer Scan'} icon={Radar}>
            {running ? (
              <div className="text-sm" role="status" data-testid="webscan-running">
                <div className="font-medium">
                  {running.name}: {[...running.targets, ...running.domains].join(', ')}
                </div>
                <div className="text-[var(--muted)]">{running.step}</div>
                <div className="text-[var(--muted)]">Von {running.scanner}. Du kannst die Seite verlassen, der Scan läuft weiter.</div>
              </div>
            ) : (
              <div className="space-y-3">
                <SelectField
                  label="Was soll geprüft werden?"
                  value={target ?? (name ? FREE : null)}
                  onChange={(v) => v !== FREE && choose(data.candidates.find((c) => c.id === v) ?? null)}
                  options={[
                    ...data.candidates.map((c) => ({ value: c.id, label: c.id === target ? name : c.name, description: [c.target, ...c.domains.filter((d) => d !== c.target).slice(0, 2)].filter(Boolean).join(' · '), group: c.external ? 'Externe Server' : 'Meine Server', badge: c.external ? 'Extern' : undefined })),
                    ...(!target && name ? [{ value: FREE, label: name, group: 'Nicht eingetragen' }] : []),
                  ]}
                  onFreeText={typed}
                  action={allowed ? { label: 'Externen Server hinzufügen', onAction: setEntering } : undefined}
                  placeholder="Server suchen oder Namen eingeben"
                  isDisabled={busy}
                  error={fieldError(err, 'name')}
                  data-testid="webscan-target"
                />
                <div className="grid gap-3 md:grid-cols-2">
                  <TextField label="Öffentliche IP oder Hostname" value={targets} onChange={edit(setTargets)} disabled={busy} placeholder="203.0.113.10" error={fieldError(err, 'targets')} data-testid="webscan-targets" />
                  <TextField label="Domain" value={domains} onChange={edit(setDomains)} disabled={busy} placeholder="muster.ch" error={fieldError(err, 'domains')} data-testid="webscan-domains" />
                </div>
                <p className="text-xs text-[var(--muted)]">
                  {chosen ? 'Aus dem Eintrag übernommen, für diesen Scan änderbar. ' : ''}Die IP wird auf offene Ports geprüft, die Domain auf Webseite, Zertifikat, DNS, Mail-Schutz und Unteradressen. Webseiten werden zusätzlich auf bekannte Lücken geprüft. Mehrere mit Komma trennen.
                </p>
                <div className="grid gap-3 md:grid-cols-2">
                  <div>
                    <SelectField
                      searchable
                      label="Gescannt wird von"
                      value={from}
                      onChange={(v) => {
                        const p = pending.find((s) => s.id === v);
                        if (p) return setAdding(p);
                        setScanner(v ?? HERE);
                        reset();
                      }}
                      options={[...scannerOptions, ...pending.map((s) => ({ value: s.id, label: `${s.name} (noch nicht verbunden)` }))]}
                      allowEmpty={false}
                      isDisabled={busy}
                      error={fieldError(err, 'serverId')}
                      labelAction={
                        allowed ? (
                          <button type="button" className="text-xs text-[var(--accent)] hover:underline" onClick={() => setAdding({})} data-testid="webscan-add-scanner">
                            Neuer Scanner
                          </button>
                        ) : undefined
                      }
                      data-testid="webscan-scanner"
                    />
                    <p className="mt-1 text-xs text-[var(--muted)]">Der Server, der die Prüfung ausführt.</p>
                  </div>
                </div>
                {from === HERE ? (
                  <p className="text-xs text-[var(--muted)]" data-testid="webscan-own-hint">
                    Für Kunden besser einen eigenen Scanner-Server nehmen: Wird der Scanner irgendwo gesperrt, trifft es sonst CMX One.
                  </p>
                ) : null}
                {err && !(err instanceof ApiError && err.fieldErrors.length) ? (
                  <p role="alert" className="text-sm text-[var(--danger)]" data-testid="webscan-error">
                    {errorMessage(err)}
                  </p>
                ) : null}
                {found ? (
                  <div className="text-sm rounded-lg border border-[var(--border)] px-3 py-2 space-y-1" data-testid="webscan-confirm">
                    {found.targets.length ? (
                      <>
                        <div className="font-medium">Gehört diese Adresse zu {input.name || 'deinem Kunden'}?</div>
                        <ul>
                          {found.targets.map((t) => (
                            <li key={t.ip}>
                              {t.ip} <span className="text-[var(--muted)]">{[t.hostname, t.owner, t.country].filter(Boolean).join(' · ') || 'keine Angaben im Register'}</span>
                            </li>
                          ))}
                        </ul>
                        <p className="text-[var(--muted)]">
                          In der Firewall {found.scannerIp ? <strong>{found.scannerIp}</strong> : 'die Adresse des Scanners'} für die Dauer des Scans von der automatischen Sperre ausnehmen, aber keine Ports öffnen.
                        </p>
                      </>
                    ) : (
                      <div className="font-medium">Nur Domain-Prüfung: {input.domains.join(', ')}</div>
                    )}
                    <p className="text-[var(--muted)]">Der Scan stellt auch Testanfragen für bekannte Lücken. Sie verändern nichts, der Kunde muss aber damit einverstanden sein. Für die Unteradressen wird der Domainname bei öffentlichen Verzeichnissen abgefragt.</p>
                  </div>
                ) : null}
                <div className="flex justify-end">
                  {found ? (
                    <Button variant="primary" icon={Radar} isPending={busy} onPress={() => void start()} data-testid="webscan-start">
                      Scan starten
                    </Button>
                  ) : (
                    <Button variant="primary" isPending={busy} isDisabled={!allowed || (!input.targets.length && !input.domains.length)} onPress={() => void act(async () => setFound(await api.webscan.check(input)))} data-testid="webscan-check">
                      Weiter
                    </Button>
                  )}
                </div>
              </div>
            )}
          </SectionCard>
          {adding ? (
            <ScannerDialog
              server={adding}
              publicKey={data.publicKey}
              onClose={() => setAdding(null)}
              onReady={(id) => {
                setAdding(null);
                notify.success('Scanner eingebunden', 'Er ist unter „Gescannt wird von“ gewählt.');
                void load().then(() => (setScanner(id), reset()), (e) => notify.error('Nicht geladen', errorMessage(e)));
              }}
            />
          ) : null}
          {entering !== null ? (
            <ExternalServerDialog
              text={entering}
              candidates={data.candidates}
              onClose={() => setEntering(null)}
              onSaved={(id) => {
                setEntering(null);
                api.webscan.overview().then(
                  (d) => (setData(d), choose(d.candidates.find((c) => c.id === id) ?? null)),
                  (e) => notify.error('Nicht geladen', errorMessage(e)),
                );
              }}
            />
          ) : null}
          <SectionCard title="Berichte" icon={FileText}>
            {done.length ? (
              <ul className="divide-y divide-[var(--separator)] text-sm">
                {done.map((r) => (
                  <RunRow key={r.id} run={r} again={<IconButton icon={RotateCcw} label="Erneut scannen" size="sm" isDisabled={!!running || !allowed} onPress={() => again(r)} data-testid="webscan-again" />} />
                ))}
              </ul>
            ) : (
              <EmptyState title="Noch keine Berichte" />
            )}
          </SectionCard>
        </>
      )}
    </div>
  );
}

function RunRow({ run: r, again }: { run: WebscanRun; again?: ReactNode }) {
  const { api } = useApp();
  const fmt = useFormat();
  const download = async (f: { id: string; name: string }) => {
    try {
      saveBlob(await api.files.content(f.id), f.name);
    } catch (e) {
      notify.error('Download fehlgeschlagen', errorMessage(e));
    }
  };
  return (
    <li className="py-2 flex flex-wrap items-center gap-2" data-testid="webscan-run">
      <div className="flex-1 min-w-[200px]">
        <div className="font-medium break-words">{r.name}</div>
        <div className="text-xs text-[var(--muted)] break-words">
          {fmt.dateTime(r.startedAt)} · {[...r.targets, ...r.domains].join(', ')} · {r.state === 'succeeded' ? `${r.ports} offene Ports, ${r.findings} Hinweise` : r.state === 'running' ? 'Scan läuft' : r.error}
        </div>
      </div>
      {r.state === 'failed' ? <StatusChip tone="danger">Fehlgeschlagen</StatusChip> : null}
      {r.blocked ? <StatusChip tone="warning">Unvollständig, vermutlich gesperrt</StatusChip> : null}
      {r.urgent ? <StatusChip tone="danger">{r.urgent} dringend</StatusChip> : null}
      {r.reportFile ? <IconButton icon={FileText} label="Bericht (PDF) herunterladen" size="sm" onPress={() => void download(r.reportFile!)} data-testid="webscan-pdf" /> : null}
      {r.dataFile ? <IconButton icon={Download} label="Rohdaten (JSON und CSV) herunterladen" size="sm" onPress={() => void download(r.dataFile!)} data-testid="webscan-zip" /> : null}
      {again}
    </li>
  );
}

/** Am externen Server: seine Berichte und „Jetzt scannen“ (Regel 123); nur Administration */
export function WebscanReportsCard({ serverId, dirty }: { serverId: string; dirty: boolean }) {
  const { api } = useApp();
  const can = useCan();
  const { value, status, error, reload } = useLoad(() => api.webscan.overview(serverId), [api, serverId]);
  return (
    <SectionCard
      title="WebScan-Berichte"
      icon={Radar}
      actions={
        <Button variant="primary" size="sm" icon={Radar} isDisabled={dirty || !can('servers.write') || !can('files.write')} onPress={() => navigate(href('webscan', 'system', { server: serverId }))} data-testid="server-webscan">
          Jetzt scannen
        </Button>
      }
    >
      {status === 'error' ? (
        <ErrorState message={error} onRetry={reload} />
      ) : !value ? (
        <LoadingState />
      ) : value.runs.length ? (
        <ul className="divide-y divide-[var(--separator)] text-sm">
          {value.runs.map((r) => (
            <RunRow key={r.id} run={r} />
          ))}
        </ul>
      ) : (
        <EmptyState title="Noch keine Berichte" />
      )}
    </SectionCard>
  );
}

/** Server eintragen, den CMX One nicht verwaltet: Name, IP und Domain genügen */
function ExternalServerDialog({ text, candidates, onClose, onSaved }: { text: string; candidates: WebscanCandidate[]; onClose: () => void; onSaved: (serverId: string) => void }) {
  const { api } = useApp();
  const isDomain = DOMAIN.test(text);
  const [form, setForm] = useState({ name: isIpv4(text) ? '' : text, ipAddress: isIpv4(text) ? text : '', domain: isDomain ? text : '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const set = (k: keyof typeof form) => (v: string) => (setForm((f) => ({ ...f, [k]: v })), setErr(null));
  const ip = form.ipAddress.trim();
  const same = ip ? candidates.find((c) => c.target === ip) : undefined;
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      const domain = form.domain.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
      const s = await api.servers.save({
        data: { name: form.name.trim() || domain || ip, external: true, status: 'unknown', hostname: domain, ipAddress: ip, os: '', ramUsagePercent: null, diskUsagePercent: null, contactId: null, sshKeyIds: [], notes: [], responsibleUserId: null, sshPort: 22, sshUser: '' },
      });
      notify.success('Externer Server eingetragen');
      onSaved(s.id);
    } catch (e) {
      setErr(e);
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onClose={onClose}
      title="Externen Server hinzufügen"
      testId="webscan-external-dialog"
      footer={
        <>
          <Button variant="ghost" onPress={onClose}>
            Abbrechen
          </Button>
          <Button variant="primary" isPending={busy} isDisabled={!!same || (!ip && !form.domain.trim())} onPress={() => void save()} data-testid="webscan-external-save">
            Hinzufügen
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <p className="text-sm text-[var(--muted)]">Er steht danach mit der Marke „Extern“ in der Serverliste. CMX One bekommt keinen Zugang und überwacht ihn nicht.</p>
        <TextField label="Name" value={form.name} onChange={set('name')} placeholder="Muster AG, Firewall" error={fieldError(err, 'name')} data-testid="webscan-external-name" />
        <TextField label="Öffentliche IP" value={form.ipAddress} onChange={set('ipAddress')} placeholder="203.0.113.10" error={same ? `Diese IP ist schon als „${same.name}“ eingetragen.` : fieldError(err, 'ipAddress')} data-testid="webscan-external-ip" />
        <TextField label="Domain" value={form.domain} onChange={set('domain')} placeholder="muster.ch" error={fieldError(err, 'hostname')} data-testid="webscan-external-domain" />
        {err && !(err instanceof ApiError && err.fieldErrors.length) ? (
          <p role="alert" className="text-sm text-[var(--danger)]">
            {errorMessage(err)}
          </p>
        ) : null}
      </div>
    </Dialog>
  );
}

/** Server als Scanner einbinden: IP und einmalige Anmeldung, auf dem Server selbst ist nichts zu tun */
function ScannerDialog({ server, publicKey, onClose, onReady }: { server: Partial<PendingScanner>; publicKey: string; onClose: () => void; onReady: (serverId: string) => void }) {
  const { api } = useApp();
  const [form, setForm] = useState({ name: server.name ?? 'Scanner', ipAddress: server.ipAddress ?? '', username: 'root', password: '' });
  const [login, setLogin] = useState<'password' | 'key'>('password');
  const [confirm, setConfirm] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const set = (k: keyof typeof form) => (v: string) => (setForm((f) => ({ ...f, [k]: v })), setErr(null));
  const run = async (fingerprint?: string) => {
    if (login === 'password' && !form.password) return setErr(new ApiError('validation', 'Bitte das Kennwort eingeben.', [{ field: 'password', message: 'Bitte das Kennwort eingeben.' }]));
    setBusy(true);
    setErr(null);
    try {
      const r = await api.webscan.addScanner({ ...form, password: login === 'password' ? form.password : '', fingerprint });
      if (r.state === 'confirm') setConfirm(r.fingerprint);
      else onReady(r.serverId);
    } catch (e) {
      setErr(e);
      setConfirm(null);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onClose={onClose}
      title={confirm ? 'Ist das dein Server?' : server.id ? 'Scanner verbinden' : 'Neuer Scanner'}
      testId="webscan-scanner-dialog"
      footer={
        <>
          <Button variant="ghost" onPress={onClose}>
            Abbrechen
          </Button>
          <Button variant="primary" isPending={busy} onPress={() => void run(confirm ?? undefined)} data-testid="webscan-scanner-run">
            {confirm ? 'Ja, das ist mein Server' : 'Verbinden'}
          </Button>
        </>
      }
    >
      {confirm ? (
        <div className="space-y-2 text-sm">
          <p>
            Unter <strong>{form.ipAddress}</strong> antwortet ein Server. Vergleiche die IP-Adresse mit der Anzeige bei deinem Anbieter und bestätige nur, wenn sie gleich ist. CMX One merkt sich danach diesen Server und verbindet sich mit keinem anderen, der sich für ihn ausgibt.
          </p>
          <details>
            <summary className="cursor-pointer text-[var(--muted)]">Fingerabdruck genau vergleichen</summary>
            <div className="mt-2 space-y-2">
              <code className="block break-all rounded-lg bg-[var(--default)] p-2 text-xs" data-testid="webscan-fingerprint">
                {confirm}
              </code>
              <HostKeyCheck hostname="" ipAddress={form.ipAddress} sshPort={22} testId="webscan-hostkey" />
            </div>
          </details>
        </div>
      ) : (
        <div className="space-y-3">
          <p className="text-sm text-[var(--muted)]">
            {server.id ? 'Der Server ist eingetragen, CMX One hat aber noch keinen Zugang. Einmal anmelden genügt, den Rest richtet CMX One selbst ein.' : 'Ein leerer Server mit Debian oder Ubuntu genügt. CMX One richtet ihn aus der Ferne ein, er bekommt keine eigene Oberfläche.'}
          </p>
          <TextField label="Name" value={form.name} onChange={set('name')} disabled={!!server.id} error={fieldError(err, 'name')} data-testid="webscan-scanner-name" />
          <TextField label="IP-Adresse" value={form.ipAddress} onChange={set('ipAddress')} disabled={!!server.id} placeholder="203.0.113.20" error={fieldError(err, 'ipAddress')} data-testid="webscan-scanner-ip" />
          <SelectField
            label="Anmeldung"
            value={login}
            onChange={(v) => (setLogin(v ?? 'password'), setErr(null))}
            options={[
              { value: 'password', label: 'Mit Kennwort' },
              { value: 'key', label: 'Mit SSH-Schlüssel' },
            ]}
            allowEmpty={false}
            data-testid="webscan-scanner-login"
          />
          <TextField label="Benutzer" value={form.username} onChange={set('username')} hint="Meist root." error={fieldError(err, 'username')} data-testid="webscan-scanner-user" />
          {login === 'password' ? (
            <TextField label="Kennwort" type="password" value={form.password} onChange={set('password')} hint="Nur für die Erstanmeldung, wird nie gespeichert." autoComplete="new-password" error={fieldError(err, 'password')} data-testid="webscan-scanner-password" />
          ) : publicKey ? (
            <div className="space-y-1">
              <p className="text-sm text-[var(--muted)]">Diesen Schlüssel von CMX One bei deinem Anbieter als SSH-Schlüssel des Servers hinterlegen, am besten schon beim Bestellen. Ein Kennwort braucht es dann nicht.</p>
              <CopyField value={publicKey} label="Schlüssel kopieren" testId="webscan-scanner-key" />
            </div>
          ) : (
            <p className="text-sm text-[var(--danger)]">Das Terminal von CMX One ist noch nicht eingerichtet, darum gibt es noch keinen Schlüssel.</p>
          )}
          {err && !(err instanceof ApiError && err.fieldErrors.length) ? (
            <p role="alert" className="text-sm text-[var(--danger)]">
              {errorMessage(err)}
            </p>
          ) : null}
        </div>
      )}
    </Dialog>
  );
}
