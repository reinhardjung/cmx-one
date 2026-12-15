import { CONTACT_STATUS, contactListName, type Contact, type ContactInput, type ContactStatus } from '@cmx/contracts';
import { ActionMenu, ChevronDown, Download, IconButton, notify, Play, StatusChip, useFormat, type ColumnDef, Building2, User, Video } from '@cmx/core';
import { useEffect, useState } from 'react';
import { useApp, useCan, useLookupLabel, useLookups } from '../../app/context';
import { errorMessage, useDashboardTiles } from '../../app/hooks';
import { DashboardMenu } from '../shared/DashboardMenu';
import { href, navigate, useRoute } from '../../app/router';
import { ResourceListPage } from '../shared/ResourceListPage';
import { ContactAvatar } from './ContactPhoto';
import { MeetingInviteDialog } from '../misc/MeetingInviteDialog';
import { downloadContactVCard } from './vcardExport';
import { ContactImportPanel } from './ContactImportPanel';
import { CONTACT_DASHBOARD_TILES, ContactDashboard } from './ContactDashboard';


/** G11: allgemeine Kontaktdaten der Organisation vor denen des Standard-Ansprechpartners. */
export const primaryChannel = (c: Contact, types: string[]) => {
  const p = c.persons.find((x) => x.isDefault) ?? c.persons[0];
  return [...(c.channels ?? []), ...(p?.channels ?? [])].find((ch) => types.includes(ch.type) && ch.value.trim())?.value ?? '';
};

const STATUS_TONE: Record<ContactStatus, 'success' | 'neutral' | 'warning' | 'danger'> = { active: 'success', inactive: 'neutral', pause: 'warning', stop: 'danger', blocked: 'danger' };
const STATUS_ICON_CLASS: Record<ContactStatus, string> = { active: 'text-[var(--success)]', inactive: 'text-[var(--muted)]', pause: 'text-[var(--warning)]', stop: 'text-[var(--danger)]', blocked: 'text-[var(--danger)]' };

export function ContactsList() {
  const { api, lookups } = useApp();
  const route = useRoute();
  const mod = route.params.get('module') ?? 'start';
  // ?cat=Lieferant: Liste nach Kategorie gefiltert, „+“ legt einen Kontakt mit dieser Kategorie an
  const cat = route.params.get('cat')?.trim() || '';
  const fmt = useFormat();
  const lookupLabel = useLookupLabel();
  const categoryOptions = useLookups('contact.category').map((l) => ({ value: l.id, label: l.label }));
  const can = useCan();
  const [reloadTick, setReloadTick] = useState(0);
  const [meetingWith, setMeetingWith] = useState<Contact | null>(null);
  const dash = useDashboardTiles('contacts', CONTACT_DASHBOARD_TILES);
  const [orgNames, setOrgNames] = useState<Record<string, string>>({});
  // Organisationsnamen für die Spalte „Organisation“ (einmalig, über denselben Vertrag)
  useEffect(() => {
    api.contacts.list({ page: 1, pageSize: 500, filters: { kind: 'organisation' } }).then(
      (r) => setOrgNames(Object.fromEntries(r.items.map((o) => [o.id, contactListName(o)]))),
      () => undefined,
    );
  }, [api]);

  // Inline-Status wie im Original (Statusmenü je Zeile): speichert nur den Status
  const setStatus = async (c: Contact, status: ContactStatus) => {
    try {
      const { id, version, createdAt: _c, updatedAt: _u, createdBy: _cb, updatedBy: _ub, deletedAt: _d, archived: _a, ...data } = c;
      await api.contacts.save({ id, expectedVersion: version, data: { ...(data as unknown as ContactInput), status } });
      notify.success('Status geändert', `${contactListName(c)}: ${CONTACT_STATUS[status].label}`);
      setReloadTick((t) => t + 1);
    } catch (e) {
      notify.error('Status nicht geändert', errorMessage(e));
    }
  };
  const person = (c: Contact) => c.persons.find((x) => x.isDefault) ?? c.persons[0];
  // Original CMX One (LocalContactsWorkspace) – Standardansicht wie im Live-Original: Name, Organisation, E-Mail,
  // Kategorien, Typ, Status; weitere Spalten (Kontaktbild, Funktion, Telefon, Ort, Letzte Änderung …) über die Spaltenauswahl
  const columns: ColumnDef<Contact>[] = [
    {
      key: 'name',
      label: 'Name',
      width: 240,
      primary: true,
      render: (c) => (
        <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="whitespace-nowrap">{contactListName(c)}</span>
          {c.isMe ? <StatusChip tone="accent">Das bin ich</StatusChip> : null}
          {c.isOwnCompany ? <StatusChip tone="accent">Belegaussteller</StatusChip> : null}
        </span>
      ),
    },
    { key: 'organization', label: 'Organisation', width: 200, render: (c) => (c.kind === 'person' ? orgNames[c.organizationId ?? ''] ?? '' : contactListName(c)) },
    { key: 'email', label: 'E-Mail', width: 230, render: (c) => primaryChannel(c, ['email']) },
    // Videokonferenz mit dem Kontakt: Sofortstart oder geplant (gleicher Dialog wie im Kontakt; 15.12.2026)
    {
      key: 'meeting',
      label: 'Video',
      width: 70,
      filter: 'none',
      sortable: false,
      render: (c) => (
        <span onClick={(e) => e.stopPropagation()}>
          <IconButton icon={Video} label={`Videokonferenz mit ${contactListName(c)}`} size="sm" variant="ghost" onPress={() => setMeetingWith(c)} data-testid="contact-video" />
        </span>
      ),
    },
    {
      key: 'categories',
      label: 'Kategorien',
      width: 190,
      filter: 'suggest',
      filterOptions: categoryOptions,
      render: (c) => (
        <span className="flex flex-wrap gap-1">
          {c.categoryIds.map((id) => (
            <StatusChip key={id} tone="accent">
              {lookupLabel(id)}
            </StatusChip>
          ))}
        </span>
      ),
    },
    {
      key: 'kind',
      label: 'Typ',
      width: 120,
      filter: 'select',
      filterOptions: [
        { value: 'person', label: 'Person' },
        { value: 'organisation', label: 'Organisation' },
      ],
      render: (c) => <span className="text-[var(--muted)]">{c.kind === 'organization' ? 'Organisation' : 'Person'}</span>,
    },
    {
      key: 'status',
      label: 'Status',
      width: 150,
      filter: 'none',
      sortable: false,
      render: (c) =>
        can('contacts.write') ? (
          <span onClick={(e) => e.stopPropagation()} className="inline-flex">
            <ActionMenu
              label={`Status von ${contactListName(c)}: ${CONTACT_STATUS[c.status].label}`}
              trigger={
                <span className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1 text-sm font-semibold" data-testid="contact-status">
                  <Play size={13} className={STATUS_ICON_CLASS[c.status]} aria-hidden /> {CONTACT_STATUS[c.status].label}
                  <ChevronDown size={13} className="text-[var(--muted)]" aria-hidden />
                </span>
              }
              actions={(Object.keys(CONTACT_STATUS) as ContactStatus[]).map((st) => ({ key: st, label: CONTACT_STATUS[st].label, isDisabled: st === c.status, onAction: () => void setStatus(c, st) }))}
            />
          </span>
        ) : (
          <StatusChip tone={STATUS_TONE[c.status] ?? 'neutral'}>{CONTACT_STATUS[c.status]?.label ?? c.status}</StatusChip>
        ),
    },
    { key: 'photo', label: 'Kontaktbild', width: 90, defaultVisible: false, filter: 'none', sortable: false, render: (c) => (c.photoFileId ? <ContactAvatar fileId={c.photoFileId} kind={c.kind} size={32} /> : null) },
    { key: 'role', label: 'Funktion', width: 160, defaultVisible: false, filter: 'none', sortable: false, render: (c) => person(c)?.jobTitle ?? '' },
    { key: 'phone', label: 'Telefon', width: 170, defaultVisible: false, render: (c) => primaryChannel(c, ['phone', 'mobile']) },
    { key: 'city', label: 'Ort', width: 150, defaultVisible: false, filter: 'none', sortable: false, render: (c) => c.addresses[0]?.city ?? '' },
    { key: 'updatedAt', label: 'Letzte Änderung', width: 185, defaultVisible: false, filter: 'none', render: (c) => fmt.dateTime(c.updatedAt) },
    { key: 'level', label: 'Stufe', width: 130, defaultVisible: false, render: (c) => (c.levelId ? <StatusChip tone="neutral">{lookupLabel(c.levelId)}</StatusChip> : '') },
    { key: 'birthday', label: 'Geburtstag', width: 190, defaultVisible: false, filter: 'text', render: (c) => fmt.date(c.persons[0]?.birthday) },
    { key: 'createdAt', label: 'Erstellt', width: 190, defaultVisible: false, filter: 'none', render: (c) => fmt.dateTime(c.createdAt) },
    // Export-Symbol als Überschrift; Klick lädt diesen einen Kontakt als vCard herunter (14.12.2026)
    {
      key: 'vcard',
      label: 'Als vCard exportieren',
      headerIcon: Download,
      width: 70,
      filter: 'none',
      sortable: false,
      render: (c) => (
        <span onClick={(e) => e.stopPropagation()} className="inline-flex">
          <IconButton
            icon={Download}
            size="sm"
            label={`${contactListName(c)} als vCard exportieren`}
            onPress={() => void downloadContactVCard(api, c, lookups).catch((e) => notify.error('vCard-Export fehlgeschlagen', errorMessage(e)))}
            data-testid="row-vcard"
          />
        </span>
      ),
    },
  ];

  return (
    <>
    {meetingWith ? <MeetingInviteDialog contact={meetingWith} onClose={() => setMeetingWith(null)} returnTo={{ path: 'contacts', module: mod }} /> : null}
    <ResourceListPage<Contact>
      key={cat}
      initialFilters={cat ? { categories: cat } : undefined}
      listKey="contacts"
      pageKey="contacts"
      perm="contacts"
      entity="contact"
      backup="contacts"
      importResource="contacts"
      importPanel={(ctx) => <ContactImportPanel {...ctx} />}
      service={api.contacts}
      columns={columns}
      rowLabel={contactListName}
      reloadKey={`${reloadTick}`}
      headerIcon={<DashboardMenu d={dash} />}
      defaultSort={{ field: 'name', direction: 'asc' }}
      onOpen={(c) => navigate(href(`contacts/${c.id}`, mod))}
      onNew={() => navigate(href('contacts/new', mod, cat ? { cat } : {}))}
      above={(ctx) => (
        <>
          {dash.any ? <ContactDashboard filters={ctx.filters} selected={ctx.selected} reloadKey={ctx.reloadKey} show={dash.show} hide={dash.hide} /> : null}
        </>
      )}
      renderCard={(c) => (
        <div className="flex items-start gap-3">
          {c.photoFileId ? (
            <ContactAvatar fileId={c.photoFileId} kind={c.kind} size={40} />
          ) : (
            <span className="size-10 rounded-full bg-[var(--cmx-icon-tile)] text-[var(--accent)] grid place-items-center shrink-0" aria-hidden>
              {c.kind === 'organization' ? <Building2 size={18} /> : <User size={18} />}
            </span>
          )}
          <span className="min-w-0">
            <span className="block font-semibold truncate">{contactListName(c)}</span>
            <span className="block text-sm text-[var(--muted)] truncate">{primaryChannel(c, ['email']) || '–'}</span>
            <span className="block text-sm text-[var(--muted)] truncate">{primaryChannel(c, ['phone', 'mobile'])}</span>
          </span>
        </div>
      )}
    />
    </>
  );
}
