import { ApiError } from '@cmx/contracts';
import pg from 'pg';

/**
 * Typabbildung PostgreSQL → Vertragstypen. Datumswerte bleiben Zeichenketten (keine Zeitzonenverschiebung),
 * Zeitstempel werden ISO-8601 in UTC, numeric wird Zahl (Beträge numeric(14,2) liegen im sicheren Bereich).
 */
pg.types.setTypeParser(1082, (v) => v); // date
pg.types.setTypeParser(1083, (v) => v.slice(0, 5)); // time → HH:mm
pg.types.setTypeParser(1114, (v) => new Date(`${v}Z`).toISOString()); // timestamp
pg.types.setTypeParser(1184, (v) => new Date(v).toISOString()); // timestamptz
pg.types.setTypeParser(1700, (v) => Number(v)); // numeric
pg.types.setTypeParser(20, (v) => Number(v)); // int8 (Zählungen)

export type Db = pg.Pool;
export type Tx = pg.PoolClient;
export type Queryable = pg.Pool | pg.PoolClient;

export function createPool(connectionString: string, max = 10): Db {
  const pool = new pg.Pool({ connectionString, max, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 5_000, statement_timeout: 15_000, application_name: 'cmx-one' });
  pool.on('error', (e) => console.error('[db] Verbindungsfehler im Pool:', e.message));
  // Auch ausgeliehene Verbindungen (Transaktion, lange Abfrage) melden Abbrüche als 'error'-Ereignis.
  // Ohne eigenen Empfänger beendet Node den ganzen Server (z. B. bei Neustart der Datenbank).
  pool.on('connect', (client) => client.on('error', (e) => console.error('[db] Verbindung abgebrochen:', e.message)));
  return pool;
}

/**
 * Transaktion mit automatischem Rollback. Serialisierungs- und Deadlock-Fehler werden einmal wiederholt.
 */
export async function withTx<T>(db: Db, fn: (tx: Tx) => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const tx = await db.connect();
    try {
      await tx.query('BEGIN');
      const r = await fn(tx);
      await tx.query('COMMIT');
      return r;
    } catch (e) {
      await tx.query('ROLLBACK').catch(() => undefined);
      const code = (e as { code?: string }).code;
      if (attempt === 0 && (code === '40001' || code === '40P01')) continue;
      throw e;
    } finally {
      tx.release();
    }
  }
}

/** Datenbankfehler auf das einheitliche Fehlermodell abbilden; keine internen Details nach aussen. */
export function mapDbError(e: unknown): ApiError | null {
  const err = e as { code?: string; constraint?: string; message?: string };
  if (!err || typeof err.code !== 'string') return null;
  const c = err.constraint ?? '';
  switch (err.code) {
    case '23505': // unique_violation
      if (c === 'contact_one_own_company') return new ApiError('validation', 'Es ist bereits eine andere Organisation als Belegaussteller markiert.', [{ field: 'isOwnCompany', message: 'Es ist bereits eine andere Organisation als Belegaussteller markiert. Bitte dort zuerst entfernen.' }]);
      if (c === 'user_self_contact_contact_id_key') return new ApiError('validation', 'Diese Person ist bereits einem anderen Benutzer als „Das bin ich“ zugeordnet.', [{ field: 'isMe', message: 'Bereits einem anderen Benutzer zugeordnet.' }]);
      if (c === 'lookup_unique') return new ApiError('duplicate', 'Gleichwertiger Auswahlwert existiert bereits.');
      if (c === 'ssh_public_key_fingerprint_key') return new ApiError('duplicate', 'Dieser Schlüssel ist bereits hinterlegt.', [{ field: 'publicKey', message: 'Schlüssel bereits vorhanden.' }]);
      if (c === 'address_one_billing') return new ApiError('validation', 'Nur eine Adresse darf als Rechnungsadresse markiert sein.');
      return new ApiError('duplicate', 'Ein gleichwertiger Datensatz existiert bereits.');
    case '23503': // foreign_key_violation
      return new ApiError('conflict', 'Der Datensatz ist mit anderen Daten verknüpft bzw. verweist auf einen nicht vorhandenen Datensatz.');
    case '23514': // check_violation
    case '23502': // not_null_violation
    case '22P02': // invalid_text_representation (z. B. ungültige UUID/inet)
    case '22007':
    case '22008':
    case '22003':
    case '22001':
      return new ApiError('validation', 'Ungültige Eingabe. Bitte Eingaben prüfen.');
    case '40001':
    case '40P01':
      return new ApiError('conflict', 'Gleichzeitige Änderung erkannt. Bitte erneut versuchen.');
    case '57014':
      return new ApiError('unavailable', 'Die Anfrage hat zu lange gedauert.');
    default:
      if (err.code.startsWith('08') || err.code === '57P01' || err.code === '53300') return new ApiError('unavailable', 'Die Datenbank ist nicht erreichbar.');
      return null;
  }
}
