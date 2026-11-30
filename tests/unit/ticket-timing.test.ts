import { formatDuration, ticketTiming } from '@cmx/contracts';
import { describe, expect, it } from 'vitest';

describe('Durchlauf- und Wartezeit (Altversion CMX Projects)', () => {
  it('Montag erstellt, Mittwoch geschlossen: rund zwei Tage Durchlaufzeit, Arbeitszeit getrennt', () => {
    const t = ticketTiming(
      '2026-11-02T08:00:00.000Z',
      [
        { status: 'open', at: '2026-11-02T08:00:00.000Z' },
        { status: 'waiting', at: '2026-11-02T12:00:00.000Z' },
        { status: 'in_progress', at: '2026-11-03T12:00:00.000Z' },
        { status: 'closed', at: '2026-11-04T08:00:00.000Z' },
      ],
      45,
      '2026-11-30T00:00:00.000Z',
    );
    expect(t.elapsedSeconds).toBe(2 * 86400);
    expect(t.waitingSeconds).toBe(86400);
    expect(t.workMinutes).toBe(45);
    expect(t.closedAt).toBe('2026-11-04T08:00:00.000Z');
    expect(formatDuration(t.elapsedSeconds)).toBe('2 T');
  });
  it('offenes, wartendes Ticket läuft bis jetzt; wieder geöffnet zählt weiter', () => {
    const t = ticketTiming('2026-11-01T00:00:00.000Z', [{ status: 'waiting', at: '2026-11-01T06:00:00.000Z' }, { status: 'open', at: '2026-11-01T00:00:00.000Z' }], 0, '2026-11-01T10:30:00.000Z');
    expect(t.history[0]!.status).toBe('open'); // stabil nach Zeit geordnet
    expect(t.closedAt).toBeNull();
    expect(t.elapsedSeconds).toBe(10.5 * 3600);
    expect(t.waitingSeconds).toBe(4.5 * 3600);
    const reopened = ticketTiming('2026-11-01T00:00:00.000Z', [{ status: 'closed', at: '2026-11-01T01:00:00.000Z' }, { status: 'open', at: '2026-11-01T02:00:00.000Z' }], 0, '2026-11-01T03:00:00.000Z');
    expect(reopened.closedAt).toBeNull();
    expect(reopened.elapsedSeconds).toBe(3 * 3600);
  });
  it('Dauer lesbar', () => {
    expect(formatDuration(45 * 60)).toBe('45 Min');
    expect(formatDuration(3 * 3600 + 5 * 60)).toBe('3 Std 5 Min');
    expect(formatDuration(86400 + 3 * 3600)).toBe('1 T 3 Std');
  });
});
