import { ApiError } from '@cmx/contracts';
import { randomBytes } from 'node:crypto';
import type { Queryable } from '../db/pool';
import { deriveKey, open, seal } from './seal';

/**
 * Schlüssel je Benutzer (Entscheidung O14): zufälliger 256-Bit-Datenschlüssel, verpackt mit einem aus dem
 * Instanzschlüssel abgeleiteten Schlüssel (HKDF, Zweck „user-key-wrap“). Der Instanzschlüssel liegt nicht in der DB:
 * ein Datenbank-Dump allein reicht nicht zum Entschlüsseln.
 */
export class KeyRing {
  private readonly kek: Buffer | null;
  private readonly shared: Buffer | null;
  constructor(instanceKey: Buffer | null) {
    this.kek = instanceKey ? deriveKey(instanceKey, 'user-key-wrap') : null;
    this.shared = instanceKey ? deriveKey(instanceKey, 'shared-field') : null;
  }

  /** Gemeinsamer Feldschlüssel für Werte, die mehrere Benutzer teilen (z. B. geschützte Zusatzfelder). */
  sharedKey(): Buffer {
    if (!this.shared) throw new ApiError('unavailable', 'Verschlüsselung ist nicht konfiguriert (CMX_INSTANCE_KEY).');
    return this.shared;
  }

  get available(): boolean {
    return this.kek !== null;
  }

  private requireKek(): Buffer {
    if (!this.kek) throw new ApiError('unavailable', 'Verschlüsselung ist nicht konfiguriert (CMX_INSTANCE_KEY).');
    return this.kek;
  }

  /** Datenschlüssel eines Benutzers; wird beim ersten Bedarf angelegt (konkurrenzsicher). */
  async userKey(q: Queryable, userId: string): Promise<Buffer> {
    const kek = this.requireKek();
    let row = (await q.query('SELECT wrapped_key FROM user_key WHERE user_id = $1', [userId])).rows[0];
    if (!row) {
      await q.query('INSERT INTO user_key (user_id, wrapped_key) VALUES ($1, $2) ON CONFLICT (user_id) DO NOTHING', [userId, seal(kek, randomBytes(32), `user-key:${userId}`)]);
      row = (await q.query('SELECT wrapped_key FROM user_key WHERE user_id = $1', [userId])).rows[0];
    }
    return open(kek, row.wrapped_key, `user-key:${userId}`);
  }
}

/** Feldverschlüsselung, gebunden an Tabelle, Spalte und Datensatz (AAD). */
export const encField = (key: Buffer, table: string, column: string, rowId: string, value: string | null): Buffer | null =>
  value === null || value === '' ? null : seal(key, value, `${table}:${column}:${rowId}`);

export const decField = (key: Buffer, table: string, column: string, rowId: string, value: Buffer | null): string =>
  value ? open(key, value, `${table}:${column}:${rowId}`).toString('utf8') : '';
