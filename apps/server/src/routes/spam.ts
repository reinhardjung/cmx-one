/**
 * MailScan (Regel 125): Jede Person sieht nur, was in ihrem eigenen Postfach erkannt wurde, und kann es mit „Kein Spam“
 * zurückholen. Betriebsart, Sperrliste und Kundenpostfächer verwaltet die Administration.
 */
import { ApiError, can, SPAM_MODES, SPAM_SENDERS_MAX, spamCanMove, spamSenderMatches, spamSenderValue, type SpamMode } from '@cmx/contracts';
import { randomUUID } from 'node:crypto';
import { actorOf, type AppDeps } from '../app';
import { audit } from '../audit';
import { withTx } from '../db/pool';
import { requirePerm } from '../engine/repo';
import type { Actor } from '../engine/types';
import { isRecord, UUID_RE } from '../engine/values';
import type { Router } from '../http/http';
import { mailscanServer } from '../mail/mailscan';
import { allowSender, mailscanStatus, moveBack, spamCandidates, spamOverview, spamStatus, syncBlockList } from '../mail/spam';
import { loadMailProvision } from '../mail/provision';
import { keysOf } from './dashboard-info';

const idOf = (v: unknown) => {
  if (typeof v !== 'string' || !UUID_RE.test(v)) throw new ApiError('not_found', 'Eintrag nicht gefunden.');
  return v.toLowerCase();
};

const admin = (actor: Actor): Actor => (requirePerm(actor, 'settings.manage'), actor);

export function registerSpamRoutes(r: Router, { db, config }: AppDeps): void {
  mailscanServer.host = async () => (await loadMailProvision(config.mailProvisionFile ?? undefined))?.imapHost;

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
    const mailboxes = (await db.query('SELECT lower(username) AS a FROM user_mailbox UNION SELECT lower(username) FROM spam_mailbox WHERE deleted_at IS NULL')).rows.map((x) => x.a as string);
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

  // Anlegen, Ändern, Archiv und Papierkorb laufen über die gemeinsame Schnittstelle (`mailscans`)
  r.get('/api/v1/mailscans/:id/status', async (req) => {
    admin(actorOf(req));
    const d = await mailscanStatus(db, idOf(req.params.id));
    if (!d) throw new ApiError('not_found', 'Postfach nicht gefunden.');
    return d;
  });
}
