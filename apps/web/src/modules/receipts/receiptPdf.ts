import {
  buildPaymentPart,
  companyNameWithLegalForm,
  contactListName,
  formatPostalAddress,
  groupIban,
  partyFromAddress,
  payrexxVposUrl,
  pickBillingAddress,
  positionTotal,
  receiptPrintFor,
  receiptTotals,
  servicePeriodLabel,
  swissNumber,
  type Article,
  type BankAccount,
  type Contact,
  type PaymentPart,
  type ReceiptInput,
  type ReceiptPdfData,
  type ReceiptPdfLogo,
  type ReceiptPdfRow,
  type ReceiptPrintSettings,
  type ReceiptType,
  type Server,
} from '@cmx/contracts';

/**
 * G40: Belegdaten für den PDF-Erzeuger nach den Regeln der Originalvorlage aufbereiten
 * (Briefkopf, Rücksendezeile, Datumsblock, Spalten nur bei Werten, Lieferschein ohne Preise,
 * Eingangsbeleg mit vertauschten Parteien, Zahlteil nur bei offenen Verkaufsrechnungen).
 */

export const RECEIPT_TYPE_LABEL: Record<ReceiptType, string> = {
  quote: 'Offerte',
  order_confirmation: 'Auftragsbestätigung',
  delivery_note: 'Lieferschein',
  invoice: 'Rechnung',
  credit_note: 'Gutschrift',
  receipt: 'Quittung',
};

/** Telefonnummer wie im Original: +41 44 123 45 67 bzw. 044 123 45 67, sonst unverändert. */
export function formatSwissPhone(raw: string): string {
  let digits = raw.replace(/\D+/g, '');
  if (digits.startsWith('0041')) digits = `41${digits.slice(4)}`;
  if (digits.startsWith('41') && digits.length === 11) {
    const r = digits.slice(2);
    return `+41 ${r.slice(0, 2)} ${r.slice(2, 5)} ${r.slice(5, 7)} ${r.slice(7, 9)}`;
  }
  if (digits.length === 10 && digits[0] === '0') return `${digits.slice(0, 3)} ${digits.slice(3, 6)} ${digits.slice(6, 8)} ${digits.slice(8, 10)}`;
  return raw;
}

const orgName = (c: Contact, lookupLabel: (id: string | null | undefined) => string) =>
  c.kind === 'organization' ? companyNameWithLegalForm(c.companyName || c.displayName, lookupLabel(c.legalFormId)) : contactListName(c);

/** Telefon, E-Mail, Website eines Kontakts (Standardperson zuerst) für die rechte Briefkopfspalte. */
function contactColumn(c: Contact | null | undefined): { text: string; uri?: string }[] {
  if (!c) return [];
  const persons = [...c.persons].sort((a, b) => Number(b.isDefault) - Number(a.isDefault));
  const channels = persons.flatMap((p) => [...p.channels].sort((a, b) => Number(b.isDefault) - Number(a.isDefault)));
  const phone = channels.find((x) => x.type === 'phone' || x.type === 'mobile')?.value.trim() ?? '';
  const email = channels.find((x) => x.type === 'email')?.value.trim() ?? '';
  const web = (c.website || channels.find((x) => x.type === 'website')?.value || '').trim();
  const out: { text: string; uri?: string }[] = [];
  if (phone) out.push({ text: formatSwissPhone(phone), uri: `tel:${phone.replace(/[^0-9+]/g, '')}` });
  if (email) out.push({ text: email });
  if (web) out.push({ text: `www.${web.replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/\/$/, '')}`, uri: websiteUri(web) ?? undefined });
  return out;
}
export const websiteUri = (web: string): string | null => {
  const w = web.trim();
  if (!w || /[\s\x00-\x1f]/.test(w)) return null;
  return /^https?:\/\//i.test(w) ? w : `https://${w}`;
};

/** Briefkopfzeilen: Firma, Ansprechperson, Strasse, „CH PLZ Ort“ (wie Original-Absenderblock). */
function letterheadLines(c: Contact, lookupLabel: (id: string | null | undefined) => string): string[] {
  const person = c.kind === 'organization' ? c.persons.find((p) => p.isDefault) ?? null : null;
  const personName = person ? `${person.firstName} ${person.lastName}`.trim() : '';
  return formatPostalAddress([orgName(c, lookupLabel), personName], pickBillingAddress(c.addresses));
}

export interface ReceiptPdfContext {
  contacts: Contact[];
  banks: BankAccount[];
  servers: Server[];
  articles: Article[];
  lookupLabel: (id: string | null | undefined) => string;
  date: (v: string | null | undefined) => string;
  print: ReceiptPrintSettings | undefined;
  /** Vorbereitetes Logo des Briefkopf-Kontakts (Aussteller bzw. bei Eingangsbelegen Geschäftspartner) */
  logo: ReceiptPdfLogo | null;
  /** Altversion „Mahnung als PDF“: Mahnung zu einer offenen Rechnung (Datum der Mahnung, Zahlungsfrist in Tagen) */
  dunning?: { date: string; days: number };
}

/** Mahnung möglich: eigene Rechnung mit Nummer, offener Betrag und überschrittene Fälligkeit. */
export function canDun(r: Pick<ReceiptInput, 'area' | 'type' | 'number' | 'dueDate' | 'positions' | 'partialPayments' | 'currency' | 'paymentStatus' | 'status'>, today: string): boolean {
  if (r.area === 'purchase' || r.type !== 'invoice' || !r.number || r.status === 'cancelled' || r.paymentStatus === 'paid') return false;
  return !!r.dueDate && r.dueDate < today && receiptTotals(r).open > 0;
}

/** Kontakt, dessen Logo und Kontaktdaten im Briefkopf stehen. */
export function letterheadContact(r: Pick<ReceiptInput, 'area' | 'contactId'>, contacts: Contact[]): Contact | null {
  if (r.area === 'purchase') return contacts.find((c) => c.id === r.contactId) ?? null;
  return contacts.find((c) => c.isOwnCompany && c.kind === 'organization') ?? null;
}

export function buildReceiptPdf(r: ReceiptInput, ctx: ReceiptPdfContext): { data: ReceiptPdfData; missingIssuer: boolean; paymentError: string | null; fileName: string } {
  const issuer = ctx.contacts.find((c) => c.isOwnCompany && c.kind === 'organization') ?? null;
  const counterparty = ctx.contacts.find((c) => c.id === r.contactId) ?? null;
  const incoming = r.area === 'purchase';
  const t = receiptTotals(r);
  const bank = ctx.banks.find((b) => b.id === r.bankAccountId) ?? null;
  const prices = r.type !== 'delivery_note';
  const typeLabel = RECEIPT_TYPE_LABEL[r.type] ?? 'Beleg';
  const dun = ctx.dunning && r.type === 'invoice' ? ctx.dunning : null;
  const title = dun ? `Mahnung zu Rechnung ${r.number}`.trim() : `${typeLabel} ${r.number}`.trim();
  const tpl = receiptPrintFor(ctx.print, r.type);

  // Parteien: bei Eingangsbelegen steht der Geschäftspartner im Briefkopf, wir im Fenster
  const issuerLines = issuer ? letterheadLines(issuer, ctx.lookupLabel) : [];
  const postal = r.postalAddress.split('\n').map((l) => l.trim()).filter(Boolean);
  const headLines = incoming ? postal : issuerLines;
  const headContact = incoming ? counterparty : issuer;

  // Positionen
  let posNo = 0;
  const rows: ReceiptPdfRow[] = r.positions.map((p) => {
    if (p.kind === 'section') return { kind: 'section', pos: null, sku: '', label: p.title, details: p.note.trim() ? [p.note] : [], quantity: '', unit: '', unitPrice: '', discount: '', total: '' };
    if (p.kind === 'text') return { kind: 'item', pos: null, sku: '', label: p.title, details: p.note.trim() ? [p.note] : [], quantity: '', unit: '', unitPrice: '', discount: '', total: '' };
    posNo++;
    const art = ctx.articles.find((a) => a.id === p.articleId);
    const variant = art?.variants.find((v) => v.id === p.variantId) ?? (art ? art.variants.find((v) => v.isDefault) ?? art.variants[0] : undefined);
    const srv = ctx.servers.find((x) => x.id === p.serverId);
    const label = p.kind === 'server' ? `Server ${srv?.name ?? ''}`.trim() : p.title || art?.title || '';
    const attrs = variant ? [variant.size.trim() ? `Grösse: ${variant.size.trim()}` : '', variant.color.trim() ? `Farbe: ${variant.color.trim()}` : ''].filter(Boolean).join('   ') : '';
    const details = [...(p.kind === 'server' && srv?.hostname ? [srv.hostname] : []), ...(variant?.receiptDescription.trim() ? [variant.receiptDescription] : []), ...(attrs ? [attrs] : []), ...(p.note.trim() ? [p.note] : [])];
    const gross = (p.quantity ?? 0) * (p.unitPrice ?? 0);
    const total = positionTotal(p);
    const discount = gross - total > 0.004 ? swissNumber(gross - total) : '';
    return {
      kind: 'item',
      pos: posNo,
      sku: p.kind === 'article' ? variant?.number || art?.number || '' : '',
      label,
      details,
      quantity: p.quantity != null ? swissNumber(p.quantity) : '',
      unit: p.kind === 'article' && variant?.unitId ? ctx.lookupLabel(variant.unitId) : '',
      unitPrice: p.unitPrice != null ? swissNumber(p.unitPrice) : '',
      discount,
      total: swissNumber(total),
    };
  });

  // Summen (Original: Zwischensumme und MWST nur bei Steuerpflicht; Total ohne Währungszusatz)
  const taxable = t.vatLines.some((l) => l.rate > 0);
  const totals = prices && r.positions.some((p) => p.kind === 'article' || p.kind === 'server')
    ? { subtotal: taxable ? swissNumber(t.net) : null, vat: t.vatLines.filter((l) => l.rate > 0).map((l) => `${t.vatIncluded ? 'inkl.' : 'zzgl.'} ${swissNumber(l.rate, 0)}% MwSt. ${swissNumber(l.vat)}`), total: swissNumber(t.gross) }
    : null;
  const openText = swissNumber(t.open).replace(/^-/, '- ');
  const payments = prices && r.type !== 'credit_note' && r.partialPayments.length ? { rows: r.partialPayments.map((pp) => ({ date: ctx.date(pp.date), amount: swissNumber(pp.amount) })), sum: swissNumber(t.paid), open: openText } : null;

  // Zahlteil nur bei offenen ausgehenden Verkaufsrechnungen mit Bankverbindung
  let payment: PaymentPart | null = null;
  let paymentError: string | null = null;
  if (r.type === 'invoice' && r.area === 'sales' && bank && t.open > 0 && r.paymentStatus !== 'paid') {
    const issuerName = issuer ? orgName(issuer, ctx.lookupLabel) : '';
    const debtorAddr = counterparty?.addresses.find((a) => a.id === r.billingAddressId) ?? (counterparty ? pickBillingAddress(counterparty.addresses) : null);
    const res = buildPaymentPart({
      standard: r.qrStandard,
      sepaEnabled: bank.sepaEnabled !== false,
      bic: bank.bic ?? '',
      receiptNumber: r.number || '0',
      message: title,
      currency: r.currency,
      amount: t.open,
      iban: bank.iban,
      creditor: issuer ? partyFromAddress(bank.holder || issuerName, pickBillingAddress(issuer.addresses)) : null,
      debtor: counterparty ? partyFromAddress(orgName(counterparty, ctx.lookupLabel), debtorAddr) : null,
    });
    payment = res.part;
    paymentError = res.error;
  }

  // 3.6 Payrexx wie Altversion: nur eigene (erstellte) Verkaufsrechnungen mit offenem Betrag und eingerichteter Instanz
  let onlinePayment: { url: string } | null = null;
  if (r.type === 'invoice' && r.area === 'sales' && r.origin === 'created' && r.status !== 'cancelled' && r.paymentStatus !== 'paid' && t.open > 0 && ctx.print?.payrexxInstance) {
    const org = counterparty?.kind === 'organization';
    const person = counterparty ? (org ? (counterparty.persons.find((p) => p.isDefault) ?? counterparty.persons[0] ?? null) : null) : null;
    const channels = counterparty ? [...counterparty.persons].sort((a, b) => Number(b.isDefault) - Number(a.isDefault)).flatMap((p) => [...p.channels].sort((a, b) => Number(b.isDefault) - Number(a.isDefault))) : [];
    const url = payrexxVposUrl({
      instance: ctx.print.payrexxInstance,
      terminalId: ctx.print.payrexxTerminalId ?? '',
      open: t.open,
      currency: r.currency,
      purpose: r.number || title,
      contact: {
        company: counterparty && org ? orgName(counterparty, ctx.lookupLabel) : '',
        forename: (person ?? counterparty)?.firstName ?? '',
        surname: (person ?? counterparty)?.lastName ?? '',
        email: channels.find((c) => c.type === 'email')?.value.trim() ?? '',
      },
    });
    if (url) onlinePayment = { url };
  }

  const meta = [
    ...(r.receiptDate ? [{ label: 'Datum', value: ctx.date(r.receiptDate) }] : []),
    ...(r.type === 'invoice' && r.dueDate ? [{ label: 'Fällig bis', value: ctx.date(r.dueDate) }] : []),
    ...(r.type === 'quote' && r.validUntil ? [{ label: 'Gültig bis', value: ctx.date(r.validUntil) }] : []),
    ...(r.serviceFrom || r.serviceTo
      ? [{ label: 'Leistungszeitraum', value: [r.serviceFrom ? ctx.date(r.serviceFrom) : '', r.serviceTo ? ctx.date(r.serviceTo) : ''].filter(Boolean).join(' – ') }]
      : r.servicePeriod
        ? [{ label: 'Leistung für', value: servicePeriodLabel(r.servicePeriod, r.receiptDate) }]
        : []),
  ];
  const mwst = r.type === 'delivery_note' || (incoming && r.type === 'invoice') ? '' : taxable ? (issuer?.vatNumber.trim() ? `MWST-Nr: ${issuer.vatNumber.trim()}` : '') : tpl.exemptNote;
  const website = headContact ? websiteUri(headContact.website) : null;

  return {
    missingIssuer: !issuer,
    paymentError,
    fileName: `${dun ? 'Mahnung' : typeLabel}-${r.number || 'Entwurf'}.pdf`.replace(/\s+/g, '-'),
    data: {
      title,
      profile: tpl.profile,
      letterhead: { lines: headLines, contact: contactColumn(headContact), logo: ctx.logo, logoUri: website },
      senderLine: headLines.join(' • '),
      recipientLines: incoming ? issuerLines : postal,
      meta: dun
        ? [
            { label: 'Datum', value: ctx.date(dun.date) },
            { label: 'Rechnung vom', value: ctx.date(r.receiptDate) },
            ...(r.dueDate ? [{ label: 'Fällig seit', value: ctx.date(r.dueDate) }] : []),
          ]
        : meta,
      bookingNote: incoming,
      subject: dun ? `Mahnung: ${r.subject}` : r.subject,
      introText: dun
        ? `Unsere Rechnung ${r.number} vom ${ctx.date(r.receiptDate)} über ${r.currency} ${swissNumber(t.gross)} ist seit ${ctx.date(r.dueDate)} fällig. ` +
          `Bis heute ist ein Betrag von ${r.currency} ${swissNumber(t.open)} offen. Bitte überweise den offenen Betrag innerhalb von ${dun.days} Tagen. ` +
          'Sollte sich Deine Zahlung mit diesem Schreiben gekreuzt haben, betrachte diese Mahnung bitte als gegenstandslos.'
        : r.introText,
      currency: r.currency,
      prices,
      rows,
      totals,
      payments,
      bankLines: prices && bank && !payment ? [`${bank.bankName} ${bank.holder}`.trim(), `IBAN ${groupIban(bank.iban)}${bank.bic ? ` ${bank.bic}` : ''}`] : null,
      notes: { mwst, paymentTerms: prices ? r.paymentTerms : '', footer: tpl.footer, terms: tpl.terms },
      payment,
      onlinePayment,
    },
  };
}

/**
 * Logo für das PDF vorbereiten: proportional in 56 × 31,5 mm einpassen (Original), auf Weiss
 * flachrechnen (Transparenz) und als JPEG mit ca. 300 dpi liefern. Läuft nur im Browser.
 */
export async function prepareLogo(blob: Blob): Promise<ReceiptPdfLogo | null> {
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error('Logo nicht lesbar'));
      i.src = url;
    });
    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;
    if (!w || !h) return null;
    const scale = Math.min(56 / w, 31.5 / h);
    const widthMm = w * scale;
    const heightMm = h * scale;
    const px = (v: number) => Math.max(1, Math.round((v / 25.4) * 300));
    const cw = Math.min(px(widthMm), Math.max(w, 1) * 2);
    const ch = Math.max(1, Math.round((cw * h) / w));
    const canvas = document.createElement('canvas');
    canvas.width = cw;
    canvas.height = ch;
    const g = canvas.getContext('2d');
    if (!g) return null;
    g.fillStyle = '#fff';
    g.fillRect(0, 0, cw, ch);
    g.drawImage(img, 0, 0, cw, ch);
    const jpeg = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.92));
    if (!jpeg) return null;
    return { jpeg: new Uint8Array(await jpeg.arrayBuffer()), width: cw, height: ch, widthMm, heightMm };
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}
