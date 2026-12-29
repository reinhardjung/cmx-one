/**
 * Zahlungsdatei pain.001 (ISO 20022) für Lieferantenrechnungen, zum Hochladen im E-Banking (Regel 155).
 * Reine Funktionen ohne Abhängigkeiten; Server und Mock-Adapter verwenden dieselbe Logik.
 *
 * Grundlage: Swiss Payment Standards, «Implementation Guidelines Kundenüberweisung» 2.3 (gültig ab 14.11.2026):
 *  - CHF an CH-/LI-IBAN                         → Zahlungsart D (Inland)
 *  - EUR an QR-IBAN                             → Zahlungsart D, nur bis euroSIC im November 2027 endet
 *  - EUR an andere IBAN eines SEPA-Landes       → Zahlungsart S (SEPA)
 *  - alles andere (Fremdwährung, Ausland, Check) erfasst man im E-Banking
 * Die Datei ist nur ein Auftrag. Bezahlt ist eine Rechnung erst, wenn die Bankdatei (CAMT) die Belastung zeigt.
 * Hier entsteht nur der Inhalt; wie er zur Bank kommt (heute Download, später zum Beispiel EBICS), weiss diese Datei nicht.
 */
import { normalizeRef, openBills, type OpenBill } from './camt';
import { ApiError, type FieldError, type Id, type IsoDate, type IsoDateTime } from './common';
import type { Address, BankAccount, Contact, Receipt } from './domain';
import { compactIban, groupIban, ibanCountry, isQrIban, isValidCreditorReference, isValidIban, isValidQrReference, SEPA_IBAN_COUNTRIES } from './pdf/payment';
import { contactListName, pickMainAddress } from './rules';

/** Version der Guidelines im Format der Swiss Payment Standards (nnnn) */
export const SPS_VERSION = '0230';
/** Zahlungen in EUR auf eine QR-IBAN gibt es nur, solange euroSIC läuft (Einstellung im November 2027) */
export const EUR_QR_UNTIL: IsoDate = '2027-10-31';
export const PAYMENT_MAX_ITEMS = 500;
export const PAYMENT_FILE_VOID = 'Aus dieser Datei wurden Zahlungen zurückgenommen. Sie lässt sich darum nicht nochmals herunterladen.';

/** Angaben zum Empfänger einer Zahlung, im Fenster änderbar und in der Datei eingefroren */
export interface PaymentDetails {
  name: string;
  street: string;
  houseNumber: string;
  postalCode: string;
  town: string;
  country: string;
  iban: string;
  /** QR-Referenz (27 Ziffern) oder Creditor Reference (RF…), sonst leer */
  reference: string;
  /** Mitteilung an den Empfänger, nur ohne Referenz */
  message: string;
}
export interface PaymentFileRef {
  orderId: Id;
  fileName: string;
  createdAt: IsoDateTime;
}
/** Offene Lieferantenrechnung im Fenster «Zahlungsdatei erstellen» */
export interface PaymentCandidate {
  receiptId: Id;
  number: string;
  externalNumber: string;
  subject: string;
  dueDate: IsoDate | null;
  amount: number;
  currency: string;
  /** am Beleg erfasste Zahlungsart, zum Beispiel Lastschrift oder Kreditkarte */
  paymentMethod: string;
  details: PaymentDetails;
  /** IBAN, an die dieser Lieferant schon bezahlt wurde */
  knownIbans: string[];
  /** Belege, die nach derselben Rechnung aussehen */
  similar: string[];
  /** steht schon in einer Zahlungsdatei und ist darum gesperrt */
  inFile: PaymentFileRef | null;
}
export interface PaymentOrderItemInput {
  receiptId: Id;
  /** Betrag, den die Person gesehen hat; stimmt er nicht mehr, wird nichts erstellt */
  amount: number;
  details: PaymentDetails;
  /** Warnungen (`paymentWarnings`) gesehen und bestätigt */
  confirmed: boolean;
}
export interface PaymentOrderInput {
  bankAccountId: Id;
  executionDate: IsoDate;
  items: PaymentOrderItemInput[];
}
export interface PaymentOrderItem {
  receiptId: Id;
  number: string;
  amount: number;
  currency: string;
  details: PaymentDetails;
  /** Zurückgenommen: nicht ausgeführt, die Rechnung lässt sich nochmals in eine Datei nehmen */
  releasedAt: IsoDateTime | null;
  /** Der Beleg gilt als bezahlt (Bankabgleich oder von Hand) */
  paid: boolean;
}
export interface PaymentOrder {
  id: Id;
  fileName: string;
  createdAt: IsoDateTime;
  bankAccountId: Id;
  bankAccount: string;
  executionDate: IsoDate;
  items: PaymentOrderItem[];
}

/* ------------------------------------------------------------------------------- Prüfung */
const digits27 = (s: string) => /^\d{27}$/.test(s);
export const cleanReference = (s: string) => s.replace(/\s+/g, '').toUpperCase();
/** Zahlungsart: D = Inland, S = SEPA, null = nicht über diese Datei möglich */
export function paymentKind(currency: string, iban: string): 'D' | 'S' | null {
  const swiss = ['CH', 'LI'].includes(ibanCountry(iban));
  if (currency === 'CHF') return swiss ? 'D' : null;
  if (currency !== 'EUR') return null;
  return isQrIban(iban) ? 'D' : SEPA_IBAN_COUNTRIES.has(ibanCountry(iban)) ? 'S' : null;
}

/** Was eine Zahlung verhindert, je Feld; leer = in Ordnung */
export function paymentIssues(p: { currency: string; amount: number; details: PaymentDetails }, ctx: { executionDate: IsoDate; debtorIban: string }): FieldError[] {
  const e: FieldError[] = [];
  const d = p.details;
  const iban = compactIban(d.iban);
  const ref = cleanReference(d.reference);
  if (!['CHF', 'EUR'].includes(p.currency)) return [{ field: 'currency', message: `Zahlungen in ${p.currency} bitte im E-Banking erfassen.` }];
  if (!(p.amount > 0)) e.push({ field: 'amount', message: 'Es ist kein Betrag offen.' });
  if (!iban) e.push({ field: 'iban', message: 'IBAN fehlt.' });
  else if (!isValidIban(iban)) e.push({ field: 'iban', message: 'IBAN ungültig (Prüfziffer stimmt nicht).' });
  else if (iban === compactIban(ctx.debtorIban)) e.push({ field: 'iban', message: 'Das ist das eigene Konto.' });
  else if (!paymentKind(p.currency, iban)) e.push({ field: 'iban', message: `Zahlungen in ${p.currency} auf dieses Konto bitte im E-Banking erfassen.` });
  else if (isQrIban(iban)) {
    if (!isValidQrReference(ref)) e.push({ field: 'reference', message: ref ? 'QR-Referenz ungültig (27 Ziffern mit Prüfziffer).' : 'Zu dieser QR-IBAN gehört die QR-Referenz der Rechnung.' });
    if (p.currency === 'EUR' && ctx.executionDate > EUR_QR_UNTIL) e.push({ field: 'iban', message: 'Ab November 2027 gibt es keine Zahlungen in EUR auf eine QR-IBAN mehr.' });
  } else if (digits27(ref)) e.push({ field: 'reference', message: 'Eine QR-Referenz braucht die QR-IBAN der Rechnung.' });
  else if (ref && !isValidCreditorReference(ref)) e.push({ field: 'reference', message: 'Referenz ungültig. Ohne RF-Referenz das Feld leer lassen und die Mitteilung verwenden.' });
  if (!bankText(d.name, 140)) e.push({ field: 'name', message: 'Name des Empfängers fehlt.' });
  if (!bankText(d.town, 35)) e.push({ field: 'town', message: 'Ort des Empfängers fehlt.' });
  if (!/^[A-Z]{2}$/.test(d.country.trim().toUpperCase())) e.push({ field: 'country', message: 'Land mit zwei Buchstaben angeben, zum Beispiel CH.' });
  return e;
}

/** Was vor dem Bezahlen zu prüfen ist; blockiert nicht, muss aber bestätigt werden */
export function paymentWarnings(c: Pick<PaymentCandidate, 'knownIbans' | 'similar'>, iban: string): string[] {
  const out: string[] = [];
  if (c.similar.length) out.push(`Vielleicht doppelt: gleiche Rechnung wie ${c.similar.join(', ')}.`);
  if (c.knownIbans.length && !c.knownIbans.includes(compactIban(iban))) out.push(`Neue IBAN: Bisher ging das Geld an ${c.knownIbans.map(groupIban).join(' oder ')}. Bitte beim Lieferanten nachfragen, am besten per Telefon.`);
  return out;
}

/** Was am eigenen Konto fehlt, damit es belastet werden kann */
export function debtorIssue(a: { iban: string; active: boolean }): string | null {
  if (!a.active) return 'Dieses Konto ist nicht aktiv.';
  if (!isValidIban(a.iban) || !['CH', 'LI'].includes(ibanCountry(a.iban))) return 'Zahlungsdateien gibt es nur für Konten mit einer IBAN aus der Schweiz oder Liechtenstein.';
  // eine QR-IBAN ist nur für Gutschriften da
  return isQrIban(a.iban) ? 'Eine QR-IBAN lässt sich nicht belasten. Bitte das Konto mit der gewöhnlichen IBAN wählen.' : null;
}

export function executionDateIssue(date: IsoDate, today: IsoDate): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date) return 'Bitte ein Datum wählen.';
  if (date < today) return 'Das Datum liegt in der Vergangenheit.';
  return Date.parse(date) - Date.parse(today) > 365 * 86_400_000 ? 'Das Datum liegt mehr als ein Jahr in der Zukunft.' : null;
}

/* ------------------------------------------------------------------------------- Vorschlag je Rechnung */
export interface PaymentBill {
  receiptId: Id;
  contactId: Id | null;
  number: string;
  externalNumber: string;
  iban: string;
  reference: string;
}
const billRef = (b: Pick<PaymentBill, 'reference'>) => normalizeRef(b.reference);
/** Andere Belege desselben Lieferanten (Kontakt oder IBAN) mit gleicher Rechnungsnummer oder gleicher Referenz */
export function similarBills(b: PaymentBill, all: PaymentBill[]): string[] {
  const no = normalizeRef(b.externalNumber);
  return all
    .filter((o) => o.receiptId !== b.receiptId && ((!!b.contactId && o.contactId === b.contactId) || (!!b.iban && o.iban === b.iban)))
    .filter((o) => (!!no && normalizeRef(o.externalNumber) === no) || (!!billRef(b) && billRef(o) === billRef(b)))
    .map((o) => o.number);
}

/**
 * Vorschlag für die Zahlung: zuerst die Angaben aus dem Beleg, dann jene der letzten Zahlung an denselben Lieferanten,
 * dann der Kontakt. Eine Referenz gehört immer nur zu einer Rechnung und kommt darum nie aus einer früheren Zahlung.
 */
export function suggestPayment(bill: { number: string; externalNumber: string; iban: string; reference: string; supplier: string }, last: PaymentDetails | null, contact: { name: string; address: Address | null } | null): PaymentDetails {
  const a = contact?.address ?? null;
  const prior = last && (!bill.iban || compactIban(last.iban) === bill.iban) ? last : null;
  const address = prior ?? { street: a?.street ?? '', houseNumber: a?.houseNumber ?? '', postalCode: a?.postalCode ?? '', town: a?.city ?? '', country: a?.countryCode || 'CH' };
  return {
    name: bill.supplier || prior?.name || contact?.name || '',
    street: address.street,
    houseNumber: address.houseNumber,
    postalCode: address.postalCode,
    town: address.town,
    country: address.country,
    iban: bill.iban || prior?.iban || '',
    reference: bill.reference,
    message: `Rechnung ${bill.externalNumber || bill.number}`,
  };
}

/** Alles, was offen ist und bezahlt werden kann; dieselbe Zusammenstellung für Backend und Mock */
export function paymentCandidates(src: {
  /** Belege in der gewünschten Reihenfolge; offene, bestätigte Lieferantenrechnungen werden hier ausgewählt */
  receipts: Receipt[];
  contacts: ReadonlyMap<Id, Contact>;
  /** gültige Zahlungsdatei je Beleg */
  active: ReadonlyMap<Id, PaymentFileRef>;
  /** Angaben der letzten Zahlung und schon bezahlte IBAN je Lieferant */
  last: ReadonlyMap<Id, PaymentDetails>;
  known: ReadonlyMap<Id, string[]>;
  /** alle bestätigten Lieferantenrechnungen, auch bezahlte: eine zweite Fassung derselben Rechnung fällt so auf */
  all: PaymentBill[];
}): PaymentCandidate[] {
  const byId = new Map(src.receipts.map((r) => [r.id, r]));
  return openBills(src.receipts.filter((r) => r.type === 'invoice'))
    .filter((b) => b.open > 0.004)
    .map((b) => {
      const r = byId.get(b.id)!;
      const c = r.contactId ? src.contacts.get(r.contactId) : undefined;
      return {
        receiptId: b.id,
        number: b.number,
        externalNumber: b.externalNumber,
        subject: r.subject,
        dueDate: r.dueDate,
        amount: b.open,
        currency: b.currency,
        paymentMethod: r.paymentMethod,
        details: suggestPayment({ ...b, supplier: r.intake?.supplier ?? '' }, (r.contactId && src.last.get(r.contactId)) || null, c ? { name: contactListName(c), address: pickMainAddress(c.addresses) } : null),
        knownIbans: (r.contactId && src.known.get(r.contactId)) || [],
        similar: similarBills({ receiptId: b.id, contactId: r.contactId, number: b.number, externalNumber: b.externalNumber, iban: b.iban, reference: b.reference }, src.all),
        inFile: src.active.get(b.id) ?? null,
      };
    });
}

export interface CheckedPayment extends Pain001Payment {
  candidate: PaymentCandidate;
  /** eine Warnung wurde bewusst bestätigt */
  overruled: boolean;
}
/** Letzte Prüfung vor dem Erstellen, gegen den Stand der Datenbank. Eine einzige falsche Zahlung verhindert die ganze Datei. */
export function checkPaymentOrder(input: PaymentOrderInput, account: BankAccount | undefined, open: PaymentCandidate[], today: IsoDate): CheckedPayment[] {
  if (!account || account.deletedAt) throw new ApiError('validation', 'Bitte ein Bankkonto wählen.');
  const problem = debtorIssue(account) ?? executionDateIssue(input.executionDate, today);
  if (problem) throw new ApiError('validation', problem);
  if (!input.items.length) throw new ApiError('validation', 'Bitte mindestens eine Rechnung wählen.');
  if (input.items.length > PAYMENT_MAX_ITEMS) throw new ApiError('validation', `Höchstens ${PAYMENT_MAX_ITEMS} Rechnungen je Datei.`);
  if (new Set(input.items.map((i) => i.receiptId)).size !== input.items.length) throw new ApiError('validation', 'Eine Rechnung ist doppelt gewählt.');
  return input.items.map((i) => {
    const c = open.find((x) => x.receiptId === i.receiptId);
    if (!c) throw new ApiError('conflict', 'Eine gewählte Rechnung ist nicht mehr offen. Bitte das Fenster neu öffnen.');
    if (c.inFile) throw new ApiError('duplicate', `${c.number} steht schon in der Zahlungsdatei «${c.inFile.fileName}».`);
    if (Math.abs(c.amount - i.amount) > 0.004) throw new ApiError('conflict', `Der offene Betrag von ${c.number} hat sich geändert. Bitte das Fenster neu öffnen.`);
    const details = cleanPaymentDetails(i.details);
    const issue = paymentIssues({ amount: c.amount, currency: c.currency, details }, { executionDate: input.executionDate, debtorIban: account.iban })[0];
    if (issue) throw new ApiError('validation', `${c.number}: ${issue.message}`);
    const warnings = paymentWarnings(c, details.iban);
    if (warnings.length && !i.confirmed) throw new ApiError('validation', `${c.number}: ${warnings[0]}`);
    return { candidate: c, amount: c.amount, currency: c.currency, details, overruled: warnings.length > 0 };
  });
}
/** Kennung und Dateiname aus Zeitpunkt und zehn zufälligen Zeichen (0–9, A–F) */
export const paymentFileNames = (createdAt: IsoDateTime, executionDate: IsoDate, random: string) => ({
  messageId: `CMX-${createdAt.slice(0, 10).replaceAll('-', '')}-${random}`,
  fileName: `Zahlung ${executionDate} ${random.slice(-6)}.xml`,
});

/** Abgleich mit der Bankdatei: was in der Zahlungsdatei stand, geht den Angaben am Beleg vor */
export const withPaymentDetails = (bills: OpenBill[], sent: ReadonlyMap<Id, Pick<PaymentDetails, 'iban' | 'reference' | 'message'>>): OpenBill[] =>
  bills.map((b) => {
    const s = sent.get(b.id);
    return s ? { ...b, iban: s.iban, reference: s.reference || s.message } : b;
  });

/* ------------------------------------------------------------------------------- Datei */
/** Zeichen, die Schweizer Banken annehmen: Latin-1, Latin Extended-A, Ș ș Ț ț und € */
const ALLOWED = /[\u0020-\u007e\u00a1-\u017f\u0218-\u021b\u20ac]/;
const PLAIN: Record<string, string> = { '‘': "'", '’': "'", '‚': "'", '“': '"', '”': '"', '„': '"', '–': '-', '—': '-', '…': '...' };
/** Text auf erlaubte Zeichen und Länge bringen */
export function bankText(s: string, max: number): string {
  let out = '';
  for (const c of s.normalize('NFC').replace(/\s+/g, ' ')) {
    const x = ALLOWED.test(c) ? c : (PLAIN[c] ?? c.normalize('NFKD'));
    for (const y of x) if (ALLOWED.test(y)) out += y;
  }
  return out.replace(/ {2,}/g, ' ').trim().slice(0, max).trim();
}

/** Eingaben so, wie sie in der Datei stehen */
export const cleanPaymentDetails = (d: PaymentDetails): PaymentDetails => ({
  name: bankText(d.name, 140),
  street: bankText(d.street, 70),
  houseNumber: bankText(d.houseNumber, 16),
  postalCode: bankText(d.postalCode, 16),
  town: bankText(d.town, 35),
  country: bankText(d.country, 10).toUpperCase(),
  iban: compactIban(d.iban),
  reference: cleanReference(d.reference),
  message: bankText(d.message, 140),
});

export interface Pain001Payment {
  amount: number;
  currency: string;
  details: PaymentDetails;
}
export interface Pain001Input {
  /** eindeutig je Datei, höchstens 30 Zeichen (A–Z, 0–9, Bindestrich) */
  messageId: string;
  createdAt: IsoDateTime;
  softwareVersion: string;
  debtor: { name: string; iban: string };
  executionDate: IsoDate;
  payments: Pain001Payment[];
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const tag = (name: string, value: string) => (value ? `<${name}>${esc(value)}</${name}>` : '');
const cents = (n: number) => Math.round(n * 100);
const money = (c: number) => `${Math.floor(c / 100)}.${String(c % 100).padStart(2, '0')}`;
const total = (list: Pain001Payment[]) => money(list.reduce((s, p) => s + cents(p.amount), 0));

/** Erzeugt pain.001.001.09. Die Zahlungen müssen vorher mit `paymentIssues` geprüft sein. */
export function buildPain001(input: Pain001Input): string {
  if (!/^[A-Z0-9][A-Z0-9-]{0,29}$/.test(input.messageId)) throw new Error('Ungültige Kennung der Zahlungsdatei.');
  if (!input.payments.length) throw new Error('Zahlungsdatei ohne Zahlungen.');
  const debtorIban = compactIban(input.debtor.iban);
  const debtorName = bankText(input.debtor.name, 70);
  // je Währung und Zahlungsart ein eigener Block
  const groups = new Map<string, { kind: 'D' | 'S'; list: { p: Pain001Payment; id: string }[] }>();
  input.payments.forEach((p, i) => {
    const kind = paymentKind(p.currency, p.details.iban);
    if (!kind || paymentIssues(p, { executionDate: input.executionDate, debtorIban }).length) throw new Error('Zahlung ist nicht vollständig geprüft.');
    const key = `${p.currency}-${kind}`;
    if (!groups.has(key)) groups.set(key, { kind, list: [] });
    groups.get(key)!.list.push({ p, id: `${input.messageId}-${i + 1}` });
  });
  const tx = (kind: 'D' | 'S', { p, id }: { p: Pain001Payment; id: string }) => {
    const d = p.details;
    const iban = compactIban(d.iban);
    const ref = cleanReference(d.reference);
    const type = isQrIban(iban) ? '<Prtry>QRR</Prtry>' : '<Cd>SCOR</Cd>';
    const message = bankText(d.message, 140);
    const remittance = ref ? `<Strd><CdtrRefInf><Tp><CdOrPrtry>${type}</CdOrPrtry></Tp>${tag('Ref', ref)}</CdtrRefInf></Strd>` : tag('Ustrd', message);
    return `      <CdtTrfTxInf>
        <PmtId>${tag('InstrId', id)}${tag('EndToEndId', id)}</PmtId>
        <Amt><InstdAmt Ccy="${p.currency}">${money(cents(p.amount))}</InstdAmt></Amt>
        <Cdtr>${tag('Nm', bankText(d.name, kind === 'S' ? 70 : 140))}<PstlAdr>${tag('StrtNm', bankText(d.street, 70))}${tag('BldgNb', bankText(d.houseNumber, 16))}${tag('PstCd', bankText(d.postalCode, 16))}${tag('TwnNm', bankText(d.town, 35))}${tag('Ctry', d.country.trim().toUpperCase())}</PstlAdr></Cdtr>
        <CdtrAcct><Id>${tag('IBAN', iban)}</Id></CdtrAcct>${remittance ? `\n        <RmtInf>${remittance}</RmtInf>` : ''}
      </CdtTrfTxInf>`;
  };
  const blocks = [...groups.values()].map(
    // Einzelbuchung (BtchBookg false): nur so erscheint jede Rechnung einzeln im Kontoauszug und lässt sich abgleichen
    ({ kind, list }, i) => `    <PmtInf>
      <PmtInfId>${input.messageId}-B${i + 1}</PmtInfId>
      <PmtMtd>TRF</PmtMtd>
      <BtchBookg>false</BtchBookg>
      <NbOfTxs>${list.length}</NbOfTxs>
      <CtrlSum>${total(list.map((x) => x.p))}</CtrlSum>${kind === 'S' ? '\n      <PmtTpInf><SvcLvl><Cd>SEPA</Cd></SvcLvl></PmtTpInf>' : ''}
      <ReqdExctnDt><Dt>${input.executionDate}</Dt></ReqdExctnDt>
      <Dbtr>${tag('Nm', debtorName)}</Dbtr>
      <DbtrAcct><Id><IBAN>${debtorIban}</IBAN></Id></DbtrAcct>
      <DbtrAgt><FinInstnId><ClrSysMmbId><ClrSysId><Cd>CHBCC</Cd></ClrSysId><MmbId>${Number(debtorIban.slice(4, 9))}</MmbId></ClrSysMmbId></FinInstnId></DbtrAgt>${kind === 'S' ? '\n      <ChrgBr>SLEV</ChrgBr>' : ''}
${list.map((x) => tx(kind, x)).join('\n')}
    </PmtInf>`,
  );
  const contact = [['NAME', 'CMX One'], ['PRVD', 'CLOUD Meister'], ['VRSN', bankText(input.softwareVersion, 35)], ['SPSV', SPS_VERSION]] as const;
  return `<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:pain.001.001.09">
  <CstmrCdtTrfInitn>
    <GrpHdr>
      <MsgId>${input.messageId}</MsgId>
      <CreDtTm>${input.createdAt.slice(0, 19)}Z</CreDtTm>
      <NbOfTxs>${input.payments.length}</NbOfTxs>
      <CtrlSum>${total(input.payments)}</CtrlSum>
      <InitgPty>${tag('Nm', debtorName)}<CtctDtls>${contact.filter(([, v]) => v).map(([k, v]) => `<Othr><ChanlTp>${k}</ChanlTp><Id>${esc(v)}</Id></Othr>`).join('')}</CtctDtls></InitgPty>
    </GrpHdr>
${blocks.join('\n')}
  </CstmrCdtTrfInitn>
</Document>
`;
}
