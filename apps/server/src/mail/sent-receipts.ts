/**
 * Eigene Belege für die Buchhaltung (Reiny 25.12.2026, Regel 133): Sobald eine E-Mail mit einem Beleg angenommen ist,
 * liegt genau das versendete PDF in Dateien → Business → Jahr → Kunden → Belegtyp. Spätere Änderungen am Beleg erzeugen
 * eine weitere Datei und überschreiben nie eine versendete.
 */
import type { Receipt } from '@cmx/contracts';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { userActor } from '../dav/calendar-sync';
import { notifyText } from '../documents/worker';
import { withTx, type Db } from '../db/pool';
import { loadRecords } from '../engine/repo';
import type { Actor } from '../engine/types';
import { receipts } from '../entities';
import { receiptFolder } from '../receipt-filing';
import { insertFile, objectPath, sanitizeFileName } from '../routes/files';

/** Abgelegte Sendungen; ein Fehler betrifft nie den Versand, er wird beim nächsten Durchgang neu versucht */
export async function fileSentReceipts(db: Db, storageDir: string, log: (m: string) => void = () => undefined): Promise<number> {
  let filed = 0;
  for (const { id } of (await db.query("SELECT id FROM receipt_delivery WHERE state = 'accepted' AND filed_at IS NULL ORDER BY accepted_at LIMIT 50")).rows) {
    const key = randomUUID();
    let written = '';
    try {
      const reused = await withTx(db, async (tx) => {
        const d = (await tx.query('SELECT receipt_id, user_id, pdf_name, pdf_bytes FROM receipt_delivery WHERE id = $1 AND filed_at IS NULL FOR UPDATE', [id])).rows[0];
        if (!d) return true;
        const pdf = d.pdf_bytes as Buffer;
        const sha256 = createHash('sha256').update(pdf).digest();
        // dieselbe Fassung mehrmals versendet: eine Datei genügt
        let fileId = (await tx.query('SELECT f.id FROM receipt_delivery o JOIN file f ON f.id = o.file_id WHERE o.receipt_id = $1 AND f.sha256 = $2 AND f.deleted_at IS NULL LIMIT 1', [d.receipt_id, sha256])).rows[0]?.id as string | undefined;
        const known = !!fileId;
        if (!fileId) {
          const actor = (await userActor(tx, d.user_id)) ?? ({ user: { id: d.user_id, permissions: [] }, ip: null } as unknown as Actor);
          const [r] = await loadRecords<Receipt>(tx, receipts as never, [d.receipt_id], actor);
          written = objectPath(storageDir, key);
          await mkdir(dirname(written), { recursive: true });
          await writeFile(written, pdf, { mode: 0o600 });
          const name = sanitizeFileName(d.pdf_name);
          fileId = await insertFile(tx, actor, { name, mime: 'application/pdf', size: pdf.length, sha256, key, area: 'business', folderId: await receiptFolder(tx, r!), links: [`receipt:${d.receipt_id}`], summary: `${name} beim Versand abgelegt` });
        }
        await tx.query('UPDATE receipt_delivery SET file_id = $2, filed_at = now() WHERE id = $1', [id, fileId]);
        return known;
      });
      if (!reused) filed++;
    } catch (e) {
      if (written) await rm(written, { force: true });
      log(`[mail] Beleg nicht abgelegt: ${(e as Error).message}`);
    }
  }
  if (filed) notifyText();
  return filed;
}
