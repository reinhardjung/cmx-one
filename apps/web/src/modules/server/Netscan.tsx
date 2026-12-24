import { NETSCAN_COMMAND, NETSCAN_URL, NETSCAN_VERSION, type NetscanReport } from '@cmx/contracts';
import { Download, EmptyState, ErrorState, FileDrop, FileText, IconButton, LoadingState, Network, notify, PageHeader, SectionCard, Terminal, Upload, useFormat } from '@cmx/core';
import { useState } from 'react';
import { useApp, useCan } from '../../app/context';
import { errorMessage, useLoad } from '../../app/hooks';
import { CopyRow } from '../files/WebDavAccess';
import { saveBlob } from '../files/FileContent';

/**
 * NetScan (Reiny 24.12.2026, Regel 124): Skript auf dem Mac im Netz des Kunden laufen lassen, Ergebnisdatei hier
 * hochladen, PDF erhalten. Gegenstück zu WebScan, das von aussen prüft.
 */
export function NetscanPage() {
  const { api } = useApp();
  const can = useCan();
  const fmt = useFormat();
  const { value: reports, status, error, reload } = useLoad<NetscanReport[]>(() => api.netscan.reports(), [api]);
  const [busy, setBusy] = useState(false);

  const download = async (f: { id: string; name: string }) => {
    try {
      saveBlob(await api.files.content(f.id), f.name);
    } catch (e) {
      notify.error('Download fehlgeschlagen', errorMessage(e));
    }
  };
  const create = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    try {
      const r = await api.netscan.create(file);
      notify.success('Bericht erstellt', `${r.devices} Geräte, ${r.findings} Hinweise.`);
      reload();
      await download({ id: r.fileId, name: r.name });
    } catch (e) {
      notify.error('Bericht nicht erstellt', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4" data-testid="page-netscan">
      <PageHeader title="NetScan" icon={Network} subtitle="Netzwerk eines Kunden von innen prüfen. Das Ergebnis ist ein Bericht als PDF." />
      <div className="grid gap-4 lg:grid-cols-2">
        <SectionCard title="1. Im Netz des Kunden scannen" icon={Terminal}>
          <div className="space-y-3">
            <p className="text-sm text-[var(--muted)]">Auf dem Mac das Programm Terminal öffnen und diese Zeile einfügen. Sie lädt das Skript (Version {NETSCAN_VERSION}) und startet es. Nach etwa drei Minuten liegt eine ZIP-Datei auf dem Schreibtisch.</p>
            <CopyRow label="Mac (auch Linux)" value={NETSCAN_COMMAND} testId="netscan-command" />
            <a className="inline-flex items-center gap-1.5 text-sm text-[var(--accent)] hover:underline" href={NETSCAN_URL} data-testid="netscan-download">
              <Download size={16} aria-hidden /> Nur das Skript herunterladen
            </a>
          </div>
        </SectionCard>
        <SectionCard title="2. Ergebnis hochladen" icon={Upload}>
          <FileDrop
            onFiles={(f) => void create(f[0])}
            accept=".zip,.json,application/zip,application/json"
            multiple={false}
            isDisabled={busy || !can('files.write')}
            hint={busy ? 'Bericht wird erstellt …' : 'ZIP-Datei von NetScan hier ablegen'}
          />
        </SectionCard>
      </div>
      <SectionCard title="Berichte" icon={FileText}>
        {status === 'loading' ? (
          <LoadingState />
        ) : status === 'error' ? (
          <ErrorState message={error} onRetry={reload} />
        ) : reports?.length ? (
          <ul className="divide-y divide-[var(--separator)] text-sm">
            {reports.map((r) => (
              <li key={r.id} className="py-2 flex items-center gap-2" data-testid="netscan-report">
                <div className="flex-1 min-w-0">
                  <div className="font-medium break-words">{r.name.replace(/\.pdf$/i, '')}</div>
                  <div className="text-xs text-[var(--muted)]">Erstellt {fmt.dateTime(r.createdAt)}</div>
                </div>
                <IconButton icon={FileText} label="Bericht (PDF) herunterladen" size="sm" onPress={() => void download(r)} data-testid="netscan-pdf" />
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState title="Noch keine Berichte" />
        )}
      </SectionCard>
    </div>
  );
}
