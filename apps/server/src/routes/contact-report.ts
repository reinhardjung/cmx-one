/**
 * Kundenbericht pro Kontakt (Reiny 20.12.2026): Karte „Kundenbericht“ am Kontakt (aktiv für den Lauf am 25., Abschnitte)
 * und Knopf „Kundenbericht als PDF“ (vom letzten 25. bis heute, ohne Versand, Ablage in Dateien → „Kundenberichte“).
 * Nur Administration.
 */
import { ApiError, CONTACT_REPORT_SECTIONS, type ContactReportSection } from '@cmx/contracts';
import { actorOf, type AppDeps } from '../app';
import type { Queryable } from '../db/pool';
import type { Actor } from '../engine/types';
import { requirePerm } from '../engine/repo';
import { isRecord, UUID_RE } from '../engine/values';
import type { Router } from '../http/http';
import { contactReportSettingsView, createContactReport, currentPeriod, saveContactReportSettings, sendContactReportNow } from '../reports/contact-report';

function admin(actor: Actor, perm: 'contacts.read' | 'contacts.write') {
  requirePerm(actor, perm);
  if (actor.user.role !== 'admin') throw new ApiError('forbidden', 'Nur für die Administration.');
}

async function contactId(q: Queryable, id: string): Promise<string> {
  if (!UUID_RE.test(id) || !(await q.query('SELECT 1 FROM contact WHERE id = $1 AND deleted_at IS NULL', [id])).rowCount) throw new ApiError('not_found', 'Kontakt nicht gefunden.');
  return id;
}

export function registerContactReportRoutes(r: Router, { db, config }: AppDeps): void {
  r.post('/api/v1/contacts/:id/report', async (req) => {
    admin(actorOf(req), 'contacts.read');
    const id = await contactId(db, req.params.id!);
    const now = new Date();
    const fileId = (await createContactReport(db, config, id, currentPeriod(now), now, false))!;
    const name = (await db.query('SELECT name FROM file WHERE id = $1', [fileId])).rows[0].name as string;
    return { fileId, name };
  });

  /** Test „Jetzt senden“: sofort an die Standard-E-Mail, ohne den Monatslauf als erledigt zu vermerken */
  r.post('/api/v1/contacts/:id/report/send', async (req) => {
    admin(actorOf(req), 'contacts.read');
    return sendContactReportNow(db, config, await contactId(db, req.params.id!));
  });

  r.get('/api/v1/contacts/:id/report-settings', async (req) => {
    admin(actorOf(req), 'contacts.read');
    return contactReportSettingsView(db, await contactId(db, req.params.id!));
  });

  r.put('/api/v1/contacts/:id/report-settings', async (req) => {
    const actor = actorOf(req);
    admin(actor, 'contacts.write');
    const id = await contactId(db, req.params.id!);
    const b = await req.body();
    if (!isRecord(b) || typeof b.enabled !== 'boolean' || !Array.isArray(b.sections) || !b.sections.every((x) => (CONTACT_REPORT_SECTIONS as readonly unknown[]).includes(x)))
      throw new ApiError('validation', 'Angaben zum Kundenbericht ungültig.');
    const sections = b.sections as ContactReportSection[];
    if (b.enabled && !sections.length) throw new ApiError('validation', 'Mindestens einen Abschnitt wählen.', [{ field: 'sections', message: 'Mindestens einen Abschnitt wählen.' }]);
    await saveContactReportSettings(db, id, actor.user.id, b.enabled, sections);
    return contactReportSettingsView(db, id);
  });
}
