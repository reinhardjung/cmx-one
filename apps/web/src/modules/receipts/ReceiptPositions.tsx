import { isFreePosition, pickVariant, positionEdited, positionHasAmount, positionTotal, variantLabel, type Article, type ArticleVariant, type Instance, type PositionKind, type ReceiptPosition, type Server } from '@cmx/contracts';
import { Button, Dialog, NumberField, SearchSelect, SelectField, TextField } from '@cmx/core';
import { ArticleVariantSelect } from '../shared/ArticleVariantSelect';
import { useApp, useLookupLabel } from '../../app/context';
import { LookupLabel, useAddInTab } from '../shared/fields';
import { useState, type ReactNode } from 'react';
import { PositionParts } from './PositionParts';
import { PositionCard, usePositionOrder } from './PositionCard';
import { LightTextField } from '../shared/RichTextField';
import { RecordLabel } from '../shared/RecordLabel';

/**
 * Belegpositionen wie im Original CMX One (core/ui ReceiptEditor): jede Position als eigene Karte „1 Artikel“,
 * „2 Abschnitt“, „3 Server“ mit beschrifteten Feldern und „Zusätzliche Notiz“. Reihenfolge per Ziehen am Symbol
 * oder per Tastatur (Symbol fokussieren, Pfeil hoch/runter). Ersetzt die kompakte Tabelle (G15/G17, Entscheid 06.12.2026).
 */
export const POSITION_CARD_LABEL: Record<PositionKind, string> = { article: 'Artikel', section: 'Abschnitt', server: 'Server', instance: 'Instanz', text: 'Text' };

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
  instances,
  saved,
  pieceUnitId,
  ro,
  errors,
  onChange,
  onVariant,
  onSwitch,
  addMenu,
}: {
  positions: ReceiptPosition[];
  articles: Article[];
  servers: Server[];
  instances: Instance[];
  /** zuletzt gespeicherte Positionen: frühere freie Eingaben bleiben bearbeitbar */
  saved?: ReceiptPosition[];
  /** Einheit „Stück“ für Server und Instanzen */
  pieceUnitId: string | null;
  ro: boolean;
  errors: Record<string, string | undefined>;
  onChange: (next: ReceiptPosition[]) => void;
  /** Artikelnummer (Variante) gewählt: Bezeichnung, Preis, MWST und Belegtext aus Artikel/Variante übernehmen */
  onVariant: (p: ReceiptPosition, articleId: string | null, variantId: string | null) => void;
  /** andere Variante desselben Artikels (Regel 147); `keepPrice`: von Hand geänderten Preis behalten */
  onSwitch: (p: ReceiptPosition, a: Article, v: ArticleVariant, keepPrice: boolean) => void;
  /** dieselbe Auswahl wie das „+“ im Kartenkopf, fügt direkt unter der Position ein */
  addMenu: (after: { id: string; number: number }) => ReactNode;
}) {
  const order = usePositionOrder(positions, onChange);
  const addInTab = useAddInTab();
  const lookupLabel = useLookupLabel();
  // Rabatt-Eingabe während der Bearbeitung unverändert anzeigen („10%“, „12.5“), erst beim Verlassen formatiert
  const [discDraft, setDiscDraft] = useState<{ id: string; text: string } | null>(null);
  const [asking, setAsking] = useState<{ p: ReceiptPosition; a: Article; v: ArticleVariant } | null>(null);
  const switchTo = (p: ReceiptPosition, a: Article, variantId: string | null) => {
    const v = a.variants.find((x) => x.id === variantId);
    if (!v || v.id === p.variantId) return;
    if (positionEdited(p, pickVariant(a, p.variantId))) setAsking({ p, a, v });
    else onSwitch(p, a, v, false);
  };
  const answer = (keepPrice: boolean) => {
    if (asking) onSwitch(asking.p, asking.a, asking.v, keepPrice);
    setAsking(null);
  };
  const setP = (id: string, patch: Partial<ReceiptPosition>) => onChange(positions.map((x) => (x.id === id ? { ...x, ...patch } : x)));

  if (!positions.length) return <p className="text-sm text-[var(--muted)]">Noch keine Positionen.</p>;
  return (
    <div className="space-y-3" data-testid="positions">
      <p className="sr-only" aria-live="polite">
        {order.announce}
      </p>
      {positions.map((p, i) => {
        const art = articles.find((a) => a.id === p.articleId);
        const variant = art && pickVariant(art, p.variantId);
        const label = POSITION_CARD_LABEL[p.kind];
        const total = positionHasAmount(p.kind) ? amountText(positionTotal(p)) : '';
        return (
          <PositionCard key={p.id} order={order} index={i} label={label} ro={ro} testId={`position-${p.kind}`} add={addMenu({ id: p.id, number: i + 1 })}>
            {p.kind === 'section' || p.kind === 'text' ? (
              <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] items-start">
                <TemplateSelect kind={p.kind} index={i} title={p.title} note={p.note} onChange={(patch) => setP(p.id, patch)} action={addInTab(p.kind)} disabled={ro} />
                <TextField label="Titel" aria-label={`Position ${i + 1} Titel`} value={p.title} onChange={(v) => setP(p.id, { title: v })} error={errors[`positions.${i}.title`]} disabled={ro} data-testid="position-title" />
              </div>
            ) : (
              <div className="grid gap-3 grid-cols-2 md:grid-cols-[minmax(0,1.7fr)_minmax(0,0.8fr)_minmax(0,1fr)_minmax(0,1.1fr)_minmax(0,0.9fr)_minmax(0,1.1fr)] items-start">
                {p.kind === 'article' ? (
                  <ArticleVariantSelect
                    aria-label={`Position ${i + 1} Artikelnummer`}
                    className="col-span-2 md:col-span-1"
                    articles={articles}
                    value={p.variantId}
                    shownNumber={p.articleNumber}
                    onChange={(articleId, variantId) => (art && variantId && articleId === art.id ? switchTo(p, art, variantId) : onVariant(p, articleId, variantId))}
                    error={errors[`positions.${i}.variantId`] ?? errors[`positions.${i}.articleId`]}
                    disabled={ro}
                    testId="position-article-select"
                    action={addInTab('article')}
                  />
                ) : p.kind === 'instance' ? (
                  <SearchSelect
                    label={<RecordLabel kind="instance" id={p.instanceId}>Instanz</RecordLabel>}
                    aria-label={`Position ${i + 1} Instanz`}
                    className="col-span-2 md:col-span-1"
                    value={p.instanceId ?? null}
                    onChange={(iid) => setP(p.id, { instanceId: iid, unitId: pieceUnitId })}
                    options={instances.map((x) => ({ value: x.id, label: x.name, description: x.domain && x.domain !== x.name ? x.domain : undefined }))}
                    error={errors[`positions.${i}.instanceId`]}
                    isDisabled={ro}
                    action={addInTab('instance')}
                    strict
                    data-testid="position-instance-select"
                  />
                ) : (
                  <SearchSelect
                    label={<RecordLabel kind="server" id={p.serverId}>Server</RecordLabel>}
                    aria-label={`Position ${i + 1} Server`}
                    className="col-span-2 md:col-span-1"
                    value={p.serverId}
                    onChange={(sid) => setP(p.id, { serverId: sid, unitId: pieceUnitId })}
                    // der eigene CMX-Server wird nicht verkauft; in bestehenden Belegen bleibt er stehen
                    options={servers.filter((s) => !s.own || s.id === p.serverId).map((s) => ({ value: s.id, label: s.name }))}
                    error={errors[`positions.${i}.serverId`]}
                    isDisabled={ro}
                    action={addInTab('server')}
                    strict
                    data-testid="position-server-select"
                  />
                )}
                <NumberField label="Menge" aria-label={`Position ${i + 1} Menge`} value={p.quantity} onChange={(v) => setP(p.id, { quantity: v })} error={errors[`positions.${i}.quantity`]} disabled={ro} data-testid="position-quantity" />
                {/* Einheit kommt vom Artikel, bei Server und Instanz immer „Stück“ (27.12.2026) */}
                <TextField label="Einheit" aria-label={`Position ${i + 1} Einheit`} value={lookupLabel(p.unitId ?? (p.kind === 'article' ? variant?.unitId ?? null : null))} onChange={() => undefined} readOnly disabled={ro} error={errors[`positions.${i}.unitId`]} data-testid="position-unit" />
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
                {p.kind === 'article' && art && art.variants.length > 1 ? (
                  <SelectField
                    label="Variante"
                    aria-label={`Position ${i + 1} Variante`}
                    className="col-span-2 md:col-span-2"
                    required
                    value={variant?.id ?? null}
                    onChange={(v) => switchTo(p, art, v)}
                    options={art.variants.filter((v) => v.status !== 'discontinued' || v.id === variant?.id).map((v) => ({ value: v.id, label: variantLabel(v) || 'Variante' }))}
                    isDisabled={ro}
                    data-testid="position-variant"
                  />
                ) : null}
                {/* Verrechnete Leistung oder früher gespeicherte freie Position: Bezeichnung von Hand */}
                {p.kind === 'article' && !p.articleId && (!isFreePosition(p) || saved?.some((x) => x.id === p.id && isFreePosition(x))) ? (
                  <TextField label="Titel" aria-label={`Position ${i + 1} Titel`} className="col-span-2 md:col-span-6" value={p.title} onChange={(v) => setP(p.id, { title: v })} error={errors[`positions.${i}.title`]} disabled={ro} data-testid="position-title" />
                ) : null}
                {errors[`positions.${i}.vatPercent`] ? <p role="alert" data-field-label={`Position ${i + 1} MWST`} className="col-span-2 md:col-span-6 text-xs text-[var(--danger)]">{errors[`positions.${i}.vatPercent`]}</p> : null}
              </div>
            )}
            {p.parts?.length ? <PositionParts position={p} index={i} ro={ro} errors={errors} onChange={(patch) => setP(p.id, patch)} /> : null}
            {errors[`positions.${i}.service`] ? <p role="alert" data-field-label={`Position ${i + 1} Leistung`} className="mt-2 text-xs text-[var(--danger)]" data-testid="position-service-error">{errors[`positions.${i}.service`]}</p> : null}
            <LightTextField label="Zusätzliche Notiz" aria-label={`Position ${i + 1} zusätzliche Notiz`} className="mt-3" rows={2} value={p.note} onChange={(v) => setP(p.id, { note: v })} error={errors[`positions.${i}.note`]} disabled={ro} data-testid="position-note" />
          </PositionCard>
        );
      })}
      <Dialog
        open={!!asking}
        onClose={() => setAsking(null)}
        title="Preis der neuen Variante übernehmen?"
        size="md"
        testId="variant-switch"
        footer={
          <>
            <Button onPress={() => setAsking(null)}>Abbrechen</Button>
            <Button onPress={() => answer(true)} data-testid="variant-switch-keep">
              Behalten
            </Button>
            <Button variant="primary" onPress={() => answer(false)} data-testid="variant-switch-take">
              Neu übernehmen
            </Button>
          </>
        }
      >
        <p className="text-sm">
          Preis oder Mengen dieser Position wurden von Hand geändert. «Behalten» lässt den Einzelpreis stehen. Die Stückliste kommt in beiden Fällen von der neuen Variante, geänderte Mengen gehen verloren.
        </p>
      </Dialog>
    </div>
  );
}

/**
 * Vorlage für Text und Abschnitt aus den Nachschlagetabellen (27.12.2026): Titel und Notiz werden in die Position kopiert
 * und bleiben dort frei änderbar. Gemerkt wird nur der Text, spätere Änderungen an der Vorlage wirken nicht auf den Beleg.
 */
function TemplateSelect({ kind, index, title, note, onChange, action, disabled }: { kind: 'section' | 'text'; index: number; title: string; note: string; onChange: (patch: Partial<ReceiptPosition>) => void; action?: { label: string; onAction: (query: string) => void }; disabled: boolean }) {
  const { lookups } = useApp();
  const type = kind === 'section' ? ('receipt.section' as const) : ('receipt.text' as const);
  const label = POSITION_CARD_LABEL[kind];
  const templates = lookups.filter((l) => l.type === type && l.active).sort((a, b) => a.sortOrder - b.sortOrder || a.label.localeCompare(b.label, 'de-CH'));
  const current = templates.find((l) => l.label === title.trim());
  const noteOf = (l: (typeof templates)[number] | undefined) => l?.description ?? '';
  return (
    <SearchSelect
      label={<LookupLabel type={type}>{label}</LookupLabel>}
      aria-label={`Position ${index + 1} ${label}`}
      value={current?.id ?? null}
      onChange={(id) => {
        const next = templates.find((l) => l.id === id);
        // die Notiz der bisherigen Vorlage geht mit ihr, eigener Text bleibt
        onChange({ title: next?.label ?? '', note: noteOf(next) || (current && note === noteOf(current) ? '' : note) });
      }}
      options={templates.map((l) => ({ value: l.id, label: l.label }))}
      isDisabled={disabled}
      action={action}
      strict
      data-testid={`position-${kind}-select`}
    />
  );
}
