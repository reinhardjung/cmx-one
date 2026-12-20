/**
 * 7.3 CMX-Zugang je Server: öffentlicher CMX-Schlüssel und bestätigter Host-Schlüssel (Grundlage für Serveraufträge).
 */
import { hostKeyCheckCommands, type ServerAccess } from '@cmx/contracts';
import { Button, Copy, Dialog, IconButton, KeyRound, notify, SectionCard, StatusChip, useFormat } from '@cmx/core';
import { useState } from 'react';
import { useApp, useCan } from '../../app/context';
import { errorMessage, useLoad } from '../../app/hooks';

/** Regel 94: Befehl zum Prüfen des Fingerabdrucks auf dem eigenen Computer, je mit Kopieren (wie „Befehl kopieren“ oben) */
export function HostKeyCheck({ hostname, ipAddress, sshPort, testId }: { hostname: string; ipAddress: string; sshPort: number; testId: string }) {
  const cmds = hostKeyCheckCommands({ hostname, ipAddress, sshPort });
  const old = 'for f in /etc/ssh/ssh_host_*_key.pub; do ssh-keygen -lf "$f"; done';
  const line = (label: string, cmd: string, id: string) => (
    <div className="space-y-1">
      <p className="text-xs text-[var(--muted)]">{label}</p>
      <div className="flex items-start gap-1">
        <code className="block flex-1 break-all rounded-lg bg-[var(--default)] p-2 text-xs" data-testid={`${testId}-${id}`}>
          {cmd}
        </code>
        <IconButton icon={Copy} size="sm" label="Befehl kopieren" onPress={() => void navigator.clipboard?.writeText(cmd)} />
      </div>
    </div>
  );
  return (
    <div className="space-y-2" data-testid={testId}>
      {cmds ? (
        <>
          <p className="text-xs text-[var(--muted)]">
            Prüfen auf dem eigenen Computer: Befehl kopieren, im Terminal ausführen und den SHA256-Wert der Ausgabe mit dem Fingerabdruck oben vergleichen. Nur wenn beide gleich sind, „Fingerabdruck stimmt“ wählen.
          </p>
          {line('Mac und Linux (Terminal)', cmds.unix, 'unix')}
          {line('Windows 10/11 (PowerShell oder Eingabeaufforderung)', cmds.windows, 'windows')}
        </>
      ) : null}
      <p className="text-xs text-[var(--muted)]">
        {cmds ? 'Oder direkt auf dem Server (z. B. Konsole des Providers): ' : 'Auf dem Server (z. B. Konsole des Providers) prüfen mit: '}
        <span className="font-mono break-all">{old}</span>
      </p>
    </div>
  );
}

export function CmxAccessCard({ serverId, dirty, hostname, ipAddress, sshPort }: { serverId: string; dirty: boolean; hostname: string; ipAddress: string; sshPort: number }) {
  const { api, session } = useApp();
  const can = useCan();
  const fmt = useFormat();
  const admin = session.user.role === 'admin' && can('servers.write');
  const [tick, setTick] = useState(0);
  const access = useLoad(() => api.serverAccess.get(serverId), [api, serverId, tick]);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const a: ServerAccess | null = access.value;
  if (!a || !a.configured) return null;
  const check = async (fingerprint?: string) => {
    setBusy(true);
    try {
      const r = await api.serverAccess.verify(serverId, fingerprint);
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
        {/* Geprüft: nur Status und Fingerabdruck; den Befehl zum Eintragen braucht es nur, solange der Zugang fehlt (17.12.2026) */}
        {a.verifiedAt ? null : (
          <>
            <p className="text-[var(--muted)]">
              Für Serveraufträge verbindet sich CMX über Termix mit eigenem Schlüssel als „{a.sshUser || 'SSH-Benutzer fehlt'}“. Öffentlichen Schlüssel beim Benutzer eintragen:
            </p>
            <div className="flex items-start gap-1">
              <code className="block flex-1 break-all rounded-lg bg-[var(--default)] p-2 text-xs" data-testid="cmx-access-command">
                {a.installCommand}
              </code>
              <IconButton icon={Copy} size="sm" label="Befehl kopieren" onPress={() => void navigator.clipboard?.writeText(a.installCommand)} />
            </div>
          </>
        )}
        {a.verifiedAt ? (
          // langer Fingerabdruck bricht innerhalb der Karte um (15.12.2026)
          <p className="text-xs text-[var(--muted)] min-w-0 [overflow-wrap:anywhere]">
            Geprüft {fmt.dateTime(a.verifiedAt)}
            {a.fingerprint ? (
              <>
                <br />
                Host-Schlüssel <span className="font-mono break-all">{a.fingerprint}</span>
              </>
            ) : (
              ' · Host-Schlüssel in Termix bestätigt'
            )}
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
          <HostKeyCheck hostname={hostname} ipAddress={ipAddress} sshPort={sshPort} testId="cmx-access-check" />
        </div>
      </Dialog>
    </SectionCard>
  );
}
