/**
 * Altversion „Tresor mit Ende-zu-Ende-Verschlüsselung im Browser“ (Entscheid 01.12.2026):
 * - Datenschlüssel (AES-256-GCM, zufällig) wird mit einem Schlüssel aus der Passphrase verpackt
 *   (PBKDF2-SHA-256, 600 000 Runden). Der Server kennt nur Salt, Rundenzahl und den verpackten Schlüssel.
 * - Titel, Notiztext und Dateiinhalt verschlüsselt der Browser; der Server sieht nur Chiffretext.
 * - Geht die Passphrase verloren, sind die Inhalte unwiederbringlich verloren – auch für die Administration.
 * Nur WebCrypto (Browser, Node ≥ 20), keine Zusatzbibliothek.
 */

export interface VaultE2ESetup {
  /** base64url */
  salt: string;
  iterations: number;
  /** verpackter Datenschlüssel: base64url(IV ‖ AES-GCM(Datenschlüssel)) */
  wrappedKey: string;
  version: number;
}

export const E2E_ITERATIONS = 600_000;
export const E2E_MIN_PASSPHRASE = 12;
/** Kennzeichen verschlüsselter Texte (Version 1) */
export const E2E_PREFIX = 'e2e1:';
export const E2E_TOKEN_RE = /^e2e1:[A-Za-z0-9_-]{38,}$/;
const FILE_MAGIC = new TextEncoder().encode('CMXE2E1\n');

export class E2EPassphraseError extends Error {
  constructor() {
    super('Passphrase ist falsch.');
  }
}

const subtle = () => globalThis.crypto.subtle;
const random = (n: number) => globalThis.crypto.getRandomValues(new Uint8Array(n));
const buf = (b: Uint8Array) => b as unknown as ArrayBuffer;

export function b64url(b: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < b.length; i += 8192) bin += String.fromCharCode(...b.subarray(i, i + 8192));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function fromB64url(s: string): Uint8Array {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function kek(passphrase: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const base = await subtle().importKey('raw', buf(new TextEncoder().encode(passphrase.normalize('NFC'))), 'PBKDF2', false, ['deriveKey']);
  return subtle().deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: buf(salt), iterations }, base, { name: 'AES-GCM', length: 256 }, false, ['wrapKey', 'unwrapKey']);
}
async function wrap(dek: CryptoKey, passphrase: string, salt: Uint8Array, iterations: number): Promise<string> {
  const iv = random(12);
  const w = new Uint8Array(await subtle().wrapKey('raw', dek, await kek(passphrase, salt, iterations), { name: 'AES-GCM', iv: buf(iv), additionalData: buf(new TextEncoder().encode('cmx-vault-dek')) }));
  const out = new Uint8Array(12 + w.length);
  out.set(iv);
  out.set(w, 12);
  return b64url(out);
}

/** Neuen E2E-Tresor anlegen: Datenschlüssel erzeugen und mit der Passphrase verpacken. */
export async function createE2EVault(passphrase: string, iterations = E2E_ITERATIONS): Promise<{ setup: Omit<VaultE2ESetup, 'version'>; key: CryptoKey }> {
  if (passphrase.length < E2E_MIN_PASSPHRASE) throw new Error(`Passphrase: mindestens ${E2E_MIN_PASSPHRASE} Zeichen.`);
  const key = await subtle().generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
  const salt = random(16);
  return { key, setup: { salt: b64url(salt), iterations, wrappedKey: await wrap(key, passphrase, salt, iterations) } };
}

/** Entsperren: falsche Passphrase → E2EPassphraseError (GCM-Prüfung schlägt fehl). */
export async function unlockE2EVault(passphrase: string, setup: Pick<VaultE2ESetup, 'salt' | 'iterations' | 'wrappedKey'>): Promise<CryptoKey> {
  const raw = fromB64url(setup.wrappedKey);
  try {
    return await subtle().unwrapKey('raw', buf(raw.subarray(12)), await kek(passphrase, fromB64url(setup.salt), setup.iterations), { name: 'AES-GCM', iv: buf(raw.subarray(0, 12)), additionalData: buf(new TextEncoder().encode('cmx-vault-dek')) }, { name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
  } catch {
    throw new E2EPassphraseError();
  }
}

/** Passphrase ändern: derselbe Datenschlüssel, neu verpackt (Inhalte bleiben unverändert). */
export async function rewrapE2EVault(key: CryptoKey, newPassphrase: string, iterations = E2E_ITERATIONS): Promise<Omit<VaultE2ESetup, 'version'>> {
  if (newPassphrase.length < E2E_MIN_PASSPHRASE) throw new Error(`Passphrase: mindestens ${E2E_MIN_PASSPHRASE} Zeichen.`);
  const salt = random(16);
  return { salt: b64url(salt), iterations, wrappedKey: await wrap(key, newPassphrase, salt, iterations) };
}

type Purpose = 'title' | 'text' | 'file';
const aad = (p: Purpose) => buf(new TextEncoder().encode(`cmx-vault:${p}`));

export async function encryptE2EText(key: CryptoKey, text: string, purpose: Exclude<Purpose, 'file'>): Promise<string> {
  const iv = random(12);
  const ct = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv: buf(iv), additionalData: aad(purpose) }, key, buf(new TextEncoder().encode(text))));
  const out = new Uint8Array(12 + ct.length);
  out.set(iv);
  out.set(ct, 12);
  return E2E_PREFIX + b64url(out);
}
export async function decryptE2EText(key: CryptoKey, token: string, purpose: Exclude<Purpose, 'file'>): Promise<string> {
  if (!token.startsWith(E2E_PREFIX)) throw new Error('Kein verschlüsselter Text.');
  const raw = fromB64url(token.slice(E2E_PREFIX.length));
  const pt = await subtle().decrypt({ name: 'AES-GCM', iv: buf(raw.subarray(0, 12)), additionalData: aad(purpose) }, key, buf(raw.subarray(12)));
  return new TextDecoder().decode(pt);
}
export async function encryptE2EBytes(key: CryptoKey, data: Uint8Array): Promise<Uint8Array> {
  const iv = random(12);
  const ct = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv: buf(iv), additionalData: aad('file') }, key, buf(data)));
  const out = new Uint8Array(FILE_MAGIC.length + 12 + ct.length);
  out.set(FILE_MAGIC);
  out.set(iv, FILE_MAGIC.length);
  out.set(ct, FILE_MAGIC.length + 12);
  return out;
}
export async function decryptE2EBytes(key: CryptoKey, data: Uint8Array): Promise<Uint8Array> {
  if (!FILE_MAGIC.every((b, i) => data[i] === b)) throw new Error('Keine Ende-zu-Ende-verschlüsselte Datei.');
  const iv = data.subarray(FILE_MAGIC.length, FILE_MAGIC.length + 12);
  return new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv: buf(iv), additionalData: aad('file') }, key, buf(data.subarray(FILE_MAGIC.length + 12))));
}
export const isE2EFile = (data: Uint8Array) => FILE_MAGIC.every((b, i) => data[i] === b);
