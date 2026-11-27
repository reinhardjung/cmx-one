import type { Address } from '../domain';

/**
 * Zahlungs-QR für Belege (G03, Entscheid 27.11.2026). Beide Standards; die Wahl hängt von IBAN-Land,
 * Währung und SEPA-Fähigkeit des Kontos ab, nicht nur von der Währung:
 *  - CH-/LI-IBAN, CHF                       → Swiss QR (QR-IBAN: QRR, sonst SCOR)
 *  - CH-/LI-IBAN, EUR                       → Swiss QR oder – wenn das Konto SEPA-fähig ist und keine
 *                                             QR-IBAN – EPC-QR; Vorschlag EPC nur bei Zahlern ausserhalb CH/LI
 *    (ausserhalb des EWR – CH, GB, … – verlangt der EPC-QR die BIC)
 *  - andere IBAN eines SEPA-Landes, EUR,
 *    Konto SEPA-fähig                       → EPC-QR (GiroCode) mit RF-Referenz
 *  - alles andere                           → klassische Bankverbindung ohne QR-Code
 * Vor der Erzeugung werden IBAN, Währung, Betrag, Referenz und Pflichtangaben gegen den gewählten
 * Standard geprüft. Grundlage: Swiss Payment Standards „Implementation Guidelines QR-bill“ 2.3
 * (SPC 0200, strukturierte Adressen) und EPC069-12 (BCD 002).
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
  /** EPC: BIC des Empfängers (leer im EWR erlaubt) */
  bic?: string;
  reference: string | null;
  message: string;
}

/* ------------------------------------------------------------------ Auswahl des Standards */

export type QrStandard = 'swiss' | 'epc' | 'none';
/** Am Beleg gespeicherte Wahl: „auto“ = Vorschlag übernehmen. */
export type QrStandardChoice = 'auto' | QrStandard;
export const QR_STANDARD_LABEL: Record<QrStandard, string> = { swiss: 'Swiss QR-Rechnung', epc: 'EPC-QR (SEPA/GiroCode)', none: 'Ohne QR-Code (Bankverbindung)' };

/**
 * IBAN-Länder des SEPA-Zahlungsraums (EPC „List of SEPA scheme countries“): EU/EWR, CH, GB, GI, MC, SM,
 * VA, AD sowie seit 2025 AL, MD, ME, MK. Überseegebiete nutzen die IBAN ihres Mutterlands.
 */
export const SEPA_IBAN_COUNTRIES: ReadonlySet<string> = new Set([
  'AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU', 'IE', 'IT', 'LV', 'LT', 'LU', 'MT', 'NL', 'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE',
  'IS', 'LI', 'NO', 'CH', 'GB', 'GI', 'MC', 'SM', 'VA', 'AD', 'AL', 'MD', 'ME', 'MK',
]);
/** EWR (EU + IS, LI, NO): nur hier ist die BIC im EPC-QR (Version 002) optional. */
export const EEA_IBAN_COUNTRIES: ReadonlySet<string> = new Set([
  'AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU', 'IE', 'IT', 'LV', 'LT', 'LU', 'MT', 'NL', 'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE', 'IS', 'LI', 'NO',
]);
export const ibanCountry = (iban: string) => compactIban(iban).slice(0, 2);
export const compactBic = (bic: string) => bic.replace(/\s+/g, '').toUpperCase();
/** BIC (ISO 9362): 4 Buchstaben Institut, 2 Buchstaben Land, 2 Zeichen Ort, optional 3 Zeichen Filiale. */
export const isValidBic = (bic: string) => /^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(compactBic(bic));
export const isSwissIban = (iban: string) => /^(CH|LI)\d{19}$/.test(compactIban(iban));
export const isSepaIban = (iban: string) => SEPA_IBAN_COUNTRIES.has(ibanCountry(iban));

export interface QrOptionsInput {
  iban: string;
  currency: string;
  /** Konto nimmt SEPA-Überweisungen in EUR an (Einstellung an der Bankverbindung). */
  sepaEnabled: boolean;
  /** BIC des Kontos; für EPC-QR mit IBAN ausserhalb des EWR (z. B. CH) Pflicht */
  bic?: string;
  /** Land des Zahlers (Rechnungsadresse), für den Vorschlag bei CH-/LI-IBAN in EUR. */
  debtorCountry?: string | null;
}
export interface QrOptions {
  /** Automatisch vorgeschlagener Standard */
  suggested: QrStandard;
  /** Für diese Kombination zulässige Standards (immer inkl. „none“) */
  allowed: QrStandard[];
  /** Warum ein Standard nicht zulässig ist (für Hinweise in der Oberfläche) */
  blocked: Partial<Record<QrStandard, string>>;
  /** Kurze Begründung des Vorschlags */
  reason: string;
}

export function qrStandardOptions(o: QrOptionsInput): QrOptions {
  const iban = compactIban(o.iban);
  const cur = o.currency.trim().toUpperCase();
  const blocked: Partial<Record<QrStandard, string>> = {};
  if (!isValidIban(iban)) {
    const why = `IBAN ${groupIban(iban) || '(leer)'} ist ungültig.`;
    return { suggested: 'none', allowed: ['none'], blocked: { swiss: why, epc: why }, reason: why };
  }
  const swiss = isSwissIban(iban);
  const qr = isQrIban(iban);
  // Swiss QR: nur CH-/LI-IBAN und CHF/EUR
  if (!swiss) blocked.swiss = 'Swiss QR-Rechnung nur mit IBAN aus der Schweiz oder Liechtenstein.';
  else if (cur !== 'CHF' && cur !== 'EUR') blocked.swiss = `Swiss QR-Rechnung nur in CHF oder EUR (nicht ${cur || 'ohne Währung'}).`;
  // EPC: nur EUR, SEPA-Land, Konto SEPA-fähig, keine QR-IBAN
  if (cur !== 'EUR') blocked.epc = `EPC-QR nur in EUR (nicht ${cur || 'ohne Währung'}).`;
  else if (!isSepaIban(iban)) blocked.epc = `EPC-QR nur mit IBAN aus dem SEPA-Raum (${ibanCountry(iban)} gehört nicht dazu).`;
  else if (qr) blocked.epc = 'Eine QR-IBAN nimmt keine SEPA-Überweisungen an – EPC-QR nicht möglich.';
  else if (!o.sepaEnabled) blocked.epc = 'Das Konto ist nicht als SEPA-fähig gekennzeichnet.';
  else if (o.bic?.trim() && !isValidBic(o.bic)) blocked.epc = `BIC ${compactBic(o.bic)} ist ungültig.`;
  else if (!EEA_IBAN_COUNTRIES.has(ibanCountry(iban)) && !o.bic?.trim()) blocked.epc = `Für EPC-QR mit IBAN aus ${ibanCountry(iban)} (ausserhalb EWR) ist die BIC der Bankverbindung nötig.`;
  const allowed = (['swiss', 'epc'] as const).filter((s) => !blocked[s]);
  const all: QrStandard[] = [...allowed, 'none'];
  if (allowed.length === 0) return { suggested: 'none', allowed: all, blocked, reason: `${blocked.swiss} ${blocked.epc}` };
  if (allowed.length === 1) {
    const only = allowed[0]!;
    return { suggested: only, allowed: all, blocked, reason: only === 'swiss' ? (qr ? 'QR-IBAN → Swiss QR-Rechnung mit QR-Referenz.' : `${ibanCountry(iban)}-IBAN in ${cur} → Swiss QR-Rechnung mit RF-Referenz.`) : `SEPA-IBAN (${ibanCountry(iban)}) in EUR → EPC-QR.` };
  }
  // beide zulässig (CH-/LI-IBAN, EUR, SEPA-fähig): Zahler im Ausland liest eher EPC, im Inland Swiss QR
  const dc = (o.debtorCountry ?? '').trim().toUpperCase();
  if (dc && dc !== 'CH' && dc !== 'LI') return { suggested: 'epc', allowed: all, blocked, reason: `Zahler in ${dc} → EPC-QR vorgeschlagen (Swiss QR ebenfalls möglich).` };
  return { suggested: 'swiss', allowed: all, blocked, reason: `${ibanCountry(iban)}-IBAN in EUR → Swiss QR-Rechnung vorgeschlagen (EPC-QR ebenfalls möglich, Konto SEPA-fähig).` };
}

/** Wirksamer Standard für eine gespeicherte Wahl; eine nicht (mehr) zulässige Wahl wird als Fehler gemeldet. */
export function resolveQrStandard(choice: QrStandardChoice | '' | null | undefined, opts: QrOptions): { standard: QrStandard; error: string | null } {
  if (!choice || choice === 'auto') return { standard: opts.suggested, error: null };
  if (opts.allowed.includes(choice)) return { standard: choice, error: null };
  return { standard: 'none', error: `${QR_STANDARD_LABEL[choice]} ist für diese Bankverbindung nicht möglich: ${opts.blocked[choice] ?? ''}`.trim() };
}

/* ------------------------------------------------------------------ Prüfungen vor der Erzeugung */

const MAX_AMOUNT = 999_999_999.99;
/** QR-Referenz: 27 Ziffern, Prüfziffer Modulo 10 rekursiv, nicht nur Nullen. */
export const isValidQrReference = (r: string) => /^\d{27}$/.test(r) && !/^0+$/.test(r) && mod10Recursive(r.slice(0, 26)) === Number(r[26]);
/** Creditor Reference ISO 11649: „RF“, zwei Prüfziffern, 1–21 alphanumerische Zeichen, Modulo 97 = 1. */
export const isValidCreditorReference = (r: string) => /^RF\d{2}[A-Z0-9]{1,21}$/.test(r) && mod97(lettersToDigits(r.slice(4) + r.slice(0, 4))) === 1;
/** Zeichensatz der Swiss QR-Rechnung (IG 2.3, Kap. 4.1.1): Basic Latin, Latin-1, Latin Extended-A, Ș ș Ț ț €. */
const SWISS_CHARS = /^[\u0020-\u007E\u00A0-\u017F\u0218-\u021B\u20AC]*$/;
const swissText = (s: string) => s.normalize('NFC').replace(/[\r\n\t]+/g, ' ').split('').filter((c) => SWISS_CHARS.test(c)).join('');

function checkParty(p: PaymentParty, who: string, errs: string[]) {
  if (!p.name.trim()) errs.push(`${who}: Name fehlt.`);
  if (!p.postalCode.trim() || !p.town.trim()) errs.push(`${who}: PLZ und Ort fehlen.`);
  if (!/^[A-Z]{2}$/.test(p.country)) errs.push(`${who}: Ländercode „${p.country}“ ungültig (zwei Buchstaben).`);
}

export interface PaymentInput {
  receiptNumber: string;
  message: string;
  currency: string;
  amount: number;
  iban: string;
  creditor: PaymentParty | null;
  debtor: PaymentParty | null;
  /** Gewählter Standard (am Beleg), „auto“ = Vorschlag */
  standard?: QrStandardChoice | '' | null;
  sepaEnabled?: boolean;
  bic?: string;
}

export type PaymentResult =
  /** part null = bewusst ohne QR (klassische Bankverbindung) */
  { standard: QrStandard; part: PaymentPart | null; error: null } | { standard: QrStandard; part: null; error: string };

/** Zahlteil nach gewähltem Standard – oder verständlicher Grund, warum keiner erzeugt wurde. */
export function buildPaymentPart(p: PaymentInput): PaymentResult {
  const iban = compactIban(p.iban);
  const currency = p.currency.trim().toUpperCase();
  const opts = qrStandardOptions({ iban, currency, sepaEnabled: p.sepaEnabled ?? true, bic: p.bic, debtorCountry: p.debtor?.country });
  const fail = (standard: QrStandard, ...errs: string[]): PaymentResult => ({ standard, part: null, error: `${errs.join(' ')} Kein Zahlungs-QR erzeugt.` });
  if (!isValidIban(iban)) return fail('none', `Die IBAN ${groupIban(iban)} ist ungültig.`);
  const { standard, error } = resolveQrStandard(p.standard, opts);
  if (error) return fail('none', error);
  if (standard === 'none') return { standard, part: null, error: null };
  const errs: string[] = [];
  if (!p.creditor) errs.push('Für den Zahlungs-QR fehlt die Adresse des Belegausstellers (Strasse, PLZ, Ort).');
  if (!(p.amount >= 0.01)) errs.push('Kein offener Betrag.');
  else if (p.amount > MAX_AMOUNT) errs.push('Betrag zu hoch für einen Zahlungs-QR (max. 999 999 999.99).');
  if (errs.length || !p.creditor) return fail(standard, ...errs);
  const amount = p.amount.toFixed(2);

  if (standard === 'swiss') {
    // Prüfungen nach IG QR-bill 2.3
    if (!isSwissIban(iban)) errs.push('Swiss QR-Rechnung: IBAN muss aus CH oder LI sein.');
    if (currency !== 'CHF' && currency !== 'EUR') errs.push(`Swiss QR-Rechnung: Währung ${currency} nicht zulässig (nur CHF/EUR).`);
    const c = { ...p.creditor, name: swissText(p.creditor.name), street: swissText(p.creditor.street), town: swissText(p.creditor.town) };
    const d = p.debtor ? { ...p.debtor, name: swissText(p.debtor.name), street: swissText(p.debtor.street), town: swissText(p.debtor.town) } : null;
    checkParty(c, 'Zahlungsempfänger', errs);
    if (d) checkParty(d, 'Zahlungspflichtiger', errs);
    const qr = isQrIban(iban);
    const referenceType = qr ? 'QRR' : 'SCOR';
    const reference = qr ? qrReference(p.receiptNumber) : creditorReference(p.receiptNumber);
    if (qr && !isValidQrReference(reference)) errs.push('QR-IBAN verlangt eine QR-Referenz – die Belegnummer enthält keine verwendbaren Ziffern.');
    if (!qr && !isValidCreditorReference(reference)) errs.push('RF-Referenz (ISO 11649) aus der Belegnummer ungültig.');
    if (errs.length) return fail(standard, ...errs);
    const message = swissText(p.message).slice(0, 140);
    const payload = [
      'SPC', '0200', '1', iban,
      'S', c.name, c.street, c.houseNumber, c.postalCode, c.town, c.country,
      '', '', '', '', '', '', '',
      amount, currency,
      ...(d ? ['S', d.name, d.street, d.houseNumber, d.postalCode, d.town, d.country] : ['', '', '', '', '', '', '']),
      referenceType, reference, message, 'EPD',
    ].join('\n');
    return {
      standard,
      error: null,
      part: { kind: 'swiss', payload, currency, amount: swissAmount(p.amount), iban: groupIban(iban), creditorLines: partyLines(c), debtorLines: d ? partyLines(d) : null, referenceType, reference: qr ? groupQrReference(reference) : groupScor(reference), message },
    };
  }

  // EPC069-12 Version 002: BIC optional im EWR; strukturierte Referenz schliesst unstrukturierten Text aus
  if (currency !== 'EUR') errs.push(`EPC-QR: Währung ${currency} nicht zulässig (nur EUR).`);
  if (!isSepaIban(iban)) errs.push(`EPC-QR: IBAN-Land ${ibanCountry(iban)} gehört nicht zum SEPA-Raum.`);
  if (isQrIban(iban)) errs.push('EPC-QR: QR-IBAN nicht zulässig.');
  const bic = compactBic(p.bic ?? '');
  if (bic && !isValidBic(bic)) errs.push(`EPC-QR: BIC ${bic} ungültig.`);
  if (!bic && !EEA_IBAN_COUNTRIES.has(ibanCountry(iban))) errs.push(`EPC-QR: BIC nötig für IBAN aus ${ibanCountry(iban)} (ausserhalb EWR).`);
  const name = p.creditor.name.trim().slice(0, 70);
  if (!name) errs.push('EPC-QR: Name des Zahlungsempfängers fehlt.');
  const reference = creditorReference(p.receiptNumber);
  if (!isValidCreditorReference(reference) || reference.length > 35) errs.push('EPC-QR: RF-Referenz (ISO 11649) aus der Belegnummer ungültig.');
  if (errs.length) return fail(standard, ...errs);
  const payload = ['BCD', '002', '1', 'SCT', bic, name, iban, `EUR${amount}`, '', reference, ''].join('\n');
  if (new TextEncoder().encode(payload).length > 331) return fail(standard, 'EPC-QR: Inhalt länger als 331 Byte.');
  return { standard, error: null, part: { kind: 'epc', payload, currency, amount: swissAmount(p.amount), iban: groupIban(iban), bic, creditorLines: partyLines(p.creditor), debtorLines: null, referenceType: 'SCOR', reference: groupScor(reference), message: p.message.slice(0, 140) } };
}
