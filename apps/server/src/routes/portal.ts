/**
 * Kundenportal (28.12.2026, Reiny, Regel 152): portal.<Domain> gibt genau die Wege unten an /api/v1/portal/… weiter
 * (deploy/services/portal), getrennt von CMX One und Pocket ID und auch bei aktiver NetBird-Sperre.
 * - Zugang: E-Mail-Adresse mit `portal` an einem Kontakt. Bei jedem Aufruf neu geprüft, Ausschalten wirkt sofort.
 * - Anmeldung: Adresse eingeben → Link mit neuer UUID per E-Mail, einmal und 30 Minuten gültig → 30 Tage angemeldet.
 *   Die Antwort ist immer dieselbe und wartet nicht auf den Versand; unbekannte Adressen bekommen keine E-Mail.
 * - Sichtbar: nur schon verschickte Belege der freigeschalteten Kontakte (PORTAL_RECEIPT_TYPES), nur lesend.
 * IP-Adressen dienen nur im Arbeitsspeicher als Bremse und werden nirgends gespeichert.
 */
import {
  inPackages, isEmail, parsePackages, PORTAL_LINK_MINUTES, PORTAL_RECEIPT_TYPES, PORTAL_SCRIPT, PORTAL_SESSION_DAYS, portalFirmsHtml, portalLoginHtml, portalMail, portalMessageHtml, portalOverviewHtml, portalReceipt, portalRedeemHtml, portalSentHtml,
  type PortalFrame, type Receipt,
} from '@cmx/contracts';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { serverReceiptPdf } from '../agreement-send';
import type { AppDeps } from '../app';
import { KeyRing } from '../auth/keys';
import { withTx, type Queryable } from '../db/pool';
import { loadRecords } from '../engine/repo';
import { UUID_RE } from '../engine/values';
import { contactNameSql, receipts } from '../entities';
import { RawResponse, readBody, type Req, type Router } from '../http/http';
import { portalBookings } from '../booking/portal';
import { recordReceiptView } from '../mail/receipt-link';
import { systemMailbox } from '../mail/senders';
import { sendMail } from '../mail/smtp';
import { notifyAdmins } from '../mail/ticket-inbound';
import { objectPath } from './files';
import { systemActor } from './payrexx';

export const PORTAL_COOKIE = 'cmx_portal';
/** nur Tests: Versand ersetzen; idle wartet auf den Versand im Hintergrund */
export const portalHooks: { transport?: typeof sendMail; idle: () => Promise<void> } = { idle: async () => void (await Promise.all(running)) };
const running = new Set<Promise<void>>();
const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest();

/* ------------------------------------------------------------------------------- Bremsen (nur im Arbeitsspeicher) */
const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const hits = new Map<string, { at: number[]; window: number }>();
/** zählt einen Versuch; false = Grenze erreicht */
function allow(key: string, max: number, window: number): boolean {
  const now = Date.now();
  if (hits.size > 5000) for (const [k, v] of hits) if (!v.at.some((t) => now - t < v.window)) hits.delete(k);
  const at = (hits.get(key)?.at ?? []).filter((t) => now - t < window);
  if (at.length >= max) return false;
  hits.set(key, { at: [...at, now], window });
  return true;
}
export const resetPortalLimits = () => hits.clear();

/* ------------------------------------------------------------------------------- Zugang */
interface Firm {
  id: string;
  name: string;
}
/** Kontakte, deren Rechnungen diese Adresse sehen darf – die einzige Stelle, die das entscheidet */
export async function portalFirms(q: Queryable, email: string): Promise<Firm[]> {
  return (
    await q.query(
      `SELECT c.id::text, ${contactNameSql('c')} AS name FROM contact c
        WHERE c.deleted_at IS NULL AND NOT c.is_own_company AND c.id IN (
          SELECT ch.contact_id FROM contact_channel ch WHERE ch.portal AND ch.type = 'email' AND lower(btrim(ch.value)) = $1
          UNION SELECT p.contact_id FROM communication_channel ch JOIN contact_person p ON p.id = ch.contact_person_id WHERE ch.portal AND ch.type = 'email' AND lower(btrim(ch.value)) = $1)
        ORDER BY lower(${contactNameSql('c')}), c.id`,
      [email],
    )
  ).rows as Firm[];
}
/**
 * Verschickte eigene Belege dieser Kontakte. Ist der erste Versand erst eingeplant (z. B. morgen 9:00), erscheint der
 * Beleg erst danach.
 */
const SENT = `r.contact_id = ANY($1::uuid[]) AND r.area = 'sales' AND r.origin = 'created' AND r.type = ANY($2::text[]) AND r.status IN ('sent', 'accepted') AND r.deleted_at IS NULL
  AND (NOT EXISTS (SELECT 1 FROM receipt_delivery d WHERE d.receipt_id = r.id AND d.state IN ('pending', 'leased', 'sending'))
       OR EXISTS (SELECT 1 FROM receipt_delivery d WHERE d.receipt_id = r.id AND d.state = 'accepted'))`;

export function registerPortalRoutes(r: Router, { db, config, log }: AppDeps & { log: (m: string) => void }): void {
  if (!inPackages(['business'], parsePackages(process.env.CMX_PACKAGES))) return;
  const keys = new KeyRing(config.instanceKey);
  const base = config.portalOrigin ? '' : '/api/v1/portal';
  const origin = config.portalOrigin ?? `${config.publicOrigin}${base}`;

  const HEAD = { 'X-Robots-Tag': 'noindex, nofollow, noarchive', 'Cache-Control': 'private, no-store' };
  const scriptHash = createHash('sha256').update(PORTAL_SCRIPT).digest('base64');
  // Referrer-Policy: mit „no-referrer“ schickt der Browser beim Absenden „Origin: null“ statt der eigenen Adresse
  const PAGE = { ...HEAD, 'Referrer-Policy': 'same-origin', 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': `default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; script-src 'sha256-${scriptHash}'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'` };
  const page = (body: string, status = 200, headers: Record<string, string> = {}) => new RawResponse(status, { ...PAGE, ...headers }, body);
  const home = (headers: Record<string, string> = {}) => new RawResponse(303, { ...HEAD, Location: `${base}/`, ...headers }, null);
  // SameSite=Lax: Wer das Portal aus der Mail oder vom Beleg aus öffnet, ist weiterhin angemeldet; ändern kann man hier nichts
  const cookie = (value: string, maxAge: number) => ({ 'Set-Cookie': `${PORTAL_COOKIE}=${value}; Path=${base || '/'}; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${config.cookieSecure ? '; Secure' : ''}` });

  const own = async () => (await db.query(`SELECT company_name, display_name, coalesce(logo_file_id, photo_file_id) AS logo FROM contact WHERE is_own_company AND kind = 'organization' AND deleted_at IS NULL LIMIT 1`)).rows[0];
  const logoFile = async (id: string | null) => (id ? (await db.query("SELECT storage_key, mime_type FROM file WHERE id = $1 AND deleted_at IS NULL AND mime_type IN ('image/png','image/jpeg','image/webp','image/gif','image/avif')", [id])).rows[0] : undefined);
  const frame = async (): Promise<PortalFrame> => {
    const o = await own();
    return { base, company: o?.company_name || o?.display_name || '', logo: !!(await logoFile(o?.logo ?? null)) };
  };

  /** Angemeldete Adresse mit ihren Firmen; ohne Freigabe gibt es keine Sitzung mehr */
  const who = async (req: Req): Promise<{ email: string; firms: Firm[] } | null> => {
    const t = req.cookies[PORTAL_COOKIE];
    if (!t || !/^[A-Za-z0-9_-]{43}$/.test(t)) return null;
    const email = (await db.query('SELECT email FROM portal_session WHERE hash = $1 AND expires_at > now()', [sha(t)])).rows[0]?.email as string | undefined;
    if (!email) return null;
    const firms = await portalFirms(db, email);
    if (firms.length) return { email, firms };
    await db.query('DELETE FROM portal_session WHERE email = $1', [email]);
    return null;
  };

  /** Fehler immer als Seite, Einzelheiten nur ins Protokoll */
  const route = (method: 'GET' | 'POST', path: string, handler: (req: Req, f: PortalFrame) => Promise<RawResponse>) =>
    r.add(
      method,
      `/api/v1/portal${path}`,
      async (req) => {
        try {
          return await handler(req, await frame());
        } catch (e) {
          log(`[portal] ${(e as Error)?.stack ?? String(e)}`);
          return page(portalMessageHtml({ base, company: '', logo: false }, 'Gerade nicht verfügbar', 'Bitte versuche es in einigen Minuten noch einmal.'), 503);
        }
      },
      { public: true, noCsrf: method === 'POST' },
    );
  const busy = (f: PortalFrame) => page(portalMessageHtml(f, 'Zu viele Versuche', 'Bitte versuche es in einigen Minuten noch einmal.'), 429, { 'Retry-After': '900' });
  const missing = (f: PortalFrame) => page(portalMessageHtml(f, 'Nicht gefunden', 'Diese Seite gibt es nicht oder du hast keinen Zugang dazu.'), 404);

  /* ----------------------------------------------------------------------------- Anmeldung */
  async function sendLink(email: string, company: string): Promise<void> {
    if (!(await portalFirms(db, email)).length) return;
    // Bremse je Postfach, unabhängig von der IP: niemand kann ein fremdes Postfach mit Links füllen
    if (!allow(`mail:${email}`, 3, 15 * MIN) || !allow(`mail-tag:${email}`, 10, DAY)) return;
    const token = randomUUID();
    await db.query('DELETE FROM portal_token WHERE expires_at < now()');
    await db.query('INSERT INTO portal_token (hash, email, expires_at) VALUES ($1, $2, now() + make_interval(mins => $3))', [sha(token), email, PORTAL_LINK_MINUTES]);
    let problem = 'Es ist kein Postfach für Berichte eingerichtet (Einstellungen → E-Mail-Absender).';
    try {
      const box = await systemMailbox(db, keys, 'reports');
      if (box) {
        await (portalHooks.transport ?? sendMail)(box.cfg, { from: box.from, to: email, ...portalMail(company, `${origin}/anmelden/${token}`), attachments: [], headers: { 'Auto-Submitted': 'auto-generated' } });
        return;
      }
    } catch (e) {
      problem = (e as Error).message;
    }
    log(`[portal] Link nicht versendet: ${problem}`);
    if (allow('meldung', 1, DAY)) await notifyAdmins(db, 'Kundenportal: Link nicht versendet', problem.slice(0, 500));
  }

  route('GET', '/', async (req, f) => {
    const w = await who(req);
    if (!w) return page(portalLoginHtml(f));
    return w.firms.length > 1 ? page(portalFirmsHtml(f, w.firms)) : overview(f, w.firms, w.firms[0]!);
  });
  // neu geladen oder von Hand geöffnet
  route('GET', '/anmelden', async () => home());
  route('POST', '/anmelden', async (req, f) => {
    if (!allow(`link:${req.ip ?? '-'}`, 10, 15 * MIN)) return busy(f);
    const email = (new URLSearchParams((await readBody(req.raw, 8 * 1024)).toString('utf8')).get('email') ?? '').trim().toLowerCase();
    if (email.length > 254 || !isEmail(email)) return page(portalLoginHtml(f, { error: 'Bitte eine gültige E-Mail-Adresse eingeben.', email: email.slice(0, 254) }), 422);
    // erst antworten, dann nachsehen und versenden: Inhalt und Dauer der Antwort verraten nicht, ob es die Adresse gibt
    const job = sendLink(email, f.company).catch((e) => log(`[portal] ${(e as Error).message}`)).finally(() => running.delete(job));
    running.add(job);
    return page(portalSentHtml(f));
  });
  // Öffnen allein verbraucht den Link nicht (Vorschau und Virenscanner in Mailprogrammen); eingelöst wird mit dem POST
  route('GET', '/anmelden/:token', async (req, f) => (UUID_RE.test(req.params.token!) ? page(portalRedeemHtml(f, req.params.token!.toLowerCase())) : missing(f)));
  route('POST', '/anmelden/:token', async (req, f) => {
    if (!allow(`einloesen:${req.ip ?? '-'}`, 30, 15 * MIN)) return busy(f);
    const token = req.params.token!.toLowerCase();
    const session = randomBytes(32).toString('base64url');
    const ok =
      UUID_RE.test(token) &&
      (await withTx(db, async (tx) => {
        const email = (await tx.query('DELETE FROM portal_token WHERE hash = $1 AND expires_at > now() RETURNING email', [sha(token)])).rows[0]?.email as string | undefined;
        if (!email || !(await portalFirms(tx, email)).length) return false;
        // ältere, noch offene Links dieser Adresse gelten nach der Anmeldung nicht mehr
        await tx.query('DELETE FROM portal_token WHERE email = $1', [email]);
        await tx.query('DELETE FROM portal_session WHERE expires_at < now()');
        await tx.query('INSERT INTO portal_session (hash, email, expires_at) VALUES ($1, $2, now() + make_interval(days => $3))', [sha(session), email, PORTAL_SESSION_DAYS]);
        return true;
      }));
    if (ok) return home(cookie(session, PORTAL_SESSION_DAYS * 86400));
    // zweiter Klick auf denselben Link, aber noch angemeldet
    if (await who(req)) return home();
    return page(portalMessageHtml(f, 'Der Link gilt nicht mehr', 'Er ist abgelaufen oder wurde schon verwendet. Fordere einfach einen neuen an.', 'Neuen Link anfordern'), 410);
  });
  route('POST', '/abmelden', async (req) => {
    const t = req.cookies[PORTAL_COOKIE];
    if (t) await db.query('DELETE FROM portal_session WHERE hash = $1', [sha(t)]);
    return home(cookie('', 0));
  });

  /* ----------------------------------------------------------------------------- Belege */
  async function overview(f: PortalFrame, firms: Firm[], firm: Firm): Promise<RawResponse> {
    const ids = (await db.query(`SELECT r.id::text FROM receipt r WHERE ${SENT} ORDER BY r.receipt_date DESC, r.number DESC`, [[firm.id], PORTAL_RECEIPT_TYPES])).rows.map((x) => x.id as string);
    const list = ids.length ? await loadRecords<Receipt>(db, receipts as never, ids, await systemActor(db)) : [];
    const byId = new Map(list.map((x) => [x.id, x]));
    return page(portalOverviewHtml(f, { firm: firm.name, more: firms.length > 1, receipts: ids.flatMap((id) => (byId.has(id) ? [portalReceipt(byId.get(id)!)] : [])), bookings: await portalBookings(db, config.publicOrigin, firm.id) }));
  }
  route('GET', '/firma/:id', async (req, f) => {
    const w = await who(req);
    if (!w) return home();
    const firm = w.firms.find((x) => x.id === req.params.id!.toLowerCase());
    return firm ? overview(f, w.firms, firm) : missing(f);
  });
  const document = async (req: Req, f: PortalFrame, download: boolean): Promise<RawResponse> => {
    const w = await who(req);
    if (!w) return home();
    const id = req.params.id!;
    const hit = UUID_RE.test(id) && (await db.query(`SELECT r.id::text FROM receipt r WHERE ${SENT} AND r.id = $3`, [w.firms.map((x) => x.id), PORTAL_RECEIPT_TYPES, id])).rows[0];
    if (!hit) return missing(f);
    if (!allow(`pdf:${w.email}`, 120, 15 * MIN)) return busy(f);
    const out = await withTx(db, async (tx) => {
      const actor = await systemActor(tx);
      const [rec] = await loadRecords<Receipt>(tx, receipts as never, [hit.id], actor);
      return serverReceiptPdf(tx, rec!, actor, { storageDir: config.storageDir, keys, config });
    });
    if ('error' in out) throw new Error(`PDF nicht erstellt: ${out.error}`);
    // Aufruf festhalten: nur Datum und Uhrzeit, in derselben Tabelle wie „Rechnung online ansehen“ (Regel 151)
    await recordReceiptView(db, hit.id);
    const name = out.fileName.replace(/[^A-Za-z0-9._-]/g, '-');
    return new RawResponse(200, { ...HEAD, 'Content-Type': 'application/pdf', 'Content-Length': String(out.bytes.length), 'Content-Disposition': `${download ? 'attachment' : 'inline'}; filename="${name}"` }, Buffer.from(out.bytes));
  };
  route('GET', '/rechnung/:id', (req, f) => document(req, f, false));
  route('GET', '/rechnung/:id/pdf', (req, f) => document(req, f, true));

  route('GET', '/logo', async (_req, f) => {
    const file = await logoFile((await own())?.logo ?? null);
    const path = file && objectPath(config.storageDir, file.storage_key);
    const st = path ? await stat(path).catch(() => null) : null;
    return st ? new RawResponse(200, { ...HEAD, 'Content-Type': file.mime_type, 'Content-Length': String(st.size), 'Cache-Control': 'public, max-age=3600' }, createReadStream(path)) : missing(f);
  });
}
