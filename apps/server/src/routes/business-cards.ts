/**
 * Digitale Visitenkarte (22.12.2026, Reiny, Regel 116), Kachel am eigenen Kontakt („Das bin ich“).
 * - /api/v1/contacts/<ID>/business-card: lesen und speichern, nur die Person selbst und die Administration
 * - /api/v1/contacts/<ID>/business-card/send: Karte an eine E-Mail-Adresse, über das Postfach der angemeldeten Person
 * - /user/<Anzeigename>[/foto|/logo|/kontakt.vcf]: Hauptadresse der Karte (27.12.2026), öffentlich wie /api/v1/card/…;
 *   der Caddy von one.<Domain> gibt nur diese vier Wege weiter, auch bei aktiver NetBird-Sperre
 * - /api/v1/card/<Adresse>[/foto|/logo|/kontakt.vcf]: öffentlich ohne Anmeldung, nur lesend. karte.<Domain> gibt genau
 *   diese vier Wege weiter (deploy/services/karte). Nur eingeschaltete Karten aktiver Benutzer, solange ihr eigener
 *   Kontakt besteht, sonst 404. Name, Nummern usw. kommen immer frisch aus dem Kontakt; öffentlich ist nur, was in
 *   shown steht.
 */
import {
  ApiError, businessCardIssues, CARD_PHOTO_MAX_BYTES, cardData, cardGoneHtml, cardMail, cardMailIssues, cardName, cardNameBase, CARD_NAME_RE, cardNameSlug, cardPageHtml, CARD_SLUG_RE, cardVCard, cardView, newBusinessCard,
  type BusinessCard, type BusinessCardInput, type CardCenter, type CardData, type CardSource, type CardView,
} from '@cmx/contracts';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { actorOf, type AppDeps } from '../app';
import { audit } from '../audit';
import { decField } from '../auth/keys';
import { withTx, type Queryable } from '../db/pool';
import { requirePerm } from '../engine/repo';
import { sendMail, SmtpError, type MailMessage, type SmtpConfig } from '../mail/smtp';
import type { Actor } from '../engine/types';
import { isRecord, UUID_RE } from '../engine/values';
import { RawResponse, type Req, type Router } from '../http/http';
import { objectPath } from './files';

type Row = { user_id: string; contact_id: string; slug: string; enabled: boolean; shown: string[]; color: string; center: CardCenter; photo: Buffer | null; photo_file_id: string | null; version: number; updated_at: Date };
type Logo = { storage_key: string; mime_type: string };

export const cardBaseUrl = (config: AppDeps['config']) => (config.cardOrigin ? `${config.cardOrigin}/` : `${config.publicOrigin}/api/v1/card/`);

async function source(q: Queryable, id: string): Promise<CardSource & { photo: string | null; logo: string | null; organizationId: string | null }> {
  const channels = async (table: string, fk: string, key: string) => (await q.query(`SELECT id::text, type, value, label FROM ${table} WHERE ${fk} = $1 ORDER BY position`, [key])).rows;
  const c = (await q.query('SELECT display_name, first_name, last_name, company_name, website, organization_id, photo_file_id, logo_file_id FROM contact WHERE id = $1', [id])).rows[0];
  const persons = (await q.query('SELECT id, is_default, first_name, last_name, job_title, role FROM contact_person WHERE contact_id = $1 ORDER BY is_default DESC, position LIMIT 1', [id])).rows;
  return {
    displayName: c.display_name,
    firstName: c.first_name,
    lastName: c.last_name,
    companyName: c.company_name,
    website: c.website,
    organizationId: c.organization_id,
    photo: c.photo_file_id,
    logo: c.logo_file_id ?? c.photo_file_id,
    channels: await channels('contact_channel', 'contact_id', id),
    persons: await Promise.all(persons.map(async (p) => ({ isDefault: p.is_default, firstName: p.first_name, lastName: p.last_name, jobTitle: p.job_title, role: p.role, channels: await channels('communication_channel', 'contact_person_id', p.id) }))),
    addresses: (await q.query('SELECT kind, label, street, house_number AS "houseNumber", po_box AS "poBox", postal_code AS "postalCode", city, country_code AS "countryCode" FROM address WHERE contact_id = $1 ORDER BY position', [id])).rows,
  };
}

/** Angaben aus dem eigenen Kontakt und der Firma: Organisation des Kontakts, sonst die eigene Firma */
async function dataOf(q: Queryable, userId: string, contactId: string): Promise<{ data: CardData; photoFileId: string | null; logoFileId: string | null; logo: Logo | null }> {
  const u = (await q.query('SELECT coalesce(mail_address, email::text) AS email FROM app_user WHERE id = $1', [userId])).rows[0];
  const self = await source(q, contactId);
  const f = (
    await q.query(
      `SELECT id FROM contact WHERE deleted_at IS NULL AND (id = $1 OR (is_own_company AND kind = 'organization')) ORDER BY (id = $1) DESC NULLS LAST LIMIT 1`,
      [self.organizationId],
    )
  ).rows[0];
  const firm = f ? await source(q, f.id) : null;
  const logo = firm?.logo ? (((await q.query("SELECT storage_key, mime_type FROM file WHERE id = $1 AND deleted_at IS NULL AND mime_type IN ('image/png','image/jpeg','image/webp','image/gif','image/avif')", [firm.logo])).rows[0] as Logo | undefined) ?? null) : null;
  return { data: cardData({ email: u?.email ?? '' }, self, firm, { photo: !!self.photo, logo: !!logo }), photoFileId: self.photo, logoFileId: logo ? firm!.logo : null, logo };
}

/** Benutzer, dem der Kontakt gehört, wenn die Person ihn sehen und seine Karte bedienen darf */
async function ownerOf(q: Queryable, actor: Actor, contactId: string): Promise<string | null> {
  requirePerm(actor, 'contacts.read');
  if (!UUID_RE.test(contactId)) throw new ApiError('not_found', 'Kontakt nicht gefunden.');
  const admin = actor.user.role === 'admin';
  const c = (await q.query('SELECT s.user_id FROM contact c LEFT JOIN user_self_contact s ON s.contact_id = c.id WHERE c.id = $1 AND c.deleted_at IS NULL AND book_visible(c.address_book_id, $2::uuid, $3)', [contactId, actor.user.id, admin])).rows[0];
  if (!c) throw new ApiError('not_found', 'Kontakt nicht gefunden.');
  return c.user_id && (admin || c.user_id === actor.user.id) ? c.user_id : null;
}

/**
 * Name in der Adresse /user/<Name>: folgt dem Anzeigenamen des Kontakts. Einmal vergebene Namen bleiben der Person, auch
 * nach einer Umbenennung; bei gleichen Anzeigenamen erhält die nächste Person name-2, name-3 …
 */
async function nameOf(q: Queryable, userId: string, contactId: string): Promise<string> {
  const c = (await q.query('SELECT display_name, first_name, last_name FROM contact WHERE id = $1', [contactId])).rows[0];
  const base = cardNameBase({ displayName: c.display_name, firstName: c.first_name, lastName: c.last_name });
  const own = (await q.query("SELECT name FROM business_card_name WHERE user_id = $1 AND (name = $2 OR name ~ ('^' || $2 || '-[0-9]+$')) ORDER BY (name = $2) DESC, created_at LIMIT 1", [userId, base])).rows[0];
  if (own) return own.name;
  for (let i = 1; ; i++) {
    const name = i === 1 ? base : `${base}-${i}`;
    if ((await q.query('INSERT INTO business_card_name (name, user_id) VALUES ($1, $2) ON CONFLICT (name) DO NOTHING', [name, userId])).rowCount) return name;
  }
}

async function cardOf(q: Queryable, config: AppDeps['config'], userId: string, contactId: string): Promise<BusinessCard> {
  const { data, photoFileId, logoFileId } = await dataOf(q, userId, contactId);
  const r = (await q.query('SELECT * FROM business_card WHERE user_id = $1', [userId])).rows[0] as Row | undefined;
  // anderer Kontakt als beim letzten Speichern: neuer Vorschlag, ausgeschaltet, unter derselben Adresse
  const saved = r?.contact_id === contactId;
  const { enabled, slug, shown, color, center } = r && saved ? r : newBusinessCard(data, r?.slug);
  return { enabled, slug, shown, color, center, saved, data, baseUrl: cardBaseUrl(config), url: `${config.publicOrigin}/user/${await nameOf(q, userId, contactId)}`, photoFileId, logoFileId, photoCurrent: !saved || r!.photo_file_id === photoFileId, version: r?.version ?? 0 };
}

/* ------------------------------------------------------------------------------- Bremse gegen Erraten */
const misses = new Map<string, number[]>();
const WINDOW = 15 * 60_000;
/** zufällige Adressen; Namen sind erratbar, darum dort weniger Versuche */
const MAX_MISSES = 60;
const MAX_NAME_MISSES = 20;
const recent = (ip: string) => (misses.get(ip) ?? []).filter((t) => Date.now() - t < WINDOW);
/* ------------------------------------------------------------------------------- Versand per E-Mail */
const sent = new Map<string, number[]>();
const MAIL_WINDOW = 60 * 60_000;
export const MAX_CARD_MAILS = 20;
/** nur Tests: Versand ersetzen */
export const cardHooks: { transport?: (cfg: SmtpConfig, msg: MailMessage) => Promise<{ messageId: string }> } = {};
export const resetCardThrottle = () => (misses.clear(), sent.clear());

/** eingeschaltete Karte eines aktiven Benutzers, solange sein eigener Kontakt besteht */
const LIVE = `SELECT b.* FROM business_card b
  JOIN app_user u ON u.id = b.user_id AND u.active
  JOIN user_self_contact s ON s.user_id = b.user_id AND s.contact_id = b.contact_id
  JOIN contact c ON c.id = b.contact_id AND c.deleted_at IS NULL
 WHERE b.enabled AND `;

const viewOf = (data: CardData, row: Row): CardView => {
  const v = cardView(data, row);
  return { ...v, photo: v.photo && !!row.photo };
};
const vcardOf = (view: CardView, row: Row) => Buffer.from(cardVCard(view, { uid: `cmx-${row.user_id}`, photo: row.photo?.toString('base64'), rev: new Date(row.updated_at).toISOString().replace(/\.\d{3}/, '') }), 'utf8');

export function registerBusinessCardRoutes(r: Router, { db, config }: AppDeps): void {
  r.get('/api/v1/contacts/:id/business-card', async (req) => {
    const id = req.params.id!;
    const owner = await ownerOf(db, actorOf(req), id);
    return { card: owner ? await cardOf(db, config, owner, id) : null };
  });

  r.put('/api/v1/contacts/:id/business-card', async (req) => {
    const actor = actorOf(req);
    const id = req.params.id!;
    const b = (await req.body()) as BusinessCardInput & { version?: number };
    const issues = businessCardIssues(b);
    if (issues.length) throw new ApiError('validation', issues[0]!.message, issues);
    const photo = b.photo ? Buffer.from(b.photo, 'base64') : null;
    if (photo && (photo.length > CARD_PHOTO_MAX_BYTES || photo[0] !== 0xff || photo[1] !== 0xd8 || photo[2] !== 0xff)) throw new ApiError('validation', 'Das Bild ist ungültig oder zu gross.', [{ field: 'photo', message: 'Das Bild ist ungültig oder zu gross.' }]);
    return withTx(db, async (tx) => {
      const owner = await ownerOf(tx, actor, id);
      if (!owner) throw new ApiError('forbidden', 'Die Visitenkarte gehört einer anderen Person.');
      const old = (await tx.query('SELECT enabled, slug, version, contact_id FROM business_card WHERE user_id = $1 FOR UPDATE', [owner])).rows[0] as Pick<Row, 'enabled' | 'slug' | 'version' | 'contact_id'> | undefined;
      if ((old?.version ?? 0) !== b.version) throw new ApiError('conflict', 'Die Visitenkarte wurde inzwischen geändert. Bitte neu laden.');
      if ((await tx.query('SELECT 1 FROM business_card WHERE slug = $1 AND user_id <> $2', [b.slug, owner])).rowCount) throw new ApiError('validation', 'Diese Adresse ist schon vergeben.', [{ field: 'slug', message: 'Diese Adresse ist schon vergeben.' }]);
      const { photoFileId } = await dataOf(tx, owner, id);
      const cols = ['contact_id', 'enabled', 'slug', 'shown', 'color', 'center', 'photo', 'photo_file_id'];
      await tx.query(
        `INSERT INTO business_card (user_id, ${cols.join(', ')}) VALUES ($1, ${cols.map((_, i) => `$${i + 2}`).join(', ')})
         ON CONFLICT (user_id) DO UPDATE SET ${cols.map((c) => `${c} = EXCLUDED.${c}`).join(', ')}, version = business_card.version + 1, updated_at = now()`,
        [owner, id, b.enabled, b.slug, [...new Set(b.shown)], b.color.toLowerCase(), b.center, photo, photo ? photoFileId : null],
      );
      const was = !!old?.enabled && old.contact_id === id;
      const what = [was !== b.enabled ? (b.enabled ? 'öffentlich eingeschaltet' : 'ausgeschaltet') : '', old && old.slug !== b.slug ? 'neuer Link, der bisherige gilt nicht mehr' : ''].filter(Boolean);
      await audit(tx, actor, 'contact', id, 'update', `Visitenkarte ${what.join(', ') || 'geändert'}`);
      return cardOf(tx, config, owner, id);
    });
  });

  r.post('/api/v1/contacts/:id/business-card/send', async (req) => {
    const actor = actorOf(req);
    const id = req.params.id!;
    const b = await req.body();
    const to = isRecord(b) && typeof b.to === 'string' ? b.to.trim() : '';
    const issues = cardMailIssues(to);
    if (issues.length) throw new ApiError('validation', issues[0]!.message, issues);
    const owner = await ownerOf(db, actor, id);
    if (!owner) throw new ApiError('forbidden', 'Die Visitenkarte gehört einer anderen Person.');
    const row = (await db.query(`${LIVE} b.user_id = $1 AND b.contact_id = $2`, [owner, id])).rows[0] as Row | undefined;
    if (!row) throw new ApiError('validation', 'Die Visitenkarte ist nicht öffentlich.');
    const s = (await db.query('SELECT * FROM mail_settings WHERE user_id = $1', [actor.user.id])).rows[0];
    if (!s || !s.smtp_host || !s.from_address) throw new ApiError('validation', 'Zuerst den persönlichen E-Mail-Versand einrichten (Einstellungen → Belege).');
    if (!actor.keys?.available) throw new ApiError('unavailable', 'Verschlüsselung ist nicht konfiguriert (CMX_INSTANCE_KEY).');
    const password = s.smtp_password ? decField(await actor.keys.userKey(db, actor.user.id), 'mail_settings', 'smtp_password', actor.user.id, s.smtp_password) : '';
    const { data } = await dataOf(db, owner, id);
    const view = viewOf(data, row);
    const url = `${config.publicOrigin}/user/${await nameOf(db, owner, id)}`;
    const sender = s.from_name || actor.user.displayName;
    // Bremse erst unmittelbar vor dem Versand, ohne Wartezeit dazwischen: auch gleichzeitige Aufträge zählen
    const list = (sent.get(actor.user.id) ?? []).filter((t) => Date.now() - t < MAIL_WINDOW);
    if (list.length >= MAX_CARD_MAILS) throw new ApiError('validation', `Höchstens ${MAX_CARD_MAILS} Visitenkarten pro Stunde. Bitte später erneut versuchen.`);
    sent.set(actor.user.id, [...list, Date.now()]);
    try {
      await (cardHooks.transport ?? sendMail)(
        { host: s.smtp_host, port: s.smtp_port, tls: s.smtp_tls, user: s.smtp_user, password },
        {
          from: { address: s.from_address, name: sender },
          to,
          ...cardMail(view, { url, own: owner === actor.user.id, sender }),
          attachments: [{ name: `${cardName(view).replace(/[\\/:*?"<>|\r\n]+/g, ' ') || 'Kontakt'}.vcf`, mime: 'text/vcard', content: vcardOf(view, row) }],
        },
      );
    } catch (e) {
      if (e instanceof SmtpError && e.phase === 'after_data') throw new ApiError('unavailable', 'Unklar, ob die E-Mail angekommen ist. Bitte zuerst nachfragen, bevor du sie noch einmal sendest.');
      throw new ApiError('unavailable', `Das Postfach hat die E-Mail nicht angenommen: ${((e as Error).message || 'Versand fehlgeschlagen').slice(0, 200)}`);
    }
    await audit(db, actor, 'contact', id, 'export', `Visitenkarte per E-Mail an ${to}`);
  });

  /* ------------------------------------------------------------ öffentlich */
  const ROBOTS = { 'X-Robots-Tag': 'noindex, nofollow, noarchive' };
  const PAGE = { ...ROBOTS, 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" };
  /** Karte zur Adresse; viele Fehlversuche je IP sperren (15 Minuten), Treffer sind nicht begrenzt (viele Gäste im selben WLAN) */
  const find = async (req: Req) => {
    const ip = req.ip ?? '-';
    const list = recent(ip);
    const byName = req.params.name !== undefined;
    if (list.length >= (byName ? MAX_NAME_MISSES : MAX_MISSES)) return null;
    // von Hand getippt geht auch „Jürg.Müller“
    const slug = byName ? cardNameSlug(req.params.name!) : (req.params.slug ?? '').toLowerCase();
    const row = (byName ? CARD_NAME_RE : CARD_SLUG_RE).test(slug)
      ? ((await db.query(LIVE + (byName ? 'b.user_id = (SELECT user_id FROM business_card_name WHERE name = $1)' : 'b.slug = $1'), [slug])).rows[0] as Row | undefined)
      : undefined;
    if (!row) {
      if (misses.size > 5000) misses.clear();
      misses.set(ip, [...list, Date.now()]);
      return null;
    }
    const { data, logo } = await dataOf(db, row.user_id, row.contact_id);
    return { slug, row, view: viewOf(data, row), logo };
  };
  const gone = () => new RawResponse(404, PAGE, cardGoneHtml());

  for (const base of ['/user/:name', '/api/v1/card/:slug']) {
    r.get(base, async (req) => {
      const c = await find(req);
      // relative Adressen: gelten unter /user/<Name>, karte.<Domain>/<Adresse> und direkt an der API; v hält das Bild nach Änderungen frisch
      return c ? new RawResponse(200, PAGE, cardPageHtml(c.view, { photo: `${c.slug}/foto?v=${c.row.version}`, logo: `${c.slug}/logo`, vcf: `${c.slug}/kontakt.vcf` })) : gone();
    }, { public: true });
    r.get(`${base}/foto`, async (req) => {
      const c = await find(req);
      return c?.view.photo ? new RawResponse(200, { ...ROBOTS, 'Content-Type': 'image/jpeg', 'Content-Length': String(c.row.photo!.length) }, c.row.photo) : gone();
    }, { public: true });
    r.get(`${base}/logo`, async (req) => {
      const c = await find(req);
      if (!c?.view.logo || !c.logo) return gone();
      const path = objectPath(config.storageDir, c.logo.storage_key);
      const st = await stat(path).catch(() => null);
      return st ? new RawResponse(200, { ...ROBOTS, 'Content-Type': c.logo.mime_type, 'Content-Length': String(st.size) }, createReadStream(path)) : gone();
    }, { public: true });
    r.get(`${base}/kontakt.vcf`, async (req) => {
      const c = await find(req);
      if (!c) return gone();
      const body = vcardOf(c.view, c.row);
      // inline: das iPhone zeigt den Kontakt sofort zum Sichern an, Android lädt ihn und öffnet die Kontakte-App
      return new RawResponse(200, { ...ROBOTS, 'Content-Type': 'text/vcard; charset=utf-8', 'Content-Length': String(body.length), 'Content-Disposition': `inline; filename="kontakt.vcf"; filename*=UTF-8''${encodeURIComponent(cardName(c.view))}.vcf` }, body);
    }, { public: true });
  }
}
