import { marginPercent, partAmount, partPath, partsSum, pickVariant, resolveParts, swissNumber, type Article, type ArticlePart, type ArticleVariant, type Id, type PartsPrice } from '@cmx/contracts';
import { ChevronDown, ChevronRight, IconButton, ListOrdered, newId, NumberField, Plus, RadioGroup, SectionCard, Trash2 } from '@cmx/core';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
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

/** Artikel, in dessen Stückliste der Artikel `id` stehen darf: gleiche Währung, kein Kreis */
export const partChoices = (articles: PartArticles, id: Id | null, currency: string): Article[] => articles.items.filter((a) => a.id !== id && !a.archived && a.active && a.currency === currency && !(id && partPath(a.id, id, articles.byId)));

/**
 * Stückliste einer Variante (Regel 147): Komponenten mit Menge je Stück, EK und VK für diese Menge, Summe und Herkunft des
 * Verkaufspreises. `card`: eigene Karte beim Artikel «Mit Stückliste», sonst ein aufklappbarer Bereich in der Variante.
 */
export function ArticleParts({ id, currency, variant: v, index, articles, onParts, onPrice, removing, errors, ro, card, children, after }: { id: Id | null; currency: string; variant: ArticleVariant; index: number; articles: PartArticles; onParts: (parts: ArticlePart[]) => void; onPrice: (v: PartsPrice) => void; /** Komponente, die hier entfernt werden soll, damit sie sich löschen lässt (Artikel oder Variante) */ removing?: Id | null; errors: Record<string, string | undefined>; ro: boolean; card?: boolean; /** in der Karte über und unter den Komponenten */ children?: ReactNode; after?: ReactNode }) {
  const lookupLabel = useLookupLabel();
  const addInTab = useAddInTab();
  const [opened, setOpened] = useState(false);
  const parts = v.parts ?? [];
  const at = `variants.${index}.parts`;
  const order = usePositionOrder(parts, onParts);
  const setPart = (pid: Id, patch: Partial<ArticlePart>) => onParts(parts.map((p) => (p.id === pid ? { ...p, ...patch } : p)));
  const isRemoving = (p: ArticlePart) => !!removing && (p.articleId === removing || p.variantId === removing);
  const choices = useMemo(() => partChoices(articles, id, currency), [articles, id, currency]);
  const resolved = resolveParts(parts, articles.byId);
  const sum = partsSum(resolved);
  // ohne einen einzigen EK wäre die Marge immer 100 %
  const margin = resolved.some((x) => x.cost != null) ? marginPercent(sum.cost, v.partsPrice === 'fixed' ? v.salesPrice : sum.salesPrice) : null;
  const add = () => (setOpened(true), onParts([...parts, { id: newId(), articleId: null, variantId: null, quantity: 1 }]));
  // ein Fehler oder die gesuchte Zeile soll nicht hinter der zugeklappten Liste verschwinden
  const open = opened || parts.some(isRemoving) || Object.keys(errors).some((k) => errors[k] && k.startsWith(at));

  const list = (
    <>
      {!parts.length ? (
        <p className="text-sm text-[var(--muted)]">Keine Komponenten.</p>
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
                <OrderRow key={p.id} order={order} index={i} className={`grid gap-3 items-center rounded-lg text-sm ${isRemoving(p) ? 'bg-[var(--warning-soft)] ring-4 ring-[var(--warning-soft)]' : ''}`} style={{ gridTemplateColumns: COLS }} testId="article-part">
                  <OrderHandle order={order} index={i} label={`Komponente ${i + 1} verschieben`} ro={ro} testId="part-handle" />
                  <ArticleVariantSelect
                    inTable
                    aria-label={`Komponente ${i + 1} Artikel`}
                    articles={chosen && !choices.includes(chosen) ? [...choices, chosen] : choices}
                    hideDiscontinued
                    value={p.variantId ?? (chosen && pickVariant(chosen, null)?.id) ?? null}
                    onChange={(articleId, variantId) => setPart(p.id, { articleId, variantId })}
                    error={errors[`${at}.${i}.variantId`] ?? errors[`${at}.${i}.articleId`]}
                    disabled={ro}
                    testId="part-article"
                    action={addInTab('article')}
                  />
                  <NumberField aria-label={`Komponente ${i + 1} Menge`} value={p.quantity} onChange={(quantity) => setPart(p.id, { quantity })} error={errors[`${at}.${i}.quantity`]} disabled={ro} data-testid="part-quantity" />
                  <span className="truncate">{row ? lookupLabel(row.unitId) : ''}</span>
                  <span className={AMOUNT}>{cost == null ? '' : swissNumber(cost)}</span>
                  {row && price == null ? <span className="text-right text-[var(--muted)]">fehlt</span> : <span className={AMOUNT}>{price == null ? '' : swissNumber(price)}</span>}
                  {!ro ? <IconButton icon={Trash2} size="sm" label={`Komponente ${i + 1} entfernen`} onPress={() => order.remove(i)} tooltip={false} data-testid="part-remove" /> : <span />}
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
      {errors[at] ? <p role="alert" data-field-label="Stückliste" className="mt-2 text-xs text-[var(--danger)]" data-testid="article-parts-error">{errors[at]}</p> : null}
      {parts.length ? (
        <div className="mt-4">
          <RadioGroup
            label="Verkaufspreis"
            inlineLabel
            value={v.partsPrice ?? 'calculated'}
            onChange={onPrice}
            isDisabled={ro}
            options={[
              { value: 'calculated', label: 'Aus den Teilen gerechnet' },
              { value: 'fixed', label: 'Fester Preis' },
            ]}
          />
        </div>
      ) : null}
    </>
  );
  if (card)
    return (
      <SectionCard title="Stückliste" icon={ListOrdered} onAdd={ro ? undefined : add} addLabel="Komponente hinzufügen">
        {children}
        {list}
        {after}
      </SectionCard>
    );
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <div role="group" aria-label="Stückliste" className="mt-3 border-t border-[var(--separator)] pt-3" data-testid="variant-parts">
      <div className="flex items-center justify-between gap-2">
        <button type="button" className="flex items-center gap-2 text-sm font-medium hover:text-[var(--accent)]" aria-expanded={open} onClick={() => setOpened(!open)} data-testid="variant-parts-toggle">
          <Chevron size={16} aria-hidden />
          Stückliste
          <span className="font-normal text-[var(--muted)]">
            {parts.length ? `${parts.length} ${parts.length === 1 ? 'Komponente' : 'Komponenten'}${sum.salesPrice == null ? '' : ` · ${currency} ${swissNumber(sum.salesPrice)}`}` : 'keine'}
          </span>
        </button>
        {ro ? null : <IconButton icon={Plus} size="sm" label="Komponente hinzufügen" onPress={add} data-testid="variant-parts-add" />}
      </div>
      {open ? <div className="mt-3">{list}</div> : null}
    </div>
  );
}
