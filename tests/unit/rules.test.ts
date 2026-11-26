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
  positionHasTitleField,
  positionHeading,
  quickDueDate,
  receiptTotals,
  type Address,
} from '@cmx/contracts';
import { formatBytes, formatDatePattern } from '@cmx/core';

const addr = (p: Partial<Address>): Address => ({ id: 'a', kind: 'business', isDefault: false, isBilling: false, street: '', houseNumber: '', addition: '', poBox: '', postalCode: '', city: '', countryCode: 'CH', region: '', label: '', ...p });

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
    expect(lines).toEqual(['Bergwerk Studio AG', 'Postgasse 7', 'CH 8049 Zürich']);
  });
  it('keine doppelten Zeilen', () => {
    const lines = formatPostalAddress(['Muster', 'Muster'], addr({ postalCode: '8000', city: 'Zürich' }));
    expect(lines).toEqual(['Muster', 'CH 8000 Zürich']);
  });
  it('Rechnungsadresse hat Vorrang vor Standard', () => {
    const a = pickBillingAddress([addr({ id: '1', isDefault: true }), addr({ id: '2', isBilling: true })]);
    expect(a?.id).toBe('2');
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
  it('Belegsummen', () => {
    const t = receiptTotals({ vatPercent: 8.1, partialPayments: [{ id: 'p', date: '2026-01-01', amount: 100, note: '' }], positions: [{ id: '1', kind: 'article', title: '', articleId: null, variantId: null, serverId: null, quantity: 12, unitPrice: 49, discountPercent: null, note: '' }, { id: '2', kind: 'section', title: 'X', articleId: null, variantId: null, serverId: null, quantity: null, unitPrice: null, discountPercent: null, note: '' }] });
    expect(t).toEqual({ net: 588, vat: 47.63, gross: 635.63, paid: 100, open: 535.63 });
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
  it('Rollen: Leser darf nicht schreiben, Mitarbeitende keine Zugangsdaten ändern', () => {
    expect(permissionsForRole('readonly')).not.toContain('contacts.write');
    expect(permissionsForRole('member')).toContain('contacts.write');
    expect(permissionsForRole('member')).not.toContain('credentials.write');
    expect(permissionsForRole('admin')).toContain('settings.manage');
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
