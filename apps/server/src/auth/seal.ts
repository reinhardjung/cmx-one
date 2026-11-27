import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

/**
 * Verschlüsselte Ablage mit dem Instanzschlüssel (AES-256-GCM, zufällige Nonce, Zweckbindung per AAD).
 * Format: 0x01 | iv(12) | tag(16) | ciphertext. Der Instanzschlüssel liegt ausserhalb der Datenbank (Secret/Datei).
 */
const VERSION = 1;

/** Teilschlüssel je Zweck (HKDF), damit ein Schlüssel nie für zwei Zwecke verwendet wird. */
export function deriveKey(instanceKey: Buffer, purpose: string): Buffer {
  return Buffer.from(hkdfSync('sha256', instanceKey, Buffer.alloc(0), `cmx:${purpose}`, 32));
}

export function seal(key: Buffer, plaintext: Buffer | string, aad: string): Buffer {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  c.setAAD(Buffer.from(aad));
  const ct = Buffer.concat([c.update(typeof plaintext === 'string' ? Buffer.from(plaintext, 'utf8') : plaintext), c.final()]);
  return Buffer.concat([Buffer.from([VERSION]), iv, c.getAuthTag(), ct]);
}

export function open(key: Buffer, sealed: Buffer, aad: string): Buffer {
  if (sealed.length < 29 || sealed[0] !== VERSION) throw new Error('Unbekanntes Format der verschlüsselten Daten.');
  const d = createDecipheriv('aes-256-gcm', key, sealed.subarray(1, 13));
  d.setAAD(Buffer.from(aad));
  d.setAuthTag(sealed.subarray(13, 29));
  return Buffer.concat([d.update(sealed.subarray(29)), d.final()]);
}
