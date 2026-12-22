import { lightPreview, type Priority, type Ticket, type SlaClockState, formatWorkMinutes, slaAtRisk, slaBreached, slaClockText, slaMainClock } from '@cmx/contracts';
import { Inbox, Clock, ErrorState, Headset, LoadingState, DueDate, PageHeader, SelectField, StatusChip, useFormat, type ColumnDef, type Tone } from '@cmx/core';
import { useState, type ReactNode } from 'react';
import { useApp, useCan, useLookupLabel, useUserName } from '../../app/context';
import { OverviewLockButton } from '../../app/dashboard-config';
import { useLoad } from '../../app/hooks';
import { PAGE_TEXT } from '../../app/nav';
import { href, navigate, useRoute } from '../../app/router';
import { useContactOptions } from '../shared/fields';
import { ResourceListPage } from '../shared/ResourceListPage';
import { ticketOverview } from './ProjectOverview';
import { statTile, useModuleOverview } from '../shared/ModuleOverview';
import { PRIORITY, useWorkflow, TicketStatusText, StatusBadge, InlineStatus, InlinePriority, PRIORITY_TONE } from './status';

/* ======================================================================= Tickets & Support */

export function TicketsList() {
  const { api, users } = useApp();
  const can = useCan();
  const [k, setK] = useState(0);
  const route = useRoute();
  const mod = route.params.get('module') ?? 'tickets';
  const userName = useUserName();
  const contacts = useContactOptions();
  const fmt = useFormat();
  const wf = useWorkflow('project.ticketStatus');
  const { lookups } = useApp();
  const lookupLabel = useLookupLabel();
  const ticketGroups = lookups.filter((l) => l.type === 'ticket.group' && l.active);
  // Original CMX One 1.17.39 (apps/projects Views.tsx, Bereich Support): Titel mit Symbol und Ticketnummer, Status, Verantwortlich, Priorität –
  // Filter im Spaltenkopf. Kontakt bleibt sichtbar (eigene Ergänzung, im Original Kontaktname im Ticket); Nummer, Erstellt, Zuletzt geändert,
  // Beschreibung und Anhang über die Spaltenauswahl.
  const columns: ColumnDef<Ticket>[] = [
    {
      key: 'subject',
      label: 'Titel',
      width: 300,
      primary: true,
      render: (t) => (
        <span className="inline-flex items-center gap-2.5 min-w-0">
          <span className="min-w-0">
            <span className="block font-semibold truncate">{t.subject}</span>
            {t.number ? <span className="block text-xs text-[var(--muted)] font-normal truncate">{t.number}</span> : null}
          </span>
        </span>
      ),
    },
    { key: 'status', label: 'Status', width: 150, filter: 'select', filterOptions: wf.active.map((st) => ({ value: st.label, label: st.label })), render: (t) => <InlineStatus type="project.ticketStatus" r={t} svc={api.tickets as never} write={can('tickets.write')} onSaved={() => setK((x) => x + 1)} /> },
    { key: 'responsible', label: 'Verantwortlich', width: 170, filter: 'select', filterOptions: users.map((u) => ({ value: u.displayName, label: u.displayName })), render: (t) => userName(t.responsibleUserId) },
    { key: 'group', label: 'Gruppe', width: 140, filter: 'select', filterOptions: ticketGroups.map((g) => ({ value: g.label, label: g.label })), render: (t) => lookupLabel(t.groupId) || '–' },
    { key: 'dueDate', label: 'Fälligkeit', width: 150, filter: 'date', render: (t) => <DueDate value={t.dueDate ?? null} done={t.status === 'closed'} /> },
    // SLAs (20.12.2026): massgebliche Frist (offene Reaktion, sonst Lösung) mit Restzeit; gelb ab 75 %, rot überschritten
    { key: 'sla', label: 'SLA', width: 190, filter: 'none', sortable: false, render: (t) => <SlaCell t={t} /> },
    { key: 'priority', label: 'Priorität', width: 130, filter: 'select', filterOptions: (Object.keys(PRIORITY) as Priority[]).map((x) => ({ value: PRIORITY[x], label: PRIORITY[x] })), render: (t) => <InlinePriority r={t} svc={api.tickets as never} write={can('tickets.write')} onSaved={() => setK((x) => x + 1)} /> },
    { key: 'contact', label: 'Kontakt', width: 180, render: (t) => contacts.find((c) => c.value === t.contactId)?.label ?? '' },
    { key: 'number', label: 'Nummer', width: 110, defaultVisible: false, render: (t) => t.number ?? '–' },
    { key: 'updatedAt', label: 'Letzte Änderung', width: 170, defaultVisible: false, filter: 'none', render: (t) => fmt.dateTime(t.updatedAt) },
    { key: 'createdAt', label: 'Erstellt', width: 170, defaultVisible: false, filter: 'none', render: (t) => fmt.dateTime(t.createdAt) },
    { key: 'description', label: 'Beschreibung', width: 280, defaultVisible: false, render: (t) => <span className="line-clamp-1">{lightPreview(t.description)}</span> },
    { key: 'attachments', label: 'Anhang', width: 100, defaultVisible: false, filter: 'none', render: (t) => (t.fileIds.length ? `${t.fileIds.length}` : '–') },
  ];
  return (
    <ResourceListPage<Ticket>
      listKey="tickets"
      pageKey="tickets"
      perm="tickets"
      overview={ticketOverview(mod, 0)}
      entity="ticket"
      backup="tickets"
      service={api.tickets}
      reloadKey={k}
      columns={columns}
      rowLabel={(t) => t.subject}
      onOpen={(t) => navigate(href(`tickets/${t.id}`, mod))}
      onNew={() => navigate(href('tickets/new', mod))}
      stockLabel="Bestand"
      renderCard={(t) => (
        <span className="block min-w-0">
          <span className="flex items-center gap-2">
            <Headset size={20} className="shrink-0 text-[var(--accent)]" aria-hidden />
            <span className="font-semibold truncate flex-1">{t.subject}</span>
            <StatusChip tone={PRIORITY_TONE[t.priority]}>{PRIORITY[t.priority]}</StatusChip>
          </span>
          <span className="block mt-1 text-sm text-[var(--muted)] line-clamp-2">{lightPreview(t.description) || 'Keine Beschreibung'}</span>
          <span className="block mt-2"><StatusBadge type="project.ticketStatus" r={t} /></span>
          <span className="mt-2 flex items-center gap-2 text-sm text-[var(--muted)]">
            <span className="truncate flex-1">{contacts.find((c) => c.value === t.contactId)?.label ?? ''}</span>
            <span>{t.number ?? ''}</span>
          </span>
        </span>
      )}
    />
  );
}

const SLA_TONE: Record<SlaClockState, Tone> = { running: 'neutral', warning: 'warning', breached: 'danger', met: 'success', late: 'danger' };
function SlaCell({ t }: { t: Ticket }) {
  if (!t.sla) return <span className="text-[var(--muted)]">–</span>;
  const m = slaMainClock(t.sla);
  return (
    <span title={`${t.sla.level}: ${m.kind}`} data-testid="ticket-sla-cell">
      <StatusChip tone={SLA_TONE[m.c.state]}>{`${m.kind} ${slaClockText(m.c)}`}</StatusChip>
    </span>
  );
}

export function SupportOverview() {
  const { api } = useApp();
  const fmt = useFormat();
  const [group, setGroup] = useState<string | null>(null);
  const { value, status, error, reload } = useLoad(() => api.tickets.list({ page: 1, pageSize: 1000 }), [api]);
  const { lookups } = useApp();
  // Gruppenfilter nach Ticketgruppen (15.12.2026): System, Mitarbeiter, Support …
  const ticketGroups = lookups.filter((l) => l.type === 'ticket.group' && l.active).sort((a, b) => a.sortOrder - b.sortOrder || a.label.localeCompare(b.label));
  const all = (value?.items ?? []).filter((t) => !group || t.groupId === group);
  const open = all.filter((t) => t.status !== 'closed');
  const recent = [...all].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const list = (items: Ticket[], right: (t: Ticket) => ReactNode) => (
    <ul className="space-y-2">
      {items.length === 0 ? <li className="text-sm text-[var(--muted)]">Keine Einträge.</li> : null}
      {items.slice(0, 6).map((t) => (
        <li key={t.id} className="flex justify-between gap-2 text-sm">
          <a href={href(`tickets/${t.id}`, 'tickets')} className="min-w-0">
            <span className="font-medium block truncate">{t.subject}</span>
            <span className="text-xs text-[var(--muted)]"><TicketStatusText t={t} /></span>
          </a>
          {right(t)}
        </li>
      ))}
    </ul>
  );
  // Wie CMX One: die Bereiche des Support-Dashboards sind Kacheln, einzeln ein-/ausblendbar über das Symbol links vom Modulnamen
  const overview = useModuleOverview('support', [
    // je Zahl eine eigene kleine Kachel wie auf den Dashboards (Entscheid 15.12.2026)
    statTile('m-total', 'Tickets gesamt', () => ({ value: all.length })),
    statTile('m-open', 'Offene Tickets', () => ({ value: open.length })),
    statTile('m-closed', 'Abgeschlossen', () => ({ value: all.length - open.length })),
    statTile('m-time', 'Erfasste Arbeitszeit', () => ({ value: formatWorkMinutes(all.reduce((s, t) => s + t.timeSpentMinutes, 0)) })),
    // SLAs (20.12.2026): offene Tickets mit Frist ab 75 % bzw. überschritten
    statTile('m-sla-risk', 'SLA gefährdet', () => ({ value: open.filter((t) => slaAtRisk(t.sla)).length })),
    statTile('m-sla-breached', 'SLA verletzt', () => ({ value: open.filter((t) => slaBreached(t.sla)).length })),
    { key: 'open', label: 'Offene Tickets', icon: Inbox, render: () => list(open, (t) => <span className="text-xs">{fmt.date(t.updatedAt)}</span>) },
    { key: 'recent', label: 'Zuletzt aktualisiert', icon: Clock, render: () => list(recent, (t) => <StatusBadge type="project.ticketStatus" r={t} />) },
  ]);
  if (status === 'loading') return <LoadingState />;
  if (status === 'error' || !value) return <ErrorState message={error} onRetry={reload} />;
  return (
    <div data-testid="page-support">
      <PageHeader title={PAGE_TEXT.support!.title} subtitle={PAGE_TEXT.support!.subtitle} onAdd={() => navigate(href('tickets/new', 'tickets'))} iconSlot={overview.menu} actions={<><SelectField searchable aria-label="Gruppe" className="w-52" placeholder="Alle Gruppen" value={group} onChange={setGroup} options={ticketGroups.map((g) => ({ value: g.id, label: g.label }))} /><OverviewLockButton /></>} />
      {overview.view ?? <p className="text-sm text-[var(--muted)]">Alle Kacheln sind ausgeblendet. Über das Symbol links vom Modulnamen wieder einblenden.</p>}
    </div>
  );
}
