import { ApiError, isApiError, type FieldError, type Id } from './common';
import type { Article, ArticlePart, ArticleVariant, PartGroup, ReceiptPart, ReceiptPosition } from './domain';
import { defaultVariant, variantPrices, withVariantCost } from './pricing';
import { round2, swissNumber } from './rules';

/**
 * Stücklisten (Regel 147, 27.12.2026): Ein Artikel besteht aus anderen Artikeln. Rechenregeln für Oberfläche, Server und
 * Mock. Nur eine Ebene: Ein Artikel mit Stückliste ist selbst nie Teil einer anderen.
 */
export type PartArticle = Pick<Article, 'id' | 'title' | 'number' | 'kind' | 'billing' | 'currency' | 'variants' | 'parts'>;
type ArticleById = (id: Id) => PartArticle | undefined;

const round3 = (n: number) => Math.round((n + Number.EPSILON) * 1000) / 1000;

export const hasParts = (a: { parts?: unknown[] } | null | undefined): boolean => !!a?.parts?.length;

const partVariant = (p: Pick<ArticlePart, 'variantId'>, a: PartArticle): ArticleVariant | undefined => a.variants.find((v) => v.id === p.variantId) ?? defaultVariant(a);

const groupOf = (a: PartArticle): PartGroup => (a.kind === 'product' ? 'material' : a.billing === 'effort' ? 'work' : 'service');

/** Teile mit den heutigen Namen und Preisen; Teile, deren Artikel `byId` nicht kennt, fehlen. */
export function resolveParts(parts: ArticlePart[], byId: ArticleById, newId?: () => Id): ReceiptPart[] {
  return parts.flatMap((p) => {
    const a = p.articleId ? byId(p.articleId) : undefined;
    if (!a) return [];
    const v = partVariant(p, a);
    return [
      {
        id: newId ? newId() : p.id,
        articleId: a.id,
        variantId: v?.id ?? null,
        title: [a.title, v?.name].filter(Boolean).join(' · '),
        number: v?.number || a.number,
        quantity: p.quantity,
        baseQuantity: p.quantity,
        unitId: v?.unitId ?? null,
        group: groupOf(a),
        cost: v ? variantPrices(v).cost : null,
        salesPrice: v?.salesPrice ?? null,
      },
    ];
  });
}

/** Betrag eines Teils für ein Stück; ohne hinterlegten Preis null */
export const partAmount = (p: ReceiptPart, price: 'cost' | 'salesPrice'): number | null => (p[price] == null ? null : round2((p.quantity ?? 0) * p[price]));

/** Summen für ein Stück. Fehlt bei einem gebrauchten Teil der Verkaufspreis, gibt es auch keine Summe; fehlende Kosten zählen 0. */
export function partsSum(parts: ReceiptPart[]): { cost: number; salesPrice: number | null } {
  const used = parts.filter((p) => p.quantity);
  return {
    cost: round2(used.reduce((s, p) => s + (partAmount(p, 'cost') ?? 0), 0)),
    salesPrice: used.some((p) => p.salesPrice == null) ? null : round2(used.reduce((s, p) => s + partAmount(p, 'salesPrice')!, 0)),
  };
}

/** Marge in % vom Verkaufspreis */
export const marginPercent = (cost: number, price: number | null): number | null => (price ? Math.round(((price - cost) / price) * 1000) / 10 : null);

/**
 * Preise der Varianten aus der Stückliste: EK = Einkaufspreise der Produkte, Aufwand = deren Aufwand und die Selbstkosten
 * der Dienstleistungen, VK = Summe der Teile (nur bei «Aus den Teilen gerechnet»).
 */
export function variantsWithParts(a: Pick<Article, 'variants' | 'parts' | 'partsPrice'>, byId: ArticleById): ArticleVariant[] {
  if (!a.parts?.length) return a.variants;
  let purchase: number | null = null;
  let effort: number | null = null;
  for (const p of a.parts) {
    const art = p.articleId ? byId(p.articleId) : undefined;
    const v = art && partVariant(p, art);
    if (!v) continue;
    const add = (sum: number | null, price: number | null) => (price == null ? sum : round2((sum ?? 0) + round2((p.quantity ?? 0) * price)));
    const { cost } = variantPrices(v);
    if (art.kind === 'product') {
      purchase = add(purchase, v.purchasePrice ?? (v.effort == null ? cost : null));
      effort = add(effort, v.effort);
    } else effort = add(effort, cost);
  }
  const price = a.partsPrice === 'fixed' ? {} : { salesPrice: partsSum(resolveParts(a.parts, byId)).salesPrice };
  return a.variants.map((v) => withVariantCost({ ...v, purchasePrice: purchase, effort, ...price }));
}

/** Prüft die Stückliste eines Artikels; `usedIn` = Titel der Artikel, in denen er selbst Teil ist. */
export function partIssues(a: Pick<Article, 'currency' | 'parts'>, id: Id | null, byId: ArticleById, usedIn: string[]): FieldError[] {
  const parts = a.parts ?? [];
  const errs = parts.flatMap((p, i): FieldError[] => {
    const field = `parts.${i}.variantId`;
    const art = p.articleId ? byId(p.articleId) : undefined;
    const out: FieldError[] = [];
    if (!p.articleId) out.push({ field, message: 'Bitte einen Artikel aus der Liste wählen.' });
    else if (p.articleId === id) out.push({ field, message: 'Ein Artikel kann nicht Teil von sich selbst sein.' });
    else if (!art) out.push({ field, message: 'Artikel nicht gefunden.' });
    else if (hasParts(art)) out.push({ field, message: `«${art.title}» hat selbst eine Stückliste und kann kein Teil sein.` });
    else if (art.currency !== a.currency) out.push({ field, message: `«${art.title}» ist in ${art.currency} erfasst, dieser Artikel in ${a.currency}.` });
    if (!(p.quantity! > 0)) out.push({ field: `parts.${i}.quantity`, message: 'Menge muss grösser als 0 sein.' });
    return out;
  });
  if (parts.length && usedIn.length) errs.push({ field: 'parts', message: `Dieser Artikel ist Teil der Stückliste von «${usedIn[0]}» und kann keine eigene haben.` });
  return errs;
}

/** Stückliste des Artikels in die Position kopieren; null, wenn ein Teil in `byId` fehlt */
export function positionParts(a: Pick<Article, 'parts' | 'partsPrice'> | undefined, byId: ArticleById, newId: () => Id): Pick<ReceiptPosition, 'parts' | 'showParts' | 'partsCalculated'> | null {
  if (!a?.parts?.length) return { parts: [], showParts: false, partsCalculated: false };
  const parts = resolveParts(a.parts, byId, newId);
  return parts.length === a.parts.length ? { parts, showParts: false, partsCalculated: a.partsPrice !== 'fixed' } : null;
}

/** Menge eines Teils ändern. Der Einzelpreis zieht mit, ausser er ist fest oder wurde von Hand geändert. */
export function withPartQuantity(p: ReceiptPosition, partId: Id, quantity: number | null): Pick<ReceiptPosition, 'parts' | 'unitPrice'> {
  const before = p.parts ?? [];
  const parts = before.map((x) => (x.id === partId ? { ...x, quantity } : x));
  const next = partsSum(parts).salesPrice;
  return { parts, unitPrice: p.partsCalculated && next !== null && p.unitPrice === partsSum(before).salesPrice ? next : p.unitPrice };
}

/** Menge eines Teils für die ganze Position */
export const partTotal = (p: Pick<ReceiptPosition, 'quantity'>, part: Pick<ReceiptPart, 'quantity'>): number => round3((p.quantity ?? 0) * (part.quantity ?? 0));

const PLURAL: Record<string, string> = { Stunde: 'Stunden', Tag: 'Tage', Woche: 'Wochen', Monat: 'Monate', Jahr: 'Jahre', Lizenz: 'Lizenzen' };

/** Teile einer Position für den Kunden, ohne Preise: «3 × Notebook 14 Zoll», «7.5 Stunden Arbeitszeit Techniker» */
export function receiptPartLines(p: Pick<ReceiptPosition, 'quantity' | 'parts'>, unitLabel: (id: Id | null) => string): string[] {
  return (p.parts ?? []).flatMap((x) => {
    const n = partTotal(p, x);
    if (!n) return [];
    const unit = unitLabel(x.unitId);
    const amount = swissNumber(n, 0);
    return [!unit || /^(stück|stk\.?)$/i.test(unit) ? `${amount} × ${x.title}` : `${amount} ${n === 1 ? unit : (PLURAL[unit] ?? unit)} ${x.title}`];
  });
}

export interface MaterialRow {
  group: PartGroup;
  number: string;
  title: string;
  unitId: Id | null;
  quantity: number;
}

/** Was für einen Beleg bereitliegen muss: alle Teile und die übrigen Artikel, gleiche zusammengezählt. */
export function materialRows(positions: ReceiptPosition[], byId: ArticleById): MaterialRow[] {
  const rows = new Map<string, MaterialRow>();
  const add = (articleId: Id | null, variantId: Id | null, row: MaterialRow) => {
    if (!row.quantity) return;
    const key = [articleId ?? row.title, variantId, row.unitId].join('|');
    const same = rows.get(key);
    if (same) same.quantity = round3(same.quantity + row.quantity);
    else rows.set(key, row);
  };
  for (const p of positions) {
    if (p.kind !== 'article') continue;
    if (p.parts?.length) {
      for (const x of p.parts) add(x.articleId, x.variantId, { group: x.group, number: x.number, title: x.title, unitId: x.unitId, quantity: partTotal(p, x) });
      continue;
    }
    const a = p.articleId ? byId(p.articleId) : undefined;
    if (!a) continue;
    const v = partVariant(p, a);
    add(a.id, v?.id ?? null, { group: groupOf(a), number: v?.number || a.number, title: [a.title, v?.name].filter(Boolean).join(' · '), unitId: p.unitId ?? v?.unitId ?? null, quantity: p.quantity ?? 0 });
  }
  return [...rows.values()];
}

/** Löschen gesperrt: Der Artikel steckt noch in Stücklisten. Teil und Fundstellen reisen als `fieldErrors` mit, damit das UI dorthin führen kann. */
export const partInUseError = (part: { id: Id; title: string }, owners: readonly { id: Id; title: string }[]): ApiError =>
  new ApiError('conflict', `«${part.title}» ist Teil der Stückliste von ${owners.map((o) => `«${o.title}»`).join(', ')}. Bitte zuerst dort entfernen.`, [
    { field: `part.${part.id}`, message: part.title },
    ...owners.map((o) => ({ field: `partOf.${o.id}`, message: o.title })),
  ]);

export interface PartInUse {
  part: { id: Id; title: string };
  owners: { id: Id; title: string }[];
}

/** Gegenstück zu `partInUseError`; null bei jedem anderen Fehler */
export function partInUse(e: unknown): PartInUse | null {
  if (!isApiError(e)) return null;
  const pick = (prefix: string) => e.fieldErrors.filter((f) => f.field.startsWith(prefix)).map((f) => ({ id: f.field.slice(prefix.length), title: f.message }));
  const [part] = pick('part.');
  const owners = pick('partOf.');
  return part && owners.length ? { part, owners } : null;
}
