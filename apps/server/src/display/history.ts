/**
 * Verlauf der Überwachung (Regel 111): Server, Instanzen, Dienste, Updates und Sicherheitsmeldungen liefern sonst nur den
 * aktuellen Stand. Alle 10 Minuten hält CMX ihn in display_history fest, damit Kacheln Verläufe und Vergleiche zeigen.
 */
import { TILE_SOURCES } from '@cmx/contracts';
import type { ServerConfig } from '../config';
import type { Db } from '../db/pool';
import { tileFacts, type FactsConfig } from './facts';

export const HISTORY_MINUTES = 10;
const FULL_DAYS = 2;
const KEEP_DAYS = 62;

type Sample = [source: string, metric: string, subject: string, value: number];

export async function sampleDisplayHistory(db: Db, cfg: FactsConfig): Promise<number> {
  const out: Sample[] = [];
  const add = (source: string, metric: string, subject: string, v: number | null | undefined) => {
    if (v != null && Number.isFinite(v)) out.push([source, metric, subject, v]);
  };
  for (const source of TILE_SOURCES.filter((s) => s.metrics.some((m) => m.kind === 'sampled')).map((s) => s.key)) {
    const f = await tileFacts(db, cfg, source).catch(() => null);
    if (!f) continue;
    for (const x of f.servers ?? []) for (const k of ['cpu', 'ram', 'disk', 'updates', 'security'] as const) add(source, k, x.id, x[k]);
    for (const x of f.instances ?? []) add(source, 'response', x.id, x.response);
    for (const x of f.monitors ?? []) add(source, 'response', x.id, x.response);
    for (const x of f.hosts ?? []) for (const k of ['updates', 'security'] as const) add(source, k, x.id, x[k]);
    for (const k of ['critical', 'high'] as const) add(source, k, '', f.security?.[k]);
  }
  if (out.length)
    await db.query(
      `INSERT INTO display_history (source, metric, subject, at, value)
       SELECT s, m, j, to_timestamp(floor(extract(epoch FROM now()) / $5) * $5), v FROM unnest($1::text[], $2::text[], $3::text[], $4::float8[]) AS t(s, m, j, v)
       ON CONFLICT DO NOTHING`,
      [out.map((x) => x[0]), out.map((x) => x[1]), out.map((x) => x[2]), out.map((x) => x[3]), HISTORY_MINUTES * 60],
    );
  return out.length;
}

/** Ältere Werte ausdünnen: nach 2 Tagen bleibt der erste Wert jeder Stunde, nach 62 Tagen keiner */
export async function thinDisplayHistory(db: Db): Promise<void> {
  await db.query('DELETE FROM display_history WHERE at < now() - make_interval(days => $1)', [KEEP_DAYS]);
  await db.query(
    `DELETE FROM display_history h WHERE h.at < now() - make_interval(days => $1) AND h.at <> date_trunc('hour', h.at)
       AND EXISTS (SELECT 1 FROM display_history o WHERE o.source = h.source AND o.metric = h.metric AND o.subject = h.subject AND o.at >= date_trunc('hour', h.at) AND o.at < h.at)`,
    [FULL_DAYS],
  );
}

export function startDisplayHistory(db: Db, config: ServerConfig, log: (m: string) => void, everyMs = HISTORY_MINUTES * 60_000): () => void {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await sampleDisplayHistory(db, config);
      await thinDisplayHistory(db);
    } catch (e) {
      log(`[display] Verlauf: ${(e as Error).message}`);
    } finally {
      running = false;
    }
  };
  const t = setInterval(() => void tick(), everyMs);
  t.unref();
  // erster Wert kurz nach dem Start, wenn die Überwachung schon abgefragt hat
  const first = setTimeout(() => void tick(), 90_000);
  first.unref();
  return () => {
    clearInterval(t);
    clearTimeout(first);
  };
}
