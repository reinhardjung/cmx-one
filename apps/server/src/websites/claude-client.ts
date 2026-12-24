/**
 * Zugang zur Claude-API (nur Websites, Ausnahme in SECURITY.md): dünne, austauschbare Hülle um das offizielle SDK.
 * Fehler werden nach Typ in feste Meldungen übersetzt; Texte der API und der Schlüssel gelangen nie in Meldung oder Protokoll.
 */
import Anthropic from '@anthropic-ai/sdk';
import type { BetaMessage, MessageCreateParamsNonStreaming } from '@anthropic-ai/sdk/resources/beta/messages/messages';

export interface ClaudeClient {
  /** IDs der Modelle, die der Schlüssel verwenden darf (Models API, ohne Textgenerierung) */
  models(): Promise<string[]>;
  /** eine Antwort, gestreamt empfangen und vollständig zurückgegeben; onEvent: sobald Daten eintreffen */
  message(params: MessageCreateParamsNonStreaming, signal: AbortSignal, onEvent: () => void): Promise<BetaMessage>;
}

/** Testersatz: Tests rufen nie die echte API auf */
export const claudeHooks: { client?: (apiKey: string) => ClaudeClient } = {};

export function claudeClient(apiKey: string): ClaudeClient {
  if (claudeHooks.client) return claudeHooks.client(apiKey);
  // Wiederholungen bei 429, 5xx und Verbindungsfehlern übernimmt das SDK; nichts aus der Umgebung übernehmen, nichts protokollieren
  const c = new Anthropic({ apiKey, authToken: null, baseURL: 'https://api.anthropic.com', maxRetries: 3, logLevel: 'off' });
  return {
    async models() {
      const ids: string[] = [];
      for await (const m of c.models.list({ limit: 100 })) ids.push(m.id);
      return ids;
    },
    message: (params, signal, onEvent) => c.beta.messages.stream(params, { signal }).on('streamEvent', onEvent).finalMessage(),
  };
}

/** Verständliche Meldung; null = kein Fehler der Claude-API */
export function claudeErrorText(e: unknown): string | null {
  if (e instanceof Anthropic.APIUserAbortError) return 'Abgebrochen.';
  if (e instanceof Anthropic.APIConnectionError) return 'Claude ist nicht erreichbar (Verbindung zu api.anthropic.com). Später erneut versuchen.';
  if (!(e instanceof Anthropic.APIError)) return null;
  const type = e.type;
  if (e.status === 401 || type === 'authentication_error') return 'Der Claude-API-Schlüssel ist ungültig oder widerrufen (Einstellungen → KI-Zugang).';
  if (e.status === 402 || type === 'billing_error') return 'Das Guthaben in der Claude Console ist aufgebraucht oder die Zahlungsart fehlt.';
  if (e.status === 403 || type === 'permission_error') return 'Der Claude-API-Schlüssel darf das nicht (Rechte des Schlüssels in der Claude Console prüfen).';
  if (e.status === 404 || type === 'not_found_error') return 'Das gewählte Claude-Modell steht diesem Schlüssel nicht zur Verfügung.';
  if (e.status === 413) return 'Beschreibung, Bilder und Website sind zusammen zu gross für Claude.';
  if (e.status === 429 || type === 'rate_limit_error') return 'Claude begrenzt gerade die Anfragen (Limit in der Claude Console). Später erneut versuchen.';
  if (e.status === 529 || type === 'overloaded_error') return 'Claude ist gerade überlastet. Später erneut versuchen.';
  if ((e.status ?? 0) >= 500 || type === 'api_error') return 'Claude hat gerade eine Störung. Später erneut versuchen.';
  return `Claude hat die Anfrage nicht angenommen (Status ${e.status ?? 'unbekannt'}).`;
}
