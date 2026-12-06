import { DEFAULT_VAT_PERCENT, defaultVariant, richTextToPlain, moduleDefaultCurrency, swissNumber, variantPrices, type Article, type ArticleInput, type ArticleSupplier, type ArticleVariant, type VariantStatus, type LookupType } from '@cmx/contracts';
import {
  Archive,
  Box,
  Copy,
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
  TextArea,
  TextField,
  Checkbox,
  Truck,
  StickyNote,
  Package,
  Receipt,
  type ColumnDef,
} from '@cmx/core';
import { useApp, useCan, useLookupLabel, useLookups } from '../../app/context';
import { href, navigate, useRoute } from '../../app/router';
import { ContactField, CustomFieldsCard, invalidateArticleCache, LookupField, useContactOptions, useCurrencyOptions, UserField } from '../shared/fields';
import { RichTextField } from '../shared/RichTextField';
import { RecordFiles } from '../shared/RecordFiles';
import { ResourceListPage } from '../shared/ResourceListPage';
import { ArticleImage } from './ArticleImage';
import { useDashboardTiles } from '../../app/hooks';
import { DashboardMenu } from '../shared/DashboardMenu';
import { ARTICLE_DASHBOARD_TILES, ArticleDashboard } from './ArticleDashboard';
import { useEditor } from '../shared/useEditor';

export const VARIANT_STATUS: { value: VariantStatus; label: string; tone: 'success' | 'warning' | 'danger' | 'neutral' }[] = [
  { value: 'available', label: 'Lieferbar', tone: 'success' },
  { value: 'limited', label: 'Begrenzt lieferbar', tone: 'warning' },
  { value: 'unavailable', label: 'Nicht lieferbar', tone: 'danger' },
  { value: 'discontinued', label: 'Ausgelaufen', tone: 'neutral' },
];

export function ArticlesList({ shopOnly }: { shopOnly?: boolean }) {
  const { api } = useApp();
  const dash = useDashboardTiles('articles', ARTICLE_DASHBOARD_TILES);
  const route = useRoute();
  const mod = route.params.get('module') ?? 'business';
  const lookupLabel = useLookupLabel();
  const contacts = useContactOptions((c) => c.kind === 'organization' || c.kind === 'person');
  const supplierNames = (a: Article) => a.suppliers.map((s) => contacts.find((c) => c.value === s.supplierContactId)?.label ?? '').filter(Boolean).join(', ');
  const money = (n: number | null | undefined) => (n == null ? '–' : swissNumber(n, 2));
  const columns: ColumnDef<Article>[] = [
    // G13: Standardspalten Name, Nummer, Kategorie, VK mit Währung, Einheit, Status (Werte der Standardvariante)
    { key: 'title', label: 'Name', width: 220, primary: true, render: (a) => a.title },
    { key: 'number', label: 'Nummer', width: 130, render: (a) => a.number || a.variants[0]?.number || '' },
    { key: 'category', label: 'Kategorie', width: 160, render: (a) => a.categoryIds.map(lookupLabel).join(', ') },
    { key: 'price', label: 'Verkaufspreis', width: 140, filter: 'none', sortable: false, render: (a) => { const v = defaultVariant(a)?.salesPrice; return v == null ? '–' : `${a.currency} ${money(v)}`; } },
    { key: 'unit', label: 'Einheit', width: 110, filter: 'none', sortable: false, render: (a) => lookupLabel(defaultVariant(a)?.unitId) },
    { key: 'status', label: 'Status', width: 170, filter: 'none', sortable: false, render: (a) => { if (!a.active) return <StatusChip tone="neutral">Inaktiv</StatusChip>; const st = VARIANT_STATUS.find((x) => x.value === defaultVariant(a)?.status); return st ? <StatusChip tone={st.tone}>{st.label}</StatusChip> : '–'; } },
    { key: 'notes', label: 'Notizen', width: 280, defaultVisible: false, render: (a) => <span className="line-clamp-1">{richTextToPlain(a.description)}</span> },
    { key: 'kind', label: 'Art', width: 130, defaultVisible: false, render: (a) => (a.kind === 'product' ? 'Produkt' : 'Dienstleistung') },
    { key: 'currency', label: 'Währung', width: 100, defaultVisible: false, render: (a) => a.currency },
    { key: 'brand', label: 'Marke', width: 150, defaultVisible: false, render: (a) => lookupLabel(a.brandId) },
    { key: 'supplier', label: 'Lieferant', width: 200, defaultVisible: false, render: (a) => supplierNames(a) },
    // Altversion: Preisspalten der Standardvariante (SK = EK + Aufwand, DB = VK − SK)
    { key: 'purchase', label: 'Einkaufspreis', width: 130, filter: 'none', sortable: false, defaultVisible: false, render: (a) => money(defaultVariant(a)?.purchasePrice) },
    { key: 'cost', label: 'Selbstkosten', width: 130, filter: 'none', sortable: false, defaultVisible: false, render: (a) => { const v = defaultVariant(a); return money(v ? variantPrices(v).cost : null); } },
    { key: 'contribution', label: 'Deckungsbeitrag', width: 150, filter: 'none', sortable: false, defaultVisible: false, render: (a) => { const v = defaultVariant(a); return money(v ? variantPrices(v).contribution : null); } },
    { key: 'margin', label: 'Marge in %', width: 110, filter: 'none', sortable: false, defaultVisible: false, render: (a) => { const m = (() => { const v = defaultVariant(a); return v ? variantPrices(v).margin : null; })(); return m == null ? '–' : `${m.toFixed(1)} %`; } },
    { key: 'shop', label: 'Online-Shop', width: 120, filter: 'none', sortable: false, defaultVisible: !!shopOnly, render: (a) => (a.variants.some((v) => v.onlineShop) ? <StatusChip tone="success">im Shop</StatusChip> : '–') },
  ];
  return (
    <ResourceListPage<Article>
      listKey={shopOnly ? 'shop-articles' : 'articles'}
      pageKey="articles"
      perm="articles"
      entity="article"
      backup="articles"
      service={api.articles}
      columns={columns}
      rowLabel={(a) => a.title}
      defaultSort={{ field: 'title', direction: 'asc' }}
      onOpen={(a) => navigate(href(`articles/${a.id}`, mod))}
      onNew={() => navigate(href('articles/new', mod))}
      above={shopOnly || !dash.any ? undefined : (ctx) => <ArticleDashboard reloadKey={ctx.reloadKey} show={dash.show} hide={dash.hide} />}
      headerIcon={shopOnly ? undefined : <DashboardMenu d={dash} />}
    />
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

export function ArticleEditor({ id }: { id: string }) {
  const { api, session, settings, lookups } = useApp();
  const lookupLabels = (t: LookupType) =>
    lookups
      .filter((l) => l.type === t && l.active)
      .sort((a, b) => a.sortOrder - b.sortOrder || a.label.localeCompare(b.label, 'de-CH'))
      .map((l) => l.label);
  const can = useCan();
  const route = useRoute();
  const mod = route.params.get('module') ?? 'business';
  const units = useLookups('article.unit');
  const ed = useEditor<Article, ArticleInput>(api.articles, id, () => ({
    title: '',
    number: '',
    description: '',
    kind: 'product',
    currency: moduleDefaultCurrency(settings, 'articles'),
    vatPercent: null,
    active: true,
    imageFileId: null,
    categoryIds: [],
    typeIds: [],
    brandId: null,
    variants: [newVariant(true)],
    suppliers: [],
    fileIds: [],
    notes: [],
    customFields: [],
    responsibleUserId: session.user.id,
  }));
  const ro = !can('articles.write');
  const back = () => navigate(href('articles', mod));
  if (ed.status === 'loading') return <LoadingState rows={8} />;
  if (ed.status === 'forbidden') return <ForbiddenState what="diesen Artikel" />;
  if (ed.status === 'error') return <ErrorState message={ed.loadError} onRetry={ed.reload} />;
  const d = ed.draft;
  const currencyOptions = useCurrencyOptions('articles', ed.record?.currency);
  const set = ed.update;
  const setV = (vid: string, p: Partial<ArticleVariant>) => set({ variants: d.variants.map((v) => (v.id === vid ? { ...v, ...p } : v)) });
  /** Altversion: VK wird mit EK + Aufwand vorbelegt, solange er nicht manuell abweicht. */
  const setCost = (v: ArticleVariant, p: Partial<ArticleVariant>) => {
    const before = variantPrices(v).cost;
    const next = { ...v, ...p };
    const cost = variantPrices(next).cost;
    setV(v.id, { ...p, costPrice: cost, ...(v.salesPrice == null || v.salesPrice === before ? { salesPrice: cost } : {}) });
  };
  const fmtPrice = (n: number | null) => (n == null ? '' : n.toFixed(2));
  const setS = (sid: string, p: Partial<ArticleSupplier>) => set({ suppliers: d.suppliers.map((v) => (v.id === sid ? { ...v, ...p } : v)) });

  return (
    <div className="pb-6" data-testid="article-editor">
      <EditorHeader
        title={d.title || 'Neuer Artikel'}
        onAdd={ro ? undefined : ed.isNew ? ed.reset : () => navigate(href('articles/new', mod))}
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
        status={!d.active ? <span className="text-sm text-[var(--muted)] mr-2">Deaktiviert</span> : null}
        extraActions={
          <>
            <IconButton icon={Archive} label={ed.record?.archived ? 'Aus Archiv holen' : 'Archivieren'} isDisabled={ed.isNew || ro} onPress={async () => (await api.articles.setArchived(ed.record!.id, !ed.record!.archived), notify.success('Gespeichert'), back())} />
            <IconButton icon={Copy} label="Duplizieren" isDisabled={ed.isNew || ro} onPress={async () => navigate(href(`articles/${(await api.articles.duplicate(ed.record!.id)).id}`, mod))} />
            {/* Altversion: „Beleg erstellen“ – neuer Beleg mit diesem Artikel als erster Position */}
            <IconButton icon={Receipt} label="Beleg erstellen" isDisabled={ed.isNew || !can('receipts.write')} onPress={() => navigate(href('receipts/new', 'business', { article: ed.record!.id }))} data-testid="article-create-receipt" />
          </>
        }
      />
      <div className="grid gap-4 xl:grid-cols-[1fr_440px] items-start">
        <div className="space-y-4 min-w-0">
          <SectionCard title="Beschreibung">
            <div className="flex flex-col sm:flex-row gap-4">
              <ArticleImage fileId={d.imageFileId} onChange={(id) => set({ imageFileId: id })} disabled={ro} />
              <div className="flex-1 min-w-0">
                <TextField label="Titel" required value={d.title} onChange={(v) => set({ title: v })} error={ed.fieldErrors.title} disabled={ro} data-testid="field-title" />
                <div className="mt-3">
                  <RichTextField label="Beschreibung" value={d.description} onChange={(v) => set({ description: v })} disabled={ro} testId="article-description" />
                </div>
              </div>
            </div>
            {/* Vorschläge aus den Nachschlagetabellen Artikelgrössen/-farben (Altversion) */}
            <datalist id="dl-article-size">{lookupLabels('article.size').map((l) => <option key={l} value={l} />)}</datalist>
            <datalist id="dl-article-color">{lookupLabels('article.color').map((l) => <option key={l} value={l} />)}</datalist>
          </SectionCard>
          <SectionCard title="Varianten" onAdd={ro ? undefined : () => set({ variants: [...d.variants, newVariant(d.variants.length === 0, units[0]?.id ?? null)] })} addLabel="Variante hinzufügen">
            <div className="space-y-3">
              {d.variants.map((v) => (
                <SubCard key={v.id} title={v.number || v.name || 'Variante'} icon={Box} isDefault={v.isDefault} onRemove={ro || d.variants.length === 1 ? undefined : () => set({ variants: d.variants.filter((x) => x.id !== v.id) })} testId="variant-card">
                  <FormGrid cols={4}>
                    <TextField label="Variantenbezeichnung" value={v.name} onChange={(x) => setV(v.id, { name: x })} disabled={ro} />
                    <TextField label="Nummer" value={v.number} onChange={(x) => setV(v.id, { number: x })} disabled={ro} data-testid="variant-number" />
                    <NumberField label="Menge" value={v.quantity} onChange={(x) => setV(v.id, { quantity: x })} disabled={ro} />
                    <TextField label="Grösse" value={v.size} onChange={(x) => setV(v.id, { size: x })} disabled={ro} list="dl-article-size" data-testid="variant-size" />
                    <TextField label="Farbe" value={v.color} onChange={(x) => setV(v.id, { color: x })} disabled={ro} list="dl-article-color" data-testid="variant-color" />
                    <SelectField label="Einheit" value={v.unitId} onChange={(x) => setV(v.id, { unitId: x })} options={units.map((u) => ({ value: u.id, label: u.label }))} isDisabled={ro} />
                    {/* G13: Kürzel ausgeschrieben; Altversion: SK = EK + Aufwand, DB = VK − SK, Marge in % vom VK – berechnet, nicht erfasst */}
                    <NumberField label="Einkaufspreis (EK)" value={v.purchasePrice} onChange={(x) => setCost(v, { purchasePrice: x })} disabled={ro} data-testid="variant-ek" />
                    <NumberField label="Aufwand" value={v.effort} onChange={(x) => setCost(v, { effort: x })} disabled={ro} data-testid="variant-effort" />
                    <NumberField label="Verkaufspreis (VK)" value={v.salesPrice} onChange={(x) => setV(v.id, { salesPrice: x })} disabled={ro} data-testid="variant-vk" />
                    <TextField label="Selbstkosten (SK)" value={fmtPrice(variantPrices(v).cost)} onChange={() => undefined} readOnly hint="Einkaufspreis + Aufwand" data-testid="variant-sk" />
                    <TextField label="Deckungsbeitrag (DB)" value={fmtPrice(variantPrices(v).contribution)} onChange={() => undefined} readOnly hint="Verkaufspreis − Selbstkosten" data-testid="variant-db" />
                    <TextField label="Marge in %" value={variantPrices(v).margin == null ? '' : `${variantPrices(v).margin!.toFixed(1)} %`} onChange={() => undefined} readOnly hint="Deckungsbeitrag in % vom Verkaufspreis" data-testid="variant-margin" />
                  </FormGrid>
                  <SelectField
                    label="Status"
                    className="mt-3 max-w-xs"
                    required
                    value={v.status}
                    onChange={(x) => x && setV(v.id, { status: x })}
                    options={VARIANT_STATUS}
                    isDisabled={ro}
                    renderValue={(o) => <StatusChip tone={VARIANT_STATUS.find((s) => s.value === o.value)!.tone} dot>{o.label}</StatusChip>}
                  />
                  <TextArea label="Belegbeschreibung" className="mt-3" rows={2} value={v.receiptDescription} onChange={(x) => setV(v.id, { receiptDescription: x })} disabled={ro} />
                  <div className="mt-3 flex gap-4">
                    <Checkbox label="Online-Shop" checked={v.onlineShop} onChange={(x) => setV(v.id, { onlineShop: x })} isDisabled={ro} />
                    {!v.isDefault && !ro ? <Checkbox label="Standardvariante" checked={false} onChange={() => set({ variants: d.variants.map((x) => ({ ...x, isDefault: x.id === v.id })) })} /> : null}
                  </div>
                </SubCard>
              ))}
            </div>
          </SectionCard>
          <SectionCard title="Lieferanten" icon={Truck} onAdd={ro ? undefined : () => set({ suppliers: [...d.suppliers, newSupplier()] })} addLabel="Lieferant hinzufügen">
            {d.suppliers.length === 0 ? <p className="text-sm text-[var(--muted)]">Keine Lieferanten.</p> : null}
            <div className="space-y-3">
              {d.suppliers.map((s, i) => (
                <SubCard key={s.id} title={`Lieferant ${i + 1}`} icon={Truck} onRemove={ro ? undefined : () => set({ suppliers: d.suppliers.filter((x) => x.id !== s.id) })}>
                  <FormGrid cols={3}>
                    <ContactField label="Lieferant" value={s.supplierContactId} onChange={(x) => setS(s.id, { supplierContactId: x })} disabled={ro} />
                    <TextField label="Lieferanten-Artikelnummer" value={s.supplierArticleNumber} onChange={(x) => setS(s.id, { supplierArticleNumber: x })} disabled={ro} />
                    <NumberField label="Lieferanten-Einkaufspreis" value={s.supplierPrice} onChange={(x) => setS(s.id, { supplierPrice: x })} disabled={ro} />
                    <TextField label="Bezugsquelle" value={s.source} onChange={(x) => setS(s.id, { source: x })} disabled={ro} />
                    <NumberField label="Lieferzeit (Tage)" value={s.leadTimeDays} onChange={(x) => setS(s.id, { leadTimeDays: x })} disabled={ro} />
                    <NumberField label="Lagerbestand" value={s.stock} onChange={(x) => setS(s.id, { stock: x })} disabled={ro} />
                  </FormGrid>
                  <TextArea label="Lieferanten-Notiz" className="mt-3" rows={2} value={s.note} onChange={(x) => setS(s.id, { note: x })} disabled={ro} />
                </SubCard>
              ))}
            </div>
          </SectionCard>
          <CustomFieldsCard module="articles" values={d.customFields} onChange={(customFields) => set({ customFields })} disabled={ro} />
          <SectionCard title="Interne Notizen" icon={StickyNote} warm onAdd={ro ? undefined : () => set({ notes: [{ id: newId(), subjectId: null, date: new Date().toISOString().slice(0, 10), time: '', text: '' }, ...d.notes] })} addLabel="Notiz hinzufügen">
            {d.notes.map((n) => (
              <SubCard key={n.id} title="Notiz" onRemove={ro ? undefined : () => set({ notes: d.notes.filter((x) => x.id !== n.id) })} className="mb-3">
                <TextArea label="Notiztext" rows={3} value={n.text} onChange={(x) => set({ notes: d.notes.map((y) => (y.id === n.id ? { ...y, text: x } : y)) })} disabled={ro} />
              </SubCard>
            ))}
          </SectionCard>
        </div>
        <div className="space-y-4">
          <SectionCard title="Stammdaten" icon={Package}>
            <div className="grid gap-3 sm:grid-cols-2 items-start">
              <RadioGroup
                label="Art"
                value={d.kind}
                onChange={(v) => set({ kind: v })}
                isDisabled={ro}
                options={[
                  { value: 'product', label: 'Produkt' },
                  { value: 'service', label: 'Dienstleistung' },
                ]}
              />
              <div className="space-y-3">
                <SelectField label="Währung" required value={d.currency} onChange={(v) => v && set({ currency: v })} options={currencyOptions} isDisabled={ro} />
                {/* G13: Standard-MWST-Satz, in Belegpositionen übernommen und dort änderbar */}
                <NumberField label="MWST-Satz %" value={d.vatPercent} onChange={(v) => set({ vatPercent: v })} error={ed.fieldErrors.vatPercent} disabled={ro} list="dl-article-vat" placeholder={`Standard ${swissNumber(DEFAULT_VAT_PERCENT, 1)}`} data-testid="field-article-vat" />
                <datalist id="dl-article-vat">{lookupLabels('receipt.vatRate').map((l) => Number(l.replace(/[^\d,.-]/g, '').replace(',', '.'))).filter((n) => Number.isFinite(n)).map((n) => <option key={n} value={n} />)}</datalist>
              </div>
            </div>
            {/* G13: „Aktiv“ optisch getrennt von Produkt/Dienstleistung */}
            <div className="mt-4 pt-3 border-t border-[var(--separator)]">
              <Checkbox label="Aktiv (in Belegen und im Shop auswählbar)" checked={d.active} onChange={(v) => set({ active: v })} isDisabled={ro} data-testid="field-article-active" />
            </div>
          </SectionCard>
          <SectionCard title="Klassifikation">
            <div className="space-y-3">
              <LookupField label="Kategorien" type="article.category" multiple value={d.categoryIds} onChange={(v) => set({ categoryIds: (v as string[]) ?? [] })} pending={ed.pending} setPending={ed.setPending} disabled={ro} testId="field-article-categories" />
              <LookupField label="Typen" type="article.type" multiple value={d.typeIds} onChange={(v) => set({ typeIds: (v as string[]) ?? [] })} pending={ed.pending} setPending={ed.setPending} disabled={ro} />
              <LookupField label="Marke" type="article.brand" value={d.brandId} onChange={(v) => set({ brandId: v as string | null })} pending={ed.pending} setPending={ed.setPending} disabled={ro} />
            </div>
          </SectionCard>
          <RecordFiles fileIds={d.fileIds} onChange={(fileIds) => set({ fileIds })} link={ed.record ? `article:${ed.record.id}` : undefined} disabled={ro} />
          <SectionCard title="Zuständig">
            <UserField value={d.responsibleUserId} onChange={(v) => set({ responsibleUserId: v })} disabled={ro} />
          </SectionCard>
        </div>
      </div>
    </div>
  );
}
