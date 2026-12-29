import { detectCsvSeparator, parseCsv } from '@cmx/contracts';
import { Button, FileDrop, notify, RadioGroup, SelectField, StatusChip } from '@cmx/core';
import { useMemo, useState } from 'react';
import { useApp } from '../../app/context';
import { errorMessage } from '../../app/hooks';
import { BackupImportPanel } from '../shared/DataBackup';
import { invalidateContactCache } from '../shared/fields';
import { autoMap, csvRowToDraft, CSV_TARGETS, vcardToDrafts, type CsvTarget, type ImportDraft } from './contactImport';

type Sep = ',' | ';' | '\t';
const SEPS: { value: Sep; label: string }[] = [
  { value: ',', label: 'Komma' },
  { value: ';', label: 'Semikolon' },
  { value: '\t', label: 'Tabulator' },
];

/**
 * Kontakte importieren (Altversion „ContactImport“): CSV mit Feldzuordnung und Trennzeichen, vCard (auch mehrere
 * Karten, eingebettete Bilder) oder CMX-Datensicherung (ZIP). Vor dem Import zeigt die Vorschau, was angelegt wird.
 */
export function ContactImportPanel({ onDone, onClose }: { onDone: () => void; onClose: () => void }) {
  const { api, session, lookups, refreshLookups, settings } = useApp();
  const canImport = session.user.permissions.includes('contacts.import' as never);
  const [format, setFormat] = useState<'csv' | 'backup'>('csv');
  const [zip, setZip] = useState<File | null>(null);
  const [file, setFile] = useState<{ name: string; text: string; kind: 'csv' | 'vcard' } | null>(null);
  const [sep, setSep] = useState<Sep>(',');
  const [map, setMap] = useState<CsvTarget[]>([]);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [err, setErr] = useState('');
  const ctx = { userId: session.user.id, lookups, defaultCountry: settings.defaultCountries[0]?.code ?? 'CH' };

  const rows = useMemo(() => (file?.kind === 'csv' ? parseCsv(file.text, sep) : []), [file, sep]);
  const headers = rows[0] ?? [];
  const drafts: ImportDraft[] = useMemo(() => {
    if (!file) return [];
    if (file.kind === 'vcard') return vcardToDrafts(file.text, ctx);
    return rows.slice(1).map((r) => csvRowToDraft(r, map, ctx)).filter((d): d is ImportDraft => !!d);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file, rows, map, lookups]);

  async function pick(files: File[]) {
    const f = files[0];
    if (!f) return;
    setErr('');
    const buf = new Uint8Array(await f.arrayBuffer());
    // Datensicherung im falschen Reiter abgelegt: gleich dort weitermachen
    if (/\.zip$/i.test(f.name) || (buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 3 && buf[3] === 4)) {
      setZip(f);
      setFormat('backup');
      return;
    }
    let text: string;
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(buf);
    } catch {
      return setErr('Die Datei konnte nicht als UTF-8 gelesen werden.');
    }
    const isVcard = /\.vc(f|ard)$/i.test(f.name) || /^\s*BEGIN:VCARD/i.test(text);
    if (!isVcard && !/\.(csv|txt)$/i.test(f.name)) return setErr('Bitte eine CSV- oder vCard-Datei wählen.');
    if (isVcard) {
      setFile({ name: f.name, text, kind: 'vcard' });
      return;
    }
    const s = detectCsvSeparator(text) as Sep;
    setSep(s);
    setMap(autoMap(parseCsv(text, s)[0] ?? []));
    setFile({ name: f.name, text, kind: 'csv' });
  }

  async function run() {
    setBusy(true);
    setErr('');
    const failures: string[] = [];
    let created = 0;
    setProgress({ done: 0, total: drafts.length });
    for (const [i, d] of drafts.entries()) {
      try {
        const data = { ...d.input };
        if (d.photo) {
          const bytes = Uint8Array.from(atob(d.photo.base64), (c) => c.charCodeAt(0));
          const ext = d.photo.mime.split('/')[1] ?? 'jpg';
          const rec = await api.files.upload(new File([bytes], `${d.name || 'kontakt'}.${ext}`, { type: d.photo.mime }), { area: 'images' });
          data.photoFileId = rec.id;
        }
        await api.contacts.save({ data, pendingLookups: d.pending });
        invalidateContactCache();
        created++;
      } catch (e) {
        failures.push(`${d.name}: ${errorMessage(e)}`);
      }
      setProgress({ done: i + 1, total: drafts.length });
    }
    setBusy(false);
    setProgress(null);
    await refreshLookups();
    if (failures.length) {
      setErr(failures.slice(0, 5).join(' · ') + (failures.length > 5 ? ` … (${failures.length - 5} weitere)` : ''));
      notify.error(`${created} importiert, ${failures.length} fehlgeschlagen`);
    } else {
      notify.success(`${created} Kontakte importiert`);
      setFile(null);
      onClose();
    }
    onDone();
  }

  if (!canImport) return <p className="cmx-card p-4 mb-4 text-sm text-[var(--muted)]">Du hast keine Berechtigung zum Importieren.</p>;

  return (
    <section className="cmx-card p-4 mb-4 space-y-3" aria-label="Kontakte importieren" data-testid="contact-import">
      <div className="flex flex-wrap items-center gap-3">
        <h3 className="font-semibold mr-auto">Kontakte importieren</h3>
        <RadioGroup<'csv' | 'backup'>
          label={<span className="sr-only">Importformat</span>}
          orientation="horizontal"
          value={format}
          onChange={(v) => (setFormat(v), setFile(null), setZip(null), setErr(''))}
          options={[
            { value: 'csv', label: 'CSV oder vCard' },
            { value: 'backup', label: 'Datensicherung (ZIP)' },
          ]}
        />
      </div>
      {format === 'backup' ? (
        <BackupImportPanel resource="contacts" perm="contacts" initialFile={zip} onDone={onDone} onClose={onClose} />
      ) : !file ? (
        <FileDrop onFiles={(f) => void pick(f)} accept=".csv,.txt,.vcf,.vcard,.zip" multiple={false} hint="CSV- oder vCard-Datei hier ablegen – vor dem Import siehst Du die Zuordnung und Vorschau" />
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <StatusChip tone="accent">{file.kind === 'vcard' ? 'vCard' : 'CSV'}</StatusChip>
            <span className="font-medium">{file.name}</span>
            <span className="text-[var(--muted)]">{drafts.length === 1 ? '1 Kontakt erkannt' : `${drafts.length} Kontakte erkannt`}</span>
            <span className="flex-1" />
            {file.kind === 'csv' ? (
              <SelectField
                aria-label="CSV-Trennzeichen"
                label="Trennzeichen"
                value={sep}
                onChange={(v) => {
                  if (!v) return;
                  setSep(v as Sep);
                  setMap(autoMap(parseCsv(file.text, v)[0] ?? []));
                }}
                options={SEPS}
                className="w-40"
                data-testid="import-separator"
              />
            ) : null}
          </div>
          {file.kind === 'csv' ? (
            <div className="rounded-xl border border-[var(--border)] overflow-hidden" data-testid="import-mapping">
              <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,220px)] gap-3 px-3 py-2 text-xs font-semibold text-[var(--muted)] bg-[var(--surface-secondary)]">
                <span>Spalte in der Datei</span>
                <span>Beispiel</span>
                <span>Feld in CMX</span>
              </div>
              {headers.map((h, i) => (
                <div key={i} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,220px)] gap-3 px-3 py-1.5 items-center border-t border-[var(--separator)] text-sm">
                  <span className="truncate font-medium">{h || `Spalte ${i + 1}`}</span>
                  <span className="truncate text-[var(--muted)]">{rows[1]?.[i] ?? ''}</span>
                  <SelectField
                    aria-label={`Feld für ${h || `Spalte ${i + 1}`}`}
                    value={map[i] ?? 'skip'}
                    onChange={(v) => v && setMap((m) => m.map((x, j) => (j === i ? (v as CsvTarget) : x)))}
                    options={CSV_TARGETS.map((t) => ({ value: t.value, label: t.label }))}
                    data-testid={`import-map-${i}`}
                  />
                </div>
              ))}
            </div>
          ) : (
            <ul className="text-sm rounded-xl border border-[var(--border)] divide-y divide-[var(--separator)]" data-testid="contact-import-preview">
              {drafts.slice(0, 8).map((d, i) => (
                <li key={i} className="px-3 py-1.5 flex gap-3">
                  <span className="font-medium">{d.name}</span>
                  <span className="text-[var(--muted)] truncate">{d.email}</span>
                  {d.photo ? <StatusChip tone="neutral">mit Bild</StatusChip> : null}
                </li>
              ))}
              {drafts.length > 8 ? <li className="px-3 py-1.5 text-[var(--muted)]">… und {drafts.length - 8} weitere</li> : null}
            </ul>
          )}
          <div className="flex flex-wrap items-center gap-2">
            {progress ? <span className="text-sm text-[var(--muted)] mr-auto">{progress.done} von {progress.total} importiert …</span> : <span className="mr-auto" />}
            <Button onPress={() => (setFile(null), setErr(''))} isDisabled={busy}>
              Andere Datei
            </Button>
            <Button variant="primary" onPress={() => void run()} isPending={busy} isDisabled={!drafts.length} data-testid="contact-import-run">
              {drafts.length === 1 ? '1 Kontakt importieren' : `${drafts.length} Kontakte importieren`}
            </Button>
          </div>
        </div>
      )}
      {err ? (
        <p role="alert" className="text-sm text-[var(--danger)]" data-testid="contact-import-error">
          {err}
        </p>
      ) : null}
    </section>
  );
}
