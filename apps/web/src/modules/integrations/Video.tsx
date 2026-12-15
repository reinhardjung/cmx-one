/**
 * G04 Video (Frigate): in CMX nur das Wichtigste – Einrichtung (Zonen, Erkennung, Aufbewahrung) in Frigate.
 * Live: Standbilder aller Kameras, alle 5 Sekunden erneuert; Kameras: Status und Erkennung; Aufnahmen: letzte
 * Ereignisse mit Vorschaubild. Kein Live-Video oder Clip-Streaming durch CMX. Nur Administration, Zugriffe protokolliert.
 */
import { frigateCameraPath, frigateEventPath, frigateLink, VIDEO_EVENT_LABELS, type VideoCamera, type VideoConfig, type VideoEvent } from '@cmx/contracts';
import { Button, ErrorState, ExternalLink, ForbiddenState, LoadingState, PageHeader, SelectField, SimulatedBadge, StatusChip, useFormat } from '@cmx/core';
import { useEffect, useState, type ReactNode } from 'react';
import { useApp, useCan } from '../../app/context';
import { errorMessage, useLoad } from '../../app/hooks';
import { PAGE_TEXT } from '../../app/nav';

const REFRESH_MS = 5000;

function VideoFrame({ pageKey, cfg, children }: { pageKey: string; cfg: VideoConfig | null; children: ReactNode }) {
  const t = PAGE_TEXT[pageKey]!;
  return (
    <div data-testid={`page-${pageKey}`}>
      <PageHeader title={t.title} subtitle={t.subtitle} />
      {cfg?.simulated ? (
        <p className="-mt-3 mb-4">
          <SimulatedBadge>Testdaten · Frigate nicht angebunden</SimulatedBadge>
        </p>
      ) : null}
      {cfg && !cfg.configured && !cfg.simulated ? (
        <p role="status" className="mb-4 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 text-sm text-[var(--muted)]" data-testid="video-not-connected">
          Frigate ist nicht angebunden. Kameras, Standbilder und Aufnahmen erscheinen hier, sobald die Installation Frigate einträgt (CMX_FRIGATE_URL).
        </p>
      ) : null}
      {cfg?.configured ? (
        <p className="-mt-3 mb-4 text-xs text-[var(--muted)]" data-testid="video-source">
          Quelle: Frigate{cfg.frigateUrl ? '' : ' · keine Adresse für Verweise eingerichtet (CMX_FRIGATE_PUBLIC_URL)'}
        </p>
      ) : null}
      {children}
    </div>
  );
}

function useVideo<T>(load: () => Promise<T>, deps: unknown[]) {
  const { api } = useApp();
  const cfg = useLoad(() => api.video.config(), [api]);
  const data = useLoad(load, [api, ...deps]);
  return { cfg: cfg.value, data };
}

/** In Frigate öffnen – ohne Adresse deaktiviert (Hinweis statt toter Verweis) */
function FrigateButton({ base, path, label = 'In Frigate öffnen' }: { base: string; path: string; label?: string }) {
  const url = frigateLink(base, path);
  return url ? (
    <a href={url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs font-medium text-[var(--accent)] hover:underline">
      {label} <ExternalLink size={12} aria-hidden />
    </a>
  ) : (
    <span className="text-xs text-[var(--muted)]" title="Keine Adresse der Frigate-Oberfläche eingerichtet">
      {label} (keine Adresse)
    </span>
  );
}

function Guard({ children }: { children: ReactNode }) {
  const can = useCan();
  return can('settings.manage') ? <>{children}</> : <ForbiddenState what="die Videoüberwachung (nur Administration)" />;
}

/* ------------------------------------------------------------------------------- Live */
function Still({ camera }: { camera: VideoCamera }) {
  const { api } = useApp();
  const [img, setImg] = useState<{ src: string; at: string; n: number } | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    const load = () => {
      if (document.hidden) return;
      api.video.snapshot(camera.id).then(
        (s) => alive && (setImg((p) => ({ src: s.image, at: s.at, n: (p?.n ?? 0) + 1 })), setFailed(false)),
        () => alive && setFailed(true),
      );
    };
    load();
    const t = setInterval(load, REFRESH_MS);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [api, camera.id]);
  return img && !failed ? (
    <img src={img.src} alt={`Standbild ${camera.label}`} className="w-full aspect-video object-cover bg-[var(--default)]" data-testid="video-still" data-at={img.at} data-loads={img.n} />
  ) : (
    <div className="w-full aspect-video grid place-items-center bg-[var(--default)] text-sm text-[var(--muted)]">{failed ? 'Kein Standbild verfügbar' : 'Wird geladen …'}</div>
  );
}

export function VideoLive() {
  const { api } = useApp();
  const { cfg, data } = useVideo(() => api.video.cameras(), []);
  return (
    <VideoFrame pageKey="nvr-live" cfg={cfg}>
      <Guard>
        {data.status === 'loading' ? (
          <LoadingState rows={4} />
        ) : data.status === 'error' ? (
          <ErrorState message={data.error} onRetry={data.reload} />
        ) : (
          <>
            <p className="mb-3 text-xs text-[var(--muted)]">Standbilder werden alle {REFRESH_MS / 1000} Sekunden erneuert. Ein Klick öffnet die Kamera in Frigate.</p>
            <div className="grid gap-4 grid-cols-[repeat(auto-fill,minmax(min(100%,300px),1fr))]">
              {(data.value ?? []).map((c) => (
                <article key={c.id} className="cmx-card overflow-hidden min-w-0" data-testid="video-tile">
                  {cfg?.frigateUrl ? (
                    <a href={frigateLink(cfg.frigateUrl, frigateCameraPath(c.name))} target="_blank" rel="noopener noreferrer" aria-label={`${c.label} in Frigate öffnen`}>
                      <Still camera={c} />
                    </a>
                  ) : (
                    <Still camera={c} />
                  )}
                  <div className="flex items-center gap-2 px-3 py-2">
                    <strong className="text-sm">{c.label}</strong>
                    <StatusChip tone={c.state === 'online' ? 'success' : 'danger'} dot>
                      {c.state === 'online' ? 'Online' : 'Offline'}
                    </StatusChip>
                    <span className="ml-auto">
                      <FrigateButton base={cfg?.frigateUrl ?? ''} path={frigateCameraPath(c.name)} label="Frigate" />
                    </span>
                  </div>
                </article>
              ))}
            </div>
            {!data.value?.length ? <p className="text-sm text-[var(--muted)]">Keine Kameras vorhanden.</p> : null}
          </>
        )}
      </Guard>
    </VideoFrame>
  );
}

/* ------------------------------------------------------------------------------- Kameras */
export function VideoCameras() {
  const { api } = useApp();
  const fmt = useFormat();
  const { cfg, data } = useVideo(() => api.video.cameras(), []);
  return (
    <VideoFrame pageKey="nvr-cameras" cfg={cfg}>
      <Guard>
        {data.status === 'loading' ? (
          <LoadingState rows={4} />
        ) : data.status === 'error' ? (
          <ErrorState message={data.error} onRetry={data.reload} />
        ) : (
          <div className="cmx-card cmx-table-scroll">
            <table className="w-full text-sm">
              <caption className="sr-only">Kameras</caption>
              <thead>
                <tr className="text-left text-xs text-[var(--muted)] border-b border-[var(--border)]">
                  <th className="p-3 font-medium">Name</th>
                  <th className="p-3 font-medium">Status</th>
                  <th className="p-3 font-medium">Erkennung</th>
                  <th className="p-3 font-medium">Letzte Erkennung</th>
                  <th className="p-3 font-medium sr-only">Frigate</th>
                </tr>
              </thead>
              <tbody>
                {(data.value ?? []).map((c) => (
                  <tr key={c.id} className="border-b border-[var(--separator)] last:border-0" data-testid="camera-row">
                    <td className="p-3 font-medium">{c.label}</td>
                    <td className="p-3">
                      <StatusChip tone={c.state === 'online' ? 'success' : 'danger'} dot>
                        {c.state === 'online' ? 'Online' : 'Offline'}
                      </StatusChip>
                    </td>
                    <td className="p-3" data-testid="camera-detect">
                      {c.detect ? 'an' : 'aus'}
                    </td>
                    <td className="p-3 text-[var(--muted)]">{c.lastDetectionAt ? `${c.lastDetectionLabel} · ${fmt.dateTime(c.lastDetectionAt)}` : '—'}</td>
                    <td className="p-3 text-right">
                      <FrigateButton base={cfg?.frigateUrl ?? ''} path={frigateCameraPath(c.name)} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!data.value?.length ? <p className="p-4 text-sm text-[var(--muted)]">Keine Kameras vorhanden.</p> : null}
            <p className="p-3 text-xs text-[var(--muted)] border-t border-[var(--border)]">Zonen, Erkennung und Aufbewahrung richtest Du in Frigate ein.</p>
          </div>
        )}
      </Guard>
    </VideoFrame>
  );
}

/* ------------------------------------------------------------------------------- Aufnahmen */
export function VideoRecordings() {
  const { api } = useApp();
  const fmt = useFormat();
  const [cameraId, setCameraId] = useState<string | null>(null);
  const [label, setLabel] = useState<string | null>(null);
  const cams = useLoad(() => api.video.cameras(), [api]);
  const { cfg, data } = useVideo(() => api.video.events({ cameraId: cameraId ?? undefined, label: label ?? undefined }), [cameraId, label]);
  const camLabel = (id: string) => cams.value?.find((c) => c.id === id)?.label ?? id;
  const duration = (s: number) => (s >= 60 ? `${Math.floor(s / 60)} min ${s % 60} s` : `${s} s`);
  return (
    <VideoFrame pageKey="nvr-recordings" cfg={cfg}>
      <Guard>
        <div className="flex flex-wrap gap-3 mb-4 items-end">
          <SelectField searchable label="Kamera" value={cameraId} onChange={setCameraId} options={(cams.value ?? []).map((c) => ({ value: c.id, label: c.label }))} placeholder="Alle Kameras" className="w-56" data-testid="video-filter-camera" />
          <SelectField label="Typ" value={label} onChange={setLabel} options={VIDEO_EVENT_LABELS.map((l) => ({ value: l, label: l }))} placeholder="Alle Typen" className="w-48" data-testid="video-filter-label" />
          {cameraId || label ? (
            <Button variant="ghost" onPress={() => (setCameraId(null), setLabel(null))}>
              Filter zurücksetzen
            </Button>
          ) : null}
        </div>
        {data.status === 'loading' ? (
          <LoadingState rows={4} />
        ) : data.status === 'error' ? (
          <ErrorState message={errorMessage(data.error)} onRetry={data.reload} />
        ) : (
          <div className="grid gap-4 grid-cols-[repeat(auto-fill,minmax(min(100%,260px),1fr))]">
            {(data.value ?? []).map((e: VideoEvent) => (
              <article key={e.id} className="cmx-card overflow-hidden min-w-0" data-testid="video-event">
                {e.thumbnail ? (
                  <img src={e.thumbnail} alt={`Vorschau ${e.label} – ${camLabel(e.cameraId)}`} className="w-full aspect-video object-cover bg-[var(--default)]" />
                ) : (
                  <div className="w-full aspect-video grid place-items-center bg-[var(--default)] text-sm text-[var(--muted)]">Kein Vorschaubild</div>
                )}
                <div className="p-3 text-sm space-y-1">
                  <div className="flex items-center gap-2">
                    <strong>{e.label}</strong>
                    <span className="text-[var(--muted)]">· {camLabel(e.cameraId)}</span>
                  </div>
                  <div className="text-xs text-[var(--muted)]">
                    {fmt.dateTime(e.startedAt)} · {duration(e.durationSeconds)}
                  </div>
                  <FrigateButton base={cfg?.frigateUrl ?? ''} path={frigateEventPath(e.id)} label="In Frigate abspielen" />
                </div>
              </article>
            ))}
            {!data.value?.length ? <p className="text-sm text-[var(--muted)]">Keine Ereignisse gefunden.</p> : null}
          </div>
        )}
      </Guard>
    </VideoFrame>
  );
}
