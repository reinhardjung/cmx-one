/**
 * G08 Display (ScreenTinker): in CMX nur das Wichtigste – Playlists, Inhalte, Zeitpläne und Layouts in ScreenTinker.
 * Liste mit Kennzahlen, Detail mit Gerätedaten und „In ScreenTinker öffnen“; Befehle für die Administration:
 * Neu laden, Bildschirm ein/aus (kein Neustart/Herunterfahren). Offline-Geräte lösen eine Benachrichtigung aus.
 */
import { DISPLAY_COMMAND_TEXT, frigateLink, type DisplayCommand, type DisplayScreen } from '@cmx/contracts';
import { Button, Dialog, ErrorState, ExternalLink, ForbiddenState, LoadingState, notify, PageHeader, SimulatedBadge, StatTile, StatusChip, useFormat, Monitor, Wifi, WifiOff } from '@cmx/core';
import { useState } from 'react';
import { useApp, useCan } from '../../app/context';
import { errorMessage, useLoad } from '../../app/hooks';
import { PAGE_TEXT } from '../../app/nav';

export function DisplaysPage() {
  const { api } = useApp();
  const can = useCan();
  const fmt = useFormat();
  const admin = can('settings.manage');
  const t = PAGE_TEXT.displays!;
  const cfg = useLoad(() => (admin ? api.displays.config() : Promise.resolve(null)), [api, admin]);
  const list = useLoad(() => (admin ? api.displays.list() : Promise.resolve([] as DisplayScreen[])), [api, admin]);
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState<DisplayCommand | null>(null);
  const screens = list.value ?? [];
  const current = screens.find((s) => s.id === open) ?? null;
  const online = screens.filter((s) => s.online).length;
  const run = async (s: DisplayScreen, c: DisplayCommand) => {
    setBusy(c);
    try {
      await api.displays.command(s.id, c);
      notify.success(`${DISPLAY_COMMAND_TEXT[c]}: ${s.name}`, cfg.value?.simulated ? 'Simuliert – noch keine Verbindung zu ScreenTinker.' : undefined);
      list.reload();
    } catch (e) {
      notify.error('Befehl nicht ausgeführt', errorMessage(e));
    } finally {
      setBusy(null);
    }
  };
  const link = (path: string) => frigateLink(cfg.value?.screenTinkerUrl ?? '', path);
  return (
    <div data-testid="page-displays">
      <PageHeader title={t.title} subtitle={t.subtitle} />
      {!admin ? (
        <ForbiddenState what="die Bildschirme (nur Administration)" />
      ) : (
        <>
          {cfg.value?.simulated ? (
            <p className="-mt-3 mb-4">
              <SimulatedBadge>Testdaten · ScreenTinker-Anbindung folgt</SimulatedBadge>
            </p>
          ) : cfg.value && !cfg.value.configured ? (
            <p role="status" className="mb-4 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 text-sm text-[var(--muted)]" data-testid="display-not-connected">
              ScreenTinker ist noch nicht angebunden. Die Bildschirme erscheinen hier nach der Anbindung (Phase 6).
            </p>
          ) : null}
          {list.status === 'loading' ? (
            <LoadingState rows={4} />
          ) : list.status === 'error' ? (
            <ErrorState message={list.error} onRetry={list.reload} />
          ) : (
            <>
              <div className="grid gap-4 sm:grid-cols-3 mb-4">
                <StatTile testId="disp-total" value={screens.length} label="Bildschirme" hint="gesamt" icon={Monitor} />
                <StatTile testId="disp-online" value={online} label="Online" hint="melden sich regelmässig" icon={Wifi} />
                <StatTile testId="disp-offline" value={screens.length - online} label="Offline" hint={screens.length - online ? 'Benachrichtigung gesendet' : 'alle erreichbar'} icon={WifiOff} />
              </div>
              <div className="cmx-card overflow-x-auto">
                <table className="w-full text-sm">
                  <caption className="sr-only">Bildschirme</caption>
                  <thead>
                    <tr className="text-left text-xs text-[var(--muted)] border-b border-[var(--border)]">
                      {['Name', 'Standort', 'Gruppe', 'Status', 'Zuletzt gesehen', 'Playlist', 'Bildschirm'].map((h) => (
                        <th key={h} className="p-3 font-medium">
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {screens.map((s) => (
                      <tr key={s.id} className="border-b border-[var(--separator)] last:border-0 hover:bg-[var(--default)] cursor-pointer" onClick={() => setOpen(s.id)} data-testid="display-row">
                        <td className="p-3 font-medium">
                          <button type="button" className="hover:text-[var(--accent)] hover:underline" onClick={(e) => (e.stopPropagation(), setOpen(s.id))}>
                            {s.name}
                          </button>
                        </td>
                        <td className="p-3">{s.location}</td>
                        <td className="p-3">{s.group}</td>
                        <td className="p-3">
                          <StatusChip tone={s.online ? 'success' : 'danger'} dot>
                            {s.online ? 'Online' : 'Offline'}
                          </StatusChip>
                        </td>
                        <td className="p-3 text-[var(--muted)] tabular-nums">{s.lastSeenAt ? fmt.dateTime(s.lastSeenAt) : 'nie'}</td>
                        <td className="p-3">{s.playlist}</td>
                        <td className="p-3" data-testid="display-power">
                          {s.screenOn ? 'ein' : 'aus'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!screens.length ? <p className="p-4 text-sm text-[var(--muted)]">Keine Bildschirme vorhanden.</p> : null}
                <p className="p-3 text-xs text-[var(--muted)] border-t border-[var(--border)]">Playlists, Inhalte, Zeitpläne und Layouts pflegst Du in ScreenTinker.</p>
              </div>
            </>
          )}
          <Dialog
            open={!!current}
            onClose={() => setOpen(null)}
            title={current?.name ?? ''}
            size="md"
            testId="display-detail"
            footer={
              <>
                <Button onPress={() => setOpen(null)}>Schliessen</Button>
                {link(`displays/${current?.id ?? ''}`) ? (
                  <a className="inline-flex items-center gap-1 text-sm font-medium text-[var(--accent)]" href={link(`displays/${current?.id ?? ''}`)} target="_blank" rel="noopener noreferrer">
                    In ScreenTinker öffnen <ExternalLink size={14} aria-hidden />
                  </a>
                ) : (
                  <Button isDisabled data-testid="display-open">
                    In ScreenTinker öffnen (nach Anbindung)
                  </Button>
                )}
              </>
            }
          >
            {current ? (
              <div className="space-y-4">
                <StatusChip tone={current.online ? 'success' : 'danger'} dot>
                  {current.online ? 'Online' : 'Offline'}
                </StatusChip>
                <dl className="grid gap-3 sm:grid-cols-2 text-sm">
                  {(
                    [
                      ['Standort', current.location],
                      ['Gruppe', current.group],
                      ['Playlist', current.playlist],
                      ['Bildschirm', current.screenOn ? 'eingeschaltet' : 'ausgeschaltet'],
                      ['Plattform', current.platform],
                      ['IP-Adresse', current.ipAddress],
                      ['Auflösung', current.resolution],
                      ['Speicher belegt', current.storageUsedPercent != null ? `${current.storageUsedPercent} %` : '—'],
                      ['Temperatur', current.temperatureC != null ? `${current.temperatureC} °C` : '—'],
                      ['App-Version', current.appVersion],
                      ['Zuletzt gesehen', current.lastSeenAt ? fmt.dateTime(current.lastSeenAt) : 'nie'],
                    ] as const
                  ).map(([k, v]) => (
                    <div key={k}>
                      <dt className="text-xs text-[var(--muted)]">{k}</dt>
                      <dd className="font-medium" data-testid={`display-${k}`}>
                        {v}
                      </dd>
                    </div>
                  ))}
                </dl>
                <div className="flex flex-wrap gap-2 border-t border-[var(--border)] pt-4">
                  <Button onPress={() => void run(current, 'reload')} isPending={busy === 'reload'} isDisabled={!current.online || !!busy} data-testid="display-cmd-reload">
                    {DISPLAY_COMMAND_TEXT.reload}
                  </Button>
                  <Button onPress={() => void run(current, current.screenOn ? 'screen_off' : 'screen_on')} isPending={busy === 'screen_on' || busy === 'screen_off'} isDisabled={!current.online || !!busy} data-testid="display-cmd-power">
                    {current.screenOn ? DISPLAY_COMMAND_TEXT.screen_off : DISPLAY_COMMAND_TEXT.screen_on}
                  </Button>
                  {!current.online ? <p className="text-xs text-[var(--muted)] self-center">Offline – Befehle können nicht zugestellt werden.</p> : null}
                </div>
              </div>
            ) : null}
          </Dialog>
        </>
      )}
    </div>
  );
}
