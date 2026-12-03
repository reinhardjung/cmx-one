import { isOfficeFile, PLAYABLE_VIDEO, type FileRecord, type FileRevision } from '@cmx/contracts';
import { Button, Download, formatBytes, notify, RotateCcw, Upload, useFormat } from '@cmx/core';
import { useEffect, useRef, useState } from 'react';
import { useApp, useCan } from '../../app/context';
import { errorMessage } from '../../app/hooks';

/** Blob als Datei speichern (Browser-Download) */
export function saveBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const versionName = (name: string, rev: number) => {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? `${name.slice(0, dot)} (Version ${rev})${name.slice(dot)}` : `${name} (Version ${rev})`;
};

/** 6.4 Video-Player wie Altversion (VideoPlayer): Abspielen im Browser mit Spulen (Range), ohne Zusatzbibliothek. */
export function VideoPlayer({ file }: { file: FileRecord }) {
  const [failed, setFailed] = useState(false);
  if (!PLAYABLE_VIDEO.test(file.mimeType)) return null;
  if (!file.previewUrl)
    return <p className="text-sm text-[var(--muted)]" data-testid="video-unavailable">In der Frontend Edition ist für dieses Video kein Inhalt vorhanden (nur Metadaten).</p>;
  return (
    <div className="md:col-span-2" data-testid="video-player">
      {failed ? (
        <p role="alert" className="text-sm text-[var(--danger)] mb-2">
          Video konnte nicht abgespielt werden. Original herunterladen und lokal öffnen.
        </p>
      ) : null}
      {/* Untertitel liegen nicht vor; Bedienung über die Steuerelemente des Browsers */}
      {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
      <video key={`${file.id}-${file.revision}`} src={file.previewUrl} controls preload="metadata" playsInline className="w-full max-h-[60dvh] rounded-xl bg-black" aria-label={`Video ${file.name}`} onError={() => setFailed(true)} />
    </div>
  );
}

/**
 * 6.4 Inhalt: herunterladen und neue Version hochladen. Office-Dokumente werden wie in der Altversion lokal bearbeitet
 * (OfficeAccess): herunterladen, in der installierten Anwendung öffnen, als neue Version hochladen.
 */
export function FileContentActions({ file, onReplaced }: { file: FileRecord; onReplaced: (f: FileRecord) => void }) {
  const { api } = useApp();
  const can = useCan();
  const pick = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<number | null>(null);
  const [error, setError] = useState('');
  const office = isOfficeFile(file.name, file.mimeType);
  const download = async () => {
    try {
      saveBlob(await api.files.content(file.id), file.name);
    } catch (e) {
      notify.error('Herunterladen fehlgeschlagen', errorMessage(e));
    }
  };
  const replace = async (next: File) => {
    setBusy(0);
    setError('');
    try {
      const saved = await api.files.replaceContent(file.id, next, file.version, (p) => setBusy(p));
      notify.success(saved.revision > file.revision ? `Version ${saved.revision} gespeichert` : 'Inhalt unverändert – keine neue Version');
      onReplaced(saved);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };
  return (
    <section className="md:col-span-2 border-t border-[var(--border)] pt-3 space-y-2" data-testid="file-content">
      <h3 className="text-sm font-semibold">{office ? 'Lokal bearbeiten' : 'Inhalt'}</h3>
      {office ? (
        <p className="text-sm text-[var(--muted)]" data-testid="office-hint">
          Öffne das Dokument nach dem Download in deiner lokal installierten Anwendung. Lade die bearbeitete Datei anschliessend als neue Version hoch; die bisherige Fassung bleibt unter „Versionen“ erhalten.
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button icon={Download} onPress={() => void download()} data-testid="file-download">
          Herunterladen
        </Button>
        {can('files.write') ? (
          <Button icon={Upload} onPress={() => pick.current?.click()} isPending={busy !== null} data-testid="file-new-version">
            {office ? 'Bearbeitete Datei als neue Version hochladen' : 'Neue Version hochladen'}
          </Button>
        ) : null}
      </div>
      <input
        ref={pick}
        type="file"
        className="sr-only"
        aria-label="Datei für neue Version auswählen"
        data-testid="file-new-version-input"
        onChange={(e) => {
          const next = e.target.files?.[0];
          e.target.value = '';
          if (next) void replace(next);
        }}
      />
      {busy !== null ? (
        <p role="status" className="text-sm text-[var(--muted)]">
          Neue Version wird gespeichert … {busy} %
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm text-[var(--danger)]" data-testid="file-new-version-error">
          {error}
        </p>
      ) : null}
    </section>
  );
}

/** 6.4 Versionen wie Altversion: neueste zuerst, frühere herunterladen oder wiederherstellen (als neue Version). */
export function FileRevisions({ file, onRestored }: { file: FileRecord; onRestored: (f: FileRecord) => void }) {
  const { api } = useApp();
  const can = useCan();
  const fmt = useFormat();
  const [items, setItems] = useState<FileRevision[] | null>(null);
  const [busy, setBusy] = useState<number | null>(null);
  useEffect(() => {
    let alive = true;
    api.files.revisions(file.id).then(
      (r) => alive && setItems(r),
      () => alive && setItems([]),
    );
    return () => {
      alive = false;
    };
  }, [api, file.id, file.version]);
  if (!items || items.length < 2) return null;
  return (
    <section className="md:col-span-2 border-t border-[var(--border)] pt-3" data-testid="file-revisions">
      <h3 className="text-sm font-semibold mb-2">Versionen</h3>
      <ul className="divide-y divide-[var(--separator)] text-sm">
        {items.map((r) => (
          <li key={r.revision} className="py-1.5 flex flex-wrap items-center gap-x-3 gap-y-1" data-testid={`file-revision-${r.revision}`}>
            <div className="flex-1 min-w-[12rem]">
              <div className="font-medium">
                Version {r.revision}
                {r.current ? <span className="ml-2 text-xs text-[var(--accent)]">aktuell</span> : null}
              </div>
              <div className="text-xs text-[var(--muted)]">
                {fmt.dateTime(r.createdAt)}
                {r.createdByName ? ` · ${r.createdByName}` : ''} · {formatBytes(r.sizeBytes)}
              </div>
            </div>
            {!r.current ? (
              <span className="flex gap-1">
                <Button
                  size="sm"
                  icon={Download}
                  onPress={async () => {
                    try {
                      saveBlob(await api.files.revisionContent(file.id, r.revision), versionName(file.name, r.revision));
                    } catch (e) {
                      notify.error('Herunterladen fehlgeschlagen', errorMessage(e));
                    }
                  }}
                >
                  Herunterladen
                </Button>
                {can('files.write') ? (
                  <Button
                    size="sm"
                    icon={RotateCcw}
                    isPending={busy === r.revision}
                    data-testid={`file-revision-restore-${r.revision}`}
                    onPress={async () => {
                      setBusy(r.revision);
                      try {
                        const saved = await api.files.restoreRevision(file.id, r.revision, file.version);
                        notify.success(`Version ${r.revision} wiederhergestellt`);
                        onRestored(saved);
                      } catch (e) {
                        notify.error('Wiederherstellen fehlgeschlagen', errorMessage(e));
                      } finally {
                        setBusy(null);
                      }
                    }}
                  >
                    Wiederherstellen
                  </Button>
                ) : null}
              </span>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
