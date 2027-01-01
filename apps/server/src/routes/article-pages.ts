/**
 * Kundenseite zu Artikeln und Geräten (27.12.2026, Reiny, Regel 148), Ziel der QR-Aufkleber.
 * - POST /api/v1/articles/page-codes: Adressen für Aufkleber und Karte „Kundenseite“ (Anmeldung, Recht Artikel lesen)
 * - /artikel/<Code> und /geraet/<Inventarnummer>-<Schlüssel>, je mit /bild, /logo, /datei/<ID>, /hilfe: öffentlich, auch bei
 *   aktiver NetBird-Sperre (deploy/Caddyfile gibt genau diese Wege weiter). Wer in CMX angemeldet ist und den Datensatz sehen
 *   darf, landet stattdessen dort; ?ansicht=kunde zeigt Angemeldeten die Kundenseite, auch wenn sie noch aus ist.
 * Öffentlich ist nur, was in ArticlePageView steht und freigegeben ist. Aus, unbekannt und gelöscht antworten gleich.
 * „Hilfe anfordern“ legt ein Ticket an; Schutz gegen Spam wie bei den Formularen auf Websites (Regel 90): eigene Herkunft,
 * Fallenfeld, Mindestzeit (vom Server signiert, die Seite läuft ohne JavaScript), Grenzen je IP und insgesamt.
 */
import {
  ApiError, can, articleBusyHtml, articleCode, articleGoneHtml, articleHelpDoneHtml, articleHelpHtml, articleLabelNumber, articlePageHtml, ARTICLE_CODE_RE, DEVICE_PAGE_RE, HELP_MAX, inPackages, isEmail, lightFromPlain, parsePackages, TICKET_PACKAGES,
  type ArticleHelpInput, type ArticlePageCode, type ArticlePageView,
} from '@cmx/contracts';
import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { actorOf, type AppDeps } from '../app';
import { audit } from '../audit';
import { withTx, type Queryable } from '../db/pool';
import { requirePerm } from '../engine/repo';
import { isRecord, UUID_RE } from '../engine/values';
import { statusColumns } from '../entities';
import { RawResponse, readBody, type Req, type Router } from '../http/http';
import { notifyAdmins, notifyUser } from '../mail/ticket-inbound';
import { objectPath } from './files';

/** Code zur Nummer: bleibt beim Artikel; trägt ein anderer Artikel dieselbe Nummer, erhält der nächste -2, -3 … */
export async function codeOf(q: Queryable, articleId: string, number: string): Promise<string | null> {
  const base = articleCode(number);
  if (!base) return null;
  const own = (await q.query('SELECT code FROM article_code WHERE article_id = $1 AND lower(base) = lower($2) ORDER BY created_at LIMIT 1', [articleId, base])).rows[0];
  if (own) return own.code;
  for (let i = 1; ; i++) {
    const code = i === 1 ? base : `${base}-${i}`;
    if ((await q.query('INSERT INTO article_code (code, base, article_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [code, base, articleId])).rowCount) return code;
    // gleichzeitig vom selben Artikel vergeben
    const mine = (await q.query('SELECT code FROM article_code WHERE article_id = $1 AND lower(code) = lower($2)', [articleId, code])).rows[0];
    if (mine) return mine.code;
  }
}

/* ------------------------------------------------------------------------------- Bremsen */
const WINDOW = 15 * 60_000;
const MAX_MISSES = 60;
const HELP_WINDOW = 10 * 60_000;
const MAX_HELP_IP = 5;
const MAX_HELP_ALL = 30;
const MIN_FILL_MS = 3000;
const MAX_FILL_MS = 24 * 3600_000;
const misses = new Map<string, number[]>();
const helps = new Map<string, number[]>();
export const resetArticlePageLimits = () => (misses.clear(), helps.clear());
const recent = (m: Map<string, number[]>, k: string, w: number) => (m.get(k) ?? []).filter((t) => Date.now() - t < w);
const add = (m: Map<string, number[]>, k: string, w: number) => {
  if (m.size > 5000) for (const [x, v] of m) if (!v.some((t) => Date.now() - t < w)) m.delete(x);
  m.set(k, [...recent(m, k, w), Date.now()]);
};
/** Zeitpunkt, zu dem das Formular geladen wurde, signiert (gilt bis zum Neustart der App) */
const secret = randomBytes(32);
const sign = (t: string) => createHmac('sha256', secret).update(t).digest('base64url');
export const helpStamp = (at = Date.now()) => `${at}.${sign(String(at))}`;
export function stampAge(raw: string): number | null {
  const m = /^(\d{13})\.([A-Za-z0-9_-]{43})$/.exec(raw);
  if (!m || !timingSafeEqual(Buffer.from(m[2]!), Buffer.from(sign(m[1]!)))) return null;
  return Date.now() - Number(m[1]);
}

/* ------------------------------------------------------------------------------- Laden */
type Img = { storage_key: string; mime_type: string } | null;
type Kind = 'artikel' | 'geraet';
interface Found {
  kind: Kind;
  base: string;
  articleId: string | null;
  deviceId: string | null;
  inventoryNumber: string | null;
  /** eingeschaltet und Artikel vorhanden */
  live: boolean;
  view: ArticlePageView | null;
  image: Img;
  logo: Img;
  responsibleUserId: string | null;
  contactId: string | null;
}
const IMAGE_SQL = `SELECT storage_key, mime_type FROM file WHERE id = $1 AND deleted_at IS NULL AND mime_type IN ('image/png','image/jpeg','image/webp','image/gif','image/avif')`;

async function load(db: Queryable, kind: Kind, raw: string): Promise<Found | null> {
  let articleId: string | null;
  let shown = '';
  let base: string;
  let device: Record<string, string | null> | null = null;
  if (kind === 'artikel') {
    if (!ARTICLE_CODE_RE.test(raw)) return null;
    const c = (await db.query('SELECT code, article_id FROM article_code WHERE lower(code) = lower($1)', [raw])).rows[0];
    if (!c?.article_id) return null;
    articleId = c.article_id;
    base = `/artikel/${c.code}`;
  } else {
    const m = DEVICE_PAGE_RE.exec(raw);
    if (!m) return null;
    device =
      (
        await db.query(
          `SELECT i.id, i.inventory_number, i.page_key, i.article_id, i.serial_number, i.part_status, i.contact_id, to_char(i.warranty_until, 'YYYY-MM-DD') AS warranty,
                  (SELECT to_char(max(h.actual_date), 'YYYY-MM-DD') FROM inventory_handover h JOIN inventory_handover_item x ON x.handover_id = h.id AND x.item_id = i.id WHERE h.kind = 'sale' AND h.deleted_at IS NULL) AS bought
             FROM inventory_item i WHERE i.inventory_number = upper($1) AND i.page_key = lower($2) AND i.deleted_at IS NULL`,
          [m[1], m[2]],
        )
      ).rows[0] ?? null;
    if (!device) return null;
    articleId = device.article_id ?? null;
    base = `/geraet/${device.inventory_number}-${device.page_key}`;
  }
  const out: Found = { kind, base, articleId, deviceId: device?.id ?? null, inventoryNumber: device?.inventory_number ?? null, live: false, view: null, image: null, logo: null, responsibleUserId: null, contactId: device?.contact_id ?? null };
  const a = articleId ? (await db.query('SELECT title, number, description, page_enabled, image_file_id, responsible_user_id FROM article WHERE id = $1 AND deleted_at IS NULL', [articleId])).rows[0] : null;
  if (!a) return out;
  const own = (await db.query(`SELECT company_name, display_name, coalesce(logo_file_id, photo_file_id) AS logo FROM contact WHERE is_own_company AND kind = 'organization' AND deleted_at IS NULL LIMIT 1`)).rows[0];
  const variants = (await db.query('SELECT number, is_default AS "isDefault" FROM article_variant WHERE article_id = $1 ORDER BY position', [articleId])).rows;
  shown = articleLabelNumber({ number: a.number, variants });
  out.image = a.image_file_id ? ((await db.query(IMAGE_SQL, [a.image_file_id])).rows[0] ?? null) : null;
  out.logo = own?.logo ? ((await db.query(IMAGE_SQL, [own.logo])).rows[0] ?? null) : null;
  const files = (
    await db.query(
      `SELECT f.id, f.name, f.mime_type AS "mimeType", f.size_bytes AS "sizeBytes" FROM article_public_file p
         JOIN file_link l ON l.file_id = p.file_id AND l.entity_type = 'article' AND l.entity_id = p.article_id
         JOIN file f ON f.id = p.file_id AND f.deleted_at IS NULL
        WHERE p.article_id = $1 ORDER BY l.position, f.name`,
      [articleId],
    )
  ).rows.map((f) => ({ ...f, sizeBytes: Number(f.sizeBytes) }));
  const links = (await db.query('SELECT title, url FROM article_link WHERE article_id = $1 AND public ORDER BY position', [articleId])).rows;
  const sold = device?.part_status === 'sold';
  out.live = a.page_enabled;
  out.responsibleUserId = a.responsible_user_id;
  out.view = {
    title: a.title,
    number: shown,
    description: a.description,
    company: own?.company_name || own?.display_name || '',
    image: !!out.image,
    logo: !!out.logo,
    files,
    links,
    // das Garantiedatum gehört erst nach dem Verkauf dem Kunden; vorher ist es dasjenige des Lieferanten
    device: device ? { serialNumber: device.serial_number ?? '', boughtOn: sold ? (device.bought ?? null) : null, warrantyUntil: sold ? (device.warranty ?? null) : null } : null,
  };
  return out;
}

const HEAD = { 'X-Robots-Tag': 'noindex, nofollow, noarchive', 'Cache-Control': 'private, no-store' };
// Referrer-Policy: mit „no-referrer“ (sonst überall) schickt der Browser beim Absenden „Origin: null“ statt der eigenen Adresse
const PAGE = { ...HEAD, 'Referrer-Policy': 'same-origin', 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'" };
const INLINE = /^(application\/pdf|image\/(png|jpeg|webp|gif|avif))$/;

/** Ort in CMX; Geräte öffnen wie bisher den Scanner (Regel 61) */
const inCmx = (f: Found) => (f.kind === 'geraet' ? `/#/inventory-scan?module=inventory&code=${f.inventoryNumber}` : `/#/articles/${f.articleId}?module=business`);

/** Adresse eines Aufklebers als Ziel nach der Anmeldung */
export const STAFF_PATH_RE = /^\/(artikel|geraet)\/([A-Za-z0-9](?:[A-Za-z0-9._-]{0,78}[A-Za-z0-9])?)$/;
/**
 * Ziel nach erfolgreicher Anmeldung: Aufkleber-Adressen werden erst hier zum Datensatz aufgelöst.
 * Ein Umweg über /artikel/… ginge nicht, weil der Browser das neue Sitzungs-Cookie (SameSite=Strict) nach der Rückkehr von Pocket ID nicht mitschickt.
 */
export async function afterLogin(db: AppDeps['db'], target: string): Promise<string> {
  const m = STAFF_PATH_RE.exec(target);
  if (!m) return target;
  const f = await load(db, m[1] as Kind, m[2]!);
  return f ? inCmx(f) : '/';
}

export function registerArticlePageRoutes(r: Router, { db, config }: AppDeps): void {
  r.post('/api/v1/articles/page-codes', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'articles.read');
    const b = await req.body();
    const ids = isRecord(b) && Array.isArray(b.ids) ? [...new Set(b.ids)] : [];
    if (!ids.length || ids.length > 1000 || !ids.every((x): x is string => typeof x === 'string' && UUID_RE.test(x))) throw new ApiError('validation', 'Artikel fehlen oder sind ungültig.');
    const rows = (
      await db.query(
        `SELECT a.id, a.number, coalesce((SELECT json_agg(json_build_object('number', v.number, 'isDefault', v.is_default) ORDER BY v.position) FROM article_variant v WHERE v.article_id = a.id), '[]') AS variants
           FROM article a WHERE a.id = ANY($1::uuid[]) AND a.deleted_at IS NULL`,
        [ids],
      )
    ).rows;
    const items: ArticlePageCode[] = [];
    for (const a of rows) {
      const code = await codeOf(db, a.id, articleLabelNumber(a));
      items.push({ id: a.id, code, url: code ? `${config.publicOrigin}/artikel/${code}` : null });
    }
    return { items };
  });

  /** Seite zur Adresse; viele Fehlversuche je IP sperren (15 Minuten) */
  const find = async (req: Req, kind: Kind): Promise<Found | null> => {
    const ip = req.ip ?? '-';
    if (recent(misses, ip, WINDOW).length >= MAX_MISSES) return null;
    const f = await load(db, kind, req.params.code ?? '');
    if (!f) add(misses, ip, WINDOW);
    return f;
  };
  const go = (to: string) => new RawResponse(302, { ...HEAD, Location: to }, null);
  const maySee = (req: Req, kind: Kind) => !!req.user && can(actorOf(req).user, kind === 'geraet' ? 'inventory.read' : 'articles.read');
  /** Angemeldete sehen mit ?ansicht=kunde auch die ausgeschaltete Seite */
  const visible = (req: Req, f: Found | null): f is Found & { view: ArticlePageView } => !!f?.view && (f.live || (maySee(req, 'artikel') && maySee(req, f.kind)));
  const gone = (req: Req, kind: Kind) => new RawResponse(404, PAGE, articleGoneHtml(ARTICLE_CODE_RE.test(req.params.code ?? '') ? `/${kind}/${req.params.code}` : undefined));
  const file = async (f: { storage_key: string; mime_type: string; name?: string } | null | undefined) => {
    const path = f ? objectPath(config.storageDir, f.storage_key) : '';
    const st = f ? await stat(path).catch(() => null) : null;
    if (!f || !st) return null;
    const inline = INLINE.test(f.mime_type);
    return new RawResponse(
      200,
      {
        ...HEAD,
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "frame-ancestors 'none'",
        'Content-Type': inline ? f.mime_type : 'application/octet-stream',
        'Content-Length': String(st.size),
        ...(f.name ? { 'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(f.name)}` } : {}),
      },
      createReadStream(path),
    );
  };

  /** Ohne Team und Guard gibt es keine Tickets: eine Anfrage sähe niemand (Regel 136) */
  const helpOn = () => inPackages(TICKET_PACKAGES, parsePackages(process.env.CMX_PACKAGES));
  for (const kind of ['artikel', 'geraet'] as const) {
    const base = `/${kind}/:code`;
    r.get(base, async (req) => {
      const f = await find(req, kind);
      const preview = req.query.get('ansicht') === 'kunde';
      if (f && !preview && maySee(req, kind)) return go(inCmx(f));
      // Link „Mitarbeitende“: immer zuerst zur Anmeldung, auch bei unbekannten Nummern; erst danach entscheidet afterLogin
      if (req.query.get('cmx') === '1' && !req.user) {
        const to = `/${kind}/${req.params.code ?? ''}`;
        return go(`/auth/login${STAFF_PATH_RE.test(to) ? `?returnTo=${encodeURIComponent(to)}` : ''}`);
      }
      // Gerät ohne Artikel: Das Etikett führt wie bisher in den Scanner
      if (f && kind === 'geraet' && !f.articleId) return go(inCmx(f));
      if (!visible(req, f)) return gone(req, kind);
      return new RawResponse(200, PAGE, articlePageHtml(f.view, { base: f.base, draft: !f.live, help: helpOn() }));
    }, { public: true });
    for (const what of ['bild', 'logo'] as const)
      r.get(`${base}/${what}`, async (req) => {
        const f = await find(req, kind);
        return (visible(req, f) ? await file(what === 'bild' ? f.image : f.logo) : null) ?? gone(req, kind);
      }, { public: true });
    r.get(`${base}/datei/:file`, async (req) => {
      const f = await find(req, kind);
      const id = req.params.file!;
      if (!visible(req, f) || !f.view.files.some((x) => x.id === id)) return gone(req, kind);
      return (await file((await db.query('SELECT storage_key, mime_type, name FROM file WHERE id = $1 AND deleted_at IS NULL', [id])).rows[0])) ?? gone(req, kind);
    }, { public: true });

    /* ------------------------------------------------------------ Hilfe anfordern */
    r.get(`${base}/hilfe`, async (req) => {
      const f = await find(req, kind);
      return helpOn() && visible(req, f) ? new RawResponse(200, PAGE, articleHelpHtml(f.view, { base: f.base, stamp: helpStamp() })) : gone(req, kind);
    }, { public: true });
    r.post(`${base}/hilfe`, async (req) => {
      const f = await find(req, kind);
      if (!helpOn() || !f?.view || !f.live) return gone(req, kind);
      const { view } = f;
      if (req.raw.headers.origin !== config.publicOrigin) throw new ApiError('forbidden', 'Dieses Formular nimmt nur Anfragen von der eigenen Seite an.');
      if (!String(req.raw.headers['content-type'] ?? '').startsWith('application/x-www-form-urlencoded')) throw new ApiError('validation', 'Formular erwartet.');
      const form = new URLSearchParams((await readBody(req.raw, 32 * 1024)).toString('utf8'));
      const get = (k: keyof ArticleHelpInput, multi = false) => {
        const v = (form.get(k) ?? '').replace(/\r\n?/g, '\n');
        // eslint-disable-next-line no-control-regex
        return (multi ? v.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '') : v.replace(/[\u0000-\u001f\u007f]/g, ' ')).trim().slice(0, HELP_MAX[k]);
      };
      const values: ArticleHelpInput = { name: get('name'), email: get('email'), phone: get('phone'), message: get('message', true) };
      const again = (error: string) => new RawResponse(422, PAGE, articleHelpHtml(view, { base: f.base, stamp: helpStamp(), error, values }));
      const done = () => new RawResponse(200, PAGE, articleHelpDoneHtml(view, { base: f.base }));
      const age = stampAge(form.get('_t') ?? '');
      // Falle gefüllt oder zu schnell: nichts anlegen, aber wie Erfolg antworten
      if ((form.get('_falle') ?? '') !== '' || (age !== null && age < MIN_FILL_MS)) return done();
      if (age === null || age > MAX_FILL_MS) return again('Die Seite war lange offen. Bitte noch einmal absenden.');
      if (!values.name) return again('Bitte deinen Namen eintragen.');
      if (!isEmail(values.email)) return again('Bitte eine gültige E-Mail-Adresse eintragen.');
      if (!values.message) return again('Bitte kurz beschreiben, worum es geht.');
      const ip = req.ip ?? '-';
      if (recent(helps, ip, HELP_WINDOW).length >= MAX_HELP_IP || recent(helps, '*', HELP_WINDOW).length >= MAX_HELP_ALL) return new RawResponse(429, { ...PAGE, 'Retry-After': '600' }, articleBusyHtml(f.base));
      add(helps, ip, HELP_WINDOW);
      add(helps, '*', HELP_WINDOW);
      await withTx(db, (tx) => helpTicket(tx, f, view, values));
      return done();
    }, { public: true, noCsrf: true });
  }

  async function helpTicket(tx: Parameters<Parameters<typeof withTx>[1]>[0], f: Found, view: ArticlePageView, v: ArticleHelpInput): Promise<void> {
    const id = randomUUID();
    const st = await statusColumns(tx, 'project.ticketStatus', { status: 'open', statusId: null }, null);
    // Kunde: Besitzer des Geräts, sonst der einzige Kontakt mit dieser E-Mail-Adresse (wie beim E-Mail-Eingang)
    const byMail = f.contactId
      ? []
      : (
          await tx.query(
            `SELECT DISTINCT x.contact_id FROM (
               SELECT p.contact_id, ch.value FROM communication_channel ch JOIN contact_person p ON p.id = ch.contact_person_id WHERE ch.type = 'email'
               UNION ALL SELECT contact_id, value FROM contact_channel WHERE type = 'email') x
               JOIN contact c ON c.id = x.contact_id
              WHERE lower(btrim(x.value)) = lower($1) AND c.deleted_at IS NULL LIMIT 2`,
            [v.email],
          )
        ).rows;
    const contactId = f.contactId ?? (byMail.length === 1 ? byMail[0].contact_id : null);
    const user = f.responsibleUserId ? ((await tx.query('SELECT id FROM app_user WHERE id = $1 AND active', [f.responsibleUserId])).rows[0]?.id as string | undefined) : undefined;
    const label = `${view.title}${view.number ? ` (${view.number})` : ''}`;
    const text = [
      v.message,
      '',
      `— ${v.name} <${v.email}>${v.phone ? `, ${v.phone}` : ''}`,
      '',
      `Über den QR-Code auf: ${label}`,
      `Artikel: ${config.publicOrigin}/#/articles/${f.articleId}?module=business`,
      ...(f.deviceId ? [`Gerät: ${f.inventoryNumber}${view.device?.serialNumber ? `, Seriennummer ${view.device.serialNumber}` : ''}: ${config.publicOrigin}/#/inventory/${f.deviceId}?module=inventory`] : []),
    ].join('\n');
    const subject = `Hilfe zu ${label}`.slice(0, 255);
    const number = (
      await tx.query(
        `INSERT INTO ticket (id, subject, description, status, status_id, priority, contact_id, responsible_user_id, group_id) VALUES ($1, $2, $3, $4, $5, 'normal', $6, $7, (SELECT id FROM lookup_value WHERE type = 'ticket.group' AND normalized = 'support' AND active)) RETURNING number`,
        [id, subject, lightFromPlain(text), st.status, st.status_id, contactId, user ?? null],
      )
    ).rows[0].number as string;
    await audit(tx, null, 'ticket', id, 'create', `${number} über die Kundenseite von ${label} angelegt`);
    const tell = [`Neues Ticket ${number}`, `${v.name}: ${subject}`, `#/tickets/${id}?module=tickets`] as const;
    if (user) await notifyUser(tx, user, ...tell);
    else await notifyAdmins(tx, ...tell);
  }
}
