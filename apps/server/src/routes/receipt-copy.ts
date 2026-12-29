/** Beleg als anderen Typ duplizieren (Regel 165, 29.12.2026): Offerte → Rechnung, Lieferschein usw. */
import { ApiError, asReceiptType, checkCopyTypes, saveWithOpenServices, type Contact, type Id, type Receipt, type ReceiptCopyType } from '@cmx/contracts';
import { zurichToday } from '../agreements';
import { actorOf, type AppDeps } from '../app';
import { withTx, type Tx } from '../db/pool';
import { duplicateRecordTx, getRecord, loadRecords, requirePerm } from '../engine/repo';
import type { Actor } from '../engine/types';
import { isRecord, UUID_RE } from '../engine/values';
import { contacts, receipts } from '../entities';
import type { Router } from '../http/http';

/** Kontakt des Belegs samt Organisation, für die Anschrift passend zum neuen Typ */
async function addressees(tx: Tx, contactId: Id | null, actor: Actor) {
  const load = async (id: Id | null | undefined) => (id ? ((await loadRecords<Contact>(tx, contacts as never, [id], actor))[0] ?? null) : null);
  const contact = await load(contactId);
  const org = await load(contact?.organizationId);
  const labels = new Map((await tx.query('SELECT id::text, label FROM lookup_value')).rows.map((x) => [x.id as string, x.label as string]));
  return { contact, contacts: [contact, org].filter((c): c is Contact => !!c), lookupLabel: (id: string | null) => (id ? (labels.get(id) ?? '') : '') };
}

async function duplicateAs(tx: Tx, src: Receipt, type: ReceiptCopyType, to: Awaited<ReturnType<typeof addressees>>, actor: Actor): Promise<Id> {
  const today = await zurichToday(tx);
  const copy = await duplicateRecordTx(tx, receipts, src.id, actor, {
    adjust: (data) => asReceiptType(data, src, type, today, to),
    // jeder Versuch für sich: ein abgelehnter hinterlässt nichts
    saveWith: (data, save) =>
      saveWithOpenServices(data, async (d) => {
        await tx.query('SAVEPOINT receipt_copy');
        try {
          return await save(d);
        } catch (e) {
          await tx.query('ROLLBACK TO SAVEPOINT receipt_copy');
          throw e;
        }
      }),
  });
  await tx.query('UPDATE receipt SET source_receipt_id = $2 WHERE id = $1', [copy.id, src.id]);
  return copy.id;
}

export function registerReceiptCopyRoutes(r: Router, { db }: AppDeps): void {
  r.post('/api/v1/receipts/:id/duplicate-as', async (req): Promise<Receipt[]> => {
    const actor = actorOf(req);
    requirePerm(actor, 'receipts.write');
    const id = req.params.id!;
    if (!UUID_RE.test(id)) throw new ApiError('not_found', 'Datensatz nicht gefunden.');
    const body = await req.body();
    return withTx(db, async (tx) => {
      const src = (await getRecord(tx, receipts as never, id, actor)) as Receipt;
      const types = checkCopyTypes(src.type, isRecord(body) ? body.types : null);
      const to = await addressees(tx, src.contactId, actor);
      const made: Receipt[] = [];
      for (const type of types) made.push((await getRecord(tx, receipts as never, await duplicateAs(tx, src, type, to, actor), actor)) as Receipt);
      return made;
    });
  });
}
