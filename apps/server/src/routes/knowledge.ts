/**
 * Wissen und SLAs (Reiny 20.12.2026).
 * - /api/v1/knowledge-info: Adresse der Hilfeseite (für den Platzhalter {Link} und den Hinweis im Editor)
 * - /api/v1/sla-times: Reaktions- und Lösungszeit je Service-Level und Priorität (Nachschlagetabelle „Service-Level“)
 * - /api/v1/help/…: öffentliche Hilfeseite help.<Domain> ohne Anmeldung – nur lesend und nur Einträge mit „Für Kunden
 *   sichtbar“ (nicht archiviert, nicht im Papierkorb) samt ihren Bildern und Dateien.
 */
import { ApiError, helpExcerpt, knowledgeMatches, regionInfo, sanitizeRichText, type HelpEntry, type HelpEntrySummary, type HelpInfo, type SlaCalendar, type SlaLevelTimes } from '@cmx/contracts';
import { actorOf, type AppDeps } from '../app';
import { requirePerm } from '../engine/repo';
import { isRecord, UUID_RE } from '../engine/values';
import type { Router } from '../http/http';
import { listSlaTimes, loadSlaCalendar, saveSlaCalendar, saveSlaTimes } from '../sla';
import { serveObject } from './files';

export const helpUrl = (config: AppDeps['config']) => config.helpOrigin ?? `${config.publicOrigin}/help`;

/** Name im Kopf der Hilfeseite: eigene Firma, sonst „Hilfe“ */
export async function helpTitle(db: AppDeps['db']): Promise<string> {
  const own = (await db.query(`SELECT company_name, display_name FROM contact WHERE is_own_company AND kind = 'organization' AND deleted_at IS NULL LIMIT 1`)).rows[0];
  return (own?.company_name || own?.display_name || 'Hilfe') as string;
}

interface PublicRow {
  id: string;
  title: string;
  body: string;
  keywords: string;
  category_id: string | null;
  category: string | null;
  updated_at: Date;
}

export function registerKnowledgeRoutes(r: Router, { db, config }: AppDeps): void {
  r.get('/api/v1/knowledge-info', async (req): Promise<{ helpUrl: string }> => {
    requirePerm(actorOf(req), 'tickets.read');
    return { helpUrl: helpUrl(config) };
  });

  /* ------------------------------------------------------------ SLA-Zeiten je Stufe */
  r.get('/api/v1/sla-times', async (req): Promise<SlaLevelTimes[]> => {
    actorOf(req);
    return listSlaTimes(db);
  });
  r.put('/api/v1/sla-times/:id', async (req): Promise<SlaLevelTimes> => {
    requirePerm(actorOf(req), 'lookups.write');
    const id = req.params.id!;
    if (!UUID_RE.test(id)) throw new ApiError('not_found', 'Service-Level nicht gefunden.');
    const b = await req.body();
    if (!isRecord(b)) throw new ApiError('validation', 'Ungültige Zeiten.');
    return saveSlaTimes(db, id.toLowerCase(), b.times);
  });
  // Bürozeiten der SLA-Uhr (22.12.2026): Einstellungen → Tickets
  r.get('/api/v1/sla-calendar', async (req): Promise<SlaCalendar> => {
    actorOf(req);
    return loadSlaCalendar(db);
  });
  r.put('/api/v1/sla-calendar', async (req): Promise<SlaCalendar> => {
    requirePerm(actorOf(req), 'settings.manage');
    return saveSlaCalendar(db, await req.body());
  });

  /* ------------------------------------------------------------ Hilfeseite (öffentlich) */
  const publicRows = async (): Promise<PublicRow[]> =>
    (
      await db.query(
        `SELECT k.id::text, k.title, k.body, k.keywords, k.category_id::text, l.label AS category, k.updated_at
           FROM knowledge_entry k LEFT JOIN lookup_value l ON l.id = k.category_id
          WHERE k.public AND k.deleted_at IS NULL AND NOT k.archived
          ORDER BY l.sort_order NULLS LAST, k.title COLLATE cmx_sort LIMIT 2000`,
      )
    ).rows as PublicRow[];
  const summary = (k: PublicRow): HelpEntrySummary => ({ id: k.id, title: k.title, categoryId: k.category_id, category: k.category ?? '', excerpt: helpExcerpt(k.body), updatedAt: new Date(k.updated_at).toISOString() });

  r.get(
    '/api/v1/help/info',
    async (): Promise<HelpInfo> => {
      const inbox = (await db.query(`SELECT address::text FROM ticket_inbox WHERE enabled ORDER BY (sender_policy = 'any') DESC, label LIMIT 1`)).rows[0];
      const rows = await publicRows();
      const cats = new Map<string, { id: string; label: string; count: number }>();
      for (const k of rows) if (k.category_id) cats.set(k.category_id, { id: k.category_id, label: k.category ?? '', count: (cats.get(k.category_id)?.count ?? 0) + 1 });
      return { title: await helpTitle(db), contactEmail: (inbox?.address as string | undefined) ?? null, region: regionInfo(), categories: [...cats.values()] };
    },
    { public: true },
  );

  r.get(
    '/api/v1/help/entries',
    async (req): Promise<HelpEntrySummary[]> => {
      const q = (req.query.get('q') ?? '').slice(0, 100);
      const cat = req.query.get('category');
      return (await publicRows()).filter((k) => (!cat || k.category_id === cat) && knowledgeMatches(k, q)).map(summary);
    },
    { public: true },
  );

  r.get(
    '/api/v1/help/entries/:id',
    async (req): Promise<HelpEntry> => {
      const id = req.params.id!;
      if (!UUID_RE.test(id)) throw new ApiError('not_found', 'Anleitung nicht gefunden.');
      const k = (await publicRows()).find((x) => x.id === id.toLowerCase());
      if (!k) throw new ApiError('not_found', 'Anleitung nicht gefunden.');
      const files = (
        await db.query(
          `SELECT f.id::text, f.name, f.mime_type FROM file_link l JOIN file f ON f.id = l.file_id AND f.deleted_at IS NULL
            WHERE l.entity_type = 'knowledge' AND l.entity_id = $1 ORDER BY l.position`,
          [k.id],
        )
      ).rows;
      return { ...summary(k), html: sanitizeRichText(k.body), files: files.map((f) => ({ id: f.id, name: f.name, image: /^image\/(png|jpeg|webp|gif|avif)$/.test(f.mime_type) })) };
    },
    { public: true },
  );

  r.get(
    '/api/v1/help/files/:id',
    async (req) => {
      const id = req.params.id!;
      if (!UUID_RE.test(id)) throw new ApiError('not_found', 'Datei nicht gefunden.');
      // nur Dateien sichtbarer Anleitungen
      const f = (
        await db.query(
          `SELECT f.storage_key, f.name, f.mime_type, f.size_bytes FROM file f
            WHERE f.id = $1 AND f.deleted_at IS NULL AND EXISTS (
              SELECT 1 FROM file_link l JOIN knowledge_entry k ON k.id = l.entity_id
               WHERE l.file_id = f.id AND l.entity_type = 'knowledge' AND k.public AND k.deleted_at IS NULL AND NOT k.archived)`,
          [id],
        )
      ).rows[0];
      if (!f) throw new ApiError('not_found', 'Datei nicht gefunden.');
      const image = /^image\/(png|jpeg|webp|gif|avif)$/.test(f.mime_type);
      return serveObject(config.storageDir, f.storage_key, { name: f.name, mimeType: f.mime_type, sizeBytes: Number(f.size_bytes) }, undefined, !image);
    },
    { public: true },
  );
}
