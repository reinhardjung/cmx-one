import type { FieldError, Id } from './common';
import type { Article, ArticleInput, ArticlePart, ArticleStructure, ArticleVariant, PartsPrice } from './domain';
import { hasParts, partIssues, variantWithParts, type ArticleById } from './parts';
import { withVariantCost } from './pricing';

/**
 * Artikel mit Varianten und Stücklisten (Regel 147, 27.12.2026, Reiny): Aufbau, Prüfungen und Übernahme älterer Formate.
 * Oberfläche, Server und Mock benutzen dieselben Funktionen.
 */
export type ArticleShape = 'single' | 'variants' | 'parts';
/** Was die Liste unter «Aufbau» zeigt */
export const articleShape = (a: Pick<Article, 'structure' | 'variants'>): ArticleShape => (a.structure === 'parts' ? 'parts' : a.variants.length > 1 ? 'variants' : 'single');
export const ARTICLE_SHAPE_TEXT: Record<ArticleShape, string> = { single: 'Eine Variante', variants: 'Mehrere Varianten', parts: 'Stückliste' };
/** Schild beim Titel und in der Liste; bei nur einer Variante leer */
export const articleShapeLabel = (a: Pick<Article, 'structure' | 'variants'>): string => ({ single: '', variants: `${a.variants.length} Varianten`, parts: 'Stückliste' })[articleShape(a)];

export const newArticleVariant = (id: Id, init: Partial<ArticleVariant> = {}): ArticleVariant => ({
  id, isDefault: true, name: '', number: '', quantity: null, size: '', color: '', unitId: null, purchasePrice: null, effort: null, salesPrice: null, costPrice: null,
  status: 'available', receiptDescription: '', onlineShop: false, parts: [], partsPrice: 'calculated', bookingUsers: [], ...init,
});

/** Kopie einer Variante samt Stückliste: neue IDs, Nummer vergibt der Server, nicht Standard und nicht im Shop */
export const duplicateVariant = (v: ArticleVariant, name: string, newId: () => Id): ArticleVariant => ({
  ...structuredClone(v), id: newId(), number: '', name: [name, 'Kopie'].filter(Boolean).join(' '), isDefault: false, onlineShop: false, parts: (v.parts ?? []).map((p) => ({ ...p, id: newId() })), bookingUsers: (v.bookingUsers ?? []).map((u) => ({ ...u, id: newId() })),
});

/** «Umwandeln»: Grund, warum es nicht geht; null = möglich */
export function convertBlocked(a: Pick<Article, 'variants'>, to: ArticleStructure): string | null {
  if (to === 'variants') return null;
  if (a.variants.length !== 1) return 'Geht nur mit genau einer Variante.';
  return hasParts(a.variants[0]) ? null : 'Die Variante hat noch keine Stückliste.';
}

/** Bis 1.0.74 hing die Stückliste am Artikel; Sicherungen, Importe und Schnittstellen können sie noch so bringen */
type LegacyArticle = Partial<ArticleInput> & { parts?: ArticlePart[] | null; partsPrice?: PartsPrice };
const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
export const isLegacyArticle = (a: object): boolean => !!(a as LegacyArticle).parts?.length;

/**
 * Eingabe auf den heutigen Stand bringen, bevor sie geprüft wird: ältere Formate, fehlende Angaben aus dem gespeicherten
 * Stand, Standardvariante, EK/Aufwand/VK aus der Stückliste. Falsche Typen bleiben stehen und fallen bei der Prüfung auf.
 */
export function completeArticle(input: Partial<ArticleInput>, existing: Pick<Article, 'variants' | 'structure'> | null, byId: ArticleById, newId: () => Id): void {
  const a = input as LegacyArticle;
  if (a.variants == null) a.variants = existing ? structuredClone(existing.variants) : [];
  if (!Array.isArray(a.variants) || !a.variants.every(isObj)) return;
  if (!a.variants.length && !existing) a.variants = [newArticleVariant(newId(), { number: a.number ?? '', status: a.active === false ? 'discontinued' : 'available' })];
  if (a.variants.length && !a.variants.some((v) => v.isDefault)) a.variants[0]!.isDefault = true;

  const legacy = Array.isArray(a.parts) && a.parts.length && a.parts.every(isObj) && a.variants.every((v) => v.parts == null) ? a.parts : null;
  a.variants.forEach((v, i) => {
    const old = existing?.variants.find((x) => x.id === v.id);
    if (legacy) v.parts = legacy.map((p) => ({ ...p, id: i ? newId() : p.id }));
    v.partsPrice ??= (legacy && a.partsPrice) || old?.partsPrice || 'calculated';
    v.parts ??= structuredClone(old?.parts) ?? [];
    v.bookingUsers ??= structuredClone(old?.bookingUsers) ?? [];
  });
  a.structure ??= legacy && a.variants.length === 1 ? 'parts' : (existing?.structure ?? 'variants');
  for (const v of a.variants) {
    if (!Array.isArray(v.parts) || !v.parts.every(isObj)) return;
    // ohne Angabe gilt die Standardvariante der Komponente
    for (const p of v.parts) if (p.articleId && !p.variantId) p.variantId = defaultId(byId(p.articleId));
  }
  a.variants = a.variants.map((v) => withVariantCost(variantWithParts(v, byId)));
}
const defaultId = (a: { variants: ArticleVariant[] } | undefined): Id | null => (a?.variants.find((v) => v.isDefault) ?? a?.variants[0])?.id ?? null;

/** Prüfungen zu Aufbau, Varianten und Stücklisten. `takeover`: Import oder Duplikat, Bezeichnungen dürfen fehlen wie bei Bestandsdaten */
export function articleStructureIssues(
  a: Pick<Article, 'currency' | 'structure' | 'variants'>,
  existing: Pick<Article, 'variants'> | null,
  o: { id: Id | null; byId: ArticleById; takeover?: boolean },
): FieldError[] {
  if (!a.variants.length) return [{ field: 'variants', message: 'Die letzte Variante lässt sich nicht löschen. Ein Artikel braucht mindestens eine.' }];
  const errs: FieldError[] = [];
  if (a.variants.filter((v) => v.isDefault).length > 1) errs.push({ field: 'variants', message: 'Nur eine Variante darf Standard sein.' });
  if (a.structure === 'parts') {
    if (a.variants.length > 1) errs.push({ field: 'structure', message: 'Ein Artikel mit Stückliste hat keine weiteren Varianten.' });
    else if (!hasParts(a.variants[0])) errs.push({ field: 'variants.0.parts', message: 'Bitte mindestens eine Komponente hinzufügen.' });
  }
  if (a.variants.length > 1 && !o.takeover && !isLegacyArticle(a)) {
    // Bestandsdaten ohne Bezeichnung lassen sich weiter speichern
    const old = existing && existing.variants.length > 1 ? existing.variants : [];
    a.variants.forEach((v, i) => {
      if (!v.name.trim() && !old.some((x) => x.id === v.id && !x.name.trim())) errs.push({ field: `variants.${i}.name`, message: 'Bitte eine Bezeichnung eingeben, z. B. «M» oder «Pro».' });
    });
  }
  return [...errs, ...partIssues(a, o.id, o.byId)];
}
