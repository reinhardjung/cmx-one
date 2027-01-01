import { randomBytes, randomUUID } from 'node:crypto';
import type { Db } from '../../apps/server/src/db/pool';

/**
 * Füllt jede leere Tabelle der Test-Datenbank mit einer Zeile, abgeleitet aus dem Schema (Spaltentypen, Fremdschlüssel,
 * Aufzählungen in CHECK-Regeln). Neue Tabellen sind damit ohne Zutun im Rundlauf von Export und Import enthalten.
 * Gibt die Tabellen zurück, für die sich keine gültige Zeile ableiten liess.
 */
export const UMLAUTS = 'Zürich «Ä Ö Ü ß é» 😀 "Zitat" \\ Zeile\nzwei';

/** Werte, die sich nicht aus dem Schema ableiten lassen (Muster in CHECK-Regeln, Bezüge über Auslöser); „sql:“ = Abfrage */
const FIXED: Record<string, unknown> = {
  'ai_analysis_fact.ref': 's1',
  'ai_analysis_similar.similarity': '0.5',
  'ai_employee.id': 1,
  'ai_employee.name': 'Cemi Ü',
  'ai_employee.ready_at': '06:00',
  'article_code.code': 'A-210',
  'article_link.url': 'https://hersteller.example/hilfe',
  'article_part.variant_id': 'sql:SELECT id FROM article_variant ORDER BY article_id, id LIMIT 1',
  'article_part.part_article_id': 'sql:SELECT article_id FROM article_variant ORDER BY article_id DESC, id LIMIT 1',
  'article_part.part_variant_id': 'sql:SELECT id FROM article_variant ORDER BY article_id DESC, id LIMIT 1',
  'booking.room': `cmx-${'b'.repeat(32)}`,
  'contact_relation.contact_id': 'sql:SELECT id FROM contact ORDER BY id LIMIT 1',
  'contact_relation.related_contact_id': 'sql:SELECT id FROM contact ORDER BY id DESC LIMIT 1',
  'custom_field_definition.module': 'contacts',
  'custom_field_value.record_id': 'sql:SELECT id FROM contact ORDER BY id LIMIT 1',
  'dav_hidden_file.name': '.verstecktä',
  'device_watch.agent_name': 'pc-inv-1',
  'device_watch.agent_id': '7',
  'device_block.item_id': 'sql:SELECT id FROM inventory_item ORDER BY 1 LIMIT 1',
  'device_block.address': '203.0.113.9',
  'display_device.screen': 'tickets',
  'display_history.source': 'servers',
  'display_history.metric': 'cpu',
  'display_public_camera.camera': 'parkplatz',
  'display_tile.source': 'receipts',
  'display_tile.metric': 'open',
  'display_tile.type': 'number',
  'display_pairing.code': '123456',
  'file_link.entity_type': 'contact',
  'file_link.entity_id': 'sql:SELECT id FROM contact ORDER BY id LIMIT 1',
  'host_container.image_id': `sha256:${'a'.repeat(64)}`,
  'hosting_run_step.step': 'pakete',
  'inventory_item.page_key': '0123456789ab',
  'instance_stage.stage_domain': 'stage.beispiel.example',
  'instance_waf_exclusion.rule_id': 942100,
  'instance_waf_exclusion.exact_path': '/kontakt',
  'meeting_recording.folder': 'ServerRec_1',
  'note.owner_type': 'server',
  'note.owner_id': 'sql:SELECT id FROM server ORDER BY id LIMIT 1',
  'shop_customer.zip': '8000',
  'shop_order.request_id': 'bestellung-1',
  'site_backup.domain': 'beispiel.example',
  'sms_message.recipient': '+41791234567',
  'system_document.key': 'beispiel',
  'task_dependency.task_id': 'sql:SELECT id FROM task ORDER BY id LIMIT 1',
  'task_dependency.requires_task_id': 'sql:SELECT id FROM task ORDER BY id DESC LIMIT 1',
  // altes Notizfeld (seit 0129 in note): leer, sonst zieht der Import es um
  'video_meeting.note': '',
  'video_meeting.room': `cmx-${'a'.repeat(32)}`,
  'website_domain.domain': 'beispiel.example',
  'website_stats.installed': false,
  'website_form.form_key': 'formular_beispiel_1234',
  'wp_advisory.kind': 'sql:SELECT kind FROM wp_advisory_source LIMIT 1',
  'wp_advisory.slug': 'sql:SELECT slug FROM wp_advisory_source LIMIT 1',
  'wp_advisory.cvss': '9.8',
  'spam_sender.list': 'block',
  'spam_sender.mailbox_id': null,
  'spam_sender.value': 'werbung.example',
  'spam_settings.id': 1,
  'wp_component.slug': 'beispiel',
};

interface Col {
  t: string;
  c: string;
  type: string;
  len: number | null;
}

export async function fillEmptyTables(db: Db, skip: ReadonlySet<string>): Promise<Record<string, string>> {
  const all = (await db.query(`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY 1`)).rows
    .map((r) => r.table_name as string)
    .filter((t) => !skip.has(t));
  const cols = (
    await db.query(
      `SELECT table_name AS t, column_name AS c, udt_name AS type, character_maximum_length AS len FROM information_schema.columns
        WHERE table_schema = 'public' AND is_generated <> 'ALWAYS' AND identity_generation IS NULL ORDER BY ordinal_position`,
    )
  ).rows as Col[];
  const fks = (
    await db.query(
      `SELECT c.conrelid::regclass::text AS t, a.attname AS c, c.confrelid::regclass::text AS pt, b.attname AS pc FROM pg_constraint c
         JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
         JOIN pg_attribute b ON b.attrelid = c.confrelid AND b.attnum = c.confkey[1]
        WHERE c.contype = 'f' AND cardinality(c.conkey) = 1`,
    )
  ).rows as { t: string; c: string; pt: string; pc: string }[];
  const checks = (
    await db.query(
      `SELECT conrelid::regclass::text AS t, conname AS n, pg_get_constraintdef(oid) AS def,
              (SELECT array_agg(a.attname::text) FROM pg_attribute a WHERE a.attrelid = conrelid AND a.attnum = ANY(conkey)) AS cols
         FROM pg_constraint WHERE contype = 'c'`,
    )
  ).rows as { t: string; n: string; def: string; cols: string[] }[];
  const errors: Record<string, string> = {};

  const value = async (x: Col): Promise<unknown> => {
    const fixed = FIXED[`${x.t}.${x.c}`];
    if (typeof fixed === 'string' && fixed.startsWith('sql:')) return Object.values((await db.query(fixed.slice(4))).rows[0] ?? { v: null })[0];
    if (fixed !== undefined) return fixed;
    const fk = fks.find((f) => f.t === x.t && f.c === x.c);
    if (fk) return fk.pt === x.t ? null : ((await db.query(`SELECT "${fk.pc}" AS v FROM "${fk.pt}" ORDER BY 1 LIMIT 1`)).rows[0]?.v ?? null);
    for (const k of checks) {
      if (k.t !== x.t || k.cols?.length !== 1 || k.cols[0] !== x.c) continue;
      const en = /ARRAY\[(.*?)\]/.exec(k.def)?.[1]?.match(/'([^']*)'/g);
      if (en) return x.type.startsWith('_') ? [en[0]!.slice(1, -1)] : en.at(-1)!.slice(1, -1);
      if (k.def.includes('{64}')) return randomBytes(32).toString('hex');
      if (k.def.includes('{40}')) return randomBytes(20).toString('hex');
      if (k.def.includes('https')) return 'https://beispiel.example/seite';
    }
    if (x.type.startsWith('_')) return x.type === '_text' ? [UMLAUTS, 'zwei'] : [];
    switch (x.type) {
      case 'uuid':
        return randomUUID();
      case 'bool':
        return true;
      case 'bytea':
        return randomBytes(32);
      case 'int2':
      case 'int4':
        return 7;
      case 'int8':
        return '9007199254740993'; // jenseits von Number.MAX_SAFE_INTEGER
      case 'numeric':
        return '12.34';
      case 'float4':
      case 'float8':
        return 0.1;
      case 'date':
        return '2026-12-22';
      case 'time':
        return '08:30';
      case 'timestamptz':
      case 'timestamp':
        return '2026-12-22 08:30:15.123456+00';
      case 'inet':
        return '192.0.2.7';
      case 'json':
      case 'jsonb':
        return JSON.stringify({ text: UMLAUTS });
      default:
        return x.len ? 'CHF'.slice(0, x.len) : UMLAUTS;
    }
  };

  let open = all;
  for (let pass = 0; pass < 8 && open.length; pass++) {
    const next: string[] = [];
    for (const t of open) {
      if ((await db.query(`SELECT 1 FROM "${t}" LIMIT 1`)).rowCount) continue;
      const row = new Map<string, unknown>();
      for (const x of cols) if (x.t === t) row.set(x.c, await value(x));
      // verletzte Regel: Spalten der Reihe nach auf den Vorgabewert setzen, dann Ersatzwerte versuchen
      const alts: unknown[] = ['beispiel.example', 'muster', '1.2.3', 'CH', '1', 1, null];
      const tried = new Map<string, number>();
      let done = false;
      for (let i = 0; i < 80 && !done; i++) {
        const use = [...row].filter(([, v]) => v !== undefined);
        const names = use.map(([c]) => `"${c}"`).join(', ');
        const marks = use.map((_, n) => `$${n + 1}`).join(', ');
        try {
          await db.query(`INSERT INTO "${t}" (${names}) VALUES (${marks})`, use.map(([, v]) => v));
          done = true;
        } catch (e) {
          const err = e as { message: string; constraint?: string };
          errors[t] = err.message;
          const k = checks.find((c) => c.t === t && c.n === err.constraint);
          if (!k) break;
          const n = tried.get(k.n) ?? 0;
          tried.set(k.n, n + 1);
          const step = Math.floor(n / k.cols.length);
          if (step > alts.length) break;
          row.set(k.cols[n % k.cols.length]!, step === 0 ? undefined : alts[step - 1]);
        }
      }
      if (!done) next.push(t);
    }
    open = next;
  }
  return Object.fromEntries(open.map((t) => [t, errors[t] ?? 'unbekannt']));
}
