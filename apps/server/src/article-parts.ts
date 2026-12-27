/**
 * Artikel mit Varianten und Stücklisten (Regel 147): lädt andere Artikel, das Nummernverzeichnis und die Fundstellen und
 * wendet die gemeinsamen Regeln aus `@cmx/contracts` an. Artikel werden nacheinander gespeichert (`serialize` in der Definition).
 */
import {
  ApiError, articleNumberRows, articleStructureIssues, articleVariantTitle, assignArticleNumbers, completeArticle, completePositions, FIRST_ARTICLE_NUMBER, hasParts, numberKey, partArticleIds, partInUseError, partIssues, positionIncomplete,
  refreshedOwners, VARIANT_IN_USE_HINT, variantInUseError, type Article, type ArticleInput, type ArticleNumberRow, type FieldError, type Id, type Receipt,
} from '@cmx/contracts';
import { randomUUID } from 'node:crypto';
import type { Queryable, Tx } from './db/pool';
import { loadRecords } from './engine/repo';
import type { Actor, EntityDef, HookCtx } from './engine/types';
import { isRecord, UUID_RE } from './engine/values';

type Def = EntityDef<never, never>;
type ArticleById = (id: Id) => Article | undefined;

const uuids = (values: unknown[]): string[] => [...new Set(values.filter((x): x is string => typeof x === 'string' && UUID_RE.test(x)).map((x) => x.toLowerCase()))];

/** Artikel samt allen Artikeln in ihren Stücklisten, über alle Stufen */
async function articleTree(tx: Tx, def: Def, ids: unknown[], actor: Actor): Promise<ArticleById> {
  const by = new Map<string, Article>();
  const known = new Set<string>();
  for (let open = uuids(ids); open.length; ) {
    open.forEach((id) => known.add(id));
    const found = await loadRecords<Article>(tx, def as never, open, actor);
    for (const a of found) by.set(a.id, a);
    open = uuids(found.flatMap(partArticleIds)).filter((id) => !known.has(id));
  }
  return (id) => by.get(String(id).toLowerCase());
}
const live = (byId: ArticleById): ArticleById => (id) => {
  const a = byId(id);
  return a?.deletedAt ? undefined : a;
};

type Owner = { id: Id; title: string; currency: string; deleted: boolean };
/** Artikel, in deren Stückliste dieser Artikel (oder eine bestimmte Variante) steht */
const usedIn = async (tx: Tx, column: 'part_article_id' | 'part_variant_id', id: Id): Promise<Owner[]> =>
  (await tx.query(`SELECT DISTINCT a.id::text, a.title, a.currency, a.deleted_at IS NOT NULL AS deleted FROM article_part p JOIN article_variant v ON v.id = p.variant_id JOIN article a ON a.id = v.article_id WHERE p.${column} = $1 ORDER BY a.title`, [id])).rows;

/** Steht eine Variante des Artikels auf einem Beleg? */
const ON_RECEIPT = (id: string) => `(EXISTS (SELECT 1 FROM receipt_position p WHERE p.article_id = ${id}) OR EXISTS (SELECT 1 FROM receipt_position_part p WHERE p.article_id = ${id}))`;

export async function decorateNumberLock(q: Queryable, recs: Article[]): Promise<void> {
  if (!recs.length) return;
  const locked = new Set((await q.query(`SELECT a.id::text FROM unnest($1::uuid[]) a(id) WHERE ${ON_RECEIPT('a.id')}`, [recs.map((r) => r.id)])).rows.map((r) => r.id as string));
  for (const r of recs) r.numberLocked = locked.has(r.id);
}

const numberRows = async (tx: Tx, where: string, params: unknown[]): Promise<ArticleNumberRow[]> =>
  (await tx.query(`SELECT n.number_key AS key, n.article_id::text AS "articleId", n.owner_id::text AS "ownerId", a.title FROM article_number n LEFT JOIN article a ON a.id = n.article_id WHERE ${where}`, params)).rows;

async function assignNumbers(tx: Tx, a: ArticleInput, existing: Article | null, id: Id, takeover: boolean): Promise<FieldError[]> {
  const numbers = [a.number, ...a.variants.map((v) => v.number)];
  if (!numbers.every((n) => n == null || typeof n === 'string') || !a.variants.every((v) => typeof v.id === 'string')) return []; // die Typprüfung meldet es
  // erste freie Nummer; das Verzeichnis kann höchstens so viele belegen, wie es Zeilen hat
  const nextMain = numbers[0]?.trim() || existing?.number
    ? ''
    : ((await tx.query(`SELECT n::text FROM generate_series($1::int, $1::int + (SELECT count(*)::int FROM article_number)) n WHERE NOT EXISTS (SELECT 1 FROM article_number x WHERE x.number_key = n::text) ORDER BY n LIMIT 1`, [FIRST_ARTICLE_NUMBER])).rows[0].n as string);
  const mains = [...new Set([numbers[0], existing?.number, nextMain].flatMap((n) => (n?.trim() ? [`${numberKey(n)}-`] : [])))];
  const rows = await numberRows(tx, 'n.article_id = $1 OR n.number_key = ANY($2::text[]) OR EXISTS (SELECT 1 FROM unnest($3::text[]) m WHERE starts_with(n.number_key, m))', [id, numbers.flatMap((n) => (n?.trim() ? [numberKey(n)] : [])), mains]);
  const locked = !!existing && !!(await tx.query(`SELECT ${ON_RECEIPT('$1::uuid')} AS x`, [id])).rows[0].x;
  const r = assignArticleNumbers(a, existing, { id, rows, nextMain, locked, takeover });
  Object.assign(a, { number: r.number, variants: r.variants });
  return r.issues;
}

/** Nummern des Artikels ins Verzeichnis; einmal eingetragene bleiben */
export async function registerNumbers(tx: Tx, a: Article): Promise<void> {
  const rows = articleNumberRows(a);
  await tx.query('INSERT INTO article_number (number_key, article_id, owner_id) SELECT k, $1, o FROM unnest($2::text[], $3::uuid[]) x(k, o) ON CONFLICT DO NOTHING', [a.id, rows.map((r) => r.key), rows.map((r) => r.ownerId)]);
}

/** Zwischen Ergänzen und Prüfen derselben Speicherung */
const pending = new WeakMap<object, { byId: ArticleById; numbers: FieldError[] }>();

/** Ältere Formate, fehlende Angaben, Nummern und Preise aus den Stücklisten, bevor der Artikel geprüft wird */
export async function completeArticleInput(def: Def, a: Partial<ArticleInput>, existing: Article | null, ctx: HookCtx): Promise<void> {
  const lists: unknown[] = [(a as { parts?: unknown }).parts, ...(existing?.variants ?? []).map((v) => v.parts), ...(Array.isArray(a.variants) ? a.variants : []).map((v) => (isRecord(v) ? v.parts : null))];
  const byId = live(await articleTree(ctx.tx, def, lists.flatMap((l) => (Array.isArray(l) ? l : [])).map((p) => (isRecord(p) ? p.articleId : null)), ctx.actor));
  completeArticle(a, existing, byId, randomUUID);
  const ok = Array.isArray(a.variants) && a.variants.every(isRecord);
  for (const v of ok ? a.variants! : []) v.id ??= randomUUID();
  pending.set(ctx, { byId, numbers: ok ? await assignNumbers(ctx.tx, a as ArticleInput, existing, ctx.recordId, ctx.takeover) : [] });
}

export async function articleInputIssues(a: ArticleInput, existing: Article | null, ctx: HookCtx): Promise<FieldError[]> {
  const { byId, numbers } = pending.get(ctx)!;
  const errs = [...articleStructureIssues(a, existing, { id: ctx.recordId, byId, takeover: ctx.takeover }), ...numbers];
  const other = (await usedIn(ctx.tx, 'part_article_id', ctx.recordId)).find((x) => !x.deleted && x.currency !== a.currency);
  if (other) errs.push({ field: 'currency', message: `Dieser Artikel ist Teil der Stückliste von «${other.title}» in ${other.currency}.` });
  if (!errs.length && existing) for (const v of existing.variants) if (!a.variants.some((x) => x.id === v.id)) await checkVariantUnused(ctx.tx, existing, v.id);
  return errs;
}

/** Eine verwendete Variante bleibt; die Meldung nennt die Fundstelle */
async function checkVariantUnused(tx: Tx, a: Article, id: Id): Promise<void> {
  const v = { id, title: articleVariantTitle(a, a.variants.find((x) => x.id === id)) };
  const owners = await usedIn(tx, 'part_variant_id', id);
  const places = [
    ...(await tx.query(
      `SELECT DISTINCT coalesce(nullif(r.number, ''), nullif(r.subject, ''), 'ohne Nummer') AS n, r.deleted_at IS NOT NULL AS deleted FROM receipt_position p JOIN receipt r ON r.id = p.receipt_id
        WHERE p.variant_id = $1 OR EXISTS (SELECT 1 FROM receipt_position_part x WHERE x.receipt_position_id = p.id AND x.variant_id = $1) ORDER BY 1`, [id])).rows.map((r) => `Beleg ${r.n}${r.deleted ? ' im Papierkorb' : ''}`),
    ...(await tx.query('SELECT DISTINCT title FROM work_item WHERE variant_id = $1 ORDER BY 1', [id])).rows.map((r) => `erfasster Artikel «${r.title}»`),
    ...owners.filter((o) => o.deleted).map((o) => `Stückliste von «${o.title}» im Papierkorb`),
  ];
  if (places.length) throw variantInUseError(v, [...owners.filter((o) => !o.deleted).map((o) => `Stückliste von «${o.title}»`), ...places]);
  if (owners.length) throw partInUseError(v, owners, VARIANT_IN_USE_HINT);
}

/** Der Artikel hat neue Preise: alle Artikel darüber nachführen, über alle Stufen. Belege tragen eine Kopie und bleiben, wie sie sind. */
export async function refreshPartOwners(tx: Tx, def: Def, id: Id, actor: Actor): Promise<void> {
  const ids = (
    await tx.query(
      `WITH RECURSIVE up(id) AS (
         SELECT v.article_id FROM article_part p JOIN article_variant v ON v.id = p.variant_id WHERE p.part_article_id = $1
         UNION SELECT v.article_id FROM up JOIN article_part p ON p.part_article_id = up.id JOIN article_variant v ON v.id = p.variant_id)
       SELECT id::text FROM up`,
      [id],
    )
  ).rows.map((x) => x.id as string);
  if (!ids.length) return;
  const byId = await articleTree(tx, def, ids, actor);
  for (const o of refreshedOwners(ids.map((x) => byId(x)!), byId))
    for (const v of o.variants)
      await tx.query('UPDATE article_variant SET purchase_price = $2, effort = $3, sales_price = $4, cost_price = $5 WHERE id = $1', [v.id, v.purchasePrice, v.effort, v.salesPrice, v.costPrice]);
}

/** Papierkorb: Ein Teil bleibt, solange eine Stückliste es braucht; beim Wiederherstellen müssen die Komponenten noch da sein. */
export async function checkPartsOnTouch(tx: Tx, def: Def, a: Article, action: 'delete' | 'restore' | 'archive', actor: Actor): Promise<void> {
  if (action === 'delete') {
    const owners = (await usedIn(tx, 'part_article_id', a.id)).filter((o) => !o.deleted);
    if (owners.length) throw partInUseError(a, owners);
  }
  if (action === 'restore' && a.variants.some(hasParts)) {
    const [issue] = partIssues(a, a.id, live(await articleTree(tx, def, partArticleIds(a), actor)));
    if (issue) throw new ApiError('conflict', `Stückliste: ${issue.message}`);
  }
}

/** Positionen ohne Angabe zu Variante, Nummer oder Teilen (Verträge, Shop, Leistungen, KI-Zugang) aus dem Artikel ergänzen */
export async function completeReceiptPositions(tx: Tx, def: Def, r: Partial<Receipt>, existing: Receipt | null, actor: Actor, takeover: boolean): Promise<void> {
  if (!Array.isArray(r.positions) || !r.positions.every(isRecord)) return;
  const open = r.positions.filter((p) => positionIncomplete(p, existing));
  if (open.length) completePositions(r as Receipt, existing, await articleTree(tx, def, open.map((p) => p.articleId), actor), randomUUID, takeover);
}
