import { sourceHref } from './source-href';
import { ARTICLE_BILLING_TEXT, ARTICLE_BILLING_UNIT_TEXT, ARTICLE_BILLING_UNITS, normalizeArticleBilling, type ArticleBilling, DEFAULT_VAT_PERCENT, defaultVariant, richTextToPlain, moduleDefaultCurrency, swissNumber, variantPrices, hasParts, variantsWithParts, type PartsPrice, type Article, type ArticleInput, type ArticleSupplier, type ArticleVariant, type VariantStatus, type LookupType } from '@cmx/contracts';
import {
  ActionMenu,
  EditorHeader,
  ErrorState,
  ForbiddenState,
  FormGrid,
  IconButton,
  LoadingState,
  newId,
  notify,
  NumberField,
  RadioGroup,
  SectionCard,
  SelectField,
  StatusChip,
  SubCard,
  TextField,
  Checkbox,
  Truck,
  Package,
  Receipt,
  type ColumnDef,
  Users, Database, FileText, Layers, Tags, Send, labelOptions, Button, Eye, QrCode,
} from '@cmx/core';
import { useApp, useCan, useLookupLabel, useLookups } from '../../app/context';
import { href, navigate, useRoute } from '../../app/router';
import { NotesCard } from '../shared/NotesCard';
import { ContactField, CustomFieldsCard, invalidateArticleCache, LookupField, LookupLabelField, NumberLookupField, useArticles, useContactOptions, useCurrencyOptions, UserField, useCurrencyFilterOptions } from '../shared/fields';
import { LightTextField, RichTextField } from '../shared/RichTextField';
import { RecordFiles } from '../shared/RecordFiles';
import { ResourceListPage } from '../shared/ResourceListPage';
import { ArticleParts, usePartArticles } from './ArticleParts';
import { usePartInUse } from './PartInUse';
import { ArticleImage } from './ArticleImage';
import { errorMessage, useDashboardTiles } from '../../app/hooks';
import { useState } from 'react';
import { DashboardMenu } from '../shared/DashboardMenu';
import { ARTICLE_DASHBOARD_TILES, ArticleDashboard } from './ArticleDashboard';
import { useEditor } from '../shared/useEditor';
import { EditorActions } from '../shared/EditorActions';
import { ArticlePageCard, ArticleStickerDialog, customerView, useArticlePages } from './ArticlePage';
import { listAll } from '../shared/DataBackup';
import { AsideCard, EditorAside } from '../shared/EditorAside';

export const VARIANT_STATUS: { value: VariantStatus; label: string; tone: 'success' | 'warning' | 'danger' | 'neutral' }[] = [
  { value: 'available', label: 'Lieferbar', tone: 'success' },
  { value: 'limited', label: 'Begrenzt lieferbar', tone: 'warning' },
  { value: 'unavailable', label: 'Nicht lieferbar', tone: 'danger' },
  { value: 'discontinued', label: 'Ausgelaufen', tone: 'neutral' },
];

export function ArticlesList({ shopOnly }: { shopOnly?: boolean }) {
  const { api } = useApp();
  const can = useCan();
  const dash = useDashboardTiles('articles', ARTICLE_DASHBOARD_TILES);
  const route = useRoute();
  const mod = route.params.get('module') ?? 'business';
  const lookupLabel = useLookupLabel();
  // Vorschlagsauswahl in den Spaltenfiltern (Entscheid 14.12.2026)
  const brandOptions = useLookups('article.brand').map((l) => ({ value: l.id, label: l.label }));
  const categoryOptions = useLookups('article.category').map((l) => ({ value: l.id, label: l.label }));
  const currencyOptions = useCurrencyFilterOptions('articles');
  const skuOptions = [...new Set(useArticles().flatMap((a) => [a.number, ...a.variants.map((v) => v.number)]).filter(Boolean))]
    .sort((x, y) => x.localeCompare(y, 'de-CH'))
    .map((n) => ({ value: n, label: n }));
  const contacts = useContactOptions((c) => c.kind === 'organization' || c.kind === 'person');
  const supplierNames = (a: Article) => a.suppliers.map((s) => contacts.find((c) => c.value === s.supplierContactId)?.label ?? '').filter(Boolean).join(', ');
  const money = (n: number | null | undefined) => (n == null ? '–' : swissNumber(Math.round(n * 100) / 100, 2));
  // Standard (Regel 119, 22.12.2026): Titel, Varianten-SKU, Art, Marke, Kategorien, Status, EK, VK (kurz und schmal, 27.12.2026); weitere über die Spaltenauswahl
  const [tick, setTick] = useState(0);
  const [stickers, setStickers] = useState<Article[] | null>(null);
  const inUse = usePartInUse(mod);
  const setStatus = async (a: Article, status: VariantStatus) => {
    try {
      const { id: _id, version, createdAt: _c, updatedAt: _u, createdBy: _cb, updatedBy: _ub, deletedAt: _d, archived: _ar, ...rest } = a;
      const variants = a.variants.map((v) => (v.isDefault ? { ...v, status } : v));
      await api.articles.save({ id: a.id, expectedVersion: version, data: { ...rest, variants, active: status !== 'discontinued' } as never });
      invalidateArticleCache();
      setTick((t) => t + 1);
      notify.success('Status geändert', `${a.title}: ${VARIANT_STATUS.find((x) => x.value === status)?.label}`);
    } catch (e) {
      notify.error('Status nicht geändert', errorMessage(e));
    }
  };
  const columns: ColumnDef<Article>[] = [
    { key: 'title', label: 'Titel', width: 240, primary: true, render: (a) => a.title },
    { key: 'number', label: 'Varianten-SKU', width: 170, filter: 'suggest', filterOptions: skuOptions, render: (a) => a.variants.map((v) => v.number).filter(Boolean).join(', ') || a.number },
    { key: 'kind', label: 'Art', width: 130, filter: 'suggest', filterOptions: labelOptions(['Produkt', 'Dienstleistung']), render: (a) => (a.kind === 'product' ? 'Produkt' : 'Dienstleistung') },
    { key: 'brand', label: 'Marke', width: 150, filter: 'suggest', filterOptions: brandOptions, render: (a) => lookupLabel(a.brandId) },
    { key: 'category', label: 'Kategorien', width: 190, filter: 'suggest', filterOptions: categoryOptions, render: (a) => a.categoryIds.map(lookupLabel).join(', ') },
    {
      key: 'status',
      label: 'Status',
      width: 170,
      filter: 'none',
      sortable: false,
      // ein Status je Artikel (Lieferstatus der Standardvariante), direkt in der Liste änderbar (15.12.2026)
      render: (a) => {
        const v = defaultVariant(a);
        const st = VARIANT_STATUS.find((x) => x.value === (a.active ? v?.status : 'discontinued'));
        const chip = st ? <StatusChip tone={st.tone} dot>{st.label}</StatusChip> : <span className="text-[var(--muted)]">–</span>;
        if (!v || !can('articles.write')) return chip;
        return (
          <span onClick={(e) => e.stopPropagation()} className="inline-flex">
            <ActionMenu
              label={`Status von „${a.title}“ ändern`}
              trigger={<span className="inline-flex items-center">{chip}</span>}
              triggerClassName="inline-flex items-center rounded-lg px-1 py-0.5 hover:bg-[var(--default)] cursor-pointer"
              testId="article-status-menu"
              actions={VARIANT_STATUS.map((x) => ({ key: x.value, label: x.label, isDisabled: x.value === st?.value, onAction: () => void setStatus(a, x.value) }))}
            />
          </span>
        );
      },
    },
    { key: 'currency', label: 'Währung', width: 100, defaultVisible: false, filter: 'suggest', filterOptions: currencyOptions, render: (a) => a.currency },
    { key: 'purchase', label: 'EK', width: 96, filter: 'none', sortable: false, amount: true, render: (a) => money(defaultVariant(a)?.purchasePrice) },
    { key: 'price', label: 'VK', width: 96, filter: 'none', sortable: false, amount: true, render: (a) => money(defaultVariant(a)?.salesPrice) },
    { key: 'cost', label: 'Kosten', width: 120, filter: 'none', sortable: false, amount: true, defaultVisible: false, render: (a) => { const v = defaultVariant(a); return money(v ? variantPrices(v).cost : null); } },
    { key: 'contribution', label: 'Deckungsbeitrag', width: 150, filter: 'none', sortable: false, amount: true, defaultVisible: false, render: (a) => { const v = defaultVariant(a); return money(v ? variantPrices(v).contribution : null); } },
    { key: 'margin', label: 'Marge', width: 110, filter: 'none', sortable: false, defaultVisible: false, render: (a) => { const m = (() => { const v = defaultVariant(a); return v ? variantPrices(v).margin : null; })(); return m == null ? '–' : `${m.toFixed(1)} %`; } },
    { key: 'unit', label: 'Einheit', width: 110, filter: 'none', sortable: false, defaultVisible: false, render: (a) => lookupLabel(defaultVariant(a)?.unitId) },
    { key: 'supplier', label: 'Lieferant', width: 200, defaultVisible: false, render: (a) => supplierNames(a) },
    { key: 'notes', label: 'Notizen', width: 280, defaultVisible: false, render: (a) => <span className="line-clamp-1">{richTextToPlain(a.description)}</span> },
    { key: 'shop', label: 'Online-Shop', width: 120, filter: 'none', sortable: false, defaultVisible: !!shopOnly, render: (a) => (a.variants.some((v) => v.onlineShop) ? <StatusChip tone="success">im Shop</StatusChip> : '–') },
  ];
  return (
    <>
    <ResourceListPage<Article>
      listKey={shopOnly ? 'shop-articles' : 'articles'}
      pageKey="articles"
      perm="articles"
      entity="article"
      backup="articles"
      stockColumnHidden
      service={api.articles}
      columns={columns}
      rowLabel={(a) => a.title}
      defaultSort={{ field: 'title', direction: 'asc' }}
      onOpen={(a) => navigate(href(`articles/${a.id}`, mod))}
      onNew={() => navigate(href('articles/new', mod))}
      onRemoveFailed={inUse.onRemoveFailed}
      reloadKey={tick}
      above={shopOnly || !dash.any ? undefined : (ctx) => <ArticleDashboard reloadKey={ctx.reloadKey} show={dash.show} hide={dash.hide} />}
      headerIcon={shopOnly ? undefined : <DashboardMenu d={dash} />}
      extraRowActions={(a) => [{ key: 'sticker', label: 'QR-Aufkleber drucken', icon: QrCode, onAction: () => setStickers([a]) }]}
      toolbarStart={({ selected }) =>
        selected.length ? (
          <Button
            size="sm"
            variant="ghost"
            icon={QrCode}
            data-testid="articles-print-stickers"
            onPress={() => void listAll(api.articles, {}).then((all) => setStickers(all.filter((a) => selected.includes(a.id))), (e) => notify.error('Artikel nicht geladen', errorMessage(e)))}
          >
            {selected.length === 1 ? 'Aufkleber drucken' : `${selected.length} Aufkleber drucken`}
          </Button>
        ) : null
      }
    />
    <ArticleStickerDialog articles={stickers} onClose={() => setStickers(null)} />
    {inUse.dialog}
    </>
  );
}

const newVariant = (isDefault: boolean, unitId: string | null = null): ArticleVariant => ({
  id: newId(),
  isDefault,
  name: '',
  number: '',
  quantity: null,
  size: '',
  color: '',
  unitId,
  purchasePrice: null,
  effort: null,
  salesPrice: null,
  costPrice: null,
  status: 'available',
  receiptDescription: '',
  onlineShop: false,
});
const newSupplier = (): ArticleSupplier => ({ id: newId(), supplierContactId: null, supplierArticleNumber: '', supplierPrice: null, source: '', leadTimeDays: null, stock: null, note: '' });

/** Beschriftung „Bezugsquelle /URL“; mit gespeicherter URL ein Link in einen neuen Tab */
function SourceLabel({ url }: { url?: string | null }) {
  const h = sourceHref(url);
  if (!h) return <>Bezugsquelle /URL</>;
  return (
    <a href={h} tabIndex={-1} target="_blank" rel="noopener noreferrer" className="hover:text-[var(--accent)] hover:underline" title={`${h} im neuen Tab öffnen`} onClick={(e) => e.stopPropagation()} data-testid="supplier-source-link">
      Bezugsquelle /URL
    </a>
  );
}

export function ArticleEditor({ id }: { id: string }) {
  const { api, session, settings, lookups } = useApp();
  const hasValues = (t: LookupType) => lookups.some((l) => l.type === t && l.active);
  const can = useCan();
  const route = useRoute();
  const mod = route.params.get('module') ?? 'business';
  const units = useLookups('article.unit');
  const partArticles = usePartArticles();
  const ed = useEditor<Article, ArticleInput>(api.articles, id, () => ({
    // „Artikel hinzufügen“ aus dem Beleg bringt den eingetippten Namen mit
    title: route.params.get('name') ?? '',
    number: '',
    description: '',
    kind: 'product',
    billing: 'once',
    billingUnit: null,
    slaLevelId: null,
    currency: moduleDefaultCurrency(settings, 'articles'),
    vatPercent: null,
    active: true,
    imageFileId: null,
    categoryIds: [],
    typeIds: [],
    brandId: null,
    digital: false,
    shippingMethodId: null,
    shippingCost: null,
    // Entscheid 07.12.2026: wie Kommunikation/Adressen zu Beginn leer, jede Variante löschbar
    variants: [],
    parts: [],
    partsPrice: 'calculated',
    suppliers: [],
    fileIds: [],
    pageEnabled: false,
    publicFileIds: [],
    links: [],
    notes: [],
    customFields: [],
    responsibleUserId: session.user.id,
  }));
  const { codes } = useArticlePages(ed.record ? [ed.record] : []);
  const pageUrl = ed.record ? (codes?.find((c) => c.id === ed.record!.id)?.url ?? null) : null;
  const [stickers, setStickers] = useState(false);
  const ro = !can('articles.write');
  // vom gesperrten Löschen her (?part=…): zurück geht es zu diesem Artikel
  const partId = route.params.get('part');
  const partHref = partId ? href(`articles/${partId}`, mod) : null;
  const back = () => navigate(partHref ?? href('articles', mod));
  const inUse = usePartInUse(mod);
  if (ed.status === 'loading') return <LoadingState rows={8} />;
  if (ed.status === 'forbidden') return <ForbiddenState what="diesen Artikel" />;
  if (ed.status === 'error') return <ErrorState message={ed.loadError} onRetry={ed.reload} />;
  const d = ed.draft;
  const currencyOptions = useCurrencyOptions('articles', ed.record?.currency);
  const set = ed.update;
  // „Ausgelaufen“ bei der Standardvariante deaktiviert den Artikel (kein zweiter Status in der Kopfzeile, 15.12.2026)
  const setV = (vid: string, p: Partial<ArticleVariant>) => {
    const variants = d.variants.map((v) => (v.id === vid ? { ...v, ...p } : v));
    const def = variants.find((v) => v.isDefault);
    set({ variants, ...(p.status && def?.id === vid ? { active: p.status !== 'discontinued' } : {}) });
  };
  /** Altversion: VK wird mit EK + Aufwand vorbelegt, solange er nicht manuell abweicht. */
  const setCost = (v: ArticleVariant, p: Partial<ArticleVariant>) => {
    const before = variantPrices(v).cost;
    const next = { ...v, ...p };
    const cost = variantPrices(next).cost;
    setV(v.id, { ...p, costPrice: cost, ...(v.salesPrice == null || v.salesPrice === before ? { salesPrice: cost } : {}) });
  };
  // Stückliste (Regel 147): EK, Aufwand und gerechneter VK folgen aus den Teilen
  const composite = hasParts(d);
  const priced = (p: Partial<Pick<ArticleInput, 'variants' | 'parts' | 'partsPrice'>>) => set({ ...p, variants: variantsWithParts({ ...d, ...p }, partArticles.byId) });
  const setPartsPrice = (partsPrice: PartsPrice) => {
    // zurück zum festen Preis: der gespeicherte von Hand erfasste Preis gilt wieder
    const saved = ed.record && !(hasParts(ed.record) && ed.record.partsPrice !== 'fixed') ? ed.record.variants : [];
    const variants = partsPrice === 'fixed' ? d.variants.map((v) => ({ ...v, salesPrice: saved.find((x) => x.id === v.id)?.salesPrice ?? v.salesPrice })) : d.variants;
    priced({ partsPrice, variants });
  };
  const fmtPrice = (n: number | null) => (n == null ? '' : n.toFixed(2));
  // Feldfehler in Varianten, Lieferanten und Notizen (Pfad wie vom Server, z. B. variants.0.unitId; Regel 86)
  const fe = (path: string) => ed.fieldErrors[path];
  const setS = (sid: string, p: Partial<ArticleSupplier>) => set({ suppliers: d.suppliers.map((v) => (v.id === sid ? { ...v, ...p } : v)) });

  return (
    <div className="pb-6" data-testid="article-editor">
      {inUse.dialog}
      <EditorHeader
        title={d.title || 'Neuer Artikel'}
        onAdd={ro ? undefined : ed.isNew ? ed.reset : () => navigate(href('articles/new', mod), { force: true })}
        addLabel="Artikel: neu anlegen"
        dirty={ed.dirty}
        onBack={back}
        onCancel={() => (ed.dirty ? (ed.reset(), notify.info('Änderungen verworfen')) : back())}
        onSave={
          ro
            ? undefined
            : async () => {
                const s = await ed.save();
                if (s) invalidateArticleCache();
                if (s && ed.isNew) navigate(href(`articles/${s.id}`, mod), { replace: true });
              }
        }
        saving={ed.saving}
        extraActions={
          <EditorActions
            record={ed.record}
            noun="Artikel"
            readOnly={ro}
            canDelete={can('articles.delete')}
            dirty={ed.dirty}
            actions={
              <>
              {/* „Beleg erstellen“ – neuer Beleg mit diesem Artikel als erster Position */}
              <IconButton icon={Receipt} label="Beleg erstellen" isDisabled={ed.isNew || !can('receipts.write')} onPress={() => navigate(href('receipts/new', 'business', { article: ed.record!.id }))} data-testid="article-create-receipt" />
              {/* Regel 148: Seite, wie sie der Kunde sieht (gespeicherter Stand), und Aufkleber mit QR-Code */}
              <IconButton icon={Eye} label="Kundenansicht öffnen" isDisabled={ed.isNew} onPress={() => (pageUrl ? window.open(customerView(pageUrl), '_blank', 'noopener') : notify.info('Artikel-Nummer fehlt', 'Die Adresse der Kundenseite entsteht aus der Artikel-Nummer.'))} data-testid="article-customer-view" />
              <IconButton icon={QrCode} label="QR-Aufkleber drucken" isDisabled={ed.isNew} onPress={() => setStickers(true)} data-testid="article-print-sticker" />
              </>
            }
            onDuplicate={(rid) => api.articles.duplicate(rid)}
            onArchive={(rid, a) => api.articles.setArchived(rid, a).then(() => invalidateArticleCache())}
            onRemove={(rid, v) => api.articles.remove(rid, v).then(() => invalidateArticleCache())}
            onRemoveFailed={inUse.onRemoveFailed}
            onDuplicated={(nid) => (invalidateArticleCache(), navigate(href(`articles/${nid}`, mod)))}
            onDone={back}
            testIdPrefix="article"
          />
        }
      />
      <ArticleStickerDialog articles={stickers && ed.record ? [ed.record] : null} onClose={() => setStickers(false)} />
      <div className="grid gap-4 xl:grid-cols-[1fr_440px] items-start">
        <div className="space-y-4 min-w-0">
          <SectionCard title="Beschreibung" icon={FileText}>
            <div className="flex flex-col sm:flex-row gap-4">
              <ArticleImage fileId={d.imageFileId} onChange={(id) => set({ imageFileId: id })} disabled={ro} />
              <div className="flex-1 min-w-0">
                <TextField label="Titel" required value={d.title} onChange={(v) => set({ title: v })} error={ed.fieldErrors.title} disabled={ro} data-testid="field-title" />
                <div className="mt-3">
                  <RichTextField label="Beschreibung" value={d.description} onChange={(v) => set({ description: v })} error={fe('description')} disabled={ro} testId="article-description" />
                </div>
              </div>
            </div>
          </SectionCard>
          <SectionCard title="Varianten" icon={Layers} onAdd={ro ? undefined : () => priced({ variants: [...d.variants, newVariant(d.variants.length === 0, units[0]?.id ?? null)] })} addLabel="Variante hinzufügen">
            {d.variants.length === 0 ? <p className="text-sm text-[var(--muted)]">Keine Varianten.</p> : null}
            <div className="space-y-3">
              {d.variants.map((v, vi) => (
                <SubCard
                  key={v.id}
                  title={v.number || 'Variante'}
                  icon={Package}
                  isDefault={v.isDefault}
                  // jede Variante löschbar; fällt die Standardvariante weg, wird die erste verbleibende Standard
                  onRemove={ro ? undefined : () => set({ variants: d.variants.filter((x) => x.id !== v.id).map((x, i, rest) => ({ ...x, isDefault: v.isDefault ? i === 0 : x.isDefault && rest.length > 0 })) })}
                  testId="variant-card"
                >
                  {/* Original CMX One (kompakte Varianten): Artikel-Nummer, Menge, Einheit, EK, Aufwand / VK, SK, DB, Marge, Status */}
                  <FormGrid cols={5}>
                    <TextField label="Artikel-Nummer" value={v.number} onChange={(x) => setV(v.id, { number: x })} error={fe(`variants.${vi}.number`)} disabled={ro} data-testid="variant-number" />
                    <NumberField label="Menge" value={v.quantity} onChange={(x) => setV(v.id, { quantity: x })} error={fe(`variants.${vi}.quantity`)} disabled={ro} />
                    <LookupField label="Einheit" type="article.unit" value={v.unitId} onChange={(x) => setV(v.id, { unitId: x as string | null })} error={fe(`variants.${vi}.unitId`)} disabled={ro} />
                    <NumberField label="EK" aria-label="Einkaufspreis (EK)" value={v.purchasePrice} onChange={(x) => setCost(v, { purchasePrice: x })} error={fe(`variants.${vi}.purchasePrice`)} disabled={ro} readOnly={composite} data-testid="variant-ek" />
                    <NumberField label="Aufwand" value={v.effort} onChange={(x) => setCost(v, { effort: x })} error={fe(`variants.${vi}.effort`)} disabled={ro} readOnly={composite} data-testid="variant-effort" />
                    <NumberField label="VK" aria-label="Verkaufspreis (VK)" value={v.salesPrice} onChange={(x) => setV(v.id, { salesPrice: x })} error={fe(`variants.${vi}.salesPrice`)} disabled={ro} readOnly={composite && d.partsPrice !== 'fixed'} data-testid="variant-vk" />
                    <TextField label="SK" aria-label="Selbstkosten (SK = EK + Aufwand)" value={fmtPrice(variantPrices(v).cost)} onChange={() => undefined} readOnly data-testid="variant-sk" />
                    <TextField label="DB" aria-label="Deckungsbeitrag (DB = VK − SK)" value={fmtPrice(variantPrices(v).contribution)} onChange={() => undefined} readOnly data-testid="variant-db" />
                    <TextField label="Marge" aria-label="Marge in % vom Verkaufspreis" value={variantPrices(v).margin == null ? '' : `${variantPrices(v).margin!.toFixed(1)} %`} onChange={() => undefined} readOnly data-testid="variant-margin" />
                    <SelectField
                      label="Status"
                      required
                      value={v.status}
                      onChange={(x) => x && setV(v.id, { status: x })}
                      options={VARIANT_STATUS}
                      error={fe(`variants.${vi}.status`)}
                      isDisabled={ro}
                    />
                    {/* Grösse/Farbe nur, wenn die Nachschlagetabellen genutzt werden (Original: nicht kompakte Varianten) */}
                    {hasValues('article.size') || v.size ? <LookupLabelField label="Grösse" type="article.size" value={v.size} onChange={(x) => setV(v.id, { size: x })} error={fe(`variants.${vi}.size`)} disabled={ro} placeholder="" testId="variant-size" /> : null}
                    {hasValues('article.color') || v.color ? <LookupLabelField label="Farbe" type="article.color" value={v.color} onChange={(x) => setV(v.id, { color: x })} error={fe(`variants.${vi}.color`)} disabled={ro} placeholder="" testId="variant-color" /> : null}
                  </FormGrid>
                  <LightTextField label="Variantenbezeichnung" className="mt-3" rows={3} value={v.receiptDescription} onChange={(x) => setV(v.id, { receiptDescription: x })} error={fe(`variants.${vi}.receiptDescription`)} disabled={ro} data-testid="variant-description" />
                  <div className="mt-3 flex gap-4">
                    <Checkbox label="Online-Shop" checked={v.onlineShop} onChange={(x) => setV(v.id, { onlineShop: x })} isDisabled={ro} />
                    {!v.isDefault && !ro ? <Checkbox label="Standardvariante" checked={false} onChange={() => set({ variants: d.variants.map((x) => ({ ...x, isDefault: x.id === v.id })) })} /> : null}
                  </div>
                </SubCard>
              ))}
            </div>
          </SectionCard>
          <ArticleParts id={ed.record?.id ?? null} draft={d} articles={partArticles} onParts={(parts) => priced({ parts })} onPrice={setPartsPrice} removing={partId && partHref ? { id: partId, href: partHref, saved: !!ed.record && !ed.record.parts?.some((p) => p.articleId === partId) } : undefined} errors={ed.fieldErrors} ro={ro} />
          <SectionCard title="Lieferanten" icon={Truck} onAdd={ro ? undefined : () => set({ suppliers: [...d.suppliers, newSupplier()] })} addLabel="Lieferant hinzufügen">
            {d.suppliers.length === 0 ? <p className="text-sm text-[var(--muted)]">Keine Lieferanten.</p> : null}
            <div className="space-y-3">
              {d.suppliers.map((s, i) => (
                <SubCard key={s.id} title={`Lieferant ${i + 1}`} icon={Truck} onRemove={ro ? undefined : () => set({ suppliers: d.suppliers.filter((x) => x.id !== s.id) })}>
                  <FormGrid cols={3}>
                    <ContactField
                      label={
                        <a
                          href={href('contacts', 'start', { cat: 'Lieferant' })}
                          target="_blank"
                          rel="noopener"
                          title="Alle Lieferanten in neuem Tab öffnen"
                          className="hover:text-[var(--accent)] hover:underline"
                          onClick={(e) => e.stopPropagation()}
                          data-testid="supplier-list-link"
                        >
                          Lieferant
                        </a>
                      }
                      value={s.supplierContactId} onChange={(x) => setS(s.id, { supplierContactId: x })} error={fe(`suppliers.${i}.supplierContactId`)} disabled={ro} />
                    <TextField label="Lieferanten-Artikelnummer" value={s.supplierArticleNumber} onChange={(x) => setS(s.id, { supplierArticleNumber: x })} error={fe(`suppliers.${i}.supplierArticleNumber`)} disabled={ro} />
                    <NumberField label="Lieferanten-Einkaufspreis" value={s.supplierPrice} onChange={(x) => setS(s.id, { supplierPrice: x })} error={fe(`suppliers.${i}.supplierPrice`)} disabled={ro} />
                    {/* 15.12.2026: „Bezugsquelle /URL“ – nach dem Speichern öffnet ein Klick auf die Beschriftung die URL im neuen Tab */}
                    <TextField label={<SourceLabel url={ed.record?.suppliers.find((x) => x.id === s.id)?.source} />} value={s.source} onChange={(x) => setS(s.id, { source: x })} error={fe(`suppliers.${i}.source`)} disabled={ro} placeholder="https://…" data-testid="supplier-source" />
                    <NumberField label="Lieferzeit (Tage)" value={s.leadTimeDays} onChange={(x) => setS(s.id, { leadTimeDays: x })} error={fe(`suppliers.${i}.leadTimeDays`)} disabled={ro} />
                    <NumberField label="Lagerbestand" value={s.stock} onChange={(x) => setS(s.id, { stock: x })} error={fe(`suppliers.${i}.stock`)} disabled={ro} />
                  </FormGrid>
                  <LightTextField label="Lieferanten-Notiz" className="mt-3" rows={2} value={s.note} onChange={(x) => setS(s.id, { note: x })} error={fe(`suppliers.${i}.note`)} disabled={ro} />
                </SubCard>
              ))}
            </div>
          </SectionCard>
          <NotesCard notes={d.notes} onChange={(notes) => set({ notes })} disabled={ro} errors={ed.fieldErrors} origin={`Artikel „${d.title}“`} />
        </div>
        <EditorAside>
          {/* rechte Spalte einheitlich (15.12.2026): zuerst Zuständig, darunter Dateien */}
          <SectionCard title="Zuständig" icon={Users}>
            <UserField value={d.responsibleUserId} onChange={(v) => set({ responsibleUserId: v })} error={fe('responsibleUserId')} disabled={ro} />
          </SectionCard>
          {/* Regel 148: Kundenseite direkt über „Dateien und Links“, weil deren Häkchen dafür gelten */}
          <AsideCard slot="files">
            <ArticlePageCard enabled={!!d.pageEnabled} onChange={(pageEnabled) => set({ pageEnabled })} url={pageUrl} saved={!!ed.record} disabled={ro} />
          </AsideCard>
          <RecordFiles
            title="Dateien und Links"
            fileIds={d.fileIds}
            onChange={(fileIds) => set({ fileIds })}
            link={ed.record ? `article:${ed.record.id}` : undefined}
            disabled={ro}
            publicIds={d.publicFileIds ?? []}
            onPublicChange={(publicFileIds) => set({ publicFileIds })}
            links={d.links ?? []}
            onLinksChange={(links) => set({ links })}
            error={Object.entries(ed.fieldErrors).find(([k]) => k.startsWith('links'))?.[1]}
          />
          <SectionCard title="Stammdaten" icon={Database}>
            {/* Entscheid 07.12.2026: Art zuerst über die ganze Breite (Auswahl nebeneinander), darunter Währung | MWST-Satz.
                15.12.2026: Beschriftung „Art“ ausnahmsweise links auf derselben Zeile. */}
            <div className="space-y-3">
              <RadioGroup
                label="Art"
                inlineLabel
                value={d.kind}
                // Kategorien der anderen Art fallen weg; Marke gibt es nur bei Produkten
                onChange={(v) =>
                  set({
                    kind: v,
                    categoryIds: d.categoryIds.filter((c) => {
                      const k = lookups.find((l) => l.id === c)?.category;
                      return !k || k === v;
                    }),
                    ...(v === 'service' ? { brandId: null } : {}),
                  })
                }
                isDisabled={ro}
                options={[
                  { value: 'product', label: 'Produkt' },
                  { value: 'service', label: 'Dienstleistung' },
                ]}
              />
              <div className="grid gap-3 grid-cols-2 items-start">
                <SelectField label="Währung" required value={d.currency} onChange={(v) => v && set({ currency: v })} options={currencyOptions} error={fe('currency')} isDisabled={ro} />
                {/* G13: Standard-MWST-Satz, in Belegpositionen übernommen und dort änderbar */}
                <NumberLookupField label="MWST-Satz %" type="receipt.vatRate" value={d.vatPercent} onChange={(v) => set({ vatPercent: v })} error={ed.fieldErrors.vatPercent} disabled={ro} placeholder={`Standard ${swissNumber(DEFAULT_VAT_PERCENT, 1)}`} testId="field-article-vat" />
              </div>
            </div>
          </SectionCard>
          <SectionCard title="Klassifikation" icon={Tags}>
            <div className="space-y-3">
              <LookupField label="Kategorien" type="article.category" kind={d.kind} multiple value={d.categoryIds} onChange={(v) => set({ categoryIds: (v as string[]) ?? [] })} error={fe('categoryIds')} pending={ed.pending} setPending={ed.setPending} disabled={ro} testId="field-article-categories" />
              {/* 16.12.2026: Abrechnung ersetzt die Typen; Abo je Monat/Jahr, nach Aufwand je Stunde */}
              <div className="grid gap-3 grid-cols-2 items-start">
                <SelectField
                  label="Abrechnung"
                  value={d.billing}
                  onChange={(v) => v && set(normalizeArticleBilling({ billing: v, billingUnit: d.billingUnit }))}
                  options={(Object.keys(ARTICLE_BILLING_TEXT) as ArticleBilling[]).map((k) => ({ value: k, label: ARTICLE_BILLING_TEXT[k] }))}
                  error={fe('billing')}
                  isDisabled={ro}
                  data-testid="field-article-billing"
                />
                {ARTICLE_BILLING_UNITS[d.billing].length ? (
                  <SelectField
                    label="Je"
                    value={d.billingUnit ?? ARTICLE_BILLING_UNITS[d.billing][0]!}
                    onChange={(v) => v && set({ billingUnit: v })}
                    options={ARTICLE_BILLING_UNITS[d.billing].map((k) => ({ value: k, label: ARTICLE_BILLING_UNIT_TEXT[k] }))}
                    error={fe('billingUnit')}
                    isDisabled={ro || ARTICLE_BILLING_UNITS[d.billing].length < 2}
                    data-testid="field-article-billing-unit"
                  />
                ) : null}
              </div>
              {/* SLAs (20.12.2026): Service-Level bei Abo-Artikeln – Tickets von Kunden mit diesem Abo bekommen dessen Fristen */}
              {d.billing === 'subscription' ? (
                <LookupField label="Service-Level" type="ticket.slaLevel" value={d.slaLevelId ?? null} onChange={(v) => set({ slaLevelId: v as string | null })} error={fe('slaLevelId')} pending={ed.pending} setPending={ed.setPending} disabled={ro} manageTable testId="field-article-sla" />
              ) : null}
              {d.kind === 'product' ? (
                <LookupField label="Marke" type="article.brand" value={d.brandId} onChange={(v) => set({ brandId: v as string | null })} error={fe('brandId')} pending={ed.pending} setPending={ed.setPending} disabled={ro} />
              ) : null}
            </div>
          </SectionCard>
          {/* Online-Shop (20.12.2026): Versand je Artikel – nur bei Produkten; digitale Artikel haben keinen Versand */}
          {d.kind === 'product' ? (
            <SectionCard title="Versand" icon={Send}>
              <div className="space-y-3">
                <Checkbox label="Digital (kein Versand)" checked={d.digital} onChange={(v) => set({ digital: v, ...(v ? { shippingMethodId: null, shippingCost: null } : {}) })} isDisabled={ro} data-testid="field-article-digital" />
                {!d.digital ? (
                  <div className="grid gap-3 grid-cols-2 items-start">
                    <LookupField label="Versandart" type="article.shipping" manageTable value={d.shippingMethodId} onChange={(v) => set({ shippingMethodId: v as string | null })} error={fe('shippingMethodId')} pending={ed.pending} setPending={ed.setPending} disabled={ro} testId="field-article-shipping" />
                    <NumberField label="Versandkosten" value={d.shippingCost} onChange={(v) => set({ shippingCost: v })} error={ed.fieldErrors.shippingCost} disabled={ro} data-testid="field-article-shipping-cost" />
                  </div>
                ) : null}
              </div>
            </SectionCard>
          ) : null}
          {/* Entscheid 07.12.2026: Zusatzfelder in der rechten Spalte */}
          <CustomFieldsCard module="articles" values={d.customFields} onChange={(customFields) => set({ customFields })} disabled={ro} />
        </EditorAside>
      </div>
    </div>
  );
}
