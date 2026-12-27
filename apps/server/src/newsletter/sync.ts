/**
 * Newsletter-Abgleich (16.12.2026, Regel 60), alle 10 Minuten:
 * - Selbstanmeldungen: Abonnenten ohne passenden CMX-Kontakt (weder verknüpft noch gleiche E-Mail) werden als
 *   Kontakt (Person, Standard-Adressbuch) angelegt und in Listmonk mit dem Kontakt verknüpft (attribs.cmx_contact_id).
 *   Gesperrte Abonnenten und solche ohne aktives Abonnement werden nicht übernommen.
 * - Änderungen aus CMX: Name und E-Mail des verknüpften Kontakts gehen an Listmonk (Listen bleiben unverändert).
 * - Gelöscht bleibt gelöscht (Regel 143): Ein in CMX gelöschter Kontakt entsteht nicht wieder, ausser die Person meldet
 *   sich nach dem Löschen neu an. Der Abonnent selbst bleibt in Listmonk.
 * Listen, Einwilligungen und Abmeldungen ändert der Abgleich nie. Beispieldaten von Listmonk: samples.ts.
 */
import { DEFAULT_ADDRESS_BOOK_ID, emptyContactInput, isApiError, permissionsForRole, type Contact } from '@cmx/contracts';
import { randomUUID } from 'node:crypto';
import { audit } from '../audit';
import type { ListmonkConfig } from '../config';
import { withTx, type Db } from '../db/pool';
import { contacts } from '../entities';
import { loadRecords, saveRecordTx } from '../engine/repo';
import type { Actor } from '../engine/types';
import { contactEmail } from '../routes/newsletter';
import { deletedRecords } from '../platform/auto-entry';
import { CREATED_BY_SYNC, isSampleSubscriber, removeListmonkSamples } from './samples';
import { listmonkClient, type ListmonkClient, type ListmonkSubscriber } from './listmonk';

const EMAIL_RE = /^[^\s@'"<>]+@[^\s@'"<>]+\.[a-z]{2,}$/i;

/** Name aus Listmonk in Vor- und Nachname teilen (letztes Wort = Nachname) */
export function splitName(name: string, email: string): { firstName: string; lastName: string } {
  const n = name.trim().replace(/\s+/g, ' ');
  if (!n || n.toLowerCase() === email.toLowerCase()) return { firstName: '', lastName: email.split('@')[0] ?? email };
  const i = n.lastIndexOf(' ');
  return i < 0 ? { firstName: '', lastName: n } : { firstName: n.slice(0, i), lastName: n.slice(i + 1) };
}

/** Soll ein Abonnent als Kontakt übernommen werden? (aktiv, mindestens ein nicht abgemeldetes Abonnement) */
export const wantsContact = (s: ListmonkSubscriber) => s.status !== 'blocklisted' && EMAIL_RE.test(s.email) && s.lists.some((l) => l.status !== 'unsubscribed');

/** letzte Anmeldung auf einer aktiven Liste */
const signedUpAt = (s: ListmonkSubscriber) => Math.max(0, ...s.lists.filter((l) => l.status !== 'unsubscribed' && l.at).map((l) => Date.parse(l.at!)));

const syncActor = (userId: string): Actor => ({ user: { id: userId, displayName: 'Newsletter-Abgleich', email: '', role: 'admin', permissions: permissionsForRole('admin') }, ip: null });

const firstAdmin = async (db: Db) => (await db.query("SELECT id FROM app_user WHERE role = 'admin' AND active ORDER BY created_at LIMIT 1")).rows[0]?.id as string | undefined;

/** Beispieldaten von Listmonk entfernen; null = noch nicht möglich (kein Administrator) */
export async function cleanNewsletterSamples(db: Db, lm: ListmonkClient): Promise<string[] | null> {
  const admin = await firstAdmin(db);
  return admin ? removeListmonkSamples(db, lm, syncActor(admin)) : null;
}

export interface NewsletterSyncResult {
  created: number;
  linked: number;
  updated: number;
}

export async function runNewsletterSync(db: Db, lm: ListmonkClient, log: (m: string) => void): Promise<NewsletterSyncResult> {
  const res: NewsletterSyncResult = { created: 0, linked: 0, updated: 0 };
  const admin = await firstAdmin(db);
  if (!admin) return res;
  const actor = syncActor(admin);
  const subs = await lm.all();
  // E-Mail → Kontakt (Kontaktkanäle und Ansprechpersonen, ohne gelöschte)
  const byMail = new Map<string, string>();
  for (const r of (
    await db.query(
      `SELECT x.contact_id, lower(btrim(x.value)) AS email FROM (
         SELECT p.contact_id, ch.value FROM communication_channel ch JOIN contact_person p ON p.id = ch.contact_person_id WHERE ch.type = 'email'
         UNION ALL SELECT contact_id, value FROM contact_channel WHERE type = 'email') x
         JOIN contact c ON c.id = x.contact_id WHERE c.deleted_at IS NULL`,
    )
  ).rows)
    if (!byMail.has(r.email)) byMail.set(r.email, r.contact_id);
  const linkedIds = subs.map((s) => s.contactId).filter((x): x is string => !!x);
  const live = new Set<string>(linkedIds.length ? (await db.query('SELECT id FROM contact WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL', [linkedIds])).rows.map((r) => r.id as string) : []);

  // gelöschte Kontakte: über die Verknüpfung, sonst über die E-Mail eines Kontakts im Papierkorb
  const deleted = await deletedRecords(db, 'contact', linkedIds);
  const deletedMail = new Map<string, Date>();
  for (const r of (
    await db.query(
      `SELECT lower(btrim(x.value)) AS email, max(c.deleted_at) AS at FROM (
         SELECT p.contact_id, ch.value FROM communication_channel ch JOIN contact_person p ON p.id = ch.contact_person_id WHERE ch.type = 'email'
         UNION ALL SELECT contact_id, value FROM contact_channel WHERE type = 'email') x
         JOIN contact c ON c.id = x.contact_id WHERE c.deleted_at IS NOT NULL GROUP BY 1`,
    )
  ).rows)
    deletedMail.set(r.email, new Date(r.at));

  for (const s of subs) {
    try {
      const email = s.email.toLowerCase();
      let cid = s.contactId && live.has(s.contactId) ? s.contactId : null;
      if (!cid && byMail.has(email)) {
        cid = byMail.get(email)!;
        await lm.patch(s.id, { attribs: { ...s.attribs, cmx_contact_id: cid } });
        res.linked++;
        continue;
      }
      if (!cid) {
        if (!wantsContact(s) || isSampleSubscriber(s)) continue;
        const gone = Math.max((s.contactId && deleted.get(s.contactId)?.getTime()) || 0, deletedMail.get(email)?.getTime() ?? 0);
        if (gone && signedUpAt(s) <= gone) continue;
        const data = emptyContactInput(admin, 'person', DEFAULT_ADDRESS_BOOK_ID);
        const { firstName, lastName } = splitName(s.name, email);
        data.firstName = firstName;
        data.lastName = lastName;
        // Kontaktdaten einer Person gehören zum Ansprechpartner, nicht zu den allgemeinen Kontaktdaten (sonst „Bitte Eingaben prüfen“)
        data.persons = [{ id: randomUUID(), isDefault: true, salutationId: null, firstName, lastName, jobTitle: '', department: '', role: '', greeting: '', birthday: null, label: '', channels: [{ id: randomUUID(), type: 'email', value: email, isDefault: true }] }];
        const now = new Date();
        data.notes = [{ id: randomUUID(), subjectId: null, date: now.toISOString().slice(0, 10), time: now.toISOString().slice(11, 16), text: `Über den Newsletter angemeldet (${s.lists.filter((l) => l.status !== 'unsubscribed').map((l) => l.name).join(', ')}).` }];
        const saved = await withTx(db, (tx) => saveRecordTx(tx, contacts, { data, pendingLookups: [] }, actor));
        byMail.set(email, saved.id);
        await lm.patch(s.id, { attribs: { ...s.attribs, cmx_contact_id: saved.id } });
        await audit(db, actor, 'contact', saved.id, 'create', CREATED_BY_SYNC);
        res.created++;
        continue;
      }
      // verknüpft: Name und E-Mail aus CMX übernehmen
      const [c] = await loadRecords<Contact>(db, contacts as never, [cid], actor);
      if (!c) continue;
      const want = { name: c.displayName.trim().slice(0, 200), email: contactEmail(c) };
      const patch: { name?: string; email?: string } = {};
      if (want.name && want.name !== s.name) patch.name = want.name;
      if (want.email && want.email !== email && !subs.some((o) => o.id !== s.id && o.email.toLowerCase() === want.email)) patch.email = want.email;
      if (patch.name || patch.email) {
        await lm.patch(s.id, patch);
        res.updated++;
      }
    } catch (e) {
      const fields = isApiError(e) && e.fieldErrors.length ? ` (${e.fieldErrors.map((f) => `${f.field}: ${f.message}`).join('; ')})` : '';
      log(`[newsletter] Abonnent ${s.id}: ${(e as Error).message}${fields}`);
    }
  }
  return res;
}

export function startNewsletterSyncWorker(db: Db, cfg: ListmonkConfig, log: (m: string) => void, everyMs = 10 * 60_000): () => void {
  const lm = listmonkClient(cfg);
  let running = false;
  let cleaned = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      if (!cleaned) {
        // einmal je Start; ein Fehler hält den Abgleich nicht auf und wird beim nächsten Durchgang erneut versucht
        const gone = await cleanNewsletterSamples(db, lm).catch((e: Error) => (log(`[newsletter] Beispieldaten nicht entfernt: ${e.message}`), null));
        cleaned = gone !== null;
        if (gone?.length) log(`[newsletter] Beispieldaten entfernt: ${gone.join(', ')}`);
      }
      const r = await runNewsletterSync(db, lm, log);
      if (r.created || r.linked || r.updated) log(`[newsletter] Abgleich: ${r.created} Kontakte angelegt, ${r.linked} verknüpft, ${r.updated} in Listmonk aktualisiert`);
    } catch (e) {
      log(`[newsletter] Abgleich fehlgeschlagen: ${(e as Error).message}`);
    } finally {
      running = false;
    }
  };
  const t = setInterval(() => void tick(), everyMs);
  t.unref();
  setTimeout(() => void tick(), 30_000).unref();
  return () => clearInterval(t);
}
