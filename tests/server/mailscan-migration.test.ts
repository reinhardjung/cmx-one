import { randomUUID } from 'node:crypto';
import { cp, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { migrate } from '../../apps/server/src/db/migrate';
import { emptyDb } from './helpers';

/** Regel 169 (29.12.2026, Migration 0189): Eingerichtete Postfächer und ihre Ergebnisse bleiben als Datensätze erhalten */
const DIR = fileURLToPath(new URL('../../apps/server/migrations/', import.meta.url));

it('übernimmt Kundenpostfächer mit Ersteller und Datum aus dem Protokoll, eigene Postfächer bleiben unverändert', async () => {
  const { db } = await emptyDb();
  const old = await mkdtemp(join(tmpdir(), 'cmx-mig-'));
  try {
    await cp(DIR, old, { recursive: true });
    for (const f of await readdir(old)) if (Number(f.slice(0, 4)) >= 189) await rm(join(old, f));
    await migrate(db, old);
    const [user, known, unknown, own] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    await db.query("INSERT INTO app_user (id, oidc_subject, display_name, email, role) VALUES ($1, 'toni', 'Toni', 't@example.ch', 'admin')", [user]);
    for (const [id, name] of [[known, 'a@kunde.ch'], [unknown, 'b@kunde.ch']]) await db.query("INSERT INTO spam_mailbox (id, imap_host, imap_port, imap_tls, username, folder, password) VALUES ($1, 'imap.kunde.ch', 993, 'imaps', $2, 'INBOX', '\\x01')", [id, name]);
    await db.query('INSERT INTO spam_mailbox (id, user_id) VALUES ($1, $2)', [own, user]);
    await db.query("INSERT INTO audit_log (at, actor_id, actor_name, entity, entity_id, action, summary) VALUES ('2026-12-25T10:00:00Z', $1, 'Toni', 'spam', $2, 'create', 'x'), ('2026-12-26T10:00:00Z', $1, 'Toni', 'spam', $2, 'update', 'x')", [user, known]);
    await migrate(db, DIR);
    const rows = (await db.query('SELECT id::text, username, active, archived, deleted_at, created_at, created_by::text AS by, responsible_user_id::text AS u FROM spam_mailbox')).rows;
    expect(rows).toHaveLength(3);
    const of = (id: string) => rows.find((r) => r.id === id)!;
    expect(of(known)).toMatchObject({ username: 'a@kunde.ch', active: true, archived: false, deleted_at: null, by: user, u: user });
    expect(new Date(of(known).created_at).toISOString()).toBe('2026-12-25T10:00:00.000Z');
    expect(of(unknown)).toMatchObject({ by: null, u: null });
    expect(of(own)).toMatchObject({ by: null, u: null });
  } finally {
    await rm(old, { recursive: true, force: true });
  }
});
