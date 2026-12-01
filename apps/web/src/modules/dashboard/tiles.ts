/** Dashboard-Kacheln (R02/R15). `module` verknüpft die Kachel mit der Modulsichtbarkeit. */
export const DASHBOARD_TILES = [
  { key: 'servers', label: 'Server', module: 'server' },
  { key: 'instances', label: 'Instanzen', module: 'server' },
  { key: 'projects', label: 'Projekte', module: 'projects' },
  { key: 'contacts', label: 'Kontakte', module: 'start' },
  { key: 'receipts', label: 'Belege', module: 'business' },
  { key: 'articles', label: 'Artikel', module: 'business' },
  { key: 'files', label: 'Dateien', module: 'files' },
  { key: 'tickets', label: 'Tickets', module: 'tickets' },
  { key: 'serverStatus', label: 'Serverstatus', module: 'server' },
  { key: 'projectsOverview', label: 'Projekte im Blick', module: 'projects' },
  { key: 'recentFiles', label: 'Zuletzt geänderte Dateien', module: 'files' },
  // Altversion Portal: Übersichtskarten mit Grösse klein/mittel/gross
  { key: 'appointments', label: 'Nächste Termine', module: 'projects' },
  { key: 'anniversaries', label: 'Jahrestage', module: 'start' },
  { key: 'recentContacts', label: 'Aktuelle Kontakte', module: 'start' },
  { key: 'unreadMail', label: 'Neue E-Mails', module: 'start' },
  { key: 'favoriteLinks', label: 'Lieblinks', module: 'start' },
  { key: 'recentReceipts', label: 'Letzte Belege', module: 'business' },
  { key: 'unpaidInvoices', label: 'Offene Rechnungen', module: 'business' },
] as const;
export type TileKey = (typeof DASHBOARD_TILES)[number]['key'];
