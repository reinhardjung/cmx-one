import {
  ApiError,
  BACKUP_JOB_KIND_TEXT,
  BACKUP_JOB_STATE_TEXT,
  BACKUP_RETENTION_TEXT,
  backupReady,
  type BackupOverview,
  type BackupRetention,
  type BackupSettings,
} from '@cmx/contracts';
import { Archive, Button, Checkbox, ErrorState, FormGrid, formatBytes, LoadingState, notify, PageHeader, RefreshCw, SectionCard, SelectField, Settings, ShieldCheck, SimulatedBadge, StatusChip, TextField, useFormat } from '@cmx/core';
import { useEffect, useState } from 'react';
import { ADAPTER_KIND } from '../../adapters';
import { useApp, useCan } from '../../app/context';
import { errorMessage, useLoad } from '../../app/hooks';

const fieldError = (e: unknown, field: string) => (e instanceof ApiError ? e.fieldErrors.find((f) => f.field === field)?.message : undefined);
const JOB_TONE = { queued: 'neutral', running: 'accent', succeeded: 'success', failed: 'danger' } as const;

/**
 * Backup wie Altversion (CMX One → Backup, Kopia 0.23.1 auf eigenem S3): Übersicht mit Sicherungsdienst, Zeitplan,
 * Aufträgen und Snapshots; Einstellungen (S3, Repository-Passwort, Zeitplan, Aufbewahrung) nur mit backup.manage.
 * Wiederherstellung bewusst nur über deploy/cmx.sh kopia-restore (ersetzt Datenbank und Dateiablage).
 */
export function BackupPage() {
  const { api } = useApp();
  const can = useCan();
  const fmt = useFormat();
  const manage = can('backup.manage');
  const { value, setValue, status, error, reload } = useLoad<BackupOverview>(() => api.backup.overview(), [api]);
  const [busy, setBusy] = useState<string | null>(null);
  // laufende Aufträge alle 5 s nachladen
  const active = value?.jobs?.some((j) => j.state === 'queued' || j.state === 'running');
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => void api.backup.overview().then(setValue, () => undefined), 5000);
    return () => clearInterval(t);
  }, [api, active, setValue]);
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
  const workerOk = value?.workerSeenAt ? Date.now() - new Date(value.workerSeenAt).getTime() < 120_000 : false;
  return (
    <div data-testid="page-backup" className="space-y-4">
      <PageHeader title="Backup" subtitle="Kopia · Verschlüsselte Sicherungen auf Deinem S3-Speicher." badge={ADAPTER_KIND === 'mock' ? <SimulatedBadge /> : undefined} />
      {status === 'loading' ? <LoadingState rows={3} /> : null}
      {status === 'error' ? <ErrorState title="Sicherungsdienst nicht erreichbar" message={`${error} Bestehende Sicherungen sind davon nicht betroffen.`} onRetry={reload} /> : null}
      {status === 'ready' && value ? (
        <>
          <div className="cmx-card p-5 flex flex-wrap items-start justify-between gap-4" data-testid="backup-summary">
            <div className="space-y-1 text-sm">
              <div className="text-[var(--muted)]">Repository</div>
              <div className="font-semibold">{value.repository || 'Noch nicht eingerichtet'}</div>
              <div className="flex flex-wrap gap-2 pt-1">
                <StatusChip tone={value.configured ? 'success' : 'warning'}>{value.configured ? 'Verbunden' : 'Nicht verbunden'}</StatusChip>
                <StatusChip tone={workerOk ? 'success' : 'danger'} dot>
                  {workerOk ? 'Sicherungsdienst läuft' : 'Sicherungsdienst nicht aktiv'}
                </StatusChip>
              </div>
              <div className="text-[var(--muted)] pt-1">
                Letzte Sicherung: {value.lastRunAt ? fmt.dateTime(value.lastRunAt) : 'noch keine'} · Zeitplan: {value.schedule ?? 'aus'}
              </div>
              {!workerOk ? <p className="text-xs text-[var(--muted)]">Der Sicherungsdienst wird mit CMX_KOPIA=1 in deploy/.env gestartet (Betriebsanleitung).</p> : null}
            </div>
            {manage ? (
              <div className="flex flex-wrap gap-2">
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

          <div className="cmx-card overflow-hidden">
            <table className="cmx-table" aria-label="Sicherungen">
              <thead>
                <tr>
                  <th>Zeitpunkt</th>
                  <th>Quelle</th>
                  <th>Grösse</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {value.snapshots.length ? (
                  value.snapshots.map((s) => (
                    <tr key={s.id}>
                      <td className="cmx-primary-cell">{fmt.dateTime(s.at)}</td>
                      <td>{s.source}</td>
                      <td>{s.status === 'ok' ? `${formatBytes(s.sizeBytes)}${s.files ? ` · ${s.files.toLocaleString('de-CH')} Dateien` : ''}` : '–'}</td>
                      <td>{s.status === 'ok' ? <StatusChip tone="success">Erfolgreich</StatusChip> : <StatusChip tone="danger">Fehlgeschlagen</StatusChip>}</td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={4} className="text-[var(--muted)]">
                      Noch keine Sicherungen.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-[var(--muted)]" data-testid="backup-restore-hint">
            Wiederherstellung auf dem Server: <code>deploy/cmx.sh kopia-runs</code> listet die Läufe, <code>deploy/cmx.sh kopia-restore &lt;Lauf|latest&gt;</code> ersetzt Datenbank und Dateiablage (auch auf einem neu installierten Server nach dem Verbinden).
          </p>
          {manage ? <BackupSettingsCard onConnect={() => void act('connect', 'Repository verbinden')} onSaved={() => void api.backup.overview().then(setValue, () => undefined)} connecting={busy === 'connect'} activeJob={!!active} /> : null}
        </>
      ) : null}
    </div>
  );
}

function BackupSettingsCard({ onConnect, onSaved, connecting, activeJob }: { onConnect: () => void; onSaved: () => void; connecting: boolean; activeJob: boolean }) {
  const { api } = useApp();
  const [saved, setSaved] = useState<BackupSettings | null>(null);
  const [d, setD] = useState<BackupSettings | null>(null);
  const [secret, setSecret] = useState('');
  const [password, setPassword] = useState('');
  const [password2, setPassword2] = useState('');
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api.backup.settings().then(
      (s) => (setSaved(s), setD(s)),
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
          <TextField label="S3-Endpunkt" value={d.endpoint} onChange={(v) => set({ endpoint: v })} placeholder="z. B. s3.eu-central-2.wasabisys.com" error={fieldError(err, 'endpoint')} data-testid="backup-endpoint" />
          <TextField label="Region (optional)" value={d.region} onChange={(v) => set({ region: v })} placeholder="z. B. eu-central-2" error={fieldError(err, 'region')} data-testid="backup-region" />
          <TextField label="Bucket" value={d.bucket} onChange={(v) => set({ bucket: v })} error={fieldError(err, 'bucket')} data-testid="backup-bucket" />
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
          <TextField label="Uhrzeit (Zürich)" value={d.scheduleTime} onChange={(v) => set({ scheduleTime: v })} placeholder="02:30" error={fieldError(err, 'scheduleTime')} disabled={!d.scheduleEnabled} data-testid="backup-time" />
          <SelectField<BackupRetention>
            label="Aufbewahrung"
            value={d.retention}
            onChange={(v) => v && set({ retention: v })}
            options={(Object.keys(BACKUP_RETENTION_TEXT) as BackupRetention[]).map((k) => ({ value: k, label: BACKUP_RETENTION_TEXT[k] }))}
            data-testid="backup-retention"
          />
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
