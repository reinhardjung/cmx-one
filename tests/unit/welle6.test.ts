import { businessFigures, dueTaskBuckets, projectDeadlines, weekRange } from '@cmx/contracts';
import { describe, expect, it } from 'vitest';
import { listTilesOf, staticEntries } from '../../apps/web/src/modules/dashboard/registry';

const meta = (id: string) => ({ id, version: 1, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', createdBy: null, updatedBy: null, deletedAt: null, archived: false });
const inv = (id: string, o: Record<string, unknown>) =>
  ({ ...meta(id), area: 'sales', type: 'invoice', status: 'sent', currency: 'CHF', positions: [{ id: 'p', kind: 'article', title: 'x', articleId: null, variantId: null, serverId: null, quantity: 1, unitPrice: 100, discountPercent: null, vatPercent: 0, note: '' }], partialPayments: [], assignedPayments: [], paymentStatus: 'open', receiptDate: '2026-11-02', dueDate: '2026-12-02', manualAmount: null, vatIncluded: false, ...o }) as never;

describe('Welle 6: Dashboard-Baum wie CMX One 1.17', () => {
  const e = staticEntries();
  const ids = new Set(e.map((x) => x.id));
  it('enthält Start mit Reitern und Originalkacheln, Server-Modul mit Allgemein/Server/Instanzen', () => {
    for (const id of ['start', 'start:general', 'start:general:panel-attention', 'start:general:panel-stock', 'start:general:panel-ongoing-projects', 'start:servers:metric-ram', 'start:instances:metric-plugins', 'start:contacts:panel-birthdays', 'start:articles:metric-priced', 'start:files:metric-storage', 'start:tickets:metric-with-attachment', 'server:general', 'server:servers:metric-disk', 'business:contacts:summary', 'business:fin-open', 'business:chart-cash', 'server:general:chart-disk', 'server:general:monitoring']) expect(ids, id).toContain(id);
    // Start-Kontakte: Reiter und Listen-Übersicht unter demselben Modul (wie Original)
    expect(e.filter((x) => x.parentId === 'start:contacts').map((x) => x.label)).toEqual(expect.arrayContaining(['Nächste Geburtstage', 'Kontakttermine', 'Infrastruktur']));
  });
  it('jeder Eintrag hängt an einem vorhandenen Elternknoten, IDs passen zum Serverformat', () => {
    for (const x of e) {
      if (x.parentId) expect(ids, x.id).toContain(x.parentId);
      expect(x.id).toMatch(/^[a-zA-Z0-9_.:-]{1,80}$/);
    }
  });
  it('Listen ohne eigene Übersicht zeigen Bestand und Zuletzt geändert', () => {
    expect(listTilesOf('servers').map(([k]) => k)).toEqual(['count', 'recent']);
    expect(listTilesOf('time')).toEqual([]);
  });
});

describe('G09-Kennzahlen', () => {
  it('Woche Montag bis Sonntag', () => expect(weekRange('2026-11-26')).toEqual(['2026-11-23', '2026-11-29']));
  it('offene, überfällige Rechnungen, Umsatz fakturiert/eingegangen, nicht zugeordnete Zahlungen', () => {
    const f = businessFigures(
      [inv('a', {}), inv('b', { dueDate: '2026-11-20', partialPayments: [{ id: 'x', date: '2026-11-10', amount: 40, note: '' }] }), inv('c', { type: 'credit_note', receiptDate: '2026-03-01' }), inv('d', { status: 'cancelled' }), inv('e', { area: 'purchase' })],
      [{ ...meta('t'), bankAccountId: null, bookingDate: '2026-11-05', amount: 250, currency: 'CHF', counterparty: 'X', reference: '', receiptId: null, allocations: [{ id: 'al', receiptId: 'a', amount: 50 }], externalRef: '', camtImportId: null, reversalOfId: null }] as never,
      '2026-11-26',
    );
    expect(f.open).toEqual({ count: 2, amount: [{ currency: 'CHF', amount: 160 }] });
    expect(f.overdue.count).toBe(1);
    expect(f.month.invoiced).toEqual([{ currency: 'CHF', amount: 200 }]);
    expect(f.year.invoiced).toEqual([{ currency: 'CHF', amount: 100 }]);
    expect(f.month.received).toEqual([{ currency: 'CHF', amount: 290 }]);
    expect(f.unassigned).toEqual({ count: 1, amount: [{ currency: 'CHF', amount: 200 }] });
  });
  it('fällige Aufgaben und Projektfälligkeiten', () => {
    const t = (id: string, dueDate: string | null, status = 'open') => ({ ...meta(id), title: id, status, dueDate }) as never;
    const b = dueTaskBuckets([t('alt', '2026-11-20'), t('heute', '2026-11-26'), t('so', '2026-11-29'), t('mo', '2026-11-30'), t('fertig', '2026-11-20', 'done'), t('ohne', null)], '2026-11-26');
    expect([b.overdue, b.today, b.week].map((x) => x.map((y: { id: string }) => y.id))).toEqual([['alt'], ['heute'], ['so']]);
    const p = (id: string, dueDate: string | null, status = 'in_progress') => ({ ...meta(id), name: id, status, dueDate }) as never;
    expect(projectDeadlines([p('b', '2026-12-01'), p('a', '2026-11-01'), p('x', '2026-10-01', 'done'), p('n', null)]).map((x) => x.id)).toEqual(['a', 'b']);
  });
});
