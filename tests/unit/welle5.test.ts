import { TRASH_RETENTION_DAYS, trashPurgeAt } from '@cmx/contracts';
import { describe, expect, it } from 'vitest';

describe('G33 Papierkorb – Frist', () => {
  it('90 Tage nach dem Löschen, unabhängig von der Sommerzeit (UTC-Rechnung)', () => {
    expect(TRASH_RETENTION_DAYS).toBe(90);
    expect(trashPurgeAt('2026-11-26T09:00:00.000Z')).toBe('2027-02-24T09:00:00.000Z');
    expect(trashPurgeAt('2027-01-15T23:30:00.000Z')).toBe('2027-04-15T23:30:00.000Z');
  });
});
