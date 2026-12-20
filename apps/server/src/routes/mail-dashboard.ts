import {
  ApiError,
  MAIL_HISTORY_ITEMS,
  MAIL_TILE_ITEMS,
  type MailHistory,
  type MailOverview,
  type MailSender,
  type MailSummary,
  type TicketSignal, type SlaSignal,
  type VipMail,
  type VipStatus,
} from '@cmx/contracts';
import { actorOf, type AppDeps } from '../app';
import { decField } from '../auth/keys';
import type { Db } from '../db/pool';
import { createHmac, randomUUID } from 'node:crypto';
import { requirePerm } from '../engine/repo';
import { loadMailProvision } from '../mail/provision';
import type { Actor } from '../engine/types';
import type { Router } from '../http/http';
import { imapString, type ImapSession } from '../mail/imap';
import { parseMail } from '../mail/mime';
import { keysOf, openMailbox, PWD } from './dashboard-info';

/**
 * Mail-Dashboard (Entscheid 15.12.2026): Übersicht des eigenen Postfachs über IMAP, ausschliesslich lesend
 * (EXAMINE, UID SEARCH, BODY.PEEK) – nichts wird als gelesen markiert. Ergebnis je Benutzer 60 s zwischengespeichert.
 * Dazu der E-Mail-Verlauf mit einer Adresse (Kontakt) und die Ticket-Signale für Ton und Hinweisfenster.
 */
export const mailDashHooks: { now?: () => number } = {};
const now = () => (mailDashHooks.now ?? Date.now)();
const TTL = 60_000;
const MAX_TOP_SCAN = 300;
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** IMAP-Datum (Tag, ohne Zeit) in der Zeitzone des Servers */
const imapDay = (d: Date) => `${d.getDate()}-${MON[d.getMonth()]}-${d.getFullYear()}`;
const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const dayStart = (t: number, back = 0) => {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - back);
  return d;
};
const last = (uids: number[], n: number) => uids.slice(-n).reverse();
const AUTO = /^(no-?reply|do-?not-?reply|mailer-daemon|postmaster|bounce|notifications?|newsletter|info-noreply)[@+.]/i;

type Raw = { flags: string[]; internalDate: string | null; header: Buffer };
type Contacts = Map<string, { id: string; name: string }>;

async function contactsFor(db: Db, addresses: string[]): Promise<Contacts> {
  const m: Contacts = new Map();
  const list = [...new Set(addresses.map((a) => a.toLowerCase()).filter(Boolean))].slice(0, 500);
  if (!list.length) return m;
  const rows = (
    await db.query(
      `SELECT DISTINCT ON (lower(btrim(x.value))) lower(btrim(x.value)) AS address, c.id, c.display_name FROM (
         SELECT p.contact_id, ch.value FROM communication_channel ch JOIN contact_person p ON p.id = ch.contact_person_id WHERE ch.type = 'email'
         UNION ALL SELECT contact_id, value FROM contact_channel WHERE type = 'email') x
         JOIN contact c ON c.id = x.contact_id
        WHERE lower(btrim(x.value)) = ANY($1::text[]) AND c.deleted_at IS NULL
        ORDER BY lower(btrim(x.value)), c.updated_at DESC`,
      [list],
    )
  ).rows;
  for (const r of rows) m.set(r.address as string, { id: r.id as string, name: r.display_name as string });
  return m;
}

function summary(uid: number, raw: Raw | undefined, folder: MailSummary['folder']): MailSummary | null {
  if (!raw) return null;
  const p = parseMail(raw.header);
  const from = p.from[0];
  return {
    uid,
    folder,
    fromName: (from?.name || '').slice(0, 200),
    fromAddress: (from?.address ?? '').toLowerCase(),
    toAddress: (p.recipients[0] ?? '').toLowerCase(),
    subject: (p.subject || '(ohne Betreff)').slice(0, 300),
    date: raw.internalDate ?? p.date,
    seen: raw.flags.includes('\\seen'),
    answered: raw.flags.includes('\\answered'),
    flagged: raw.flags.includes('\\flagged'),
    contactId: null,
    contactName: null,
  };
}
const withContact = (s: MailSummary, c: Contacts): MailSummary => {
  const hit = c.get(s.folder === 'sent' ? s.toAddress : s.fromAddress);
  return hit ? { ...s, contactId: hit.id, contactName: hit.name } : s;
};
const byDateDesc = (a: MailSummary, b: MailSummary) => (b.date ?? '').localeCompare(a.date ?? '');

const empty = (configured: boolean, error: string | null, extra: Partial<MailOverview> = {}): MailOverview => ({
  configured,
  address: '',
  webmailUrl: '',
  checkedAt: configured ? new Date(now()).toISOString() : null,
  error,
  unread: 0,
  today: 0,
  week: 0,
  sentToday: null,
  flagged: 0,
  unanswered: 0,
  junkWeek: null,
  perDay: [],
  recent: [],
  unreadItems: [],
  flaggedItems: [],
  unansweredItems: [],
  sentItems: [],
  topSenders: [],
  vip: [],
  ...extra,
});

async function readOverview(db: Db, actor: Actor, vips: VipMail[]): Promise<MailOverview> {
  const opened = await openMailbox(db, actor);
  if (!opened) return empty(false, null, { vip: vips.map((v) => ({ ...v, unread: 0, total: 0, last: null, items: [] })) });
  const { ses, row } = opened;
  try {
    return await collect(db, ses, row, vips);
  } finally {
    await ses.logout();
  }
}

async function collect(db: Db, ses: ImapSession, row: Record<string, unknown>, vips: VipMail[]): Promise<MailOverview> {
  const own = String(row.username ?? '').toLowerCase();
  const t = now();
  const today0 = dayStart(t);
  const week0 = dayStart(t, 6);
  await ses.examine(row.folder as string);
  const all = await ses.search('ALL');
  const unseen = await ses.unseen();
  const unseenSet = new Set(unseen);
  const week = await ses.search(`SINCE ${imapDay(week0)}`);
  const today = await ses.search(`SINCE ${imapDay(today0)}`);
  const flagged = await ses.search('FLAGGED');
  const unansweredAll = await ses.search(`SEEN UNANSWERED SINCE ${imapDay(week0)}`);
  const perDay: MailOverview['perDay'] = [];
  for (let i = 6; i >= 0; i--) {
    const d = dayStart(t, i);
    perDay.push({ date: isoDay(d), count: (await ses.search(`ON ${imapDay(d)}`)).length });
  }
  const vipUids = new Map<string, number[]>();
  for (const v of vips) {
    const q = imapString(v.address);
    vipUids.set(v.address, q ? await ses.search(`FROM ${q}`) : []);
  }
  const want = new Set<number>([...last(all, MAIL_TILE_ITEMS), ...last(unseen, MAIL_TILE_ITEMS), ...last(flagged, MAIL_TILE_ITEMS), ...last(unansweredAll, 40), ...last(week, MAX_TOP_SCAN)]);
  for (const u of vipUids.values()) for (const x of last(u, MAIL_TILE_ITEMS)) want.add(x);
  const raws = await ses.summaries([...want].sort((a, b) => a - b));
  const sum = (u: number) => summary(u, raws.get(u), 'inbox');
  const pick = (uids: number[], n: number) => last(uids, n).map(sum).filter((x): x is MailSummary => !!x);

  // gelesen und nicht beantwortet: ohne eigene, automatische und Massen-E-Mails
  const unanswered = pick(unansweredAll, 40).filter((m) => m.fromAddress && m.fromAddress !== own && !AUTO.test(m.fromAddress));
  const senders = new Map<string, MailSender>();
  for (const u of last(week, MAX_TOP_SCAN)) {
    const m = sum(u);
    if (!m?.fromAddress || m.fromAddress === own) continue;
    const s = senders.get(m.fromAddress) ?? { address: m.fromAddress, name: m.fromName, count: 0, contactId: null, contactName: null };
    s.count++;
    if (!s.name && m.fromName) s.name = m.fromName;
    senders.set(m.fromAddress, s);
  }
  const topSenders = [...senders.values()].sort((a, b) => b.count - a.count || a.address.localeCompare(b.address)).slice(0, MAIL_TILE_ITEMS);

  let sentToday: number | null = null;
  let junkWeek: number | null = null;
  let sentItems: MailSummary[] = [];
  try {
    const special = await ses.specialFolders();
    if (special.sent) {
      await ses.examine(special.sent);
      const sentAll = await ses.search(`SINCE ${imapDay(week0)}`);
      sentToday = (await ses.search(`SINCE ${imapDay(today0)}`)).length;
      const sraw = await ses.summaries(last(sentAll, MAIL_TILE_ITEMS));
      sentItems = last(sentAll, MAIL_TILE_ITEMS)
        .map((u) => summary(u, sraw.get(u), 'sent'))
        .filter((x): x is MailSummary => !!x);
    }
    if (special.junk) {
      await ses.examine(special.junk);
      junkWeek = (await ses.search(`SINCE ${imapDay(week0)}`)).length;
    }
  } catch {
    /* Zusatzordner sind optional */
  }

  const vipStatus: VipStatus[] = vips.map((v) => {
    const u = vipUids.get(v.address) ?? [];
    const items = pick(u, MAIL_TILE_ITEMS);
    return { ...v, unread: u.filter((x) => unseenSet.has(x)).length, total: u.length, last: items[0]?.date ?? null, items };
  });
  const lists = {
    recent: pick(all, MAIL_TILE_ITEMS),
    unreadItems: pick(unseen, MAIL_TILE_ITEMS),
    flaggedItems: pick(flagged, MAIL_TILE_ITEMS),
    unansweredItems: unanswered.slice(0, MAIL_TILE_ITEMS),
    sentItems,
  };
  const contacts = await contactsFor(db, [
    ...Object.values(lists).flatMap((l) => l.flatMap((m) => [m.fromAddress, m.toAddress])),
    ...vipStatus.flatMap((v) => v.items.map((m) => m.fromAddress)),
    ...topSenders.map((s) => s.address),
  ]);
  const c = (l: MailSummary[]) => l.map((m) => withContact(m, contacts));
  return empty(true, null, {
    address: String(row.username ?? ''),
    webmailUrl: String(row.webmail_url ?? ''),
    unread: unseen.length,
    today: today.length,
    week: week.length,
    sentToday,
    flagged: flagged.length,
    unanswered: unanswered.length,
    junkWeek,
    perDay,
    recent: c(lists.recent),
    unreadItems: c(lists.unreadItems),
    flaggedItems: c(lists.flaggedItems),
    unansweredItems: c(lists.unansweredItems),
    sentItems: c(lists.sentItems),
    topSenders: topSenders.map((s) => {
      const hit = contacts.get(s.address);
      return hit ? { ...s, contactId: hit.id, contactName: hit.name } : s;
    }),
    vip: vipStatus.map((v) => ({ ...v, items: c(v.items) })),
  });
}

async function readHistory(db: Db, actor: Actor, address: string): Promise<MailHistory> {
  const base: MailHistory = { configured: false, address, error: null, lastIn: null, lastOut: null, items: [] };
  const q = imapString(address);
  if (!q) throw new ApiError('validation', 'Ungültige E-Mail-Adresse.');
  const opened = await openMailbox(db, actor);
  if (!opened) return base;
  const { ses, row } = opened;
  try {
    await ses.examine(row.folder as string);
    const inUids = last(await ses.search(`FROM ${q}`), MAIL_HISTORY_ITEMS);
    const inRaw = await ses.summaries(inUids);
    const items = inUids.map((u) => summary(u, inRaw.get(u), 'inbox')).filter((x): x is MailSummary => !!x);
    try {
      const { sent } = await ses.specialFolders();
      if (sent) {
        await ses.examine(sent);
        const outUids = last(await ses.search(`OR TO ${q} CC ${q}`), MAIL_HISTORY_ITEMS);
        const outRaw = await ses.summaries(outUids);
        items.push(...outUids.map((u) => summary(u, outRaw.get(u), 'sent')).filter((x): x is MailSummary => !!x));
      }
    } catch {
      /* ohne Gesendet-Ordner nur eingehend */
    }
    items.sort(byDateDesc);
    return {
      ...base,
      configured: true,
      lastIn: items.find((m) => m.folder === 'inbox')?.date ?? null,
      lastOut: items.find((m) => m.folder === 'sent')?.date ?? null,
      items: items.slice(0, MAIL_HISTORY_ITEMS),
    };
  } finally {
    await ses.logout();
  }
}

const cache = new Map<string, { key: string; at: number; data: MailOverview }>();
const inflight = new Map<string, Promise<MailOverview>>();

export function registerMailDashboardRoutes(r: Router, { db, config }: AppDeps): void {
  r.get('/api/v1/mailbox/overview', async (req): Promise<MailOverview> => {
    const actor = actorOf(req);
    const uid = actor.user.id;
    const v = (await db.query('SELECT version FROM user_mailbox WHERE user_id = $1', [uid])).rows[0];
    const vips: VipMail[] = (await db.query('SELECT address, label FROM user_vip_mail WHERE user_id = $1 ORDER BY position, address LIMIT 30', [uid])).rows.map((r) => ({ address: r.address, label: r.label }));
    const key = `${v?.version ?? 0}|${JSON.stringify(vips)}`;
    const hit = cache.get(uid);
    const maxAge = req.query.get('refresh') === '1' ? 10_000 : TTL;
    if (hit && hit.key === key && now() - hit.at < maxAge) return hit.data;
    let p = inflight.get(uid);
    if (!p) {
      p = readOverview(db, actor, vips).catch((e): MailOverview => {
        if (e instanceof ApiError) throw e;
        return empty(true, `Postfach nicht erreichbar: ${(e as Error).message}`.slice(0, 300));
      });
      inflight.set(uid, p);
      void p.catch(() => undefined).finally(() => inflight.delete(uid));
    }
    const data = await p;
    cache.set(uid, { key, at: now(), data });
    return data;
  });

  r.get('/api/v1/mailbox/history', async (req): Promise<MailHistory> => {
    const actor = actorOf(req);
    const address = (req.query.get('address') ?? '').trim().toLowerCase();
    if (!address || address.length > 320) throw new ApiError('validation', 'E-Mail-Adresse fehlt.');
    try {
      return await readHistory(db, actor, address);
    } catch (e) {
      if (e instanceof ApiError) throw e;
      return { configured: true, address, error: `Postfach nicht erreichbar: ${(e as Error).message}`.slice(0, 300), lastIn: null, lastOut: null, items: [] };
    }
  });

  // nur das eigene Passwort, zum Kopieren für die Webmail-Anmeldung (steht auch im Tresor)
  r.get('/api/v1/mailbox/password', async (req) => {
    const actor = actorOf(req);
    const row = (await db.query('SELECT username, password FROM user_mailbox WHERE user_id = $1', [actor.user.id])).rows[0];
    if (!row?.password) throw new ApiError('not_found', 'Für dich ist kein Postfach mit Passwort hinterlegt.');
    const ring = keysOf(actor);
    return { address: row.username as string, password: decField(await ring.userKey(db, actor.user.id), ...PWD(actor.user.id), row.password) };
  });

  // Webmail ohne zweite Anmeldung (16.12.2026): kurzlebiges, einmaliges Übergabe-Token für Bulwark
  // (/api/auth/impersonate). Nur für das eigene Postfach und nur auf der Domain des eigenen Mailservers.
  r.get('/api/v1/mailbox/webmail-login', async (req): Promise<{ url: string }> => {
    const actor = actorOf(req);
    const prov = await loadMailProvision(config.mailProvisionFile ?? undefined);
    if (!prov?.webmailSso) throw new ApiError('not_found', 'Automatische Webmail-Anmeldung ist nicht eingerichtet.');
    const row = (await db.query('SELECT username FROM user_mailbox WHERE user_id = $1', [actor.user.id])).rows[0];
    const mailbox = String(row?.username ?? '').trim().toLowerCase();
    if (!mailbox || !mailbox.endsWith(`@${prov.domain}`) || /[%:\s]/.test(mailbox)) throw new ApiError('not_found', 'Für dich ist kein Postfach auf dem eigenen Mailserver hinterlegt.');
    return { url: `${prov.webmailUrl}/api/auth/impersonate?token=${encodeURIComponent(webmailToken(prov.webmailSso, mailbox, actor.user.id))}` };
  });

  r.get('/api/v1/me/ticket-signals', async (req): Promise<TicketSignal[]> => {
    const actor = actorOf(req);
    requirePerm(actor, 'tickets.read');
    const raw = req.query.get('since') ?? '';
    const since = new Date(raw);
    if (Number.isNaN(since.getTime())) throw new ApiError('validation', 'Zeitpunkt „since“ fehlt.');
    const floor = new Date(now() - 24 * 3600_000);
    const rows = (
      await db.query(
        `SELECT t.id, coalesce(t.number, '') AS number, t.subject, t.priority, t.created_at, (t.created_by IS NULL AND t.subject LIKE '[System]%') AS system
           FROM ticket t
          WHERE t.created_at > $1 AND t.deleted_at IS NULL AND NOT t.archived
            AND ($2::boolean OR record_level('ticket', t.id, $3) >= 1)
          ORDER BY t.created_at LIMIT 20`,
        [since < floor ? floor : since, actor.user.role === 'admin', actor.user.id],
      )
    ).rows;
    return rows.map((x) => ({ id: x.id, number: x.number, subject: x.subject, system: x.system, priority: x.priority, createdAt: new Date(x.created_at as string).toISOString() }));
  });

  // SLA-Fristen (20.12.2026): eigene Mitteilungen „bald fällig“ (75 %) und „überschritten“ seit `since`
  r.get('/api/v1/me/sla-signals', async (req): Promise<SlaSignal[]> => {
    const actor = actorOf(req);
    const since = new Date(req.query.get('since') ?? '');
    if (Number.isNaN(since.getTime())) throw new ApiError('validation', 'Zeitpunkt „since“ fehlt.');
    const floor = new Date(now() - 24 * 3600_000);
    const rows = (
      await db.query(
        `SELECT id, ref_ticket_id::text AS ticket_id, title, body, created_at FROM notification
          WHERE user_id = $1 AND kind = 'sla' AND ref_ticket_id IS NOT NULL AND created_at > $2 ORDER BY created_at LIMIT 20`,
        [actor.user.id, since < floor ? floor : since],
      )
    ).rows;
    return rows.map((x) => ({ id: x.id, ticketId: x.ticket_id, title: x.title, body: x.body, createdAt: new Date(x.created_at as string).toISOString() }));
  });
}

/** HS256-Token für Bulwark: iss, iat, exp (≤ 300 s), jti (einmalig), mailbox */
export function webmailToken(sso: { secret: string; issuer: string }, mailbox: string, actorId: string, at = Math.floor(Date.now() / 1000)): string {
  const enc = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const body = `${enc({ alg: 'HS256', typ: 'JWT' })}.${enc({ iss: sso.issuer, iat: at, exp: at + 120, jti: randomUUID(), mailbox, actor_user_id: actorId })}`;
  return `${body}.${createHmac('sha256', sso.secret).update(body).digest('base64url')}`;
}
