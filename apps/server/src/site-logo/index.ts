/**
 * Logo der Hauptdomain (Reiny 23.12.2026, Regel 120): one.<Domain> und help.<Domain> zeigen das Logo der Website
 * https://<Domain>/. CMX holt es beim Start und danach stündlich selbst; gespeichert wird das zuletzt gefundene, damit
 * es auch bei einem Ausfall der Website bleibt. Ohne Fund gilt das bisherige Aussehen.
 */
import { createHash } from 'node:crypto';
import { mainDomain } from '@cmx/contracts';
import { withTx, type Db } from '../db/pool';
import { fetchPublic, type FetchPublic } from './fetch';
import { findLogos, type LogoCandidate } from './find';
import { checkImage, type CheckedImage } from './image';
import { PREVIEW, renderPreview, type RenderPreview } from './preview';

export type LogoKind = 'logo' | 'icon' | 'preview';
export interface StoredLogo {
  mime: string;
  width: number;
  height: number;
  content: Buffer;
  version: string;
}
export interface LogoSource {
  get: FetchPublic;
  render: RenderPreview;
}

const MAX_PAGE = 3 * 1024 * 1024;
const MAX_IMAGE = 2 * 1024 * 1024;

/** Startseite der Hauptdomain zur Adresse der Installation (https://one.example.ch → https://example.ch/) */
export const mainSite = (publicOrigin: string): string | null => {
  const d = mainDomain(new URL(publicOrigin).hostname);
  return d ? `https://${d}/` : null;
};

/** Je Installation: wo die Website bei der letzten Abfrage geantwortet hat (nach Weiterleitungen); fehlt, wenn nicht */
const reached = new WeakMap<Db, string>();

/** Hauptdomain als Ziel eines Links, nur wenn dort zuletzt eine Website geantwortet hat, die nicht CMX One selbst ist */
export function mainSiteOnline(db: Db, publicOrigin: string): string | null {
  const at = reached.get(db);
  return at && new URL(at).hostname !== new URL(publicOrigin).hostname ? mainSite(publicOrigin) : null;
}

/** 'gefunden' | 'unverändert' (Website ohne brauchbares Logo); wirft, wenn die Website nicht erreichbar ist */
export async function refreshSiteLogo(db: Db, site: string, src: LogoSource = { get: fetchPublic, render: renderPreview }): Promise<'gefunden' | 'unverändert'> {
  reached.delete(db);
  const page = await src.get(site, MAX_PAGE);
  if (page.status !== 200) throw new Error(`Antwort ${page.status}`);
  reached.set(db, page.url);
  const found = findLogos(page.body.toString('utf8'), page.url);
  let failed = false;
  const first = async (list: LogoCandidate[], minSide: number): Promise<CheckedImage | null> => {
    for (const c of list) {
      if ('svg' in c) {
        const img = checkImage(Buffer.from(c.svg, 'utf8'));
        if (img) return img;
        continue;
      }
      try {
        const r = await src.get(c.url, MAX_IMAGE);
        const img = r.status === 200 ? checkImage(r.body, minSide) : null;
        if (img) return img;
        if (r.status >= 500) failed = true;
      } catch {
        failed = true;
      }
    }
    return null;
  };
  const logo = await first(found.logos, 24);
  const logoFailed = failed;
  const icon = await first(found.icons, 48);
  if (!logo && !icon) return 'unverändert';
  // nur vorübergehend nicht ladbar: bisheriges Logo behalten
  if (!logo && logoFailed && (await loadSiteLogo(db, 'logo', true))) return 'unverändert';

  const main = (logo ?? icon)!;
  const hash = createHash('sha256').update(main.content).digest('hex');
  const old = (await db.query("SELECT source_sha256 FROM site_logo WHERE kind = 'preview'")).rows[0]?.source_sha256 as string | undefined;
  const png = old === hash ? null : await src.render(main).catch(() => null);
  await withTx(db, async (tx) => {
    const put = (kind: LogoKind, i: { mime: string; width: number; height: number; content: Buffer }, source: string) =>
      tx.query(
        `INSERT INTO site_logo (kind, mime_type, width, height, content, source_sha256) VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (kind) DO UPDATE SET mime_type = EXCLUDED.mime_type, width = EXCLUDED.width, height = EXCLUDED.height, content = EXCLUDED.content, source_sha256 = EXCLUDED.source_sha256, updated_at = now()`,
        [kind, i.mime, i.width, i.height, i.content, source],
      );
    if (logo) await put('logo', logo, hash);
    else await tx.query("DELETE FROM site_logo WHERE kind = 'logo'");
    if (icon) await put('icon', icon, createHash('sha256').update(icon.content).digest('hex'));
    else await tx.query("DELETE FROM site_logo WHERE kind = 'icon'");
    if (png) await put('preview', { mime: 'image/png', ...PREVIEW, content: png }, hash);
    else if (old !== hash) await tx.query("DELETE FROM site_logo WHERE kind = 'preview'");
  });
  return 'gefunden';
}

/** Gespeichertes Bild; ohne exact mit Ersatz (Logo ↔ Symbol). Für das Vorschaubild gibt es keinen Ersatz. */
export async function loadSiteLogo(db: Db, kind: LogoKind, exact = false): Promise<StoredLogo | null> {
  const kinds = exact || kind === 'preview' ? [kind] : kind === 'icon' ? ['icon', 'logo'] : ['logo', 'icon'];
  const r = (await db.query('SELECT mime_type, width, height, content, source_sha256 FROM site_logo WHERE kind = ANY($1) ORDER BY array_position($1, kind) LIMIT 1', [kinds])).rows[0];
  return r ? { mime: r.mime_type, width: r.width, height: r.height, content: r.content, version: (r.source_sha256 as string).slice(0, 12) } : null;
}

/** Für schmale Stellen (Ecke oben links): breite Schriftzüge wären unlesbar klein, dort zählt das Symbol. */
export async function loadSmallLogo(db: Db): Promise<StoredLogo | null> {
  const logo = await loadSiteLogo(db, 'logo');
  return logo && logo.width / logo.height > 2.5 ? loadSiteLogo(db, 'icon') : logo;
}

export function startSiteLogoWorker(db: Db, publicOrigin: string, log: (m: string) => void, everyMs = 60 * 60_000): () => void {
  const site = mainSite(publicOrigin);
  if (!site) return () => undefined;
  let running = false;
  let last = '';
  const tick = async () => {
    if (running) return;
    running = true;
    let state: string;
    try {
      state = (await refreshSiteLogo(db, site)) === 'gefunden' ? `Logo von ${site} übernommen.` : `Auf ${site} kein neues Logo gefunden.`;
    } catch (e) {
      state = `${site} nicht abrufbar: ${(e as Error).message}`;
    } finally {
      running = false;
    }
    // stündlich gleiche Meldung nur einmal ins Protokoll
    if (state !== last) log(`[logo] ${state}`);
    last = state;
  };
  const t = setInterval(() => void tick(), everyMs);
  t.unref();
  void tick();
  return () => clearInterval(t);
}
