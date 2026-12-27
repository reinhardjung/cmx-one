import {
  addressBookIssues,
  applyRemoteCard,
  cardUid,
  davUrlIssues,
  DEFAULT_ADDRESS_BOOK_ID,
  emptyContactInput,
  mergeForeignProperties,
  parseSingleCard,
  syncCanonical,
  syncInputIssues,
  type ContactInput,
} from '@cmx/contracts';
import { describe, expect, it } from 'vitest';

/** 1.12 Adressbücher: reine Regeln für Prüfung und Stalwart-Abgleich. */
const card = (...lines: string[]) => ['BEGIN:VCARD', 'VERSION:4.0', ...lines, 'END:VCARD', ''].join('\r\n');

describe('Adressbücher: Prüfungen', () => {
  it('Name, Art und Gruppe für Team-Bücher', () => {
    expect(addressBookIssues({ name: ' ', kind: 'global', groupId: null }).map((e) => e.field)).toEqual(['name']);
    expect(addressBookIssues({ name: 'x'.repeat(81), kind: 'private', groupId: null }).map((e) => e.field)).toEqual(['name']);
    expect(addressBookIssues({ name: 'Team', kind: 'team', groupId: null }).map((e) => e.field)).toEqual(['groupId']);
    expect(addressBookIssues({ name: 'Team', kind: 'team', groupId: 'g' })).toEqual([]);
  });

  it('CardDAV-Adresse nur https, ohne Zugangsdaten, Abfrage oder Anker', () => {
    expect(davUrlIssues('https://mail.example.invalid/dav/card/anna/default/')).toEqual([]);
    expect(davUrlIssues('http://mail.example.invalid/dav/')[0]!.message).toContain('https');
    expect(davUrlIssues('http://127.0.0.1:8080/dav/', true)).toEqual([]);
    expect(davUrlIssues('https://anna:pw@mail.example.invalid/dav/')[0]!.message).toContain('Zugangsdaten');
    expect(davUrlIssues('https://mail.example.invalid/dav/?x=1')).toHaveLength(1);
    expect(davUrlIssues('kein link')[0]!.message).toBe('Keine gültige Adresse.');
  });

  it('Passwort nötig, sobald aktiv; vorhandenes bleibt ohne Eingabe gültig', () => {
    const base = { enabled: true, url: 'https://mail.example.invalid/dav/', username: 'anna' };
    expect(syncInputIssues(base, false).map((e) => e.field)).toEqual(['password']);
    expect(syncInputIssues(base, true)).toEqual([]);
    expect(syncInputIssues({ ...base, password: '' }, true).map((e) => e.field)).toEqual(['password']);
    expect(syncInputIssues({ enabled: false, url: '', username: '' }, false)).toEqual([]);
  });
});

describe('Adressbücher: Abgleich', () => {
  it('Fingerabdruck ignoriert Reihenfolge, Faltung, Schreibweise der Parameter, REV und fremde Eigenschaften', () => {
    const a = parseSingleCard(card('UID:1', 'FN:Anna Muster', 'N:Muster;Anna;;;', 'EMAIL;TYPE=work:Anna@Example.invalid', 'TEL;TYPE=cell:+41 79 000 00 00', 'REV:20261201T000000Z'))!;
    const b = parseSingleCard(card('UID:1', 'TEL;type=CELL:+41790000000', 'N:Muster;Anna;;;', 'FN:Anna  Muster', 'EMAIL;type=WORK:anna@example.invalid', 'NOTE:fremd', 'PHOTO:data:image/png;base64,AAAA'))!;
    expect(syncCanonical(a)).toBe(syncCanonical(b));
    const c = parseSingleCard(card('UID:1', 'FN:Anna Muster', 'N:Muster;Anna;;;', 'EMAIL;TYPE=work:anna@example.invalid', 'TEL;TYPE=cell:+41 79 000 00 01'))!;
    expect(syncCanonical(c)).not.toBe(syncCanonical(a));
    expect(parseSingleCard(card('FN:A') + card('FN:B'))).toBeNull();
  });

  it('UID bleibt unverändert, auch mit Parametern und Faltung', () => {
    expect(cardUid(card('UID:remote-uid-1', 'FN:x'))).toBe('remote-uid-1');
    expect(cardUid(card('UID;VALUE=text:abc', 'FN:x'))).toBe('abc');
    expect(cardUid(card('UID:urn:uuid:1234', ' 5678', 'FN:x'))).toBe('urn:uuid:12345678');
  });

  it('fremde Eigenschaften bleiben erhalten, verwaltete werden ersetzt, Gruppen nur mit Inhalt', () => {
    const own = card('UID:1', 'FN:Neu', 'EMAIL:neu@example.invalid');
    const remote = card('UID:1', 'FN:Alt', 'EMAIL:alt@example.invalid', 'NOTE:Bitte zurückrufen', 'item1.X-CUSTOM:wert', 'item1.X-ABLABEL:Eigenes', 'item2.EMAIL:weg@example.invalid', 'item2.X-ABLABEL:Weg', `PHOTO:data:image/png;base64,${'A'.repeat(200)}`);
    const out = mergeForeignProperties(own, remote);
    expect(out).toContain('FN:Neu');
    expect(out).not.toContain('FN:Alt');
    expect(out).not.toContain('alt@example.invalid');
    expect(out).toContain('NOTE:Bitte zurückrufen');
    expect(out).toContain('item1.X-CUSTOM:wert');
    expect(out).toContain('item1.X-ABLABEL:Eigenes');
    expect(out).not.toContain('weg@example.invalid');
    expect(out).not.toContain('X-ABLABEL:Weg');
    expect(out.endsWith('END:VCARD\r\n')).toBe(true);
    // lange Zeilen werden gefaltet (höchstens 75 Oktette)
    expect(out.split('\r\n').every((l) => new TextEncoder().encode(l).length <= 75)).toBe(true);
    expect(parseSingleCard(out)!.photo!.base64).toBe('A'.repeat(200));
    expect(mergeForeignProperties(own, null)).toBe(own);
  });

  it('Regel 141: Die Reihenfolge der Adressen bleibt wie in CMX, neue kommen dahinter', () => {
    const adr = (id: string, street: string) => ({ id, kind: 'billing' as const, isDelivery: false, street, houseNumber: '', addition: '', poBox: '', postalCode: '8001', city: 'Zürich', countryCode: 'CH', region: '', label: '', latitude: null, longitude: null });
    const existing: ContactInput = { ...emptyContactInput('u1', 'organization', DEFAULT_ADDRESS_BOOK_ID), companyName: 'X', addresses: [adr('a1', 'Oben'), adr('a2', 'Unten')] };
    const imp = parseSingleCard(card('UID:x', 'KIND:org', 'FN:X', 'ORG:X', 'ADR:;;Neu;Zürich;;8001;CH', 'ADR:;;Unten;Zürich;;8001;CH', 'ADR:;;Oben;Zürich;;8001;CH'))!;
    const { data } = applyRemoteCard(existing, imp, { lookups: [], defaultCountry: 'CH', newId: () => 'neu' });
    expect(data.addresses.map((a) => a.id)).toEqual(['a1', 'a2', 'neu']);
  });

  it('Übernahme behält IDs, Kartenpunkt und CMX-eigene Felder; Neues wird vorgemerkt', () => {
    let n = 0;
    const newId = () => `id-${++n}`;
    const existing: ContactInput = {
      ...emptyContactInput('u1', 'person', 'book'),
      firstName: 'Anna',
      lastName: 'Muster',
      customerNumber: 'K-1',
      persons: [
        {
          id: 'p1',
          isDefault: true,
          salutationId: null,
          firstName: 'Anna',
          lastName: 'Muster',
          jobTitle: '',
          department: '',
          role: '',
          greeting: 'Liebe Anna',
          birthday: null,
          label: 'Entscheiderin',
          channels: [
            { id: 'c-mail', type: 'email', value: 'anna@example.invalid', isDefault: true, label: 'Geschäftlich' },
            { id: 'c-other', type: 'other', value: 'intern', isDefault: true, label: '' },
            { id: 'c-tel', type: 'phone', value: '+41 44 000 00 00', isDefault: true, label: '' },
          ],
        },
      ],
      addresses: [
        { id: 'a1', kind: 'billing', isDelivery: true, street: 'Bahnhofstrasse', houseNumber: '1', addition: '', poBox: '', postalCode: '8001', city: 'Zürich', countryCode: 'CH', region: '', label: 'Büro', latitude: 47.37, longitude: 8.54 },
      ],
    };
    const imp = parseSingleCard(
      card('UID:x', 'FN:Anna Muster', 'N:Muster;Anna;;Frau;', 'EMAIL;TYPE=work:ANNA@example.invalid', 'TEL;TYPE=cell:+41 79 111 11 11', 'ADR;TYPE=work:;;Bahnhofstrasse 1;Zürich;ZH;8001;CH', 'CATEGORIES:Kunde,Neu'),
    )!;
    const { data, pending } = applyRemoteCard(existing, imp, { lookups: [{ id: 'cat-kunde', type: 'contact.category', normalized: 'kunde' }], defaultCountry: 'CH', newId });
    const ch = data.persons[0]!.channels;
    expect(ch.find((c) => c.type === 'email')!.id).toBe('c-mail'); // gleich (Gross/Klein egal) → bleibt
    expect(ch.some((c) => c.id === 'c-tel')).toBe(false); // in Stalwart entfernt
    expect(ch.find((c) => c.type === 'other')!.id).toBe('c-other'); // CMX-eigen
    expect(ch.find((c) => c.type === 'mobile')!.value).toBe('+41 79 111 11 11');
    expect(data.addresses).toHaveLength(1);
    expect(data.addresses[0]).toMatchObject({ id: 'a1', kind: 'billing', isDelivery: true, label: 'Büro', latitude: 47.37, region: 'ZH' });
    expect(data.persons[0]).toMatchObject({ greeting: 'Liebe Anna', label: 'Entscheiderin' });
    expect(data.customerNumber).toBe('K-1');
    expect(data.categoryIds[0]).toBe('cat-kunde');
    expect(pending.map((p) => [p.type, p.label])).toEqual([
      ['contact.salutation', 'Frau'],
      ['contact.category', 'Neu'],
    ]);
    expect(data.persons[0]!.salutationId).toBe(pending[0]!.tempId);
  });
});
