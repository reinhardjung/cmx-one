import { DEVICE_LINK_HOURS, type DeviceWatch } from '@cmx/contracts';
import { Button, ConfirmDialog, notify, SectionCard, ShieldCheck, SimulatedBadge, StatusChip, useFormat } from '@cmx/core';
import { useEffect, useState } from 'react';
import { useApp } from '../../app/context';
import { errorMessage, useLoad } from '../../app/hooks';
import { CopyField } from '../shared/CopyField';

type Ask = 'separate' | 'end' | null;
const NET = { connected: ['success', 'Mit dem Netz verbunden'], separating: ['warning', 'Wird getrennt …'], separated: ['danger', 'Vom Netz getrennt'], reconnecting: ['warning', 'Wird verbunden …'] } as const;

/**
 * Linux-PC eines Kunden überwachen und vom Netz trennen (31.12.2026, Reiny, Regel 189). Nur Administration und nur mit
 * eingerichtetem Wazuh. Getrennt wird ausschliesslich hier per Klick, mit Rückfrage und Passkey (Regel 182).
 */
export function DeviceWatchCard({ itemId }: { itemId: string }) {
  const { api } = useApp();
  const fmt = useFormat();
  const { value, setValue, status } = useLoad(() => api.deviceWatch.get(itemId), [api, itemId]);
  const [ask, setAsk] = useState<Ask>(null);
  const [busy, setBusy] = useState(false);
  const w = status === 'ready' ? value : null;
  const waiting = !!w && (w.state === 'link' || w.state === 'ending' || w.net === 'separating' || w.net === 'reconnecting' || (w.state === 'active' && w.online === null));
  // Der PC bestätigt meist innert einer Minute; so lange öfter nachsehen
  useEffect(() => {
    if (!w || w.state === 'off') return;
    const t = setInterval(() => void api.deviceWatch.get(itemId).then(setValue, () => undefined), waiting ? 5_000 : 30_000);
    return () => clearInterval(t);
  }, [api, itemId, setValue, w?.state, waiting]);
  if (!w || (!w.configured && !w.simulated)) return null;
  const run = async (title: string, fn: () => Promise<DeviceWatch>) => {
    setAsk(null);
    setBusy(true);
    try {
      setValue(await fn());
    } catch (e) {
      notify.error(title, errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const link = () => void run('Kein Befehl erstellt', () => api.deviceWatch.link(itemId));
  const cut = w.net === 'separated' || w.net === 'separating';
  const [tone, text] = NET[w.net];
  return (
    <SectionCard title="Überwachung" icon={ShieldCheck} actions={w.simulated ? <SimulatedBadge>Testdaten</SimulatedBadge> : undefined}>
      <div className="space-y-3 text-sm" data-testid="device-watch">
        {w.state === 'off' ? (
          <>
            <p className="text-[var(--muted)]">Für Linux-PCs: Angriffe und fehlende Updates kommen als Ticket, und bei einem Vorfall trennst du den PC per Klick vom Netz. Dafür braucht es das Einverständnis des Kunden.</p>
            <Button onPress={link} isDisabled={busy} data-testid="device-watch-start">PC aufnehmen</Button>
          </>
        ) : null}
        {w.state === 'active' ? (
          <>
            <div className="flex flex-wrap gap-2">
              {w.online === null ? <StatusChip tone="neutral">Wartet auf den PC</StatusChip> : <StatusChip tone={w.online ? 'success' : 'neutral'}>{w.online ? 'Online' : 'Offline'}</StatusChip>}
              {w.online !== null ? <StatusChip tone={tone}><span data-testid="device-watch-net">{text}</span></StatusChip> : null}
            </div>
            {!w.online && w.lastSeen ? <p className="text-xs text-[var(--muted)]">Zuletzt gemeldet {fmt.dateTime(w.lastSeen)}</p> : null}
            {cut || w.net === 'reconnecting' ? (
              <p className="text-xs text-[var(--muted)]">
                {w.net === 'separated' ? `Getrennt ${fmt.dateTime(w.netAt)}${w.netBy ? ` von ${w.netBy}` : ''}. Nur die Überwachung ist noch verbunden.` : w.online ? 'Der PC bestätigt meist innert einer Minute.' : 'Der PC ist nicht erreichbar. Der Auftrag gilt, sobald er sich meldet.'}
              </p>
            ) : null}
            {w.netFailed ? <p role="alert" className="text-xs text-[var(--danger)]">Der PC konnte sich noch nicht trennen. CMX One versucht es weiter.</p> : null}
            {w.blocked.length ? (
              <div className="text-xs text-[var(--muted)]" data-testid="device-watch-blocked">
                Gesperrt nach vielen falschen Anmeldungen:
                {w.blocked.map((b) => <div key={b.address}>{b.address} bis {fmt.dateTime(b.until)}</div>)}
              </div>
            ) : null}
            {w.online !== null ? (
              <div className="flex flex-wrap gap-2">
                {cut ? (
                  <Button variant="primary" isDisabled={busy} onPress={() => void run('Nicht verbunden', () => api.deviceWatch.separate(itemId, false))} data-testid="device-watch-connect">Wieder verbinden</Button>
                ) : (
                  <Button variant="danger" isDisabled={busy} onPress={() => setAsk('separate')} data-testid="device-watch-separate">Gerät trennen</Button>
                )}
                {!cut ? <Button isDisabled={busy} onPress={() => setAsk('end')} data-testid="device-watch-end">Überwachung beenden</Button> : null}
              </div>
            ) : !w.command ? (
              <Button isDisabled={busy} onPress={link}>Neuer Befehl</Button>
            ) : null}
          </>
        ) : null}
        {w.state === 'ending' ? (
          <>
            <p className="text-[var(--muted)]">Die Überwachung endet, sobald der PC das nächste Mal online ist, spätestens nach sieben Tagen.</p>
            {!w.command ? <Button isDisabled={busy} onPress={link}>PC neu aufnehmen</Button> : null}
          </>
        ) : null}
        {w.command ? (
          <>
            <p>Diese Zeile im Terminal <strong>auf dem PC des Kunden</strong> einsetzen, nicht auf einem Server:</p>
            <CopyField value={w.command} label="Befehl kopieren" testId="device-watch-command" />
            <p className="text-xs text-[var(--muted)]">Gilt einmal und {DEVICE_LINK_HOURS} Stunden, bis {fmt.dateTime(w.commandUntil)}.</p>
            {w.state === 'link' ? <Button isDisabled={busy} onPress={() => void run('Nicht zurückgezogen', () => api.deviceWatch.end(itemId))} data-testid="device-watch-cancel">Zurückziehen</Button> : null}
          </>
        ) : null}
      </div>
      <ConfirmDialog
        open={ask !== null}
        danger
        title={ask === 'end' ? 'Überwachung beenden?' : 'Gerät trennen?'}
        message={ask === 'end' ? 'Der PC entfernt Wazuh und lässt sich danach nicht mehr aus der Ferne trennen.' : 'Der PC verliert sofort jede Verbindung, auch Internet, Drucker und Fernwartung. Nur die Überwachung bleibt verbunden. Mit «Wieder verbinden» hebst du es auf.'}
        confirmLabel={ask === 'end' ? 'Beenden' : 'Gerät trennen'}
        onClose={() => setAsk(null)}
        onConfirm={() => (ask === 'end' ? void run('Nicht beendet', () => api.deviceWatch.end(itemId)) : void run('Nicht getrennt', () => api.deviceWatch.separate(itemId, true)))}
      />
    </SectionCard>
  );
}
