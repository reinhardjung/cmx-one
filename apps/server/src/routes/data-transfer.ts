import { ApiError, readZip, writeZip, type ZipEntry, zoneFileStamp } from '@cmx/contracts';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { actorOf, type AppDeps } from '../app';
import { audit } from '../audit';
import { withTx, type Queryable } from '../db/pool';
import { advanceSequences } from '../db/sequences';
import type { Actor } from '../engine/types';
import { UUID_RE } from '../engine/values';
import { RawResponse, readBody, type Router } from '../http/http';
import { csvEntries } from '../data-csv';
import { upgradeEntries } from '../data-upgrade';
import { objectPath } from './files';

/**
 * System → Daten (Entscheid 15.12.2026): alle Arbeitsdaten als ZIP sichern, löschen und wieder einspielen – zum
 * Wechsel zwischen echten Daten und Demo-Daten auf derselben Installation.
 *
 * Inhalt: jede Tabelle der Datenbank als JSON (data/<tabelle>.json) und die Dateien (files/<schlüssel>), dazu
 * manifest.json, und der Ordner CSV/ für andere Programme (data-csv.ts, beim Import nicht beachtet). Nicht enthalten (bleibt immer erhalten): Benutzer, Anmeldungen, Rechte, persönliche Einstellungen,
 * Tresore, Systemeinstellungen, Sicherungs-, Plattform- und Alarm-Konfiguration, Protokoll, Adressverzeichnisse.
 * Verschlüsselte Felder sind an den Schlüssel dieser Installation gebunden (CMX_INSTANCE_KEY) – die ZIP-Datei lässt
 * sich deshalb auf derselben Installation wieder einspielen, auch nach einem Update.
 * Vorgaben der Installation (SETTINGS, z. B. Nachschlagewerte) sind in der ZIP-Datei, bleiben beim Löschen aber stehen:
 * Ohne sie liesse sich nichts mehr anlegen. Beim Ersetzen gilt der Stand der ZIP-Datei; was sie nicht kennt, bleibt.
 */
const KEEP = new Set([
  'schema_migration',
  'app_user',
  'user_key',
  'user_session',
  'confirmation_override',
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
  // buchbare Zeiten und weitere Kalender gehören zum Benutzerkonto (Regel 190)
  'booking_settings',
  'booking_hours',
  'booking_calendar',
  'booking_surcharge',
  'spam_settings',
  // Meldungen des BACS: jederzeit neu abrufbar
  'security_notice',
  'security_notice_check',
  // Visitenkarte gehört zum Benutzerkonto; gedruckte QR-Codes bleiben gültig
  'business_card',
  'business_card_name',
  // Kundenportal: offene Anmeldelinks und Sitzungen der Kunden; ohne freigeschalteten Kontakt öffnen sie nichts
  'portal_token',
  'portal_session',
  'oidc_login_state',
  'api_key',
  'app_password',
  'system_setting',
  'mail_settings',
  'sender_account',
  'sender_choice',
  'sms_settings',
  'backup_settings',
  'backup_job',
  'backup_request',
  'backup_request_entry',
  'backup_snapshot',
  'backup_worker',
  'site_store',
  'site_copy',
  'accounting_bexio',
  'accounting_bexio_login',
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
const RUNTIME = new Set(['dav_lock', 'site_transfer', 'file_view', 'site_restore', 'virus_scan']);
/**
 * Vorgaben: Tabelle → Bedingung, welche bestehenden Zeilen nach dem Leeren stehen bleiben (k = gemerkte Zeile;
 * die Zeilen der ZIP-Datei sind dann schon eingespielt). Reihenfolge: Eltern zuerst.
 */
const SETTINGS: [table: string, keepIf: string][] = [
  // nur Arten, zu denen die ZIP-Datei nichts enthält (z. B. nach dem Export mit einem Update dazugekommen)
  ['lookup_value', 'NOT EXISTS (SELECT 1 FROM lookup_value z WHERE z.type = k.type)'],
  ['ticket_sla_time', 'NOT EXISTS (SELECT 1 FROM ticket_sla_time)'],
  ['sla_calendar', 'true'],
  // KI-Mitarbeiter: Gruppen vor den Einstellungen, denn sie gelten nur zusammen (beides aus der ZIP-Datei oder beides von hier)
  ['ai_employee_group', 'NOT EXISTS (SELECT 1 FROM ai_employee)'],
  ['ai_employee', 'true'],
  ['shop_settings', 'true'],
  ['receipt_print_type', 'true'],
  ['receipt_mail_template', 'true'],
  ['receipt_mail_settings', 'true'],
  // Firmenadressbuch: Vorgabe jedes neuen Kontakts (contact.address_book_id)
  ['address_book', 'k.is_default AND NOT EXISTS (SELECT 1 FROM address_book z WHERE z.is_default)'],
];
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

interface Ref {
  child: string;
  col: string;
  parent: string;
  pcol: string;
  rule: string;
}

/** Einspaltige Fremdschlüssel (rule = ON DELETE: c = löschen, n = leeren, sonst verbieten) */
async function references(q: Queryable): Promise<Ref[]> {
  return (
    await q.query(
      `SELECT ct.relname AS child, a.attname AS col, pt.relname AS parent, b.attname AS pcol, c.confdeltype::text AS rule
         FROM pg_constraint c JOIN pg_class ct ON ct.oid = c.conrelid JOIN pg_class pt ON pt.oid = c.confrelid
         JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
         JOIN pg_attribute b ON b.attrelid = c.confrelid AND b.attnum = c.confkey[1]
        WHERE c.contype = 'f' AND c.connamespace = 'public'::regnamespace AND cardinality(c.conkey) = 1`,
    )
  ).rows as Ref[];
}

/** Gemerkte Zeilen (Zwischentabelle keep_<tabelle>) zurückschreiben, soweit ihre Bezüge noch bestehen */
async function restore(q: Queryable, t: string, refs: Ref[], where = 'true'): Promise<number> {
  const own = refs.filter((r) => r.child === t && r.parent !== t);
  const exists = (r: Ref) => `EXISTS (SELECT 1 FROM ${qi(r.parent)} p WHERE p.${qi(r.pcol)} = k.${qi(r.col)})`;
  const { cols, identity } = await insertable(q, t);
  const values = cols.map((c) => {
    const r = own.find((x) => x.col === c && x.rule === 'n');
    return r ? `CASE WHEN ${exists(r)} THEN k.${qi(c)} END` : `k.${qi(c)}`;
  });
  const valid = own.filter((r) => r.rule !== 'n').map((r) => `(k.${qi(r.col)} IS NULL OR ${exists(r)})`);
  const res = await q.query(
    `INSERT INTO ${qi(t)} (${cols.map(qi).join(', ')}) ${identity ? 'OVERRIDING SYSTEM VALUE ' : ''}SELECT ${values.join(', ')} FROM ${qi(`keep_${t}`)} k
      WHERE ${[`(${where})`, ...valid].join(' AND ')} ON CONFLICT DO NOTHING`,
  );
  return res.rowCount ?? 0;
}

/**
 * Alle Datentabellen leeren (in einem TRUNCATE, damit Fremdschlüssel unter ihnen keine Rolle spielen). PostgreSQL
 * verweigert das, sobald eine nicht genannte Tabelle auf eine der geleerten zeigt – auch wenn sie leer ist (z. B.
 * notification.ref_ticket_id → ticket). Solche geschützten Tabellen und die Vorgaben (SETTINGS) werden deshalb gemerkt,
 * mitgeleert und mit finish() zurückgeschrieben. finish() liefert die Anzahl stehen gebliebener Vorgaben.
 */
async function clearAll(q: Queryable): Promise<{ rows: number; finish: () => Promise<number> }> {
  const existing = new Set((await q.query(`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`)).rows.map((r) => r.table_name as string));
  const clear = [...(await dataTables(q)), ...[...RUNTIME].filter((t) => existing.has(t))];
  let rows = 0;
  for (const t of clear) rows += Number((await q.query(`SELECT count(*)::bigint AS n FROM ${qi(t)}`)).rows[0].n);
  const refs = await references(q);
  const kept: string[] = [];
  for (let more = true; more; ) {
    more = false;
    for (const r of refs)
      if (!clear.includes(r.child) && clear.includes(r.parent)) {
        clear.push(r.child);
        kept.push(r.child);
        more = true;
      }
  }
  const settings = SETTINGS.filter(([t]) => existing.has(t));
  for (const t of [...settings.map(([x]) => x), ...kept]) await q.query(`CREATE TEMP TABLE ${qi(`keep_${t}`)} ON COMMIT DROP AS SELECT * FROM ${qi(t)}`);
  await q.query(`TRUNCATE ${clear.map(qi).join(', ')}`);
  return {
    rows,
    finish: async () => {
      let n = 0;
      for (const [t, where] of settings) n += await restore(q, t, refs, where);
      for (const t of kept) await restore(q, t, refs);
      return n;
    },
  };
}

/**
 * „Ergänzen“: Bedingung für neue Zeilen (r) und Umgang mit schon vorhandenen. ON CONFLICT kann aufgeschobene
 * Eindeutigkeitsregeln nicht (receipt_position) – dort und bei Tabellen ohne Schlüssel über einen Vergleich.
 */
async function mergeRules(q: Queryable): Promise<(t: string) => { where: string; conflict: string }> {
  const rows = (
    await q.query(
      `SELECT c.relname AS t, bool_or(k.contype IN ('p', 'u') AND k.condeferrable) AS deferrable,
              (SELECT array_agg(a.attname::text) FROM pg_constraint p JOIN pg_attribute a ON a.attrelid = p.conrelid AND a.attnum = ANY(p.conkey) WHERE p.conrelid = c.oid AND p.contype = 'p') AS pk
         FROM pg_class c LEFT JOIN pg_constraint k ON k.conrelid = c.oid WHERE c.relkind = 'r' AND c.relnamespace = 'public'::regnamespace GROUP BY c.oid, c.relname`,
    )
  ).rows as { t: string; deferrable: boolean | null; pk: string[] | null }[];
  const info = new Map(rows.map((r) => [r.t, r]));
  // Belege mit Positionen gelten als vorhanden: Eine seither entfernte Position darf nicht wieder auftauchen
  await q.query('CREATE TEMP TABLE imp_receipt ON COMMIT DROP AS SELECT DISTINCT receipt_id FROM receipt_position');
  // Teile gehören zu ihrer Variante bzw. ihrer Position und kommen nur zusammen mit ihnen neu dazu
  await q.query('CREATE TEMP TABLE imp_variant ON COMMIT DROP AS SELECT id FROM article_variant');
  await q.query('CREATE TEMP TABLE imp_position ON COMMIT DROP AS SELECT id FROM receipt_position');
  return (t) => {
    const { deferrable, pk } = info.get(t)!;
    const where: string[] = [];
    if (!pk) where.push(`NOT EXISTS (SELECT 1 FROM ${qi(t)} cmx_row WHERE cmx_row::text = r::text)`);
    else if (deferrable) where.push(`NOT EXISTS (SELECT 1 FROM ${qi(t)} x WHERE ${pk.map((c) => `x.${qi(c)} = r.${qi(c)}`).join(' AND ')})`);
    if (t === 'receipt_position') where.push('NOT EXISTS (SELECT 1 FROM imp_receipt i WHERE i.receipt_id = r.receipt_id)');
    if (t === 'article_part' || t === 'article_variant_booking_user') where.push('EXISTS (SELECT 1 FROM article_variant v WHERE v.id = r.variant_id) AND NOT EXISTS (SELECT 1 FROM imp_variant i WHERE i.id = r.variant_id)');
    if (t === 'receipt_position_part') where.push('EXISTS (SELECT 1 FROM receipt_position p WHERE p.id = r.receipt_position_id) AND NOT EXISTS (SELECT 1 FROM imp_position i WHERE i.id = r.receipt_position_id)');
    return { where: where.length ? ` WHERE ${where.join(' AND ')}` : '', conflict: deferrable ? '' : ' ON CONFLICT DO NOTHING' };
  };
}

/** Grosse Tabellen dürfen länger brauchen als die sonst üblichen 15 Sekunden je Abfrage (statement_timeout im Pool) */
const allowLong = (tx: Queryable) => tx.query("SET LOCAL statement_timeout = '30min'");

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
    const entries: ZipEntry[] = [];
    const enc = new TextEncoder();
    const counts: Record<string, number> = {};
    let total = 0;
    const keys = new Set<string>();
    // Ein einziger Stand für alle Tabellen: Was während des Exports dazukommt, darf keine Bezüge ins Leere hinterlassen
    await withTx(db, async (tx) => {
      await tx.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
      await allowLong(tx);
      const tables = await dataTables(tx);
      for (const t of tables) {
        // Alias, den keine Spalte trägt: „x“ meinte bei display_template_tile die Spalte x statt der Zeile
        const res = await tx.query(`SELECT coalesce(json_agg(cmx_row), '[]'::json)::text AS j, count(*)::int AS n FROM ${qi(t)} cmx_row`);
        counts[t] = res.rows[0].n as number;
        const data = enc.encode(res.rows[0].j as string);
        total += data.length;
        entries.push({ name: `data/${t}.json`, data });
      }
      // lesbar für Excel und andere Programme; der Import nimmt nur manifest.json, data/ und files/
      for (const e of await csvEntries(tx)) (entries.push(e), (total += e.data.length));
      for (const t of ['file', 'file_revision'])
        if (tables.includes(t))
          for (const row of (await tx.query(`SELECT storage_key FROM ${qi(t)} WHERE storage_key IS NOT NULL`)).rows) keys.add(row.storage_key as string);
    });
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
    await audit(db, actor, 'settings', 'system', 'export', `Alle Daten exportiert: ${Object.values(counts).reduce((a, b) => a + b, 0)} Datensätze, ${keys.size - missing} Dateien${missing ? `, ${missing} Dateien fehlen im Speicher` : ''}`);
    const name = `cmx-daten-${zoneFileStamp()}.zip`;
    return new RawResponse(200, { 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="${name}"`, 'Cache-Control': 'no-store' }, Buffer.from(zip));
  }, { stepUp: true });

  r.post('/api/v1/system/data/delete', async (req) => {
    const actor = actorOf(req);
    admin(actor);
    const b = (await req.body()) as { confirm?: unknown } | null;
    if (b?.confirm !== 'ALLES LÖSCHEN') throw new ApiError('validation', 'Bestätigung fehlt: „ALLES LÖSCHEN“ eingeben.');
    const rows = await withTx(db, async (tx) => {
      await allowLong(tx);
      const c = await clearAll(tx);
      return c.rows - (await c.finish());
    });
    await audit(db, actor, 'settings', 'system', 'delete', `Alle Arbeitsdaten gelöscht (${rows} Datensätze)`);
    return { deleted: rows };
  }, { stepUp: true });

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
    let manifest: { format?: string; version?: number; migration?: string | null } = {};
    try {
      manifest = man ? JSON.parse(new TextDecoder().decode(man.data)) : {};
    } catch {
      /* unten geprüft */
    }
    if (manifest.format !== DATA_FORMAT) throw new ApiError('validation', 'Das ist keine Datensicherung aus „System → Daten“ (manifest.json fehlt oder passt nicht).');
    // Eine neuere Sicherung enthält Felder, die es hier noch nicht gibt – sie gingen sonst stillschweigend verloren
    const current = ((await db.query(`SELECT max(name) AS name FROM schema_migration`)).rows[0]?.name ?? '') as string;
    if (typeof manifest.migration === 'string' && current && manifest.migration > current)
      throw new ApiError('validation', 'Die Datei stammt aus einer neueren Version von CMX One. Bitte zuerst CMX One aktualisieren, dann importieren.');
    // Dateien zuerst ablegen (bestehende Objekte bleiben unverändert)
    let filesWritten = 0;
    const unchecked: string[] = [];
    for (const e of entries) {
      const m = /^files\/([0-9a-f-]{36})$/i.exec(e.name);
      if (!m || !UUID_RE.test(m[1]!)) continue;
      const path = objectPath(config.storageDir, m[1]!);
      if (await stat(path).then(() => true, () => false)) continue;
      await mkdir(join(config.storageDir, 'objects', m[1]!.slice(0, 2)), { recursive: true });
      await writeFile(path, e.data, { mode: 0o600 });
      filesWritten++;
      unchecked.push(m[1]!);
    }
    const result = await withTx(db, async (tx) => {
      await allowLong(tx);
      // Aufgeschobene Regeln sofort prüfen – sonst bricht erst das COMMIT ab, ohne Angabe der Tabelle
      await tx.query('SET CONSTRAINTS ALL IMMEDIATE');
      entries = await upgradeEntries(tx, entries, mode);
      const rule = mode === 'merge' ? await mergeRules(tx) : () => ({ where: '', conflict: '' });
      const cleared = mode === 'replace' ? await clearAll(tx) : null;
      const tables = await dataTables(tx);
      const counts: Record<string, number> = {};
      const plan = new Map<string, { json: string; use: string; identity: boolean }>();
      for (const t of tables) {
        const e = get(`data/${t}.json`);
        if (!e) continue;
        const json = new TextDecoder().decode(e.data);
        const keys = new Set<string>();
        for (const row of (JSON.parse(json) as Record<string, unknown>[]).slice(0, 50)) for (const k of Object.keys(row)) keys.add(k);
        const { cols, identity } = await insertable(tx, t);
        const use = cols.filter((c) => keys.has(c)).map(qi).join(', ');
        if (use) plan.set(t, { json, use, identity });
      }
      let pending = [...plan.keys()];
      const reasons = new Map<string, string>();
      let foreignUser = false;
      // mehrere Durchgänge, solange etwas gelingt: Bezüge über Auslöser (Notizen, Dateibezüge) kennt die Reihenfolge nicht
      for (let before = -1; pending.length && pending.length !== before; ) {
        before = pending.length;
        const failed: string[] = [];
        for (const t of pending) {
          const { json, use, identity } = plan.get(t)!;
          await tx.query('SAVEPOINT imp');
          try {
            const res = await tx.query(`INSERT INTO ${qi(t)} (${use}) ${identity ? 'OVERRIDING SYSTEM VALUE ' : ''}SELECT ${use} FROM json_populate_recordset(null::${qi(t)}, $1::json) r${rule(t).where}${rule(t).conflict}`, [json]);
            await tx.query('RELEASE SAVEPOINT imp');
            counts[t] = res.rowCount ?? 0;
          } catch (e) {
            await tx.query('ROLLBACK TO SAVEPOINT imp');
            failed.push(t);
            reasons.set(t, (e as Error).message);
            if (String((e as { detail?: string }).detail).includes('"app_user"')) foreignUser = true;
          }
        }
        pending = failed;
      }
      if (pending.length && mode === 'replace') {
        const why = pending.map((t) => `${t}: ${reasons.get(t) ?? ''}`.slice(0, 300)).join(' · ');
        if (foreignUser) throw new ApiError('validation', `Import abgebrochen, nichts geändert. Die Datei verweist auf Benutzer, die es auf dieser Installation nicht gibt – sie lässt sich nur auf der Installation einspielen, von der sie stammt. (${why})`.slice(0, 1500));
        throw new ApiError('validation', `Import abgebrochen, nichts geändert. Nicht einspielbar: ${why}`.slice(0, 1500));
      }
      // Ergänzen: Eine einzelne unpassende Zeile (z. B. Adresse eines Kontakts, dessen Kundennummer schon vergeben ist)
      // darf nicht die ganze Tabelle verhindern – die übrigen Zeilen einzeln einspielen
      const errors: string[] = [];
      const skipped: string[] = [];
      if (pending.length) {
        await tx.query('CREATE TEMP TABLE imp_row (tbl text NOT NULL, ord bigint NOT NULL, v json NOT NULL, reason text) ON COMMIT DROP');
        for (const t of pending) await tx.query('INSERT INTO imp_row (tbl, ord, v) SELECT $1, ord, v FROM json_array_elements($2::json) WITH ORDINALITY x(v, ord)', [t, plan.get(t)!.json]);
        const left = async () => Number((await tx.query('SELECT count(*)::bigint AS n FROM imp_row')).rows[0].n);
        for (let before = -1, now = await left(); now && now !== before; ) {
          before = now;
          for (const t of pending) {
            const { use, identity } = plan.get(t)!;
            const lit = `'${t.replace(/'/g, "''")}'`;
            await tx.query(`DO $cmx$ DECLARE imp record; BEGIN
              FOR imp IN SELECT ord, v FROM imp_row WHERE tbl = ${lit} ORDER BY ord LOOP
                BEGIN
                  INSERT INTO ${qi(t)} (${use}) ${identity ? 'OVERRIDING SYSTEM VALUE ' : ''}SELECT ${use} FROM json_populate_record(null::${qi(t)}, imp.v) r${rule(t).where}${rule(t).conflict};
                  DELETE FROM imp_row WHERE tbl = ${lit} AND ord = imp.ord;
                EXCEPTION WHEN integrity_constraint_violation OR data_exception THEN
                  UPDATE imp_row SET reason = SQLERRM WHERE tbl = ${lit} AND ord = imp.ord;
                END;
              END LOOP; END $cmx$`);
          }
          now = await left();
        }
        for (const t of pending) {
          const x = (await tx.query('SELECT count(*)::int AS n, min(reason) AS reason FROM imp_row WHERE tbl = $1', [t])).rows[0];
          const total = (JSON.parse(plan.get(t)!.json) as unknown[]).length;
          counts[t] = total - x.n;
          if (x.n) errors.push(`${t}: ${x.n} von ${total} Datensätzen übersprungen (${x.reason})`.slice(0, 300));
          if (x.n === total) skipped.push(t);
        }
      }
      await cleared?.finish();
      // Ältere Sicherungen: Notizfelder und interne Kommentare in die Kachel „Interne Notizen“ (Regel 106)
      await tx.query('SELECT move_legacy_notes()');
      // Artikelnummern (Regel 147): Verzeichnis nachführen, Doppelte ins Protokoll; mit einer ergänzten Variante gilt der Aufbau «Mit Varianten»
      await tx.query('SELECT register_article_numbers()');
      if (counts.article) await tx.query('SELECT log_duplicate_article_numbers()');
      await tx.query("UPDATE article a SET structure = 'variants' WHERE structure = 'parts' AND (SELECT count(*) FROM article_variant v WHERE v.article_id = a.id) > 1");
      await advanceSequences(tx, tables);
      return { counts, errors, skippedTables: skipped };
    });
    // Virenschutz (Regel 188): Eingespieltes in Ruhe nachprüfen, der Import wartet nicht darauf
    if (config.clamav)
      await db.query("INSERT INTO virus_scan (storage_key, source, state) SELECT k, 'Datenimport', 'pending' FROM unnest($1::text[]) k ON CONFLICT (storage_key) DO UPDATE SET state = 'pending' WHERE virus_scan.state = 'infected'", [unchecked]);
    const rows = Object.values(result.counts).reduce((a, b) => a + b, 0);
    await audit(db, actor, 'settings', 'system', 'import', `Daten eingespielt (${mode === 'replace' ? 'alles ersetzt' : 'ergänzt'}): ${rows} Datensätze, ${filesWritten} Dateien`);
    return { mode, rows, files: filesWritten, errors: result.errors, skippedTables: result.skippedTables };
  }, { stepUp: true });
}
