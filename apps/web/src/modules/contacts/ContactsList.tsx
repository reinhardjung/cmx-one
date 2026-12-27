import { CONTACT_STATUS, contactChannels, contactListName, pickMainAddress, type Contact, type ContactInput, type ContactStatus } from '@cmx/contracts';
import { ActionMenu, Plug, Ban, CircleOff, Download, IconButton, notify, Pause, Play, Square, StatusChip, useFormat, type ColumnDef, type LucideIcon, Building2, User, Video, labelOptions, exactOptions } from '@cmx/core';
import { useEffect, useState } from 'react';
import { useApp, useCan, useLookupLabel, useLookups } from '../../app/context';
import { errorMessage, useDashboardTiles } from '../../app/hooks';
import { DashboardMenu } from '../shared/DashboardMenu';
import { href, navigate, useRoute } from '../../app/router';
import { openMailCompose } from '../../app/nav';
import { ResourceListPage } from '../shared/ResourceListPage';
import { ContactAvatar } from './ContactPhoto';
import { MeetingInviteDialog } from '../misc/MeetingInviteDialog';
import { downloadContactVCard } from './vcardExport';
import { ContactImportPanel } from './ContactImportPanel';
import { CONTACT_DASHBOARD_TILES, ContactDashboard } from './ContactDashboard';
import { CardDavAccessDialog } from './CardDavAccess';


/** G11: allgemeine Kontaktdaten der Organisation vor denen des Standard-Ansprechpartners. */
export const primaryChannel = (c: Contact, types: string[]) => {
  const p = c.persons.find((x) => x.isDefault) ?? c.persons[0];
  return [...(c.channels ?? []), ...(p?.channels ?? [])].find((ch) => types.includes(ch.type) && ch.value.trim())?.value ?? '';
};

/**
 * Telefon/E-Mail in der Liste (17.12.2026): Klick ruft an (tel:) bzw. öffnet eine neue Mail. Bei mehreren Nummern
 * bzw. Adressen zeigt der Klick zuerst die Auswahl.
 */
function ChannelCell({ c, types, kind }: { c: Contact; types: string[]; kind: 'phone' | 'email' }) {
  const values = [...new Set(contactChannels(c).filter((ch) => types.includes(ch.type) && ch.value.trim()).map((ch) => ch.value.trim()))];
  const first = primaryChannel(c, types);
  if (!values.length) return null;
  const open = (v: string) => (kind === 'email' ? openMailCompose(v) : void (window.location.href = `tel:${v.replace(/[^\d+*#,;]/g, '')}`));
  const cls = 'hover:text-[var(--accent)] hover:underline cursor-pointer';
  return (
    <span onClick={(e) => e.stopPropagation()} className="inline-flex">
      {values.length === 1 ? (
        <a href={kind === 'email' ? `mailto:${values[0]}` : `tel:${values[0]!.replace(/[^\d+*#,;]/g, '')}`} className={cls} onClick={(e) => (e.preventDefault(), open(values[0]!))} data-testid={`contact-${kind}`}>
          {values[0]}
        </a>
      ) : (
        <ActionMenu
          label={kind === 'email' ? `E-Mail an ${contactListName(c)}` : `${contactListName(c)} anrufen`}
          trigger={<span className={cls}>{first || values[0]}</span>}
          triggerClassName="inline-flex text-left"
          testId={`contact-${kind}-choice`}
          actions={values.map((v) => ({ key: v, label: v, onAction: () => open(v) }))}
        />
      )}
    </span>
  );
}

/** Status als Symbol (15.12.2026): in der Liste nur das Symbol, in der Auswahl Symbol + Text */
const STATUS_ICON: Record<ContactStatus, { icon: LucideIcon; cls: string }> = {
  active: { icon: Play, cls: 'text-[var(--success)]' },
  inactive: { icon: CircleOff, cls: 'text-[var(--muted)]' },
  pause: { icon: Pause, cls: 'text-[var(--warning)]' },
  stop: { icon: Square, cls: 'text-[var(--danger)]' },
  blocked: { icon: Ban, cls: 'text-[var(--danger)]' },
};
/** farbiges Symbol für Menüeinträge (MenuAction kennt nur die Symbolkomponente) */
const STATUS_MENU_ICON = Object.fromEntries(
  (Object.keys(STATUS_ICON) as ContactStatus[]).map((st) => {
    const { icon: Icon, cls } = STATUS_ICON[st];
    const C = (props: { size?: number }) => <Icon size={props.size ?? 16} className={cls} aria-hidden />;
    return [st, C as unknown as LucideIcon];
  }),
) as Record<ContactStatus, LucideIcon>;
function StatusIcon({ status }: { status: ContactStatus }) {
  const { icon: Icon, cls } = STATUS_ICON[status] ?? STATUS_ICON.inactive;
  return <Icon size={16} className={cls} aria-hidden />;
}

export function ContactsList() {
  const { api, lookups } = useApp();
  const route = useRoute();
  const mod = route.params.get('module') ?? 'start';
  // ?cat=Lieferant: Liste nach Kategorie gefiltert, „+“ legt einen Kontakt mit dieser Kategorie an
  const cat = route.params.get('cat')?.trim() || '';
  const fmt = useFormat();
  const lookupLabel = useLookupLabel();
  const levelOptions = labelOptions(useLookups('contact.level').map((l) => l.label));
  const categoryOptions = useLookups('contact.category').map((l) => ({ value: l.id, label: l.label }));
  const can = useCan();
  const [reloadTick, setReloadTick] = useState(0);
  const [meetingWith, setMeetingWith] = useState<Contact | null>(null);
  const [cardDav, setCardDav] = useState(false);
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
    { key: 'email', label: 'E-Mail', width: 230, render: (c) => <ChannelCell c={c} types={['email']} kind="email" /> },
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
      defaultVisible: false,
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
      width: 80,
      defaultVisible: false,
      filter: 'suggest',
      filterOptions: exactOptions(Object.fromEntries(Object.entries(CONTACT_STATUS).map(([k, s]) => [k, s.label]))),
      sortable: false,
      render: (c) =>
        can('contacts.write') ? (
          <span onClick={(e) => e.stopPropagation()} className="inline-flex" title={CONTACT_STATUS[c.status]?.label}>
            <ActionMenu
              label={`Status von ${contactListName(c)}: ${CONTACT_STATUS[c.status]?.label ?? c.status}`}
              trigger={
                <span className="inline-flex size-8 items-center justify-center" data-testid="contact-status" data-status={c.status}>
                  <StatusIcon status={c.status} />
                </span>
              }
              triggerClassName="inline-flex items-center justify-center rounded-lg hover:bg-[var(--default)] cursor-pointer"
              actions={(Object.keys(CONTACT_STATUS) as ContactStatus[]).map((st) => ({ key: st, label: CONTACT_STATUS[st].label, icon: STATUS_MENU_ICON[st], isDisabled: st === c.status, onAction: () => void setStatus(c, st) }))}
            />
          </span>
        ) : (
          <span className="inline-flex size-8 items-center justify-center" title={CONTACT_STATUS[c.status]?.label ?? c.status} aria-label={CONTACT_STATUS[c.status]?.label ?? c.status} role="img">
            <StatusIcon status={c.status} />
          </span>
        ),
    },
    { key: 'photo', label: 'Kontaktbild', width: 90, filter: 'none', sortable: false, render: (c) => (c.photoFileId ? <ContactAvatar fileId={c.photoFileId} kind={c.kind} size={32} /> : null) },
    { key: 'role', label: 'Funktion', width: 160, defaultVisible: false, filter: 'none', sortable: false, render: (c) => person(c)?.jobTitle ?? '' },
    { key: 'phone', label: 'Telefon', width: 170, render: (c) => <ChannelCell c={c} types={['phone', 'mobile']} kind="phone" /> },
    { key: 'city', label: 'Ort', width: 150, defaultVisible: false, filter: 'none', sortable: false, render: (c) => pickMainAddress(c.addresses)?.city ?? '' },
    { key: 'updatedAt', label: 'Letzte Änderung', width: 185, defaultVisible: false, filter: 'none', render: (c) => fmt.dateTime(c.updatedAt) },
    { key: 'level', label: 'Stufe', width: 130, defaultVisible: false, filter: 'suggest', filterOptions: levelOptions, render: (c) => (c.levelId ? <StatusChip tone="neutral">{lookupLabel(c.levelId)}</StatusChip> : '') },
    { key: 'birthday', label: 'Geburtstag', width: 190, defaultVisible: false, filter: 'text', render: (c) => fmt.date(c.persons[0]?.birthday) },
    { key: 'createdAt', label: 'Erstellt', width: 190, defaultVisible: false, filter: 'none', render: (c) => fmt.dateTime(c.createdAt) },
    // Export-Symbol als Überschrift; Klick lädt diesen einen Kontakt als vCard herunter (14.12.2026)
    {
      key: 'vcard',
      label: 'Als vCard exportieren',
      headerIcon: Download,
      width: 70,
      defaultVisible: false,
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
  // Standardansicht (17.12.2026): Kontaktbild, Video, Name, Organisation, Telefon, E-Mail, Kategorien – übrige Spalten danach; „Bestand“ nur über die Spaltenauswahl (27.12.2026)
  const FIRST = ['photo', 'meeting', 'name', 'organization', 'phone', 'email', 'categories'];
  const rank = (k: string) => (FIRST.includes(k) ? FIRST.indexOf(k) : FIRST.length);
  columns.sort((a, b) => rank(a.key) - rank(b.key));

  return (
    <>
    <CardDavAccessDialog open={cardDav} onClose={() => setCardDav(false)} />
    {meetingWith ? <MeetingInviteDialog contact={meetingWith} onClose={() => setMeetingWith(null)} returnTo={{ path: 'contacts', module: mod }} /> : null}
    <ResourceListPage<Contact>
      key={cat}
      initialFilters={cat ? { categories: cat } : undefined}
      listKey="contacts"
      pageKey="contacts"
      perm="contacts"
      entity="contact"
      backup="contacts"
      stockColumnHidden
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
      // wie „WebDAV-Zugang“ bei den Dateien (17.12.2026): Einrichtung auf iPhone und anderen Programmen
      toolbarEnd={<IconButton icon={Plug} label="CardDAV-Zugang" variant="outline" onPress={() => setCardDav(true)} data-testid="tb-carddav" />}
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
