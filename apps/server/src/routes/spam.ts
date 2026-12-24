/**
 * Spamfilter (Regel 124): Betriebsart und Sperrliste ändert die Administration; jede Person sieht nur, was in ihrem eigenen
 * Postfach erkannt wurde, und kann es mit „Kein Spam“ zurückholen.
 */
import { ApiError, can, SPAM_MODES, SPAM_SENDERS_MAX, spamCanMove, spamSenderMatches, spamSenderValue, type SpamMode, type SpamStatus } from '@cmx/contracts';
import { randomUUID } from 'node:crypto';
import { actorOf, type AppDeps } from '../app';
import { audit } from '../audit';
import { withTx } from '../db/pool';
import { requirePerm } from '../engine/repo';
import type { Actor } from '../engine/types';
import { isRecord, UUID_RE } from '../engine/values';
import type { Router } from '../http/http';
import { allowSender, moveBack, spamStatus, syncBlockList } from '../mail/spam';
import { loadMailProvision } from '../mail/provision';

const idOf = (v: unknown) => {
  if (typeof v !== 'string' || !UUID_RE.test(v)) throw new ApiError('not_found', 'Eintrag nicht gefunden.');
  return v.toLowerCase();
};

export function registerSpamRoutes(r: Router, { db, config }: AppDeps): void {
  const status = (actor: Actor): Promise<SpamStatus> => spamStatus(db, config, actor, can(actor.user, 'settings.manage'));

  r.get('/api/v1/spam', async (req) => status(actorOf(req)));

  r.put('/api/v1/spam/mode', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'settings.manage');
    const b = await req.body();
    const mode = (isRecord(b) ? b.mode : null) as SpamMode;
    if (!SPAM_MODES.includes(mode)) throw new ApiError('validation', 'Unbekannte Betriebsart.');
    if (mode !== 'off' && !config.ai) throw new ApiError('validation', 'Die lokale KI ist nicht eingerichtet.');
    if (mode === 'move' && !spamCanMove(config.ai?.model)) throw new ApiError('validation', `Das Modell ${config.ai?.model} ist zu klein zum Aussortieren. Nötig ist mindestens qwen2.5:7b.`);
    await withTx(db, async (tx) => {
      // beim Einschalten zum Beobachten auch die letzten Mails ansehen (neuer Lesestand)
      if (mode === 'observe') await tx.query("DELETE FROM spam_mailbox WHERE NOT EXISTS (SELECT 1 FROM spam_settings WHERE mode <> 'off')");
      await tx.query('INSERT INTO spam_settings (id, mode) VALUES (1, $1) ON CONFLICT (id) DO UPDATE SET mode = EXCLUDED.mode, updated_at = now()', [mode]);
      await audit(tx, actor, 'spam', '1', 'update', `Spamfilter: ${{ off: 'aus', observe: 'nur beobachten', move: 'aussortieren' }[mode]}`);
    });
    return status(actor);
  });

  r.post('/api/v1/spam/senders', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'settings.manage');
    const b = await req.body();
    const value = isRecord(b) && typeof b.value === 'string' ? spamSenderValue(b.value) : null;
    if (!value) throw new ApiError('validation', 'Bitte eine E-Mail-Adresse oder Domain eingeben, z. B. werbung@beispiel.ch oder beispiel.ch.');
    // eigene Adressen nie sperren: sonst kämen auch interne Mails nicht mehr an
    const own = [(await loadMailProvision(config.mailProvisionFile ?? undefined))?.domain, ...(await db.query("SELECT DISTINCT lower(split_part(username, '@', 2)) AS d FROM user_mailbox WHERE username LIKE '%@%'")).rows.map((x) => x.d as string)];
    const mailboxes = (await db.query('SELECT lower(username) AS a FROM user_mailbox')).rows.map((x) => x.a as string);
    if (mailboxes.some((a) => a.includes('@') && spamSenderMatches(value, a)) || own.includes(value)) throw new ApiError('validation', `${value} gehört zu einem eigenen Postfach und lässt sich nicht sperren.`);
    await withTx(db, async (tx) => {
      if (Number((await tx.query("SELECT count(*) FROM spam_sender WHERE list = 'block'")).rows[0].count) >= SPAM_SENDERS_MAX) throw new ApiError('validation', `Höchstens ${SPAM_SENDERS_MAX} Einträge.`);
      const n = await tx.query("INSERT INTO spam_sender (id, list, value) VALUES ($1, 'block', $2) ON CONFLICT DO NOTHING", [randomUUID(), value]);
      if (!n.rowCount) throw new ApiError('validation', `${value} ist schon gesperrt.`);
      await audit(tx, actor, 'spam', '1', 'update', `Absender ${value} gesperrt`);
    });
    await syncBlockList(db, config);
    return status(actor);
  });

  // Sperre aufheben (Administration) oder eigenes „Kein Spam“ entfernen
  r.delete('/api/v1/spam/senders/:id', async (req) => {
    const actor = actorOf(req);
    const id = idOf(req.params.id);
    const row = (await db.query('SELECT list, user_id::text, value FROM spam_sender WHERE id = $1', [id])).rows[0];
    if (!row || (row.list === 'allow' && row.user_id !== actor.user.id)) throw new ApiError('not_found', 'Eintrag nicht gefunden.');
    if (row.list === 'block') requirePerm(actor, 'settings.manage');
    await withTx(db, async (tx) => {
      await tx.query('DELETE FROM spam_sender WHERE id = $1', [id]);
      if (row.list === 'block') await audit(tx, actor, 'spam', '1', 'update', `Sperre von ${row.value} aufgehoben`);
    });
    if (row.list === 'block') await syncBlockList(db, config);
    return status(actor);
  });

  // „Kein Spam“: zurück in den Posteingang, Absender für dieses Postfach künftig nie aussortieren
  r.post('/api/v1/spam/items/:id/restore', async (req) => {
    const actor = actorOf(req);
    const id = idOf(req.params.id);
    const row = (await db.query("SELECT verdict, action, message_id, from_address FROM spam_check WHERE id = $1 AND user_id = $2 AND verdict <> 'ok'", [id, actor.user.id])).rows[0];
    if (!row) throw new ApiError('not_found', 'Eintrag nicht gefunden.');
    if (row.action === 'restored') return status(actor);
    if (row.action === 'moved') {
      let ok: boolean;
      try {
        ok = await moveBack(db, actor, row.message_id as string);
      } catch (e) {
        if (e instanceof ApiError) throw e;
        throw new ApiError('unavailable', `Postfach nicht erreichbar: ${(e as Error).message}`.slice(0, 300));
      }
      if (!ok) throw new ApiError('not_found', 'Die Mail liegt nicht mehr im Spam-Ordner.');
    }
    await withTx(db, async (tx) => {
      await tx.query("UPDATE spam_check SET action = 'restored' WHERE id = $1", [id]);
      if (row.verdict !== 'blocked') await allowSender(tx, actor.user.id, row.from_address as string);
    });
    return status(actor);
  });
}
