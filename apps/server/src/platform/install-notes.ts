/**
 * Zugänge der Installation im Tresor (Phase 7): deploy/services/setup.sh schreibt die erzeugten Zugänge der
 * Zusatzdienste in eine Secret-Datei (CMX_INSTALL_NOTES_FILE, JSON-Liste {key, title, text}). Meldet sich ein
 * CMX-Administrator an, erhält er jeden Eintrag als eigene, verschlüsselte Tresornotiz; geänderte Zugänge
 * (anderer Fingerabdruck) aktualisieren die Notiz. Nie per E-Mail, nie im Klartext in der Datenbank.
 */
import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { audit } from '../audit';
import { encField, KeyRing } from '../auth/keys';
import type { ServerConfig } from '../config';
import { withTx, type Db } from '../db/pool';

export interface InstallNote {
  key: string;
  title: string;
  text: string;
}

const KEY_RE = /^[a-z0-9][a-z0-9-]{0,62}$/;
const MAX_NOTES = 50;
const MAX_TEXT = 20_000;

/** Liest und prüft die Datei; ungültige Einträge werden übergangen, nie teilweise übernommen. */
export function parseInstallNotes(raw: string): InstallNote[] {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(data)) return [];
  const seen = new Set<string>();
  const out: InstallNote[] = [];
  for (const n of data.slice(0, MAX_NOTES)) {
    if (!n || typeof n !== 'object') continue;
    const { key, title, text } = n as Record<string, unknown>;
    if (typeof key !== 'string' || !KEY_RE.test(key) || seen.has(key)) continue;
    if (typeof title !== 'string' || !title.trim() || title.length > 200) continue;
    if (typeof text !== 'string' || text.length > MAX_TEXT) continue;
    seen.add(key);
    out.push({ key, title: title.trim(), text });
  }
  return out;
}

export const noteDigest = (n: InstallNote) => createHash('sha256').update(`${n.title}\n${n.text}`).digest('hex');

/** Überträgt die Zugänge in den Tresor des Administrators. Gibt die Zahl neuer bzw. aktualisierter Notizen zurück. */
export async function importInstallNotes(db: Db, config: Pick<ServerConfig, 'installNotesFile' | 'instanceKey'>, userId: string): Promise<number> {
  if (!config.installNotesFile || !config.instanceKey) return 0;
  let raw: string;
  try {
    raw = await readFile(config.installNotesFile, 'utf8');
  } catch {
    return 0;
  }
  const notes = parseInstallNotes(raw);
  if (!notes.length) return 0;
  const keys = new KeyRing(config.instanceKey);
  return withTx(db, async (tx) => {
    const k = await keys.userKey(tx, userId);
    const have = new Map<string, { id: string; digest: string }>(
      (await tx.query('SELECT n.note_key, n.vault_item_id, n.digest FROM vault_install_note n JOIN vault_item v ON v.id = n.vault_item_id WHERE n.user_id = $1 AND v.deleted_at IS NULL', [userId])).rows.map(
        (r) => [r.note_key, { id: r.vault_item_id, digest: r.digest }],
      ),
    );
    let changed = 0;
    for (const n of notes) {
      const d = noteDigest(n);
      const cur = have.get(n.key);
      if (cur?.digest === d) continue;
      if (cur) {
        await tx.query('UPDATE vault_item SET title_enc = $2, body_enc = $3, version = version + 1, updated_at = now() WHERE id = $1', [
          cur.id,
          encField(k, 'vault_item', 'title', cur.id, n.title),
          encField(k, 'vault_item', 'body', cur.id, n.text),
        ]);
        await tx.query('UPDATE vault_install_note SET digest = $3, updated_at = now() WHERE user_id = $1 AND note_key = $2', [userId, n.key, d]);
      } else {
        const id = randomUUID();
        await tx.query('INSERT INTO vault_item (id, owner_user_id, kind, title_enc, body_enc, e2e) VALUES ($1, $2, $3, $4, $5, false)', [
          id,
          userId,
          'note',
          encField(k, 'vault_item', 'title', id, n.title),
          encField(k, 'vault_item', 'body', id, n.text),
        ]);
        await tx.query(
          `INSERT INTO vault_install_note (user_id, note_key, vault_item_id, digest) VALUES ($1, $2, $3, $4)
           ON CONFLICT (user_id, note_key) DO UPDATE SET vault_item_id = EXCLUDED.vault_item_id, digest = EXCLUDED.digest, updated_at = now()`,
          [userId, n.key, id, d],
        );
      }
      changed++;
    }
    if (changed) await audit(tx, null, 'vault', userId, 'create', `Zugänge der Installation im Tresor abgelegt (${changed})`);
    return changed;
  });
}
