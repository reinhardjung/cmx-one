/**
 * Einträge der Installation (17.12.2026): Was CMX beim Einrichten selbst anlegt (eigener Server, Instanzen,
 * SSH-Schlüssel der Installation – erkennbar an created_by IS NULL), bekommt den Administrator als Zuständigen bzw.
 * Eigentümer, sobald er sich anmeldet. Bereits gesetzte Zuständige bleiben unverändert.
 */
import { randomUUID } from 'node:crypto';
import { encField, KeyRing } from '../auth/keys';
import { withTx, type Db, type Queryable } from '../db/pool';
import { firstTime } from './auto-entry';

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

/** der Server, den die Installation für sich selbst angelegt hat */
export async function ownServerId(q: Queryable): Promise<string | null> {
  return ((await q.query('SELECT id FROM server WHERE notes = $1 AND created_by IS NULL AND deleted_at IS NULL ORDER BY created_at LIMIT 1', [OWN_SERVER_NOTE])).rows[0]?.id as string | undefined) ?? null;
}

/**
 * Zugangsdaten „root (Notzugang)“ am eigenen Server (17.12.2026): leerer Eintrag ohne Passwort, Besitzer = Administrator.
 * Das Passwort kennt CMX nicht; der Administrator trägt es selbst ein (verschlüsselt). Wird nur einmal angelegt –
 * auch nach dem Löschen nicht wieder (Vermerk in auto_entry, Regel 143).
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
    if (!srv || !(await firstTime(tx, 'root-credential'))) return false;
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

export const DOCTOR_SNIPPET_NAME = 'CMX One Doctor';
/** Inhalt des Snippets „CMX One Doctor“: Installation prüfen, ändert nichts (Pfad wie install.sh, CMX_DIR) */
export const doctorSnippetContent = (dir = process.env.CMX_INSTALL_DIR || '/opt/cmx-one') =>
  `# CMX One prüfen: DNS, HTTPS, Container und Dienste – ändert nichts.\n# Die Ausgabe am besten als Notiz am Server ablegen oder an den Support schicken.\ncd ${dir}/deploy && sudo ./cmx.sh doctor\n`;

/**
 * Snippet „CMX One Doctor“ (17.12.2026): Bash-Snippet für den eigenen Server, ihm zugeordnet. Wird nur einmal angelegt –
 * auch nach dem Löschen nicht wieder (Vermerk in auto_entry, Regel 143).
 */
export async function ensureDoctorSnippet(db: Db): Promise<boolean> {
  return withTx(db, async (tx) => {
    const own = await ownServerId(tx);
    if (!own || !(await firstTime(tx, 'doctor-snippet'))) return false;
    const r = await tx.query(
      `INSERT INTO snippet (id, name, scope, server_id, content) SELECT $1, $2, 'server', $4::uuid, $3
        WHERE NOT EXISTS (SELECT 1 FROM snippet x WHERE x.server_id = $4::uuid AND x.created_by IS NULL AND x.name = $2)`,
      [randomUUID(), DOCTOR_SNIPPET_NAME, doctorSnippetContent(), own],
    );
    return (r.rowCount ?? 0) > 0;
  });
}
