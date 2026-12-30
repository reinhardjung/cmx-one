/**
 * Business-Dashboard (Regel 112): Kennzahlen mit Vergleich zum Vorjahr und Diagramme. Die Berechnungen liegen in
 * @cmx/contracts (business-dashboard.ts). Umsatz, Ausgaben und Gewinn ohne MWST, nur in der Standardwährung.
 */
import { regionNumber, businessCharts, businessFigures, businessHints, changePercent, contactListName, expectedFlows, invoicesByAge, largestOpen, monthRange, newCustomers, openQuotes, receiptTotals, type Agreement, type BudgetBankTransaction, type BudgetItem, type Contact, type PaymentTransaction, type Receipt } from '@cmx/contracts';
import { AlertTriangle, BarChart3, BarList, Bell, CalendarDays, Check, ColumnChart, DonutChart, Download, FileText, formatMoney, List, PieChart, Scale, StatTile, TileBadge, TileCard, todayIso, TrendBadge, TrendingUp, UserPlus, Wallet, X, type LucideIcon, type TileColor } from '@cmx/core';
import type { ReactNode } from 'react';
import { useApp, useCan } from '../../app/context';
import { DashboardScope, DashGrid, DashTile } from '../../app/dashboard-config';
import { href, navigate } from '../../app/router';
import { openTile, span } from '../../app/tile-filters';
import { listAll } from '../projects/boards';
import { useSharedLoad } from '../shared/ModuleOverview';
import { BudgetTiles } from './BudgetTiles';
import { EmptyBox } from './DashboardParts';

const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const short = (m: number) => MONTHS[m]!.slice(0, 3);
const whole = (v: number) => regionNumber(Math.round(v));

interface Data {
  receipts: Receipt[];
  tx: PaymentTransaction[];
  contacts: Contact[];
  agreements: Agreement[];
  budget: BudgetItem[];
  bank: BudgetBankTransaction[];
}

/** Grosse Beträge in Tausend, damit die Achse lesbar bleibt */
function scaled(series: number[][], currency: string) {
  const by = Math.max(...series.flat().map(Math.abs)) >= 10_000 ? 1000 : 1;
  return { unit: by === 1000 ? `in Tausend ${currency}` : `in ${currency}`, of: (xs: number[]) => xs.map((x) => x / by), format: (v: number) => formatMoney(v * by, currency) };
}

function Vs({ now, before, goodUp }: { now: number; before: number; goodUp?: boolean }) {
  const p = changePercent(now, before);
  return p == null ? null : <TrendBadge delta={p} unit=" %" goodUp={goodUp} />;
}

const HINT: Record<'ok' | 'warn' | 'crit', LucideIcon> = { ok: Check, warn: AlertTriangle, crit: X };
export function StateRow({ state, title, detail, right, onOpen }: { state: 'ok' | 'warn' | 'crit'; title: string; detail?: string; right?: ReactNode; onOpen?: () => void }) {
  const Icon = HINT[state];
  const body = (
    <>
      <span className="cmx-tile-badge !size-[26px] !p-0 justify-center shrink-0" data-state={state}>
        <Icon size={15} strokeWidth={2.6} aria-hidden />
        <span className="sr-only">{state === 'ok' ? 'In Ordnung' : state === 'warn' ? 'Achtung' : 'Kritisch'}</span>
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13.5px] font-medium">{title}</span>
        {detail ? <span className="block truncate text-xs text-[var(--t-dim)]">{detail}</span> : null}
      </span>
      {right != null ? <span className="shrink-0 text-[13px] font-semibold tabular-nums">{right}</span> : null}
    </>
  );
  return (
    <li className="border-t border-[var(--t-line)] first:border-t-0">
      {onOpen ? (
        <button type="button" data-entry="" className="flex w-full items-center gap-2.5 py-2 text-left" onClick={onOpen}>
          {body}
        </button>
      ) : (
        <span className="flex items-center gap-2.5 py-2">{body}</span>
      )}
    </li>
  );
}

export function BusinessTiles({ mod }: { mod: string }) {
  const { api, settings } = useApp();
  const can = useCan();
  const today = todayIso();
  const load = useSharedLoad(
    'dash-business',
    async (): Promise<Data> => ({
      receipts: await listAll(api.receipts, {}),
      tx: can('payments.read') ? await listAll(api.transactions, {}) : [],
      contacts: can('contacts.read') ? await listAll(api.contacts, {}) : [],
      agreements: await listAll(api.agreements, {}),
      budget: can('budget.read') ? await listAll(api.budgetItems, {}) : [],
      bank: can('budget.read') && can('payments.read') ? await api.budgetBookings.list() : [],
    }),
    [api],
  );
  if (!can('receipts.read')) return null;
  const v = load.value;
  const cur = settings.defaultCurrency || 'CHF';
  const month = MONTHS[Number(today.slice(5, 7)) - 1]!;
  const year = today.slice(0, 4);
  const before = String(Number(year) - 1);
  const soFar = span(`${today.slice(0, 7)}-01`, today);
  const wholeYear = (y: string) => span(`${y}-01-01`, `${y}-12-31`);
  const oneMonth = (y: string, i: number) => span(...monthRange(`${y}-${String(i + 1).padStart(2, '0')}-01`));
  const booked = (area: 'sales' | 'purchase' | 'both', range: string) => openTile('receipts', `booked:${area}:${cur}:${range}`);
  const openReceipt = (r: Receipt) => navigate(href(`receipts/${r.id}`, 'business'));
  const who = (id: string | null) => {
    const c = id ? v?.contacts.find((x) => x.id === id) : undefined;
    return c ? contactListName(c) : 'Ohne Kontakt';
  };
  const tile = (key: string, label: string, kind: 'stat' | 'list', node: ReactNode) => (
    <DashboardScope key={key} id={`${mod}:${key}`} label={label}>
      <DashTile id="summary" label={label} kind={kind}>
        {node}
      </DashTile>
    </DashboardScope>
  );
  const chart = (key: string, title: string, icon: LucideIcon, color: TileColor, hint: string, onOpen: () => void, body: () => ReactNode) =>
    tile(
      key,
      title,
      'list',
      <TileCard title={title} icon={icon} color={color} hint={hint} onOpen={onOpen} testId={key}>
        {load.status === 'error' ? <EmptyBox>Derzeit nicht verfügbar: {load.error}</EmptyBox> : v ? body() : <p className="text-sm text-[var(--t-dim)]">Wird geladen …</p>}
      </TileCard>,
    );

  const c = v ? businessCharts(v.receipts, today, cur) : null;
  const f = v ? businessFigures(v.receipts, v.tx, today) : null;
  const quotes = v ? openQuotes(v.receipts, today) : null;
  const custom = v ? newCustomers(v.contacts, today) : null;
  const sumIn = (rs: { currency: string; amount: number }[]) => rs.map((x) => formatMoney(x.amount, x.currency)).join(' · ');
  const sub = `${month} bis heute, ${cur}`;
  const vs = 'gegen Vorjahr';
  const noVs = 'kein Vergleich zum Vorjahr';
  const yearScale = c ? scaled([c.current.income, c.current.expenses], cur) : null;
  const vsScale = c ? scaled([c.current.income, c.previous.income], cur) : null;
  const flows = v ? expectedFlows(v.receipts, v.agreements, today, cur) : null;
  const flowScale = flows ? scaled([flows.incoming, flows.outgoing], cur) : null;
  const labels = MONTHS.map((_, i) => short(i));
  const flowLabels = flows ? ['Überfällig', ...flows.months.map((m) => short(Number(m.slice(5)) - 1))] : [];
  return (
    <>
      <DashGrid className="mb-4" testId="finance-tiles">
        {tile('kpi-income', 'Umsatz', 'stat', <StatTile testId="kpi-income" label="Umsatz" icon={TrendingUp} color="green" sub={sub} value={c ? whole(c.month.income) : '…'} badge={c ? <Vs now={c.month.income} before={c.monthBefore.income} /> : null} hint={c ? (c.monthBefore.income > 0 ? vs : noVs) : null} spark={c?.trail.income} onPress={booked('sales', soFar)} />)}
        {tile('kpi-expenses', 'Ausgaben', 'stat', <StatTile testId="kpi-expenses" label="Ausgaben" icon={Download} color="orange" sub={sub} value={c ? whole(c.month.expenses) : '…'} badge={c ? <Vs now={c.month.expenses} before={c.monthBefore.expenses} goodUp={false} /> : null} hint={c ? (c.monthBefore.expenses > 0 ? vs : noVs) : null} spark={c?.trail.expenses} onPress={booked('purchase', soFar)} />)}
        {tile('kpi-profit', 'Gewinn', 'stat', <StatTile testId="kpi-profit" label="Gewinn" icon={Scale} color="blue" sub={sub} value={c ? whole(c.month.profit) : '…'} badge={c ? <Vs now={c.month.profit} before={c.monthBefore.profit} /> : null} hint={c ? (c.monthBefore.profit > 0 ? vs : noVs) : null} spark={c?.trail.income.map((x, i) => x - c.trail.expenses[i]!)} onPress={booked('both', soFar)} />)}
        {tile(
          'fin-open',
          'Offene Rechnungen',
          'stat',
          <StatTile
            testId="fin-open"
            label="Offene Rechnungen"
            icon={Wallet}
            color="violet"
            sub={f ? <span data-testid="fin-open-amount">{sumIn(f.open.amount) || formatMoney(0, cur)}</span> : ' '}
            value={<span data-testid="fin-open-count">{f ? f.open.count : '…'}</span>}
            badge={f ? f.overdue.count ? <TileBadge state="crit">{f.overdue.count} überfällig</TileBadge> : <TileBadge state="ok">Nichts überfällig</TileBadge> : null}
            hint={f?.overdue.count ? sumIn(f.overdue.amount) : null}
            onPress={openTile('receipts', 'open')}
          />,
        )}
        {tile('kpi-quotes', 'Offene Offerten', 'stat', <StatTile testId="kpi-quotes" label="Offene Offerten" icon={FileText} color="teal" sub={quotes ? formatMoney(quotes.open.filter((r) => r.currency === cur).reduce((s, r) => s + receiptTotals(r).gross, 0), cur) : ' '} value={quotes ? quotes.open.length : '…'} badge={quotes?.soon.length ? <TileBadge state="warn">{quotes.soon.length === 1 ? '1 läuft bald ab' : `${quotes.soon.length} laufen bald ab`}</TileBadge> : null} hint={quotes && !quotes.soon.length ? 'keine läuft bald ab' : null} onPress={openTile('receipts', 'quotes')} />)}
        {can('contacts.read') ? tile('kpi-customers', 'Neue Kunden', 'stat', <StatTile testId="kpi-customers" label="Neue Kunden" icon={UserPlus} color="pink" sub={`${month} bis heute`} value={custom ? custom.month : '…'} badge={custom && custom.month !== custom.before ? <TrendBadge delta={custom.month - custom.before} /> : null} hint={custom ? (custom.month === custom.before ? 'gleich viele wie im Vormonat' : custom.month > custom.before ? 'mehr als im Vormonat' : 'weniger als im Vormonat') : null} spark={custom?.trail} onPress={openTile('contacts', `since:${soFar}`)} />) : null}
      </DashGrid>
      {v ? <BudgetTiles mod={mod} items={v.budget} bank={v.bank} receipts={v.receipts} agreements={v.agreements} today={today} currency={cur} month={month} /> : null}
      <DashGrid className="mb-4" testId="business-charts">
        {chart('chart-cash', 'Einnahmen und Ausgaben', BarChart3, 'green', `${year}, ${yearScale?.unit ?? cur}, ohne MWST`, booked('both', wholeYear(year)), () => (
          <ColumnChart
            label={`Einnahmen und Ausgaben ${year}`}
            labels={labels}
            titles={MONTHS.map((m) => `${m} ${year}`)}
            mirror
            format={yearScale!.format}
            onOpen={(at, s) => booked(s ? 'purchase' : 'sales', at == null ? wholeYear(year) : oneMonth(year, at))()}
            series={[
              { name: 'Einnahmen', color: 'in', values: yearScale!.of(c!.current.income) },
              { name: 'Ausgaben', color: 'out', values: yearScale!.of(c!.current.expenses) },
            ]}
          />
        ))}
        {chart('chart-years', 'Umsatz gegen Vorjahr', TrendingUp, 'blue', `je Monat, ${vsScale?.unit ?? cur}, ohne MWST`, booked('sales', `${wholeYear(year)}|${wholeYear(before)}`), () => (
          <ColumnChart
            label="Umsatz je Monat gegen Vorjahr"
            labels={labels}
            titles={MONTHS}
            format={vsScale!.format}
            onOpen={(at, s) => booked('sales', at == null ? wholeYear(s ? before : year) : oneMonth(s ? before : year, at))()}
            series={[
              { name: year, color: 'now', values: vsScale!.of(c!.current.income) },
              { name: before, color: 'prev', values: vsScale!.of(c!.previous.income) },
            ]}
          />
        ))}
        {chart('chart-age', 'Offene Rechnungen nach Alter', PieChart, 'violet', `Tage seit Fälligkeit, in ${cur}`, openTile('receipts', `open,currency:${cur}`), () => {
          const a = invoicesByAge(v!.receipts, today, cur);
          const total = a.reduce((x, y) => x + y, 0);
          if (!total) return <EmptyBox>Keine offenen Rechnungen.</EmptyBox>;
          const names = ['nicht fällig', '1 bis 30', '31 bis 60', 'über 60'];
          return <DonutChart label="Offene Rechnungen nach Alter" center={whole(total)} sub="offen" parts={a.map((value, i) => ({ name: names[i]!, value, color: (['s1', 's2', 's3', 's4'] as const)[i]!, text: whole(value), onOpen: value ? openTile('receipts', `age:${i}:${cur}`) : undefined }))} />;
        })}
        {chart('chart-expected', 'Erwartete Ein- und Ausgänge', CalendarDays, 'teal', `offene Belege und Verträge, ${flowScale?.unit ?? cur}`, openTile('receipts', `expected:both:all:${cur}`), () => (
          <ColumnChart
            label="Erwartete Ein- und Ausgänge"
            labels={flowLabels}
            format={flowScale!.format}
            onOpen={(at, s) => openTile('receipts', `expected:${s ? 'out' : 'in'}:${at ?? 'all'}:${cur}`)()}
            series={[
              { name: 'Eingänge', color: 'in', values: flowScale!.of(flows!.incoming) },
              { name: 'Ausgänge', color: 'out', values: flowScale!.of(flows!.outgoing) },
            ]}
          />
        ))}
        {chart('biz-hints', 'Hinweise', Bell, 'pink', 'Was heute Aufmerksamkeit braucht', openTile('receipts', 'hints'), () => {
          const open = f!.unassigned.count;
          const hints = businessHints(v!.receipts, today, open ? 5 : 6);
          if (!hints.length && !open) return <EmptyBox>Alles erledigt.</EmptyBox>;
          return (
            <ul>
              {hints.map((h) => (
                <StateRow
                  key={h.key}
                  state={h.state}
                  title={who(h.receipt.contactId)}
                  detail={h.kind === 'overdue' ? `Rechnung seit ${h.days} ${h.days === 1 ? 'Tag' : 'Tagen'} fällig` : h.kind === 'quote' ? (h.days ? `Offerte läuft in ${h.days} ${h.days === 1 ? 'Tag' : 'Tagen'} ab` : 'Offerte läuft heute ab') : 'heute bezahlt'}
                  right={formatMoney(h.amount, h.receipt.currency)}
                  onOpen={() => openReceipt(h.receipt)}
                />
              ))}
              {open ? <StateRow state="warn" title={open === 1 ? '1 Zahlung' : `${open} Zahlungen`} detail="nicht zugeordnet" right={sumIn(f!.unassigned.amount)} onOpen={openTile('transactions', 'unassigned')} /> : null}
            </ul>
          );
        })}
        {chart('biz-largest', 'Grösste offene Posten', List, 'indigo', `Kunden, in ${cur}`, openTile('receipts', `open,currency:${cur}`), () => {
          const top = largestOpen(v!.receipts, cur);
          if (!top.length) return <EmptyBox>Keine offenen Rechnungen.</EmptyBox>;
          return <BarList items={top.map((x) => ({ key: x.contactId ?? '-', name: who(x.contactId), value: x.amount, text: whole(x.amount), onOpen: openTile('receipts', `open,currency:${cur},contact:${x.contactId ?? 'none'}`) }))} />;
        })}
      </DashGrid>
    </>
  );
}
