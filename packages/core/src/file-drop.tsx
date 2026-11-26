import { useRef, useState, type DragEvent, type ReactNode } from 'react';
import { Button } from './controls';
import { FileText, X } from './icons';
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
        <Button size="sm" onPress={() => inputRef.current?.click()} isDisabled={isDisabled}>
          Datei auswählen
        </Button>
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
      {uploads.length ? (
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
      ) : null}
    </div>
  );
}
