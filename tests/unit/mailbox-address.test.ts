import { mailboxLocalPart, mailNamePart } from '@cmx/contracts';
import { describe, expect, it } from 'vitest';

describe('Postfach je Benutzer: Adresse aus dem Namen', () => {
  it('schreibt Umlaute aus und entfernt Akzente und Sonderzeichen', () => {
    expect(mailNamePart('Müller-Lüdenscheidt')).toBe('mueller-luedenscheidt');
    expect(mailNamePart('José')).toBe('jose');
    expect(mailNamePart('Strauß!')).toBe('strauss');
  });
  it('folgt dem gewählten Schema', () => {
    expect(mailboxLocalPart('Reinhard Jung', 'r@cloudmeister.ch', 'vorname')).toBe('reinhard');
    expect(mailboxLocalPart('Reinhard Jung', 'r@cloudmeister.ch', 'vorname.nachname')).toBe('reinhard.jung');
    expect(mailboxLocalPart('Reinhard Jung', 'r@cloudmeister.ch', 'nachname')).toBe('jung');
    expect(mailboxLocalPart('Anna Maria Zürcher', '', 'vorname.nachname')).toBe('anna.zuercher');
  });
  it('nimmt bei nur einem Namen diesen und ohne Namen die E-Mail', () => {
    expect(mailboxLocalPart('Ricco', '', 'vorname.nachname')).toBe('ricco');
    expect(mailboxLocalPart('Ricco', '', 'nachname')).toBe('ricco');
    expect(mailboxLocalPart('  ', 'Ricco.Mueller@blumio.ch', 'vorname')).toBe('ricco.mueller');
  });
});
