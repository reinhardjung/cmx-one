import { CamtParseError, matchInvoice, parseCamt } from '@cmx/contracts';
import { camt053 } from '@cmx/fixtures/camt';
import { describe, expect, it } from 'vitest';

describe('CAMT-Parser (O7)', () => {
  it('liest Buchungen inkl. Vorzeichen, Partei, strukturierter Referenz und Bankreferenz', () => {
    const e = parseCamt(camt053('CH93 0000 0000 0000 0000 0', [
      { amount: 1234.5, credit: true, date: '2026-11-20', ref: '210000000003139471430009017', party: 'Muster & Co', acctSvcrRef: 'R1', structured: true },
      { amount: 20, credit: false, date: '2026-11-21', ref: 'Gebühr <Konto>', party: 'Bank', acctSvcrRef: 'R2' },
    ]));
    expect(e).toEqual([
      // Original 1.17.39: Valutadatum und Verwendungszweck (unstrukturierte Mitteilung) zusätzlich
      { accountIban: 'CH9300000000000000000', bookingDate: '2026-11-20', amount: 1234.5, currency: 'CHF', counterparty: 'Muster & Co', counterpartyIban: '', reference: '210000000003139471430009017', externalRef: 'R1', valueDate: '2026-11-20', purpose: '' },
      { accountIban: 'CH9300000000000000000', bookingDate: '2026-11-21', amount: -20, currency: 'CHF', counterparty: 'Bank', counterpartyIban: '', reference: 'Gebühr <Konto>', externalRef: 'R2', valueDate: '2026-11-21', purpose: 'Gebühr <Konto>' },
    ]);
  });
  it('weist DOCTYPE/ENTITY (XXE, Entity-Bomben) und kaputtes XML ab', () => {
    expect(() => parseCamt('<?xml version="1.0"?><!DOCTYPE d [<!ENTITY x SYSTEM "file:///etc/passwd">]><Document>&x;</Document>')).toThrow(CamtParseError);
    expect(() => parseCamt('<Document><BkToCstmrStmt></Document>')).toThrow(CamtParseError);
    expect(() => parseCamt('<Other/>')).toThrow(/ISO-20022/);
  });
  it('Zuordnung nur bei eindeutiger Nummer + exaktem offenem Betrag + Währung', () => {
    const inv = [
      { id: 'a', number: 'RE-2026-0001', currency: 'CHF', open: 100 },
      { id: 'b', number: 'RE-2026-0002', currency: 'CHF', open: 100 },
    ];
    expect(matchInvoice({ amount: 100, currency: 'CHF', reference: 'Zahlung re 2026 0001' }, inv)?.id).toBe('a');
    expect(matchInvoice({ amount: 99.99, currency: 'CHF', reference: 'RE-2026-0001' }, inv)).toBeNull();
    expect(matchInvoice({ amount: 100, currency: 'EUR', reference: 'RE-2026-0001' }, inv)).toBeNull();
    expect(matchInvoice({ amount: 100, currency: 'CHF', reference: 'RE-2026-0001 und RE-2026-0002' }, inv)).toBeNull();
    expect(matchInvoice({ amount: -100, currency: 'CHF', reference: 'RE-2026-0001' }, inv)).toBeNull();
  });
});
