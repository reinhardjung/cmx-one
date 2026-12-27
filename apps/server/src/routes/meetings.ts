/**
 * 1.13 / G30 Videokonferenzen mit MiroTalk SFU. Eine Konferenz gehört dem Benutzer, der sie anlegt; Kontakte werden nur
 * zugeordnet, wenn er sie sehen darf. Raum = zufällige, nicht erratbare Kennung; die Konferenzadresse stammt
 * ausschliesslich aus der Installation (CMX_MEET_URL). Beim Beenden erhält jeder beteiligte Kontakt die Tätigkeit
 * „Videokonferenz“ (nicht verrechenbar) mit Dauer und Notiz.
 */
import {
  regionTimeZone,
  cleanLight,
  clipLight,
  joinLight,
  notesText,
  ApiError,
  meetingInputIssues,
  meetingInviteIssues,
  meetingInviteText,
  meetingJoinUrl,
  meetingMinutes,
  MEETING_NOTE_MAX,
  type Meeting,
  type MeetingInput,
  type MeetingInviteInput,
  type Note,
} from '@cmx/contracts';
import { randomBytes, randomUUID } from 'node:crypto';
import { actorOf, type AppDeps } from '../app';
import { audit } from '../audit';
import { decField } from '../auth/keys';
import { withTx, type Queryable, type Tx } from '../db/pool';
import { checkRowAccess, copyNoteAuthors, loadChildList, requirePerm, saveChildList } from '../engine/repo';
import type { Actor } from '../engine/types';
import { isRecord, UUID_RE } from '../engine/values';
import { contacts, noteChild } from '../entities';
import type { Router } from '../http/http';
import { sendMail, type MailMessage, type SmtpConfig } from '../mail/smtp';

/** nur Tests: SMTP-Übergabe ersetzen */
export const meetingHooks: { transport?: (cfg: SmtpConfig, msg: MailMessage) => Promise<{ messageId: string }> } = {};

/** Kachel „Interne Notizen“ (Regel 106); Transkripte dürfen länger sein als übliche Texte */
const NOTES = noteChild('meeting', MEETING_NOTE_MAX);
const activityInfo = (title: string, notes: Note[]) => clipLight(joinLight([`Meeting: ${title}`, notesText(notes)].filter(Boolean)), 4000);
const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
const validId = (id: string | undefined) => {
  if (!id || !UUID_RE.test(id)) throw new ApiError('not_found', 'Meeting nicht gefunden.');
  return id.toLowerCase();
};
/**
 * Token, mit dem ein CMX-Benutzer den Raum eröffnet und Gastgeber ist (Regel 98). Stellt MiroTalk selbst aus, damit CMX
 * nicht vom Aufbau des Tokens abhängt. 12 Stunden: Ein Neuladen im laufenden Meeting braucht es erneut.
 */
async function hostToken(host: NonNullable<AppDeps['config']['meetHost']>): Promise<string> {
  try {
    const res = await fetch(`${host.url}/api/v1/token`, {
      method: 'POST',
      headers: { authorization: host.apiKey, 'content-type': 'application/json' },
      body: JSON.stringify({ username: host.user, password: host.password, presenter: true, expire: '12h' }),
      redirect: 'manual',
      signal: AbortSignal.timeout(5000),
    });
    const j = res.status === 200 ? ((await res.json()) as { token?: unknown }) : null;
    if (typeof j?.token === 'string' && j.token) return j.token;
  } catch {
    // unten: gleiche Meldung wie bei einer Ablehnung
  }
  throw new ApiError('unavailable', 'MiroTalk antwortet nicht. Bitte in einer Minute erneut versuchen.');
}
const CONFLICT = 'Das Meeting wurde inzwischen geändert. Bitte neu laden.';

/** R16: nicht verrechenbare Tätigkeit „Videokonferenz“ beim Kontakt (Datum/Uhrzeit in Europe/Zurich). */
export async function addVideoActivity(tx: Tx, actor: Actor, contactId: string, started: Date, minutes: number, info = 'Meeting'): Promise<void> {
  const local = new Intl.DateTimeFormat('sv-SE', { timeZone: regionTimeZone(), year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).format(started);
  const [d, t] = local.split(' ');
  await tx.query('UPDATE activity SET position = position + 1 WHERE contact_id = $1', [contactId]);
  await tx.query(
    `INSERT INTO activity (id, contact_id, service, product, duration_hours, info, occurred_on, occurred_at, billable, billed, source, created_by, position)
     VALUES ($1, $2, '', '', $3, $4, $5, $6, false, false, 'videoconference', $7, 0)`,
    [randomUUID(), contactId, Math.round((minutes / 60) * 100) / 100, info, d, t, actor.user.id],
  );
  await tx.query('UPDATE contact SET version = version + 1, updated_at = now(), updated_by = $2 WHERE id = $1', [contactId, actor.user.id]);
  await audit(tx, actor, 'contact', contactId, 'update', `Meeting (${minutes} min) erfasst`);
}

async function dtos(q: Queryable, origin: string, ownerId: string, only?: string): Promise<Meeting[]> {
  // gelöschte Belege gelten als nicht abgerechnet
  const rows = (
    await q.query(
      `SELECT m.*, (SELECT r.id FROM receipt r WHERE r.id = m.receipt_id AND r.deleted_at IS NULL) AS live_receipt_id
         FROM video_meeting m WHERE m.owner_user_id = $1 AND m.deleted_at IS NULL AND ($2::uuid IS NULL OR m.id = $2) ORDER BY coalesce(m.started_at, m.planned_at, m.created_at) DESC, m.id`,
      [ownerId, only ?? null],
    )
  ).rows;
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const cs = (await q.query('SELECT meeting_id, contact_id FROM video_meeting_contact WHERE meeting_id = ANY($1::uuid[]) ORDER BY position, contact_id', [ids])).rows;
  const inv = (await q.query('SELECT * FROM video_meeting_invite WHERE meeting_id = ANY($1::uuid[]) ORDER BY sent_at, id', [ids])).rows;
  const notes = await loadChildList(q, NOTES, ids);
  return rows.map((r) => ({
    id: r.id,
    version: r.version,
    title: r.title,
    state: r.state,
    plannedAt: iso(r.planned_at),
    startedAt: iso(r.started_at),
    endedAt: iso(r.ended_at),
    durationMinutes: r.duration_minutes,
    notes: (notes.get(r.id) ?? []) as unknown as Note[],
    contactIds: cs.filter((c) => c.meeting_id === r.id).map((c) => c.contact_id),
    room: r.room,
    inviteUrl: meetingJoinUrl(origin, r.room),
    invites: inv.filter((i) => i.meeting_id === r.id).map((i) => ({ email: i.email, name: i.name, state: i.state, error: i.error, sentAt: iso(i.sent_at)! })),
    ownerUserId: r.owner_user_id,
    articleId: r.article_id ?? null,
    receiptId: r.live_receipt_id ?? null,
    archived: !!r.archived,
    createdAt: iso(r.created_at)!,
    updatedAt: iso(r.updated_at)!,
  }));
}

function readInput(b: unknown): MeetingInput {
  if (!isRecord(b)) throw new ApiError('validation', 'Meeting erwartet.');
  return {
    title: String(b.title ?? '').trim(),
    plannedAt: typeof b.plannedAt === 'string' && b.plannedAt ? b.plannedAt : null,
    contactIds: Array.isArray(b.contactIds) ? b.contactIds.map((x) => String(x).toLowerCase()) : [],
    // fehlt = unverändert (ältere Aufrufer); geprüft und bereinigt wird beim Speichern
    notes: Array.isArray(b.notes) ? (b.notes.filter(isRecord) as unknown as Note[]) : undefined,
    articleId: typeof b.articleId === 'string' && UUID_RE.test(b.articleId) ? b.articleId.toLowerCase() : null,
    reuseRoomOf: typeof b.reuseRoomOf === 'string' && UUID_RE.test(b.reuseRoomOf) ? b.reuseRoomOf.toLowerCase() : null,
  };
}

export function registerMeetingRoutes(r: Router, { db, config }: AppDeps): void {
  const own = async (q: Queryable, actor: Actor, id: string, lock = false) => {
    const m = (await q.query(`SELECT * FROM video_meeting WHERE id = $1 AND owner_user_id = $2 AND deleted_at IS NULL${lock ? ' FOR UPDATE' : ''}`, [id, actor.user.id])).rows[0];
    if (!m) throw new ApiError('not_found', 'Meeting nicht gefunden.');
    return m as { id: string; version: number; title: string; state: 'planned' | 'running' | 'ended'; planned_at: Date | null; started_at: Date | null; duration_minutes: number | null; room: string };
  };
  const one = async (q: Queryable, actor: Actor, id: string) => (await dtos(q, config.meetUrl, actor.user.id, id))[0]!;
  const setContacts = async (tx: Tx, actor: Actor, id: string, ids: string[]) => {
    for (const cid of ids) {
      if (!UUID_RE.test(cid)) throw new ApiError('validation', 'Bitte Eingaben prüfen.', [{ field: 'contactIds', message: 'Ungültiger Kontakt.' }]);
      const missing = new ApiError('validation', 'Bitte Eingaben prüfen.', [{ field: 'contactIds', message: 'Kontakt nicht gefunden.' }]);
      if (!(await tx.query('SELECT 1 FROM contact WHERE id = $1 AND deleted_at IS NULL', [cid])).rowCount) throw missing;
      // unsichtbare Kontakte (fremdes privates Adressbuch) wie nicht vorhanden behandeln
      await checkRowAccess(tx, contacts as never, cid, actor, 'read').catch(() => {
        throw missing;
      });
    }
    await tx.query('DELETE FROM video_meeting_contact WHERE meeting_id = $1', [id]);
    for (const [i, cid] of ids.entries()) await tx.query('INSERT INTO video_meeting_contact (meeting_id, contact_id, position) VALUES ($1, $2, $3)', [id, cid, i]);
  };

  r.get('/api/v1/meetings/config', async (req) => {
    requirePerm(actorOf(req), 'contacts.read');
    return { configured: !!config.meetUrl, origin: config.meetUrl, simulated: false };
  });

  r.get('/api/v1/meetings', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'contacts.read');
    return dtos(db, config.meetUrl, actor.user.id);
  });

  r.get('/api/v1/meetings/:id', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'contacts.read');
    const id = validId(req.params.id);
    await own(db, actor, id);
    return one(db, actor, id);
  });

  const save = async (actor: Actor, id: string | null, body: unknown, expectedVersion?: number) => {
    requirePerm(actor, 'contacts.write');
    const input = readInput(body);
    const errs = meetingInputIssues(input);
    if (errs.length) throw new ApiError('validation', 'Bitte Eingaben prüfen.', errs);
    return withTx(db, async (tx) => {
      let mid = id;
      let lateContacts: string[] = [];
      let endedInfo: { started: Date; minutes: number; info: string } | null = null;
      if (!mid) {
        mid = randomUUID();
        // Neustart (16.12.2026): Raum eines eigenen Meetings übernehmen, damit der Gästelink bleibt
        const room = input.reuseRoomOf ? (await own(tx, actor, input.reuseRoomOf)).room : `cmx-${randomBytes(16).toString('hex')}`;
        await tx.query('INSERT INTO video_meeting (id, owner_user_id, title, room, planned_at, article_id) VALUES ($1, $2, $3, $4, $5, $6)', [mid, actor.user.id, input.title, room, input.plannedAt, input.articleId ?? null]);
        await audit(tx, actor, 'meeting', mid, 'create', `Meeting „${input.title}“ angelegt`);
      } else {
        const m = await own(tx, actor, mid, true);
        if (expectedVersion !== undefined && m.version !== expectedVersion) throw new ApiError('conflict', CONFLICT);
        // Beendet (15.12.2026): vergessene Teilnehmende lassen sich nachtragen und erhalten die Tätigkeit nachträglich;
        // bereits erfasste bleiben (ihre Tätigkeit ist gebucht).
        if (m.state === 'ended') {
          const before = (await dtos(tx, config.meetUrl, actor.user.id, mid))[0]!.contactIds;
          if (before.some((c) => !input.contactIds.includes(c))) throw new ApiError('validation', 'Bereits erfasste Teilnehmende eines beendeten Meetings lassen sich nicht entfernen (Tätigkeit ist gebucht). Nachtragen ist möglich.');
          lateContacts = input.contactIds.filter((c) => !before.includes(c));
        }
        await tx.query('UPDATE video_meeting SET title = $2, planned_at = $3, article_id = $4, version = version + 1, updated_at = now() WHERE id = $1', [mid, input.title, input.plannedAt, input.articleId ?? null]);
        await audit(tx, actor, 'meeting', mid, 'update', `Meeting „${input.title}“ geändert`);
        if (lateContacts.length) endedInfo = { started: new Date(m.started_at!), minutes: m.duration_minutes!, info: '' };
      }
      if (input.notes) await saveChildList(tx, NOTES, mid, input.notes, actor);
      await setContacts(tx, actor, mid, input.contactIds);
      if (endedInfo) {
        endedInfo.info = activityInfo(input.title, (await one(tx, actor, mid)).notes);
        let done = 0;
        for (const cid of lateContacts) {
          try {
            await checkRowAccess(tx, contacts as never, cid, actor, 'write');
          } catch {
            continue;
          }
          await addVideoActivity(tx, actor, cid, endedInfo.started, endedInfo.minutes, endedInfo.info);
          done++;
        }
        if (done) await audit(tx, actor, 'meeting', mid, 'update', `Teilnehmende nachgetragen (Tätigkeit bei ${done} Kontakt${done === 1 ? '' : 'en'})`);
      }
      return one(tx, actor, mid);
    });
  };
  r.post('/api/v1/meetings', async (req) => save(actorOf(req), null, await req.body()));
  r.put('/api/v1/meetings/:id', async (req) => {
    const ifMatch = req.raw.headers['if-match'];
    return save(actorOf(req), validId(req.params.id), await req.body(), ifMatch ? Number(String(ifMatch).replace(/"/g, '')) : undefined);
  });

  /** Abrechnung: Beleg verknüpfen (Recht am Beleg nötig) */
  r.post('/api/v1/meetings/:id/bill', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'contacts.write');
    requirePerm(actor, 'receipts.write');
    const id = validId(req.params.id);
    const b = await req.body();
    const rid = isRecord(b) && typeof b.receiptId === 'string' && UUID_RE.test(b.receiptId) ? b.receiptId.toLowerCase() : null;
    return withTx(db, async (tx) => {
      await own(tx, actor, id, true);
      if (rid && !(await tx.query('SELECT 1 FROM receipt WHERE id = $1 AND deleted_at IS NULL', [rid])).rowCount) throw new ApiError('validation', 'Beleg nicht gefunden.');
      await tx.query('UPDATE video_meeting SET receipt_id = $2, version = version + 1, updated_at = now() WHERE id = $1', [id, rid]);
      await audit(tx, actor, 'meeting', id, 'update', rid ? 'Meeting abgerechnet (Beleg verknüpft)' : 'Abrechnung des Meetings aufgehoben');
      return one(tx, actor, id);
    });
  });

  r.post('/api/v1/meetings/:id/start', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'contacts.write');
    const id = validId(req.params.id);
    return withTx(db, async (tx) => {
      const m = await own(tx, actor, id, true);
      if (m.state === 'ended') throw new ApiError('validation', 'Dieses Meeting ist bereits beendet. Bitte ein neues anlegen.');
      // ohne Planung gestartet: Start als „Geplant am“/„Uhrzeit“ eintragen (17.12.2026)
      if (m.state === 'planned') {
        await tx.query("UPDATE video_meeting SET state = 'running', started_at = now(), planned_at = COALESCE(planned_at, now()), version = version + 1, updated_at = now() WHERE id = $1", [id]);
        await audit(tx, actor, 'meeting', id, 'update', `Meeting „${m.title}“ gestartet`);
      }
      return one(tx, actor, id);
    });
  });

  r.post('/api/v1/meetings/:id/end', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'contacts.write');
    const id = validId(req.params.id);
    const body = await req.body();
    if (!isRecord(body) || !Array.isArray(body.notes) || typeof body.expectedVersion !== 'number') throw new ApiError('validation', 'Erwartet { notes, expectedVersion }.');
    return withTx(db, async (tx) => {
      const m = await own(tx, actor, id, true);
      if (m.version !== body.expectedVersion) throw new ApiError('conflict', CONFLICT);
      if (m.state !== 'running') throw new ApiError('validation', m.state === 'planned' ? 'Das Meeting wurde noch nicht gestartet.' : 'Das Meeting ist bereits beendet.');
      const ended = new Date();
      const minutes = meetingMinutes(new Date(m.started_at!).toISOString(), ended.toISOString());
      await tx.query("UPDATE video_meeting SET state = 'ended', ended_at = $2, duration_minutes = $3, version = version + 1, updated_at = now() WHERE id = $1", [id, ended, minutes]);
      await saveChildList(tx, NOTES, id, body.notes, actor);
      const info = activityInfo(m.title, (await one(tx, actor, id)).notes);
      const ids = (await tx.query('SELECT contact_id FROM video_meeting_contact WHERE meeting_id = $1 ORDER BY position', [id])).rows.map((x) => x.contact_id as string);
      let done = 0;
      for (const cid of ids) {
        // nur noch vorhandene Kontakte, die der Benutzer bearbeiten darf
        if (!(await tx.query('SELECT 1 FROM contact WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [cid])).rowCount) continue;
        try {
          await checkRowAccess(tx, contacts as never, cid, actor, 'write');
        } catch {
          continue;
        }
        await addVideoActivity(tx, actor, cid, new Date(m.started_at!), minutes, info);
        done++;
      }
      await audit(tx, actor, 'meeting', id, 'update', `Meeting „${m.title}“ beendet (${minutes} min, Tätigkeit bei ${done} Kontakt${done === 1 ? '' : 'en'})`);
      return one(tx, actor, id);
    });
  });

  r.get('/api/v1/meetings/:id/join', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'contacts.read');
    const m = await own(db, actor, validId(req.params.id));
    if (!config.meetUrl) throw new ApiError('unavailable', 'MiroTalk ist nicht eingerichtet (CMX_MEET_URL).');
    return { url: meetingJoinUrl(config.meetUrl, m.room, { name: actor.user.displayName, token: config.meetHost ? await hostToken(config.meetHost) : undefined }) };
  });

  r.post('/api/v1/meetings/:id/invite', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'contacts.write');
    const id = validId(req.params.id);
    const b = await req.body();
    const input: MeetingInviteInput = {
      recipients: isRecord(b) && Array.isArray(b.recipients) ? b.recipients.map((x) => (isRecord(x) ? { email: String(x.email ?? '').trim(), name: String(x.name ?? '').trim().slice(0, 200) } : { email: '', name: '' })) : [],
      message: isRecord(b) && typeof b.message === 'string' ? cleanLight(b.message) : '',
    };
    const errs = meetingInviteIssues(input);
    if (errs.length) throw new ApiError('validation', 'Bitte Eingaben prüfen.', errs);
    if (!config.meetUrl) throw new ApiError('unavailable', 'MiroTalk ist nicht eingerichtet (CMX_MEET_URL).');
    const m = await own(db, actor, id);
    if (m.state === 'ended') throw new ApiError('validation', 'Das Meeting ist bereits beendet.');
    const s = (await db.query('SELECT * FROM mail_settings WHERE user_id = $1', [actor.user.id])).rows[0];
    if (!s || !s.smtp_host || !s.from_address) throw new ApiError('validation', 'Zuerst den persönlichen E-Mail-Versand einrichten (Einstellungen → Belege).');
    if (!actor.keys?.available) throw new ApiError('unavailable', 'Verschlüsselung ist nicht konfiguriert (CMX_INSTANCE_KEY).');
    const password = s.smtp_password ? decField(await actor.keys.userKey(db, actor.user.id), 'mail_settings', 'smtp_password', actor.user.id, s.smtp_password) : '';
    const cfg: SmtpConfig = { host: s.smtp_host, port: s.smtp_port, tls: s.smtp_tls, user: s.smtp_user, password };
    const when = m.planned_at
      ? new Intl.DateTimeFormat('de-CH', { timeZone: s.timezone || regionTimeZone(), weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(m.planned_at)) + ' Uhr'
      : '';
    const sender = s.from_name || actor.user.displayName;
    const send = meetingHooks.transport ?? sendMail;
    let failed = 0;
    for (const rcpt of input.recipients) {
      const text = meetingInviteText({ title: m.title, when, url: meetingJoinUrl(config.meetUrl, m.room), message: input.message, sender, name: rcpt.name });
      let error: string | null = null;
      try {
        await send(cfg, { from: { address: s.from_address, name: sender }, to: rcpt.email, subject: text.subject, text: text.body, light: true, attachments: [] });
      } catch (e) {
        error = ((e as Error).message || 'Versand fehlgeschlagen').slice(0, 300);
        failed++;
      }
      await db.query('INSERT INTO video_meeting_invite (id, meeting_id, email, name, state, error) VALUES ($1, $2, $3, $4, $5, $6)', [randomUUID(), id, rcpt.email, rcpt.name, error ? 'failed' : 'sent', error]);
    }
    await audit(db, actor, 'meeting', id, 'update', `Einladung zu „${m.title}“ an ${input.recipients.length - failed} von ${input.recipients.length} Empfänger(n) versandt`);
    if (failed === input.recipients.length) throw new ApiError('unavailable', 'Die Einladung konnte nicht versandt werden. Bitte die Versandeinstellungen prüfen.');
    return one(db, actor, id);
  });

  r.delete('/api/v1/meetings/:id', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'contacts.write');
    const id = validId(req.params.id);
    await withTx(db, async (tx) => {
      const m = await own(tx, actor, id, true);
      if (m.state === 'running') throw new ApiError('validation', 'Ein laufendes Meeting zuerst beenden.');
      // Papierkorb wie alle Listen (15.12.2026); endgültig erst dort bzw. nach der Frist
      await tx.query('UPDATE video_meeting SET deleted_at = now(), version = version + 1, updated_at = now() WHERE id = $1', [id]);
      await audit(tx, actor, 'meeting', id, 'delete', `Meeting „${m.title}“ in den Papierkorb verschoben`);
    });
  });

  r.post('/api/v1/meetings/:id/archive', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'contacts.write');
    const id = validId(req.params.id);
    const b = await req.body();
    if (!isRecord(b) || typeof b.archived !== 'boolean') throw new ApiError('validation', 'Erwartet { archived: boolean }.');
    const archived = b.archived;
    return withTx(db, async (tx) => {
      const m = await own(tx, actor, id, true);
      await tx.query('UPDATE video_meeting SET archived = $2, version = version + 1, updated_at = now() WHERE id = $1', [id, archived]);
      await audit(tx, actor, 'meeting', id, 'archive', `Meeting „${m.title}“ ${archived ? 'archiviert' : 'aus Archiv geholt'}`);
      return one(tx, actor, id);
    });
  });

  /** Duplizieren: neues, geplantes Meeting mit Titel, Teilnehmenden, Artikel und Notiz – eigener Raum, ohne Einladungen/Abrechnung */
  r.post('/api/v1/meetings/:id/duplicate', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'contacts.write');
    const id = validId(req.params.id);
    return withTx(db, async (tx) => {
      const m = await own(tx, actor, id);
      const src = (await dtos(tx, config.meetUrl, actor.user.id, id))[0]!;
      const nid = randomUUID();
      await tx.query('INSERT INTO video_meeting (id, owner_user_id, title, room, planned_at, article_id) VALUES ($1, $2, $3, $4, NULL, $5)', [nid, actor.user.id, m.title, `cmx-${randomBytes(16).toString('hex')}`, src.articleId]);
      await saveChildList(tx, NOTES, nid, src.notes.map((n) => ({ ...n, id: randomUUID() })), actor);
      await copyNoteAuthors(tx, 'meeting', id, nid);
      await setContacts(tx, actor, nid, src.contactIds);
      await audit(tx, actor, 'meeting', nid, 'create', `Meeting „${m.title}“ dupliziert`);
      return one(tx, actor, nid);
    });
  });
}

/* ------------------------------------------------------------ Papierkorb (15.12.2026) */
/** Meetings im Papierkorb gehören wie alle Meetings nur ihrem Besitzer. */
export const meetingTrash = {
  entity: 'meeting',
  async list(q: Queryable, ownerId: string): Promise<{ id: string; title: string; deletedAt: string }[]> {
    const rows = (await q.query('SELECT id, title, deleted_at FROM video_meeting WHERE owner_user_id = $1 AND deleted_at IS NOT NULL ORDER BY deleted_at DESC LIMIT 500', [ownerId])).rows;
    return rows.map((r) => ({ id: r.id, title: r.title, deletedAt: new Date(r.deleted_at).toISOString() }));
  },
  async restore(db: Queryable, actor: Actor, id: string): Promise<void> {
    requirePerm(actor, 'contacts.write');
    const r = (await db.query('UPDATE video_meeting SET deleted_at = NULL, version = version + 1, updated_at = now() WHERE id = $1 AND owner_user_id = $2 AND deleted_at IS NOT NULL RETURNING title', [id, actor.user.id])).rows[0];
    if (!r) throw new ApiError('not_found', 'Nicht im Papierkorb.');
    await audit(db, actor, 'meeting', id, 'restore', `Meeting „${r.title}“ wiederhergestellt`);
  },
  /** actor null = Systemlauf (Frist) ohne Besitzerprüfung */
  async purge(db: Queryable, actor: Actor | null, id: string, reason = 'endgültig gelöscht'): Promise<void> {
    if (actor) requirePerm(actor, 'contacts.delete');
    const r = (await db.query(`DELETE FROM video_meeting WHERE id = $1 AND deleted_at IS NOT NULL${actor ? ' AND owner_user_id = $2' : ''} RETURNING title`, actor ? [id, actor.user.id] : [id])).rows[0];
    if (!r) throw new ApiError('not_found', 'Nicht im Papierkorb.');
    await audit(db, actor, 'meeting', id, 'delete', `Meeting „${r.title}“ ${reason}`);
  },
  /** Einträge älter als die Frist (Systemlauf) */
  async dueIds(q: Queryable, days: number): Promise<string[]> {
    return (await q.query('SELECT id::text FROM video_meeting WHERE deleted_at IS NOT NULL AND deleted_at < now() - make_interval(days => $1) ORDER BY deleted_at LIMIT 1000', [days])).rows.map((x) => x.id as string);
  },
};
