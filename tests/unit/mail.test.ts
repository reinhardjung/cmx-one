import { describe, expect, it } from 'vitest';
import { localToUtc, mailSettingsIssues, nextOccurrence, ruleIssues, sendIssues, todayIn, type DeliveryRuleInput, type SendReceiptCommand } from '@cmx/contracts';

const rule = (p: Partial<DeliveryRuleInput> = {}) => ({ frequency: 'monthly' as const, startDate: '2026-01-31', endDate: null, sendTime: '09:00', timezone: 'Europe/Zurich', ...p });

describe('E-Mail-Versand: Termine (Altversion Versandplan)', () => {
  it('lokale Zeit in der Zone → UTC (Winter/Sommer)', () => {
    expect(localToUtc('2026-01-15', '09:00', 'Europe/Zurich')!.toISOString()).toBe('2026-01-15T08:00:00.000Z');
    expect(localToUtc('2026-07-15', '09:00', 'Europe/Zurich')!.toISOString()).toBe('2026-07-15T07:00:00.000Z');
    expect(localToUtc('2026-07-15', '09:00', 'America/New_York')!.toISOString()).toBe('2026-07-15T13:00:00.000Z');
  });
  it('nicht existierende Uhrzeit bei der Zeitumstellung: strikt abgelehnt, im Plan nach vorne verschoben', () => {
    expect(localToUtc('2026-03-29', '02:30', 'Europe/Zurich', true)).toBeNull();
    expect(localToUtc('2026-03-29', '02:30', 'Europe/Zurich')!.toISOString()).toBe('2026-03-29T01:30:00.000Z');
  });
  it('monatlich: Monatsende bleibt am ursprünglichen Tag verankert', () => {
    const r = rule();
    const a = nextOccurrence(r, new Date('2026-01-31T09:00:00Z'))!;
    expect(a.toISOString()).toBe('2026-02-28T08:00:00.000Z');
    const b = nextOccurrence(r, a)!;
    expect(b.toISOString()).toBe('2026-03-31T07:00:00.000Z');
  });
  it('verpasste Termine werden übersprungen (nur der nächste künftige)', () => {
    const r = rule({ frequency: 'daily', startDate: '2026-01-01' });
    expect(nextOccurrence(r, new Date('2026-06-10T12:00:00Z'))!.toISOString()).toBe('2026-06-11T07:00:00.000Z');
  });
  it('wöchentlich, vierteljährlich, jährlich und Ende', () => {
    expect(nextOccurrence(rule({ frequency: 'weekly', startDate: '2026-01-05' }), new Date('2026-01-05T09:00:00Z'))!.toISOString()).toBe('2026-01-12T08:00:00.000Z');
    expect(nextOccurrence(rule({ frequency: 'quarterly', startDate: '2026-01-15' }), new Date('2026-01-16T00:00:00Z'))!.toISOString()).toBe('2026-04-15T07:00:00.000Z');
    expect(nextOccurrence(rule({ frequency: 'yearly', startDate: '2024-02-29' }), new Date('2024-03-01T00:00:00Z'))!.toISOString()).toBe('2025-02-28T08:00:00.000Z');
    expect(nextOccurrence(rule({ frequency: 'daily', startDate: '2026-01-01', endDate: '2026-01-03' }), new Date('2026-01-03T09:00:00Z'))).toBeNull();
    expect(nextOccurrence(rule({ frequency: 'never' }), new Date())).toBeNull();
  });
  it('heutiges Datum in der Zone', () => {
    expect(todayIn('Pacific/Auckland', new Date('2026-06-30T13:00:00Z'))).toBe('2026-07-01');
  });
});

describe('E-Mail-Versand: Prüfungen', () => {
  const cmd = (p: Partial<SendReceiptCommand> = {}): SendReceiptCommand => ({
    receiptId: 'r', receiptVersion: 1, requestId: 'a'.repeat(32), to: 'kunde@example.ch', subject: 'Rechnung RE-1', body: 'Hallo', pdf: { name: 'RE-1.pdf', content: 'JVBERi0=' }, attachments: [], confirmed: true, ...p,
  });
  it('gültiger Auftrag', () => expect(sendIssues(cmd())).toEqual([]));
  it('Header-Injection, fehlende Bestätigung, ungültiger Empfänger', () => {
    const f = (c: SendReceiptCommand) => sendIssues(c).map((e) => e.field);
    expect(f(cmd({ subject: 'x\r\nBcc: a@b.ch' }))).toContain('subject');
    expect(f(cmd({ to: 'a@b.ch, c@d.ch' }))).toContain('to');
    expect(f(cmd({ to: 'Name <a@b.ch>' }))).toContain('to');
    expect(f(cmd({ confirmed: false }))).toContain('confirmed');
    expect(f(cmd({ requestId: 'x' }))).toContain('requestId');
    expect(f(cmd({ pdf: { name: '../x.pdf', content: 'JVBERi0=' } }))).toContain('pdf');
  });
  it('Anhänge: höchstens zehn und zusammen 8 MiB', () => {
    const a = { name: 'a.txt', mime: 'text/plain', content: 'QQ==' };
    expect(sendIssues(cmd({ attachments: Array(11).fill(a) })).map((e) => e.field)).toContain('attachments');
    expect(sendIssues(cmd({ attachments: [{ ...a, content: 'A'.repeat(Math.ceil((8 * 1024 * 1024 + 10) / 3) * 4) }] })).map((e) => e.field)).toContain('attachments');
  });
  it('Termin in nicht existierender lokaler Zeit wird abgelehnt', () => {
    expect(sendIssues(cmd({ sendLocal: '2026-03-29T02:30', timezone: 'Europe/Zurich' })).map((e) => e.field)).toContain('sendLocal');
    expect(sendIssues(cmd({ sendLocal: '2026-03-29T03:30', timezone: 'Europe/Zurich' }))).toEqual([]);
  });
  it('Einstellungen und Plan', () => {
    const s = { smtpHost: 'mail.example.ch', smtpPort: 587, smtpTls: 'starttls' as const, fromAddress: 'info@example.ch', fromName: 'Beispiel', smtpUser: 'info', timezone: 'Europe/Zurich', expectedVersion: 0 };
    expect(mailSettingsIssues(s)).toEqual([]);
    expect(mailSettingsIssues({ ...s, smtpHost: 'mail example', smtpPort: 0, timezone: 'Mars/Olymp' }).map((e) => e.field)).toEqual(['smtpHost', 'smtpPort', 'timezone']);
    const r = { ...rule(), receiptVersion: 1, to: 'a@b.ch', subject: 'S', body: 'B', pdf: { name: 'a.pdf', content: 'JVBERi0=' }, attachments: [], confirmed: true, expectedVersion: 0 };
    expect(ruleIssues(r)).toEqual([]);
    expect(ruleIssues({ ...r, endDate: '2025-01-01', sendTime: '25:00' }).map((e) => e.field)).toEqual(['endDate', 'sendTime']);
    expect(ruleIssues({ ...r, frequency: 'never', to: '', confirmed: false })).toEqual([]);
  });
});
