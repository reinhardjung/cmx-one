import { normalizeLookupLabel, parseCsv, readZip, recordsToTables, tablesToRecords, toCsv, toPortableLookups, usedLookups, writeZip, type ExportScope, type FileRecord, type ListQuery, type ListResult, type PortableLookup, type RecordMeta, type ResourceService } from '@cmx/contracts';
import { Button, FileDrop, notify, RadioGroup, StatusChip } from '@cmx/core';
import { useState } from 'react';
import { useApp } from '../../app/context';
import { errorMessage } from '../../app/hooks';

/**
 * Datensicherung je Modul (G37/G38): ZIP mit Haupttabelle, Teiltabellen und verknüpften Dateien.
 * Aufbau:  manifest.csv · <ressource>.csv · <ressource>.<teil>.csv · lookups.csv · files.csv · files/<id>/<name>
 * lookups.csv: Namen der verwendeten Auswahlwerte, damit die Datei auch auf einem anderen CMX One passt.
 * Gepackt und entpackt wird im Browser; der Server prüft Rechte, Validierung und schreibt mit Audit.
 */

const enc = new TextEncoder();
const dec = new TextDecoder();
const FORMAT = 'cmx-backup-1';

/** Datei-IDs, die ein Datensatz referenziert (Bilder, Anhänge). */
function referencedFileIds(rec: Record<string, unknown>): string[] {
  const out: string[] = [];
  const walk = (v: unknown, key: string) => {
    if (typeof v === 'string' && (key === 'imageFileId' || key === 'fileId')) out.push(v);
    else if (Array.isArray(v)) v.forEach((x) => (key === 'fileIds' && typeof x === 'string' ? out.push(x) : walk(x, key)));
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, k);
  };
  walk(rec, '');
  return out;
}

const safeName = (n: string) => n.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 120) || 'datei';

/** Alle Seiten einer Liste: Der Server liefert höchstens 1000 Datensätze je Anfrage, auch wenn mehr verlangt sind */
export async function listAll<T extends { id: string }>(svc: { list(q: ListQuery): Promise<ListResult<T>> }, query: Partial<ListQuery>): Promise<T[]> {
  const out = new Map<string, T>();
  for (let page = 1; ; page++) {
    const r = await svc.list({ ...query, page, pageSize: 1000 });
    for (const x of r.items) out.set(x.id, x);
    if (!r.items.length || page * 1000 >= r.total) return [...out.values()];
  }
}

export function useBackupExport() {
  const { api } = useApp();
  return async function exportBackup(resource: string, entity: string, svc: ResourceService<RecordMeta, unknown>, scope: ExportScope | undefined): Promise<{ fileName: string; count: number; missingFiles: number }> {
    // Umfang G34: markierte → gefiltert → alle (inkl. Archiv)
    const query = scope && 'query' in scope ? scope.query : { includeArchived: true };
    let records = (await listAll(svc, query)) as unknown as Record<string, unknown>[];
    if (scope && 'ids' in scope) {
      const want = new Set(scope.ids);
      const all = (await listAll(svc, { includeArchived: true })) as unknown as Record<string, unknown>[];
      records = all.filter((r) => want.has(String(r.id)));
    }
    records = JSON.parse(JSON.stringify(records)) as Record<string, unknown>[];

    // Verknüpfte Dateien: referenzierte IDs und Dateien mit Verknüpfung „<entity>:<id>“
    const ids = new Set(records.map((r) => String(r.id)));
    const fileIds = new Set(records.flatMap(referencedFileIds));
    let fileRecs: FileRecord[] = [];
    try {
      const allFiles = await listAll(api.files, { includeArchived: true });
      fileRecs = allFiles.filter((f) => fileIds.has(f.id) || f.links.some((l) => l.startsWith(`${entity}:`) && ids.has(l.slice(entity.length + 1))));
    } catch {
      fileRecs = []; // ohne Leserecht auf Dateien: nur Datensätze sichern
    }
    const entries: { name: string; data: Uint8Array }[] = [];
    let missingFiles = 0;
    for (const f of fileRecs) {
      try {
        const blob = await api.files.content(f.id);
        entries.push({ name: `files/${f.id}/${safeName(f.name)}`, data: new Uint8Array(await blob.arrayBuffer()) });
      } catch {
        missingFiles++;
      }
    }
    const tables = recordsToTables(resource, records as never);
    const fileTables = fileRecs.length ? recordsToTables('files', JSON.parse(JSON.stringify(fileRecs)) as never, ['previewUrl']) : [];
    const [values, times] = await Promise.all([api.lookups.all(), api.slaTimes.list()]);
    const lookups = usedLookups([records, fileRecs], toPortableLookups(values, times));
    const lookupTables = lookups.length ? recordsToTables('lookups', lookups.map((l) => ({ ...l, slaTimes: l.slaTimes ? JSON.stringify(l.slaTimes) : null })) as never) : [];
    const manifest = toCsv(['schluessel', 'wert'], [
      ['format', FORMAT],
      ['ressource', resource],
      ['entitaet', entity],
      ['exportiert', new Date().toISOString()],
      ['datensaetze', String(records.length)],
      ['dateien', String(fileRecs.length - missingFiles)],
      ['umfang', scope && 'ids' in scope ? 'markierte' : scope ? 'gefilterte' : 'alle'],
    ]);
    const zip = await writeZip([{ name: 'manifest.csv', data: enc.encode(manifest) }, ...[...tables, ...lookupTables, ...fileTables].map((t) => ({ name: `${t.name}.csv`, data: enc.encode(toCsv(t.header, t.rows)) })), ...entries]);
    const fileName = `cmx-${resource}-${new Date().toISOString().slice(0, 10)}.zip`;
    const url = URL.createObjectURL(new Blob([zip as BlobPart], { type: 'application/zip' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    return { fileName, count: records.length, missingFiles };
  };
}

interface Prepared {
  fileName: string;
  records: Record<string, unknown>[];
  lookups: PortableLookup[];
  files: { meta: Record<string, unknown>; data: Uint8Array | null }[];
  existing: { id: string; title: string; deleted: boolean }[];
}

/** Import-Bereich in der Seite (kein Dialog): ZIP ablegen → Vorschau mit Rückfrage zu vorhandenen → importieren. */
export function BackupImportPanel({ resource, perm, csvResource, onDone, onClose }: { resource: string; perm: string; csvResource?: string; onDone: () => void; onClose: () => void }) {
  const { api, session } = useApp();
  const [prep, setPrep] = useState<Prepared | null>(null);
  const [mode, setMode] = useState<'overwrite' | 'skip'>('skip');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const canImport = session.user.permissions.includes(`${perm}.import` as never);

  async function analyse(file: File) {
    setErr('');
    setBusy(true);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (/\.csv$/i.test(file.name) && csvResource) {
        // Bisheriger CSV-Import (nur Kontakte, einzelne Spalten) bleibt möglich
        const r = await api.portability.importCsv(csvResource, dec.decode(bytes));
        notify.success(`${r.created} angelegt, ${r.skipped} übersprungen`, r.errors.slice(0, 3).join(' · ') || undefined);
        onDone();
        onClose();
        return;
      }
      const entries = await readZip(bytes);
      const files = new Map(entries.map((e) => [e.name, e]));
      const text = (n: string) => (files.has(n) ? dec.decode(files.get(n)!.data) : null);
      const manifest = new Map((parseCsv(text('manifest.csv') ?? '').slice(1) as [string, string][]).map(([k, v]) => [k, v]));
      if (manifest.get('format') !== FORMAT) throw new Error('Keine CMX-Datensicherung (manifest.csv fehlt oder unbekanntes Format).');
      if (manifest.get('ressource') !== resource) throw new Error(`Diese Sicherung gehört zu „${manifest.get('ressource')}“ und passt nicht zu dieser Liste.`);
      const records = tablesToRecords(resource, (n) => text(`${n}.csv`));
      const fileRecs = text('files.csv') ? tablesToRecords('files', (n) => text(`${n}.csv`)) : [];
      const lookups = (text('lookups.csv') ? tablesToRecords('lookups', (n) => text(`${n}.csv`)) : []).map((l) => ({ ...l, slaTimes: typeof l.slaTimes === 'string' ? JSON.parse(l.slaTimes) : null })) as unknown as PortableLookup[];
      const fileData = (id: string) => entries.find((e) => e.name.startsWith(`files/${id}/`))?.data ?? null;
      const ids = records.map((r) => String(r.id));
      const existing: Prepared['existing'] = [];
      for (let i = 0; i < ids.length; i += 5000) existing.push(...(await api.portability.existing(resource, ids.slice(i, i + 5000)))); // Server: höchstens 10 000 je Anfrage
      setPrep({ fileName: file.name, records: records as never, lookups, files: fileRecs.map((m) => ({ meta: m as never, data: fileData(String((m as { id: unknown }).id)) })), existing });
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  /** Datei von einer anderen Installation: Tags über den Namen zuordnen (fehlende anlegen); ein Ordner, den es hier nicht gibt, entfällt. */
  async function localPlace(m: { area: FileRecord['area']; folderId: string | null; tagIds: string[] }) {
    const folderId = m.folderId && (await api.folders.list(m.area)).some((f) => f.id === m.folderId) ? m.folderId : null;
    const tagIds: string[] = [];
    if (m.tagIds.length) {
      const own = await api.lookups.all();
      for (const id of m.tagIds) {
        const from = prep!.lookups.find((l) => l.id === id);
        const hit = own.find((l) => l.id === id) ?? own.find((l) => from && l.type === 'file.tag' && l.normalized === normalizeLookupLabel(from.label));
        if (hit) tagIds.push(hit.id);
        else if (from && session.user.permissions.includes('lookups.write')) tagIds.push((await api.lookups.create('file.tag', from.label)).id);
      }
    }
    return { folderId, tagIds: [...new Set(tagIds)] };
  }

  async function run() {
    if (!prep) return;
    setBusy(true);
    setErr('');
    try {
      let filesOk = 0;
      for (const f of prep.files) {
        if (!f.data) continue;
        const m = f.meta as { id: string; name: string; mimeType: string; area: FileRecord['area']; folderId: string | null; tagIds: string[]; links: string[] };
        try {
          Object.assign(m, await localPlace(m));
          await api.files.upload(new File([f.data as BlobPart], m.name, { type: m.mimeType }), { id: m.id, area: m.area, folderId: m.folderId, tagIds: m.tagIds, links: m.links });
          filesOk++;
        } catch {
          /* vorhandene Datei (gleiche ID) bleibt unverändert */
        }
      }
      // Pakete ≤ ~1,5 MB (Server nimmt höchstens 2 MB je Anfrage an)
      const batches: Record<string, unknown>[][] = [[]];
      let size = 0;
      for (const rec of prep.records) {
        const n = JSON.stringify(rec).length;
        if (size + n > 1_500_000 && batches.at(-1)!.length) {
          batches.push([]);
          size = 0;
        }
        batches.at(-1)!.push(rec);
        size += n;
      }
      const r = { created: 0, updated: 0, skipped: 0, errors: [] as string[] };
      for (const b of batches) {
        const x = await api.portability.importRecords(resource, b, mode, usedLookups(b, prep.lookups));
        r.created += x.created;
        r.updated += x.updated;
        r.skipped += x.skipped;
        r.errors.push(...x.errors);
      }
      if (r.errors.length && batches.length > 1) {
        // Bezüge über Paketgrenzen: Fehlgeschlagene erneut; bereits Importierte werden dabei übersprungen
        const retry = { created: 0, errors: [] as string[] };
        for (const b of batches) {
          const x = await api.portability.importRecords(resource, b, 'skip', usedLookups(b, prep.lookups));
          retry.created += x.created;
          retry.errors.push(...x.errors);
        }
        r.created += retry.created;
        r.errors = retry.errors;
      }
      const msg = `${r.created} neu, ${r.updated} überschrieben, ${r.skipped} übersprungen${filesOk ? `, ${filesOk} Dateien` : ''}`;
      if (r.errors.length) notify.error(`Import mit ${r.errors.length} Fehlern: ${msg}`, r.errors.slice(0, 3).join(' · '));
      else notify.success('Import abgeschlossen', msg);
      onDone();
      onClose(); // G38: Bereich nach dem Import wieder ausblenden
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const deleted = prep?.existing.filter((x) => x.deleted).length ?? 0;
  return (
    <section className="cmx-card p-4 mb-4" aria-label="Datensicherung importieren" data-testid="import-panel">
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
