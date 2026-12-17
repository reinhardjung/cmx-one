import type { SystemUpdateOverview, SystemUpdateRelease, SystemUpdateRun } from '@cmx/contracts';
import { Button, CircleArrowUp, Dialog, ErrorState, LoadingState, notify, PageHeader, RefreshCw, SectionCard, StatusChip, useFormat } from '@cmx/core';
import { useEffect, useState } from 'react';
import { useApp } from '../../app/context';
import { errorMessage, useLoad } from '../../app/hooks';
import { DashboardSettingsButton } from '../../app/dashboard-config';
import { KpiTiles } from '../shared/ModuleOverview';

declare const __CMX_VERSION__: string;

/**
 * System → Updates (Entscheid 17.12.2026, nur Administration): veröffentlichte Versionen von GitHub, Version wählen
 * (Spalte „Installieren“; Kachel „Neueste“ = Latest) und Update auslösen. Der Server führt `deploy/cmx.sh update`
 * aus: Sicherung, Umstellung, bei Fehlern zurück. Kein automatisches Ausrollen.
 */
const RUN_TEXT: Record<SystemUpdateRun['state'], string> = { requested: 'Wartet auf Server', running: 'Läuft', succeeded: 'Erfolgreich', failed: 'Fehlgeschlagen', unclear: 'Ergebnis unklar' };
const RUN_TONE = { requested: 'accent', running: 'accent', succeeded: 'success', failed: 'danger', unclear: 'warning' } as const;
const active = (r: SystemUpdateRun | null | undefined) => r?.state === 'requested' || r?.state === 'running';

function older(a: string, b: string): boolean {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) < (pb[i] ?? 0);
  return false;
}

export function SystemUpdatesPage() {
  const { api } = useApp();
  const fmt = useFormat();
  const { value, setValue, status, error, reload } = useLoad<SystemUpdateOverview>(() => api.systemUpdates.overview(), [api]);
  const [ask, setAsk] = useState<SystemUpdateRelease | null>(null);
  const [busy, setBusy] = useState(false);
  const [offline, setOffline] = useState(false);

  // Während des Updates alle 3 s nachfragen; startet die App neu, ist sie kurz nicht erreichbar
  const running = active(value?.run);
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => {
      api.systemUpdates.overview().then(
        (v) => (setValue(v), setOffline(false)),
        () => setOffline(true),
      );
    }, 3000);
    return () => clearInterval(t);
  }, [api, running, setValue]);

  const start = async (r: SystemUpdateRelease) => {
    setBusy(true);
    try {
      setValue(await api.systemUpdates.start(r.version));
      setAsk(null);
      notify.success(`Update auf ${r.version} ausgelöst`, 'Der Server sichert zuerst und installiert dann die Version.');
    } catch (e) {
      notify.error('Update nicht möglich', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const v = value;
  const canInstall = (r: SystemUpdateRelease) => !!v?.available && !active(v.run) && r.version !== v.installed;
  const latest = v?.releases[0] ?? null;
  const latestNewer = !!v && !!latest && older(v.installed, latest.version);
  const loaded = String(__CMX_VERSION__);

  return (
    <div data-testid="page-system-updates" className="space-y-4">
      <PageHeader title="Updates" iconSlot={<DashboardSettingsButton rootId="system-updates" />} subtitle="Veröffentlichte Versionen von CMX One installieren – mit Sicherung vorher, bei Fehlern zurück." />
      {status === 'loading' ? <LoadingState rows={3} /> : null}
      {status === 'error' ? <ErrorState title="Updates nicht verfügbar" message={error} onRetry={reload} /> : null}
      {status === 'ready' && v ? (
        <>
          {!v.available && v.unavailableReason ? (
            <div className="cmx-card p-5" data-testid="updates-unavailable">
              <h2 className="text-[15px] font-semibold">Update über CMX One noch nicht möglich</h2>
              <p className="mt-1 text-sm text-[var(--muted)]">{v.unavailableReason}</p>
            </div>
          ) : null}
          <KpiTiles
            scope="system-updates"
            label="Updates"
            testId="updates-summary"
            items={[
              { key: 'installed', label: 'Installiert', value: v.installed, hint: 'läuft auf diesem Server' },
              {
                key: 'latest',
                label: 'Neueste',
                value: v.latest ?? '–',
                hint: !v.latest ? (v.releasesError ?? 'keine Versionen gefunden') : latestNewer ? (canInstall(latest!) ? 'Klicken, um sie zu installieren' : 'neuer als die installierte') : 'installiert – aktuell',
                testId: 'updates-latest',
                onPress: latest && latestNewer && canInstall(latest) ? () => setAsk(latest) : undefined,
              },
              {
                key: 'last',
                label: 'Letztes Update',
                value: v.run ? RUN_TEXT[v.run.state] : 'keines',
                hint: v.run ? `${v.run.from ? `${v.run.from} → ` : ''}${v.run.version}${v.run.finishedAt ? ` · ${fmt.dateTime(v.run.finishedAt)}` : v.run.startedAt ? ` · seit ${fmt.dateTime(v.run.startedAt)}` : ''}` : 'über CMX One',
              },
            ]}
          />

          {v.run ? (
            <SectionCard title={`Update auf ${v.run.version}`} icon={CircleArrowUp}>
              <div className="flex flex-wrap items-center gap-3 text-sm" data-testid="updates-run">
                <StatusChip tone={RUN_TONE[v.run.state]}>{RUN_TEXT[v.run.state]}</StatusChip>
                <span className="text-[var(--muted)]">
                  {v.run.from ? `von ${v.run.from}` : ''}
                  {v.run.startedAt ? ` · gestartet ${fmt.dateTime(v.run.startedAt)}` : ''}
                  {v.run.finishedAt ? ` · beendet ${fmt.dateTime(v.run.finishedAt)}` : ''}
                </span>
                {offline && running ? <span className="text-[var(--muted)]">CMX One startet neu …</span> : null}
                {v.installed !== loaded && !running ? (
                  <Button size="sm" icon={RefreshCw} onPress={() => window.location.reload()} data-testid="updates-reload">
                    Seite neu laden ({v.installed})
                  </Button>
                ) : null}
              </div>
              {v.run.state === 'requested' ? <p className="mt-3 text-sm text-[var(--muted)]">Der Update-Dienst des Servers übernimmt den Auftrag in wenigen Sekunden. Die Sicherung vorher dauert einige Minuten.</p> : null}
              {v.run.log ? (
                <pre className="mt-3 max-h-80 overflow-auto rounded-md bg-[var(--surface-2,var(--hover))] p-3 text-xs leading-relaxed whitespace-pre-wrap" data-testid="updates-log">
                  {v.run.log}
                </pre>
              ) : null}
            </SectionCard>
          ) : null}

          {v.releasesError && v.releases.length ? <p className="text-sm text-[var(--muted)]">{v.releasesError}</p> : null}
          <div className="cmx-card overflow-hidden">
            <table className="cmx-table" aria-label="Versionen" data-testid="updates-releases">
              <thead>
                <tr>
                  <th>Version</th>
                  <th>Veröffentlicht</th>
                  <th>Änderungen</th>
                  <th>Installieren</th>
                </tr>
              </thead>
              <tbody>
                {v.releases.length ? (
                  v.releases.map((r) => (
                    <tr key={r.version} data-testid="updates-release">
                      <td className="cmx-primary-cell whitespace-nowrap">
                        <a href={r.url} target="_blank" rel="noopener noreferrer" className="hover:underline">
                          {r.version}
                        </a>
                      </td>
                      <td className="whitespace-nowrap">{r.publishedAt ? fmt.date(r.publishedAt.slice(0, 10)) : '–'}</td>
                      <td className="text-[var(--muted)]">
                        <span className="line-clamp-2" title={r.notes}>
                          {r.notes || '–'}
                        </span>
                      </td>
                      <td className="whitespace-nowrap">
                        {r.version === v.installed ? (
                          <StatusChip tone="success">Installiert</StatusChip>
                        ) : (
                          <Button size="sm" variant="ghost" icon={CircleArrowUp} isDisabled={!canInstall(r)} onPress={() => setAsk(r)} data-testid="updates-install">
                            {older(r.version, v.installed) ? 'Zurück auf diese' : 'Installieren'}
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={4} className="text-[var(--muted)]">
                      {v.releasesError ?? 'Keine veröffentlichten Versionen gefunden.'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <Dialog
            open={!!ask}
            onClose={() => !busy && setAsk(null)}
            title={ask ? `CMX One ${ask.version} installieren?` : ''}
            description={ask ? `Installiert ist ${v.installed}.` : undefined}
            testId="updates-confirm"
            footer={
              <>
                <Button onPress={() => setAsk(null)} isDisabled={busy}>
                  Abbrechen
                </Button>
                <Button variant="primary" icon={CircleArrowUp} onPress={() => ask && void start(ask)} isPending={busy} data-testid="updates-confirm-start">
                  Installieren
                </Button>
              </>
            }
          >
            <div className="space-y-3 text-sm">
              <p>Der Server sichert zuerst Datenbank und Dateien (einige Minuten), installiert dann Version {ask?.version} und startet CMX One neu. Startet sie nicht sauber, kehrt er zu {v.installed} zurück.</p>
              {ask && older(ask.version, v.installed) ? (
                <p>
                  <b>Ältere Version:</b> Nur das Programm geht zurück, alle Daten bleiben. Daten auf eine ältere Sicherung zurücksetzen geht nur auf der Kommandozeile.
                </p>
              ) : null}
              <p className="text-[var(--muted)]">CMX One ist während des Neustarts kurz nicht erreichbar.</p>
            </div>
          </Dialog>
        </>
      ) : null}
    </div>
  );
}
