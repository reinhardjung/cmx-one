import { lostSummary, normalizeLookupLabel, parseCsv, readZip, recordsToTables, tablesToRecords, toCsv, toPortableLookups, usedLookups, writeZip, type CmxApi, type ExportScope, type FileRecord, type ListQuery, type ListResult, type LostLink, type PortableLookup, type PortableOrigin, type RecordMeta } from '@cmx/contracts';

/**
 * Datensicherung je Modul (G37/G38): ZIP mit Haupttabelle, Teiltabellen und verknüpften Dateien.
 * Aufbau:  manifest.csv · <ressource>.csv · <ressource>.<teil>.csv · lookups.csv · users.csv · addressBooks.csv · customFields.csv ·
 *          files.csv · files/<id>/<name>
 * lookups, users, addressBooks, customFields: Namen der verwendeten Werte, damit die Datei auch auf einem anderen CMX One passt.
 * Gepackt und entpackt wird im Browser; der Server prüft Rechte, Validierung und schreibt mit Audit.
 */

const enc = new TextEncoder();
const dec = new TextDecoder();
const FORMAT = 'cmx-backup-1';
const errorText = (e: unknown) => (e instanceof Error ? e.message : 'Unbekannter Fehler');

/** Alle Kennungen, die irgendwo im Datensatz stehen */
function idsWithin(v: unknown, out = new Set<string>()): Set<string> {
  if (typeof v === 'string') {
    if (UUID.test(v)) out.add(v);
  } else if (v && typeof v === 'object') for (const x of Object.values(v)) idsWithin(x, out);
  return out;
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Nur die eigenen Kennungen der Datensätze und ihrer Unterzeilen */
function recordIds(v: unknown, out = new Set<string>()): Set<string> {
  if (v && typeof v === 'object')
    for (const [k, x] of Object.entries(v)) {
      if (k === 'id' && typeof x === 'string') out.add(x);
      else recordIds(x, out);
    }
  return out;
}

/** Verweise auf Dateien dem Feldnamen nach (fileIds, photoFileId, originalFileId …) – nur um fehlende zu zählen */
function namedFileIds(v: unknown, out = new Set<string>()): Set<string> {
  if (v && typeof v === 'object')
    for (const [k, x] of Object.entries(v)) {
      if (/^fileIds?$|FileIds?$/.test(k)) for (const id of [x].flat()) if (typeof id === 'string' && id) out.add(id);
      if (x && typeof x === 'object') namedFileIds(x, out);
    }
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

/** Datensätze eines Umfangs (Regel 161): markierte, gefilterte oder ohne Umfang alle nach `all` */
export async function listScope<T extends { id: string }>(svc: { list(q: ListQuery): Promise<ListResult<T>> }, scope: ExportScope | undefined, all: Partial<ListQuery>): Promise<T[]> {
  if (!scope) return listAll(svc, all);
  if ('query' in scope) return listAll(svc, scope.query);
  const want = new Set(scope.ids);
  return (await listAll(svc, { includeArchived: true })).filter((r) => want.has(r.id));
}

/** Wer packt oder einspielt: Zugang und Rechte */
export interface BackupCtx {
  api: CmxApi;
  may: (permission: string) => boolean;
}

export async function packBackup({ api, may }: BackupCtx, resource: string, entity: string, svc: { list(q: ListQuery): Promise<ListResult<RecordMeta>> }, scope: ExportScope | undefined): Promise<{ zip: Uint8Array; fileName: string; count: number; missingFiles: number }> {
  // Umfang G34: markierte → gefiltert → alle (inkl. Archiv)
  let records = (await listScope(svc, scope, { includeArchived: true })) as unknown as Record<string, unknown>[];
  records = JSON.parse(JSON.stringify(records)) as Record<string, unknown>[];

  // Dateien: überall im Datensatz genannte (Anhänge, Bilder, Logo, Originalbeleg) und solche mit Verknüpfung „<entity>:<id>“
  const ids = new Set(records.map((r) => String(r.id)));
  const used = idsWithin(records);
  const named = namedFileIds(records);
  const allFiles = may('files.read') ? await listAll(api.files, { includeArchived: true }) : [];
  const fileRecs: FileRecord[] = allFiles.filter((f) => used.has(f.id) || f.links.some((l) => l.startsWith(`${entity}:`) && ids.has(l.slice(entity.length + 1))));
  const entries: { name: string; data: Uint8Array }[] = [];
  const packed = new Set(fileRecs.map((f) => f.id));
  let missingFiles = [...named].filter((id) => !packed.has(id)).length;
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
  // Namen zu Kennungen dieser Installation, damit der Import sie anderswo zuordnen kann – nur die verwendeten
  const [users, addressBooks, customFields] = await Promise.all([api.users.list(), resource === 'contacts' ? api.addressBooks.list() : [], resource === 'contacts' || resource === 'articles' ? api.customFields.list(resource) : []]);
  const originTables = (
    [
      ['users', users.map((u) => ({ id: u.id, displayName: u.displayName }))],
      ['addressBooks', addressBooks.map((x) => ({ id: x.id, name: x.name, isDefault: x.isDefault }))],
      ['customFields', customFields.map((x) => ({ id: x.id, module: x.module, label: x.label, type: x.type, sortOrder: x.sortOrder }))],
    ] as [string, { id: string }[]][]
  ).flatMap(([name, rows]) => {
    const hit = rows.filter((x) => used.has(x.id));
    return hit.length ? recordsToTables(name, hit as never) : [];
  });
  const manifest = toCsv(['schluessel', 'wert'], [
    ['format', FORMAT],
    ['ressource', resource],
    ['entitaet', entity],
    ['exportiert', new Date().toISOString()],
    ['datensaetze', String(records.length)],
    ['dateien', String(entries.length)],
    ['umfang', scope && 'ids' in scope ? 'markierte' : scope ? 'gefilterte' : 'alle'],
  ]);
  const zip = await writeZip([{ name: 'manifest.csv', data: enc.encode(manifest) }, ...[...tables, ...lookupTables, ...originTables, ...fileTables].map((t) => ({ name: `${t.name}.csv`, data: enc.encode(toCsv(t.header, t.rows)) })), ...entries]);
  const fileName = `cmx-${resource}-${new Date().toISOString().slice(0, 10)}.zip`;
  return { zip, fileName, count: records.length, missingFiles };
}

export interface Prepared {
  fileName: string;
  entity: string;
  records: Record<string, unknown>[];
  lookups: PortableLookup[];
  origin: PortableOrigin;
  files: { meta: FileMeta; data: Uint8Array | null }[];
  existing: { id: string; title: string; deleted: boolean }[];
}
type FileMeta = Pick<FileRecord, 'id' | 'name' | 'mimeType' | 'area' | 'folderId' | 'tagIds' | 'links' | 'archived'> & Partial<Pick<FileRecord, 'documentTypeId' | 'correspondent' | 'documentDate' | 'description'>>;

/** Ergebnis; `errors` und `hints` leer = alles vollständig übernommen */
export interface ImportReport {
  summary: string;
  errors: string[];
  hints: string[];
}

/** ZIP lesen und nachsehen, was es hier schon gibt (noch ohne etwas zu ändern) */
export async function readBackup({ api }: BackupCtx, resource: string, fileName: string, bytes: Uint8Array): Promise<Prepared> {
  const entries = await readZip(bytes);
  const files = new Map(entries.map((e) => [e.name, e]));
  const text = (n: string) => (files.has(n) ? dec.decode(files.get(n)!.data) : null);
  const manifest = new Map((parseCsv(text('manifest.csv') ?? '').slice(1) as [string, string][]).map(([k, v]) => [k, v]));
  if (manifest.get('format') !== FORMAT) throw new Error('Keine CMX-Datensicherung (manifest.csv fehlt oder unbekanntes Format).');
  if (manifest.get('ressource') !== resource) throw new Error(`Diese Sicherung gehört zu „${manifest.get('ressource')}“ und passt nicht zu dieser Liste.`);
  const records = tablesToRecords(resource, (n) => text(`${n}.csv`));
  const table = (name: string) => (text(`${name}.csv`) ? tablesToRecords(name, (n) => text(`${n}.csv`)) : []);
  const origin = { users: table('users'), addressBooks: table('addressBooks'), customFields: table('customFields') } as unknown as PortableOrigin;
  const fileRecs = text('files.csv') ? tablesToRecords('files', (n) => text(`${n}.csv`)) : [];
  const lookups = (text('lookups.csv') ? tablesToRecords('lookups', (n) => text(`${n}.csv`)) : []).map((l) => ({ ...l, slaTimes: typeof l.slaTimes === 'string' ? JSON.parse(l.slaTimes) : null })) as unknown as PortableLookup[];
  const fileData = (id: string) => entries.find((e) => e.name.startsWith(`files/${id}/`))?.data ?? null;
  const ids = records.map((r) => String(r.id));
  const existing: Prepared['existing'] = [];
  for (let i = 0; i < ids.length; i += 5000) existing.push(...(await api.portability.existing(resource, ids.slice(i, i + 5000)))); // Server: höchstens 10 000 je Anfrage
  return {
    fileName,
    entity: manifest.get('entitaet') ?? '',
    records: records as never,
    lookups,
    origin,
    files: fileRecs.map((m) => ({ meta: m as unknown as FileMeta, data: fileData(String(m.id)) })),
    existing,
  };
}

/** Auswahlwert von einer anderen Installation: über den Namen zuordnen, fehlende anlegen (mit Recht) */
async function localLookup({ api, may }: BackupCtx, lookups: PortableLookup[], id: string, type: 'file.tag' | 'file.documentType'): Promise<string | null> {
  const own = await api.lookups.all();
  const from = lookups.find((l) => l.id === id);
  const hit = own.find((l) => l.id === id) ?? own.find((l) => from && l.type === type && l.normalized === normalizeLookupLabel(from.label));
  if (hit) return hit.id;
  return from && may('lookups.write') ? (await api.lookups.create(type, from.label)).id : null;
}

/**
 * Dateien, die zu den importierten Datensätzen gehören, vor diesen hochladen – noch ohne Verknüpfung, weil es die
 * Datensätze erst danach gibt. Vorhandene bleiben unverändert, gelöschte kommen aus dem Papierkorb zurück.
 */
async function bringFiles(ctx: BackupCtx, files: Prepared['files'], lookups: PortableLookup[]): Promise<{ ok: number; failed: string[] }> {
  const { api, may } = ctx;
  const out = { ok: 0, failed: [] as string[] };
  if (!files.length) return out;
  if (!may('files.write')) return { ok: 0, failed: [`${files.length === 1 ? '1 Datei' : `${files.length} Dateien`} nicht übernommen: Dir fehlt das Recht, Dateien hochzuladen.`] };
  const here = new Map((await api.portability.existing('files', files.map((f) => f.meta.id))).map((x) => [x.id, x]));
  for (const { meta: m, data } of files) {
    try {
      const old = here.get(m.id);
      if (old && !old.deleted) continue;
      if (old) await api.files.restore(m.id);
      else if (!data) out.failed.push(`${m.name}: Der Inhalt fehlt in der ZIP.`);
      else {
        // ein Ordner, den es hier nicht gibt, entfällt
        const folderId = m.folderId && (await api.folders.list(m.area)).some((f) => f.id === m.folderId) ? m.folderId : null;
        const tagIds: string[] = [];
        for (const id of m.tagIds ?? []) {
          const own = await localLookup(ctx, lookups, id, 'file.tag');
          if (own && !tagIds.includes(own)) tagIds.push(own);
        }
        const { id, version, ...rec } = await api.files.upload(new File([data as BlobPart], m.name, { type: m.mimeType }), { id: m.id, area: m.area, folderId, tagIds });
        if (m.documentTypeId || m.correspondent || m.documentDate || m.description) {
          const documentTypeId = m.documentTypeId ? await localLookup(ctx, lookups, m.documentTypeId, 'file.documentType') : null;
          await api.files.save({ id, expectedVersion: version, data: { ...rec, documentTypeId, correspondent: m.correspondent ?? '', documentDate: m.documentDate ?? null, description: m.description ?? '' } });
        }
        if (m.archived) await api.files.setArchived(id, true);
        out.ok++;
      }
    } catch (e) {
      out.failed.push(`${m.name}: ${errorText(e)}`);
    }
  }
  return out;
}

/** Einspielen: Dateien, Datensätze, dann die Verknüpfungen der Dateien */
export async function runBackupImport(ctx: BackupCtx, resource: string, prep: Prepared, mode: 'overwrite' | 'skip'): Promise<ImportReport> {
  const { api, may } = ctx;
  const keep = new Set(mode === 'skip' ? prep.existing.map((x) => x.id) : []);
  const incoming = prep.records.filter((r) => !keep.has(String(r.id)));
  const used = idsWithin(incoming);
  const own = new Set(incoming.map((r) => `${prep.entity}:${String(r.id)}`));
  const files = prep.files.filter((f) => used.has(f.meta.id) || (f.meta.links ?? []).some((l) => own.has(l)));
  const brought = await bringFiles(ctx, files, prep.lookups);

  // Pakete ≤ ~1,5 MB (Server nimmt höchstens 2 MB je Anfrage an)
  const total = { created: 0, updated: 0, skipped: 0 };
  const notes: string[] = [];
  const lost = new Map<string, LostLink[]>();
  const send = async (records: Record<string, unknown>[], how: typeof mode, count = true) => {
    const batches: Record<string, unknown>[][] = [];
    let size = Infinity;
    for (const rec of records) {
      const n = enc.encode(JSON.stringify(rec)).length;
      if (size + n > 1_500_000 || batches.at(-1)!.length >= 5000) {
        batches.push([]);
        size = 0;
      }
      batches.at(-1)!.push(rec);
      size += n;
    }
    const failed: { id: string; message: string }[] = [];
    for (const b of batches) {
      const x = await api.portability.importRecords(resource, b, how, usedLookups(b, prep.lookups), prep.origin);
      if (count) {
        total.created += x.created;
        total.updated += x.updated;
        total.skipped += x.skipped;
      }
      x.errors.forEach((message, i) => failed.push({ id: x.failed[i] ?? '', message }));
      notes.push(...x.notes);
      const bad = new Set(x.failed);
      for (const r of b) if (!bad.has(String(r.id))) lost.delete(String(r.id));
      for (const l of x.lost) lost.set(l.recordId, [...(lost.get(l.recordId) ?? []), l]);
    }
    return { failed, batches: batches.length };
  };
  const byId = new Map(prep.records.map((r) => [String(r.id), r]));
  const pick = (ids: Iterable<string>) => [...new Set(ids)].map((id) => byId.get(id)).filter((r) => !!r);
  const first = await send(prep.records, mode);
  let { failed } = first;
  if (first.batches > 1) {
    // Bezüge über Paketgrenzen: abgelehnte noch einmal, dann Verknüpfungen auf inzwischen angelegte nachtragen
    while (failed.length) {
      const next = await send(pick(failed.map((f) => f.id)), mode);
      const stuck = next.failed.length >= failed.length;
      failed = next.failed;
      if (stuck) break;
    }
    const inFile = recordIds(prep.records);
    const late = [...lost.values()].flat().filter((l) => inFile.has(l.target) && !failed.some((f) => f.id === l.target));
    if (late.length) await send(pick(late.map((l) => l.recordId)), 'overwrite', false);
  }
  if (files.length && may('files.write'))
    try {
      await api.portability.linkFiles(files.map((f) => ({ id: f.meta.id, links: f.meta.links ?? [] })));
    } catch (e) {
      brought.failed.push(`Dateien konnten nicht verknüpft werden: ${errorText(e)}`);
    }

  const summary = `${total.created} neu, ${total.updated} überschrieben, ${total.skipped} übersprungen${brought.ok ? `, ${brought.ok === 1 ? '1 Datei' : `${brought.ok} Dateien`}` : ''}`;
  const hints = [...lostSummary([...lost.values()].flat().filter((l) => l.kind !== 'file' || !brought.failed.length)), ...notes];
  const errors = [...failed.map((f) => f.message), ...brought.failed];
  return { summary, errors, hints };
}
