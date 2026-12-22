/** Budget im Business-Dashboard (Regel 114): Plan, Ist und Forecast des laufenden Monats und die Budgetposten dazu */
import { BUDGET_INTERVAL_TEXT, budgetMonth, type Agreement, type BudgetFigures, type BudgetItem, type BudgetState, type Receipt } from '@cmx/contracts';
import { BarList, Clock, Download, Scale, Target, TileBadge, TileCard, TrendingUp, type LucideIcon, type TileColor, type TileState } from '@cmx/core';
import type { ReactNode } from 'react';
import { DashboardScope, DashGrid, DashTile } from '../../app/dashboard-config';
import { href, navigate } from '../../app/router';
import { EmptyBox } from './DashboardParts';

/** Beträge ohne Rappen; `|| 0` verhindert «-0» */
const whole = (v: number) => (Math.round(v) || 0).toLocaleString('de-CH');
const signed = (v: number) => `${Math.round(v) > 0 ? '+' : ''}${whole(v)}`;
const STATE: Record<BudgetState, { state: TileState; text: string; icon?: LucideIcon }> = {
  plan: { state: 'ok', text: 'Im Plan' },
  near: { state: 'warn', text: 'Knapp darüber' },
  over: { state: 'crit', text: 'Über Budget' },
  open: { state: 'neutral', text: 'Noch offen', icon: Clock },
};

function ForecastBadge({ f, moreIsGood }: { f: BudgetFigures; moreIsGood: boolean }) {
  const diff = Math.round(f.forecast - f.plan);
  if (!diff) return <TileBadge state="ok">Forecast im Plan</TileBadge>;
  const good = diff > 0 === moreIsGood;
  return <TileBadge state={good ? 'ok' : 'warn'}>{good ? `Forecast ${diff > 0 ? 'über' : 'unter'} Plan` : `Forecast ${whole(Math.abs(diff))} ${diff > 0 ? 'über' : 'unter'} Plan`}</TileBadge>;
}

export function BudgetTiles({ mod, items, receipts, agreements, today, currency, month }: { mod: string; items: BudgetItem[]; receipts: Receipt[]; agreements: Agreement[]; today: string; currency: string; month: string }) {
  if (!items.some((b) => !b.archived && !b.deletedAt)) return null;
  const b = budgetMonth(items, receipts, agreements, today, currency);
  const rows = b.rows.filter((r) => r.item.kind === 'expense');
  // eine gemeinsame Skala, damit die drei Kacheln vergleichbar sind
  const max = Math.max(1, ...[b.income, b.expense, b.profit].flatMap((f) => [f.plan, f.actual, f.forecast]));
  const tile = (key: string, title: string, icon: LucideIcon, color: TileColor, hint: string, body: ReactNode) => (
    <DashboardScope key={key} id={`${mod}:${key}`} label={title}>
      <DashTile id="summary" label={title} kind="list">
        <TileCard title={title} icon={icon} color={color} hint={hint} testId={key}>
          {body}
        </TileCard>
      </DashTile>
    </DashboardScope>
  );
  const figures = (f: BudgetFigures, moreIsGood: boolean) => (
    <>
      <BarList
        max={max}
        items={[
          { key: 'plan', name: 'Plan', value: f.plan, text: whole(f.plan), color: 'prev' },
          { key: 'actual', name: 'Ist', value: f.actual, text: whole(f.actual), color: 'now' },
          { key: 'forecast', name: 'Forecast', value: f.forecast, text: whole(f.forecast), color: 'in' },
        ]}
      />
      <span className="mt-3 self-start">
        <ForecastBadge f={f} moreIsGood={moreIsGood} />
      </span>
    </>
  );
  const hint = `${month}, in ${currency}`;
  // die Kennzahlen darüber zählen nur Belege; der Unterschied soll nicht wie ein Fehler aussehen
  const extra = rows.some((r) => r.item.source === 'none' && r.actual) ? ', auch ohne Beleg' : '';
  const num = 'py-2.5 px-2 text-right tabular-nums whitespace-nowrap';
  return (
    <>
      <DashGrid className="mb-4" testId="budget-figures">
        {tile('budget-income', 'Einnahmen: Plan und Ist', TrendingUp, 'green', hint, figures(b.income, true))}
        {tile('budget-expense', 'Ausgaben: Plan und Ist', Download, 'orange', hint + extra, figures(b.expense, false))}
        {tile('budget-profit', 'Gewinn: Plan und Ist', Scale, 'blue', hint + extra, figures(b.profit, true))}
      </DashGrid>
      <DashGrid className="mb-4" testId="budget-items">
        {tile(
          'budget-table',
          'Budget und Ist',
          Target,
          'violet',
          `${month}, ${rows.length === 1 ? '1 Posten' : `${rows.length} Posten`}, in ${currency}`,
          <>
            {rows.length ? (
              <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Budget und Ist">
                <table className="w-full sm:min-w-[640px] text-[13.5px]">
                  <thead>
                    <tr className="text-left text-xs text-[var(--t-dim)]">
                      <th className="px-2 pb-2 font-medium">Budgetposten</th>
                      <th className="max-sm:hidden px-2 pb-2 font-medium">Kategorie</th>
                      <th className="max-sm:hidden px-2 pb-2 font-medium">Zahlbar pro</th>
                      <th className="px-2 pb-2 font-medium text-right">Plan</th>
                      <th className="px-2 pb-2 font-medium text-right">Ist</th>
                      <th className="max-sm:hidden px-2 pb-2 font-medium text-right">Differenz</th>
                      <th className="max-sm:hidden px-2 pb-2 font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => {
                      const s = STATE[r.state];
                      const badge = (
                        <TileBadge state={s.state} icon={s.icon}>
                          {s.text}
                        </TileBadge>
                      );
                      return (
                        <tr key={r.item.id} className="border-t border-[var(--t-line)]">
                          <td className="px-2 py-2.5 font-semibold">
                            <button type="button" className="text-left hover:underline" onClick={() => navigate(href(`budget/${r.item.id}`, 'business'))}>
                              {r.item.title}
                            </button>
                            {/* auf dem Handy steht der Status unter der Bezeichnung */}
                            <span className="mt-1 block sm:hidden">{badge}</span>
                          </td>
                          <td className="max-sm:hidden px-2 py-2.5">{r.item.category || '–'}</td>
                          <td className="max-sm:hidden px-2 py-2.5">{BUDGET_INTERVAL_TEXT[r.item.interval]}</td>
                          <td className={num}>{whole(r.plan)}</td>
                          <td className={num}>{whole(r.actual)}</td>
                          <td className={`max-sm:hidden ${num}`}>{signed(r.actual - r.plan)}</td>
                          <td className="max-sm:hidden px-2 py-2.5">{badge}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <EmptyBox>Diesen Monat ist keine geplante Ausgabe fällig.</EmptyBox>
            )}
            {Math.round(b.unplanned) ? <p className="mt-3 px-2 text-xs text-[var(--t-dim)]">Dazu Ausgaben ohne Budgetposten: {whole(b.unplanned)}</p> : null}
          </>,
        )}
      </DashGrid>
    </>
  );
}
