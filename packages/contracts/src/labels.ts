/**
 * Anzeigetexte fester Systemwerte. UI, Mock-Adapter und Backend (Filter/Sortierung/Suche) nutzen dieselben Texte.
 */
import type { HealthStatus, InventoryPartStatus, ProjectStatus, ReceiptStatus, SnippetScope, TaskStatus, TicketStatus } from './domain';

export const PART_STATUS_TEXT: Record<InventoryPartStatus, string> = { stock: 'Lager', lent: 'Verliehen', stolen: 'Gestohlen', defective: 'Defekt' };
export const HEALTH_TEXT: Record<HealthStatus, string> = { active: 'Aktiv', warning: 'Warnung', error: 'Fehler', unknown: 'Unbekannt' };
export const PROJECT_STATUS_TEXT: Record<ProjectStatus, string> = { planned: 'Geplant', in_progress: 'In Arbeit', done: 'Abgeschlossen', on_hold: 'Pausiert' };
export const TASK_STATUS_TEXT: Record<TaskStatus, string> = { open: 'Offen', in_progress: 'In Arbeit', done: 'Abgeschlossen' };
export const TICKET_STATUS_TEXT: Record<TicketStatus, string> = { open: 'Offen', in_progress: 'In Bearbeitung', waiting: 'Wartet', closed: 'Abgeschlossen' };
export const SNIPPET_SCOPE_TEXT: Record<SnippetScope, string> = { general: 'Allgemein', server: 'Server', instance: 'Instanz' };
export const RECEIPT_ORIGIN_TEXT = { created: 'Eigenbeleg', received: 'Fremdbeleg' } as const;
export const RECEIPT_STATUS_TEXT: Record<ReceiptStatus, string> = { draft: 'Entwurf', review: 'In Prüfung', sent: 'Versendet', accepted: 'Angenommen', cancelled: 'Storniert' };

export const ENTITY_LABEL: Record<string, string> = {
  contact: 'Kontakt',
  article: 'Artikel',
  receipt: 'Beleg',
  project: 'Projekt',
  task: 'Aufgabe',
  ticket: 'Ticket',
  file: 'Datei',
  server: 'Server',
  instance: 'Instanz',
  inventory: 'Inventar',
  device: 'Gerät',
  handover: 'Übergabe',
  snippet: 'Snippet',
  sshkey: 'SSH-Schlüssel',
  bankaccount: 'Bankkonto',
  transaction: 'Buchung',
  credential: 'Zugangsdaten',
};

/** Footer-Dienste (Entscheidung O8, 27.11.2026 bestätigt). */
export const INTEGRATION_SERVICES = [
  { key: 'uptime', label: 'Verfügbarkeit', integration: 'Uptime Kuma' },
  { key: 'servers', label: 'Serverüberwachung', integration: 'Beszel' },
  { key: 'patch', label: 'Updates', integration: 'PatchMon' },
  { key: 'security', label: 'Sicherheit', integration: 'Wazuh / CrowdSec' },
  { key: 'ai', label: 'KI-Assistent', integration: 'Ollama / Qwen (selbst betrieben)' },
  { key: 'network', label: 'Netzwerk', integration: 'NetBird' },
  { key: 'search', label: 'Suche & Statistik', integration: 'Meilisearch' },
] as const;

export const PRIORITY_TEXT: Record<import('./domain').Priority, string> = { low: 'Niedrig', normal: 'Normal', high: 'Hoch', urgent: 'Dringend' };
