import { Camera, cx, IconButton, Image as ImageIcon, notify, Trash2 } from '@cmx/core';
import { useRef, useState, type DragEvent } from 'react';
import { useApp } from '../../app/context';
import { errorMessage } from '../../app/hooks';
import { useFileObjectUrl } from '../contacts/ContactPhoto';

/** Artikelbild wie im Original CMX One: rundes Bild mit Kamera-Knopf (PNG oder JPEG); Bild auch per Drag & Drop aufs Rund (14.12.2026). */
export function ArticleImage({ fileId, onChange, disabled }: { fileId: string | null; onChange: (id: string | null) => void; disabled?: boolean }) {
  const { api } = useApp();
  const url = useFileObjectUrl(fileId);
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const take = async (f: File | undefined) => {
    if (!f) return;
    if (!/^image\/(png|jpeg)$/.test(f.type)) return notify.error('Kein gültiges Bild', 'Artikelbilder müssen PNG oder JPEG sein.');
    if (f.size > 10 * 1024 * 1024) return notify.error('Bild zu gross', 'Höchstens 10 MB.');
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
      className="relative size-32 shrink-0 self-center sm:self-start"
      data-testid="article-image"
      onDragOver={(e) => {
        if (disabled || !hasFiles(e)) return;
        e.preventDefault();
        e.stopPropagation(); // nicht in die Dateiablage darunter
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
          'size-32 rounded-full bg-[var(--default)] grid place-items-center overflow-hidden text-[var(--muted)] transition-shadow',
          over && 'ring-4 ring-[var(--accent)] ring-offset-2 ring-offset-[var(--surface)]',
          busy && 'opacity-60',
        )}
        title={disabled ? undefined : 'Bild hierher ziehen oder mit der Kamera auswählen'}
      >
        {url ? <img src={url} alt="Artikelbild" className="size-full object-cover bg-white" data-testid="article-image-preview" /> : <ImageIcon size={56} strokeWidth={1.5} aria-hidden />}
      </div>
      {!disabled ? (
        <button
          type="button"
          className="absolute bottom-0 right-0 size-10 rounded-full bg-[var(--foreground)]/75 text-white grid place-items-center hover:bg-[var(--foreground)] disabled:opacity-60 cursor-pointer"
          onClick={() => input.current?.click()}
          disabled={busy}
          aria-label={fileId ? 'Artikelbild ändern' : 'Artikelbild hinzufügen'}
          data-testid="article-image-upload"
        >
          <Camera size={18} aria-hidden />
        </button>
      ) : null}
      <input
        ref={input}
        type="file"
        accept="image/png,image/jpeg"
        className="sr-only"
        data-testid="article-image-input"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          void take(f);
        }}
      />
      {fileId && !disabled ? (
        <span className="absolute -top-1 -right-1">
          <IconButton icon={Trash2} size="sm" label="Artikelbild entfernen" onPress={() => onChange(null)} />
        </span>
      ) : null}
    </div>
  );
}
