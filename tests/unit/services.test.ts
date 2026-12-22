import { claimIssue, fixedNote, openServices, remainingServices, servicePickIssues, servicePositions, type ReceiptPosition, type TimeEntry, type WorkItem } from '@cmx/contracts';
import { describe, expect, it } from 'vitest';

const meta = { version: 1, createdAt: '', updatedAt: '', createdBy: 'u1', updatedBy: null, deletedAt: null, archived: false };
const time = (id: string, x: Partial<TimeEntry>): TimeEntry => ({ ...meta, id, userId: 'u1', date: '2026-12-01', minutes: 60, description: id, billable: true, rate: 100, taskId: null, ticketId: null, projectId: null, runningSince: null, receiptId: null, targetTitle: '', effectiveProjectId: null, contactId: null, ...x }) as TimeEntry;
const item = (id: string, x: Partial<WorkItem>): WorkItem => ({ ...meta, id, date: '2026-12-01', articleId: null, variantId: null, title: id, quantity: 1, unitId: null, unitPrice: 10, note: '', taskId: null, ticketId: null, projectId: null, receiptId: null, targetTitle: '', effectiveProjectId: null, contactId: null, ...x }) as WorkItem;
const projects = [
  { id: 'pB', name: 'B-Projekt', billingMode: 'effort' as const, fixedPrice: null, billed: 0 },
  { id: 'pA', name: 'A-Projekt', billingMode: 'fixed' as const, fixedPrice: 1000, billed: 250 },
];
const open = (entries: TimeEntry[], items: WorkItem[] = [], fixedProjectIds: string[] = []) => openServices({ entries, items, projects, fixedProjectIds, vatPercent: 8.1, articleVat: (id) => (id === 'buch' ? 2.6 : null), userName: () => 'Toni' });
let n = 0;
const newId = () => `p${++n}`;

describe('Leistungen abrechnen', () => {
  it('Reihenfolge Projekt, Aufgabe, Ticket, ohne Projekt zuletzt; MWST aus dem Artikel', () => {
    const list = open(
      [time('ohne', { ticketId: 't9', targetTitle: 'T9' }), time('ticket', { ticketId: 't1', targetTitle: 'T1', effectiveProjectId: 'pB' }), time('aufgabe', { taskId: 'a1', targetTitle: 'Z', effectiveProjectId: 'pB' })],
      [item('direkt', { projectId: 'pB', effectiveProjectId: 'pB', articleId: 'buch' }), item('extra', { projectId: 'pA', effectiveProjectId: 'pA' })],
      ['pA', 'pB'],
    );
    expect(list.map((s) => s.key)).toEqual(['fixed:pA', 'item:extra', 'item:direkt', 'time:aufgabe', 'time:ticket', 'time:ohne']);
    expect(list.map((s) => s.position.vatPercent)).toEqual([8.1, 8.1, 2.6, 8.1, 8.1, 8.1]);
    expect(list.filter((s) => s.extra).map((s) => s.id)).toEqual(['extra']);
  });

  it('ohne Satz oder Preis nicht verrechenbar, nie mit 0; Satz 0 ist ein Preis', () => {
    const list = open([time('x', { taskId: 'a', rate: null }), time('y', { taskId: 'a', rate: 0 })], [item('z', { taskId: 'a', unitPrice: null })]);
    expect(Object.fromEntries(list.map((s) => [s.id, s.amount]))).toEqual({ x: null, y: 0, z: null });
    expect(servicePickIssues(list, [{ key: 'time:x' }, { key: 'item:z' }])).toHaveLength(2);
    expect(servicePositions(list, list.map((s) => ({ key: s.key })), newId).map((p) => p.timeEntryId)).toEqual(['y']);
  });

  it('Festpreis: Teil- und Schlussrechnung, Rest neben dem ungespeicherten Entwurf', () => {
    const list = open([], [], ['pA']);
    expect(list[0]!.amount).toBe(750);
    const [p] = servicePositions(list, [{ key: 'fixed:pA', amount: 300 }], newId) as [ReceiptPosition];
    expect([p.unitPrice, p.fixedProjectId, p.note]).toEqual([300, 'pA', 'Teilrechnung, vereinbarter Festpreis 1’000.00']);
    const rest = remainingServices(list, [p]);
    expect([rest[0]!.amount, rest[0]!.fixed]).toEqual([450, { price: 1000, billed: 550 }]);
    expect(remainingServices(list, [p, { ...p, unitPrice: 450 }])).toEqual([]);
    expect(servicePickIssues(rest, [{ key: 'fixed:pA', amount: 450.01 }])).toHaveLength(1);
    expect(fixedNote(1000, 550, 450)).toBe('Schlussrechnung, vereinbarter Festpreis 1’000.00, bereits verrechnet 550.00');
    expect(fixedNote(1000, 0, 1000)).toBe('Vereinbarter Festpreis');
  });

  it('im Entwurf bereits übernommene Leistungen stehen nicht mehr zur Wahl', () => {
    const list = open([time('x', { taskId: 'a' }), time('y', { taskId: 'a' })]);
    expect(remainingServices(list, servicePositions(list, [{ key: 'time:x' }], newId)).map((s) => s.id)).toEqual(['y']);
  });

  it('Gründe gegen das Verrechnen', () => {
    const ok = { what: 'Arbeitszeit' as const, deleted: false, billedIn: null, billable: true, running: false, covered: false, contactIds: ['c1', 'org'] };
    expect([claimIssue(ok, 'org'), claimIssue(ok, null), claimIssue({ ...ok, contactIds: [] }, 'c9')]).toEqual([null, null, null]);
    expect(claimIssue(ok, 'c9')).toContain('anderen Kontakt');
    expect(claimIssue({ ...ok, billedIn: 'RE-1' }, null)).toBe('Arbeitszeit ist bereits verrechnet (RE-1).');
    expect(claimIssue(undefined, null)).toBeTruthy();
    for (const bad of [{ deleted: true }, { running: true }, { billable: false }, { covered: true }]) expect(claimIssue({ ...ok, ...bad }, null)).toBeTruthy();
  });
});
