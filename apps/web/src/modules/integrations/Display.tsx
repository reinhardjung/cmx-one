/**
 * G08 Display (ScreenTinker): in CMX nur das Wichtigste – Playlists, Inhalte, Zeitpläne und Layouts in ScreenTinker.
 * Liste mit Kennzahlen, Detail mit Gerätedaten und „In ScreenTinker öffnen“; Befehle für die Administration:
 * Neu laden, Bildschirm ein/aus (kein Neustart/Herunterfahren). Offline-Geräte lösen eine Benachrichtigung aus.
 * Phase 6: ScreenTinker angebunden (CMX_SCREENTINKER_*); den Ein/Aus-Zustand meldet ScreenTinker nicht → „nicht gemeldet“.
 */
import { DISPLAY_COMMAND_TEXT, frigateLink, screenTinkerDevicePath, type DisplayCommand, type DisplayScreen } from '@cmx/contracts';
import { Button, Dialog, ErrorState, ExternalLink, ForbiddenState, LoadingState, notify, PageHeader, SimulatedBadge, StatusChip, useFormat } from '@cmx/core';
import { useState } from 'react';
import { useApp, useCan } from '../../app/context';
import { errorMessage, useLoad } from '../../app/hooks';
import { PAGE_TEXT } from '../../app/nav';
import { DashboardSettingsButton } from '../../app/dashboard-config';
import { KpiTiles } from '../shared/ModuleOverview';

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
      const r = await api.displays.command(s.id, c);
      notify.success(
        `${DISPLAY_COMMAND_TEXT[c]}: ${s.name}`,
        r.delivery === 'simulated' ? 'Simuliert – keine Verbindung zu ScreenTinker.' : r.delivery === 'queued' ? 'Wird zugestellt, sobald sich der Bildschirm wieder meldet.' : 'An den Bildschirm zugestellt.',
      );
      list.reload();
    } catch (e) {
      notify.error('Befehl nicht ausgeführt', errorMessage(e));
    } finally {
      setBusy(null);
    }
  };
  const link = (path: string) => frigateLink(cfg.value?.screenTinkerUrl ?? '', path);
  const power = (v: boolean | null, long = false) => (v === null ? (long ? 'nicht gemeldet' : '—') : v ? (long ? 'eingeschaltet' : 'ein') : long ? 'ausgeschaltet' : 'aus');
  const dash = (v: string) => v || '—';
  return (
    <div data-testid="page-displays">
      <PageHeader title={t.title} subtitle={t.subtitle} iconSlot={admin ? <DashboardSettingsButton rootId="display" /> : undefined} />
      {!admin ? (
        <ForbiddenState what="die Bildschirme (nur Administration)" />
      ) : (
        <>
          {cfg.value?.simulated ? (
            <p className="-mt-3 mb-4">
              <SimulatedBadge>Testdaten · ScreenTinker nicht angebunden</SimulatedBadge>
            </p>
          ) : cfg.value?.configured ? (
            <p className="-mt-3 mb-4 text-xs text-[var(--muted)]" data-testid="display-source">
              Quelle: ScreenTinker{cfg.value.screenTinkerUrl ? '' : ' · keine Adresse für Verweise eingerichtet (CMX_SCREENTINKER_PUBLIC_URL)'}
            </p>
          ) : cfg.value && !cfg.value.configured ? (
            <p role="status" className="mb-4 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 text-sm text-[var(--muted)]" data-testid="display-not-connected">
              ScreenTinker ist nicht angebunden. Die Bildschirme erscheinen hier, sobald die Installation ScreenTinker einträgt (CMX_SCREENTINKER_URL).
            </p>
          ) : null}
          {list.status === 'loading' ? (
            <LoadingState rows={4} />
          ) : list.status === 'error' ? (
            <ErrorState message={list.error} onRetry={list.reload} />
          ) : (
            <>
              <KpiTiles
                scope="display"
                label="Display"
                items={[
                  { key: 'total', label: 'Bildschirme', value: screens.length, hint: 'gesamt', testId: 'disp-total' },
                  { key: 'online', label: 'Online', value: online, hint: 'melden sich regelmässig', testId: 'disp-online' },
                  { key: 'offline', label: 'Offline', value: screens.length - online, hint: screens.length - online ? 'Benachrichtigung gesendet' : 'alle erreichbar', testId: 'disp-offline' },
                ]}
              />
              <div className="cmx-card cmx-table-scroll">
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
                        <td className="p-3">{dash(s.location)}</td>
                        <td className="p-3">{dash(s.group)}</td>
                        <td className="p-3">
                          <StatusChip tone={s.online ? 'success' : 'danger'} dot>
                            {s.online ? 'Online' : 'Offline'}
                          </StatusChip>
                        </td>
                        <td className="p-3 text-[var(--muted)] tabular-nums">{s.lastSeenAt ? fmt.dateTime(s.lastSeenAt) : 'nie'}</td>
                        <td className="p-3">{dash(s.playlist)}</td>
                        <td className="p-3" data-testid="display-power">
                          {power(s.screenOn)}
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
                {current && link(screenTinkerDevicePath(current.id)) ? (
                  <a className="inline-flex items-center gap-1 text-sm font-medium text-[var(--accent)]" href={link(screenTinkerDevicePath(current.id))} target="_blank" rel="noopener noreferrer">
                    In ScreenTinker öffnen <ExternalLink size={14} aria-hidden />
                  </a>
                ) : (
                  <Button isDisabled data-testid="display-open">
                    In ScreenTinker öffnen (keine Adresse)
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
                      ['Standort', dash(current.location)],
                      ['Gruppe', dash(current.group)],
                      ['Playlist', dash(current.playlist)],
                      ['Bildschirm', power(current.screenOn, true)],
                      ['Plattform', dash(current.platform)],
                      ['IP-Adresse', dash(current.ipAddress)],
                      ['Auflösung', dash(current.resolution)],
                      ['Speicher belegt', current.storageUsedPercent != null ? `${current.storageUsedPercent} %` : '—'],
                      ['Temperatur', current.temperatureC != null ? `${current.temperatureC} °C` : '—'],
                      ['App-Version', dash(current.appVersion)],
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
                  {current.screenOn === null ? (
                    // Zustand nicht gemeldet: beide Befehle anbieten statt zu raten
                    (['screen_on', 'screen_off'] as const).map((c) => (
                      <Button key={c} onPress={() => void run(current, c)} isPending={busy === c} isDisabled={!current.online || !!busy} data-testid={`display-cmd-${c === 'screen_on' ? 'on' : 'off'}`}>
                        {DISPLAY_COMMAND_TEXT[c]}
                      </Button>
                    ))
                  ) : (
                    <Button onPress={() => void run(current, current.screenOn ? 'screen_off' : 'screen_on')} isPending={busy === 'screen_on' || busy === 'screen_off'} isDisabled={!current.online || !!busy} data-testid="display-cmd-power">
                      {current.screenOn ? DISPLAY_COMMAND_TEXT.screen_off : DISPLAY_COMMAND_TEXT.screen_on}
                    </Button>
                  )}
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
