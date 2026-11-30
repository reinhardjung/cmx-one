import * as fx from '@cmx/fixtures';
import { favoriteLinkIssue } from '@cmx/contracts';
import { describe, expect, it } from 'vitest';
import { recentContacts, upcomingTasks } from '../../apps/web/src/modules/dashboard/OverviewCards';

const t0 = fx.tasks[0]!;
const task = (id: string, dueDate: string | null, status = 'open' as const) => ({ ...t0, id, title: id, dueDate, status, deletedAt: null, archived: false });

describe('Portal-Übersichtskarten (Altversion)', () => {
  it('Nächste Termine: nur offene Aufgaben ab heute, nach Fälligkeit', () => {
    const list = upcomingTasks([task('spät', '2026-12-20'), task('alt', '2026-11-01'), task('früh', '2026-12-01'), task('ohne', null), { ...task('fertig', '2026-12-02'), status: 'done' as const }], '2026-11-30');
    expect(list.map((t) => t.id)).toEqual(['früh', 'spät']);
  });
  it('Aktuelle Kontakte: zuletzt geändert zuerst, ohne Archiv', () => {
    const c0 = fx.contacts[0]!;
    const list = recentContacts([
      { ...c0, id: 'a', updatedAt: '2026-11-01T00:00:00.000Z' },
      { ...c0, id: 'b', updatedAt: '2026-11-20T00:00:00.000Z' },
      { ...c0, id: 'c', updatedAt: '2026-11-25T00:00:00.000Z', archived: true },
    ]);
    expect(list.map((c) => c.id)).toEqual(['b', 'a']);
  });
  it('Lieblinks: nur http(s), Bezeichnung erforderlich', () => {
    expect(favoriteLinkIssue({ title: 'Wiki', url: 'https://wiki.example.invalid' })).toBeNull();
    expect(favoriteLinkIssue({ title: 'X', url: 'javascript:alert(1)' })).toMatch(/http/);
    expect(favoriteLinkIssue({ title: ' ', url: 'https://a.example.invalid' })).toMatch(/Bezeichnung/);
    expect(favoriteLinkIssue({ title: 'X', url: 'kein link' })).toBe('Ungültiger Link.');
  });
});
