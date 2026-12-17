/**
 * Einträge der Installation (17.12.2026): Was CMX beim Einrichten selbst anlegt (eigener Server, Instanzen,
 * SSH-Schlüssel der Installation – erkennbar an created_by IS NULL), bekommt den Administrator als Zuständigen bzw.
 * Eigentümer, sobald er sich anmeldet. Bereits gesetzte Zuständige bleiben unverändert.
 */
import { randomUUID } from 'node:crypto';
import { encField, KeyRing } from '../auth/keys';
import { withTx, type Db } from '../db/pool';

type Q = Pick<Db, 'query'>;

export const INSTALL_OWNER_SQL = [
  `UPDATE server SET responsible_user_id = $1, updated_at = now(), version = version + 1
     WHERE responsible_user_id IS NULL AND created_by IS NULL AND deleted_at IS NULL`,
  `UPDATE instance SET responsible_user_id = $1, updated_at = now(), version = version + 1
     WHERE responsible_user_id IS NULL AND created_by IS NULL AND deleted_at IS NULL`,
  `UPDATE ssh_public_key SET owner_user_id = $1, updated_at = now(), version = version + 1
     WHERE owner_user_id IS NULL AND created_by IS NULL AND deleted_at IS NULL`,
];

/** Gibt die Zahl der zugeordneten Einträge zurück. */
export async function assignInstallRecords(db: Q, adminUserId: string): Promise<number> {
  let n = 0;
  for (const sql of INSTALL_OWNER_SQL) n += (await db.query(sql, [adminUserId])).rowCount ?? 0;
  return n;
}

/** Merkmal des Servers, den die Installation für sich selbst anlegt (deploy/services/setup.sh) */
export const OWN_SERVER_NOTE = 'CMX-One-Server dieser Installation';

/**
 * Zugangsdaten „root (Notzugang)“ am eigenen Server (17.12.2026): leerer Eintrag ohne Passwort, Besitzer = Administrator.
 * Das Passwort kennt CMX nicht; der Administrator trägt es selbst ein (verschlüsselt). Wird nur einmal angelegt –
 * auch nach dem Löschen nicht wieder (Merkmal: Zugangsdaten am eigenen Server ohne created_by).
 */
export async function ensureRootCredential(db: Db, instanceKey: Buffer | null | undefined, adminUserId: string): Promise<boolean> {
  if (!instanceKey) return false;
  const keys = new KeyRing(instanceKey);
  return withTx(db, async (tx) => {
    const srv = (
      await tx.query(
        `SELECT s.id, s.hostname FROM server s WHERE s.notes = $1 AND s.created_by IS NULL AND s.deleted_at IS NULL
           AND NOT EXISTS (SELECT 1 FROM credential c WHERE c.server_id = s.id AND c.created_by IS NULL)
         ORDER BY s.created_at LIMIT 1 FOR UPDATE`,
        [OWN_SERVER_NOTE],
      )
    ).rows[0] as { id: string; hostname: string } | undefined;
    if (!srv) return false;
    const k = await keys.userKey(tx, adminUserId);
    const id = randomUUID();
    await tx.query(
      `INSERT INTO credential (id, owner_user_id, title, server_id, username_enc, address_enc, notes_enc, port) VALUES ($1, $2, $3, $4, $5, $6, $7, 22)`,
      [
        id,
        adminUserId,
        'root (Notzugang)',
        srv.id,
        encField(k, 'credential', 'username', id, 'root'),
        encField(k, 'credential', 'address', id, srv.hostname),
        encField(k, 'credential', 'notes', id, 'Notzugang über die Konsole des Anbieters (SSH für root ist gesperrt). Passwort hier selbst eintragen.'),
      ],
    );
    return true;
  });
}
