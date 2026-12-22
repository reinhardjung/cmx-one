/**
 * Digitale Visitenkarte (22.12.2026, Reiny, Regel 116).
 * - /api/v1/business-card: eigene Karte lesen und speichern (jede angemeldete Person, nur die eigene)
 * - /api/v1/business-cards: öffentliche Karten der anderen, abschalten (nur Administration)
 * - /api/v1/card/<Adresse>[/foto|/logo|/kontakt.vcf]: öffentlich ohne Anmeldung, nur lesend. karte.<Domain> gibt genau
 *   diese vier Wege weiter (deploy/services/karte). Nur eingeschaltete Karten aktiver Benutzer, sonst 404.
 */
import {
  ApiError, businessCardIssues, CARD_PHOTO_MAX_BYTES, CARD_TEXT_FIELDS, cardDefaults, cardGoneHtml, cardName, cardPageHtml, CARD_SLUG_RE, cardVCard, cardView, newBusinessCard, storedCardValue,
  type BusinessCard, type BusinessCardInput, type CardCenter, type CardCompanySource, type CardLink, type CardPart, type CardSource, type CardTextField, type CardValues, type TeamCard,
} from '@cmx/contracts';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { actorOf, type AppDeps } from '../app';
import { audit } from '../audit';
import { withTx, type Queryable } from '../db/pool';
import { UUID_RE } from '../engine/values';
import { RawResponse, type Req, type Router } from '../http/http';
import { objectPath } from './files';

const COLUMN: Record<CardTextField, string> = { firstName: 'first_name', lastName: 'last_name', jobTitle: 'job_title', company: 'company', phone: 'phone', mobile: 'mobile', email: 'email', website: 'website', street: 'street', postalCode: 'postal_code', city: 'city', countryCode: 'country_code' };
type Row = Record<string, unknown> & { user_id: string; slug: string; enabled: boolean; hidden: CardPart[]; color: string; center: CardCenter; photo: Buffer | null; version: number; updated_at: Date };

export const cardBaseUrl = (config: AppDeps['config']) => (config.cardOrigin ? `${config.cardOrigin}/` : `${config.publicOrigin}/api/v1/card/`);

/** Vorgaben und Bilder aus „Das bin ich“, Benutzerkonto und eigener Firma */
async function sources(q: Queryable, userId: string) {
  const u = (await q.query('SELECT display_name, coalesce(mail_address, email::text) AS email FROM app_user WHERE id = $1', [userId])).rows[0];
  if (!u) throw new ApiError('not_found', 'Benutzer nicht gefunden.');
  const channels = async (table: string, fk: string, id: string) => (await q.query(`SELECT type, value, is_default AS "isDefault", label FROM ${table} WHERE ${fk} = $1 ORDER BY position`, [id])).rows;
  const c = (await q.query('SELECT c.id, c.first_name, c.last_name, c.photo_file_id FROM user_self_contact s JOIN contact c ON c.id = s.contact_id AND c.deleted_at IS NULL WHERE s.user_id = $1', [userId])).rows[0];
  let self: CardSource | null = null;
  if (c) {
    const p = (await q.query('SELECT id, first_name, last_name, job_title FROM contact_person WHERE contact_id = $1 ORDER BY is_default DESC, position LIMIT 1', [c.id])).rows[0];
    self = {
      firstName: c.first_name,
      lastName: c.last_name,
      channels: await channels('contact_channel', 'contact_id', c.id),
      persons: p ? [{ isDefault: true, firstName: p.first_name, lastName: p.last_name, jobTitle: p.job_title, channels: await channels('communication_channel', 'contact_person_id', p.id) }] : [],
    };
  }
  const o = (await q.query(`SELECT id, company_name, display_name, website, coalesce(logo_file_id, photo_file_id) AS logo FROM contact WHERE is_own_company AND kind = 'organization' AND deleted_at IS NULL LIMIT 1`)).rows[0];
  const own: CardCompanySource | null = o
    ? {
        companyName: o.company_name,
        displayName: o.display_name,
        website: o.website,
        channels: await channels('contact_channel', 'contact_id', o.id),
        addresses: (await q.query('SELECT kind, is_default AS "isDefault", street, house_number AS "houseNumber", po_box AS "poBox", postal_code AS "postalCode", city, country_code AS "countryCode" FROM address WHERE contact_id = $1 ORDER BY position', [o.id])).rows,
      }
    : null;
  return { defaults: cardDefaults({ displayName: u.display_name, email: u.email }, self, own), contactPhotoFileId: (c?.photo_file_id as string | null) ?? null, logoFileId: (o?.logo as string | null) ?? null };
}

const linksOf = async (q: Queryable, userId: string) => (await q.query('SELECT kind, url FROM business_card_link WHERE user_id = $1 ORDER BY position', [userId])).rows as CardLink[];
const valuesOf = (r: Row, defaults: CardValues) => Object.fromEntries(CARD_TEXT_FIELDS.map((f) => [f, (r[COLUMN[f]] as string | null) ?? defaults[f]])) as CardValues;

async function ownCard(q: Queryable, config: AppDeps['config'], userId: string): Promise<BusinessCard> {
  const s = await sources(q, userId);
  const r = (await q.query('SELECT * FROM business_card WHERE user_id = $1', [userId])).rows[0] as Row | undefined;
  const input: BusinessCardInput = r
    ? { enabled: r.enabled, slug: r.slug, values: valuesOf(r, s.defaults), hidden: r.hidden, links: await linksOf(q, userId), color: r.color, center: r.center, photo: r.photo?.toString('base64') ?? null }
    : newBusinessCard(s.defaults);
  return { ...input, ...s, saved: !!r, baseUrl: cardBaseUrl(config), version: r?.version ?? 0 };
}

/* ------------------------------------------------------------------------------- Bremse gegen Erraten */
const misses = new Map<string, number[]>();
const WINDOW = 15 * 60_000;
const recent = (ip: string) => (misses.get(ip) ?? []).filter((t) => Date.now() - t < WINDOW);
export const resetCardThrottle = () => misses.clear();

export function registerBusinessCardRoutes(r: Router, { db, config }: AppDeps): void {
  r.get('/api/v1/business-card', async (req) => ownCard(db, config, actorOf(req).user.id));

  r.put('/api/v1/business-card', async (req) => {
    const actor = actorOf(req);
    const b = (await req.body()) as BusinessCardInput & { version?: number };
    const issues = businessCardIssues(b);
    if (issues.length) throw new ApiError('validation', issues[0]!.message, issues);
    const photo = b.photo ? Buffer.from(b.photo, 'base64') : null;
    if (photo && (photo.length > CARD_PHOTO_MAX_BYTES || photo[0] !== 0xff || photo[1] !== 0xd8 || photo[2] !== 0xff)) throw new ApiError('validation', 'Das Bild ist ungültig oder zu gross.', [{ field: 'photo', message: 'Das Bild ist ungültig oder zu gross.' }]);
    const me = actor.user.id;
    return withTx(db, async (tx) => {
      const { defaults } = await sources(tx, me);
      const old = (await tx.query('SELECT enabled, slug, version FROM business_card WHERE user_id = $1 FOR UPDATE', [me])).rows[0] as Pick<Row, 'enabled' | 'slug' | 'version'> | undefined;
      if ((old?.version ?? 0) !== b.version) throw new ApiError('conflict', 'Die Visitenkarte wurde inzwischen geändert. Bitte neu laden.');
      if ((await tx.query('SELECT 1 FROM business_card WHERE slug = $1 AND user_id <> $2', [b.slug, me])).rowCount) throw new ApiError('validation', 'Diese Adresse ist schon vergeben.', [{ field: 'slug', message: 'Diese Adresse ist schon vergeben.' }]);
      const cols = ['enabled', 'slug', 'hidden', 'color', 'center', 'photo', ...CARD_TEXT_FIELDS.map((f) => COLUMN[f])];
      const vals = [b.enabled, b.slug, [...new Set(b.hidden)], b.color.toLowerCase(), b.center, photo, ...CARD_TEXT_FIELDS.map((f) => storedCardValue(b.values[f], defaults[f]))];
      await tx.query(
        `INSERT INTO business_card (user_id, ${cols.join(', ')}) VALUES ($1, ${cols.map((_, i) => `$${i + 2}`).join(', ')})
         ON CONFLICT (user_id) DO UPDATE SET ${cols.map((c) => `${c} = EXCLUDED.${c}`).join(', ')}, version = business_card.version + 1, updated_at = now()`,
        [me, ...vals],
      );
      await tx.query('DELETE FROM business_card_link WHERE user_id = $1', [me]);
      for (const [i, l] of b.links.entries()) await tx.query('INSERT INTO business_card_link (user_id, position, kind, url) VALUES ($1, $2, $3, $4)', [me, i, l.kind, l.url.trim()]);
      const what = [(old?.enabled ?? false) !== b.enabled ? (b.enabled ? 'öffentlich eingeschaltet' : 'ausgeschaltet') : '', old && old.slug !== b.slug ? 'neuer Link, der bisherige gilt nicht mehr' : ''].filter(Boolean);
      await audit(tx, actor, 'business_card', me, old ? 'update' : 'create', `Visitenkarte ${what.join(', ') || (old ? 'geändert' : 'angelegt')}`);
      return ownCard(tx, config, me);
    });
  });

  const admin = (req: Req) => {
    const a = actorOf(req);
    if (a.user.role !== 'admin') throw new ApiError('forbidden', 'Nur für die Administration.');
    return a;
  };
  r.get('/api/v1/business-cards', async (req): Promise<TeamCard[]> => {
    const a = admin(req);
    const rows = (await db.query('SELECT b.user_id, u.display_name, b.slug FROM business_card b JOIN app_user u ON u.id = b.user_id AND u.active WHERE b.enabled AND b.user_id <> $1 ORDER BY u.display_name', [a.user.id])).rows;
    return rows.map((x) => ({ userId: x.user_id, name: x.display_name, url: cardBaseUrl(config) + x.slug }));
  });
  r.post('/api/v1/business-cards/:id/disable', async (req) => {
    const a = admin(req);
    const id = req.params.id!;
    if (!UUID_RE.test(id)) throw new ApiError('not_found', 'Visitenkarte nicht gefunden.');
    await withTx(db, async (tx) => {
      const u = (await tx.query('UPDATE business_card b SET enabled = false, version = version + 1, updated_at = now() FROM app_user u WHERE u.id = b.user_id AND b.user_id = $1 RETURNING u.display_name', [id])).rows[0];
      if (!u) throw new ApiError('not_found', 'Visitenkarte nicht gefunden.');
      await audit(tx, a, 'business_card', id, 'update', `Visitenkarte von ${u.display_name} durch die Administration ausgeschaltet`);
    });
  });

  /* ------------------------------------------------------------ öffentlich */
  const ROBOTS = { 'X-Robots-Tag': 'noindex, nofollow, noarchive' };
  const PAGE = { ...ROBOTS, 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" };
  /** eingeschaltete Karte zur Adresse; viele Fehlversuche je IP sperren (15 Minuten), Treffer sind nicht begrenzt (viele Gäste im selben WLAN) */
  const find = async (req: Req) => {
    const ip = req.ip ?? '-';
    const list = recent(ip);
    if (list.length >= 60) return null;
    const slug = (req.params.slug ?? '').toLowerCase();
    const row = CARD_SLUG_RE.test(slug) ? ((await db.query('SELECT b.* FROM business_card b JOIN app_user u ON u.id = b.user_id AND u.active WHERE b.slug = $1 AND b.enabled', [slug])).rows[0] as Row | undefined) : undefined;
    if (!row) {
      if (misses.size > 5000) misses.clear();
      misses.set(ip, [...list, Date.now()]);
      return null;
    }
    const s = await sources(db, row.user_id);
    const logo = s.logoFileId ? ((await db.query("SELECT storage_key, mime_type, size_bytes FROM file WHERE id = $1 AND deleted_at IS NULL AND mime_type IN ('image/png','image/jpeg','image/webp','image/gif','image/avif')", [s.logoFileId])).rows[0] ?? null) : null;
    const view = cardView({ values: valuesOf(row, s.defaults), hidden: row.hidden, links: await linksOf(db, row.user_id), color: row.color }, { photo: !!row.photo, logo: !!logo });
    return { slug, row, view, logo };
  };
  const gone = () => new RawResponse(404, PAGE, cardGoneHtml());

  r.get('/api/v1/card/:slug', async (req) => {
    const c = await find(req);
    // relative Adressen: gelten unter karte.<Domain>/<Adresse> ebenso wie direkt an der API; v hält das Bild nach Änderungen frisch
    return c ? new RawResponse(200, PAGE, cardPageHtml(c.view, { photo: `${c.slug}/foto?v=${c.row.version}`, logo: `${c.slug}/logo`, vcf: `${c.slug}/kontakt.vcf` })) : gone();
  }, { public: true });
  r.get('/api/v1/card/:slug/foto', async (req) => {
    const c = await find(req);
    return c?.view.photo ? new RawResponse(200, { ...ROBOTS, 'Content-Type': 'image/jpeg', 'Content-Length': String(c.row.photo!.length) }, c.row.photo) : gone();
  }, { public: true });
  r.get('/api/v1/card/:slug/logo', async (req) => {
    const c = await find(req);
    if (!c?.view.logo) return gone();
    const path = objectPath(config.storageDir, c.logo.storage_key as string);
    const st = await stat(path).catch(() => null);
    return st ? new RawResponse(200, { ...ROBOTS, 'Content-Type': c.logo.mime_type as string, 'Content-Length': String(st.size) }, createReadStream(path)) : gone();
  }, { public: true });
  r.get('/api/v1/card/:slug/kontakt.vcf', async (req) => {
    const c = await find(req);
    if (!c) return gone();
    const body = Buffer.from(cardVCard(c.view, { uid: `cmx-${c.row.user_id}`, photo: c.row.photo?.toString('base64'), rev: new Date(c.row.updated_at).toISOString().replace(/\.\d{3}/, '') }), 'utf8');
    // inline: das iPhone zeigt den Kontakt sofort zum Sichern an, Android lädt ihn und öffnet die Kontakte-App
    return new RawResponse(200, { ...ROBOTS, 'Content-Type': 'text/vcard; charset=utf-8', 'Content-Length': String(body.length), 'Content-Disposition': `inline; filename="kontakt.vcf"; filename*=UTF-8''${encodeURIComponent(cardName(c.view.values))}.vcf` }, body);
  }, { public: true });
}
