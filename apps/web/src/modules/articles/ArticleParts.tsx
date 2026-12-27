import { defaultVariant, marginPercent, partAmount, partsSum, resolveParts, swissNumber, type Article, type ArticleInput, type ArticlePart, type Id, type PartsPrice } from '@cmx/contracts';
import { IconButton, ListOrdered, newId, NumberField, RadioGroup, SectionCard, Trash2 } from '@cmx/core';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useApp, useLookupLabel } from '../../app/context';
import { useReturnToTab } from '../../app/hooks';
import { OrderHandle, OrderRow, usePositionOrder } from '../receipts/PositionCard';
import { ArticleVariantSelect } from '../shared/ArticleVariantSelect';
import { useAddInTab } from '../shared/fields';
import { AMOUNT, PartsHead, PartsTable } from '../shared/PartsTable';

export interface PartArticles {
  items: Article[];
  byId: (id: Id) => Article | undefined;
}

/** Alle Artikel samt archivierten: Ein archivierter Teil behält Namen und Preis, lässt sich aber nicht neu wählen. */
export function usePartArticles(): PartArticles {
  const { api } = useApp();
  const [items, setItems] = useState<Article[]>([]);
  const load = useCallback(async () => {
    const all: Article[] = [];
    for (let page = 1; ; page++) {
      const r = await api.articles.list({ page, pageSize: 500, includeArchived: true });
      all.push(...r.items);
      if (!r.items.length || all.length >= r.total) break;
    }
    setItems(all);
  }, [api]);
  useEffect(() => void load().catch(() => undefined), [load]);
  useReturnToTab(() => void load().catch(() => undefined));
  return useMemo(() => {
    const by = new Map(items.map((a) => [a.id, a]));
    return { items, byId: (id: Id) => by.get(id) };
  }, [items]);
}

const COLS = '22px minmax(0,1fr) 84px 84px 92px 92px 32px';

/** Karte «Stückliste» (Regel 147): Teile mit Menge je Stück, EK und VK für diese Menge, Summe und Herkunft des Verkaufspreises */
export function ArticleParts({ id, draft: d, articles, onParts, onPrice, removing, errors, ro }: { id: Id | null; draft: ArticleInput; articles: PartArticles; onParts: (parts: ArticlePart[]) => void; onPrice: (v: PartsPrice) => void; /** Teil, das hier entfernt werden soll, damit es sich löschen lässt */ removing?: { id: Id; href: string; saved: boolean }; errors: Record<string, string | undefined>; ro: boolean }) {
  const lookupLabel = useLookupLabel();
  const addInTab = useAddInTab();
  const parts = d.parts ?? [];
  const order = usePositionOrder(parts, onParts);
  const setPart = (pid: Id, patch: Partial<ArticlePart>) => onParts(parts.map((p) => (p.id === pid ? { ...p, ...patch } : p)));
  // nur eine Ebene: Artikel mit eigener Stückliste stehen nicht zur Wahl
  const choices = articles.items.filter((a) => a.id !== id && !a.archived && a.active && !a.parts?.length && a.currency === d.currency);
  const resolved = resolveParts(parts, articles.byId);
  const sum = partsSum(resolved);
  // ohne einen einzigen EK wäre die Marge immer 100 %
  const margin = resolved.some((x) => x.cost != null) ? marginPercent(sum.cost, d.partsPrice === 'fixed' ? (defaultVariant(d)?.salesPrice ?? null) : sum.salesPrice) : null;
  const removingTitle = removing ? articles.byId(removing.id)?.title : undefined;
  const note = useRef<HTMLParagraphElement>(null);
  // einmal zur Karte rollen, sobald der Hinweis steht
  useEffect(() => {
    note.current?.scrollIntoView({ block: 'center' });
  }, [removingTitle]);
  return (
    <SectionCard title="Stückliste" icon={ListOrdered} onAdd={ro ? undefined : () => onParts([...parts, { id: newId(), articleId: null, variantId: null, quantity: 1 }])} addLabel="Teil hinzufügen">
      {removing && removingTitle ? (
        <p ref={note} role="status" className="mb-3 text-sm" data-testid="part-removing">
          {removing.saved ? `«${removingTitle}» ist hier entfernt. ` : `«${removingTitle}» lässt sich erst löschen, wenn der Artikel hier entfernt und gespeichert ist. `}
          <a href={removing.href} className="text-[var(--accent)] hover:underline" data-testid="part-removing-back">
            Zurück zu «{removingTitle}»
          </a>
        </p>
      ) : null}
      {!parts.length ? (
        <p className="text-sm text-[var(--muted)]">Keine Teile.</p>
      ) : (
        <PartsTable testId="article-parts">
          <p className="sr-only" aria-live="polite">
            {order.announce}
          </p>
          <PartsHead cols={COLS} labels={['', 'Artikel', 'Menge', 'Einheit', 'EK', 'VK', '']} />
          <div className="space-y-2">
            {parts.map((p, i) => {
              const row = resolved.find((x) => x.id === p.id);
              const chosen = p.articleId ? articles.byId(p.articleId) : undefined;
              const cost = row ? partAmount(row, 'cost') : null;
              const price = row ? partAmount(row, 'salesPrice') : null;
              return (
                <OrderRow key={p.id} order={order} index={i} className={`grid gap-3 items-center rounded-lg text-sm ${removing && p.articleId === removing.id ? 'bg-[var(--warning-soft)] ring-4 ring-[var(--warning-soft)]' : ''}`} style={{ gridTemplateColumns: COLS }} testId="article-part">
                  <OrderHandle order={order} index={i} label={`Teil ${i + 1} verschieben`} ro={ro} testId="part-handle" />
                  <ArticleVariantSelect
                    inTable
                    aria-label={`Teil ${i + 1} Artikel`}
                    articles={chosen && !choices.includes(chosen) ? [...choices, chosen] : choices}
                    value={row?.variantId ?? p.variantId}
                    onChange={(articleId, variantId) => setPart(p.id, { articleId, variantId })}
                    error={errors[`parts.${i}.variantId`] ?? errors[`parts.${i}.articleId`]}
                    disabled={ro}
                    testId="part-article"
                    action={addInTab('article')}
                  />
                  <NumberField aria-label={`Teil ${i + 1} Menge`} value={p.quantity} onChange={(quantity) => setPart(p.id, { quantity })} error={errors[`parts.${i}.quantity`]} disabled={ro} data-testid="part-quantity" />
                  <span className="truncate">{row ? lookupLabel(row.unitId) : ''}</span>
                  <span className={AMOUNT}>{cost == null ? '' : swissNumber(cost)}</span>
                  {row && price == null ? <span className="text-right text-[var(--muted)]">fehlt</span> : <span className={AMOUNT}>{price == null ? '' : swissNumber(price)}</span>}
                  {!ro ? <IconButton icon={Trash2} size="sm" label={`Teil ${i + 1} entfernen`} onPress={() => order.remove(i)} tooltip={false} data-testid="part-remove" /> : <span />}
                </OrderRow>
              );
            })}
          </div>
          <div className="grid gap-3 mt-3 pt-3 border-t border-[var(--separator)] text-sm font-semibold" style={{ gridTemplateColumns: COLS }} data-testid="article-parts-sum">
            <span />
            <span>Summe</span>
            <span />
            <span className="font-normal text-[var(--muted)] whitespace-nowrap text-right">{margin == null ? '' : `Marge ${margin.toFixed(1)} %`}</span>
            <span className={AMOUNT}>{swissNumber(sum.cost)}</span>
            <span className={AMOUNT}>{sum.salesPrice == null ? '' : swissNumber(sum.salesPrice)}</span>
            <span />
          </div>
        </PartsTable>
      )}
      {errors.parts ? <p role="alert" data-field-label="Stückliste" className="mt-2 text-xs text-[var(--danger)]">{errors.parts}</p> : null}
      {parts.length ? (
        <div className="mt-4">
          <RadioGroup
            label="Verkaufspreis"
            inlineLabel
            value={d.partsPrice ?? 'calculated'}
            onChange={onPrice}
            isDisabled={ro}
            options={[
              { value: 'calculated', label: 'Aus den Teilen gerechnet' },
              { value: 'fixed', label: 'Fester Preis' },
            ]}
          />
        </div>
      ) : null}
    </SectionCard>
  );
}
