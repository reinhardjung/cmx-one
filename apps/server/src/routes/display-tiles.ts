/**
 * Eigene Kacheln und Vorlagen der Displays (Regel 113) – nur Administration, Änderungen protokolliert. Die Sperre bei
 * „Öffentlich“ gilt doppelt: Speichern lehnt gesperrte Kacheln ab, und beim Anzeigen rechnet der Server sie nie aus.
 */
import {
  ApiError,
  canSeeTile,
  displayTemplateIssues,
  displayTileIssues,
  normalizeTile,
  freeTemplateName,
  READY_TEMPLATES,
  readyTemplate,
  type ReadyTemplate,
  tilePreviews,
  type AvailableTileSource,
  type DashboardTile,
  type DisplayTemplate,
  type DisplayTemplateInput,
  type DisplayTile,
  type DisplayTileInput,
  type FieldError,
  type Note,
  type TemplatePlace,
  type TemplateView,
  type TileView,
} from '@cmx/contracts';
import { randomUUID } from 'node:crypto';
import { actorOf, type AppDeps } from '../app';
import { audit } from '../audit';
import { withTx, type Db, type Queryable } from '../db/pool';
import { availableTileSources, loadPublicCameras, tileViews, type FactsConfig } from '../display/facts';
import { loadChildList, requirePerm, saveChildList } from '../engine/repo';
import type { Actor } from '../engine/types';
import { noteChild } from '../entities';
import type { Req, Router } from '../http/http';

const TILE_NOTES = noteChild('display_tile');
const TEMPLATE_NOTES = noteChild('display_template');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
type Row = Record<string, unknown>;
const iso = (v: unknown) => new Date(v as string).toISOString();
const fail = (issues: FieldError[]) => {
  if (issues.length) throw new ApiError('validation', issues[0]!.message, issues);
};
const admin = (req: Req): Actor => {
  const a = actorOf(req);
  requirePerm(a, 'settings.manage');
  return a;
};

/* ------------------------------------------------------------------------------- Kacheln */
const tileOf = (r: Row, subjects: Row[]): DisplayTileInput => ({
  name: r.name as string,
  title: r.title as string,
  source: r.source as string,
  subjects: subjects.filter((s) => s.tile_id === r.id).map((s) => ({ id: s.subject_id as string, label: s.label as string })),
  metric: r.metric as string,
  type: r.type as DisplayTileInput['type'],
  period: r.period as DisplayTileInput['period'],
  compare: r.compare as boolean,
  better: r.better as DisplayTileInput['better'],
  warn: r.warn as number | null,
  crit: r.crit as number | null,
  target: r.target as number | null,
  text: r.text as string,
  dashboard: r.dashboard as boolean,
});
/** ids = null: alle */
async function loadTiles(q: Queryable, ids: string[] | null): Promise<DisplayTile[]> {
  const rows = (await q.query('SELECT * FROM display_tile WHERE $1::uuid[] IS NULL OR id = ANY($1) ORDER BY lower(name), created_at', [ids])).rows as Row[];
  const all = rows.map((r) => r.id as string);
  const subjects = (await q.query('SELECT * FROM display_tile_subject WHERE tile_id = ANY($1::uuid[]) ORDER BY position', [all])).rows as Row[];
  const used = (await q.query('SELECT p.tile_id, t.id, t.name FROM display_template_tile p JOIN display_template t ON t.id = p.template_id WHERE p.tile_id = ANY($1::uuid[]) ORDER BY lower(t.name)', [all])).rows as Row[];
  const notes = await loadChildList(q, TILE_NOTES, all);
  return rows.map((r) => ({
    id: r.id as string,
    ...tileOf(r, subjects),
    notes: (notes.get(r.id as string) ?? []) as unknown as Note[],
    usedIn: used.filter((u) => u.tile_id === r.id).map((u) => ({ id: u.id as string, name: u.name as string })),
    createdAt: iso(r.created_at),
    updatedAt: iso(r.updated_at),
    version: Number(r.version),
  }));
}
async function oneTile(q: Queryable, id: string): Promise<DisplayTile> {
  const t = UUID.test(id) ? (await loadTiles(q, [id]))[0] : undefined;
  if (!t) throw new ApiError('not_found', 'Kachel nicht gefunden.');
  return t;
}
function validTile(b: unknown): DisplayTileInput {
  fail(displayTileIssues(b));
  return normalizeTile(b as DisplayTileInput);
}
async function writeTile(q: Queryable, id: string, t: DisplayTileInput, actor: Actor | null, isNew: boolean): Promise<void> {
  const v = [id, t.name, t.title, t.source, t.metric, t.type, t.period, t.compare, t.better, t.warn, t.crit, t.target, t.text, t.dashboard];
  if (isNew) await q.query('INSERT INTO display_tile (id, name, title, source, metric, type, period, compare, better, warn, crit, target, text, dashboard, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)', [...v, actor?.user.id ?? null]);
  else
    await q.query(
      'UPDATE display_tile SET name = $2, title = $3, source = $4, metric = $5, type = $6, period = $7, compare = $8, better = $9, warn = $10, crit = $11, target = $12, text = $13, dashboard = $14, updated_at = now(), version = version + 1 WHERE id = $1',
      v,
    );
  await q.query('DELETE FROM display_tile_subject WHERE tile_id = $1', [id]);
  if (t.subjects.length)
    await q.query('INSERT INTO display_tile_subject (tile_id, position, subject_id, label) SELECT $1, n, s, l FROM unnest($2::text[], $3::text[]) WITH ORDINALITY AS x(s, l, n)', [id, t.subjects.map((s) => s.id), t.subjects.map((s) => s.label)]);
}

/* ------------------------------------------------------------------------------- Vorlagen */
async function loadTemplates(q: Queryable, ids: string[] | null): Promise<DisplayTemplate[]> {
  const rows = (await q.query('SELECT * FROM display_template WHERE $1::uuid[] IS NULL OR id = ANY($1) ORDER BY lower(name), created_at', [ids])).rows as Row[];
  const all = rows.map((r) => r.id as string);
  const places = (await q.query('SELECT * FROM display_template_tile WHERE template_id = ANY($1::uuid[]) ORDER BY y, x', [all])).rows as Row[];
  const used = (await q.query('SELECT DISTINCT p.template_id, d.id, d.name FROM display_device_template p JOIN display_device d ON d.id = p.device_id WHERE p.template_id = ANY($1::uuid[]) ORDER BY d.name', [all])).rows as Row[];
  const notes = await loadChildList(q, TEMPLATE_NOTES, all);
  return rows.map((r) => ({
    id: r.id as string,
    name: r.name as string,
    usage: r.usage as DisplayTemplate['usage'],
    design: r.design as DisplayTemplate['design'],
    format: r.format as DisplayTemplate['format'],
    tiles: places.filter((p) => p.template_id === r.id).map((p) => ({ tileId: p.tile_id as string, x: p.x as number, y: p.y as number, w: p.w as number, h: p.h as number })),
    notes: (notes.get(r.id as string) ?? []) as unknown as Note[],
    usedOn: used.filter((u) => u.template_id === r.id).map((u) => ({ id: u.id as string, name: u.name as string })),
    createdAt: iso(r.created_at),
    updatedAt: iso(r.updated_at),
    version: Number(r.version),
  }));
}
async function oneTemplate(q: Queryable, id: string): Promise<DisplayTemplate> {
  const t = UUID.test(id) ? (await loadTemplates(q, [id]))[0] : undefined;
  if (!t) throw new ApiError('not_found', 'Vorlage nicht gefunden.');
  return t;
}
async function validTemplate(q: Queryable, b: unknown): Promise<DisplayTemplateInput> {
  const ids = Array.isArray((b as DisplayTemplateInput | null)?.tiles) ? (b as DisplayTemplateInput).tiles.map((t) => String(t?.tileId)).filter((x) => UUID.test(x)) : [];
  // gesperrt bis zum Ende der Transaktion: eine Kachel darf währenddessen nicht auf Beträge oder Namen wechseln
  await q.query('SELECT 1 FROM display_tile WHERE id = ANY($1::uuid[]) FOR SHARE', [ids]);
  const tiles = new Map((await loadTiles(q, ids)).map((t) => [t.id, t]));
  fail(displayTemplateIssues(b, (id) => tiles.get(id), await loadPublicCameras(q)));
  const o = b as DisplayTemplateInput;
  return { name: o.name.trim(), usage: o.usage, design: o.design, format: o.format, tiles: o.tiles.map(({ tileId, x, y, w, h }) => ({ tileId, x, y, w, h })) };
}
async function writeTemplate(q: Queryable, id: string, t: DisplayTemplateInput, actor: Actor | null, isNew: boolean): Promise<void> {
  if (isNew) await q.query('INSERT INTO display_template (id, name, usage, design, format, created_by) VALUES ($1,$2,$3,$4,$5,$6)', [id, t.name, t.usage, t.design, t.format, actor?.user.id ?? null]);
  else await q.query('UPDATE display_template SET name = $2, usage = $3, design = $4, format = $5, updated_at = now(), version = version + 1 WHERE id = $1', [id, t.name, t.usage, t.design, t.format]);
  await q.query('DELETE FROM display_template_tile WHERE template_id = $1', [id]);
  for (const p of t.tiles) await q.query('INSERT INTO display_template_tile (template_id, tile_id, x, y, w, h) VALUES ($1,$2,$3,$4,$5,$6)', [id, p.tileId, p.x, p.y, p.w, p.h]);
}

/** Kamerazugriffe über Kacheln protokollieren, je Betrachter höchstens einmal pro Stunde (Displays fragen laufend ab) */
const cameraLog = new Map<string, number>();
async function logCameras(db: Db, actor: Actor | null, who: string, tiles: DisplayTileInput[]): Promise<void> {
  const names = [...new Set(tiles.filter((t) => t.source === 'cameras').flatMap((t) => t.subjects.map((x) => x.label)))];
  if (!names.length) return;
  const key = `${who}|${names.join('|')}`;
  if (Date.now() - (cameraLog.get(key) ?? 0) < 3600_000) return;
  cameraLog.set(key, Date.now());
  if (cameraLog.size > 1000) cameraLog.delete(cameraLog.keys().next().value!);
  await audit(db, actor, 'video', 'snapshot', 'export', `Kamerabild in einer Kachel abgerufen: ${names.join(', ')} (${who})`);
}

/** Vorlagen eines Displays, fertig gerechnet; ohne Namen von Vorlage und Kachel */
export async function deviceTemplateViews(db: Db, cfg: FactsConfig, deviceId: string, deviceName: string): Promise<TemplateView[]> {
  const list = (await db.query('SELECT template_id, seconds FROM display_device_template WHERE device_id = $1 ORDER BY position', [deviceId])).rows as { template_id: string; seconds: number }[];
  const templates = new Map((await loadTemplates(db, list.map((x) => x.template_id))).map((t) => [t.id, t]));
  const tiles = new Map((await loadTiles(db, [...new Set([...templates.values()].flatMap((t) => t.tiles.map((p) => p.tileId)))])).map((t) => [t.id, t]));
  // je Einsatz einmal rechnen, damit jede Quelle nur einmal geladen wird
  const views = new Map<string, TileView>();
  for (const usage of ['public', 'internal'] as const) {
    const ids = [...new Set([...templates.values()].filter((t) => t.usage === usage).flatMap((t) => t.tiles.map((p) => p.tileId)))];
    const out = await tileViews(db, cfg, ids.map((id) => tiles.get(id)!), { isPublic: usage === 'public' });
    ids.forEach((id, i) => views.set(`${usage}:${id}`, out[i]![0]!));
  }
  await logCameras(db, null, `Display ${deviceName}`, [...templates.values()].flatMap((t) => t.tiles.map((p) => tiles.get(p.tileId)!)));
  return list.map((x) => {
    const t = templates.get(x.template_id)!;
    return { design: t.design, format: t.format, seconds: x.seconds, tiles: t.tiles.map(({ x: px, y, w, h, tileId }) => ({ x: px, y, w, h, view: views.get(`${t.usage}:${tileId}`)! })) };
  });
}
/** Mitgelieferte Vorlage als eigene anlegen: gleiche Kacheln werden wiederverwendet, fehlende angelegt */
async function insertReady(q: Queryable, ready: ReadyTemplate, actor: Actor | null): Promise<string> {
  const same = (t: DisplayTileInput) => JSON.stringify(normalizeTile(t));
  const known = new Map((await loadTiles(q, null)).map((t) => [same(t), t.id]));
  const tiles: TemplatePlace[] = [];
  for (const p of ready.tiles) {
    let id = known.get(same(p.tile));
    if (!id) {
      id = randomUUID();
      await writeTile(q, id, normalizeTile(p.tile), actor, true);
      if (actor) await audit(q, actor, 'display_tile', id, 'create', `Kachel angelegt: ${p.tile.name}`);
    }
    tiles.push({ tileId: id, x: p.x, y: p.y, w: p.w, h: p.h });
  }
  const taken = (await q.query('SELECT name FROM display_template')).rows.map((r) => r.name as string);
  const t = await validTemplate(q, { name: freeTemplateName(ready.name, taken), usage: ready.usage, design: ready.design, format: ready.format, tiles });
  const id = randomUUID();
  await writeTemplate(q, id, t, actor, true);
  await audit(q, actor, 'display_template', id, 'create', `Vorlage angelegt: ${t.name} (mitgeliefert)`);
  return id;
}
/**
 * Beim Start: jede mitgelieferte Vorlage einmal je Installation anlegen (Regel 130). Was schon einmal angelegt war, kommt
 * nach dem Löschen nicht wieder; gibt es bereits eine Vorlage mit dem Namen, bleibt sie, wie sie ist.
 */
export async function seedReadyTemplates(db: Db): Promise<number> {
  return withTx(db, async (q) => {
    await q.query('LOCK TABLE display_template_ready IN EXCLUSIVE MODE');
    const done = new Set((await q.query('SELECT key FROM display_template_ready')).rows.map((r) => r.key as string));
    const names = new Set((await q.query('SELECT lower(btrim(name)) AS name FROM display_template')).rows.map((r) => r.name as string));
    let n = 0;
    for (const ready of READY_TEMPLATES) {
      if (done.has(ready.key)) continue;
      if (!names.has(ready.name.toLowerCase())) {
        await insertReady(q, ready, null);
        n++;
      }
      await q.query('INSERT INTO display_template_ready (key) VALUES ($1)', [ready.key]);
    }
    return n;
  });
}
const copyName = (name: string) => `${name.slice(0, 72)} (Kopie)`;

export function registerDisplayTileRoutes(r: Router, { db, config }: AppDeps): void {
  const cfg: FactsConfig = { monitoring: config.monitoring, serviceLinks: config.serviceLinks, frigate: config.frigate, env: config.env };
  const versionOf = (b: unknown) => (b as { version?: unknown } | null)?.version;
  const checkVersion = (b: unknown, cur: { version: number }, what: string) => {
    const v = versionOf(b);
    if (typeof v === 'number' && v !== cur.version) throw new ApiError('conflict', `${what} wurde inzwischen geändert. Bitte neu laden.`);
  };

  r.get('/api/v1/display-tiles/sources', async (req): Promise<AvailableTileSource[]> => (admin(req), availableTileSources(db, cfg)));
  r.get('/api/v1/display-tiles', async (req): Promise<DisplayTile[]> => (admin(req), loadTiles(db, null)));
  r.post('/api/v1/display-tiles/preview', async (req): Promise<TileView[]> => {
    admin(req);
    const b = (await req.body()) as DisplayTileInput | null;
    // Vorschau vor dem Speichern: Name, Ziel und Text dürfen noch fehlen
    const issues = displayTileIssues({ ...b, name: 'Vorschau' }).filter((i) => !['target', 'text', 'crit', 'warn'].includes(i.field));
    fail(issues);
    const t = normalizeTile({ ...(b as DisplayTileInput), name: 'Vorschau' });
    return (await tileViews(db, cfg, [t], { render: (x, f, now) => tilePreviews(x, f, { now }) }))[0]!;
  });
  r.post('/api/v1/display-tiles/views', async (req): Promise<{ id: string; view: TileView }[]> => {
    admin(req);
    const b = (await req.body()) as { ids?: unknown; usage?: unknown } | null;
    if (!Array.isArray(b?.ids) || b.ids.length > 100 || b.ids.some((x) => !UUID.test(String(x))) || (b.usage !== 'public' && b.usage !== 'internal')) throw new ApiError('validation', 'Kacheln erwartet.');
    const tiles = await loadTiles(db, b.ids as string[]);
    const out = await tileViews(db, cfg, tiles, { isPublic: b.usage === 'public' });
    return tiles.map((t, i) => ({ id: t.id, view: out[i]![0]! }));
  });
  /* Freigegebene Kacheln in den Dashboards: Rechte der angemeldeten Person je Datenquelle und Datensatz */
  r.get('/api/v1/dashboard-tiles', async (req): Promise<DashboardTile[]> => {
    const { user } = actorOf(req);
    return (await loadTiles(db, null)).filter((t) => t.dashboard && canSeeTile(user, t)).map((t) => ({ id: t.id, name: t.name, source: t.source, type: t.type, metric: t.metric, period: t.period, subjects: t.subjects }));
  });
  r.post('/api/v1/dashboard-tiles/views', async (req): Promise<{ id: string; view: TileView }[]> => {
    const actor = actorOf(req);
    const b = (await req.body()) as { ids?: unknown } | null;
    if (!Array.isArray(b?.ids) || b.ids.length > 50 || b.ids.some((x) => !UUID.test(String(x)))) throw new ApiError('validation', 'Kacheln erwartet.');
    // gelöschte oder nicht mehr freigegebene Kacheln fehlen in der Antwort; ohne Recht wird abgelehnt
    const tiles = (await loadTiles(db, b.ids as string[])).filter((t) => t.dashboard);
    if (tiles.some((t) => !canSeeTile(actor.user, t))) throw new ApiError('forbidden', 'Für diese Kachel fehlt die Berechtigung.');
    const out = await tileViews(db, cfg, tiles, { actor });
    await logCameras(db, actor, actor.user.displayName, tiles);
    return tiles.map((t, i) => ({ id: t.id, view: out[i]![0]! }));
  });

  r.get('/api/v1/display-tiles/:id', async (req): Promise<DisplayTile> => (admin(req), oneTile(db, req.params.id ?? '')));
  r.post('/api/v1/display-tiles', async (req): Promise<DisplayTile> => {
    const actor = admin(req);
    const b = (await req.body()) as DisplayTileInput | null;
    const t = validTile(b);
    return withTx(db, async (q) => {
      const id = randomUUID();
      await writeTile(q, id, t, actor, true);
      if (b?.notes) await saveChildList(q, TILE_NOTES, id, b.notes, actor);
      await audit(q, actor, 'display_tile', id, 'create', `Kachel angelegt: ${t.name}`);
      return oneTile(q, id);
    });
  });
  r.put('/api/v1/display-tiles/:id', async (req): Promise<DisplayTile> => {
    const actor = admin(req);
    const b = (await req.body()) as DisplayTileInput | null;
    const t = validTile(b);
    return withTx(db, async (q) => {
      await q.query('SELECT 1 FROM display_tile WHERE id::text = $1 FOR UPDATE', [req.params.id ?? '']);
      const cur = await oneTile(q, req.params.id ?? '');
      checkVersion(b, cur, 'Die Kachel');
      // Kachel auf einer öffentlichen Vorlage: auf Beträge oder Namen umstellen geht erst, wenn sie dort weg ist
      for (const tpl of await loadTemplates(q, cur.usedIn.map((u) => u.id))) {
        if (tpl.usage !== 'public') continue;
        const why = displayTemplateIssues({ ...tpl, tiles: tpl.tiles.filter((p) => p.tileId === cur.id) }, () => t, await loadPublicCameras(q)).find((i) => i.field === 'usage');
        if (why) throw new ApiError('validation', `Die öffentliche Vorlage „${tpl.name}“ zeigt diese Kachel. ${why.message}`, [{ field: 'metric', message: why.message }]);
      }
      await writeTile(q, cur.id, t, actor, false);
      if (b?.notes) await saveChildList(q, TILE_NOTES, cur.id, b.notes, actor);
      await audit(q, actor, 'display_tile', cur.id, 'update', `Kachel geändert: ${t.name}`);
      return oneTile(q, cur.id);
    });
  });
  r.post('/api/v1/display-tiles/:id/duplicate', async (req): Promise<DisplayTile> => {
    const actor = admin(req);
    return withTx(db, async (q) => {
      const cur = await oneTile(q, req.params.id ?? '');
      const id = randomUUID();
      const t = normalizeTile({ ...cur, name: copyName(cur.name) });
      await writeTile(q, id, t, actor, true);
      await audit(q, actor, 'display_tile', id, 'create', `Kachel dupliziert: ${t.name}`);
      return oneTile(q, id);
    });
  });
  r.delete('/api/v1/display-tiles/:id', async (req): Promise<{ ok: true }> => {
    const actor = admin(req);
    return withTx(db, async (q) => {
      const cur = await oneTile(q, req.params.id ?? '');
      if (cur.usedIn.length) throw new ApiError('conflict', `Die Kachel steht auf ${cur.usedIn.length === 1 ? 'der Vorlage' : 'den Vorlagen'} ${cur.usedIn.map((u) => `„${u.name}“`).join(', ')}. Bitte zuerst dort entfernen.`);
      await q.query('DELETE FROM display_tile WHERE id = $1', [cur.id]);
      await audit(q, actor, 'display_tile', cur.id, 'delete', `Kachel gelöscht: ${cur.name}`);
      return { ok: true as const };
    });
  });

  r.get('/api/v1/display-templates', async (req): Promise<DisplayTemplate[]> => (admin(req), loadTemplates(db, null)));
  r.get('/api/v1/display-templates/:id', async (req): Promise<DisplayTemplate> => (admin(req), oneTemplate(db, req.params.id ?? '')));
  r.post('/api/v1/display-templates', async (req): Promise<DisplayTemplate> => {
    const actor = admin(req);
    const b = (await req.body()) as DisplayTemplateInput | null;
    return withTx(db, async (q) => {
      const t = await validTemplate(q, b);
      const id = randomUUID();
      await writeTemplate(q, id, t, actor, true);
      if (b?.notes) await saveChildList(q, TEMPLATE_NOTES, id, b.notes, actor);
      await audit(q, actor, 'display_template', id, 'create', `Vorlage angelegt: ${t.name}`);
      return oneTemplate(q, id);
    });
  });
  /** Fertige Vorlage kopieren: gleiche Kacheln werden wiederverwendet, fehlende angelegt */
  r.post('/api/v1/display-templates/ready/:key', async (req): Promise<DisplayTemplate> => {
    const actor = admin(req);
    const ready = readyTemplate(req.params.key ?? '');
    if (!ready) throw new ApiError('not_found', 'Diese fertige Vorlage gibt es nicht.');
    return withTx(db, async (q) => {
      return oneTemplate(q, await insertReady(q, ready, actor));
    });
  });
  r.put('/api/v1/display-templates/:id', async (req): Promise<DisplayTemplate> => {
    const actor = admin(req);
    const b = (await req.body()) as DisplayTemplateInput | null;
    return withTx(db, async (q) => {
      await q.query('SELECT 1 FROM display_template WHERE id::text = $1 FOR UPDATE', [req.params.id ?? '']);
      const cur = await oneTemplate(q, req.params.id ?? '');
      checkVersion(b, cur, 'Die Vorlage');
      const t = await validTemplate(q, b);
      await writeTemplate(q, cur.id, t, actor, false);
      if (b?.notes) await saveChildList(q, TEMPLATE_NOTES, cur.id, b.notes, actor);
      await audit(q, actor, 'display_template', cur.id, 'update', `Vorlage geändert: ${t.name}`);
      return oneTemplate(q, cur.id);
    });
  });
  r.post('/api/v1/display-templates/:id/duplicate', async (req): Promise<DisplayTemplate> => {
    const actor = admin(req);
    return withTx(db, async (q) => {
      const cur = await oneTemplate(q, req.params.id ?? '');
      const id = randomUUID();
      const t = { name: copyName(cur.name), usage: cur.usage, design: cur.design, format: cur.format, tiles: cur.tiles };
      await writeTemplate(q, id, t, actor, true);
      await audit(q, actor, 'display_template', id, 'create', `Vorlage dupliziert: ${t.name}`);
      return oneTemplate(q, id);
    });
  });
  r.delete('/api/v1/display-templates/:id', async (req): Promise<{ ok: true }> => {
    const actor = admin(req);
    return withTx(db, async (q) => {
      const cur = await oneTemplate(q, req.params.id ?? '');
      if (cur.usedOn.length) throw new ApiError('conflict', `Die Vorlage läuft auf ${cur.usedOn.map((u) => `„${u.name}“`).join(', ')}. Bitte dort zuerst eine andere wählen.`);
      await q.query('DELETE FROM display_template WHERE id = $1', [cur.id]);
      await audit(q, actor, 'display_template', cur.id, 'delete', `Vorlage gelöscht: ${cur.name}`);
      return { ok: true as const };
    });
  });
}
