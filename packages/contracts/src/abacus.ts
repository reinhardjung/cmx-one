/**
 * Regel 135: Datei für Abacus nach den AbaConnect-Beschreibungen (downloads.abacus.ch, Mapping «AbaDefault»). Eine ZIP-Datei
 * mit einzeln einlesbaren Teilen (Programm 625): neue Kunden, Kundenrechnungen, deren PDFs und Lieferantenrechnungen mit PDFs.
 */
import { accountingItems, accountingNotesText, plainNumber, type AccountingArchiveSource, type AccountingItem, type AccountingNote } from './accounting';
import { csvText, receiptFiles } from './bookkeeping';
import type { Id } from './common';
import type { Contact } from './domain';
import { writeZip, type ZipEntry } from './portability/zip';
import { toCsv } from './portability/tables';
import { contactListName, pickBillingAddress } from './rules';

export interface AbacusSource extends AccountingArchiveSource {
  contacts: Map<Id, Contact>;
  /** schon vergebene Nummern: Kunden und Lieferanten je Kontakt, Rechnungen je Beleg */
  knownPartners: Map<Id, number>;
  knownNumbers: Map<Id, number>;
}

type Node = [tag: string, value: string | number | boolean | Node[] | null | undefined, attributes?: string];
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/** Leere Felder fehlen in der Datei; Steuerzeichen sind in XML nicht erlaubt */
function xml(nodes: Node[], depth: number): string {
  const pad = '  '.repeat(depth);
  return nodes
    .map(([tag, v, attributes]) => {
      if (v === null || v === undefined || v === '') return '';
      const open = `${pad}<${tag}${attributes ? ` ${attributes}` : ''}>`;
      return Array.isArray(v) ? `${open}\n${xml(v, depth + 1)}${pad}</${tag}>\n` : `${open}${esc(String(v).replace(/[\u0000-\u001f\u007f\ufffe\uffff]+/g, ' ').trim())}</${tag}>\n`;
    })
    .join('');
}
const container = (application: string, id: string, version: string, tag: string, records: Node[][]) =>
  `<?xml version='1.0' encoding='UTF-8'?>\n${xml(
    [['AbaConnectContainer', [['TaskCount', 1], ['Task', [['Parameter', [['Application', application], ['Id', id], ['MapId', 'AbaDefault'], ['Version', version]]], ...records.map((r): Node => ['Transaction', [[tag, r, "mode='SAVE'"]]])]]]]],
    0,
  )}`;

const day = (d: string | null | undefined) => d?.slice(0, 10) ?? null;
const clip = (s: string, n: number) => Array.from(s.replace(/\s+/g, ' ').trim()).slice(0, n).join('');
const nameOf = (c: Contact) => (c.kind === 'organization' ? c.companyName || c.displayName : c.lastName || contactListName(c));
const mailOf = (c: Contact) => c.channels.find((x) => x.type === 'email')?.value ?? '';

function customer(c: Contact, n: number, currency: string): Node[] {
  const a = pickBillingAddress(c.addresses);
  return [
    ['CustomerNumber', n], ['CustomerID', clip(c.customerNumber, 16)], ['DefaultCurrency', currency],
    ['AddressData', [
      ['AddressNumber', n], ['Name', clip(nameOf(c), 100)], ['FirstName', c.kind === 'person' && c.lastName ? clip(c.firstName, 50) : ''], ['Country', a?.countryCode || 'CH'], ['ZIP', clip(a?.postalCode ?? '', 15)], ['City', clip(a?.city ?? '', 50)],
      ['Email', clip(mailOf(c), 65)], ['SubjectType', c.kind === 'person' ? 1 : 2], ['HouseNumber', clip(a?.houseNumber ?? '', 9)], ['Street', clip(a?.street ?? '', 50)], ['PostOfficeBoxText', clip(a?.poBox ?? '', 20)], ['AddressAddition', clip(a?.addition ?? '', 60)],
    ]],
  ];
}

/** Kundenrechnung oder Gutschrift; Gutschriften haben laut Beschreibung negative Beträge */
function receivable(i: AccountingItem, n: number, partner: number, account: string): Node[] {
  const sign = i.credit ? -1 : 1;
  const r = i.receipt;
  const due = day(r.dueDate);
  return [
    ['DocumentCode', i.credit ? 'G' : 'F'], ['CustomerNumber', partner], ['Number', n], ['Reference', clip(i.reference, 60)], ['Text', clip(r.subject, 254)],
    ['AccountReceivableDate', day(r.receiptDate)], ['GeneralLedgerDate', i.bookedOn], ['Currency', r.currency], ['Amount', (sign * i.gross).toFixed(2)], ['NoTax', i.lines.every((l) => !l.code) ? true : null],
    ...i.lines.map((l, k): Node => ['LineItem', [['Number', k + 1], ['Amount', (sign * l.gross).toFixed(2)], ['CreditAccount', account], ['TaxCode', l.code], ['TaxIncluded', l.code ? 2 : null], ['Text', clip(r.subject, 80)]]]),
    // eigene Frist statt einer Zahlungskondition aus Abacus
    ...(due && due >= r.receiptDate.slice(0, 10) ? [['PaymentTerm', [['Number', 0], ['CopyFromTable', false], ['Type', 0], ['DeadlineAsDate', due]]] as Node] : []),
  ];
}

function payable(i: AccountingItem, n: number, partner: number, account: string, files: string[]): Node[] {
  const r = i.receipt;
  const due = day(r.dueDate);
  const days = due ? Math.round((Date.parse(due) - Date.parse(r.receiptDate.slice(0, 10))) / 86_400_000) : -1;
  return [
    ['AccountPayableDispositionDate', day(r.receiptDate)], ['AccountPayableDocumentDate', day(r.receiptDate)], ['Amount', i.gross.toFixed(2)],
    ...files.map((f): Node => ['Archive', [['FileName', f], ['DocumentName', clip(i.reference, 255)]]]),
    ['Currency', r.currency], ['CustomDocumentDeadLine', days >= 0 && days < 1000 ? days : null], ['DocumentCode', 'F'], ['GeneralLedgerDate', i.bookedOn],
    ...i.lines.map((l, k): Node => ['LineItem', [['Account', account], ['Amount', l.gross.toFixed(2)], ['Number', k + 1], ['TaxCategory', l.code ? 2 : null], ['TaxCode', l.code], ['TaxType', l.code ? 2 : null], ['Text', clip(r.subject, 80)]]]),
    ['Number', n], ['ReferenceNumber', clip(i.reference, 140)], ['SupplierNumber', partner], ['Text', clip(r.subject, 80)],
  ];
}

const GUIDE = `Übergabe von CMX One an Abacus

In Abacus mit Programm 625 (AbaConnect) in dieser Reihenfolge einlesen, was in dieser Datei vorhanden ist:

1. «1 Kunden.xml»: neue Kunden
2. «2 Kundenrechnungen.xml»: Rechnungen und Gutschriften an Kunden
3. «3 PDF zu Kundenrechnungen.zip»: legt die PDFs zu den Rechnungen aus Schritt 2 ab (braucht die Archivierung in Abacus)
4. «Neue Lieferanten.csv»: diese Lieferanten mit der angegebenen Nummer in Abacus eröffnen
5. «4 Lieferantenrechnungen.zip»: Rechnungen von Lieferanten mit PDF

Die Belegarten F (Faktura) und G (Gutschrift) sowie die Währung der Kunden müssen im Mandanten eröffnet sein.
Die Nummer aus CMX One steht in Abacus als Belegreferenz.
`.replace(/\n/g, '\r\n');

/** Inhalt der Datei für Abacus; `items` gelten danach als übergeben, die vergebenen Nummern bleiben */
export async function abacusArchive(x: AbacusSource): Promise<{ entries: ZipEntry[]; items: AccountingItem[]; notes: AccountingNote[]; partners: Map<Id, number>; numbers: Map<Id, number> }> {
  const { items, notes } = accountingItems(x);
  const partners = new Map<Id, number>();
  const numbers = new Map<Id, number>();
  if (!items.length) return { entries: [], items, notes, partners, numbers };
  const takenPartners = new Set(x.knownPartners.values());
  const takenNumbers = new Set(x.knownNumbers.values());
  const fresh = { sales: new Map<Id, number>(), purchase: new Map<Id, number>() };
  for (const i of items) {
    const r = i.receipt;
    numbers.set(r.id, x.knownNumbers.get(r.id) ?? plainNumber(r.number, r.createdAt, takenNumbers));
    const c = x.contacts.get(r.contactId!)!;
    const known = x.knownPartners.get(c.id);
    if (!partners.has(c.id)) partners.set(c.id, known ?? plainNumber(c.customerNumber, c.createdAt, takenPartners));
    // schon eröffnete Kunden nicht überschreiben, ausser die ganze Datei wird nochmals verlangt
    if (known === undefined || x.scope === 'all') fresh[i.side].set(c.id, partners.get(c.id)!);
  }
  const { entries: pdfs, files, notes: missing } = await receiptFiles(items.map((i) => i.receipt), x);
  const content = new Map(pdfs.map((e) => [e.name, e.data]));
  const enc = new TextEncoder();
  /** kurze Dateinamen ohne Umlaute, wie sie die XML-Datei nennt */
  const bindata: Record<AccountingItem['side'], ZipEntry[]> = { sales: [], purchase: [] };
  const short = new Map<Id, string[]>();
  for (const i of items) {
    const id = i.receipt.id;
    const text = missing.get(id);
    if (text && !files.get(id)?.length) notes.push({ receiptId: id, label: i.receipt.number, text });
    short.set(id, (files.get(id) ?? []).map((path, k) => {
      const name = `${numbers.get(id)}-${k + 1}${/\.[A-Za-z0-9]{1,5}$/.exec(path)?.[0].toLowerCase() ?? ''}`;
      bindata[i.side].push({ name: `bindata/${name}`, data: content.get(path)! });
      return name;
    }));
  }
  const sales = items.filter((i) => i.side === 'sales');
  const purchase = items.filter((i) => i.side === 'purchase');
  const no = (i: AccountingItem) => numbers.get(i.receipt.id)!;
  const who = (i: AccountingItem) => partners.get(i.receipt.contactId!)!;
  const entries: ZipEntry[] = [{ name: 'Anleitung.txt', data: enc.encode(`\ufeff${GUIDE}`) }];
  const add = (name: string, text: string) => entries.push({ name, data: enc.encode(text) });
  const packed = async (name: string, inner: string, text: string, side: AccountingItem['side']) => entries.push({ name, data: await writeZip([{ name: inner, data: enc.encode(text) }, ...bindata[side]]) });
  if (fresh.sales.size) add('1 Kunden.xml', container('DEBI', 'Kunden', '2021.00', 'Customer', [...fresh.sales].map(([id, n]) => customer(x.contacts.get(id)!, n, x.currency))));
  if (sales.length) add('2 Kundenrechnungen.xml', container('DEBI', 'Belege', '2024.00', 'Document', sales.map((i) => receivable(i, no(i), who(i), x.settings.revenue))));
  if (bindata.sales.length)
    await packed('3 PDF zu Kundenrechnungen.zip', 'PDF zu Kundenrechnungen.xml', container('DEBI', 'BelegDossier', '2009.00', 'DocumentDossier', sales.filter((i) => short.get(i.receipt.id)!.length).map((i) => [
      ['Number', no(i)], ...short.get(i.receipt.id)!.map((f): Node => ['Dossier', [['DossierName', 'CMX One'], ['DocumentName', clip(i.reference, 200)], ['Filename', f], ['OriginalFilename', f]]]),
    ])), 'sales');
  if (fresh.purchase.size)
    add('Neue Lieferanten.csv', toCsv(['Nummer', 'Name', 'Vorname', 'Strasse', 'Hausnummer', 'PLZ', 'Ort', 'Land', 'E-Mail'], [...fresh.purchase].map(([id, n]) => {
      const c = x.contacts.get(id)!;
      const a = pickBillingAddress(c.addresses);
      return [String(n), nameOf(c), c.kind === 'person' && c.lastName ? c.firstName : '', a?.street || a?.poBox || '', a?.houseNumber ?? '', a?.postalCode ?? '', a?.city ?? '', a?.countryCode ?? '', mailOf(c)].map(csvText);
    })));
  if (purchase.length) await packed('4 Lieferantenrechnungen.zip', 'Lieferantenrechnungen.xml', container('KRED', 'Document', '2024.00', 'Document', purchase.map((i) => payable(i, no(i), who(i), x.settings.expense, short.get(i.receipt.id)!))), 'purchase');
  const hints = accountingNotesText(notes);
  if (hints) add('Bitte prüfen.txt', `\ufeff${hints}`);
  return { entries, items, notes, partners, numbers };
}
