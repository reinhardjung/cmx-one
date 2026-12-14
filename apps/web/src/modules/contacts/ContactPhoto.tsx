import { Building2, Camera, IconButton, notify, Trash2, User, cx } from '@cmx/core';
import { useEffect, useRef, useState, type DragEvent } from 'react';
import { useApp } from '../../app/context';
import { errorMessage } from '../../app/hooks';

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

/** Kontaktbild im Editor (Altversion „Kontaktbild auswählen“): PNG/JPEG/WebP bis 5 MB, entfernen möglich; auch per Drag & Drop aufs Rund (14.12.2026). */
export function ContactPhoto({ fileId, kind, onChange, disabled }: { fileId: string | null; kind: 'person' | 'organization'; onChange: (id: string | null) => void; disabled?: boolean }) {
  const { api } = useApp();
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const url = useFileObjectUrl(fileId);
  const [over, setOver] = useState(false);
  const take = async (f: File | undefined) => {
    if (!f) return;
    if (!/^image\/(png|jpeg|webp)$/.test(f.type)) return notify.error('Kein gültiges Bild', 'Kontaktbilder müssen PNG, JPEG oder WebP sein.');
    if (f.size > 5 * 1024 * 1024) return notify.error('Bild zu gross', 'Höchstens 5 MB.');
    setBusy(true);
    try {
      onChange((await api.files.upload(f, { area: 'images' })).id);
    } catch (err) {
      notify.error('Hochladen fehlgeschlagen', errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');
  return (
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
        void take(e.dataTransfer.files?.[0]);
      }}
    >
      <div
        className={cx(
          'size-32 rounded-full bg-[var(--default)] grid place-items-center text-[var(--muted)] overflow-hidden transition-shadow',
          over && 'ring-4 ring-[var(--accent)] ring-offset-2 ring-offset-[var(--surface)]',
          busy && 'opacity-60',
        )}
        title={disabled ? undefined : 'Bild hierher ziehen oder mit der Kamera auswählen'}
      >
        {url ? <img src={url} alt="Kontaktbild" className="size-full object-cover" data-testid="contact-photo-preview" /> : kind === 'organization' ? <Building2 size={48} aria-hidden /> : <User size={56} aria-hidden />}
      </div>
      <input
        ref={input}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="sr-only"
        data-testid="contact-photo-input"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          void take(f);
        }}
      />
      {!disabled ? (
        <>
          <button
            type="button"
            className="absolute bottom-1 right-1 size-9 rounded-full bg-[var(--accent)] text-[var(--accent-foreground)] grid place-items-center shadow cursor-pointer hover:brightness-110 disabled:opacity-60 disabled:cursor-wait"
            onClick={() => input.current?.click()}
            disabled={busy}
            aria-label={fileId ? 'Kontaktbild ändern' : 'Kontaktbild auswählen'}
            title={fileId ? 'Kontaktbild ändern' : 'Kontaktbild auswählen'}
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
  );
}
