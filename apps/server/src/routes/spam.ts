/**
 * MailScan (Regel 125): Jede Person sieht nur, was in ihrem eigenen Postfach erkannt wurde, und kann es mit „Kein Spam“
 * zurückholen. Betriebsart, Sperrliste und Kundenpostfächer verwaltet die Administration.
 */
import { ApiError, can, SPAM_MODES, SPAM_SENDERS_MAX, spamCanMove, spamMailboxIssues, spamSenderMatches, spamSenderValue, type SpamMailboxInput, type SpamMode } from '@cmx/contracts';
import { randomUUID } from 'node:crypto';
import { actorOf, type AppDeps } from '../app';
import { audit } from '../audit';
import { decField, encField } from '../auth/keys';
import { withTx } from '../db/pool';
import { requirePerm } from '../engine/repo';
import type { Actor } from '../engine/types';
import { isRecord, UUID_RE } from '../engine/values';
import type { Router } from '../http/http';
import { allowSender, BOX_PWD, moveBack, openCustomerImap, resolveFailure, spamCandidates, spamMailboxDetail, spamOverview, spamStatus, syncBlockList } from '../mail/spam';
import { loadMailProvision } from '../mail/provision';
import { keysOf } from './dashboard-info';

const idOf = (v: unknown) => {
  if (typeof v !== 'string' || !UUID_RE.test(v)) throw new ApiError('not_found', 'Eintrag nicht gefunden.');
  return v.toLowerCase();
};

const admin = (actor: Actor): Actor => (requirePerm(actor, 'settings.manage'), actor);

function mailboxInput(b: unknown): SpamMailboxInput & { expectedVersion: number } {
  if (!isRecord(b)) throw new ApiError('validation', 'Angaben zum Postfach ungültig.');
  const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  if (b.contactId !== null && !(typeof b.contactId === 'string' && UUID_RE.test(b.contactId))) throw new ApiError('validation', 'Bitte den Kunden aus der Liste wählen.', [{ field: 'contactId', message: 'Bitte aus der Liste wählen.' }]);
  const x = {
    contactId: b.contactId as string | null,
    imapHost: text(b.imapHost),
    imapPort: b.imapPort as number,
    imapTls: b.imapTls as SpamMailboxInput['imapTls'],
    username: text(b.username),
    folder: text(b.folder) || 'INBOX',
    active: b.active !== false,
    password: typeof b.password === 'string' && b.password ? b.password : undefined,
    expectedVersion: b.expectedVersion as number,
  };
  const issues = spamMailboxIssues(x);
  if (issues.length) throw new ApiError('validation', issues[0]!.message, issues);
  return x;
}

export function registerSpamRoutes(r: Router, { db, config }: AppDeps): void {
  r.get('/api/v1/mailscan', async (req) => spamStatus(db, config, actorOf(req).user.id));

  r.get('/api/v1/mailscan/overview', async (req) => {
    admin(actorOf(req));
    return spamOverview(db, config);
  });

  r.put('/api/v1/mailscan/settings', async (req) => {
    const actor = admin(actorOf(req));
    const b = await req.body();
    const ticket = isRecord(b) ? b.ticketOnFailure : null;
    if (typeof ticket !== 'boolean') throw new ApiError('validation', 'Angabe zum Ticket fehlt.');
    const mode = (isRecord(b) ? b.mode : null) as SpamMode;
    if (!SPAM_MODES.includes(mode)) throw new ApiError('validation', 'Unbekannte Betriebsart.');
    if (mode !== 'off' && !config.ai) throw new ApiError('validation', 'Die lokale KI ist nicht eingerichtet.');
    if (mode === 'move' && !spamCanMove(config.ai?.model)) throw new ApiError('validation', `Das Modell ${config.ai?.model} ist zu klein zum Aussortieren. Nötig ist mindestens qwen2.5:7b.`);
    await withTx(db, async (tx) => {
      // beim Einschalten zum Beobachten auch die letzten Mails ansehen (neuer Lesestand)
      if (mode === 'observe') await tx.query("UPDATE spam_mailbox SET account = '' WHERE NOT EXISTS (SELECT 1 FROM spam_settings WHERE mode <> 'off')");
      await tx.query('INSERT INTO spam_settings (id, mode, ticket_failure) VALUES (1, $1, $2) ON CONFLICT (id) DO UPDATE SET mode = EXCLUDED.mode, ticket_failure = EXCLUDED.ticket_failure, updated_at = now()', [mode, ticket]);
      await audit(tx, actor, 'spam', '1', 'update', `MailScan: ${{ off: 'aus', observe: 'nur beobachten', move: 'aussortieren' }[mode]}, Ticket bei Ausfall ${ticket ? 'ein' : 'aus'}`);
    });
    return undefined;
  });

  r.post('/api/v1/mailscan/senders', async (req) => {
    const actor = admin(actorOf(req));
    const b = await req.body();
    const value = isRecord(b) && typeof b.value === 'string' ? spamSenderValue(b.value) : null;
    if (!value) throw new ApiError('validation', 'Bitte eine E-Mail-Adresse oder Domain eingeben, z. B. werbung@beispiel.ch oder beispiel.ch.');
    // eigene Adressen nie sperren: sonst kämen auch interne Mails nicht mehr an
    const mailboxes = (await db.query('SELECT lower(username) AS a FROM user_mailbox UNION SELECT lower(username) FROM spam_mailbox')).rows.map((x) => x.a as string);
    const own = [(await loadMailProvision(config.mailProvisionFile ?? undefined))?.domain, ...mailboxes.filter((a) => a.includes('@')).map((a) => a.slice(a.lastIndexOf('@') + 1))];
    if (mailboxes.some((a) => a.includes('@') && spamSenderMatches(value, a)) || own.includes(value)) throw new ApiError('validation', `${value} gehört zu einem geprüften Postfach und lässt sich nicht sperren.`);
    await withTx(db, async (tx) => {
      if (Number((await tx.query("SELECT count(*) FROM spam_sender WHERE list = 'block'")).rows[0].count) >= SPAM_SENDERS_MAX) throw new ApiError('validation', `Höchstens ${SPAM_SENDERS_MAX} Einträge.`);
      const n = await tx.query("INSERT INTO spam_sender (id, list, value) VALUES ($1, 'block', $2) ON CONFLICT DO NOTHING", [randomUUID(), value]);
      if (!n.rowCount) throw new ApiError('validation', `${value} ist schon gesperrt.`);
      await audit(tx, actor, 'spam', '1', 'update', `Absender ${value} gesperrt`);
    });
    await syncBlockList(db, config);
    return undefined;
  });

  // Sperre aufheben (Administration) oder „Kein Spam“ entfernen
  r.delete('/api/v1/mailscan/senders/:id', async (req) => {
    const actor = actorOf(req);
    const id = idOf(req.params.id);
    const row = (await db.query('SELECT s.list, s.value, b.user_id::text FROM spam_sender s LEFT JOIN spam_mailbox b ON b.id = s.mailbox_id WHERE s.id = $1', [id])).rows[0];
    if (!row || (row.user_id && row.user_id !== actor.user.id)) throw new ApiError('not_found', 'Eintrag nicht gefunden.');
    if (!row.user_id) admin(actor);
    await withTx(db, async (tx) => {
      await tx.query('DELETE FROM spam_sender WHERE id = $1', [id]);
      if (row.list === 'block') await audit(tx, actor, 'spam', '1', 'update', `Sperre von ${row.value} aufgehoben`);
    });
    if (row.list === 'block') await syncBlockList(db, config);
    return undefined;
  });

  // „Kein Spam“: zurück in den Posteingang, Absender für dieses Postfach künftig nie aussortieren
  r.post('/api/v1/mailscan/items/:id/restore', async (req) => {
    const actor = actorOf(req);
    const id = idOf(req.params.id);
    const row = (await db.query("SELECT k.verdict, k.action, k.message_id, k.from_address, b.id::text AS box, b.user_id::text FROM spam_check k JOIN spam_mailbox b ON b.id = k.mailbox_id WHERE k.id = $1 AND k.verdict <> 'ok'", [id])).rows[0];
    if (!row || (row.user_id ? row.user_id !== actor.user.id : !can(actor.user, 'settings.manage'))) throw new ApiError('not_found', 'Eintrag nicht gefunden.');
    if (row.action === 'restored') return undefined;
    if (row.action === 'moved') {
      let ok: boolean;
      try {
        ok = await moveBack(db, keysOf(actor), { id: row.box as string, userId: row.user_id as string | null }, row.message_id as string);
      } catch (e) {
        if (e instanceof ApiError) throw e;
        throw new ApiError('unavailable', `Postfach nicht erreichbar: ${(e as Error).message}`.slice(0, 300));
      }
      if (!ok) throw new ApiError('not_found', 'Die Mail liegt nicht mehr im Spam-Ordner.');
    }
    await withTx(db, async (tx) => {
      await tx.query("UPDATE spam_check SET action = 'restored' WHERE id = $1", [id]);
      if (row.verdict !== 'blocked') await allowSender(tx, row.box as string, row.from_address as string);
    });
    return undefined;
  });

  /* ------------------------------------------------------------------ Kundenpostfächer (Administration) */
  r.get('/api/v1/mailscan/candidates', async (req) => spamCandidates(db, config, admin(actorOf(req))));

  r.get('/api/v1/mailscan/mailboxes/:id', async (req) => {
    admin(actorOf(req));
    const d = await spamMailboxDetail(db, config, idOf(req.params.id));
    if (!d) throw new ApiError('not_found', 'Postfach nicht gefunden.');
    return d;
  });

  const save = async (actor: Actor, existing: string | null, body: unknown): Promise<{ id: string }> => {
    const x = mailboxInput(body);
    const keys = keysOf(actor);
    const id = existing ?? randomUUID();
    const cur = existing ? (await db.query('SELECT * FROM spam_mailbox WHERE id = $1 AND user_id IS NULL', [existing])).rows[0] : undefined;
    if (existing && !cur) throw new ApiError('not_found', 'Postfach nicht gefunden.');
    const conflict = () => new ApiError('conflict', 'Das Postfach wurde inzwischen geändert. Bitte neu laden.');
    if (cur && cur.version !== x.expectedVersion) throw conflict();
    if (x.contactId && !(await db.query('SELECT 1 FROM contact WHERE id = $1 AND deleted_at IS NULL', [x.contactId])).rowCount) throw new ApiError('validation', 'Kontakt nicht gefunden.', [{ field: 'contactId', message: 'Kontakt nicht gefunden.' }]);
    // das gespeicherte Kennwort geht nie an einen anderen Server
    const same = cur && cur.imap_host.toLowerCase() === x.imapHost.toLowerCase() && cur.imap_port === x.imapPort && cur.username === x.username;
    const password = x.password ?? (same ? decField(keys.sharedKey(), ...BOX_PWD(id), cur.password) : '');
    if (!password) throw new ApiError('validation', 'Bitte das Kennwort eingeben.', [{ field: 'password', message: cur ? 'Anderer Server oder Benutzer: Kennwort neu eingeben.' : 'Bitte das Kennwort eingeben.' }]);
    if ((await db.query('SELECT 1 FROM spam_mailbox WHERE user_id IS NULL AND id <> $1 AND lower(imap_host) = lower($2) AND lower(username) = lower($3) AND folder = $4', [id, x.imapHost, x.username, x.folder])).rowCount)
      throw new ApiError('validation', 'Dieses Postfach gibt es schon.', [{ field: 'username', message: 'Dieses Postfach gibt es schon.' }]);
    if (x.active) {
      try {
        const ses = await openCustomerImap({ imap_host: x.imapHost, imap_port: x.imapPort, imap_tls: x.imapTls, username: x.username }, password);
        try {
          await ses.examine(x.folder);
        } finally {
          await ses.logout();
        }
      } catch (e) {
        throw new ApiError('validation', `Verbindung fehlgeschlagen: ${(e as Error).message}`.slice(0, 300));
      }
    }
    await withTx(db, async (tx) => {
      const values = [id, x.contactId, x.imapHost, x.imapPort, x.imapTls, x.username, x.folder, encField(keys.sharedKey(), ...BOX_PWD(id), password), x.active];
      if (!cur) await tx.query('INSERT INTO spam_mailbox (id, contact_id, imap_host, imap_port, imap_tls, username, folder, password, active) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)', values);
      else {
        const n = await tx.query("UPDATE spam_mailbox SET contact_id = $2, imap_host = $3, imap_port = $4, imap_tls = $5, username = $6, folder = $7, password = $8, active = $9, version = version + 1, error = '', failed_since = NULL, failure_reported = failure_reported AND $9, next_at = now() WHERE id = $1 AND version = $10", [...values, x.expectedVersion]);
        if (!n.rowCount) throw conflict();
      }
      await audit(tx, actor, 'spam', id, cur ? 'update' : 'create', `MailScan-Postfach ${x.username} (${x.imapHost})${x.active ? '' : ', pausiert'}`);
    });
    if (cur?.failure_reported && !x.active) await resolveFailure(db, config, keys, { id, name: x.username }, 'Die Prüfung wurde pausiert.');
    return { id };
  };
  r.post('/api/v1/mailscan/mailboxes', async (req) => save(admin(actorOf(req)), null, await req.body()));
  r.put('/api/v1/mailscan/mailboxes/:id', async (req) => save(admin(actorOf(req)), idOf(req.params.id), await req.body()));

  r.delete('/api/v1/mailscan/mailboxes/:id', async (req) => {
    const actor = admin(actorOf(req));
    const id = idOf(req.params.id);
    const row = await withTx(db, async (tx) => {
      const x = (await tx.query('DELETE FROM spam_mailbox WHERE id = $1 AND user_id IS NULL RETURNING username, imap_host, failure_reported', [id])).rows[0];
      if (!x) throw new ApiError('not_found', 'Postfach nicht gefunden.');
      await audit(tx, actor, 'spam', id, 'delete', `MailScan-Postfach ${x.username} (${x.imap_host}) entfernt`);
      return x;
    });
    if (row.failure_reported) await resolveFailure(db, config, keysOf(actor), { id, name: row.username as string }, 'Das Postfach wurde aus MailScan entfernt.');
    return undefined;
  });
}
