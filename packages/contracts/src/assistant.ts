import type { Id, IsoDateTime } from './common';
import { cleanLight, lightEmpty, lightToPlain } from './light-text';

/**
 * KI-Assistent (Qwen als Hauptclient, 14.12.2026): Gespräche mit der lokalen KI der Installation. Die KI nutzt dieselben
 * Werkzeuge wie der KI-Zugang (MCP) mit den Rechten des Benutzers. Lesen führt sie selbst aus; alles, was etwas ändert
 * (anlegen, ändern, ausliefern), wird als Vorschlag gespeichert und erst nach Freigabe durch den Menschen ausgeführt.
 */
export type AssistantChatState = 'idle' | 'running' | 'waiting' | 'failed';
export type AssistantMessageRole = 'user' | 'assistant' | 'tool' | 'action';
export type AssistantActionState = 'pending' | 'approved' | 'rejected' | 'failed';

export interface AssistantMessage {
  id: Id;
  role: AssistantMessageRole;
  /** Text (user/assistant), Ergebnis (tool/action) */
  content: string;
  /** Werkzeug (tool/action) */
  toolName: string | null;
  /** Werkzeug-Titel für die Anzeige */
  toolTitle: string | null;
  /** Argumente des Werkzeugs als JSON-Text (tool/action) */
  toolArgs: string | null;
  /** nur action: Stand der Freigabe */
  actionState: AssistantActionState | null;
  decidedBy: string | null;
  decidedAt: IsoDateTime | null;
  createdAt: IsoDateTime;
}

export interface AssistantChatSummary {
  id: Id;
  title: string;
  state: AssistantChatState;
  updatedAt: IsoDateTime;
}

export interface AssistantChat extends AssistantChatSummary {
  model: string;
  error: string;
  messages: AssistantMessage[];
}

export const ASSISTANT_LIMITS = { textMax: 4000, htmlMax: 20_000, steps: 6, keepChats: 50 } as const;

/** Nachricht aus dem einfachen Editor (Regel 102), bereinigt; null = leer oder zu lang (gezählt wird der lesbare Text). */
export function assistantText(v: unknown): string | null {
  if (typeof v !== 'string' || v.length > ASSISTANT_LIMITS.htmlMax) return null;
  const t = cleanLight(v.trim());
  return lightEmpty(t) || lightToPlain(t).length > ASSISTANT_LIMITS.textMax ? null : t;
}

export const ASSISTANT_STATE_TEXT: Record<AssistantChatState, string> = { idle: 'Bereit', running: 'Denkt nach …', waiting: 'Wartet auf Freigabe', failed: 'Fehler' };
export const ASSISTANT_ACTION_TEXT: Record<AssistantActionState, string> = { pending: 'Wartet auf Freigabe', approved: 'Freigegeben und ausgeführt', rejected: 'Abgelehnt', failed: 'Fehlgeschlagen' };
