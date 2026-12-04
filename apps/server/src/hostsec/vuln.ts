/**
 * 7.4 Schwachstellen wie Altversion (Wordfence Intelligence, globaler Schlüssel in den Einstellungen): täglich den
 * Scanner-Feed laden und nur Hinweise zu tatsächlich installierten Komponenten (Plugins, Themes, Core) behalten.
 * Befunde entstehen beim Lesen durch Versionsvergleich. Kein Befund ist kein Nachweis von Schwachstellenfreiheit.
 */
import { versionAffected, type VulnFinding } from '@cmx/contracts';
import type { ServerConfig } from '../config';
import { decField, type KeyRing } from '../auth/keys';
import { withTx, type Db, type Queryable } from '../db/pool';

export const VULN_KEY_AAD = ['vuln_source', 'api_key', '1'] as const;
const MAX_BYTES = 400 * 1024 * 1024;
const clean = (s: unknown, max = 300) => String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
const SLUG = /^[a-z0-9][a-z0-9._-]{0,99}$/;

/** Testersatz */
export const vulnHooks: { fetch?: typeof fetch } = {};

interface WfSoftware {
  type?: string;
  slug?: string;
  affected_versions?: Record<string, { from_version?: string; from_inclusive?: boolean; to_version?: string; to_inclusive?: boolean }>;
  patched_versions?: string[];
}
interface WfEntry {
  id?: string;
  title?: string;
  software?: WfSoftware[];
  references?: string[];
  cve?: string | null;
  cvss?: { score?: number } | null;
  published?: string | null;
}

/** Feed laden und relevante Hinweise speichern; liefert die Zahl gespeicherter Hinweise */
export async function refreshAdvisories(db: Db, config: Pick<ServerConfig, 'wordfenceUrl'>, keys: KeyRing): Promise<number> {
  const src = (await db.query('SELECT api_key FROM vuln_source WHERE id = 1')).rows[0];
  if (!src?.api_key) throw new Error('Kein Wordfence-Schlüssel hinterlegt.');
  const key = decField(keys.sharedKey(), 'vuln_source', 'api_key', '1', src.api_key);
  await db.query("UPDATE vuln_source SET state = 'fetching', error = NULL WHERE id = 1");
  try {
    const res = await (vulnHooks.fetch ?? fetch)(config.wordfenceUrl, { headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(300_000) });
    if (res.status === 401 || res.status === 403) throw new Error('Wordfence lehnt den Schlüssel ab.');
    if (!res.ok) throw new Error(`Wordfence antwortet mit ${res.status}.`);
    const len = Number(res.headers.get('content-length') ?? 0);
    if (len > MAX_BYTES) throw new Error('Wordfence-Feed zu gross.');
    const text = await res.text();
    if (text.length > MAX_BYTES) throw new Error('Wordfence-Feed zu gross.');
    let feed: Record<string, WfEntry>;
    try {
      feed = JSON.parse(text) as Record<string, WfEntry>;
    } catch {
      throw new Error('Wordfence-Feed nicht lesbar.');
    }
    // installierte Komponenten
    const installed = new Set((await db.query("SELECT DISTINCT kind || ':' || slug AS k FROM wp_component")).rows.map((r) => r.k as string));
    installed.add('core:wordpress');
    const rows: unknown[][] = [];
    for (const [id, e] of Object.entries(feed)) {
      for (const sw of e.software ?? []) {
        const kind = sw.type === 'core' ? 'core' : sw.type === 'theme' ? 'theme' : sw.type === 'plugin' ? 'plugin' : null;
        const slug = kind === 'core' ? 'wordpress' : String(sw.slug ?? '');
        if (!kind || !SLUG.test(slug) || !installed.has(`${kind}:${slug}`)) continue;
        for (const r of Object.values(sw.affected_versions ?? {})) {
          const cvss = Number(e.cvss?.score);
          const ref = (e.references ?? []).find((u) => /^https:\/\//.test(u)) ?? `https://www.wordfence.com/threat-intel/vulnerabilities/id/${encodeURIComponent(id)}`;
          rows.push([
            clean(e.id ?? id, 80),
            kind,
            slug,
            clean(e.title, 300),
            e.cve ? clean(e.cve, 30) : null,
            Number.isFinite(cvss) && cvss >= 0 && cvss <= 10 ? cvss : null,
            clean(r.from_version || '*', 40),
            r.from_inclusive !== false,
            clean(r.to_version || '*', 40),
            r.to_inclusive !== false,
            (sw.patched_versions ?? []).map((v) => clean(v, 40)).filter(Boolean).slice(0, 10).join(','),
            clean(ref, 300),
            e.published && Number.isFinite(Date.parse(e.published)) ? new Date(e.published) : null,
          ]);
        }
      }
    }
    await withTx(db, async (tx) => {
      await tx.query('DELETE FROM vuln_advisory');
      for (const r of rows)
        await tx.query(
          'INSERT INTO vuln_advisory (id, kind, slug, title, cve, cvss, from_version, from_incl, to_version, to_incl, patched, reference_url, published) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) ON CONFLICT DO NOTHING',
          r,
        );
      await tx.query("UPDATE vuln_source SET state = 'available', checked_at = now(), error = NULL, advisories = $1 WHERE id = 1", [rows.length]);
    });
    return rows.length;
  } catch (e) {
    await db.query("UPDATE vuln_source SET state = 'unavailable', checked_at = now(), error = $1 WHERE id = 1", [clean((e as Error).message, 300)]);
    throw e;
  }
}

/** Befunde einer Instanz (installierte Versionen gegen gespeicherte Hinweise) */
export async function findingsFor(q: Queryable, instanceId: string): Promise<VulnFinding[]> {
  const comps = (await q.query('SELECT kind, slug, version FROM wp_component WHERE instance_id = $1', [instanceId])).rows as { kind: string; slug: string; version: string }[];
  const core = (await q.query('SELECT wp_version FROM wp_status WHERE instance_id = $1', [instanceId])).rows[0];
  if (core?.wp_version) comps.push({ kind: 'core', slug: 'wordpress', version: core.wp_version });
  if (!comps.length) return [];
  const adv = (await q.query("SELECT * FROM vuln_advisory WHERE (kind || ':' || slug) = ANY($1::text[])", [comps.map((c) => `${c.kind}:${c.slug}`)])).rows;
  const out: VulnFinding[] = [];
  const seen = new Set<string>();
  for (const c of comps)
    for (const a of adv.filter((x) => x.kind === c.kind && x.slug === c.slug)) {
      if (!versionAffected(c.version, { from: a.from_version, fromIncl: a.from_incl, to: a.to_version, toIncl: a.to_incl })) continue;
      const k = `${a.id}:${c.kind}:${c.slug}`;
      if (seen.has(k)) continue;
      seen.add(k);
      out.push({ advisoryId: a.id, kind: c.kind as VulnFinding['kind'], slug: c.slug, detectedVersion: c.version, title: a.title, cve: a.cve, cvss: a.cvss === null ? null : Number(a.cvss), fixVersions: a.patched ? String(a.patched).split(',') : [], referenceUrl: a.reference_url });
    }
  return out.sort((a, b) => (b.cvss ?? 0) - (a.cvss ?? 0));
}

/** täglich (und nach Speichern des Schlüssels) */
export function startVulnWorker(db: Db, config: ServerConfig, keys: KeyRing, log: (m: string) => void): () => void {
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  const loop = async () => {
    try {
      const s = (await db.query('SELECT api_key, checked_at, state FROM vuln_source WHERE id = 1')).rows[0];
      if (s?.api_key && s.state !== 'fetching' && (!s.checked_at || Date.now() - new Date(s.checked_at).getTime() > 24 * 3600_000)) {
        const n = await refreshAdvisories(db, config, keys);
        log(`[vuln] ${n} relevante Hinweise gespeichert`);
      }
    } catch (e) {
      log(`[vuln] ${(e as Error).message}`);
    }
    if (!stopped) timer = setTimeout(() => void loop(), 30 * 60_000);
  };
  timer = setTimeout(() => void loop(), 60_000);
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
