import { regionNumber, DAV_FOLDERS, isOfficeFile, PLAYABLE_VIDEO, PROCESSING_LABEL, textFormat, type FileProcessing, type FileRecord, type FileRevision } from '@cmx/contracts';
import { Button, ConfirmDialog, Download, formatBytes, notify, RotateCcw, Upload, useFormat } from '@cmx/core';
import { useEffect, useRef, useState } from 'react';
import { useApp, useCan } from '../../app/context';
import { errorMessage } from '../../app/hooks';
import { folderPath, useFolders } from './FolderBar';
import { CopyRow, davUrl } from './WebDavAccess';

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
  const folders = useFolders(file.area, office ? file.id : undefined);
  const davAddress = davUrl(file.area, [...(file.folderId ? folderPath(folders, file.folderId).map((f) => f.name) : []), file.name]);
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
      {office ? (
        <details className="text-sm" data-testid="office-webdav">
          <summary className="cursor-pointer text-[var(--accent)]">Mit WebDAV lokal bearbeiten</summary>
          <div className="mt-2 space-y-2">
            <p className="text-[var(--muted)]">
              Wenn WebDAV auf deinem Gerät eingerichtet ist, öffne die Datei dort unter „{DAV_FOLDERS.find(([a]) => a === file.area)?.[1]}“ und speichere direkt – jede Speicherung wird eine neue Version. Verwende ein Anwendungspasswort aus „WebDAV-Zugang“.
            </p>
            <CopyRow label="Dateiadresse" value={davAddress} testId="office-webdav-url" />
          </div>
        </details>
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

/** Virenschutz (Regel 188): nur sichtbar, solange die Prüfung aussteht oder die Datei gesperrt ist */
function VirusNotice({ file, state, onReleased }: { file: FileRecord; state: FileProcessing; onReleased: (p: FileProcessing) => void }) {
  const { api } = useApp();
  const can = useCan();
  const [ask, setAsk] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!state.virus) return null;
  if (state.virus.state === 'pending')
    return (
      <p className="md:col-span-2 text-sm text-[var(--muted)]" data-testid="file-virus" data-state="pending">
        Virenprüfung folgt in den nächsten Minuten.
      </p>
    );
  const release = async () => {
    setBusy(true);
    try {
      onReleased(await api.files.releaseVirus(file.id));
      setAsk(false);
      notify.success('Datei freigegeben');
    } catch (e) {
      notify.error('Freigeben nicht möglich', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div role="alert" className="md:col-span-2 space-y-2 text-sm" data-testid="file-virus" data-state="infected">
      <p className="text-[var(--danger)]">Gesperrt: In dieser Datei steckt ein Virus ({state.virus.signature}). Niemand kann sie öffnen oder herunterladen.</p>
      {can('settings.manage') && can('files.write') ? (
        <Button size="sm" onPress={() => setAsk(true)} data-testid="file-virus-release">
          Fehlalarm, freigeben …
        </Button>
      ) : null}
      <ConfirmDialog
        open={ask}
        title="Datei freigeben?"
        message={`«${file.name}» lässt sich danach wieder öffnen und herunterladen. Gib sie nur frei, wenn du sicher bist, dass es ein Fehlalarm ist.`}
        confirmLabel="Freigeben"
        danger
        pending={busy}
        onConfirm={() => void release()}
        onClose={() => setAsk(false)}
      />
    </div>
  );
}

/**
 * 6.4 OCR- und Suchstatus wie Altversion (DocumentProcessing): nur im geöffneten Detail, Aktualisierung alle 3 s solange
 * eingeplant oder in Arbeit. „Erneut verarbeiten“ bzw. „Texterkennung erzwingen“ (PDF mit vorhandenem Text).
 */
export function FileProcessingStatus({ file }: { file: FileRecord }) {
  const { api } = useApp();
  const can = useCan();
  const [state, setState] = useState<FileProcessing | null>(null);
  const [failed, setFailed] = useState(false);
  const [tick, setTick] = useState(0);
  const format = textFormat(file.name, file.mimeType);
  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      try {
        const p = await api.files.processing(file.id);
        if (!alive) return;
        setState(p);
        setFailed(false);
        if (p.status === 'queued' || p.status === 'running') timer = setTimeout(() => void load(), 3000);
      } catch {
        if (alive) setFailed(true);
      }
    };
    void load();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [api, file.id, file.revision, tick]);
  const virus = state ? <VirusNotice file={file} state={state} onReleased={setState} /> : null;
  if (!format && state?.status === 'unsupported') return virus;
  const again = async (force: boolean) => {
    try {
      setState(await api.files.reprocess(file.id, force));
      setTick((x) => x + 1);
    } catch (e) {
      notify.error('Verarbeitung nicht möglich', errorMessage(e));
    }
  };
  return (
    <>
    {virus}
    <section className="md:col-span-2 border-t border-[var(--border)] pt-3 space-y-1" aria-label="OCR- und Suchstatus" aria-live="polite" data-testid="file-processing">
      <h3 className="text-sm font-semibold">Texterkennung und Volltextsuche</h3>
      {state ? (
        <>
          <p className="text-sm" data-testid="file-processing-status" data-status={state.status}>
            {PROCESSING_LABEL[state.status]}
            {state.status === 'done' || state.status === 'not_needed' ? ` · ${state.chars ? `${regionNumber(state.chars)} Zeichen durchsuchbar` : 'kein Text gefunden'}` : ''}
          </p>
          {state.attempts > 1 ? <p className="text-xs text-[var(--muted)]">Verarbeitungsversuche: {state.attempts}</p> : null}
          {state.error ? (
            <p role="alert" className="text-sm text-[var(--danger)]" data-testid="file-processing-error">
              {state.error.slice(0, 500)}
            </p>
          ) : null}
          {can('files.write') && format && state.status !== 'queued' && state.status !== 'running' ? (
            <div className="flex flex-wrap gap-2 pt-1">
              <Button size="sm" icon={RotateCcw} onPress={() => void again(false)} data-testid="file-reprocess">
                Erneut verarbeiten
              </Button>
              {format === 'pdf' && state.status === 'not_needed' ? (
                <Button size="sm" onPress={() => void again(true)} data-testid="file-force-ocr">
                  Texterkennung erzwingen
                </Button>
              ) : null}
            </div>
          ) : null}
        </>
      ) : failed ? (
        <p role="status" className="text-sm text-[var(--muted)]">
          Der Verarbeitungsstatus ist derzeit nicht verfügbar.{' '}
          <button type="button" className="text-[var(--accent)]" onClick={() => setTick((x) => x + 1)}>
            Status erneut laden
          </button>
        </p>
      ) : (
        <p className="text-sm text-[var(--muted)]">Verarbeitungsstatus wird geladen …</p>
      )}
    </section>
    </>
  );
}
