import type { Id } from '../common';
import type { CustomFieldType } from '../domain';

/**
 * Herkunft einer Listen-ZIP: Namen zu IDs, die nur auf der exportierenden Installation gelten. Der Import ordnet
 * Personen, Adressbücher und Zusatzfelder über den Namen zu, wenn es die ID hier nicht gibt.
 */
export interface PortableOrigin {
  users: { id: Id; displayName: string }[];
  addressBooks: { id: Id; name: string; isDefault: boolean }[];
  customFields: { id: Id; module: 'contacts' | 'articles'; label: string; type: CustomFieldType; sortOrder: number }[];
}

/** Verknüpfung, die beim Import wegfiel, weil es das Ziel hier nicht gibt */
export interface LostLink {
  recordId: Id;
  /** Titel des importierten Datensatzes */
  record: string;
  /** Art des Ziels, siehe LOST_KINDS */
  kind: string;
  target: Id;
  /** Name des Ziels, sofern die Datei ihn kennt (Personen, Zusatzfelder) */
  name?: string;
}

export interface PortableImportResult {
  created: number;
  updated: number;
  skipped: number;
  /** Je abgelehnter Datensatz eine Zeile: „Titel: Grund“ */
  errors: string[];
  /** IDs der abgelehnten Datensätze, gleiche Reihenfolge wie `errors` */
  failed: Id[];
  lost: LostLink[];
  /** Hinweise zu übernommenen Datensätzen (z. B. automatische Verrechnung ausgeschaltet) */
  notes: string[];
}

/** Art des Ziels → Mehrzahl im Text und Liste, die man zuerst importieren kann */
export const LOST_KINDS: Record<string, { plural: string; list?: string }> = {
  contact: { plural: 'Kontakte', list: 'Kontakte' },
  article: { plural: 'Artikel', list: 'Artikel' },
  receipt: { plural: 'Belege', list: 'Belege' },
  bankAccount: { plural: 'Bankkonten', list: 'Bankkonten' },
  transaction: { plural: 'Zahlungen', list: 'Zahlungen' },
  project: { plural: 'Projekte', list: 'Projekte' },
  task: { plural: 'Aufgaben', list: 'Aufgaben' },
  ticket: { plural: 'Tickets', list: 'Tickets' },
  timeEntry: { plural: 'Zeiteinträge', list: 'Zeiterfassung' },
  workItem: { plural: 'Artikel an Aufgaben und Tickets' },
  server: { plural: 'Server', list: 'Server' },
  instance: { plural: 'Instanzen', list: 'Instanzen' },
  sshKey: { plural: 'SSH-Keys', list: 'SSH-Keys' },
  inventory: { plural: 'Geräte', list: 'Geräte' },
  device: { plural: 'Sets', list: 'Sets' },
  file: { plural: 'Dateien' },
  user: { plural: 'Personen' },
  customField: { plural: 'Zusatzfelder' },
  other: { plural: 'andere Einträge' },
};

/** Lesbare Zusammenfassung der weggefallenen Verknüpfungen, je Art eine Zeile */
export function lostSummary(lost: readonly LostLink[]): string[] {
  const by = new Map<string, LostLink[]>();
  for (const l of lost) by.set(l.kind, [...(by.get(l.kind) ?? []), l]);
  return [...by].map(([kind, xs]) => {
    const k = LOST_KINDS[kind] ?? LOST_KINDS.other!;
    const names = [...new Set(xs.map((x) => x.name).filter((x): x is string => !!x))];
    const records = [...new Map(xs.map((x) => [x.recordId, x.record])).values()];
    const where = `${records.slice(0, 5).join(', ')}${records.length > 5 ? ` und ${records.length - 5} weitere` : ''}`;
    const hint = k.list ? ` Zuerst „${k.list}“ importieren, danach diese Datei noch einmal mit „überschreiben“.` : '';
    return `${k.plural}${names.length ? ` (${names.join(', ')})` : ''} gibt es hier nicht, die Verknüpfung fehlt bei: ${where}.${hint}`;
  });
}
