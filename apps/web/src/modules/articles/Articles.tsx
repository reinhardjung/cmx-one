import { articlePrice, variantFilterHit, variantSubRows } from './variant-rows';
import { PriceListButton } from './PriceList';
import { sourceHref } from './source-href';
import { ARTICLE_BILLING_TEXT, ARTICLE_BILLING_UNIT_TEXT, ARTICLE_BILLING_UNITS, normalizeArticleBilling, type ArticleBilling, DEFAULT_VAT_PERCENT, defaultVariant, richTextToPlain, moduleDefaultCurrency, swissNumber, variantPrices, hasParts, ARTICLE_SHAPE_TEXT, articleShapeLabel, convertBlocked, newArticleVariant, variantLabel, NUMBER_LOCKED_TEXT, partInUse, type ArticleShape, type ArticleStructure, type Article, type ArticleInput, type ArticleSupplier, type VariantStatus, VARIANT_STATUS_TEXT, isApiError } from '@cmx/contracts';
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
  Receipt,
  type ColumnDef,
  ArrowLeftRight, ConfirmDialog, HoverHint, ListOrdered,
  Users, Database, FileText, Tags, Send, labelOptions, exactOptions, Button, Eye, QrCode,
} from '@cmx/core';
import { useApp, useCan, useLookupLabel, useLookups } from '../../app/context';
import { href, navigate, useRoute } from '../../app/router';
import { NotesCard } from '../shared/NotesCard';
import { ContactField, CustomFieldsCard, invalidateArticleCache, LookupField, NumberLookupField, useArticles, useContactOptions, useCurrencyOptions, UserField, useCurrencyFilterOptions } from '../shared/fields';
import { LightTextField, RichTextField } from '../shared/RichTextField';
import { RecordFiles } from '../shared/RecordFiles';
import { ResourceListPage } from '../shared/ResourceListPage';
import { usePartArticles } from './ArticleParts';
import { ArticleStructureCards, NUMBER_PLACEHOLDER, VARIANT_STATUS, withNumber } from './ArticleVariants';
import { usePartInUse } from './PartInUse';
import { ArticleImage } from './ArticleImage';
import { errorMessage, useDashboardTiles } from '../../app/hooks';
import { useMemo, useRef, useState } from 'react';
import { DashboardMenu } from '../shared/DashboardMenu';
import { ARTICLE_DASHBOARD_TILES, ArticleDashboard } from './ArticleDashboard';
import { useEditor } from '../shared/useEditor';
import { EditorActions } from '../shared/EditorActions';
import { ArticlePageCard, ArticleStickerDialog, customerView, useArticlePages } from './ArticlePage';
import { ArticleBookingCard, useBookingPeople } from './ArticleBooking';
import { listAll } from '../shared/backup';
import { AsideCard, EditorAside } from '../shared/EditorAside';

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
  const numberOptions = [...new Set(useArticles().flatMap((a) => [a.number, ...a.variants.map((v) => v.number)]).filter(Boolean))]
    .sort((x, y) => x.localeCompare(y, 'de-CH'))
    .map((n) => ({ value: n, label: n }));
  const contacts = useContactOptions((c) => c.kind === 'organization' || c.kind === 'person');
  const supplierNames = (a: Article) => a.suppliers.map((s) => contacts.find((c) => c.value === s.supplierContactId)?.label ?? '').filter(Boolean).join(', ');
  const money = (n: number | null | undefined) => (n == null ? '–' : swissNumber(Math.round(n * 100) / 100, 2));
  // Standard (Regel 119, 27.12.2026): Titel, Artikel-Nr., Aufbau, Art, Marke, Kategorien, Status, EK, VK (kurz und schmal, 27.12.2026); weitere über die Spaltenauswahl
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
    { key: 'number', label: 'Artikel-Nr.', width: 130, filter: 'suggest', filterOptions: numberOptions, render: (a) => a.number },
    {
      key: 'structure',
      label: 'Aufbau',
      width: 130,
      filter: 'suggest',
      filterOptions: (Object.keys(ARTICLE_SHAPE_TEXT) as ArticleShape[]).map((k) => ({ value: k, label: ARTICLE_SHAPE_TEXT[k] })),
      render: (a) => (
        <span className="inline-flex items-center gap-1.5">
          {articleShapeLabel(a)}
          {a.structure !== 'parts' && a.variants.some(hasParts) ? (
            <HoverHint label={a.variants.length > 1 ? `Mit Stückliste: ${a.variants.filter(hasParts).map((v) => variantLabel(v) || 'Variante').join(', ')}` : 'Mit Stückliste'} className="text-[var(--muted)]">
              <ListOrdered size={14} aria-hidden />
            </HoverHint>
          ) : null}
        </span>
      ),
    },
    { key: 'kind', label: 'Art', width: 130, filter: 'suggest', filterOptions: labelOptions(['Produkt', 'Dienstleistung']), render: (a) => (a.kind === 'product' ? 'Produkt' : 'Dienstleistung') },
    { key: 'brand', label: 'Marke', width: 150, filter: 'suggest', filterOptions: brandOptions, render: (a) => lookupLabel(a.brandId) },
    { key: 'category', label: 'Kategorien', width: 190, filter: 'suggest', filterOptions: categoryOptions, render: (a) => a.categoryIds.map(lookupLabel).join(', ') },
    {
      key: 'status',
      label: 'Status',
      width: 170,
      filter: 'suggest',
      filterOptions: exactOptions(VARIANT_STATUS_TEXT),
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
    { key: 'price', label: 'VK', width: 96, filter: 'none', sortable: false, amount: true, render: (a) => { const { price, from } = articlePrice(a); return from ? `ab ${money(price)}` : money(price); } },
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
      rowHref={(a) => href(`articles/${a.id}`, mod)}
      onNew={() => navigate(href('articles/new', mod))}
      onRemoveFailed={inUse.onRemoveFailed}
      reloadKey={tick}
      above={shopOnly || !dash.any ? undefined : (ctx) => <ArticleDashboard reloadKey={ctx.reloadKey} show={dash.show} hide={dash.hide} />}
      headerIcon={shopOnly ? undefined : <DashboardMenu d={dash} />}
      subRows={{
        noun: 'Varianten',
        of: (a) => variantSubRows(a, { money, unit: lookupLabel, open: (v) => navigate(href(`articles/${a.id}`, mod, { variant: v.id })), href: (v) => href(`articles/${a.id}`, mod, { variant: v.id }) }),
        hit: variantFilterHit,
      }}
      toolbarEnd={(ctx) => <PriceListButton {...ctx} />}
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
  const can = useCan();
  const route = useRoute();
  const mod = route.params.get('module') ?? 'business';
  const units = useLookups('article.unit');
  const partArticles = usePartArticles();
  const inUse = usePartInUse(mod);
  // eine gelöschte Variante wird noch gebraucht: Sie kommt zurück, bei einer Stückliste geht es zur Fundstelle
  const onRejected = useRef<(e: unknown) => void>(() => undefined);
  const service = useMemo(() => ({ get: (x: string) => api.articles.get(x), save: (cmd: Parameters<typeof api.articles.save>[0]) => api.articles.save(cmd).catch((e) => (onRejected.current(e), Promise.reject(e))) }), [api]);
  const ed = useEditor<Article, ArticleInput>(service, id, () => ({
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
    bookingMinutes: null,
    bookingMeet: false,
    bookingOpen: false,
    bookingUserIds: [],
    // Regel 147: jeder Artikel hat mindestens eine Variante
    structure: 'variants',
    variants: [newArticleVariant(newId(), { unitId: units[0]?.id ?? null })],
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
  // vom gesperrten Löschen her (?part=… Artikel oder Variante): zurück geht es zu diesem Artikel
  const partId = route.params.get('part');
  const partOwner = partId ? partArticles.items.find((a) => a.id === partId || a.variants.some((v) => v.id === partId)) : undefined;
  const partHref = partId ? href(`articles/${partOwner?.id ?? partId}`, mod) : null;
  const back = () => navigate(partHref ?? href('articles', mod));
  const [convert, setConvert] = useState<ArticleStructure | null>(null);
  const bookingPeople = useBookingPeople(!!ed.draft?.bookingMinutes);
  if (ed.status === 'loading') return <LoadingState rows={8} />;
  if (ed.status === 'forbidden') return <ForbiddenState what="diesen Artikel" />;
  if (ed.status === 'error') return <ErrorState message={ed.loadError} onRetry={ed.reload} />;
  const d = ed.draft;
  const currencyOptions = useCurrencyOptions('articles', ed.record?.currency);
  const set = ed.update;
  onRejected.current = (e) => {
    const blocked = isApiError(e) ? e.fieldErrors.find((f) => /^(variant|part)\./.test(f.field))?.field.replace(/^\w+\./, '') : undefined;
    const old = ed.record;
    if (!old?.variants.some((v) => v.id === blocked)) return;
    set((x) => {
      const kept = old.variants.filter((v) => v.id === blocked || x.variants.some((y) => y.id === v.id)).map((v) => x.variants.find((y) => y.id === v.id) ?? v);
      const wasDefault = old.variants.some((v) => v.id === blocked && v.isDefault);
      return { ...x, variants: [...kept, ...x.variants.filter((v) => !kept.includes(v))].map((v) => ({ ...v, isDefault: wasDefault ? v.id === blocked : v.isDefault })) };
    });
    // erst mit der wiederhergestellten Variante weg, sonst fragt der Editor nach ungespeicherten Änderungen
    if (partInUse(e)) setTimeout(() => inUse.onRemoveFailed([e]));
  };
  const noVariants = d.structure === 'parts';
  const locked = !!ed.record?.numberLocked && !!ed.record.number;
  const other: ArticleStructure = d.structure === 'parts' ? 'variants' : 'parts';
  const blocked = ed.record ? (ed.dirty ? 'Zuerst speichern.' : convertBlocked(ed.record, other)) : null;
  const CONVERT = { variants: 'In Artikel mit Varianten umwandeln', parts: 'In Stückliste umwandeln' };
  // Feldfehler in Varianten, Lieferanten und Notizen (Pfad wie vom Server, z. B. variants.0.unitId; Regel 86)
  const fe = (path: string) => ed.fieldErrors[path];
  const setS = (sid: string, p: Partial<ArticleSupplier>) => set({ suppliers: d.suppliers.map((v) => (v.id === sid ? { ...v, ...p } : v)) });

  return (
    <div className="pb-6" data-testid="article-editor">
      {inUse.dialog}
      <EditorHeader
        title={d.title || 'Neuer Artikel'}
        badge={ed.record && articleShapeLabel(ed.record) ? <span data-testid="article-shape"><StatusChip tone="accent">{articleShapeLabel(ed.record)}</StatusChip></span> : undefined}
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
              {ed.record && !ro ? (
                <ActionMenu
                  label="Artikel umwandeln"
                  testId="article-convert"
                  triggerClassName="inline-flex size-10 items-center justify-center rounded-lg hover:bg-[var(--default)]"
                  trigger={<ArrowLeftRight size={18} aria-hidden />}
                  actions={[{ key: other, label: CONVERT[other], hint: blocked ?? undefined, isDisabled: !!blocked, onAction: () => setConvert(other) }]}
                />
              ) : null}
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
      <ConfirmDialog
        open={!!convert}
        title={convert === 'parts' ? 'In Stückliste umwandeln?' : 'In Artikel mit Varianten umwandeln?'}
        message={convert === 'parts' ? 'Der Artikel zeigt danach nur noch seine Stückliste. Nummer, Preis, Komponenten und Belege bleiben gleich.' : 'Danach lassen sich weitere Varianten hinzufügen. Nummer, Preis, Komponenten und Belege bleiben gleich.'}
        confirmLabel="Umwandeln"
        onClose={() => setConvert(null)}
        onConfirm={() => {
          setConvert(null);
          void ed.save({ ...d, structure: convert! }).then((s) => s && invalidateArticleCache());
        }}
      />
      <ArticleStickerDialog articles={stickers && ed.record ? [ed.record] : null} onClose={() => setStickers(false)} />
      <div className="grid gap-4 xl:grid-cols-[1fr_440px] items-start">
        <div className="space-y-4 min-w-0">
          <SectionCard title="Beschreibung" icon={FileText}>
            <div className="flex flex-col sm:flex-row gap-4">
              <ArticleImage fileId={d.imageFileId} onChange={(id) => set({ imageFileId: id })} disabled={ro} />
              <div className="flex-1 min-w-0">
                <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_220px] items-start">
                  <TextField label="Titel" required value={d.title} onChange={(v) => set({ title: v })} error={ed.fieldErrors.title} disabled={ro} data-testid="field-title" />
                  <TextField
                    label={noVariants ? 'Artikel-Nummer' : 'Hauptartikelnummer'}
                    placeholder={NUMBER_PLACEHOLDER}
                    value={d.number}
                    onChange={(v) => set(withNumber(d, v, ed.record))}
                    error={ed.fieldErrors.number ?? (noVariants ? fe('variants.0.number') : undefined)}
                    hint={locked ? NUMBER_LOCKED_TEXT : undefined}
                    disabled={ro || locked}
                    data-testid="field-article-number"
                  />
                </div>
                <div className="mt-3">
                  <RichTextField label="Beschreibung" value={d.description} onChange={(v) => set({ description: v })} error={fe('description')} disabled={ro} testId="article-description" />
                </div>
              </div>
            </div>
          </SectionCard>
          <ArticleStructureCards record={ed.record} draft={d} set={set} units={units} articles={partArticles} booking={d.bookingMinutes ? { people: bookingPeople, general: d.bookingUserIds ?? [] } : undefined} removing={partId && partOwner && partHref ? { id: partId, title: partOwner.title, href: partHref } : undefined} openAt={route.params.get('variant')} errors={ed.fieldErrors} ro={ro} />
          <SectionCard title="Lieferanten" icon={Truck} onAdd={ro ? undefined : () => set({ suppliers: [...d.suppliers, newSupplier()] })} addLabel="Lieferant hinzufügen">
            {d.suppliers.length === 0 ? <p className="text-sm text-[var(--muted)]">Keine Lieferanten.</p> : null}
            <div className="space-y-3">
              {d.suppliers.map((s, i) => (
                <SubCard key={s.id} title={`Lieferant ${i + 1}`} icon={Truck} onRemove={ro ? undefined : () => set({ suppliers: d.suppliers.filter((x) => x.id !== s.id) })}>
                  <FormGrid cols={3}>
                    <ContactField
                      label="Lieferant"
                      list={{ cat: 'Lieferant' }}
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
                    ...(v === 'service' ? { brandId: null } : { bookingMinutes: null, bookingMeet: false, bookingOpen: false, bookingUserIds: [] }),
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
          {/* Terminbuchung (Regel 190): nur bei Dienstleistungen */}
          {d.kind === 'service' ? (
            <ArticleBookingCard
              minutes={d.bookingMinutes ?? null}
              meet={d.bookingMeet ?? false}
              open={d.bookingOpen ?? false}
              userIds={d.bookingUserIds ?? []}
              people={bookingPeople}
              variants={d.variants}
              defaultUserId={d.responsibleUserId ?? session.user.id}
              currency={d.currency}
              onChange={set}
              url={ed.record?.bookingOpen && pageUrl ? pageUrl.replace('/artikel/', '/termin/') : null}
              error={fe('bookingMinutes')}
              userError={fe('bookingUserIds')}
              disabled={ro}
            />
          ) : null}
          {/* Entscheid 07.12.2026: Zusatzfelder in der rechten Spalte */}
          <CustomFieldsCard module="articles" values={d.customFields} onChange={(customFields) => set({ customFields })} disabled={ro} />
        </EditorAside>
      </div>
    </div>
  );
}
