import { describe, expect, it } from 'vitest';
import {
  companyNameWithLegalForm,
  contactListName,
  formatPostalAddress,
  isoWeek,
  normalizeLookupLabel,
  parsePublicSshKey,
  permissionsForRole,
  pickBillingAddress,
  pickReceiptAddress,
  receiptRecipient,
  recipientForNewKind,
  emptyContactInput,
  type Contact,
  pickMainAddress,
  normalizeDeliveryFlag,
  positionHasTitleField,
  positionHeading,
  quickDueDate,
  receiptTotals,
  type Address,
} from '@cmx/contracts';
import { formatBytes, formatDatePattern } from '@cmx/core';

const addr = (p: Partial<Address>): Address => ({ id: 'a', kind: 'business', isDelivery: false, street: '', houseNumber: '', addition: '', poBox: '', postalCode: '', city: '', countryCode: 'CH', region: '', label: '', latitude: null, longitude: null, ...p });

describe('R06 Positionen', () => {
  it('Titel beginnt mit Nummer', () => {
    expect(positionHeading(1, 'article')).toBe('2 Artikel');
    expect(positionHeading(3, 'server')).toBe('4 Server');
  });
  it('Serverposition ohne Titelfeld', () => {
    expect(positionHasTitleField('server')).toBe(false);
    expect(positionHasTitleField('article')).toBe(true);
  });
});

describe('R07 Anschrift', () => {
  it('Ortszeile mit Ländercode, keine Länderzeile', () => {
    const lines = formatPostalAddress(['Bergwerk Studio AG'], addr({ street: 'Postgasse', houseNumber: '7', postalCode: '8049', city: 'Zürich' }));
    expect(lines).toEqual(['Bergwerk Studio AG', 'Postgasse 7', 'CH-8049 Zürich']);
  });
  it('keine doppelten Zeilen', () => {
    const lines = formatPostalAddress(['Muster', 'Muster'], addr({ postalCode: '8000', city: 'Zürich' }));
    expect(lines).toEqual(['Muster', 'CH-8000 Zürich']);
  });
  it('Regel 141: Die Art bestimmt die Rechnungs- und die Hauptadresse, bei gleicher Art die oberste', () => {
    const list = (...kinds: Address['kind'][]) => kinds.map((kind, i) => addr({ id: String(i + 1), kind }));
    const pick = (...kinds: Address['kind'][]) => [pickBillingAddress(list(...kinds))?.id, pickMainAddress(list(...kinds))?.id];
    expect(pick('private', 'business', 'billing', 'billing')).toEqual(['3', '2']);
    expect(pick('delivery', 'business', 'business')).toEqual(['2', '2']);
    expect(pick('private', 'delivery')).toEqual(['1', '1']);
    expect(pick('private', 'billing')).toEqual(['2', '1']);
    expect(pick()).toEqual([undefined, undefined]);
  });
  it('Regel 141: Der Lieferschein nimmt die Lieferadresse, alle anderen Belege die Rechnungsadresse', () => {
    const a = [addr({ id: 'g', kind: 'business', isDelivery: true }), addr({ id: 'r', kind: 'billing' })];
    const note = { area: 'sales', type: 'delivery_note' } as const;
    expect(pickReceiptAddress(note, a)?.id).toBe('g');
    expect(pickReceiptAddress(note, [...a, addr({ id: 'l', kind: 'delivery' })])?.id).toBe('l');
    expect(pickReceiptAddress(note, [addr({ id: 'g', kind: 'business' }), a[1]!])?.id).toBe('r');
    expect(pickReceiptAddress({ area: 'purchase', type: 'delivery_note' }, a)?.id).toBe('r');
    for (const type of ['quote', 'order_confirmation', 'invoice', 'credit_note', 'receipt'] as const) expect(pickReceiptAddress({ area: 'sales', type }, a)?.id, type).toBe('r');
  });
  it('Regel 141: Beim Wechsel des Belegtyps wird die passende Anschrift eingesetzt, eine selbst gewählte Adresse bleibt', () => {
    const label = () => '';
    const org = { ...emptyContactInput(null, 'organization'), id: 'o', companyName: 'Muster AG', addresses: [addr({ id: 'r', kind: 'billing', street: 'Postgasse' }), addr({ id: 'l', kind: 'delivery', street: 'Rampe' }), addr({ id: 'x', kind: 'other', street: 'Lager' })] } as unknown as Contact;
    const invoice = { area: 'sales', type: 'invoice' } as const;
    const note = { area: 'sales', type: 'delivery_note' } as const;
    const inv = { ...invoice, ...receiptRecipient(invoice, org, [org], label) };
    const ls = { ...note, ...receiptRecipient(note, org, [org], label) };
    expect([inv.billingAddressId, ls.billingAddressId]).toEqual(['r', 'l']);
    expect(ls.postalAddress).toContain('Rampe');
    expect(recipientForNewKind(inv, note, org, [org], label)).toEqual({ recipient: { billingAddressId: 'l', postalAddress: ls.postalAddress }, edited: false });
    expect(recipientForNewKind(ls, invoice, org, [org], label)).toEqual({ recipient: { billingAddressId: 'r', postalAddress: inv.postalAddress }, edited: false });
    expect(recipientForNewKind({ ...ls, postalAddress: 'z. H. Lager' }, invoice, org, [org], label)).toMatchObject({ recipient: { billingAddressId: 'r' }, edited: true });
    // selbst gewählt, früherer Lieferschein mit Rechnungsadresse, Wechsel ohne Folgen: nichts ändern
    expect(recipientForNewKind({ ...inv, billingAddressId: 'x' }, note, org, [org], label)).toBeNull();
    expect(recipientForNewKind({ ...inv, ...note }, invoice, org, [org], label)).toBeNull();
    expect(recipientForNewKind(inv, { area: 'sales', type: 'quote' }, org, [org], label)).toBeNull();
    // Person ohne eigene Adresse: gleiche Regel mit den Adressen ihrer Organisation, von Hand Geschriebenes bleibt
    const p = { ...emptyContactInput(null, 'person'), id: 'p', firstName: 'Lina', lastName: 'Muster', organizationId: 'o' } as unknown as Contact;
    const pInv = { ...invoice, ...receiptRecipient(invoice, p, [p, org], label) };
    expect(recipientForNewKind(pInv, note, p, [p, org], label)!.recipient).toMatchObject({ billingAddressId: null, postalAddress: expect.stringContaining('Rampe') });
    expect(recipientForNewKind({ ...pInv, postalAddress: 'Handschrift' }, note, p, [p, org], label)).toBeNull();
  });
  it('Regel 141: „Auch Lieferadresse“ gilt höchstens einmal und nur ohne Adresse der Art „Lieferung“', () => {
    const flags = (...xs: [Address['kind'], boolean][]) => normalizeDeliveryFlag(xs.map(([kind, isDelivery], i) => addr({ id: String(i), kind, isDelivery }))).map((a) => a.isDelivery);
    expect(flags(['business', false], ['billing', true])).toEqual([false, true]);
    expect(flags(['business', true], ['billing', true])).toEqual([true, false]);
    expect(flags(['business', true], ['delivery', true])).toEqual([false, false]);
  });
});

describe('R05 Firmenname', () => {
  it('Gesellschaftsform ergänzt, nicht verdoppelt', () => {
    expect(companyNameWithLegalForm('Muster', 'AG')).toBe('Muster AG');
    expect(companyNameWithLegalForm('Muster AG', 'AG')).toBe('Muster AG');
    expect(companyNameWithLegalForm('Muster', null)).toBe('Muster');
  });
  it('R04 Listenname', () => {
    expect(contactListName({ kind: 'person', firstName: 'Ada', lastName: 'Muster', companyName: '', displayName: 'x' })).toBe('Ada Muster');
    expect(contactListName({ kind: 'organization', firstName: '', lastName: '', companyName: 'Firma', displayName: 'x' })).toBe('Firma');
  });
});

describe('Summen, Termine, Kalender', () => {
  it('Belegsummen mit MWST je Position (O7)', () => {
    const pos = (id: string, kind: 'article' | 'section' | 'server', quantity: number | null, unitPrice: number | null, vatPercent: number | null) => ({ id, kind, title: '', articleId: null, variantId: null, serverId: null, quantity, unitPrice, discountPercent: null, vatPercent, note: '' });
    const t = receiptTotals({
      partialPayments: [{ id: 'p', date: '2026-01-01', amount: 100, note: '' }],
      positions: [pos('1', 'article', 12, 49, 8.1), pos('2', 'section', null, null, null), pos('3', 'server', 1, 120, 8.1), pos('4', 'article', 2, 25, 2.6)],
    });
    expect(t.vatLines).toEqual([
      { rate: 8.1, base: 708, vat: 57.35 },
      { rate: 2.6, base: 50, vat: 1.3 },
    ]);
    expect(t).toMatchObject({ net: 758, vat: 58.65, gross: 816.65, paid: 100, open: 716.65 });
  });
  it('Fälligkeit Schnellwahl', () => {
    expect(quickDueDate('2026-11-26', 30)).toBe('2026-12-26');
    expect(quickDueDate('2026-02-10', 'month_end')).toBe('2026-02-28');
  });
  it('Kalenderwoche', () => {
    expect(isoWeek(new Date(2026, 10, 26))).toBe(48);
    expect(isoWeek(new Date(2027, 0, 1))).toBe(53);
  });
});

describe('Sicherheit & Nachschlagewerte', () => {
  it('private SSH-Schlüssel werden abgewiesen', () => {
    expect(parsePublicSshKey('-----BEGIN OPENSSH PRIVATE KEY-----\nabc')).toHaveProperty('error');
    expect(parsePublicSshKey('ssh-ed25519 AAAAC3Nz test@x')).toMatchObject({ keyType: 'ssh-ed25519', comment: 'test@x' });
  });
  it('Normalisierung für Duplikatprüfung', () => {
    expect(normalizeLookupLabel('  Neu   Kunde ')).toBe(normalizeLookupLabel('neu kunde'));
  });
  it('Rollen: Leser darf nicht schreiben; Zugangsdaten: Mitglieder eigene (O14), Leser keine', () => {
    expect(permissionsForRole('readonly')).not.toContain('contacts.write');
    expect(permissionsForRole('member')).toContain('contacts.write');
    // Mitglieder verwalten eigene Zugangsdaten; Besitz/Freigabe prüft der Server je Datensatz (tests/server/vault.test.ts)
    expect(permissionsForRole('member')).toContain('credentials.write');
    expect(permissionsForRole('member')).not.toContain('credentials.manage');
    expect(permissionsForRole('readonly').some((p) => p.startsWith('credentials.'))).toBe(false);
    expect(permissionsForRole('admin')).toContain('settings.manage');
    for (const r of ['member', 'readonly'] as const) expect(permissionsForRole(r).some((p) => p.startsWith('budget.'))).toBe(false);
  });
});

describe('Formatierung (R15)', () => {
  it('Datumsformat', () => {
    expect(formatDatePattern('2026-11-26', 'dd.MM.yyyy')).toBe('26.11.2026');
    expect(formatDatePattern('2026-11-26', 'dd.MM.yy')).toBe('26.11.26');
    expect(formatDatePattern('2026-11-26', 'yyyy-MM-dd')).toBe('2026-11-26');
    expect(formatDatePattern(null, 'dd.MM.yyyy')).toBe('–');
  });
  it('Grössen', () => {
    expect(formatBytes(5837)).toBe('5.7 KB');
  });
});
