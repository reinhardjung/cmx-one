import type { ExportScope, RecordMeta, ResourceService } from '@cmx/contracts';
import { Button, FileDrop, notify, RadioGroup, StatusChip } from '@cmx/core';
import { useEffect, useState } from 'react';
import { useApp } from '../../app/context';
import { errorMessage } from '../../app/hooks';
import { packBackup, readBackup, runBackupImport, type ImportReport, type Prepared } from './backup';

/** Datensicherung je Modul (G37/G38): Herunterladen und Import-Bereich; gepackt und eingespielt wird in backup.ts */
export function useBackupExport() {
  const { api, session } = useApp();
  return async function exportBackup(resource: string, entity: string, svc: ResourceService<RecordMeta, unknown>, scope: ExportScope | undefined) {
    const r = await packBackup({ api, may: (x) => session.user.permissions.includes(x as never) }, resource, entity, svc, scope);
    const url = URL.createObjectURL(new Blob([r.zip as BlobPart], { type: 'application/zip' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = r.fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    return r;
  };
}

const MAX_LINES = 20;

/** Import-Bereich in der Seite (kein Dialog): ZIP ablegen → Vorschau mit Rückfrage zu vorhandenen → importieren. */
export function BackupImportPanel({ resource, perm, csvResource, initialFile, onDone, onClose }: { resource: string; perm: string; csvResource?: string; /** schon gewählte Datei, wird sofort gelesen */ initialFile?: File | null; onDone: () => void; onClose: () => void }) {
  const { api, session, refreshLookups } = useApp();
  const [prep, setPrep] = useState<Prepared | null>(null);
  const [mode, setMode] = useState<'overwrite' | 'skip'>('skip');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [report, setReport] = useState<ImportReport | null>(null);
  const may = (x: string) => session.user.permissions.includes(x as never);
  const canImport = may(`${perm}.import`);
  useEffect(() => {
    if (initialFile) void analyse(initialFile);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialFile]);

  async function analyse(file: File) {
    setErr('');
    setReport(null);
    setBusy(true);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (/\.csv$/i.test(file.name) && csvResource) {
        // Bisheriger CSV-Import (nur Kontakte, einzelne Spalten) bleibt möglich
        const r = await api.portability.importCsv(csvResource, new TextDecoder().decode(bytes));
        notify.success(`${r.created} angelegt, ${r.skipped} übersprungen`, r.errors.slice(0, 3).join(' · ') || undefined);
        onDone();
        onClose();
        return;
      }
      setPrep(await readBackup({ api, may }, resource, file.name, bytes));
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function run() {
    if (!prep) return;
    setBusy(true);
    setErr('');
    try {
      const r = await runBackupImport({ api, may }, resource, prep, mode);
      onDone();
      await refreshLookups().catch(() => undefined); // neue Auswahlwerte sind sofort wählbar
      if (r.errors.length) notify.error(`Import mit ${r.errors.length === 1 ? '1 Fehler' : `${r.errors.length} Fehlern`}`, r.summary);
      else notify.success('Import abgeschlossen', r.summary);
      if (r.errors.length || r.hints.length) {
        setPrep(null);
        setReport(r);
      } else onClose(); // G38: Bereich nach dem Import wieder ausblenden
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const deleted = prep?.existing.filter((x) => x.deleted).length ?? 0;
  return (
    <section className="cmx-card p-4 mb-4" aria-label="Datensicherung importieren" data-testid="import-panel">
      {report ? (
        <div className="mb-3 space-y-2 text-sm" role="status" data-testid="import-report">
          <p className="font-semibold">Import: {report.summary}</p>
          {report.errors.length ? (
            <div>
              <p className="text-[var(--danger)]">Nicht übernommen:</p>
              <ul className="list-disc pl-5">
                {report.errors.slice(0, MAX_LINES).map((x, i) => <li key={i}>{x}</li>)}
                {report.errors.length > MAX_LINES ? <li>und {report.errors.length - MAX_LINES} weitere</li> : null}
              </ul>
            </div>
          ) : null}
          {report.hints.map((x) => <p key={x}>{x}</p>)}
          <Button size="sm" onPress={onClose}>Schliessen</Button>
        </div>
      ) : null}
      {!prep ? (
        <FileDrop
          onFiles={(fs) => fs[0] && void analyse(fs[0])}
          multiple={false}
          accept={csvResource ? '.zip,.csv' : '.zip'}
          isDisabled={busy || !canImport}
          compact
          hint={canImport ? `Datensicherung (ZIP${csvResource ? ' oder CSV' : ''}) hier ablegen – vor dem Import wird angezeigt, was vorhanden ist` : 'Keine Berechtigung zum Importieren.'}
        />
      ) : (
        <div className="space-y-3" data-testid="import-preview">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-semibold">{prep.fileName}</span>
            <StatusChip tone="accent">{prep.records.length} Datensätze</StatusChip>
            <StatusChip tone="success">{prep.records.length - prep.existing.length} neu</StatusChip>
            {prep.existing.length ? <StatusChip tone="warning">{prep.existing.length} bereits vorhanden{deleted ? ` (davon ${deleted} im Papierkorb)` : ''}</StatusChip> : null}
            {prep.files.length ? <StatusChip tone="neutral">{prep.files.filter((f) => f.data).length} Dateien</StatusChip> : null}
          </div>
          {prep.existing.length ? (
            <>
              <p className="text-sm text-[var(--muted)]">
                Vorhanden: {prep.existing.slice(0, 5).map((x) => x.title).join(', ')}
                {prep.existing.length > 5 ? ` und ${prep.existing.length - 5} weitere` : ''}
              </p>
              <RadioGroup
                label="Wie soll mit den vorhandenen Datensätzen verfahren werden?"
                value={mode}
                onChange={(v) => setMode(v)}
                options={[
                  { value: 'skip', label: 'Überspringen (unverändert lassen)' },
                  { value: 'overwrite', label: 'Mit der Sicherung überschreiben' },
                ]}
              />
            </>
          ) : null}
          <div className="flex gap-2">
            <Button variant="primary" onPress={() => void run()} isPending={busy} data-testid="import-run">
              Importieren
            </Button>
            <Button onPress={() => (setPrep(null), onClose())}>Abbrechen</Button>
          </div>
        </div>
      )}
      {err ? (
        <p role="alert" className="mt-2 text-sm text-[var(--danger)]" data-testid="import-error">
          {err}
        </p>
      ) : null}
    </section>
  );
}
