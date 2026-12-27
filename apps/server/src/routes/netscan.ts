/**
 * Netzwerkdokumentation aus cmx-netscan (Reiny 20.12.2026): ZIP bzw. inventur.json am Kontakt hochladen → PDF in
 * Dateien → „Netzwerkdokumentationen“, dem Kontakt zugeordnet. Rechte: Kontakt bearbeiten und Dateien anlegen.
 * Seite „NetScan“ unter System (24.12.2026): Datei prüfen, Kunde wählen oder Name eingeben, Netze mit allen Scans; nur Administration.
 */
import { ApiError, type NetscanCheck, type NetscanDocResult, type NetscanOverview } from '@cmx/contracts';
import { actorOf, type AppDeps } from '../app';
import { requirePerm } from '../engine/repo';
import { UUID_RE } from '../engine/values';
import { readBody, type Router } from '../http/http';
import type { Actor } from '../engine/types';
import { createNetscanDoc, NETSCAN_MAX_BYTES, netscanOverview, netscanSkript, pruefeNetscan } from '../netscan/create';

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

  r.get('/api/v1/netscan', async (req): Promise<NetscanOverview> => {
    admin(actorOf(req), 'files.read');
    return netscanOverview(db);
  });

  r.get('/api/v1/netscan/script', async (req): Promise<{ content: string }> => {
    admin(actorOf(req), 'files.write');
    return { content: netscanSkript() };
  });

  const datei = async (raw: Parameters<typeof readBody>[0]) => {
    const b = await readBody(raw, NETSCAN_MAX_BYTES);
    if (!b.length) throw new ApiError('validation', 'Bitte die ZIP-Datei von cmx-netscan wählen.');
    return b;
  };

  r.post('/api/v1/netscan/check', async (req): Promise<NetscanCheck> => {
    admin(actorOf(req), 'files.write');
    return pruefeNetscan(db, await datei(req.raw));
  });

  // Rohdaten im Rumpf, darum steht „Wessen Netz?“ in der Adresse
  r.post('/api/v1/netscan', async (req): Promise<NetscanDocResult> => {
    const actor = admin(actorOf(req), 'files.write');
    const id = (k: string) => {
      const v = req.query.get(k);
      if (v && !UUID_RE.test(v)) throw new ApiError('validation', 'Bitte den Kunden aus der Liste wählen.');
      return v || null;
    };
    const owner = { networkId: id('network'), contactId: id('contact'), name: (req.query.get('name') ?? '').replace(/[\s\p{Cc}]+/gu, ' ').trim() };
    if (!owner.contactId && !owner.name) throw new ApiError('validation', 'Bitte angeben, wessen Netz das ist.', [{ field: 'name', message: 'Bitte angeben, wessen Netz das ist.' }]);
    if (owner.name.length > 120) throw new ApiError('validation', 'Der Name ist zu lang.', [{ field: 'name', message: 'Der Name ist zu lang.' }]);
    return createNetscanDoc(db, config, actor, owner, await datei(req.raw));
  });
}
