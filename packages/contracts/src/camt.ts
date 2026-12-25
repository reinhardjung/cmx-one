/**
 * CAMT.053 / CAMT.054 (ISO 20022) – Auswertung und Zuordnungsregel (Entscheidung O7, 27.11.2026).
 * Reine Funktionen ohne Abhängigkeiten; Server und Mock-Adapter verwenden dieselbe Logik.
 *
 * Sicherheit: DOCTYPE/ENTITY werden abgewiesen (kein XXE, keine Entity-Expansion); nur die fünf
 * vordefinierten Entities und numerische Zeichenreferenzen werden aufgelöst.
 */

import type { Receipt } from './domain';
import { receiptTotals } from './rules';

export interface CamtEntry {
  /** Konto (IBAN ohne Leerzeichen), falls in der Datei angegeben */
  accountIban: string;
  bookingDate: string; // YYYY-MM-DD
  /** Vorzeichenbehaftet: Gutschrift positiv, Belastung negativ */
  amount: number;
  currency: string;
  counterparty: string;
  /** IBAN der Gegenpartei ohne Leerzeichen, falls angegeben (erkennt Wiederholungen und Umbuchungen) */
  counterpartyIban: string;
  /** Strukturierte Referenz (QR/SCOR) oder unstrukturierte Mitteilung */
  reference: string;
  /** Eindeutige Bankreferenz für Duplikaterkennung (AcctSvcrRef, sonst EndToEndId) */
  externalRef: string;
  /** Valutadatum (ValDt), falls angegeben */
  valueDate: string | null;
  /** Verwendungszweck: unstrukturierte Mitteilung bzw. Zusatzinformation */
  purpose: string;
}

export class CamtParseError extends Error {}

interface XmlNode {
  name: string;
  attrs: Record<string, string>;
  children: XmlNode[];
  text: string;
}

const decode = (s: string) =>
  s.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_, e: string) => {
    if (e === 'amp') return '&';
    if (e === 'lt') return '<';
    if (e === 'gt') return '>';
    if (e === 'quot') return '"';
    if (e === 'apos') return "'";
    const code = e.startsWith('#x') ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
  });

/** Minimaler, nicht validierender XML-Parser für Bankauszüge. */
export function parseXml(xml: string): XmlNode {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new CamtParseError('DOCTYPE/ENTITY sind in CAMT-Dateien nicht erlaubt.');
  const root: XmlNode = { name: '#root', attrs: {}, children: [], text: '' };
  const stack: XmlNode[] = [root];
  const re = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<\/\s*([\w:.-]+)\s*>|<([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  let m: RegExpExecArray | null;
  let depth = 0;
  let pos = 0;
  while ((m = re.exec(xml))) {
    if (m.index !== pos) throw new CamtParseError('Ungültiges XML.');
    pos = re.lastIndex;
    const top = stack[stack.length - 1]!;
    if (m[1] !== undefined) top.text += m[1];
    else if (m[2]) {
      const name = m[2].replace(/^.*:/, '');
      if (top.name !== name) throw new CamtParseError(`Ungültiges XML: </${name}> ohne passendes Start-Tag.`);
      stack.pop();
      depth--;
    } else if (m[3]) {
      const attrs: Record<string, string> = {};
      for (const a of m[4]!.matchAll(/([\w:.-]+)\s*=\s*("([^"]*)"|'([^']*)')/g)) attrs[a[1]!.replace(/^.*:/, '')] = decode(a[3] ?? a[4] ?? '');
      const node: XmlNode = { name: m[3].replace(/^.*:/, ''), attrs, children: [], text: '' };
      top.children.push(node);
      if (!m[5]) {
        stack.push(node);
        if (++depth > 64) throw new CamtParseError('XML ist zu tief verschachtelt.');
      }
    } else if (m[6] !== undefined) top.text += decode(m[6]);
  }
  if (pos !== xml.length) throw new CamtParseError('Ungültiges XML.');
  if (stack.length !== 1) throw new CamtParseError('Ungültiges XML: nicht geschlossene Elemente.');
  return root;
}

const kids = (n: XmlNode | undefined, name: string) => (n ? n.children.filter((c) => c.name === name) : []);
const kid = (n: XmlNode | undefined, ...path: string[]): XmlNode | undefined => {
  let cur = n;
  for (const p of path) cur = cur?.children.find((c) => c.name === p);
  return cur;
};
const txt = (n: XmlNode | undefined, ...path: string[]) => (kid(n, ...path)?.text ?? '').trim();
/** Name einer Partei: CAMT 2009 (Dbtr/Nm) und 2019 (Dbtr/Pty/Nm) */
const partyName = (p: XmlNode | undefined) => txt(p, 'Nm') || txt(p, 'Pty', 'Nm');

/** Liest alle Buchungen aus CAMT.053 (Stmt) bzw. CAMT.054 (Ntfctn). Sammelbuchungen werden in Einzeltransaktionen aufgelöst. */
export function parseCamt(xml: string): CamtEntry[] {
  const doc = parseXml(xml);
  const document = kid(doc, 'Document');
  if (!document) throw new CamtParseError('Keine ISO-20022-Datei (Document fehlt).');
  const container = kid(document, 'BkToCstmrStmt') ?? kid(document, 'BkToCstmrDbtCdtNtfctn') ?? kid(document, 'BkToCstmrAcctRpt');
  if (!container) throw new CamtParseError('Keine CAMT.053/.054-Datei.');
  const reports = [...kids(container, 'Stmt'), ...kids(container, 'Ntfctn'), ...kids(container, 'Rpt')];
  const out: CamtEntry[] = [];
  for (const rep of reports) {
    const iban = txt(rep, 'Acct', 'Id', 'IBAN').replace(/\s+/g, '').toUpperCase();
    for (const ntry of kids(rep, 'Ntry')) {
      if (txt(ntry, 'RvslInd') === 'true') continue; // Stornobuchungen nicht automatisch verarbeiten
      const sign = txt(ntry, 'CdtDbtInd') === 'DBIT' ? -1 : 1;
      const amtNode = kid(ntry, 'Amt');
      const bookingDate = (txt(ntry, 'BookgDt', 'Dt') || txt(ntry, 'BookgDt', 'DtTm') || txt(ntry, 'ValDt', 'Dt')).slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(bookingDate)) throw new CamtParseError('Buchung ohne gültiges Buchungsdatum.');
      const ntryRef = txt(ntry, 'AcctSvcrRef');
      const details = kids(kid(ntry, 'NtryDtls'), 'TxDtls').length ? kids(kid(ntry, 'NtryDtls'), 'TxDtls') : kids(ntry, 'NtryDtls').flatMap((d) => kids(d, 'TxDtls'));
      const txs = details.length ? details : [undefined];
      txs.forEach((tx, i) => {
        const a = kid(tx, 'Amt') ?? kid(tx, 'AmtDtls', 'TxAmt', 'Amt') ?? (txs.length === 1 ? amtNode : undefined);
        const amount = Number((a?.text ?? '').trim());
        if (!a || !Number.isFinite(amount)) throw new CamtParseError('Buchung ohne gültigen Betrag.');
        const txSign = tx && txt(tx, 'CdtDbtInd') ? (txt(tx, 'CdtDbtInd') === 'DBIT' ? -1 : 1) : sign;
        const parties = kid(tx, 'RltdPties');
        const counterparty = txSign > 0 ? partyName(kid(parties, 'Dbtr')) || partyName(kid(parties, 'UltmtDbtr')) : partyName(kid(parties, 'Cdtr')) || partyName(kid(parties, 'UltmtCdtr'));
        const counterpartyIban = txt(parties, txSign > 0 ? 'DbtrAcct' : 'CdtrAcct', 'Id', 'IBAN').replace(/\s+/g, '').toUpperCase().slice(0, 34);
        const rmt = kid(tx, 'RmtInf');
        const structured = kids(rmt, 'Strd').map((s) => txt(s, 'CdtrRefInf', 'Ref')).filter(Boolean);
        const unstructured = kids(rmt, 'Ustrd').map((u) => u.text.trim()).filter(Boolean);
        const reference = [...structured, ...unstructured].join(' ') || txt(tx, 'AddtlTxInf') || txt(ntry, 'AddtlNtryInf');
        const purpose = unstructured.join(' ') || txt(tx, 'AddtlTxInf') || txt(ntry, 'AddtlNtryInf');
        const valueDate = (txt(ntry, 'ValDt', 'Dt') || txt(ntry, 'ValDt', 'DtTm')).slice(0, 10);
        const txRef = txt(tx, 'Refs', 'AcctSvcrRef') || txt(tx, 'Refs', 'EndToEndId').replace(/^NOTPROVIDED$/, '');
        out.push({
          accountIban: iban,
          bookingDate,
          amount: Math.round(amount * 100 * txSign) / 100,
          currency: (a.attrs.Ccy ?? '').toUpperCase(),
          counterparty: counterparty.slice(0, 200),
          counterpartyIban,
          reference: reference.slice(0, 500),
          externalRef: (txRef || (ntryRef ? `${ntryRef}${txs.length > 1 ? `#${i + 1}` : ''}` : '')).slice(0, 200),
          valueDate: /^\d{4}-\d{2}-\d{2}$/.test(valueDate) ? valueDate : null,
          purpose: purpose.slice(0, 500),
        });
      });
    }
  }
  return out;
}

/** Normalisiert Nummern/Referenzen für den Vergleich (nur Buchstaben/Ziffern, Grossschreibung). */
export const normalizeRef = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');

export interface OpenInvoice {
  id: string;
  number: string;
  currency: string;
  /** Offener Betrag (brutto abzüglich Anzahlungen) */
  open: number;
}

/**
 * Zuordnungsregel (O7): Gutschrift wird einer offenen Rechnung zugeordnet, wenn die Referenz deren Nummer enthält
 * UND Betrag und Währung exakt dem offenen Betrag entsprechen – und genau eine Rechnung passt.
 * Alles andere bleibt zur manuellen Zuordnung.
 */
export function matchInvoice(entry: Pick<CamtEntry, 'amount' | 'currency' | 'reference'>, invoices: OpenInvoice[]): OpenInvoice | null {
  if (entry.amount <= 0) return null;
  const ref = normalizeRef(entry.reference);
  if (!ref) return null;
  const found = invoices.filter((i) => i.number && ref.includes(normalizeRef(i.number)) && i.currency === entry.currency && Math.abs(i.open - entry.amount) < 0.005);
  // G18: „RE-261126-100000-2“ enthält auch „RE-261126-100000“ – die längere (genauere) Nummer gewinnt
  const hits = found.filter((i) => !found.some((o) => o !== i && normalizeRef(o.number).length > normalizeRef(i.number).length && normalizeRef(o.number).includes(normalizeRef(i.number))));
  return hits.length === 1 ? hits[0]! : null;
}

/* ------------------------------------------------------------------------------- Zahlungen an Lieferanten (Regel 133) */
/** Bestätigte, noch offene Lieferantenrechnung */
export interface OpenBill {
  id: string;
  /** eigene Belegnummer */
  number: string;
  /** Rechnungsnummer des Lieferanten */
  externalNumber: string;
  currency: string;
  open: number;
  receiptDate: string;
  iban: string;
  reference: string;
  supplier: string;
}
/** `sure` = eindeutig, wird beim Einlesen der Bankdatei von selbst zugeordnet */
export interface BillMatch {
  bill: OpenBill;
  reason: 'reference' | 'number' | 'iban' | 'amount';
  sure: boolean;
}
type Outgoing = Pick<CamtEntry, 'bookingDate' | 'amount' | 'currency' | 'counterparty' | 'counterpartyIban' | 'reference' | 'purpose'>;
const wordsOf = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9 ]/g, ' ').split(' ').filter((w) => w.length > 3);

/**
 * Passende Lieferantenrechnungen zu einer Belastung, beste zuerst. Sicher ist ein Treffer nur, wenn der Betrag genau
 * stimmt, die Bank keinen anderen Empfänger nennt und genau eine Rechnung über Referenz, Nummer oder IBAN passt.
 */
export function matchBills(entry: Outgoing, bills: OpenBill[]): BillMatch[] {
  if (entry.amount >= 0) return [];
  const text = normalizeRef(`${entry.reference} ${entry.purpose}`);
  const qrRef = /\d{27}/.exec(entry.reference.replace(/\s+/g, ''))?.[0] ?? '';
  const names = new Set(wordsOf(entry.counterparty));
  const rank = { reference: 0, number: 1, iban: 2, amount: 3 };
  const found = bills
    .filter((b) => b.currency === entry.currency && b.open > 0.004)
    .flatMap((b) => {
      const exact = Math.abs(b.open + entry.amount) < 0.005;
      const sameIban = !!b.iban && b.iban === entry.counterpartyIban;
      const otherIban = !!b.iban && !!entry.counterpartyIban && !sameIban;
      const ref = normalizeRef(b.reference);
      const no = normalizeRef(b.externalNumber);
      const byRef = ref.length >= 5 && text.includes(ref);
      const byNumber = no.length >= 4 && /\d{3}/.test(no) && text.includes(no);
      // eine Rechnung kann nicht vor ihrem Datum bezahlt sein; eine andere QR-Referenz ist eine andere Rechnung
      const possible = b.receiptDate <= entry.bookingDate && !(qrRef && ref && !byRef);
      const sameName = wordsOf(b.supplier).some((w) => names.has(w));
      const reason = byRef ? 'reference' : byNumber ? 'number' : sameIban && possible ? 'iban' : exact && possible && !otherIban && (sameName || !names.size) ? 'amount' : null;
      return reason ? [{ bill: b, reason, exact, strong: exact && !otherIban && reason !== 'amount' } as const] : [];
    });
  const strong = found.filter((f) => f.strong);
  const best = strong.length ? Math.min(...strong.map((f) => rank[f.reason])) : -1;
  const top = strong.filter((f) => rank[f.reason] === best);
  return found
    .sort((a, b) => Number(b.exact) - Number(a.exact) || rank[a.reason] - rank[b.reason] || b.bill.receiptDate.localeCompare(a.bill.receiptDate))
    .map((f) => ({ bill: f.bill, reason: f.reason, sure: top.length === 1 && top[0] === f }));
}

/** Offene, bestätigte Lieferantenrechnungen für den Abgleich */
export const openBills = (receipts: Receipt[], supplierName: (contactId: string) => string = () => ''): OpenBill[] =>
  receipts
    .filter((r) => !r.deletedAt && r.area === 'purchase' && (r.type === 'invoice' || r.type === 'receipt') && r.status !== 'cancelled' && r.status !== 'draft' && r.paymentStatus !== 'paid')
    .map((r) => ({
      id: r.id,
      number: r.number,
      externalNumber: r.intake?.externalNumber ?? '',
      currency: r.currency,
      open: receiptTotals(r).open,
      receiptDate: r.receiptDate.slice(0, 10),
      iban: r.intake?.iban ?? '',
      reference: r.intake?.reference ?? '',
      supplier: [r.intake?.supplier, r.contactId ? supplierName(r.contactId) : ''].filter(Boolean).join(' '),
    }));
