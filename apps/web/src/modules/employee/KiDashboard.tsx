import { ASSISTANT_STATE_TEXT, TICKET_PREP_PART_TEXT } from '@cmx/contracts';
import { Activity, BarChart3, ColumnChart, DonutChart, LayoutDashboard, MessageSquare, PageHeader, PieChart, TileBadge, useFormat } from '@cmx/core';
import type { ReactNode } from 'react';
import { useApp } from '../../app/context';
import { useLoad } from '../../app/hooks';
import { PAGE_TEXT } from '../../app/nav';
import { href, navigate } from '../../app/router';
import { openTile } from '../../app/tile-filters';
import { EmptyBox } from '../dashboard/DashboardParts';
import { statTile, useModuleOverview, type OverviewTileDef } from '../shared/ModuleOverview';
import { EMPLOYEE_ICON, useEmployee } from './avatar';
import { whenText } from './when';

export interface Line {
  key: string;
  title: string;
  detail: string;
  value: ReactNode;
  to?: string;
}
/** Zeilen einer Kachel: Titel und Angabe links, Wert rechts, auf Wunsch mit Link */
export function Lines({ items, empty }: { items: Line[]; empty: string }) {
  if (!items.length) return <EmptyBox>{empty}</EmptyBox>;
  return (
    <ul className="divide-y divide-[var(--t-line)]">
      {items.map((l) => {
        const body = (
          <>
            <span className="min-w-0 flex-1">
              <span className="block font-medium truncate">{l.title}</span>
              <span className="block text-xs text-[var(--muted)] truncate">{l.detail}</span>
            </span>
            <span className="text-xs whitespace-nowrap text-[var(--t-sec)] tabular-nums">{l.value}</span>
          </>
        );
        const cls = 'flex items-center gap-3 py-2 text-sm';
        return (
          <li key={l.key}>
            {l.to ? (
              <a href={l.to} className={`${cls} rounded-lg hover:bg-[var(--default)]`}>
                {body}
              </a>
            ) : (
              <div className={cls}>{body}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
const seconds = (n: number) => (n < 90 ? `${n} s` : `${Math.round(n / 60)} min`);

/** Dashboard im Menü KI (Regel 117): was der KI-Mitarbeiter für dich vorbereitet hat und wie die KI läuft */
export function KiDashboard() {
  const { api } = useApp();
  const fmt = useFormat();
  const who = useEmployee();
  const { value: d, error } = useLoad(() => api.employee.dashboard(), [api]);
  const chats = useLoad(() => api.assistant.list(), [api]);
  const name = who?.name ?? 'Cemi';
  const [yesterday, today] = [d?.days.at(-2)?.prepared ?? 0, d?.days.at(-1)?.prepared ?? 0];
  const total = d ? d.used + d.unused + d.open : 0;
  const prepared = d?.prepared.length ? openTile('tickets', `ids:${d.prepared.map((p) => p.ticketId).join('|')}`) : undefined;
  const mine: OverviewTileDef[] = who?.enabled && who.tickets
    ? [
        statTile('open', 'Offene Freigaben', () => (d ? { value: d.prepared.length, badge: d.prepared.length ? <TileBadge state="warn">Ansehen</TileBadge> : <TileBadge state="ok">Erledigt</TileBadge>, hint: d.prepared.length ? 'warten auf dich' : 'nichts wartet auf dich' } : null), 'orange', prepared),
        statTile('today', 'Heute vorbereitet', () => (d ? { value: today, hint: `Tickets, gestern ${yesterday}`, spark: d.days.map((x) => x.prepared) } : null), 'blue'),
        statTile('used', 'Übernommen', () => (d ? { value: total ? `${d.used} von ${total}` : '–', hint: 'Vorschläge in 14 Tagen' } : null), 'green'),
      ]
    : [];
  const cards: OverviewTileDef[] = who?.enabled && who.tickets
    ? [
        {
          key: 'prepared',
          label: `Von ${name} vorbereitet`,
          icon: EMPLOYEE_ICON[who.avatar],
          color: 'blue',
          hint: 'wartet auf deine Freigabe',
          onOpen: prepared,
          render: () => (d ? <Lines empty="Gerade wartet nichts auf dich." items={d.prepared.slice(0, 6).map((p) => ({ key: p.ticketId, title: p.subject, detail: [p.customer, p.parts.map((x) => TICKET_PREP_PART_TEXT[x]).join(', ')].filter(Boolean).join(' · '), value: whenText(p.preparedAt), to: href(`tickets/${p.ticketId}`, 'tickets') }))} /> : null),
        },
        {
          key: 'result',
          label: 'Was daraus wurde',
          icon: PieChart,
          color: 'violet',
          hint: 'letzte 14 Tage',
          render: () =>
            !d ? null : total ? (
              <DonutChart
                label="Vorschläge"
                center={total}
                sub={total === 1 ? 'Vorschlag' : 'Vorschläge'}
                parts={[
                  { name: 'Übernommen', value: d.used, color: 'fill-ok' },
                  { name: 'Nicht genutzt', value: d.unused, color: 'prev' },
                  { name: 'Offen', value: d.open, color: 'fill-warn', onOpen: prepared },
                ]}
              />
            ) : (
              <EmptyBox>Noch keine Vorschläge.</EmptyBox>
            ),
        },
        {
          key: 'days',
          label: 'Vorschläge je Tag',
          icon: BarChart3,
          color: 'blue',
          hint: 'letzte 14 Tage',
          render: () =>
            d ? (
              <ColumnChart
                label="Vorschläge je Tag"
                labels={d.days.map((x) => `${Number(x.day.slice(8))}.`)}
                titles={d.days.map((x) => fmt.date(x.day))}
                series={[
                  { name: 'Vorbereitet', color: 'now', values: d.days.map((x) => x.prepared) },
                  { name: 'Übernommen', color: 'in', values: d.days.map((x) => x.used) },
                ]}
              />
            ) : null,
        },
      ]
    : [];
  const o = useModuleOverview('ki', [
    ...mine,
    statTile('queue', 'Warteschlange', () => (d ? { value: d.queue, badge: d.queue ? <TileBadge state="neutral">Arbeitet</TileBadge> : <TileBadge state="ok">Frei</TileBadge>, hint: d.queue ? 'Aufträge warten auf die KI' : 'nichts wartet auf die KI' } : null), 'teal'),
    ...cards,
    {
      key: 'chats',
      label: 'Letzte Gespräche',
      icon: MessageSquare,
      color: 'indigo',
      hint: 'mit dem Assistenten',
      onOpen: () => navigate(href('assistant', 'assistant')),
      render: () => (chats.value ? <Lines empty="Noch keine Gespräche." items={chats.value.slice(0, 5).map((c) => ({ key: c.id, title: c.title, detail: ASSISTANT_STATE_TEXT[c.state], value: whenText(c.updatedAt), to: href(`assistant/${c.id}`, 'assistant') }))} /> : null),
    },
    {
      key: 'ai',
      label: 'KI auf deinem Server',
      icon: Activity,
      color: 'violet',
      hint: 'Ollama',
      render: () =>
        !d ? null : !d.configured ? (
          <EmptyBox>Die KI ist nicht eingerichtet.</EmptyBox>
        ) : (
          <Lines
            empty=""
            items={[
              { key: 'model', title: 'Modell', detail: 'freigegeben', value: d.model },
              { key: 'state', title: 'Zustand', detail: d.checkedAt ? `zuletzt geprüft ${whenText(d.checkedAt)}` : '', value: d.reachable ? 'erreichbar' : 'nicht erreichbar' },
              { key: 'avg', title: 'Dauer je Ticket', detail: 'Mittel der letzten 14 Tage', value: d.avgSeconds == null ? '–' : seconds(d.avgSeconds) },
              { key: 'last', title: 'Letzter Lauf', detail: `von ${name}`, value: d.lastRunAt ? whenText(d.lastRunAt) : '–' },
            ]}
          />
        ),
    },
  ]);
  return (
    <div data-testid="page-ki">
      <PageHeader title={PAGE_TEXT.ki!.title} subtitle={`Was ${name} für dich vorbereitet hat und wie die KI läuft.`} icon={LayoutDashboard} iconSlot={o.menu} />
      {error ? <p className="mb-3 text-sm text-[var(--danger)]">{error}</p> : null}
      {o.view}
    </div>
  );
}
