import type { FileArea, FileRecord } from '@cmx/contracts';
import { FileDrop, FileText, formatBytes, IconButton, SectionCard, X, type UploadItem } from '@cmx/core';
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
    </SectionCard>
  );
}
