import { articleLinkIssues, articleLinkTitle, articleLinkUrl, type ArticleLink, type FileArea, type FileRecord } from '@cmx/contracts';
import { Button, Checkbox, ExternalLink, FileDrop, FileText, formatBytes, IconButton, newId, SectionCard, TextField, X, type UploadItem } from '@cmx/core';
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

export interface RecordFilesProps {
  fileIds: string[];
  onChange: (ids: string[]) => void;
  link?: string;
  disabled?: boolean;
  title?: string;
  /** Artikel (Regel 148): Häkchen je Datei und Link = für Kunden sichtbar */
  publicIds?: string[];
  onPublicChange?: (ids: string[]) => void;
  links?: ArticleLink[];
  onLinksChange?: (links: ArticleLink[]) => void;
  error?: string;
}

export function RecordFiles({ fileIds, onChange, link, disabled, title = 'Dateien', publicIds, onPublicChange, links, onLinksChange, error }: RecordFilesProps) {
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
  const canLink = !disabled && can('files.read');
  const [linking, setLinking] = useState(false);
  return (
    <SectionCard title={title} icon={FileText}>
      {publicIds && (files.length || links?.length) ? <div className="text-xs text-[var(--muted)] mb-1">Häkchen = für Kunden sichtbar</div> : null}
      {files.length || links?.length ? (
        <ul className="mb-3 space-y-1" data-testid="record-files">
          {files.map((f) => (
            <li key={f.id} className="flex items-center gap-2 text-sm">
              {publicIds ? <Checkbox label={`${f.name} für Kunden sichtbar`} hideLabel checked={publicIds.includes(f.id)} onChange={(v) => onPublicChange?.(v ? [...publicIds, f.id] : publicIds.filter((x) => x !== f.id))} isDisabled={disabled} data-testid="file-public" /> : null}
              <FileText size={14} className="text-[var(--muted)] shrink-0" aria-hidden />
              {/* R08: Dateiname und Grösse auf einer Zeile, ohne Trennlinien */}
              <span className="truncate flex-1">{f.name}</span>
              <span className="text-xs text-[var(--muted)] whitespace-nowrap">{formatBytes(f.sizeBytes)}</span>
              {!disabled ? <IconButton icon={X} label={`${f.name} entfernen`} size="sm" onPress={() => onChange(fileIds.filter((x) => x !== f.id))} tooltip={false} /> : null}
            </li>
          ))}
          {links?.map((l) => (
            <li key={l.id} className="flex items-center gap-2 text-sm" data-testid="record-link">
              <Checkbox label={`${articleLinkTitle(l)} für Kunden sichtbar`} hideLabel checked={l.public} onChange={(v) => onLinksChange?.(links.map((x) => (x.id === l.id ? { ...x, public: v } : x)))} isDisabled={disabled} data-testid="link-public" />
              <ExternalLink size={14} className="text-[var(--muted)] shrink-0" aria-hidden />
              <a className="truncate flex-1 hover:text-[var(--accent)] hover:underline" href={/^https?:/i.test(l.url) ? l.url : undefined} title={l.url} target="_blank" rel="noopener noreferrer">
                {articleLinkTitle(l)}
              </a>
              <span className="text-xs text-[var(--muted)] whitespace-nowrap">Link</span>
              {!disabled ? <IconButton icon={X} label={`${articleLinkTitle(l)} entfernen`} size="sm" onPress={() => onLinksChange?.(links.filter((x) => x.id !== l.id))} tooltip={false} /> : null}
            </li>
          ))}
        </ul>
      ) : null}
      {/* „Datei auswählen“ fragt: neue hochladen oder vorhandene verknüpfen (15.12.2026) – kein eigener Link mehr */}
      <FileDrop onFiles={start} uploads={uploads} onCancel={cancel} isDisabled={!canUpload} compact hint="PDF, PNG, JPG, CSV oder XML hier ablegen" onLinkExisting={canLink ? () => setLinking(true) : undefined} />
      {canLink && linking ? <LinkExistingFile exclude={fileIds} onPick={(id) => onChange([...fileIds, id])} onClose={() => setLinking(false)} /> : null}
      {links && !disabled ? <AddLink onAdd={(l) => onLinksChange?.([...links, l])} /> : null}
      {error ? <p role="alert" className="mt-2 text-sm text-[var(--danger)]">{error}</p> : null}
    </SectionCard>
  );
}

/** „Link hinzufügen“ öffnet zwei Felder; neue Links sind für Kunden zuerst nicht sichtbar. */
function AddLink({ onAdd }: { onAdd: (l: ArticleLink) => void }) {
  const [draft, setDraft] = useState<{ title: string; url: string } | null>(null);
  const [error, setError] = useState('');
  if (!draft)
    return (
      <div className="mt-2">
        <Button size="sm" icon={ExternalLink} onPress={() => setDraft({ title: '', url: '' })} data-testid="link-add">
          Link hinzufügen
        </Button>
      </div>
    );
  const close = () => (setDraft(null), setError(''));
  const add = () => {
    const l: ArticleLink = { id: newId(), title: draft.title.trim(), url: articleLinkUrl(draft.url), public: false };
    const issue = articleLinkIssues([l])[0];
    if (issue) return setError(issue.message);
    onAdd(l);
    close();
  };
  return (
    <div
      className="mt-3 space-y-3"
      data-no-enter-save
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.preventDefault(), e.stopPropagation(), add());
        if (e.key === 'Escape') (e.stopPropagation(), close());
      }}
    >
      <TextField label="Adresse" required autoFocus value={draft.url} onChange={(url) => setDraft({ ...draft, url })} placeholder="https://…" error={error} data-testid="link-url" />
      <TextField label="Bezeichnung" value={draft.title} onChange={(t) => setDraft({ ...draft, title: t })} data-testid="link-title" />
      <div className="flex gap-2">
        <Button size="sm" onPress={close}>Abbrechen</Button>
        <Button size="sm" variant="primary" onPress={add} data-testid="link-save">Übernehmen</Button>
      </div>
    </div>
  );
}

/** Altversion: vorhandene Datei aus CMX Files verknüpfen (Suche nach Name); geöffnet über „Datei auswählen“. */
function LinkExistingFile({ exclude, onPick, onClose }: { exclude: string[]; onPick: (id: string) => void; onClose: () => void }) {
  const { api } = useApp();
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<FileRecord[]>([]);
  // Pfeiltasten wählen einen Treffer, Enter verknüpft ihn (15.12.2026)
  const [active, setActive] = useState(0);
  useEffect(() => setActive(0), [hits]);
  const pick = (f: FileRecord) => (onPick(f.id), onClose(), setQ(''));
  useEffect(() => {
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
  }, [api, q, exclude]);
  return (
    <div className="mt-2 space-y-1" data-testid="link-file">
      <input className="cmx-field h-9 min-h-9 w-full" placeholder="Datei suchen …" aria-label="Datei suchen" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation();
            onClose();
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
      <button type="button" className="text-xs text-[var(--muted)]" onClick={() => onClose()}>
        Schliessen
      </button>
    </div>
  );
}
