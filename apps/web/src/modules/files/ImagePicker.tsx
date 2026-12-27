import type { FileRecord } from '@cmx/contracts';
import { Button, Dialog } from '@cmx/core';
import { useEffect, useRef, useState } from 'react';
import { useApp } from '../../app/context';
import { errorMessage } from '../../app/hooks';

const PAGE = 60;

/** Bild aus dem Modul Dateien wählen: Vorschaubilder mit Suche, neueste zuerst. Ein Klick übernimmt das Bild. */
export function ImagePicker({ open, onClose, types, onPick }: { open: boolean; onClose: () => void; types: string[]; onPick: (f: FileRecord) => void }) {
  const { api } = useApp();
  const [q, setQ] = useState('');
  const [items, setItems] = useState<FileRecord[] | null>(null);
  /** nächste Seite, null = alles geladen */
  const [next, setNext] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  // Antworten einer früheren Suche verwerfen
  const run = useRef(0);
  const allowed = types.join(',');
  const load = async (search: string, from: number) => {
    const mine = ++run.current;
    setLoading(true);
    setError('');
    try {
      // Seiten ohne passendes Format (z. B. nur SVG) überspringen
      let page: number | null = from;
      let found: FileRecord[] = [];
      while (page !== null && !found.length) {
        const r = await api.files.list({ page, pageSize: PAGE, search: search || undefined, filters: { kind: 'bild' }, sort: { field: 'modifiedAt', direction: 'desc' } });
        if (mine !== run.current) return;
        found = r.items.filter((f) => allowed.split(',').includes(f.mimeType));
        page = page * PAGE < r.total ? page + 1 : null;
      }
      setItems((cur) => (from === 1 ? found : [...(cur ?? []), ...found.filter((f) => !cur?.some((x) => x.id === f.id))]));
      setNext(page);
    } catch (e) {
      if (mine === run.current) setError(errorMessage(e));
    } finally {
      if (mine === run.current) setLoading(false);
    }
  };
  useEffect(() => {
    if (!open) return;
    setQ('');
    setItems(null);
    setNext(null);
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => void load(q.trim(), 1), q ? 250 : 0);
    return () => {
      clearTimeout(t);
      run.current++;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, open, q, allowed]);
  return (
    <Dialog open={open} onClose={onClose} title="Bild aus Dateien wählen" size="lg" testId="image-picker" footer={<Button onPress={onClose}>Abbrechen</Button>}>
      <div className="flex flex-col gap-3 min-h-[320px]">
        <input
          className="cmx-field h-9 min-h-9 w-full"
          autoFocus
          placeholder="Bild suchen …"
          aria-label="Bild suchen"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()} // nicht den Datensatz speichern
          data-no-enter-save
          data-testid="image-picker-search"
        />
        {error ? <p className="text-sm text-[var(--danger)]">{error}</p> : null}
        {!items && !error ? <p className="text-sm text-[var(--muted)]">Wird geladen …</p> : null}
        {items && !items.length && !error ? <p className="text-sm text-[var(--muted)]">{q.trim() ? 'Kein passendes Bild.' : 'Noch keine passenden Bilder in Dateien.'}</p> : null}
        {items?.length ? (
          <ul className="grid gap-2 grid-cols-3 sm:grid-cols-4 md:grid-cols-5" aria-label="Bilder" data-testid="image-picker-list">
            {items.map((f) => (
              <li key={f.id} className="min-w-0">
                <button
                  type="button"
                  className="w-full rounded-xl p-1 text-left cursor-pointer hover:bg-[var(--default)] focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
                  onClick={() => onPick(f)}
                  title={f.name}
                  data-testid="image-picker-item"
                >
                  <span className="block aspect-square overflow-hidden rounded-lg bg-[var(--default)]">{f.previewUrl ? <img src={f.previewUrl} alt="" loading="lazy" draggable={false} className="size-full object-cover" /> : null}</span>
                  <span className="mt-1 block truncate text-xs">{f.name}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        {next !== null && items ? (
          <div className="text-center">
            <Button variant="outline" isPending={loading} onPress={() => void load(q.trim(), next)} data-testid="image-picker-more">
              Weitere laden
            </Button>
          </div>
        ) : null}
      </div>
    </Dialog>
  );
}
