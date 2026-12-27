import { describe, expect, it } from 'vitest';
import {
  addMonths,
  agreementDueDate,
  agreementInvoiceDate,
  agreementIssues,
  agreementPeriodAmount,
  agreementPositionText,
  agreementReceiptPositions,
  agreementState,
  type AgreementPosition,
  duePeriods,
  earliestEnd,
  emptyAgreement,
  firstBilledDate,
  formatAgreementNumber,
  nextNoticeDeadline,
  receiptTotals,
} from '@cmx/contracts';

const pos = (over: Partial<AgreementPosition> = {}): AgreementPosition => ({ id: 'p1', title: 'Attika', articleId: 'a1', quantity: 1, monthlyPrice: 69, vatPercent: null, ...over });

describe('Verträge: Datum und Perioden', () => {
  it('Monate addieren kürzt auf das Monatsende', () => {
    expect(addMonths('2027-01-31', 1)).toBe('2027-02-28');
    expect(addMonths('2028-01-31', 1)).toBe('2028-02-29');
    expect(addMonths('2026-12-15', 12)).toBe('2027-12-15');
  });

  it('Jahresrabatt: 12 für 11', () => {
    expect(agreementPeriodAmount({ interval: 'year', freeMonths: 1, discountPercent: 0, positions: [pos({ quantity: 1, monthlyPrice: 69 })] })).toBe(759);
    expect(agreementPeriodAmount({ interval: 'month', freeMonths: 1, discountPercent: 10, positions: [pos({ quantity: 2, monthlyPrice: 29 })] })).toBe(58);
    expect(agreementPeriodAmount({ interval: 'year', freeMonths: 0, discountPercent: 0, positions: [pos({ quantity: 1, monthlyPrice: 99 })] })).toBe(1188);
    // alle anderen Dienste: 10 % bei jährlicher Zahlung
    expect(agreementPeriodAmount({ interval: 'year', freeMonths: 0, discountPercent: 10, positions: [pos({ quantity: 1, monthlyPrice: 100 })] })).toBe(1080);
    expect(agreementPositionText({ title: 'Backup', interval: 'year', freeMonths: 0, discountPercent: 10 }, { from: '2027-01-01', to: '2027-12-31' })).toBe('Backup · Jahresabo Januar bis Dezember 2027 (12 Monate, 10 % Rabatt)');
  });

  it('Positionstext nennt Zeitraum und geschenkte Monate', () => {
    expect(agreementPositionText({ title: 'Attika', interval: 'year', freeMonths: 1 }, { from: '2027-01-01', to: '2027-12-31' })).toBe('Attika · Jahresabo Januar bis Dezember 2027 (12 Monate, 1 Monat geschenkt)');
    expect(agreementPositionText({ title: 'Concierge', interval: 'month', freeMonths: 1 }, { from: '2027-03-01', to: '2027-03-31' })).toBe('Concierge · März 2027');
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
    expect(duePeriods({ interval: 'year', endDate: null, nextInvoiceDate: '2028-01-01', autoInvoice: true }, '2027-12-19')).toEqual([]);
  });

  it('Rechnung am 20. des Vormonats, fällig am 1. (Reiny 20.12.2026)', () => {
    expect(agreementInvoiceDate('2027-01-01')).toBe('2026-12-20');
    expect(agreementInvoiceDate('2027-04-01')).toBe('2027-03-20');
    expect(duePeriods({ interval: 'month', endDate: null, nextInvoiceDate: '2027-04-01', autoInvoice: true }, '2027-03-19')).toEqual([]);
    expect(duePeriods({ interval: 'month', endDate: null, nextInvoiceDate: '2027-04-01', autoInvoice: true }, '2027-03-20').map((p) => p.from)).toEqual(['2027-04-01']);
    expect(agreementDueDate('2027-04-01', '2027-03-20', 30)).toBe('2027-04-01');
    // später erstellt (z. B. neuer Vertrag): Zahlungsfrist ab Rechnungsdatum
    expect(agreementDueDate('2027-04-01', '2027-03-25', 30)).toBe('2027-04-24');
  });

  it('angebrochener erster Monat ist kostenlos, Perioden sind Kalendermonate', () => {
    expect(firstBilledDate('2027-03-15', 'month')).toBe('2027-04-01');
    expect(firstBilledDate('2027-12-02', 'month')).toBe('2028-01-01');
    expect(firstBilledDate('2027-03-01', 'month')).toBe('2027-03-01');
    expect(firstBilledDate('2027-03-15', 'year')).toBe('2027-03-15');
    expect(emptyAgreement('2027-03-15').nextInvoiceDate).toBe('2027-04-01');
    // von Hand mitten im Monat gesetzt: Periode bis Monatsende, danach ab dem 1.
    expect(duePeriods({ interval: 'month', endDate: null, nextInvoiceDate: '2027-01-31', autoInvoice: true }, '2027-01-15')).toEqual([{ from: '2027-01-31', to: '2027-01-31', next: '2027-02-01' }]);
  });
});

describe('Verträge: Prüfung und Nummer', () => {
  it('verlangt Bezeichnung und Kunde', () => {
    const fields = agreementIssues(emptyAgreement('2027-01-01')).map((x) => x.field);
    expect(fields).toEqual(['title', 'contactId', 'positions.0.articleId']);
    expect(emptyAgreement('2027-01-01')).toMatchObject({ freeMonths: 1, discountPercent: 0 });
    expect(agreementIssues({ ...emptyAgreement('2027-01-01'), title: 'X', contactId: 'c', interval: 'year', freeMonths: 1, discountPercent: 10, positions: [pos()] }).map((x) => x.field)).toEqual(['discountPercent']);
  });

  it('Nummer VT-JJ-NNNN', () => {
    expect(formatAgreementNumber(7, 2026)).toBe('VT-26-0007');
  });
});

describe('Verträge: mehrere Artikel', () => {
  const year = { title: 'IT-Betreuung', number: 'VT-26-0007', interval: 'year' as const, freeMonths: 0, discountPercent: 10 };
  const period = { from: '2027-01-01', to: '2027-12-31' };
  const positions = [pos({ id: 'p1', title: 'Hauswartung', articleId: 'a1', quantity: 2, monthlyPrice: 33.35 }), pos({ id: 'p2', title: 'Hosting', articleId: 'a2', quantity: 1.5, monthlyPrice: 19.95 }), pos({ id: 'p3', title: 'Fachliteratur', articleId: 'a3', monthlyPrice: 12.35, vatPercent: 2.6 })];

  it('Betrag je Periode = Netto der Rechnung (Rundung je Position), MWST je Position mit verschiedenen Sätzen', () => {
    const rows = agreementReceiptPositions({ ...year, positions }, period, (id) => (id === 'a2' ? 3.8 : null));
    expect(rows.map((r) => [r.title, r.quantity, r.unitPrice, r.discountPercent, r.vatPercent])).toEqual([
      ['Hauswartung · Jahresabo Januar bis Dezember 2027 (12 Monate, 10 % Rabatt)', 2, 400.2, 10, 8.1],
      ['Hosting · Jahresabo Januar bis Dezember 2027 (12 Monate, 10 % Rabatt)', 1.5, 239.4, 10, 3.8],
      ['Fachliteratur · Jahresabo Januar bis Dezember 2027 (12 Monate, 10 % Rabatt)', 1, 148.2, 10, 2.6],
    ]);
    const t = receiptTotals({ positions: rows, partialPayments: [], currency: 'CHF' });
    // 720.36 + 323.19 + 133.38
    expect(t.net).toBe(1176.93);
    expect(t.vatLines.map((l) => l.rate)).toEqual([8.1, 3.8, 2.6]);
    expect(agreementPeriodAmount({ ...year, positions })).toBe(1176.93);
  });

  it('Position ohne eigenen Text trägt die Bezeichnung des Vertrags', () => {
    expect(agreementReceiptPositions({ ...year, interval: 'month', positions: [pos({ title: '' })] }, { from: '2027-01-01', to: '2027-01-31' }, () => null)[0]!.title).toBe('IT-Betreuung · Januar 2027');
  });

  it('Prüfung: mindestens ein Artikel, Menge und Preis je Position', () => {
    const base = { ...emptyAgreement('2027-01-01'), title: 'X', contactId: 'c' };
    expect(agreementIssues({ ...base, positions: [] }).map((x) => x.field)).toEqual(['positions']);
    expect(agreementIssues({ ...base, positions: [pos(), pos({ quantity: 0, monthlyPrice: -1, vatPercent: 120 })] }).map((x) => x.field)).toEqual(['positions.1.quantity', 'positions.1.monthlyPrice', 'positions.1.vatPercent']);
  });
});
