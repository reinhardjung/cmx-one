import { ORIGINAL_RECEIPT_MIME, type FileRecord, type ReceiptIntake } from '@cmx/contracts';
import { Button, FileText, formatBytes, IconButton, notify, SectionCard, Trash2, Upload, useFormat } from '@cmx/core';
import { useEffect, useRef, useState } from 'react';
import { useApp } from '../../app/context';
import { errorMessage } from '../../app/hooks';

/**
 * Altversion „Originalbeleg“: beim Fremdbeleg genau eine PDF-, PNG- oder JPEG-Datei des erhaltenen Belegs.
 * Die Datei liegt in der Ablage „Business“ und ist mit dem Beleg verknüpft.
 */
export function ReceiptOriginal({ intake, fileId, receiptId, onChange, disabled, error }: { intake?: ReceiptIntake | null; fileId: string | null; receiptId: string | null; onChange: (id: string | null) => void; disabled?: boolean; error?: string }) {
  const { api } = useApp();
  const fmt = useFormat();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<FileRecord | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!fileId) return setFile(null);
    api.files.get(fileId).then(setFile, () => setFile(null));
  }, [api, fileId]);

  const pick = async (f: File | undefined) => {
    if (!f) return;
    if (!(ORIGINAL_RECEIPT_MIME as readonly string[]).includes(f.type)) return notify.error('Originalbeleg nicht übernommen', 'Bitte eine PDF-, PNG- oder JPEG-Datei wählen.');
    setBusy(true);
    try {
      const rec = await api.files.upload(f, { area: 'business', links: receiptId ? [`receipt:${receiptId}`] : [] });
      onChange(rec.id);
      notify.info('Originalbeleg hochgeladen', 'Wird mit dem Beleg gespeichert.');
    } catch (e) {
      notify.error('Upload fehlgeschlagen', errorMessage(e));
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  };
  const open = async () => {
    if (!file) return;
    try {
      const blob = await api.files.content(file.id);
      window.open(URL.createObjectURL(blob), '_blank', 'noopener');
    } catch (e) {
      notify.error('Original nicht verfügbar', errorMessage(e));
    }
  };

  return (
    <SectionCard title="Originalbeleg" icon={FileText}>
      <input ref={input} hidden type="file" accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg" aria-label="Originalbeleg auswählen" onChange={(e) => void pick(e.target.files?.[0])} data-testid="original-input" />
      {fileId && file ? (
        <div className="flex items-center gap-2 text-sm" data-testid="original-file">
          <FileText size={16} className="text-[var(--accent)] shrink-0" aria-hidden />
          <button type="button" className="font-medium truncate hover:underline text-left" onClick={() => void open()}>
            {file.name}
          </button>
          <span className="text-xs text-[var(--muted)]">{formatBytes(file.sizeBytes)}</span>
          {!disabled ? <IconButton icon={Trash2} size="sm" variant="ghost" label="Originalbeleg entfernen" onPress={() => onChange(null)} tooltip={false} /> : null}
        </div>
      ) : (
        <>
          <p className="text-sm text-[var(--muted)] mb-2">Den erhaltenen Beleg als PDF, PNG oder JPEG anhängen.</p>
          {!disabled ? (
            <Button size="sm" icon={Upload} isPending={busy} onPress={() => input.current?.click()} data-testid="original-add">
              Original hochladen
            </Button>
          ) : null}
        </>
      )}
      {intake ? (
        <p className="mt-2 text-xs text-[var(--muted)] break-words" data-testid="original-source">
          Per E-Mail am {fmt.date(intake.receivedAt)} von {intake.sender || 'unbekannt'}
          {intake.externalNumber ? <span className="block">Nummer des Lieferanten: {intake.externalNumber}</span> : null}
        </p>
      ) : null}
      {error ? <p className="mt-2 text-sm text-[var(--danger)]">{error}</p> : null}
    </SectionCard>
  );
}
