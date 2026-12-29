import { useRef, useState, type DragEvent, type ReactNode } from 'react';
import { Button } from './controls';
import { ActionMenu } from './feedback';
import { FileText, Link as LinkIcon, Upload, X } from './icons';
import { cx } from './util';

export interface UploadItem {
  key: string;
  name: string;
  progress: number;
  state: 'uploading' | 'done' | 'error' | 'cancelled';
  error?: string;
}

/**
 * Dateiauswahl mit Drag-and-drop (R08): Ablegen lädt sofort automatisch hoch – kein zusätzlicher Bestätigungsschritt.
 * Upload selbst übernimmt `onFiles` (Adapter); Fortschritt/Fehler/Abbruch werden über `uploads` angezeigt.
 */
export function FileDrop({
  onFiles,
  accept,
  hint = 'Dateien hier ablegen',
  multiple = true,
  uploads = [],
  onCancel,
  isDisabled,
  compact,
  children,
  onLinkExisting,
}: {
  onFiles: (files: File[]) => void;
  accept?: string;
  hint?: ReactNode;
  multiple?: boolean;
  uploads?: UploadItem[];
  onCancel?: (key: string) => void;
  isDisabled?: boolean;
  compact?: boolean;
  children?: ReactNode;
  /** Gesetzt: „Datei auswählen“ fragt „Neue Datei hochladen“ oder „Vorhandene verknüpfen“ (15.12.2026) */
  onLinkExisting?: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    if (isDisabled) return;
    const files = Array.from(e.dataTransfer.files ?? []);
    if (files.length) onFiles(multiple ? files : files.slice(0, 1));
  };
  return (
    <div>
      <div
        data-testid="file-drop"
        onDragOver={(e) => {
          e.preventDefault();
          if (!isDisabled) setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={onDrop}
        className={cx(
          'rounded-xl border border-dashed text-center transition-colors',
          compact ? 'p-3' : 'p-5',
          over ? 'border-[var(--accent)] bg-[var(--accent-soft)]' : 'border-[var(--border)]',
          isDisabled && 'opacity-60',
        )}
      >
        {children ?? (
          <>
            <FileText size={22} className="mx-auto mb-2 text-[var(--muted)]" aria-hidden />
            <p className="text-xs text-[var(--muted)] mb-3">{hint}</p>
          </>
        )}
        {onLinkExisting ? (
          <ActionMenu
            label="Datei auswählen"
            trigger={<span>Datei auswählen</span>}
            triggerClassName="inline-flex h-8 items-center rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 text-sm font-medium hover:bg-[var(--default)] cursor-pointer"
            testId="file-choose"
            actions={[
              { key: 'upload', label: 'Neue Datei hochladen', icon: Upload, isDisabled, onAction: () => inputRef.current?.click() },
              { key: 'link', label: 'Vorhandene verknüpfen', icon: LinkIcon, onAction: onLinkExisting },
            ]}
          />
        ) : (
          <Button size="sm" onPress={() => inputRef.current?.click()} isDisabled={isDisabled}>
            Datei auswählen
          </Button>
        )}
        <input
          ref={inputRef}
          type="file"
          className="sr-only"
          accept={accept}
          multiple={multiple}
          aria-label="Datei auswählen"
          data-testid="file-input"
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            if (files.length) onFiles(files);
            e.target.value = '';
          }}
        />
      </div>
      <UploadList uploads={uploads} onCancel={onCancel} />
    </div>
  );
}

/** Fortschritt, Erfolg, Fehler und Abbruch laufender Uploads (gemeinsam für Ablagefeld und Ablagefläche). */
export function UploadList({ uploads, onCancel, className }: { uploads: UploadItem[]; onCancel?: (key: string) => void; className?: string }) {
  if (!uploads.length) return null;
  return (
    <div className={className}>
      <ul className="mt-2 space-y-1" aria-label="Uploads">
        {uploads.map((u) => (
          <li key={u.key} className="flex items-center gap-2 text-xs" data-testid="upload-item" data-state={u.state}>
            <span className="truncate flex-1">{u.name}</span>
            {u.state === 'uploading' ? (
              <>
                <span className="w-20 h-1.5 rounded-full bg-[var(--default)] overflow-hidden" role="progressbar" aria-valuenow={u.progress} aria-label={`Upload ${u.name}`}>
                  <span className="block h-full bg-[var(--accent)]" style={{ width: `${u.progress}%` }} />
                </span>
                {onCancel ? (
                  <button type="button" aria-label={`Upload ${u.name} abbrechen`} onClick={() => onCancel(u.key)}>
                    <X size={12} aria-hidden />
                  </button>
                ) : null}
              </>
            ) : u.state === 'done' ? (
              <span className="text-[var(--success)]">hochgeladen</span>
            ) : u.state === 'cancelled' ? (
              <span className="text-[var(--muted)]">abgebrochen</span>
            ) : (
              <span className="text-[var(--danger)]" role="alert">
                {u.error ?? 'Fehler'}
              </span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Unsichtbare Ablagefläche über einem ganzen Bereich (z. B. Dateiliste): erst beim Darüberziehen von Dateien erscheint
 * ein hervorgehobener Rahmen mit Hinweis; Loslassen lädt sofort hoch (R08). Andere Ziehvorgänge (Zeilen, Text) bleiben unberührt.
 */
export function FileDropArea({
  onFiles,
  isDisabled,
  hint = 'Dateien hier ablegen – sie werden sofort hochgeladen',
  children,
  testId = 'file-drop-area',
}: {
  onFiles: (files: File[]) => void;
  isDisabled?: boolean;
  hint?: ReactNode;
  children: ReactNode;
  testId?: string;
}) {
  const [over, setOver] = useState(false);
  const depth = useRef(0);
  const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');
  return (
    <div
      className="relative"
      data-testid={testId}
      data-dragging={over || undefined}
      onDragEnter={(e) => {
        if (isDisabled || !hasFiles(e)) return;
        e.preventDefault();
        depth.current += 1;
        setOver(true);
      }}
      onDragOver={(e) => {
        if (isDisabled || !hasFiles(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
      }}
      onDragLeave={(e) => {
        if (isDisabled || !hasFiles(e)) return;
        depth.current = Math.max(0, depth.current - 1);
        if (!depth.current) setOver(false);
      }}
      onDrop={(e) => {
        const taken = e.defaultPrevented;
        if (isDisabled || !hasFiles(e)) return;
        e.preventDefault();
        depth.current = 0;
        setOver(false);
        // auf einem eigenen Ablagefeld innerhalb der Fläche losgelassen (z. B. Import): nur dieses nimmt die Datei
        if (taken) return;
        const files = Array.from(e.dataTransfer.files ?? []);
        if (files.length) onFiles(files);
      }}
    >
      {children}
      {over ? (
        <div
          className="pointer-events-none absolute inset-0 z-30 rounded-2xl border-2 border-dashed border-[var(--accent)] bg-[var(--accent-soft)]/80 grid place-items-center"
          data-testid={`${testId}-overlay`}
        >
          <div className="text-center text-[var(--accent)]">
            <Upload size={28} className="mx-auto mb-2" aria-hidden />
            <p className="font-semibold">{hint}</p>
          </div>
        </div>
      ) : null}
    </div>
  );
}
