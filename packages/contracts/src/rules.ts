/**
 * Fachregeln, die UI, Mock-Adapter und späteres Backend identisch anwenden.
 * Reine Funktionen ohne Seiteneffekte – mit Unit-Tests abgesichert.
 */
import { regionSeparators, regionTimeZone, zoneParts } from './region';
import type { FieldError } from './common';
import type { Address, AddressKind, Contact, LetterProfile, PaymentStatus, PaymentTransaction, PositionKind, Receipt, ReceiptPosition, ReceiptPrintSettings, ReceiptType } from './domain';

export const POSITION_KIND_LABEL: Record<PositionKind, string> = {
  section: 'Abschnitt',
  article: 'Artikel',
  server: 'Server',
  instance: 'Instanz',
  text: 'Text',
};

/** R06: Positionstitel beginnt mit der Positionsnummer, z. B. „2 Artikel“, „4 Server“. */
export const positionHeading = (index: number, kind: PositionKind): string =>
  `${index + 1} ${POSITION_KIND_LABEL[kind]}`;

/** R06: Server- und Instanzpositionen haben kein redundantes Titelfeld. */
export const positionHasTitleField = (kind: PositionKind): boolean => kind !== 'server' && kind !== 'instance';

/** Anzeigename im Listen: Personen „Vorname Nachname“, Organisationen Firmenname (R04). */
/**
 * Kundennummer (Entscheid 14.12.2026): automatisch „KD-{YYMMDD}-{HHMMSS}“ nach Ortszeit (regionTimeZone) beim Anlegen,
 * im Kontakt überschreibbar. Beispiel: KD-261214-181310.
 */
export function customerNumberFor(at: Date = new Date()): string {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('de-CH', { timeZone: regionTimeZone(), year: '2-digit', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
      .formatToParts(at)
      .map((x) => [x.type, x.value]),
  );
  return `KD-${p.year}${p.month}${p.day}-${p.hour}${p.minute}${p.second}`;
}

export function contactListName(c: Pick<Contact, 'kind' | 'firstName' | 'lastName' | 'companyName' | 'displayName'>): string {
  if (c.kind === 'person') {
    const n = `${c.firstName} ${c.lastName}`.trim();
    return n || c.displayName;
  }
  return c.companyName.trim() || c.displayName;
}

/** Firmenname inkl. Gesellschaftsform, ohne Verdopplung („Muster AG“ + „AG“ → „Muster AG“). */
export function companyNameWithLegalForm(companyName: string, legalForm: string | null | undefined): string {
  const name = companyName.trim();
  const lf = (legalForm ?? '').trim();
  if (!lf) return name;
  if (name.toLocaleLowerCase('de-CH').endsWith(` ${lf.toLocaleLowerCase('de-CH')}`)) return name;
  return `${name} ${lf}`;
}

export const ADDRESS_KIND_LABEL: Record<AddressKind, string> = { business: 'Geschäftlich', billing: 'Rechnung', delivery: 'Lieferung', private: 'Privat', other: 'Andere' };

/** Hauptadresse (Regel 141): Art „Geschäftlich“, sonst die erste. Bei mehreren derselben Art gilt die oberste. */
export function pickMainAddress<T extends Pick<Address, 'kind'>>(addresses: T[]): T | null {
  return addresses.find((a) => a.kind === 'business') ?? addresses[0] ?? null;
}

/** „Auch Lieferadresse“ (Regel 141): fällt weg, sobald es eine Adresse der Art „Lieferung“ gibt; sonst gilt es bei der obersten. */
export function normalizeDeliveryFlag(addresses: Address[]): Address[] {
  let taken = addresses.some((a) => a.kind === 'delivery');
  return addresses.map((a) => {
    const isDelivery = !taken && a.isDelivery === true;
    if (isDelivery) taken = true;
    return a.isDelivery === isDelivery ? a : { ...a, isDelivery };
  });
}

/** R07: Rechnungsadresse (Regel 141): Art „Rechnung“, sonst die Hauptadresse. */
export function pickBillingAddress(addresses: Address[]): Address | null {
  return addresses.find((a) => a.kind === 'billing') ?? pickMainAddress(addresses);
}

/** Lieferscheine an Kunden gehen an die Lieferadresse; Lieferscheine von Lieferanten zeigen deren gewohnte Adresse. */
export const usesDeliveryAddress = (r: { area: Receipt['area']; type: ReceiptType }): boolean => r.type === 'delivery_note' && r.area !== 'purchase';

/** Adresse im Beleg (Regel 141): beim Lieferschein Art „Lieferung“, sonst „Auch Lieferadresse“; sonst die Rechnungsadresse. */
export function pickReceiptAddress(r: { area: Receipt['area']; type: ReceiptType }, addresses: Address[]): Address | null {
  const delivery = usesDeliveryAddress(r) ? addresses.find((a) => a.kind === 'delivery') ?? addresses.find((a) => a.isDelivery) : undefined;
  return delivery ?? pickBillingAddress(addresses);
}

/**
 * R07: Anschriftszeilen für das Beleg-PDF.
 * Ortszeile mit Ländercode und Bindestrich („CH-8049 Zürich“, Entscheid 14.12.2026), keine separate Länderzeile,
 * keine doppelten Ortszeilen.
 */
export function formatPostalAddress(recipientLines: string[], a: Address | null): string[] {
  const lines = recipientLines.map((l) => l.trim()).filter(Boolean);
  if (!a) return lines;
  const street = [a.street, a.houseNumber].map((s) => s.trim()).filter(Boolean).join(' ');
  if (street) lines.push(street);
  if (a.addition.trim()) lines.push(a.addition.trim());
  if (a.poBox.trim()) lines.push(a.poBox.trim().toLowerCase().startsWith('postfach') ? a.poBox.trim() : `Postfach ${a.poBox.trim()}`);
  const cc = a.countryCode.trim().toUpperCase();
  const plz = a.postalCode.trim();
  const cityLine = [cc && plz ? `${cc}-${plz}` : cc || plz, a.city.trim()].filter(Boolean).join(' ');
  if (cityLine) lines.push(cityLine);
  // Duplikate (z. B. doppelt erfasste Ortszeile) entfernen, Reihenfolge erhalten
  return lines.filter((l, i) => lines.indexOf(l) === i);
}

export function positionTotal(p: ReceiptPosition): number {
  if (p.kind === 'section' || p.kind === 'text') return 0;
  const q = p.quantity ?? 0;
  const price = p.unitPrice ?? 0;
  // Rabatt als Betrag („50“ = CHF 50.00) oder in Prozent („10%“), Issue 9 (20.12.2026)
  if (p.discountAmount != null) return round2(q * price - p.discountAmount);
  const disc = p.discountPercent ?? 0;
  return round2(q * price * (1 - disc / 100));
}

export const round2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;

/** Schweizer Normalsatz als Vorgabe für neue Positionen (änderbar je Position). */
export const DEFAULT_VAT_PERCENT = 8.1;

/** Positionen mit Betrag (Artikel, Server, Instanz) tragen einen MWST-Satz; Abschnitte und Texte nicht. */
export const positionHasAmount = (kind: PositionKind): boolean => kind === 'article' || kind === 'server' || kind === 'instance';

/** Was der Position als ausgewählter Eintrag fehlt (27.12.2026); verrechnete Leistungen brauchen keinen Artikel. */
const POSITION_REF = {
  article: { field: 'variantId', has: (p: ReceiptPosition) => !!(p.articleId || p.timeEntryId || p.workItemId || p.fixedProjectId), message: 'Bitte einen Artikel aus der Liste wählen. Fehlt er, über „Artikel hinzufügen“ erfassen.' },
  server: { field: 'serverId', has: (p: ReceiptPosition) => !!p.serverId, message: 'Bitte einen Server aus der Liste wählen. Fehlt er, über „Server hinzufügen“ erfassen.' },
  instance: { field: 'instanceId', has: (p: ReceiptPosition) => !!p.instanceId, message: 'Bitte eine Instanz aus der Liste wählen. Fehlt sie, über „Instanz hinzufügen“ erfassen.' },
} as const;
/** Position ohne ausgewählten Artikel, Server oder ausgewählte Instanz (frühere freie Eingabe) */
export const isFreePosition = (p: ReceiptPosition): boolean => (p.kind === 'article' || p.kind === 'server' || p.kind === 'instance') && !POSITION_REF[p.kind].has(p);

/**
 * Artikel, Server und Instanzen werden nur ausgewählt, nie frei eingetippt (27.12.2026). Schon gespeicherte freie
 * Positionen (`before`: Lieferantenbelege aus dem Postfach, Versandkosten, frühere Belege) bleiben gültig.
 */
export function positionIssues(positions: ReceiptPosition[], before: ReceiptPosition[] = []): FieldError[] {
  const old = new Set(before.filter(isFreePosition).map((p) => `${p.kind}:${p.id}`));
  return positions.flatMap((p, i) => {
    if (!isFreePosition(p) || old.has(`${p.kind}:${p.id}`)) return [];
    const ref = POSITION_REF[p.kind as keyof typeof POSITION_REF];
    return [{ field: `positions.${i}.${ref.field}`, message: ref.message }];
  });
}

export interface VatLine {
  rate: number;
  base: number;
  vat: number;
}

/**
 * Summen mit MWST je Position (Entscheidung O7, 27.11.2026).
 * Steuer wird je Satz auf die Summe der Positionsbeträge gerechnet und gerundet (Ausweis je Satz auf dem PDF).
 */
/** G40: Total steuerpflichtiger CHF-Belege auf 5 Rappen (Originalregel; EUR und steuerfreie Belege exakt). */
export const round5Rappen = (n: number): number => round2(Math.round((n + Math.sign(n) * Number.EPSILON) * 20) / 20);

/**
 * Belegsummen. Altversion: Preise exkl. MWST („zzgl. MWST“) oder inkl. MWST („davon MWST“, aus dem Betrag
 * herausgerechnet); ohne Betragspositionen gilt der manuell erfasste Belegbetrag (z. B. Fremdbeleg).
 */
/**
 * Anteil einer Bankzahlung, der einen Beleg begleicht: Eine Kundenrechnung begleicht ein Eingang, eine Lieferantenrechnung
 * eine Belastung (in der Transaktion negativ). Bei Gutschriften ist es umgekehrt.
 */
export const settledBy = (r: { area?: Receipt['area']; type?: Receipt['type'] }, amount: number) => ((r.area === 'purchase') !== (r.type === 'credit_note') ? -amount : amount);

export function receiptTotals(r: Pick<Receipt, 'positions' | 'partialPayments'> & { area?: Receipt['area']; type?: Receipt['type']; currency?: string; vatIncluded?: boolean; manualAmount?: number | null; assignedPayments?: Receipt['assignedPayments'] }) {
  const paidSum = () => round2(r.partialPayments.reduce((s, p) => s + p.amount, 0) + (r.assignedPayments ?? []).reduce((s, p) => s + settledBy(r, p.amount), 0));
  const byRate = new Map<number, number>();
  for (const p of r.positions) {
    if (!positionHasAmount(p.kind)) continue;
    const rate = p.vatPercent ?? 0;
    byRate.set(rate, (byRate.get(rate) ?? 0) + positionTotal(p));
  }
  if (!byRate.size && r.manualAmount != null) {
    const amount = round2(r.manualAmount);
    const paid = paidSum();
    return { net: amount, vat: 0, vatLines: [] as VatLine[], gross: amount, paid, open: round2(amount - paid), vatIncluded: !!r.vatIncluded, manual: true };
  }
  const vatLines: VatLine[] = [...byRate.entries()]
    .sort((a, b) => b[0] - a[0])
    .map(([rate, sum]) => {
      if (!r.vatIncluded) return { rate, base: round2(sum), vat: round2((sum * rate) / 100) };
      const vat = round2((sum * rate) / (100 + rate));
      return { rate, base: round2(sum - vat), vat };
    });
  const net = round2(vatLines.reduce((s, l) => s + l.base, 0));
  const vat = round2(vatLines.reduce((s, l) => s + l.vat, 0));
  const exact = round2(net + vat);
  const gross = r.currency?.toUpperCase() === 'CHF' && vat !== 0 ? round5Rappen(exact) : exact;
  const paid = paidSum();
  return { net, vat, vatLines, gross, paid, open: round2(gross - paid), vatIncluded: !!r.vatIncluded, manual: false };
}

/** Eine von Hand erfasste Zahlung braucht einen Betrag; Übernahmen (Import, Kopie) und alte Einträge ohne Betrag bleiben gültig. */
export const amountIssues = (t: Pick<PaymentTransaction, 'amount'>, existing: Pick<PaymentTransaction, 'amount'> | null | undefined): FieldError[] =>
  round2(t.amount) || (existing && !round2(existing.amount)) ? [] : [{ field: 'amount', message: 'Betrag fehlt.' }];

/**
 * Altversion „Zahlungszuordnung“: Prüfung der Zuordnungen einer Zahlung (gleich in Backend und Mock).
 * Jeder Teil hat das Vorzeichen der Zahlung, jeder Beleg höchstens einmal, Summe höchstens der Zahlungsbetrag,
 * Beleg in gleicher Währung.
 */
export function allocationIssues(t: Pick<PaymentTransaction, 'amount' | 'currency' | 'allocations'>, receipts: { id: string; currency: string }[]): FieldError[] {
  const errs: FieldError[] = [];
  const list = t.allocations ?? [];
  if (list.length > 100) errs.push({ field: 'allocations', message: 'Höchstens 100 Belege je Zahlung.' });
  const seen = new Set<string>();
  list.forEach((a, i) => {
    const field = `allocations.${i}`;
    if (typeof a.amount !== 'number' || !Number.isFinite(a.amount) || round2(a.amount) === 0) errs.push({ field, message: 'Betrag der Zuordnung fehlt.' });
    else if (Math.sign(a.amount) !== Math.sign(t.amount)) errs.push({ field, message: t.amount < 0 ? 'Bei einer Belastung sind Zuordnungen negativ.' : 'Zuordnungen haben das Vorzeichen der Zahlung.' });
    if (seen.has(a.receiptId)) errs.push({ field, message: 'Dieser Beleg ist bereits zugeordnet.' });
    seen.add(a.receiptId);
    const r = receipts.find((x) => x.id === a.receiptId);
    if (!r) errs.push({ field, message: 'Beleg nicht gefunden.' });
    else if (t.currency && r.currency !== t.currency) errs.push({ field, message: `Der Beleg lautet auf ${r.currency}, die Zahlung auf ${t.currency}.` });
  });
  const sum = round2(list.reduce((s, a) => s + (Number.isFinite(a.amount) ? a.amount : 0), 0));
  if (Math.abs(sum) > Math.abs(round2(t.amount)) + 0.001) errs.push({ field: 'allocations', message: 'Die Zuordnungen übersteigen den Zahlungsbetrag.' });
  return errs;
}

/**
 * Rechnung über 0 (Regel 151): alle Preise eingetragen und Summe 0. Sie gilt sofort als erledigt, ohne Zahlungsfrist,
 * Bankverbindung, QR-Code und Mahnung. Ein noch fehlender Preis ist kein Preis 0.
 */
export function isFreeInvoice(r: Pick<Receipt, 'positions' | 'manualAmount' | 'currency' | 'vatIncluded'> & Partial<Pick<Receipt, 'area' | 'type'>>): boolean {
  if (r.type !== 'invoice' || r.area === 'purchase') return false;
  const priced = r.positions.filter((p) => positionHasAmount(p.kind));
  if (priced.length ? priced.some((p) => p.unitPrice == null) : r.manualAmount == null) return false;
  return receiptTotals({ ...r, partialPayments: [] }).gross === 0;
}
/** Beim Speichern: Rechnung über 0 ist bezahlt; kommt später ein Betrag dazu, ist sie wieder offen. null = nichts zu ändern */
export function freeInvoiceStatus(r: Pick<Receipt, 'positions' | 'partialPayments' | 'manualAmount' | 'currency' | 'vatIncluded' | 'receiptDate' | 'paymentStatus' | 'paidOn' | 'area' | 'type'>, before: Parameters<typeof isFreeInvoice>[0] | null): { paymentStatus: PaymentStatus; paidOn: string | null } | null {
  if (isFreeInvoice(r)) return r.paymentStatus === 'paid' && r.paidOn ? null : { paymentStatus: 'paid', paidOn: r.paidOn || r.receiptDate };
  return before && isFreeInvoice(before) && r.paymentStatus === 'paid' && !r.partialPayments.length ? { paymentStatus: 'open', paidOn: null } : null;
}

/**
 * Zahlungsstatus eines Belegs nach einer Änderung der Zuordnungen: bezahlt, teilweise oder wieder offen.
 * null = unverändert lassen (z. B. „nicht erfasst“ ohne Zahlungen).
 */
export function derivedPaymentStatus(r: Pick<Receipt, 'positions' | 'partialPayments' | 'currency' | 'vatIncluded' | 'manualAmount' | 'assignedPayments' | 'paymentStatus' | 'paidOn'> & Partial<Pick<Receipt, 'area' | 'type'>>): { paymentStatus: PaymentStatus; paidOn: string | null } | null {
  if (isFreeInvoice(r)) return null;
  const t = receiptTotals(r);
  const dates = [...r.partialPayments.map((p) => p.date), ...(r.assignedPayments ?? []).map((p) => p.date)].sort();
  let next: { paymentStatus: PaymentStatus; paidOn: string | null } | null = null;
  if (t.paid > 0 && t.open <= 0) next = { paymentStatus: 'paid', paidOn: dates[dates.length - 1] ?? r.paidOn };
  else if (t.paid > 0) next = { paymentStatus: 'partial', paidOn: null };
  else if (r.paymentStatus === 'paid' || r.paymentStatus === 'partial') next = { paymentStatus: 'open', paidOn: null };
  if (!next || (next.paymentStatus === r.paymentStatus && next.paidOn === r.paidOn)) return null;
  return next;
}

/** Vorschlag für einen neuen Zuordnungsbetrag: offener Rest des Belegs, höchstens der Rest der Zahlung. */
export function suggestAllocation(remaining: number, receiptOpen: number): number {
  if (remaining === 0) return 0;
  const cap = Math.abs(remaining);
  const want = receiptOpen > 0 ? Math.min(cap, receiptOpen) : cap;
  return round2(Math.sign(remaining) * want);
}

/** Inventarnummer automatisch: INV-00001 … */
export const formatInventoryNumber = (n: number): string => `INV-${String(n).padStart(5, '0')}`;
/** Set-Nummer DV-JJ-NNNN (17.12.2026): Jahr der Erfassung, Nummer fortlaufend über alle Jahre, vierstellig. */
export const formatSetNumber = (n: number, year: number): string => `DV-${String(year % 100).padStart(2, '0')}-${String(n).padStart(4, '0')}`;
/** Inhalt eines Inventar-QR-Etiketts: Adresse der Scan-Seite mit dem Code (öffnet CMX auch mit der normalen Handykamera). */
export const inventoryQrUrl = (origin: string, code: string): string => `${origin.replace(/\/$/, '')}/#/inventory-scan?module=inventory&code=${encodeURIComponent(code)}`;
/** Code aus einem Scan: QR-Adresse, reiner Code (INV-00012, DV-26-0008) oder Herstellerseriennummer. */
export function inventoryCodeFromScan(raw: string): string {
  const t = raw.trim();
  const m = /[?&]code=([^&#\s]+)/.exec(t);
  if (m) {
    try {
      return decodeURIComponent(m[1]!).trim();
    } catch {
      return m[1]!.trim();
    }
  }
  // Etikett mit Kundenseite (Regel 148): https://…/geraet/INV-00012-<Schlüssel>
  const page = /\/geraet\/(INV-\d{5,8})-[0-9a-f]{12}(?:[?#/]|$)/i.exec(t);
  if (page) return page[1]!.toUpperCase();
  const inv = /^INV[-\s]?(\d{1,8})$/i.exec(t);
  if (inv) return `INV-${inv[1]!.padStart(5, '0')}`;
  const dv = /^DV[-\s]*(\d{2})[-\s]*(\d{1,4})$/i.exec(t);
  return dv ? `DV-${dv[1]}-${dv[2]!.padStart(4, '0')}` : t;
}

/** Typkürzel der Belegnummer (G18). Ältere Belege behalten ihre Nummer im Format RE-2026-0003. */
export const RECEIPT_PREFIX: Record<Receipt['type'], string> = {
  quote: 'OF',
  order_confirmation: 'AB',
  delivery_note: 'LS',
  invoice: 'RE',
  credit_note: 'GS',
  receipt: 'QU',
};

/**
 * G18: Belegnummer = Typkürzel + JJMMTT + hhmmss der Erstellung (Ortszeit), z. B. RE-261126-100000.
 * Vergabe beim Anlegen (auch Entwürfe), danach unveränderlich.
 */
export function receiptNumberBase(type: Receipt['type'], at: Date): string {
  const parts = new Intl.DateTimeFormat('de-CH', { timeZone: regionTimeZone(), year: '2-digit', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(at);
  const g = (t: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === t)?.value ?? '00';
  return `${RECEIPT_PREFIX[type]}-${g('year')}${g('month')}${g('day')}-${g('hour')}${g('minute')}${g('second')}`;
}

/**
 * Belegnummer an einen geänderten Belegtyp anpassen (Entscheid 14.12.2026): Kürzel neu, Zeitstempel bleibt
 * (OF-261214-181901 → RE-261214-181901). Liefert die neue Grundnummer ohne „-2“-Zusatz, oder null, wenn das Kürzel
 * schon stimmt bzw. die Nummer nicht dem Muster entspricht. Nur für Belege, die noch nicht versendet sind.
 */
export function retypeReceiptNumber(number: string, type: Receipt['type']): string | null {
  const m = /^([A-Z]{2})-(\d{6}-\d{6})(?:-\d+)?$/.exec(number.trim());
  if (!m || m[1] === RECEIPT_PREFIX[type]) return null;
  return `${RECEIPT_PREFIX[type]}-${m[2]}`;
}
/** Status, in denen sich die Belegnummer mit dem Belegtyp noch ändern darf (vor dem Versand) */
export const RECEIPT_RENUMBER_STATUS: readonly Receipt['status'][] = ['draft', 'review'];

/** G18: zwei Belege in derselben Sekunde – Zusatz „-2“, „-3“ … */
export function uniqueReceiptNumber(base: string, taken: (n: string) => boolean): string {
  if (!taken(base)) return base;
  for (let i = 2; ; i++) if (!taken(`${base}-${i}`)) return `${base}-${i}`;
}

/** G16: Rechnung mit offenem Betrag nach Fälligkeit (nicht storniert, nicht bezahlt). */
export function isReceiptOverdue(r: Pick<Receipt, 'type' | 'status' | 'dueDate' | 'paymentStatus' | 'positions' | 'partialPayments' | 'currency' | 'vatIncluded' | 'manualAmount' | 'assignedPayments'>, today: string): boolean {
  return r.type === 'invoice' && r.status !== 'cancelled' && r.paymentStatus !== 'paid' && !!r.dueDate && r.dueDate < today && receiptTotals(r).open > 0.004;
}

/** Fälligkeits-Schnellwahl: heute / +10 / +14 / +30 Tage / Monatsende. */
export function quickDueDate(base: string, option: 'today' | 10 | 14 | 30 | 'month_end'): string {
  const d = new Date(`${base}T12:00:00Z`);
  if (option === 'month_end') {
    const e = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0, 12));
    return e.toISOString().slice(0, 10);
  }
  if (option !== 'today') d.setUTCDate(d.getUTCDate() + option);
  return d.toISOString().slice(0, 10);
}

/** ISO-Kalenderwoche (für Kopfzeile „KW 48“). */
export function isoWeek(date: Date): number {
  const p = zoneParts(date);
  const d = new Date(Date.UTC(p.year, p.month - 1, p.day));
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  return Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
}

/** Einfache Validierung eines öffentlichen OpenSSH-Schlüssels; private Schlüssel werden abgewiesen. */
/** angenommene Schlüsselarten (Reihenfolge der Filterauswahl) */
export const SSH_KEY_TYPES = ['ssh-ed25519', 'ssh-rsa', 'ecdsa-sha2-nistp256', 'ecdsa-sha2-nistp384', 'ecdsa-sha2-nistp521', 'sk-ssh-ed25519@openssh.com', 'sk-ecdsa-sha2-nistp256@openssh.com'] as const;

export function parsePublicSshKey(text: string): { keyType: string; body: string; comment: string } | { error: string } {
  const t = text.trim();
  if (/PRIVATE KEY/.test(t)) return { error: 'Private Schlüssel werden nicht angenommen. Bitte nur den öffentlichen Schlüssel (.pub) hochladen.' };
  const m = t.match(/^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp(?:256|384|521)|sk-ssh-ed25519@openssh\.com|sk-ecdsa-sha2-nistp256@openssh\.com)\s+([A-Za-z0-9+/=]+)(?:\s+(.*))?$/);
  if (!m) return { error: 'Kein gültiger öffentlicher OpenSSH-Schlüssel.' };
  return { keyType: m[1]!, body: m[2]!, comment: m[3] ?? '' };
}

/* ------------------------------------------------------------------ G40 Druckvorlage */

export const LETTER_PROFILES: { value: LetterProfile; label: string }[] = [
  { value: 'dl_left', label: 'DL, Fenster links' },
  { value: 'dl_right', label: 'DL, Fenster rechts' },
  { value: 'c5_left', label: 'C5, Fenster links' },
  { value: 'c5_right', label: 'C5, Fenster rechts' },
  { value: 'c4_left', label: 'C4, Fenster links' },
  { value: 'c4_right', label: 'C4, Fenster rechts' },
];
export const RECEIPT_TYPE_ORDER: ReceiptType[] = ['quote', 'order_confirmation', 'delivery_note', 'invoice', 'credit_note', 'receipt'];

/** Standardtexte der Originalvorlage (TemplateSettings::defaults). */
export const DEFAULT_RECEIPT_PRINT: ReceiptPrintSettings = {
  exemptNote: '',
  terms: '',
  payrexxInstance: '',
  payrexxTerminalId: '',
  types: {
    quote: { profile: 'dl_left', footer: '**Vielen Dank für die Anfrage und das Vertrauen in meine Dienstleistungen**' },
    order_confirmation: { profile: 'dl_left', footer: '' },
    delivery_note: { profile: 'dl_left', footer: '**Vielen Dank für das Vertrauen in meine Dienstleistungen**' },
    invoice: { profile: 'dl_left', footer: '**Vielen Dank für den Auftrag und das Vertrauen in meine Dienstleistungen**' },
    credit_note: { profile: 'dl_left', footer: '**Vielen Dank für das Vertrauen in meine Dienstleistungen**' },
    receipt: { profile: 'dl_left', footer: '**Vielen Dank für das Vertrauen in meine Dienstleistungen**' },
  },
};

/** Druckvorlage einer Belegart; leerer Fusstext fällt wie im Original auf den der Rechnung zurück. */
export function receiptPrintFor(s: Partial<ReceiptPrintSettings> | null | undefined, type: ReceiptType): { profile: LetterProfile; footer: string; exemptNote: string; terms: string } {
  const types = { ...DEFAULT_RECEIPT_PRINT.types, ...(s?.types ?? {}) };
  const t = types[type] ?? DEFAULT_RECEIPT_PRINT.types[type];
  const footer = t.footer.trim() || (type !== 'invoice' ? types.invoice.footer : '');
  return { profile: t.profile, footer, exemptNote: s?.exemptNote ?? '', terms: s?.terms ?? '' };
}

/**
 * Zahl wie im Original-PDF: Tausender mit geradem Apostroph, Punkt als Dezimalzeichen (andere Länder: ihre Trennzeichen),
 * mindestens `min` Nachkommastellen, weitere nur wenn vorhanden (max. 4).
 */
export function swissNumber(n: number, min = 2): string {
  const neg = n < 0;
  const [whole, frac = ''] = Math.abs(Math.round(n * 10000) / 10000).toFixed(4).split('.');
  const f = frac.replace(/0+$/, '').padEnd(min, '0');
  const { group, decimal } = regionSeparators();
  return `${neg ? '-' : ''}${whole!.replace(/\B(?=(\d{3})+(?!\d))/g, group === '’' ? "'" : group)}${f ? `${decimal}${f}` : ''}`;
}
