/**
 * System → Daten: ältere Datensicherungen an das heutige Datenmodell anpassen, bevor die Tabellen eingespielt werden.
 *
 * Verträge mit mehreren Artikeln (22.12.2026, Migration 0128): Vorher standen Artikel, Menge, Preis und MWST direkt am
 * Vertrag. Fehlt in der ZIP-Datei die Tabelle der Positionen, entsteht je Vertrag eine – gleich wie in der Migration.
 * Beim Ergänzen behält ein schon vorhandener Vertrag seine Artikel: Seither entfernte dürfen nicht wieder auftauchen,
 * sie würden sonst verrechnet.
 */
import { nextArticleNumber, numberKey, type ZipEntry } from '@cmx/contracts';
import { randomUUID } from 'node:crypto';
import type { Queryable } from './db/pool';

type Row = Record<string, unknown>;
const AGREEMENTS = 'data/agreement.json';
const POSITIONS = 'data/agreement_position.json';
const ADDRESSES = 'data/address.json';
const DEVICES = 'data/display_device.json';

/** Hell oder Dunkel je Display (25.12.2026, Migration 0155): Vorher stand es an der Vorlage, es gilt das der ersten */
function deviceDesigns(entries: ZipEntry[], read: (name: string) => Row[] | null): ZipEntry[] {
  const devices = read(DEVICES);
  if (!devices?.some((d) => d.design === undefined)) return entries;
  const designs = new Map((read('data/display_template.json') ?? []).map((t) => [t.id, t.design]));
  const steps = (read('data/display_device_template.json') ?? []).sort((a, b) => Number(a.position) - Number(b.position));
  const next = devices.map((d) => ({ ...d, design: d.design ?? designs.get(steps.find((s) => s.device_id === d.id)?.template_id) ?? 'dark' }));
  return entries.map((e) => (e.name === DEVICES ? { ...e, data: new TextEncoder().encode(JSON.stringify(next)) } : e));
}

/** Art der Adresse statt Häkchen „Standard“ und „Rechnungsadresse“ (27.12.2026, Migration 0161): dieselbe Übernahme wie dort */
async function addressKinds(q: Queryable, entries: ZipEntry[], read: (name: string) => Row[] | null): Promise<ZipEntry[]> {
  const rows = read(ADDRESSES);
  if (!rows?.some((a) => a.is_billing !== undefined)) return entries;
  const res = await q.query(
    'SELECT id::text, position, kind, label, is_delivery FROM address_kinds_from_flags($1::uuid[], $2::uuid[], $3::int[], $4::text[], $5::text[], $6::boolean[], $7::boolean[])',
    ['id', 'contact_id', 'position', 'kind', 'label', 'is_default', 'is_billing'].map((c) => rows.map((a) => a[c] ?? null)),
  );
  const changed = new Map(res.rows.map((r) => [r.id as string, r as Row]));
  const next = rows.map((a) => ({ ...a, is_delivery: false, ...changed.get(String(a.id)) }));
  return entries.map((e) => (e.name === ADDRESSES ? { ...e, data: new TextEncoder().encode(JSON.stringify(next)) } : e));
}

const byPosition = (a: Row, b: Row) => Number(a.position) - Number(b.position) || String(a.id).localeCompare(String(b.id));
const txt = (x: unknown) => String(x ?? '').trim();

/**
 * Stückliste an der Variante und feste Artikelnummern (27.12.2026, Migration 0168): dieselbe Übernahme wie dort.
 * Beim Ergänzen erhalten schon vorhandene Artikel nichts Neues.
 */
async function articleVariants(q: Queryable, entries: ZipEntry[], read: (name: string) => Row[] | null, mode: 'replace' | 'merge'): Promise<ZipEntry[]> {
  const articles = read('data/article.json');
  if (!articles?.length || articles.every((a) => a.structure !== undefined)) return entries;
  const variants = read('data/article_variant.json') ?? [];
  const positions = read('data/receipt_position.json');
  const known = new Map<string, string | null>();
  const taken = new Set<string>();
  if (mode === 'merge') {
    for (const r of (await q.query('SELECT a.id::text, v.id::text AS variant FROM article a LEFT JOIN article_variant v ON v.article_id = a.id AND v.is_default')).rows) known.set(r.id, r.variant);
    for (const r of (await q.query('SELECT number_key FROM article_number')).rows) taken.add(r.number_key);
  }
  const of = new Map<unknown, Row[]>();
  for (const v of [...variants].sort(byPosition)) of.set(v.article_id, [...(of.get(v.article_id) ?? []), v]);
  const main = (vs: Row[]) => vs.find((v) => v.is_default) ?? vs[0];

  // 1. Belege: gedruckte Nummer
  const byId = new Map(articles.map((a) => [a.id, a]));
  for (const p of positions ?? []) {
    if (p.kind !== 'article' || !p.article_id || p.article_number !== undefined) continue;
    const vs = of.get(p.article_id) ?? [];
    p.article_number = (vs.find((v) => v.id === p.variant_id) ?? main(vs))?.number || byId.get(p.article_id)?.number || '';
  }
  // 2. mindestens eine Variante, genau eine Standardvariante
  for (const a of articles) {
    if (!of.has(a.id) && !known.has(String(a.id))) {
      const v = { id: randomUUID(), article_id: a.id, position: 0, is_default: true, number: a.number, status: a.active ? 'available' : 'discontinued', name: '', size: '', color: '', receipt_description: '', online_shop: false };
      variants.push(v);
      of.set(a.id, [v]);
    }
    const vs = of.get(a.id);
    if (vs && !vs.some((v) => v.is_default)) vs[0]!.is_default = true;
  }
  // 3. Stückliste vom Artikel zu jeder Variante
  const parts = read('data/article_part.json') ?? [];
  const nextParts = parts.flatMap(({ article_id, ...p }) => {
    const part = of.get(p.part_article_id) ?? [];
    const ref = part.some((v) => v.id === p.part_variant_id) ? p.part_variant_id : (main(part)?.id ?? known.get(String(p.part_article_id)));
    return (of.get(article_id) ?? []).map((v) => ({ ...p, id: v.is_default ? p.id : randomUUID(), variant_id: v.id, part_variant_id: ref }));
  });
  const withParts = new Set(parts.map((p) => p.article_id));
  for (const a of articles) {
    const vs = of.get(a.id) ?? [];
    a.structure = withParts.has(a.id) && vs.length === 1 ? 'parts' : 'variants';
    for (const v of vs) v.parts_price = a.parts_price ?? 'calculated';
    delete a.parts_price;
  }
  // 4. Nummern: vorhandene bleiben, fehlende ergänzen
  const register = new Map<string, Row>();
  const keep = (number: unknown, article: unknown, owner: unknown) => {
    const key = numberKey(txt(number));
    if (!key) return;
    taken.add(key);
    register.set(`${key}|${String(owner)}`, { number_key: key, article_id: article, owner_id: owner });
  };
  for (const a of articles) {
    keep(a.number, a.id, a.id);
    for (const v of of.get(a.id) ?? []) keep(v.number, a.id, v.id);
  }
  for (const a of [...articles].sort((x, y) => String(x.created_at).localeCompare(String(y.created_at)) || String(x.id).localeCompare(String(y.id)))) {
    const vs = of.get(a.id) ?? [];
    if (known.has(String(a.id))) continue;
    if (vs.length === 1 && txt(vs[0]!.number)) a.number = vs[0]!.number;
    if (!txt(a.number)) a.number = nextArticleNumber((k) => taken.has(k));
    keep(a.number, a.id, a.id);
    const prefix = `${numberKey(txt(a.number))}-`;
    if (vs.every((v) => txt(v.number))) continue;
    let n = Math.max(0, ...[...register.values()].filter((r) => r.article_id === a.id && String(r.number_key).startsWith(prefix)).map((r) => (/^\d{2,9}$/.test(String(r.number_key).slice(prefix.length)) ? Number(String(r.number_key).slice(prefix.length)) : 0)));
    for (const v of vs) {
      if (txt(v.number)) continue;
      if (vs.length === 1) v.number = txt(a.number);
      else
        do v.number = `${txt(a.number)}-${String(++n).padStart(2, '0')}`;
        while (taken.has(numberKey(String(v.number))));
      keep(v.number, a.id, v.id);
    }
  }
  const changed: Record<string, Row[]> = { article: articles, article_variant: variants, article_part: nextParts, article_number: [...register.values()], ...(positions ? { receipt_position: positions } : {}) };
  return [...entries.filter((e) => !Object.keys(changed).some((t) => e.name === `data/${t}.json`)), ...Object.entries(changed).map(([t, rows]) => ({ name: `data/${t}.json`, data: new TextEncoder().encode(JSON.stringify(rows)) }))];
}

/**
 * WebScan als Datensatz (29.12.2026, Migration 0186): dieselbe Übernahme wie dort. Jeder Lauf und jedes noch offene
 * Einverständnis wird ein Eintrag; Scanner bleibt der zuletzt benutzte Server mit geprüftem Zugang.
 */
async function webScans(q: Queryable, entries: ZipEntry[], read: (name: string) => Row[] | null, mode: 'replace' | 'merge'): Promise<ZipEntry[]> {
  const consents = read('data/scan_consent.json');
  let scans = read('data/web_scan.json');
  if (!scans || (scans.every((w) => w.version !== undefined) && (consents ?? []).every((k) => k.web_scan_id !== undefined))) return entries;
  const list = (v: unknown) => (Array.isArray(v) ? v.join(', ') : txt(v));
  const time = (v: unknown) => new Date(String(v)).getTime();
  scans = scans
    .map((w) => ({ ...w, state: w.state === 'succeeded' ? 'done' : w.state, targets: list(w.targets), domains: list(w.domains), created_at: w.started_at, updated_at: w.finished_at ?? w.started_at, created_by: w.actor_id, updated_by: w.actor_id, responsible_user_id: w.actor_id }) as Row)
    .sort((a, b) => time(a.started_at) - time(b.started_at));
  const contacts = new Set((read('data/contact.json') ?? []).filter((c) => !c.deleted_at).map((c) => c.id));
  // Beim Ergänzen erhält ein schon vorhandenes Einverständnis keinen zweiten Eintrag
  const known = new Set(mode === 'merge' ? (await q.query('SELECT id::text FROM scan_consent')).rows.map((r) => r.id as string) : []);
  const addresses: Row[] = [];
  for (const k of consents ?? []) {
    if (k.kind !== 'web') continue;
    const first = scans.find((w) => w.consent_id === k.id);
    k.web_scan_id = first?.id ?? null;
    const valid = k.signed_at ? k.scope === 'always' || time(k.signed_at) > Date.now() - 30 * 86_400_000 : time(k.token_expires_at) > Date.now();
    if (first || k.revoked_at || !valid || !contacts.has(k.contact_id) || known.has(String(k.id))) continue;
    const id = randomUUID();
    const ips = (k.ips ?? []) as string[];
    k.web_scan_id = id;
    scans.push({ id, contact_id: k.contact_id, target_server_id: k.target_server_id ?? null, name: '', scanner: '', state: 'new', step: '', ports: 0, findings: 0, urgent: 0, blocked: false, targets: list(k.targets), domains: list(k.domains), ips, checked_at: k.created_at, responsible_user_id: k.created_by, created_at: k.created_at, updated_at: k.created_at, created_by: k.created_by, updated_by: k.created_by });
    ips.forEach((ip, i) => addresses.push({ scan_id: id, position: i + 1, ip, hostname: '', owner: '', country: '' }));
  }
  const servers = read('data/server.json');
  const taken = mode === 'merge' && !!(await q.query('SELECT 1 FROM server WHERE is_scanner')).rowCount;
  const last = [...scans].reverse().map((w) => servers?.find((s) => s.id === w.server_id && !s.deleted_at && !s.archived && !s.external && s.access_verified_at)).find(Boolean);
  for (const s of servers ?? []) s.is_scanner = !taken && s === last;
  for (const w of scans) Object.assign(w, { ips: w.ips ?? [], version: 1, archived: false });
  const changed: Record<string, Row[]> = { web_scan: scans, web_scan_address: addresses, ...(consents ? { scan_consent: consents } : {}), ...(servers ? { server: servers } : {}) };
  return [...entries.filter((e) => !Object.keys(changed).some((t) => e.name === `data/${t}.json`)), ...Object.entries(changed).map(([t, rows]) => ({ name: `data/${t}.json`, data: new TextEncoder().encode(JSON.stringify(rows)) }))];
}

export async function upgradeEntries(q: Queryable, entries: ZipEntry[], mode: 'replace' | 'merge'): Promise<ZipEntry[]> {
  const read = (name: string): Row[] | null => {
    const e = entries.find((x) => x.name === name);
    return e ? (JSON.parse(new TextDecoder().decode(e.data)) as Row[]) : null;
  };
  entries = await webScans(q, entries, read, mode);
  entries = await articleVariants(q, await addressKinds(q, deviceDesigns(entries, read), read), read, mode);
  let positions =
    read(POSITIONS) ??
    (read(AGREEMENTS) ?? [])
      .filter((a) => a.monthly_price !== undefined)
      .map((a) => ({ id: a.id, agreement_id: a.id, position: 0, title: a.title, article_id: a.article_id, quantity: a.quantity, monthly_price: a.monthly_price, vat_percent: a.vat_percent }));
  if (!positions.length) return entries;
  if (mode === 'merge') {
    const known = new Set((await q.query('SELECT id::text FROM agreement')).rows.map((r) => r.id as string));
    positions = positions.filter((p) => !known.has(String(p.agreement_id)));
  }
  return [...entries.filter((e) => e.name !== POSITIONS), { name: POSITIONS, data: new TextEncoder().encode(JSON.stringify(positions)) }];
}
