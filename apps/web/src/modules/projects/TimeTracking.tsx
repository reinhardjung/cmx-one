import { lightPreview, formatWorkMinutes, type TimeEntry, type TimeTarget } from '@cmx/contracts';
import {
  Button,
  formatMoney,
  notify,
  Play,
  Receipt as ReceiptIcon,
  SectionCard,
  Square,
  StatusChip,
  SwitchField,
  Tabs,
  StatRow,
  Timer,
  todayIso,
  useFormat,
  type ColumnDef,
} from '@cmx/core';
import { useEffect, useMemo, useState } from 'react';
import { useApp, useCan, useUserName } from '../../app/context';
import { errorMessage, useLoad } from '../../app/hooks';
import { href, navigate, useRoute } from '../../app/router';
import { openBillable, span, tileHere } from '../../app/tile-filters';
import { originParam } from '../shared/backTo';
import { ResourceListPage } from '../shared/ResourceListPage';
import { useTileOpened } from '../shared/useTileFilter';
import { statTile, useSharedLoad, type OverviewTileDef } from '../shared/ModuleOverview';
import { periodRange } from '../payments/Payments';

type Period = Parameters<typeof periodRange>[0];
import { listAll } from './boards';

/** G26 Zeiterfassung: Einträge je Aufgabe, Ticket oder Projekt, Timer, Übernahme offener verrechenbarer Zeit in Belege. */

const targetFilter = (t: TimeTarget): Record<string, string> => ('taskId' in t ? { taskId: t.taskId } : 'ticketId' in t ? { ticketId: t.ticketId } : { effectiveProjectId: t.projectId });
const sameTarget = (x: TimeEntry, t: TimeTarget) => ('taskId' in t ? x.taskId === t.taskId : 'ticketId' in t ? x.ticketId === t.ticketId : x.projectId === t.projectId);
export const amountOf = (x: Pick<TimeEntry, 'minutes' | 'rate'>) => (x.rate === null ? null : Math.round((x.minutes / 60) * x.rate * 100) / 100);

/** „seit 10:05“ und laufende Minuten (aktualisiert jede halbe Minute) */
function useElapsed(since: string | null) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!since) return;
    const t = setInterval(() => tick((x) => x + 1), 30_000);
    return () => clearInterval(t);
  }, [since]);
  if (!since) return null;
  return Math.max(0, Math.floor((Date.now() - new Date(since).getTime()) / 60000));
}

function BillableChip({ x }: { x: TimeEntry }) {
  if (x.runningSince) return <StatusChip tone="warning" dot>läuft</StatusChip>;
  if (x.receiptId) return <StatusChip tone="success">verrechnet</StatusChip>;
  if (x.covered) return <StatusChip tone="neutral">Festpreis</StatusChip>;
  return x.billable ? <StatusChip tone="accent">verrechenbar</StatusChip> : <StatusChip tone="neutral">intern</StatusChip>;
}

/** Filter „Verrechnung“: genau die Zustände des Schilds (der Listentext endet mit „=<Zustand>“) */
const BILLABLE_OPTIONS = ['verrechenbar', 'verrechnet', 'Festpreis', 'intern', 'läuft'].map((l) => ({ value: l, label: l, match: `=${l.toLowerCase()}` }));

/* ======================================================================= Karte in Aufgabe, Ticket, Projekt */

/** Arbeitszeit zu einer Aufgabe, einem Ticket oder Projekt erfassen; zurück geht es zum Ausgangspunkt */
export const newTimeEntryHref = (t: TimeTarget) => href('time/new', 'projects', { ...('taskId' in t ? { task: t.taskId } : 'ticketId' in t ? { ticket: t.ticketId } : { project: t.projectId }), ...originParam() });

export function TimeEntriesCard({ target, canWrite, title = 'Zeiterfassung' }: { target: TimeTarget; canWrite: boolean; title?: string }) {
  const { api } = useApp();
  const fmt = useFormat();
  const userName = useUserName();
  const [k, setK] = useState(0);
  const [busy, setBusy] = useState(false);
  const key = JSON.stringify(target);
  const { value } = useLoad(async () => ({ entries: await listAll(api.timeEntries, targetFilter(target)), running: await api.timeEntries.running() }), [api, key, k]);
  const reload = () => setK((x) => x + 1);
  const entries = useMemo(() => [...(value?.entries ?? [])].sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt)), [value]);
  const running = value?.running && sameTarget(value.running, target) ? value.running : null;
  const elapsed = useElapsed(running?.runningSince ?? null);
  const total = entries.reduce((s, x) => s + x.minutes, 0);
  const open = entries.filter(openBillable);
  const openMinutes = open.reduce((s, x) => s + x.minutes, 0);
  const isProject = 'projectId' in target;

  const openEntry = (id: string) => navigate(href(`time/${id}`, 'projects', originParam()));
  const start = async () => {
    setBusy(true);
    try {
      await api.timeEntries.start(target, '');
      notify.success('Timer gestartet');
      reload();
    } catch (e) {
      notify.error('Timer nicht gestartet', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const stop = async () => {
    if (!running) return;
    setBusy(true);
    try {
      const x = await api.timeEntries.stop(running.id);
      notify.success(`Timer gestoppt – ${formatWorkMinutes(x.minutes)}`);
      reload();
      openEntry(x.id); // Beschreibung und Verrechnung gleich ergänzen
    } catch (e) {
      notify.error('Timer nicht gestoppt', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <SectionCard
      title={title}
      icon={Timer}
      onAdd={canWrite ? () => navigate(newTimeEntryHref(target)) : undefined}
      addLabel="Arbeitszeit erfassen"
      actions={
        canWrite ? (
          running ? (
            <Button size="sm" variant="danger-soft" icon={Square} onPress={stop} isPending={busy} data-testid="time-stop">
              Stopp {elapsed !== null ? formatWorkMinutes(elapsed).replace(' 0', ' ') : ''}
            </Button>
          ) : (
            <Button size="sm" icon={Play} onPress={start} isPending={busy} data-testid="time-start">
              Start
            </Button>
          )
        ) : null
      }
    >
      {!value ? null : entries.length === 0 ? (
        <p className="text-sm text-[var(--muted)]">Noch keine Arbeitszeit erfasst.</p>
      ) : (
        <ul className="divide-y divide-[var(--separator)] -my-1" data-testid="time-entries">
          {entries.slice(0, 6).map((x) => (
            <li key={x.id} data-testid="time-entry">
              <button type="button" data-entry="" className="w-full text-left py-1.5 flex items-start gap-2 text-sm hover:text-[var(--accent)] disabled:hover:text-inherit" onClick={() => openEntry(x.id)}>
                <span className="tabular-nums text-[var(--muted)] w-20 shrink-0">{fmt.date(x.date)}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{lightPreview(x.description) || (isProject && x.targetTitle) || 'Ohne Beschreibung'}</span>
                  <span className="block text-xs text-[var(--muted)] truncate">
                    {userName(x.userId)}
                    {isProject && x.targetTitle && (x.taskId || x.ticketId) ? ` · ${x.targetTitle}` : ''}
                  </span>
                </span>
                <span className="flex flex-col items-end gap-1 shrink-0">
                  <span className="tabular-nums font-medium">{x.runningSince ? '…' : formatWorkMinutes(x.minutes)}</span>
                  <BillableChip x={x} />
                </span>
              </button>
            </li>
          ))}
          {entries.length > 8 ? (
            <li className="pt-1.5 text-sm">
              <a className="text-[var(--accent)] hover:underline" href={href('time', 'projects', isProject ? { project: (target as { projectId: string }).projectId } : {})}>
                Alle {entries.length} Einträge anzeigen
              </a>
            </li>
          ) : null}
        </ul>
      )}
      {entries.length ? (
        <div className="mt-3 pt-2 border-t border-[var(--separator)] flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
          <span className="font-semibold" data-testid="time-total">
            Total {formatWorkMinutes(total)}
          </span>
          {openMinutes ? <span className="text-[var(--muted)]" data-testid="time-open">offen verrechenbar {formatWorkMinutes(openMinutes)}</span> : null}
        </div>
      ) : null}
    </SectionCard>
  );
}

/* ======================================================================= Seite „Zeiterfassung“ */

type Tab = 'all' | 'open' | 'billed' | 'report';

export function TimePage() {
  const { api, session } = useApp();
  const can = useCan();
  const fmt = useFormat();
  const userName = useUserName();
  const route = useRoute();
  const projectParam = route.params.get('project');
  const [tab, setTab] = useState<Tab>('all');
  useTileOpened(() => setTab((t) => (t === 'report' ? 'all' : t)));
  const [mine, setMine] = useState(false);
  const [busy, setBusy] = useState(false);
  const base: Record<string, string> = {
    ...(mine ? { userId: session.user.id } : {}),
    ...(projectParam ? { effectiveProjectId: projectParam } : {}),
    ...(tab === 'open' ? { billable: 'true', billed: 'offen' } : tab === 'billed' ? { billed: 'verrechnet' } : {}),
  };
  const pageOf = (x: TimeEntry) => href(`time/${x.id}`, 'projects', projectParam ? originParam() : {});
  const columns: ColumnDef<TimeEntry>[] = [
    { key: 'date', label: 'Datum', width: 110, primary: true, render: (x) => fmt.date(x.date) },
    { key: 'user', label: 'Person', width: 130, render: (x) => userName(x.userId) },
    {
      key: 'target',
      label: 'Bezug',
      width: 180,
      render: (x) => (
        <a
          className="hover:underline"
          href={x.taskId ? href(`tasks/${x.taskId}`, 'projects') : x.ticketId ? href(`tickets/${x.ticketId}`, 'tickets') : href(`projects/${x.projectId}`, 'projects')}
          onClick={(e) => e.stopPropagation()}
        >
          {x.targetTitle}
        </a>
      ),
    },
    { key: 'description', label: 'Beschreibung', width: 200, render: (x) => <span className="line-clamp-1">{lightPreview(x.description)}</span> },
    { key: 'project', label: 'Projekt', width: 140, render: (x) => x.effectiveProjectId ? <ProjectName id={x.effectiveProjectId} /> : '–' },
    { key: 'minutes', label: 'Dauer', width: 100, render: (x) => <span className="tabular-nums">{x.runningSince ? 'läuft' : formatWorkMinutes(x.minutes)}</span> },
    { key: 'billable', label: 'Verrechnung', width: 120, filter: 'suggest', filterOptions: BILLABLE_OPTIONS, render: (x) => <BillableChip x={x} /> },
    { key: 'rate', label: 'Satz', width: 90, amount: true, defaultVisible: false, filter: 'none', render: (x) => (x.rate === null ? '–' : formatMoney(x.rate)) },
    { key: 'amount', label: 'Betrag', width: 110, amount: true, filter: 'none', render: (x) => <span className="tabular-nums">{amountOf(x) === null ? '–' : formatMoney(amountOf(x))}</span> },
    { key: 'receipt', label: 'Beleg', width: 140, defaultVisible: false, render: (x) => (x.receiptId ? <a className="hover:underline" href={href(`receipts/${x.receiptId}`, 'business')} onClick={(e) => e.stopPropagation()}>Beleg öffnen</a> : '–') },
  ];
  const bill = async (ids: string[], reload: () => void) => {
    setBusy(true);
    try {
      const r = await api.timeEntries.bill(ids, null);
      notify.success(`Rechnung ${r.number} erstellt`);
      reload();
      navigate(href(`receipts/${r.id}`, 'business'));
    } catch (e) {
      notify.error('Nicht übernommen', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <ResourceListPage<TimeEntry>
      backup="timeEntries"
      listKey="time"
      pageKey="time"
      perm="tasks"
      entity="timeEntry"
      overview={() => timeStats(base, `${tab}-${mine}-${projectParam}`)}
      service={api.timeEntries}
      columns={columns}
      rowLabel={(x) => `${fmt.date(x.date)} ${x.targetTitle ?? ''}`}
      rowHref={pageOf}
      onNew={() => navigate(projectParam ? newTimeEntryHref({ projectId: projectParam }) : href('time/new', 'projects'))}
      baseFilters={base}
      reloadKey={`${tab}-${mine}-${projectParam}`}
      defaultSort={{ field: 'date', direction: 'desc' }}
      noDuplicate
      noArchive
      headerActions={
        <span data-testid="filter-only-mine">
          <SwitchField label="Nur meine" checked={mine} onChange={setMine} />
        </span>
      }
      above={(ctx) => (
        <div className="mb-3 -mt-2 space-y-3">
          <Tabs
            label="Zeiteinträge"
            selected={tab}
            onChange={(t) => setTab(t as Tab)}
            tabs={[
              { key: 'all', label: 'Alle' },
              { key: 'open', label: 'Offen verrechenbar' },
              { key: 'billed', label: 'Verrechnet' },
              { key: 'report', label: 'Auswertung' },
            ]}
          />
          {tab === 'report' ? <TimeReport mine={mine} projectId={projectParam} /> : null}
          {tab !== 'report' && ctx.selected.length && can('receipts.write') ? (
            <Button size="sm" icon={ReceiptIcon} onPress={() => bill(ctx.selected, ctx.reload)} isPending={busy} data-testid="time-bill-selected">
              {ctx.selected.length} in Rechnung übernehmen
            </Button>
          ) : null}
        </div>
      )}
      hideToolbar={tab === 'report'}
    />
  );
}

function ProjectName({ id }: { id: string }) {
  const { api } = useApp();
  const { value } = useLoad(() => api.projects.get(id).then((p) => p.name, () => ''), [api, id]);
  return <>{value ?? ''}</>;
}

/** Kennzahlen der Zeiterfassung: je Zahl eine eigene Kachel wie auf allen Dashboards (Entscheid 15.12.2026) */
function timeStats(filters: Record<string, string>, reloadKey: string): OverviewTileDef[] {
  const useEntries = () => {
    const { api } = useApp();
    return useSharedLoad(`time-entries:${reloadKey}:${JSON.stringify(filters)}`, () => listAll(api.timeEntries, filters), [api, reloadKey, JSON.stringify(filters)]).value;
  };
  return [
    statTile('t-count', 'Einträge', () => { const v = useEntries(); return v ? { value: v.length, testId: 'time-sum-count' } : null; }, undefined, tileHere('all')),
    statTile('t-total', 'Erfasst', () => { const v = useEntries(); return v ? { value: formatWorkMinutes(v.reduce((s, x) => s + x.minutes, 0)), testId: 'time-sum-total' } : null; }, undefined, tileHere('all')),
    statTile('t-billable', 'Verrechenbar', () => { const v = useEntries(); return v ? { value: formatWorkMinutes(v.filter((x) => x.billable).reduce((s, x) => s + x.minutes, 0)) } : null; }, undefined, tileHere('billable')),
    statTile('t-open', 'Offen verrechenbar', () => {
      const v = useEntries();
      const open = v ? v.filter(openBillable) : [];
      return v ? { value: formatWorkMinutes(open.reduce((s, x) => s + x.minutes, 0)), hint: formatMoney(open.reduce((s, x) => s + (amountOf(x) ?? 0), 0)), testId: 'time-sum-open' } : null;
    }, undefined, tileHere('open')),
  ];
}

const PERIODS: { key: Period; label: string }[] = [
  { key: 'month', label: 'Dieser Monat' },
  { key: 'last_month', label: 'Letzter Monat' },
  { key: 'year', label: 'Dieses Jahr' },
  { key: 'last_year', label: 'Letztes Jahr' },
];

/** Auswertung: Summen je Projekt und je Person im Zeitraum */
function TimeReport({ mine, projectId }: { mine: boolean; projectId: string | null }) {
  const { api, session } = useApp();
  const userName = useUserName();
  const [period, setPeriod] = useState<Period>('month');
  const [from, to] = periodRange(period, todayIso());
  const range = { from, to };
  const { value } = useLoad(async () => {
    const [entries, projects] = await Promise.all([listAll(api.timeEntries, { ...(mine ? { userId: session.user.id } : {}), ...(projectId ? { effectiveProjectId: projectId } : {}) }), listAll(api.projects, {})]);
    return { entries, projects };
  }, [api, mine, projectId]);
  if (!value) return <p className="text-sm text-[var(--muted)]">Wird geladen …</p>;
  const inRange = value.entries.filter((x) => x.date >= range.from && x.date <= range.to);
  const group = (key: (x: TimeEntry) => string) => {
    const m = new Map<string, { minutes: number; billable: number; amount: number }>();
    for (const x of inRange) {
      const g = m.get(key(x)) ?? { minutes: 0, billable: 0, amount: 0 };
      g.minutes += x.minutes;
      if (x.billable) (g.billable += x.minutes), (g.amount += amountOf(x) ?? 0);
      m.set(key(x), g);
    }
    return [...m.entries()].sort((a, b) => b[1].minutes - a[1].minutes);
  };
  const projectName = (id: string) => value.projects.find((p) => p.id === id)?.name ?? 'Ohne Projekt';
  const table = (title: string, rows: [string, { minutes: number; billable: number; amount: number }][], label: (k: string) => string, testId: string) => (
    <div className="cmx-card p-4 min-w-0">
      <h3 className="font-semibold mb-2">{title}</h3>
      {rows.length ? (
        <table className="w-full text-sm" data-testid={testId}>
          <thead>
            <tr className="text-left text-xs text-[var(--muted)]">
              <th className="font-medium pb-1">{title.replace('Je ', '')}</th>
              <th className="font-medium pb-1 text-right">Erfasst</th>
              <th className="font-medium pb-1 text-right">Verrechenbar</th>
              <th className="font-medium pb-1 text-right">Betrag</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(([k, g]) => (
              <tr key={k} className="border-t border-[var(--separator)]">
                <td className="py-1.5 pr-2 truncate">{label(k)}</td>
                <td className="py-1.5 text-right tabular-nums whitespace-nowrap">{formatWorkMinutes(g.minutes)}</td>
                <td className="py-1.5 text-right tabular-nums whitespace-nowrap">{formatWorkMinutes(g.billable)}</td>
                <td className="py-1.5 text-right tabular-nums whitespace-nowrap">{formatMoney(g.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="text-sm text-[var(--muted)]">Keine Einträge im Zeitraum.</p>
      )}
    </div>
  );
  return (
    <div className="space-y-3" data-testid="time-report">
      <div className="flex flex-wrap gap-2" role="group" aria-label="Zeitraum">
        {PERIODS.map((p) => (
          <Button key={p.key} size="sm" variant={period === p.key ? 'primary' : 'outline'} onPress={() => setPeriod(p.key)}>
            {p.label}
          </Button>
        ))}
        <span className="self-center text-sm text-[var(--muted)]">
          {range.from.split('-').reverse().join('.')} – {range.to.split('-').reverse().join('.')}
        </span>
      </div>
      <StatRow testId="metric-line" items={[{ label: 'Erfasst', value: formatWorkMinutes(inRange.reduce((s, x) => s + x.minutes, 0)), testId: 'report-total', onPress: tileHere(`date:${span(from, to)}`) }, { label: 'Verrechenbar', value: formatWorkMinutes(inRange.filter((x) => x.billable).reduce((s, x) => s + x.minutes, 0)), onPress: tileHere(`date:${span(from, to)},billable`) }]} />
      <div className="grid gap-4 lg:grid-cols-2">
        {table('Je Projekt', group((x) => x.effectiveProjectId ?? ''), (id) => (id ? projectName(id) : 'Ohne Projekt'), 'report-projects')}
        {table('Je Person', group((x) => x.userId ?? ''), (id) => userName(id || null) || 'Ohne Person', 'report-users')}
      </div>
    </div>
  );
}
