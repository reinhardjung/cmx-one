import * as fx from '@cmx/fixtures';
import { hasPortalAccess, normalizePortal, portalOverviewHtml, portalReceipt, type CommunicationChannel, type Contact } from '@cmx/contracts';
import { describe, expect, it } from 'vitest';
import { buildReceiptPdf } from '../../apps/web/src/modules/receipts/receiptPdf';

/** Kundenportal (Regel 152) */
const inv = fx.receipts.find((r) => r.type === 'invoice' && r.area !== 'purchase' && r.number && r.contactId)!;
const ch = (o: Partial<CommunicationChannel> = {}): CommunicationChannel => ({ id: 'c1', type: 'email', value: 'kunde@example.ch', isDefault: false, portal: true, ...o });
const contacts = (channel: CommunicationChannel): Contact[] => fx.contacts.map((c) => (c.id === inv.contactId ? { ...c, channels: [channel] } : c));
const letterhead = (channel: CommunicationChannel, portalUrl: string | null = 'https://portal.example.ch', o: Partial<typeof inv> = {}) =>
  buildReceiptPdf({ ...inv, ...o }, { contacts: contacts(channel), banks: fx.bankAccounts, servers: fx.servers, instances: [], articles: fx.articles, lookupLabel: () => '', date: (v) => v ?? '', print: undefined, logo: null, portalUrl }).data.letterhead.contact;

describe('Portal-Adresse im Briefkopf', () => {
  it('steht als letzte Zeile unter Telefon und E-Mail und ist anklickbar', () => {
    const lines = letterhead(ch());
    expect(lines.at(-1)).toEqual({ text: 'portal.example.ch', uri: 'https://portal.example.ch' });
    expect(lines.slice(0, -1)).toEqual(letterhead(ch({ portal: false })));
  });
  it('nur bei freigeschalteten Kunden, mit eingerichtetem Portal und auf eigenen Belegen', () => {
    const has = (x: ReturnType<typeof letterhead>) => x.some((l) => l.text === 'portal.example.ch');
    expect(has(letterhead(ch({ portal: false })))).toBe(false);
    expect(has(letterhead(ch({ value: ' ' })))).toBe(false);
    expect(has(letterhead(ch(), null))).toBe(false);
    expect(has(letterhead(ch(), undefined, { area: 'purchase', origin: 'received' }))).toBe(false);
  });
});

describe('Freigabe und Übersicht', () => {
  it('Zugang gibt es nur an ausgefüllten E-Mail-Adressen', () => {
    expect(normalizePortal([ch(), ch({ type: 'phone' }), ch({ value: '' }), ch({ portal: undefined })]).map((x) => x.portal)).toEqual([true, false, false, false]);
    expect(hasPortalAccess({ channels: [], persons: [] })).toBe(false);
    expect(hasPortalAccess({ channels: [], persons: [{ ...fx.contacts.find((c) => c.persons.length)!.persons[0]!, channels: [ch()] }] })).toBe(true);
  });
  it('zeigt offen, teilweise bezahlt mit Restbetrag und bezahlt', () => {
    const pos = { ...inv.positions.find((p) => p.articleId)!, quantity: 1, unitPrice: 1000, discountPercent: 0, discountAmount: null, vatPercent: 0 };
    const r = { ...inv, currency: 'CHF', vatIncluded: false, manualAmount: null, positions: [pos], partialPayments: [], paymentStatus: 'open' as const };
    expect(portalReceipt(r)).toMatchObject({ amount: "CHF 1'000.00", status: 'open', rest: '' });
    expect(portalReceipt({ ...r, partialPayments: [{ id: 'p', date: '2026-12-01', amount: 400 }] as never })).toMatchObject({ status: 'partial', rest: 'CHF 600.00' });
    expect(portalReceipt({ ...r, paymentStatus: 'paid' })).toMatchObject({ status: 'paid', rest: '' });
    expect(portalOverviewHtml({ base: '', company: 'A & B', logo: false }, { firm: '<b>x', more: false, receipts: [portalReceipt(r)] })).toMatch(/A &amp; B[\s\S]*&lt;b&gt;x[\s\S]*Offen/);
  });
});
