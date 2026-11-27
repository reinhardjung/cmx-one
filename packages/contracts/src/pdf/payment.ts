import type { Address } from '../domain';

/**
 * Zahlungs-QR für Belege (G03, Entscheid 27.11.2026):
 *  - QR-IBAN (Institut 30000–31999)        → Swiss QR-Rechnung mit QR-Referenz (QRR)
 *  - normale IBAN, Währung CHF             → Swiss QR-Rechnung mit Creditor Reference (SCOR, ISO 11649)
 *  - normale IBAN, Währung EUR             → EPC-QR (GiroCode, SEPA) mit RF-Referenz
 * Grundlage: Swiss Payment Standards „Implementation Guidelines QR-bill“ (SPC 0200, strukturierte Adressen)
 * und EPC069-12 (BCD 002).
 */

export const compactIban = (iban: string): string => iban.replace(/\s+/g, '').toUpperCase();
export const groupIban = (iban: string): string => compactIban(iban).replace(/(.{4})/g, '$1 ').trim();

function mod97(numeric: string): number {
  let m = 0;
  for (const d of numeric) m = (m * 10 + Number(d)) % 97;
  return m;
}
const lettersToDigits = (s: string) => s.replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55));

export function isValidIban(iban: string): boolean {
  const i = compactIban(iban);
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(i)) return false;
  return mod97(lettersToDigits(i.slice(4) + i.slice(0, 4))) === 1;
}

/** QR-IBAN: CH/LI mit Instituts-Identifikation 30000–31999. */
export function isQrIban(iban: string): boolean {
  const i = compactIban(iban);
  if (!/^(CH|LI)\d{19}$/.test(i)) return false;
  const iid = Number(i.slice(4, 9));
  return iid >= 30000 && iid <= 31999;
}

/** Prüfziffer Modulo 10 rekursiv (QR-Referenz). */
export function mod10Recursive(digits: string): number {
  const t = [0, 9, 4, 6, 8, 2, 7, 1, 3, 5];
  let carry = 0;
  for (const d of digits) carry = t[(carry + Number(d)) % 10]!;
  return (10 - carry) % 10;
}

/** QR-Referenz (27 Ziffern) aus den Ziffern der Belegnummer. */
export function qrReference(receiptNumber: string): string {
  const digits = receiptNumber.replace(/\D/g, '').slice(-26).padStart(26, '0');
  return digits + mod10Recursive(digits);
}

/** Creditor Reference (ISO 11649) „RFxx…“ aus der Belegnummer (alphanumerisch, max. 21 Zeichen). */
export function creditorReference(receiptNumber: string): string {
  const ref = receiptNumber.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(-21) || '0';
  const check = 98 - mod97(lettersToDigits(`${ref}RF00`));
  return `RF${String(check).padStart(2, '0')}${ref}`;
}

export const groupQrReference = (r: string) => `${r.slice(0, 2)} ${r.slice(2).replace(/(.{5})/g, '$1 ')}`.trim();
export const groupScor = (r: string) => r.replace(/(.{4})/g, '$1 ').trim();
/** Betragsanzeige im Zahlteil: Tausender mit Leerzeichen, zwei Nachkommastellen. */
export const swissAmount = (n: number) => n.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');

export interface PaymentParty {
  name: string;
  street: string;
  houseNumber: string;
  postalCode: string;
  town: string;
  country: string;
}

export function partyFromAddress(name: string, a: Address | null | undefined): PaymentParty | null {
  if (!name.trim() || !a || !a.postalCode.trim() || !a.city.trim()) return null;
  return { name: name.trim().slice(0, 70), street: a.street.trim().slice(0, 70), houseNumber: a.houseNumber.trim().slice(0, 16), postalCode: a.postalCode.trim().slice(0, 16), town: a.city.trim().slice(0, 35), country: (a.countryCode || 'CH').toUpperCase().slice(0, 2) };
}
const partyLines = (p: PaymentParty) => [p.name, [p.street, p.houseNumber].filter(Boolean).join(' '), `${p.postalCode} ${p.town}`].filter((l) => l.trim());

export interface PaymentPart {
  kind: 'swiss' | 'epc';
  payload: string;
  currency: string;
  amount: string;
  iban: string;
  creditorLines: string[];
  debtorLines: string[] | null;
  referenceType: 'QRR' | 'SCOR' | 'NON';
  reference: string | null;
  message: string;
}

export interface PaymentInput {
  receiptNumber: string;
  message: string;
  currency: string;
  amount: number;
  iban: string;
  creditor: PaymentParty | null;
  debtor: PaymentParty | null;
}

/** Ergebnis: Zahlteil oder verständlicher Grund, warum keiner erzeugt wurde. */
export function buildPaymentPart(p: PaymentInput): { part: PaymentPart } | { error: string } {
  const iban = compactIban(p.iban);
  if (!isValidIban(iban)) return { error: `Die IBAN ${groupIban(iban)} ist ungültig – kein Zahlungs-QR erzeugt.` };
  if (!p.creditor) return { error: 'Für den Zahlungs-QR fehlt die Adresse des Belegausstellers (Strasse, PLZ, Ort).' };
  if (!(p.amount > 0)) return { error: 'Kein offener Betrag – kein Zahlungs-QR erzeugt.' };
  const amount = p.amount.toFixed(2);
  const message = p.message.slice(0, 140);
  const currency = p.currency.toUpperCase();
  if (isQrIban(iban) || currency === 'CHF') {
    if (currency !== 'CHF' && currency !== 'EUR') return { error: `Swiss QR-Rechnung unterstützt nur CHF und EUR (nicht ${currency}).` };
    const qr = isQrIban(iban);
    const referenceType = qr ? 'QRR' : 'SCOR';
    const reference = qr ? qrReference(p.receiptNumber) : creditorReference(p.receiptNumber);
    const c = p.creditor;
    const d = p.debtor;
    const payload = [
      'SPC', '0200', '1', iban,
      'S', c.name, c.street, c.houseNumber, c.postalCode, c.town, c.country,
      '', '', '', '', '', '', '',
      amount, currency,
      ...(d ? ['S', d.name, d.street, d.houseNumber, d.postalCode, d.town, d.country] : ['', '', '', '', '', '', '']),
      referenceType, reference, message, 'EPD',
    ].join('\n');
    return {
      part: { kind: 'swiss', payload, currency, amount: swissAmount(p.amount), iban: groupIban(iban), creditorLines: partyLines(c), debtorLines: d ? partyLines(d) : null, referenceType, reference: qr ? groupQrReference(reference) : groupScor(reference), message },
    };
  }
  if (currency === 'EUR') {
    const reference = creditorReference(p.receiptNumber);
    // EPC069-12 Version 002: BIC optional; strukturierte Referenz schliesst unstrukturierten Text aus
    const payload = ['BCD', '002', '1', 'SCT', '', p.creditor.name.slice(0, 70), iban, `EUR${amount}`, '', reference, ''].join('\n');
    return { part: { kind: 'epc', payload, currency, amount: swissAmount(p.amount), iban: groupIban(iban), creditorLines: partyLines(p.creditor), debtorLines: null, referenceType: 'SCOR', reference: groupScor(reference), message } };
  }
  return { error: `Für ${currency} mit normaler IBAN gibt es keinen Zahlungs-QR.` };
}
