import { ApiError, readZip, writeZip, type ZipEntry } from '@cmx/contracts';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { actorOf, type AppDeps } from '../app';
import { audit } from '../audit';
import { withTx, type Queryable } from '../db/pool';
import type { Actor } from '../engine/types';
import { UUID_RE } from '../engine/values';
import { RawResponse, readBody, type Router } from '../http/http';
import { upgradeEntries } from '../data-upgrade';
import { objectPath } from './files';

/**
 * System → Daten (Entscheid 15.12.2026): alle Arbeitsdaten als ZIP sichern, löschen und wieder einspielen – zum
 * Wechsel zwischen echten Daten und Demo-Daten auf derselben Installation.
 *
 * Inhalt: jede Tabelle der Datenbank als JSON (data/<tabelle>.json) und die Dateien (files/<schlüssel>), dazu
 * manifest.json. Nicht enthalten (bleibt immer erhalten): Benutzer, Anmeldungen, Rechte, persönliche Einstellungen,
 * Tresore, Systemeinstellungen, Sicherungs-, Plattform- und Alarm-Konfiguration, Protokoll, Adressverzeichnisse.
 * Verschlüsselte Felder sind an den Schlüssel dieser Installation gebunden (CMX_INSTANCE_KEY) – die ZIP-Datei lässt
 * sich deshalb auf derselben Installation wieder einspielen, auch nach einem Update.
 */
const KEEP = new Set([
  'schema_migration',
  'app_user',
  'user_key',
  'user_session',
  'user_permission',
  'user_preference',
  'user_hidden_module',
  'user_hidden_tile',
  'user_list_column',
  'user_list_view',
  'user_tile_size',
  'user_favorite_link',
  'user_notify',
  'user_vip_mail',
  'user_mailbox',
  'oidc_login_state',
  'api_key',
  'app_password',
  'system_setting',
  'mail_settings',
  'sms_settings',
  'backup_settings',
  'backup_job',
  'backup_request',
  'backup_request_entry',
  'backup_snapshot',
  'backup_worker',
  'alarm_key',
  'alarm_settings',
  'platform_worker',
  'platform_service',
  'platform_action',
  'platform_run',
  'platform_support_grant',
  'signing_certificate',
  'geo_dataset',
  'geo_address',
  'default_country',
  'module_country',
  'vault_item',
  'vault_folder',
  'vault_e2e_key',
  'vault_install_note',
  'audit_log',
  'notification',
]);
/** werden beim Ersetzen geleert, aber nicht gesichert (Laufzeitdaten) */
const RUNTIME = new Set(['dav_lock']);
export const DATA_FORMAT = 'cmx-one-data';
const MAX_ZIP = 3.5 * 1024 ** 3;

const qi = (t: string) => `"${t.replace(/"/g, '""')}"`;

/** Datentabellen in Einfügereihenfolge (Eltern zuerst; Zyklen werden beim Einfügen über Wiederholung gelöst) */
async function dataTables(q: Queryable): Promise<string[]> {
  const all = (await q.query(`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`)).rows.map((r) => r.table_name as string);
  // Adressverzeichnisse weiterer Länder (geo_address_<land>, Zwischentabellen) sind öffentliche Geodaten wie geo_address
  const tables = all.filter((t) => !KEEP.has(t) && !RUNTIME.has(t) && !t.startsWith('geo_address'));
  const fk = (
    await q.query(
      `SELECT c.conrelid::regclass::text AS child, c.confrelid::regclass::text AS parent FROM pg_constraint c
        WHERE c.contype = 'f' AND c.connamespace = 'public'::regnamespace`,
    )
  ).rows as { child: string; parent: string }[];
  const set = new Set(tables);
  const deps = new Map(tables.map((t) => [t, new Set(fk.filter((x) => x.child === t && x.parent !== t && set.has(x.parent)).map((x) => x.parent))]));
  const out: string[] = [];
  const done = new Set<string>();
  while (out.length < tables.length) {
    const next = tables.filter((t) => !done.has(t) && [...deps.get(t)!].every((p) => done.has(p)));
    const pick = next.length ? next : [tables.find((t) => !done.has(t))!];
    for (const t of pick.sort()) (done.add(t), out.push(t));
  }
  return out;
}

async function insertable(q: Queryable, t: string): Promise<{ cols: string[]; identity: boolean }> {
  const rows = (await q.query(`SELECT column_name, is_generated, identity_generation FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1`, [t])).rows;
  return { cols: rows.filter((r) => r.is_generated !== 'ALWAYS').map((r) => r.column_name as string), identity: rows.some((r) => r.identity_generation === 'ALWAYS') };
}

const admin = (actor: Actor) => {
  if (actor.user.role !== 'admin') throw new ApiError('forbidden', 'Nur Administratoren dürfen alle Daten sichern, löschen oder einspielen.');
};

/** Alle Datentabellen leeren (in einem Schritt, damit Fremdschlüssel unter ihnen keine Rolle spielen) */
async function clearAll(q: Queryable): Promise<number> {
  const tables = [...(await dataTables(q)), ...RUNTIME];
  const existing = (await q.query(`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_name = ANY($1::text[])`, [tables])).rows.map((r) => r.table_name as string);
  let rows = 0;
  for (const t of existing) rows += Number((await q.query(`SELECT count(*)::bigint AS n FROM ${qi(t)}`)).rows[0].n);
  // Bezüge geschützter Tabellen (z. B. eigene Kontaktzuordnung) lösen, dann alles in einem TRUNCATE
  await q.query(`TRUNCATE ${existing.map(qi).join(', ')}`);
  return rows;
}

export function registerDataTransferRoutes(r: Router, { db, config }: AppDeps): void {
  r.get('/api/v1/system/data/summary', async (req) => {
    admin(actorOf(req));
    const tables = await dataTables(db);
    const counts: Record<string, number> = {};
    for (const t of tables) counts[t] = Number((await db.query(`SELECT count(*)::bigint AS n FROM ${qi(t)}`)).rows[0].n);
    const files = (await db.query(`SELECT count(*)::int AS n, coalesce(sum(size_bytes), 0)::bigint AS b FROM file`)).rows[0];
    return { tables: tables.length, rows: Object.values(counts).reduce((a, b) => a + b, 0), files: files.n as number, fileBytes: Number(files.b), counts };
  });

  r.get('/api/v1/system/data/export', async (req) => {
    const actor = actorOf(req);
    admin(actor);
    const tables = await dataTables(db);
    const entries: ZipEntry[] = [];
    const enc = new TextEncoder();
    const counts: Record<string, number> = {};
    let total = 0;
    for (const t of tables) {
      const res = await db.query(`SELECT coalesce(json_agg(x), '[]'::json)::text AS j, count(*)::int AS n FROM ${qi(t)} x`);
      counts[t] = res.rows[0].n as number;
      const data = enc.encode(res.rows[0].j as string);
      total += data.length;
      entries.push({ name: `data/${t}.json`, data });
    }
    const keys = new Set<string>();
    for (const t of ['file', 'file_revision'])
      if (tables.includes(t)) for (const row of (await db.query(`SELECT storage_key FROM ${qi(t)} WHERE storage_key IS NOT NULL`)).rows) keys.add(row.storage_key as string);
    let missing = 0;
    for (const k of keys) {
      if (!UUID_RE.test(k)) continue;
      try {
        const data = await readFile(objectPath(config.storageDir, k));
        total += data.length;
        if (total > MAX_ZIP) throw new ApiError('validation', 'Die Daten sind zu gross für eine ZIP-Datei (über 3.5 GB). Bitte grosse Dateien vorher entfernen.');
        entries.push({ name: `files/${k}`, data: new Uint8Array(data) });
      } catch (e) {
        if (e instanceof ApiError) throw e;
        missing++;
      }
    }
    const migration = (await db.query(`SELECT name FROM schema_migration ORDER BY name DESC LIMIT 1`).catch(() => ({ rows: [] as { name: string }[] }))).rows[0]?.name ?? null;
    const manifest = { format: DATA_FORMAT, version: 1, createdAt: new Date().toISOString(), installation: config.publicOrigin ?? null, appVersion: process.env.CMX_VERSION ?? null, migration, tables: counts, files: keys.size - missing, missingFiles: missing };
    entries.unshift({ name: 'manifest.json', data: enc.encode(JSON.stringify(manifest, null, 2)) });
    const zip = await writeZip(entries);
    await audit(db, actor, 'settings', 'system', 'export', `Alle Daten exportiert: ${Object.values(counts).reduce((a, b) => a + b, 0)} Datensätze, ${keys.size - missing} Dateien`);
    const name = `cmx-daten-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.zip`;
    return new RawResponse(200, { 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="${name}"`, 'Cache-Control': 'no-store' }, Buffer.from(zip));
  });

  r.post('/api/v1/system/data/delete', async (req) => {
    const actor = actorOf(req);
    admin(actor);
    const b = (await req.body()) as { confirm?: unknown } | null;
    if (b?.confirm !== 'ALLES LÖSCHEN') throw new ApiError('validation', 'Bestätigung fehlt: „ALLES LÖSCHEN“ eingeben.');
    const rows = await withTx(db, (tx) => clearAll(tx));
    await audit(db, actor, 'settings', 'system', 'delete', `Alle Arbeitsdaten gelöscht (${rows} Datensätze)`);
    return { deleted: rows };
  });

  r.post('/api/v1/system/data/import', async (req) => {
    const actor = actorOf(req);
    admin(actor);
    const mode = req.query.get('mode');
    if (mode !== 'replace' && mode !== 'merge') throw new ApiError('validation', 'Modus „replace“ oder „merge“ angeben.');
    const raw = await readBody(req.raw, MAX_ZIP);
    let entries: ZipEntry[];
    try {
      entries = await readZip(new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength));
    } catch {
      throw new ApiError('validation', 'Die Datei ist kein gültiges ZIP-Archiv.');
    }
    const get = (n: string) => entries.find((e) => e.name === n);
    const man = get('manifest.json');
    let manifest: { format?: string; version?: number } = {};
    try {
      manifest = man ? JSON.parse(new TextDecoder().decode(man.data)) : {};
    } catch {
      /* unten geprüft */
    }
    if (manifest.format !== DATA_FORMAT) throw new ApiError('validation', 'Das ist keine Datensicherung aus „System → Daten“ (manifest.json fehlt oder passt nicht).');
    // Dateien zuerst ablegen (bestehende Objekte bleiben unverändert)
    let filesWritten = 0;
    for (const e of entries) {
      const m = /^files\/([0-9a-f-]{36})$/i.exec(e.name);
      if (!m || !UUID_RE.test(m[1]!)) continue;
      const path = objectPath(config.storageDir, m[1]!);
      if (await stat(path).then(() => true, () => false)) continue;
      await mkdir(join(config.storageDir, 'objects', m[1]!.slice(0, 2)), { recursive: true });
      await writeFile(path, e.data, { mode: 0o600 });
      filesWritten++;
    }
    const result = await withTx(db, async (tx) => {
      entries = await upgradeEntries(tx, entries, mode);
      if (mode === 'replace') await clearAll(tx);
      const tables = await dataTables(tx);
      let pending = tables.filter((t) => get(`data/${t}.json`));
      const counts: Record<string, number> = {};
      const errors: string[] = [];
      // mehrere Durchgänge: Tabellen mit gegenseitigen Bezügen gelingen, sobald die andere Seite da ist
      for (let pass = 0; pass < 6 && pending.length; pass++) {
        const failed: string[] = [];
        for (const t of pending) {
          const json = new TextDecoder().decode(get(`data/${t}.json`)!.data);
          const keys = new Set<string>();
          const rows = JSON.parse(json) as Record<string, unknown>[];
          if (!rows.length) continue;
          for (const row of rows.slice(0, 50)) for (const k of Object.keys(row)) keys.add(k);
          const { cols, identity } = await insertable(tx, t);
          const use = cols.filter((c) => keys.has(c)).map(qi).join(', ');
          if (!use) continue;
          await tx.query('SAVEPOINT imp');
          try {
            const res = await tx.query(`INSERT INTO ${qi(t)} (${use}) ${identity ? 'OVERRIDING SYSTEM VALUE ' : ''}SELECT ${use} FROM json_populate_recordset(null::${qi(t)}, $1::json)${mode === 'merge' ? ' ON CONFLICT DO NOTHING' : ''}`, [json]);
            await tx.query('RELEASE SAVEPOINT imp');
            counts[t] = res.rowCount ?? 0;
          } catch (e) {
            await tx.query('ROLLBACK TO SAVEPOINT imp');
            failed.push(t);
            if (pass === 5) errors.push(`${t}: ${(e as Error).message}`.slice(0, 300));
          }
        }
        pending = failed;
      }
      if (pending.length && mode === 'replace') throw new ApiError('validation', `Import abgebrochen, nichts geändert. Nicht einspielbar: ${errors.join(' · ') || pending.join(', ')}`);
      // Zähler fortlaufender Nummern nachziehen (Sequenzen)
      for (const s of (await tx.query(`SELECT s.relname AS seq, t.relname AS tbl, a.attname AS col FROM pg_class s JOIN pg_depend d ON d.objid = s.oid JOIN pg_class t ON t.oid = d.refobjid JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = d.refobjsubid WHERE s.relkind = 'S'`)).rows)
        if (tables.includes(s.tbl)) await tx.query(`SELECT setval(${`'${qi(s.seq)}'`}::regclass, greatest(coalesce((SELECT max(${qi(s.col)}) FROM ${qi(s.tbl)}), 0), 1))`).catch(() => undefined);
      return { counts, errors, skippedTables: pending };
    });
    const rows = Object.values(result.counts).reduce((a, b) => a + b, 0);
    await audit(db, actor, 'settings', 'system', 'import', `Daten eingespielt (${mode === 'replace' ? 'alles ersetzt' : 'ergänzt'}): ${rows} Datensätze, ${filesWritten} Dateien`);
    return { mode, rows, files: filesWritten, errors: result.errors, skippedTables: result.skippedTables };
  });
}
