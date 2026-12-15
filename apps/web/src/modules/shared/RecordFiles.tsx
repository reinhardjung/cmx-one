import type { FileArea, FileRecord } from '@cmx/contracts';
import { FileDrop, FileText, formatBytes, IconButton, SectionCard, X, type UploadItem, Link as Link2Icon } from '@cmx/core';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useApp, useCan } from '../../app/context';
import { errorMessage } from '../../app/hooks';

/** Upload mit Fortschritt, Fehler und Abbruch (R08, Nutzerreise 5). */
export function useUploads(onUploaded: (f: FileRecord) => void, meta: { area?: FileArea; links?: string[]; folderId?: string } = {}) {
  const { api } = useApp();
  const [uploads, setUploads] = useState<UploadItem[]>([]);
  const ctrls = useRef(new Map<string, AbortController>());
  const patch = (key: string, p: Partial<UploadItem>) => setUploads((u) => u.map((x) => (x.key === key ? { ...x, ...p } : x)));
  const start = useCallback(
    (files: File[]) => {
      for (const f of files) {
        const key = crypto.randomUUID();
        const ac = new AbortController();
        ctrls.current.set(key, ac);
        setUploads((u) => [...u, { key, name: f.name, progress: 0, state: 'uploading' }]);
        api.files
          .upload(f, { area: meta.area, links: meta.links, ...(meta.folderId ? { folderId: meta.folderId } : {}) }, (p) => patch(key, { progress: p }), ac.signal)
          .then(
            (rec) => {
              patch(key, { state: 'done', progress: 100 });
              onUploaded(rec);
            },
            (e) => patch(key, ac.signal.aborted ? { state: 'cancelled' } : { state: 'error', error: errorMessage(e) }),
          )
          .finally(() => ctrls.current.delete(key));
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [api, onUploaded, meta.area, meta.folderId, JSON.stringify(meta.links)],
  );
  const cancel = (key: string) => ctrls.current.get(key)?.abort();
  return { uploads, start, cancel };
}

export function RecordFiles({ fileIds, onChange, link, disabled, title = 'Dateien' }: { fileIds: string[]; onChange: (ids: string[]) => void; link?: string; disabled?: boolean; title?: string }) {
  const { api } = useApp();
  const can = useCan();
  const [files, setFiles] = useState<FileRecord[]>([]);
  useEffect(() => {
    let alive = true;
    Promise.all(fileIds.map((id) => api.files.get(id).catch(() => null))).then((r) => alive && setFiles(r.filter(Boolean) as FileRecord[]));
    return () => {
      alive = false;
    };
  }, [api, fileIds]);
  const { uploads, start, cancel } = useUploads((f) => onChange([...fileIds, f.id]), { links: link ? [link] : [] });
  const canUpload = can('files.write') && !disabled;
  return (
    <SectionCard title={title} icon={FileText}>
      {files.length ? (
        <ul className="mb-3 space-y-1" data-testid="record-files">
          {files.map((f) => (
            <li key={f.id} className="flex items-center gap-2 text-sm">
              <FileText size={14} className="text-[var(--muted)] shrink-0" aria-hidden />
              {/* R08: Dateiname und Grösse auf einer Zeile, ohne Trennlinien */}
              <span className="truncate flex-1">{f.name}</span>
              <span className="text-xs text-[var(--muted)] whitespace-nowrap">{formatBytes(f.sizeBytes)}</span>
              {!disabled ? <IconButton icon={X} label={`${f.name} entfernen`} size="sm" onPress={() => onChange(fileIds.filter((x) => x !== f.id))} tooltip={false} /> : null}
            </li>
          ))}
        </ul>
      ) : null}
      <FileDrop onFiles={start} uploads={uploads} onCancel={cancel} isDisabled={!canUpload} compact hint="PDF, PNG, JPG, CSV oder XML hier ablegen" />
      {!disabled && can('files.read') ? <LinkExistingFile exclude={fileIds} onPick={(id) => onChange([...fileIds, id])} /> : null}
    </SectionCard>
  );
}

/** Altversion: vorhandene Datei aus CMX Files verknüpfen (Suche nach Name). */
function LinkExistingFile({ exclude, onPick }: { exclude: string[]; onPick: (id: string) => void }) {
  const { api } = useApp();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<FileRecord[]>([]);
  // Pfeiltasten wählen einen Treffer, Enter verknüpft ihn (15.12.2026)
  const [active, setActive] = useState(0);
  useEffect(() => setActive(0), [hits]);
  const pick = (f: FileRecord) => (onPick(f.id), setOpen(false), setQ(''));
  useEffect(() => {
    if (!open) return;
    let alive = true;
    const t = setTimeout(() => {
      api.files.list({ page: 1, pageSize: 20, search: q.trim() || undefined, sort: { field: 'modifiedAt', direction: 'desc' } }).then(
        (r) => alive && setHits(r.items.filter((f) => !exclude.includes(f.id)).slice(0, 8)),
        () => alive && setHits([]),
      );
    }, 200);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [api, open, q, exclude]);
  if (!open)
    return (
      <button type="button" className="mt-2 inline-flex items-center gap-1.5 text-sm text-[var(--accent)]" onClick={() => setOpen(true)} data-testid="link-file-open">
        <Link2Icon size={14} aria-hidden /> Vorhandene Datei verknüpfen
      </button>
    );
  return (
    <div className="mt-2 space-y-1" data-testid="link-file">
      <input className="cmx-field h-9 min-h-9 w-full" placeholder="Datei suchen …" aria-label="Datei suchen" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation();
            setOpen(false);
          } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            if (hits.length) setActive((i) => (i + (e.key === 'ArrowDown' ? 1 : hits.length - 1)) % hits.length);
          } else if (e.key === 'Enter') {
            e.preventDefault(); // nicht den Datensatz speichern
            const f = hits[active];
            if (f) pick(f);
          }
        }}
        role="combobox"
        aria-expanded={hits.length > 0}
        aria-controls="link-file-hits"
        aria-activedescendant={hits[active] ? `link-file-hit-${hits[active].id}` : undefined}
        data-no-enter-save
        autoFocus
        data-testid="link-file-search"
      />
      <ul id="link-file-hits" role="listbox" aria-label="Gefundene Dateien" className="rounded-lg border border-[var(--border)] divide-y divide-[var(--separator)]">
        {hits.map((f, i) => (
          <li key={f.id} id={`link-file-hit-${f.id}`} role="option" aria-selected={i === active}>
            <button type="button" tabIndex={-1} className={`w-full flex items-center gap-2 px-2.5 py-1.5 text-sm text-left hover:bg-[var(--default)]${i === active ? ' bg-[var(--default)]' : ''}`} onMouseEnter={() => setActive(i)} onClick={() => pick(f)} data-testid="link-file-hit">
              <FileText size={14} className="text-[var(--muted)] shrink-0" aria-hidden />
              <span className="truncate flex-1">{f.name}</span>
              <span className="text-xs text-[var(--muted)] whitespace-nowrap">{formatBytes(f.sizeBytes)}</span>
            </button>
          </li>
        ))}
        {!hits.length ? <li className="px-2.5 py-1.5 text-sm text-[var(--muted)]">Keine passende Datei.</li> : null}
      </ul>
      <button type="button" className="text-xs text-[var(--muted)]" onClick={() => setOpen(false)}>
        Schliessen
      </button>
    </div>
  );
}
