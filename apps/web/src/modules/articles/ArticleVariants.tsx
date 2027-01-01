import { duplicateVariant, hasParts, newArticleVariant, NUMBER_LOCKED_TEXT, partArticleIds, variantLabel, variantName, variantPrices, variantWithParts, type Article, type ArticleInput, type ArticleStructure, type ArticleVariant, type BookingPerson, type Id, type LookupType, type PartsPrice, type VariantStatus, VARIANT_STATUS_TEXT } from '@cmx/contracts';
import { Checkbox, ConfirmDialog, Copy, FormGrid, IconButton, Layers, newId, NumberField, Package, Plus, RadioGroup, SectionCard, SelectField, SubCard, TextField } from '@cmx/core';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useApp } from '../../app/context';
import { useRoute } from '../../app/router';
import { LookupField, LookupLabelField } from '../shared/fields';
import { LightTextField } from '../shared/RichTextField';
import { VariantBookingPeople } from './ArticleBooking';
import { ArticleParts, type PartArticles } from './ArticleParts';

export const VARIANT_STATUS: { value: VariantStatus; label: string; tone: 'success' | 'warning' | 'danger' | 'neutral' }[] = [
  { value: 'available', label: VARIANT_STATUS_TEXT.available, tone: 'success' },
  { value: 'limited', label: VARIANT_STATUS_TEXT.limited, tone: 'warning' },
  { value: 'unavailable', label: VARIANT_STATUS_TEXT.unavailable, tone: 'danger' },
  { value: 'discontinued', label: VARIANT_STATUS_TEXT.discontinued, tone: 'neutral' },
];
export const NUMBER_PLACEHOLDER = 'wird automatisch vergeben';

type Draft = Pick<ArticleInput, 'number' | 'currency' | 'structure' | 'variants' | 'active'>;
interface Props {
  record: Article | null;
  draft: Draft;
  set: (p: Partial<Draft>) => void;
  units: { id: Id }[];
  articles: PartArticles;
  /** Dienstleistung mit Termin (Regel 190): wer sie anbietet */
  booking?: { people: BookingPerson[]; general: string[] };
  /** Komponente, die hier entfernt werden soll (?part=…) mit dem Weg zurück */
  removing?: { id: Id; title: string; href: string };
  /** Variante, bei der die Ansicht beginnt (Klick in der Artikelliste) */
  openAt?: Id | null;
  errors: Record<string, string | undefined>;
  ro: boolean;
}

type Numbers = Pick<Draft, 'number' | 'variants'>;
/**
 * Bei einer Variante gilt eine Nummer für beide (Regel 147): Hauptartikelnummer und Artikel-Nummer der Variante laufen mit.
 * Nicht, wenn sie schon verschieden gespeichert sind (z. B. nach dem Löschen der übrigen Varianten) oder die Variante neu ist.
 */
export function oneNumber(d: Pick<Draft, 'variants'>, record: Pick<Article, 'number' | 'variants'> | null): boolean {
  if (d.variants.length !== 1) return false;
  const saved = record?.variants.find((v) => v.id === d.variants[0]!.id);
  return !record || (!!saved && (!saved.number || saved.number === record.number));
}
/** Hauptartikelnummer setzen */
export const withNumber = (d: Numbers, number: string, record: Article | null): Partial<Draft> => (oneNumber(d, record) ? { number, variants: d.variants.map((v) => ({ ...v, number })) } : { number });

/** Beim Wechsel zu «Mit Stückliste» fällt weg, was es dort nicht gibt */
const losesInput = (vs: ArticleVariant[]): boolean => vs.length > 1 || vs.some((v) => !!(v.name.trim() || v.size || v.color) || v.quantity != null || (!hasParts(v) && (v.purchasePrice != null || v.effort != null)));

/** Aufbau, Varianten und Stücklisten eines Artikels (Regel 147) */
export function ArticleStructureCards(p: Props) {
  const { record, draft: d, set, units, articles, removing, openAt, errors, ro } = p;
  const [ask, setAsk] = useState(false);
  const focus = useRef<Id | null>(null);
  const variants = d.variants;
  // Link auf eine bestimmte Variante (`?variant=`, z. B. aus der Liste der Netzscans)
  const linked = useRoute().params.get('variant');
  useEffect(() => {
    const card = linked && variants.length > 1 ? document.querySelector<HTMLElement>(`[data-variant-id="${CSS.escape(linked)}"]`) : null;
    if (!card) return;
    card.style.scrollMarginTop = `${document.querySelector('[data-testid="editor-title"]')?.closest<HTMLElement>('.sticky')?.offsetHeight ?? 0}px`;
    card.scrollIntoView({ block: 'start' });
    // nur beim Öffnen, nicht bei jeder Änderung
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linked]);
  const structure = d.structure ?? 'variants';
  useEffect(() => {
    if (!focus.current) return;
    document.querySelector<HTMLInputElement>(`[data-variant-id="${focus.current}"] [data-testid="variant-name"]`)?.focus();
    focus.current = null;
  }, [variants]);
  // aus der Artikelliste (?variant=…): die Ansicht beginnt bei dieser Variante
  useEffect(() => {
    if (openAt) document.querySelector(`[data-variant-id="${openAt}"]`)?.scrollIntoView({ block: 'start' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openAt]);

  // „Ausgelaufen“ bei der Standardvariante deaktiviert den Artikel (kein zweiter Status in der Kopfzeile, 15.12.2026)
  const setV = (vid: Id, patch: Partial<ArticleVariant>) => {
    const next = variants.map((v) => (v.id === vid ? { ...v, ...patch } : v));
    set({ variants: next, ...(patch.status && next.find((v) => v.isDefault)?.id === vid ? { active: patch.status !== 'discontinued' } : {}) });
  };
  // EK, Aufwand und gerechneter VK folgen aus der Stückliste
  const priced = (v: ArticleVariant, patch: Partial<ArticleVariant>) => setV(v.id, variantWithParts({ ...v, ...patch }, articles.byId));
  const setPrice = (v: ArticleVariant, partsPrice: PartsPrice) => {
    // zurück zum festen Preis: der gespeicherte von Hand erfasste Preis gilt wieder
    const saved = record?.variants.find((x) => x.id === v.id);
    priced(v, { partsPrice, ...(partsPrice === 'fixed' && saved && !(hasParts(saved) && saved.partsPrice !== 'fixed') ? { salesPrice: saved.salesPrice } : {}) });
  };
  const insertAfter = (at: number, v: ArticleVariant) => {
    // ab zwei Varianten wird durchgezählt; die erste gibt die Hauptnummer ab (gespeicherte Artikel: beim Speichern)
    const before = !record && variants.length === 1 ? variants.map((x) => (x.number === d.number ? { ...x, number: '' } : x)) : variants;
    focus.current = v.id;
    set({ variants: [...before.slice(0, at + 1), v, ...before.slice(at + 1)] });
  };
  const addBelow = (i: number) => insertAfter(i, newArticleVariant(newId(), { isDefault: !variants.length, unitId: variants[i]?.unitId ?? units[0]?.id ?? null }));
  const duplicate = (i: number) => insertAfter(i, duplicateVariant(variants[i]!, variantName(variants[i]!), newId));
  const remove = (v: ArticleVariant) => {
    // fällt die Standardvariante weg, wird die erste verbleibende Standard
    const rest = variants.filter((x) => x.id !== v.id).map((x, i) => ({ ...x, isDefault: v.isDefault ? i === 0 : x.isDefault }));
    if (!oneNumber({ variants: rest }, record)) return set({ variants: rest });
    // wieder eine Nummer für beide: eine an der Variante geänderte gilt, sonst die Hauptnummer
    const [only] = rest;
    const own = only!.number && only!.number !== record?.variants.find((x) => x.id === only!.id)?.number;
    const number = own ? only!.number : d.number;
    set({ number, variants: [{ ...only!, number }] });
  };

  const toParts = () => {
    setAsk(false);
    const first = variants[0]!;
    // Nummer, Einheit und fester Preis der ersten Variante bleiben
    const keep = newArticleVariant(first.id, { number: variants.length > 1 ? d.number : first.number, unitId: first.unitId, status: first.status, salesPrice: first.salesPrice, parts: first.parts ?? [], partsPrice: hasParts(first) ? first.partsPrice : first.salesPrice == null ? 'calculated' : 'fixed', receiptDescription: first.receiptDescription, onlineShop: first.onlineShop });
    set({ structure: 'parts', active: first.status !== 'discontinued', variants: [variantWithParts(keep, articles.byId)] });
  };
  const choose = (s: ArticleStructure) => (s === structure ? undefined : s === 'variants' ? set({ structure: s }) : losesInput(variants) ? setAsk(true) : toParts());

  const partsOf = (v: ArticleVariant, i: number, card = false, children?: ReactNode, after?: ReactNode) => (
    <ArticleParts id={record?.id ?? null} currency={d.currency} variant={v} index={i} articles={articles} onParts={(parts) => priced(v, { parts })} onPrice={(x) => setPrice(v, x)} removing={removing?.id} errors={errors} ro={ro} card={card} after={after}>
      {children}
    </ArticleParts>
  );
  const note = removing ? <RemovingNote removing={removing} saved={!!record && !partArticleIds(record).includes(removing.id) && !record.variants.some((v) => v.parts?.some((x) => x.variantId === removing.id))} /> : null;
  const [only] = variants;

  return (
    <>
      {!record ? (
        <RadioGroup
          label="Aufbau"
          variant="tabs"
          value={structure}
          onChange={choose}
          isDisabled={ro}
          options={[
            { value: 'variants', label: 'Mit Varianten' },
            { value: 'parts', label: 'Mit Stückliste' },
          ]}
          data-testid="article-structure"
        />
      ) : null}
      <ConfirmDialog
        open={ask}
        title="Zu «Mit Stückliste» wechseln?"
        message={`${variants.length > 1 ? 'Die weiteren Varianten, Bezeichnungen' : 'Bezeichnung'}, Grösse, Farbe, Menge und von Hand erfasster EK und Aufwand gehen dabei verloren. Nummer, Einheit und Verkaufspreis ${variants.length > 1 ? 'der ersten Variante ' : ''}bleiben.`}
        confirmLabel="Wechseln"
        onClose={() => setAsk(false)}
        onConfirm={toParts}
      />
      {structure === 'parts' && only ? (
        partsOf(
          only,
          0,
          true,
          <div className="mb-4">
            {note}
            <FormGrid cols={3}>
              <LookupField label="Einheit" type="article.unit" value={only.unitId} onChange={(x) => setV(only.id, { unitId: x as string | null })} error={errors['variants.0.unitId']} disabled={ro} />
              <NumberField label="VK" aria-label="Verkaufspreis (VK)" value={only.salesPrice} onChange={(x) => setV(only.id, { salesPrice: x })} error={errors['variants.0.salesPrice']} disabled={ro} readOnly={hasParts(only) && only.partsPrice !== 'fixed'} data-testid="variant-vk" />
              <StatusField v={only} i={0} setV={setV} errors={errors} ro={ro} />
            </FormGrid>
          </div>,
          <div className="mt-4 border-t border-[var(--separator)] pt-4">
            <LightTextField label="Text auf dem Beleg" rows={2} value={only.receiptDescription} onChange={(x) => setV(only.id, { receiptDescription: x })} error={errors['variants.0.receiptDescription']} disabled={ro} data-testid="variant-description" />
            <div className="mt-3">
              <Checkbox label="Online-Shop" checked={only.onlineShop} onChange={(x) => setV(only.id, { onlineShop: x })} isDisabled={ro} />
            </div>
          </div>,
        )
      ) : (
        <SectionCard title="Varianten" icon={Layers} onAdd={ro ? undefined : () => addBelow(variants.length - 1)} addLabel="Variante hinzufügen">
          {note}
          <div className="space-y-3">
            {variants.map((v, i) => (
              <div key={v.id} data-variant-id={v.id} className="scroll-mt-24">
                <SubCard
                  title={variantLabel(v) || 'Variante'}
                  icon={Package}
                  isDefault={v.isDefault}
                  actions={ro ? undefined : <IconButton icon={Plus} label={`Variante unter ${variantLabel(v) || `Variante ${i + 1}`} hinzufügen`} onPress={() => addBelow(i)} variant="outline" size="sm" data-testid="variant-add-below" />}
                  trailing={ro ? undefined : <IconButton icon={Copy} size="sm" label="Variante duplizieren" onPress={() => duplicate(i)} data-testid="variant-duplicate" />}
                  onRemove={ro || variants.length < 2 ? undefined : () => remove(v)}
                  removeLabel="Variante entfernen"
                  testId="variant-card"
                >
                  <VariantFields {...p} v={v} i={i} setV={setV} />
                  {partsOf(v, i)}
                </SubCard>
              </div>
            ))}
          </div>
          {errors.variants || errors.structure ? <p role="alert" data-field-label="Varianten" className="mt-2 text-xs text-[var(--danger)]">{errors.variants ?? errors.structure}</p> : null}
        </SectionCard>
      )}
    </>
  );
}

type SetV = (id: Id, patch: Partial<ArticleVariant>) => void;

const StatusField = ({ v, i, setV, errors, ro }: { v: ArticleVariant; i: number; setV: SetV; errors: Props['errors']; ro: boolean }) => (
  <SelectField label="Status" required value={v.status} onChange={(x) => x && setV(v.id, { status: x })} options={VARIANT_STATUS} error={errors[`variants.${i}.status`]} isDisabled={ro} />
);

/** Original CMX One (kompakte Varianten): Menge, Einheit, EK, Aufwand / VK, SK, DB, Marge, Status; darüber Bezeichnung und Nummer */
function VariantFields({ record, draft: d, set, errors, ro, booking, v, i, setV }: Props & { v: ArticleVariant; i: number; setV: SetV }) {
  const { lookups } = useApp();
  const hasValues = (t: LookupType) => lookups.some((l) => l.type === t && l.active);
  const fe = (f: string) => errors[`variants.${i}.${f}`];
  const composite = hasParts(v);
  const { cost, contribution, margin } = variantPrices(v);
  const fmtPrice = (n: number | null) => (n == null ? '' : n.toFixed(2));
  /** Altversion: VK wird mit EK + Aufwand vorbelegt, solange er nicht manuell abweicht. */
  const setCost = (p: Partial<ArticleVariant>) => {
    const next = variantPrices({ ...v, ...p }).cost;
    setV(v.id, { ...p, costPrice: next, ...(v.salesPrice == null || v.salesPrice === cost ? { salesPrice: next } : {}) });
  };
  const locked = !!record?.numberLocked && !!record.variants.find((x) => x.id === v.id)?.number;
  return (
    <>
      <div className="grid gap-3 mb-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] items-start">
        <TextField label="Bezeichnung" required={d.variants.length > 1} placeholder="z. B. M oder Pro" value={v.name} onChange={(x) => setV(v.id, { name: x })} error={fe('name')} disabled={ro} data-testid="variant-name" />
        <TextField label="Artikel-Nummer" placeholder={NUMBER_PLACEHOLDER} value={v.number} onChange={(x) => (oneNumber(d, record) ? set(withNumber(d, x, record)) : setV(v.id, { number: x }))} error={fe('number')} hint={locked ? NUMBER_LOCKED_TEXT : undefined} disabled={ro || locked} data-testid="variant-number" />
      </div>
      <FormGrid cols={5}>
        <NumberField label="Menge" value={v.quantity} onChange={(x) => setV(v.id, { quantity: x })} error={fe('quantity')} disabled={ro} />
        <LookupField label="Einheit" type="article.unit" value={v.unitId} onChange={(x) => setV(v.id, { unitId: x as string | null })} error={fe('unitId')} disabled={ro} />
        <NumberField label="EK" aria-label="Einkaufspreis (EK)" value={v.purchasePrice} onChange={(x) => setCost({ purchasePrice: x })} error={fe('purchasePrice')} disabled={ro} readOnly={composite} data-testid="variant-ek" />
        <NumberField label="Aufwand" value={v.effort} onChange={(x) => setCost({ effort: x })} error={fe('effort')} disabled={ro} readOnly={composite} data-testid="variant-effort" />
        <NumberField label="VK" aria-label="Verkaufspreis (VK)" value={v.salesPrice} onChange={(x) => setV(v.id, { salesPrice: x })} error={fe('salesPrice')} disabled={ro} readOnly={composite && v.partsPrice !== 'fixed'} data-testid="variant-vk" />
        <TextField label="SK" aria-label="Selbstkosten (SK = EK + Aufwand)" value={fmtPrice(cost)} onChange={() => undefined} readOnly data-testid="variant-sk" />
        <TextField label="DB" aria-label="Deckungsbeitrag (DB = VK − SK)" value={fmtPrice(contribution)} onChange={() => undefined} readOnly data-testid="variant-db" />
        <TextField label="Marge" aria-label="Marge in % vom Verkaufspreis" value={margin == null ? '' : `${margin.toFixed(1)} %`} onChange={() => undefined} readOnly data-testid="variant-margin" />
        <StatusField v={v} i={i} setV={setV} errors={errors} ro={ro} />
        {/* Grösse/Farbe nur, wenn die Nachschlagetabellen genutzt werden (Original: nicht kompakte Varianten) */}
        {hasValues('article.size') || v.size ? <LookupLabelField label="Grösse" type="article.size" value={v.size} onChange={(x) => setV(v.id, { size: x })} error={fe('size')} disabled={ro} placeholder="" testId="variant-size" /> : null}
        {hasValues('article.color') || v.color ? <LookupLabelField label="Farbe" type="article.color" value={v.color} onChange={(x) => setV(v.id, { color: x })} error={fe('color')} disabled={ro} placeholder="" testId="variant-color" /> : null}
      </FormGrid>
      {/* «Bezeichnung» heisst neu der Name der Variante; dieser Text kommt als Notiz in die Belegposition */}
      <LightTextField label="Text auf dem Beleg" className="mt-3" rows={3} value={v.receiptDescription} onChange={(x) => setV(v.id, { receiptDescription: x })} error={fe('receiptDescription')} disabled={ro} data-testid="variant-description" />
      {booking && d.variants.length > 1 ? <VariantBookingPeople variant={v} people={booking.people} general={booking.general} onChange={(bookingUsers) => setV(v.id, { bookingUsers })} disabled={ro} /> : null}
      <div className="mt-3 flex gap-4">
        <Checkbox label="Online-Shop" checked={v.onlineShop} onChange={(x) => setV(v.id, { onlineShop: x })} isDisabled={ro} />
        {!v.isDefault && !ro ? <Checkbox label="Standardvariante" checked={false} onChange={() => set({ variants: d.variants.map((x) => ({ ...x, isDefault: x.id === v.id })) })} /> : null}
      </div>
    </>
  );
}

/** Vom gesperrten Löschen her: Diese Komponente hier entfernen, danach zurück zum Artikel */
function RemovingNote({ removing: { title, href }, saved }: { removing: NonNullable<Props['removing']>; saved: boolean }) {
  const note = useRef<HTMLParagraphElement>(null);
  // einmal zur Karte rollen, sobald der Hinweis steht
  useEffect(() => {
    note.current?.scrollIntoView({ block: 'center' });
  }, [title]);
  return (
    <p ref={note} role="status" className="mb-3 text-sm" data-testid="part-removing">
      {saved ? `«${title}» ist hier entfernt. ` : `«${title}» lässt sich erst löschen, wenn der Artikel hier entfernt und gespeichert ist. `}
      <a href={href} className="text-[var(--accent)] hover:underline" data-testid="part-removing-back">
        Zurück zu «{title}»
      </a>
    </p>
  );
}
