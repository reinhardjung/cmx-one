/**
 * Netzwerkdokumentation aus cmx-netscan (Reiny 20.12.2026): ZIP bzw. inventur.json am Kontakt hochladen → PDF in
 * Dateien → „Netzwerkdokumentationen“, dem Kontakt zugeordnet. Rechte: Kontakt bearbeiten und Dateien anlegen.
 * Seite „NetScan“ unter System (24.12.2026): dasselbe ohne Kontakt, nur Administration.
 */
import { ApiError, type NetscanDocResult, type NetscanReport } from '@cmx/contracts';
import { actorOf, type AppDeps } from '../app';
import { requirePerm } from '../engine/repo';
import { UUID_RE } from '../engine/values';
import { readBody, type Router } from '../http/http';
import type { Actor } from '../engine/types';
import { createNetscanDoc, NETSCAN_MAX_BYTES, netscanReports } from '../netscan/create';

function admin(actor: Actor, perm: 'files.read' | 'files.write'): Actor {
  requirePerm(actor, perm);
  if (actor.user.role !== 'admin') throw new ApiError('forbidden', 'Nur für die Administration.');
  return actor;
}

export function registerNetscanRoutes(r: Router, { db, config }: AppDeps): void {
  r.post('/api/v1/contacts/:id/netscan', async (req): Promise<NetscanDocResult> => {
    const actor = actorOf(req);
    requirePerm(actor, 'contacts.write');
    requirePerm(actor, 'files.write');
    const id = req.params.id!;
    if (!UUID_RE.test(id)) throw new ApiError('not_found', 'Kontakt nicht gefunden.');
    const raw = await readBody(req.raw, NETSCAN_MAX_BYTES);
    if (!raw.length) throw new ApiError('validation', 'Bitte die ZIP-Datei von cmx-netscan wählen.');
    return createNetscanDoc(db, config, actor, id, raw);
  });

  r.get('/api/v1/netscan', async (req): Promise<NetscanReport[]> => {
    admin(actorOf(req), 'files.read');
    return netscanReports(db);
  });

  r.post('/api/v1/netscan', async (req): Promise<NetscanDocResult> => {
    const actor = admin(actorOf(req), 'files.write');
    const raw = await readBody(req.raw, NETSCAN_MAX_BYTES);
    if (!raw.length) throw new ApiError('validation', 'Bitte die ZIP-Datei von cmx-netscan wählen.');
    return createNetscanDoc(db, config, actor, null, raw);
  });
}
