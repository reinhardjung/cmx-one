import type { FileRecord } from '@cmx/contracts';
import { Building2, Camera, IconButton, notify, Trash2, User, cx } from '@cmx/core';
import { useEffect, useRef, useState, type DragEvent } from 'react';
import { useApp, useCan } from '../../app/context';
import { errorMessage } from '../../app/hooks';
import { ImagePicker } from '../files/ImagePicker';

/** Bilddatei als Objekt-URL laden (wird beim Wechsel/Abbau freigegeben). */
export function useFileObjectUrl(fileId: string | null | undefined): string | null {
  const { api } = useApp();
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!fileId) return setUrl(null);
    let alive = true;
    let u: string | null = null;
    api.files.content(fileId).then(
      (b) => {
        u = URL.createObjectURL(b);
        if (alive) setUrl(u);
        else URL.revokeObjectURL(u);
      },
      () => alive && setUrl(null),
    );
    return () => {
      alive = false;
      if (u) URL.revokeObjectURL(u);
    };
  }, [api, fileId]);
  return url;
}

/** Runder Avatar: Kontaktbild, sonst Symbol für Person/Organisation. */
export function ContactAvatar({ fileId, kind, size = 40, className }: { fileId: string | null; kind: 'person' | 'organization'; size?: number; className?: string }) {
  const url = useFileObjectUrl(fileId);
  return (
    <span
      className={cx('shrink-0 rounded-full bg-[var(--default)] text-[var(--muted)] grid place-items-center overflow-hidden', className)}
      style={{ width: size, height: size }}
      aria-hidden
    >
      {url ? <img src={url} alt="" className="size-full object-cover" /> : kind === 'organization' ? <Building2 size={size * 0.45} /> : <User size={size * 0.5} />}
    </span>
  );
}

const PHOTO_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
/** Eignet sich das Bild als Kontaktbild? Sonst Meldung anzeigen. */
function photoOk(type: string, size: number): boolean {
  if (!PHOTO_TYPES.includes(type)) notify.error('Kein gültiges Bild', 'Kontaktbilder müssen PNG, JPEG oder WebP sein.');
  else if (size > 5 * 1024 * 1024) notify.error('Bild zu gross', 'Höchstens 5 MB.');
  else return true;
  return false;
}

/**
 * Kontaktbild im Editor: PNG/JPEG/WebP bis 5 MB, entfernen möglich; auch per Drag & Drop aufs Rund (14.12.2026).
 * Regel 144: Die Kamera lädt ein Bild vom Gerät hoch, ein Klick auf das Rund wählt eines aus den Dateien. Gewählte Bilder
 * werden kopiert, damit das Kontaktbild bleibt, wenn die Datei später gelöscht wird.
 */
export function ContactPhoto({ fileId, kind, onChange, disabled }: { fileId: string | null; kind: 'person' | 'organization'; onChange: (id: string | null) => void; disabled?: boolean }) {
  const { api } = useApp();
  const can = useCan();
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const url = useFileObjectUrl(fileId);
  const [over, setOver] = useState(false);
  /** `load` liefert das Bild (vom Gerät oder aus den Dateien); gespeichert wird immer eine eigene Datei. */
  const store = async (load: () => File | Promise<File>, failed: string) => {
    setBusy(true);
    try {
      onChange((await api.files.upload(await load(), { area: 'images' })).id);
    } catch (err) {
      notify.error(failed, errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  const take = (f: File | undefined) => {
    if (f && !busy && photoOk(f.type, f.size)) void store(() => f, 'Hochladen fehlgeschlagen');
  };
  const pick = (f: FileRecord) => {
    if (busy || !photoOk(f.mimeType, f.sizeBytes)) return;
    setPicking(false);
    void store(async () => new File([await api.files.content(f.id)], f.name, { type: f.mimeType }), 'Bild konnte nicht übernommen werden');
  };
  const canPick = !disabled && can('files.read') && can('files.write');
  const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');
  const round = cx(
    'size-32 rounded-full bg-[var(--default)] grid place-items-center text-[var(--muted)] overflow-hidden transition-shadow',
    over && 'ring-4 ring-[var(--accent)] ring-offset-2 ring-offset-[var(--surface)]',
    busy && 'opacity-60',
  );
  const picture = url ? <img src={url} alt="Kontaktbild" className="size-full object-cover" data-testid="contact-photo-preview" /> : kind === 'organization' ? <Building2 size={48} aria-hidden /> : <User size={56} aria-hidden />;
  return (
    <>
      <div
        className="relative size-32 shrink-0 self-center md:self-start"
        data-testid="contact-photo"
        onDragOver={(e) => {
          if (disabled || !hasFiles(e)) return;
          e.preventDefault();
          e.stopPropagation(); // nicht in die Dateiablage des Kontakts
          e.dataTransfer.dropEffect = 'copy';
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          if (disabled || !hasFiles(e)) return;
          e.preventDefault();
          e.stopPropagation();
          setOver(false);
          take(e.dataTransfer.files?.[0]);
        }}
      >
        {canPick ? (
          <button
            type="button"
            className={cx(round, 'cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] disabled:cursor-wait')}
            onClick={() => setPicking(true)}
            disabled={busy}
            aria-label="Kontaktbild aus Dateien wählen"
            title="Bild aus Dateien wählen oder hierher ziehen"
            data-testid="contact-photo-pick"
          >
            {picture}
          </button>
        ) : (
          <div className={round}>{picture}</div>
        )}
        <input
          ref={input}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          className="sr-only"
          data-testid="contact-photo-input"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            take(f);
          }}
        />
        {!disabled ? (
          <>
            <button
              type="button"
              className="absolute bottom-1 right-1 size-9 rounded-full bg-[var(--accent)] text-[var(--accent-foreground)] grid place-items-center shadow cursor-pointer hover:brightness-110 disabled:opacity-60 disabled:cursor-wait"
              onClick={() => input.current?.click()}
              disabled={busy}
              aria-label="Kontaktbild hochladen"
              title="Kontaktbild hochladen"
              data-testid="contact-photo-upload"
            >
              <Camera size={16} />
            </button>
            {fileId ? (
              <span className="absolute top-0 right-0">
                <IconButton icon={Trash2} size="sm" label="Kontaktbild entfernen" onPress={() => onChange(null)} />
              </span>
            ) : null}
          </>
        ) : null}
      </div>
      {canPick ? <ImagePicker open={picking} onClose={() => setPicking(false)} types={PHOTO_TYPES} onPick={pick} /> : null}
    </>
  );
}
