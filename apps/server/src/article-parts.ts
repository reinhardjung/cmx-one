/**
 * Stücklisten (Regel 147): lädt die Teile und wendet die gemeinsamen Rechenregeln aus `@cmx/contracts` an.
 */
import { ApiError, hasParts, partIssues, positionParts, variantsWithParts, type Article, type FieldError, type Id, type Receipt } from '@cmx/contracts';
import { randomUUID } from 'node:crypto';
import type { Tx } from './db/pool';
import { loadRecords } from './engine/repo';
import type { Actor, EntityDef } from './engine/types';
import { isRecord, UUID_RE } from './engine/values';

type Def = EntityDef<never, never>;
type ArticleById = (id: Id) => Article | undefined;

const uuids = (values: unknown[]): string[] => [...new Set(values.filter((x): x is string => typeof x === 'string' && UUID_RE.test(x)).map((x) => x.toLowerCase()))];

async function articlesById(tx: Tx, def: Def, ids: unknown[], actor: Actor): Promise<ArticleById> {
  const by = new Map((await loadRecords<Article>(tx, def as never, uuids(ids), actor)).map((a) => [a.id, a]));
  return (id) => by.get(String(id).toLowerCase());
}

/** Artikel (nicht im Papierkorb), in deren Stückliste dieser Artikel steht */
const usedIn = async (tx: Tx, id: Id): Promise<{ id: Id; title: string; currency: string }[]> =>
  (await tx.query('SELECT DISTINCT a.id::text, a.title, a.currency FROM article_part p JOIN article a ON a.id = p.article_id WHERE p.part_article_id = $1 AND a.deleted_at IS NULL ORDER BY a.title', [id])).rows;

/** Preise der Varianten aus den Teilen, bevor der Artikel geprüft und gespeichert wird. Fehlt die Liste (ältere Clients und Sicherungen), bleibt sie. */
export async function applyPartPrices(tx: Tx, def: Def, a: Partial<Article>, existing: Article | null, actor: Actor): Promise<void> {
  if (a.parts == null && existing) Object.assign(a, { parts: existing.parts, partsPrice: existing.partsPrice });
  if (!Array.isArray(a.parts) || !a.parts.length || !Array.isArray(a.variants)) return;
  if (![...a.parts, ...a.variants].every(isRecord)) return; // die Typprüfung meldet es
  a.variants = variantsWithParts(a as Article, await articlesById(tx, def, a.parts.map((p) => p.articleId), actor));
}

export async function articlePartIssues(tx: Tx, def: Def, a: Pick<Article, 'currency' | 'parts'>, id: Id, actor: Actor): Promise<FieldError[]> {
  // zwei Artikel, die sich gleichzeitig gegenseitig aufnehmen, dürfen nicht beide durchkommen
  if (a.parts?.length) await tx.query(`SELECT pg_advisory_xact_lock(hashtext('cmx.article_part'))`);
  const byId = await articlesById(tx, def, (a.parts ?? []).map((p) => p.articleId), actor);
  const parents = await usedIn(tx, id);
  const errs = partIssues(a, id, (x) => { const art = byId(x); return art?.deletedAt ? undefined : art; }, parents.map((x) => x.title));
  const other = parents.find((x) => x.currency !== a.currency);
  if (other) errs.push({ field: 'currency', message: `Dieser Artikel ist Teil der Stückliste von «${other.title}» in ${other.currency}.` });
  return errs;
}

/** Ein Teil hat neue Preise: die Artikel, die es enthalten, nachführen. Belege tragen eine Kopie und bleiben, wie sie sind. */
export async function refreshPartOwners(tx: Tx, def: Def, id: Id, actor: Actor): Promise<void> {
  const ids = (await tx.query('SELECT DISTINCT article_id::text AS id FROM article_part WHERE part_article_id = $1', [id])).rows.map((x) => x.id as string);
  if (!ids.length) return;
  const owners = await loadRecords<Article>(tx, def as never, ids, actor);
  const byId = await articlesById(tx, def, owners.flatMap((a) => (a.parts ?? []).map((p) => p.articleId)), actor);
  for (const a of owners)
    for (const v of variantsWithParts(a, byId))
      await tx.query('UPDATE article_variant SET purchase_price = $2, effort = $3, sales_price = $4, cost_price = $5 WHERE id = $1', [v.id, v.purchasePrice, v.effort, v.salesPrice, v.costPrice]);
}

/** Papierkorb: Ein Teil bleibt, solange eine Stückliste es braucht; beim Wiederherstellen müssen die Teile noch da sein. */
export async function checkPartsOnTouch(tx: Tx, def: Def, a: Article, action: 'delete' | 'restore' | 'archive', actor: Actor): Promise<void> {
  if (action === 'delete') {
    const [owner] = await usedIn(tx, a.id);
    if (owner) throw new ApiError('conflict', `«${a.title}» ist Teil der Stückliste von «${owner.title}». Bitte zuerst dort entfernen.`);
  }
  if (action === 'restore' && hasParts(a)) {
    const [issue] = await articlePartIssues(tx, def, a, a.id, actor);
    if (issue) throw new ApiError('conflict', `Stückliste: ${issue.message}`);
  }
}

/**
 * Neue Positionen ohne Angabe zu den Teilen (Verträge, Shop, Leistungen, KI-Zugang) erhalten die Stückliste des Artikels.
 * Bestehende Positionen behalten ihre Kopie; Duplikate und Importe bringen sie mit.
 */
export async function fillPositionParts(tx: Tx, def: Def, r: Partial<Receipt>, existing: Receipt | null, actor: Actor, takeover: boolean): Promise<void> {
  if (r.area === 'purchase' || !Array.isArray(r.positions)) return;
  const open = r.positions.filter((p) => isRecord(p) && p.kind === 'article' && p.articleId && p.parts == null);
  if (!open.length) return;
  const byId = await articlesById(tx, def, takeover ? [] : open.map((p) => p.articleId), actor);
  const partOf = await articlesById(tx, def, open.flatMap((p) => (byId(p.articleId!)?.parts ?? []).map((x) => x.articleId)), actor);
  for (const p of open) {
    const old = existing?.positions.find((x) => x.id === p.id && x.articleId === p.articleId);
    const { parts, showParts, partsCalculated } = old ?? positionParts(byId(p.articleId!), partOf, randomUUID) ?? {};
    Object.assign(p, { parts, showParts: p.showParts ?? showParts, partsCalculated: p.partsCalculated ?? partsCalculated });
  }
}
