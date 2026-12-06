import { Camera, IconButton, Image as ImageIcon, notify, Trash2 } from '@cmx/core';
import { useRef, useState } from 'react';
import { useApp } from '../../app/context';
import { errorMessage } from '../../app/hooks';
import { useFileObjectUrl } from '../contacts/ContactPhoto';

/** Artikelbild wie im Original CMX One: rundes Bild mit Kamera-Knopf (PNG oder JPEG). */
export function ArticleImage({ fileId, onChange, disabled }: { fileId: string | null; onChange: (id: string | null) => void; disabled?: boolean }) {
  const { api } = useApp();
  const url = useFileObjectUrl(fileId);
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div className="relative size-32 shrink-0 self-center sm:self-start" data-testid="article-image">
      <div className="size-32 rounded-full bg-[var(--default)] grid place-items-center overflow-hidden text-[var(--muted)]">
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
        onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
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
