/**
 * 7.3 CMX-Zugang je Server (CMX Server + Termix-Plugin): eigener CMX-Schlüssel in Termix, Host-Schlüssel per SHA-256
 * bestätigt. Grundlage für Host-Sicherheit und künftige Website-Deployments.
 */
import type { IsoDateTime } from './common';

export interface ServerAccess {
  /** Termix mit CMX-Zugang eingerichtet */
  configured: boolean;
  publicKey: string;
  /** Befehl für den SSH-Benutzer des Servers */
  installCommand: string;
  sshUser: string;
  fingerprint: string | null;
  verifiedAt: IsoDateTime | null;
}

export type ServerAccessCheck = { state: 'verified'; access: ServerAccess } | { state: 'confirm'; fingerprint: string };
