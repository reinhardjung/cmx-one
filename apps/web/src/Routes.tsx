import type { ModuleKey } from '@cmx/contracts';
import { ForbiddenState, PageHeader } from '@cmx/core';
import type { ReactNode } from 'react';
import { ADAPTER_KIND } from './adapters';
import { useCan } from './app/context';
import { useRoute } from './app/router';
import { ArticleEditor, ArticlesList } from './modules/articles/Articles';
import { Catalog } from './modules/catalog/Catalog';
import { ContactEditor } from './modules/contacts/ContactEditor';
import { ContactsList } from './modules/contacts/ContactsList';
import { Dashboard } from './modules/dashboard/Dashboard';
import { FilesPage, VaultPage } from './modules/files/Files';
import { CredentialsPage } from './modules/server/Credentials';
import { InventoryEditor, InventoryPage } from './modules/inventory/Inventory';
import { BackupPage } from './modules/misc/Backup';
import { MeetingCall } from './modules/misc/MeetingCall';
import { MeetingEditor, MeetingsList } from './modules/misc/Meetings';
import { TrashPage } from './modules/misc/Trash';
import { Payments } from './modules/payments/Payments';
import { NotSpecified } from './modules/placeholder/NotSpecified';
import { AppointmentEditor } from './modules/projects/Appointments';
import { TimePage } from './modules/projects/TimeTracking';
import { CalendarPage, ProjectEditor, ProjectsList, SupportOverview, TaskEditor, TasksPage, TaskViewRedirect, TicketEditor, TicketsList } from './modules/projects/Projects';
import { RemoteSupportPage } from './modules/projects/RemoteSupport';
import { ReceiptEditor, ReceiptsList } from './modules/receipts/Receipts';
import { InstanceEditor, InstancesList, ServerEditor, ServersList, SnippetsList, SshKeysPage } from './modules/server/Server';
import { WordPressHome } from './modules/server/WordPressHome';

type RouteDef = { perm?: ModuleKey; render: (id: string | undefined, module: string) => ReactNode };

const files = (key: string): RouteDef => ({ perm: 'files', render: () => <FilesPage pageKey={key} key={key} /> });

const ROUTES: Record<string, RouteDef> = {
  dashboard: { perm: 'dashboard', render: (_id, m) => <Dashboard key={m} /> },
  contacts: { perm: 'contacts', render: (id) => (id ? <ContactEditor id={id} key={id} /> : <ContactsList />) },
  articles: { perm: 'articles', render: (id, m) => (id ? <ArticleEditor id={id} key={id} /> : <ArticlesList shopOnly={m === 'shop'} key={m} />) },
  receipts: { perm: 'receipts', render: (id) => (id ? <ReceiptEditor id={id} key={id} /> : <ReceiptsList />) },
  payments: { perm: 'payments', render: () => <Payments /> },
  inventory: { perm: 'inventory', render: (id) => (id ? <InventoryEditor id={id} key={id} /> : <InventoryPage />) },
  files: files('files'),
  images: files('images'),
  videos: files('videos'),
  'files-projects': files('files-projects'),
  'files-support': files('files-support'),
  'files-emails': files('files-emails'),
  'files-business': files('files-business'),
  'files-office': files('files-office'),
  'files-dms': files('files-dms'),
  vault: { perm: 'vault', render: () => <VaultPage /> },
  projects: { perm: 'projects', render: (id) => (id ? <ProjectEditor id={id} key={id} /> : <ProjectsList />) },
  tasks: { perm: 'tasks', render: (id) => (id ? <TaskEditor id={id} key={id} /> : <TasksPage />) },
  // Kanban und Zeitleiste sind Ansichten der Aufgabenliste; alte Lesezeichen leiten dorthin
  kanban: { perm: 'tasks', render: () => <TaskViewRedirect view="kanban" /> },
  calendar: { perm: 'tasks', render: (_id, m) => <CalendarPage key={m} hideHeaderStats={m === 'meeting'} /> },
  // G25 Termin-Editor (Liste = Kalender)
  appointments: { perm: 'tasks', render: (id, m) => (id ? <AppointmentEditor id={id} key={id} /> : <CalendarPage key={m} />) },
  // G26 Zeiterfassung
  time: { perm: 'tasks', render: () => <TimePage /> },
  gantt: { perm: 'tasks', render: () => <TaskViewRedirect view="timeline" /> },
  tickets: { perm: 'tickets', render: (id) => (id ? <TicketEditor id={id} key={id} /> : <TicketsList />) },
  support: { perm: 'tickets', render: () => <SupportOverview /> },
  'remote-support': { perm: 'tickets', render: () => <RemoteSupportPage /> },
  servers: { perm: 'servers', render: (id) => (id ? <ServerEditor id={id} key={id} /> : <ServersList />) },
  instances: { perm: 'instances', render: (id) => (id ? <InstanceEditor id={id} key={id} /> : <InstancesList />) },
  wordpress: { perm: 'instances', render: () => <WordPressHome /> },
  snippets: { perm: 'snippets', render: () => <SnippetsList /> },
  keys: { perm: 'sshkeys', render: () => <SshKeysPage /> },
  credentials: { perm: 'credentials', render: () => <CredentialsPage /> },
  backup: { perm: 'backup', render: () => <BackupPage /> },
  trash: { render: () => <TrashPage /> },
  'meeting-call': { perm: 'contacts', render: () => <MeetingCall /> },
  meetings: { perm: 'contacts', render: (id) => (id ? <MeetingEditor id={id} key={id} /> : <MeetingsList />) },
  'nvr-live': { render: () => <NotSpecified pageKey="nvr-live" reason="Für Video beschreibt die Altdokumentation eine separate Frigate-Oberfläche. Ohne isolierte Installation, Testkameras und bestätigte Anforderungen wird keine Ansicht erfunden." /> },
  'nvr-cameras': { render: () => <NotSpecified pageKey="nvr-cameras" /> },
  'nvr-recordings': { render: () => <NotSpecified pageKey="nvr-recordings" /> },
  displays: { render: () => <NotSpecified pageKey="displays" reason="Für Display wurden nur Runtime-/Builder-Dateien gefunden; eine Bedienoberfläche ist nicht belegt und wird nicht erfunden." /> },
  ...(ADAPTER_KIND === 'mock' ? { catalog: { render: () => <Catalog /> } } : {}),
};

export function Routes() {
  const route = useRoute();
  const can = useCan();
  const [page = 'dashboard', id] = route.segments;
  const mod = route.params.get('module') ?? 'start';
  const def = ROUTES[page];
  if (!def)
    return (
      <div data-testid="not-found">
        <PageHeader title="Seite nicht gefunden" subtitle={`Die Route „${page}“ existiert nicht.`} />
      </div>
    );
  if (def.perm && !can(`${def.perm}.read`)) return <ForbiddenState what="diesen Bereich" />;
  return <>{def.render(id, mod)}</>;
}
