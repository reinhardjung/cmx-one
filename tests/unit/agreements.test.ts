import { describe, expect, it } from 'vitest';
import {
  addMonths,
  agreementIssues,
  agreementPeriodAmount,
  agreementPositionText,
  agreementState,
  duePeriods,
  earliestEnd,
  emptyAgreement,
  formatAgreementNumber,
  nextNoticeDeadline,
} from '@cmx/contracts';

describe('Verträge: Datum und Perioden', () => {
  it('Monate addieren kürzt auf das Monatsende', () => {
    expect(addMonths('2027-01-31', 1)).toBe('2027-02-28');
    expect(addMonths('2028-01-31', 1)).toBe('2028-02-29');
    expect(addMonths('2026-12-15', 12)).toBe('2027-12-15');
  });

  it('Jahresrabatt: 12 für 11', () => {
    expect(agreementPeriodAmount({ interval: 'year', freeMonths: 1, quantity: 1, monthlyPrice: 69 })).toBe(759);
    expect(agreementPeriodAmount({ interval: 'month', freeMonths: 1, quantity: 2, monthlyPrice: 29 })).toBe(58);
    expect(agreementPeriodAmount({ interval: 'year', freeMonths: 0, quantity: 1, monthlyPrice: 99 })).toBe(1188);
  });

  it('Positionstext nennt Zeitraum und geschenkte Monate', () => {
    expect(agreementPositionText({ title: 'Attika', interval: 'year', freeMonths: 1 }, { from: '2027-01-01', to: '2027-12-31' })).toBe('Attika · Jahresabo 1.1.2027–31.12.2027 (12 Monate, 1 Monat geschenkt)');
    expect(agreementPositionText({ title: 'Concierge', interval: 'month', freeMonths: 1 }, { from: '2027-03-01', to: '2027-03-31' })).toBe('Concierge · 1.3.2027–31.3.2027');
  });
});

describe('Verträge: Kündigung', () => {
  it('monatlich ohne Frist: Ende der laufenden Periode', () => {
    expect(earliestEnd({ interval: 'month', startDate: '2027-01-01', noticeMonths: 0 }, '2027-05-17')).toBe('2027-05-31');
  });

  it('jährlich mit 3 Monaten Frist: Ende des Vertragsjahres, sonst ein Jahr später', () => {
    const a = { interval: 'year' as const, startDate: '2027-01-01', noticeMonths: 3 };
    expect(earliestEnd(a, '2027-09-30')).toBe('2027-12-31');
    expect(earliestEnd(a, '2027-10-02')).toBe('2028-12-31');
    expect(nextNoticeDeadline(a, '2029-02-01')).toEqual({ deadline: '2029-09-30', end: '2029-12-31' });
  });

  it('Status aus Kündigung und Ende', () => {
    expect(agreementState({ cancelledOn: null, endDate: null }, '2027-01-01')).toBe('active');
    expect(agreementState({ cancelledOn: '2027-01-01', endDate: '2027-12-31' }, '2027-06-01')).toBe('cancelled');
    expect(agreementState({ cancelledOn: '2027-01-01', endDate: '2027-12-31' }, '2028-01-01')).toBe('ended');
  });
});

describe('Verträge: Rechnungslauf', () => {
  it('fällige Perioden bis heute, nächstes Datum rückt vor', () => {
    const due = duePeriods({ interval: 'month', endDate: null, nextInvoiceDate: '2027-01-01', autoInvoice: true }, '2027-03-15');
    expect(due.map((p) => p.from)).toEqual(['2027-01-01', '2027-02-01', '2027-03-01']);
    expect(due.at(-1)!.next).toBe('2027-04-01');
  });

  it('nach Vertragsende nichts mehr; letzte Periode endet am Vertragsende', () => {
    const due = duePeriods({ interval: 'month', endDate: '2027-02-15', nextInvoiceDate: '2027-01-01', autoInvoice: true }, '2027-12-01');
    expect(due).toEqual([
      { from: '2027-01-01', to: '2027-01-31', next: '2027-02-01' },
      { from: '2027-02-01', to: '2027-02-15', next: null },
    ]);
  });

  it('noch nichts fällig', () => {
    expect(duePeriods({ interval: 'year', endDate: null, nextInvoiceDate: '2028-01-01', autoInvoice: true }, '2027-12-31')).toEqual([]);
  });
});

describe('Verträge: Prüfung und Nummer', () => {
  it('verlangt Bezeichnung und Kunde', () => {
    const fields = agreementIssues(emptyAgreement('2027-01-01')).map((x) => x.field);
    expect(fields).toEqual(['title', 'contactId']);
  });

  it('Nummer VT-JJ-NNNN', () => {
    expect(formatAgreementNumber(7, 2026)).toBe('VT-26-0007');
  });
});
