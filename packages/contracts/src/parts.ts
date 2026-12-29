import { ApiError, isApiError, type FieldError, type Id } from './common';
import type { Article, ArticlePart, ArticleVariant, PartGroup, ReceiptPart, ReceiptPosition } from './domain';
import { defaultVariant, variantPrices, withVariantCost } from './pricing';
import { round2, swissNumber } from './rules';

/**
 * Stücklisten (Regel 147, 27.12.2026): Eine Variante besteht aus Varianten anderer Artikel. Rechenregeln für Oberfläche,
 * Server und Mock. Verschachteln ist erlaubt: Eine Komponente mit eigener Stückliste zählt mit ihren eigenen Preisen,
 * ihre Unterteile werden nicht nochmals dazugezählt.
 */
export type PartArticle = Pick<Article, 'id' | 'title' | 'number' | 'kind' | 'billing' | 'currency' | 'variants'>;
export type ArticleById = (id: Id) => PartArticle | undefined;

const round3 = (n: number) => Math.round((n + Number.EPSILON) * 1000) / 1000;

export const hasParts = (v: { parts?: unknown[] | null } | null | undefined): boolean => !!v?.parts?.length;

/** Bezeichnung einer Variante; Bestandsdaten ohne Bezeichnung zeigen «Grösse · Farbe» */
export const variantName = (v: Pick<ArticleVariant, 'name' | 'size' | 'color'>): string => v.name.trim() || [v.size, v.color].map((x) => x.trim()).filter(Boolean).join(' · ');
/** … und sonst die Nummer */
export const variantLabel = (v: Pick<ArticleVariant, 'name' | 'size' | 'color' | 'number'>): string => variantName(v) || v.number.trim();
/** «T-Shirt · M»; bei nur einer Variante der Titel allein */
export const articleVariantTitle = (a: Pick<Article, 'title' | 'variants'>, v: ArticleVariant | undefined): string => [a.title, v && a.variants.length > 1 ? variantLabel(v) : ''].filter(Boolean).join(' · ');

/** Bezeichnung in Belegpositionen und erfassten Artikeln; die Nummer steht dort in einem eigenen Feld */
export const positionTitle = (a: Pick<Article, 'title' | 'variants'>, v: ArticleVariant | undefined): string => [a.title, v && a.variants.length > 1 ? variantName(v) : ''].filter(Boolean).join(' · ');

/** gewählte Variante, sonst die Standardvariante */
export const pickVariant = (a: Pick<Article, 'variants'>, variantId: Id | null | undefined): ArticleVariant | undefined => a.variants.find((v) => v.id === variantId) ?? defaultVariant(a);

const groupOf = (a: PartArticle): PartGroup => (a.kind === 'product' ? 'material' : a.billing === 'effort' ? 'work' : 'service');

const toReceiptPart = (p: ArticlePart, a: PartArticle, id: Id, parentId: Id | null): ReceiptPart => {
  const v = pickVariant(a, p.variantId);
  return {
    id,
    parentId,
    articleId: a.id,
    variantId: v?.id ?? null,
    title: articleVariantTitle(a, v),
    number: v?.number || a.number,
    quantity: p.quantity,
    baseQuantity: p.quantity,
    unitId: v?.unitId ?? null,
    group: groupOf(a),
    cost: v ? variantPrices(v).cost : null,
    salesPrice: v?.salesPrice ?? null,
  };
};

/** Direkte Komponenten mit den heutigen Namen und Preisen; Komponenten, deren Artikel `byId` nicht kennt, fehlen. */
export function resolveParts(parts: ArticlePart[], byId: ArticleById, newId?: () => Id): ReceiptPart[] {
  return parts.flatMap((p) => {
    const a = p.articleId ? byId(p.articleId) : undefined;
    return a ? [toReceiptPart(p, a, newId ? newId() : p.id, null)] : [];
  });
}

/** Komponenten samt allen Unterteilen, jedes nach seinem Elternteil; null, wenn ein Artikel in `byId` fehlt */
export function resolvePartTree(parts: ArticlePart[], byId: ArticleById, newId: () => Id, parentId: Id | null = null, above: readonly Id[] = []): ReceiptPart[] | null {
  const out: ReceiptPart[] = [];
  for (const p of parts) {
    const a = p.articleId && !above.includes(p.articleId) ? byId(p.articleId) : undefined;
    if (!a) return null;
    const part = toReceiptPart(p, a, newId(), parentId);
    const below = resolvePartTree(pickVariant(a, p.variantId)?.parts ?? [], byId, newId, part.id, [...above, a.id]);
    if (!below) return null;
    out.push(part, ...below);
  }
  return out;
}

export const directParts = (parts: ReceiptPart[] | undefined): ReceiptPart[] => (parts ?? []).filter((p) => !p.parentId);

/** Artikel, die eine der Varianten als Komponente enthält */
export const partArticleIds = (a: Pick<Article, 'variants'>): Id[] => [...new Set(a.variants.flatMap((v) => (v.parts ?? []).flatMap((p) => (p.articleId ? [p.articleId] : []))))];

/** Weg über die Stücklisten von einem Artikel zu einem anderen (Ebene Artikel, nicht Variante); null = es gibt keinen */
export function partPath(from: Id, to: Id, byId: ArticleById, seen: Set<Id> = new Set()): Id[] | null {
  if (from === to) return [from];
  if (seen.has(from)) return null;
  seen.add(from);
  const a = byId(from);
  for (const next of a ? partArticleIds(a) : []) {
    const rest = partPath(next, to, byId, seen);
    if (rest) return [from, ...rest];
  }
  return null;
}

/** Betrag eines Teils für ein Stück; ohne hinterlegten Preis null */
export const partAmount = (p: ReceiptPart, price: 'cost' | 'salesPrice'): number | null => (p[price] == null ? null : round2((p.quantity ?? 0) * p[price]));

/** Summen der direkten Komponenten für ein Stück. Fehlt bei einer gebrauchten der Verkaufspreis, gibt es auch keine Summe; fehlende Kosten zählen 0. */
export function partsSum(parts: ReceiptPart[]): { cost: number; salesPrice: number | null } {
  const used = directParts(parts).filter((p) => p.quantity);
  return {
    cost: round2(used.reduce((s, p) => s + (partAmount(p, 'cost') ?? 0), 0)),
    salesPrice: used.some((p) => p.salesPrice == null) ? null : round2(used.reduce((s, p) => s + partAmount(p, 'salesPrice')!, 0)),
  };
}

/** Marge in % vom Verkaufspreis */
export const marginPercent = (cost: number, price: number | null): number | null => (price ? Math.round(((price - cost) / price) * 1000) / 10 : null);

/**
 * Preise einer Variante aus ihrer Stückliste: EK = Einkaufspreise der Produkte, Aufwand = deren Aufwand und die
 * Selbstkosten der Dienstleistungen, VK = Summe der Komponenten (nur bei «Aus den Teilen gerechnet»).
 */
export function variantWithParts(v: ArticleVariant, byId: ArticleById): ArticleVariant {
  if (!v.parts?.length) return v;
  let purchase: number | null = null;
  let effort: number | null = null;
  for (const p of v.parts) {
    const art = p.articleId ? byId(p.articleId) : undefined;
    const x = art && pickVariant(art, p.variantId);
    if (!x) continue;
    const add = (sum: number | null, price: number | null) => (price == null ? sum : round2((sum ?? 0) + round2((p.quantity ?? 0) * price)));
    const { cost } = variantPrices(x);
    if (art.kind === 'product') {
      purchase = add(purchase, x.purchasePrice ?? (x.effort == null ? cost : null));
      effort = add(effort, x.effort);
    } else effort = add(effort, cost);
  }
  const price = v.partsPrice === 'fixed' ? {} : { salesPrice: partsSum(resolveParts(v.parts, byId)).salesPrice };
  return withVariantCost({ ...v, purchasePrice: purchase, effort, ...price });
}

/** Alle Artikel über `changed` nachführen, von unten nach oben; liefert die Varianten mit neuen Preisen. */
export function refreshedOwners(owners: PartArticle[], byId: ArticleById): { articleId: Id; variants: ArticleVariant[] }[] {
  const now = new Map(owners.map((a) => [a.id, a]));
  const get: ArticleById = (id) => now.get(id) ?? byId(id);
  const done = new Set<Id>();
  const visit = (id: Id) => {
    const a = now.get(id);
    if (!a || done.has(id)) return;
    done.add(id);
    partArticleIds(a).forEach(visit);
    now.set(id, { ...a, variants: a.variants.map((v) => variantWithParts(v, get)) });
  };
  owners.forEach((a) => visit(a.id));
  return owners.map((a) => ({ articleId: a.id, variants: now.get(a.id)!.variants }));
}

/** Prüft die Stücklisten aller Varianten eines Artikels. `byId` kennt auch die Artikel in den Stücklisten der Komponenten. */
export function partIssues(a: Pick<Article, 'currency' | 'variants'>, id: Id | null, byId: ArticleById): FieldError[] {
  return a.variants.flatMap((v, i) =>
    (v.parts ?? []).flatMap((p, k): FieldError[] => {
      const at = `variants.${i}.parts.${k}`;
      const field = `${at}.variantId`;
      const art = p.articleId ? byId(p.articleId) : undefined;
      const circle = id && art && p.articleId !== id ? partPath(art.id, id, byId) : null;
      const out: FieldError[] = [];
      if (!p.articleId) out.push({ field, message: 'Bitte einen Artikel aus der Liste wählen.' });
      else if (p.articleId === id) out.push({ field, message: 'Ein Artikel kann nicht Teil von sich selbst sein.' });
      else if (!art) out.push({ field, message: 'Artikel nicht gefunden.' });
      else if (circle) out.push({ field, message: `«${art.title}» enthält diesen Artikel bereits${circle.length > 2 ? ` (über ${circle.slice(1, -1).map((x) => `«${byId(x)?.title ?? ''}»`).join(', ')})` : ''}. Ein Artikel kann sich nicht selbst enthalten.` });
      else if (art.currency !== a.currency) out.push({ field, message: `«${art.title}» ist in ${art.currency} erfasst, dieser Artikel in ${a.currency}.` });
      else if (!art.variants.some((x) => x.id === p.variantId)) out.push({ field, message: `Bitte eine Variante von «${art.title}» wählen.` });
      if (!(p.quantity! > 0)) out.push({ field: `${at}.quantity`, message: 'Menge muss grösser als 0 sein.' });
      return out;
    }),
  );
}

/** Stückliste der Variante in die Position kopieren, samt Unterteilen; null, wenn eine Komponente in `byId` fehlt */
export function positionParts(v: Pick<ArticleVariant, 'parts' | 'partsPrice'> | undefined, byId: ArticleById, newId: () => Id): Pick<ReceiptPosition, 'parts' | 'showParts' | 'partsCalculated'> | null {
  if (!v?.parts?.length) return { parts: [], showParts: false, partsCalculated: false };
  const parts = resolvePartTree(v.parts, byId, newId);
  return parts && { parts, showParts: false, partsCalculated: v.partsPrice !== 'fixed' };
}

/** Artikelnummer einer Position: beim Übernehmen festgehalten, sonst (noch nicht gespeichert) die heutige */
export const positionNumber = (p: Pick<ReceiptPosition, 'articleNumber' | 'variantId'>, a: Pick<Article, 'number' | 'variants'> | undefined): string => p.articleNumber ?? ((a && (pickVariant(a, p.variantId)?.number || a.number)) || '');

/** Hat jemand den Einzelpreis oder die Menge einer Komponente gegenüber der Variante geändert? */
export function positionEdited(p: ReceiptPosition, v: Pick<ArticleVariant, 'salesPrice'> | undefined): boolean {
  if (directParts(p.parts).some((x) => x.baseQuantity != null && x.quantity !== x.baseQuantity)) return true;
  return p.unitPrice != null && p.unitPrice !== (v?.salesPrice ?? null) && !(p.partsCalculated && p.unitPrice === partsSum(p.parts ?? []).salesPrice);
}

/**
 * Andere Variante desselben Artikels in einer Position: Nummer, Bezeichnung, Einheit, Preis und Stückliste kommen von ihr;
 * Menge, Rabatt, MWST und Notiz bleiben. `keepPrice` betrifft nur den Preis. `parts`: Stückliste aus `positionParts`.
 */
export const switchedVariant = (p: ReceiptPosition, a: Pick<Article, 'title' | 'number' | 'variants'>, v: ArticleVariant, parts: Partial<ReceiptPosition>, keepPrice: boolean): ReceiptPosition => ({
  ...p,
  ...parts,
  showParts: parts.parts?.length ? !!p.showParts : parts.showParts,
  variantId: v.id,
  articleNumber: v.number || a.number,
  title: positionTitle(a, v),
  unitId: v.unitId,
  unitPrice: keepPrice ? p.unitPrice : v.salesPrice,
});

const variantChanged = (p: ReceiptPosition, before: ReceiptPosition) => p.articleId !== before.articleId || (p.variantId ?? null) !== (before.variantId ?? null);
/** Braucht `completePositions` den Artikel dieser Position? */
export const positionIncomplete = (p: ReceiptPosition, existing: { positions: ReceiptPosition[] } | null): boolean => {
  const before = existing?.positions.find((x) => x.id === p.id);
  return p.kind === 'article' && !!p.articleId && (p.parts == null || p.articleNumber == null || !p.variantId || (!!before && variantChanged(p, before)));
};

/**
 * Artikelpositionen vor dem Speichern ergänzen: neue ohne Variante erhalten die Standardvariante, Nummer und Stückliste
 * kommen von der gewählten Variante. Bestehende Positionen behalten ihre Kopie; Duplikate und Importe (`takeover`) bringen
 * sie mit. Belege im Einkauf erhalten keine Teile.
 */
export function completePositions(r: { area?: string; positions: ReceiptPosition[] }, existing: { positions: ReceiptPosition[] } | null, byId: ArticleById, newId: () => Id, takeover: boolean): void {
  for (const p of r.positions) {
    if (p.kind !== 'article' || !p.articleId) continue;
    const before = existing?.positions.find((x) => x.id === p.id);
    if (before && !takeover && variantChanged(p, before)) {
      // andere Variante, aber noch die Nummer und die Teile der bisherigen (Schnittstelle, KI-Zugang)
      if (p.articleNumber === before.articleNumber) p.articleNumber = null;
      if (p.parts?.every((x) => before.parts?.some((y) => y.id === x.id))) Object.assign(p, { parts: null, partsCalculated: null });
    }
    const old = before?.articleId === p.articleId ? before : undefined;
    const a = byId(p.articleId);
    if (!p.variantId && !old && !takeover) p.variantId = (a && defaultVariant(a)?.id) ?? null;
    const same = old && (old.variantId ?? null) === (p.variantId ?? null) ? old : null;
    if (p.articleNumber == null) p.articleNumber = same?.articleNumber ?? (a ? positionNumber({ variantId: p.variantId }, a) : null);
    if (p.parts != null || r.area === 'purchase') continue;
    const { parts, showParts, partsCalculated } = same ?? (takeover ? null : positionParts(a && pickVariant(a, p.variantId), byId, newId)) ?? {};
    Object.assign(p, { parts, showParts: p.showParts ?? showParts, partsCalculated: p.partsCalculated ?? partsCalculated });
  }
}

/** Unterteile stehen nach ihrer Komponente und gehören zur selben Position */
export const partOrderOk = (parts: ReceiptPart[]): boolean => parts.every((p, i) => !p.parentId || parts.findIndex((x) => x.id === p.parentId) < i && parts.some((x) => x.id === p.parentId));

/** Menge einer direkten Komponente ändern; Unterteile rechnen mit. Der Einzelpreis zieht mit, ausser er ist fest oder wurde von Hand geändert. */
export function withPartQuantity(p: ReceiptPosition, partId: Id, quantity: number | null): Pick<ReceiptPosition, 'parts' | 'unitPrice'> {
  const before = p.parts ?? [];
  const parts = before.map((x) => (x.id === partId ? { ...x, quantity } : x));
  const next = partsSum(parts).salesPrice;
  return { parts, unitPrice: p.partsCalculated && next !== null && p.unitPrice === partsSum(before).salesPrice ? next : p.unitPrice };
}

/** Menge eines Teils für die ganze Position; Unterteile über alle Stufen darüber */
export function partTotal(p: Pick<ReceiptPosition, 'quantity' | 'parts'>, part: Pick<ReceiptPart, 'quantity' | 'parentId'>): number {
  let n = p.quantity ?? 0;
  for (let x: Pick<ReceiptPart, 'quantity' | 'parentId'> | undefined = part, steps = 0; x && steps <= (p.parts?.length ?? 0); x = x.parentId ? p.parts?.find((y) => y.id === x!.parentId) : undefined, steps++) n *= x.quantity ?? 0;
  return round3(n);
}

const PLURAL: Record<string, string> = { Stunde: 'Stunden', Tag: 'Tage', Woche: 'Wochen', Monat: 'Monate', Jahr: 'Jahre', Lizenz: 'Lizenzen' };

/** Direkte Komponenten einer Position für den Kunden, ohne Preise: «3 × Notebook 14 Zoll», «7.5 Stunden Arbeitszeit Techniker» */
export function receiptPartLines(p: Pick<ReceiptPosition, 'quantity' | 'parts'>, unitLabel: (id: Id | null) => string): string[] {
  return directParts(p.parts).flatMap((x) => {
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

/** Was für einen Beleg bereitliegen muss: Stücklisten bis zu den einzelnen Artikeln aufgelöst, gleiche zusammengezählt. */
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
      for (const x of p.parts) if (!p.parts.some((y) => y.parentId === x.id)) add(x.articleId, x.variantId, { group: x.group, number: x.number, title: x.title, unitId: x.unitId, quantity: partTotal(p, x) });
      continue;
    }
    const a = p.articleId ? byId(p.articleId) : undefined;
    if (!a) continue;
    const v = pickVariant(a, p.variantId);
    add(a.id, v?.id ?? null, { group: groupOf(a), number: positionNumber(p, a), title: articleVariantTitle(a, v), unitId: p.unitId ?? v?.unitId ?? null, quantity: p.quantity ?? 0 });
  }
  return [...rows.values()];
}

type Named = { id: Id; title: string };
/** Löschen gesperrt: Artikel oder Variante steckt noch in Stücklisten. Teil und Fundstellen reisen als `fieldErrors` mit, damit das UI dorthin führen kann. */
export const partInUseError = (part: Named, owners: readonly Named[], hint = ''): ApiError =>
  new ApiError('conflict', `«${part.title}» ist Teil der Stückliste von ${owners.map((o) => `«${o.title}»`).join(', ')}. Bitte zuerst dort entfernen.${hint && ` ${hint}`}`, [
    { field: `part.${part.id}`, message: part.title },
    ...owners.map((o) => ({ field: `partOf.${o.id}`, message: o.title })),
  ]);

/** Löschen einer Variante gesperrt: Fundstellen im Klartext, z. B. «Beleg RE-…» */
export const variantInUseError = (v: Named, places: readonly string[]): ApiError => {
  const more = places.length > 3 ? ` und ${places.length - 3} weitere` : '';
  return new ApiError('conflict', `«${v.title}» wird verwendet (${places.slice(0, 3).join(', ')}${more}) und lässt sich nicht löschen. ${VARIANT_IN_USE_HINT}`, [{ field: `variant.${v.id}`, message: v.title }]);
};
export const VARIANT_IN_USE_HINT = 'Setze stattdessen den Status auf «Ausgelaufen».';

export interface PartInUse {
  part: Named;
  owners: Named[];
}

/** Gegenstück zu `partInUseError`; null bei jedem anderen Fehler */
export function partInUse(e: unknown): PartInUse | null {
  if (!isApiError(e)) return null;
  const pick = (prefix: string) => e.fieldErrors.filter((f) => f.field.startsWith(prefix)).map((f) => ({ id: f.field.slice(prefix.length), title: f.message }));
  const [part] = pick('part.');
  const owners = pick('partOf.');
  return part && owners.length ? { part, owners } : null;
}
