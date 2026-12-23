/**
 * Claude für Websites (Reiny 23.12.2026): die einzige Ausnahme von „keine externen KI-Dienste“ (SECURITY.md, ADR-05).
 * Jede Installation nutzt ihren eigenen API-Schlüssel der Claude Console; ohne Schlüssel ist die Funktion aus. An
 * Anthropic gehen nur Beschreibung, dafür ausgewählte Bilder, Dateien des Website-Repos und Fehlermeldungen des Builds.
 */
import type { FieldError, IsoDateTime } from './common';

/**
 * AGB von CMX One, Ziffer 9 (Wortlaut am 23.12.2026 von Reiny freigegeben). Die Administration stimmt beim Einschalten zu;
 * festgehalten wird, wer wann welcher Fassung zugestimmt hat. Ändert sich der Wortlaut, bekommt er eine neue Fassung: Dann
 * ist die Funktion aus, bis wieder zugestimmt wurde.
 */
export const CLAUDE_TERMS = {
  version: '2026-12-23',
  label: 'Ziffer 9, Fassung vom 23.12.2026',
  url: 'https://cloudmeister.one/agb/',
  title: 'Website mit Claude erstellen',
  text: [
    { title: '', text: 'CMX One kann aus einer Beschreibung des Partners eine Website erstellen. Dafür nutzt CMX One das KI-Modell Claude von Anthropic. Die Funktion ist ausgeschaltet, bis der Partner einen eigenen API-Schlüssel hinterlegt und sie einschaltet.' },
    { title: 'Vertrag und Kosten.', text: 'Den API-Schlüssel bezieht der Partner direkt bei Anthropic (Claude Console). Für die Nutzung gelten die Bedingungen von Anthropic, und Anthropic verrechnet die Kosten direkt dem Partner. Die Kostengrenzen in CMX One sind eine Hilfe. Massgebend ist die Abrechnung von Anthropic.' },
    { title: 'Daten.', text: 'An Anthropic gehen die Beschreibung mit allen darin gemachten Angaben, die dafür ausgewählten Bilder, die Dateien der betreffenden Website und Fehlermeldungen aus deren Erstellung. Andere Daten aus CMX One, zum Beispiel Kontakte, Tickets, E-Mails oder Zugangsdaten, werden nicht übermittelt. Der Partner gibt keine vertraulichen Angaben und keine besonders schützenswerten Personendaten ein. Erstellt er eine Website für einen Kunden, informiert er diesen vorher und holt die nötige Genehmigung ein.' },
    { title: 'Prüfung.', text: 'Eine neue Website erscheint zuerst auf einer Vorschau-Adresse. Der Partner prüft sie und schaltet sie selbst live. Er ist für den veröffentlichten Inhalt verantwortlich, insbesondere für die Richtigkeit der Angaben, die Rechte an Texten und Bildern, das Impressum und die Datenschutzerklärung. Impressum und Datenschutzerklärung erstellt Claude nur als Gerüst. Der Partner ergänzt sie und lässt sie bei Bedarf rechtlich prüfen.' },
    { title: 'Gewähr.', text: 'Von einer KI erstellte Inhalte können falsch oder unvollständig sein oder Inhalten Dritter gleichen. Soweit gesetzlich zulässig, übernimmt CLOUD Meister keine Gewähr für diese Inhalte, für daran bestehende Rechte und für die Verfügbarkeit von Claude.' },
  ],
} as const;

/** Preise in USD je 1 Mio. Tokens (23.12.2026, https://platform.claude.com/docs/en/about-claude/pricing); Cache schreiben: 5 Minuten */
export interface ClaudeModel {
  id: string;
  label: string;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}
export const CLAUDE_MODELS: ClaudeModel[] = [
  { id: 'claude-opus-5-6', label: 'Claude Opus 5.6', input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  { id: 'claude-sonnet-5-6', label: 'Claude Sonnet 5.6 (günstiger)', input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
];
export const claudeModelLabel = (id: string) => CLAUDE_MODELS.find((m) => m.id === id)?.label.replace(/ \(.*$/, '') ?? id;

export interface ClaudeSettings {
  enabled: boolean;
  /** API-Schlüssel wird nie zurückgegeben, auch nicht teilweise */
  apiKeyConfigured: boolean;
  model: string;
  /** Höchstkosten in USD */
  runLimitUsd: number;
  monthLimitUsd: number;
  /** Verbrauch des laufenden Monats in USD, berechnet aus den gespeicherten Läufen */
  monthUsedUsd: number;
  /** Zustimmung zur aktuellen Fassung der AGB; null = noch nicht zugestimmt, die Funktion bleibt aus */
  termsAccepted: { at: IsoDateTime; by: string } | null;
  /** 0 = noch nie gespeichert */
  version: number;
}

export interface ClaudeSettingsInput {
  enabled: boolean;
  /** neuer Schlüssel; leer/fehlend = bisheriger bleibt */
  apiKey?: string;
  clearApiKey?: boolean;
  /** Fassung der AGB, der gerade zugestimmt wird */
  acceptTerms?: string;
  model: string;
  runLimitUsd: number;
  monthLimitUsd: number;
  expectedVersion: number;
}

export const CLAUDE_KEY_RE = /^sk-ant-[A-Za-z0-9_-]{16,300}$/;

/** keyStored: es ist schon ein Schlüssel hinterlegt; termsAccepted: der aktuellen Fassung der AGB ist schon zugestimmt */
export function claudeSettingsIssues(i: Omit<ClaudeSettingsInput, 'expectedVersion'>, keyStored: boolean, termsAccepted: boolean): FieldError[] {
  const e: FieldError[] = [];
  if (!CLAUDE_MODELS.some((m) => m.id === i.model)) e.push({ field: 'model', message: 'Modell wählen.' });
  if (i.apiKey && !CLAUDE_KEY_RE.test(i.apiKey)) e.push({ field: 'apiKey', message: 'Das ist kein API-Schlüssel der Claude Console (beginnt mit „sk-ant-“).' });
  const money = (v: number, max: number) => typeof v === 'number' && Number.isFinite(v) && v >= 0.5 && v <= max;
  if (!money(i.runLimitUsd, 100)) e.push({ field: 'runLimitUsd', message: 'Betrag zwischen 0.50 und 100 USD.' });
  if (!money(i.monthLimitUsd, 10_000)) e.push({ field: 'monthLimitUsd', message: 'Betrag zwischen 0.50 und 10 000 USD.' });
  else if (money(i.runLimitUsd, 100) && i.monthLimitUsd < i.runLimitUsd) e.push({ field: 'monthLimitUsd', message: 'Nicht kleiner als die Höchstkosten pro Lauf.' });
  if (i.enabled && !i.apiKey && (i.clearApiKey || !keyStored)) e.push({ field: 'enabled', message: 'Zum Einschalten zuerst einen API-Schlüssel eintragen.' });
  if (i.acceptTerms !== undefined && i.acceptTerms !== CLAUDE_TERMS.version) e.push({ field: 'acceptTerms', message: 'Die AGB wurden inzwischen angepasst. Bitte neu laden.' });
  else if (i.enabled && !termsAccepted && !i.acceptTerms) e.push({ field: 'acceptTerms', message: 'Zum Einschalten den AGB zustimmen.' });
  return e;
}
