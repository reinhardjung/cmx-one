/**
 * MailScan (Reiny 24.12.2026, Regel 125), der Spamfilter für eigene Postfächer und Postfächer von Kunden:
 * – Sperrliste: gesperrte Absender weist der eigene Stalwart schon bei der Annahme ab (Sieve-Skript in der Stufe DATA).
 *   In Postfächern bei anderen Anbietern verschiebt CMX ihre Mails in den Spam-Ordner.
 * – KI-Prüfung: Ein Minutentakt liest neue Mails im Posteingang. Bekannte Absender (Kontakt, VIP, schon angeschrieben,
 *   „Kein Spam“) bleiben unberührt; den Rest beurteilt die lokale KI. Verschoben wird nur, wenn sie sicher ist.
 * Gelöscht wird nie etwas, und bei jedem Fehler bleibt die Mail im Posteingang. Der Inhalt wird nicht gespeichert.
 */
import { SPAM_CONFIRM_SCHEMA, mailscanIssues, mailscanSameLogin, ApiError, SPAM_ITEMS, SPAM_SCHEMA, SPAM_TOKENS, SpamAnswerError, parseSpamAnswer, parseSpamConfirm, spamCanMove, spamConfirmMessages, spamMessages, spamNeedsConfirm, spamSenderMatches, spamSieve, type SpamCandidates, type SpamItem, type MailscanInput, type MailscanStatus, type SpamMode, type SpamOverview, type SpamSender, type SpamStatus, type SpamVerdict } from '@cmx/contracts';
import { createHash, randomUUID } from 'node:crypto';
import { AiError, ollamaCheck, ollamaForm } from '../ai/ollama';
import { aiQueue } from '../ai/queue';
import { decField, KeyRing } from '../auth/keys';
import type { ServerConfig } from '../config';
import { userActor } from '../dav/calendar-sync';
import { withTx, type Db, type Queryable } from '../db/pool';
import type { Actor } from '../engine/types';
import { alarmIntake } from '../routes/alarms';
import { dashboardHooks, openMailbox } from '../routes/dashboard-info';
import { BOX_PWD, MAILSCAN_STATE, mailscanDuplicate, mailscanWeek } from './mailscan';
import { ImapSession, imapString, internalImapRoute } from './imap';
import { parseMail, type ParsedMail } from './mime';
import { jmap, listMailboxes, loadMailProvision, type MailProvisionConfig } from './provision';

type Log = (m: string) => void;
export const spamLimits = { batch: 8, first: 30, attempts: 3, retryMinutes: 5, errorMinutes: 15, ticketAfterMinutes: 60, inferenceMs: 240_000, keepDays: 40, junkScan: 2000, maxBytes: 10 * 1024 * 1024 };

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

async function knownInCmx(q: Queryable, userId: string | null, address: string): Promise<boolean> {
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

async function askAi(config: ServerConfig, mail: ParsedMail, mailbox: string): Promise<{ verdict: 'ok' | 'spam' | 'phishing'; reason: string; elapsed: number }> {
  const cfg = config.ai!;
  return new Promise((resolve, reject) => {
    aiQueue.addBackground(async (signal) => {
      const start = Date.now();
      try {
        const deadline = start + spamLimits.inferenceMs;
        await ollamaCheck(cfg, deadline);
        const question = {
          fromAddress: mail.from[0]?.address ?? '',
          fromName: mail.from[0]?.name ?? '',
          replyTo: mail.replyTo,
          subject: mail.subject,
          text: mail.text,
          linkHosts: mail.linkHosts,
          attachments: mail.attachments.map((a) => a.name),
          auth: authSummary(mail.authResults),
          mailbox,
        };
        const ask = (messages: ReturnType<typeof spamMessages>, schema: object) => ollamaForm(cfg, messages, schema as Record<string, unknown>, SPAM_TOKENS, deadline, signal);
        let a = parseSpamAnswer(await ask(spamMessages(question), SPAM_SCHEMA), question);
        // Treffer ein zweites Mal prüfen, bevor er zählt (25.12.2026: ein 7B-Modell liegt beim ersten Mal zu oft falsch)
        if (spamNeedsConfirm(a, question)) a = parseSpamConfirm(await ask(spamConfirmMessages(question), SPAM_CONFIRM_SCHEMA), a);
        resolve({ ...a, elapsed: Date.now() - start });
      } catch (e) {
        // unbrauchbare Antwort: im Zweifel kein Spam
        if (e instanceof SpamAnswerError) resolve({ verdict: 'ok', reason: '', elapsed: Date.now() - start });
        else reject(signal.aborted ? new Interrupted() : e);
      }
    }, reject);
  });
}

/* ------------------------------------------------------------------ Ein Postfach */
export interface SpamBox {
  id: string;
  /** null = Kundenpostfach */
  userId: string | null;
}

export const openCustomerImap = (row: Record<string, unknown>, password: string) =>
  (dashboardHooks.imap ?? ImapSession.open)({ host: row.imap_host as string, port: row.imap_port as number, tls: row.imap_tls as 'imaps' | 'starttls', user: row.username as string, password, timeoutMs: 15_000, via: internalImapRoute(row.imap_host as string) });

/** Verbindung zum Postfach; null = nicht (mehr) eingerichtet */
async function openBox(db: Db, keys: KeyRing, box: SpamBox): Promise<{ ses: ImapSession; row: Record<string, unknown> } | null> {
  if (box.userId) {
    const actor = await userActor(db, box.userId);
    return actor ? openMailbox(db, { ...actor, keys }) : null;
  }
  const row = (await db.query('SELECT * FROM spam_mailbox WHERE id = $1 AND user_id IS NULL', [box.id])).rows[0];
  if (!row) return null;
  return { row, ses: await openCustomerImap(row, decField(keys.sharedKey(), ...BOX_PWD(box.id), row.password as Buffer)) };
}

async function readNew(db: Db, ses: ImapSession, row: Record<string, unknown>, target: SpamBox, mode: SpamMode) {
  const folder = row.folder as string;
  const account = `${row.imap_host}|${row.username}|${folder}`;
  const box = await ses.examine(folder);
  const st = (await db.query('SELECT account, uid_validity::float8 AS validity, last_uid::float8 AS last, attempts FROM spam_mailbox WHERE id = $1', [target.id])).rows[0];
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
  const allow = (await db.query("SELECT value FROM spam_sender WHERE list = 'allow' AND mailbox_id = $1", [target.id])).rows.map((r) => r.value as string);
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
    const known = big || (!!address && !forged && (internal || allow.some((v) => spamSenderMatches(v, address)) || (address !== own && (await knownInCmx(db, target.userId, address)))));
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
export async function checkMailbox(db: Db, config: ServerConfig, keys: KeyRing, box: SpamBox, mode: SpamMode, blocked: string[]): Promise<boolean> {
  const opened = await openBox(db, keys, box);
  if (!opened) return false;
  let r: Awaited<ReturnType<typeof readNew>>;
  try {
    r = await readNew(db, opened.ses, opened.row, box, mode);
  } finally {
    await opened.ses.logout();
  }
  const canMove = mode === 'move' && spamCanMove(config.ai?.model);
  const before = new Map((await db.query('SELECT message_key, action FROM spam_check WHERE mailbox_id = $1 AND message_key = ANY($2::text[])', [box.id, r.found.map((f) => f.key)])).rows.map((x) => [x.message_key as string, x.action as string]));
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
        const a = await askAi(config, f.mail, String(opened.row.username ?? ''));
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
        const again = await openBox(db, keys, box);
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
    // inzwischen gelöscht: nichts mehr festhalten
    if (!(await tx.query('SELECT 1 FROM spam_mailbox WHERE id = $1 FOR UPDATE', [box.id])).rowCount) return;
    for (const x of results) {
      const show = x.verdict !== 'ok';
      const from = x.mail.from[0];
      await tx.query(
        `INSERT INTO spam_check (id, mailbox_id, message_key, message_id, verdict, action, from_address, from_name, subject, reason, model, elapsed_ms)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) ON CONFLICT (mailbox_id, message_key) DO NOTHING`,
        [randomUUID(), box.id, x.key, show ? (x.mail.messageId ?? '') : '', x.verdict, moved.has(x.uid) ? 'moved' : 'none', show ? (from?.address ?? '').slice(0, 320) : '', show ? (from?.name ?? '').slice(0, 200) : '', show ? x.mail.subject.slice(0, 300) : '', x.reason, x.model, x.elapsed],
      );
    }
    for (const f of pulledBack) {
      await tx.query("UPDATE spam_check SET action = 'restored' WHERE mailbox_id = $1 AND message_key = $2", [box.id, f.key]);
      await allowSender(tx, box.id, f.mail.from[0]?.address ?? '');
    }
    await tx.query(
      `UPDATE spam_mailbox SET account = $2, uid_validity = $3, last_uid = $4, attempts = $5, error = $6, failed_since = NULL, checked_at = now(), next_at = now() + make_interval(mins => $7) WHERE id = $1`,
      [box.id, r.account, r.uidValidity, last, attempts, error, retry && attempts ? spamLimits.retryMinutes : 0],
    );
  });
  return !retry && r.found.length >= spamLimits.batch;
}

export async function allowSender(q: Queryable, mailboxId: string, address: string): Promise<void> {
  const v = address.trim().toLowerCase();
  if (v.length < 3 || v.length > 320) return;
  await q.query("INSERT INTO spam_sender (id, list, mailbox_id, value) VALUES ($1, 'allow', $2, $3) ON CONFLICT DO NOTHING", [randomUUID(), mailboxId, v]);
}

/** „Kein Spam“: Mail aus dem Spam-Ordner zurück in den Posteingang. false = dort nicht (mehr) gefunden */
export async function moveBack(db: Db, keys: KeyRing, box: SpamBox, messageId: string): Promise<boolean> {
  if (!messageId) return false;
  const opened = await openBox(db, keys, box);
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
  // jedes verbundene Postfach eines Benutzers gehört von selbst dazu
  await db.query(
    `INSERT INTO spam_mailbox (id, user_id) SELECT gen_random_uuid(), user_id FROM user_mailbox WHERE password IS NOT NULL AND imap_host <> '' AND username <> ''
     ON CONFLICT (user_id) DO NOTHING`,
  );
  const boxes = (
    await db.query(
      `SELECT b.id::text, b.user_id::text FROM spam_mailbox b LEFT JOIN user_mailbox m ON m.user_id = b.user_id LEFT JOIN app_user u ON u.id = b.user_id
        WHERE b.next_at <= now() AND b.active AND NOT b.archived AND b.deleted_at IS NULL AND (b.user_id IS NULL OR (u.active AND m.password IS NOT NULL AND m.imap_host <> '' AND m.username <> ''))
        ORDER BY b.checked_at NULLS FIRST`,
    )
  ).rows.map((r): SpamBox => ({ id: r.id as string, userId: r.user_id as string | null }));
  for (const box of boxes) {
    // Einstellungen je Postfach neu lesen: Ausschalten wirkt sofort
    const mode = await spamMode(db);
    const blocked = await blockList(db);
    if (mode === 'off' && !blocked.length) break;
    try {
      for (let i = 0; i < 4 && (await checkMailbox(db, config, keys, box, mode, blocked)); i++);
    } catch (e) {
      log(`[mailscan] Postfach ${box.id}: ${errorText(e)}`);
      await db.query('UPDATE spam_mailbox SET error = $2, failed_since = coalesce(failed_since, now()), next_at = now() + make_interval(mins => $3) WHERE id = $1', [
        box.id,
        `Postfach nicht erreichbar: ${errorText(e)}`.slice(0, 300),
        spamLimits.errorMinutes,
      ]);
    }
  }
  await reportFailures(db, config, keys);
}

/* ------------------------------------------------------------------ System-Ticket bei Ausfall eines Kundenpostfachs */
export async function ticketOnFailure(q: Queryable): Promise<boolean> {
  return ((await q.query('SELECT ticket_failure FROM spam_settings WHERE id = 1')).rows[0]?.ticket_failure as boolean | undefined) ?? true;
}
const failureKey = (id: string) => `mailscan:${id}`;

/** Ausfall behoben, Postfach pausiert, archiviert oder gelöscht: Vorfall entstören */
async function resolveFailure(db: Db, config: ServerConfig, keys: KeyRing, box: { id: string; name: string }, message: string): Promise<void> {
  const key = failureKey(box.id);
  await alarmIntake(db, config)('system', { schema: 1, event_id: `${key}:resolved:${Date.now()}`, incident_key: key, resource: box.name, summary: `MailScan: ${box.name} in Ordnung`, message, state: 'resolved', severity: 'info', channels: [] }, keys);
}

async function reportFailures(db: Db, config: ServerConfig, keys: KeyRing): Promise<void> {
  const intake = alarmIntake(db, config);
  const want = await ticketOnFailure(db);
  const link = `${config.publicOrigin}/#/mailscan`;
  const boxes = (
    await db.query(
      `SELECT b.id::text, b.username, b.error, b.failed_since, b.failure_reported, b.active AND NOT b.archived AND b.deleted_at IS NULL AS checked, coalesce(c.display_name, '') AS contact FROM spam_mailbox b LEFT JOIN contact c ON c.id = b.contact_id
        WHERE b.user_id IS NULL AND (b.failure_reported OR (b.active AND NOT b.archived AND b.deleted_at IS NULL AND b.failed_since < now() - make_interval(mins => $1)))`,
      [spamLimits.ticketAfterMinutes],
    )
  ).rows;
  for (const b of boxes) {
    const name = [b.contact, b.username].filter(Boolean).join(', ');
    if (b.failure_reported && !b.failed_since) {
      await resolveFailure(db, config, keys, { id: b.id, name }, b.checked ? 'Das Postfach wird wieder geprüft.' : 'Die Prüfung wurde beendet.');
      await db.query('UPDATE spam_mailbox SET failure_reported = false WHERE id = $1', [b.id]);
    } else if (!b.failure_reported && want) {
      const key = failureKey(b.id);
      await intake('system', { schema: 1, event_id: `${key}:firing:${Date.now()}`, incident_key: key, resource: name, summary: `MailScan: ${name} nicht erreichbar`.slice(0, 200), message: `Das Postfach ${name} wird seit über einer Stunde nicht mehr geprüft.\n\n${b.error}\n\nOft hat der Kunde sein Kennwort geändert. Zugang anpassen: ${link}/${b.id}?module=system`, state: 'firing', severity: 'warning', channels: [] }, keys);
      await db.query('UPDATE spam_mailbox SET failure_reported = true WHERE id = $1', [b.id]);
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
      log(`[mailscan] Fehler: ${errorText(e)}`);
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
const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
const senderDto = (x: Record<string, unknown>): SpamSender => ({ id: x.id as string, value: x.value as string, createdAt: iso(x.created_at)! });
const W = mailscanWeek('t.id');
const WEEK = `${W.checked} AS checked_week, ${W.spam} AS spam_week, ${W.phishing} AS phishing_week`;

async function results(q: Queryable, mailboxId: string): Promise<{ items: SpamItem[]; allowed: SpamSender[] }> {
  const items = (await q.query("SELECT id::text, verdict, action, from_address, from_name, subject, reason, created_at FROM spam_check WHERE mailbox_id = $1 AND verdict <> 'ok' ORDER BY created_at DESC LIMIT $2", [mailboxId, SPAM_ITEMS])).rows;
  const allowed = (await q.query("SELECT id::text, value, created_at FROM spam_sender WHERE list = 'allow' AND mailbox_id = $1 ORDER BY value", [mailboxId])).rows;
  return {
    items: items.map((x) => ({ id: x.id, verdict: x.verdict, action: x.action, fromAddress: x.from_address, fromName: x.from_name, subject: x.subject, reason: x.reason, createdAt: iso(x.created_at)! })),
    allowed: allowed.map(senderDto),
  };
}

/** Eigenes Postfach (Einstellungen → MailScan) */
export async function spamStatus(db: Db, config: ServerConfig, userId: string): Promise<SpamStatus> {
  const own = (await db.query("SELECT 1 FROM user_mailbox WHERE user_id = $1 AND password IS NOT NULL AND imap_host <> '' AND username <> ''", [userId])).rowCount;
  const b = (await db.query(`SELECT t.id::text, t.checked_at, t.error, ${WEEK} FROM spam_mailbox t WHERE t.user_id = $1`, [userId])).rows[0];
  return {
    mode: await spamMode(db),
    model: config.ai?.model ?? '',
    mailbox: { configured: !!own, checkedAt: iso(b?.checked_at), error: b?.error ?? '' },
    checkedWeek: b?.checked_week ?? 0,
    spamWeek: b?.spam_week ?? 0,
    ...(b ? await results(db, b.id as string) : { items: [], allowed: [] }),
  };
}

/** System → MailScan (Administration). Die Postfächer sind Datensätze (`mailscans` in entities.ts). */
export async function spamOverview(db: Db, config: ServerConfig): Promise<SpamOverview> {
  const s = (await db.query('SELECT server_hash, server_error FROM spam_settings WHERE id = 1')).rows[0];
  const blocked = (await db.query("SELECT id::text, value, created_at FROM spam_sender WHERE list = 'block' ORDER BY value")).rows.map(senderDto);
  const server = await loadMailProvision(config.mailProvisionFile ?? undefined);
  return {
    mode: await spamMode(db),
    model: config.ai?.model ?? '',
    ticketOnFailure: await ticketOnFailure(db),
    blocked,
    server: !server ? 'none' : s?.server_error ? 'error' : s?.server_hash || !blocked.length ? 'active' : 'pending',
    serverError: s?.server_error ?? '',
  };
}

const ADDRESS = /^[^\s@,;<>]{1,64}@[a-z0-9.-]+\.[a-z]{2,}$/;
/** Auswahl beim Hinzufügen: Postfächer des eigenen Mailservers und E-Mail-Adressen der Kontakte, ohne die schon geprüften */
export async function spamCandidates(db: Db, config: Pick<ServerConfig, 'mailProvisionFile'>, actor: Actor): Promise<SpamCandidates> {
  const cfg = await loadMailProvision(config.mailProvisionFile ?? undefined);
  const boxes = cfg
    ? await listMailboxes(cfg).catch((e: Error) => {
        // die Kontakte stehen auch ohne Mailserver zur Wahl
        console.error(`[mailscan] Postfächer des Mailservers: ${e.message}`);
        return [];
      })
    : [];
  // Personen zählen zu ihrer Organisation: Die ist der Kunde
  const mails = (
    await db.query(
      `SELECT DISTINCT ON (address) * FROM (
         SELECT lower(btrim(x.value)) AS address, c.display_name AS name, coalesce(o.id, c.id)::text AS contact_id, c.created_at
           FROM (SELECT contact_id, value FROM contact_channel WHERE type = 'email'
                 UNION ALL SELECT p.contact_id, ch.value FROM communication_channel ch JOIN contact_person p ON p.id = ch.contact_person_id WHERE ch.type = 'email') x
           JOIN contact c ON c.id = x.contact_id AND c.deleted_at IS NULL AND NOT c.archived AND book_visible(c.address_book_id, $1::uuid, $2)
           LEFT JOIN contact o ON o.id = c.organization_id AND o.deleted_at IS NULL) m
        ORDER BY address, created_at`,
      [actor.user.id, actor.user.role === 'admin'],
    )
  ).rows.filter((r) => ADDRESS.test(r.address)) as { address: string; name: string; contact_id: string }[];
  const contact = new Map(mails.map((m) => [m.address, m]));
  const used = new Set((await db.query('SELECT lower(username) AS u FROM spam_mailbox WHERE user_id IS NULL AND deleted_at IS NULL UNION SELECT lower(username) FROM user_mailbox')).rows.map((r) => r.u as string));
  const own = boxes.map((b) => ({ address: b.address, name: contact.get(b.address)?.name ?? b.description, contactId: contact.get(b.address)?.contact_id ?? null, own: true }));
  const taken = new Set(own.map((b) => b.address));
  const items = [...own, ...mails.filter((m) => !taken.has(m.address)).map((m) => ({ address: m.address, name: m.name, contactId: m.contact_id, own: false }))].filter((i) => !used.has(i.address));
  const known = (
    await db.query(
      `SELECT DISTINCT ON (domain) * FROM (SELECT split_part(lower(username), '@', 2) AS domain, imap_host AS "imapHost", imap_port AS "imapPort", imap_tls AS "imapTls", id
         FROM spam_mailbox WHERE user_id IS NULL AND username LIKE '%_@_%') k ORDER BY domain, id`,
    )
  ).rows.map(({ id: _id, ...k }) => k) as SpamCandidates['known'];
  return { items, server: cfg ? { domain: cfg.domain, imapHost: cfg.imapHost, imapPort: cfg.imapPort } : null, known };
}

/** Laufender Stand eines Kundenpostfachs; null = nicht vorhanden oder Postfach eines Benutzers */
export async function mailscanStatus(db: Db, id: string): Promise<MailscanStatus | null> {
  const b = (await db.query(`SELECT t.checked_at, t.error, ${MAILSCAN_STATE} AS state, ${WEEK} FROM spam_mailbox t WHERE t.id = $1 AND t.user_id IS NULL AND t.deleted_at IS NULL`, [id])).rows[0];
  return b ? { state: b.state, error: b.error, checkedAt: iso(b.checked_at), checkedWeek: b.checked_week, spamWeek: b.spam_week, phishingWeek: b.phishing_week, ...(await results(db, id)) } : null;
}

/** Vor dem Speichern: Ein aktives Postfach muss sich mit dem Zugang öffnen lassen. Ändert sich daran nichts, entfällt das. */
export async function checkMailscan(db: Db, actor: Actor, id: string | null, data: Record<string, unknown>): Promise<void> {
  if (actor.user.role !== 'admin') throw new ApiError('forbidden', 'Nur für die Administration.');
  const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  const n = { ...data, username: text(data.username), imapHost: text(data.imapHost), folder: text(data.folder) || 'INBOX', password: typeof data.password === 'string' ? data.password : undefined } as MailscanInput;
  // was so oder so nicht gespeichert wird, meldet die gemeinsame Prüfung in entities.ts
  if (!n.active || mailscanIssues(n).length) return;
  const cur = id ? (await db.query('SELECT imap_host AS "imapHost", imap_port AS "imapPort", imap_tls AS "imapTls", username, folder, active, password AS enc FROM spam_mailbox WHERE id = $1 AND user_id IS NULL AND deleted_at IS NULL', [id])).rows[0] : null;
  if (id && !cur) return;
  const same = cur && mailscanSameLogin(cur, n);
  if (!n.password && (!same || (cur.active && cur.imapTls === n.imapTls && cur.folder === n.folder))) return;
  if ((await mailscanDuplicate(db, id ?? randomUUID(), n)).length) return;
  if (!actor.keys?.available) throw new ApiError('unavailable', 'Verschlüsselung ist nicht konfiguriert (CMX_INSTANCE_KEY).');
  const password = n.password || decField(actor.keys.sharedKey(), ...BOX_PWD(id!), cur.enc as Buffer);
  try {
    const ses = await openCustomerImap({ imap_host: n.imapHost, imap_port: n.imapPort, imap_tls: n.imapTls, username: n.username }, password);
    try {
      await ses.examine(n.folder);
    } finally {
      await ses.logout();
    }
  } catch (e) {
    throw new ApiError('validation', `Verbindung fehlgeschlagen: ${(e as Error).message}`.slice(0, 300));
  }
}
