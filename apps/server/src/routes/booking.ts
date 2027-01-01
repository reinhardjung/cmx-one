/**
 * Terminbuchung durch Kunden (1.1.2027, Reiny, Regel 190):
 * - GET/PUT /api/v1/booking/settings: eigene buchbare Zeiten und weitere Kalender (Einstellungen → Kalender)
 * - GET /api/v1/booking/people: Benutzer mit Zuschlag und ob sie buchbare Zeiten haben; PUT /api/v1/booking/surcharges
 * - /termin/<Code> mit /logo: öffentliche Terminwahl, auch bei aktiver NetBird-Sperre (deploy/Caddyfile gibt genau diese Wege
 *   weiter, ohne Protokoll). <Code> ist die Kennung einer Buchung oder, bei Artikeln „auch ohne Kauf“, die Artikelnummer.
 * Belegte Zeiten fehlen einfach; die Seite verrät nie, warum. Schutz der offenen Buchung wie bei „Hilfe anfordern“ (Regel 148).
 */
import {
  ApiError, ARTICLE_CODE_RE, BOOKING_DEFAULTS, BOOKING_EMBED_SCRIPT, BOOKING_INPUT_MAX, BOOKING_TOKEN_RE, bookingAnyone, bookingCalendarUrl, bookingMessageHtml, bookingPageHtml, bookingSettingsIssues, DEFAULT_ADDRESS_BOOK_ID, emptyContactInput, isEmail, parseSurcharge, zoneDay, zoneTime,
  type BookingContactInput, type BookingPageOptions, type BookingPageView, type BookingSettings, type BookingSettingsInput,
} from '@cmx/contracts';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { actorOf, type AppDeps } from '../app';
import { audit } from '../audit';
import { encField, KeyRing } from '../auth/keys';
import { BOOKABLE_SQL, bookingByToken, bookingNow, bookingPeople, bookingVariants, bookSlot, cancelSlot, canMove, leadHoursOf, freeOf, hostsFor, joinUrlOf, newRoom, NotBookable, readCalendar, refreshHost, slotsOf, SlotTaken, type Booking } from '../booking/core';
import { companyName } from '../booking/mail';
import { runCalendarSync } from '../dav/calendar-sync';
import { withTx, type Queryable, type Tx } from '../db/pool';
import { requirePerm, saveRecordTx } from '../engine/repo';
import { isRecord, UUID_RE } from '../engine/values';
import { contacts } from '../entities';
import { RawResponse, readBody, type Req, type Router } from '../http/http';
import { helpStamp, stampAge } from './article-pages';
import { objectPath } from './files';
import { systemActor } from './payrexx';

/* ------------------------------------------------------------------------------- Bremsen (nur im Arbeitsspeicher) */
const WINDOW = 10 * 60_000;
const MIN_FILL_MS = 3000;
const MAX_FILL_MS = 24 * 3600_000;
/** kommende Termine je E-Mail-Adresse über den offenen Link */
const MAX_OPEN = 3;
const hits = new Map<string, number[]>();
function allow(key: string, max: number): boolean {
  const now = Date.now();
  if (hits.size > 5000) for (const [k, v] of hits) if (!v.some((t) => now - t < WINDOW)) hits.delete(k);
  const at = (hits.get(key) ?? []).filter((t) => now - t < WINDOW);
  if (at.length >= max) return false;
  hits.set(key, [...at, now]);
  return true;
}
const PERSON_RE = /^(egal|[0-9a-f-]{36})$/;
const START_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
export const resetBookingLimits = () => hits.clear();

const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
async function settingsOf(q: Queryable, userId: string): Promise<BookingSettings> {
  const s = (await q.query('SELECT enabled, lead_hours FROM booking_settings WHERE user_id = $1', [userId])).rows[0];
  if (!s) return structuredClone(BOOKING_DEFAULTS);
  return {
    enabled: s.enabled,
    leadHours: s.lead_hours,
    hours: (await q.query(`SELECT day::int, to_char(start_time, 'HH24:MI') AS start, to_char(end_time, 'HH24:MI') AS "end" FROM booking_hours WHERE user_id = $1 ORDER BY day, start_time`, [userId])).rows,
    calendars: (await q.query('SELECT id::text, label, host, last_success_at, error FROM booking_calendar WHERE user_id = $1 ORDER BY position', [userId])).rows.map((c) => ({ id: c.id, label: c.label, host: c.host, lastSuccessAt: iso(c.last_success_at), error: c.error })),
  };
}
function readSettings(b: unknown): BookingSettingsInput {
  if (!isRecord(b) || !Array.isArray(b.hours) || !Array.isArray(b.calendars)) throw new ApiError('validation', 'Einstellungen erwartet.');
  return {
    enabled: b.enabled === true,
    leadHours: Number(b.leadHours),
    hours: b.hours.filter(isRecord).map((h) => ({ day: Number(h.day), start: String(h.start ?? ''), end: String(h.end ?? '') })),
    calendars: b.calendars.filter(isRecord).map((c) => ({ id: typeof c.id === 'string' && UUID_RE.test(c.id) ? c.id.toLowerCase() : null, label: String(c.label ?? '').trim(), ...(typeof c.url === 'string' ? { url: c.url } : {}) })),
  };
}

const HEAD = { 'X-Robots-Tag': 'noindex, nofollow, noarchive', 'Cache-Control': 'private, no-store' };
const scriptHash = createHash('sha256').update(BOOKING_EMBED_SCRIPT).digest('base64');

export function registerBookingRoutes(r: Router, { db, config, log = () => undefined }: AppDeps): void {
  const keys = new KeyRing(config.instanceKey);

  /* ----------------------------------------------------------------------------- Einstellungen */
  r.get('/api/v1/booking/settings', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'tasks.read');
    return settingsOf(db, actor.user.id);
  });
  r.get('/api/v1/booking/people', async (req) => {
    requirePerm(actorOf(req), 'articles.read');
    return bookingPeople(db, null);
  });
  r.put('/api/v1/booking/surcharges', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'settings.manage');
    const body = await req.body();
    if (!Array.isArray(body) || body.length > 1000 || !body.every((x) => isRecord(x) && UUID_RE.test(String(x.userId)) && typeof x.surcharge === 'string')) throw new ApiError('validation', 'Zuschläge erwartet.');
    const list = (body as { userId: string; surcharge: string }[]).map((x) => ({ id: x.userId.toLowerCase(), value: parseSurcharge(x.surcharge) }));
    const bad = list.filter((x) => x.value === undefined);
    if (bad.length) throw new ApiError('validation', 'Bitte Eingaben prüfen.', bad.map((x) => ({ field: `surcharge.${x.id}`, message: 'Zum Beispiel 50% oder 50.' })));
    await withTx(db, async (tx) => {
      for (const { id, value } of list) {
        await tx.query('DELETE FROM booking_surcharge WHERE user_id = $1', [id]);
        if (value) await tx.query(`INSERT INTO booking_surcharge (user_id, ${value.kind}) SELECT id, $2 FROM app_user WHERE id = $1`, [id, value.value]);
      }
      await audit(tx, actor, 'booking_settings', actor.user.id, 'update', 'Zuschläge je Mitarbeiter gespeichert');
    });
    return bookingPeople(db, null);
  });
  r.put('/api/v1/booking/settings', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'tasks.write');
    const me = actor.user.id;
    const input = readSettings(await req.body());
    const errs = bookingSettingsIssues(input);
    if (errs.length) throw new ApiError('validation', 'Bitte Eingaben prüfen.', errs);
    const known = new Set((await db.query('SELECT id::text FROM booking_calendar WHERE user_id = $1', [me])).rows.map((x) => x.id as string));
    if (input.calendars.some((c) => c.id && !known.has(c.id))) throw new ApiError('conflict', 'Die Kalender wurden inzwischen geändert. Bitte neu laden.');
    if (input.calendars.length && !keys.available) throw new ApiError('unavailable', 'Verschlüsselung ist nicht konfiguriert (CMX_INSTANCE_KEY).');
    // neue Adressen gleich lesen: Gespeichert wird nur, was wirklich ein Kalender ist, sonst gälten diese Zeiten als frei
    const read = await Promise.all(
      input.calendars.map(async (c, i) => {
        if (c.url === undefined) return null;
        const url = bookingCalendarUrl(c.url)!;
        try {
          return { url, ics: await readCalendar(url) };
        } catch (e) {
          throw new ApiError('validation', 'Bitte Eingaben prüfen.', [{ field: `calendars.${i}.url`, message: (e as Error).message }]);
        }
      }),
    );
    await withTx(db, async (tx) => {
      await tx.query('INSERT INTO booking_settings (user_id, enabled, lead_hours) VALUES ($1, $2, $3) ON CONFLICT (user_id) DO UPDATE SET enabled = EXCLUDED.enabled, lead_hours = EXCLUDED.lead_hours, updated_at = now()', [me, input.enabled, input.leadHours]);
      await tx.query('DELETE FROM booking_hours WHERE user_id = $1', [me]);
      for (const h of input.hours) await tx.query('INSERT INTO booking_hours (user_id, day, start_time, end_time) VALUES ($1, $2, $3, $4)', [me, h.day, h.start, h.end]);
      const ids = input.calendars.map((c) => c.id ?? randomUUID());
      await tx.query('DELETE FROM booking_calendar WHERE user_id = $1 AND NOT (id = ANY($2::uuid[]))', [me, ids]);
      for (const [i, c] of input.calendars.entries()) {
        const id = ids[i]!;
        const n = read[i];
        if (n) {
          await tx.query(
            `INSERT INTO booking_calendar (id, user_id, position, label, host, url, busy_ics, last_run_at, last_success_at) VALUES ($1, $2, $3, $4, $5, $6, $7, now(), now())
               ON CONFLICT (id) DO UPDATE SET position = EXCLUDED.position, label = EXCLUDED.label, host = EXCLUDED.host, url = EXCLUDED.url, busy_ics = EXCLUDED.busy_ics, last_run_at = now(), last_success_at = now(), error = NULL`,
            [id, me, i, c.label, new URL(n.url).hostname, encField(keys.sharedKey(), 'booking_calendar', 'url', id, n.url), n.ics],
          );
        } else await tx.query('UPDATE booking_calendar SET position = $3, label = $4 WHERE id = $1 AND user_id = $2', [id, me, i, c.label]);
      }
      await audit(tx, actor, 'booking_settings', me, 'update', `Terminbuchung ${input.enabled ? 'eingeschaltet' : 'ausgeschaltet'}, buchbare Zeiten gespeichert`);
    });
    return settingsOf(db, me);
  });

  /* ----------------------------------------------------------------------------- Seite für Kunden */
  const headers = (embed: boolean) => ({
    ...HEAD,
    // Referrer-Policy: mit „no-referrer“ schickt der Browser beim Absenden „Origin: null“ statt der eigenen Adresse
    'Referrer-Policy': 'same-origin',
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Security-Policy': `default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; ${embed ? `script-src 'sha256-${scriptHash}'; ` : ''}base-uri 'none'; form-action 'self'; frame-ancestors ${embed && config.shopOrigin ? config.shopOrigin : "'none'"}`,
  });
  const page = (html: string, embed: boolean, status = 200, more: Record<string, string> = {}) => new RawResponse(status, { ...headers(embed), ...more }, html);
  const gone = (embed: boolean) => page(bookingMessageHtml('Diesen Link gibt es nicht', 'Er ist nicht gültig oder nicht mehr buchbar.', { embed }), embed, 404);

  const logoFile = async () =>
    (
      await db.query(
        `SELECT f.storage_key, f.mime_type FROM contact c JOIN file f ON f.id = coalesce(c.logo_file_id, c.photo_file_id)
          WHERE c.is_own_company AND c.kind = 'organization' AND c.deleted_at IS NULL AND f.deleted_at IS NULL AND f.mime_type IN ('image/png','image/jpeg','image/webp','image/gif','image/avif') LIMIT 1`,
      )
    ).rows[0] as { storage_key: string; mime_type: string } | undefined;

  interface Open {
    id: string;
    code: string;
    title: string;
    booking_minutes: number;
    booking_meet: boolean;
  }
  const find = async (code: string): Promise<{ base: string; booking: Booking | null; article: Open | null } | null> => {
    if (BOOKING_TOKEN_RE.test(code)) {
      const booking = await bookingByToken(db, code);
      return booking && { base: `/termin/${code}`, booking, article: null };
    }
    if (!ARTICLE_CODE_RE.test(code)) return null;
    const article = (
      await db.query(`SELECT a.id::text, k.code, a.title, a.booking_minutes, a.booking_meet FROM article_code k JOIN article a ON a.id = k.article_id WHERE lower(k.code) = lower($1) AND a.active AND a.booking_open AND a.deleted_at IS NULL AND NOT a.archived AND ${BOOKABLE_SQL}`, [code])
    ).rows[0] as Open | undefined;
    return article ? { base: `/termin/${article.code}`, booking: null, article } : null;
  };
  type Found = NonNullable<Awaited<ReturnType<typeof find>>>;

  const render = async (f: Found, o: Pick<BookingPageOptions, 'embed' | 'variant' | 'person' | 'day' | 'month' | 'time' | 'move' | 'cancel' | 'done' | 'error'> & { values?: BookingContactInput }, status = 200): Promise<RawResponse> => {
    const b = f.booking;
    const slots = b ? await slotsOf(db, b.id) : [];
    const minutes = b?.minutes ?? f.article!.booking_minutes;
    const moving = o.move === null ? undefined : slots.find((s) => s.position === o.move);
    const choice = f.article ? await choiceOf(f.article.id, o.variant, o.person) : null;
    const hosts = choice ? choice.hosts : await hostsFor(db, b!, slots);
    const need = !b?.closed && (!!moving || slots.length < (b?.quantity ?? 1));
    const free = await freeOf(db, hosts, minutes, moving?.appointmentId ?? null);
    const lead = b ? await leadHoursOf(db, b.user_id) : 0;
    const movable = (start: string) => hosts.length > 0 && !b?.closed && canMove(start, free.leadHours);
    const view: BookingPageView = {
      title: b?.title ?? [f.article!.title, choice!.variantName].filter(Boolean).join(' – '),
      minutes,
      meet: b?.meet ?? f.article!.booking_meet,
      company: await companyName(db),
      logo: !!(await logoFile()),
      person: choice ? choice.name : b!.person_id || slots.length ? b!.person : '',
      variants: choice?.variants ?? [],
      people: choice?.people ?? [],
      anyone: !!choice?.anyone,
      quantity: b?.closed ? slots.length : (b?.quantity ?? 1),
      slots: slots.map((s) => ({ position: s.position, start: s.start, joinUrl: joinUrlOf(config, b!, s), movable: movable(s.start), cancellable: canMove(s.start, lead), past: Date.parse(s.start) + minutes * 60_000 < bookingNow() })),
    };
    return page(
      bookingPageHtml(view, { base: f.base, embed: o.embed, variant: choice?.variant ?? null, person: choice?.person ?? null, days: need ? free.days : [], day: o.day, month: o.month, time: o.time, move: moving && movable(moving.start) ? moving.position : null, cancel: slots.some((s) => s.position === o.cancel && canMove(s.start, lead)) ? o.cancel : null, contact: b ? null : { stamp: helpStamp(), values: o.values }, done: o.done, error: o.error }),
      o.embed,
      status,
    );
  };
  /** Offener Link: wer zur Wahl steht und wer gewählt ist. Bei nur einer Person gibt es nichts zu wählen. */
  const choiceOf = async (articleId: string, variantId: string | null, wanted: string | null) => {
    const list = await bookingVariants(db, articleId);
    const one = list.length > 1 ? list.find((v) => v.id === variantId) : list[0];
    const variants = list.length > 1 ? list : [];
    const base = { variants, variant: variants.length ? (one?.id ?? null) : null, variantId: one?.id ?? null, variantName: one?.name ?? '' };
    if (variants.length && !one) return { ...base, people: [], anyone: false, person: null, name: '', hosts: [] };
    return { ...base, ...(await personOf(articleId, base.variantId, wanted)) };
  };
  const personOf = async (articleId: string, variantId: string | null, wanted: string | null) => {
    const people = (await bookingPeople(db, articleId, variantId)).filter((p) => p.ready);
    if (people.length < 2) return { people: [], anyone: false, person: null, name: people[0]?.name ?? '', hosts: people.map((p) => p.id) };
    const anyone = bookingAnyone(people);
    const one = people.find((p) => p.id === wanted);
    const any = !one && anyone && wanted === 'egal';
    return { people, anyone, person: one?.id ?? (any ? 'egal' : null), name: one?.name ?? '', hosts: one ? [one.id] : any ? people.filter((p) => !p.surcharge).map((p) => p.id) : [] };
  };
  const position = (v: string | null) => (v && /^\d{1,3}$/.test(v) ? Number(v) : null);

  r.get('/termin/:code', async (req) => {
    const embed = req.query.get('einbetten') === '1';
    const f = await find(req.params.code ?? '');
    if (!f) return gone(embed);
    const pick = (k: string, re: RegExp) => ((v) => (re.test(v) ? v : null))(req.query.get(k) ?? '');
    const done = req.query.get('ok');
    return render(f, { embed, variant: pick('variante', UUID_RE), person: pick('person', PERSON_RE), day: pick('tag', /^\d{4}-\d{2}-\d{2}$/), month: pick('monat', /^\d{4}-(0[1-9]|1[0-2])$/), time: pick('zeit', START_RE), move: position(req.query.get('termin')), cancel: position(req.query.get('absagen')), done: done === 'gebucht' ? 'booked' : done === 'verschoben' ? 'moved' : done === 'abgesagt' ? 'cancelled' : null });
  }, { public: true });

  r.get('/termin/:code/logo', async () => {
    const file = await logoFile();
    const path = file ? objectPath(config.storageDir, file.storage_key) : '';
    const st = file ? await stat(path).catch(() => null) : null;
    if (!file || !st) return gone(false);
    return new RawResponse(200, { ...HEAD, 'X-Content-Type-Options': 'nosniff', 'Content-Type': file.mime_type, 'Content-Length': String(st.size) }, createReadStream(path));
  }, { public: true });

  r.post('/termin/:code', async (req: Req) => {
    const embed = req.query.get('einbetten') === '1';
    const f = await find(req.params.code ?? '');
    if (!f) return gone(embed);
    if (req.raw.headers.origin !== config.publicOrigin) throw new ApiError('forbidden', 'Dieses Formular nimmt nur Anfragen von der eigenen Seite an.');
    if (!String(req.raw.headers['content-type'] ?? '').startsWith('application/x-www-form-urlencoded')) throw new ApiError('validation', 'Formular erwartet.');
    const form = new URLSearchParams((await readBody(req.raw, 32 * 1024)).toString('utf8'));
    const ip = req.ip ?? '-';
    if (!allow(`ip:${ip}`, f.booking ? 30 : 8) || (f.article && !allow('offen', 60))) return page(bookingMessageHtml('Gerade nicht möglich', 'Es kamen viele Anfragen auf einmal. Bitte in einigen Minuten noch einmal versuchen.', { embed }), embed, 429, { 'Retry-After': '600' });
    const start = form.get('start') ?? '';
    const person = ((v) => (PERSON_RE.test(v) ? v : null))(req.query.get('person') ?? '');
    const variant = ((v) => (UUID_RE.test(v) ? v : null))(req.query.get('variante') ?? '');
    const move = f.booking ? position(form.get('termin')) : null;
    const day = START_RE.test(start) && !Number.isNaN(Date.parse(start)) ? zoneDay(start) : null;
    let values: BookingContactInput | undefined;
    const again = (error: string, status = 422) => render(f, { embed, variant, person, day, month: null, time: day && start, move, cancel: null, done: null, error, values }, status);

    const cancel = f.booking ? position(form.get('absagen')) : null;
    if (f.booking && cancel !== null) {
      try {
        await cancelSlot(db, f.booking.id, cancel, systemActor);
      } catch (e) {
        if (e instanceof NotBookable) return again(e.message);
        throw e;
      }
      if (f.booking.user_id) void runCalendarSync(db, keys, f.booking.user_id, log).catch(() => undefined);
      return new RawResponse(303, { ...HEAD, Location: `/termin/${f.booking.token}?ok=abgesagt${embed ? '&einbetten=1' : ''}` }, null);
    }

    if (f.article) {
      const get = (k: keyof BookingContactInput, multi = false) => {
        const v = (form.get(k) ?? '').replace(/\r\n?/g, '\n');
        // eslint-disable-next-line no-control-regex
        return (multi ? v.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '') : v.replace(/[\u0000-\u001f\u007f]/g, ' ')).trim().slice(0, BOOKING_INPUT_MAX[k]);
      };
      values = { name: get('name'), company: get('company'), email: get('email').toLowerCase(), phone: get('phone'), message: get('message', true) };
      const age = stampAge(form.get('_t') ?? '');
      // Falle gefüllt oder zu schnell: nichts anlegen, aber wie Erfolg antworten
      if ((form.get('_falle') ?? '') !== '' || (age !== null && age < MIN_FILL_MS)) return page(bookingMessageHtml('Vielen Dank', 'Die Bestätigung kommt gleich per E-Mail.', { embed }), embed);
      if (age === null || age > MAX_FILL_MS) return again('Die Seite war lange offen. Bitte noch einmal absenden.');
      if (!values.name) return again('Bitte den Namen eintragen.');
      if (!isEmail(values.email)) return again('Bitte eine gültige E-Mail-Adresse eintragen.');
    }
    if (!day) return again('Bitte eine Zeit wählen.');

    const choice = f.article && (await choiceOf(f.article.id, variant, person));
    if (choice?.variants.length && !choice.variant) return again('Bitte zuerst das Angebot wählen.');
    if (choice?.people.length && !choice.person) return again('Bitte wählen, mit wem der Termin stattfinden soll.');
    const hosts = choice ? choice.hosts : await hostsFor(db, f.booking!, await slotsOf(db, f.booking!.id));
    await Promise.all(hosts.map((h) => refreshHost(db, keys, h)));
    let b: Booking;
    try {
      b = await bookSlot(db, config, { booking: f.booking ? f.booking.id : (tx) => openBooking(tx, f.article!, values!, { id: choice!.variantId, name: choice!.variantName }, choice!.hosts.length === 1 ? choice!.hosts[0]! : null), start, move });
    } catch (e) {
      if (e instanceof SlotTaken) return again(e.message, 409);
      if (e instanceof NotBookable) return again(e.message);
      throw e;
    }
    // gleich in den eigenen Kalender übertragen, statt auf den nächsten Takt zu warten
    if (b.user_id) void runCalendarSync(db, keys, b.user_id, log).catch(() => undefined);
    return new RawResponse(303, { ...HEAD, Location: `/termin/${b.token}?ok=${move === null ? 'gebucht' : 'verschoben'}${embed ? '&einbetten=1' : ''}` }, null);
  }, { public: true, noCsrf: true });

  /** Buchung ohne Kauf: Kontakt über die E-Mail-Adresse finden, sonst anlegen */
  async function openBooking(tx: Tx, a: Open, v: BookingContactInput, variant: { id: string | null; name: string }, personId: string | null): Promise<string> {
    // gleichzeitige Buchungen derselben Adresse nacheinander: sonst zwei gleiche Kontakte
    await tx.query("SELECT pg_advisory_xact_lock(hashtextextended('cmx-booking-mail:' || $1, 0))", [v.email]);
    const open = (
      await tx.query(
        `SELECT count(*)::int AS n FROM booking b JOIN booking_slot s ON s.booking_id = b.id JOIN appointment x ON x.id = s.appointment_id AND x.deleted_at IS NULL AND x.start_date >= $2::date WHERE b.source = 'open' AND lower(b.email) = $1`,
        [v.email, zoneDay(bookingNow())],
      )
    ).rows[0].n as number;
    if (open >= MAX_OPEN) throw new NotBookable(`Für diese E-Mail-Adresse sind schon ${MAX_OPEN} Termine gebucht. Über den Link in der Bestätigung lassen sie sich verschieben oder absagen.`);
    const id = randomUUID();
    await tx.query(
      `INSERT INTO booking (id, source, article_id, title, minutes, meet, room, contact_id, name, email, message, person_id, variant_id) VALUES ($1, 'open', $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [id, a.id, [a.title, variant.name].filter(Boolean).join(' – ').slice(0, 300), a.booking_minutes, a.booking_meet, newRoom(), await contactFor(tx, v), v.name, v.email, [v.message, v.phone ? `Telefon: ${v.phone}` : ''].filter(Boolean).join('\n\n'), personId, variant.id],
    );
    return id;
  }
  async function contactFor(tx: Tx, v: BookingContactInput): Promise<string> {
    const found = (
      await tx.query(
        `SELECT DISTINCT x.contact_id::text AS id FROM (
           SELECT p.contact_id, ch.value FROM communication_channel ch JOIN contact_person p ON p.id = ch.contact_person_id WHERE ch.type = 'email'
           UNION ALL SELECT contact_id, value FROM contact_channel WHERE type = 'email') x
           JOIN contact c ON c.id = x.contact_id WHERE lower(btrim(x.value)) = $1 AND c.deleted_at IS NULL LIMIT 2`,
        [v.email],
      )
    ).rows;
    if (found.length === 1) return found[0].id;
    const actor = await systemActor(tx);
    const note = () => [{ id: randomUUID(), subjectId: null, date: zoneDay(), time: zoneTime(), text: 'Über die Terminbuchung angelegt.' }];
    let organizationId: string | null = null;
    if (v.company) {
      const same = (await tx.query("SELECT id::text FROM contact WHERE kind = 'organization' AND deleted_at IS NULL AND NOT is_own_company AND lower(btrim(company_name)) = lower($1) LIMIT 2", [v.company])).rows;
      if (same.length === 1) organizationId = same[0].id;
      else {
        const org = emptyContactInput(null, 'organization', DEFAULT_ADDRESS_BOOK_ID);
        org.companyName = v.company;
        org.notes = note();
        organizationId = (await saveRecordTx(tx, contacts, { data: org, pendingLookups: [] }, actor)).id;
      }
    }
    const [firstName = '', ...rest] = v.name.split(/\s+/);
    const [first, last] = rest.length ? [firstName, rest.join(' ')] : ['', firstName];
    const p = emptyContactInput(null, 'person', DEFAULT_ADDRESS_BOOK_ID);
    p.firstName = first;
    p.lastName = last;
    p.organizationId = organizationId;
    p.persons = [
      {
        id: randomUUID(), isDefault: true, salutationId: null, firstName: first, lastName: last, jobTitle: '', department: '', role: '', greeting: '', birthday: null, label: '',
        channels: [{ id: randomUUID(), type: 'email', value: v.email, isDefault: true }, ...(v.phone ? [{ id: randomUUID(), type: 'phone' as const, value: v.phone, isDefault: true }] : [])],
      },
    ];
    p.notes = note();
    return (await saveRecordTx(tx, contacts, { data: p, pendingLookups: [] }, actor)).id;
  }
}
