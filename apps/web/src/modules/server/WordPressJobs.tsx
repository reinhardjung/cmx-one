/**
 * 7.3 WordPress-Aufträge wie Altversion: jede Änderung nur nach Freigabe mit angezeigter Wirkung und WP-CLI-Schritten,
 * Sicherung davor, Auftragsprotokoll mit Ausgabe, Sicherungen mit Wiederherstellung. CMX-Zugang je Server.
 */
import { WP_JOB_STATE_TEXT, type ServerAccess, type WpIntent, type WpJob, type WpJobInput, type WpJobState, type WpRestoreScope } from '@cmx/contracts';
import { Button, Copy, Dialog, IconButton, KeyRound, notify, SectionCard, SelectField, StatusChip, TextField, useFormat, X, type Tone } from '@cmx/core';
import { useEffect, useState } from 'react';
import { useApp, useCan } from '../../app/context';
import { errorMessage, useLoad } from '../../app/hooks';

export const JOB_TONE: Record<WpJobState, Tone> = { queued: 'neutral', running: 'accent', succeeded: 'success', failed: 'danger', unknown_result: 'warning', cancelled: 'neutral' };

export function useWpAdmin() {
  const { session } = useApp();
  const can = useCan();
  return session.user.role === 'admin' && can('instances.write');
}

/** Freigabe-Dialog: Vorschau laden, anzeigen, nach Bestätigung einplanen */
export function useWpApproval(instanceId: string, onQueued: (job: WpJob) => void) {
  const { api } = useApp();
  const [pending, setPending] = useState<{ input: WpJobInput; intent: WpIntent; key: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const ask = async (input: WpJobInput) => {
    try {
      setPending({ input, intent: await api.wordpress.preview(instanceId, input), key: crypto.randomUUID() });
    } catch (e) {
      notify.error('Auftrag nicht möglich', errorMessage(e));
    }
  };
  const confirm = async () => {
    if (!pending) return;
    setBusy(true);
    try {
      const job = await api.wordpress.run(instanceId, pending.input, pending.intent.intentHash, pending.key);
      setPending(null);
      notify.success('Auftrag eingeplant', job.label);
      onQueued(job);
    } catch (e) {
      notify.error('Auftrag nicht eingeplant', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const dialog = (
    <Dialog
      open={!!pending}
      onClose={() => setPending(null)}
      title="Auftrag freigeben?"
      testId="wp-approve"
      footer={
        <>
          <Button variant="ghost" onPress={() => setPending(null)}>
            Abbrechen
          </Button>
          <Button variant="primary" isPending={busy} onPress={() => void confirm()} data-testid="wp-approve-run">
            Freigeben und ausführen
          </Button>
        </>
      }
    >
      {pending ? (
        <div className="space-y-3 text-sm">
          <p>{pending.intent.effects}</p>
          <ol className="list-decimal space-y-1 pl-5 font-mono text-xs" data-testid="wp-approve-steps">
            {pending.intent.steps.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ol>
        </div>
      ) : null}
    </Dialog>
  );
  return { ask, dialog };
}

export function JobsList({ instanceId, reloadKey }: { instanceId: string; reloadKey: number }) {
  const { api } = useApp();
  const fmt = useFormat();
  const admin = useWpAdmin();
  const [tick, setTick] = useState(0);
  const jobs = useLoad(() => api.wordpress.jobs(instanceId), [api, instanceId, reloadKey, tick]);
  const open = (jobs.value ?? []).some((j) => j.state === 'queued' || j.state === 'running');
  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => setTick((n) => n + 1), 2000);
    return () => clearTimeout(t);
  }, [open, tick]);
  const rows = jobs.value ?? [];
  if (!rows.length) return <p className="text-sm text-[var(--muted)]">Noch keine Aufträge.</p>;
  return (
    <ul className="divide-y divide-[var(--separator)] text-sm" data-testid="wp-jobs">
      {rows.map((j) => (
        <li key={j.id} className="py-2" data-testid="wp-job">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium">{j.label}</span>
            <StatusChip tone={JOB_TONE[j.state]}>{WP_JOB_STATE_TEXT[j.state]}</StatusChip>
            {j.exitCode !== null && j.state !== 'succeeded' ? <span className="text-[var(--muted)]">Code {j.exitCode}</span> : null}
            <span className="text-xs text-[var(--muted)]">
              {fmt.dateTime(j.createdAt)} · {j.actorName}
            </span>
            {admin && j.state === 'queued' ? (
              <IconButton
                icon={X}
                size="sm"
                label={`${j.label} abbrechen`}
                onPress={() => void api.wordpress.cancel(j.id).then(() => setTick((n) => n + 1), (e) => notify.error('Abbruch nicht möglich', errorMessage(e)))}
              />
            ) : null}
          </div>
          {j.error ? <div className="text-[var(--danger)]">{j.error}</div> : null}
          {j.backupStamp ? <div className="text-xs text-[var(--muted)]">Sicherung {j.backupStamp}</div> : null}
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

export function BackupsList({ instanceId, reloadKey, onRestore }: { instanceId: string; reloadKey: number; onRestore: (stamp: string, scope: WpRestoreScope) => void }) {
  const { api } = useApp();
  const fmt = useFormat();
  const admin = useWpAdmin();
  const list = useLoad(() => api.wordpress.backups(instanceId), [api, instanceId, reloadKey]);
  const [choose, setChoose] = useState<{ stamp: string; scope: WpRestoreScope } | null>(null);
  const rows = list.value ?? [];
  return (
    <>
      {rows.length ? (
        <ul className="divide-y divide-[var(--separator)] text-sm" data-testid="wp-backups">
          {rows.map((b) => (
            <li key={b.stamp} className="flex items-center gap-2 py-2" data-testid="wp-backup">
              <span className="font-medium">{fmt.dateTime(b.createdAt)}</span>
              <span className="text-xs text-[var(--muted)]">{b.stamp}</span>
              {admin ? (
                <Button size="sm" variant="ghost" className="ml-auto" onPress={() => setChoose({ stamp: b.stamp, scope: 'all' })}>
                  Wiederherstellen …
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-[var(--muted)]">Noch keine Sicherungen auf dem Server (Ablage ~/cmx-backups des SSH-Benutzers).</p>
      )}
      <Dialog
        open={!!choose}
        onClose={() => setChoose(null)}
        title="Sicherung wiederherstellen"
        footer={
          <>
            <Button variant="ghost" onPress={() => setChoose(null)}>
              Abbrechen
            </Button>
            <Button variant="primary" onPress={() => (choose && onRestore(choose.stamp, choose.scope), setChoose(null))} data-testid="wp-restore-next">
              Weiter zur Freigabe
            </Button>
          </>
        }
      >
        {choose ? (
          <SelectField
            label="Umfang"
            value={choose.scope}
            onChange={(v) => v && setChoose({ ...choose, scope: v })}
            options={[
              { value: 'all', label: 'Datenbank und Dateien (wp-content)' },
              { value: 'database', label: 'Nur Datenbank' },
              { value: 'files', label: 'Nur Dateien (wp-content)' },
            ]}
          />
        ) : null}
      </Dialog>
    </>
  );
}

export function InstallComponent({ onInstall }: { onInstall: (kind: 'plugin' | 'theme', slug: string) => void }) {
  const [form, setForm] = useState<{ kind: 'plugin' | 'theme'; slug: string } | null>(null);
  return (
    <>
      <Button size="sm" variant="ghost" onPress={() => setForm({ kind: 'plugin', slug: '' })} data-testid="wp-install">
        Plugin/Theme installieren …
      </Button>
      <Dialog
        open={!!form}
        onClose={() => setForm(null)}
        title="Aus dem WordPress-Verzeichnis installieren"
        footer={
          <>
            <Button variant="ghost" onPress={() => setForm(null)}>
              Abbrechen
            </Button>
            <Button variant="primary" isDisabled={!form?.slug.trim()} onPress={() => (form && onInstall(form.kind, form.slug.trim().toLowerCase()), setForm(null))} data-testid="wp-install-next">
              Weiter zur Freigabe
            </Button>
          </>
        }
      >
        {form ? (
          <div className="space-y-3">
            <SelectField label="Art" value={form.kind} onChange={(v) => v && setForm({ ...form, kind: v })} options={[{ value: 'plugin', label: 'Plugin' }, { value: 'theme', label: 'Theme' }]} />
            <TextField label="Slug" value={form.slug} onChange={(v) => setForm({ ...form, slug: v })} placeholder="z. B. contact-form-7" hint="Wird installiert, aber nicht aktiviert." data-testid="wp-install-slug" />
          </div>
        ) : null}
      </Dialog>
    </>
  );
}

/** Server-Editor: CMX-Zugang für WordPress-Aufträge (öffentlicher Schlüssel, Host-Schlüssel bestätigen) */
export function CmxAccessCard({ serverId, dirty }: { serverId: string; dirty: boolean }) {
  const { api, session } = useApp();
  const can = useCan();
  const fmt = useFormat();
  const admin = session.user.role === 'admin' && can('servers.write');
  const [tick, setTick] = useState(0);
  const access = useLoad(() => api.wordpress.access(serverId), [api, serverId, tick]);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const a: ServerAccess | null = access.value;
  if (!a || !a.configured) return null;
  const check = async (fingerprint?: string) => {
    setBusy(true);
    try {
      const r = await api.wordpress.verifyAccess(serverId, fingerprint);
      if (r.state === 'confirm') setConfirm(r.fingerprint);
      else {
        setConfirm(null);
        notify.success('CMX-Zugang geprüft');
        setTick((n) => n + 1);
      }
    } catch (e) {
      notify.error('Zugang nicht bestätigt', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <SectionCard title="CMX-Zugang" icon={KeyRound} actions={a.verifiedAt ? <StatusChip tone="success">Geprüft</StatusChip> : <StatusChip tone="warning">Nicht geprüft</StatusChip>}>
      <div className="space-y-2 text-sm" data-testid="cmx-access">
        <p className="text-[var(--muted)]">
          Für WordPress-Aufträge verbindet sich CMX über Termix mit eigenem Schlüssel als „{a.sshUser || 'SSH-Benutzer fehlt'}“. Öffentlichen Schlüssel beim Benutzer eintragen:
        </p>
        <div className="flex items-start gap-1">
          <code className="block flex-1 break-all rounded-lg bg-[var(--default)] p-2 text-xs" data-testid="cmx-access-command">
            {a.installCommand}
          </code>
          <IconButton icon={Copy} size="sm" label="Befehl kopieren" onPress={() => void navigator.clipboard?.writeText(a.installCommand)} />
        </div>
        {a.verifiedAt ? (
          <p className="text-xs text-[var(--muted)]">
            Geprüft {fmt.dateTime(a.verifiedAt)}
            {a.fingerprint ? ` · Host-Schlüssel ${a.fingerprint}` : ' · Host-Schlüssel in Termix bestätigt'}
          </p>
        ) : null}
        {admin ? (
          <Button size="sm" onPress={() => void check()} isPending={busy} isDisabled={dirty || !a.sshUser} data-testid="cmx-access-verify">
            Zugang prüfen
          </Button>
        ) : null}
      </div>
      <Dialog
        open={!!confirm}
        onClose={() => setConfirm(null)}
        title="Host-Schlüssel bestätigen"
        testId="cmx-access-confirm"
        footer={
          <>
            <Button variant="ghost" onPress={() => setConfirm(null)}>
              Abbrechen
            </Button>
            <Button variant="primary" isPending={busy} onPress={() => void check(confirm!)} data-testid="cmx-access-confirm-run">
              Fingerabdruck stimmt
            </Button>
          </>
        }
      >
        <div className="space-y-2 text-sm">
          <p>Erster Kontakt mit diesem Server. Stimmt der Fingerabdruck mit dem Host-Schlüssel des Servers überein?</p>
          <code className="block break-all rounded-lg bg-[var(--default)] p-2 text-xs" data-testid="cmx-access-fingerprint">
            {confirm}
          </code>
          <p className="text-xs text-[var(--muted)]">Auf dem Server prüfen mit: for f in /etc/ssh/ssh_host_*_key.pub; do ssh-keygen -lf "$f"; done</p>
        </div>
      </Dialog>
    </SectionCard>
  );
}
