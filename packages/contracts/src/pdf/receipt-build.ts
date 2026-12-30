import { buildPaymentPart, groupIban, partyFromAddress, type PaymentPart } from './payment';
import { payrexxAmount, payrexxVposUrl } from './payrexx';
import type { ReceiptPdfData, ReceiptPdfLogo, ReceiptPdfRow } from './receipt-pdf';
import { companyNameWithLegalForm, contactListName, formatPostalAddress, isFreeInvoice, pickBillingAddress, pickReceiptAddress, positionHasAmount, positionTotal, receiptPrintFor, receiptTotals, swissNumber } from '../rules';
import { escapeHtml } from '../light-text';
import { pickVariant, positionNumber, receiptPartLines } from '../parts';
import { hasPortalAccess } from '../portal';
import { servicePeriodText } from '../service-period';
import { billingChannels, receiptEmails, type Article, type BankAccount, type Contact, type Instance, type ReceiptInput, type ReceiptPrintSettings, type ReceiptType, type Server } from '../domain';

/**
 * Liegt seit 20.12.2026 in den Verträgen, damit auch der Server (Rechnungslauf der Abos) Beleg-PDFs erzeugen kann.
 *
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

/** Telefon, E-Mail, Website eines Kontakts (Art „Rechnung“ zuerst, sonst Standard) für die rechte Briefkopfspalte. */
export function contactColumn(c: Contact | null | undefined): { text: string; uri?: string }[] {
  if (!c) return [];
  const channels = billingChannels(c);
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
export function letterheadLines(c: Contact, lookupLabel: (id: string | null | undefined) => string): string[] {
  const person = c.kind === 'organization' ? c.persons.find((p) => p.isDefault) ?? null : null;
  const personName = person ? `${person.firstName} ${person.lastName}`.trim() : '';
  return formatPostalAddress([orgName(c, lookupLabel), personName], pickBillingAddress(c.addresses));
}

export interface ReceiptPdfContext {
  contacts: Contact[];
  banks: BankAccount[];
  servers: Pick<Server, 'id' | 'name' | 'hostname'>[];
  instances: Pick<Instance, 'id' | 'name' | 'domain'>[];
  articles: Article[];
  lookupLabel: (id: string | null | undefined) => string;
  date: (v: string | null | undefined) => string;
  print: ReceiptPrintSettings | undefined;
  /** Vorbereitetes Logo des Briefkopf-Kontakts (Aussteller bzw. bei Eingangsbelegen Geschäftspartner) */
  logo: ReceiptPdfLogo | null;
  /** Altversion „Mahnung als PDF“: Mahnung zu einer offenen Rechnung (Datum der Mahnung, Zahlungsfrist in Tagen) */
  dunning?: { date: string; days: number };
  /**
   * Payrexx mit API-Zugang (22.12.2026): fester CMX-Link je Rechnung statt VPOS (Zahlung wird automatisch verbucht).
   * undefined = kein API-Zugang → VPOS wie Altversion; null = API-Zugang, aber kein Link → kein Kasten.
   */
  payrexxUrl?: string | null;
  /** Kundenportal (Regel 152): Adresse unter Telefon und E-Mail, nur bei Kunden mit freigeschalteter Adresse */
  portalUrl?: string | null;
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

/** Betreff ohne eigenen Inhalt: leer, nur die Belegnummer oder Belegart samt Nummer; beides steht schon im Titel (Regel 108). */
export function repeatsReceiptNumber({ subject, number, type }: Pick<ReceiptInput, 'subject' | 'number' | 'type'>): boolean {
  const norm = (v: string) => v.trim().replace(/\s+/g, ' ').toLowerCase();
  const s = norm(subject);
  return !s || s === norm(number) || s === norm(`${RECEIPT_TYPE_LABEL[type] ?? 'Beleg'} ${number}`);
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
    const variant = art && pickVariant(art, p.variantId);
    const srv = p.kind === 'server' ? ctx.servers.find((x) => x.id === p.serverId) : undefined;
    const inst = p.kind === 'instance' ? ctx.instances.find((x) => x.id === p.instanceId) : undefined;
    const label = p.kind === 'server' ? `Server ${srv?.name ?? ''}`.trim() : p.kind === 'instance' ? `Instanz ${inst?.name ?? ''}`.trim() : p.title || art?.title || '';
    const attrs = variant ? [variant.size.trim() ? `Grösse: ${variant.size.trim()}` : '', variant.color.trim() ? `Farbe: ${variant.color.trim()}` : ''].filter(Boolean).join('   ') : '';
    const partLines = p.showParts ? receiptPartLines(p, ctx.lookupLabel) : [];
    const details = [...(srv?.hostname ? [srv.hostname] : []), ...(inst?.domain && inst.domain !== inst.name ? [inst.domain] : []), ...(variant?.receiptDescription.trim() ? [variant.receiptDescription] : []), ...(attrs ? [attrs] : []), ...(partLines.length ? [`<ul>${partLines.map((l) => `<li>${escapeHtml(l)}</li>`).join('')}</ul>`] : []), ...(p.note.trim() ? [p.note] : [])];
    const gross = (p.quantity ?? 0) * (p.unitPrice ?? 0);
    const total = positionTotal(p);
    const discount = gross - total > 0.004 ? swissNumber(gross - total) : '';
    return {
      kind: 'item',
      pos: posNo,
      sku: p.kind === 'article' ? positionNumber(p, art) : '',
      label,
      details,
      quantity: p.quantity != null ? swissNumber(p.quantity) : '',
      unit: p.unitId ? ctx.lookupLabel(p.unitId) : p.kind === 'article' && variant?.unitId ? ctx.lookupLabel(variant.unitId) : '',
      unitPrice: p.unitPrice != null ? swissNumber(p.unitPrice) : '',
      discount,
      total: swissNumber(total),
    };
  });

  // Summen (Original: Zwischensumme und MWST nur bei Steuerpflicht; Total ohne Währungszusatz)
  const taxable = t.vatLines.some((l) => l.rate > 0);
  const totals = prices && r.positions.some((p) => positionHasAmount(p.kind))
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
    const url = ctx.payrexxUrl !== undefined ? (payrexxAmount(t.open) ? ctx.payrexxUrl : null) : payrexxVposUrl({
      instance: ctx.print.payrexxInstance,
      terminalId: ctx.print.payrexxTerminalId ?? '',
      open: t.open,
      currency: r.currency,
      purpose: r.number || title,
      contact: {
        company: counterparty && org ? orgName(counterparty, ctx.lookupLabel) : '',
        forename: (person ?? counterparty)?.firstName ?? '',
        surname: (person ?? counterparty)?.lastName ?? '',
        email: receiptEmails(counterparty)[0] ?? '',
      },
    });
    if (url) onlinePayment = { url };
  }

  // Rechnung über 0: nichts zu bezahlen, also weder Frist noch Bankverbindung (Regel 151)
  const free = isFreeInvoice(r);
  const meta = [
    ...(r.receiptDate ? [{ label: 'Datum', value: ctx.date(r.receiptDate) }] : []),
    ...(r.type === 'invoice' && r.dueDate && !free ? [{ label: 'Fällig bis', value: ctx.date(r.dueDate) }] : []),
    ...(r.type === 'quote' && r.validUntil ? [{ label: 'Gültig bis', value: ctx.date(r.validUntil) }] : []),
    ...(servicePeriodText(r) ? [{ label: 'Leistungszeitraum', value: servicePeriodText(r) }] : []),
  ];
  const mwst = r.type === 'delivery_note' || (incoming && r.type === 'invoice') ? '' : taxable ? (issuer?.vatNumber.trim() ? `MWST-Nr: ${issuer.vatNumber.trim()}` : '') : tpl.exemptNote;
  const portalLine = ctx.portalUrl && !incoming && counterparty && hasPortalAccess(counterparty) ? [{ text: ctx.portalUrl.replace(/^https?:\/\//, ''), uri: ctx.portalUrl }] : [];
  const website = headContact ? websiteUri(headContact.website) : null;

  return {
    missingIssuer: !issuer,
    paymentError,
    fileName: `${dun ? 'Mahnung' : typeLabel}-${r.number || 'Entwurf'}.pdf`.replace(/\s+/g, '-'),
    data: {
      title,
      profile: tpl.profile,
      letterhead: { lines: headLines, contact: [...contactColumn(headContact), ...portalLine], logo: ctx.logo, logoUri: website },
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
      subject: repeatsReceiptNumber(r) ? '' : dun ? `Mahnung: ${r.subject}` : r.subject,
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
      bankLines: prices && bank && !payment && !free ? [`${bank.bankName} ${bank.holder}`.trim(), `IBAN ${groupIban(bank.iban)}${bank.bic ? ` ${bank.bic}` : ''}`] : null,
      notes: { mwst, paymentTerms: prices && !free ? r.paymentTerms : '', footer: tpl.footer, terms: tpl.terms },
      payment,
      onlinePayment,
    },
  };
}


/** Postanschrift des Empfängers (Firma bzw. Firma + Person; `pick` = Wahl der Adresse, sonst Rechnungsadresse); auch für den Rechnungslauf der Abos. */
export function recipientBlock(c: Contact, all: Contact[], lookupLabel: (id: string | null) => string, addrOverride?: Contact['addresses'][number] | null, pick = pickBillingAddress): string[] {
  const addr = addrOverride ?? pick(c.addresses);
  let names: string[];
  if (c.kind === 'organization') names = [companyNameWithLegalForm(c.companyName || c.displayName, lookupLabel(c.legalFormId))];
  else {
    const org = all.find((x) => x.id === c.organizationId);
    names = [...(org ? [companyNameWithLegalForm(org.companyName || org.displayName, lookupLabel(org.legalFormId))] : []), contactListName(c)];
    if (!addr && org) return formatPostalAddress(names, pick(org.addresses));
  }
  return formatPostalAddress(names, addr);
}

type ReceiptKind = Pick<ReceiptInput, 'area' | 'type'>;
type ReceiptRecipient = Pick<ReceiptInput, 'billingAddressId' | 'postalAddress'>;

/** Adresse und Postanschrift eines Belegs aus dem Kontakt, passend zum Belegtyp (Regel 141) */
export function receiptRecipient(r: ReceiptKind, c: Contact, all: Contact[], lookupLabel: (id: string | null) => string): ReceiptRecipient {
  const pick = (list: Contact['addresses']) => pickReceiptAddress(r, list);
  return { billingAddressId: pick(c.addresses)?.id ?? null, postalAddress: recipientBlock(c, all, lookupLabel, null, pick).join('\n') };
}

/**
 * Wechsel von Belegtyp oder Geschäftsbereich (z. B. Lieferschein → Rechnung): neue Anschrift, wenn für den neuen Typ eine
 * andere Adresse gilt; sonst null. Eine im Beleg selbst gewählte Adresse bleibt. `edited` = ersetzte Anschrift war von Hand geändert.
 */
export function recipientForNewKind(r: ReceiptKind & ReceiptRecipient, next: ReceiptKind, c: Contact, all: Contact[], lookupLabel: (id: string | null) => string): { recipient: ReceiptRecipient; edited: boolean } | null {
  const from = receiptRecipient(r, c, all, lookupLabel);
  const to = receiptRecipient(next, c, all, lookupLabel);
  if (from.billingAddressId === to.billingAddressId && from.postalAddress === to.postalAddress) return null;
  if (r.billingAddressId !== from.billingAddressId) return null;
  const edited = r.postalAddress.trim() !== from.postalAddress.trim();
  // ohne eigene Adresse am Kontakt gibt es nur den Text: von Hand Geschriebenes bleibt
  if (edited && !from.billingAddressId) return null;
  return { recipient: to, edited };
}
