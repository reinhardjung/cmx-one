import { ApiError, webscanEntries, type WebscanCheck, type WebscanOverview, type WebscanRun } from '@cmx/contracts';
import { Button, Dialog, Download, EmptyState, ErrorState, FileText, IconButton, LoadingState, notify, PageHeader, Radar, RotateCcw, SectionCard, SelectField, StatusChip, TextField, useFormat } from '@cmx/core';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useApp, useCan } from '../../app/context';
import { errorMessage } from '../../app/hooks';
import { HostKeyCheck } from './CmxAccess';
import { saveBlob } from '../files/FileContent';

const HERE = 'cmx';
const fieldError = (e: unknown, field: string) => (e instanceof ApiError ? e.fieldErrors.find((f) => f.field === field)?.message : undefined);

/**
 * WebScan (Reiny 24.12.2026, Regel 123): Scanner wählen, Name mit IP und Domain eingeben, prüfen wem die Adresse gehört,
 * scannen. Der Bericht steht danach in der Liste. Der Scan läuft auf dem Server weiter, auch wenn die Seite verlassen wird.
 */
export function WebscanPage() {
  const { api } = useApp();
  const can = useCan();
  const fmt = useFormat();
  const [data, setData] = useState<WebscanOverview | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [scanner, setScanner] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [targets, setTargets] = useState('');
  const [domains, setDomains] = useState('');
  const [found, setFound] = useState<WebscanCheck | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const [adding, setAdding] = useState(false);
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

  const input = { name: name.trim(), serverId: scanner === HERE ? null : scanner, targets: webscanEntries(targets), domains: webscanEntries(domains) };
  const reset = () => (setFound(null), setErr(null));
  const edit = (set: (v: string) => void) => (v: string) => (set(v), reset());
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
    setName(r.name);
    setTargets(r.targets.join(', '));
    setDomains(r.domains.join(', '));
    const id = r.serverId ?? HERE;
    if (id === HERE || data?.servers.some((s) => s.id === id)) setScanner(id);
    reset();
    top.current?.scrollIntoView({ behavior: 'smooth' });
  };
  const download = async (f: { id: string; name: string }) => {
    try {
      saveBlob(await api.files.content(f.id), f.name);
    } catch (e) {
      notify.error('Download fehlgeschlagen', errorMessage(e));
    }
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
                <div className="grid gap-3 md:grid-cols-2">
                  <TextField label="Name" value={name} onChange={edit(setName)} disabled={busy} placeholder="Muster AG" error={fieldError(err, 'name')} data-testid="webscan-name" />
                  <SelectField
                    label="Scannen von"
                    value={scanner}
                    onChange={(v) => (setScanner(v ?? HERE), reset())}
                    options={[...data.servers.map((s) => ({ value: s.id, label: s.name })), { value: HERE, label: 'CMX One (dieser Server)' }]}
                    allowEmpty={false}
                    isDisabled={busy}
                    error={fieldError(err, 'serverId')}
                    labelAction={
                      allowed ? (
                        <button type="button" className="text-xs text-[var(--accent)] hover:underline" onClick={() => setAdding(true)} data-testid="webscan-add-scanner">
                          Neuer Scanner
                        </button>
                      ) : undefined
                    }
                    data-testid="webscan-scanner"
                  />
                  <TextField label="Öffentliche IP oder Hostname" value={targets} onChange={edit(setTargets)} disabled={busy} placeholder="203.0.113.10" error={fieldError(err, 'targets')} data-testid="webscan-targets" />
                  <TextField label="Domain" value={domains} onChange={edit(setDomains)} disabled={busy} placeholder="muster.ch" error={fieldError(err, 'domains')} data-testid="webscan-domains" />
                </div>
                <p className="text-xs text-[var(--muted)]">Die IP wird auf offene Ports geprüft, die Domain nur auf Webseite, Zertifikat, DNS und Mail-Schutz. Mehrere mit Komma trennen.</p>
                {scanner === HERE ? (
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
                        <div className="font-medium">Gehört diese Adresse zu {input.name}?</div>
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
                  </div>
                ) : null}
                <div className="flex justify-end">
                  {found ? (
                    <Button variant="primary" icon={Radar} isPending={busy} onPress={() => void start()} data-testid="webscan-start">
                      Scan starten
                    </Button>
                  ) : (
                    <Button variant="primary" isPending={busy} isDisabled={!allowed || !input.name || (!input.targets.length && !input.domains.length)} onPress={() => void act(async () => setFound(await api.webscan.check(input)))} data-testid="webscan-check">
                      Weiter
                    </Button>
                  )}
                </div>
              </div>
            )}
          </SectionCard>
          {adding ? (
            <ScannerDialog
              onClose={() => setAdding(false)}
              onReady={(id) => {
                setAdding(false);
                notify.success('Scanner eingebunden', 'Er ist unter „Scannen von“ gewählt.');
                void load().then(() => (setScanner(id), reset()), (e) => notify.error('Nicht geladen', errorMessage(e)));
              }}
            />
          ) : null}
          <SectionCard title="Berichte" icon={FileText}>
            {done.length ? (
              <ul className="divide-y divide-[var(--separator)] text-sm">
                {done.map((r) => (
                  <li key={r.id} className="py-2 flex flex-wrap items-center gap-2" data-testid="webscan-run">
                    <div className="flex-1 min-w-[200px]">
                      <div className="font-medium break-words">{r.name}</div>
                      <div className="text-xs text-[var(--muted)] break-words">
                        {fmt.dateTime(r.startedAt)} · {[...r.targets, ...r.domains].join(', ')} · {r.state === 'succeeded' ? `${r.ports} offene Ports, ${r.findings} Hinweise` : r.error}
                      </div>
                    </div>
                    {r.state === 'failed' ? <StatusChip tone="danger">Fehlgeschlagen</StatusChip> : null}
                    {r.blocked ? <StatusChip tone="warning">Unvollständig, vermutlich gesperrt</StatusChip> : null}
                    {r.urgent ? <StatusChip tone="danger">{r.urgent} dringend</StatusChip> : null}
                    {r.reportFile ? <IconButton icon={FileText} label="Bericht (PDF) herunterladen" size="sm" onPress={() => void download(r.reportFile!)} data-testid="webscan-pdf" /> : null}
                    {r.dataFile ? <IconButton icon={Download} label="Rohdaten (JSON und CSV) herunterladen" size="sm" onPress={() => void download(r.dataFile!)} data-testid="webscan-zip" /> : null}
                    <IconButton icon={RotateCcw} label="Erneut scannen" size="sm" isDisabled={!!running || !allowed} onPress={() => again(r)} data-testid="webscan-again" />
                  </li>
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

/** Neuen Server als Scanner einbinden: nur IP und Kennwort, auf dem Server selbst ist nichts zu tun */
function ScannerDialog({ onClose, onReady }: { onClose: () => void; onReady: (serverId: string) => void }) {
  const { api } = useApp();
  const [form, setForm] = useState({ name: 'Scanner', ipAddress: '', username: 'root', password: '' });
  const [confirm, setConfirm] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const set = (k: keyof typeof form) => (v: string) => (setForm((f) => ({ ...f, [k]: v })), setErr(null));
  const run = async (fingerprint?: string) => {
    setBusy(true);
    setErr(null);
    try {
      const r = await api.webscan.addScanner({ ...form, fingerprint });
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
      title={confirm ? 'Host-Schlüssel bestätigen' : 'Neuer Scanner'}
      testId="webscan-scanner-dialog"
      footer={
        <>
          <Button variant="ghost" onPress={onClose}>
            Abbrechen
          </Button>
          <Button variant="primary" isPending={busy} onPress={() => void run(confirm ?? undefined)} data-testid="webscan-scanner-run">
            {confirm ? 'Fingerabdruck stimmt' : 'Verbinden'}
          </Button>
        </>
      }
    >
      {confirm ? (
        <div className="space-y-2 text-sm">
          <p>Erster Kontakt mit diesem Server. Stimmt der Fingerabdruck mit dem Host-Schlüssel des Servers überein?</p>
          <code className="block break-all rounded-lg bg-[var(--default)] p-2 text-xs" data-testid="webscan-fingerprint">
            {confirm}
          </code>
          <HostKeyCheck hostname="" ipAddress={form.ipAddress} sshPort={22} testId="webscan-hostkey" />
        </div>
      ) : (
        <div className="space-y-3">
          <p className="text-sm text-[var(--muted)]">Ein leerer Server mit Debian oder Ubuntu genügt. CMX One richtet ihn aus der Ferne ein, er bekommt keine eigene Oberfläche.</p>
          <TextField label="Name" value={form.name} onChange={set('name')} error={fieldError(err, 'name')} data-testid="webscan-scanner-name" />
          <TextField label="IP-Adresse" value={form.ipAddress} onChange={set('ipAddress')} placeholder="203.0.113.20" error={fieldError(err, 'ipAddress')} data-testid="webscan-scanner-ip" />
          <TextField label="Benutzer" value={form.username} onChange={set('username')} hint="Meist root." error={fieldError(err, 'username')} data-testid="webscan-scanner-user" />
          <TextField label="Kennwort" type="password" value={form.password} onChange={set('password')} hint="Nur für die Erstanmeldung, wird nie gespeichert." autoComplete="new-password" error={fieldError(err, 'password')} data-testid="webscan-scanner-password" />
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
