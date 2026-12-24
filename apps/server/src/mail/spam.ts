/**
 * Spamfilter (Reiny 24.12.2026, Regel 124):
 * – Sperrliste: gesperrte Absender weist der eigene Stalwart schon bei der Annahme ab (Sieve-Skript in der Stufe DATA).
 *   In Postfächern bei anderen Anbietern verschiebt CMX ihre Mails in den Spam-Ordner.
 * – KI-Prüfung: Ein Minutentakt liest neue Mails im Posteingang. Bekannte Absender (Kontakt, VIP, schon angeschrieben,
 *   „Kein Spam“) bleiben unberührt; den Rest beurteilt die lokale KI. Verschoben wird nur, wenn sie sicher ist.
 * Gelöscht wird nie etwas, und bei jedem Fehler bleibt die Mail im Posteingang. Der Inhalt wird nicht gespeichert.
 */
import { SPAM_ITEMS, SPAM_SCHEMA, SPAM_TOKENS, SpamAnswerError, parseSpamAnswer, spamCanMove, spamMessages, spamSenderMatches, spamSieve, type SpamMode, type SpamStatus, type SpamVerdict } from '@cmx/contracts';
import { createHash, randomUUID } from 'node:crypto';
import { AiError, ollamaCheck, ollamaForm } from '../ai/ollama';
import { aiQueue } from '../ai/queue';
import { KeyRing } from '../auth/keys';
import type { ServerConfig } from '../config';
import { userActor } from '../dav/calendar-sync';
import { withTx, type Db, type Queryable } from '../db/pool';
import type { Actor } from '../engine/types';
import { openMailbox } from '../routes/dashboard-info';
import { imapString, type ImapSession } from './imap';
import { parseMail, type ParsedMail } from './mime';
import { jmap, loadMailProvision, type MailProvisionConfig } from './provision';

type Log = (m: string) => void;
export const spamLimits = { batch: 8, first: 30, attempts: 3, retryMinutes: 5, errorMinutes: 15, inferenceMs: 240_000, keepDays: 30, junkScan: 2000, maxBytes: 10 * 1024 * 1024 };

export async function spamMode(q: Queryable): Promise<SpamMode> {
  return ((await q.query('SELECT mode FROM spam_settings WHERE id = 1')).rows[0]?.mode as SpamMode | undefined) ?? 'off';
}
const blockList = async (q: Queryable) => (await q.query("SELECT value FROM spam_sender WHERE list = 'block' ORDER BY value")).rows.map((r) => r.value as string);
const errorText = (e: unknown) => (e as Error).message.slice(0, 300);

/* ------------------------------------------------------------------ Sperrliste → Stalwart */
const SCRIPT = 'cmx-sperrliste';
/** nur Mails von aussen; wer sich zum Senden anmeldet, ist nicht betroffen */
const SCRIPT_ON = { match: { '0': { if: 'is_empty(authenticated_as)', then: `'${SCRIPT}'` } }, else: 'false' };
const SCRIPT_OFF = { match: {}, else: 'false' };

async function pushBlockList(cfg: MailProvisionConfig, values: string[]): Promise<void> {
  const stage = ((await jmap(cfg, 'x:MtaStageData/get', { ids: ['singleton'], properties: ['script'] })).list as { script?: unknown }[] | undefined)?.[0]?.script as { match?: Record<string, unknown>; else?: string } | undefined;
  const ours = JSON.stringify(stage ?? {}).includes(`'${SCRIPT}'`);
  const free = !stage || (stage.else === 'false' && !Object.keys(stage.match ?? {}).length);
  if (!values.length && !ours) return;
  if (!ours && !free) throw new Error('In Stalwart ist für die Stufe DATA schon ein eigenes Skript eingetragen. CMX überschreibt es nicht.');
  if (values.length) {
    const list = ((await jmap(cfg, 'x:SieveSystemScript/get', { ids: null, properties: ['id', 'name'] })).list as { id: string; name: string }[] | undefined) ?? [];
    const id = list.find((s) => s.name === SCRIPT)?.id;
    const data = { name: SCRIPT, description: 'Sperrliste von CMX One (wird automatisch geschrieben)', isActive: true, contents: spamSieve(values) };
    await jmap(cfg, 'x:SieveSystemScript/set', id ? { update: { [id]: data } } : { create: { s: data } });
  }
  await jmap(cfg, 'x:MtaStageData/set', { update: { singleton: { script: values.length ? SCRIPT_ON : SCRIPT_OFF } } });
  // Stalwart übernimmt Skripte und Stufen erst nach dem Neuladen der Einstellungen (ohne Unterbruch)
  await jmap(cfg, 'x:Action/set', { create: { r: { '@type': 'ReloadSettings' } } });
}

let syncing: Promise<void> = Promise.resolve();
/** Sperrliste an den eigenen Mailserver geben, wenn sie sich geändert hat (`force`: immer). Fehler stehen in den Einstellungen. */
export function syncBlockList(db: Db, config: ServerConfig, force = false): Promise<void> {
  const run = async () => {
    const cfg = await loadMailProvision(config.mailProvisionFile ?? undefined);
    if (!cfg) return;
    const values = await blockList(db);
    const hash = createHash('sha256').update(values.join('\n')).digest('hex');
    const cur = (await db.query('SELECT server_hash FROM spam_settings WHERE id = 1')).rows[0]?.server_hash as string | undefined;
    if (!force && cur === hash) return;
    if (!values.length && !cur) return;
    let error = '';
    try {
      await pushBlockList(cfg, values);
    } catch (e) {
      error = errorText(e);
    }
    await db.query(
      `INSERT INTO spam_settings (id, server_hash, server_error) VALUES (1, $1, $2)
       ON CONFLICT (id) DO UPDATE SET server_hash = EXCLUDED.server_hash, server_error = EXCLUDED.server_error`,
      [error ? '' : hash, error],
    );
  };
  // nacheinander: sonst könnte ein älterer Stand den neueren überschreiben
  return (syncing = syncing.catch(() => undefined).then(run));
}

/* ------------------------------------------------------------------ Eine Mail beurteilen */
interface Found {
  uid: number;
  key: string;
  mail: ParsedMail;
  address: string;
  known: boolean;
}
interface Result {
  uid: number;
  key: string;
  mail: ParsedMail;
  verdict: SpamVerdict;
  reason: string;
  model: string;
  elapsed: number;
  move: boolean;
}
class Interrupted extends Error {}

const keyOf = (m: ParsedMail) => createHash('sha256').update(m.messageId ? `id:${m.messageId}` : `mail:${m.from[0]?.address ?? ''}|${m.subject}|${m.date ?? ''}`).digest('hex');
/** „spf=pass, dkim=pass, dmarc=fail“ aus der Kopfzeile des annehmenden Servers */
const authSummary = (a: string) => ['spf', 'dkim', 'dmarc'].flatMap((k) => new RegExp(`\\b${k}=([a-z]+)`).exec(a)?.[0] ?? []).join(', ');

async function knownInCmx(q: Queryable, userId: string, address: string): Promise<boolean> {
  return !!(
    await q.query(
      `SELECT 1 WHERE EXISTS (SELECT 1 FROM user_vip_mail WHERE user_id = $1 AND lower(address) = $2)
          OR EXISTS (SELECT 1 FROM contact_channel ch JOIN contact c ON c.id = ch.contact_id WHERE ch.type = 'email' AND lower(btrim(ch.value)) = $2 AND c.deleted_at IS NULL)
          OR EXISTS (SELECT 1 FROM communication_channel ch JOIN contact_person p ON p.id = ch.contact_person_id JOIN contact c ON c.id = p.contact_id
                      WHERE ch.type = 'email' AND lower(btrim(ch.value)) = $2 AND c.deleted_at IS NULL)`,
      [userId, address],
    )
  ).rowCount;
}

async function askAi(config: ServerConfig, mail: ParsedMail): Promise<{ verdict: 'ok' | 'spam' | 'phishing'; reason: string; elapsed: number }> {
  const cfg = config.ai!;
  return new Promise((resolve, reject) => {
    aiQueue.addBackground(async (signal) => {
      const start = Date.now();
      try {
        const deadline = start + spamLimits.inferenceMs;
        await ollamaCheck(cfg, deadline);
        const messages = spamMessages({
          fromAddress: mail.from[0]?.address ?? '',
          fromName: mail.from[0]?.name ?? '',
          replyTo: mail.replyTo,
          subject: mail.subject,
          text: mail.text,
          linkHosts: mail.linkHosts,
          attachments: mail.attachments.map((a) => a.name),
          auth: authSummary(mail.authResults),
        });
        const raw = await ollamaForm(cfg, messages, SPAM_SCHEMA as unknown as Record<string, unknown>, SPAM_TOKENS, deadline, signal);
        resolve({ ...parseSpamAnswer(raw), elapsed: Date.now() - start });
      } catch (e) {
        // unbrauchbare Antwort: im Zweifel kein Spam
        if (e instanceof SpamAnswerError) resolve({ verdict: 'ok', reason: '', elapsed: Date.now() - start });
        else reject(signal.aborted ? new Interrupted() : e);
      }
    }, reject);
  });
}

/* ------------------------------------------------------------------ Ein Postfach */
async function readNew(db: Db, ses: ImapSession, row: Record<string, unknown>, userId: string, mode: SpamMode) {
  const folder = row.folder as string;
  const account = `${row.imap_host}|${row.username}|${folder}`;
  const box = await ses.examine(folder);
  const st = (await db.query('SELECT account, uid_validity::float8 AS validity, last_uid::float8 AS last, attempts FROM spam_mailbox WHERE user_id = $1', [userId])).rows[0];
  let last: number;
  let uids: number[];
  if (st && st.account === account && st.validity === box.uidValidity) {
    last = st.last as number;
    uids = await ses.uidsAfter(last);
  } else {
    // Neues Postfach: ab jetzt. Im Beobachten dazu die letzten Mails, damit man die KI gleich beurteilen kann.
    const all = await ses.uidsAfter(0);
    uids = mode === 'observe' ? all.slice(-spamLimits.first) : [];
    last = (uids.length ? all[all.length - uids.length - 1] : all[all.length - 1]) ?? 0;
  }
  uids = uids.slice(0, spamLimits.batch);
  const sizes = await ses.sizes(uids);
  const own = String(row.username ?? '').toLowerCase();
  const ownDomain = own.includes('@') ? own.slice(own.lastIndexOf('@') + 1) : '';
  const allow = (await db.query("SELECT value FROM spam_sender WHERE list = 'allow' AND user_id = $1", [userId])).rows.map((r) => r.value as string);
  const found: Found[] = [];
  for (const uid of uids) {
    const big = (sizes.get(uid) ?? 0) > spamLimits.maxBytes;
    const raw = await ses.fetch(uid, big);
    if (!raw) continue;
    const mail = parseMail(raw);
    const address = (mail.from[0]?.address ?? '').toLowerCase();
    // Gefälschter Absender (DMARC nicht bestanden): Bekanntheit zählt nicht
    const forged = /\bdmarc=fail\b/.test(mail.authResults);
    const internal = !mail.authResults && !!ownDomain && address.endsWith(`@${ownDomain}`);
    const known = big || (!!address && !forged && (internal || allow.some((v) => spamSenderMatches(v, address)) || (address !== own && (await knownInCmx(db, userId, address)))));
    found.push({ uid, key: keyOf(mail), mail, address: forged ? '' : address, known });
  }
  const special = await ses.specialFolders();
  const open = mode === 'off' ? [] : found.filter((f) => !f.known && f.address && f.address !== own);
  if (special.sent && open.length) {
    await ses.examine(special.sent);
    for (const f of open) {
      const q = imapString(f.address);
      if (q && (await ses.search(`TO ${q}`)).length) f.known = true;
    }
  }
  return { account, uidValidity: box.uidValidity, last, end: uids[uids.length - 1] ?? last, attempts: last === st?.last ? (st.attempts as number) : 0, found, junk: special.junk === folder ? null : special.junk };
}

/** Neue Mails eines Postfachs prüfen; true = es warten noch weitere */
export async function checkMailbox(db: Db, config: ServerConfig, actor: Actor, mode: SpamMode, blocked: string[]): Promise<boolean> {
  const uid = actor.user.id;
  const opened = await openMailbox(db, actor);
  if (!opened) return false;
  let r: Awaited<ReturnType<typeof readNew>>;
  try {
    r = await readNew(db, opened.ses, opened.row, uid, mode);
  } finally {
    await opened.ses.logout();
  }
  const canMove = mode === 'move' && spamCanMove(config.ai?.model);
  const before = new Map((await db.query('SELECT message_key, action FROM spam_check WHERE user_id = $1 AND message_key = ANY($2::text[])', [uid, r.found.map((f) => f.key)])).rows.map((x) => [x.message_key as string, x.action as string]));
  const results: Result[] = [];
  const pulledBack: Found[] = [];
  let last = r.last;
  let attempts = r.attempts;
  let retry = false;
  let error = '';
  for (const f of r.found) {
    const from = f.mail.from[0]?.address ?? '';
    const add = (verdict: SpamVerdict, reason: string, move: boolean, model = '', elapsed = 0) => results.push({ uid: f.uid, key: f.key, mail: f.mail, verdict, reason, model, elapsed, move });
    const seen = before.get(f.key);
    if (seen !== undefined) {
      // liegt wieder im Posteingang: die Person hat die Mail selbst zurückgeholt
      if (seen === 'moved') pulledBack.push(f);
    } else if (blocked.some((v) => spamSenderMatches(v, from))) add('blocked', 'Absender steht auf der Sperrliste.', true);
    else if (mode === 'off') void 0;
    // eben selbst zurückgeholt: der Absender gilt schon in diesem Durchgang als bekannt
    else if (f.known || (f.address && pulledBack.some((p) => p.address === f.address))) add('ok', '', false);
    else if (config.ai) {
      try {
        const a = await askAi(config, f.mail);
        add(a.verdict, a.reason, a.verdict !== 'ok' && canMove, config.ai.model, a.elapsed);
      } catch (e) {
        if (!(e instanceof Interrupted) && !(e instanceof AiError)) throw e;
        if (e instanceof AiError) error = errorText(e);
        // ein Mensch braucht die KI: später weiter; Fehler der KI: höchstens drei Versuche, dann bleibt die Mail liegen
        if (e instanceof Interrupted || ++attempts < spamLimits.attempts) {
          retry = true;
          break;
        }
      }
    }
    last = f.uid;
    attempts = 0;
  }
  if (!retry) last = Math.max(last, r.end);

  const moved = new Set<number>();
  const toMove = results.filter((x) => x.move);
  if (toMove.length) {
    if (!r.junk) error = 'Kein Spam-Ordner im Postfach gefunden. Bitte im Mailprogramm einen Ordner „Spam“ anlegen.';
    else {
      try {
        const again = await openMailbox(db, actor);
        if (again)
          try {
            if ((await again.ses.select(opened.row.folder as string)) !== r.uidValidity) throw new Error('Das Postfach wurde inzwischen neu angelegt.');
            for (const x of toMove) {
              await again.ses.move(x.uid, r.junk);
              moved.add(x.uid);
            }
          } finally {
            await again.ses.logout();
          }
      } catch (e) {
        error = `Verschieben nicht möglich: ${errorText(e)}`.slice(0, 300);
      }
    }
  }
  await withTx(db, async (tx) => {
    for (const x of results) {
      const show = x.verdict !== 'ok';
      const from = x.mail.from[0];
      await tx.query(
        `INSERT INTO spam_check (id, user_id, message_key, message_id, verdict, action, from_address, from_name, subject, reason, model, elapsed_ms)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) ON CONFLICT (user_id, message_key) DO NOTHING`,
        [randomUUID(), uid, x.key, show ? (x.mail.messageId ?? '') : '', x.verdict, moved.has(x.uid) ? 'moved' : 'none', show ? (from?.address ?? '').slice(0, 320) : '', show ? (from?.name ?? '').slice(0, 200) : '', show ? x.mail.subject.slice(0, 300) : '', x.reason, x.model, x.elapsed],
      );
    }
    for (const f of pulledBack) {
      await tx.query("UPDATE spam_check SET action = 'restored' WHERE user_id = $1 AND message_key = $2", [uid, f.key]);
      await allowSender(tx, uid, f.mail.from[0]?.address ?? '');
    }
    await tx.query(
      `INSERT INTO spam_mailbox (user_id, account, uid_validity, last_uid, attempts, error, checked_at, next_at) VALUES ($1, $2, $3, $4, $5, $6, now(), now() + make_interval(mins => $7))
       ON CONFLICT (user_id) DO UPDATE SET account = EXCLUDED.account, uid_validity = EXCLUDED.uid_validity, last_uid = EXCLUDED.last_uid, attempts = EXCLUDED.attempts,
         error = EXCLUDED.error, checked_at = EXCLUDED.checked_at, next_at = EXCLUDED.next_at`,
      [uid, r.account, r.uidValidity, last, attempts, error, retry && attempts ? spamLimits.retryMinutes : 0],
    );
  });
  return !retry && r.found.length >= spamLimits.batch;
}

export async function allowSender(q: Queryable, userId: string, address: string): Promise<void> {
  const v = address.trim().toLowerCase();
  if (v.length < 3 || v.length > 320) return;
  await q.query("INSERT INTO spam_sender (id, list, user_id, value) VALUES ($1, 'allow', $2, $3) ON CONFLICT DO NOTHING", [randomUUID(), userId, v]);
}

/** „Kein Spam“: Mail aus dem Spam-Ordner zurück in den Posteingang. false = dort nicht (mehr) gefunden */
export async function moveBack(db: Db, actor: Actor, messageId: string): Promise<boolean> {
  if (!messageId) return false;
  const opened = await openMailbox(db, actor);
  if (!opened) return false;
  try {
    const { junk } = await opened.ses.specialFolders();
    if (!junk) return false;
    await opened.ses.select(junk);
    // nicht mit SEARCH HEADER: Stalwart 1.3 findet Message-ID darüber nicht. Darum die Köpfe der neuesten Mails vergleichen.
    const uids = (await opened.ses.uidsAfter(0)).slice(-spamLimits.junkScan).reverse();
    for (let i = 0; i < uids.length; i += 200) {
      const heads = await opened.ses.headerFields(uids.slice(i, i + 200), ['MESSAGE-ID']);
      const hit = [...heads].find(([, h]) => parseMail(h).messageId === messageId)?.[0];
      if (hit === undefined) continue;
      await opened.ses.move(hit, opened.row.folder as string);
      return true;
    }
    return false;
  } finally {
    await opened.ses.logout();
  }
}

/* ------------------------------------------------------------------ Minutentakt */
let cleaned = 0;
export async function runSpamTick(db: Db, config: ServerConfig, log: Log = () => undefined): Promise<void> {
  await syncBlockList(db, config);
  if (Date.now() - cleaned > 3600_000) {
    cleaned = Date.now();
    await db.query('DELETE FROM spam_check WHERE created_at < now() - make_interval(days => $1)', [spamLimits.keepDays]);
  }
  const keys = new KeyRing(config.instanceKey);
  if (!keys.available) return;
  const users = (
    await db.query(
      `SELECT u.id::text FROM user_mailbox m JOIN app_user u ON u.id = m.user_id AND u.active LEFT JOIN spam_mailbox s ON s.user_id = u.id
        WHERE m.password IS NOT NULL AND m.imap_host <> '' AND m.username <> '' AND (s.user_id IS NULL OR s.next_at <= now()) ORDER BY s.checked_at NULLS FIRST`,
    )
  ).rows.map((r) => r.id as string);
  for (const id of users) {
    // Einstellungen je Postfach neu lesen: Ausschalten wirkt sofort
    const mode = await spamMode(db);
    const blocked = await blockList(db);
    if (mode === 'off' && !blocked.length) return;
    const actor = await userActor(db, id);
    if (!actor) continue;
    try {
      for (let i = 0; i < 4 && (await checkMailbox(db, config, { ...actor, keys }, mode, blocked)); i++);
    } catch (e) {
      log(`[spam] Postfach ${id}: ${errorText(e)}`);
      await db.query(
        `INSERT INTO spam_mailbox (user_id, account, uid_validity, last_uid, error, next_at) VALUES ($1, '', 0, 0, $2, now() + make_interval(mins => $3))
         ON CONFLICT (user_id) DO UPDATE SET error = EXCLUDED.error, next_at = EXCLUDED.next_at`,
        [id, `Postfach nicht erreichbar: ${errorText(e)}`.slice(0, 300), spamLimits.errorMinutes],
      );
    }
  }
}

export function startSpamWorker(db: Db, config: ServerConfig, log: Log, everyMs = 60_000): () => void {
  let running = false;
  let first = true;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      // nach dem Start einmal in jedem Fall: Stalwart könnte neu aufgesetzt sein
      if (first) await syncBlockList(db, config, true);
      first = false;
      await runSpamTick(db, config, log);
    } catch (e) {
      log(`[spam] Fehler: ${errorText(e)}`);
    } finally {
      running = false;
    }
  };
  const t = setInterval(() => void tick(), everyMs);
  t.unref();
  void tick();
  return () => clearInterval(t);
}

/* ------------------------------------------------------------------ Anzeige */
export async function spamStatus(db: Db, config: ServerConfig, actor: Actor, admin: boolean): Promise<SpamStatus> {
  const uid = actor.user.id;
  const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
  const s = (await db.query('SELECT mode, server_hash, server_error FROM spam_settings WHERE id = 1')).rows[0];
  const senders = (await db.query("SELECT id::text, list, value, created_at FROM spam_sender WHERE list = 'block' OR user_id = $1 ORDER BY value", [uid])).rows;
  const pick = (list: string) => senders.filter((x) => x.list === list).map((x) => ({ id: x.id as string, value: x.value as string, createdAt: iso(x.created_at)! }));
  const box = (await db.query('SELECT (m.password IS NOT NULL AND m.imap_host <> \'\' AND m.username <> \'\') AS configured, b.checked_at, coalesce(b.error, \'\') AS error FROM user_mailbox m LEFT JOIN spam_mailbox b ON b.user_id = m.user_id WHERE m.user_id = $1', [uid])).rows[0];
  const n = (await db.query("SELECT count(*)::int AS checked, count(*) FILTER (WHERE verdict <> 'ok' AND action <> 'restored')::int AS spam FROM spam_check WHERE user_id = $1 AND created_at > now() - interval '7 days'", [uid])).rows[0];
  const items = (await db.query("SELECT id::text, verdict, action, from_address, from_name, subject, reason, created_at FROM spam_check WHERE user_id = $1 AND verdict <> 'ok' ORDER BY created_at DESC LIMIT $2", [uid, SPAM_ITEMS])).rows;
  const own = await loadMailProvision(config.mailProvisionFile ?? undefined);
  return {
    mode: s?.mode ?? 'off',
    model: config.ai?.model ?? '',
    blocked: admin ? pick('block') : [],
    server: !own ? 'none' : s?.server_error ? 'error' : s?.server_hash || !senders.some((x) => x.list === 'block') ? 'active' : 'pending',
    serverError: admin ? (s?.server_error ?? '') : '',
    mailbox: { configured: !!box?.configured, checkedAt: iso(box?.checked_at), error: box?.error ?? '' },
    allowed: pick('allow'),
    checkedWeek: n.checked,
    spamWeek: n.spam,
    items: items.map((x) => ({ id: x.id, verdict: x.verdict, action: x.action, fromAddress: x.from_address, fromName: x.from_name, subject: x.subject, reason: x.reason, createdAt: iso(x.created_at)! })),
  };
}
