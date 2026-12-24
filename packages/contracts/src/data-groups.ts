/**
 * System → Daten: Kachel „Datensätze“ (Reiny 25.12.2026). Fasst die Tabellen zu verständlichen Bereichen zusammen.
 * Der erste Treffer gilt. Neue Tabellen hier zuordnen (geprüft in tests/server/data-transfer.test.ts); ohne Treffer
 * zählen sie zu „Übriges“, damit die Bereiche zusammen immer die Gesamtzahl ergeben.
 */
const OTHER = 'Dateien, Inventar und Übriges';
const GROUPS: [name: string, tables: RegExp][] = [
  // vor „Server und Websites“: Messwerte, Meldungen und Prüfergebnisse, die CMX One selbst sammelt
  ['Überwachung und Sicherheit', /^(alarm_|monitor|display_history$|fleet_|host_security|host_container$|instance_(uptime|security|waf)|net_|web_?scan|spam_|wp_(advisory|vuln|scan|php_error))/],
  ['Kontakte mit Adressen und Nummern', /^(contact|address|communication_|user_self_contact$)/],
  ['Belege, Artikel und Budget', /^(receipt|article|agreement|payment|partial_payment|payrexx_|bank|camt_|budget|shop_)/],
  ['Tickets, Projekte und Termine', /^(ticket|project|task|time_?entr|activit|work_?item|sla_|inbound_mail$|sms_message$|appointment|calendar_|video_?meeting|meeting_)/],
  ['Server und Websites', /^(server|instance|host_action$|hosting_|site_(?!logo)|website|wp_|snippet|ssh_|credential|claude_)/],
  [OTHER, /^(file|folder|dav_|system_document$|inventory_|knowledge_|note$|record_|display_|user_dashboard_tile$|ai_|custom_field_|lookup_value$|site_logo$|update_note_seen$)/],
];

export const dataGroupOf = (table: string): string | undefined => GROUPS.find(([, re]) => re.test(table))?.[0];

/** Datensätze je Bereich, grösster zuerst, „Übriges“ immer zuletzt */
export function dataGroups(counts: Record<string, number>): { name: string; rows: number }[] {
  const sums = new Map(GROUPS.map(([name]) => [name, 0]));
  for (const [table, n] of Object.entries(counts)) {
    const name = dataGroupOf(table) ?? OTHER;
    sums.set(name, sums.get(name)! + n);
  }
  return [...sums].map(([name, rows]) => ({ name, rows })).sort((a, b) => Number(a.name === OTHER) - Number(b.name === OTHER) || b.rows - a.rows);
}
