import type { BackupOverview } from '@cmx/contracts';
import { Button, ErrorState, formatBytes, LoadingState, notify, PageHeader, RefreshCw, SimulatedBadge, StatusChip, useFormat } from '@cmx/core';
import { useState } from 'react';
import { useApp, useCan } from '../../app/context';
import { errorMessage, useLoad } from '../../app/hooks';

/**
 * Backup (Referenz INCONSISTENT: „Failed to fetch“). Erwartetes Verhalten: verständlicher Fehlerzustand mit Wiederholen,
 * sonst Übersicht der Sicherungen. Kopia-Anbindung ist bis Phase 6 simuliert.
 */
export function BackupPage() {
  const { api } = useApp();
  const can = useCan();
  const fmt = useFormat();
  const { value, setValue, status, error, reload } = useLoad<BackupOverview>(() => api.backup.overview(), [api]);
  const [busy, setBusy] = useState(false);
  return (
    <div data-testid="page-backup">
      <PageHeader title="Backup" subtitle="Kopia · Verschlüsselte Sicherungen auf Deinem S3-Speicher." badge={<SimulatedBadge />} />
      {status === 'loading' ? <LoadingState rows={3} /> : null}
      {status === 'error' ? <ErrorState title="Sicherungsdienst nicht erreichbar" message={`${error} Bestehende Sicherungen sind davon nicht betroffen.`} onRetry={reload} /> : null}
      {status === 'ready' && value ? (
        <div className="space-y-4">
          <div className="cmx-card p-5 flex flex-wrap items-center justify-between gap-4">
            <div>
              <div className="text-sm text-[var(--muted)]">Repository</div>
              <div className="font-semibold">{value.repository}</div>
              <div className="text-sm text-[var(--muted)] mt-1">Letzte Sicherung: {fmt.dateTime(value.lastRunAt)}</div>
            </div>
            <Button
              variant="primary"
              icon={RefreshCw}
              isPending={busy}
              isDisabled={!can('backup.manage')}
              onPress={async () => {
                setBusy(true);
                try {
                  setValue(await api.backup.runNow());
                  notify.success('Sicherung abgeschlossen (simuliert)');
                } catch (e) {
                  notify.error('Sicherung fehlgeschlagen', errorMessage(e));
                } finally {
                  setBusy(false);
                }
              }}
            >
              Jetzt sichern
            </Button>
          </div>
          <div className="cmx-card overflow-hidden">
            <table className="cmx-table" aria-label="Sicherungen">
              <thead>
                <tr>
                  <th>Zeitpunkt</th>
                  <th>Quelle</th>
                  <th>Grösse</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {value.snapshots.map((s) => (
                  <tr key={s.id}>
                    <td className="cmx-primary-cell">{fmt.dateTime(s.at)}</td>
                    <td>{s.source}</td>
                    <td>{s.status === 'ok' ? formatBytes(s.sizeBytes) : '–'}</td>
                    <td>{s.status === 'ok' ? <StatusChip tone="success">Erfolgreich</StatusChip> : <StatusChip tone="danger">Fehlgeschlagen</StatusChip>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-[var(--muted)]">Wiederherstellung wird in Phase 7 umgesetzt und muss dort tatsächlich getestet werden.</p>
        </div>
      ) : null}
    </div>
  );
}
