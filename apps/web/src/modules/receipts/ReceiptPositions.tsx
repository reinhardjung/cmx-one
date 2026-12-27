import { positionTotal, type Article, type PositionKind, type ReceiptPosition, type Server } from '@cmx/contracts';
import { NumberField, SearchSelect, TextField, type PendingValue } from '@cmx/core';
import { LookupField, LookupLabel } from '../shared/fields';
import { useState, type ReactNode } from 'react';
import { PositionCard, usePositionOrder } from './PositionCard';
import { LightTextField } from '../shared/RichTextField';

/**
 * Belegpositionen wie im Original CMX One (core/ui ReceiptEditor): jede Position als eigene Karte „1 Artikel“,
 * „2 Abschnitt“, „3 Server“ mit beschrifteten Feldern und „Zusätzliche Notiz“. Reihenfolge per Ziehen am Symbol
 * oder per Tastatur (Symbol fokussieren, Pfeil hoch/runter). Ersetzt die kompakte Tabelle (G15/G17, Entscheid 06.12.2026).
 */
export const POSITION_CARD_LABEL: Record<PositionKind, string> = { article: 'Artikel', section: 'Abschnitt', server: 'Server', text: 'Text' };

const amountKind = (k: PositionKind) => k === 'article' || k === 'server';
/**
 * Rabatt (Issue 9, 20.12.2026): Zahl ohne Zusatz = Betrag („50“ = CHF 50.00), Zahl mit Prozentzeichen = Prozentsatz („10%“).
 */
const discountText = (p: Pick<ReceiptPosition, 'discountPercent' | 'discountAmount'>) =>
  p.discountAmount != null ? p.discountAmount.toFixed(2) : p.discountPercent != null ? `${p.discountPercent}%` : '';
const parseDiscount = (s: string): Pick<ReceiptPosition, 'discountPercent' | 'discountAmount'> => {
  const pct = s.includes('%');
  const t = s.replace(/%/g, '').replace(/'/g, '').trim().replace(',', '.');
  const n = t ? Number(t) : NaN;
  if (!Number.isFinite(n)) return { discountPercent: null, discountAmount: null };
  return pct ? { discountPercent: n, discountAmount: null } : { discountPercent: null, discountAmount: n };
};
const amountText = (n: number) => n.toFixed(2);

export function ReceiptPositions({
  positions,
  articles,
  servers,
  ro,
  errors,
  onChange,
  onVariant,
  addMenu,
  pending,
  setPending,
}: {
  positions: ReceiptPosition[];
  articles: Article[];
  servers: Server[];
  ro: boolean;
  errors: Record<string, string | undefined>;
  onChange: (next: ReceiptPosition[]) => void;
  /** Artikelnummer (Variante) gewählt: Bezeichnung, Preis, MWST und Belegtext aus Artikel/Variante übernehmen */
  onVariant: (p: ReceiptPosition, articleId: string | null, variantId: string | null) => void;
  /** dieselbe Auswahl wie das „+“ im Kartenkopf, fügt direkt unter der Position ein */
  addMenu: (after: { id: string; number: number }) => ReactNode;
  /** vorgemerkte neue Nachschlagewerte (z. B. neue Einheit), werden mit dem Beleg gespeichert */
  pending: PendingValue[];
  setPending: (p: PendingValue[]) => void;
}) {
  const order = usePositionOrder(positions, onChange);
  // Rabatt-Eingabe während der Bearbeitung unverändert anzeigen („10%“, „12.5“), erst beim Verlassen formatiert
  const [discDraft, setDiscDraft] = useState<{ id: string; text: string } | null>(null);
  const setP = (id: string, patch: Partial<ReceiptPosition>) => onChange(positions.map((x) => (x.id === id ? { ...x, ...patch } : x)));
  // Artikelnummern: alle Varianten mit Nummer, Beschreibung „Artikel · Variante“ wie im Original
  const variantOptions = articles.flatMap((a) =>
    a.variants.filter((v) => v.number.trim()).map((v) => ({ value: v.id, label: [v.number, a.title, v.name].filter(Boolean).join(' · '), articleId: a.id })),
  );

  if (!positions.length) return <p className="text-sm text-[var(--muted)]">Noch keine Positionen.</p>;
  return (
    <div className="space-y-3" data-testid="positions">
      <p className="sr-only" aria-live="polite">
        {order.announce}
      </p>
      {positions.map((p, i) => {
        const art = articles.find((a) => a.id === p.articleId);
        const variant = art?.variants.find((v) => v.id === p.variantId) ?? art?.variants.find((v) => v.isDefault) ?? art?.variants[0];
        const label = POSITION_CARD_LABEL[p.kind];
        const total = amountKind(p.kind) ? amountText(positionTotal(p)) : '';
        return (
          <PositionCard key={p.id} order={order} index={i} label={label} ro={ro} testId={`position-${p.kind}`} add={addMenu({ id: p.id, number: i + 1 })}>
            {!amountKind(p.kind) ? (
              <TextField label="Titel" aria-label={`Position ${i + 1} Titel`} value={p.title} onChange={(v) => setP(p.id, { title: v })} error={errors[`positions.${i}.title`]} disabled={ro} data-testid="position-title" />
            ) : (
              <div className="grid gap-3 grid-cols-2 md:grid-cols-[minmax(0,1.7fr)_minmax(0,0.8fr)_minmax(0,1fr)_minmax(0,1.1fr)_minmax(0,0.9fr)_minmax(0,1.1fr)] items-start">
                {p.kind === 'article' ? (
                  <SearchSelect
                    label="Artikelnummer"
                    aria-label={`Position ${i + 1} Artikelnummer`}
                    className="col-span-2 md:col-span-1"
                    value={p.variantId}
                    onChange={(vid) => onVariant(p, variantOptions.find((o) => o.value === vid)?.articleId ?? null, vid)}
                    options={variantOptions.map(({ value, label }) => ({ value, label }))}
                    displayLabel={(l) => l.split(' · ')[0] ?? l}
                    error={errors[`positions.${i}.variantId`] ?? errors[`positions.${i}.articleId`]}
                    isDisabled={ro}
                    data-testid="position-article-select"
                  />
                ) : (
                  <SearchSelect
                    label="Server"
                    aria-label={`Position ${i + 1} Server`}
                    className="col-span-2 md:col-span-1"
                    value={p.serverId}
                    onChange={(sid) => setP(p.id, { serverId: sid })}
                    options={servers.map((s) => ({ value: s.id, label: s.name }))}
                    error={errors[`positions.${i}.serverId`]}
                    isDisabled={ro}
                    data-testid="position-server-select"
                  />
                )}
                <NumberField label="Menge" aria-label={`Position ${i + 1} Menge`} value={p.quantity} onChange={(v) => setP(p.id, { quantity: v })} error={errors[`positions.${i}.quantity`]} disabled={ro} data-testid="position-quantity" />
                <LookupField
                  label={<LookupLabel type="article.unit">Einheit</LookupLabel>}
                  type="article.unit"
                  value={p.unitId ?? (p.kind === 'article' ? variant?.unitId ?? null : null)}
                  onChange={(v) => setP(p.id, { unitId: (v as string | null) ?? null })}
                  pending={pending}
                  setPending={setPending}
                  error={errors[`positions.${i}.unitId`]}
                  disabled={ro}
                  quiet
                  testId="position-unit"
                />
                <NumberField label="Einzelpreis" aria-label={`Position ${i + 1} Einzelpreis`} value={p.unitPrice} onChange={(v) => setP(p.id, { unitPrice: v })} error={errors[`positions.${i}.unitPrice`]} disabled={ro} data-testid="position-price" />
                <TextField
                  label="Rabatt"
                  aria-label={`Position ${i + 1} Rabatt`}
                  value={discDraft?.id === p.id ? discDraft.text : discountText(p)}
                  onChange={(v) => (setDiscDraft({ id: p.id, text: v }), setP(p.id, parseDiscount(v)))}
                  onBlur={() => setDiscDraft(null)}
                  error={errors[`positions.${i}.discountPercent`]}
                  disabled={ro}
                  inputMode="decimal"
                  data-testid="position-discount"
                />
                <TextField label="Gesamt" aria-label={`Position ${i + 1} Gesamt`} value={total} onChange={() => undefined} readOnly disabled={ro} data-testid="position-total" />
                {/* Freie Artikelposition ohne Artikelnummer: Bezeichnung von Hand */}
                {p.kind === 'article' && !p.articleId ? (
                  <TextField label="Titel" aria-label={`Position ${i + 1} Titel`} className="col-span-2 md:col-span-6" value={p.title} onChange={(v) => setP(p.id, { title: v })} error={errors[`positions.${i}.title`]} disabled={ro} data-testid="position-title" />
                ) : null}
                {errors[`positions.${i}.vatPercent`] ? <p role="alert" data-field-label={`Position ${i + 1} MWST`} className="col-span-2 md:col-span-6 text-xs text-[var(--danger)]">{errors[`positions.${i}.vatPercent`]}</p> : null}
              </div>
            )}
            {errors[`positions.${i}.service`] ? <p role="alert" data-field-label={`Position ${i + 1} Leistung`} className="mt-2 text-xs text-[var(--danger)]" data-testid="position-service-error">{errors[`positions.${i}.service`]}</p> : null}
            <LightTextField label="Zusätzliche Notiz" aria-label={`Position ${i + 1} zusätzliche Notiz`} className="mt-3" rows={2} value={p.note} onChange={(v) => setP(p.id, { note: v })} error={errors[`positions.${i}.note`]} disabled={ro} data-testid="position-note" />
          </PositionCard>
        );
      })}
    </div>
  );
}
