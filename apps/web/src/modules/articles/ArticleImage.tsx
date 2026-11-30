import { IconButton, ImagePlus, notify, Package, Trash2 } from '@cmx/core';
import { useRef, useState } from 'react';
import { useApp } from '../../app/context';
import { errorMessage } from '../../app/hooks';
import { useFileObjectUrl } from '../contacts/ContactPhoto';

/** Artikelbild wie CMX One (Altversion: „Artikelbilder müssen PNG oder JPEG sein“). */
export function ArticleImage({ fileId, onChange, disabled }: { fileId: string | null; onChange: (id: string | null) => void; disabled?: boolean }) {
  const { api } = useApp();
  const url = useFileObjectUrl(fileId);
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div className="relative size-36 shrink-0 self-center sm:self-start" data-testid="article-image">
      <button
        type="button"
        className="size-36 rounded-2xl border border-[var(--border)] bg-[var(--default)] grid place-items-center overflow-hidden text-[var(--muted)] disabled:cursor-default"
        onClick={() => input.current?.click()}
        disabled={disabled || busy}
        aria-label={fileId ? 'Artikelbild ändern' : 'Artikelbild hinzufügen'}
        data-testid="article-image-upload"
      >
        {url ? (
          <img src={url} alt="Artikelbild" className="size-full object-contain bg-white" data-testid="article-image-preview" />
        ) : (
          <span className="flex flex-col items-center gap-1 text-xs">
            {disabled ? <Package size={36} aria-hidden /> : <ImagePlus size={30} aria-hidden />}
            {disabled ? null : 'Artikelbild hinzufügen'}
          </span>
        )}
      </button>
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
        <span className="absolute -top-2 -right-2">
          <IconButton icon={Trash2} size="sm" label="Artikelbild entfernen" onPress={() => onChange(null)} />
        </span>
      ) : null}
    </div>
  );
}
