import type { Id } from './common';

/**
 * Rollenmodell (Phase-0-Entwurf, docs/phase-0/04-sicherheitsmodell.md).
 * Rechte werden serverseitig geprüft; die UI blendet nur aus bzw. deaktiviert.
 */
export type Role = 'admin' | 'member' | 'readonly';

export const MODULE_KEYS = [
  'dashboard',
  'contacts',
  'articles',
  'receipts',
  'payments',
  'budget',
  'inventory',
  'files',
  'vault',
  'projects',
  'tasks',
  'tickets',
  'servers',
  'instances',
  'snippets',
  'sshkeys',
  'credentials',
  'backup',
  'lookups',
  'settings',
] as const;
export type ModuleKey = (typeof MODULE_KEYS)[number];

export type Action = 'read' | 'write' | 'delete' | 'export' | 'import' | 'manage';
export type Permission = `${ModuleKey}.${Action}`;

export interface SessionUser {
  id: Id;
  displayName: string;
  email: string;
  role: Role;
  permissions: Permission[];
}

export interface Session {
  user: SessionUser;
  /** Kennzeichnet simulierte Sitzungen. In Produktionsbuilds nie `true`. */
  simulated: boolean;
  expiresAt: string;
}

const ALL_ACTIONS: Action[] = ['read', 'write', 'delete', 'export', 'import', 'manage'];

/** Standardrechte je Rolle. Grundlage für serverseitige Prüfung und UI-Zustände. */
export function permissionsForRole(role: Role): Permission[] {
  const out: Permission[] = [];
  for (const m of MODULE_KEYS) {
    for (const a of ALL_ACTIONS) {
      if (role === 'admin') out.push(`${m}.${a}`);
      // Budget (Regel 114): enthält Posten wie Löhne, daher nur Administration, auch nicht lesend
      else if (m === 'budget') continue;
      else if (role === 'member') {
        // O14: Mitglieder verwalten eigene Zugangsdaten; Datensatzrechte (Besitzer/Freigabe) prüft der Server zusätzlich
        if (a === 'manage' && (m === 'settings' || m === 'credentials')) continue;
        out.push(`${m}.${a}`);
      } else if (a === 'read' && m !== 'credentials') out.push(`${m}.${a}`);
    }
  }
  return out;
}

export const can = (user: SessionUser | null | undefined, p: Permission): boolean =>
  !!user && user.permissions.includes(p);
