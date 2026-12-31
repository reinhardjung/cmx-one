import {
  regionNumber,
  ApiError,
  backupBucketFor,
  BACKUP_JOB_KIND_TEXT,
  BACKUP_LOCK_DAYS,
  BACKUP_JOB_STATE_TEXT,
  BACKUP_RETENTION_TEXT,
  backupReady,
  type BackupOverview,
  type BackupRetention,
  type BackupSettings,
  type BackupBrowse,
  type BackupEntry,
  type BackupSnapshot,
  siteRestoreActive,
  type SiteInStore,
} from '@cmx/contracts';
import { useLiveErrors } from '../../app/live-errors';
import { Archive, Button, Checkbox, Copy, Dialog, Download, ErrorState, FolderOpen, RotateCcw, FileText, FormGrid, formatBytes, LoadingState, notify, PageHeader, RefreshCw, SectionCard, SelectField, Settings, ShieldCheck, SimulatedBadge, StatusChip, TextField, useFormat } from '@cmx/core';
import { useEffect, useState } from 'react';
import { ADAPTER_KIND } from '../../adapters';
import { useApp, useCan } from '../../app/context';
import { errorMessage, useLoad } from '../../app/hooks';
import { DashboardSettingsButton } from '../../app/dashboard-config';
import { KpiTiles } from '../shared/ModuleOverview';

const fieldError = (e: unknown, field: string) => (e instanceof ApiError ? e.fieldErrors.find((f) => f.field === field)?.message : undefined);
/** Ereignis: Sicherungseinstellungen gespeichert oder Repository-Verbindung eingeplant (Einstellungsdialog → Backup-Seite) */
const BACKUP_CHANGED = 'cmx:backup-changed';
const JOB_TONE = { queued: 'neutral', running: 'accent', succeeded: 'success', failed: 'danger' } as const;

/**
 * Backup wie Altversion (CMX One → Backup, Kopia 0.23.1 auf eigenem S3): Übersicht mit Sicherungsdienst, Zeitplan,
 * Aufträgen und Snapshots; Einstellungen (S3, Repository-Passwort, Zeitplan, Aufbewahrung) nur mit backup.manage.
 * Wiederherstellung bewusst nur über deploy/cmx.sh kopia-restore (ersetzt Datenbank und Dateiablage), auf einem neuen Server mit install.sh.
 */
export function BackupPage() {
  const { api } = useApp();
  const can = useCan();
  const fmt = useFormat();
  const manage = can('backup.manage');
  // G01: Dateien aus einer Sicherung nur für die Administration
  const admin = can('settings.manage');
  const { value, setValue, status, error, reload } = useLoad<BackupOverview>(() => api.backup.overview(), [api]);
  const [busy, setBusy] = useState<string | null>(null);
  const [browse, setBrowse] = useState<BackupSnapshot | null>(null);
  const [restore, setRestore] = useState<BackupSnapshot | null>(null);
  const [site, setSite] = useState<SiteInStore | null>(null);
  // laufende Aufträge alle 5 s nachladen
  const active = value?.jobs?.some((j) => j.state === 'queued' || j.state === 'running');
  const refresh = active || value?.sites?.some(siteRestoreActive);
  useEffect(() => {
    if (!refresh) return;
    const t = setInterval(() => void api.backup.overview().then(setValue, () => undefined), 5000);
    return () => clearInterval(t);
  }, [api, refresh, setValue]);
  // Einstellungen liegen im Einstellungsdialog: nach Speichern/Verbinden dort die Übersicht hier nachladen
  useEffect(() => {
    const onChanged = () => void api.backup.overview().then(setValue, () => undefined);
    window.addEventListener(BACKUP_CHANGED, onChanged);
    return () => window.removeEventListener(BACKUP_CHANGED, onChanged);
  }, [api, setValue]);
  const act = async (key: 'run' | 'connect' | 'verify', text: string) => {
    setBusy(key);
    try {
      setValue(await (key === 'run' ? api.backup.runNow() : key === 'connect' ? api.backup.connect() : api.backup.verify()));
      notify.success(`${text} eingeplant`, 'Der Sicherungsdienst führt den Auftrag aus.');
    } catch (e) {
      notify.error(`${text} nicht möglich`, errorMessage(e));
    } finally {
      setBusy(null);
    }
  };
  const toSnapshots = () => document.getElementById('sicherungen')?.scrollIntoView({ block: 'start' });
  const workerOk = value?.workerSeenAt ? Date.now() - new Date(value.workerSeenAt).getTime() < 120_000 : false;
  return (
    <div data-testid="page-backup" className="space-y-4">
      <PageHeader title="Backup" iconSlot={<DashboardSettingsButton rootId="backup-page" />} subtitle="Kopia · Verschlüsselte Sicherungen auf Deinem S3-Speicher." badge={ADAPTER_KIND === 'mock' ? <SimulatedBadge /> : undefined} />
      {status === 'loading' ? <LoadingState rows={3} /> : null}
      {status === 'error' ? <ErrorState title="Sicherungsdienst nicht erreichbar" message={`${error} Bestehende Sicherungen sind davon nicht betroffen.`} onRetry={reload} /> : null}
      {status === 'ready' && value ? (
        <>
          {!value.configured && manage ? (
            <div className="cmx-card p-5 flex flex-wrap items-center gap-3" data-testid="backup-setup-hint">
              <div className="flex-1 min-w-[16rem]">
                <h2 className="text-[15px] font-semibold">Sicherung noch nicht eingerichtet</h2>
                <p className="mt-1 text-sm text-[var(--muted)]">S3-Speicher, Repository-Passwort und Zeitplan legst Du in den Einstellungen dieses Bereichs fest (Zahnrad oben rechts).</p>
              </div>
              <Button variant="primary" icon={Settings} onPress={() => window.dispatchEvent(new CustomEvent('cmx:open-settings', { detail: 'backup' }))} data-testid="backup-open-settings">
                Einstellungen öffnen
              </Button>
            </div>
          ) : null}
          {/* einheitlich mit den Dashboards (14.12.2026): Kennzahl-Kacheln, Aktionen darunter */}
          <div data-testid="backup-summary">
            {/* gleiche Kacheln wie im Backup-Dashboard: Wert als Wort, Erklärung darunter; einzeln ausblendbar (15.12.2026) */}
            <KpiTiles
              scope="backup-page"
              label="Backup"
              items={[
                { key: 'storage', label: 'Speicher', value: value.configured ? 'Verbunden' : 'Offen', hint: value.repository || 'Noch nicht eingerichtet' },
                { key: 'worker', label: 'Sicherungsdienst', value: workerOk ? 'Läuft' : 'Aus', hint: !workerOk ? 'Sicherungsdienst nicht aktiv – Start mit CMX_KOPIA=1 in deploy/.env (Betriebsanleitung).' : 'Sicherungsdienst läuft · meldet sich regelmässig' },
                { key: 'last', label: 'Letzte Sicherung', value: value.lastRunAt ? fmt.date(value.lastRunAt.slice(0, 10)) : 'keine', hint: `${value.lastRunAt ? `${fmt.dateTime(value.lastRunAt)} · ` : ''}Zeitplan: ${value.schedule ?? 'aus'}`, onPress: toSnapshots },
                { key: 'snapshots', label: 'Sicherungen', value: value.snapshots.length, hint: 'gespeicherte Stände', onPress: toSnapshots },
                { key: 'lock', label: 'Löschsperre', value: !value.lock?.enabled ? 'Aus' : value.lock.provedAt ? 'Aktiv' : 'Offen', hint: !value.lock?.enabled ? 'Sicherungen im Speicher lassen sich löschen' : value.lock.provedAt ? `${fmt.dateTime(value.lock.provedAt)} geprüft` : 'Wird beim Verbinden geprüft' },
                { key: 'verified', label: 'Zurückspielen geprobt', value: value.verifiedAt ? fmt.date(value.verifiedAt.slice(0, 10)) : 'noch nie', hint: 'CMX One probt es jede Woche getrennt von deinen Daten' },
              ]}
            />
            {manage ? (
              <div className="flex flex-wrap gap-2 mt-4">
                <Button variant="primary" icon={RefreshCw} isPending={busy === 'run'} isDisabled={!value.configured || !!active} onPress={() => void act('run', 'Sicherung')} data-testid="backup-run">
                  Jetzt sichern
                </Button>
                <Button icon={ShieldCheck} isPending={busy === 'verify'} isDisabled={!value.configured || !!active} onPress={() => void act('verify', 'Prüfung')} data-testid="backup-verify">
                  Prüfen
                </Button>
              </div>
            ) : null}
          </div>

          {value.jobs?.length ? (
            <SectionCard title="Aufträge" icon={Archive}>
              <ul className="divide-y divide-[var(--separator)] text-sm" data-testid="backup-jobs">
                {value.jobs.map((j) => (
                  <li key={j.id} className="py-2 flex flex-wrap items-start gap-x-3 gap-y-1" data-testid="backup-job">
                    <div className="flex-1 min-w-[14rem]">
                      <div className="font-medium">
                        {BACKUP_JOB_KIND_TEXT[j.kind]} <span className="text-xs text-[var(--muted)]">· {fmt.dateTime(j.createdAt)} · {j.requestedByName}</span>
                      </div>
                      {j.message ? <div className="text-[var(--muted)]">{j.message}</div> : null}
                      {j.error ? <div className="text-[var(--danger)]">{j.error}</div> : null}
                      {j.kind === 'backup' && j.state === 'succeeded' ? <div className="text-xs text-[var(--muted)]">Lauf {j.id}</div> : null}
                    </div>
                    <StatusChip tone={JOB_TONE[j.state]}>{BACKUP_JOB_STATE_TEXT[j.state]}</StatusChip>
                  </li>
                ))}
              </ul>
            </SectionCard>
          ) : null}

          <div className="cmx-card overflow-x-auto">
            <table id="sicherungen" className="cmx-table scroll-mt-4" aria-label="Sicherungen">
              <thead>
                <tr>
                  <th>Zeitpunkt</th>
                  <th>Quelle</th>
                  <th>Grösse</th>
                  <th>Status</th>
                  {admin ? <th className="cmx-sticky-actions" aria-label="Wiederherstellen" /> : null}
                </tr>
              </thead>
              <tbody>
                {value.snapshots.length ? (
                  value.snapshots.map((s) => (
                    <tr key={s.id}>
                      <td className="cmx-primary-cell">{fmt.dateTime(s.at)}</td>
                      <td>{s.source}</td>
                      <td>{s.status === 'ok' ? `${formatBytes(s.sizeBytes)}${s.files ? ` · ${regionNumber(s.files)} Dateien` : ''}` : '–'}</td>
                      <td>{s.status === 'ok' ? <StatusChip tone="success">Erfolgreich</StatusChip> : <StatusChip tone="danger">Fehlgeschlagen</StatusChip>}</td>
                      {admin ? (
                        <td className="cmx-sticky-actions text-right">
                          {s.status === 'ok' ? (
                            <Button size="sm" variant="ghost" icon={RotateCcw} onPress={() => setRestore(s)} data-testid="backup-restore">
                              Wiederherstellen
                            </Button>
                          ) : null}
                        </td>
                      ) : null}
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={admin ? 5 : 4} className="text-[var(--muted)]">
                      Noch keine Sicherungen.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          {value.sites?.length ? <SitesTable sites={value.sites} admin={admin} onRestore={setSite} /> : null}
          {site ? <SiteRestoreDialog site={site} onClose={() => setSite(null)} onFiles={(b) => (setBrowse(b), setSite(null))} onStarted={(o) => (setValue(o), setSite(null))} /> : null}
          {browse ? <BackupBrowser snapshot={browse} onClose={() => setBrowse(null)} /> : null}
          {restore ? <RestoreDialog snapshot={restore} onClose={() => setRestore(null)} onFiles={() => (setBrowse(restore), setRestore(null))} /> : null}
        </>
      ) : null}
    </div>
  );
}

const SITE_TYPE = { wordpress: 'WordPress', astro: 'Astro' } as const;
const RESTORE_TEXT = { queued: 'Wird zurückgesetzt', packing: 'Wird zurückgesetzt', packed: 'Wird zurückgesetzt', running: 'Wird zurückgesetzt', succeeded: 'Zurückgesetzt', failed: 'Nicht zurückgesetzt' } as const;

/** Websites im selben Speicher (Regel 186): eine Zeile je Website, den Stand wählt man beim Wiederherstellen */
function SitesTable({ sites, admin, onRestore }: { sites: SiteInStore[]; admin: boolean; onRestore: (s: SiteInStore) => void }) {
  const fmt = useFormat();
  return (
    <div className="cmx-card overflow-x-auto">
      <table className="cmx-table" aria-label="Websites" data-testid="backup-sites">
        <thead>
          <tr>
            <th>Website</th>
            <th>Typ</th>
            <th>Letzte Sicherung</th>
            <th>Stände</th>
            <th>Status</th>
            {admin ? <th className="cmx-sticky-actions" aria-label="Wiederherstellen" /> : null}
          </tr>
        </thead>
        <tbody>
          {sites.map((s) => {
            const last = s.stands[0];
            const r = s.restore;
            return (
              <tr key={s.domain} data-testid="backup-site">
                <td className="cmx-primary-cell">{s.instanceId ? <a className="hover:underline" href={`#/instances/${s.instanceId}?module=server`}>{s.domain}</a> : s.domain}</td>
                <td>{SITE_TYPE[s.type]}</td>
                <td>{last ? `${fmt.dateTime(last.at)} · ${formatBytes(last.sizeBytes)}` : '–'}</td>
                <td>{s.stands.length}</td>
                <td>
                  {r && r.state !== 'succeeded' && (siteRestoreActive(s) || !last || r.at > last.at) ? (
                    <>
                      <StatusChip tone={r.state === 'failed' ? 'danger' : 'accent'}>{RESTORE_TEXT[r.state]}</StatusChip>
                      {r.error ? <div className="mt-1 text-xs text-[var(--danger)]">{r.error}</div> : null}
                    </>
                  ) : s.error ? (
                    <>
                      <StatusChip tone="danger">Fehlgeschlagen</StatusChip>
                      <div className="mt-1 text-xs text-[var(--danger)]">{s.error}</div>
                    </>
                  ) : last ? (
                    <StatusChip tone="success">Erfolgreich</StatusChip>
                  ) : (
                    <StatusChip tone="neutral">Folgt</StatusChip>
                  )}
                </td>
                {admin ? (
                  <td className="cmx-sticky-actions text-right">
                    {last ? (
                      <Button size="sm" variant="ghost" icon={RotateCcw} isDisabled={siteRestoreActive(s)} onPress={() => onRestore(s)} data-testid="backup-site-restore">
                        Wiederherstellen
                      </Button>
                    ) : null}
                  </td>
                ) : null}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Stand einer Website wählen: einzelne Dateien herunterladen oder die ganze Website zurücksetzen */
function SiteRestoreDialog({ site, onClose, onFiles, onStarted }: { site: SiteInStore; onClose: () => void; onFiles: (b: BackupSnapshot) => void; onStarted: (o: BackupOverview) => void }) {
  const { api } = useApp();
  const fmt = useFormat();
  const [id, setId] = useState(site.stands[0]!.id);
  const [busy, setBusy] = useState(false);
  const stand = site.stands.find((x) => x.id === id) ?? site.stands[0]!;
  const start = async () => {
    setBusy(true);
    try {
      onStarted(await api.backup.restoreSite(stand.id));
      notify.success('Zurücksetzen gestartet', 'Die einzelnen Schritte stehen in der Instanz.');
    } catch (e) {
      notify.error('Zurücksetzen nicht möglich', errorMessage(e));
      setBusy(false);
    }
  };
  return (
    <Dialog open onClose={onClose} title={`Wiederherstellen · ${site.domain}`} size="half" testId="backup-site-dialog" footer={<Button onPress={onClose}>Schliessen</Button>}>
      <SelectField label="Stand" allowEmpty={false} value={stand.id} onChange={(v) => v && setId(v)} options={site.stands.map((x) => ({ value: x.id, label: `${fmt.dateTime(x.at)} · ${formatBytes(x.sizeBytes)}` }))} data-testid="backup-site-stand" />
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <div className="cmx-card p-5 flex flex-col gap-2.5">
          <strong className="text-sm font-semibold">Einzelne Dateien</strong>
          <p className="text-sm text-[var(--muted)] flex-1">Ordner dieses Stands durchsuchen und einzelne Dateien herunterladen. An der Website ändert sich nichts.</p>
          <Button variant="primary" icon={FolderOpen} className="self-start" onPress={() => onFiles({ id: stand.id, at: stand.at, sizeBytes: stand.sizeBytes, source: site.domain, status: 'ok', files: stand.files })} data-testid="backup-site-files">
            Dateien durchsuchen
          </Button>
        </div>
        <div className="cmx-card p-5 flex flex-col gap-2.5">
          <strong className="text-sm font-semibold">Ganze Website</strong>
          <p className="text-sm text-[var(--muted)] flex-1">
            {site.instanceId
              ? site.type === 'wordpress'
                ? 'Setzt Datenbank und Dateien auf diesen Stand. Was seither dazukam, z. B. Beiträge, Kommentare oder Bestellungen, ist danach nicht mehr da. Der jetzige Stand wird vorher gesichert.'
                : 'Zeigt wieder die Website von diesem Stand. Die nächste Änderung an der Website ersetzt sie wieder.'
              : 'Diese Website gibt es auf keinem Server mehr. Lege die Instanz zuerst wieder an, dann kannst Du den Stand hier einspielen.'}
          </p>
          <Button variant="danger" icon={RotateCcw} className="self-start" isPending={busy} isDisabled={!site.instanceId} onPress={() => void start()} data-testid="backup-site-start">
            Website zurücksetzen
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

/** Einstellungen · Backup (Zahnrad oben): S3, Repository-Passwort, Zeitplan; danach Repository verbinden */
export function BackupSettingsPanel() {
  const { api } = useApp();
  const can = useCan();
  const [connecting, setConnecting] = useState(false);
  const [activeJob, setActiveJob] = useState(false);
  useEffect(() => {
    api.backup.overview().then((o) => setActiveJob(!!o.jobs?.some((j) => j.state === 'queued' || j.state === 'running')), () => undefined);
  }, [api]);
  if (!can('backup.manage')) return <p className="text-sm text-[var(--muted)]">Die Sicherung richtet die Administration ein.</p>;
  const connect = async () => {
    setConnecting(true);
    try {
      await api.backup.connect();
      setActiveJob(true);
      window.dispatchEvent(new Event(BACKUP_CHANGED));
      notify.success('Repository verbinden eingeplant', 'Der Sicherungsdienst führt den Auftrag aus.');
    } catch (e) {
      notify.error('Verbinden nicht möglich', errorMessage(e));
    } finally {
      setConnecting(false);
    }
  };
  return <BackupSettingsCard onConnect={() => void connect()} onSaved={() => window.dispatchEvent(new Event(BACKUP_CHANGED))} connecting={connecting} activeJob={activeJob} />;
}

/** Wiederherstellen: einzelne Dateien direkt hier, den ganzen Stand auf dem Server (ersetzt Datenbank und Dateiablage) */
function RestoreDialog({ snapshot, onClose, onFiles }: { snapshot: BackupSnapshot; onClose: () => void; onFiles: () => void }) {
  const fmt = useFormat();
  const cmd = `sudo /opt/cmx-one/deploy/cmx.sh kopia-restore ${snapshot.runId ?? 'latest'}`;
  return (
    <Dialog open onClose={onClose} title={`Wiederherstellen · ${fmt.dateTime(snapshot.at)}`} size="half" testId="backup-restore-dialog" footer={<Button onPress={onClose}>Schliessen</Button>}>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="cmx-card p-5 flex flex-col gap-2.5">
          <strong className="text-sm font-semibold">Einzelne Dateien</strong>
          <p className="text-sm text-[var(--muted)] flex-1">Ordner der Sicherung durchsuchen und einzelne Dateien herunterladen. Am laufenden System ändert sich nichts.</p>
          <Button variant="primary" icon={FolderOpen} className="self-start" onPress={onFiles} data-testid="backup-restore-files">
            Dateien durchsuchen
          </Button>
        </div>
        <div className="cmx-card p-5 flex flex-col gap-2.5">
          <strong className="text-sm font-semibold">Ganzer Stand</strong>
          <p className="text-sm text-[var(--muted)] flex-1">
            Ersetzt Datenbank, Dateiablage, Anmeldung und Zusatzdienste durch diesen Stand. Alles, was seither erfasst wurde, geht verloren. Läuft auf dem Server, während CMX One kurz angehalten ist. Ist der Server weg, wählst Du auf dem neuen bei der Installation «Aus einer Sicherung wiederherstellen».
          </p>
          <code className="block rounded-lg bg-[var(--default)] px-3 py-2 text-xs break-all" data-testid="backup-restore-command">
            {cmd}
          </code>
          <Button
            icon={Copy}
            className="self-start"
            onPress={() => void navigator.clipboard?.writeText(cmd).then(() => notify.success('Befehl kopiert', 'Auf dem Server als root ausführen.'))}
            data-testid="backup-restore-copy"
          >
            Befehl kopieren
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

function BackupSettingsCard({ onConnect, onSaved, connecting, activeJob }: { onConnect: () => void; onSaved: () => void; connecting: boolean; activeJob: boolean }) {
  const { api } = useApp();
  const [saved, setSaved] = useState<BackupSettings | null>(null);
  const [d, setD] = useState<BackupSettings | null>(null);
  const [secret, setSecret] = useState('');
  const [password, setPassword] = useState('');
  const [password2, setPassword2] = useState('');
  const [saveErr, setErr] = useState<unknown>(null);
  const err = useLiveErrors(saveErr, { ...d, secretKey: secret, repositoryPassword: password });
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api.backup.settings().then(
      (s) => (setSaved(s), setD(s.bucket ? s : { ...s, bucket: backupBucketFor(location.hostname) })),
      (e) => notify.error('Sicherungseinstellungen nicht geladen', errorMessage(e)),
    );
  }, [api]);
  if (!d || !saved) return null;
  const set = (p: Partial<BackupSettings>) => setD({ ...d, ...p });
  const mismatch = !!password && password !== password2;
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      const s = await api.backup.saveSettings({ ...d, secretKey: secret || undefined, repositoryPassword: password || undefined, expectedVersion: saved.version });
      setSaved(s);
      setD(s);
      setSecret('');
      setPassword('');
      setPassword2('');
      notify.success('Sicherungseinstellungen gespeichert', s.connected ? undefined : 'Als Nächstes das Repository verbinden.');
      onSaved();
    } catch (e) {
      setErr(e);
      notify.error('Nicht gespeichert', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const dirty = JSON.stringify(d) !== JSON.stringify(saved) || !!secret || !!password;
  return (
    <SectionCard title="Einstellungen" icon={Settings}>
      <div className="space-y-3" data-testid="backup-settings">
        <p className="text-sm text-[var(--muted)]">
          Kopia verschlüsselt alle Daten, bevor sie den Server verlassen. S3-Schlüssel und Repository-Passwort werden verschlüsselt gespeichert und nie angezeigt. <strong>Bewahre das Repository-Passwort zusätzlich ausserhalb von CMX auf</strong> – ohne es sind die Sicherungen nicht lesbar, auch nicht nach einem Totalausfall.
        </p>
        <FormGrid cols={2}>
          <TextField label="S3-Endpunkt" value={d.endpoint} onChange={(v) => set({ endpoint: v })} placeholder="z. B. s3.beispiel.ch" error={fieldError(err, 'endpoint')} data-testid="backup-endpoint" />
          <TextField label="Region (optional)" value={d.region} onChange={(v) => set({ region: v })} placeholder="steht beim Speicher-Anbieter" error={fieldError(err, 'region')} data-testid="backup-region" />
          <TextField label="Bucket" value={d.bucket} onChange={(v) => set({ bucket: v })} placeholder="wie deine Adresse, z. B. one.beispiel.ch" error={fieldError(err, 'bucket')} data-testid="backup-bucket" />
          <TextField label="Präfix (optional)" value={d.prefix} onChange={(v) => set({ prefix: v })} placeholder="z. B. cmx-one/" error={fieldError(err, 'prefix')} data-testid="backup-prefix" />
          <TextField label="Access Key ID" value={d.accessKeyId} onChange={(v) => set({ accessKeyId: v })} autoComplete="off" error={fieldError(err, 'accessKeyId')} data-testid="backup-access-key" />
          <TextField
            label="Secret Access Key"
            type="password"
            autoComplete="new-password"
            value={secret}
            onChange={setSecret}
            placeholder={d.secretKeyConfigured ? 'Gespeichert – leer lassen zum Beibehalten' : ''}
            error={fieldError(err, 'secretKey')}
            data-testid="backup-secret"
          />
          {saved.connected ? (
            <p className="text-sm text-[var(--muted)] self-end pb-2">Repository-Passwort: hinterlegt (nach dem Verbinden nicht änderbar).</p>
          ) : (
            <>
              <TextField
                label="Repository-Passwort"
                type="password"
                autoComplete="new-password"
                value={password}
                onChange={setPassword}
                placeholder={d.passwordConfigured ? 'Gespeichert – leer lassen zum Beibehalten' : 'mindestens 12 Zeichen'}
                error={fieldError(err, 'repositoryPassword')}
                data-testid="backup-password"
              />
              <TextField label="Repository-Passwort wiederholen" type="password" autoComplete="new-password" value={password2} onChange={setPassword2} error={mismatch ? 'Die Passwörter stimmen nicht überein.' : undefined} data-testid="backup-password2" />
            </>
          )}
          <div className="flex items-end gap-3 pb-1">
            <Checkbox label="Täglich automatisch sichern" checked={d.scheduleEnabled} onChange={(v) => set({ scheduleEnabled: v })} data-testid="backup-schedule" />
          </div>
          <TextField label="Uhrzeit" value={d.scheduleTime} onChange={(v) => set({ scheduleTime: v })} placeholder="03:30" error={fieldError(err, 'scheduleTime')} disabled={!d.scheduleEnabled} data-testid="backup-time" />
          <SelectField<BackupRetention>
            label="Aufbewahrung"
            value={d.retention}
            onChange={(v) => v && set({ retention: v })}
            options={(Object.keys(BACKUP_RETENTION_TEXT) as BackupRetention[]).map((k) => ({ value: k, label: BACKUP_RETENTION_TEXT[k] }))}
            data-testid="backup-retention"
          />
          <div className="flex items-end gap-3 pb-1">
            <Checkbox label={`Löschsperre: Sicherungen ${BACKUP_LOCK_DAYS} Tage gegen Löschen schützen (empfohlen)`} checked={d.objectLock} onChange={(v) => set({ objectLock: v })} data-testid="backup-lock" />
          </div>
        </FormGrid>
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" isPending={busy} isDisabled={!dirty || mismatch} onPress={() => void save()} data-testid="backup-settings-save">
            Speichern
          </Button>
          <Button isPending={connecting} isDisabled={!backupReady(saved) || dirty || activeJob} onPress={onConnect} data-testid="backup-connect">
            {saved.connected ? 'Erneut verbinden' : 'Repository verbinden/erstellen'}
          </Button>
        </div>
      </div>
    </SectionCard>
  );
}

/** Auftrag bis zum Ende nachladen (der Sicherungsdienst arbeitet Aufträge im Abstand weniger Sekunden ab) */
async function until<T extends { state: string }>(first: T, next: () => Promise<T>, alive: () => boolean): Promise<T> {
  let cur = first;
  for (let i = 0; i < 300 && alive() && (cur.state === 'queued' || cur.state === 'running'); i++) {
    await new Promise((r) => setTimeout(r, 1500));
    cur = await next();
  }
  return cur;
}

/**
 * G01: Dateien einer Sicherung durchsuchen und einzeln herunterladen (nur Administration, protokolliert).
 * Grössere Dateien bzw. ganze Bestände: vollständige Wiederherstellung über cmx.sh.
 */
function BackupBrowser({ snapshot, onClose }: { snapshot: BackupSnapshot; onClose: () => void }) {
  const { api } = useApp();
  const fmt = useFormat();
  const [stack, setStack] = useState<BackupBrowse[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [fetching, setFetching] = useState<string | null>(null);
  const cur = stack[stack.length - 1];
  useEffect(() => {
    let alive = true;
    setLoading(true);
    api.backup
      .browse(snapshot.id)
      .then((b) => until(b, () => api.backup.browseStatus(b.id), () => alive))
      .then(
        (b) => alive && (b.state === 'succeeded' ? setStack([b]) : setError(b.error ?? 'Die Auflistung ist fehlgeschlagen.')),
        (e) => alive && setError(errorMessage(e)),
      )
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [api, snapshot.id]);
  const open = async (e: BackupEntry) => {
    if (!cur) return;
    setLoading(true);
    setError('');
    try {
      const first = await api.backup.browse(snapshot.id, { requestId: cur.id, name: e.name });
      const b = await until(first, () => api.backup.browseStatus(first.id), () => true);
      if (b.state === 'succeeded') setStack((s) => [...s, b]);
      else setError(b.error ?? 'Die Auflistung ist fehlgeschlagen.');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  };
  const download = async (e: BackupEntry) => {
    if (!cur) return;
    setFetching(e.name);
    setError('');
    try {
      const first = await api.backup.extract(cur.id, e.name);
      const x = await until(first, () => api.backup.extractStatus(first.id), () => true);
      if (x.state !== 'succeeded') throw new Error(x.error ?? 'Die Datei konnte nicht bereitgestellt werden.');
      const blob = await api.backup.download(x.id);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = e.name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      notify.success('Datei heruntergeladen', e.name);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setFetching(null);
    }
  };
  return (
    <Dialog open onClose={onClose} title="Dateien der Sicherung" size="lg" testId="backup-browser" footer={<Button onPress={onClose}>Schliessen</Button>}>
      <p className="text-sm text-[var(--muted)] mb-3">
        {snapshot.source} · {fmt.dateTime(snapshot.at)} · einzelne Dateien bis 50 MB herunterladen.{snapshot.runId ? <> Ganze Bestände: <code>deploy/cmx.sh kopia-restore</code>.</> : null}
      </p>
      <nav aria-label="Pfad" className="flex flex-wrap items-center gap-1 text-sm mb-2" data-testid="backup-path">
        <button type="button" className="text-[var(--accent)] hover:underline disabled:text-[var(--foreground)]" disabled={stack.length <= 1} onClick={() => setStack((s) => s.slice(0, 1))}>
          {snapshot.source}
        </button>
        {cur?.path.map((p, i) => (
          <span key={i} className="inline-flex items-center gap-1">
            <span className="text-[var(--muted)]">/</span>
            <button type="button" className="text-[var(--accent)] hover:underline disabled:text-[var(--foreground)]" disabled={i === cur.path.length - 1} onClick={() => setStack((s) => s.slice(0, i + 2))}>
              {p}
            </button>
          </span>
        ))}
      </nav>
      {error ? (
        <p role="alert" className="text-sm text-[var(--danger)] mb-2" data-testid="backup-browser-error">
          {error}
        </p>
      ) : null}
      {loading ? (
        <p className="text-sm text-[var(--muted)]">Der Sicherungsdienst liest die Sicherung …</p>
      ) : cur ? (
        <ul className="rounded-xl border border-[var(--border)] divide-y divide-[var(--separator)]" data-testid="backup-entries">
          {cur.entries.map((e) => (
            <li key={e.name} className="flex items-center gap-2 px-3 py-2 text-sm min-w-0" data-testid="backup-entry">
              {e.kind === 'dir' ? <FolderOpen size={16} className="text-[var(--accent)] shrink-0" aria-hidden /> : <FileText size={16} className="text-[var(--muted)] shrink-0" aria-hidden />}
              {e.kind === 'dir' ? (
                <button type="button" className="font-medium truncate text-left hover:text-[var(--accent)] hover:underline" onClick={() => void open(e)}>
                  {e.name}
                </button>
              ) : (
                <span className="truncate">{e.name}</span>
              )}
              <span className="ml-auto text-xs text-[var(--muted)] tabular-nums shrink-0">{e.kind === 'file' ? formatBytes(e.sizeBytes) : ''}</span>
              {e.kind === 'file' ? (
                <Button size="sm" variant="ghost" icon={Download} onPress={() => void download(e)} isPending={fetching === e.name} isDisabled={!!fetching} data-testid="backup-download">
                  Herunterladen
                </Button>
              ) : null}
            </li>
          ))}
          {!cur.entries.length ? <li className="px-3 py-3 text-sm text-[var(--muted)]">Ordner ist leer.</li> : null}
        </ul>
      ) : null}
    </Dialog>
  );
}
