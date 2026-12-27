import { ApiError, companyNameWithLegalForm, formatRate, pickBillingAddress, round2, type AccountingItem, type AccountingNote, type AccountingSettings, type AccountingTransferResult, type Address, type Contact } from '@cmx/contracts';
import type { Db } from '../db/pool';
import { loadRecords } from '../engine/repo';
import type { Actor } from '../engine/types';
import { contacts } from '../entities';
import { receiptFileSource } from '../routes/bookkeeping';
import { BexioRejected, type Bexio } from './bexio-client';
import { markTransferred } from './store';

/** Danach meldet der Aufruf den Zwischenstand, die Oberfläche ruft erneut auf */
const BUDGET_MS = 40_000;

interface Master {
  user: number;
  currency: number;
  countries: Map<string, number>;
  account: (no: string) => number;
  /** null = ohne MWST-Code */
  tax: (code: string, rate: number | null) => number | null;
}
/** Konten, MWST-Codes und Länder aus bexio; fehlt etwas aus den Einstellungen, beginnt die Übergabe gar nicht */
async function loadMaster(b: Bexio, s: AccountingSettings, currency: string): Promise<Master> {
  const [me, accounts, taxes, currencies, countries] = [
    await b.get<{ id: number }>('/3.0/users/me'),
    await b.all<{ id: number; account_no: string | number; is_active: boolean }>('/2.0/accounts'),
    await b.all<{ id: number; code: string; value: number }>('/3.0/taxes', { scope: 'active' }),
    await b.all<{ id: number; name: string }>('/3.0/currencies'),
    await b.all<{ id: number; iso_3166_alpha2?: string; iso3166_alpha2?: string }>('/2.0/country'),
  ];
  const problems: string[] = [];
  const byNo = new Map(accounts.filter((a) => a.is_active !== false).map((a) => [String(a.account_no), a.id]));
  for (const no of new Set([s.revenue, s.expense])) if (!byNo.has(no)) problems.push(`Das Konto ${no} gibt es in bexio nicht.`);
  const byCode = new Map(taxes.map((t) => [String(t.code).toUpperCase(), t]));
  for (const v of s.vatCodes)
    for (const code of new Set([v.sales, v.purchase].filter(Boolean))) {
      const t = byCode.get(code.toUpperCase());
      if (!t) problems.push(`Den MWST-Code ${code} gibt es in bexio nicht.`);
      else if (Number(t.value) !== v.rate) problems.push(`Der MWST-Code ${code} steht in bexio für ${formatRate(Number(t.value))}, nicht für ${formatRate(v.rate)}.`);
    }
  const cur = currencies.find((c) => c.name?.toUpperCase() === currency.toUpperCase());
  if (!cur) problems.push(`Die Währung ${currency} gibt es in bexio nicht.`);
  if (problems.length) throw new ApiError('validation', `${problems.join(' ')} Bitte unter Einstellungen → Buchhaltung anpassen.`);
  return {
    user: me.id, currency: cur!.id, countries: new Map(countries.map((c) => [String(c.iso_3166_alpha2 ?? c.iso3166_alpha2).toUpperCase(), c.id])),
    account: (no) => byNo.get(no)!,
    tax: (code) => (code ? byCode.get(code.toUpperCase())!.id : null),
  };
}

const clip = (s: string, n: number) => s.replace(/\s+/g, ' ').trim().slice(0, n);
/** Positionstexte nimmt bexio als HTML */
const html = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/** «nicht gefunden» ist eine Antwort, kein Fehler */
const orNull = async <T>(p: Promise<T>): Promise<T | null> =>
  p.catch((e) => {
    if (e instanceof BexioRejected && e.status === 404) return null;
    throw e;
  });

interface Party {
  company: boolean;
  /** Firma oder Nachname */
  name: string;
  firstName: string;
  mail: string;
  address: Address | null;
}
interface Deps {
  db: Db;
  bexio: Bexio;
  actor: Actor;
  storageDir: string;
}

class Run {
  /** Rechnungsnummer von CMX One übernehmen; geht nur, wenn bexio nicht selbst nummeriert */
  private ownNumbers = true;
  private readonly partners = new Map<string, number>();
  constructor(
    private readonly d: Deps,
    private readonly m: Master,
    private readonly s: AccountingSettings,
    private readonly currency: string,
  ) {}

  private async party(i: AccountingItem): Promise<Party> {
    const c = (await loadRecords<Contact>(this.d.db, contacts as never, [i.receipt.contactId!], this.d.actor))[0];
    if (!c) throw new BexioRejected(0, 'Kontakt nicht lesbar');
    const legal = c.legalFormId ? String((await this.d.db.query('SELECT label FROM lookup_value WHERE id = $1', [c.legalFormId])).rows[0]?.label ?? '') : '';
    const company = c.kind === 'organization';
    return {
      company,
      name: clip(company ? companyNameWithLegalForm(c.companyName || c.displayName, legal) : c.lastName || c.displayName || c.firstName, 80),
      firstName: company ? '' : clip(c.lastName ? c.firstName : '', 80),
      mail: (c.channels ?? []).find((x) => x.type === 'email')?.value ?? '',
      address: c.addresses.find((a) => a.id === i.receipt.billingAddressId) ?? pickBillingAddress(c.addresses),
    };
  }

  /** Kontakt in bexio: gemerkt, sonst gleicher Name (und Ort), sonst neu angelegt */
  private async partner(contactId: string, p: Party): Promise<number> {
    const { bexio, db } = this.d;
    const known = this.partners.get(contactId);
    if (known) return known;
    const saved = Number((await db.query("SELECT external_id FROM accounting_partner WHERE program = 'bexio' AND contact_id = $1", [contactId])).rows[0]?.external_id ?? 0);
    let id = saved && (await orNull(bexio.get<{ id: number }>(`/2.0/contact/${saved}`))) ? saved : 0;
    if (!id) {
      const same = (await bexio.post<{ id: number; name_2: string | null; postcode: string | number | null; contact_type_id: number }[]>('/2.0/contact/search', [{ field: 'name_1', value: p.name, criteria: '=' }])).filter(
        (x) => x.contact_type_id === (p.company ? 1 : 2) && (p.company || (x.name_2 ?? '').trim().toLowerCase() === p.firstName.toLowerCase()),
      );
      const near = same.filter((x) => String(x.postcode ?? '') === (p.address?.postalCode ?? ''));
      id = (near[0] ?? (same.length === 1 ? same[0] : undefined))?.id ?? 0;
    }
    if (!id) {
      const a = p.address;
      const street = clip(a?.street || a?.poBox || '', 80);
      id = (
        await bexio.post<{ id: number }>('/2.0/contact', {
          contact_type_id: p.company ? 1 : 2, name_1: p.name, name_2: p.firstName || null,
          ...(street ? { street_name: street, house_number: a?.houseNumber || null, address_addition: a?.addition || null } : {}),
          postcode: a?.postalCode || null, city: a?.city || null, country_id: this.m.countries.get((a?.countryCode || 'CH').toUpperCase()) ?? null,
          mail: p.mail || null, user_id: this.m.user, owner_id: this.m.user,
        })
      ).id;
    }
    await db.query("INSERT INTO accounting_partner (program, contact_id, external_id) VALUES ('bexio', $1, $2) ON CONFLICT (program, contact_id) DO UPDATE SET external_id = EXCLUDED.external_id", [contactId, String(id)]);
    this.partners.set(contactId, id);
    return id;
  }

  /** Rechnung anlegen und ausstellen; liefert den Schlüssel und einen Hinweis, wenn sie Entwurf bleibt */
  private async invoice(i: AccountingItem, contact: number): Promise<{ id: string; hint: string | null }> {
    const { bexio } = this.d;
    type Invoice = { id: number; api_reference: string | null; kb_item_status_id: number; total: string };
    const r = i.receipt;
    const untaxed = i.lines.every((l) => !l.code);
    if (!untaxed && i.lines.some((l) => !l.code)) throw new BexioRejected(0, 'für 0 % MWST ist kein Code hinterlegt');
    // nach einem Abbruch nicht doppelt anlegen
    let doc: Invoice | undefined = (await bexio.post<Invoice[]>('/2.0/kb_invoice/search', [{ field: 'api_reference', value: r.id, criteria: '=' }]))[0];
    if (!doc) {
      const text = clip(`${r.number} ${r.subject}`, 200);
      const body = {
        title: text, contact_id: contact, user_id: this.m.user, currency_id: this.m.currency, mwst_type: untaxed ? 2 : 0, mwst_is_net: false,
        is_valid_from: i.bookedOn, is_valid_to: r.dueDate && r.dueDate > i.bookedOn ? r.dueDate.slice(0, 10) : i.bookedOn, api_reference: r.id,
        positions: i.lines.map((l) => ({ type: 'KbPositionCustom', amount: '1', unit_price: l.gross.toFixed(2), account_id: this.m.account(this.s.revenue), ...(untaxed ? {} : { tax_id: this.m.tax(l.code, l.rate) }), text: html(text) })),
      };
      const create = (own: boolean) => bexio.post<Invoice>('/2.0/kb_invoice', own ? { ...body, document_nr: r.number } : body);
      doc = await create(this.ownNumbers).catch((e) => {
        if (!this.ownNumbers || !(e instanceof BexioRejected)) throw e;
        this.ownNumbers = false;
        return create(false);
      });
    }
    if (Math.abs(Number(doc.total) - i.gross) > 0.004) return { id: String(doc.id), hint: `ist in bexio noch Entwurf, weil bexio ${Number(doc.total).toFixed(2)} statt ${i.gross.toFixed(2)} rechnet` };
    if (doc.kb_item_status_id === 7) await bexio.post(`/2.0/kb_invoice/${doc.id}/issue`);
    return { id: String(doc.id), hint: null };
  }

  /** Lieferantenrechnung mit PDF anlegen und verbuchen */
  private async bill(i: AccountingItem, contact: number, p: Party): Promise<{ id: string; hint: string | null }> {
    const { bexio, db, actor, storageDir } = this.d;
    type Bill = { id: string; status: string; title?: string };
    const r = i.receipt;
    const title = clip(`${r.number} ${r.subject}`, 80);
    const list = await bexio.get<{ data: Bill[] }>('/4.0/purchase/bills', { supplier_id: contact, bill_date_start: i.bookedOn, bill_date_end: i.bookedOn, limit: 500 });
    let doc: Bill | undefined = list.data.find((x) => x.title === title);
    if (!doc) {
      const files = receiptFileSource(db, actor, storageDir);
      const attachments: string[] = [];
      for (const id of new Set([...(r.originalFileId ? [r.originalFileId] : []), ...r.fileIds])) {
        const f = await files.readFile(id);
        if (!f) continue;
        const form = new FormData();
        form.append('file', new Blob([f.data as Uint8Array<ArrayBuffer>]), f.name);
        attachments.push(...(await bexio.call<{ uuid: string }[]>('POST', '/3.0/files', form)).map((x) => x.uuid));
      }
      const a = p.address;
      doc = await bexio.post<Bill>('/4.0/purchase/bills', {
        supplier_id: contact, contact_partner_id: this.m.user, vendor_ref: clip(i.reference, 80), title, bill_date: i.bookedOn, due_date: r.dueDate && r.dueDate > i.bookedOn ? r.dueDate.slice(0, 10) : i.bookedOn,
        manual_amount: false, amount_calc: i.gross, currency_code: this.currency, item_net: false, attachment_ids: attachments,
        address: { type: p.company ? 'COMPANY' : 'PRIVATE', lastname_company: p.name, ...(p.firstName ? { firstname_suffix: p.firstName } : {}), ...(a ? { address_line: clip(`${a.street || a.poBox} ${a.houseNumber}`, 80), postcode: a.postalCode, city: a.city, country_code: a.countryCode || 'CH' } : {}) },
        line_items: i.lines.map((l, n) => ({ position: n, title, amount: round2(l.gross), booking_account_id: this.m.account(this.s.expense), ...(l.code ? { tax_id: this.m.tax(l.code, l.rate) } : {}) })),
        discounts: [],
      });
    }
    if (doc.status === 'DRAFT') await bexio.call('PUT', `/4.0/purchase/bills/${doc.id}/bookings/BOOKED`);
    return { id: doc.id, hint: null };
  }

  /** Ein Beleg; null = übergeben, sonst der Hinweis dazu */
  async transfer(i: AccountingItem): Promise<{ done: boolean; text: string | null }> {
    const { db, actor } = this.d;
    const r = i.receipt;
    const base = { receiptId: r.id, gross: i.gross, bookedOn: i.bookedOn };
    await markTransferred(db, 'bexio', actor.user.id, { ...base, pending: true });
    try {
      const p = await this.party(i);
      const contact = await this.partner(r.contactId!, p);
      const { id, hint } = i.side === 'sales' ? await this.invoice(i, contact) : await this.bill(i, contact, p);
      await markTransferred(db, 'bexio', actor.user.id, { ...base, externalId: id });
      return { done: true, text: hint };
    } catch (e) {
      if (!(e instanceof BexioRejected)) throw e;
      return { done: false, text: `von bexio nicht angenommen${e.detail ? `: ${e.detail}` : ''}` };
    }
  }
}

export async function transferToBexio(d: Deps, s: AccountingSettings, currency: string, items: AccountingItem[]): Promise<AccountingTransferResult> {
  if (!items.length) return { transferred: 0, remaining: 0, notes: [] };
  const run = new Run(d, await loadMaster(d.bexio, s, currency), s, currency);
  const until = Date.now() + BUDGET_MS;
  const notes: AccountingNote[] = [];
  let transferred = 0;
  let n = 0;
  for (; n < items.length && (n === 0 || Date.now() < until); n++) {
    const i = items[n]!;
    const { done, text } = await run.transfer(i);
    if (done) transferred++;
    if (text) notes.push({ receiptId: i.receipt.id, label: i.receipt.number, text });
  }
  return { transferred, remaining: items.length - n, notes };
}
