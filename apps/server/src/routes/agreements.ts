/**
 * Verträge und Abos (20.12.2026): „Jetzt verrechnen“ und Rechnungen je Vertrag.
 * Eigene Pfade unter /agreement-billing, damit sie nicht mit /agreements/:id kollidieren.
 */
import { ApiError } from '@cmx/contracts';
import { AG, agreementInvoices, invoiceAgreementNow } from '../agreements';
import { actorOf, type AppDeps } from '../app';
import { getRecord, requirePerm } from '../engine/repo';
import { UUID_RE } from '../engine/values';
import type { Router } from '../http/http';

const validId = (id: unknown) => {
  if (typeof id !== 'string' || !UUID_RE.test(id)) throw new ApiError('not_found', 'Vertrag nicht gefunden.');
  return id.toLowerCase();
};

export function registerAgreementRoutes(r: Router, { db }: AppDeps): void {
  r.post('/api/v1/agreement-billing/:id/invoice', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'receipts.write');
    return invoiceAgreementNow(db, validId(req.params.id), actor);
  });

  r.get('/api/v1/agreement-billing/:id/invoices', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'receipts.read');
    const id = validId(req.params.id);
    await getRecord(db, AG as never, id, actor); // nur sichtbare Verträge
    return agreementInvoices(db, id);
  });
}
