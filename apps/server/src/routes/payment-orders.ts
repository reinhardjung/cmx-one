/**
 * Regel 155: Zahlungsdateien (pain.001) für Lieferantenrechnungen. Hier entsteht und liegt die Datei; der Weg zur Bank ist
 * davon getrennt (heute Download und Hochladen im E-Banking). Am Beleg ändert sich nichts: bezahlt ist er erst über CAMT.
 * Über MCP und KI-Assistent nicht erreichbar.
 */
import {
  ApiError, buildPain001, checkPaymentOrder, PAYMENT_FILE_VOID, PAYMENT_MAX_ITEMS, paymentCandidates, paymentFileNames,
  type BankAccount, type Contact, type PaymentBill, type PaymentCandidate, type PaymentDetails, type PaymentOrder, type PaymentOrderInput, type Receipt,
} from '@cmx/contracts';
import { randomBytes, randomUUID } from 'node:crypto';
import { zurichToday } from '../agreements';
import { actorOf, type AppDeps } from '../app';
import { audit } from '../audit';
import { withTx, type Queryable } from '../db/pool';
import { accessSql, loadRecords, requirePerm } from '../engine/repo';
import type { Actor } from '../engine/types';
import { isRecord, UUID_RE } from '../engine/values';
import { bankAccounts, contacts, receipts } from '../entities';
import { RawResponse, readJson, type Router } from '../http/http';

type Row = Record<string, unknown>;
const iso = (v: unknown) => new Date(v as string).toISOString();
const detailsOf = (x: Row): PaymentDetails => ({
  name: x.name as string, street: x.street as string, houseNumber: x.house_number as string, postalCode: x.postal_code as string, town: x.town as string, country: x.country as string,
  iban: x.iban as string, reference: x.reference as string, message: x.message as string,
});

/** Angaben aus gültigen Zahlungsdateien, für den Abgleich mit der Bankdatei */
export async function sentPaymentDetails(q: Queryable, receiptIds: string[]): Promise<Map<string, PaymentDetails>> {
  return new Map((await q.query('SELECT * FROM payment_order_item WHERE released_at IS NULL AND receipt_id = ANY($1::uuid[])', [receiptIds])).rows.map((x) => [x.receipt_id as string, detailsOf(x)]));
}

const PAYABLE = "deleted_at IS NULL AND area = 'purchase' AND type = 'invoice' AND status NOT IN ('cancelled','draft') AND payment_status <> 'paid'";

async function candidates(q: Queryable, actor: Actor): Promise<PaymentCandidate[]> {
  const ids = (await q.query(`SELECT id FROM receipt WHERE ${PAYABLE} ORDER BY due_date NULLS LAST, receipt_date, number`)).rows.map((r) => r.id as string);
  const recs = await loadRecords<Receipt>(q, receipts as never, ids, actor);
  const contactIds = [...new Set(recs.flatMap((r) => (r.contactId ? [r.contactId] : [])))];
  // Name und Adresse nur aus Adressbüchern, die diese Person sieht
  const params: unknown[] = [contactIds];
  const access = accessSql(contacts as never, actor, 'read', params);
  const visible = (await q.query(`SELECT t.id FROM contact t WHERE t.id = ANY($1::uuid[])${access ? ` AND ${access}` : ''}`, params)).rows.map((r) => r.id as string);
  const people = new Map((await loadRecords<Contact>(q, contacts as never, visible, actor)).map((c) => [c.id, c]));
  const active = new Map(
    (await q.query('SELECT i.receipt_id, o.id, o.file_name, o.created_at FROM payment_order_item i JOIN payment_order o ON o.id = i.order_id WHERE i.released_at IS NULL AND i.receipt_id = ANY($1::uuid[])', [ids])).rows.map((x) => [
      x.receipt_id as string,
      { orderId: x.id as string, fileName: x.file_name as string, createdAt: iso(x.created_at) },
    ]),
  );
  // letzte gültige Zahlung je Lieferant
  const last = new Map(
    (await q.query('SELECT DISTINCT ON (r.contact_id) r.contact_id, i.* FROM payment_order_item i JOIN payment_order o ON o.id = i.order_id JOIN receipt r ON r.id = i.receipt_id WHERE i.released_at IS NULL AND r.contact_id = ANY($1::uuid[]) ORDER BY r.contact_id, o.created_at DESC, i.position DESC', [contactIds])).rows.map((x) => [x.contact_id as string, detailsOf(x)]),
  );
  // schon bezahlte IBAN je Lieferant: aus dem Kontoauszug und aus früheren Zahlungsdateien
  const known = new Map<string, string[]>();
  for (const x of (
    await q.query(
      `SELECT DISTINCT r.contact_id, t.counterparty_iban AS iban FROM payment_transaction t JOIN payment_allocation a ON a.transaction_id = t.id JOIN receipt r ON r.id = a.receipt_id AND r.area = 'purchase'
        WHERE t.deleted_at IS NULL AND t.amount < 0 AND t.counterparty_iban <> '' AND r.contact_id = ANY($1::uuid[])
       UNION SELECT r.contact_id, i.iban FROM payment_order_item i JOIN receipt r ON r.id = i.receipt_id WHERE i.released_at IS NULL AND r.contact_id = ANY($1::uuid[])`,
      [contactIds],
    )
  ).rows)
    known.set(x.contact_id, [...(known.get(x.contact_id) ?? []), x.iban as string]);
  const all: PaymentBill[] = (
    await q.query(
      `SELECT r.id, r.contact_id, coalesce(r.number, '') AS number, coalesce(i.external_number, '') AS external_number, coalesce(nullif(p.iban, ''), i.iban, '') AS iban, coalesce(nullif(p.reference, ''), i.reference, '') AS reference
         FROM receipt r LEFT JOIN receipt_intake i ON i.receipt_id = r.id AND i.result = 'draft' LEFT JOIN payment_order_item p ON p.receipt_id = r.id AND p.released_at IS NULL
        WHERE r.deleted_at IS NULL AND r.area = 'purchase' AND r.type IN ('invoice','receipt') AND r.status NOT IN ('cancelled','draft')`,
    )
  ).rows.map((x) => ({ receiptId: x.id, contactId: x.contact_id, number: x.number, externalNumber: x.external_number, iban: x.iban, reference: x.reference }));
  return paymentCandidates({ receipts: recs, contacts: people, active, last, known, all });
}

async function loadOrders(q: Queryable, id?: string): Promise<PaymentOrder[]> {
  const orders = (await q.query(`SELECT o.id, o.file_name, o.created_at, o.bank_account_id, o.execution_date::text AS execution_date, b.label FROM payment_order o JOIN bank_account b ON b.id = o.bank_account_id ${id ? 'WHERE o.id = $1' : ''} ORDER BY o.created_at DESC LIMIT 100`, id ? [id] : [])).rows;
  const items = (await q.query("SELECT i.*, r.number, r.payment_status FROM payment_order_item i JOIN receipt r ON r.id = i.receipt_id WHERE i.order_id = ANY($1::uuid[]) ORDER BY i.position", [orders.map((o) => o.id)])).rows;
  return orders.map((o) => ({
    id: o.id, fileName: o.file_name, createdAt: iso(o.created_at), bankAccountId: o.bank_account_id, bankAccount: o.label, executionDate: o.execution_date,
    items: items
      .filter((i) => i.order_id === o.id)
      .map((i) => ({ receiptId: i.receipt_id, number: i.number ?? '', amount: Number(i.amount), currency: i.currency, details: detailsOf(i), releasedAt: i.released_at ? iso(i.released_at) : null, paid: i.payment_status === 'paid' })),
  }));
}
async function oneOrder(q: Queryable, id: string | undefined): Promise<PaymentOrder> {
  const o = UUID_RE.test(id ?? '') ? (await loadOrders(q, id))[0] : undefined;
  if (!o) throw new ApiError('not_found', 'Zahlungsdatei nicht gefunden.');
  return o;
}

const DETAIL_KEYS = ['name', 'street', 'houseNumber', 'postalCode', 'town', 'country', 'iban', 'reference', 'message'] as const;
/** Nur Form und Länge; fachlich prüft checkPaymentOrder */
function readInput(b: unknown): PaymentOrderInput {
  const bad = () => new ApiError('validation', 'Bitte Eingaben prüfen.');
  if (!isRecord(b) || typeof b.bankAccountId !== 'string' || !UUID_RE.test(b.bankAccountId) || typeof b.executionDate !== 'string' || !Array.isArray(b.items)) throw bad();
  return {
    bankAccountId: b.bankAccountId,
    executionDate: b.executionDate,
    items: b.items.slice(0, PAYMENT_MAX_ITEMS + 1).map((i) => {
      if (!isRecord(i) || typeof i.receiptId !== 'string' || !UUID_RE.test(i.receiptId) || typeof i.amount !== 'number' || !isRecord(i.details)) throw bad();
      const d = i.details;
      return { receiptId: i.receiptId.toLowerCase(), amount: i.amount, confirmed: i.confirmed === true, details: Object.fromEntries(DETAIL_KEYS.map((k) => [k, typeof d[k] === 'string' ? (d[k] as string).slice(0, 500) : ''])) as unknown as PaymentDetails };
    }),
  };
}

export function registerPaymentOrderRoutes(r: Router, { db }: AppDeps): void {
  const read = (actor: Actor) => (requirePerm(actor, 'payments.read'), requirePerm(actor, 'receipts.read'));

  r.get('/api/v1/payment-orders/candidates', async (req) => {
    const actor = actorOf(req);
    read(actor);
    return candidates(db, actor);
  });
  r.get('/api/v1/payment-orders', async (req) => {
    read(actorOf(req));
    return loadOrders(db);
  });

  r.post('/api/v1/payment-orders', async (req) => {
    const actor = actorOf(req);
    read(actor);
    requirePerm(actor, 'payments.write');
    requirePerm(actor, 'payments.export');
    const input = readInput(await readJson(req.raw, 2 * 1024 * 1024));
    return withTx(db, async (tx) => {
      // Belege sperren: zwei Personen können dieselbe Rechnung nicht gleichzeitig in zwei Dateien nehmen
      await tx.query('SELECT id FROM receipt WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE', [input.items.map((i) => i.receiptId)]);
      const account = (await loadRecords<BankAccount>(tx, bankAccounts as never, [input.bankAccountId], actor))[0];
      const payments = checkPaymentOrder(input, account, await candidates(tx, actor), await zurichToday(tx));
      const id = randomUUID();
      const createdAt = new Date().toISOString();
      const { messageId, fileName } = paymentFileNames(createdAt, input.executionDate, randomBytes(5).toString('hex').toUpperCase());
      const xml = buildPain001({ messageId, createdAt, softwareVersion: __CMX_VERSION__, debtor: { name: account!.holder || account!.label, iban: account!.iban }, executionDate: input.executionDate, payments });
      await tx.query('INSERT INTO payment_order (id, message_id, file_name, bank_account_id, execution_date, xml, created_at, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)', [id, messageId, fileName, account!.id, input.executionDate, xml, createdAt, actor.user.id]);
      for (const [n, p] of payments.entries()) {
        const d = p.details;
        await tx.query(
          'INSERT INTO payment_order_item (id, order_id, position, receipt_id, amount, currency, name, street, house_number, postal_code, town, country, iban, reference, message) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)',
          [randomUUID(), id, n + 1, p.candidate.receiptId, p.amount, p.currency, d.name, d.street, d.houseNumber, d.postalCode, d.town, d.country, d.iban, d.reference, d.message],
        );
        await audit(tx, actor, 'receipt', p.candidate.receiptId, 'update', `${p.candidate.number} in Zahlungsdatei ${fileName}${p.overruled ? ' (Warnung bestätigt)' : ''}`);
      }
      await audit(tx, actor, 'payments', id, 'export', `Zahlungsdatei ${fileName}: ${payments.length} Zahlungen`);
      return oneOrder(tx, id);
    });
  });

  r.get('/api/v1/payment-orders/:id/file', async (req) => {
    const actor = actorOf(req);
    read(actor);
    requirePerm(actor, 'payments.export');
    const o = await oneOrder(db, req.params.id);
    if (o.items.some((i) => i.releasedAt)) throw new ApiError('conflict', PAYMENT_FILE_VOID);
    const xml = (await db.query('SELECT xml FROM payment_order WHERE id = $1', [o.id])).rows[0].xml as string;
    await audit(db, actor, 'payments', o.id, 'export', `Zahlungsdatei ${o.fileName} heruntergeladen`);
    return new RawResponse(200, { 'Content-Type': 'application/xml; charset=utf-8', 'Content-Disposition': `attachment; filename="${o.fileName}"`, 'Cache-Control': 'no-store' }, Buffer.from(xml));
  });

  r.post('/api/v1/payment-orders/:id/release', async (req) => {
    const actor = actorOf(req);
    read(actor);
    requirePerm(actor, 'payments.write');
    const b = await readJson(req.raw, 256 * 1024);
    const ids = isRecord(b) && Array.isArray(b.receiptIds) ? b.receiptIds.filter((x): x is string => typeof x === 'string' && UUID_RE.test(x)) : [];
    if (!ids.length) throw new ApiError('validation', 'Bitte mindestens eine Zahlung wählen.');
    return withTx(db, async (tx) => {
      const o = await oneOrder(tx, req.params.id);
      if (o.items.some((i) => ids.includes(i.receiptId) && i.paid)) throw new ApiError('conflict', 'Eine bezahlte Rechnung lässt sich nicht zurücknehmen.');
      const done = (await tx.query('UPDATE payment_order_item SET released_at = now(), released_by = $3 WHERE order_id = $1 AND receipt_id = ANY($2::uuid[]) AND released_at IS NULL RETURNING receipt_id', [o.id, ids, actor.user.id])).rows.map((x) => x.receipt_id as string);
      for (const i of o.items.filter((x) => done.includes(x.receiptId))) await audit(tx, actor, 'receipt', i.receiptId, 'update', `${i.number} aus Zahlungsdatei ${o.fileName} zurückgenommen`);
      return oneOrder(tx, o.id);
    });
  });
}
