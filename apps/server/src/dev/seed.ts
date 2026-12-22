/**
 * NUR Entwicklung/Test: lädt die synthetischen Daten aus @cmx/fixtures über dieselbe Engine wie die API
 * (jeder Datensatz durchläuft Typprüfung, Fachvalidierung, Unterdatensätze, Audit).
 * Verweigert die Ausführung in Produktion und auf Datenbanken mit vorhandenen Kontakten.
 */
import { permissionsForRole, type RecordMeta } from '@cmx/contracts';
import * as fx from '@cmx/fixtures';
import { createHash, randomUUID } from 'node:crypto';
import { withTx, type Db, type Tx } from '../db/pool';
import { saveRecordTx } from '../engine/repo';
import type { Actor, EntityDef } from '../engine/types';
import * as E from '../entities';

const strip = <T extends RecordMeta>(r: T): Record<string, unknown> => {
  const { id: _i, version: _v, createdAt: _c, updatedAt: _u, createdBy: _cb, updatedBy: _ub, deletedAt: _d, archived: _a, ...rest } = r;
  return rest;
};

async function put<T extends RecordMeta>(tx: Tx, def: EntityDef<T, unknown>, actor: Actor, rec: T, override: Record<string, unknown> = {}): Promise<void> {
  await saveRecordTx(tx, def, { data: { ...strip(rec), ...override } }, actor, { createId: rec.id });
}

export async function seedDatabase(db: Db, opts: { env?: string } = {}): Promise<{ contacts: number }> {
  if ((opts.env ?? process.env.NODE_ENV) === 'production') throw new Error('Seed ist in Produktion verboten.');
  return withTx(db, async (tx) => {
    const existing = await tx.query('SELECT count(*)::int AS n FROM contact');
    if (existing.rows[0].n > 0) throw new Error('Datenbank enthält bereits Kontakte – Seed abgebrochen (keine Vermischung mit echten Daten).');

    // Benutzer (synthetisch, Entwicklungs-Subjects)
    for (const [i, u] of fx.users.entries()) {
      await tx.query(
        `INSERT INTO app_user (id, oidc_subject, display_name, email, role) VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (id) DO UPDATE SET display_name = EXCLUDED.display_name`,
        [u.id, i === 0 ? 'dev:testbenutzer' : `dev:${u.id}`, u.displayName, `${u.displayName.toLowerCase().replace(/\s+/g, '.')}@example.invalid`, i === 0 ? 'admin' : 'member'],
      );
    }
    const admin = fx.users[0]!;
    const actor: Actor = { user: { id: admin.id, displayName: admin.displayName, email: 'testbenutzer@example.invalid', role: 'admin', permissions: permissionsForRole('admin') }, ip: null };

    // Nachschlagewerte mit stabilen IDs (Systemvorgabe „Verfügbar“ wird auf die Seed-ID umgestellt)
    for (const l of fx.lookups) {
      await tx.query(
        `INSERT INTO lookup_value (id, type, label, normalized, sort_order, active, description, category) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (type, normalized) DO UPDATE SET id = EXCLUDED.id, label = EXCLUDED.label, sort_order = EXCLUDED.sort_order, description = EXCLUDED.description, category = EXCLUDED.category`,
        [l.id, l.type, l.label, l.normalized, l.sortOrder, l.active, l.description ?? '', l.category ?? null],
      );
    }
    // Altversion: Unterkategorien gehören zu einer Kategorie
    for (const l of fx.lookups.filter((x) => x.parentId)) await tx.query('UPDATE lookup_value SET parent_id = $2 WHERE id = $1', [l.id, l.parentId]);

    // Dateien: Metadaten ohne Inhalt (Inhalt liefert /content dann mit „fehlt im Speicher“)
    for (const f of fx.files) {
      await tx.query(
        `INSERT INTO file (id, name, mime_type, size_bytes, sha256, storage_key, area, folder_id, uploaded_at, modified_at, created_by, updated_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $11)`,
        [f.id, f.name, f.mimeType, f.sizeBytes, createHash('sha256').update(f.name).digest(), randomUUID(), f.area, f.folderId, f.uploadedAt, f.modifiedAt, admin.id],
      );
      for (const t of f.tagIds) await tx.query('INSERT INTO file_tag (file_id, lookup_id) VALUES ($1, $2)', [f.id, t]);
    }

    // Kontakte in zwei Durchgängen (Verweise untereinander und auf Projekte)
    for (const c of fx.contacts) await put(tx, E.contacts as never, actor, c, { organizationId: null, relations: [], projectIds: [] });
    for (const p of fx.projects) await put(tx, E.projects as never, actor, p);
    for (const c of fx.contacts) await saveRecordTx(tx, E.contacts as never, { id: c.id, data: strip(c) }, actor);
    for (const a of fx.articles) await put(tx, E.articles as never, actor, a);
    for (const k of fx.sshKeys) await put(tx, E.sshKeys as never, actor, k);
    for (const s of fx.servers) await put(tx, E.servers as never, actor, s);
    for (const h of fx.HOSTING_READY_SERVERS) {
      await tx.query("INSERT INTO server_hosting (server_id, state, os, bootstrap_version, ready_at) VALUES ($1, 'ready', $2, $3, now())", [h.id, h.os, h.version]);
      for (const c of h.capabilities) await tx.query('INSERT INTO server_capability (server_id, capability) VALUES ($1, $2)', [h.id, c]);
    }
    for (const i of fx.instances) await put(tx, E.instances as never, actor, i);
    for (const s of fx.snippets) await put(tx, E.snippets as never, actor, s);
    for (const b of fx.bankAccounts) await put(tx, E.bankAccounts as never, actor, b);
    for (const r of fx.receipts) {
      await put(tx, E.receipts as never, actor, r);
      await tx.query('UPDATE receipt SET number = $2 WHERE id = $1', [r.id, r.number]);
    }
    await tx.query('DELETE FROM receipt_number_counter');
    for (const a of fx.agreements) {
      await put(tx, E.agreements as never, actor, a);
      await tx.query('UPDATE agreement SET number = $2 WHERE id = $1', [a.id, a.number]);
    }
    for (const b of fx.budgetItems) await put(tx, E.budgetItems as never, actor, b);
    for (const t of fx.transactions) await put(tx, E.transactions as never, actor, t);
    for (const t of fx.tasks) await put(tx, E.tasks as never, actor, t);
    for (const t of fx.tickets) await put(tx, E.tickets as never, actor, t);
    for (const i of fx.inventory) await put(tx, E.inventory as never, actor, i);
    for (const d of fx.devices) await put(tx, E.devices as never, actor, d);
    for (const h of fx.handovers) await put(tx, E.handovers as never, actor, h);
    for (const a of fx.appointments) await put(tx, E.appointments as never, actor, a);
    for (const t of fx.timeEntries) await put(tx, E.timeEntries as never, actor, t);
    // Seed-Zustand des Inventars exakt wie in den Fixtures (Übergabe-Regel O6 nicht rückwirkend anwenden)
    for (const i of fx.inventory) await tx.query('UPDATE inventory_item SET part_status = $2, contact_id = $3, version = 1 WHERE id = $1', [i.id, i.partStatus, i.contactId]);
    // Einheitlicher Ausgangsstand: Version 1, Zeitstempel der Fixtures
    for (const def of E.ENTITIES) await tx.query(`UPDATE ${def.table} SET version = 1, created_at = $1, updated_at = $1`, [fx.SEED_AT]);

    await tx.query('INSERT INTO notification (id, user_id, title, body) VALUES ($1, $2, $3, $4)', [randomUUID(), admin.id, 'Willkommen in CMX One', 'Entwicklungsdatenbank mit synthetischen Daten.']);
    return { contacts: fx.contacts.length };
  });
}
