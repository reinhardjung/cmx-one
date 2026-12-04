import { describe, expect, it } from 'vitest';
import { PLATFORM_STALE_MS, shownState, supportGrantIssues } from '@cmx/contracts';

describe('7.2 Plattform-Regeln', () => {
  it('Supportfreigabe: Kennung, nur https-Origin ohne Pfad, Identität, Dienst', () => {
    expect(supportGrantIssues({ managerId: 'partner-1', managerOrigin: 'https://support.example.ch', managerSubject: 'Max', serviceId: 'x' })).toEqual([]);
    const e = supportGrantIssues({ managerId: 'a b', managerOrigin: 'https://support.example.ch/pfad', managerSubject: ' ', serviceId: '' }).map((x) => x.field);
    expect(e).toEqual(['managerId', 'managerOrigin', 'managerSubject', 'serviceId']);
    expect(supportGrantIssues({ managerId: 'p', managerOrigin: 'http://a.ch', managerSubject: 'M', serviceId: 'x' })[0]?.field).toBe('managerOrigin');
  });
  it('alte Prüfergebnisse gelten als veraltet; nie geprüfte und deaktivierte bleiben', () => {
    const now = Date.parse('2026-12-04T10:00:00Z');
    expect(shownState({ state: 'reachable', checkedAt: new Date(now - 60_000).toISOString() }, now)).toBe('reachable');
    expect(shownState({ state: 'reachable', checkedAt: new Date(now - PLATFORM_STALE_MS - 1).toISOString() }, now)).toBe('stale');
    expect(shownState({ state: 'not_configured', checkedAt: null }, now)).toBe('not_configured');
    expect(shownState({ state: 'disabled', checkedAt: new Date(0).toISOString() }, now)).toBe('disabled');
  });
});
