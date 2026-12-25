/**
 * Ablage der Belege in Dateien → Business (Reiny 25.12.2026, Regel 133): Jahr → Kunden/Lieferanten → Belegtyp, Ordner
 * erst bei Bedarf, Unsicheres in «Noch zu prüfen». Angelegte Ordner tragen einen Schlüssel und bleiben auch nach dem
 * Umbenennen dieselben. Verschoben werden nur Dateien, die CMX selbst abgelegt hat; wer eine Datei von Hand in einen
 * eigenen Ordner legt, behält sie dort.
 */
import { receiptFolderPath, REVIEW_FOLDER, type Receipt, type ReceiptHint, type ReceiptIntake } from '@cmx/contracts';
import { randomUUID } from 'node:crypto';
import type { Queryable, Tx } from './db/pool';

const LOCK = "SELECT pg_advisory_xact_lock(hashtext('cmx.receipt_folder'))";
const REVIEW_KEY = 'review';

async function managedFolder(tx: Tx, key: string, name: string, parentId: string | null): Promise<string> {
  const known = (await tx.query('SELECT id FROM folder WHERE auto_key = $1', [key])).rows[0];
  if (known) return known.id as string;
  // gleichnamiger Ordner von Hand: weiterverwenden statt einen zweiten anlegen
  const same = (await tx.query("SELECT id FROM folder WHERE area = 'business' AND parent_id IS NOT DISTINCT FROM $1 AND lower(name) = lower($2)", [parentId, name])).rows[0];
  if (same) {
    await tx.query('UPDATE folder SET auto_key = $2 WHERE id = $1 AND auto_key IS NULL', [same.id, key]);
    return same.id as string;
  }
  const id = randomUUID();
  await tx.query("INSERT INTO folder (id, name, parent_id, area, auto_key) VALUES ($1, $2, $3, 'business', $4)", [id, name, parentId, key]);
  return id;
}
/** Zielordner eines Belegs, bei Bedarf angelegt */
export async function receiptFolder(tx: Tx, r: Parameters<typeof receiptFolderPath>[0]): Promise<string> {
  await tx.query(LOCK);
  let parent: string | null = null;
  let key = '';
  for (const name of receiptFolderPath(r)) {
    key = key ? `${key}/${name}` : name;
    parent = await managedFolder(tx, key, name, parent);
  }
  return parent!;
}
export async function reviewFolder(tx: Tx): Promise<string> {
  await tx.query(LOCK);
  return managedFolder(tx, REVIEW_KEY, REVIEW_FOLDER, null);
}

/** Leere, von CMX angelegte Ordner wieder entfernen («Ordner erst bei Bedarf»); «Noch zu prüfen» bleibt */
async function dropEmpty(tx: Tx, folderId: string | null): Promise<void> {
  for (let id = folderId; id; ) {
    const gone = await tx.query(
      `DELETE FROM folder f WHERE f.id = $1 AND f.auto_key IS NOT NULL AND f.auto_key <> $2
         AND NOT EXISTS (SELECT 1 FROM folder c WHERE c.parent_id = f.id) AND NOT EXISTS (SELECT 1 FROM file x WHERE x.folder_id = f.id) RETURNING f.parent_id`,
      [id, REVIEW_KEY],
    );
    id = (gone.rows[0]?.parent_id as string | undefined) ?? null;
  }
}
/** Dateien verschieben, die in einem von CMX angelegten Ordner oder noch in keinem liegen */
export async function moveManaged(tx: Tx, fileIds: string[], folderId: string): Promise<void> {
  if (!fileIds.length) return;
  const rows = (
    await tx.query(
      `UPDATE file f SET folder_id = $2, version = f.version + 1, updated_at = now() FROM (SELECT id, folder_id FROM file WHERE id = ANY($1::uuid[]) FOR UPDATE) old
        WHERE f.id = old.id AND f.area = 'business' AND f.folder_id IS DISTINCT FROM $2
          AND (f.folder_id IS NULL OR EXISTS (SELECT 1 FROM folder d WHERE d.id = f.folder_id AND d.auto_key IS NOT NULL)) RETURNING old.folder_id`,
      [fileIds, folderId],
    )
  ).rows;
  for (const from of new Set(rows.map((r) => r.folder_id as string | null))) await dropEmpty(tx, from);
}

/** Originalbeleg, versendete PDFs und Beilagen aus dem Postfach */
const documentsOf = async (tx: Queryable, r: Pick<Receipt, 'id' | 'originalFileId'>) =>
  (
    await tx.query(
      `SELECT $2::uuid AS id WHERE $2::uuid IS NOT NULL
       UNION SELECT file_id FROM receipt_delivery WHERE receipt_id = $1 AND file_id IS NOT NULL
       UNION SELECT file_id FROM receipt_intake WHERE receipt_id = $1 AND file_id IS NOT NULL`,
      [r.id, r.originalFileId],
    )
  ).rows.map((x) => x.id as string);

/** Nach dem Speichern eines Belegs: seine PDFs liegen im Ordner zu Jahr, Kunde/Lieferant und Typ */
export async function fileReceiptDocuments(tx: Tx, r: Receipt): Promise<void> {
  const ids = await documentsOf(tx, r);
  if (ids.length) await moveManaged(tx, ids, await receiptFolder(tx, r));
}
/** Beleg im Papierkorb: sein PDF aus dem Postfach soll nicht als gebucht gelten */
export async function reviewReceiptDocuments(tx: Tx, r: Receipt): Promise<void> {
  if (r.intake) await moveManaged(tx, await documentsOf(tx, r), await reviewFolder(tx));
}
/** Ein älterer Stand im Editor darf die versendeten PDFs nicht vom Beleg lösen */
export async function keepSentFiles(tx: Tx, receiptId: string): Promise<void> {
  await tx.query(
    `INSERT INTO file_link (file_id, entity_type, entity_id, position)
     SELECT DISTINCT ON (d.file_id) d.file_id, 'receipt', d.receipt_id, 1000 FROM receipt_delivery d WHERE d.receipt_id = $1 AND d.file_id IS NOT NULL ON CONFLICT DO NOTHING`,
    [receiptId],
  );
}

/** Berechnete Angaben am Beleg: Herkunft, versendete PDFs und Ordner */
export async function decorateFiling(recs: Receipt[], q: Queryable): Promise<void> {
  const ids = recs.map((r) => r.id);
  const intake = new Map<string, ReceiptIntake>();
  const byIntake = new Map<string, ReceiptHint[]>();
  for (const x of (await q.query("SELECT * FROM receipt_intake WHERE result = 'draft' AND receipt_id = ANY($1::uuid[])", [ids])).rows) {
    const hints: ReceiptHint[] = [];
    byIntake.set(x.id, hints);
    intake.set(x.receipt_id, { receivedAt: new Date(x.received_at).toISOString(), sender: x.sender, supplier: x.supplier, externalNumber: x.external_number, iban: x.iban, reference: x.reference, hints });
  }
  if (byIntake.size) for (const h of (await q.query('SELECT intake_id, tone, text FROM receipt_intake_hint WHERE intake_id = ANY($1::uuid[]) ORDER BY position', [[...byIntake.keys()]])).rows) byIntake.get(h.intake_id)!.push({ tone: h.tone, text: h.text });
  const sent = new Map<string, string[]>();
  for (const x of (await q.query('SELECT receipt_id, file_id FROM receipt_delivery WHERE file_id IS NOT NULL AND receipt_id = ANY($1::uuid[]) ORDER BY accepted_at DESC', [ids])).rows) sent.set(x.receipt_id, [...new Set([...(sent.get(x.receipt_id) ?? []), x.file_id as string])]);
  const main = (r: Receipt) => r.originalFileId ?? sent.get(r.id)?.[0] ?? null;
  const files = recs.map(main).filter((x): x is string => !!x);
  const path = new Map<string, string>();
  if (files.length)
    for (const x of (
      await q.query(
        `WITH RECURSIVE up AS (
           SELECT f.id AS file_id, d.name, d.parent_id, 1 AS n FROM file f JOIN folder d ON d.id = f.folder_id WHERE f.id = ANY($1::uuid[]) AND f.deleted_at IS NULL AND f.area = 'business'
           UNION ALL SELECT up.file_id, d.name, d.parent_id, up.n + 1 FROM up JOIN folder d ON d.id = up.parent_id WHERE up.n < 50)
         SELECT file_id, string_agg(name, ' / ' ORDER BY n DESC) AS path FROM up GROUP BY file_id`,
        [files],
      )
    ).rows)
      path.set(x.file_id, `Business / ${x.path}`);
  for (const r of recs) {
    r.intake = intake.get(r.id) ?? null;
    r.sentFileIds = sent.get(r.id) ?? [];
    r.filedIn = path.get(main(r) ?? '') ?? null;
  }
}
