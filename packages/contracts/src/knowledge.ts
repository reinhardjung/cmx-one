/**
 * Wissen (Reiny 20.12.2026): Textbausteine und Anleitungen in einer Liste (Bereich Tickets). Ein Eintrag ohne „Für
 * Kunden sichtbar“ ist ein interner Textbaustein; mit dem Schalter erscheint er zusätzlich als Anleitung auf der
 * öffentlichen Hilfeseite help.<Domain> (ohne Anmeldung). Im Ticket fügt „Textbaustein einfügen“ den Text ins
 * Antwortfeld ein und füllt die Platzhalter aus; danach lässt er sich noch ändern.
 * Reine Funktionen – gemeinsam für Server, Mock und Oberfläche.
 */
import type { Id, IsoDateTime, RecordMeta } from './common';
import type { Note } from './domain';
import type { RegionInfo } from './region';
import { richTextToPlain, RICH_TEXT_MAX } from './rich-text';

export interface KnowledgeEntry extends RecordMeta {
  /** Kachel „Interne Notizen“ (Regel 106); nur fürs Team, nie für Kunden */
  notes?: Note[];
  title: string;
  /** Text (eingeschränktes HTML wie die Artikelbeschreibung) */
  body: string;
  /** Kategorie (Nachschlagetabelle „Wissenskategorien“) */
  categoryId: Id | null;
  /** Stichwörter für die Suche (frei, durch Komma getrennt) */
  keywords: string;
  /** Für Kunden sichtbar: erscheint auf der Hilfeseite help.<Domain> */
  public: boolean;
  /** Bilder und Dateien (auf der Hilfeseite nur bei sichtbaren Einträgen) */
  fileIds: Id[];
  /** Zuständige Person (Regel 176) */
  responsibleUserId?: Id | null;
}
export type KnowledgeEntryInput = Omit<KnowledgeEntry, keyof RecordMeta>;

export const emptyKnowledgeEntry = (): KnowledgeEntryInput => ({ title: '', body: '', categoryId: null, keywords: '', public: false, fileIds: [], notes: [] });

export function knowledgeIssues(e: Partial<KnowledgeEntryInput>): { field: string; message: string }[] {
  const out: { field: string; message: string }[] = [];
  if (typeof e.title !== 'string' || !e.title.trim()) out.push({ field: 'title', message: 'Titel ist erforderlich.' });
  else if (e.title.length > 200) out.push({ field: 'title', message: 'Titel höchstens 200 Zeichen.' });
  if (typeof e.body !== 'string' || !richTextToPlain(e.body).trim()) out.push({ field: 'body', message: 'Text ist erforderlich.' });
  else if (e.body.length > RICH_TEXT_MAX) out.push({ field: 'body', message: 'Text ist zu lang.' });
  if (typeof e.keywords === 'string' && e.keywords.length > 500) out.push({ field: 'keywords', message: 'Stichwörter höchstens 500 Zeichen.' });
  return out;
}

/** Platzhalter im Text, die beim Einfügen ins Ticket ausgefüllt werden */
export const KNOWLEDGE_PLACEHOLDERS = [
  { key: 'Vorname', hint: 'Vorname des Kontakts' },
  { key: 'Nachname', hint: 'Nachname des Kontakts' },
  { key: 'Name', hint: 'ganzer Name des Kontakts (bzw. der Organisation)' },
  { key: 'Ticketnummer', hint: 'z. B. T-000123' },
  { key: 'Betreff', hint: 'Betreff des Tickets' },
  { key: 'Mein Name', hint: 'dein Name' },
  { key: 'Link', hint: 'Link zur Anleitung auf der Hilfeseite (nur bei sichtbaren Einträgen)' },
] as const;
export type KnowledgePlaceholder = (typeof KNOWLEDGE_PLACEHOLDERS)[number]['key'];

/** Platzhalter {Name} ersetzen; unbekannte bleiben stehen, fehlende Werte werden leer (überzählige Leerzeichen weg). */
export function fillPlaceholders(text: string, values: Partial<Record<KnowledgePlaceholder, string | null | undefined>>): string {
  return text
    .replace(/\{(Vorname|Nachname|Name|Ticketnummer|Betreff|Mein Name|Link)\}/g, (_all, k: KnowledgePlaceholder) => (values[k] ?? '').trim())
    .replace(/[ \t]+([,.!?])/g, '$1')
    .replace(/[ \t]{2,}/g, ' ');
}

/** Text eines Eintrags fürs Antwortfeld (Klartext, Platzhalter ausgefüllt) */
export const knowledgeReplyText = (e: Pick<KnowledgeEntry, 'body'>, values: Partial<Record<KnowledgePlaceholder, string | null | undefined>>) => fillPlaceholders(richTextToPlain(e.body), values);

/** Adresse einer Anleitung auf der Hilfeseite: echter Pfad, damit die Linkvorschau (WhatsApp, Teams, Mail) die Anleitung kennt */
export const helpEntryUrl = (helpUrl: string, id: Id) => `${helpUrl.replace(/\/$/, '')}/${id}`;
/** Titel der Hilfeseite im Browser und in der Linkvorschau */
export const helpPageTitle = (title: string) => (title === 'Hilfe' ? title : `Hilfe · ${title}`);

/** Suche: alle Wörter müssen in Titel, Stichwörtern oder Text vorkommen (ohne Gross-/Kleinschreibung) */
export function knowledgeMatches(e: Pick<KnowledgeEntry, 'title' | 'keywords' | 'body'>, q: string): boolean {
  const words = q.toLocaleLowerCase('de-CH').split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = `${e.title} ${e.keywords} ${richTextToPlain(e.body)}`.toLocaleLowerCase('de-CH');
  return words.every((w) => hay.includes(w));
}

/* -------------------------------------------------------------------- Hilfeseite (öffentlich, ohne Anmeldung) */
export interface HelpInfo {
  /** Name der Firma (Absender) für den Seitenkopf */
  title: string;
  /** Adresse für Anfragen (erster aktiver Ticket-Eingang), null = keine */
  contactEmail: string | null;
  /** Land und Zeitzone der Installation (Regel 173) */
  region: RegionInfo;
  categories: { id: Id; label: string; count: number }[];
}
export interface HelpEntrySummary {
  id: Id;
  title: string;
  categoryId: Id | null;
  category: string;
  excerpt: string;
  updatedAt: IsoDateTime;
}
export interface HelpEntry extends HelpEntrySummary {
  /** bereinigtes HTML */
  html: string;
  /** Bilder und Dateien der Anleitung (öffentlich abrufbar über /api/v1/help/files/:id) */
  files: { id: Id; name: string; image: boolean }[];
}
export const HELP_EXCERPT = 180;
export const helpExcerpt = (body: string) => {
  const t = richTextToPlain(body).replace(/\s+/g, ' ').trim();
  return t.length > HELP_EXCERPT ? `${t.slice(0, HELP_EXCERPT - 1).trimEnd()}…` : t;
};
