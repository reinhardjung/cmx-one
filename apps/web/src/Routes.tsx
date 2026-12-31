import type { ModuleKey } from '@cmx/contracts';
import { ForbiddenState, PageHeader } from '@cmx/core';
import type { ReactNode } from 'react';
import { ADAPTER_KIND } from './adapters';
import { useApp, useCan } from './app/context';
import { useRoute } from './app/router';
import { ArticleEditor, ArticlesList } from './modules/articles/Articles';
import { Catalog } from './modules/catalog/Catalog';
import { ContactEditor } from './modules/contacts/ContactEditor';
import { ContactsList } from './modules/contacts/ContactsList';
import { KiDashboard } from './modules/employee/KiDashboard';
import { AssistantPage } from './modules/assistant/Assistant';
import { Dashboard } from './modules/dashboard/Dashboard';
import { FilesPage, VaultPage } from './modules/files/Files';
import { CredentialEditor } from './modules/server/CredentialEditor';
import { CredentialsPage } from './modules/server/Credentials';
import { SshKeyEditor } from './modules/server/SshKeyEditor';
import { InventoryPage } from './modules/inventory/Inventory';
import { InventoryEditor } from './modules/inventory/InventoryEditor';
import { HandoverEditor, InventoryHandoversPage } from './modules/inventory/InventoryHandovers';
import { InventorySetEditor, InventorySetsPage } from './modules/inventory/InventorySets';
import { InventoryUsagePage } from './modules/inventory/InventoryUsage';
import { InventoryScanPage } from './modules/inventory/InventoryScan';
import { BackupPage } from './modules/misc/Backup';
import { SystemDashboard } from './modules/system/SystemDashboard';
import { SystemDataPage } from './modules/system/SystemData';
import { NetscanPage } from './modules/server/Netscan';
import { SitescanPage } from './modules/server/Sitescan';
import { SitescanEditor } from './modules/server/SitescanEditor';
import { NetscanEditor } from './modules/server/NetscanEditor';
import { WebscanPage } from './modules/server/Webscan';
import { WebscanEditor } from './modules/server/WebscanEditor';
import { MailScanPage } from './modules/mail/MailScan';
import { MailscanEditor } from './modules/mail/MailscanEditor';
import { SystemPackagesPage } from './modules/system/SystemPackages';
import { SystemNetplanPage } from './modules/system/SystemNetplan';
import { SystemVpnPage } from './modules/system/SystemVpn';
import { SystemUpdatesPage } from './modules/system/SystemUpdates';
import { MeetingCall } from './modules/misc/MeetingCall';
import { MeetingEditor, MeetingsList } from './modules/misc/Meetings';
import { TrashPage } from './modules/misc/Trash';
import { Payments } from './modules/payments/Payments';
import { MailPage, WebmailLogin } from './modules/mail/Mail';
import { NewsletterPage } from './modules/newsletter/Newsletter';
import { VideoPage } from './modules/integrations/Video';
import { DisplaysPage } from './modules/integrations/Display';
import { TemplatesPage } from './modules/displays/Templates';
import { TilesPage } from './modules/displays/Tiles';
import { MonitorDashboard, MonitorDetailPage } from './modules/monitor/Monitor';
import { VisitorsPage } from './modules/monitor/Visitors';
import { AppointmentEditor } from './modules/projects/Appointments';
import { TimePage } from './modules/projects/TimeTracking';
import { CalendarPage } from './modules/projects/Calendar';
import { ProjectEditor } from './modules/projects/ProjectEditor';
import { ProjectsList } from './modules/projects/Projects';
import { TaskEditor } from './modules/projects/TaskEditor';
import { TasksPage, TaskViewRedirect } from './modules/projects/Tasks';
import { TicketEditor } from './modules/projects/TicketEditor';
import { SupportOverview, TicketsList } from './modules/projects/Tickets';
import { RemoteSupportPage } from './modules/projects/RemoteSupport';
import { ReceiptEditor, ReceiptsList } from './modules/receipts/Receipts';
import { AgreementEditor, AgreementsPage } from './modules/receipts/Agreements';
import { BudgetEditor, BudgetPage } from './modules/receipts/Budget';
import { KnowledgeEditor, KnowledgeList } from './modules/projects/Knowledge';
import { SnippetEditor } from './modules/server/SnippetEditor';
import { TransactionEditor } from './modules/payments/TransactionEditor';
import { BankAccountEditor } from './modules/payments/BankAccountEditor';
import { TimeEntryEditor } from './modules/projects/TimeEntryEditor';
import { VaultNoteEditor } from './modules/files/VaultNoteEditor';
import { AddressBookEditor } from './modules/contacts/AddressBookEditor';
import { SenderEditor } from './modules/senders/SenderEditor';
import { ReceiptInboxEditor } from './modules/receipts/ReceiptInboxEditor';
import { TicketInboxEditor } from './modules/projects/TicketInboxEditor';
import { InstanceEditor, InstancesList, ServerEditor, ServersList, SnippetsList, SshKeysPage } from './modules/server/Server';

type RouteDef = { perm?: ModuleKey; adminOnly?: boolean; render: (id: string | undefined, module: string) => ReactNode };

const files = (key: string): RouteDef => ({ perm: 'files', render: () => <FilesPage pageKey={key} key={key} /> });

const ROUTES: Record<string, RouteDef> = {
  dashboard: { perm: 'dashboard', render: (_id, m) => <Dashboard key={m} /> },
  contacts: { perm: 'contacts', render: (id) => (id ? <ContactEditor id={id} key={id} /> : <ContactsList />) },
  articles: { perm: 'articles', render: (id, m) => (id ? <ArticleEditor id={id} key={id} /> : <ArticlesList shopOnly={m === 'shop'} key={m} />) },
  receipts: { perm: 'receipts', render: (id) => (id ? <ReceiptEditor id={id} key={id} /> : <ReceiptsList />) },
  // Verträge und Abos (20.12.2026)
  agreements: { perm: 'receipts', render: (id) => (id ? <AgreementEditor id={id} key={id} /> : <AgreementsPage />) },
  // Budgetposten (22.12.2026, Regel 114)
  budget: { perm: 'budget', render: (id) => (id ? <BudgetEditor id={id} key={id} /> : <BudgetPage />) },
  // Wissen (20.12.2026)
  knowledge: { perm: 'tickets', render: (id) => (id ? <KnowledgeEditor id={id} key={id} /> : <KnowledgeList />) },
  payments: { perm: 'payments', render: (id) => (id ? <TransactionEditor id={id} key={id} /> : <Payments />) },
  // Liste = Zahlungen → Bankkonten
  'bank-accounts': { perm: 'payments', render: (id) => (id ? <BankAccountEditor id={id} key={id} /> : <Payments tab="accounts" />) },
  inventory: { perm: 'inventory', render: (id) => (id ? <InventoryEditor id={id} key={id} /> : <InventoryPage />) },
  // Bereich Inventar (17.12.2026)
  'inventory-sets': { perm: 'inventory', render: (id) => (id ? <InventorySetEditor id={id} key={id} /> : <InventorySetsPage />) },
  'inventory-usage': { perm: 'inventory', render: () => <InventoryUsagePage /> },
  'inventory-handovers': { perm: 'inventory', render: (id) => (id ? <HandoverEditor id={id} key={id} /> : <InventoryHandoversPage />) },
  'inventory-scan': { perm: 'inventory', render: () => <InventoryScanPage /> },
  files: files('files'),
  images: files('images'),
  videos: files('videos'),
  'files-projects': files('files-projects'),
  'files-support': files('files-support'),
  'files-emails': files('files-emails'),
  'files-business': files('files-business'),
  'files-office': files('files-office'),
  'files-dms': files('files-dms'),
  vault: { perm: 'vault', render: (id) => (id ? <VaultNoteEditor id={id} key={id} /> : <VaultPage />) },
  projects: { perm: 'projects', render: (id) => (id ? <ProjectEditor id={id} key={id} /> : <ProjectsList />) },
  tasks: { perm: 'tasks', render: (id) => (id ? <TaskEditor id={id} key={id} /> : <TasksPage />) },
  // Kanban und Zeitleiste sind Ansichten der Aufgabenliste; alte Lesezeichen leiten dorthin
  kanban: { perm: 'tasks', render: () => <TaskViewRedirect view="kanban" /> },
  calendar: { perm: 'tasks', render: (_id, m) => <CalendarPage key={m} hideHeaderStats={m === 'meeting'} /> },
  // G25 Termin-Editor (Liste = Kalender)
  appointments: { perm: 'tasks', render: (id, m) => (id ? <AppointmentEditor id={id} key={id} /> : <CalendarPage key={m} />) },
  // G26 Zeiterfassung
  time: { perm: 'tasks', render: (id) => (id ? <TimeEntryEditor id={id} key={id} /> : <TimePage />) },
  gantt: { perm: 'tasks', render: () => <TaskViewRedirect view="timeline" /> },
  tickets: { perm: 'tickets', render: (id) => (id ? <TicketEditor id={id} key={id} /> : <TicketsList />) },
  support: { perm: 'tickets', render: () => <SupportOverview /> },
  'remote-support': { perm: 'tickets', render: () => <RemoteSupportPage /> },
  servers: { perm: 'servers', render: (id) => (id ? <ServerEditor id={id} key={id} /> : <ServersList />) },
  instances: { perm: 'instances', render: (id) => (id ? <InstanceEditor id={id} key={id} /> : <InstancesList />) },
  // Websites sind Instanzen vom Typ „Astro“ (Entscheid 14.12.2026) – alte Links landen in der Instanzenliste
  websites: { perm: 'instances', render: () => <InstancesList /> },
  snippets: { perm: 'snippets', render: (id) => (id ? <SnippetEditor id={id} key={id} /> : <SnippetsList />) },
  keys: { perm: 'sshkeys', render: (id) => (id ? <SshKeyEditor id={id} key={id} /> : <SshKeysPage />) },
  netscan: { perm: 'files', adminOnly: true, render: (id) => (id ? <NetscanEditor id={id} key={id} /> : <NetscanPage />) },
  sitescan: { perm: 'files', adminOnly: true, render: (id) => (id ? <SitescanEditor id={id} key={id} /> : <SitescanPage />) },
  webscan: { perm: 'files', adminOnly: true, render: (id) => (id ? <WebscanEditor id={id} key={id} /> : <WebscanPage />) },
  credentials: { perm: 'credentials', render: (id) => (id ? <CredentialEditor id={id} key={id} /> : <CredentialsPage />) },
  // aus den Einstellungen geöffnet (Regel 111)
  'address-books': { perm: 'contacts', render: (id) => <AddressBookEditor id={id ?? 'new'} key={id} /> },
  'ticket-inboxes': { perm: 'tickets', adminOnly: true, render: (id) => <TicketInboxEditor id={id ?? 'new'} key={id} /> },
  senders: { adminOnly: true, render: (id) => <SenderEditor id={id ?? 'new'} key={id} /> },
  'receipt-inboxes': { perm: 'receipts', adminOnly: true, render: (id) => <ReceiptInboxEditor id={id ?? 'new'} key={id} /> },
  backup: { perm: 'backup', adminOnly: true, render: () => <BackupPage /> },
  // Dashboard im Bereich System (31.12.2026, Regel 185)
  system: { adminOnly: true, render: () => <SystemDashboard /> },
  'system-data': { adminOnly: true, render: () => <SystemDataPage /> },
  'system-updates': { adminOnly: true, render: (id) => <SystemUpdatesPage id={id} key={id ?? 'all'} /> },
  'system-packages': { adminOnly: true, render: () => <SystemPackagesPage /> },
  'system-vpn': { adminOnly: true, render: () => <SystemVpnPage /> },
  'system-netplan': { adminOnly: true, render: () => <SystemNetplanPage /> },
  mailscan: { perm: 'files', adminOnly: true, render: (id) => (id ? <MailscanEditor id={id} key={id} /> : <MailScanPage />) },
  ki: { render: () => <KiDashboard /> },
  assistant: { render: (id) => <AssistantPage id={id} /> },
  trash: { render: () => <TrashPage /> },
  // Mail-Dashboard (15.12.2026): Übersicht des eigenen Postfachs, Webmail auf Knopfdruck
  mail: { render: () => <MailPage /> },
  // Webmail-Anmeldung über CMX (16.12.2026): Ziel der Weiterleitung von der Anmeldeseite des Webmails
  'webmail-login': { render: () => <WebmailLogin /> },
  'meeting-call': { perm: 'contacts', render: () => <MeetingCall /> },
  meetings: { perm: 'contacts', render: (id) => (id ? <MeetingEditor id={id} key={id} /> : <MeetingsList />) },
  // Video unter System (16.12.2026): eine Seite; alte Adressen (Live, Kameras, Aufnahmen) zeigen dieselbe Seite
  video: { render: () => <VideoPage /> },
  // Newsletter (Listmonk, 16.12.2026): Business, nur Administration
  newsletter: { adminOnly: true, render: () => <NewsletterPage /> },
  'nvr-live': { render: () => <VideoPage /> },
  'nvr-cameras': { render: () => <VideoPage /> },
  'nvr-recordings': { render: () => <VideoPage /> },
  displays: { render: () => <DisplaysPage /> },
  'display-templates': { render: () => <TemplatesPage /> },
  'display-tiles': { render: () => <TilesPage /> },
  // nur Administration (Entscheid 15.12.2026)
  monitoring: { perm: 'servers', adminOnly: true, render: (id) => (id === 'umami' ? <VisitorsPage /> : id ? <MonitorDetailPage source={id} key={id} /> : <MonitorDashboard />) },
  ...(ADAPTER_KIND === 'mock' ? { catalog: { render: () => <Catalog /> } } : {}),
};

export function Routes() {
  const route = useRoute();
  const can = useCan();
  const { session } = useApp();
  const [page = 'dashboard', id] = route.segments;
  const mod = route.params.get('module') ?? 'start';
  const def = ROUTES[page];
  if (!def)
    return (
      <div data-testid="not-found">
        <PageHeader title="Seite nicht gefunden" subtitle={`Die Route „${page}“ existiert nicht.`} />
      </div>
    );
  if ((def.perm && !can(`${def.perm}.read`)) || (def.adminOnly && session.user.role !== 'admin')) return <ForbiddenState what="diesen Bereich" />;
  return <>{def.render(id, mod)}</>;
}
