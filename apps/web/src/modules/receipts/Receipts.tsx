import {
  companyNameWithLegalForm,
  defaultVariant,
  defaultReceiptOrigin,
  RECEIPT_ORIGIN_TEXT,
  moduleDefaultCurrency,
  contactChannels,
  contactListName,
  formatPostalAddress,
  pickBillingAddress,
  positionHasTitleField,
  positionHeading,
  positionTotal,
  quickDueDate,
  receiptTotals,
  positionHasAmount,
  DEFAULT_VAT_PERCENT,
  type AuditEntry,
  type BankAccount,
  type Contact,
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
  qrStandardOptions,
  resolveQrStandard,
  QR_STANDARD_LABEL,
  type QrStandardChoice,
  type ReceiptPdfLogo,
  type LookupType,
} from '@cmx/contracts';
import { DateField,
  Archive,
  Box,
  Button,
  Copy,
  EditorHeader,
  ErrorState,
  FileText,
  ForbiddenState,
  FormGrid,
  IconButton,
  LoadingState,
  Mail,
  newId,
  notify,
  NumberField,
  Checkbox,
  Plus,
  RadioGroup,
  SectionCard,
  SelectField,
  StatusChip,
  StickyNote,
  SubCard,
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
  type Tone, AlertTriangle, ArrowUpRight, Users } from '@cmx/core';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useApp, useCan, useLookupLabel } from '../../app/context';
import { href, navigate, useRoute } from '../../app/router';
import { useContactOptions, useCurrencyOptions, UserField, ProjectField, DateWithToday } from '../shared/fields';
import { RecordFiles } from '../shared/RecordFiles';
import { ResourceListPage } from '../shared/ResourceListPage';
import { useEditor } from '../shared/useEditor';
import { errorMessage, useDashboardTiles } from '../../app/hooks';
import { DashboardMenu } from '../shared/DashboardMenu';
import { RECEIPT_DASHBOARD_TILES, ReceiptDashboard } from './ReceiptDashboard';
import { ReceiptOriginal } from './ReceiptOriginal';
import { buildReceiptPdf, canDun, letterheadContact, prepareLogo } from './receiptPdf';
import { useSigningStatus } from './Signing';
import { DeliveryRuleCard, ReceiptSendDialog } from './Delivery';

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

export function ReceiptsList() {
  const { api } = useApp();
  const dash = useDashboardTiles('receipts', RECEIPT_DASHBOARD_TILES);
  const fmt = useFormat();
  const route = useRoute();
  const mod = route.params.get('module') ?? 'business';
  const contacts = useContactOptions();
  const name = (id: string | null) => contacts.find((c) => c.value === id)?.label ?? '';
  const columns: ColumnDef<Receipt>[] = [
    { key: 'subject', label: 'Name', width: 200, primary: true, render: (r) => r.subject },
    { key: 'number', label: 'Referenz', width: 140, render: (r) => r.number || '–' },
    { key: 'customer', label: 'Kunde / Organisation', width: 190, render: (r) => name(r.contactId) },
    { key: 'status', label: 'Status', width: 140, render: (r) => <StatusChip tone={RECEIPT_STATUS[r.status].tone}>{RECEIPT_STATUS[r.status].label}</StatusChip> },
    { key: 'origin', label: 'Belegherkunft', width: 130, defaultVisible: false, render: (r) => RECEIPT_ORIGIN_TEXT[r.origin ?? 'created'] },
    { key: 'notes', label: 'Notizen', width: 260, render: (r) => <span className="line-clamp-1">{r.introText}</span> },
    { key: 'total', label: 'Betrag', width: 140, filter: 'none', sortable: false, defaultVisible: false, render: (r) => formatMoney(receiptTotals(r).gross, r.currency) },
    { key: 'receiptDate', label: 'Belegdatum', width: 140, defaultVisible: false, render: (r) => fmt.date(r.receiptDate) },
    { key: 'dueDate', label: 'Fällig', width: 140, defaultVisible: false, render: (r) => fmt.date(r.dueDate) },
    { key: 'serviceFrom', label: 'Leistung von', width: 140, defaultVisible: false, render: (r) => fmt.date(r.serviceFrom) },
    { key: 'serviceTo', label: 'Leistung bis', width: 140, defaultVisible: false, render: (r) => fmt.date(r.serviceTo) },
  ];
  return (
    <ResourceListPage<Receipt>
      listKey="receipts"
      pageKey="receipts"
      perm="receipts"
      entity="receipt"
      backup="receipts"
      service={api.receipts}
      columns={columns}
      rowLabel={(r) => r.subject}
      defaultSort={{ field: 'number', direction: 'desc' }}
      onOpen={(r) => navigate(href(`receipts/${r.id}`, mod))}
      onNew={() => navigate(href('receipts/new', mod))}
      above={dash.any ? (ctx) => <ReceiptDashboard reloadKey={ctx.reloadKey} reload={ctx.reload} show={dash.show} /> : undefined}
      headerIcon={<DashboardMenu d={dash} />}
    />
  );
}

const newPosition = (kind: PositionKind): ReceiptPosition => ({ id: newId(), kind, title: '', articleId: null, variantId: null, serverId: null, quantity: kind === 'section' || kind === 'text' ? null : 1, unitPrice: null, discountPercent: null, vatPercent: positionHasAmount(kind) ? DEFAULT_VAT_PERCENT : null, note: '' });

export function ReceiptEditor({ id }: { id: string }) {
  const { api, session, settings, lookups } = useApp();
  const lookupLabels = (t: LookupType) =>
    lookups
      .filter((l) => l.type === t && l.active)
      .sort((a, b) => a.sortOrder - b.sortOrder || a.label.localeCompare(b.label, 'de-CH'))
      .map((l) => l.label);
  const can = useCan();
  const fmt = useFormat();
  const route = useRoute();
  const mod = route.params.get('module') ?? 'business';
  const contacts = useContactOptions();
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
  const [sendOpen, setSendOpen] = useState(false);
  const [servers, setServers] = useState<Server[]>([]);
  const [articles, setArticles] = useState<Article[]>([]);
  const [banks, setBanks] = useState<BankAccount[]>([]);
  const [history, setHistory] = useState<AuditEntry[]>([]);
  const ed = useEditor<Receipt, ReceiptInput>(api.receipts, id, () => ({
    area: 'sales',
    type: 'quote',
    origin: 'created',
    originalFileId: null,
    subject: '',
    number: '',
    introText: '',
    projectId: null,
    contactId: null,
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
      (a) => {
        const v = defaultVariant(a);
        edUpdate({
          subject: a.title,
          currency: a.currency,
          positions: [{ ...newPosition('article'), title: a.title, articleId: a.id, variantId: v?.id ?? null, unitPrice: v?.salesPrice ?? null, vatPercent: a.vatPercent ?? DEFAULT_VAT_PERCENT, note: v?.receiptDescription ?? '' }],
        } as Partial<ReceiptInput>);
      },
      (e) => notify.error('Artikel nicht übernommen', errorMessage(e)),
    );
  }, [api, isNew, edStatus, articleParam, edUpdate]);
  useEffect(() => {
    api.servers.list({ page: 1, pageSize: 500 }).then((r) => setServers(r.items), () => undefined);
    api.articles.list({ page: 1, pageSize: 500 }).then((r) => setArticles(r.items), () => undefined);
    api.bankAccounts.list({ page: 1, pageSize: 100 }).then((r) => setBanks(r.items), () => undefined);
  }, [api]);
  // G39: neue Belege mit der Standardbank vorbelegen (je Beleg änderbar)
  const defaultBankId = banks.find((b) => b.isDefault && b.active)?.id ?? null;
  const { applyDefaults } = ed;
  useEffect(() => {
    if (defaultBankId) applyDefaults({ bankAccountId: defaultBankId } as Partial<ReceiptInput>);
  }, [defaultBankId, applyDefaults]);
  useEffect(() => {
    if (ed.record) api.audit('receipt', ed.record.id).then(setHistory, () => setHistory([]));
  }, [api, ed.record]);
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

  /** R07: Postanschrift aus Rechnungsadresse des Kontakts ableiten. */
  const applyContact = (cid: string | null) => {
    const c = contacts.find((x) => x.value === cid)?.contact ?? null;
    if (!c) return set({ contactId: cid, billingAddressId: null, postalAddress: '' });
    const addr = pickBillingAddress(c.addresses);
    set({ contactId: cid, billingAddressId: addr?.id ?? null, postalAddress: recipientBlock(c, contacts.map((x) => x.contact), lookupLabel).join('\n') });
  };
  const typeLabel = RECEIPT_TYPES.find((t) => t.value === d.type)?.label ?? '';
  /** E-Mail-Versand: PDF des gespeicherten Belegs (signiert, wenn eingeschaltet – sonst kein Versand) */
  const mailPdf = async () => {
    const { data, missingIssuer, fileName } = buildReceiptPdf(ed.record!, { contacts: contacts.map((c) => c.contact), banks, servers, articles, lookupLabel, date: fmt.date, print: settings.receiptPrint, logo: logo?.forId === logoFileId ? logo.img : null });
    if (missingIssuer) throw new Error('Keine Organisation als „Unsere Firma / Belegaussteller“ markiert. Bitte im Kontakteditor festlegen.');
    const bytes = renderReceiptPdf(data);
    return { fileName, bytes: signing?.enabled && signing.certificate ? await api.signing.sign(bytes, { reason: fileName.replace(/\.pdf$/i, ''), fileName }) : bytes };
  };
  const mailContact = contacts.find((c) => c.value === ed.record?.contactId)?.contact ?? null;
  const contactEmails = Array.from(new Set((mailContact ? contactChannels(mailContact) : []).filter((c) => c.type === 'email' && c.value).map((c) => c.value)));
  const canSend = !ed.isNew && !ed.dirty && !ro && !ed.record?.archived;

  return (
    <div className="pb-6" data-testid="receipt-editor">
      <EditorHeader
        title={d.subject || 'Neuer Beleg'}
        subtitle={d.number ? `${typeLabel} ${d.number}` : typeLabel}
        onAdd={ro ? undefined : ed.isNew ? ed.reset : () => navigate(href('receipts/new', mod))}
        addLabel="Beleg: neu anlegen"
        dirty={ed.dirty}
        onBack={back}
        onCancel={() => (ed.dirty ? (ed.reset(), notify.info('Änderungen verworfen')) : back())}
        onSave={
          ro
            ? undefined
            : async () => {
                const s = await ed.save();
                if (s && ed.isNew) navigate(href(`receipts/${s.id}`, mod), { replace: true });
              }
        }
        saving={ed.saving}
        extraActions={
          <>
            <IconButton
              icon={FileText}
              label="PDF öffnen"
              data-testid="receipt-pdf"
              onPress={() => {
                const { data, missingIssuer, paymentError, fileName } = buildReceiptPdf(d, { contacts: contacts.map((c) => c.contact), banks, servers, articles, lookupLabel, date: fmt.date, print: settings.receiptPrint, logo: logo?.forId === logoFileId ? logo.img : null });
                if (missingIssuer) notify.error('Aussteller fehlt', 'Keine Organisation als „Unsere Firma / Belegaussteller“ markiert. Bitte im Kontakteditor festlegen.');
                if (paymentError) notify.error('Ohne Zahlungs-QR erstellt', paymentError);
                deliverPdf(renderReceiptPdf(data), fileName);
              }}
            />
            {canDun(d, todayIso()) ? (
              <IconButton
                icon={AlertTriangle}
                label="Mahnung als PDF"
                data-testid="receipt-dunning-pdf"
                onPress={() => {
                  const { data, fileName } = buildReceiptPdf(d, { contacts: contacts.map((c) => c.contact), banks, servers, articles, lookupLabel, date: fmt.date, print: settings.receiptPrint, logo: logo?.forId === logoFileId ? logo.img : null, dunning: { date: todayIso(), days: 10 } });
                  deliverPdf(renderReceiptPdf(data), fileName);
                }}
              />
            ) : null}
            <IconButton icon={Mail} label={canSend ? 'Per E-Mail versenden' : ed.dirty || ed.isNew ? 'Per E-Mail versenden (zuerst speichern)' : 'Per E-Mail versenden'} isDisabled={!canSend} onPress={() => setSendOpen(true)} data-testid="receipt-send" />
            <IconButton icon={Copy} label="Duplizieren" isDisabled={ed.isNew || ro} onPress={async () => navigate(href(`receipts/${(await api.receipts.duplicate(ed.record!.id)).id}`, mod))} />
            <IconButton icon={Archive} label="Archivieren" isDisabled={ed.isNew || ro} onPress={async () => (await api.receipts.setArchived(ed.record!.id, true), notify.success('Archiviert'), back())} />
            <IconButton icon={Trash2} label="In Papierkorb" isDisabled={ed.isNew || !can('receipts.delete')} onPress={async () => (await api.receipts.remove(ed.record!.id, ed.record!.version), notify.success('In den Papierkorb verschoben'), back())} />
          </>
        }
      />
      <div className="grid gap-4 xl:grid-cols-[1fr_320px] items-start">
        <div className="space-y-4 min-w-0">
          <SectionCard title="Beleg">
            <div className="flex flex-wrap gap-x-10 gap-y-3">
              <RadioGroup label="Geschäftsbereich" value={d.area} onChange={(v) => set({ area: v, ...(d.origin === defaultReceiptOrigin(d.area) ? { origin: defaultReceiptOrigin(v) } : {}) })} options={AREAS} isDisabled={ro} />
              <RadioGroup label="Belegtyp" value={d.type} onChange={(v) => set({ type: v })} options={RECEIPT_TYPES} isDisabled={ro} />
              {/* Altversion „Belegherkunft“: folgt dem Geschäftsbereich, bis sie manuell geändert wird */}
              <RadioGroup
                label="Belegherkunft"
                value={d.origin}
                onChange={(v) => set({ origin: v, ...(v === 'created' ? { originalFileId: null } : {}) })}
                options={[
                  { value: 'created', label: RECEIPT_ORIGIN_TEXT.created },
                  { value: 'received', label: RECEIPT_ORIGIN_TEXT.received },
                ]}
                isDisabled={ro}
                data-testid="field-origin"
              />
            </div>
            <p className="mt-4 font-semibold text-sm">
              {AREAS.find((a) => a.value === d.area)?.label} · {typeLabel}
            </p>
            <FormGrid cols={3} className="mt-3">
              <TextField label="Betreff" required value={d.subject} onChange={(v) => set({ subject: v })} error={ed.fieldErrors.subject} disabled={ro} data-testid="field-subject" />
              <TextField label="Belegnummer" value={d.number} onChange={() => undefined} readOnly placeholder="Wird beim Speichern vergeben" />
              <ProjectField value={d.projectId} onChange={(v) => set({ projectId: v })} disabled={ro} />
            </FormGrid>
            <TextArea label="Einleitung" className="mt-3" rows={4} value={d.introText} onChange={(v) => set({ introText: v })} disabled={ro} />
            <TextArea label="Postanschrift" className="mt-3" rows={4} value={d.postalAddress} onChange={(v) => set({ postalAddress: v })} disabled={ro} data-testid="field-postal" />
          </SectionCard>

          <SectionCard
            title="Positionen"
            actions={
              ro ? null : (
                <ActionMenu
                  label="Position hinzufügen"
                  trigger={<Plus size={18} aria-hidden />}
                  testId="add-position"
                  actions={[
                    { key: 'article', label: 'Artikelposition', icon: Package, onAction: () => set({ positions: [...d.positions, newPosition('article')] }) },
                    { key: 'server', label: 'Serverposition', icon: ServerIcon, onAction: () => set({ positions: [...d.positions, newPosition('server')] }) },
                    { key: 'section', label: 'Abschnitt', icon: Box, onAction: () => set({ positions: [...d.positions, newPosition('section')] }) },
                    { key: 'text', label: 'Textposition', icon: FileText, onAction: () => set({ positions: [...d.positions, newPosition('text')] }) },
                  ]}
                />
              )
            }
          >
            {d.positions.length === 0 ? <p className="text-sm text-[var(--muted)]">Noch keine Positionen.</p> : null}
            <div className="space-y-3">
              {d.positions.map((p, i) => {
                const art = articles.find((a) => a.id === p.articleId);
                return (
                  <SubCard key={p.id} title={positionHeading(i, p.kind)} icon={p.kind === 'server' ? ServerIcon : Box} onRemove={ro ? undefined : () => set({ positions: d.positions.filter((x) => x.id !== p.id) })} testId={`position-${p.kind}`}>
                    {p.kind === 'article' ? (
                      <FormGrid cols={2} className="mb-3">
                        <SelectField
                          label="Artikel"
                          value={p.articleId}
                          onChange={(aid) => {
                            const a = articles.find((x) => x.id === aid);
                            const v = a?.variants.find((x) => x.isDefault) ?? a?.variants[0];
                            setP(p.id, { articleId: aid, variantId: v?.id ?? null, title: a?.title ?? p.title, unitPrice: v?.salesPrice ?? p.unitPrice, vatPercent: a?.vatPercent ?? p.vatPercent, note: v?.receiptDescription || p.note }); // G13: MWST-Satz des Artikels, danach änderbar
                          }}
                          options={articles.map((a) => ({ value: a.id, label: `${a.number} ${a.title}`.trim() }))}
                          isDisabled={ro}
                        />
                        {art && art.variants.length > 1 ? (
                          <SelectField label="Variante" value={p.variantId} onChange={(vid) => setP(p.id, { variantId: vid, unitPrice: art.variants.find((x) => x.id === vid)?.salesPrice ?? p.unitPrice })} options={art.variants.map((v) => ({ value: v.id, label: v.number || v.name }))} isDisabled={ro} />
                        ) : null}
                      </FormGrid>
                    ) : null}
                    {p.kind === 'server' ? (
                      <SelectField label="Server" className="mb-3" value={p.serverId} onChange={(sid) => setP(p.id, { serverId: sid })} options={servers.map((s) => ({ value: s.id, label: `${s.name} (${s.hostname})` }))} isDisabled={ro} data-testid="position-server-select" />
                    ) : null}
                    {/* R06: Serverposition ohne redundantes Titelfeld */}
                    {positionHasTitleField(p.kind) ? <TextField label="Titel" value={p.title} onChange={(v) => setP(p.id, { title: v })} disabled={ro} data-testid="position-title" /> : null}
                    {p.kind === 'article' || p.kind === 'server' ? (
                      <div className="grid gap-3 grid-cols-2 md:grid-cols-5 mt-3">
                        <NumberField label="Menge" value={p.quantity} onChange={(v) => setP(p.id, { quantity: v })} disabled={ro} />
                        <NumberField label="Preis" value={p.unitPrice} onChange={(v) => setP(p.id, { unitPrice: v })} disabled={ro} />
                        <NumberField label="Rabatt %" value={p.discountPercent} onChange={(v) => setP(p.id, { discountPercent: v })} disabled={ro} />
                        <NumberField label="MWST %" value={p.vatPercent} onChange={(v) => setP(p.id, { vatPercent: v })} error={ed.fieldErrors[`positions.${i}.vatPercent`]} disabled={ro} data-testid="position-vat" list="dl-vat-rates" />
                        <TextField label="Total" value={formatMoney(positionTotal(p), d.currency)} onChange={() => undefined} readOnly />
                      </div>
                    ) : null}
                    <TextArea label="Zusätzliche Notiz" className="mt-3" rows={2} value={p.note} onChange={(v) => setP(p.id, { note: v })} disabled={ro} />
                  </SubCard>
                );
              })}
            </div>
          </SectionCard>
          <SectionCard title="Interne Notizen" icon={StickyNote} warm onAdd={ro ? undefined : () => set({ notes: [{ id: newId(), subjectId: null, date: todayIso(), time: '', text: '' }, ...d.notes] })} addLabel="Notiz hinzufügen">
            {d.notes.map((n) => (
              <SubCard key={n.id} title="Notiz" onRemove={ro ? undefined : () => set({ notes: d.notes.filter((x) => x.id !== n.id) })} className="mb-3">
                <TextArea label="Notiztext" rows={3} value={n.text} onChange={(x) => set({ notes: d.notes.map((y) => (y.id === n.id ? { ...y, text: x } : y)) })} disabled={ro} />
              </SubCard>
            ))}
          </SectionCard>
        </div>

        <div className="space-y-4">
          <SectionCard title="Kontakt" icon={Users}>
            <div className="space-y-3">
              <SelectField label="Kontakt" value={d.contactId} onChange={applyContact} options={contacts.map((c) => ({ value: c.value, label: c.label }))} error={ed.fieldErrors.contactId} isDisabled={ro} data-testid="field-receipt-contact" />
              {contact && contact.addresses.length > 1 ? (
              <SelectField
                label="Rechnungsadresse"
                value={d.billingAddressId}
                onChange={(aid) => {
                  const a = contact.addresses.find((x) => x.id === aid) ?? null;
                  set({ billingAddressId: aid, postalAddress: recipientBlock(contact, contacts.map((x) => x.contact), lookupLabel, a).join('\n') });
                }}
                options={contact.addresses.map((a) => ({ value: a.id, label: `${a.label || a.kind} – ${a.street} ${a.houseNumber}, ${a.postalCode} ${a.city}${a.isBilling ? ' (Rechnung)' : ''}` }))}
                isDisabled={ro}
              />
              ) : null}
              {d.contactId ? (
                <a href={href(`contacts/${d.contactId}`, 'start')} className="inline-flex items-center gap-1 text-sm text-[var(--accent)] hover:underline" data-testid="contact-open">
                  Kontakt öffnen <ArrowUpRight size={14} aria-hidden />
                </a>
              ) : null}
            </div>
          </SectionCard>
          <SectionCard title="Gesamtsumme">
            <dl className="text-sm space-y-1.5" data-testid="receipt-totals">
              <Row k={d.vatIncluded ? 'Zwischensumme (netto)' : 'Zwischensumme'} v={formatMoney(totals.net, d.currency)} />
              {totals.vatLines.map((l) => (
                <Row key={l.rate} k={d.vatIncluded ? `Davon MWST ${l.rate} %` : `Zuzüglich MWST ${l.rate} % auf ${formatMoney(l.base, d.currency)}`} v={formatMoney(l.vat, d.currency)} />
              ))}
              <Row k="Gesamtsumme" v={formatMoney(totals.gross, d.currency)} strong />
              <Row k="Anzahlungen" v={formatMoney(totals.paid, d.currency)} />
              <div className="border-t border-[var(--border)] my-1" />
              <Row k="Offen" v={formatMoney(totals.open, d.currency)} strong />
            </dl>
            {/* Altversion: Preise inkl./exkl. MWST; ohne Betragspositionen manueller Belegbetrag */}
            <div className="mt-3 space-y-2">
              <Checkbox label="Preise inkl. MWST" checked={!!d.vatIncluded} onChange={(v) => set({ vatIncluded: v })} isDisabled={ro} data-testid="field-vat-included" />
              {!d.positions.some((p) => positionHasAmount(p.kind)) ? (
                <NumberField label="Belegbetrag" value={d.manualAmount ?? null} onChange={(v) => set({ manualAmount: v })} disabled={ro} data-testid="field-manual-amount" />
              ) : null}
            </div>
            <p className="mt-2 text-xs text-[var(--muted)]">MWST je Position und Satz; Gesamtsumme in CHF auf 5 Rappen gerundet.</p>
          </SectionCard>
          <SectionCard title="Konditionen">
            <div className="space-y-3">
              <DateWithToday label="Belegdatum" value={d.receiptDate} onChange={(v) => set({ receiptDate: v ?? todayIso() })} disabled={ro} />
              <div>
                <DateField label="Fällig am" value={d.dueDate ?? ''} onChange={(v) => set({ dueDate: v || null })} disabled={ro} data-testid="field-due" />
                {!ro ? (
                  <div className="mt-1.5 flex flex-wrap gap-1" role="group" aria-label="Fälligkeit Schnellwahl">
                    {(['today', 10, 14, 30, 'month_end'] as const).map((o) => (
                      <Button key={String(o)} size="sm" variant="ghost" onPress={() => set({ dueDate: quickDueDate(d.receiptDate, o) })}>
                        {o === 'today' ? 'heute' : o === 'month_end' ? 'Monatsende' : String(o)}
                      </Button>
                    ))}
                  </div>
                ) : null}
              </div>
              <DateWithToday label="Gültig bis" value={d.validUntil} onChange={(v) => set({ validUntil: v })} disabled={ro} />
              <TextField
                label="Leistungszeitraum"
                type="month"
                value={d.servicePeriod}
                onChange={(v) => set({ servicePeriod: v })}
                disabled={ro}
                labelAction={ro ? undefined : <button type="button" className="text-xs text-[var(--accent)] mb-1.5" onClick={() => set({ servicePeriod: todayIso().slice(0, 7) })}>Dieser Monat</button>}
              />
              <DateField label="Leistung von" value={d.serviceFrom ?? ''} onChange={(v) => set({ serviceFrom: v || null })} disabled={ro} data-testid="field-serviceFrom" />
              <DateField label="Leistung bis" value={d.serviceTo ?? ''} onChange={(v) => set({ serviceTo: v || null })} error={ed.fieldErrors.serviceTo} disabled={ro} data-testid="field-serviceTo" />
              <SelectField label="Währung" required value={d.currency} onChange={(v) => v && set({ currency: v })} options={currencyOptions} error={ed.fieldErrors.currency} isDisabled={ro} data-testid="field-currency" />
              <SelectField label="Bankverbindung" value={d.bankAccountId} onChange={(v) => set({ bankAccountId: v })} options={banks.filter((b) => b.active || b.id === d.bankAccountId).map((b) => ({ value: b.id, label: `${b.label} (${b.iban})${isQrIban(b.iban) ? ' · QR-IBAN' : ''}${b.isDefault ? ' · Standard' : ''}` }))} isDisabled={ro} />
              {d.type === 'invoice' ? <QrStandardField d={d} bank={banks.find((b) => b.id === d.bankAccountId) ?? null} contact={contact} error={ed.fieldErrors.qrStandard} onChange={(v) => set({ qrStandard: v })} disabled={ro} /> : null}
              <DateWithToday label="Bezahlt am" value={d.paidOn} onChange={(v) => set({ paidOn: v })} disabled={ro} />
              {!ro && d.type === 'invoice' && d.paymentStatus !== 'paid' && receiptTotals(d).open > 0 ? (
                <Button
                  size="sm"
                  variant="outline"
                  className="self-end"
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
              <SelectField label="Zahlungsstatus" required value={d.paymentStatus} onChange={(v) => v && set({ paymentStatus: v })} options={PAYMENT_STATUS} isDisabled={ro} data-testid="field-payment-status" />
              <TextField label="Zahlungsart" value={d.paymentMethod} onChange={(v) => set({ paymentMethod: v })} disabled={ro} list="dl-payment-method" data-testid="field-paymentMethod" />
              <TextField label="Zahlungsgrund" value={d.paymentReason} onChange={(v) => set({ paymentReason: v })} disabled={ro} list="dl-payment-reason" data-testid="field-paymentReason" />
              <TextArea label="Zahlungsbedingungen" rows={3} value={d.paymentTerms} onChange={(v) => set({ paymentTerms: v })} disabled={ro} data-testid="field-paymentTerms" />
              {!ro && lookupLabels('receipt.paymentTerms').length ? (
                <SelectField
                  aria-label="Vorlage für Zahlungsbedingungen übernehmen"
                  placeholder="Vorlage übernehmen …"
                  value={null}
                  onChange={(v) => v && set({ paymentTerms: v })}
                  options={lookupLabels('receipt.paymentTerms').map((l) => ({ value: l, label: l }))}
                  data-testid="payment-terms-template"
                />
              ) : null}
              {/* Vorschläge aus den Nachschlagetabellen (Altversion: Zahlungsarten, Zahlungsgründe, MWST-Sätze) */}
              <datalist id="dl-payment-method">{lookupLabels('receipt.paymentMethod').map((l) => <option key={l} value={l} />)}</datalist>
              <datalist id="dl-payment-reason">{lookupLabels('receipt.paymentReason').map((l) => <option key={l} value={l} />)}</datalist>
              <datalist id="dl-vat-rates">{lookupLabels('receipt.vatRate').map((l) => Number(l.replace(/[^\d,.-]/g, '').replace(',', '.'))).filter((n) => Number.isFinite(n)).map((n) => <option key={n} value={n} />)}</datalist>
              <SelectField label="Bearbeitungsstatus" required value={d.status} onChange={(v) => v && set({ status: v })} options={Object.entries(RECEIPT_STATUS).map(([value, s]) => ({ value: value as ReceiptStatus, label: s.label }))} isDisabled={ro} data-testid="field-receipt-status" />
            </div>
          </SectionCard>
          <SectionCard title="Teilzahlungen" onAdd={ro ? undefined : () => set({ partialPayments: [...d.partialPayments, { id: newId(), date: todayIso(), amount: 0, note: '' }] })} addLabel="Teilzahlung hinzufügen">
            {d.partialPayments.map((pp) => (
              <div key={pp.id} className="grid grid-cols-[1fr_1fr_auto] gap-2 items-end mb-2">
                <DateField label="Datum" value={pp.date} onChange={(v) => set({ partialPayments: d.partialPayments.map((x) => (x.id === pp.id ? { ...x, date: v } : x)) })} disabled={ro} />
                <NumberField label="Betrag" value={pp.amount} onChange={(v) => set({ partialPayments: d.partialPayments.map((x) => (x.id === pp.id ? { ...x, amount: v ?? 0 } : x)) })} disabled={ro} />
                {!ro ? <IconButton icon={Trash2} label="Teilzahlung entfernen" size="sm" onPress={() => set({ partialPayments: d.partialPayments.filter((x) => x.id !== pp.id) })} /> : null}
              </div>
            ))}
            {/* Altversion: zugeordnete Bankzahlungen (aus „Zahlungen“, hier nur lesend) */}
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
          <SectionCard title="Projektzuordnung">
            <ProjectField label="Zugeordnetes Projekt" value={d.projectId} onChange={(v) => set({ projectId: v })} disabled={ro} />
          </SectionCard>
          {d.origin === 'received' ? <ReceiptOriginal fileId={d.originalFileId} receiptId={ed.record?.id ?? null} onChange={(originalFileId) => set({ originalFileId })} disabled={ro} error={ed.fieldErrors.originalFileId} /> : null}
          <RecordFiles fileIds={d.fileIds} onChange={(fileIds) => set({ fileIds })} link={ed.record ? `receipt:${ed.record.id}` : undefined} disabled={ro} />
          {ed.record && !ro ? <DeliveryRuleCard key={`${ed.record.id}:${ed.record.version}`} receipt={ed.record} emails={contactEmails} makePdf={mailPdf} disabled={!canSend} /> : null}
          <SectionCard title="Aufrufhistorie">
            {history.length === 0 ? <p className="text-sm">Noch keine Aufrufe.</p> : null}
            <ul className="space-y-1 text-xs">
              {history.slice(0, 8).map((h) => (
                <li key={h.id}>
                  {fmt.dateTime(h.at)} · {h.summary}
                </li>
              ))}
            </ul>
          </SectionCard>
          <SectionCard title="Zuständig">
            <UserField value={d.responsibleUserId} onChange={(v) => set({ responsibleUserId: v })} disabled={ro} />
          </SectionCard>
        </div>
      </div>
      {sendOpen && ed.record ? <ReceiptSendDialog open onClose={() => setSendOpen(false)} receipt={ed.record} emails={contactEmails} makePdf={mailPdf} /> : null}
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
export function recipientBlock(c: Contact, all: Contact[], lookupLabel: (id: string | null) => string, addrOverride?: Contact['addresses'][number] | null): string[] {
  const addr = addrOverride ?? pickBillingAddress(c.addresses);
  let names: string[];
  if (c.kind === 'organization') names = [companyNameWithLegalForm(c.companyName || c.displayName, lookupLabel(c.legalFormId))];
  else {
    const org = all.find((x) => x.id === c.organizationId);
    names = [...(org ? [companyNameWithLegalForm(org.companyName || org.displayName, lookupLabel(org.legalFormId))] : []), contactListName(c)];
    if (!addr && org) return formatPostalAddress(names, pickBillingAddress(org.addresses));
  }
  return formatPostalAddress(names, addr);
}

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
