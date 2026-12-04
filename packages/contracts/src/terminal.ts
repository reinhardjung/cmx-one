/**
 * 7.1 Terminal und Snippets wie Altversion (CMX Server + Termix, docs/termix.md): Termix ist das SSH-Terminal;
 * CMX trägt Server ohne SSH-Geheimnisse ein, öffnet das Terminal und führt freigegebene Snippets in der echten
 * Termix-Sitzung aus. Ergebnis mit Exit-Code; eine unterbrochene Sitzung ergibt „unklar“, nie einen erfundenen Erfolg.
 */
import type { Id, IsoDateTime } from './common';

export interface TerminalStatus {
  /** Termix ist eingerichtet (Connector vorhanden) */
  configured: boolean;
  /** öffentliche Termix-Adresse, z. B. https://term.example.ch */
  publicUrl: string;
  /** Frontend Edition: nur simuliert */
  simulated?: boolean;
}

export type TerminalObject = 'server' | 'instance';

export interface TerminalTarget {
  /** Termix-Ansicht für genau diesen Server */
  url: string;
  hostId: number;
}

export type SnippetExecutionState = 'prepared' | 'running' | 'succeeded' | 'failed' | 'unknown' | 'expired';
export const SNIPPET_EXECUTION_TEXT: Record<SnippetExecutionState, string> = {
  prepared: 'Bereit – Terminal verbindet …',
  running: 'Läuft – das Terminal bleibt interaktiv',
  succeeded: 'Erfolgreich beendet',
  failed: 'Fehlgeschlagen',
  unknown: 'Ergebnis nicht bestätigt – kein automatischer Neustart',
  expired: 'Freigabe abgelaufen',
};

export interface SnippetExecution {
  id: Id;
  snippetId: Id;
  snippetName: string;
  objectType: TerminalObject;
  objectId: Id;
  serverId: Id;
  state: SnippetExecutionState;
  exitCode: number | null;
  /** SHA-256 des ausgeführten Inhalts (Freigabe gilt genau für diesen Stand) */
  contentSha256: string;
  createdAt: IsoDateTime;
  startedAt: IsoDateTime | null;
  finishedAt: IsoDateTime | null;
  actorName: string;
}

export interface SnippetExecutionStart {
  execution: SnippetExecution;
  /** einmalige Terminal-Freigabe (Token nur im Fragment), gültig 2 Minuten */
  url: string;
}

/** SSH-Benutzer wie Altversion (keine Leerzeichen/Steuerzeichen) */
export const SSH_USER_RE = /^[a-zA-Z0-9_][a-zA-Z0-9_.@-]{0,127}$/;
/** Snippet-Inhalt: höchstens 16 000 Zeichen, keine Steuerzeichen ausser Tab/Zeilenumbruch */
export const snippetExecutable = (content: string) => content.trim().length > 0 && [...content].length <= 16000 && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(content);

/** Adresse für SSH: Hostname, sonst IP */
export const sshAddress = (s: { hostname: string; ipAddress: string }) => (s.hostname || s.ipAddress).trim();
