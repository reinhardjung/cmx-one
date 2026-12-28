/**
 * Netzscans mit Link (28.12.2026, Reiny, Regel 150). Der Datensatz (Kontakt, Artikel, Notizen) läuft über die gemeinsame
 * Schnittstelle (`netscans` in entities.ts); hier steht alles, was CMX One selbst macht: Link verschicken, Skript starten,
 * Ergebnis annehmen, Bericht drucken, Rechnung, Verlauf, Status und System-Ticket.
 *
 * Der Link ist öffentlich und liefert nur das Skript. Der Schlüssel zum Hochladen entsteht beim Start des Skripts, gilt eine
 * Stunde und für ein einziges Ergebnis; gespeichert ist nur seine Prüfsumme.
 */
import {
  addDays, ApiError, defaultVariant, DEFAULT_VAT_PERCENT, lightFromPlain, NETSCAN_LINK_HOURS, NETSCAN_RESULT_DAYS, NETSCAN_UPLOAD_MINUTES, netscanMail, netscanSmsText, NO_SYSTEM_MAILBOX, positionTitle, regionTimeZone, smsNumber,
  type Article, type NetscanState, type NetscanStatus, type NetscanTarget, type NetscanTargets, type NetscanVia, type Receipt,
} from '@cmx/contracts';
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { agreementSendTarget, queueAgreementInvoice } from '../agreement-send';
import { agreementActor, createInvoice, zurichToday } from '../agreements';
import { audit } from '../audit';
import { KeyRing } from '../auth/keys';
import type { ServerConfig } from '../config';
import { withTx, type Db, type Queryable, type Tx } from '../db/pool';
import { loadRecords } from '../engine/repo';
import type { Actor } from '../engine/types';
import { UUID_RE } from '../engine/values';
import { articles, contactNameSql, statusColumns } from '../entities';
import { senderHooks, systemMailbox } from '../mail/senders';
import { sendMail } from '../mail/smtp';
import { objectPath } from '../routes/files';
import { sendSms } from '../routes/sms';
import { createNetscanDoc, sichereErgebnis } from './create';

type Config = Pick<ServerConfig, 'storageDir' | 'env' | 'publicOrigin' | 'instanceKey' | 'payrexxApi' | 'smslyUrl'>;

interface Row {
  id: string;
  contact_id: string | null;
  customer: string;
  article_id: string | null;
  variant_id: string | null;
  auto_invoice: boolean;
  responsible_user_id: string | null;
  created_by: string | null;
  state: NetscanState;
  link_token: string;
  link_expires_at: string | null;
  started_at: string | null;
  upload_key_hash: Buffer | null;
  upload_expires_at: string | null;
  received_at: string | null;
  finished_at: string | null;
  data_file_id: string | null;
  scan_id: string | null;
  result_token: string | null;
  result_expires_at: string | null;
  receipt_id: string | null;
  ticket_id: string | null;
}
const SELECT = `SELECT r.*, r.id::text, coalesce((SELECT ${contactNameSql('c')} FROM contact c WHERE c.id = r.contact_id), '') AS customer FROM net_scan_request r`;
const past = (d: string | null) => !!d && new Date(d).getTime() <= Date.now();
const sha = (s: string) => createHash('sha256').update(s).digest();
const reason = (e: unknown) => (e instanceof ApiError ? [e.message, ...e.fieldErrors.map((f) => f.message)].join(' ') : 'Unerwarteter Fehler im Server.');

async function locked(tx: Tx, id: string): Promise<Row> {
  const r = UUID_RE.test(id) ? (await tx.query(`${SELECT} WHERE r.id = $1 AND r.deleted_at IS NULL FOR UPDATE OF r`, [id])).rows[0] : null;
  if (!r) throw new ApiError('not_found', 'Netzscan nicht gefunden.');
  return r as Row;
}
const log = (q: Queryable, id: string, text: string, link = '') => q.query('INSERT INTO net_scan_event (id, request_id, text, link) VALUES ($1, $2, $3, $4)', [randomUUID(), id, text.slice(0, 1000), link]);
const linkOf = (config: Pick<ServerConfig, 'publicOrigin'>, token: string) => `${config.publicOrigin}/netscan/${token}`;
const actorOf = async (q: Queryable, r: Pick<Row, 'responsible_user_id' | 'created_by'>): Promise<Actor> => {
  const a = await agreementActor(q, { responsibleUserId: r.responsible_user_id, createdBy: r.created_by });
  if (!a) throw new ApiError('unavailable', 'Es gibt keine aktive Person mit Administration.');
  return a;
};

/** Fehler: Verlauf, Status «Fehlerhaft» und ein System-Ticket je Netzscan */
async function fail(tx: Tx, config: Pick<ServerConfig, 'publicOrigin'>, r: Pick<Row, 'id' | 'customer' | 'ticket_id'>, message: string): Promise<void> {
  await log(tx, r.id, message);
  await tx.query("UPDATE net_scan_request SET state = 'failed', finished_at = now() WHERE id = $1", [r.id]);
  if (r.ticket_id) return;
  const st = await statusColumns(tx, 'project.ticketStatus', { status: 'open', statusId: null }, null);
  const id = randomUUID();
  const text = `${message}\n\nNetzscan öffnen: ${config.publicOrigin}/#/netscan/${r.id}?module=system`;
  const number = (
    await tx.query(
      `INSERT INTO ticket (id, subject, description, status, status_id, priority, group_id) VALUES ($1, $2, $3, $4, $5, 'normal', (SELECT id FROM lookup_value WHERE type = 'ticket.group' AND normalized = 'system' AND active)) RETURNING number`,
      [id, `[System] Netzscan ${r.customer} fehlerhaft`.slice(0, 255), lightFromPlain(text), st.status, st.status_id],
    )
  ).rows[0].number as string;
  await audit(tx, null, 'ticket', id, 'create', `${number} aus einem Netzscan angelegt`);
  await tx.query('UPDATE net_scan_request SET ticket_id = $2 WHERE id = $1', [r.id, id]);
}

/* ------------------------------------------------------------------------------- Stand und Empfänger */

export async function netscanStatus(q: Queryable, config: Pick<ServerConfig, 'publicOrigin'>, id: string): Promise<NetscanStatus> {
  const r = UUID_RE.test(id)
    ? (
        await q.query(
          `SELECT r.*, f.id::text AS report_id, f.name AS report_name, b.id::text AS b_id, b.number AS b_number, t.id::text AS t_id, t.number AS t_number
             FROM net_scan_request r LEFT JOIN net_scan s ON s.id = r.scan_id LEFT JOIN file f ON f.id = s.report_file_id AND f.deleted_at IS NULL
             LEFT JOIN receipt b ON b.id = r.receipt_id AND b.deleted_at IS NULL LEFT JOIN ticket t ON t.id = r.ticket_id AND t.deleted_at IS NULL
            WHERE r.id = $1`,
          [id],
        )
      ).rows[0]
    : null;
  if (!r) throw new ApiError('not_found', 'Netzscan nicht gefunden.');
  const events = (await q.query('SELECT id::text, at, text, link FROM net_scan_event WHERE request_id = $1 ORDER BY at DESC LIMIT 500', [id])).rows;
  return {
    state: r.state,
    finishedAt: r.finished_at ? new Date(r.finished_at).toISOString() : null,
    url: r.started_at || r.received_at || past(r.link_expires_at) ? null : linkOf(config, r.link_token),
    open: isOpen(r),
    log: events.map((e) => ({ id: e.id, at: new Date(e.at).toISOString(), text: e.text, link: e.link })),
    report: r.report_id ? { id: r.report_id, name: r.report_name } : null,
    receipt: r.b_id ? { id: r.b_id, number: r.b_number } : null,
    ticket: r.t_id ? { id: r.t_id, number: r.t_number } : null,
  };
}
/** Es gibt noch keinen Bericht, und es entsteht gerade keiner */
const isOpen = (r: Pick<Row, 'scan_id' | 'received_at' | 'finished_at'>) => !r.scan_id && (!r.received_at || !!r.finished_at);

/** Adressen des Kontakts, seiner Ansprechpartner und der Personen, die zu dieser Organisation gehören */
export async function netscanTargets(q: Queryable, contactId: string): Promise<NetscanTargets> {
  const rows = UUID_RE.test(contactId)
    ? (
        await q.query(
          `SELECT type, value, name, o FROM (
             SELECT 0 AS o, ch.type, ch.value, '' AS name, ch.is_default FROM contact_channel ch JOIN contact c ON c.id = ch.contact_id WHERE c.id = $1 AND c.deleted_at IS NULL
             UNION ALL
             SELECT 1, ch.type, ch.value, trim(p.first_name || ' ' || p.last_name), ch.is_default FROM communication_channel ch JOIN contact_person p ON p.id = ch.contact_person_id JOIN contact c ON c.id = p.contact_id WHERE c.id = $1 AND c.deleted_at IS NULL
             UNION ALL
             SELECT 2, ch.type, ch.value, ${contactNameSql('c')}, ch.is_default FROM contact_channel ch JOIN contact c ON c.id = ch.contact_id WHERE c.organization_id = $1 AND c.deleted_at IS NULL AND NOT c.archived
             UNION ALL
             SELECT 2, ch.type, ch.value, ${contactNameSql('c')}, ch.is_default FROM communication_channel ch JOIN contact_person p ON p.id = ch.contact_person_id JOIN contact c ON c.id = p.contact_id WHERE c.organization_id = $1 AND c.deleted_at IS NULL AND NOT c.archived
           ) x ORDER BY o, name, is_default DESC, value`,
          [contactId],
        )
      ).rows
    : [];
  const add = (list: NetscanTarget[], value: string | null, name: string) => {
    if (value && !list.some((x) => x.value.toLowerCase() === value.toLowerCase())) list.push({ value, name });
  };
  const out: NetscanTargets = { emails: [], mobiles: [], invoice: rows.some((r) => r.type === 'email' && r.o < 2 && r.value.trim()) };
  for (const r of rows) {
    if (r.type === 'email') add(out.emails, r.value.trim(), r.name);
    else {
      const n = smsNumber(r.value);
      if (r.type === 'mobile' || /^\+417[5-9]/.test(n ?? '')) add(out.mobiles, n, r.name);
    }
  }
  return out;
}

/* ------------------------------------------------------------------------------- Link */

/** Frischer Link; das bisherige Skript kann danach nichts mehr hochladen */
async function renewLink(tx: Tx, r: Row): Promise<void> {
  r.link_token = randomUUID();
  await tx.query(
    `UPDATE net_scan_request SET link_token = $2, link_expires_at = NULL, started_at = NULL, upload_key_hash = NULL, upload_expires_at = NULL, received_at = NULL, finished_at = NULL, attempts = 0, state = 'new' WHERE id = $1`,
    [r.id, r.link_token],
  );
}
const mustBeOpen = (r: Row) => {
  if (!isOpen(r)) throw new ApiError('conflict', r.scan_id ? 'Dieser Netzscan hat schon ein Ergebnis. Für einen weiteren Scan bitte duplizieren.' : 'Das Ergebnis wird gerade verarbeitet.');
};

export async function netscanNewLink(db: Db, config: Config, actor: Actor, id: string): Promise<NetscanStatus> {
  await withTx(db, async (tx) => {
    const r = await locked(tx, id);
    mustBeOpen(r);
    await renewLink(tx, r);
    await log(tx, id, 'Neuer Link erzeugt, der bisherige gilt nicht mehr', linkOf(config, r.link_token));
    await audit(tx, actor, 'netscan', id, 'update', 'Neuer Link erzeugt');
  });
  return netscanStatus(db, config, id);
}

/** Link verschicken oder als kopiert vermerken. Die Adresse muss beim Kontakt stehen. */
export async function netscanSend(db: Db, keys: KeyRing, config: Config, actor: Actor, id: string, via: NetscanVia, to: string): Promise<NetscanStatus> {
  // Postfach vor dem Link prüfen: fehlt es, bleibt alles, wie es war
  const mailbox = via === 'email' ? await systemMailbox(db, keys, 'reports') : null;
  if (via === 'email' && !mailbox) throw new ApiError('unavailable', NO_SYSTEM_MAILBOX);
  const r = await withTx(db, async (tx) => {
    const row = await locked(tx, id);
    mustBeOpen(row);
    if (via !== 'copy') {
      const targets = row.contact_id ? await netscanTargets(tx, row.contact_id) : null;
      const allowed = (via === 'email' ? targets?.emails : targets?.mobiles) ?? [];
      if (!allowed.some((t) => t.value === to)) throw new ApiError('validation', 'Diese Adresse steht nicht beim Kontakt.');
    }
    if (row.started_at && row.state === 'running') throw new ApiError('conflict', 'Der Scan läuft gerade. Für einen neuen Versuch zuerst einen neuen Link erzeugen.');
    if (row.started_at || row.received_at || past(row.link_expires_at)) await renewLink(tx, row);
    await tx.query(`UPDATE net_scan_request SET link_expires_at = now() + make_interval(hours => ${NETSCAN_LINK_HOURS}) WHERE id = $1`, [id]);
    return row;
  });
  const url = linkOf(config, r.link_token);
  let what = 'Link kopiert';
  try {
    if (mailbox) {
      const m = netscanMail(url, mailbox.from.name || mailbox.from.address);
      await (senderHooks.transport ?? sendMail)(mailbox.cfg, { from: mailbox.from, to, ...m, attachments: [] });
      what = `Link per E-Mail an ${to} verschickt`;
    } else if (via === 'sms') {
      const m = await sendSms(db, keys, config.smslyUrl, actor, { idempotencyKey: randomUUID(), recipient: to, message: netscanSmsText(url), contactId: r.contact_id, purpose: 'manual' });
      if (m.state === 'failed') throw new ApiError('unavailable', m.error || 'Der SMS-Anbieter hat die Nachricht abgelehnt.');
      what = m.state === 'accepted' ? `Link per SMS an ${to} verschickt` : `SMS an ${to} übergeben, der Anbieter hat sie nicht bestätigt`;
    }
  } catch (e) {
    const why = e instanceof ApiError ? e.message : (e as Error).message;
    // SMS noch nicht eingerichtet: kein Fehler dieses Netzscans
    if (!(e instanceof ApiError && e.message.includes('noch nicht eingerichtet')))
      await withTx(db, async (tx) => fail(tx, config, await locked(tx, id), `${via === 'email' ? 'E-Mail' : 'SMS'} an ${to} nicht verschickt: ${why}`));
    throw new ApiError('unavailable', `${via === 'email' ? 'Die E-Mail' : 'Die SMS'} konnte nicht verschickt werden: ${why}`);
  }
  await withTx(db, async (tx) => {
    await tx.query("UPDATE net_scan_request SET state = 'running', finished_at = NULL WHERE id = $1 AND link_token = $2 AND received_at IS NULL", [id, r.link_token]);
    await log(tx, id, what, url);
    await audit(tx, actor, 'netscan', id, 'update', what);
  });
  return netscanStatus(db, config, id);
}

/* ------------------------------------------------------------------------------- Öffentlich: Seite, Start, Ergebnis */

/** Gilt der Link noch? Wurde er nie verschickt, laufen die 24 Stunden ab dem ersten Aufruf. */
export async function netscanLinkValid(db: Db, token: string): Promise<boolean> {
  if (!UUID_RE.test(token)) return false;
  return !!(
    await db.query(
      `UPDATE net_scan_request SET link_expires_at = coalesce(link_expires_at, now() + make_interval(hours => ${NETSCAN_LINK_HOURS}))
        WHERE link_token = $1 AND deleted_at IS NULL AND started_at IS NULL AND received_at IS NULL AND (link_expires_at IS NULL OR link_expires_at > now()) RETURNING id`,
      [token],
    )
  ).rowCount;
}

/** Start des Skripts, nachdem die Prüfprogramme installiert sind: Der Link ist verbraucht, die Stunde läuft. null = Link ungültig */
export async function netscanStart(db: Db, token: string): Promise<string | null> {
  if (!UUID_RE.test(token)) return null;
  const key = randomBytes(32).toString('hex');
  return withTx(db, async (tx) => {
    const r = await tx.query(
      `UPDATE net_scan_request SET started_at = now(), state = 'running', finished_at = NULL, upload_key_hash = $2, upload_expires_at = now() + make_interval(mins => ${NETSCAN_UPLOAD_MINUTES})
        WHERE link_token = $1 AND deleted_at IS NULL AND started_at IS NULL AND received_at IS NULL AND (link_expires_at IS NULL OR link_expires_at > now()) RETURNING id`,
      [token, sha(key)],
    );
    if (!r.rowCount) return null;
    await log(tx, r.rows[0].id, 'Scan beim Kunden gestartet');
    return key;
  });
}

const receiving = new Set<string>();
export type NetscanUpload = 'ok' | 'denied' | 'busy';

/** Ergebnis vom Skript. Der Schlüssel wird geprüft, bevor der Inhalt gelesen wird (`read`); eine Wiederholung ist erlaubt. */
export async function netscanReceive(db: Db, config: Config, token: string, key: string, read: () => Promise<Buffer>): Promise<NetscanUpload> {
  const r = UUID_RE.test(token) && /^[0-9a-f]{64}$/.test(key) ? ((await db.query(`${SELECT} WHERE r.link_token = $1 AND r.deleted_at IS NULL`, [token])).rows[0] as Row | undefined) : undefined;
  if (!r?.upload_key_hash || !timingSafeEqual(r.upload_key_hash, sha(key))) return 'denied';
  if (r.received_at) return 'ok';
  if (past(r.upload_expires_at)) return 'denied';
  if (receiving.has(r.id)) return 'busy';
  receiving.add(r.id);
  try {
    const raw = await read();
    const file = await sichereErgebnis(db, config, await actorOf(db, r), r.customer, raw);
    if (!(await accept(db, r.id, file, 'Ergebnis eingegangen', token))) return 'denied';
  } finally {
    receiving.delete(r.id);
  }
  wake();
  return 'ok';
}

/** Ergebnisdatei von Hand, falls das Hochladen beim Kunden nicht geklappt hat */
export async function netscanUpload(db: Db, config: Config, actor: Actor, id: string, raw: Buffer): Promise<NetscanStatus> {
  const r = await withTx(db, (tx) => locked(tx, id));
  mustBeOpen(r);
  if (receiving.has(id)) throw new ApiError('conflict', 'Das Ergebnis kommt gerade an.');
  receiving.add(id);
  try {
    const file = await sichereErgebnis(db, config, actor, r.customer, raw);
    if (!(await accept(db, id, file, 'Ergebnis von Hand hochgeladen'))) throw new ApiError('conflict', 'Inzwischen ist schon ein Ergebnis eingegangen.');
  } finally {
    receiving.delete(id);
  }
  wake();
  return netscanStatus(db, config, id);
}

/** Datei übernehmen; false = inzwischen gibt es einen neuen Link oder ein Ergebnis, die Datei kommt in den Papierkorb */
async function accept(db: Db, id: string, file: string, text: string, token: string | null = null): Promise<boolean> {
  return withTx(db, async (tx) => {
    const ok = (
      await tx.query(
        `UPDATE net_scan_request SET received_at = now(), data_file_id = $2, attempts = 0, finished_at = NULL, state = 'running'
          WHERE id = $1 AND deleted_at IS NULL AND scan_id IS NULL AND (received_at IS NULL OR finished_at IS NOT NULL) AND ($3::uuid IS NULL OR (link_token = $3 AND received_at IS NULL))`,
        [id, file, token],
      )
    ).rowCount;
    if (ok) await log(tx, id, text);
    else await tx.query('UPDATE file SET deleted_at = now() WHERE id = $1', [file]);
    return !!ok;
  });
}

/* ------------------------------------------------------------------------------- Bericht und Rechnung */

/** Ergebnis lesen, Bericht drucken und, wenn gewünscht, die Rechnung verschicken */
async function processScan(db: Db, config: Config, id: string): Promise<void> {
  const r = (await db.query(`UPDATE net_scan_request SET attempts = attempts + 1 WHERE id = $1 RETURNING attempts`, [id])).rows[0];
  const row = (await db.query(`${SELECT} WHERE r.id = $1`, [id])).rows[0] as Row;
  try {
    // Stürzt der Server dabei ab, versucht er es nach dem Neustart wieder, aber nicht endlos
    if (r.attempts > 3) throw new ApiError('unavailable', 'Der Server hat es dreimal versucht.');
    const file = (await db.query('SELECT storage_key FROM file WHERE id = $1 AND deleted_at IS NULL', [row.data_file_id])).rows[0];
    if (!file) throw new ApiError('not_found', 'Die Ergebnisdatei fehlt.');
    if (!row.contact_id) throw new ApiError('not_found', 'Den Kontakt gibt es nicht mehr.');
    const raw = await readFile(objectPath(config.storageDir, file.storage_key));
    const doc = await createNetscanDoc(db, config, await actorOf(db, row), row.contact_id, raw, row.data_file_id);
    await withTx(db, async (tx) => {
      const now = await locked(tx, id);
      await tx.query("UPDATE net_scan_request SET scan_id = $2, finished_at = now(), state = 'done' WHERE id = $1", [id, doc.scanId]);
      await log(tx, id, `Bericht erstellt: ${doc.devices} Geräte, ${doc.findings} Hinweise`);
      if (doc.incomplete) await fail(tx, config, now, `Scan unvollständig: ${doc.incomplete}.${now.auto_invoice ? ' Es wurde keine Rechnung verschickt.' : ''}`);
      row.auto_invoice = now.auto_invoice && !doc.incomplete && !now.receipt_id;
    });
  } catch (e) {
    if (!(e instanceof ApiError)) console.error('[netscan]', e);
    await withTx(db, async (tx) => fail(tx, config, await locked(tx, id), `Bericht nicht erstellt: ${reason(e)}`));
    return;
  }
  if (!row.auto_invoice) return;
  try {
    await withTx(db, async (tx) => {
      const now = await locked(tx, id);
      const actor = await actorOf(tx, now);
      const target = await agreementSendTarget(tx, now.contact_id!, actor);
      const { receipt, priced } = await invoice(tx, config, now, actor, typeof target === 'string' ? 'draft' : 'sent');
      let why: string | null = typeof target === 'string' ? target : null;
      if (!why && !priced) {
        why = 'Beim Artikel fehlt der Verkaufspreis';
        await tx.query("UPDATE receipt SET status = 'draft', version = version + 1, updated_at = now() WHERE id = $1", [receipt.id]);
      }
      if (!why) why = await queueAgreementInvoice(tx, receipt, actor, { storageDir: config.storageDir, keys: new KeyRing(config.instanceKey), config }, target as Exclude<typeof target, string>, `netscan:${id}:${receipt.id}`, 'Netzscan', 'nine');
      // «failed» auch ohne Auftrag: Geht der Entwurf später doch raus, ist der Netzscan in Ordnung
      await tx.query('UPDATE net_scan_request SET invoice_delivery = $2 WHERE id = $1', [id, why ? 'failed' : 'pending']);
      if (why) return fail(tx, config, now, `Rechnung ${receipt.number} ist ein Entwurf und wurde nicht verschickt: ${why}.`);
      await log(tx, id, `Rechnung ${receipt.number} erstellt, Versand an ${(target as { to: string }).to} beauftragt`);
    });
  } catch (e) {
    if (!(e instanceof ApiError)) console.error('[netscan]', e);
    await withTx(db, async (tx) => fail(tx, config, await locked(tx, id), `Rechnung nicht erstellt: ${reason(e)}`));
  }
}

/** Rechnung mit dem gewählten Artikel; der Link zum Ergebnis samt Ablaufdatum steht in der Notiz der Position */
async function invoice(tx: Tx, config: Pick<ServerConfig, 'publicOrigin'>, r: Row, actor: Actor, status: 'draft' | 'sent'): Promise<{ receipt: Receipt; priced: boolean }> {
  if (!r.scan_id) throw new ApiError('validation', 'Es gibt noch kein Ergebnis.');
  if (!r.contact_id) throw new ApiError('validation', 'Dem Netzscan fehlt der Kontakt.');
  const [a] = r.article_id ? await loadRecords<Article>(tx, articles as never, [r.article_id], actor) : [];
  if (!a || a.deletedAt) throw new ApiError('validation', 'Bitte unter «Wird verrechnet mit» einen Artikel wählen.');
  if (r.receipt_id && (await tx.query('SELECT 1 FROM receipt WHERE id = $1 AND deleted_at IS NULL', [r.receipt_id])).rowCount) throw new ApiError('conflict', 'Zu diesem Netzscan gibt es schon eine Rechnung.');
  const v = a.variants.find((x) => x.id === r.variant_id) ?? defaultVariant(a);
  const today = await zurichToday(tx);
  // ein Link je Ergebnis: Eine zweite Rechnung verlängert ihn nicht
  const until = r.result_token
    ? ((await tx.query(`SELECT ((result_expires_at AT TIME ZONE $2)::date - 1)::text AS d FROM net_scan_request WHERE id = $1`, [r.id, regionTimeZone()])).rows[0].d as string)
    : addDays(today, NETSCAN_RESULT_DAYS);
  const token = r.result_token ?? randomUUID();
  if (!r.result_token) await tx.query('UPDATE net_scan_request SET result_token = $2, result_expires_at = ($3::date + 1)::timestamp AT TIME ZONE $4 WHERE id = $1', [r.id, token, until, regionTimeZone()]);
  const note = until < today ? '' : `Ergebnis des Netzwerk-Scans: ${config.publicOrigin}/netscan/ergebnis/${token}\nAbrufbar bis ${until.split('-').reverse().join('.')}, bitte vorher herunterladen.`;
  const receipt = await createInvoice(
    tx,
    {
      contactId: r.contact_id,
      subject: a.title.slice(0, 255),
      positions: [
        { id: randomUUID(), kind: 'article', title: positionTitle(a, v).slice(0, 300), articleId: a.id, variantId: v?.id ?? null, articleNumber: v?.number || a.number, serverId: null, quantity: 1, unitPrice: v?.salesPrice ?? null, discountPercent: null, unitId: v?.unitId ?? null, vatPercent: a.vatPercent ?? DEFAULT_VAT_PERCENT, note: lightFromPlain(note) },
      ],
      receiptDate: today,
      dueDate: addDays(today, 30),
      serviceFrom: null,
      serviceTo: null,
      currency: a.currency,
      status,
      responsibleUserId: r.responsible_user_id ?? actor.user.id,
    },
    actor,
  );
  await tx.query('UPDATE net_scan_request SET receipt_id = $2, invoice_delivery = NULL WHERE id = $1', [r.id, receipt.id]);
  return { receipt, priced: v?.salesPrice != null };
}

/** Symbol «Rechnung erstellen»: Entwurf mit den Rechten der angemeldeten Person */
export async function netscanInvoice(db: Db, config: Config, actor: Actor, id: string): Promise<{ id: string; number: string }> {
  return withTx(db, async (tx) => {
    const { receipt } = await invoice(tx, config, await locked(tx, id), actor, 'draft');
    await log(tx, id, `Rechnung ${receipt.number} als Entwurf erstellt`);
    await audit(tx, actor, 'netscan', id, 'update', `Rechnung ${receipt.number} erstellt`);
    return { id: receipt.id, number: receipt.number! };
  });
}

/* ------------------------------------------------------------------------------- Ergebnis für den Kunden */

/** Ergebnis zum Link auf der Rechnung; null = abgelaufen, gelöscht oder unbekannt. `seen` = Eintrag im Verlauf */
export async function netscanResult(db: Db, token: string, seen: string | null): Promise<{ until: string; storageKey: string; name: string } | null> {
  const r = UUID_RE.test(token)
    ? (
        await db.query(
          `SELECT r.id, ((r.result_expires_at AT TIME ZONE $2)::date - 1)::text AS until, f.storage_key, f.name
             FROM net_scan_request r JOIN net_scan s ON s.id = r.scan_id JOIN file f ON f.id = s.report_file_id AND f.deleted_at IS NULL
            WHERE r.result_token = $1 AND r.deleted_at IS NULL AND r.result_expires_at > now()`,
          [token, regionTimeZone()],
        )
      ).rows[0]
    : null;
  if (!r) return null;
  // mehrfaches Laden (Vorschau, Teilabrufe, Neuladen) zählt innert zehn Minuten einmal
  if (seen && !(await db.query("SELECT 1 FROM net_scan_event WHERE request_id = $1 AND text = $2 AND at > now() - interval '10 minutes'", [r.id, seen])).rowCount) await log(db, r.id, seen);
  return { until: (r.until as string).split('-').reverse().join('.'), storageKey: r.storage_key, name: r.name };
}

/* ------------------------------------------------------------------------------- Worker */

/** Abgelaufene Links und Fristen, eingegangene Ergebnisse (nacheinander) und der Versand der Rechnungen */
export async function runNetscanTick(db: Db, config: Config): Promise<void> {
  const ids = async (where: string) => (await db.query(`SELECT id::text FROM net_scan_request WHERE deleted_at IS NULL AND ${where} ORDER BY created_at`)).rows.map((r) => r.id as string);
  const idle = "state IN ('new', 'running') AND received_at IS NULL";
  for (const id of await ids(`${idle} AND started_at IS NULL AND link_expires_at <= now()`))
    await withTx(db, async (tx) => {
      if ((await tx.query(`UPDATE net_scan_request SET state = 'expired', finished_at = now() WHERE id = $1 AND ${idle} AND started_at IS NULL AND link_expires_at <= now()`, [id])).rowCount) await log(tx, id, `Link abgelaufen: Der Scan wurde innert ${NETSCAN_LINK_HOURS} Stunden nicht gestartet`);
    });
  for (const id of await ids(`${idle} AND upload_expires_at <= now()`)) {
    if (receiving.has(id)) continue;
    await withTx(db, async (tx) => {
      const r = await locked(tx, id);
      if (r.received_at || !past(r.upload_expires_at)) return;
      await fail(tx, config, r, 'Der Scan wurde gestartet, aber innert einer Stunde kam kein Ergebnis an.');
    });
  }
  for (const id of await ids('received_at IS NOT NULL AND finished_at IS NULL')) await processScan(db, config, id);
  for (const id of await ids("invoice_delivery IN ('pending', 'failed')"))
    await withTx(db, async (tx) => {
      const r = await locked(tx, id);
      const d = (await tx.query('SELECT state, recipient, last_error FROM receipt_delivery WHERE receipt_id = $1 ORDER BY created_at DESC LIMIT 1', [r.receipt_id])).rows[0];
      const was = (await tx.query('SELECT invoice_delivery AS d FROM net_scan_request WHERE id = $1', [id])).rows[0].d as string;
      const set = (v: string) => tx.query('UPDATE net_scan_request SET invoice_delivery = $2 WHERE id = $1', [id, v]);
      if (d?.state === 'accepted') {
        await set('sent');
        await tx.query("UPDATE net_scan_request SET state = 'done' WHERE id = $1", [id]);
        await log(tx, id, `Rechnung per E-Mail an ${d.recipient} verschickt`);
      } else if (was === 'pending' && (d?.state === 'failed' || d?.state === 'unknown')) {
        await set('failed');
        await fail(tx, config, r, `Rechnung nicht verschickt: ${d.last_error || 'Der Mailserver hat sie nicht bestätigt'}.`);
      }
    });
}

let wake: () => void = () => undefined;
export function startNetscanWorker(db: Db, config: Config, note: (m: string) => void, everyMs = 60_000): () => void {
  let running = false;
  let again = false;
  const tick = async () => {
    again = true;
    if (running) return;
    running = true;
    try {
      while (again) {
        again = false;
        await runNetscanTick(db, config);
      }
    } catch (e) {
      note(`[netscan] ${(e as Error).message}`);
    } finally {
      running = false;
    }
  };
  wake = () => void tick();
  const t = setInterval(wake, everyMs);
  t.unref();
  wake();
  return () => {
    wake = () => undefined;
    clearInterval(t);
  };
}
