import { CONTACT_STATUS, contactListName, type Contact, type ContactStatus } from '@cmx/contracts';
import { GitMerge, IconButton, LayoutDashboard, StatusChip, Tabs, useFormat, type ColumnDef, Building2, User } from '@cmx/core';
import { useEffect, useState } from 'react';
import { useApp, useCan, useLookupLabel } from '../../app/context';
import { href, navigate, useRoute } from '../../app/router';
import { ResourceListPage } from '../shared/ResourceListPage';
import { ContactAvatar } from './ContactPhoto';
import { ContactImportPanel } from './ContactImportPanel';
import { ContactDuplicatesDialog } from './ContactMergeDialog';
import { ContactDashboard } from './ContactDashboard';

const DASH_KEY = 'cmx.contacts.dashboard';
const readDash = () => {
  try {
    return localStorage.getItem(DASH_KEY) !== '0';
  } catch {
    return true;
  }
};

export const primaryChannel = (c: Contact, types: string[]) => {
  const p = c.persons.find((x) => x.isDefault) ?? c.persons[0];
  return p?.channels.find((ch) => types.includes(ch.type))?.value ?? '';
};

const STATUS_TONE: Record<ContactStatus, 'success' | 'neutral' | 'warning' | 'danger'> = { active: 'success', inactive: 'neutral', pause: 'warning', stop: 'danger', blocked: 'danger' };

export function ContactsList() {
  const { api } = useApp();
  const route = useRoute();
  const mod = route.params.get('module') ?? 'start';
  const fmt = useFormat();
  const lookupLabel = useLookupLabel();
  const [kind, setKind] = useState<'all' | 'person' | 'organisation'>('all');
  const can = useCan();
  const [dupes, setDupes] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);
  const [dash, setDash] = useState(readDash);
  const toggleDash = () =>
    setDash((v) => {
      try {
        localStorage.setItem(DASH_KEY, v ? '0' : '1');
      } catch {
        /* nur Komfort */
      }
      return !v;
    });
  const [orgNames, setOrgNames] = useState<Record<string, string>>({});
  // Organisationsnamen für die Spalte „Organisation“ (einmalig, über denselben Vertrag)
  useEffect(() => {
    api.contacts.list({ page: 1, pageSize: 500, filters: { kind: 'organisation' } }).then(
      (r) => setOrgNames(Object.fromEntries(r.items.map((o) => [o.id, contactListName(o)]))),
      () => undefined,
    );
  }, [api]);

  const columns: ColumnDef<Contact>[] = [
    {
      key: 'name',
      label: 'Name',
      width: 240,
      primary: true,
      render: (c) => (
        <span className="inline-flex items-center gap-2">
          {c.kind === 'organization' ? <Building2 size={14} className="text-[var(--muted)]" aria-label="Organisation" /> : null}
          {contactListName(c)}
          {c.isMe ? <StatusChip tone="accent">Das bin ich</StatusChip> : null}
          {c.isOwnCompany ? <StatusChip tone="accent">Belegaussteller</StatusChip> : null}
          {c.status !== 'active' && c.status !== 'inactive' ? <StatusChip tone={STATUS_TONE[c.status]}>{CONTACT_STATUS[c.status].label}</StatusChip> : null}
        </span>
      ),
    },
    { key: 'organization', label: 'Organisation', width: 210, render: (c) => (c.kind === 'person' ? orgNames[c.organizationId ?? ''] ?? '' : '') },
    { key: 'email', label: 'E-Mail', width: 230, render: (c) => primaryChannel(c, ['email']) },
    { key: 'phone', label: 'Telefon', width: 170, render: (c) => primaryChannel(c, ['phone', 'mobile']) },
    {
      key: 'categories',
      label: 'Kategorien',
      width: 190,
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
    { key: 'level', label: 'Stufe', width: 130, defaultVisible: false, render: (c) => (c.levelId ? <StatusChip tone="neutral">{lookupLabel(c.levelId)}</StatusChip> : '') },
    { key: 'status', label: 'Status', width: 150, defaultVisible: false, render: (c) => <StatusChip tone={STATUS_TONE[c.status] ?? 'neutral'}>{CONTACT_STATUS[c.status]?.label ?? c.status}</StatusChip> },
    { key: 'birthday', label: 'Geburtstag', width: 190, defaultVisible: false, filter: 'text', render: (c) => fmt.date(c.persons[0]?.birthday) },
    { key: 'updatedAt', label: 'Letzte Änderung', width: 190, defaultVisible: false, filter: 'none', render: (c) => fmt.dateTime(c.updatedAt) },
    { key: 'createdAt', label: 'Erstellt', width: 190, defaultVisible: false, filter: 'none', render: (c) => fmt.dateTime(c.createdAt) },
  ];

  return (
    <>
    <ContactDuplicatesDialog open={dupes} onClose={() => setDupes(false)} onMerged={() => setReloadTick((t) => t + 1)} />
    <ResourceListPage<Contact>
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
      baseFilters={kind === 'all' ? undefined : { kind }}
      reloadKey={`${kind}|${reloadTick}`}
      toolbarEnd={
        <>
          <IconButton icon={LayoutDashboard} label={dash ? 'Kontakt-Dashboard ausblenden' : 'Kontakt-Dashboard anzeigen'} variant="outline" isActive={dash} onPress={toggleDash} data-testid="tb-dashboard" />
          {can('contacts.delete') ? <IconButton icon={GitMerge} label="Dubletten prüfen und zusammenführen" variant="outline" onPress={() => setDupes(true)} data-testid="tb-duplicates" /> : null}
        </>
      }
      defaultSort={{ field: 'name', direction: 'asc' }}
      onOpen={(c) => navigate(href(`contacts/${c.id}`, mod))}
      onNew={() => navigate(href('contacts/new', mod))}
      above={(ctx) => (
        <>
          {dash ? <ContactDashboard filters={ctx.filters} selected={ctx.selected} reloadKey={ctx.reloadKey} /> : null}
        <div className="mb-3 -mt-2">
          <Tabs
            label="Kontaktart"
            selected={kind}
            onChange={setKind}
            tabs={[
              { key: 'all', label: 'Alle' },
              { key: 'person', label: 'Personen' },
              { key: 'organisation', label: 'Organisationen' },
            ]}
          />
        </div>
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
