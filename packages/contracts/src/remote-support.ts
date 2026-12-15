/**
 * 8.5 Fernwartung mit RustDesk wie Altversion (portal: „Online Support“, rustdesk.html): eigener RustDesk-Server
 * (hbbs/hbbr) im Stack; CMX zeigt Verbindungsdaten, öffentlichen Schlüssel, Serverstatus und Client-Downloads.
 */
export interface RemoteSupportInfo {
  /** Server eingerichtet (CMX_RUSTDESK_HOST gesetzt) */
  configured: boolean;
  /** ID- und Relay-Server für die Clients */
  host: string;
  /** öffentlicher Schlüssel (Ed25519, Base64) oder null, solange der Server ihn noch nicht erzeugt hat */
  publicKey: string | null;
  /** true/false = geprüft, null = nicht prüfbar */
  serverActive: boolean | null;
  /** Frontend Edition: nur simuliert */
  simulated?: boolean;
}

/** RustDesk-Client wie Altversion verlinkt (offizielle Releases auf GitHub), Stand 1.5.3 vom 09.11.2026 */
export const RUSTDESK_CLIENT_VERSION = '1.5.3';
export const RUSTDESK_DOWNLOADS: readonly { label: string; url: string; os: 'apple' | 'linux' | 'windows'; hint: string }[] = [
  ['Windows', 'x86_64.exe', 'windows', 'Windows 10 und 11, 64 Bit'],
  ['Mac mit M-Chip', 'aarch64.dmg', 'apple', 'Apple Silicon (M1 und neuer)'],
  ['Mac mit Intel', 'x86_64.dmg', 'apple', 'Intel-Prozessor'],
  ['Ubuntu / Debian', 'x86_64.deb', 'linux', 'Linux, 64 Bit'],
].map(([label, asset, os, hint]) => ({ label: label!, os: os as 'apple' | 'linux' | 'windows', hint: hint!, url: `https://github.com/rustdesk/rustdesk/releases/download/${RUSTDESK_CLIENT_VERSION}/rustdesk-${RUSTDESK_CLIENT_VERSION}-${asset}` }));

/** gültiger öffentlicher RustDesk-Schlüssel (32 Byte Ed25519 als Base64) */
export const RUSTDESK_KEY_RE = /^[A-Za-z0-9+/]{43}=$/;
export const RUSTDESK_HOST_RE = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$|^\d{1,3}(\.\d{1,3}){3}$/i;
