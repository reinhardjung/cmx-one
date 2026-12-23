/**
 * Claude für Websites (Reiny 23.12.2026): die einzige Ausnahme von „keine externen KI-Dienste“ (SECURITY.md, ADR-05).
 * Jede Installation nutzt ihren eigenen API-Schlüssel der Claude Console; ohne Schlüssel ist die Funktion aus. An
 * Anthropic gehen nur Beschreibung, dafür ausgewählte Bilder, Dateien des Website-Repos und Fehlermeldungen des Builds.
 */
import type { FieldError } from './common';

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
  /** 0 = noch nie gespeichert */
  version: number;
}

export interface ClaudeSettingsInput {
  enabled: boolean;
  /** neuer Schlüssel; leer/fehlend = bisheriger bleibt */
  apiKey?: string;
  clearApiKey?: boolean;
  model: string;
  runLimitUsd: number;
  monthLimitUsd: number;
  expectedVersion: number;
}

export const CLAUDE_KEY_RE = /^sk-ant-[A-Za-z0-9_-]{16,300}$/;

/** keyStored: es ist schon ein Schlüssel hinterlegt */
export function claudeSettingsIssues(i: Omit<ClaudeSettingsInput, 'expectedVersion'>, keyStored: boolean): FieldError[] {
  const e: FieldError[] = [];
  if (!CLAUDE_MODELS.some((m) => m.id === i.model)) e.push({ field: 'model', message: 'Modell wählen.' });
  if (i.apiKey && !CLAUDE_KEY_RE.test(i.apiKey)) e.push({ field: 'apiKey', message: 'Das ist kein API-Schlüssel der Claude Console (beginnt mit „sk-ant-“).' });
  const money = (v: number, max: number) => typeof v === 'number' && Number.isFinite(v) && v >= 0.5 && v <= max;
  if (!money(i.runLimitUsd, 100)) e.push({ field: 'runLimitUsd', message: 'Betrag zwischen 0.50 und 100 USD.' });
  if (!money(i.monthLimitUsd, 10_000)) e.push({ field: 'monthLimitUsd', message: 'Betrag zwischen 0.50 und 10 000 USD.' });
  else if (money(i.runLimitUsd, 100) && i.monthLimitUsd < i.runLimitUsd) e.push({ field: 'monthLimitUsd', message: 'Nicht kleiner als die Höchstkosten pro Lauf.' });
  if (i.enabled && !i.apiKey && (i.clearApiKey || !keyStored)) e.push({ field: 'enabled', message: 'Zum Einschalten zuerst einen API-Schlüssel eintragen.' });
  return e;
}
