import { describe, expect, it } from 'vitest';
import { businessCardIssues, cardDefaults, cardLinkUrl, cardPageHtml, CARD_SLUG_RE, cardUrl, cardVCard, cardView, inkOn, newBusinessCard, qrMatrix, randomCardSlug, storedCardValue, telNumber, type BusinessCardInput, type CardCompanySource, type CardSource } from '../../packages/contracts/src';

/** Digitale Visitenkarte (Regel 116) */
const self: CardSource = {
  firstName: 'Lina',
  lastName: 'Muster',
  channels: [],
  persons: [{ isDefault: true, firstName: 'Lina', lastName: 'Muster', jobTitle: 'Beratung', channels: [
    { type: 'mobile', value: '+41 79 555 01 99', isDefault: true, label: 'Privat' },
    { type: 'phone', value: '+41 44 555 01 02', isDefault: false, label: 'Geschäftlich' },
    { type: 'email', value: 'lina@muster.example', isDefault: true, label: 'Geschäftlich' },
  ] }],
};
const own: CardCompanySource = {
  companyName: 'Muster & Söhne AG', displayName: 'Muster', website: 'muster.example', channels: [],
  addresses: [
    { kind: 'private', isDefault: true, street: 'Privatweg', houseNumber: '1', poBox: '', postalCode: '8000', city: 'Zürich', countryCode: 'CH' },
    { kind: 'business', isDefault: false, street: 'Bahnhofstrasse', houseNumber: '7', poBox: '', postalCode: '8001', city: 'Zürich', countryCode: 'CH' },
  ],
};
const defaults = cardDefaults({ displayName: 'Lina Muster', email: 'login@muster.example' }, self, own);
const card = (o: Partial<BusinessCardInput> = {}): BusinessCardInput => ({ ...newBusinessCard(defaults), enabled: true, slug: 'lina-muster', ...o });
const fields = (o: unknown) => businessCardIssues(o).map((i) => i.field);
const PAGE = { photo: 'p', logo: 'l', vcf: 'v' };

describe('Vorgaben', () => {
  it('übernehmen Kontakt und Firma, aber nichts Privates', () => {
    expect(defaults).toMatchObject({ firstName: 'Lina', lastName: 'Muster', jobTitle: 'Beratung', company: 'Muster & Söhne AG', phone: '+41 44 555 01 02', mobile: '', email: 'lina@muster.example', website: 'muster.example', street: 'Bahnhofstrasse 7', postalCode: '8001' });
  });
  it('ohne Kontakt aus dem Benutzerkonto', () => {
    expect(cardDefaults({ displayName: 'Jean Claude Test', email: 'j@x.example' }, null, null)).toMatchObject({ firstName: 'Jean Claude', lastName: 'Test', email: 'j@x.example', company: '' });
  });
  it('neue Karte ist aus; Gespeichertes folgt der Vorgabe nur, wenn es ihr entspricht', () => {
    expect(newBusinessCard(defaults).enabled).toBe(false);
    expect(storedCardValue('Beratung', 'Beratung')).toBeNull();
    expect(storedCardValue('Leitung ', 'Beratung')).toBe('Leitung');
    // leer bleibt leer, auch wenn die Vorgabe leer ist: später Eingetragenes wird nicht von selbst öffentlich
    expect(storedCardValue('', '')).toBe('');
  });
});

describe('Prüfung', () => {
  it('gültig, und jede falsche Angabe nennt ihr Feld', () => {
    expect(businessCardIssues(card())).toEqual([]);
    expect(fields(card({ slug: 'Ab' }))).toEqual(['slug']);
    expect(fields(card({ slug: '-abc-' }))).toEqual(['slug']);
    expect(fields(card({ color: 'red' }))).toEqual(['color']);
    expect(fields(card({ values: { ...defaults, firstName: ' ', lastName: '' } }))).toEqual(['lastName']);
    expect(fields(card({ values: { ...defaults, email: 'x', phone: 'abc', website: 'javascript:alert(1)' } }))).toEqual(['email', 'phone', 'website']);
    expect(fields(card({ links: [{ kind: 'linkedin', url: 'linkedin.com/in/x' }, { kind: 'other', url: 'javascript:alert(1)' }] }))).toEqual(['links.1.url']);
    expect(fields(card({ links: [{ kind: 'constructor' as never, url: 'https://x.example' }] }))).toEqual(['links.0.url']);
    expect(fields(card({ photo: '<svg>' }))).toEqual(['photo']);
    expect(fields(card({ hidden: ['name' as never] }))).toEqual(['hidden']);
    expect(fields({ ...card(), values: { ...defaults, city: 5 } })).toEqual(['city']);
    for (const x of [null, 'x', [], {}]) expect(fields(x)).toEqual(['values']);
  });
  it('Links und Nummern', () => {
    expect(cardUrl('muster.example/a')).toBe('https://muster.example/a');
    for (const x of ['', 'data:text/html,x', 'ftp://x.example', 'https://u:p@x.example', 'localhost', 'a b.example']) expect(cardUrl(x), x).toBeNull();
    expect(cardLinkUrl({ kind: 'whatsapp', url: '+41 (0)79 555 01 99' })).toBe('https://wa.me/41795550199');
    expect(cardLinkUrl({ kind: 'threema', url: 'abcd1234' })).toBe('https://threema.id/ABCD1234');
    expect(telNumber('+41 (0)44 555 01 02')).toBe('+41445550102');
  });
  it('zufällige Adresse ist gültig und wiederholt sich nicht', () => {
    const s = new Set(Array.from({ length: 500 }, randomCardSlug));
    expect(s.size).toBe(500);
    for (const x of s) expect(x).toMatch(CARD_SLUG_RE);
  });
});

describe('Öffentliche Seite', () => {
  it('Ausgeblendetes steht weder auf der Seite noch in der Kontaktdatei', () => {
    const v = cardView(card({ hidden: ['phone', 'address', 'photo', 'email'] }), { photo: true, logo: true });
    const out = cardPageHtml(v, PAGE) + cardVCard(v, { uid: 'x', photo: 'QUJD' });
    for (const x of ['555 01 02', '445550102', 'Bahnhofstrasse', '8001', 'lina@muster.example', 'PHOTO', 'class="photo"']) expect(out, x).not.toContain(x);
    expect(out).toContain('Lina Muster');
  });
  it('maskiert alles und enthält kein Skript; Suchmaschinen bleiben draussen', () => {
    const v = cardView(card({ values: { ...defaults, firstName: '<script>alert(1)</script>', company: '"><img src=x onerror=1>' }, links: [{ kind: 'other', url: 'https://x.example/"><script>' }] }), { photo: true, logo: true });
    const h = cardPageHtml(v, PAGE);
    expect(h).not.toMatch(/<script|<img src=x|javascript:/);
    expect(h).toContain('noindex');
  });
  it('Schrift auf der Firmenfarbe bleibt lesbar', () => {
    expect(inkOn('#ffd400')).toBe('#111111');
    expect(inkOn('#1f5fbf')).toBe('#ffffff');
  });
});

describe('Kontaktdatei', () => {
  it('vCard 3.0 mit Foto, maskierten Zeichen und gefalteten Zeilen', () => {
    const v = cardView(card({ values: { ...defaults, company: 'A, B; C' }, links: [{ kind: 'linkedin', url: 'linkedin.com/in/lina' }] }), { photo: true, logo: false });
    const vcf = cardVCard(v, { uid: 'cmx-1', photo: 'QUJD'.repeat(100), rev: '2026-12-22T10:00:00Z' });
    expect(vcf).toMatch(/^BEGIN:VCARD\r\nVERSION:3\.0\r\n/);
    expect(vcf.endsWith('END:VCARD\r\n')).toBe(true);
    for (const l of vcf.split('\r\n')) expect(Buffer.byteLength(l)).toBeLessThanOrEqual(75);
    const flat = vcf.replace(/\r\n /g, '');
    expect(flat).toContain('N:Muster;Lina;;;');
    expect(flat).toContain('ORG:A\\, B\\; C');
    expect(flat).toContain('TEL;TYPE=WORK,VOICE:+41445550102');
    expect(flat).toContain(`PHOTO;ENCODING=b;TYPE=JPEG:${'QUJD'.repeat(100)}`);
    expect(flat).toContain('item1.URL:https://linkedin.com/in/lina');
  });
});

describe('QR-Code', () => {
  it('Stufe H braucht mehr Module als M; M bleibt für Etiketten und Rechnungen unverändert', () => {
    const url = 'https://karte.example.ch/k7mq2xw9rtbn';
    expect(qrMatrix(url, 'H').length).toBeGreaterThan(qrMatrix(url).length);
    expect(qrMatrix(url)).toEqual(qrMatrix(url, 'M'));
  });
});
