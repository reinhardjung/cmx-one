import { dataGroups, type SystemDataImportResult, type SystemDataSummary } from '@cmx/contracts';
import { AlertTriangle, BarList, Button, cx, Dialog, Download, ErrorState, formatBytes, LoadingState, notify, PageHeader, SectionCard, TextField, TileCard, Trash2, Upload } from '@cmx/core';
import { useRef, useState, type DragEvent } from 'react';
import { useApp } from '../../app/context';
import { errorMessage, useLoad } from '../../app/hooks';
import { DashboardSettingsButton } from '../../app/dashboard-config';
import { href, navigate } from '../../app/router';
import { KpiTiles } from '../shared/ModuleOverview';

/**
 * System → Daten (Entscheid 15.12.2026, nur Administration): alle Arbeitsdaten als eine ZIP-Datei sichern (inkl.
 * Bilder und Dateien), alles löschen und eine ZIP-Datei wieder einspielen – zum Wechsel zwischen echten Daten
 * und Demo-Daten auf derselben Installation. Benutzer, Rechte, Einstellungen und Tresore bleiben immer erhalten.
 */
const CONFIRM = 'ALLES LÖSCHEN';
const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');
const isZip = (f: File) => /\.zip$/i.test(f.name) || f.type === 'application/zip' || f.type === 'application/x-zip-compressed';

export function SystemDataPage() {
  const { api } = useApp();
  const { value, status, error, reload } = useLoad<SystemDataSummary>(() => api.systemData.summary(), [api]);
  const [busy, setBusy] = useState<'export' | 'delete' | 'import' | null>(null);
  const [askDelete, setAskDelete] = useState(false);
  const [typed, setTyped] = useState('');
  const [pending, setPending] = useState<File | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [last, setLast] = useState<SystemDataImportResult | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);

  /** Auswahl oder Ablage auf der Import-Kachel: nur ZIP-Dateien, danach Rückfrage Ersetzen/Ergänzen */
  const choose = (f: File | undefined) => {
    if (!f) return;
    if (!isZip(f)) {
      notify.error('Keine ZIP-Datei', `${f.name} kann nicht importiert werden. Bitte eine ZIP-Datei aus dem Export verwenden.`);
      return;
    }
    setPending(f);
  };

  const exportZip = async () => {
    setBusy('export');
    try {
      const { fileName, blob } = await api.systemData.exportZip();
      const url = URL.createObjectURL(blob);
      const a = Object.assign(document.createElement('a'), { href: url, download: fileName });
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      notify.success('Export erstellt', `${fileName} · ${formatBytes(blob.size)}`);
    } catch (e) {
      notify.error('Export nicht möglich', errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const deleteAll = async () => {
    setBusy('delete');
    try {
      const r = await api.systemData.deleteAll(typed);
      notify.success('Alle Daten gelöscht', `${r.deleted} Datensätze entfernt. Benutzer und Einstellungen sind erhalten.`);
      setAskDelete(false);
      setTyped('');
      reload();
    } catch (e) {
      notify.error('Löschen nicht möglich', errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const importZip = async (mode: 'replace' | 'merge') => {
    if (!pending) return;
    setBusy('import');
    setProgress(0);
    try {
      const r = await api.systemData.importZip(pending, mode, setProgress);
      setLast(r);
      setPending(null);
      notify.success('Daten eingespielt', `${r.rows} Datensätze, ${r.files} Dateien${r.skippedTables.length ? ` · ${r.skippedTables.length} Bereiche übersprungen` : ''}`);
      reload();
    } catch (e) {
      notify.error('Import nicht möglich', errorMessage(e));
    } finally {
      setBusy(null);
      setProgress(null);
    }
  };

  const groups = value ? dataGroups(value.counts) : [];
  return (
    <div data-testid="page-system-data" className="space-y-4">
      <PageHeader title="Daten" iconSlot={<DashboardSettingsButton rootId="system-data" />} subtitle="Alle Arbeitsdaten sichern, löschen und wieder einspielen – z. B. zum Wechsel zwischen echten Daten und Demo-Daten." />
      {status === 'loading' ? <LoadingState rows={2} /> : null}
      {status === 'error' ? <ErrorState title="Übersicht nicht verfügbar" message={error ?? ''} onRetry={reload} /> : null}
      {status === 'ready' && value ? (
        <KpiTiles
          scope="system-data"
          label="Daten"
          items={[
            {
              key: 'rows',
              label: 'Datensätze',
              card: (
                <TileCard title="Datensätze" hint={`${groups.reduce((n, g) => n + g.rows, 0).toLocaleString('de-CH')} insgesamt`} testId="sysdata-tile-rows">
                  <BarList items={groups.map((g) => ({ key: g.name, name: g.name, value: g.rows, text: g.rows.toLocaleString('de-CH') }))} />
                </TileCard>
              ),
            },
            { key: 'files', label: 'Dateien', value: value.files.toLocaleString('de-CH'), hint: formatBytes(value.fileBytes), testId: 'sysdata-tile-files', onPress: () => navigate(href('files', 'business')) },
            { key: 'contacts', label: 'Kontakte', value: (value.counts.contact ?? 0).toLocaleString('de-CH'), hint: 'im aktuellen Datenbestand', testId: 'sysdata-tile-contacts', onPress: () => navigate(href('contacts', 'start')) },
          ]}
        />
      ) : null}
      <div className="grid gap-4 lg:grid-cols-3">
        <SectionCard title="Exportieren" icon={Download}>
          <p className="text-sm text-[var(--muted)]">Lädt alle aktuellen Daten als eine ZIP-Datei herunter – mit Bildern, Dokumenten und Dateien. Bewahre sie gut auf: Sie enthält alle Kunden- und Geschäftsdaten.</p>
          <Button className="mt-4" variant="primary" icon={Download} onPress={() => void exportZip()} isPending={busy === 'export'} isDisabled={!!busy} data-testid="sysdata-export">
            ZIP herunterladen
          </Button>
        </SectionCard>
        <div
          data-testid="sysdata-import-drop"
          data-drop-over={over || undefined}
          onDragOver={(e) => {
            if (busy || !hasFiles(e)) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = 'copy';
            setOver(true);
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
          }}
          onDrop={(e) => {
            if (busy || !hasFiles(e)) return;
            e.preventDefault();
            setOver(false);
            choose(e.dataTransfer.files?.[0]);
          }}
        >
        <SectionCard title="Importieren" icon={Upload} className={cx('h-full transition-shadow', over && 'ring-2 ring-[var(--accent)] bg-[var(--accent-soft)]')}>
          <p className="text-sm text-[var(--muted)]">Spielt eine ZIP-Datei aus diesem Bereich ein – auswählen oder einfach auf diese Kachel ziehen. Vor dem Import wirst Du gefragt, ob alles ersetzt oder nur ergänzt werden soll.</p>
          <input
            ref={input}
            type="file"
            accept=".zip,application/zip"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              choose(f);
            }}
            data-testid="sysdata-file"
          />
          <Button className="mt-4" icon={Upload} onPress={() => input.current?.click()} isPending={busy === 'import'} isDisabled={!!busy} data-testid="sysdata-import">
            {progress !== null ? `Wird hochgeladen … ${progress} %` : 'ZIP-Datei wählen'}
          </Button>
          {last ? (
            <p className="mt-3 text-xs text-[var(--muted)]" data-testid="sysdata-last">
              Zuletzt: {last.mode === 'replace' ? 'alles ersetzt' : 'ergänzt'} · {last.rows} Datensätze · {last.files} Dateien
              {last.errors.length ? ` · Hinweise: ${last.errors.join(' · ')}` : ''}
            </p>
          ) : null}
        </SectionCard>
        </div>
        <SectionCard title="Alle Daten löschen" icon={Trash2}>
          <p className="text-sm text-[var(--muted)]">Entfernt alle Arbeitsdaten (Kontakte, Belege, Projekte, Server, Dateien …). Benutzer, Rechte, Einstellungen und Tresore bleiben. Vorher exportieren!</p>
          <Button className="mt-4" variant="danger-soft" icon={Trash2} onPress={() => setAskDelete(true)} isDisabled={!!busy} data-testid="sysdata-delete">
            Alles löschen …
          </Button>
        </SectionCard>
      </div>

      <Dialog
        open={askDelete}
        onClose={() => (setAskDelete(false), setTyped(''))}
        title="Alle Daten löschen?"
        description="Das kann nicht rückgängig gemacht werden – ausser mit einer zuvor exportierten ZIP-Datei."
        testId="sysdata-delete-dialog"
        footer={
          <>
            <Button onPress={() => (setAskDelete(false), setTyped(''))}>Abbrechen</Button>
            <Button variant="danger" icon={Trash2} onPress={() => void deleteAll()} isPending={busy === 'delete'} isDisabled={typed !== CONFIRM} data-testid="sysdata-delete-confirm">
              Endgültig löschen
            </Button>
          </>
        }
      >
        {/* Klick auf das Bestätigungswort übernimmt es ins Feld (17.12.2026) */}
        <TextField label={<>Zur Bestätigung „<button type="button" tabIndex={-1} className="font-semibold hover:text-[var(--accent)] cursor-pointer" title="In das Feld übernehmen" onClick={(e) => (e.preventDefault(), setTyped(CONFIRM))}>{CONFIRM}</button>“ eingeben</>} value={typed} onChange={setTyped} data-testid="sysdata-delete-input" />
      </Dialog>

      <Dialog
        open={!!pending}
        onClose={() => busy !== 'import' && setPending(null)}
        title="Wie soll importiert werden?"
        description={pending ? `${pending.name} · ${formatBytes(pending.size)}` : undefined}
        testId="sysdata-import-dialog"
        footer={
          <>
            <Button onPress={() => setPending(null)} isDisabled={busy === 'import'}>
              Abbrechen
            </Button>
            <Button icon={Upload} onPress={() => void importZip('merge')} isPending={busy === 'import'} isDisabled={!!busy} data-testid="sysdata-import-merge">
              Ergänzen
            </Button>
            <Button variant="danger" icon={AlertTriangle} onPress={() => void importZip('replace')} isPending={busy === 'import'} isDisabled={!!busy} data-testid="sysdata-import-replace">
              Alles löschen und ersetzen
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-sm">
          <p>
            <b>Alles löschen und ersetzen:</b> Die aktuellen Daten werden vollständig gelöscht, danach wird der Inhalt der ZIP-Datei eingespielt. Gut für den Wechsel zwischen echten Daten und Demo-Daten.
          </p>
          <p>
            <b>Ergänzen:</b> Bestehende Daten bleiben; nur Datensätze, die es noch nicht gibt, werden hinzugefügt.
          </p>
          <p className="text-[var(--muted)]">Tipp: Vor „Ersetzen“ die aktuellen Daten exportieren.</p>
        </div>
      </Dialog>
    </div>
  );
}
