/**
 * Beispieldaten von Listmonk (Regel 143): `listmonk --install` legt immer zwei Abonnenten (John Doe, Anon Doe), zwei
 * Listen, eine Kampagne und Beispielvorlagen an, abschalten lässt sich das nicht. CMX entfernt sie, solange sie
 * unverändert sind; Bearbeitetes und Benutztes bleibt. Die zwei Standardvorlagen („Default …“) braucht Listmonk selbst.
 */
import { isDeepStrictEqual } from 'node:util';
import type { Db } from '../db/pool';
import { contacts } from '../entities';
import { removeRecord } from '../engine/repo';
import type { Actor } from '../engine/types';
import type { ListmonkClient, ListmonkSubscriber } from './listmonk';

const LISTS = [
  { name: 'Default list', type: 'private', optin: 'single' },
  { name: 'Opt-in list', type: 'public', optin: 'double' },
];
const SUBSCRIBERS = [
  { email: 'john@example.com', name: 'John Doe', list: 'Default list', attribs: { type: 'known', good: true, city: 'Bengaluru' } },
  { email: 'anon@example.com', name: 'Anon Doe', list: 'Opt-in list', attribs: { type: 'unknown', good: true, city: 'Bengaluru' } },
];
const TEMPLATES = [
  { name: 'Sample transactional template', type: 'tx' },
  { name: 'Sample visual template', type: 'campaign_visual' },
];
/** Protokolltext beim Anlegen eines Kontakts durch den Abgleich; daran ist er hier wieder erkennbar */
export const CREATED_BY_SYNC = 'Kontakt aus Newsletter-Anmeldung angelegt';

type Row = Record<string, unknown>;
const untouched = (r: Row) => typeof r.created_at === 'string' && r.created_at === r.updated_at;
const tags = (r: Row, tag: string) => isDeepStrictEqual(r.tags, [tag]);
const listIds = (r: Row) => (Array.isArray(r.lists) ? (r.lists as Row[]).map((l) => l.id) : []);

/** unveränderter Beispiel-Abonnent? (die Verknüpfung mit CMX zählt nicht als Änderung) */
export function isSampleSubscriber(s: ListmonkSubscriber): boolean {
  const x = SUBSCRIBERS.find((y) => y.email === s.email.toLowerCase());
  if (!x || s.name !== x.name || s.status !== 'enabled') return false;
  const { cmx_contact_id: _link, ...attribs } = s.attribs;
  return isDeepStrictEqual(attribs, x.attribs) && s.lists.every((l) => l.name === x.list && l.status === 'unconfirmed');
}

const isSampleList = (l: Row) => LISTS.some((x) => x.name === l.name && x.type === l.type && x.optin === l.optin) && tags(l, 'test') && !l.description && untouched(l);
const isSampleCampaign = (c: Row) =>
  c.name === 'Test campaign' && c.subject === 'Welcome to listmonk' && c.from_email === 'No Reply <noreply@yoursite.com>' && c.status === 'draft' && !c.sent && !c.started_at && !c.send_at && tags(c, 'test-campaign') && untouched(c);
const isSampleTemplate = (t: Row) => TEMPLATES.some((x) => x.name === t.name && x.type === t.type) && !t.is_default && untouched(t);

/** Hat jemand mit dem Kontakt gearbeitet? Nur der vom Abgleich angelegte, nie gespeicherte und nirgends verwendete zählt als unbenutzt. */
async function unusedSyncContact(db: Db, id: string): Promise<boolean> {
  const own = await db.query(
    `SELECT 1 FROM contact c WHERE c.id = $1::uuid AND c.version = 1 AND NOT c.archived
        AND EXISTS (SELECT 1 FROM audit_log a WHERE a.entity = 'contact' AND a.entity_id = $1::uuid::text AND a.action = 'create' AND a.summary = $2)
        AND NOT EXISTS (SELECT 1 FROM file_link f WHERE f.entity_type = 'contact' AND f.entity_id = $1::uuid)`,
    [id, CREATED_BY_SYNC],
  );
  if (!own.rowCount) return false;
  const refs = (
    await db.query(
      `SELECT k.conrelid::regclass::text AS tbl, quote_ident(a.attname) AS col FROM pg_constraint k
         JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = k.conkey[1]
        WHERE k.contype = 'f' AND k.confrelid = 'contact'::regclass AND k.conrelid <> 'contact_person'::regclass`,
    )
  ).rows as { tbl: string; col: string }[];
  for (const r of refs) if ((await db.query(`SELECT 1 FROM ${r.tbl} WHERE ${r.col} = $1 LIMIT 1`, [id])).rowCount) return false;
  return true;
}

/** Entfernt unveränderte Beispieldaten aus Listmonk samt den daraus entstandenen Kontakten (Papierkorb). Liefert, was entfernt wurde. */
export async function removeListmonkSamples(db: Db, lm: ListmonkClient, actor: Actor): Promise<string[]> {
  const gone: string[] = [];
  const campaigns = await lm.rawCampaigns();
  const kept: Row[] = [];
  for (const c of campaigns) {
    if (!isSampleCampaign(c)) {
      kept.push(c);
      continue;
    }
    await lm.remove('campaigns', c.id as number);
    gone.push(`Kampagne „${c.name}“`);
  }

  const used = new Set<unknown>(kept.flatMap(listIds));
  for (const s of await lm.all()) {
    let sample = isSampleSubscriber(s);
    if (sample && s.contactId && (await db.query('SELECT 1 FROM contact WHERE id = $1 AND deleted_at IS NULL', [s.contactId])).rowCount) {
      sample = await unusedSyncContact(db, s.contactId);
      if (sample) await removeRecord(db, contacts as never, s.contactId, actor, 1);
    }
    if (!sample) {
      for (const l of s.lists) used.add(l.id);
      continue;
    }
    await lm.remove('subscribers', s.id);
    gone.push(`Abonnent ${s.name}`);
  }

  for (const l of await lm.rawLists()) {
    // über die Suche nachgezählt: `all()` ist begrenzt, die Zahl an der Liste kann veraltet sein
    if (!isSampleList(l) || used.has(l.id) || (await lm.listSize(l.id as number))) continue;
    await lm.remove('lists', l.id as number);
    gone.push(`Liste „${l.name}“`);
  }

  const templates = new Set(kept.map((c) => c.template_id));
  for (const t of await lm.rawTemplates()) {
    if (!isSampleTemplate(t) || templates.has(t.id)) continue;
    await lm.remove('templates', t.id as number);
    gone.push(`Vorlage „${t.name}“`);
  }
  return gone;
}
