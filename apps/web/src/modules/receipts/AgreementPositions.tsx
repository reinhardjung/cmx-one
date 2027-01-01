import { agreementPositionAmount, isAgreementArticle, type Agreement, type AgreementPosition, type Article } from '@cmx/contracts';
import { IconButton, NumberField, Plus, TextField } from '@cmx/core';
import { ArticleField, useArticles } from '../shared/fields';
import { PositionCard, usePositionOrder } from './PositionCard';

/** Artikel eines Vertrags (22.12.2026), Karten wie bei den Belegpositionen. Zur Auswahl stehen nur Abo-Artikel. */
export function AgreementPositions({ agreement, ro, errors, onChange, onAddBelow, onArticle }: {
  agreement: Pick<Agreement, 'interval' | 'freeMonths' | 'discountPercent' | 'positions'>;
  ro: boolean;
  errors: Record<string, string | undefined>;
  onChange: (next: AgreementPosition[]) => void;
  /** „+“ neben der Position: neuer Artikel direkt darunter */
  onAddBelow: (id: string) => void;
  onArticle: (p: AgreementPosition, articleId: string | null, article: Article | null) => void;
}) {
  const articles = useArticles();
  const { positions } = agreement;
  const order = usePositionOrder(positions, onChange);
  const setP = (id: string, patch: Partial<AgreementPosition>) => onChange(positions.map((x) => (x.id === id ? { ...x, ...patch } : x)));
  return (
    <>
      {errors.positions ? <p role="alert" data-field-label="Positionen" className="text-xs text-[var(--danger)] mb-3">{errors.positions}</p> : null}
      {!positions.length ? <p className="text-sm text-[var(--muted)]">Noch keine Positionen.</p> : null}
      <div className="space-y-3" data-testid="agreement-positions">
        <p className="sr-only" aria-live="polite">
          {order.announce}
        </p>
        {positions.map((p, i) => {
          const art = articles.find((a) => a.id === p.articleId);
          return (
            <PositionCard key={p.id} order={order} index={i} label="Artikel" ro={ro} testId="agreement-position" add={<IconButton icon={Plus} label={`Position unter Position ${i + 1} hinzufügen`} onPress={() => onAddBelow(p.id)} variant="outline" size="sm" data-testid="add-position-below" />}>
              <div className="grid gap-3 grid-cols-2 md:grid-cols-[minmax(0,2.2fr)_minmax(0,0.8fr)_minmax(0,1.1fr)_minmax(0,1fr)_minmax(0,1.1fr)] items-start">
                <ArticleField
                  label="Artikel (Abo)"
                  aria-label={`Position ${i + 1} Artikel (Abo)`}
                  className="col-span-2 md:col-span-1"
                  value={p.articleId}
                  filter={isAgreementArticle}
                  onChange={(v, a) => onArticle(p, v, a)}
                  error={errors[`positions.${i}.articleId`]}
                  disabled={ro}
                  testId="agreement-article"
                />
                <NumberField label="Menge" aria-label={`Position ${i + 1} Menge`} value={p.quantity} onChange={(v) => setP(p.id, { quantity: v ?? 0 })} error={errors[`positions.${i}.quantity`]} disabled={ro} data-testid="agreement-quantity" />
                <NumberField label="Preis pro Monat" aria-label={`Position ${i + 1} Preis pro Monat`} value={Math.round(p.monthlyPrice * 100) / 100} onChange={(v) => setP(p.id, { monthlyPrice: v ?? 0 })} error={errors[`positions.${i}.monthlyPrice`]} hint="ohne MWST, je Einheit" disabled={ro} data-testid="agreement-price" />
                <NumberField label="MWST %" aria-label={`Position ${i + 1} MWST %`} value={p.vatPercent} onChange={(v) => setP(p.id, { vatPercent: v })} error={errors[`positions.${i}.vatPercent`]} hint="leer = Satz des Artikels" disabled={ro} data-testid="agreement-vat" />
                <TextField label={agreement.interval === 'year' ? 'Gesamt pro Jahr' : 'Gesamt pro Monat'} aria-label={`Position ${i + 1} Gesamt`} value={agreementPositionAmount(agreement, p).toFixed(2)} onChange={() => undefined} readOnly disabled={ro} data-testid="agreement-position-total" />
                {/* wie bei Belegen: Titel von Hand ohne Artikel – und wenn der Rechnungstext vom Artikel abweicht (ältere Verträge) */}
                {!p.articleId || (art && p.title !== art.title) ? (
                  <TextField label="Titel" aria-label={`Position ${i + 1} Titel`} className="col-span-2 md:col-span-5" value={p.title} onChange={(v) => setP(p.id, { title: v })} error={errors[`positions.${i}.title`]} disabled={ro} data-testid="agreement-position-title" />
                ) : null}
              </div>
            </PositionCard>
          );
        })}
      </div>
    </>
  );
}
