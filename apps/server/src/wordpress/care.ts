/**
 * WordPress-Wartung (Reiny 20.12.2026, Ersatz für WP Remote): Zustand lesen und speichern, Aufträge (sichere Updates,
 * Malware-Prüfung, Zurückspielen, Anmeldung über Pocket ID) und die regelmässigen Prüfungen.
 *
 * - Zustand alle 6 Stunden je WordPress-Instanz (cmx-wp status), danach Sicherheitslücken (WPVulnerability).
 * - Malware-Prüfung einmal täglich (cmx-wp scan); Funde → System-Ticket.
 * - Schwere PHP-Fehler (24 h) → System-Ticket, entstört, wenn 24 h ohne schweren Fehler.
 * - Sichere Updates: Bildvergleich vorher, cmx-wp update (Sicherung → Update → Prüfung → bei Fehler zurück),
 *   Bildvergleich nachher; Unterschiede werden gemeldet (kein automatisches Zurücksetzen nur wegen Bildabweichung).
 */
import { ApiError, EMAIL_SIMPLE_RE, VISUAL_DIFF_THRESHOLD, WP_SLUG_RE, type WpRunKind, type WpUpdateInput } from '@cmx/contracts';
import { randomUUID } from 'node:crypto';
import { KeyRing } from '../auth/keys';
import { audit } from '../audit';
import type { ServerConfig } from '../config';
import { withTx, type Db } from '../db/pool';
import type { Actor } from '../engine/types';
import { alarmIntake } from '../routes/alarms';
import { reasonText, strArr, wpLong, wpShort, wpTarget, type WpTarget } from './remote';
import { evaluateInstance } from './vuln';
import { captureSite, compareSite } from './visual';

export const STATUS_HOURS = 6;
export const SCAN_HOURS = 24;

/** in diesem Prozess laufende Aufträge; ein „running“ ohne Eintrag hier wurde unterbrochen */
const active = new Set<string>();

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : Number.parseInt(String(v ?? ''), 10) || 0);
const txt = (v: unknown, max = 100) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);

/** Ergebnis von „cmx-wp status“ speichern */
export async function storeStatus(db: Db, instanceId: string, r: Record<string, unknown>): Promise<void> {
  const comps = (list: unknown, kind: 'plugin' | 'theme') =>
    (Array.isArray(list) ? list : [])
      .filter((x): x is Record<string, unknown> => !!x && typeof x === 'object' && WP_SLUG_RE.test(String((x as Record<string, unknown>).slug ?? '')))
      .slice(0, 500)
      .map((x) => ({
        kind,
        slug: String(x.slug),
        name: txt(x.name, 200) || String(x.slug),
        version: txt(x.version, 40),
        active: x.status === 'active' || x.status === 'active-network' || x.status === 'parent',
        update: x.update ? txt(x.update, 40) : null,
      }));
  const plugins = comps(r.plugins, 'plugin');
  const themes = comps(r.themes, 'theme');
  const errors = (Array.isArray(r.errors) ? r.errors : []).filter((e): e is Record<string, unknown> => !!e && typeof e === 'object');
  const levels = ['fatal', 'error', 'warning', 'notice', 'deprecated'];
  const errs = errors.map((e) => ({ level: levels.includes(String(e.level)) ? String(e.level) : 'notice', message: txt(e.message, 400) }));
  const fatal = errs.filter((e) => e.level === 'fatal' || e.level === 'error').length;
  const h = (r.health && typeof r.health === 'object' ? r.health : {}) as Record<string, unknown>;
  const bk = (r.backups && typeof r.backups === 'object' ? r.backups : null) as Record<string, unknown> | null;
  const ts = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(String(bk?.latest ?? ''));
  const bkLatest = ts ? `${ts[1]}-${ts[2]}-${ts[3]}T${ts[4]}:${ts[5]}:${ts[6]}Z` : null;
  await withTx(db, async (tx) => {
    await tx.query(
      `INSERT INTO wp_site (instance_id, checked_at, error, error_at, core, core_update, php, db, admins, debug_display, oidc, disk_bytes,
         health_home, health_login, health_ms, health_error_page, health_php, fatal_24h, errors_24h, backup_count, backup_latest)
       VALUES ($1, now(), NULL, NULL, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)
       ON CONFLICT (instance_id) DO UPDATE SET checked_at = now(), error = NULL, error_at = NULL, core = $2, core_update = $3, php = $4, db = $5, admins = $6,
         debug_display = $7, oidc = $8, disk_bytes = $9, health_home = $10, health_login = $11, health_ms = $12, health_error_page = $13, health_php = $14,
         fatal_24h = $15, errors_24h = $16, backup_count = $17, backup_latest = $18`,
      [
        instanceId,
        txt(r.core, 40),
        r.coreUpdate ? txt(r.coreUpdate, 40) : null,
        txt(r.php, 40),
        txt(r.db, 80),
        num(r.admins),
        r.debugDisplay === true,
        r.oidc === true,
        num(r.diskBytes) || null,
        h.home === undefined ? null : num(h.home),
        h.login === undefined ? null : num(h.login),
        h.ms === undefined ? null : num(h.ms),
        h.errorPage === undefined ? null : h.errorPage === true,
        h.php === undefined ? null : h.php === true,
        fatal,
        errs.length,
        bk ? num(bk.count) : null,
        bkLatest,
      ],
    );
    await tx.query('DELETE FROM wp_component WHERE instance_id = $1', [instanceId]);
    for (const c of [...plugins, ...themes])
      await tx.query('INSERT INTO wp_component (instance_id, kind, slug, name, version, active, update_version) VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT DO NOTHING', [instanceId, c.kind, c.slug, c.name, c.version, c.active, c.update]);
    await tx.query('DELETE FROM wp_php_error WHERE instance_id = $1', [instanceId]);
    let i = 0;
    for (const e of errs.slice(-50).reverse()) await tx.query('INSERT INTO wp_php_error (instance_id, position, level, message) VALUES ($1, $2, $3, $4)', [instanceId, i++, e.level, e.message]);
    // installierte Version auch an der Instanz (wie Serverauftrag app_version)
    if (r.core) await tx.query('UPDATE instance SET app_version = $2, version = version + 1, updated_at = now() WHERE id = $1 AND app_version IS DISTINCT FROM $2', [instanceId, txt(r.core, 40)]);
  });
}

/** Zustand lesen, speichern, Sicherheitslücken und PHP-Fehler bewerten */
export async function refreshStatus(db: Db, config: ServerConfig, instanceId: string): Promise<void> {
  let t: WpTarget;
  try {
    t = await wpTarget(db, config, instanceId);
    const r = await wpShort(t, { action: 'wp_status' });
    if (r.ok !== true) throw new ApiError('unavailable', txt(r.error, 300) || 'Zustand nicht lesbar.');
    await storeStatus(db, instanceId, r);
  } catch (e) {
    await db.query(
      `INSERT INTO wp_site (instance_id, error, error_at, status_due_at) VALUES ($1, $2, now(), now() + interval '1 hour')
       ON CONFLICT (instance_id) DO UPDATE SET error = $2, error_at = now(), status_due_at = now() + interval '1 hour'`,
      [instanceId, reasonText(e).slice(0, 300)],
    );
    return;
  }
  await db.query(`UPDATE wp_site SET status_due_at = now() + make_interval(hours => $2) WHERE instance_id = $1`, [instanceId, STATUS_HOURS]);
  await evaluateInstance(db, config, instanceId);
  await phpAlarms(db, config, instanceId);
}

/** Schwere PHP-Fehler der letzten 24 Stunden als System-Ticket */
async function phpAlarms(db: Db, config: ServerConfig, instanceId: string) {
  const s = (await db.query('SELECT s.fatal_24h, i.name, i.domain FROM wp_site s JOIN instance i ON i.id = s.instance_id WHERE s.instance_id = $1', [instanceId])).rows[0];
  if (!s) return;
  const key = `wpphp:${instanceId}`;
  const inc = (await db.query("SELECT i.state, t.status AS t_status, t.deleted_at AS t_deleted FROM alarm_incident i LEFT JOIN ticket t ON t.id = i.ticket_id WHERE i.source = 'system' AND i.incident_key = $1", [key])).rows[0];
  const intake = alarmIntake(db, config);
  const keys = new KeyRing(config.instanceKey);
  const stamp = Date.now();
  if (s.fatal_24h > 0) {
    if (inc?.state === 'firing' && inc.t_status && inc.t_status !== 'closed' && !inc.t_deleted) return;
    const msgs = (await db.query("SELECT message FROM wp_php_error WHERE instance_id = $1 AND level IN ('fatal','error') ORDER BY position LIMIT 10", [instanceId])).rows.map((r) => `- ${r.message}`);
    await intake(
      'system',
      {
        schema: 1,
        event_id: `${key}:firing:${stamp}`,
        incident_key: key,
        resource: s.domain,
        summary: `PHP-Fehler auf ${s.domain} (${s.fatal_24h} in 24 h)`,
        message: `WordPress auf ${s.domain} meldet ${s.fatal_24h} schwere PHP-Fehler in den letzten 24 Stunden.\n\n${msgs.join('\n')}\n\nInstanz in CMX: ${config.publicOrigin}/#/instances/${instanceId}?module=server`,
        state: 'firing',
        severity: 'warning',
        channels: ['email'],
      },
      keys,
    ).catch(() => undefined);
  } else if (inc?.state === 'firing') {
    await intake('system', { schema: 1, event_id: `${key}:resolved:${stamp}`, incident_key: key, resource: s.domain, summary: `Keine PHP-Fehler mehr (${s.domain})`, message: `Seit 24 Stunden keine schweren PHP-Fehler auf ${s.domain}.`, state: 'resolved', severity: 'info', channels: [] }, keys).catch(() => undefined);
  }
}

/* -------------------------------------------------------------------------------------------- Aufträge */
async function startRun(db: Db, instanceId: string, kind: WpRunKind, summary: string, actorId: string | null): Promise<string> {
  const id = randomUUID();
  const insert = () => db.query("INSERT INTO wp_run (id, instance_id, kind, state, summary, actor_id) VALUES ($1, $2, $3, 'running', $4, $5)", [id, instanceId, kind, summary, actorId]);
  try {
    await insert();
  } catch (e) {
    if ((e as { code?: string }).code !== '23505') throw e;
    // läuft er in diesem Prozess wirklich noch? Sonst als unterbrochen beenden
    const cur = (await db.query("SELECT id FROM wp_run WHERE instance_id = $1 AND state = 'running'", [instanceId])).rows[0];
    if (cur && active.has(cur.id)) throw new ApiError('conflict', 'Für diese Instanz läuft bereits ein Auftrag.');
    await db.query("UPDATE wp_run SET state = 'fail', error = 'Unterbrochen (CMX neu gestartet).', finished_at = now() WHERE instance_id = $1 AND state = 'running'", [instanceId]);
    await insert();
  }
  active.add(id);
  return id;
}
async function step(db: Db, runId: string, s: { step: string; state: string; msg: string }) {
  if (!/^[a-z0-9_]{1,40}$/.test(s.step)) return;
  await db.query(
    `INSERT INTO wp_run_step (run_id, step, position, state, msg) VALUES ($1, $2, (SELECT coalesce(max(position) + 1, 0) FROM wp_run_step WHERE run_id = $1), $3, $4)
     ON CONFLICT (run_id, step) DO UPDATE SET state = $3, msg = $4`,
    [runId, s.step, s.state, txt(s.msg, 2000)],
  );
}
async function finish(db: Db, runId: string, state: 'ok' | 'fail' | 'rolled_back', error: string | null, x: { snapshot?: string | null; visualDiff?: number | null } = {}) {
  await db.query('UPDATE wp_run SET state = $2, error = $3, finished_at = now(), snapshot = coalesce($4, snapshot), visual_diff = coalesce($5, visual_diff) WHERE id = $1', [
    runId,
    state,
    error?.slice(0, 2000) ?? null,
    x.snapshot && /^update-\d{14}$/.test(x.snapshot) ? x.snapshot : null,
    x.visualDiff ?? null,
  ]);
  active.delete(runId);
}

export function updateIssues(input: unknown): WpUpdateInput {
  const o = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const list = (v: unknown) => (Array.isArray(v) ? [...new Set(v.map((x) => String(x)))] : []);
  const plugins = list(o.plugins);
  const themes = list(o.themes);
  if (plugins.length > 100 || themes.length > 100 || [...plugins, ...themes].some((s) => !WP_SLUG_RE.test(s))) throw new ApiError('validation', 'Ungültige Auswahl.');
  const core = o.core === true;
  if (!core && !plugins.length && !themes.length) throw new ApiError('validation', 'Nichts zum Aktualisieren gewählt.');
  return { core, plugins, themes };
}

/** Sicheres Update starten (läuft im Hintergrund weiter) */
export async function startUpdate(db: Db, config: ServerConfig, actor: Actor | null, instanceId: string, input: WpUpdateInput): Promise<string> {
  const t = await wpTarget(db, config, instanceId);
  const parts = [input.core ? 'WordPress' : '', input.plugins?.length ? `${input.plugins.length} Plugin(s)` : '', input.themes?.length ? `${input.themes.length} Theme(s)` : ''].filter(Boolean);
  const runId = await startRun(db, instanceId, 'update', `Update: ${parts.join(', ')}`, actor?.user.id ?? null);
  if (actor) await audit(db, actor, 'instance', instanceId, 'update', `Sicheres Update gestartet (${parts.join(', ')})`);
  void runUpdate(db, config, t, runId, input);
  return runId;
}

async function runUpdate(db: Db, config: ServerConfig, t: WpTarget, runId: string, input: WpUpdateInput) {
  try {
    // Bildvergleich: Aufnahmen vorher (ohne Browser wird übersprungen)
    await step(db, runId, { step: 'shots_before', state: 'running', msg: 'Bilder der wichtigsten Seiten vorher' });
    const before = await captureSite(t.domain).catch(() => null);
    await step(db, runId, before ? { step: 'shots_before', state: 'ok', msg: `${before.pages.length} Seiten aufgenommen` } : { step: 'shots_before', state: 'warn', msg: 'Bildvergleich nicht möglich (kein Browser oder Website nicht erreichbar)' });
    const res = await wpLong(t, { action: 'wp_update', core: input.core === true, ...(input.plugins?.length ? { plugins: input.plugins } : {}), ...(input.themes?.length ? { themes: input.themes } : {}) }, (s) => step(db, runId, s));
    const snapshot = typeof res.result?.snapshot === 'string' ? res.result.snapshot : null;
    const ok = res.code === 0 && res.result?.ok === true;
    const rolledBack = res.result?.rolledBack === true;
    let diff: number | null = null;
    if (ok && before) {
      await step(db, runId, { step: 'shots_after', state: 'running', msg: 'Bilder nachher vergleichen' });
      const pages = await compareSite(before).catch(() => null);
      if (pages) {
        await withTx(db, async (tx) => {
          await tx.query('DELETE FROM wp_visual WHERE instance_id = $1', [t.instanceId]);
          for (const p of pages) await tx.query('INSERT INTO wp_visual (instance_id, path, diff) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [t.instanceId, p.path, p.diff]);
        });
        diff = Math.max(0, ...pages.map((p) => p.diff ?? 0));
        const changed = pages.filter((p) => (p.diff ?? 0) >= VISUAL_DIFF_THRESHOLD);
        await step(db, runId, changed.length ? { step: 'shots_after', state: 'warn', msg: `Sichtbare Unterschiede: ${changed.map((p) => `${p.path} ${p.diff?.toFixed(1)} %`).join(', ')}` } : { step: 'shots_after', state: 'ok', msg: `Keine sichtbaren Unterschiede (höchstens ${diff.toFixed(1)} %)` });
        if (changed.length) await visualAlarm(db, config, t, changed);
      } else await step(db, runId, { step: 'shots_after', state: 'warn', msg: 'Bilder nachher nicht möglich' });
    }
    const error = ok ? null : typeof res.result?.error === 'string' ? res.result.error : 'Update mit Fehler beendet.';
    await finish(db, runId, ok ? 'ok' : rolledBack ? 'rolled_back' : 'fail', error, { snapshot, visualDiff: diff });
    if (!ok) await updateAlarm(db, config, t, error ?? '', rolledBack, res.result?.critical === true);
  } catch (e) {
    await step(db, runId, { step: 'error', state: 'fail', msg: reasonText(e) }).catch(() => undefined);
    await finish(db, runId, 'fail', reasonText(e)).catch(() => undefined);
  }
  // Zustand neu lesen (Versionen, Befunde)
  await refreshStatus(db, config, t.instanceId).catch(() => undefined);
}

async function updateAlarm(db: Db, config: ServerConfig, t: WpTarget, error: string, rolledBack: boolean, critical: boolean) {
  const keys = new KeyRing(config.instanceKey);
  await alarmIntake(db, config)(
    'system',
    {
      schema: 1,
      event_id: `wpupdate:${t.instanceId}:${Date.now()}`,
      incident_key: `wpupdate:${t.instanceId}:${Date.now()}`,
      resource: t.domain,
      summary: rolledBack ? `Update auf ${t.domain} fehlgeschlagen – automatisch zurückgesetzt` : `Update auf ${t.domain} fehlgeschlagen`,
      message: `${error}\n\n${rolledBack ? 'Programm und Datenbank sind wieder auf dem Stand vor dem Update.' : 'Bitte die Website sofort prüfen.'}\n\nInstanz in CMX: ${config.publicOrigin}/#/instances/${t.instanceId}?module=server`,
      state: 'firing',
      severity: critical ? 'critical' : 'warning',
      channels: critical ? ['email', 'sms'] : ['email'],
    },
    keys,
  ).catch(() => undefined);
}

async function visualAlarm(db: Db, config: ServerConfig, t: WpTarget, changed: { path: string; diff: number | null }[]) {
  const keys = new KeyRing(config.instanceKey);
  await alarmIntake(db, config)(
    'system',
    {
      schema: 1,
      event_id: `wpvisual:${t.instanceId}:${Date.now()}`,
      incident_key: `wpvisual:${t.instanceId}:${Date.now()}`,
      resource: t.domain,
      summary: `Sichtbare Änderung nach Update (${t.domain})`,
      message: `Nach dem Update sehen diese Seiten anders aus:\n${changed.map((p) => `- https://${t.domain}${p.path}: ${p.diff?.toFixed(1)} % der Fläche verändert`).join('\n')}\n\nBitte prüfen. Zurück auf den Stand vor dem Update: Instanz öffnen, Karte „WordPress“, letzter Auftrag „Zurückspielen“.\n\nInstanz in CMX: ${config.publicOrigin}/#/instances/${t.instanceId}?module=server`,
      state: 'firing',
      severity: 'warning',
      channels: ['email'],
    },
    keys,
  ).catch(() => undefined);
}

/** Update-Sicherung zurückspielen */
export async function startRestore(db: Db, config: ServerConfig, actor: Actor, instanceId: string, snapshot: string): Promise<string> {
  if (!/^update-\d{14}$/.test(snapshot)) throw new ApiError('validation', 'Ungültige Sicherung.');
  const known = (await db.query('SELECT 1 FROM wp_run WHERE instance_id = $1 AND snapshot = $2', [instanceId, snapshot])).rowCount;
  if (!known) throw new ApiError('not_found', 'Sicherung nicht gefunden.');
  const t = await wpTarget(db, config, instanceId);
  const runId = await startRun(db, instanceId, 'restore', `Zurückspielen: Stand vor ${snapshot.slice(7, 15)}`, actor.user.id);
  await audit(db, actor, 'instance', instanceId, 'update', `Update-Sicherung ${snapshot} zurückgespielt`);
  void (async () => {
    try {
      const res = await wpLong(t, { action: 'wp_restore', snapshot }, (s) => step(db, runId, s));
      const ok = res.code === 0 && res.result?.ok === true;
      await finish(db, runId, ok ? 'ok' : 'fail', ok ? null : txt(res.result?.error, 500) || 'Zurückspielen fehlgeschlagen.', { snapshot });
    } catch (e) {
      await finish(db, runId, 'fail', reasonText(e)).catch(() => undefined);
    }
    await refreshStatus(db, config, instanceId).catch(() => undefined);
  })();
  return runId;
}

/** Malware-Prüfung (Prüfsummen, PHP in uploads, Muster, ClamAV) */
export async function startScan(db: Db, config: ServerConfig, actor: Actor | null, instanceId: string): Promise<string> {
  const t = await wpTarget(db, config, instanceId);
  const runId = await startRun(db, instanceId, 'scan', 'Malware-Prüfung', actor?.user.id ?? null);
  await db.query("INSERT INTO wp_site (instance_id, scan_due_at) VALUES ($1, now() + interval '1 day') ON CONFLICT (instance_id) DO UPDATE SET scan_due_at = now() + interval '1 day'", [instanceId]);
  void (async () => {
    try {
      const res = await wpLong(t, { action: 'wp_scan' }, (s) => step(db, runId, s));
      const r = res.result;
      if (res.code !== 0 || r?.ok !== true) {
        await finish(db, runId, 'fail', txt(r?.error, 500) || 'Prüfung fehlgeschlagen.');
        return;
      }
      const plug = (Array.isArray(r.pluginModified) ? r.pluginModified : []).filter((x): x is Record<string, unknown> => !!x && typeof x === 'object').slice(0, 100).map((x) => `${txt(x.plugin, 100)}: ${txt(x.file, 200)}`);
      const scan = { core: strArr(r.coreModified), plug, up: strArr(r.uploadsPhp), pat: strArr(r.patterns), clam: r.clamav === null || r.clamav === undefined ? null : strArr(r.clamav) };
      await db.query(
        `INSERT INTO wp_scan (instance_id, checked_at, core_modified, plugin_modified, uploads_php, patterns, clamav) VALUES ($1, now(), $2, $3, $4, $5, $6)
         ON CONFLICT (instance_id) DO UPDATE SET checked_at = now(), core_modified = $2, plugin_modified = $3, uploads_php = $4, patterns = $5, clamav = $6`,
        [instanceId, scan.core, scan.plug, scan.up, scan.pat, scan.clam],
      );
      const n = scan.core.length + scan.plug.length + scan.up.length + scan.pat.length + (scan.clam?.length ?? 0);
      await finish(db, runId, 'ok', null);
      await db.query('UPDATE wp_run SET summary = $2 WHERE id = $1', [runId, n ? `Malware-Prüfung: ${n} Funde` : 'Malware-Prüfung: nichts gefunden']);
      await scanAlarm(db, config, t, scan, n);
    } catch (e) {
      await finish(db, runId, 'fail', reasonText(e)).catch(() => undefined);
    }
  })();
  return runId;
}

async function scanAlarm(db: Db, config: ServerConfig, t: WpTarget, s: { core: string[]; plug: string[]; up: string[]; pat: string[]; clam: string[] | null }, n: number) {
  const key = `wpmalware:${t.instanceId}`;
  const keys = new KeyRing(config.instanceKey);
  const intake = alarmIntake(db, config);
  const inc = (await db.query("SELECT i.state, t.status AS t_status, t.deleted_at AS t_deleted FROM alarm_incident i LEFT JOIN ticket t ON t.id = i.ticket_id WHERE i.source = 'system' AND i.incident_key = $1", [key])).rows[0];
  if (!n) {
    if (inc?.state === 'firing') await intake('system', { schema: 1, event_id: `${key}:resolved:${Date.now()}`, incident_key: key, resource: t.domain, summary: `Malware-Prüfung ohne Funde (${t.domain})`, message: 'Die letzte Prüfung fand nichts mehr.', state: 'resolved', severity: 'info', channels: [] }, keys).catch(() => undefined);
    return;
  }
  if (inc?.state === 'firing' && inc.t_status && inc.t_status !== 'closed' && !inc.t_deleted) return;
  const part = (title: string, l: string[]) => (l.length ? `${title}:\n${l.slice(0, 15).map((x) => `- ${x}`).join('\n')}\n` : '');
  await intake(
    'system',
    {
      schema: 1,
      event_id: `${key}:firing:${Date.now()}`,
      incident_key: key,
      resource: t.domain,
      summary: `Verdacht auf Schadcode (${t.domain}, ${n} Funde)`,
      message: `${part('Veränderte WordPress-Dateien', s.core)}${part('Veränderte Plugin-Dateien', s.plug)}${part('PHP-Dateien im Upload-Ordner', s.up)}${part('Typische Schadcode-Muster', s.pat)}${part('ClamAV', s.clam ?? [])}\nInstanz in CMX: ${config.publicOrigin}/#/instances/${t.instanceId}?module=server`,
      state: 'firing',
      severity: s.pat.length || s.clam?.length || s.core.length ? 'critical' : 'warning',
      channels: ['email'],
    },
    keys,
  ).catch(() => undefined);
}

/* -------------------------------------------------------------------------------------------- Zeitplan */
/** fällige Zustände und Prüfungen (höchstens wenige je Durchlauf, nacheinander) */
export async function wordpressTick(db: Db, config: ServerConfig, log: (m: string) => void = () => undefined): Promise<void> {
  if (!config.termix?.credentialId) return;
  const due = (
    await db.query(
      `SELECT i.id FROM instance i JOIN server_hosting h ON h.server_id = i.server_id AND h.state = 'ready' LEFT JOIN wp_site s ON s.instance_id = i.id
       WHERE i.deleted_at IS NULL AND i.application ~* '^\\s*wordpress' AND coalesce(s.status_due_at, 'epoch') < now()
       ORDER BY s.status_due_at NULLS FIRST LIMIT 3`,
    )
  ).rows;
  for (const r of due) {
    await refreshStatus(db, config, r.id).catch((e) => log(`[wp] Zustand ${r.id}: ${(e as Error).message}`));
  }
  const scans = (
    await db.query(
      `SELECT s.instance_id FROM wp_site s JOIN instance i ON i.id = s.instance_id
       WHERE i.deleted_at IS NULL AND s.checked_at IS NOT NULL AND coalesce(s.scan_due_at, 'epoch') < now()
         AND NOT EXISTS (SELECT 1 FROM wp_run r WHERE r.instance_id = s.instance_id AND r.state = 'running')
       ORDER BY s.scan_due_at NULLS FIRST LIMIT 1`,
    )
  ).rows;
  for (const r of scans) await startScan(db, config, null, r.instance_id).catch((e) => log(`[wp] Malware-Prüfung ${r.instance_id}: ${(e as Error).message}`));
}

/* -------------------------------------------------------------------------------------------- Einstellungen */
export async function setReportEmail(db: Db, actor: Actor, instanceId: string, email: string): Promise<void> {
  const e = email.trim();
  if (e && (!EMAIL_SIMPLE_RE.test(e) || e.length > 254)) throw new ApiError('validation', 'Ungültige E-Mail-Adresse.', [{ field: 'reportEmail', message: 'Gültige E-Mail-Adresse, z. B. info@kunde.ch.' }]);
  await db.query("INSERT INTO wp_site (instance_id, report_email, status_due_at) VALUES ($1, $2, now()) ON CONFLICT (instance_id) DO UPDATE SET report_email = $2", [instanceId, e]);
  await audit(db, actor, 'instance', instanceId, 'update', e ? `Monatsbericht an ${e}` : 'Monatsbericht nur in den Dateien');
}

export { wpShort, wpTarget };
