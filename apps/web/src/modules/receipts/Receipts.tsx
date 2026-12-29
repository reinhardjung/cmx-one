import {
  regionNumber,
  recipientBlock,
  defaultVariant,
  buildMaterialListPdf,
  hasParts,
  positionParts,
  defaultReceiptOrigin,
  RECEIPT_ORIGIN_TEXT,
  moduleDefaultCurrency,
  receiptEmails,
  isReceiptOverdue,
  PAYMENT_STATUS_TEXT,
  RECEIPT_TYPE_TEXT,
  retypeReceiptNumber,
  RECEIPT_RENUMBER_STATUS,
  ADDRESS_KIND_LABEL,
  pickBillingAddress,
  receiptRecipient,
  receiptCopyChoices,
  type ReceiptRef,
  recipientForNewKind,
  usesDeliveryAddress,
  quickDueDate,
  receiptTotals,
  positionHasAmount,
  DEFAULT_VAT_PERCENT,
  type AuditEntry,
  type CmxApi,
  type PayrexxLinkInfo,
  type BankAccount,
  type PartialPayment,
  type Contact,
  type Instance,
  type PositionKind,
  type Receipt,
  type ReceiptInput,
  type ReceiptPosition,
  type ReceiptStatus,
  type ReceiptType,
  type Server,
  type Article,
  renderReceiptPdf,
  isQrIban,
  groupIban,
  qrStandardOptions,
  resolveQrStandard,
  QR_STANDARD_LABEL,
  type QrStandardChoice,
  type ReceiptPdfLogo,
  RECEIPT_STATUS_TEXT,
  partArticleIds,
  pickVariant,
  positionTitle,
  switchedVariant,
  type ArticleVariant,
} from '@cmx/contracts';
import { DateField,
  Timer,
  Box,
  Boxes,
  Button,
  EditorHeader,
  ErrorState,
  FileText,
  ForbiddenState,
  IconButton,
  LoadingState,
  Mail,
  newId,
  notify,
  NumberField,
  Checkbox,
  Plus,
  RadioGroup,
  SearchSelect,
  SectionCard,
  SelectField,
  TextArea,
  TextField,
  todayIso,
  Trash2,
  useFormat,
  formatMoney,
  ActionMenu,
  Server as ServerIcon,
  Package,
  type ColumnDef,
  type Tone, StatusChip, AlertTriangle, ArrowUpRight, Users, ClipboardList, CreditCard, FolderKanban, History, ListOrdered, Wallet,
  exactOptions,
} from '@cmx/core';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useApp, useCan, useLookupLabel } from '../../app/context';
import { href, navigate, useRoute } from '../../app/router';
import { NotesCard } from '../shared/NotesCard';
import { activeContactOption, ContactListLabel, LookupLabel, LookupLabelField, lookupNumberKey, useAddContact, useContactOptions, useCurrencyOptions, useNumberLookup, UserField, ProjectField, useCurrencyFilterOptions } from '../shared/fields';
import { RecordFiles } from '../shared/RecordFiles';
import { ResourceListPage } from '../shared/ResourceListPage';
import { useEditor } from '../shared/useEditor';
import { EditorActions } from '../shared/EditorActions';
import { errorMessage, useDashboardTiles, useReturnToTab } from '../../app/hooks';
import { DashboardMenu } from '../shared/DashboardMenu';
import { AsideCard, EditorAside } from '../shared/EditorAside';
import { RECEIPT_DASHBOARD_TILES, ReceiptDashboard } from './ReceiptDashboard';
import { IntakeHints, ReceiptFiling } from './ReceiptIntake';
import { ReceiptOriginal } from './ReceiptOriginal';
import { buildReceiptPdf, canDun, letterheadContact, prepareLogo } from './receiptPdf';
import { useSigningStatus } from './Signing';
import { DeliveryRuleCard, ReceiptSendDialog } from './Delivery';
import { ReceiptViews } from './ReceiptViews';
import { SendButton } from './SendButton';
import { insertPositions, revealPosition } from './PositionCard';
import { ReceiptPositions } from './ReceiptPositions';
import { ServicePeriodField } from './ServicePeriodField';
import { ServicesDialog } from '../projects/Services';
import { LightTextField } from '../shared/RichTextField';

export const RECEIPT_STATUS: Record<ReceiptStatus, { label: string; tone: Tone }> = {
  draft: { label: 'Entwurf', tone: 'warning' },
  review: { label: 'In Prüfung', tone: 'neutral' },
  sent: { label: 'Versendet', tone: 'accent' },
  accepted: { label: 'Angenommen', tone: 'success' },
  cancelled: { label: 'Storniert', tone: 'danger' },
};
export const RECEIPT_TYPES: { value: ReceiptType; label: string }[] = [
  { value: 'quote', label: 'Offerte' },
  { value: 'order_confirmation', label: 'Auftragsbestätigung' },
  { value: 'delivery_note', label: 'Lieferschein' },
  { value: 'invoice', label: 'Rechnung' },
  { value: 'credit_note', label: 'Gutschrift' },
  { value: 'receipt', label: 'Quittung' },
];
const AREAS = [
  { value: 'sales' as const, label: 'Verkauf' },
  { value: 'purchase' as const, label: 'Einkauf' },
  { value: 'other' as const, label: 'Sonstiges' },
];
const PAYMENT_STATUS = [
  { value: 'not_recorded' as const, label: 'Nicht erfasst' },
  { value: 'open' as const, label: 'Offen' },
  { value: 'partial' as const, label: 'Teilweise bezahlt' },
  { value: 'paid' as const, label: 'Bezahlt' },
  { value: 'overdue' as const, label: 'Überfällig' },
];

/**
 * PDF und E-Mail-Versand direkt aus der Belegliste (14.12.2026) – gleiches PDF wie im Beleg (Logo, QR, Signatur).
 */
function useReceiptActions() {
  const { api, settings } = useApp();
  const fmt = useFormat();
  const can = useCan();
  const lookupLabel = useLookupLabel();
  const signing = useSigningStatus();
  const contacts = useContactOptions();
  const [ctx, setCtx] = useState<{ banks: BankAccount[]; servers: Server[]; instances: Instance[]; articles: Article[] } | null>(null);
  const load = async () => {
    if (ctx) return ctx;
    const [b, s, i, a] = await Promise.all([api.bankAccounts.list({ page: 1, pageSize: 100 }), api.servers.list({ page: 1, pageSize: 500 }), api.instances.list({ page: 1, pageSize: 500 }).catch(() => ({ items: [] as Instance[] })), api.articles.list({ page: 1, pageSize: 500 })]);
    const c = { banks: b.items, servers: s.items, instances: i.items, articles: a.items };
    setCtx(c);
    return c;
  };
  const make = async (r: Receipt) => {
    const c = await load();
    const all = contacts.map((x) => x.contact);
    const issuer = letterheadContact(r, all);
    const logoId = issuer?.photoFileId ?? issuer?.logoFileId ?? null;
    const logo = logoId ? await api.files.content(logoId).then(prepareLogo, () => null) : null;
    const out = buildReceiptPdf(r, { contacts: all, ...c, lookupLabel, date: fmt.date, print: settings.receiptPrint, logo, ...(await payrexxCtx(api, r.id)) });
    if (out.missingIssuer) throw new Error('Keine Organisation als „Unsere Firma / Belegaussteller“ markiert. Bitte im Kontakteditor festlegen.');
    const bytes = renderReceiptPdf(out.data);
    const signed = signing?.enabled && signing.certificate && can('receipts.write') ? await api.signing.sign(bytes, { reason: out.fileName.replace(/\.pdf$/i, ''), fileName: out.fileName }).catch(() => bytes) : bytes;
    return { fileName: out.fileName, bytes: signed };
  };
  const emails = (r: Receipt) => receiptEmails(contacts.find((x) => x.value === r.contactId)?.contact);
  const showPdf = (r: Receipt) => {
    const target = window.open('', '_blank'); // beim Klick öffnen, sonst greift der Popup-Blocker
    make(r).then(
      ({ bytes, fileName }) => openPdf(bytes, fileName, target),
      (e) => (target?.close(), notify.error('PDF nicht erstellt', errorMessage(e))),
    );
  };
  return { showPdf, emails, make, canSend: can('receipts.write') };
}

/** „Als Rechnung duplizieren“ usw. (Regel 165); bei mehreren neuen Belegen öffnet sich der erste */
const duplicateChoices = (api: CmxApi, type: ReceiptType) => receiptCopyChoices(type).map(({ label, types }) => ({ label, run: async (id: string) => (await api.receipts.duplicateAs(id, types))[0]! }));

const NO_RECEIPT = '00000000-0000-4000-8000-000000000000';
/** Payrexx mit API-Zugang: fester CMX-Link je Rechnung statt VPOS; ohne Zugang (oder Fehler) wie bisher */
async function payrexxCtx(api: CmxApi, id: string): Promise<{ payrexxUrl?: string | null; portalUrl?: string | null }> {
  const p = await api.payrexx.link(id).catch(() => null);
  return { portalUrl: p?.portalUrl, ...(p?.api ? { payrexxUrl: p.url } : {}) };
}

export function ReceiptsList() {
  const { api } = useApp();
  const actions = useReceiptActions();
  const [sendFor, setSendFor] = useState<Receipt | null>(null);
  const dash = useDashboardTiles('receipts', RECEIPT_DASHBOARD_TILES);
  const fmt = useFormat();
  const route = useRoute();
  const mod = route.params.get('module') ?? 'business';
  const contacts = useContactOptions();
  const name = (id: string | null) => contacts.find((c) => c.value === id)?.label ?? '';
  const today = todayIso();
  // Original CMX One (ReceiptWorkspace): Betreff, Belegnummer, Belegart, Kontakt, Gesamt, Währung, Zahlungsstatus, Fälligkeit;
  // weitere Spalten über die Spaltenauswahl (ersetzt G16, Entscheid 06.12.2026)
  const amount = (n: number) => regionNumber(n, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const { users } = useApp();
  // Auswahl in den Spaltenfiltern mit festen Werten (27.12.2026, wie Marke und Kategorien bei den Artikeln)
  const currencyOptions = useCurrencyFilterOptions('receipts');
  const columns: ColumnDef<Receipt>[] = [
    {
      key: 'subject',
      label: 'Betreff',
      width: 260,
      primary: true,
      // Vorlage einer wiederkehrenden Rechnung (22.12.2026): erkennbar, damit man den Versand dort wieder abstellt
      render: (r) =>
        r.recurringTemplate ? (
          <span className="inline-flex items-center gap-2">
            {r.subject || r.number}
            <StatusChip tone="accent">wiederkehrend</StatusChip>
          </span>
        ) : (
          r.subject || r.number
        ),
    },
    { key: 'number', label: 'Belegnummer', width: 170, render: (r) => r.number || '–' },
    { key: 'type', label: 'Belegart', width: 140, filter: 'suggest', filterOptions: exactOptions(RECEIPT_TYPE_TEXT), render: (r) => RECEIPT_TYPE_TEXT[r.type] },
    { key: 'customer', label: 'Kontakt', width: 200, render: (r) => name(r.contactId) },
    { key: 'total', label: 'Gesamt', width: 130, amount: true, filter: 'none', sortable: false, render: (r) => <span className="tabular-nums">{amount(receiptTotals(r).gross)}</span> },
    { key: 'currency', label: 'Währung', width: 100, filter: 'suggest', filterOptions: currencyOptions, render: (r) => r.currency },
    {
      key: 'paymentStatus',
      label: 'Zahlungsstatus',
      width: 150,
      filter: 'suggest',
      filterOptions: exactOptions(PAYMENT_STATUS_TEXT),
      render: (r) => {
        const st = isReceiptOverdue(r, today) ? 'overdue' : r.paymentStatus;
        return <span className={st === 'overdue' ? 'text-[var(--danger)] font-medium' : undefined}>{PAYMENT_STATUS_TEXT[st]}</span>;
      },
    },
    {
      key: 'dueDate',
      label: 'Fälligkeit',
      width: 130,
      render: (r) => (isReceiptOverdue(r, today) ? <span className="text-[var(--danger)] font-medium" title="Überfällig" data-testid="receipt-overdue">{fmt.date(r.dueDate)}</span> : fmt.date(r.dueDate)),
    },
    { key: 'area', label: 'Einnahme / Ausgabe', width: 170, defaultVisible: false, filter: 'suggest', filterOptions: [{ value: 'sales', label: 'Einnahme', match: 'sales' }, { value: 'purchase', label: 'Ausgabe', match: 'purchase' }], render: (r) => (r.area === 'purchase' ? 'Ausgabe' : r.area === 'sales' ? 'Einnahme' : '–') },
    { key: 'status', label: 'Bearbeitungsstatus', width: 170, defaultVisible: false, filter: 'suggest', filterOptions: exactOptions(RECEIPT_STATUS_TEXT), render: (r) => RECEIPT_STATUS[r.status].label },
    { key: 'paid', label: 'Anzahlungen', width: 130, amount: true, defaultVisible: false, filter: 'none', sortable: false, render: (r) => <span className="tabular-nums">{amount(receiptTotals(r).paid)}</span> },
    { key: 'open', label: 'Offen', width: 120, amount: true, defaultVisible: false, filter: 'none', sortable: false, render: (r) => { const o = receiptTotals(r).open; return <span className={`tabular-nums ${isReceiptOverdue(r, today) ? 'text-[var(--danger)] font-medium' : ''}`}>{o > 0.004 ? amount(o) : '–'}</span>; } },
    { key: 'receiptDate', label: 'Belegdatum', width: 130, defaultVisible: false, render: (r) => fmt.date(r.receiptDate) },
    { key: 'responsible', label: 'Zuständig', width: 170, defaultVisible: false, filter: 'none', render: (r) => users.find((u) => u.id === r.responsibleUserId)?.displayName ?? '' },
    { key: 'createdAt', label: 'Erstellt', width: 160, defaultVisible: false, filter: 'none', render: (r) => fmt.dateTime(r.createdAt) },
    { key: 'updatedAt', label: 'Geändert', width: 160, defaultVisible: false, filter: 'none', render: (r) => fmt.dateTime(r.updatedAt) },
    { key: 'origin', label: 'Belegherkunft', width: 130, defaultVisible: false, filter: 'suggest', filterOptions: exactOptions(RECEIPT_ORIGIN_TEXT), render: (r) => RECEIPT_ORIGIN_TEXT[r.origin ?? 'created'] },
    { key: 'serviceFrom', label: 'Leistung von', width: 140, defaultVisible: false, render: (r) => fmt.date(r.serviceFrom) },
    { key: 'serviceTo', label: 'Leistung bis', width: 140, defaultVisible: false, render: (r) => fmt.date(r.serviceTo) },
    // Aktionen als Symbole (ohne Filter/Sortierung): PDF anzeigen, per E-Mail senden – Empfänger im Tooltip
    {
      key: 'pdf',
      label: 'PDF anzeigen',
      headerIcon: FileText,
      iconOnly: true,
      filter: 'none',
      sortable: false,
      render: (r) => (
        <span onClick={(e) => e.stopPropagation()} className="inline-flex">
          <IconButton icon={FileText} size="sm" label={`PDF von ${r.number || r.subject} anzeigen`} onPress={() => actions.showPdf(r)} data-testid="row-pdf" />
        </span>
      ),
    },
    {
      key: 'mail',
      label: 'Per E-Mail senden',
      headerIcon: Mail,
      iconOnly: true,
      filter: 'none',
      sortable: false,
      render: (r) => {
        const to = actions.emails(r);
        const tip = !actions.canSend ? 'Keine Berechtigung zum Versenden' : to.length ? `Per E-Mail senden an ${to.join(', ')}` : 'Per E-Mail senden – beim Kontakt ist keine E-Mail-Adresse hinterlegt';
        return (
          <span onClick={(e) => e.stopPropagation()} className="inline-flex" title={tip}>
            <IconButton icon={Mail} size="sm" label={tip} tooltip={false} isDisabled={!actions.canSend || !!r.archived} onPress={() => setSendFor(r)} data-testid="row-mail" />
          </span>
        );
      },
    },
  ];
  return (
    <>
    <ResourceListPage<Receipt>
      listKey="receipts"
      pageKey="receipts"
      perm="receipts"
      entity="receipt"
      backup="receipts"
      stockColumnHidden
      service={api.receipts}
      columns={columns}
      rowLabel={(r) => r.subject}
      defaultSort={{ field: 'number', direction: 'desc' }}
      onOpen={(r) => navigate(href(`receipts/${r.id}`, mod))}
      onNew={() => navigate(href('receipts/new', mod))}
      duplicateAs={(r) => duplicateChoices(api, r.type)}
      above={dash.any ? (ctx) => <ReceiptDashboard reloadKey={ctx.reloadKey} reload={ctx.reload} show={dash.show} hide={dash.hide} /> : undefined}
      headerIcon={<DashboardMenu d={dash} />}
    />
    {sendFor ? <ReceiptSendDialog open onClose={() => setSendFor(null)} receipt={sendFor} emails={actions.emails(sendFor)} makePdf={() => actions.make(sendFor)} /> : null}
    </>
  );
}

const newPosition = (kind: PositionKind): ReceiptPosition => ({ id: newId(), kind, title: '', articleId: null, variantId: null, serverId: null, instanceId: null, quantity: kind === 'section' || kind === 'text' ? null : 1, unitPrice: null, discountPercent: null, vatPercent: positionHasAmount(kind) ? DEFAULT_VAT_PERCENT : null, note: '' });

export function ReceiptEditor({ id }: { id: string }) {
  const { api, session, settings, lookups, refreshLookups } = useApp();
  const vatRates = useNumberLookup('receipt.vatRate');
  const can = useCan();
  const fmt = useFormat();
  const route = useRoute();
  const mod = route.params.get('module') ?? 'business';
  const contacts = useContactOptions();
  const pickContact = useRef<(id: string) => void>(() => undefined);
  const addContact = useAddContact(contacts, (cid) => pickContact.current(cid));
  // Altversion „PDF-Signatur“: mit eigenem Zertifikat signieren, wenn eingeschaltet
  const signing = useSigningStatus();
  const deliverPdf = (bytes: Uint8Array, fileName: string) => {
    if (!signing?.enabled || !signing.certificate || !can('receipts.write')) return openPdf(bytes, fileName);
    const target = window.open('', '_blank');
    api.signing.sign(bytes, { reason: fileName.replace(/\.pdf$/i, ''), fileName }).then(
      (signed) => openPdf(signed, fileName, target),
      (e) => (notify.error('PDF ohne Signatur erstellt', errorMessage(e)), openPdf(bytes, fileName, target)),
    );
  };
  const lookupLabel = useLookupLabel();
  /** Dialog „Leistungen“ offen; mit `afterId` kommen sie direkt unter diese Position */
  const [servicesFor, setServicesFor] = useState<{ afterId?: string } | null>(null);
  /** bei „Offen“ entfernte Teilzahlungen – bis zum Speichern wiederherstellbar */
  const parkedPayments = useRef<PartialPayment[]>([]);
  const [servers, setServers] = useState<Server[]>([]);
  const [instances, setInstances] = useState<Instance[]>([]);
  const [articles, setArticles] = useState<Article[]>([]);
  const [banks, setBanks] = useState<BankAccount[]>([]);
  const [history, setHistory] = useState<AuditEntry[]>([]);
  /** steigt nach jedem Versand: Aufrufhistorie neu laden */
  const [sent, setSent] = useState(0);
  const ed = useEditor<Receipt, ReceiptInput>(api.receipts, id, () => ({
    area: 'sales',
    // Abrechnen aus Meeting: direkt als Rechnung
    type: route.params.get('type') === 'invoice' ? 'invoice' : 'quote',
    origin: 'created',
    originalFileId: null,
    vatIncluded: false,
    manualAmount: null,
    subject: '',
    number: '',
    introText: '',
    // G29: „+“ in der Projektkarte legt den Beleg mit Projekt und Kontakt an
    projectId: route.params.get('project'),
    contactId: route.params.get('contact'),
    billingAddressId: null,
    postalAddress: '',
    positions: [],
    receiptDate: todayIso(),
    dueDate: null,
    validUntil: null,
    servicePeriod: '',
    serviceFrom: null,
    serviceTo: null,
    currency: moduleDefaultCurrency(settings, 'receipts'),
    bankAccountId: null,
    qrStandard: 'auto',
    paidOn: null,
    paymentStatus: 'not_recorded',
    paymentMethod: '',
    paymentReason: '',
    paymentTerms: '',
    status: 'draft',
    partialPayments: [],
    fileIds: [],
    notes: [],
    responsibleUserId: session.user.id,
  }));
  // Altversion „Beleg erstellen“ aus dem Artikel: Artikel als erste Position, Betreff und Währung übernehmen
  const articleParam = route.params.get('article');
  const articleApplied = useRef<string | null>(null);
  const { isNew, status: edStatus, update: edUpdate } = ed;
  useEffect(() => {
    if (!isNew || edStatus !== 'ready' || !articleParam || articleApplied.current === articleParam) return;
    articleApplied.current = articleParam;
    api.articles.get(articleParam).then(
      async (a) => {
        const v = defaultVariant(a);
        // Artikel der Stückliste samt allen Stufen darunter
        const known = new Map([[a.id, a]]);
        for (let open = partArticleIds(a); open.length; ) {
          const found = await Promise.all(open.map((x) => api.articles.get(x)));
          found.forEach((x) => known.set(x.id, x));
          open = [...new Set(found.flatMap(partArticleIds))].filter((x) => !known.has(x));
        }
        edUpdate({
          subject: route.params.get('subject') || a.title,
          currency: a.currency,
          positions: [{ ...newPosition('article'), ...positionParts(v, (id) => known.get(id), newId), title: positionTitle(a, v), articleId: a.id, variantId: v?.id ?? null, articleNumber: v?.number || a.number, unitId: v?.unitId ?? null, unitPrice: v?.salesPrice ?? null, vatPercent: a.vatPercent ?? DEFAULT_VAT_PERCENT, note: v?.receiptDescription ?? '' }],
        } as Partial<ReceiptInput>);
      },
    ).catch((e) => notify.error('Artikel nicht übernommen', errorMessage(e)));
  }, [api, isNew, edStatus, articleParam, edUpdate, route.params]);
  const loadChoices = useCallback(() => {
    api.servers.list({ page: 1, pageSize: 500 }).then((r) => setServers(r.items), () => undefined);
    api.instances.list({ page: 1, pageSize: 500 }).then((r) => setInstances(r.items), () => undefined);
    api.articles.list({ page: 1, pageSize: 1000 }).then((r) => setArticles(r.items), () => undefined);
  }, [api]);
  // im anderen Tab Erfasstes ist nach der Rückkehr ohne Neuladen wählbar; der Beleg selbst bleibt, wie er ist
  useReturnToTab(() => (loadChoices(), void refreshLookups().catch(() => undefined)));
  useEffect(() => {
    loadChoices();
    api.bankAccounts.list({ page: 1, pageSize: 100 }).then((r) => setBanks(r.items), () => undefined);
  }, [api, loadChoices]);
  // G39: neue Belege mit der Standardbank vorbelegen (je Beleg änderbar)
  const defaultBankId = banks.find((b) => b.isDefault && b.active)?.id ?? null;
  const { applyDefaults } = ed;
  useEffect(() => {
    if (defaultBankId) applyDefaults({ bankAccountId: defaultBankId } as Partial<ReceiptInput>);
  }, [defaultBankId, applyDefaults]);
  useEffect(() => {
    if (ed.record) api.audit('receipt', ed.record.id).then(setHistory, () => setHistory([]));
  }, [api, ed.record, sent]);
  // G40: Logo des Briefkopf-Kontakts (Aussteller, bei Eingangsbelegen Geschäftspartner) vorab aufbereiten
  // Briefkopf-Logo = Kontaktbild des Belegausstellers (Kamera-Symbol im Kontakt); früher hochgeladenes Logo nur als Rückfall
  const issuer = letterheadContact(ed.draft, contacts.map((c) => c.contact));
  const logoFileId = issuer?.photoFileId ?? issuer?.logoFileId ?? null;
  const [logo, setLogo] = useState<{ forId: string; img: ReceiptPdfLogo | null } | null>(null);
  useEffect(() => {
    if (!logoFileId) return;
    let alive = true;
    api.files
      .content(logoFileId)
      .then(prepareLogo)
      .then((img) => alive && setLogo({ forId: logoFileId, img }), () => alive && setLogo({ forId: logoFileId, img: null }));
    return () => {
      alive = false;
    };
  }, [api, logoFileId]);
  const d = ed.draft;
  // Payrexx mit API-Zugang: fester CMX-Link je Rechnung (vorab geladen, damit das PDF ohne Wartezeit entsteht)
  const [payLink, setPayLink] = useState<PayrexxLinkInfo | null>(null);
  const payFor = ed.record?.id ?? NO_RECEIPT;
  useEffect(() => {
    let live = true;
    api.payrexx.link(payFor).then(
      (x) => live && setPayLink(x),
      () => live && setPayLink(null),
    );
    return () => {
      live = false;
    };
  }, [api, payFor]);
  const currencyOptions = useCurrencyOptions('receipts', ed.record?.currency);
  const totals = useMemo(() => receiptTotals(d), [d]);
  const ro = !can('receipts.write');
  const back = () => navigate(href('receipts', mod));
  if (ed.status === 'loading') return <LoadingState rows={8} />;
  if (ed.status === 'forbidden') return <ForbiddenState what="diesen Beleg" />;
  if (ed.status === 'error') return <ErrorState message={ed.loadError} onRetry={ed.reload} />;
  const set = ed.update;
  const setP = (pid: string, p: Partial<ReceiptPosition>) => set({ positions: d.positions.map((x) => (x.id === pid ? { ...x, ...p } : x)) });
  const contact = contacts.find((c) => c.value === d.contactId)?.contact ?? null;
  const selectedBank = banks.find((b) => b.id === d.bankAccountId) ?? null;

  /** R07: Postanschrift aus dem Kontakt ableiten: Rechnungsadresse, beim Lieferschein Lieferadresse (Regel 141). */
  const applyContact = (cid: string | null) => {
    const c = contacts.find((x) => x.value === cid)?.contact ?? null;
    if (!c) return set({ contactId: cid, billingAddressId: null, postalAddress: '' });
    set({ contactId: cid, ...receiptRecipient(d, c, contacts.map((x) => x.contact), lookupLabel) });
  };
  pickContact.current = applyContact;
  /** Belegtyp oder Geschäftsbereich wechseln: Lieferschein und Rechnung brauchen je ihre eigene Adresse */
  const setKind = (patch: Partial<ReceiptInput>) => {
    const next = contact ? recipientForNewKind(d, { ...d, ...patch }, contact, contacts.map((x) => x.contact), lookupLabel) : null;
    set({ ...patch, ...next?.recipient });
    if (next?.edited) notify.info('Postanschrift ersetzt', 'Die Anschrift war von Hand geändert. Bitte prüfen.');
  };
  /** E-Mail-Versand: PDF des gespeicherten Belegs (signiert, wenn eingeschaltet – sonst kein Versand) */
  const mailPdf = async () => {
    const { data, missingIssuer, fileName } = buildReceiptPdf(ed.record!, { contacts: contacts.map((c) => c.contact), banks, servers, instances, articles, lookupLabel, date: fmt.date, print: settings.receiptPrint, logo: logo?.forId === logoFileId ? logo.img : null, ...(await payrexxCtx(api, ed.record!.id)) });
    if (missingIssuer) throw new Error('Keine Organisation als „Unsere Firma / Belegaussteller“ markiert. Bitte im Kontakteditor festlegen.');
    const bytes = renderReceiptPdf(data);
    return { fileName, bytes: signing?.enabled && signing.certificate ? await api.signing.sign(bytes, { reason: fileName.replace(/\.pdf$/i, ''), fileName }) : bytes };
  };
  const mailContact = contacts.find((c) => c.value === ed.record?.contactId)?.contact ?? null;
  const contactEmails = receiptEmails(mailContact);
  const canSend = !ed.isNew && !ed.dirty && !ro && !ed.record?.archived;

  // MWST-Satz wie im Original zentral in „Gesamtsumme“: gilt für alle Positionen mit Betrag (je Position gespeichert)
  const amountRates = Array.from(new Set(d.positions.filter((p) => positionHasAmount(p.kind)).map((p) => p.vatPercent ?? DEFAULT_VAT_PERCENT)));
  const currentRate = amountRates.length === 1 ? amountRates[0]! : amountRates.length === 0 ? DEFAULT_VAT_PERCENT : null;
  const rateOptions = Array.from(new Set([...vatRates.options.map((o) => o.value), DEFAULT_VAT_PERCENT, ...amountRates])).sort((a, b) => a - b);
  /** Stückliste der Variante für eine Position; kennt die Auswahl ein Teil nicht (archiviert), ergänzt sie der Server */
  const partsOf = (v: ArticleVariant | undefined): Partial<ReceiptPosition> => {
    const byId = (id: string) => articles.find((x) => x.id === id);
    return positionParts(d.area !== 'purchase' ? v : undefined, byId, newId) ?? { parts: undefined, showParts: undefined, partsCalculated: undefined };
  };
  const variantOf = (p: ReceiptPosition) => {
    const a = articles.find((x) => x.id === p.articleId);
    return a && pickVariant(a, p.variantId);
  };
  const insert = (added: ReceiptPosition[], afterId?: string) => {
    set({ positions: insertPositions(d.positions, added, afterId) });
    if (afterId) revealPosition(added[0]?.id);
  };
  // Server und Instanzen werden immer als „Stück“ verkauft
  const pieceUnitId = lookups.find((l) => l.type === 'article.unit' && ['stück', 'stk', 'stk.'].includes(l.normalized))?.id ?? null;
  const addPosition = (kind: PositionKind, afterId?: string) => insert([{ ...newPosition(kind), ...(positionHasAmount(kind) ? { vatPercent: currentRate ?? DEFAULT_VAT_PERCENT } : {}), ...(kind === 'server' || kind === 'instance' ? { unitId: pieceUnitId } : {}) }], afterId);
  /** Auswahl des „+“ bei den Positionen: im Kartenkopf (am Schluss) und neben jeder Position (direkt darunter) */
  const addMenu = (after?: { id: string; number: number }) => (
    <ActionMenu
      label={after ? `Position unter Position ${after.number} hinzufügen` : 'Position hinzufügen'}
      trigger={<Plus size={18} aria-hidden />}
      testId={after ? 'add-position-below' : 'add-position'}
      actions={[
        { key: 'article', label: 'Artikel', icon: Package, onAction: () => addPosition('article', after?.id) },
        { key: 'section', label: 'Abschnitt', icon: Box, onAction: () => addPosition('section', after?.id) },
        { key: 'server', label: 'Server', icon: ServerIcon, onAction: () => addPosition('server', after?.id) },
        { key: 'instance', label: 'Instanz', icon: Boxes, onAction: () => addPosition('instance', after?.id) },
        { key: 'text', label: 'Text', icon: FileText, onAction: () => addPosition('text', after?.id) },
        // offene Zeit, Artikel und Festpreise des Kunden (22.12.2026)
        ...(d.area === 'sales' && d.type !== 'credit_note' && (ed.record?.status ?? 'draft') === 'draft' ? [{ key: 'services', label: 'Leistungen', icon: Timer, onAction: () => setServicesFor({ afterId: after?.id }) }] : []),
      ]}
    />
  );
  const areaText: Record<string, string> = { sales: 'Geschäftsvorgang mit einem Kunden', purchase: 'Geschäftsvorgang mit einem Lieferanten', other: 'Allgemeiner Geschäftsvorgang' };
  const pdf = (dunning?: boolean) => {
    const { data, missingIssuer, paymentError, fileName } = buildReceiptPdf(d, { contacts: contacts.map((c) => c.contact), banks, servers, instances, articles, lookupLabel, date: fmt.date, print: settings.receiptPrint, logo: logo?.forId === logoFileId ? logo.img : null, portalUrl: payLink?.portalUrl, ...(payLink?.api ? { payrexxUrl: ed.record ? payLink.url : null } : {}), ...(dunning ? { dunning: { date: todayIso(), days: 10 } } : {}) });
    if (missingIssuer) notify.error('Aussteller fehlt', 'Keine Organisation als „Unsere Firma / Belegaussteller“ markiert. Bitte im Kontakteditor festlegen.');
    if (paymentError && !dunning) notify.error('Ohne Zahlungs-QR erstellt', paymentError);
    deliverPdf(renderReceiptPdf(data), fileName);
  };
  const materialList = () => {
    const { data, missingIssuer, fileName } = buildMaterialListPdf(d, { contacts: contacts.map((c) => c.contact), banks, servers, instances, articles, lookupLabel, date: fmt.date, print: settings.receiptPrint, logo: logo?.forId === logoFileId ? logo.img : null });
    if (missingIssuer) notify.error('Aussteller fehlt', 'Keine Organisation als „Unsere Firma / Belegaussteller“ markiert. Bitte im Kontakteditor festlegen.');
    openPdf(renderReceiptPdf(data), fileName);
  };
  /** Verweise auf zugehörige Belege (Regel 165) */
  const refLinks = (list: ReceiptRef[]) =>
    list.map((x, i) => (
      <Fragment key={x.id}>
        {i ? ', ' : ''}
        <a className="text-[var(--accent)] hover:underline" href={href(`receipts/${x.id}`, mod)}>
          {RECEIPT_TYPE_TEXT[x.type]} {x.number}
        </a>
      </Fragment>
    ));
  const shortcut = (label: string, onPress: () => void) => (
    <button key={label} type="button" className="text-xs font-medium text-[var(--foreground)] hover:text-[var(--accent)] px-1" onClick={onPress}>
      {label}
    </button>
  );

  return (
    <div className="pb-6" data-testid="receipt-editor">
      <EditorHeader
        title={d.subject || 'Neuer Beleg'}
        subtitle={<span aria-live="polite">{areaText[d.area]}</span>}
        onAdd={ro ? undefined : ed.isNew ? ed.reset : () => navigate(href('receipts/new', mod), { force: true })}
        addLabel="Beleg: neu anlegen"
        dirty={ed.dirty}
        onBack={back}
        onCancel={() => (ed.dirty ? (ed.reset(), notify.info('Änderungen verworfen')) : back())}
        onSave={
          ro
            ? undefined
            : async () => {
                const s = await ed.save();
                if (s) parkedPayments.current = []; // nach dem Speichern nicht mehr zurückholbar
                // „Abrechnen“ aus einem Meeting: Beleg mit dem Meeting verknüpfen (einmalig)
                const meetingParam = route.params.get('meeting');
                if (s && ed.isNew && meetingParam)
                  await api.meetings.bill(meetingParam, s.id).then(
                    () => notify.success('Meeting als abgerechnet markiert'),
                    (e) => notify.error('Meeting nicht verknüpft', errorMessage(e)),
                  );
                if (s && ed.isNew) navigate(href(`receipts/${s.id}`, mod), { replace: true });
              }
        }
        saving={ed.saving}
        extraActions={
          /* Original CMX One: Aktionen als Symbole in der Kopfzeile; Reihenfolge nach Regel 69 (PDF ganz rechts) */
          <EditorActions
            record={ed.record}
            noun="Beleg"
            readOnly={ro}
            canDelete={can('receipts.delete')}
            dirty={ed.dirty}
            actions={
              <SendButton
                key={ed.record?.id}
                receipt={ed.record}
                emails={contactEmails}
                makePdf={mailPdf}
                onSent={() => setSent((n) => n + 1)}
                blocked={canSend ? null : ro ? 'Keine Berechtigung zum Versenden' : ed.record?.archived ? 'Archivierte Belege werden nicht versendet' : 'Zuerst speichern, dann senden'}
              />
            }
            exports={
              <>
                {canDun(d, todayIso()) ? <IconButton icon={AlertTriangle} label="Mahnung als PDF herunterladen" onPress={() => pdf(true)} data-testid="receipt-dunning-pdf" /> : null}
                {d.positions.some(hasParts) ? <IconButton icon={ClipboardList} label="Materialliste als PDF" onPress={materialList} data-testid="receipt-material" /> : null}
                <IconButton icon={FileText} label="Beleg als PDF herunterladen" onPress={() => pdf()} data-testid="receipt-pdf" />
              </>
            }
            onDuplicate={(rid) => api.receipts.duplicate(rid)}
            duplicateAs={ed.record ? duplicateChoices(api, ed.record.type) : undefined}
            onArchive={(rid, a) => api.receipts.setArchived(rid, a)}
            onRemove={(rid, v) => api.receipts.remove(rid, v)}
            onDuplicated={(nid) => navigate(href(`receipts/${nid}`, mod))}
            onDone={back}
            testIdPrefix="receipt"
          />
        }
      />
      {/* Kopfkarte über beide Spalten wie im Kontakt (Regel 108) */}
      <section className="cmx-card p-4 md:p-6 mb-4" aria-label="Beleg" data-testid="receipt-head">
        <IntakeHints receipt={ed.record} />
        <div className="flex flex-wrap gap-x-14 gap-y-4">
          <RadioGroup label="Geschäftsbereich" value={d.area} onChange={(v) => setKind({ area: v, origin: defaultReceiptOrigin(v), ...(defaultReceiptOrigin(v) === 'created' ? { originalFileId: null } : {}) })} options={AREAS} isDisabled={ro} />
          <RadioGroup label="Belegtyp" value={d.type} onChange={(v) => setKind({ type: v })} options={RECEIPT_TYPES} isDisabled={ro} />
        </div>
        <div className="grid gap-3 mt-4 md:grid-cols-[minmax(0,1fr)_320px]">
          <TextField label="Betreff" placeholder={d.number ? `Leer = ${(RECEIPT_RENUMBER_STATUS.includes(ed.record?.status ?? d.status) && retypeReceiptNumber(d.number, d.type)) || d.number}` : 'Leer = Belegnummer'} value={d.subject} onChange={(v) => set({ subject: v })} error={ed.fieldErrors.subject} disabled={ro} data-testid="field-subject" />
          <TextField label="Belegnummer" value={(d.number && RECEIPT_RENUMBER_STATUS.includes(ed.record?.status ?? d.status) && retypeReceiptNumber(d.number, d.type)) || d.number} onChange={() => undefined} readOnly placeholder="Wird beim Speichern vergeben" />
        </div>
        {ed.record?.createdFrom || ed.record?.copies || ed.record?.related ? (
          <div className="mt-3 space-y-1 text-sm text-[var(--muted)]">
            {ed.record.createdFrom ? <p data-testid="receipt-created-from">Erstellt aus {refLinks([ed.record.createdFrom])}</p> : null}
            {ed.record.copies ? <p data-testid="receipt-copies">Daraus erstellt: {refLinks(ed.record.copies)}</p> : null}
            {ed.record.related ? <p data-testid="receipt-related">Gehört auch dazu: {refLinks(ed.record.related)}</p> : null}
          </div>
        ) : null}
      </section>
      <div className="grid gap-4 grid-cols-[minmax(0,1fr)] xl:grid-cols-[minmax(0,1fr)_320px] items-start">
        <div className="space-y-4 min-w-0">
          <SectionCard title="Beschreibung" icon={FileText}>
            <LightTextField aria-label="Beschreibung" rows={5} value={d.introText} onChange={(v) => set({ introText: v })} error={ed.fieldErrors.introText} disabled={ro} data-testid="field-intro" />
          </SectionCard>

          <SectionCard
            title="Positionen" icon={ListOrdered}
            actions={ro ? null : addMenu()}
          >
            <ReceiptPositions
              positions={d.positions}
              articles={articles}
              servers={servers}
              instances={instances}
              saved={ed.record?.positions}
              pieceUnitId={pieceUnitId}
              ro={ro}
              errors={ed.fieldErrors}
              onChange={(positions) => set({ positions })}
              addMenu={addMenu}
              onVariant={(p, aid, vid) => {
                const a = articles.find((x) => x.id === aid);
                const v = a?.variants.find((x) => x.id === vid);
                // G13: MWST-Satz des Artikels, danach änderbar
                setP(p.id, { ...partsOf(v), articleId: aid, variantId: vid, articleNumber: v ? v.number || a!.number : null, title: a ? positionTitle(a, v) : '', unitPrice: v?.salesPrice ?? p.unitPrice, vatPercent: a?.vatPercent ?? p.vatPercent, note: v?.receiptDescription || p.note, unitId: v?.unitId ?? null });
                if (a && !d.currency) set({ currency: a.currency });
              }}
              onSwitch={(p, a, v, keepPrice) => setP(p.id, switchedVariant(p, a, v, partsOf(v), keepPrice))}
            />
          </SectionCard>
          <NotesCard notes={d.notes} onChange={(notes) => set({ notes })} disabled={ro} errors={ed.fieldErrors} origin={`Beleg „${d.subject}“`} contactId={d.contactId} />
        </div>

        {/* Reihenfolge nach Regel 104 */}
        <EditorAside>
          <SectionCard title="Zuständig" icon={Users}>
            <UserField label="Verantwortlicher" value={d.responsibleUserId} onChange={(v) => set({ responsibleUserId: v })} error={ed.fieldErrors.responsibleUserId} disabled={ro} />
          </SectionCard>
          <AsideCard slot="contact">
            <SectionCard title="Projekt und Kontakt" icon={FolderKanban}>
              <div className="space-y-3">
                {/* Projekt gewählt, noch kein Kontakt: Kontakt des Projekts übernehmen (14.12.2026) */}
                <ProjectField value={d.projectId} onChange={(v, p) => (set({ projectId: v }), !d.contactId && p?.contactId ? applyContact(p.contactId) : undefined)} disabled={ro} />
                <SelectField
                  label={<ContactListLabel />}
                  aria-label="Kontakt"
                  value={d.contactId}
                  onChange={applyContact}
                  options={contacts.filter((c) => activeContactOption(c.contact, d.contactId)).map((c) => ({ value: c.value, label: c.label }))}
                  action={ro ? undefined : addContact}
                  error={ed.fieldErrors.contactId}
                  isDisabled={ro}
                  data-testid="field-receipt-contact"
                  labelAction={
                    d.contactId ? (
                      <a href={href(`contacts/${d.contactId}`, 'start')} className="text-xs text-[var(--accent)] hover:underline mb-1.5 inline-flex items-center gap-0.5" data-testid="contact-open">
                        öffnen <ArrowUpRight size={12} aria-hidden />
                      </a>
                    ) : undefined
                  }
                />
              </div>
              {contact && contact.addresses.length > 1 ? (
                <SelectField
                  label={usesDeliveryAddress(d) ? 'Lieferadresse' : 'Rechnungsadresse'}
                  error={ed.fieldErrors.billingAddressId}
                  className="mt-3"
                  value={d.billingAddressId}
                  onChange={(aid) => {
                    const a = contact.addresses.find((x) => x.id === aid) ?? null;
                    set({ billingAddressId: aid, postalAddress: recipientBlock(contact, contacts.map((x) => x.contact), lookupLabel, a).join('\n') });
                  }}
                  options={contact.addresses.map((a) => ({ value: a.id, label: `${a.label || ADDRESS_KIND_LABEL[a.kind]}${a.label && (a.kind === 'billing' || a.kind === 'delivery') ? ` (${ADDRESS_KIND_LABEL[a.kind]})` : ''} – ${a.street} ${a.houseNumber}, ${a.postalCode} ${a.city}` }))}
                  isDisabled={ro}
                />
              ) : null}
              <TextArea label="Postanschrift" className="mt-3" rows={5} value={d.postalAddress} onChange={(v) => set({ postalAddress: v })} error={ed.fieldErrors.postalAddress} disabled={ro} data-testid="field-postal" />
            </SectionCard>
          </AsideCard>
          <RecordFiles fileIds={d.fileIds} onChange={(fileIds) => set({ fileIds })} link={ed.record ? `receipt:${ed.record.id}` : undefined} disabled={ro} />
          {d.origin === 'received' ? <ReceiptOriginal intake={ed.record?.intake} fileId={d.originalFileId} receiptId={ed.record?.id ?? null} onChange={(originalFileId) => set({ originalFileId })} disabled={ro} error={ed.fieldErrors.originalFileId} /> : null}
          {ed.record?.filedIn ? <ReceiptFiling draft={d} path={ed.record.filedIn} onChange={(filingYear) => set({ filingYear })} disabled={ro} error={ed.fieldErrors.filingYear} /> : null}
          <SectionCard title="Gesamtsumme" icon={Wallet}>
            <SearchSelect
              label="MWST für alle Positionen"
              aria-label="MWST für alle Positionen"
              value={currentRate === null ? null : String(currentRate)}
              placeholder="Gemischt"
              onChange={(v) => v !== null && set({ positions: d.positions.map((p) => (positionHasAmount(p.kind) ? { ...p, vatPercent: Number(v) } : p)) })}
              options={rateOptions.map((n) => ({ value: String(n), label: `${n} %`, loose: !vatRates.options.some((o) => o.value === n) }))}
              onCreate={ro ? undefined : vatRates.onCreate}
              inactive={vatRates.inactive}
              normalize={lookupNumberKey}
              strict
              isRequired
              isDisabled={ro}
              data-testid="field-vat-rate"
            />
            <dl className="text-sm space-y-1.5 mt-3" data-testid="receipt-totals">
              {totals.vatLines.length ? (
                <>
                  <Row k={d.vatIncluded ? 'Zwischensumme (netto)' : 'Zwischensumme'} v={formatMoney(totals.net, d.currency)} />
                  {totals.vatLines.map((l) => (
                    <Row key={l.rate} k={d.vatIncluded ? `Davon MWST ${l.rate} %` : `Zuzüglich MWST ${l.rate} %`} v={formatMoney(l.vat, d.currency)} />
                  ))}
                </>
              ) : null}
              <Row k="Gesamtsumme" v={formatMoney(totals.gross, d.currency)} />
              <Row k="Anzahlungen" v={formatMoney(totals.paid, d.currency)} />
              <Row k="Offen" v={formatMoney(totals.open, d.currency)} />
            </dl>
            <div className="mt-3 space-y-2">
              {/* Entscheid 14.12.2026: Preise immer exklusiv MWST, MWST je Position. Ältere Belege mit „inkl.“ lassen sich nur noch umstellen. */}
              {d.vatIncluded ? <Checkbox label="Preise inkl. MWST (ältere Belege)" checked onChange={(v) => set({ vatIncluded: v })} isDisabled={ro} data-testid="field-vat-included" /> : null}
              {!d.positions.some((p) => positionHasAmount(p.kind)) ? (
                <NumberField label="Belegbetrag" value={d.manualAmount ?? null} onChange={(v) => set({ manualAmount: v })} error={ed.fieldErrors.manualAmount} disabled={ro} data-testid="field-manual-amount" />
              ) : null}
            </div>
          </SectionCard>
          <SectionCard title="Konditionen" icon={ClipboardList}>
            <div className="space-y-3">
              <DateField label="Belegdatum" value={d.receiptDate} onChange={(v) => set({ receiptDate: v || todayIso() })} error={ed.fieldErrors.receiptDate} disabled={ro} data-testid="field-receipt-date" />
              <DateField
                label="Fällig am"
                error={ed.fieldErrors.dueDate}
                value={d.dueDate ?? ''}
                onChange={(v) => set({ dueDate: v || null })}
                disabled={ro}
                data-testid="field-due"
                labelAction={
                  ro ? undefined : (
                    <span className="flex flex-wrap justify-end gap-0.5 mb-1" role="group" aria-label="Fälligkeit Schnellwahl">
                      {(['today', 10, 14, 30, 'month_end'] as const).map((o) => shortcut(o === 'today' ? 'heute' : o === 'month_end' ? 'Monatsende' : String(o), () => set({ dueDate: quickDueDate(d.receiptDate, o) })))}
                    </span>
                  )
                }
              />
              {d.type === 'quote' ? <DateField label="Gültig bis" value={d.validUntil ?? ''} onChange={(v) => set({ validUntil: v || null })} error={ed.fieldErrors.validUntil} disabled={ro} /> : null}
              <ServicePeriodField
                value={d}
                onChange={set}
                error={ed.fieldErrors.servicePeriod ?? ed.fieldErrors.serviceTo}
                disabled={ro}
              />
              <SelectField label="Währung" required value={d.currency} onChange={(v) => v && set({ currency: v })} options={currencyOptions} error={ed.fieldErrors.currency} isDisabled={ro} data-testid="field-currency" />
              <div>
                <SelectField label="Bankverbindung" value={d.bankAccountId} onChange={(v) => set({ bankAccountId: v })} error={ed.fieldErrors.bankAccountId} options={banks.filter((b) => b.active || b.id === d.bankAccountId).map((b) => ({ value: b.id, label: `${b.label}${b.isDefault ? ' · Standard' : ''}` }))} isDisabled={ro} data-testid="field-bank" />
                {selectedBank ? (
                  <p className="mt-1 text-xs text-[var(--muted)] break-all">
                    {selectedBank.holder ? <span className="block">{selectedBank.holder}</span> : null}
                    <span className="block" data-testid="bank-iban">
                      {groupIban(selectedBank.iban)}
                      {isQrIban(selectedBank.iban) ? ' · QR-IBAN' : ''}
                    </span>
                    {selectedBank.bic ? <span className="block">{selectedBank.bic}</span> : null}
                  </p>
                ) : null}
              </div>
              {d.type === 'invoice' ? <QrStandardField d={d} bank={banks.find((b) => b.id === d.bankAccountId) ?? null} contact={contact} error={ed.fieldErrors.qrStandard} onChange={(v) => set({ qrStandard: v })} disabled={ro} /> : null}
              <DateField label="Bezahlt am" value={d.paidOn ?? ''} onChange={(v) => set({ paidOn: v || null })} error={ed.fieldErrors.paidOn} disabled={ro} data-testid="field-paid-on" />
              <SelectField
                label="Zahlungsstatus"
                error={ed.fieldErrors.paymentStatus}
                required
                value={d.paymentStatus}
                onChange={(v) => {
                  if (!v) return;
                  // 14.12.2026: „Offen“ entfernt Teil-/Anzahlungen; „Teilweise bezahlt“ holt sie bis zum Speichern zurück
                  if (v === 'open' && d.partialPayments.length) {
                    parkedPayments.current = d.partialPayments;
                    set({ paymentStatus: v, partialPayments: [] });
                  } else if (v === 'partial' && !d.partialPayments.length && parkedPayments.current.length) {
                    set({ paymentStatus: v, partialPayments: parkedPayments.current });
                  } else set({ paymentStatus: v });
                }}
                options={PAYMENT_STATUS}
                isDisabled={ro}
                data-testid="field-payment-status"
              />
              {!ro && d.type === 'invoice' && d.paymentStatus !== 'paid' && receiptTotals(d).open > 0 ? (
                <Button
                  size="sm"
                  variant="outline"
                  onPress={() => {
                    // Altversion „Rechnung als bezahlt erfassen“: offenen Betrag als Zahlung von heute buchen
                    const open = receiptTotals(d).open;
                    set({ partialPayments: [...d.partialPayments, { id: newId(), date: todayIso(), amount: open, note: 'Als bezahlt erfasst' }], paymentStatus: 'paid', paidOn: todayIso() });
                    notify.info('Als bezahlt erfasst', `${formatMoney(open, d.currency)} als Zahlung von heute gebucht – bitte speichern.`);
                  }}
                  data-testid="mark-paid"
                >
                  Als bezahlt erfassen
                </Button>
              ) : null}
              {/* Zahlungsart und -grund aus den Nachschlagetabellen (durchsuchbar; Klick aufs Label öffnet die Tabelle), 14.12.2026 */}
              <LookupLabelField
                label={<LookupLabel type="receipt.paymentMethod">Zahlungsart</LookupLabel>}
                aria-label="Zahlungsart"
                type="receipt.paymentMethod"
                value={d.paymentMethod}
                onChange={(v) => set({ paymentMethod: v })}
                error={ed.fieldErrors.paymentMethod}
                disabled={ro}
                testId="field-paymentMethod"
              />
              <LookupLabelField
                label={<LookupLabel type="receipt.paymentReason">Zahlungsgrund</LookupLabel>}
                aria-label="Zahlungsgrund"
                type="receipt.paymentReason"
                value={d.paymentReason}
                onChange={(v) => set({ paymentReason: v })}
                error={ed.fieldErrors.paymentReason}
                disabled={ro}
                testId="field-paymentReason"
              />
              <LightTextField label="Zahlungsbedingungen" rows={3} value={d.paymentTerms} onChange={(v) => set({ paymentTerms: v })} error={ed.fieldErrors.paymentTerms} disabled={ro} data-testid="field-paymentTerms" />
              {!ro && (lookups.some((l) => l.type === 'receipt.paymentTerms' && l.active) || can('lookups.write')) ? (
                <LookupLabelField type="receipt.paymentTerms" aria-label="Vorlage für Zahlungsbedingungen übernehmen" placeholder="Vorlage übernehmen …" value="" onChange={(v) => v && set({ paymentTerms: v })} testId="payment-terms-template" />
              ) : null}
              <SelectField label="Bearbeitungsstatus" required value={d.status} onChange={(v) => v && set({ status: v })} error={ed.fieldErrors.status} options={Object.entries(RECEIPT_STATUS).map(([value, s]) => ({ value: value as ReceiptStatus, label: s.label }))} isDisabled={ro} data-testid="field-receipt-status" />
            </div>
          </SectionCard>
          <SectionCard title="Teilzahlungen" icon={CreditCard} onAdd={ro ? undefined : () => set({ partialPayments: [...d.partialPayments, { id: newId(), date: todayIso(), amount: 0, note: '' }] })} addLabel="Teilzahlung hinzufügen">
            {d.partialPayments.map((pp, i) => (
              <div key={pp.id} className="grid grid-cols-[1fr_1fr_auto] gap-2 items-end mb-2">
                <DateField label={`Teilzahlung ${i + 1} Datum`} value={pp.date} onChange={(v) => set({ partialPayments: d.partialPayments.map((x) => (x.id === pp.id ? { ...x, date: v } : x)) })} error={ed.fieldErrors[`partialPayments.${i}.date`]} disabled={ro} />
                <NumberField label="Betrag" value={pp.amount} onChange={(v) => set({ partialPayments: d.partialPayments.map((x) => (x.id === pp.id ? { ...x, amount: v ?? 0 } : x)) })} error={ed.fieldErrors[`partialPayments.${i}.amount`]} disabled={ro} />
                {!ro ? <IconButton icon={Trash2} label={`Teilzahlung ${i + 1} entfernen`} size="sm" onPress={() => set({ partialPayments: d.partialPayments.filter((x) => x.id !== pp.id) })} /> : null}
              </div>
            ))}
            {/* zugeordnete Bankzahlungen (aus „Zahlungen“, hier nur lesend) */}
            {d.assignedPayments?.length ? (
              <div className="mt-2" data-testid="assigned-payments">
                <div className="text-xs font-semibold text-[var(--muted)] mb-1">Zugeordnete Bankzahlungen</div>
                <ul className="space-y-1 text-sm">
                  {d.assignedPayments.map((p) => (
                    <li key={p.transactionId} className="flex items-center gap-2">
                      <span className="text-[var(--muted)] tabular-nums">{fmt.date(p.date)}</span>
                      <span className="flex-1 truncate">{p.counterparty || 'Bankzahlung'}</span>
                      <span className="tabular-nums">{formatMoney(p.amount, d.currency)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </SectionCard>
          {ed.record && !ro ? <DeliveryRuleCard key={`${ed.record.id}:${ed.record.version}`} receipt={ed.record} emails={contactEmails} makePdf={mailPdf} disabled={!canSend} /> : null}
          <SectionCard title="Aufrufhistorie" icon={History}>
            <ReceiptViews receipt={ed.record} history={history} reloadKey={sent} />
          </SectionCard>
        </EditorAside>
      </div>
      {servicesFor ? <ServicesDialog receipt={d} receiptId={ed.record?.id ?? null} onClose={() => setServicesFor(null)} onAdd={(positions) => (insert(positions.map((p) => ({ ...p, ...partsOf(variantOf(p)) })), servicesFor.afterId), setServicesFor(null))} /> : null}
    </div>
  );
}

/** Land der Rechnungsadresse (für den QR-Vorschlag bei CH-/LI-IBAN in EUR). */
function debtorCountryOf(r: Pick<ReceiptInput, 'billingAddressId'>, c: Contact | null | undefined): string | null {
  if (!c) return null;
  const a = c.addresses.find((x) => x.id === r.billingAddressId) ?? pickBillingAddress(c.addresses);
  return a?.countryCode || null;
}

/** G03: QR-Standard je Rechnung – Vorschlag automatisch, bei gültigen Alternativen manuell wählbar. */
function QrStandardField({ d, bank, contact, error, onChange, disabled }: { d: ReceiptInput; bank: BankAccount | null; contact: Contact | null; error?: string; onChange: (v: QrStandardChoice) => void; disabled: boolean }) {
  if (!bank) return <SelectField label="Zahlungs-QR" value={'none' as QrStandardChoice} onChange={() => undefined} options={[{ value: 'none', label: 'Ohne QR – keine Bankverbindung' }]} allowEmpty={false} isDisabled data-testid="field-qr-standard" />;
  const opts = qrStandardOptions({ iban: bank.iban, currency: d.currency, sepaEnabled: bank.sepaEnabled !== false, bic: bank.bic, debtorCountry: debtorCountryOf(d, contact) });
  const choice = d.qrStandard || 'auto';
  const resolved = resolveQrStandard(choice, opts);
  const options: { value: QrStandardChoice; label: string }[] = [
    { value: 'auto', label: `Automatisch – ${QR_STANDARD_LABEL[opts.suggested]}` },
    ...opts.allowed.map((s) => ({ value: s, label: QR_STANDARD_LABEL[s] })),
    ...(choice !== 'auto' && !opts.allowed.includes(choice) ? [{ value: choice, label: `${QR_STANDARD_LABEL[choice]} (nicht möglich)` }] : []),
  ];
  return (
    <div>
      <SelectField label="Zahlungs-QR" value={choice} onChange={(v) => v && onChange(v)} options={options} allowEmpty={false} error={error ?? resolved.error} isDisabled={disabled || (opts.allowed.length < 2 && choice === 'auto')} data-testid="field-qr-standard" />
      {!resolved.error && !error ? <p className="mt-1 text-xs text-[var(--muted)]" data-testid="qr-standard-hint">{opts.reason}</p> : null}
    </div>
  );
}

function Row({ k, v, strong }: { k: string; v: string; strong?: boolean }) {
  return (
    <div className="flex justify-between gap-2">
      <dt className={strong ? 'font-semibold' : 'text-[var(--muted)]'}>{k}</dt>
      <dd className={`tabular-nums ${strong ? 'font-semibold' : ''}`}>{v}</dd>
    </div>
  );
}

/** Empfängerzeilen (R05/R07): Firmenname inkl. Gesellschaftsform; Personen mit Organisation. */

/** Echtes PDF im PDF-Viewer des Browsers öffnen (neuer Tab); falls Pop-ups gesperrt sind, wird es heruntergeladen. */
function openPdf(bytes: Uint8Array, fileName: string, target?: Window | null) {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/pdf' }));
  // Bereits beim Klick geöffnetes Fenster (Signatur läuft asynchron, sonst greift der Popup-Blocker)
  let w: Window | null = null;
  if (target === undefined) w = window.open(url, '_blank');
  else if (target && !target.closed && target.location) {
    target.location.href = url;
    w = target;
  }
  if (!w) {
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
