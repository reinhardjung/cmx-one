/**
 * System → Daten: Kachel „Datensätze“ (Reiny 25.12.2026). Zählt nur, was man selbst erfasst: je Eintrag eins, ohne dessen
 * Teile (Adressen, Positionen, Verläufe) und ohne alles, was CMX One von selbst sammelt (Messwerte, Alarme, Scans).
 * Export und Löschen umfassen weiterhin alle Tabellen. Neue Module mit eigenen Einträgen hier ergänzen.
 */
export const DATA_GROUPS: { name: string; tables: string[] }[] = [
  { name: 'Kontakte', tables: ['contact'] },
  { name: 'Belege, Artikel und Budget', tables: ['receipt', 'article', 'agreement', 'budget_item'] },
  { name: 'Tickets, Projekte und Termine', tables: ['ticket', 'project', 'task', 'time_entry', 'appointment', 'video_meeting'] },
  { name: 'Server und Websites', tables: ['server', 'instance', 'snippet', 'credential', 'ssh_public_key', 'display_device', 'net_scan_request'] },
  { name: 'Dateien, Inventar und Wissen', tables: ['file', 'inventory_item', 'inventory_device', 'inventory_handover', 'knowledge_entry'] },
];

/** Eigene Einträge je Bereich, grösster zuerst */
export const dataGroups = (counts: Record<string, number>): { name: string; rows: number }[] =>
  DATA_GROUPS.map((g) => ({ name: g.name, rows: g.tables.reduce((n, t) => n + (counts[t] ?? 0), 0) })).sort((a, b) => b.rows - a.rows);
