/**
 * Kundenbericht pro Kontakt (Reiny 20.12.2026): Knopf „Kundenbericht als PDF“ im Kontakt-Editor erzeugt den Bericht
 * vom letzten 25. bis heute und legt ihn in Dateien → „Kundenberichte“ ab, ohne Versand. Nur Administration.
 */
import { ApiError } from '@cmx/contracts';
import { actorOf, type AppDeps } from '../app';
import { requirePerm } from '../engine/repo';
import { UUID_RE } from '../engine/values';
import type { Router } from '../http/http';
import { createContactReport, currentPeriod } from '../reports/contact-report';

export function registerContactReportRoutes(r: Router, { db, config }: AppDeps): void {
  r.post('/api/v1/contacts/:id/report', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'contacts.read');
    if (actor.user.role !== 'admin') throw new ApiError('forbidden', 'Nur für die Administration.');
    const id = req.params.id!;
    if (!UUID_RE.test(id)) throw new ApiError('not_found', 'Kontakt nicht gefunden.');
    const now = new Date();
    const period = currentPeriod(now);
    const fileId = (await createContactReport(db, config, id, period, now, false))!;
    const name = (await db.query('SELECT name FROM file WHERE id = $1', [fileId])).rows[0].name as string;
    return { fileId, name };
  });
}
