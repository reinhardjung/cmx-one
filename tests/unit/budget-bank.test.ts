import { autoBudgetBookings, budgetBankView, budgetBookingIssues, budgetMonth, emptyBudgetItem, suggestBudget, type BudgetBankTransaction, type BudgetBooking, type BudgetItem, type BudgetSuggestContext } from '@cmx/contracts';
import { describe, expect, it } from 'vitest';

/** Bankbuchungen im Budget (Regel 115); alle Namen, Konten und Beträge sind erfunden */
const TODAY = '2026-12-20';
let n = 0;
const item = (o: Partial<BudgetItem>): BudgetItem => ({ id: `b${++n}`, version: 1, createdAt: `2026-01-01T00:00:${String(n % 60).padStart(2, '0')}Z`, updatedAt: '', createdBy: null, updatedBy: null, deletedAt: null, archived: false, ...emptyBudgetItem('2026-01-01'), title: `Posten ${n}`, amount: 2400, source: 'none', ...o }) as BudgetItem;
const tx = (bookingDate: string, amount: number, o: Partial<BudgetBankTransaction> = {}): BudgetBankTransaction => ({ id: `t${++n}`, bankAccountId: 'k1', bookingDate, amount, currency: 'CHF', counterparty: 'Immo Muster AG', counterpartyIban: '', contactId: null, reversalOfId: null, allocations: [], booking: null, ...o });
const receipt = (net: number, o: Record<string, unknown> = {}) =>
  ({
    id: `r${++n}`, deletedAt: null, archived: false, area: 'purchase', type: 'invoice', status: 'sent', currency: 'CHF', contactId: 'c1', vatIncluded: false, manualAmount: null, partialPayments: [], assignedPayments: [], paymentStatus: 'open', receiptDate: '2026-12-02', dueDate: null, paidOn: null,
    positions: [{ id: 'p', kind: 'article', title: 'x', articleId: null, variantId: null, serverId: null, quantity: 1, unitPrice: net, discountPercent: null, vatPercent: 10, note: '' }],
    ...o,
  }) as never;
const to = (t: BudgetBankTransaction, ...shares: [BudgetItem, number][]): BudgetBankTransaction => ({ ...t, booking: { state: 'assigned', origin: 'manual', sourceTransactionId: null, shares: shares.map(([i, amount]) => ({ budgetItemId: i.id, amount })) } });
const whole = (t: BudgetBankTransaction, i: BudgetItem) => to(t, [i, t.amount]);
const month = (items: BudgetItem[], txs: BudgetBankTransaction[], receipts: never[] = [], today = TODAY) => budgetMonth(items, receipts, [], today, 'CHF', budgetBankView(txs, items, receipts, today, 'CHF'));
const ctx = (items: BudgetItem[], transactions: BudgetBankTransaction[], o: Partial<BudgetSuggestContext> = {}): BudgetSuggestContext => ({ items, transactions, receipts: [], ownAccounts: [], currency: 'CHF', ...o });

describe('Ist aus Bankbuchungen (Regel 115)', () => {
  it('ohne Zuordnung bleibt alles wie bisher', () => {
    const items = [item({}), item({ source: 'rest', amount: 800 })];
    expect(month(items, [tx('2026-12-01', -2350)], [receipt(100)])).toEqual(budgetMonth(items, [receipt(100)].map((r) => r), [], TODAY, 'CHF'));
  });

  it('echter Betrag statt Plan; die Buchung zählt im Monat ihrer Fälligkeit', () => {
    const rent = item({});
    expect(month([rent], [whole(tx('2026-12-01', -2350), rent)]).rows[0]).toMatchObject({ actual: 2350, bank: true, state: 'plan', missing: [] });
    // Miete vom 1. Dezember schon am 30. November abgebucht, die vom Januar am 31. Dezember
    const early = [whole(tx('2026-11-30', -2400), rent), whole(tx('2026-12-31', -2400), rent)];
    expect(month([rent], early).rows[0]).toMatchObject({ actual: 2400, missing: [] });
    expect(month([rent], early, [], '2026-12-31').expense.actual).toBe(2400);
    expect(month([rent], early, [], '2027-01-02').expense.actual).toBe(2400);
  });

  it('fehlende Abbuchung: erst wenn der Kontoauszug weit genug reicht, auch für den Vormonat', () => {
    const rent = item({});
    const nov = whole(tx('2026-11-02', -2400), rent);
    expect(month([rent], [nov]).rows[0]).toMatchObject({ actual: 0, state: 'open', forecast: 2400 });
    expect(month([rent], [nov, tx('2026-12-03', -5)]).rows[0]).toMatchObject({ state: 'open' });
    expect(month([rent], [nov, tx('2026-12-04', -5)]).rows[0]).toMatchObject({ actual: 0, state: 'missing', missing: ['2026-12-01'] });
    // ein anderes Konto sagt nichts darüber
    expect(month([rent], [nov, tx('2026-12-10', -5, { bankAccountId: 'k2' })]).rows[0]).toMatchObject({ state: 'open' });
    const wages = item({ startDate: '2026-01-30' });
    expect(month([wages], [whole(tx('2026-10-30', -2400), wages), tx('2026-12-05', -5)]).rows[0]).toMatchObject({ missing: ['2026-11-30'], state: 'missing' });
  });

  it('mit Beleg verknüpft zählt nur der Beleg, ohne MWST und beim zugeordneten Posten', () => {
    const rent = item({});
    const rest = item({ source: 'rest', amount: 800 });
    const r = receipt(1000, { id: 'rA', assignedPayments: [{ transactionId: 'tA', date: '2026-12-05', amount: -1100, counterparty: '' }] });
    const paid = tx('2026-12-05', -1100, { id: 'tA', allocations: [{ receiptId: 'rA', amount: -1100 }] });
    expect(month([rent, rest], [paid], [r]).rows.map((x) => x.actual)).toEqual([2400, 1000]);
    const b = month([rent, rest], [whole(paid, rent)], [r]);
    expect(b.rows.map((x) => x.actual)).toEqual([1000, 0]);
    expect(b.expense.actual).toBe(1000);
    // nur ein Teil ist verknüpft: der Rest zählt über die Bank
    expect(month([rent], [whole({ ...paid, amount: -1500 }, rent)], [r]).expense.actual).toBe(1400);
  });

  it('nicht verknüpfter Beleg über denselben Betrag zählt nicht doppelt, egal in welchem Monat', () => {
    const phone = item({ source: 'contacts', contactIds: ['c1'], amount: 100 });
    const pay = whole(tx('2026-12-10', -110), phone);
    expect(month([phone], [pay], [receipt(100)]).expense.actual).toBe(100);
    expect(month([phone], [pay], [receipt(100, { receiptDate: '2026-11-15' })]).expense.actual).toBe(0);
    expect(month([phone], [pay], [receipt(90)]).expense.actual).toBe(200);
    // zwei Zahlungen, ein Beleg: nur eine davon ist der Beleg
    expect(month([phone], [pay, whole(tx('2026-12-12', -110), phone)], [receipt(100)]).expense.actual).toBe(210);
  });

  it('MWST wird herausgerechnet, Sammelzahlung verteilt, Rückzahlung und Rückbuchung abgezogen, Fremdwährung nicht gezählt', () => {
    const it1 = item({ bankVatPercent: 8.1, amount: 1000 });
    const it2 = item({ amount: 500 });
    const both = to(tx('2026-12-01', -1581), [it1, -1081], [it2, -500]);
    expect(month([it1, it2], [both]).rows.map((r) => r.actual)).toEqual([1000, 500]);
    expect(month([it2], [whole(tx('2026-12-01', -500), it2), whole(tx('2026-12-09', 80), it2)]).expense.actual).toBe(420);
    expect(month([it2], [whole(tx('2026-12-01', -500, { currency: 'EUR' }), it2)]).rows[0]).toMatchObject({ actual: 500, bank: false });
    const fee = item({ kind: 'income', amount: 300 });
    const got = whole(tx('2026-12-01', 300), fee);
    expect(month([fee], [got, tx('2026-12-05', -300, { reversalOfId: got.id })]).income.actual).toBe(0);
  });

  it('Umbuchungen zählen nirgends; offene Abbuchungen werden gemeldet', () => {
    const rent = item({});
    const t = tx('2026-12-05', -900);
    const view = budgetBankView([{ ...t, booking: { state: 'transfer', origin: 'manual', sourceTransactionId: null, shares: [] } }, tx('2026-12-06', -40), tx('2026-12-06', 40), tx('2026-12-07', -110)], [rent], [receipt(100)], TODAY, 'CHF');
    expect(view.open.map((x) => x.amount)).toEqual([-40]);
    expect(view.lines).toEqual([]);
  });

  it('Zuordnung zu einem gelöschten oder nicht mehr gültigen Posten verschwindet nicht still', () => {
    const old = item({ endDate: '2026-06-30' });
    const gone = item({ deletedAt: '2026-12-01' });
    expect(month([old, item({ source: 'rest' })], [whole(tx('2026-12-10', -70), old)])).toMatchObject({ unplanned: 70, expense: { actual: 70 } });
    expect(budgetBankView([whole(tx('2026-12-10', -70), gone)], [gone], [], TODAY, 'CHF').open).toHaveLength(1);
  });
});

describe('Vorschläge und automatische Zuordnung', () => {
  const rent = item({ id: 'rent' });
  const oct = whole(tx('2026-10-01', -2400), rent);

  it('gleicher Empfänger und ähnlicher Betrag: automatisch, mit Vorbild; auch rückwirkend und in Folge', () => {
    const nov = tx('2026-11-02', -2400);
    const dec = tx('2026-12-01', -2450, { counterparty: 'IMMO MUSTER AG ' });
    expect(autoBudgetBookings(ctx([rent], [dec, oct, nov])).map((x) => [x.transactionId, x.booking.sourceTransactionId, x.booking.origin])).toEqual([[nov.id, oct.id, 'auto'], [dec.id, nov.id, 'auto']]);
  });

  it('unsicher bleibt Vorschlag: anderer Betrag, zweite Buchung kurz danach, zwei Posten, von Hand entfernt, Gegenrichtung', () => {
    const other = item({ id: 'other' });
    const nov = tx('2026-11-02', -2400);
    const get = (t: BudgetBankTransaction, more: BudgetBankTransaction[] = []) => suggestBudget(t, ctx([rent, other], [oct, t, ...more]));
    expect(get(nov)).toMatchObject({ kind: 'item', budgetItemId: 'rent', sure: true });
    expect(get(tx('2026-11-02', -3000))).toMatchObject({ budgetItemId: 'rent', sure: false });
    expect(get(tx('2026-10-08', -2400))).toMatchObject({ budgetItemId: 'rent', sure: false });
    expect(get(nov, [whole(tx('2026-09-01', -2400), other)])).toMatchObject({ sure: false });
    const removed: BudgetBooking = { state: 'dismissed', origin: 'manual', sourceTransactionId: null, shares: [] };
    expect(get(tx('2026-12-01', -2400), [{ ...nov, booking: removed }])).toMatchObject({ sure: false });
    expect(suggestBudget({ ...nov, booking: removed }, ctx([rent], [oct]))).toBeNull();
    expect(get(tx('2026-11-02', 2400))).toBeNull();
    // andere IBAN = anderer Empfänger, auch bei gleichem Namen
    expect(suggestBudget({ ...nov, counterpartyIban: 'CH1', amount: -99 }, ctx([rent], [{ ...oct, counterpartyIban: 'CH2' }]))).toBeNull();
  });

  it('gibt es einen Beleg über denselben Betrag, wird nie automatisch zugeordnet', () => {
    const r = receipt(2400, { id: 'rB', positions: [], manualAmount: 2400, receiptDate: '2026-11-01' });
    expect(suggestBudget(tx('2026-11-02', -2400), ctx([rent], [oct], { receipts: [r] }))).toMatchObject({ kind: 'receipt', receiptId: 'rB', sure: false });
  });

  it('ohne Vorbild nur Vorschlag, wenn Betrag und Fälligkeit zu genau einem Posten passen', () => {
    const t = tx('2026-12-02', -2400);
    expect(suggestBudget(t, ctx([rent], []))).toMatchObject({ kind: 'item', budgetItemId: 'rent', sure: false });
    expect(suggestBudget(t, ctx([rent, item({})], []))).toBeNull();
    expect(suggestBudget(tx('2026-12-15', -2400), ctx([rent], []))).toBeNull();
  });

  it('Umbuchung: eigene IBAN sicher, Gegenbuchung auf anderem Konto nur Vorschlag', () => {
    const own = [{ id: 'k1', iban: 'CH11' }, { id: 'k2', iban: 'CH22' }];
    expect(suggestBudget(tx('2026-12-02', -500, { counterpartyIban: 'CH22' }), ctx([rent], [], { ownAccounts: own }))).toMatchObject({ kind: 'transfer', sure: true });
    const out = tx('2026-12-02', -500);
    const back = tx('2026-12-03', 500, { bankAccountId: 'k2' });
    expect(suggestBudget(out, ctx([rent], [out, back], { ownAccounts: own }))).toMatchObject({ kind: 'transfer', sure: false });
  });

  it('grosse Kontoauszüge bleiben schnell', () => {
    const many = Array.from({ length: 20_000 }, (_, i) => tx(`2026-${String((i % 12) + 1).padStart(2, '0')}-10`, -(i % 900) - 1, { counterparty: `Partei ${i % 3000}` }));
    const t0 = performance.now();
    autoBudgetBookings(ctx([rent], [oct, ...many]));
    expect(performance.now() - t0).toBeLessThan(5000);
  });

  it('Prüfung von Hand: Vorzeichen, Summe, Währung, doppelte und unbekannte Posten', () => {
    const check = (shares: [string, number][], t = { amount: -100, currency: 'CHF' }) => budgetBookingIssues({ state: 'assigned', shares: shares.map(([budgetItemId, amount]) => ({ budgetItemId, amount })) }, t, [rent, item({ id: 'x2' })], 'CHF').length;
    expect(check([['rent', -60], ['x2', -40]])).toBe(0);
    for (const bad of [[], [['rent', 100]], [['rent', -101]], [['rent', -10], ['rent', -10]], [['weg', -10]], [['rent', 0]]] as [string, number][][]) expect(check(bad)).toBe(1);
    expect(check([['rent', -100]], { amount: -100, currency: 'EUR' })).toBe(1);
  });
});
