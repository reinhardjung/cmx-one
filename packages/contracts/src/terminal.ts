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

/** Adresse für SSH: NetBird-IP (Hosting-Server nach dem Vorbereiten, Regel 96), sonst Hostname, sonst IP */
export const sshAddress = (s: { hostname: string; ipAddress: string; vpnIp?: string | null }) => (s.vpnIp || s.hostname || s.ipAddress).trim();

/**
 * Fingerabdruck des Host-Schlüssels auf dem eigenen Computer prüfen (Regel 94): Termix bevorzugt ssh-ed25519,
 * daher passt der ED25519-Schlüssel zum Fingerabdruck im Dialog „Host-Schlüssel bestätigen“. Windows 10/11 bringt
 * OpenSSH mit; über cmd /c läuft dieselbe Pipe in PowerShell und in der Eingabeaufforderung (ohne Umkodierung).
 */
export const hostKeyCheckCommands = (s: { hostname: string; ipAddress: string; sshPort?: number | null }): { unix: string; windows: string } | null => {
  const address = sshAddress(s);
  // nur Hostnamen/IPs, damit der kopierte Befehl nichts anderes ausführt
  if (!/^[A-Za-z0-9][A-Za-z0-9.:-]*$/.test(address)) return null;
  const port = s.sshPort && Number.isInteger(s.sshPort) && s.sshPort !== 22 ? `-p ${s.sshPort} ` : '';
  const target = `${port}${address}`;
  return {
    unix: `ssh-keyscan -t ed25519 ${target} 2>/dev/null | ssh-keygen -lf -`,
    windows: `cmd /c "ssh-keyscan -t ed25519 ${target} 2>nul | ssh-keygen -lf -"`,
  };
};
