import { Button, notify, Trash2, IconButton } from '@cmx/core';
import { useEffect, useRef, useState } from 'react';
import { useApp } from '../../app/context';
import { errorMessage } from '../../app/hooks';

/**
 * G40: Logo einer Organisation. Beim Belegaussteller erscheint es zentriert im Briefkopf der Beleg-PDFs
 * (proportional in 56 × 31,5 mm), bei Geschäftspartnern auf deren Eingangsbelegen.
 */
export function ContactLogo({ fileId, onChange, disabled }: { fileId: string | null; onChange: (id: string | null) => void; disabled?: boolean }) {
  const { api } = useApp();
  const [url, setUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!fileId) return setUrl(null);
    let alive = true;
    let u: string | null = null;
    api.files.content(fileId).then(
      (b) => {
        u = URL.createObjectURL(b);
        if (alive) setUrl(u);
      },
      () => alive && setUrl(null),
    );
    return () => {
      alive = false;
      if (u) URL.revokeObjectURL(u);
    };
  }, [api, fileId]);
  return (
    <div className="flex items-end gap-2" data-testid="contact-logo">
      <div className="h-12 w-24 rounded-lg border border-[var(--border)] bg-white flex items-center justify-center overflow-hidden" aria-label="Logo-Vorschau">
        {url ? <img src={url} alt="Logo" className="max-h-full max-w-full object-contain" data-testid="contact-logo-preview" /> : <span className="text-xs text-[var(--muted)]">kein Logo</span>}
      </div>
      <input
        ref={input}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml"
        className="sr-only"
        data-testid="contact-logo-input"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (!f) return;
          if (!f.type.startsWith('image/')) return notify.error('Kein Bild', 'Bitte PNG, JPEG, WebP, GIF oder SVG wählen.');
          if (f.size > 5 * 1024 * 1024) return notify.error('Logo zu gross', 'Höchstens 5 MB.');
          setBusy(true);
          try {
            const rec = await api.files.upload(f, { area: 'images' });
            onChange(rec.id);
          } catch (err) {
            notify.error('Hochladen fehlgeschlagen', errorMessage(err));
          } finally {
            setBusy(false);
          }
        }}
      />
      {!disabled ? (
        <>
          <Button size="sm" isPending={busy} onPress={() => input.current?.click()} data-testid="contact-logo-upload">
            {fileId ? 'Logo ersetzen' : 'Logo hochladen'}
          </Button>
          {fileId ? <IconButton icon={Trash2} size="sm" label="Logo entfernen" onPress={() => onChange(null)} /> : null}
        </>
      ) : null}
    </div>
  );
}
