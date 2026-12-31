/**
 * Verschlossenes Fach der Sicherung (Regel 183): deploy/services/export.sh legt alle Zugangsdaten des Servers (secrets/, .env,
 * ohne den Instanzschlüssel) mit dem Instanzschlüssel verschlüsselt ab. Format von „openssl enc -aes-256-cbc -pbkdf2“, damit
 * der Installer sie auf einem neuen Server ohne CMX One öffnen kann. Hier nur zum Prüfen bei der Probe.
 */
import { createDecipheriv, pbkdf2Sync } from 'node:crypto';

export const ACCESS_FILE = 'zugang.tgz.enc';
/** gleich wie in deploy/services/export.sh und install.sh */
export const ACCESS_ITERATIONS = 200_000;

/** Entschlüsseln; null = falscher Schlüssel oder beschädigt */
export function openAccess(data: Buffer, instanceKey: Buffer): Buffer | null {
  if (data.length < 32 || data.subarray(0, 8).toString('latin1') !== 'Salted__') return null;
  const k = pbkdf2Sync(instanceKey.toString('base64'), data.subarray(8, 16), ACCESS_ITERATIONS, 48, 'sha256');
  try {
    const d = createDecipheriv('aes-256-cbc', k.subarray(0, 32), k.subarray(32));
    const out = Buffer.concat([d.update(data.subarray(16)), d.final()]);
    return out[0] === 0x1f && out[1] === 0x8b ? out : null;
  } catch {
    return null;
  }
}
