import type { SystemServiceUpdate, SystemUpdateOverview, SystemUpdateRun } from '@cmx/contracts';
import type { Tone } from '@cmx/core';
import { Button, CircleArrowUp, Dialog, ErrorState, LoadingState, notify, PageHeader, RefreshCw, RotateCcw, SectionCard, StatusChip, useFormat } from '@cmx/core';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useApp } from '../../app/context';
import { errorMessage, useLoad } from '../../app/hooks';
import { DashboardSettingsButton } from '../../app/dashboard-config';
import { href, navigate } from '../../app/router';
import { KpiTiles } from '../shared/ModuleOverview';

declare const __CMX_VERSION__: string;

/**
 * System → Updates (Entscheid 17.12.2026, nur Administration): CMX One und alle Zusatzdienste.
 * Übersicht: Kacheln (CMX One), Liste aller Dienste (Klick öffnet die Seite des Dienstes mit seinen Versionen,
 * Spalte „Installieren“), darunter der laufende bzw. letzte Lauf. Kachel „Neueste“ = CMX One auf die neueste Version.
 * Der Server sichert vorher, prüft danach, geht bei Absturz sofort zurück und überwacht eine Stunde (Fallback).
 * Kein automatisches Ausrollen – jedes Update löst die Administration selbst aus.
 */
const RUN_TEXT: Record<SystemUpdateRun['state'], string> = { requested: 'Wartet auf Server', running: 'Läuft', succeeded: 'Erfolgreich', watching: 'Wird überwacht', failed: 'Fehlgeschlagen', unclear: 'Ergebnis unklar' };
const RUN_TONE = { requested: 'accent', running: 'accent', succeeded: 'success', watching: 'warning', failed: 'danger', unclear: 'warning' } as const;
const HEALTH = { healthy: ['Läuft', 'success'], starting: ['Startet', 'warning'], crashed: ['Abgestürzt', 'danger'], stopped: ['Gestoppt', 'danger'] } as const;
const HIST_TEXT = { ok: 'erfolgreich', running: 'läuft', watching: 'wird überwacht', rolled_back: 'automatisch zurück', restored: 'zurückgesetzt' } as const;
const active = (r: SystemUpdateRun | null | undefined) => r?.state === 'requested' || r?.state === 'running';

const num = (v: string) => v.replace(/^v/, '').split('.').map(Number);
/** Abbilder ohne Versions-Tags (z. B. MiroTalk) sind per Digest „@sha256:…“ festgelegt */
const isDigest = (v: string | null | undefined) => !!v && v.startsWith('@sha256:');
/** Anzeige einer Version: Digest kurz als „Stand 59e7c46e“ */
const show = (v: string | null | undefined) => (!v ? '–' : isDigest(v) ? `Stand ${v.slice(8, 16)}` : v);
function older(a: string, b: string): boolean {
  if (isDigest(a) || isDigest(b)) return false;
  const pa = num(a);
  const pb = num(b);
  for (let i = 0; i < 3; i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) < (pb[i] ?? 0);
  return false;
}
const newest = (s: SystemServiceUpdate) => s.versions[0]?.version ?? null;
const hasNewer = (s: SystemServiceUpdate) => {
  const top = newest(s);
  if (!s.installed || !top) return false;
  return isDigest(top) || isDigest(s.installed) ? top !== s.installed : older(s.installed, top);
};
/** Neueste Version ist eine neue Hauptversion (Regel 73): rot, mit Erklärung im Tooltip */
const majorNewer = (s: SystemServiceUpdate) => !!s.versions[0]?.major && hasNewer(s);
/** Zustand eines Dienstes wie in der Spalte „Zustand“ (Text und Tag-Farbe) */
const zustand = (s: SystemServiceUpdate): readonly [string, Tone] =>
  s.watchUntil ? ['Überwacht', 'warning'] : s.health !== 'healthy' ? HEALTH[s.health] : hasNewer(s) ? ['Update verfügbar', 'accent'] : ['Aktuell', 'success'];
/** Kachelfarbe = schlechtester Zustand (rot vor gelb vor blau vor grün), Regel 92 */
const RANK: Record<Tone, number> = { danger: 4, warning: 3, accent: 2, success: 1, neutral: 0 };
const worst = (tones: Tone[]): Tone => tones.reduce<Tone>((a, t) => (RANK[t] > RANK[a] ? t : a), 'success');
const MAJOR_HINT = 'Neue Hauptversion – kann Einstellungen und Daten umbauen. Vorher einzeln testen; kommt nicht automatisch mit einem CMX-Release.';

/** Nach einem Update-Lauf: Fusszeile (Dienst-Symbole) sofort neu laden statt erst nach einer Minute (Regel 93) */
export const UPDATES_CHANGED = 'cmx:updates-changed';
const LOADED = String(__CMX_VERSION__);
const RELOADED_KEY = 'cmx:updates-reloaded';

/**
 * Übersicht laden und von selbst aktuell halten (Regel 93): während eines Laufs alle 3 s (Kacheln, Liste, Log;
 * die App startet beim CMX-Update kurz neu), sonst alle 30 s, solange die Seite sichtbar ist – so erscheint auch
 * ein anderswo gestarteter Lauf oder das Ende der Überwachung ohne Neuladen. Endet ein CMX-Update mit einer anderen
 * Version als der geladenen Oberfläche, lädt die Seite einmal neu (neues Frontend, Versionsangabe in der Fusszeile).
 */
function useUpdates() {
  const { api } = useApp();
  const load = useLoad<SystemUpdateOverview>(() => api.systemUpdates.overview(), [api]);
  const [offline, setOffline] = useState(false);
  const running = active(load.value?.run);
  const { setValue, value } = load;
  useEffect(() => {
    const t = setInterval(
      () => {
        if (!running && document.hidden) return;
        api.systemUpdates.overview().then(
          (v) => (setValue(v), setOffline(false)),
          () => setOffline(true),
        );
      },
      running ? 3000 : 30_000,
    );
    return () => clearInterval(t);
  }, [api, running, setValue]);
  const seenRunning = useRef(false);
  useEffect(() => {
    if (running) {
      seenRunning.current = true;
      return;
    }
    if (!seenRunning.current || !value) return;
    seenRunning.current = false;
    window.dispatchEvent(new Event(UPDATES_CHANGED));
    // nur einmal je Version neu laden – liefert der Server danach noch die alte Oberfläche, bleibt der Knopf
    if (value.run?.target === 'cmx' && value.installed !== LOADED && sessionStorage.getItem(RELOADED_KEY) !== value.installed) {
      sessionStorage.setItem(RELOADED_KEY, value.installed);
      notify.success(`CMX One ${value.installed} ist installiert`, 'Die neue Oberfläche wird geladen …');
      const t = setTimeout(() => window.location.reload(), 2000);
      return () => clearTimeout(t);
    }
  }, [running, value]);
  return { ...load, offline, running };
}

type Ask = { target: 'cmx'; version: string } | { target: SystemServiceUpdate; version: string; restore?: false } | { target: SystemServiceUpdate; restore: true };
const isRestore = (a: Ask | null): a is { target: SystemServiceUpdate; restore: true } => !!a && 'restore' in a && a.restore === true;

export function SystemUpdatesPage({ id }: { id?: string }) {
  const { api } = useApp();
  const { value: v, setValue, status, error, reload, offline, running } = useUpdates();
  const [ask, setAsk] = useState<Ask | null>(null);
  const [busy, setBusy] = useState(false);

  const start = async (a: Ask) => {
    setBusy(true);
    try {
      if (a.target === 'cmx') setValue(await api.systemUpdates.start((a as { version: string }).version));
      else if (isRestore(a)) setValue(await api.systemUpdates.startService(a.target.key, null, true));
      else setValue(await api.systemUpdates.startService(a.target.key, (a as { version: string }).version));
      setAsk(null);
      notify.success('Update ausgelöst', 'Der Server sichert zuerst und führt den Auftrag dann aus.');
    } catch (e) {
      notify.error('Update nicht möglich', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const free = !!v?.available && !active(v.run);
  const svc = id && id !== 'cmx' ? v?.services.find((s) => s.key === id) : undefined;
  const back = () => navigate(href('system-updates', 'system'));

  return (
    <div data-testid="page-system-updates" className="space-y-4">
      {!id ? (
        <PageHeader title="Updates" iconSlot={<DashboardSettingsButton rootId="system-updates" />} subtitle="CMX One und Zusatzdienste aktualisieren – mit Sicherung vorher, Prüfung danach und Rückweg bei Fehlern." />
      ) : (
        <PageHeader title={id === 'cmx' ? 'CMX One' : (svc?.label ?? id)} onTitle={back} iconSlot={<DashboardSettingsButton rootId={`system-updates-${id}`} />} subtitle={id === 'cmx' ? 'Veröffentlichte Versionen von CMX One (GitHub).' : svc ? `Abbild ${svc.repo}` : undefined} />
      )}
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
          {!id ? <Overview v={v} free={free} onAsk={setAsk} /> : id === 'cmx' ? <CmxTiles v={v} free={free} onAsk={setAsk} /> : svc ? <ServiceTiles s={svc} free={free} onAsk={setAsk} /> : null}
          {!id ? <ServiceList v={v} /> : null}
          {v.run && (!id || v.run.target === id) ? <RunCard run={v.run} installed={v.installed} offline={offline} running={running} /> : null}
          {!id ? null : id === 'cmx' ? (
            <CmxVersions v={v} free={free} onAsk={setAsk} />
          ) : svc ? (
            <ServiceVersions s={svc} free={free} onAsk={setAsk} />
          ) : (
            <ErrorState title="Dienst nicht gefunden" message="Dieser Dienst ist auf diesem Server nicht eingerichtet." onRetry={back} />
          )}
          <ConfirmDialog ask={ask} v={v} busy={busy} onClose={() => !busy && setAsk(null)} onStart={(a) => void start(a)} />
        </>
      ) : null}
    </div>
  );
}

function cmxLatestTile(v: SystemUpdateOverview, free: boolean, onAsk: (a: Ask) => void) {
  const latestNewer = !!v.latest && older(v.installed, v.latest);
  return {
    key: 'latest',
    label: 'Neueste',
    value: v.latest ?? '–',
    hint: !v.latest ? (v.releasesError ?? 'keine Versionen gefunden') : latestNewer ? (free ? 'Klicken, um sie zu installieren' : 'neuer als die installierte') : v.latest === v.installed ? 'installiert – aktuell' : `installiert ist ${v.installed}`,
    testId: 'updates-latest',
    onPress: v.latest && latestNewer && free ? () => onAsk({ target: 'cmx', version: v.latest! }) : undefined,
    tone: (!v.latest ? 'neutral' : latestNewer ? 'accent' : v.latest === v.installed ? 'success' : 'neutral') as Tone,
  };
}

/** Zahl der verfügbaren Updates, schlechtester Zustand und nicht laufende Dienste (auch für das Dashboard, Regel 185) */
export function updateFigures(v: SystemUpdateOverview) {
  const cmxNewer = !!v.latest && older(v.installed, v.latest);
  return {
    newer: v.services.filter(hasNewer).length + (cmxNewer ? 1 : 0),
    tone: worst([cmxNewer ? 'accent' : 'success', ...v.services.map((s) => zustand(s)[1])]),
    broken: v.services.filter((s) => HEALTH[s.health][1] === 'danger').length,
  };
}

function Overview({ v, free, onAsk }: { v: SystemUpdateOverview; free: boolean; onAsk: (a: Ask) => void }) {
  const fmt = useFormat();
  const { newer, tone, broken } = updateFigures(v);
  return (
    <KpiTiles
      scope="system-updates"
      label="Updates"
      testId="updates-summary"
      items={[
        { key: 'installed', label: 'CMX One', value: v.installed, hint: 'installiert auf diesem Server', onPress: () => navigate(href('system-updates/cmx', 'system')) },
        cmxLatestTile(v, free, onAsk),
        { key: 'available', label: 'Updates verfügbar', value: newer, hint: `bei ${v.services.length + 1} Diensten${broken ? ` · ${broken} ${broken === 1 ? 'läuft' : 'laufen'} nicht` : ''}`, tone, onPress: () => document.querySelector('[data-testid=updates-services]')?.scrollIntoView({ block: 'start' }) },
        {
          key: 'last',
          label: 'Letztes Update',
          value: v.run ? RUN_TEXT[v.run.state] : 'keines',
          hint: v.run ? `${v.run.targetLabel}${v.run.version ? ` ${show(v.run.version)}` : ''}${v.run.finishedAt ? ` · ${fmt.dateTime(v.run.finishedAt)}` : ''}` : 'über CMX One',
          tone: v.run ? RUN_TONE[v.run.state] : 'neutral',
          onPress: v.run ? () => navigate(href(v.run!.target === 'pakete' ? 'system-packages' : v.run!.target === 'vpn' ? 'system-vpn' : `system-updates/${v.run!.target}`, 'system')) : undefined,
        },
      ]}
    />
  );
}

/** Liste aller Dienste: CMX One zuerst, danach alphabetisch nach Name; Klick auf die Zeile öffnet die Versionen des Dienstes */
function ServiceList({ v }: { v: SystemUpdateOverview }) {
  const open = (key: string) => navigate(href(`system-updates/${key}`, 'system'));
  const latestNewer = !!v.latest && older(v.installed, v.latest);
  const services = [...v.services].sort((a, b) => a.label.localeCompare(b.label, 'de-CH'));
  return (
    <div className="cmx-card overflow-x-auto">
      <table className="cmx-table" aria-label="Dienste" data-testid="updates-services">
        <thead>
          <tr>
            <th>Dienst</th>
            <th>Installiert</th>
            <th>Getestet</th>
            <th>Neueste</th>
            <th>Zustand</th>
          </tr>
        </thead>
        <tbody>
          <tr data-entry="" className="cursor-pointer" onClick={() => open('cmx')} data-testid="updates-service" data-key="cmx">
            <td className="cmx-primary-cell">CMX One</td>
            <td>{v.installed}</td>
            <td>–</td>
            <td>{v.latest ?? '–'}</td>
            <td>{latestNewer ? <StatusChip tone="accent">Update verfügbar</StatusChip> : <StatusChip tone="success">Aktuell</StatusChip>}</td>
          </tr>
          {services.map((s) => (
            <tr key={s.key} data-entry="" className="cursor-pointer" onClick={() => open(s.key)} data-testid="updates-service" data-key={s.key}>
              <td className="cmx-primary-cell">{s.label}</td>
              <td>
                {show(s.installed)}
                {s.override ? <span className="ml-2 text-xs text-[var(--muted)]">gewählt</span> : null}
              </td>
              <td>{show(s.tested)}</td>
              <td title={s.versionsError ?? (majorNewer(s) ? MAJOR_HINT : undefined)} className={majorNewer(s) ? 'font-medium text-[var(--danger)]' : undefined} data-testid="updates-newest">
                {show(newest(s))}
              </td>
              <td>
                <StatusChip tone={zustand(s)[1]}>{zustand(s)[0]}</StatusChip>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function CmxTiles({ v, free, onAsk }: { v: SystemUpdateOverview; free: boolean; onAsk: (a: Ask) => void }) {
  return <KpiTiles scope="system-updates-cmx" label="CMX One" items={[{ key: 'installed', label: 'Installiert', value: v.installed, hint: 'läuft auf diesem Server' }, cmxLatestTile(v, free, onAsk)]} />;
}

function CmxVersions({ v, free, onAsk }: { v: SystemUpdateOverview; free: boolean; onAsk: (a: Ask) => void }) {
  const fmt = useFormat();
  return (
    <>
      {v.releasesError && v.releases.length ? <p className="text-sm text-[var(--muted)]">{v.releasesError}</p> : null}
      <div className="cmx-card overflow-x-auto">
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
                      <Button size="sm" variant="ghost" icon={CircleArrowUp} isDisabled={!free} onPress={() => onAsk({ target: 'cmx', version: r.version })} data-testid="updates-install">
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
    </>
  );
}

function ServiceTiles({ s, free, onAsk }: { s: SystemServiceUpdate; free: boolean; onAsk: (a: Ask) => void }) {
  const fmt = useFormat();
  const last = s.history[0];
  const top = newest(s);
  return (
    <KpiTiles
      scope="system-updates-service"
      label={s.label}
      items={[
        { key: 'installed', label: 'Installiert', value: show(s.installed), hint: `${HEALTH[s.health][0]}${s.override ? ' · von Hand gewählt' : ''}`, tone: HEALTH[s.health][1] },
        {
          key: 'tested',
          label: 'Getestet',
          value: show(s.tested),
          hint: s.override && free ? 'Klicken, um zur getesteten Version zu wechseln' : 'mit dieser CMX-Version',
          testId: 'updates-tested',
          onPress: s.override && free ? () => onAsk({ target: s, version: 'tested' }) : undefined,
        },
        { key: 'latest', label: 'Neueste', value: show(top), hint: s.versionsError ?? (majorNewer(s) ? MAJOR_HINT : top && hasNewer(s) ? 'beim Hersteller verfügbar' : 'installiert – aktuell'), tone: !top ? 'neutral' : majorNewer(s) ? 'danger' : hasNewer(s) ? 'accent' : 'success' },
        {
          key: 'last',
          label: 'Letztes Update',
          value: last ? show(last.to) : 'keines',
          hint: s.watchUntil
            ? `von ${last?.from ? show(last.from) : '?'} · wird überwacht bis ${fmt.dateTime(s.watchUntil)}`
            : last
              ? `von ${last.from || '?'} · ${HIST_TEXT[last.state]} · ${fmt.dateTime(last.at)}${s.canRestore && free ? ' · Klicken: Programm und Daten zurück' : ''}`
              : 'über CMX One',
          tone: s.watchUntil ? 'warning' : last ? TRIED[last.state][1] : 'neutral',
          testId: 'updates-restore',
          onPress: s.canRestore && free ? () => onAsk({ target: s, restore: true }) : undefined,
        },
      ]}
    />
  );
}

/** Ergebnis des letzten Update-Versuchs auf diese Version (Verlauf des Dienstes), z. B. „Nicht gesund – automatisch zurück“ */
const TRIED = {
  ok: ['Update erfolgreich', 'success'],
  running: ['Update läuft', 'accent'],
  watching: ['Wird überwacht', 'warning'],
  rolled_back: ['Nicht gesund – automatisch zurück', 'danger'],
  restored: ['Von Hand zurückgesetzt', 'neutral'],
} as const;
function TriedChip({ s, version }: { s: SystemServiceUpdate; version: string }) {
  const fmt = useFormat();
  const h = s.history.find((x) => x.to === version);
  if (!h) return null;
  return (
    <span title={`${fmt.dateTime(h.at)} · von ${h.from ? show(h.from) : '?'}`} data-testid="updates-tried">
      <StatusChip tone={TRIED[h.state][1]}>{TRIED[h.state][0]}</StatusChip>
    </span>
  );
}

function ServiceVersions({ s, free, onAsk }: { s: SystemServiceUpdate; free: boolean; onAsk: (a: Ask) => void }) {
  const fmt = useFormat();
  const prev = s.history[0]?.to === s.installed ? s.history[0]?.from : undefined;
  return (
    <>
      {s.versionsError && s.versions.length ? <p className="text-sm text-[var(--muted)]">{s.versionsError}</p> : null}
      <div className="cmx-card overflow-x-auto">
        <table className="cmx-table" aria-label="Versionen" data-testid="updates-versions">
          <thead>
            <tr>
              <th>Version</th>
              <th>Hinweis</th>
              <th>Installieren</th>
            </tr>
          </thead>
          <tbody>
            {s.versions.length ? (
              s.versions.map((x) => (
                <tr key={x.version} data-testid="updates-version">
                  <td className="cmx-primary-cell whitespace-nowrap">
                    {x.label ? `${x.label} · ${show(x.version)}` : show(x.version)}
                    {x.date ? <span className="ml-2 text-xs text-[var(--muted)]">{fmt.date(x.date.slice(0, 10))}</span> : null}
                  </td>
                  <td className="space-x-2 whitespace-nowrap">
                    {x.tested ? <StatusChip tone="success">Mit CMX One getestet</StatusChip> : null}
                    {x.major ? <StatusChip tone="warning">Neue Hauptversion</StatusChip> : null}
                    {prev && x.version === prev ? <StatusChip>Vorherige</StatusChip> : null}
                    <TriedChip s={s} version={x.version} />
                  </td>
                  <td className="whitespace-nowrap">
                    {x.version === s.installed ? (
                      <StatusChip tone="success">Installiert</StatusChip>
                    ) : (
                      <Button size="sm" variant="ghost" icon={CircleArrowUp} isDisabled={!free} onPress={() => onAsk({ target: s, version: x.version })} data-testid="updates-install">
                        {s.installed && older(x.version, s.installed) ? 'Zurück auf diese' : 'Installieren'}
                      </Button>
                    )}
                  </td>
                </tr>
              ))
            ) : (
              <tr>
                <td colSpan={3} className="text-[var(--muted)]">
                  {s.versionsError ?? 'Keine Versionen gefunden.'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </>
  );
}

export function RunCard({ run, installed, offline, running }: { run: SystemUpdateRun; installed: string; offline: boolean; running: boolean }) {
  const fmt = useFormat();
  const loaded = LOADED;
  const logRef = useRef<HTMLPreElement>(null);
  // während des Laufs mitlaufen: neue Zeilen unten sichtbar halten
  useEffect(() => {
    const el = logRef.current;
    if (el && running) el.scrollTop = el.scrollHeight;
  }, [run.log, running]);
  const title = run.action === 'restore' ? `${run.targetLabel}: zurück auf den Stand vor dem Update` : `${run.targetLabel}${run.version ? ` ${run.version === 'tested' ? 'getestete Version' : show(run.version)}` : ''}`;
  return (
    <SectionCard title={title} icon={run.action === 'restore' ? RotateCcw : CircleArrowUp}>
      <div className="flex flex-wrap items-center gap-3 text-sm" data-testid="updates-run">
        <StatusChip tone={RUN_TONE[run.state]}>{RUN_TEXT[run.state]}</StatusChip>
        <span className="text-[var(--muted)]">
          {run.from ? `von ${show(run.from)}` : ''}
          {run.startedAt ? ` · gestartet ${fmt.dateTime(run.startedAt)}` : ''}
          {run.finishedAt ? ` · beendet ${fmt.dateTime(run.finishedAt)}` : ''}
        </span>
        {offline && running ? <span className="text-[var(--muted)]">CMX One startet neu …</span> : null}
        {run.target === 'cmx' && installed !== loaded && !running ? (
          <Button size="sm" icon={RefreshCw} onPress={() => window.location.reload()} data-testid="updates-reload">
            Seite neu laden ({installed})
          </Button>
        ) : null}
      </div>
      {run.state === 'requested' ? <p className="mt-3 text-sm text-[var(--muted)]">Der Update-Dienst des Servers übernimmt den Auftrag in wenigen Sekunden.{run.target === 'vpn' ? '' : ' Die Sicherung vorher dauert einige Minuten.'}</p> : null}
      {run.log ? (
        <pre ref={logRef} className="mt-3 max-h-80 overflow-auto rounded-md bg-[var(--surface-2,var(--hover))] p-3 text-xs leading-relaxed whitespace-pre-wrap" data-testid="updates-log">
          {run.log}
        </pre>
      ) : null}
    </SectionCard>
  );
}

function ConfirmDialog({ ask, v, busy, onClose, onStart }: { ask: Ask | null; v: SystemUpdateOverview; busy: boolean; onClose: () => void; onStart: (a: Ask) => void }) {
  const fmt = useFormat();
  let title = '';
  let body: ReactNode = null;
  let action = 'Installieren';
  if (ask?.target === 'cmx') {
    const version = (ask as { version: string }).version;
    title = `CMX One ${version} installieren?`;
    body = (
      <>
        <p>Der Server sichert zuerst Datenbank und Dateien (einige Minuten), installiert dann Version {version} und startet CMX One neu. Startet sie nicht sauber, kehrt er zu {v.installed} zurück.</p>
        {older(version, v.installed) ? (
          <p>
            <b>Ältere Version:</b> Nur das Programm geht zurück, alle Daten bleiben. Daten auf eine ältere Sicherung zurücksetzen geht nur auf der Kommandozeile.
          </p>
        ) : null}
        <p className="text-[var(--muted)]">CMX One ist während des Neustarts kurz nicht erreichbar.</p>
      </>
    );
  } else if (isRestore(ask)) {
    const last = ask.target.history[0];
    title = `${ask.target.label} zurücksetzen?`;
    action = 'Zurücksetzen';
    body = (
      <>
        <p>
          Programm und Daten von {ask.target.label} gehen zurück auf den Stand vor dem Update{last ? ` vom ${fmt.dateTime(last.at)} (Version ${last.from ? show(last.from) : '?'})` : ''}.
        </p>
        <p>
          <b>Alles, was {ask.target.label} seither gespeichert hat, geht verloren.</b>
        </p>
      </>
    );
  } else if (ask) {
    const s = ask.target as SystemServiceUpdate;
    const raw = (ask as { version: string }).version;
    const ver = raw === 'tested' ? s.tested : raw;
    const info = s.versions.find((x) => x.version === ver);
    const was = s.installed ? show(s.installed) : 'die bisherige Version';
    title = `${s.label} ${show(ver)} installieren?`;
    body = (
      <>
        <p>
          Der Server hält {s.label} kurz an und sichert seine Daten, startet dann Version {show(ver)} und prüft sie. Stürzt sie ab, kommt sofort {was} mit den gesicherten Daten zurück.
        </p>
        <p>Läuft sie nach 10 Minuten noch nicht gesund, wird sie eine Stunde überwacht. Wird sie in dieser Zeit nicht gesund, kommt {was} automatisch zurück.</p>
        {info?.major ? (
          <p>
            <b>Neue Hauptversion:</b> Vorher die Hinweise des Herstellers lesen – manche Hauptversionen brauchen zusätzliche Schritte.
          </p>
        ) : null}
        {!info?.tested && raw !== 'tested' ? <p className="text-[var(--muted)]">Diese Version ist nicht mit CMX One getestet{s.tested ? ` (getestet: ${show(s.tested)})` : ''}.</p> : null}
      </>
    );
  }
  const restore = isRestore(ask);
  return (
    <Dialog
      open={!!ask}
      onClose={onClose}
      title={title}
      testId="updates-confirm"
      footer={
        <>
          <Button onPress={onClose} isDisabled={busy}>
            Abbrechen
          </Button>
          <Button variant={restore ? 'danger' : 'primary'} icon={restore ? RotateCcw : CircleArrowUp} onPress={() => ask && onStart(ask)} isPending={busy} data-testid="updates-confirm-start">
            {action}
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-sm">{body}</div>
    </Dialog>
  );
}
