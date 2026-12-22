import { dayGreeting, zurichParts, type DayItem, type DayKind, type DayTone } from '@cmx/contracts';
import { CalendarDays, CircleAlert, cx, FileText, type LucideIcon, Receipt, Ticket, TileCard } from '@cmx/core';
import { DashGrid, DashTile } from '../../app/dashboard-config';
import { useApp } from '../../app/context';
import { useLoad } from '../../app/hooks';
import { href } from '../../app/router';
import { EMPLOYEE_ICON, useEmployee } from './avatar';
import { whenText } from './when';

const TONE: Record<DayTone, string> = {
  crit: 'text-[var(--t-crit)] bg-[var(--t-crit-bg)]',
  warn: 'text-[var(--t-warn)] bg-[var(--t-warn-bg)]',
  now: 'text-[var(--t-now)] bg-[color-mix(in_srgb,var(--t-now)_12%,transparent)]',
};
const ICON: Record<DayKind, LucideIcon> = { server: CircleAlert, ticket: Ticket, appointment: CalendarDays, receipt: Receipt, agreement: FileText };
const TARGET: Record<DayKind, [path: string, module: string]> = { server: ['servers', 'server'], ticket: ['tickets', 'tickets'], appointment: ['appointments', 'projects'], receipt: ['receipts', 'business'], agreement: ['agreements', 'business'] };

/** Tagesüberblick (Regel 117): die Zeilen rechnet CMX beim Öffnen, der Satz davor stammt vom KI-Mitarbeiter. */
export function DayTile() {
  const who = useEmployee();
  if (!who?.enabled || !who.dayOverview) return null;
  return (
    <DashGrid gap={20} className="mb-5" testId="day-overview">
      <DashTile id="panel-day" label="Tagesüberblick" kind="list">
        <DayCard name={who.name} icon={EMPLOYEE_ICON[who.avatar]} />
      </DashTile>
    </DashGrid>
  );
}

function DayCard({ name, icon }: { name: string; icon: LucideIcon }) {
  const { api } = useApp();
  const { value, status, error } = useLoad(() => api.employee.day(), [api]);
  const hint = `${name}, KI-Mitarbeiter${value ? ` · Stand ${whenText(value.at)}` : ''}`;
  return (
    <TileCard title="Tagesüberblick" hint={hint} icon={icon} color="blue" testId="tile-day">
      {status === 'loading' ? (
        <p className="text-sm text-[var(--muted)]">Wird geladen …</p>
      ) : !value ? (
        <p className="text-sm text-[var(--danger)]">{error}</p>
      ) : (
        <>
          <p className="text-sm mb-2" data-testid="day-intro">
            {dayGreeting(zurichParts(value.at).time)} {value.items.length ? value.intro : 'Heute steht nichts Dringendes an.'}
          </p>
          <ul className="grid grid-cols-1 lg:grid-cols-2 gap-x-8 [&>li]:min-w-0">
            {value.items.map((i, n) => (
              <DayRow key={i.key} item={i} last={n === value.items.length - 1} lastRow={value.items.length % 2 === 0 && n === value.items.length - 2} />
            ))}
          </ul>
        </>
      )}
    </TileCard>
  );
}

function DayRow({ item: i, last, lastRow }: { item: DayItem; last: boolean; lastRow: boolean }) {
  const Icon = ICON[i.kind];
  const [path, module] = TARGET[i.kind];
  return (
    <li className={cx('border-b border-[var(--t-line)]', last && 'border-b-0', lastRow && 'lg:border-b-0')} data-testid={`day-${i.kind}`} data-tone={i.tone}>
      <a href={href(`${path}/${i.id}`, module)} className="flex items-center gap-3 py-2 rounded-lg hover:bg-[var(--default)]">
        <span className={cx('grid size-8 place-items-center rounded-lg shrink-0', TONE[i.tone])} aria-hidden>
          <Icon size={17} />
        </span>
        <span className="min-w-0 flex-1">
          <strong className="block truncate text-sm font-semibold">{i.title}</strong>
          <span className="block truncate text-xs text-[var(--muted)]">{i.detail}</span>
        </span>
        <span className="text-xs tabular-nums whitespace-nowrap text-[var(--t-sec)]">{i.value}</span>
      </a>
    </li>
  );
}
