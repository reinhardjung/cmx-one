/**
 * Hosting-Server (Entscheid 16.12.2026): „Server vorbereiten“ im Server-Editor und Anlegen/Entfernen von Instanzen
 * über cmx-instance – je Schritt eine Zeile mit LED (grau, läuft, grün, rot) und Live-Fortschritt.
 */
import { DNS_HIGH_TTL, prepareIssues, type DnsStatus, type HostingRun, type HostingStep, type InstanceDns, type InstanceHosting, type ServerHosting } from '@cmx/contracts';
import { useLiveErrors } from '../../app/live-errors';
import { Button, Checkbox, Dialog, notify, Rocket, SectionCard, StatusChip, TextArea, TextField, useFormat } from '@cmx/core';
import { Spinner } from '@heroui/react';
import { useEffect, useState } from 'react';
import { useApp, useCan } from '../../app/context';
import { errorMessage } from '../../app/hooks';
import { HostKeyCheck } from './CmxAccess';

const STEP_TEXT: Record<string, string> = {
  connect: 'Erstverbindung',
  keys: 'Schlüssel eintragen',
  upload: 'Skripte übertragen',
  preflight: 'Vorprüfung',
  os: 'Betriebssystem',
  resources: 'Ressourcen',
  user: 'Benutzer cloudmeister',
  packages: 'Pakete',
  network: 'Netzwerk (nur IPv4)',
  updates: 'Sicherheitsupdates',
  firewall: 'Firewall',
  fail2ban: 'fail2ban',
  crowdsec: 'CrowdSec',
  geoip: 'GeoIP und WAF-Layout',
  caddyimage: 'Caddy-Image (WAF, GeoIP)',
  basics: 'Zeitzone und Hostname',
  haertung: 'Grundhärtung',
  swap: 'Swap',
  docker: 'Docker',
  dirs: 'Verzeichnisse',
  helpers: 'Hilfsbefehle',
  networks: 'Docker-Netze',
  caddy: 'Caddy',
  mariadb: 'MariaDB',
  wpimage: 'WordPress-Image',
  backup: 'Backup',
  netbird: 'NetBird (VPN)',
  monitoring: 'Überwachung',
  state: 'state.json',
  lockout_test: 'Aussperr-Schutz',
  ssh_harden: 'SSH härten',
  ssh_vpn: 'SSH nur über NetBird',
  vpn_switch: 'Verbindung über NetBird',
  state_read: 'Status lesen',
  dns: 'DNS prüfen',
  settle: 'Warten auf DNS',
  cert: 'Zertifikat',
  takeover: 'Bestehende Instanz',
  files: 'Verzeichnisse',
  db: 'Datenbank',
  container: 'Container',
  install: 'WordPress installieren',
  admin: 'Administrator',
  proxy: 'Caddy-Site',
  unpack: 'Auspacken',
  switch: 'Umschalten',
  rollback: 'Rollback',
  theme: 'Theme',
  content: 'Seiten',
  templates: 'Vorlagen',
  check: 'Website prüfen',
  gen_prepare: 'Vorbereiten',
  gen_design: 'Claude gestaltet',
  gen_check: 'Prüfen',
  gen_save: 'Speichern im Repo',
  gen_build: 'Bauen',
  gen_deliver: 'Ausliefern',
  gen_done: 'Fertig',
  fetch: 'Website holen',
  pack: 'Packen',
  send: 'Übertragen',
  forms: 'Mailversand',
  repo: 'Repository',
  finish: 'Abschluss',
  error: 'Fehler',
  done: 'Abschluss',
};
const LED: Record<HostingStep['state'] | 'pending', string> = {
  pending: 'bg-[var(--muted)] opacity-40',
  running: 'bg-[var(--accent)] animate-pulse',
  ok: 'bg-[var(--success)]',
  warn: 'bg-[var(--warning)]',
  fail: 'bg-[var(--danger)]',
};
const LED_LABEL: Record<HostingStep['state'] | 'pending', string> = { pending: 'offen', running: 'läuft', ok: 'erledigt', warn: 'Warnung', fail: 'Fehler' };

/** Fortschritt eines Laufs: pro Schritt eine Zeile mit LED; läuft = Spinner */
/** narrow: schmale rechte Spalte (Regel 90) – Meldung unter dem Schritt statt daneben */
export function HostingSteps({ run, narrow = false }: { run: { state: string; steps: HostingStep[] }; narrow?: boolean }) {
  const steps = run.steps.filter((s) => s.step !== 'done');
  return (
    <ul className="text-sm" data-testid="hosting-steps" aria-live="polite">
      {steps.map((s) => (
        <li key={s.step} className={`flex items-center gap-2 py-1.5 border-b border-[var(--border)] last:border-b-0 ${narrow ? 'flex-wrap' : ''}`} data-testid={`hosting-step-${s.step}`} data-state={s.state}>
          <span className={`size-2.5 rounded-full shrink-0 ${LED[s.state]}`} role="img" aria-label={LED_LABEL[s.state]} />
          <span className={`font-medium shrink-0 truncate ${narrow ? 'flex-1' : 'w-44'}`}>{STEP_TEXT[s.step] ?? s.step}</span>
          <span className={`text-xs text-[var(--muted)] min-w-0 [overflow-wrap:anywhere] ${narrow ? 'basis-full order-last pl-[18px]' : 'flex-1'}`}>{s.msg}</span>
          {s.state === 'running' ? <Spinner size="sm" aria-label="läuft" /> : null}
        </li>
      ))}
      {run.state === 'running' && !steps.some((s) => s.state === 'running') ? (
        <li className="flex items-center gap-2 py-1.5">
          <span className={`size-2.5 rounded-full shrink-0 ${LED.pending}`} aria-hidden />
          <span className="text-[var(--muted)]">Nächster Schritt …</span>
          <Spinner size="sm" aria-label="läuft" />
        </li>
      ) : null}
    </ul>
  );
}

/** Abfragen, solange ein Lauf läuft */
function usePolling<T extends { run: HostingRun | null } | null>(load: () => Promise<T>, deps: unknown[]): [T | null, () => void, string | null] {
  const [value, setValue] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const run = async () => {
      try {
        const v = await load();
        if (!alive) return;
        setValue(v);
        setError(null);
        if (v?.run?.state === 'running') timer = setTimeout(run, 1500);
      } catch (e) {
        if (alive) setError(errorMessage(e));
      }
    };
    void run();
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);
  return [value, () => setTick((n) => n + 1), error];
}

const STATE_CHIP: Record<ServerHosting['state'], { tone: 'success' | 'warning' | 'danger' | 'neutral' | 'accent'; text: string }> = {
  none: { tone: 'neutral', text: 'Nicht vorbereitet' },
  running: { tone: 'accent', text: 'Wird vorbereitet' },
  ready: { tone: 'success', text: 'Bereit' },
  failed: { tone: 'danger', text: 'Fehlgeschlagen' },
};

export function ServerHostingCard({ serverId, name, hostname, ipAddress, sshPort, sshUser, dirty, onReady }: { serverId: string; name: string; hostname: string; ipAddress: string; sshPort: number; sshUser: string; dirty: boolean; onReady?: () => void }) {
  const { api, session } = useApp();
  const can = useCan();
  const admin = session.user.role === 'admin' && can('servers.write');
  const [h, reload] = usePolling<ServerHosting>(() => api.hosting.get(serverId), [api, serverId]);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ ipv6: '', username: 'root', password: '', publicKeys: '' });
  const [saveErrors, setErrors] = useState<Record<string, string>>({});
  const errors = useLiveErrors(saveErrors, form);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Lauf eben fertig: Server-Datensatz neu laden (SSH-Benutzer cloudmeister, Status „Aktiv“ setzt CMX beim Abschluss)
  const runState = h?.run?.kind === 'bootstrap' ? h.run.state : null;
  const [seenRunning, setSeenRunning] = useState(false);
  useEffect(() => {
    if (runState === 'running') setSeenRunning(true);
    else if (seenRunning && runState) {
      setSeenRunning(false);
      if (runState === 'ok') onReady?.();
    }
  }, [runState, seenRunning, onReady]);
  if (!h || !h.configured) return null;
  // CMX-Zugang geprüft (Host-Schlüssel bestätigt): Schlüssel reicht, z. B. bestehender Hosting-Server nach einer Neuinstallation (Regel 87)
  const firstLogin = !h.fingerprint;
  const chip = STATE_CHIP[h.state];
  const running = h.run?.state === 'running';

  // Erneut vorbereiten (CMX-Zugang geprüft): Root- und Kennwort-Login sind nach dem ersten Lauf abgeschaltet; CMX meldet sich als
  // SSH-Benutzer des Servers (cloudmeister) mit dem eingetragenen Schlüssel an – keine Felder für Benutzer, Kennwort und Schlüssel
  const keyUser = sshUser || 'cloudmeister';
  const openForm = () => {
    setForm({ ipv6: '', username: !firstLogin ? keyUser : sshUser && sshUser !== 'cloudmeister' ? sshUser : 'root', password: '', publicKeys: '' });
    setErrors({});
    setOpen(true);
  };
  const close = () => {
    setOpen(false);
    setConfirm(null);
    setForm((f) => ({ ...f, password: '' }));
  };
  const start = async (fingerprint?: string) => {
    const issues = prepareIssues({ name, ipAddress }, form, firstLogin);
    if (issues.length) {
      setErrors(Object.fromEntries(issues.map((i) => [i.field, i.message])));
      if (issues.some((i) => i.field === 'name' || i.field === 'ipAddress')) notify.error('Server vorbereiten', issues.find((i) => i.field === 'name' || i.field === 'ipAddress')!.message);
      return;
    }
    setBusy(true);
    try {
      const r = await api.hosting.prepare(serverId, { ...form, ...(fingerprint ? { fingerprint } : {}) });
      if (r.state === 'confirm') setConfirm(r.fingerprint);
      else {
        close();
        notify.success('Vorbereitung gestartet');
        reload();
      }
    } catch (e) {
      notify.error('Server vorbereiten', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <SectionCard title="Hosting" icon={Rocket} actions={<StatusChip tone={chip.tone} dot>{chip.text}</StatusChip>}>
      <div className="space-y-3 text-sm" data-testid="server-hosting" data-state={h.state}>
        {/* Erklärung nur als Tooltip (Entscheid 17.12.2026) */}
        <p className="text-[var(--muted)] cursor-help w-fit" title="CMX richtet den Server über Termix ein und spricht danach nur über cmx-instance mit ihm." data-testid="server-hosting-intro">
          Astro und WordPress nebeneinander.
        </p>
        {h.capabilities.length || h.os ? (
          <dl className="grid grid-cols-[120px_1fr] gap-y-1 text-xs">
            {h.capabilities.length ? (
              <>
                <dt className="text-[var(--muted)]">Fähigkeiten</dt>
                <dd data-testid="hosting-capabilities">{h.capabilities.join(', ')}</dd>
              </>
            ) : null}
            {h.os ? (
              <>
                <dt className="text-[var(--muted)]">System</dt>
                <dd>
                  {h.os}
                  {h.bootstrapVersion ? ` · Bootstrap ${h.bootstrapVersion}` : ''}
                </dd>
              </>
            ) : null}
          </dl>
        ) : null}
        {h.run ? <HostingSteps run={h.run} /> : null}
        {h.run?.error && h.run.state !== 'running' ? <p className="text-xs text-[var(--danger)]" data-testid="hosting-error">{h.run.error}</p> : null}
        {h.run && h.run.state !== 'running' ? <p className="text-xs text-[var(--muted)]">Setup-Protokoll liegt in Dateien beim Server.</p> : null}
        {admin ? (
          <Button size="sm" variant="primary" onPress={openForm} isDisabled={dirty || running} data-testid="hosting-prepare">
            {h.state === 'none' ? 'Server vorbereiten' : 'Erneut vorbereiten'}
          </Button>
        ) : null}
      </div>
      <Dialog
        open={open && !confirm}
        onClose={close}
        title="Server vorbereiten"
        testId="hosting-prepare-dialog"
        footer={
          <>
            <Button variant="ghost" onPress={close}>
              Abbrechen
            </Button>
            <Button variant="primary" isPending={busy} onPress={() => void start()} data-testid="hosting-prepare-run">
              Server vorbereiten
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-sm">
          <p className="text-[var(--muted)]">
            {name || 'Ohne Name'} · {ipAddress || 'IPv4 fehlt'} · nur IPv4
          </p>
          {firstLogin ? (
            <>
              <TextField label="Benutzer" required value={form.username} onChange={(v) => setForm({ ...form, username: v.trim() })} error={errors.username} hint="Meist root." data-testid="hosting-username" />
              <TextField
                label="Kennwort"
                type="password"
                required
                value={form.password}
                onChange={(v) => setForm({ ...form, password: v })}
                error={errors.password}
                hint="Nur für die Erstanmeldung, wird nie gespeichert."
                autoComplete="new-password"
                data-testid="hosting-password"
              />
              <TextArea
                label="SSH-Public-Keys"
                required
                rows={4}
                value={form.publicKeys}
                onChange={(v) => setForm({ ...form, publicKeys: v })}
                error={errors.publicKeys}
                hint="Einer pro Zeile. Der Schlüssel von CMX kommt automatisch dazu."
                data-testid="hosting-keys"
              />
            </>
          ) : (
            <p data-testid="hosting-key-login">Anmeldung als {keyUser} mit dem Schlüssel von CMX.</p>
          )}
        </div>
      </Dialog>
      <Dialog
        open={!!confirm}
        onClose={close}
        title="Host-Schlüssel bestätigen"
        testId="hosting-confirm"
        footer={
          <>
            <Button variant="ghost" onPress={close}>
              Abbrechen
            </Button>
            <Button variant="primary" isPending={busy} onPress={() => void start(confirm!)} data-testid="hosting-confirm-run">
              Fingerabdruck stimmt
            </Button>
          </>
        }
      >
        <div className="space-y-2 text-sm">
          <p>Erster Kontakt mit diesem Server. Stimmt der Fingerabdruck mit dem Host-Schlüssel des Servers überein?</p>
          <code className="block break-all rounded-lg bg-[var(--default)] p-2 text-xs" data-testid="hosting-fingerprint">
            {confirm}
          </code>
          <HostKeyCheck hostname={hostname} ipAddress={ipAddress} sshPort={sshPort} testId="hosting-check" />
        </div>
      </Dialog>
    </SectionCard>
  );
}

const KIND_TEXT: Record<HostingRun['kind'], string> = { bootstrap: 'Vorbereiten', create: 'Anlegen', deploy: 'Ausliefern', promote: 'Auf Live übernehmen', rollback: 'Rollback', backup: 'Backup', agents: 'Überwachung einrichten', remove: 'Entfernen', export: 'Exportieren', restore: 'Zurücksetzen' };

const DNS_LED: Record<DnsStatus, string> = { ok: 'bg-[var(--success)]', teilweise: 'bg-[var(--warning)]', falsch: 'bg-[var(--danger)]', fehlt: 'bg-[var(--danger)]', fehler: 'bg-[var(--danger)]' };
const DNS_TEXT: Record<DnsStatus, string> = {
  ok: 'Zeigt auf den Server',
  teilweise: 'Änderung läuft noch durch die Nameserver',
  falsch: 'Zeigt auf eine andere IP',
  fehlt: 'Kein A-Eintrag',
  fehler: 'Prüfung nicht möglich',
};
const fmtTtl = (s: number | null) => (s === null ? '–' : s >= 3600 ? `${Math.round(s / 360) / 10} h` : s >= 60 ? `${Math.round(s / 60)} min` : `${s} s`);

/** DNS beim zuständigen Nameserver: LED, Details mit Nameservern und öffentlichen Resolvern (nur Info) */
function DnsPanel({ instanceId, disabled, narrow }: { instanceId: string; disabled: boolean; narrow: boolean }) {
  const { api } = useApp();
  const [dns, setDns] = useState<InstanceDns | null>(null);
  const [busy, setBusy] = useState(false);
  const [details, setDetails] = useState(false);
  const check = async () => {
    setBusy(true);
    try {
      setDns(await api.hosting.dns(instanceId));
    } catch (e) {
      notify.error('DNS-Prüfung nicht möglich', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const highTtl = dns?.checks.some((c) => c.ttl > DNS_HIGH_TTL);
  return (
    <div className="space-y-2" data-testid="instance-dns" data-status={dns?.status ?? 'offen'}>
      <div className={`flex items-center gap-2 ${narrow ? 'flex-wrap' : ''}`}>
        <span className={`size-2.5 rounded-full shrink-0 ${dns ? DNS_LED[dns.status] : LED.pending}`} role="img" aria-label={dns ? DNS_TEXT[dns.status] : 'nicht geprüft'} />
        <span className={`font-medium shrink-0 ${narrow ? 'flex-1' : 'w-44'}`}>DNS</span>
        <span className={`text-xs text-[var(--muted)] min-w-0 ${narrow ? 'basis-full order-last pl-[18px]' : 'flex-1'}`}>
          {dns ? `${DNS_TEXT[dns.status]} (${dns.expected}, zuständige Nameserver)` : 'Noch nicht geprüft. Gefragt wird der zuständige Nameserver, ohne Cache.'}
        </span>
        {dns ? (
          <Button size="sm" variant="ghost" onPress={() => setDetails(!details)} data-testid="instance-dns-details">
            {details ? 'Weniger' : 'Details'}
          </Button>
        ) : null}
        <Button size="sm" isPending={busy} isDisabled={disabled} onPress={() => void check()} data-testid="instance-dns-check">
          DNS prüfen
        </Button>
      </div>
      {dns && highTtl ? (
        <p className="text-xs text-[var(--warning)]" data-testid="instance-dns-ttl">
          Deine TTL ist hoch. Setz sie vor einem Umzug auf 300 Sekunden, dann geht es schneller.
        </p>
      ) : null}
      {dns && details ? (
        <div className="space-y-3" data-testid="instance-dns-table">
          {dns.checks.map((c) => (
            <div key={c.domain} className="space-y-1">
              <p className="text-xs font-medium">
                {c.domain} · Zone {c.zone || '–'} · TTL {fmtTtl(c.ttl)}
              </p>
              <table className="w-full text-xs">
                <thead className="text-[var(--muted)] text-left">
                  <tr>
                    <th className="font-normal py-1 w-6" />
                    <th className="font-normal py-1">Zuständiger Nameserver</th>
                    <th className="font-normal py-1">Antwort</th>
                  </tr>
                </thead>
                <tbody>
                  {c.authoritative.map((a) => (
                    <tr key={a.ns} className="border-t border-[var(--border)]">
                      <td className="py-1">
                        <span className={`inline-block size-2 rounded-full ${a.ok ? DNS_LED.ok : DNS_LED.falsch}`} role="img" aria-label={a.ok ? 'stimmt' : 'stimmt nicht'} />
                      </td>
                      <td className="py-1 font-mono">{a.ns}</td>
                      <td className="py-1 font-mono">
                        {a.a.length ? a.a.join(', ') : 'kein Eintrag'}
                        {a.cname ? ` (CNAME ${a.cname})` : ''}
                        {a.note ? ` – ${a.note}` : ''}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <table className="w-full text-xs">
                <thead className="text-[var(--muted)] text-left">
                  <tr>
                    <th className="font-normal py-1 w-6" />
                    <th className="font-normal py-1">Öffentlicher Resolver (nur Info)</th>
                    <th className="font-normal py-1">Antwort</th>
                    <th className="font-normal py-1 text-right">Noch im Cache</th>
                  </tr>
                </thead>
                <tbody>
                  {c.public.map((p) => (
                    <tr key={p.resolver} className="border-t border-[var(--border)]">
                      <td className="py-1" />
                      <td className="py-1 font-mono">{p.resolver}</td>
                      <td className="py-1 font-mono">{p.a.length ? p.a.join(', ') : '–'}</td>
                      <td className="py-1 text-right tabular-nums">{fmtTtl(p.ttlRest)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** Instanz auf dem Server anlegen (cmx-instance create) und entfernen (mit Backup, Bestätigung über die Domain) */
export function InstanceHostingCard({ instanceId, domain, type, dirty, narrow = false, reloadKey = 0 }: { instanceId: string; domain: string; type: string; dirty: boolean; narrow?: boolean; reloadKey?: number }) {
  const fmt = useFormat();
  const { api, session } = useApp();
  const can = useCan();
  const admin = session.user.role === 'admin' && can('instances.write');
  // reloadKey: nach „Mit Claude generieren“ gibt es eine neue Fassung (Rollback, letzter Lauf)
  const [h, reload] = usePolling<InstanceHosting>(() => api.hosting.instance(instanceId), [api, instanceId, reloadKey]);
  const [busy, setBusy] = useState(false);
  const [removeOpen, setRemoveOpen] = useState(false);
  const [rollbackOpen, setRollbackOpen] = useState(false);
  const [rollbackPages, setRollbackPages] = useState(false);
  const [confirmText, setConfirmText] = useState('');
  // WordPress-Vorlage (20.12.2026): Plugins und Grundeinstellungen getrennt wählbar, ohne Auswahl nackt
  const [wpTemplate, setWpTemplate] = useState({ plugins: false, settings: false });
  const cap = type.trim().toLowerCase();
  // „Website erstellen“ prüft seine Voraussetzungen neu, sobald sich auf dem Server etwas geändert hat
  const runKey = h?.run ? `${h.run.id} ${h.run.state}` : '';
  useEffect(() => void window.dispatchEvent(new CustomEvent('cmx:site-changed')), [runKey]);
  if (!h || !['astro', 'wordpress'].includes(cap)) return null;
  const running = h.run?.state === 'running';
  const act = async (fn: () => Promise<InstanceHosting>, done: string) => {
    setBusy(true);
    try {
      await fn();
      notify.success(done);
      reload();
    } catch (e) {
      notify.error('Auftrag nicht gestartet', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <SectionCard
      title="Auf dem Server"
      icon={Rocket}
      actions={
        h.run ? (
          <StatusChip tone={h.run.waitingDns ? 'warning' : h.run.state === 'ok' ? 'success' : h.run.state === 'running' ? 'accent' : 'danger'} dot>
            {h.run.waitingDns ? 'Wartet auf DNS' : KIND_TEXT[h.run.kind]}
          </StatusChip>
        ) : null
      }
    >
      <div className="space-y-3 text-sm" data-testid="instance-hosting">
        {h.removalRequestedAt ? (
          <p className="text-xs text-[var(--warning)]" data-testid="instance-removal-requested">
            Der KI-Zugang hat das Entfernen angefragt. Erst nach deiner Bestätigung wird entfernt (mit Backup).
          </p>
        ) : null}
        {!h.serverReady ? <p className="text-[var(--muted)]">Wähle einen Server mit Status „Bereit“.</p> : null}
        {h.stageDomain ? (
          // Temp-Domain (20.12.2026): eine Website mit Stage und Live
          <ul className="text-sm" data-testid="instance-stage-live">
            <li className="flex items-center gap-2 py-1.5 border-b border-[var(--border)] last:border-b-0" data-testid="instance-stage">
              <span className="w-12 shrink-0 font-medium">Stage</span>
              <a className="truncate hover:text-[var(--accent)]" href={`https://${h.stageDomain}`} target="_blank" rel="noopener noreferrer">
                {h.stageDomain}
              </a>
            </li>
            <li className="flex items-center gap-2 py-1.5 border-b border-[var(--border)] last:border-b-0" data-testid="instance-live">
              <span className="w-12 shrink-0 font-medium">Live</span>
              {h.liveAt ? (
                <a className="truncate hover:text-[var(--accent)]" href={`https://${domain}`} target="_blank" rel="noopener noreferrer">
                  {domain}
                </a>
              ) : (
                <span className="truncate">{domain}</span>
              )}
              <span className="ml-auto shrink-0 text-xs text-[var(--muted)]">{h.liveAt ? `seit ${fmt.date(h.liveAt)}` : 'noch nicht live'}</span>
            </li>
          </ul>
        ) : null}
        {h.run ? <HostingSteps run={h.run} narrow={narrow} /> : null}
        {h.run?.error && !running ? <p className={`text-xs ${h.run.waitingDns ? 'text-[var(--warning)]' : 'text-[var(--danger)]'}`}>{h.run.error}</p> : null}
        {h.serverReady && domain ? <DnsPanel instanceId={instanceId} disabled={dirty} narrow={narrow} /> : null}
        {admin && cap === 'wordpress' && !h.liveAt && !(h.run && (h.run.kind !== 'create' || h.run.state !== 'fail') && h.run.kind !== 'remove') ? (
          <div className="flex flex-wrap gap-x-5 gap-y-1" data-testid="instance-wp-template">
            <Checkbox label="Plugins aus der WordPress-Vorlage" checked={wpTemplate.plugins} onChange={(v) => setWpTemplate((x) => ({ ...x, plugins: v }))} isDisabled={running} data-testid="instance-wp-plugins" />
            <Checkbox label="Grundeinstellungen aus der WordPress-Vorlage" checked={wpTemplate.settings} onChange={(v) => setWpTemplate((x) => ({ ...x, settings: v }))} isDisabled={running} data-testid="instance-wp-settings" />
          </div>
        ) : null}
        {admin ? (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="primary" isPending={busy} isDisabled={dirty || running || !h.serverReady || !domain} onPress={() => void act(() => api.hosting.provision(instanceId, cap === 'wordpress' ? { wpTemplate } : undefined), h.run?.waitingDns ? 'Prüfung gestartet' : 'Anlegen gestartet')} data-testid="instance-provision">
              {h.run?.waitingDns && !running ? 'Erneut prüfen' : 'Auf Server anlegen'}
            </Button>
            {h.stageDomain ? (
              <Button size="sm" isPending={busy} isDisabled={dirty || running || !h.serverReady} onPress={() => void act(() => api.hosting.promote(instanceId), 'Übernahme gestartet')} data-testid="instance-promote">
                Auf Live übernehmen
              </Button>
            ) : null}
            {h.rollback ? (
              <Button size="sm" isPending={busy} isDisabled={dirty || running || !h.serverReady} onPress={() => (cap === 'wordpress' ? (setRollbackPages(false), setRollbackOpen(true)) : void act(() => api.hosting.rollback(instanceId), 'Rollback ausgeführt'))} data-testid="instance-rollback">
                Rollback
              </Button>
            ) : null}
            <Button size="sm" variant="danger" isDisabled={dirty || running || !h.serverReady} onPress={() => (setConfirmText(''), setRemoveOpen(true))} data-testid="instance-remove">
              Vom Server entfernen
            </Button>
          </div>
        ) : null}
      </div>
      <Dialog
        open={rollbackOpen}
        onClose={() => setRollbackOpen(false)}
        title="Vorherige Fassung"
        testId="instance-rollback-dialog"
        footer={
          <>
            <Button variant="ghost" onPress={() => setRollbackOpen(false)}>
              Abbrechen
            </Button>
            <Button variant="primary" isPending={busy} onPress={() => void act(() => api.hosting.rollback(instanceId, { content: rollbackPages }), 'Rollback gestartet').then(() => setRollbackOpen(false))} data-testid="instance-rollback-run">
              Zurücksetzen
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-sm">
          <p>
            {h.liveAt ? domain : (h.stageDomain ?? domain)} bekommt wieder das vorherige Theme. Vorher wird eine Sicherung gemacht.
          </p>
          <Checkbox label="Auch die Inhalte der Seiten zurückholen" checked={rollbackPages} onChange={setRollbackPages} data-testid="instance-rollback-pages" />
        </div>
      </Dialog>
      <Dialog
        open={removeOpen}
        onClose={() => setRemoveOpen(false)}
        title="Instanz vom Server entfernen"
        testId="instance-remove-dialog"
        footer={
          <>
            <Button variant="ghost" onPress={() => setRemoveOpen(false)}>
              Abbrechen
            </Button>
            <Button
              variant="danger"
              isPending={busy}
              isDisabled={confirmText !== domain}
              onPress={() => void act(() => api.hosting.remove(instanceId, confirmText), 'Entfernen gestartet').then(() => setRemoveOpen(false))}
              data-testid="instance-remove-run"
            >
              Mit Backup entfernen
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-sm">
          <p>Vorher wird ein Backup nach /srv/cmx/backups gemacht. Danach sind Website, Container und Datenbank auf dem Server weg.</p>
          <TextField label={<>Zum Bestätigen „<button type="button" tabIndex={-1} className="font-semibold hover:text-[var(--accent)] cursor-pointer" title="In das Feld übernehmen" onClick={(e) => (e.preventDefault(), setConfirmText(domain))}>{domain}</button>“ eingeben</>} value={confirmText} onChange={setConfirmText} data-testid="instance-remove-confirm" />
        </div>
      </Dialog>
    </SectionCard>
  );
}
