import { contactToVCard, foldLine, parseVCards, vcardToContact, type Contact } from '@cmx/contracts';
import * as fx from '@cmx/fixtures';
import { describe, expect, it } from 'vitest';
import { autoMap, csvRowToDraft } from '../../apps/web/src/modules/contacts/contactImport';

const lookupLabel = (id: string | null | undefined) => fx.lookups.find((l) => l.id === id)?.label ?? '';

describe('vCard (Altversion: Kontakt als vCard exportieren / importieren)', () => {
  const person = fx.contacts.find((c) => c.kind === 'person' && c.persons[0]?.channels.length)!;
  const withExtras: Contact = {
    ...person,
    persons: [
      {
        ...person.persons[0]!,
        channels: [
          ...person.persons[0]!.channels,
          { id: 'm1', type: 'messenger', value: '+41 79 111 22 33', isDefault: true, label: 'Signal' },
          { id: 's1', type: 'social', value: 'https://www.linkedin.com/in/test', isDefault: true, label: 'LinkedIn' },
        ],
      },
    ],
  };

  it('Export: Version 4.0, CRLF, Name, Kanäle mit Art, Messenger als IMPP, Netzwerk, Adresse, Bild', () => {
    const v = contactToVCard(withExtras, { lookupLabel, organizationName: 'Bergwerk Studio', photo: { mime: 'image/png', base64: 'AAAA' } });
    expect(v.startsWith('BEGIN:VCARD\r\nVERSION:4.0\r\n')).toBe(true);
    expect(v.endsWith('END:VCARD\r\n')).toBe(true);
    expect(v).toContain(`FN:${person.displayName}`);
    expect(v).toContain('ORG:Bergwerk Studio');
    expect(v).toMatch(/EMAIL;TYPE=work;PREF=1:/);
    expect(v).toContain('IMPP;X-SERVICE-TYPE=Signal:sgnl:+41791112233');
    expect(v).toContain('X-SOCIALPROFILE;TYPE=linkedin:https://www.linkedin.com/in/test');
    expect(v).toContain('PHOTO:data:image/png;base64,AAAA');
    for (const line of v.split('\r\n')) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
  });

  it('Rundreise: Export → Import ergibt dieselben Kerndaten', () => {
    const v = contactToVCard({ ...withExtras, persons: [{ ...withExtras.persons[0]!, label: 'Nur vormittags, Tel. zuerst' }] }, { lookupLabel, photo: { mime: 'image/jpeg', base64: 'QUJD' } });
    const [card] = parseVCards(v);
    const c = vcardToContact(card!);
    expect(c.kind).toBe('person');
    expect(c.firstName).toBe(withExtras.firstName || withExtras.persons[0]!.firstName);
    expect(c.channels).toEqual(expect.arrayContaining([
      { type: 'messenger', value: '+41791112233', label: 'Signal' },
      { type: 'social', value: 'https://www.linkedin.com/in/test', label: 'LinkedIn' },
    ]));
    expect(c.channels.some((ch) => ch.type === 'email')).toBe(true);
    expect(c.photo).toEqual({ mime: 'image/jpeg', base64: 'QUJD' });
    expect(c.uid).toBe(withExtras.id);
    expect(c.info).toBe('Nur vormittags, Tel. zuerst');
  });

  it('Import vCard 3.0 (Apple/Google): gefaltete Zeilen, Maskierung, ORG ohne Name = Organisation', () => {
    const text = [
      'BEGIN:VCARD', 'VERSION:3.0', 'N:Muster;Anna;;Frau;', 'FN:Anna Muster', 'ORG:Muster AG;Verkauf',
      'TEL;TYPE=CELL:+41 79 555 66 77', 'EMAIL;TYPE=INTERNET;TYPE=WORK:anna@muster.ch',
      'ADR;TYPE=WORK:;;Bahnhofstrasse 12;Zürich;ZH;8001;Schweiz', 'NOTE:Zeile\\nzwei, mit\\, Komma', 'BDAY:1985-04-12', 'END:VCARD',
      'BEGIN:VCARD', 'VERSION:3.0', 'FN:Muster AG', 'ORG:Muster AG', 'URL:https://muster.ch', 'END:VCARD',
    ].join('\r\n');
    const [a, b] = parseVCards(text).map(vcardToContact);
    expect(a).toMatchObject({ kind: 'person', firstName: 'Anna', lastName: 'Muster', salutation: 'Frau', birthday: '1985-04-12', department: 'Verkauf' });
    expect(a!.channels).toEqual(expect.arrayContaining([{ type: 'mobile', value: '+41 79 555 66 77', label: 'Sonstige' }, { type: 'email', value: 'anna@muster.ch', label: 'Geschäftlich' }]));
    expect(a!.addresses[0]).toMatchObject({ street: 'Bahnhofstrasse', houseNumber: '12', city: 'Zürich', postalCode: '8001', countryCode: 'CH', region: 'ZH' });
    expect(b).toMatchObject({ kind: 'organization', companyName: 'Muster AG' });
  });

  it('Faltung ist UTF-8-sicher', () => {
    const long = 'NOTE:' + 'ä'.repeat(60);
    const folded = foldLine(long);
    expect(folded.split('\r\n').every((l) => new TextEncoder().encode(l).length <= 75)).toBe(true);
    expect(folded.replace(/\r\n /g, '')).toBe(long);
  });

  it('CSV: Spalte „Kurzinfo“ kommt an den Ansprechpartner', () => {
    const map = autoMap(['Vorname', 'Nachname', 'Kurzinfo']);
    expect(map).toEqual(['firstName', 'lastName', 'info']);
    expect(csvRowToDraft(['Lena', 'Importa', 'Nur vormittags'], map, { userId: 'u', lookups: [], defaultCountry: 'CH' })!.input.persons[0]).toMatchObject({ firstName: 'Lena', label: 'Nur vormittags' });
  });
});
