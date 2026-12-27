import type { FieldError, Id } from './common';
import type { Article, ArticleVariant } from './domain';

/**
 * Artikelnummern (Regel 147, 27.12.2026, Reiny): eine globale Hauptnummer je Artikel, ab zwei Varianten -01, -02 …
 * Jede je vergebene Nummer bleibt im Verzeichnis, auch nach dem endgültigen Löschen, und geht an niemand anderen.
 */
export const FIRST_ARTICLE_NUMBER = 10001;
export const NUMBER_LOCKED_TEXT = 'Gesperrt: Der Artikel steht bereits auf einem Beleg.';

export const numberKey = (n: string): string => n.trim().toLowerCase();

/** Zeile im Verzeichnis; ownerId = Artikel (Hauptnummer) oder Variante; title = Artikel, der sie trägt, null = gelöscht */
export interface ArticleNumberRow {
  key: string;
  articleId: Id;
  ownerId: Id;
  title?: string | null;
}

/** Nächste freie Hauptnummer */
export function nextArticleNumber(taken: (key: string) => boolean): string {
  let n = FIRST_ARTICLE_NUMBER;
  while (taken(String(n))) n++;
  return String(n);
}

const suffixOf = (main: string, n: string): number | null => {
  const m = main && numberKey(n).startsWith(`${numberKey(main)}-`) ? /^\d{2,}$/.exec(n.trim().slice(main.length + 1)) : null;
  return m ? Number(m[0]) : null;
};

export interface NumberInput {
  number?: string | null;
  variants: ArticleVariant[];
}

/**
 * Nummern beim Speichern: leere vergeben, bei der zweiten Variante die erste auf -01 setzen, Änderungen prüfen.
 * `rows`: Verzeichnis, mindestens alle Zeilen dieses Artikels, der eingegebenen Nummern und derjenigen mit «<Hauptnummer>-…».
 * `takeover` (Import, Duplikat): vorhandene Doppelte bleiben wie bei der Migration, gesperrte Nummern werden nicht überschrieben.
 */
export function assignArticleNumbers(
  a: NumberInput,
  existing: Pick<Article, 'number' | 'variants'> | null,
  o: { id: Id; rows: ArticleNumberRow[]; nextMain: string; locked: boolean; takeover?: boolean },
): { number: string; variants: ArticleVariant[]; issues: FieldError[] } {
  const old = new Map((existing?.variants ?? []).map((v) => [v.id, v.number.trim()]));
  const before = existing?.number.trim() ?? '';
  // gesperrt: Ein geleertes Feld vergibt keine neue Nummer
  const given = (n: string | null | undefined, was: string) => (o.locked && o.takeover && was) || (n ?? was).trim() || (o.locked ? was : '');
  const vs = a.variants.map((v) => ({ ...v, number: given(v.number, old.get(v.id) ?? '') }));
  let main = given(a.number, before);
  const auto = new Set<Id>();
  const issues: FieldError[] = [];
  const [only] = vs;

  if (vs.length === 1 && only && (!existing || old.has(only.id))) {
    const was = old.get(only.id);
    // dieselbe Nummer am Artikel und an der Variante: die geänderte gilt für beide
    if (!main && !only.number) main = only.number = o.nextMain;
    else if (!main) main = only.number;
    else if (!only.number) only.number = main;
    else if (main !== only.number && (!existing || was === before)) {
      if (existing && only.number === was) only.number = main;
      else main = only.number;
    }
  } else if (vs.length) {
    main ||= before || o.nextMain;
    if (existing) {
      // Hauptnummer geändert: durchgezählte Nummern ziehen mit
      if (main !== before) for (const v of vs) if (v.number && v.number === old.get(v.id) && suffixOf(before, v.number) !== null) v.number = `${main}${v.number.slice(before.length)}`;
      if (existing.variants.length === 1)
        for (const v of vs) {
          const was = old.get(v.id);
          if (was !== undefined && [before, main].some((n) => numberKey(n) === numberKey(v.number))) {
            v.number = '';
            auto.add(v.id);
          }
        }
    }
    const taken = new Set([...o.rows.map((r) => r.key), numberKey(main), ...vs.map((v) => numberKey(v.number))]);
    let n = Math.max(0, ...[...o.rows.filter((r) => r.articleId === o.id).map((r) => r.key), ...vs.map((v) => v.number)].map((x) => suffixOf(main, x) ?? 0));
    // die schon vorhandene Variante zuerst, sie wird -01
    for (const v of [...vs].sort((x, y) => Number(old.has(y.id)) - Number(old.has(x.id)))) {
      if (v.number) continue;
      do v.number = `${main}-${String(++n).padStart(2, '0')}`;
      while (taken.has(numberKey(v.number)));
      taken.add(numberKey(v.number));
      auto.add(v.id);
    }
  }

  const ids = new Set<Id>([o.id, ...vs.map((v) => v.id)]);
  const check = (field: string, value: string, was: string | undefined) => {
    if (value === was || !value) return;
    if (was && o.locked) return void issues.push({ field, message: NUMBER_LOCKED_TEXT });
    if (o.takeover) return;
    const other = o.rows.find((r) => r.key === numberKey(value) && (r.articleId !== o.id || !ids.has(r.ownerId)));
    if (!other) return;
    const title = other.articleId === o.id ? null : other.title;
    issues.push({ field, message: title ? `Die Nummer «${value}» gehört bereits zum Artikel «${title}».` : `Die Nummer «${value}» war schon vergeben und wird nicht wiederverwendet.` });
  };
  const single = vs.length === 1 && only!.number === main;
  if (!single) check('number', main, existing ? before : undefined);
  vs.forEach((v, i) => {
    const field = `variants.${i}.number`;
    if (!auto.has(v.id)) check(field, v.number, old.get(v.id));
    const twin = vs.findIndex((x) => numberKey(x.number) === numberKey(v.number));
    if (!o.takeover && twin < i && !(old.get(v.id) === v.number && old.get(vs[twin]!.id) === vs[twin]!.number)) issues.push({ field, message: `Die Nummer «${v.number}» steht schon bei einer anderen Variante.` });
  });
  return { number: main, variants: vs, issues };
}

/** Verzeichniseinträge eines gespeicherten Artikels */
export const articleNumberRows = (a: Pick<Article, 'id' | 'number' | 'variants'>): ArticleNumberRow[] =>
  [{ ownerId: a.id, number: a.number }, ...a.variants.map((v) => ({ ownerId: v.id, number: v.number }))].filter((x) => x.number.trim()).map((x) => ({ key: numberKey(x.number), articleId: a.id, ownerId: x.ownerId }));
