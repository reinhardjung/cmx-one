/**
 * E-Mail-Absender (27.12.2026, Regel 146): Konten für alles, was CMX One selbst verschickt, und die Wahl je Zweck.
 * Berichte, Alarme und Online-Shop: gewähltes Konto, sonst Standard; ohne Standard das persönliche Postfach der
 * Administration wie zuvor. Newsletter: nur ein Konto bei Amazon SES, sonst nichts – es wird an Listmonk übergeben.
 */
import {
  ApiError,
  inPackages,
  isEmail,
  isSesHost,
  NEWSLETTER_NEEDS_SES,
  parsePackages,
  senderAccountIssues,
  type NewsletterSending,
  type SenderAccount,
  type SenderAccountInput,
  type SenderChoice,
  type SenderOverview,
} from '@cmx/contracts';
import { randomUUID } from 'node:crypto';
import { actorOf, type AppDeps } from '../app';
import { audit } from '../audit';
import { decField, encField, type KeyRing } from '../auth/keys';
import { withTx, type Db, type Queryable, type Tx } from '../db/pool';
import { requirePerm } from '../engine/repo';
import { isRecord, UUID_RE } from '../engine/values';
import type { Req, Router } from '../http/http';
import { LISTMONK_ERROR_TEXT, ListmonkFailure, listmonkClient } from '../newsletter/listmonk';
import { sendMail, type MailMessage, type SmtpConfig } from './smtp';

/** Testersatz für die Testmail */
export const senderHooks: { transport?: (cfg: SmtpConfig, msg: MailMessage) => Promise<unknown> } = {};

export interface Mailbox {
  cfg: SmtpConfig;
  from: { address: string; name: string };
}
interface Row {
  id: string;
  label: string;
  from_address: string;
  from_name: string;
  smtp_host: string;
  smtp_port: number;
  smtp_tls: 'starttls' | 'smtps';
  smtp_user: string;
  smtp_password: Buffer | null;
  version: number;
  responsible_user_id: string | null;
}
interface ChoiceRow {
  standard_id: string | null;
  reports_id: string | null;
  alarms_id: string | null;
  shop_id: string | null;
  newsletter_id: string | null;
  newsletter_from_before: string;
  version: number;
}
const PWD = (id: string) => ['sender_account', 'smtp_password', id] as const;

const dto = (r: Row): SenderAccount => ({
  id: r.id,
  version: r.version,
  label: r.label,
  fromAddress: r.from_address,
  fromName: r.from_name,
  smtpHost: r.smtp_host,
  smtpPort: r.smtp_port,
  smtpTls: r.smtp_tls,
  smtpUser: r.smtp_user,
  passwordConfigured: !!r.smtp_password,
  responsibleUserId: r.responsible_user_id,
});
const accountRow = async (q: Queryable, id: string) => (await q.query('SELECT * FROM sender_account WHERE id = $1', [id])).rows[0] as Row | undefined;
const choiceRow = async (q: Queryable, lock = false) => (await q.query(`SELECT * FROM sender_choice WHERE id = 1${lock ? ' FOR UPDATE' : ''}`)).rows[0] as ChoiceRow;

/* ------------------------------------------------------------------------------- Postfach je Zweck */
/** Persönliches Postfach einer Person; null = keines eingetragen */
export async function personalMailbox(db: Db, keys: KeyRing, userId: string | null): Promise<Mailbox | null> {
  if (!userId) return null;
  const s = (await db.query('SELECT * FROM mail_settings WHERE user_id = $1', [userId])).rows[0];
  if (!s || !s.smtp_host || !s.from_address || !keys.available) return null;
  const password = s.smtp_password ? decField(await keys.userKey(db, userId), 'mail_settings', 'smtp_password', userId, s.smtp_password) : '';
  return { cfg: { host: s.smtp_host, port: s.smtp_port, tls: s.smtp_tls, user: s.smtp_user, password }, from: { address: s.from_address, name: s.from_name || 'CMX One' } };
}

/** Absender-Konto; null = gibt es nicht (mehr) */
export async function accountMailbox(q: Queryable, keys: KeyRing, id: string): Promise<Mailbox | null> {
  const r = await accountRow(q, id);
  if (!r || !keys.available) return null;
  return {
    cfg: { host: r.smtp_host, port: r.smtp_port, tls: r.smtp_tls, user: r.smtp_user, password: r.smtp_password ? decField(keys.sharedKey(), ...PWD(r.id), r.smtp_password) : '' },
    from: { address: r.from_address, name: r.from_name || 'CMX One' },
  };
}

/**
 * Wessen Postfach der Standard ist, solange kein Konto dafür gewählt ist: wer die Alarm-Einstellungen zuletzt gespeichert
 * hat; hat diese Person keines (oder hat noch niemand gespeichert), die erste Administration mit Postfach.
 */
async function adminMailbox(q: Queryable): Promise<{ id: string; name: string; address: string } | null> {
  const r = (
    await q.query(
      `SELECT u.id::text, u.display_name AS name, m.from_address AS address FROM app_user u
         JOIN mail_settings m ON m.user_id = u.id AND m.smtp_host <> '' AND m.from_address <> ''
         LEFT JOIN alarm_settings s ON s.id = 1 AND s.sender_user_id = u.id
        WHERE s.id IS NOT NULL OR (u.active AND u.role = 'admin')
        ORDER BY s.id IS NULL, u.created_at, u.id LIMIT 1`,
    )
  ).rows[0];
  return r ?? null;
}

/** Postfach für Berichte oder Alarme; null = nicht eingerichtet */
export async function systemMailbox(db: Db, keys: KeyRing, purpose: 'reports' | 'alarms'): Promise<Mailbox | null> {
  const c = await choiceRow(db);
  const id = c[`${purpose}_id`] ?? c.standard_id;
  return id ? accountMailbox(db, keys, id) : personalMailbox(db, keys, (await adminMailbox(db))?.id ?? null);
}

/** Wie das Postfach der Alarme in der Oberfläche heisst; null = keines */
export async function alarmSenderName(q: Queryable): Promise<string | null> {
  const c = await choiceRow(q);
  const id = c.alarms_id ?? c.standard_id;
  return id ? ((await accountRow(q, id))?.label ?? null) : ((await adminMailbox(q))?.name ?? null);
}

/** Konto des Online-Shops; null = persönliches Postfach der Person, die im Shop als Absender gewählt ist */
export async function shopAccount(q: Queryable, senderUserId: string | null): Promise<{ id: string; version: number; address: string } | null> {
  const c = await choiceRow(q);
  const own = c.shop_id ? null : (await q.query("SELECT 1 FROM mail_settings WHERE user_id = $1 AND smtp_host <> '' AND from_address <> ''", [senderUserId])).rows[0];
  const id = c.shop_id ?? (own ? null : c.standard_id);
  const r = id ? await accountRow(q, id) : undefined;
  return r ? { id: r.id, version: r.version, address: r.from_address } : null;
}
export async function shopMailbox(db: Db, keys: KeyRing, senderUserId: string | null): Promise<Mailbox | null> {
  const a = await shopAccount(db, senderUserId);
  if (a) return accountMailbox(db, keys, a.id);
  return (await personalMailbox(db, keys, senderUserId)) ?? personalMailbox(db, keys, (await adminMailbox(db))?.id ?? null);
}

/* ------------------------------------------------------------------------------- Verwaltung (nur Administration) */
function readInput(b: unknown): SenderAccountInput {
  if (!isRecord(b)) throw new ApiError('validation', 'Konto erwartet.');
  const s = (k: string) => String(b[k] ?? '').trim();
  return {
    label: s('label') || s('fromAddress'),
    fromAddress: s('fromAddress'),
    fromName: s('fromName'),
    smtpHost: s('smtpHost').toLowerCase(),
    smtpPort: Number(b.smtpPort),
    smtpTls: b.smtpTls as SenderAccountInput['smtpTls'],
    smtpUser: s('smtpUser'),
    password: typeof b.password === 'string' && b.password !== '' ? b.password : undefined,
    expectedVersion: Number(b.expectedVersion ?? 0),
    responsibleUserId: b.responsibleUserId == null || b.responsibleUserId === '' ? null : String(b.responsibleUserId),
  };
}

export function registerSenderRoutes(r: Router, { db, config }: AppDeps): void {
  const lm = config.listmonk ? listmonkClient(config.listmonk) : null;
  const newsletterState = async (): Promise<NewsletterSending> => (lm ? lm.sending().catch(() => ({ state: 'unknown', from: '', existing: false })) : { state: 'none', from: '', existing: false });
  /** Fehler von Listmonk bricht das Speichern ab: hier und dort soll immer dasselbe gelten */
  const handOver = async (from: string | null, box: Mailbox | null): Promise<NewsletterSending> => {
    if (!lm) throw new ApiError('validation', inPackages(['web'], parsePackages(process.env.CMX_PACKAGES)) ? 'Der Newsletter ist auf diesem Server nicht eingerichtet.' : 'Dieses Konto gehört zum Newsletter, und das Paket „Web“ ist ausgeschaltet. Schalte es unter System → Pakete zuerst ein.');
    try {
      if (await lm.campaignRunning()) throw new ApiError('conflict', 'Gerade wird ein Newsletter verschickt. Bitte speichern, sobald er fertig ist.');
      return await lm.setSender(box, from ?? '');
    } catch (e) {
      if (e instanceof ListmonkFailure) throw new ApiError('unavailable', `Newsletter nicht umgestellt: ${LISTMONK_ERROR_TEXT[e.code]}`);
      throw e;
    }
  };

  const overview = async (q: Queryable, newsletter: NewsletterSending): Promise<SenderOverview> => {
    const c = await choiceRow(q);
    const accounts = ((await q.query('SELECT * FROM sender_account ORDER BY lower(label)')).rows as Row[]).map(dto);
    const admin = await adminMailbox(q);
    const of = (id: string | null) => accounts.find((a) => a.id === id)?.fromAddress ?? null;
    const standard = c.standard_id ? of(c.standard_id) : (admin?.address ?? null);
    const shopUser = (await q.query('SELECT m.from_address FROM shop_settings s JOIN mail_settings m ON m.user_id = s.sender_user_id WHERE s.id = 1 AND m.smtp_host <> \'\' AND m.from_address <> \'\'')).rows[0]?.from_address as string | undefined;
    return {
      accounts,
      personal: admin ? { name: admin.name, address: admin.address } : null,
      choice: { standard: c.standard_id, reports: c.reports_id, alarms: c.alarms_id, shop: c.shop_id, newsletter: c.newsletter_id },
      version: c.version,
      from: { standard, reports: of(c.reports_id) ?? standard, alarms: of(c.alarms_id) ?? standard, shop: of(c.shop_id) ?? shopUser ?? standard },
      newsletter,
    };
  };

  const idOf = (req: Req) => {
    if (!UUID_RE.test(req.params.id ?? '')) throw new ApiError('not_found', 'Konto nicht gefunden.');
    return req.params.id!.toLowerCase();
  };
  /** Eingaben prüfen; ein gespeichertes Passwort geht nie an einen anderen Server als den, für den es eingegeben wurde */
  const checked = async (req: Req, id: string | null) => {
    const actor = actorOf(req);
    requirePerm(actor, 'settings.manage');
    const input = readInput(await req.body());
    const issues = senderAccountIssues(input);
    if (issues.length) throw new ApiError('validation', issues[0]!.message, issues);
    if (!actor.keys?.available) throw new ApiError('unavailable', 'Verschlüsselung ist nicht konfiguriert (CMX_INSTANCE_KEY).');
    const key = actor.keys.sharedKey();
    const cur = id ? await accountRow(db, id) : undefined;
    if (id && !cur) throw new ApiError('not_found', 'Konto nicht gefunden.');
    const same = !!cur && cur.smtp_host === input.smtpHost && cur.smtp_port === input.smtpPort && cur.smtp_user === input.smtpUser;
    if (input.smtpUser && !input.password && !(same && cur.smtp_password))
      throw new ApiError('validation', cur ? 'Bitte das Passwort für die geänderten Angaben eingeben.' : 'Passwort angeben.', [{ field: 'password', message: 'Erforderlich.' }]);
    const password = input.password ?? (input.smtpUser && cur?.smtp_password ? decField(key, ...PWD(cur.id), cur.smtp_password) : '');
    const box: Mailbox = { cfg: { host: input.smtpHost, port: input.smtpPort, tls: input.smtpTls, user: input.smtpUser, password }, from: { address: input.fromAddress, name: input.fromName || 'CMX One' } };
    return { actor, input, key, cur, box };
  };

  const save = async (req: Req, id: string | null) => {
    const { actor, input, key, cur, box } = await checked(req, id);
    return withTx(db, async (tx: Tx) => {
      const c = await choiceRow(tx, true);
      const now = id ? ((await tx.query('SELECT version FROM sender_account WHERE id = $1 FOR UPDATE', [id])).rows[0]?.version as number | undefined) : 0;
      if (now !== input.expectedVersion) throw new ApiError('conflict', 'Das Konto wurde inzwischen geändert. Bitte neu laden.');
      const aid = id ?? randomUUID();
      if ((await tx.query('SELECT 1 FROM sender_account WHERE lower(label) = lower($1) AND id <> $2', [input.label, aid])).rowCount)
        throw new ApiError('conflict', 'Ein Konto mit dieser Bezeichnung gibt es schon.', [{ field: 'label', message: 'Schon vergeben.' }]);
      if (input.responsibleUserId && !(UUID_RE.test(input.responsibleUserId) && (await tx.query('SELECT 1 FROM app_user WHERE id = $1 AND (active OR id = (SELECT responsible_user_id FROM sender_account WHERE id = $2))', [input.responsibleUserId, aid])).rowCount))
        throw new ApiError('validation', 'Zuständige Person nicht gefunden.', [{ field: 'responsibleUserId', message: 'Unbekannt.' }]);
      const news = c.newsletter_id === aid;
      if (news && !isSesHost(input.smtpHost)) throw new ApiError('validation', NEWSLETTER_NEEDS_SES, [{ field: 'smtpHost', message: 'Der Newsletter braucht ein Konto bei Amazon SES.' }]);
      const vals = [aid, input.label, input.fromAddress, input.fromName, input.smtpHost, input.smtpPort, input.smtpTls, input.smtpUser, box.cfg.password ? encField(key, ...PWD(aid), box.cfg.password) : null, input.responsibleUserId];
      await tx.query(
        cur
          ? `UPDATE sender_account SET label = $2, from_address = $3, from_name = $4, smtp_host = $5, smtp_port = $6, smtp_tls = $7, smtp_user = $8, smtp_password = $9, responsible_user_id = $10, version = version + 1, updated_at = now() WHERE id = $1`
          : 'INSERT INTO sender_account (id, label, from_address, from_name, smtp_host, smtp_port, smtp_tls, smtp_user, smtp_password, responsible_user_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)',
        vals,
      );
      // Das erste Konto ist der Standard, ausser es gibt schon einen (persönliches Postfach der Administration)
      if (!cur && !c.standard_id && !(await adminMailbox(tx))) await tx.query('UPDATE sender_choice SET standard_id = $1, version = version + 1, updated_at = now() WHERE id = 1', [aid]);
      await audit(tx, actor, 'settings', aid, cur ? 'update' : 'create', `Absender-Konto ${input.label} (${input.fromAddress}) ${cur ? 'geändert' : 'angelegt'}`);
      if (news) await handOver(null, box);
      return dto((await accountRow(tx, aid))!);
    });
  };

  const test = async (req: Req, id: string | null) => {
    const { actor, input, box } = await checked(req, id);
    const to = actor.user.email;
    if (!isEmail(to)) throw new ApiError('validation', 'Dein Benutzer hat keine gültige E-Mail-Adresse für die Testmail.');
    try {
      await (senderHooks.transport ?? sendMail)(box.cfg, { from: box.from, to, subject: `Testmail: ${input.label}`, text: `Diese Testmail zeigt, dass das Absender-Konto „${input.label}“ funktioniert.\n\nGesendet aus CMX One.`, attachments: [] });
    } catch (e) {
      throw new ApiError('unavailable', `Testmail nicht gesendet: ${(e as Error).message}`.slice(0, 300));
    }
    await audit(db, actor, 'settings', id ?? '00000000-0000-0000-0000-000000000002', 'update', `Testmail vom Absender-Konto ${input.label} an ${to} gesendet`);
    return { sentTo: to };
  };

  r.get('/api/v1/senders', async (req) => {
    requirePerm(actorOf(req), 'settings.manage');
    return overview(db, await newsletterState());
  });
  r.post('/api/v1/senders', (req) => save(req, null));
  r.post('/api/v1/senders/test', (req) => test(req, null));
  r.post('/api/v1/senders/:id/test', (req) => test(req, idOf(req)));
  r.put('/api/v1/senders/choice', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'settings.manage');
    const b = await req.body();
    if (!isRecord(b)) throw new ApiError('validation', 'Auswahl erwartet.');
    const pick = (k: keyof SenderChoice) => {
      const v = b[k];
      if (v === null || (typeof v === 'string' && UUID_RE.test(v))) return v;
      throw new ApiError('validation', 'Ungültige Auswahl.', [{ field: k, message: 'Bitte ein Konto wählen.' }]);
    };
    const next: SenderChoice = { standard: pick('standard'), reports: pick('reports'), alarms: pick('alarms'), shop: pick('shop'), newsletter: pick('newsletter') };
    let newsletter: NewsletterSending | null = null;
    const out = await withTx(db, async (tx) => {
      const c = await choiceRow(tx, true);
      if (c.version !== b.expectedVersion) throw new ApiError('conflict', 'Die Absender wurden inzwischen geändert. Bitte neu laden.');
      const label: Record<string, string> = {};
      for (const [k, id] of Object.entries(next) as [keyof SenderChoice, string | null][]) {
        if (!id) continue;
        const a = await accountRow(tx, id);
        if (!a) throw new ApiError('validation', 'Dieses Konto gibt es nicht mehr.', [{ field: k, message: 'Bitte neu wählen.' }]);
        if (k === 'newsletter' && !isSesHost(a.smtp_host)) throw new ApiError('validation', NEWSLETTER_NEEDS_SES, [{ field: k, message: 'Nur ein Konto bei Amazon SES.' }]);
        label[k] = a.label;
      }
      let before = c.newsletter_from_before;
      if (next.newsletter !== c.newsletter_id) {
        // was vorher in Listmonk stand, kommt zurück, sobald hier kein Konto mehr gewählt ist
        if (!c.newsletter_id) before = (await newsletterState()).from;
        newsletter = await handOver(before, next.newsletter ? await accountMailbox(tx, actor.keys!, next.newsletter) : null);
      }
      await tx.query('UPDATE sender_choice SET standard_id = $1, reports_id = $2, alarms_id = $3, shop_id = $4, newsletter_id = $5, newsletter_from_before = $6, version = version + 1, updated_at = now() WHERE id = 1', [
        next.standard, next.reports, next.alarms, next.shop, next.newsletter, before,
      ]);
      const text = { standard: 'Standard', reports: 'Berichte', alarms: 'Alarme', shop: 'Online-Shop', newsletter: 'Newsletter' };
      await audit(tx, actor, 'settings', '00000000-0000-0000-0000-000000000002', 'update', `E-Mail-Absender gewählt: ${(Object.keys(text) as (keyof SenderChoice)[]).map((k) => `${text[k]} ${label[k] ?? '–'}`).join(', ')}`);
      return overview(tx, newsletter ?? { state: 'unknown', from: '', existing: false });
    });
    return newsletter ? out : { ...out, newsletter: await newsletterState() };
  });
  r.put('/api/v1/senders/:id', (req) => save(req, idOf(req)));
  r.delete('/api/v1/senders/:id', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'settings.manage');
    const id = idOf(req);
    await withTx(db, async (tx) => {
      const c = await choiceRow(tx, true);
      const used = ([['standard_id', 'Standard'], ['reports_id', 'Berichte'], ['alarms_id', 'Systemmeldungen und Alarme'], ['shop_id', 'Online-Shop'], ['newsletter_id', 'Newsletter']] as const).filter(([k]) => c[k] === id).map(([, t]) => t);
      if (used.length) throw new ApiError('conflict', `Dieses Konto wird noch gebraucht für: ${used.join(', ')}. Wähle dort zuerst ein anderes.`);
      const gone = (await tx.query('DELETE FROM sender_account WHERE id = $1 RETURNING label', [id])).rows[0];
      if (!gone) throw new ApiError('not_found', 'Konto nicht gefunden.');
      await audit(tx, actor, 'settings', id, 'delete', `Absender-Konto ${gone.label} entfernt`);
    });
    return { ok: true };
  });
}
