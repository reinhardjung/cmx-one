/**
 * Fachregeln, die UI, Mock-Adapter und späteres Backend identisch anwenden.
 * Reine Funktionen ohne Seiteneffekte – mit Unit-Tests abgesichert.
 */
import type { Address, Contact, PositionKind, Receipt, ReceiptPosition } from './domain';

export const POSITION_KIND_LABEL: Record<PositionKind, string> = {
  section: 'Abschnitt',
  article: 'Artikel',
  server: 'Server',
  text: 'Text',
};

/** R06: Positionstitel beginnt mit der Positionsnummer, z. B. „2 Artikel“, „4 Server“. */
export const positionHeading = (index: number, kind: PositionKind): string =>
  `${index + 1} ${POSITION_KIND_LABEL[kind]}`;

/** R06: Serverpositionen haben kein redundantes Titelfeld. */
export const positionHasTitleField = (kind: PositionKind): boolean => kind !== 'server';

/** Anzeigename im Listen: Personen „Vorname Nachname“, Organisationen Firmenname (R04). */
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

/** R07: Rechnungsadresse wählen – explizit markierte Rechnungsadresse, sonst Standardadresse, sonst erste. */
export function pickBillingAddress(addresses: Address[]): Address | null {
  return addresses.find((a) => a.isBilling) ?? addresses.find((a) => a.isDefault) ?? addresses[0] ?? null;
}

/**
 * R07: Anschriftszeilen für das Beleg-PDF.
 * Ortszeile mit Ländercode („CH 8049 Zürich“), keine separate Länderzeile, keine doppelten Ortszeilen.
 */
export function formatPostalAddress(recipientLines: string[], a: Address | null): string[] {
  const lines = recipientLines.map((l) => l.trim()).filter(Boolean);
  if (!a) return lines;
  const street = [a.street, a.houseNumber].map((s) => s.trim()).filter(Boolean).join(' ');
  if (street) lines.push(street);
  if (a.addition.trim()) lines.push(a.addition.trim());
  if (a.poBox.trim()) lines.push(a.poBox.trim().toLowerCase().startsWith('postfach') ? a.poBox.trim() : `Postfach ${a.poBox.trim()}`);
  const cityLine = [a.countryCode.trim().toUpperCase(), a.postalCode.trim(), a.city.trim()].filter(Boolean).join(' ');
  if (cityLine) lines.push(cityLine);
  // Duplikate (z. B. doppelt erfasste Ortszeile) entfernen, Reihenfolge erhalten
  return lines.filter((l, i) => lines.indexOf(l) === i);
}

export function positionTotal(p: ReceiptPosition): number {
  if (p.kind === 'section' || p.kind === 'text') return 0;
  const q = p.quantity ?? 0;
  const price = p.unitPrice ?? 0;
  const disc = p.discountPercent ?? 0;
  return round2(q * price * (1 - disc / 100));
}

export const round2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;

/** Schweizer Normalsatz als Vorgabe für neue Positionen (änderbar je Position). */
export const DEFAULT_VAT_PERCENT = 8.1;

/** Positionen mit Betrag (Artikel, Server) tragen einen MWST-Satz; Abschnitte und Texte nicht. */
export const positionHasAmount = (kind: PositionKind): boolean => kind === 'article' || kind === 'server';

export interface VatLine {
  rate: number;
  base: number;
  vat: number;
}

/**
 * Summen mit MWST je Position (Entscheidung O7, 27.11.2026).
 * Steuer wird je Satz auf die Summe der Positionsbeträge gerechnet und gerundet (Ausweis je Satz auf dem PDF).
 */
export function receiptTotals(r: Pick<Receipt, 'positions' | 'partialPayments'>) {
  const byRate = new Map<number, number>();
  for (const p of r.positions) {
    if (!positionHasAmount(p.kind)) continue;
    const rate = p.vatPercent ?? 0;
    byRate.set(rate, (byRate.get(rate) ?? 0) + positionTotal(p));
  }
  const vatLines: VatLine[] = [...byRate.entries()]
    .sort((a, b) => b[0] - a[0])
    .map(([rate, base]) => ({ rate, base: round2(base), vat: round2((base * rate) / 100) }));
  const net = round2(vatLines.reduce((s, l) => s + l.base, 0));
  const vat = round2(vatLines.reduce((s, l) => s + l.vat, 0));
  const gross = round2(net + vat);
  const paid = round2(r.partialPayments.reduce((s, p) => s + p.amount, 0));
  return { net, vat, vatLines, gross, paid, open: round2(gross - paid) };
}

/** Inventarnummer automatisch: INV-00001 … */
export const formatInventoryNumber = (n: number): string => `INV-${String(n).padStart(5, '0')}`;

/** Belegnummer je Typ, z. B. RE-2026-0003. */
export const RECEIPT_PREFIX: Record<Receipt['type'], string> = {
  quote: 'OF',
  order_confirmation: 'AB',
  delivery_note: 'LS',
  invoice: 'RE',
  credit_note: 'GS',
  receipt: 'QU',
};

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
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  return Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
}

/** Einfache Validierung eines öffentlichen OpenSSH-Schlüssels; private Schlüssel werden abgewiesen. */
export function parsePublicSshKey(text: string): { keyType: string; body: string; comment: string } | { error: string } {
  const t = text.trim();
  if (/PRIVATE KEY/.test(t)) return { error: 'Private Schlüssel werden nicht angenommen. Bitte nur den öffentlichen Schlüssel (.pub) hochladen.' };
  const m = t.match(/^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp(?:256|384|521)|sk-ssh-ed25519@openssh\.com)\s+([A-Za-z0-9+/=]+)(?:\s+(.*))?$/);
  if (!m) return { error: 'Kein gültiger öffentlicher OpenSSH-Schlüssel.' };
  return { keyType: m[1]!, body: m[2]!, comment: m[3] ?? '' };
}
