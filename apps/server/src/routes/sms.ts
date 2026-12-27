/**
 * 8.5 SMS wie Altversion (portal/smsly.py, sms_service.py, sms_app.py): ausschliesslich die veröffentlichte SMSly-API,
 * API-Schlüssel nur auf dem Server (mit dem Instanzschlüssel verschlüsselt), Postausgang mit Versandkennung.
 * Kein automatischer Neuversand: eine unklare Antwort bleibt „Status unklar“ und muss im SMSly-Protokoll geklärt werden.
 */
import { regionTimeZone, ApiError, SMS_MAX_LENGTH, SMS_NUMBER_RE, smsSendIssues, smsSettingsIssues, type SmsMessage, type SmsPurpose, type SmsSendInput, type SmsSettings, type SmsState } from '@cmx/contracts';
import { createHash, randomUUID } from 'node:crypto';
import { actorOf, type AppDeps } from '../app';
import { audit } from '../audit';
import { decField, encField, type KeyRing } from '../auth/keys';
import { withTx, type Db, type Queryable } from '../db/pool';
import type { Actor } from '../engine/types';
import { requirePerm } from '../engine/repo';
import { isRecord, UUID_RE } from '../engine/values';
import type { Router } from '../http/http';

const TIMEOUT_MS = 15_000;
const MAX_PER_USER_HOUR = 30;
/** Testersatz für die SMSly-Antworten (nur Tests) */
export const smsHooks: { fetch?: typeof fetch } = {};

/* ------------------------------------------------------------------ SMSly-Client (veröffentlichter Vertrag) */
async function call(baseUrl: string, apiKey: string, path: string, payload?: unknown): Promise<{ status: number; body: Record<string, unknown> }> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    const res = await (smsHooks.fetch ?? fetch)(`${baseUrl}${path}`, {
      method: payload === undefined ? 'GET' : 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json', ...(payload === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: payload === undefined ? undefined : JSON.stringify(payload),
      redirect: 'error', // Zugangsdaten nie an eine andere Adresse weitergeben
      signal: ctl.signal,
    });
    const text = (await res.text()).slice(0, 64 * 1024);
    let body: unknown = {};
    try {
      body = JSON.parse(text);
    } catch {
      /* keine JSON-Antwort */
    }
    return { status: res.status, body: isRecord(body) ? body : {} };
  } finally {
    clearTimeout(timer);
  }
}

/** Zugang prüfen wie Altversion smsly.check: Guthaben und freigegebener Absender, keine SMS */
export async function smslyCheck(baseUrl: string, apiKey: string, sender: string): Promise<number> {
  const bal = await call(baseUrl, apiKey, '/balance').catch(() => null);
  if (!bal || bal.status !== 200 || !Number.isInteger(bal.body.credits)) throw new ApiError('unavailable', 'SMSly bestätigt den API-Zugang nicht. Schlüssel und Konto prüfen.');
  const snd = await call(baseUrl, apiKey, '/senders').catch(() => null);
  if (!snd || snd.status !== 200 || !Array.isArray(snd.body.senders)) throw new ApiError('unavailable', 'Freigegebene SMSly-Absender konnten nicht geprüft werden.');
  const names = (snd.body.senders as unknown[]).map((x) => (isRecord(x) ? x.sender_name : null));
  if (!names.includes(sender) && snd.body.allow_free_sender !== true) throw new ApiError('validation', 'Der gespeicherte Absender ist im eigenen SMSly-Konto nicht freigegeben.', [{ field: 'sender', message: 'Absender ist nicht freigegeben.' }]);
  return bal.body.credits as number;
}

/** Senden wie Altversion smsly.send: nur eindeutige Annahme gilt als angenommen; 401/402/403/429 abgewiesen, sonst unklar */
async function smslySend(baseUrl: string, apiKey: string, sender: string, to: string, message: string): Promise<{ state: SmsState; providerId: string | null; error: string | null }> {
  let r: { status: number; body: Record<string, unknown> };
  try {
    r = await call(baseUrl, apiKey, '/sms/send', { to, sender, message });
  } catch {
    // Die Übertragung kann nach der Annahme abgebrochen sein → nie automatisch wiederholen
    return { state: 'unknown', providerId: null, error: 'Antwort von SMSly nicht erhalten; Annahme unklar, kein automatischer Neuversand.' };
  }
  if (r.status === 200 && r.body.success === true && Number.isInteger(r.body.message_id) && ['pending', 'sent', 'delivered'].includes(String(r.body.status)))
    return { state: 'accepted', providerId: String(r.body.message_id), error: null };
  if ([401, 402, 403, 429].includes(r.status))
    return { state: 'failed', providerId: null, error: { 401: 'SMSly-Schlüssel abgelehnt.', 402: 'SMSly-Guthaben reicht nicht.', 403: 'SMSly verweigert den Versand (Absender oder Konto prüfen).', 429: 'SMSly begrenzt gerade den Versand.' }[r.status]! };
  // 422 kann „zur manuellen Prüfung zurückgehalten“ bedeuten – nie automatisch wiederholen
  return { state: 'unknown', providerId: null, error: `SMSly-Antwort ${r.status}: Annahme unklar, kein automatischer Neuversand.` };
}

/* ------------------------------------------------------------------ Einstellungen */
const KEY_AAD = ['sms_settings', 'api_key', '1'] as const;
async function loadSettingsRow(q: Queryable) {
  return (await q.query('SELECT * FROM sms_settings WHERE id = 1')).rows[0] as { sender: string; api_key: Buffer | null; version: number };
}
const toDto = (r: { sender: string; api_key: Buffer | null; version: number }): SmsSettings => ({
  sender: r.sender,
  apiKeyConfigured: !!r.api_key,
  configured: !!r.api_key && !!r.sender,
  version: r.version,
});
export async function smsConfigured(q: Queryable): Promise<boolean> {
  return toDto(await loadSettingsRow(q)).configured;
}

/* ------------------------------------------------------------------ Versand (gemeinsam für Oberfläche und Alarmierung) */
const rowToDto = (x: Record<string, unknown>): SmsMessage => ({
  id: x.id as string,
  createdAt: new Date(x.created_at as string).toISOString(),
  recipient: x.recipient as string,
  message: x.message as string,
  state: x.state as SmsState,
  purpose: x.purpose as SmsPurpose,
  providerId: (x.provider_id as string | null) ?? null,
  error: (x.error as string | null) ?? null,
  contactId: (x.contact_id as string | null) ?? null,
  userName: (x.user_name as string | null) ?? '',
});
const SELECT = `SELECT m.*, coalesce(u.display_name, 'System') AS user_name FROM sms_message m LEFT JOIN app_user u ON u.id = m.user_id`;

/**
 * Eine SMS genau einmal übergeben: gleiche Versandkennung mit gleichem Inhalt liefert den bisherigen Stand,
 * mit anderem Inhalt einen Konflikt. Ein „sending“ älter als 2 Minuten wird „unklar“, nie erneut gesendet.
 */
export async function sendSms(
  db: Db,
  keys: KeyRing,
  baseUrl: string,
  actor: Actor | null,
  input: SmsSendInput & { purpose: SmsPurpose },
): Promise<SmsMessage> {
  const errs = smsSendIssues(input);
  if (errs.length) throw new ApiError('validation', 'Bitte Eingaben prüfen.', errs);
  const hash = createHash('sha256').update(JSON.stringify([input.recipient, input.message, input.contactId ?? null, input.purpose])).digest();
  const claim = await withTx(db, async (tx) => {
    const prev = (await tx.query(`${SELECT} WHERE m.idempotency_key = $1 FOR UPDATE OF m`, [input.idempotencyKey])).rows[0];
    if (prev) {
      if (Buffer.compare(prev.payload_hash, hash) !== 0) throw new ApiError('conflict', 'Diese Versandkennung wurde bereits für eine andere Nachricht verwendet.');
      if (prev.state === 'sending' && Date.now() - new Date(prev.updated_at).getTime() > 120_000) {
        await tx.query("UPDATE sms_message SET state = 'unknown', error = 'Übertragung unterbrochen; kein automatischer Neuversand.', updated_at = now() WHERE id = $1", [prev.id]);
        return { existing: rowToDto({ ...prev, state: 'unknown', error: 'Übertragung unterbrochen; kein automatischer Neuversand.' }) };
      }
      return { existing: rowToDto(prev) };
    }
    if (actor && input.purpose === 'manual') {
      const n = Number((await tx.query("SELECT count(*) AS n FROM sms_message WHERE user_id = $1 AND created_at > now() - interval '1 hour'", [actor.user.id])).rows[0].n);
      if (n >= MAX_PER_USER_HOUR) throw new ApiError('conflict', `Höchstens ${MAX_PER_USER_HOUR} SMS je Stunde und Benutzer. Bitte später erneut versuchen.`);
    }
    if (input.contactId) {
      if (!UUID_RE.test(input.contactId) || !(await tx.query('SELECT 1 FROM contact WHERE id = $1 AND deleted_at IS NULL', [input.contactId])).rowCount)
        throw new ApiError('validation', 'Kontakt nicht gefunden.', [{ field: 'contactId', message: 'Kontakt nicht gefunden.' }]);
    }
    const s = await loadSettingsRow(tx);
    if (!s.api_key || !s.sender) throw new ApiError('unavailable', 'SMS ist noch nicht eingerichtet (Einstellungen → SMS).');
    const id = randomUUID();
    await tx.query(
      `INSERT INTO sms_message (id, idempotency_key, user_id, contact_id, purpose, recipient, message, payload_hash, state)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'sending')`,
      [id, input.idempotencyKey, actor?.user.id ?? null, input.contactId ?? null, input.purpose, input.recipient, input.message, hash],
    );
    return { id, sender: s.sender, apiKey: decField(keys.sharedKey(), ...KEY_AAD, s.api_key) };
  });
  if ('existing' in claim) return claim.existing!;
  const result = await smslySend(baseUrl, claim.apiKey, claim.sender, input.recipient, input.message);
  await withTx(db, async (tx) => {
    await tx.query('UPDATE sms_message SET state = $2, provider_id = $3, error = $4, updated_at = now() WHERE id = $1', [claim.id, result.state, result.providerId, result.error]);
    if (actor) {
      await audit(tx, actor, 'sms', claim.id, 'create', `SMS an ${input.recipient}: ${result.state === 'accepted' ? 'vom Anbieter angenommen' : result.state === 'failed' ? 'abgewiesen' : 'Status unklar'}`);
      // Tätigkeit „SMS“ beim Kontakt (nicht verrechenbar), nur bei Annahme oder unklarem Stand
      if (input.contactId && result.state !== 'failed') {
        const local = new Intl.DateTimeFormat('sv-SE', { timeZone: regionTimeZone(), year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date());
        const [d, t] = local.split(' ');
        await tx.query('UPDATE activity SET position = position + 1 WHERE contact_id = $1', [input.contactId]);
        await tx.query(
          `INSERT INTO activity (id, contact_id, service, product, duration_hours, info, occurred_on, occurred_at, billable, billed, source, created_by, position)
           VALUES ($1, $2, '', '', 0, $3, $4, $5, false, false, 'sms', $6, 0)`,
          [randomUUID(), input.contactId, `SMS an ${input.recipient}: ${input.message}`.slice(0, 2000), d, t, actor.user.id],
        );
        await tx.query('UPDATE contact SET version = version + 1, updated_at = now(), updated_by = $2 WHERE id = $1', [input.contactId, actor.user.id]);
      }
    }
  });
  return rowToDto((await db.query(`${SELECT} WHERE m.id = $1`, [claim.id])).rows[0]);
}

export function registerSmsRoutes(r: Router, { db, config }: AppDeps): void {
  r.get('/api/v1/sms/settings', async (req) => {
    requirePerm(actorOf(req), 'contacts.read');
    return toDto(await loadSettingsRow(db));
  });

  r.put('/api/v1/sms/settings', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'settings.manage');
    const b = await req.body();
    if (!isRecord(b) || typeof b.sender !== 'string' || typeof b.expectedVersion !== 'number') throw new ApiError('validation', 'Erwartet { sender, expectedVersion }.');
    const apiKey = typeof b.apiKey === 'string' ? b.apiKey.trim() : '';
    const errs = smsSettingsIssues({ sender: b.sender, apiKey });
    if (errs.length) throw new ApiError('validation', 'Bitte Eingaben prüfen.', errs);
    if (apiKey && !req.keys.available) throw new ApiError('unavailable', 'Verschlüsselung ist nicht konfiguriert (CMX_INSTANCE_KEY).');
    return withTx(db, async (tx) => {
      const cur = (await tx.query('SELECT * FROM sms_settings WHERE id = 1 FOR UPDATE')).rows[0];
      if (cur.version !== b.expectedVersion) throw new ApiError('conflict', 'Die SMS-Einstellungen wurden inzwischen geändert. Bitte neu laden.');
      const key = b.clearApiKey === true ? null : apiKey ? encField(req.keys.sharedKey(), ...KEY_AAD, apiKey) : cur.api_key;
      const row = (await tx.query('UPDATE sms_settings SET sender = $1, api_key = $2, version = version + 1, updated_at = now(), updated_by = $3 WHERE id = 1 RETURNING *', [String(b.sender).trim(), key, actor.user.id])).rows[0];
      await audit(tx, actor, 'settings', '00000000-0000-0000-0000-000000000001', 'update', `SMS-Einstellungen gespeichert${apiKey ? ' (neuer API-Schlüssel)' : b.clearApiKey === true ? ' (API-Schlüssel entfernt)' : ''}`);
      return toDto(row);
    });
  });

  r.post('/api/v1/sms/check', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'settings.manage');
    const s = await loadSettingsRow(db);
    if (!s.api_key || !s.sender) throw new ApiError('validation', 'Zuerst API-Schlüssel und Absender speichern.');
    const credits = await smslyCheck(config.smslyUrl, decField(req.keys.sharedKey(), ...KEY_AAD, s.api_key), s.sender);
    return { credits };
  });

  r.post('/api/v1/sms/send', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'contacts.write');
    const b = await req.body();
    if (!isRecord(b)) throw new ApiError('validation', 'Erwartet { idempotencyKey, recipient, message }.');
    const input: SmsSendInput = {
      idempotencyKey: String(b.idempotencyKey ?? ''),
      recipient: String(b.recipient ?? '').trim(),
      message: String(b.message ?? '').slice(0, SMS_MAX_LENGTH + 1),
      contactId: typeof b.contactId === 'string' && b.contactId ? b.contactId.toLowerCase() : null,
    };
    if (!SMS_NUMBER_RE.test(input.recipient)) input.recipient = String(b.recipient ?? '').replace(/[\s().\-/]/g, '');
    return sendSms(db, req.keys, config.smslyUrl, actor, { ...input, purpose: 'manual' });
  });

  r.get('/api/v1/sms/outbox', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'contacts.read');
    const admin = actor.user.role === 'admin';
    const rows = (await db.query(`${SELECT} WHERE ($1 OR m.user_id = $2) ORDER BY m.created_at DESC LIMIT 200`, [admin, actor.user.id])).rows;
    return rows.map(rowToDto);
  });
}
