/**
 * „Website erstellen“ an der Instanz (Reiny 23.12.2026): Beschreibung und Bilder, Generierung mit Claude starten,
 * verfolgen und abbrechen. Starten nur Administration; Bilder werden an ihren ersten Bytes geprüft.
 */
import { ApiError, BRIEF_IMAGE_BYTES, BRIEF_IMAGES_MAX, BRIEF_LANGUAGE, capabilityOf, CHANGE_REQUEST_MAX, claudeModelLabel, cleanLight, siteBriefIssues, type SiteBrief, type SiteBriefImage, type SiteGenerationBlocker, type SiteGenerationInfo, type SiteGenerationPreview } from '@cmx/contracts';
import { randomUUID } from 'node:crypto';
import { actorOf, type AppDeps } from '../app';
import { audit } from '../audit';
import { withTx, type Queryable } from '../db/pool';
import { requirePerm } from '../engine/repo';
import type { Actor } from '../engine/types';
import { isRecord, UUID_RE } from '../engine/values';
import { RawResponse, type Router } from '../http/http';
import { cancelGeneration, generationRuns, manualCommits, startGeneration, type SiteTarget } from '../websites/generate';
import type { SiteKind } from '../websites/site-rules';
import { ensureWordpressRepo } from './websites';
import { claudeMonthMicro, claudeReady, claudeSettingsRow } from './claude';

const usd = (micro: number) => Math.round(micro / 10_000) / 100;

/** Bildtyp aus den ersten Bytes; null = kein erlaubtes Bild */
export function imageType(b: Buffer): 'image/jpeg' | 'image/png' | 'image/webp' | null {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b.length > 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

interface Inst {
  id: string;
  server_id: string | null;
  kind: SiteKind;
}
async function siteInstance(q: Queryable, id: string): Promise<Inst> {
  const i = UUID_RE.test(id) ? (await q.query('SELECT id::text, server_id::text, application FROM instance WHERE id = $1 AND deleted_at IS NULL', [id])).rows[0] : null;
  if (!i) throw new ApiError('not_found', 'Instanz nicht gefunden.');
  const kind = capabilityOf(i.application);
  if (kind !== 'astro' && kind !== 'wordpress') throw new ApiError('validation', 'Nur für Instanzen vom Typ Astro oder WordPress.');
  return { id: i.id, server_id: i.server_id, kind };
}

const imageDto = (r: Record<string, unknown>): SiteBriefImage => ({ id: r.id as string, name: r.name as string, mime: r.mime as string, size: Number(r.size), alt: r.alt as string });
async function briefOf(q: Queryable, id: string): Promise<SiteBrief> {
  const b = (await q.query('SELECT * FROM site_brief WHERE instance_id = $1', [id])).rows[0];
  const images = (await q.query('SELECT id::text, name, mime, alt, octet_length(data) AS size FROM site_brief_image WHERE instance_id = $1 AND position IS NOT NULL ORDER BY position', [id])).rows.map(imageDto);
  return { description: b?.description ?? '', pages: b?.pages ?? '', style: b?.style ?? '', language: b?.language ?? BRIEF_LANGUAGE, contact: b?.contact ?? '', images, version: b?.version ?? 0 };
}

export function registerSiteGenerationRoutes(r: Router, { db, config, log = () => undefined }: AppDeps): void {
  const admin = (actor: Actor) => {
    requirePerm(actor, 'instances.write');
    if (actor.user.role !== 'admin') throw new ApiError('forbidden', 'Nur für die Administration.');
  };

  /** erster fehlender Punkt, in der Reihenfolge, in der man ihn behebt */
  async function check(i: Inst): Promise<{ blocker: SiteGenerationBlocker } | { blocker: null; target: SiteTarget }> {
    const no = (text: string, where: SiteGenerationBlocker['where'] = null) => ({ blocker: { text, where } });
    if (!i.server_id) return no('Zuerst einen Server wählen und speichern.', 'server');
    const ready = (await db.query("SELECT 1 FROM server_hosting h JOIN server_capability c ON c.server_id = h.server_id AND c.capability = $2 WHERE h.server_id = $1 AND h.state = 'ready'", [i.server_id, i.kind])).rowCount;
    if (!ready) return no('Der Server ist noch nicht vorbereitet („Server vorbereiten“ im Server).', 'server');
    const run = (await db.query("SELECT kind, state, waiting_dns FROM hosting_run WHERE instance_id = $1 AND kind IN ('create', 'remove') ORDER BY started_at DESC LIMIT 1", [i.id])).rows[0];
    if (run?.kind === 'create' && run.waiting_dns) return no('Der DNS-Eintrag der Temp-Domain zeigt noch nicht auf den Server („Auf dem Server“ → „Erneut prüfen“).', 'hosting');
    const created = (await db.query("SELECT kind FROM hosting_run WHERE instance_id = $1 AND kind IN ('create', 'remove') AND state = 'ok' ORDER BY started_at DESC LIMIT 1", [i.id])).rows[0];
    if (created?.kind !== 'create') return no('Die Website ist auf dem Server noch nicht angelegt („Auf Server anlegen“).', 'hosting');
    if (!(await db.query('SELECT 1 FROM instance_stage WHERE instance_id = $1', [i.id])).rowCount) return no('Diese Website hat keine Temp-Domain. Neue Fassungen kommen immer zuerst dorthin, darum geht es hier nicht.', 'hosting');
    const w = (await db.query('SELECT repo_owner, repo_name, repo_error, default_branch FROM website WHERE instance_id = $1', [i.id])).rows[0];
    // WordPress bekommt sein Repo erst beim ersten Lauf (ensureWordpressRepo)
    if (!config.forgejo) return no('Forgejo ist nicht eingerichtet, dort liegen die Dateien der Website.', 'repo');
    if (i.kind === 'astro' && (!w?.repo_owner || !w.repo_name || w.repo_error)) return no('Das Repo der Website fehlt noch (Karte „Repository“).', 'repo');
    if (!(await db.query("SELECT 1 FROM site_brief WHERE instance_id = $1 AND btrim(description) <> ''", [i.id])).rowCount) return no('Zuerst eine Beschreibung eintragen und speichern.', 'brief');
    const s = await claudeSettingsRow(db);
    if (!claudeReady(s)) return no('Claude ist noch nicht eingerichtet (Einstellungen → KI-Zugang).', 'settings');
    if ((await claudeMonthMicro(db)) >= s.month_limit_micro) return no('Die Höchstkosten für diesen Monat sind erreicht (Einstellungen → KI-Zugang).', 'settings');
    return { blocker: null, target: { instanceId: i.id, kind: i.kind, owner: w?.repo_owner ?? '', repo: w?.repo_name ?? '', branch: w?.default_branch ?? 'main' } };
  }
  async function info(i: Inst): Promise<SiteGenerationInfo> {
    const runs = await generationRuns(db, i.id);
    const s = await claudeSettingsRow(db);
    const c = await check(i);
    return {
      kind: i.kind,
      blocker: runs.some((x) => x.state === 'running') ? { text: 'Es läuft gerade eine Generierung.', where: null } : c.blocker,
      model: claudeModelLabel(s.model),
      runLimitUsd: usd(s.run_limit_micro),
      monthLimitUsd: usd(s.month_limit_micro),
      monthUsedUsd: usd(await claudeMonthMicro(db)),
      stageDomain: (await db.query('SELECT stage_domain FROM instance_stage WHERE instance_id = $1', [i.id])).rows[0]?.stage_domain ?? null,
      runs,
    };
  }

  /* ------------------------------------------------------------ Beschreibung */
  r.get('/api/v1/instances/:id/site-brief', async (req) => {
    requirePerm(actorOf(req), 'instances.read');
    return briefOf(db, (await siteInstance(db, req.params.id!)).id);
  });

  r.put('/api/v1/instances/:id/site-brief', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'instances.write');
    const i = await siteInstance(db, req.params.id!);
    const b = await req.body();
    if (!isRecord(b)) throw new ApiError('validation', 'Bitte Eingaben prüfen.');
    const s = (k: string) => (typeof b[k] === 'string' ? cleanLight((b[k] as string).replace(/\r\n/g, '\n').trim()) : '');
    const images = (Array.isArray(b.images) ? b.images : []).filter(isRecord).map((x) => ({ id: String(x.id), alt: String(x.alt ?? '').trim() }));
    const input = { description: s('description'), pages: s('pages'), style: s('style'), language: s('language'), contact: s('contact'), images };
    const errs = siteBriefIssues(input);
    if (images.some((x) => !UUID_RE.test(x.id)) || new Set(images.map((x) => x.id)).size !== images.length) errs.push({ field: 'images', message: 'Ungültige Bilder.' });
    if (errs.length) throw new ApiError('validation', 'Bitte Eingaben prüfen.', errs);
    return withTx(db, async (tx) => {
      const conflict = () => new ApiError('conflict', 'Die Beschreibung wurde inzwischen geändert. Bitte neu laden.');
      const v = [i.id, input.description, input.pages, input.style, input.language, input.contact, actor.user.id];
      const done =
        b.expectedVersion === 0
          ? await tx.query('INSERT INTO site_brief (instance_id, description, pages, style, language, contact, updated_by) VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT DO NOTHING RETURNING version', v)
          : await tx.query('UPDATE site_brief SET description = $2, pages = $3, style = $4, language = $5, contact = $6, updated_by = $7, updated_at = now(), version = version + 1 WHERE instance_id = $1 AND version = $8 RETURNING version', [...v, Number(b.expectedVersion) || 0]);
      if (!done.rowCount) throw conflict();
      const known = new Set((await tx.query('SELECT id::text FROM site_brief_image WHERE instance_id = $1 FOR UPDATE', [i.id])).rows.map((x) => x.id as string));
      if (images.some((x) => !known.has(x.id))) throw new ApiError('validation', 'Ein Bild fehlt; bitte neu hochladen.', [{ field: 'images', message: 'Ein Bild fehlt; bitte neu hochladen.' }]);
      // entfernte Bilder löschen; frisch hochgeladene einer anderen Person (position IS NULL) bleiben
      await tx.query('DELETE FROM site_brief_image WHERE instance_id = $1 AND position IS NOT NULL AND id <> ALL($2::uuid[])', [i.id, images.map((x) => x.id)]);
      for (const [n, x] of images.entries()) await tx.query('UPDATE site_brief_image SET position = $2, alt = $3 WHERE id = $1', [x.id, n, x.alt]);
      await audit(tx, actor, 'instance', i.id, 'update', 'Beschreibung der Website gespeichert');
      return briefOf(tx, i.id);
    });
  });

  /** Bild hochladen (roher Inhalt); es gehört erst mit dem Speichern der Beschreibung dazu */
  r.post('/api/v1/instances/:id/site-brief/images', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'instances.write');
    const i = await siteInstance(db, req.params.id!);
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const c of req.raw) {
      size += (c as Buffer).length;
      if (size > BRIEF_IMAGE_BYTES) throw new ApiError('validation', 'Jedes Bild darf höchstens 5 MB gross sein.', [{ field: 'images', message: 'Höchstens 5 MB je Bild.' }]);
      chunks.push(c as Buffer);
    }
    const data = Buffer.concat(chunks);
    const mime = imageType(data);
    if (!mime) throw new ApiError('validation', 'Nur Bilder im Format JPEG, PNG oder WebP.', [{ field: 'images', message: 'Nur JPEG, PNG oder WebP.' }]);
    let name = 'Bild';
    try {
      name = decodeURIComponent(String(req.raw.headers['x-file-name'] ?? '')).replace(/[\x00-\x1f\x7f/\\]/g, '').trim().slice(0, 120) || name;
    } catch {
      /* ungültig kodierter Name */
    }
    await db.query("DELETE FROM site_brief_image WHERE position IS NULL AND created_at < now() - interval '1 day'");
    const open = Number((await db.query('SELECT count(*) AS n FROM site_brief_image WHERE instance_id = $1 AND position IS NULL', [i.id])).rows[0].n);
    if (open >= BRIEF_IMAGES_MAX * 3) throw new ApiError('conflict', 'Zu viele Bilder hochgeladen, ohne zu speichern. Bitte zuerst speichern.');
    const row = (await db.query('INSERT INTO site_brief_image (id, instance_id, name, mime, data) VALUES ($1, $2, $3, $4, $5) RETURNING id::text, name, mime, alt, octet_length(data) AS size', [randomUUID(), i.id, name, mime, data])).rows[0];
    return imageDto(row);
  });

  r.get('/api/v1/instances/:id/site-brief/images/:image', async (req) => {
    requirePerm(actorOf(req), 'instances.read');
    const i = await siteInstance(db, req.params.id!);
    const x = UUID_RE.test(req.params.image!) ? (await db.query('SELECT mime, data FROM site_brief_image WHERE id = $1 AND instance_id = $2', [req.params.image, i.id])).rows[0] : null;
    if (!x) throw new ApiError('not_found', 'Bild nicht gefunden.');
    return new RawResponse(200, { 'Content-Type': x.mime, 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'" }, x.data);
  });

  /* ------------------------------------------------------------ Generierung */
  r.get('/api/v1/instances/:id/generation', async (req) => {
    requirePerm(actorOf(req), 'instances.read');
    return info(await siteInstance(db, req.params.id!));
  });

  r.get('/api/v1/instances/:id/generation/preview', async (req): Promise<SiteGenerationPreview> => {
    admin(actorOf(req));
    const c = await check(await siteInstance(db, req.params.id!));
    if (c.blocker) throw new ApiError('conflict', c.blocker.text);
    if (!c.target.repo) return { manualCommits: 0 };
    return { manualCommits: await manualCommits(db, config.forgejo!, c.target).catch(() => 0) };
  });

  r.post('/api/v1/instances/:id/generation', async (req) => {
    const actor = actorOf(req);
    admin(actor);
    const i = await siteInstance(db, req.params.id!);
    const b = await req.body();
    const change = isRecord(b) && typeof b.changeRequest === 'string' ? cleanLight(b.changeRequest.trim()) : '';
    if (change.length > CHANGE_REQUEST_MAX) throw new ApiError('validation', 'Höchstens 4000 Zeichen.', [{ field: 'changeRequest', message: 'Höchstens 4000 Zeichen.' }]);
    const c = await check(i);
    if (c.blocker) throw new ApiError('conflict', c.blocker.text);
    // läuft schon einer, gar nicht erst am Repo arbeiten
    if ((await generationRuns(db, i.id)).some((x) => x.state === 'running')) throw new ApiError('conflict', 'Für diese Website läuft schon eine Generierung.');
    const target = i.kind === 'wordpress' ? { ...c.target, ...(await ensureWordpressRepo(db, req.keys, config, actor, i.id)) } : c.target;
    await startGeneration(db, config, req.keys, actor, target, { changeRequest: change, overwritePages: i.kind === 'wordpress' && isRecord(b) && b.overwritePages === true }, log);
    return info(i);
  });

  r.post('/api/v1/instances/:id/generation/cancel', async (req) => {
    admin(actorOf(req));
    const i = await siteInstance(db, req.params.id!);
    if (!(await cancelGeneration(db, i.id))) throw new ApiError('conflict', 'Es läuft keine Generierung.');
    return info(i);
  });
}
