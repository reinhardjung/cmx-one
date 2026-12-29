/** SiteScan (28.12.2026, Regel 160): scannen, Punkte bestätigen, Bericht senden und verrechnen; nur Administration */
import { ApiError, type SitescanStatus } from '@cmx/contracts';
import { actorOf, type AppDeps } from '../app';
import { requirePerm } from '../engine/repo';
import type { Actor } from '../engine/types';
import { isRecord } from '../engine/values';
import type { Req, Router } from '../http/http';
import { invoiceSitescan, sendSitescan } from '../sitescan/customer';
import { confirmSitescan, parseConfirm, sitescanStatus, startSitescan } from '../sitescan/scan';

function admin(req: Req, perm: 'files.read' | 'files.write'): Actor {
  const actor = actorOf(req);
  requirePerm(actor, perm);
  if (actor.user.role !== 'admin') throw new ApiError('forbidden', 'Nur für die Administration.');
  return actor;
}

export function registerSitescanRoutes(r: Router, { db, config }: AppDeps): void {
  r.get('/api/v1/sitescans/:id/status', async (req): Promise<SitescanStatus> => {
    admin(req, 'files.read');
    return sitescanStatus(db, req.params.id!);
  });
  r.post('/api/v1/sitescans/:id/start', async (req): Promise<SitescanStatus> => startSitescan(db, config, admin(req, 'files.write'), req.params.id!));
  r.post('/api/v1/sitescans/:id/confirm', async (req): Promise<SitescanStatus> => {
    const actor = admin(req, 'files.write');
    return confirmSitescan(db, config, actor, req.params.id!, parseConfirm(await req.body()));
  });
  r.post('/api/v1/sitescans/:id/send', async (req): Promise<SitescanStatus> => {
    const actor = admin(req, 'files.write');
    requirePerm(actor, 'contacts.read');
    const b = await req.body();
    const via = isRecord(b) ? b.via : null;
    if (via !== 'email' && via !== 'sms') throw new ApiError('validation', 'E-Mail oder SMS erwartet.');
    await sendSitescan(db, req.keys, config, actor, req.params.id!, via, String((b as Record<string, unknown>).to ?? ''));
    return sitescanStatus(db, req.params.id!);
  });
  r.post('/api/v1/sitescans/:id/receipt', async (req) => {
    const actor = admin(req, 'files.write');
    requirePerm(actor, 'receipts.write');
    return invoiceSitescan(db, config, actor, req.params.id!);
  });
}
