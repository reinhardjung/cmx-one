import { ApiError, type WebscanScanner, type WebscanSetup } from '@cmx/contracts';
import { Button, Dialog, notify, SelectField, TextField } from '@cmx/core';
import { useState } from 'react';
import { useApp, useCan } from '../../app/context';
import { errorMessage } from '../../app/hooks';
import { CopyField } from '../shared/CopyField';
import { HostKeyCheck } from './CmxAccess';

const fieldError = (e: unknown, field: string) => (e instanceof ApiError ? e.fieldErrors.find((f) => f.field === field)?.message : undefined);

/** Über welchen Server gescannt wird; ohne ihn startet kein Scan, dann steht hier nur „Scanner verbinden“ (Regel 123) */
export function ScannerLine({ setup, onChanged }: { setup: WebscanSetup; onChanged: () => void }) {
  const can = useCan();
  const allowed = can('servers.write') && can('files.write');
  const [adding, setAdding] = useState<Partial<WebscanScanner> | null>(null);
  const s = setup.scanner;
  return (
    <>
      {s?.ready ? (
        <p className="text-xs text-[var(--muted)]" data-testid="webscan-scanner">
          Gescannt wird über „{s.name}“{s.ipAddress ? ` (${s.ipAddress})` : ''}.{' '}
          {allowed ? (
            <button type="button" className="text-[var(--accent)] hover:underline" onClick={() => setAdding({})} data-testid="webscan-change-scanner">
              Anderen Scanner verbinden
            </button>
          ) : null}
        </p>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--border)] px-3 py-2" data-testid="webscan-no-scanner">
          <p className="min-w-0 flex-1 basis-64 text-sm">
            {s ? `CMX One hat keinen Zugang mehr zum Scanner „${s.name}“.` : 'Es ist noch kein Scanner verbunden.'} <span className="text-[var(--muted)]">Gescannt wird immer über einen eigenen Server, nie über CMX One selbst.</span>
          </p>
          <Button variant="primary" isDisabled={!allowed} onPress={() => setAdding(s ?? {})} data-testid="webscan-add-scanner">
            Scanner verbinden
          </Button>
        </div>
      )}
      {adding ? (
        <ScannerDialog
          server={adding}
          publicKey={setup.publicKey}
          onClose={() => setAdding(null)}
          onReady={() => {
            setAdding(null);
            notify.success('Scanner verbunden', 'Alle WebScans laufen ab jetzt über ihn.');
            onChanged();
          }}
        />
      ) : null}
    </>
  );
}

/** Server als Scanner einbinden: IP und einmalige Anmeldung, auf dem Server selbst ist nichts zu tun */
function ScannerDialog({ server, publicKey, onClose, onReady }: { server: Partial<WebscanScanner>; publicKey: string; onClose: () => void; onReady: () => void }) {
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
      const r = await api.webscans.addScanner({ ...form, password: login === 'password' ? form.password : '', fingerprint });
      if (r.state === 'confirm') setConfirm(r.fingerprint);
      else onReady();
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
      title={confirm ? 'Ist das dein Server?' : 'Scanner verbinden'}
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
            {server.id ? 'Einmal anmelden genügt, den Rest richtet CMX One selbst ein.' : 'Ein leerer Server mit Debian oder Ubuntu genügt. CMX One richtet ihn aus der Ferne ein, er bekommt keine eigene Oberfläche. Er ersetzt einen bisher verbundenen Scanner.'}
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
