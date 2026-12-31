/**
 * WebScan (Reiny 24.12.2026): Adressen prüfen, unterschreiben lassen, starten, Bericht senden und verrechnen. Der Datensatz läuft
 * über die gemeinsame Schnittstelle (`webscans`). Nur Administration, weil dabei Pakete an fremde Anschlüsse gehen; dazu die
 * Rechte „Server bearbeiten“ und „Dateien anlegen“.
 */
import { ApiError, type WebscanStatus } from '@cmx/contracts';
import { actorOf, type AppDeps } from '../app';
import { requirePerm } from '../engine/repo';
import type { Actor } from '../engine/types';
import { isRecord } from '../engine/values';
import type { Router } from '../http/http';
import { invoiceWebscan, sendWebscan } from '../webscan/customer';
import { addScanner } from '../webscan/remote';
import { checkWebscan, sendConsent, startWebscan, webscanSetup, webscanStatus } from '../webscan/run';

function admin(actor: Actor, write: boolean): Actor {
  requirePerm(actor, write ? 'servers.write' : 'servers.read');
  if (write) requirePerm(actor, 'files.write');
  if (actor.user.role !== 'admin') throw new ApiError('forbidden', 'Nur für die Administration.');
  return actor;
}
function recipient(b: unknown): { via: 'email' | 'sms'; to: string } {
  const via = isRecord(b) ? b.via : null;
  if (via !== 'email' && via !== 'sms') throw new ApiError('validation', 'E-Mail oder SMS erwartet.');
  return { via, to: String((b as Record<string, unknown>).to ?? '') };
}

export function registerWebscanRoutes(r: Router, { db, config }: AppDeps): void {
  r.get('/api/v1/webscan/setup', async (req) => (admin(actorOf(req), false), webscanSetup(db, config)));
  r.post('/api/v1/webscan/scanner', async (req) => {
    const actor = admin(actorOf(req), true);
    const b = await req.body();
    if (!isRecord(b)) throw new ApiError('validation', 'Ungültige Angaben.');
    const text = (v: unknown) => (typeof v === 'string' ? v : '');
    return addScanner(db, config, actor, { name: text(b.name).trim(), ipAddress: text(b.ipAddress).trim(), username: text(b.username).trim(), password: text(b.password), fingerprint: typeof b.fingerprint === 'string' ? b.fingerprint : undefined });
  }, { stepUp: true });

  r.get('/api/v1/webscans/:id/status', async (req): Promise<WebscanStatus> => (admin(actorOf(req), false), webscanStatus(db, config, req.params.id!)));
  r.post('/api/v1/webscans/:id/check', async (req): Promise<WebscanStatus> => checkWebscan(db, config, admin(actorOf(req), true), req.params.id!));
  r.post('/api/v1/webscans/:id/start', async (req): Promise<WebscanStatus> => startWebscan(db, req.keys, config, admin(actorOf(req), true), req.params.id!));
  r.post('/api/v1/webscans/:id/consent', async (req): Promise<WebscanStatus> => {
    const actor = admin(actorOf(req), true);
    requirePerm(actor, 'contacts.read');
    const { via, to } = recipient(await req.body());
    return sendConsent(db, req.keys, config, actor, req.params.id!, via, to);
  });
  r.post('/api/v1/webscans/:id/send', async (req): Promise<WebscanStatus> => {
    const actor = admin(actorOf(req), true);
    requirePerm(actor, 'contacts.read');
    const { via, to } = recipient(await req.body());
    await sendWebscan(db, req.keys, config, actor, req.params.id!, via, to);
    return webscanStatus(db, config, req.params.id!);
  });
  r.post('/api/v1/webscans/:id/receipt', async (req) => {
    const actor = admin(actorOf(req), true);
    requirePerm(actor, 'receipts.write');
    return invoiceWebscan(db, config, actor, req.params.id!);
  });
}
