import { describe, expect, it } from 'vitest';
import { type Address, businessCardIssues, cardData, cardMail, cardMailIssues, cardMessengerUrl, cardNameBase, CARD_NAME_RE, cardNameSlug, cardPageHtml, CARD_SLUG_RE, cardUrl, cardVCard, cardView, inkOn, newBusinessCard, qrMatrix, randomCardSlug, telNumber, type BusinessCardInput, type CardSource } from '../../packages/contracts/src';

/** Digitale Visitenkarte (Regel 116) */
const adr = (kind: Address['kind'], street: string, o = {}) => ({ kind, label: '', street, houseNumber: '7', poBox: '', postalCode: '8001', city: 'Zürich', countryCode: 'CH', ...o });
const blank: CardSource = { displayName: '', firstName: '', lastName: '', companyName: '', website: '', persons: [], addresses: [] };
const self: CardSource = {
  ...blank,
  displayName: 'Muster, Lina',
  firstName: 'Lina',
  lastName: 'Muster',
  addresses: [adr('private', 'Privatweg')],
  persons: [
    {
      isDefault: true, firstName: 'Lina', lastName: 'Muster', jobTitle: 'Beratung', role: '',
      channels: [
        { id: 'priv', type: 'mobile', value: '+41 79 555 01 99', label: 'Privat' },
        { id: 'tel', type: 'phone', value: '+41 44 555 01 02', label: 'Geschäftlich' },
        { id: 'mail', type: 'email', value: 'lina@muster.example', label: 'Geschäftlich' },
        { id: 'fax', type: 'fax', value: '+41 44 555 01 03', label: 'Geschäftlich' },
        { id: 'li', type: 'social', value: 'linkedin.com/in/lina', label: 'LinkedIn' },
        { id: 'wa', type: 'messenger', value: '+41 79 555 01 99', label: 'WhatsApp' },
        { id: 'sig', type: 'messenger', value: 'lina', label: 'Signal' },
      ],
    },
  ],
};
const firm: CardSource = { ...blank, displayName: 'Muster', companyName: 'Muster & Söhne AG', website: 'www.muster.example', channels: [{ id: 'z', type: 'phone', value: '+41 44 555 00 00', label: '' }], addresses: [adr('private', 'Geheimweg'), adr('business', 'Bahnhofstrasse')] };
const all = { photo: true, logo: true };
const data = cardData({ email: 'login@muster.example' }, self, firm, all);
const item = (key: string, d = data) => d.items.find((i) => i.key === key);
const card = (o: Partial<BusinessCardInput> = {}): BusinessCardInput => ({ ...newBusinessCard(data), photo: null, enabled: true, slug: 'lina-muster', ...o });
const fields = (o: unknown) => businessCardIssues(o).map((i) => i.field);
const PAGE = { photo: 'p', logo: 'l', vcf: 'v' };

describe('Angaben aus dem Kontakt', () => {
  it('übernehmen Kontakt und Firma; private Adressen, Fax und Messenger ohne Link kommen nicht vor', () => {
    expect(data).toMatchObject({ firstName: 'Lina', lastName: 'Muster' });
    expect(data.items.map((i) => i.key)).toEqual(['photo', 'logo', 'jobTitle', 'company', 'priv', 'tel', 'mail', 'company-website', 'address', 'li', 'wa']);
    expect(item('address')!.text).toBe('Bahnhofstrasse 7, 8001 Zürich');
    expect(item('company-website')).toMatchObject({ text: 'muster.example', url: 'https://www.muster.example/' });
    expect(item('wa')!.url).toBe('https://wa.me/41795550199');
  });
  it('Privates ist nicht vorgewählt, und die Karte ist aus', () => {
    const c = newBusinessCard(data);
    expect(c.enabled).toBe(false);
    expect(item('priv')!.label).toBe('Mobil (Privat)');
    expect(c.shown).not.toContain('priv');
    expect(c.shown).toEqual(expect.arrayContaining(['photo', 'tel', 'mail', 'address', 'li']));
  });
  it('ohne eigene Nummern: Zentrale der Firma und E-Mail des Kontos; ohne Firma nur, was da ist', () => {
    const bare = { ...self, persons: [], addresses: [] };
    expect(cardData({ email: 'j@x.example' }, bare, firm, all).items.map((i) => i.key)).toEqual(['photo', 'logo', 'company', 'company-phone', 'account-email', 'company-website', 'address']);
    expect(cardData({ email: 'j@x.example' }, bare, null, { photo: false, logo: false }).items.map((i) => i.key)).toEqual(['account-email']);
    expect(cardData({ email: '' }, { ...blank, displayName: 'Jean Test' }, null, all).firstName).toBe('Jean Test');
  });
});

describe('Prüfung', () => {
  it('gültig, und jede falsche Angabe nennt ihr Feld', () => {
    expect(businessCardIssues(card())).toEqual([]);
    expect(fields(card({ slug: 'Ab' }))).toEqual(['slug']);
    expect(fields(card({ slug: '-abc-' }))).toEqual(['slug']);
    expect(fields(card({ color: 'red' }))).toEqual(['color']);
    expect(fields(card({ photo: '<svg>' }))).toEqual(['photo']);
    expect(fields(card({ shown: ['a b'] }))).toEqual(['shown']);
    expect(fields(card({ shown: 'photo' as never }))).toEqual(['shown']);
    expect(fields(card({ center: 'x' as never }))).toEqual(['center']);
    for (const x of [null, 'x', []]) expect(fields(x)).toEqual(['card']);
  });
  it('Links und Nummern', () => {
    expect(cardUrl('muster.example/a')).toBe('https://muster.example/a');
    for (const x of ['', 'javascript:alert(1)', 'data:text/html,x', 'ftp://x.example', 'https://u:p@x.example', 'localhost', 'a b.example']) expect(cardUrl(x), x).toBeNull();
    expect(cardMessengerUrl('WhatsApp', '+41 (0)79 555 01 99')).toBe('https://wa.me/41795550199');
    expect(cardMessengerUrl('Threema', 'abcd1234')).toBe('https://threema.id/ABCD1234');
    expect(cardMessengerUrl('Telegram', '@lina_m')).toBe('https://t.me/lina_m');
    expect(cardMessengerUrl('Signal', '+41 79 555 01 99')).toBeNull();
    expect(telNumber('+41 (0)44 555 01 02')).toBe('+41445550102');
  });
  it('zufällige Adresse ist gültig und wiederholt sich nicht', () => {
    const s = new Set(Array.from({ length: 500 }, randomCardSlug));
    expect(s.size).toBe(500);
    for (const x of s) expect(x).toMatch(CARD_SLUG_RE);
  });
});

describe('Öffentliche Seite', () => {
  it('nur Gewähltes steht auf der Seite und in der Kontaktdatei, auch nicht später Hinzugekommenes', () => {
    const v = cardView(data, card({ shown: ['company', 'tel'] }));
    const out = cardPageHtml(v, PAGE) + cardVCard(v, { uid: 'x', photo: 'QUJD' });
    for (const x of ['555 01 99', '795550199', 'Bahnhofstrasse', '8001', 'lina@muster.example', 'PHOTO', 'class="photo"', 'linkedin', 'Beratung']) expect(out, x).not.toContain(x);
    for (const x of ['Lina Muster', '+41 44 555 01 02', 'Muster &amp; Söhne AG']) expect(out, x).toContain(x);
  });
  it('maskiert alles und enthält kein Skript; Suchmaschinen bleiben draussen', () => {
    const bad = cardData({ email: '"><script>@x.example' }, { ...self, firstName: '<script>alert(1)</script>', persons: [{ ...self.persons[0]!, jobTitle: '"><img src=x onerror=1>', channels: [{ id: 'a', type: 'social', value: 'https://x.example/"><script>', label: '<script>' }, { id: 'b', type: 'website', value: 'javascript:alert(1)', label: '' }] }] }, firm, all);
    const h = cardPageHtml(cardView(bad, { shown: bad.items.map((i) => i.key), color: '#1f5fbf' }), PAGE);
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
    const d = cardData({ email: '' }, self, { ...firm, companyName: 'A, B; C' }, all);
    const vcf = cardVCard(cardView(d, { shown: d.items.map((i) => i.key), color: '#1f5fbf' }), { uid: 'cmx-1', photo: 'QUJD'.repeat(100), rev: '2026-12-22T10:00:00Z' });
    expect(vcf).toMatch(/^BEGIN:VCARD\r\nVERSION:3\.0\r\n/);
    expect(vcf.endsWith('END:VCARD\r\n')).toBe(true);
    for (const l of vcf.split('\r\n')) expect(Buffer.byteLength(l)).toBeLessThanOrEqual(75);
    const flat = vcf.replace(/\r\n /g, '');
    expect(flat).toContain('N:Muster;Lina;;;');
    expect(flat).toContain('ORG:A\\, B\\; C');
    expect(flat).toContain('TEL;TYPE=WORK,VOICE:+41445550102');
    expect(flat).toContain('ADR;TYPE=WORK:;;Bahnhofstrasse 7;Zürich;;8001;Schweiz');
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

describe('Adresse mit Anzeigename und E-Mail (27.12.2026)', () => {
  it('schreibt Umlaute aus, trennt mit Bindestrich und ist immer gültig', () => {
    const cases = { Reiny: 'reiny', 'Jürg Müller': 'juerg-mueller', 'Ju\u0308rg': 'juerg', 'Muster, Lina': 'muster-lina', "Jean-Luc D'Été": 'jean-luc-dete', 'Łukasz Straße': 'lukasz-strasse', '  Dr. A. & B.  ': 'dr-a-b', Al: 'al', '../admin?x': 'admin-x' };
    for (const [name, want] of Object.entries(cases)) expect(cardNameSlug(name), name).toBe(want);
    for (const n of ['x'.repeat(200), `${'ab '.repeat(40)}`]) expect(cardNameSlug(n)).toMatch(CARD_NAME_RE);
    expect(cardNameBase({ displayName: '🙂', firstName: 'Lina', lastName: 'Muster' })).toBe('lina-muster');
    expect(cardNameBase({ displayName: '李', firstName: '', lastName: '' })).toBe('karte');
  });
  it('E-Mail: genau eine Adresse, Angaben maskiert, nur Sichtbares', () => {
    expect(cardMailIssues('gast@example.ch')).toEqual([]);
    for (const bad of ['', 'x', 'a@b.ch,c@d.ch', 'a@b.ch\nBcc:c@d.ch', '<a@b.ch>']) expect(cardMailIssues(bad), bad).toHaveLength(1);
    const v = { ...cardView(data, card()), company: '<b>Böse</b> & Co' };
    const m = cardMail(v, { url: 'https://one.example.ch/user/lina-muster', own: true, sender: 'Lina <x>' });
    expect(m.html).toContain('&lt;b&gt;Böse&lt;/b&gt; &amp; Co');
    expect(m.html).not.toContain('Lina <x>');
    expect(m.text + m.html).not.toContain('79 555 01 99</td>');
    expect(m.text).toContain('https://one.example.ch/user/lina-muster');
  });
});
