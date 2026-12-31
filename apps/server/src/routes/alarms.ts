/**
 * 8.5 Alarmierung wie Altversion (alerts_app.py, alert_service.py; Projects MONITORING.md):
 * Eingang `POST /api/v1/monitoring/:source` mit eigenem Alarm-Schlüssel je Quelle (keine Browseranmeldung),
 * ein Support-Ticket „[System] …“ je aktivem Vorfall, Entstörung als interner Kommentar, erneuter Ausfall nach
 * Entstörung bzw. nach abgeschlossenem/gelöschtem Ticket erhält ein neues Ticket. Veraltete Ereignisse ändern nichts.
 * Alarmempfänger per E-Mail (E-Mail-Absender, Regel 146) und SMS (SMSly); je Vorfallzustand höchstens einmal.
 */
import {
  ALARM_SOURCES,
  lightFromPlain,
  ApiError,
  isAlarmSource,
  normalizeAlarm,
  AlarmPayloadError,
  ALARM_RAW_MAX,
  alarmTicketText,
  SMS_NUMBER_RE,
  smsNumber,
  type AlarmEvent,
  type AlarmDeliveryState,
  type AlarmIncident,
  type AlarmKey,
  type AlarmSettings,
  type AlarmSource,
  NO_SYSTEM_MAILBOX,
} from '@cmx/contracts';
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { actorOf, type AppDeps } from '../app';
import { audit } from '../audit';
import type { KeyRing } from '../auth/keys';
import type { ServerConfig } from '../config';
import { withTx, type Db, type Queryable, type Tx } from '../db/pool';
import { statusColumns } from '../entities';
import { requirePerm } from '../engine/repo';
import { isRecord, UUID_RE } from '../engine/values';
import { RawResponse, type Req, type Router } from '../http/http';
import { notifyAdmins } from '../mail/ticket-inbound';
import { alarmSenderName, systemMailbox } from '../mail/senders';
import { sendMail, type MailMessage, type SmtpConfig } from '../mail/smtp';
import { sendSms, smsConfigured } from './sms';
import { holdAlarm } from '../hostsec/reboot';
import { storePatchRun } from '../monitoring/patch-hosts';
import { storePatchHosts } from '../monitoring/overview';

const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest();
const EMAIL_RE = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;
/** Testersatz für den E-Mail-Versand */
export const alarmHooks: { transport?: (cfg: SmtpConfig, msg: MailMessage) => Promise<unknown> } = {};
/** laufende Benachrichtigungen (nach dem Commit, ohne den Eingang zu blockieren) */
const pending = new Set<Promise<void>>();
export const flushAlarmDeliveries = async () => {
  while (pending.size) await Promise.allSettled([...pending]);
};

/* ------------------------------------------------------------------ Begrenzung von Fehlversuchen am Eingang */
const failures = new Map<string, number[]>();
const recent = (k: string) => (failures.get(k) ?? []).filter((t) => Date.now() - t < 15 * 60_000);
export const resetAlarmFailures = () => failures.clear();

/* ------------------------------------------------------------------ Einstellungen */
async function settingsRow(q: Queryable) {
  return (await q.query(`SELECT email, phone, version FROM alarm_settings WHERE id = 1`)).rows[0] as {
    email: string;
    phone: string;
    version: number;
  };
}
const settingsDto = async (q: Queryable): Promise<AlarmSettings> => {
  const r = await settingsRow(q);
  return { email: r.email, phone: r.phone, mailSenderName: await alarmSenderName(q), version: r.version };
};

/* ------------------------------------------------------------------ Versand */
/** An alle eingerichteten Alarmempfänger senden; je (Vorfall, Art, Zyklus, Kanal) höchstens einmal */
async function deliver(db: Db, keys: KeyRing, config: Pick<ServerConfig, 'smslyUrl'>, incidentId: string | null, kind: 'firing' | 'resolved' | 'test', cycle: number, subject: string, text: string, only?: 'email' | 'sms', allowed?: readonly ('email' | 'sms')[]) {
  const s = await settingsRow(db);
  const out: Record<string, { state: AlarmDeliveryState; error: string | null }> = {};
  for (const channel of ['email', 'sms'] as const) {
    if (only && only !== channel) continue;
    // Alarmregeln: Kanäle je Ereignis (SMS nur bei dringend, manche Regeln ohne Benachrichtigung)
    if (allowed && !allowed.includes(channel)) continue;
    const recipient = channel === 'email' ? s.email : s.phone;
    if (!recipient) {
      out[channel] = { state: 'not_configured', error: channel === 'email' ? 'Kein E-Mail-Empfänger hinterlegt.' : 'Keine Mobilnummer hinterlegt.' };
      continue;
    }
    const id = randomUUID();
    const claimed = (
      await db.query(
        `INSERT INTO alarm_delivery (id, incident_id, kind, cycle, channel, recipient, state) VALUES ($1, $2, $3, $4, $5, $6, 'sending')
         ON CONFLICT (incident_id, kind, cycle, channel) DO NOTHING RETURNING id`,
        [id, incidentId, kind, kind === 'test' ? Date.now() % 2_000_000_000 : cycle, channel, recipient],
      )
    ).rowCount;
    if (!claimed) continue;
    let state: AlarmDeliveryState = 'failed';
    let error: string | null = null;
    if (channel === 'email') {
      const smtp = await systemMailbox(db, keys, 'alarms').catch(() => null);
      if (!smtp) {
        state = 'not_configured';
        error = NO_SYSTEM_MAILBOX;
      } else {
        try {
          await (alarmHooks.transport ?? sendMail)(smtp.cfg, { from: smtp.from, to: recipient, subject, text, attachments: [] });
          state = 'accepted';
        } catch (e) {
          state = 'failed';
          error = ((e as Error).message || 'Versand fehlgeschlagen').slice(0, 300);
        }
      }
    } else if (!(await smsConfigured(db))) {
      state = 'not_configured';
      error = 'SMS ist nicht eingerichtet (Einstellungen → SMS).';
    } else {
      try {
        const m = await sendSms(db, keys, config.smslyUrl, null, { idempotencyKey: `alarm-${id}`, recipient, message: `${subject}\n${text}`.slice(0, 1530), purpose: kind === 'test' ? 'test' : 'alarm' });
        state = m.state === 'sending' ? 'unknown' : m.state;
        error = m.error;
      } catch (e) {
        state = 'failed';
        error = ((e as Error).message || 'Versand fehlgeschlagen').slice(0, 300);
      }
    }
    await db.query('UPDATE alarm_delivery SET state = $2, error = $3 WHERE id = $1', [id, state, error]);
    out[channel] = { state, error };
  }
  return out;
}

/* ------------------------------------------------------------------ Eingang */
async function addComment(tx: Tx, ticketId: string, text: string) {
  await tx.query("INSERT INTO record_comment (id, entity, entity_id, author_user_id, text, visibility) VALUES ($1, 'ticket', $2, NULL, $3, 'internal')", [randomUUID(), ticketId, lightFromPlain(text.slice(0, 20_000)).slice(0, 20_000)]);
}

/** Ticket von selbst schliessen, mit Eintrag im Verlauf; schon Geschlossenes und Gelöschtes bleibt, wie es ist */
async function closeTicket(tx: Tx, ticketId: string, reason: string) {
  const st = await statusColumns(tx, 'project.ticketStatus', { status: 'closed', statusId: null }, null);
  const t = (await tx.query("UPDATE ticket SET status = $2, status_id = $3, version = version + 1, updated_at = now() WHERE id = $1 AND deleted_at IS NULL AND status <> 'closed' RETURNING number, created_at", [ticketId, st.status, st.status_id])).rows[0];
  if (!t) return;
  await tx.query("INSERT INTO ticket_status_history (ticket_id, status, at) SELECT $1, 'open', $2 WHERE NOT EXISTS (SELECT 1 FROM ticket_status_history WHERE ticket_id = $1)", [ticketId, t.created_at]);
  await tx.query('INSERT INTO ticket_status_history (ticket_id, status) VALUES ($1, $2)', [ticketId, st.status]);
  await addComment(tx, ticketId, `[System] ${reason}`);
  await audit(tx, null, 'ticket', ticketId, 'update', `${t.number} automatisch geschlossen`);
}

/** Rohdaten ablegen; bei einer Wiederholung steht das Neueste zuoberst */
async function storeRaw(tx: Tx, ticketId: string, raw: string | undefined, append: boolean) {
  if (!raw) return;
  await tx.query(
    `INSERT INTO ticket_raw (ticket_id, text) VALUES ($1, left($2, $4)) ON CONFLICT (ticket_id) DO UPDATE SET text = CASE WHEN $3 THEN left($2 || E'\n\n' || ticket_raw.text, $4) ELSE left($2, $4) END`,
    [ticketId, raw, append, ALARM_RAW_MAX],
  );
}

/**
 * Bis 1.0.78 gab es für Sicherheitslücken ein Ticket je Regel (mit dem Rohtext von Wazuh) und eines je Server und Tag.
 * Sobald der Server sein gemeinsames Ticket hat bzw. keine Lücke mehr, sind die alten erledigt.
 */
async function closeOldVulnTickets(tx: Tx, server: string, number: string | null) {
  const old = (
    await tx.query(
      `SELECT i.id, i.ticket_id FROM alarm_incident i LEFT JOIN ticket t ON t.id = i.ticket_id
        WHERE i.source = 'wazuh' AND i.state = 'firing'
          AND ((starts_with(i.incident_key, 'vuln:' || $1 || ':') AND right(i.incident_key, 10) ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$')
               OR (starts_with(i.incident_key, 'rule:') AND right(i.incident_key, length($1) + 1) = ':' || $1 AND t.description LIKE '%"vulnerability":%'))
        FOR UPDATE OF i`,
      [server],
    )
  ).rows;
  for (const o of old) {
    if (o.ticket_id) await closeTicket(tx, o.ticket_id, number ? `Automatisch geschlossen: Alle Sicherheitslücken dieses Servers stehen jetzt zusammen im Ticket ${number}.` : 'Automatisch geschlossen: Auf diesem Server ist keine kritische oder hohe Sicherheitslücke mehr bekannt.');
    await tx.query("UPDATE alarm_incident SET state = 'resolved' WHERE id = $1", [o.id]);
  }
}

/**
 * Alarm-Eingang (Ticket „[System] …“, Benachrichtigung) – für den Webhook und für eigene Prüfungen von CMX
 * (Quelle „system“, z. B. stündlicher Sicherheitsstatus der Server).
 */
export function alarmIntake(db: Db, config: ServerConfig) {
  type Notify = { kind: 'firing' | 'resolved'; incidentId: string; cycle: number; summary: string; ticketId: string | null; number: string | null; channels: ('email' | 'sms')[]; news?: string };
  async function intake(source: AlarmSource, payload: unknown, keys: KeyRing) {
    let ev;
    try {
      ev = normalizeAlarm(source, payload, Math.floor(Date.now() / 1000));
    } catch (e) {
      if (e instanceof AlarmPayloadError) throw new ApiError('validation', e.message);
      throw e;
    }
    const hash = sha(JSON.stringify(payload));
    const res = await withTx(db, async (tx) => {
      const prev = (await tx.query('SELECT payload_hash, incident_id FROM alarm_event WHERE source = $1 AND event_id = $2', [source, ev.eventId])).rows[0];
      if (prev) {
        if (Buffer.compare(prev.payload_hash, hash) !== 0) throw new ApiError('conflict', 'Diese Ereignis-ID wurde bereits mit anderem Inhalt gemeldet.');
        const inc = (await tx.query('SELECT ticket_id FROM alarm_incident WHERE id = $1', [prev.incident_id])).rows[0];
        return { out: { schema: 1, accepted: true, duplicate: true, incident_id: prev.incident_id, ticket_id: inc?.ticket_id ?? null }, notify: null as Notify | null };
      }
      let inc = (await tx.query('SELECT i.*, t.deleted_at AS t_deleted, t.status AS t_status, t.number AS t_number FROM alarm_incident i LEFT JOIN ticket t ON t.id = i.ticket_id WHERE i.source = $1 AND i.incident_key = $2 FOR UPDATE OF i', [source, ev.incidentKey])).rows[0];
      const stale = inc && (Number(inc.last_occurred_at) > ev.occurredAt || (Number(inc.last_occurred_at) === ev.occurredAt && inc.last_sequence > ev.sequence));
      let notify: Notify | null = null;
      const isNew = !inc;
      /** neu angelegtes oder nachgeführtes Ticket: Prüfwert des geschriebenen Texts */
      let written: Buffer | null = null;
      if (!inc) {
        if (ev.state === 'resolved') {
          // Entstörung ohne bekannten Vorfall: nur belegen
          inc = (await tx.query("INSERT INTO alarm_incident (id, source, incident_key, summary, state, severity, last_occurred_at, last_sequence, events) VALUES ($1, $2, $3, $4, 'resolved', $5, $6, $7, 1) RETURNING *", [randomUUID(), source, ev.incidentKey, ev.summary, ev.severity, ev.occurredAt, ev.sequence])).rows[0];
        } else {
          const t = await newTicket(tx, ev, source);
          written = t.hash;
          inc = (await tx.query("INSERT INTO alarm_incident (id, source, incident_key, summary, state, severity, ticket_id, last_occurred_at, last_sequence, events) VALUES ($1, $2, $3, $4, 'firing', $5, $6, $7, $8, 1) RETURNING *", [randomUUID(), source, ev.incidentKey, ev.summary, ev.severity, t.id, ev.occurredAt, ev.sequence])).rows[0];
          notify = { kind: 'firing', incidentId: inc.id, cycle: 1, summary: ev.summary, ticketId: t.id, number: t.number, channels: ev.channels };
        }
      } else if (stale) {
        await tx.query('UPDATE alarm_incident SET events = events + 1 WHERE id = $1', [inc.id]);
      } else if (ev.state === 'firing') {
        const ticketOpen = inc.ticket_id && !inc.t_deleted && inc.t_status !== 'closed';
        if (ev.replace && inc.state === 'firing' && (ticketOpen || !ev.news)) {
          // ganzer Stand: Text nachführen; ist das Ticket zu und nichts neu, bleibt es dabei
          let again = false;
          if (ticketOpen) {
            written = await updateTicket(tx, ev, source, inc.ticket_id, inc.ticket_text_hash);
            if (ev.news) await addComment(tx, inc.ticket_id, `[System] ${ev.news}`);
            again = !!ev.news && !!ev.notifyAgain;
          }
          inc = (await tx.query('UPDATE alarm_incident SET summary = $2, severity = $3, cycle = cycle + $4, last_occurred_at = $5, last_sequence = $6, last_event_at = now(), events = events + 1 WHERE id = $1 RETURNING *, (SELECT number FROM ticket t WHERE t.id = ticket_id) AS t_number', [inc.id, ev.summary, ev.severity, again ? 1 : 0, ev.occurredAt, ev.sequence])).rows[0];
          if (again) notify = { kind: 'firing', incidentId: inc.id, cycle: inc.cycle, summary: ev.summary, ticketId: inc.ticket_id, number: inc.t_number, channels: ev.channels, news: ev.news };
        } else if (inc.state === 'resolved' || !ticketOpen) {
          // erneuter Ausfall nach Entstörung bzw. abgeschlossenem/gelöschtem Ticket → neues Ticket
          const t = await newTicket(tx, ev, source);
          written = t.hash;
          inc = (await tx.query("UPDATE alarm_incident SET state = 'firing', summary = $2, severity = $3, ticket_id = $4, cycle = cycle + 1, last_occurred_at = $5, last_sequence = $6, last_event_at = now(), events = events + 1 WHERE id = $1 RETURNING *", [inc.id, ev.summary, ev.severity, t.id, ev.occurredAt, ev.sequence])).rows[0];
          notify = { kind: 'firing', incidentId: inc.id, cycle: inc.cycle, summary: ev.summary, ticketId: t.id, number: t.number, channels: ev.channels };
        } else {
          // weiterer Alarm desselben aktiven Vorfalls: gleiches Ticket, Kommentar höchstens alle 15 Minuten
          const comment = !inc.last_comment_at || Date.now() - new Date(inc.last_comment_at).getTime() > 15 * 60_000;
          if (comment) await addComment(tx, inc.ticket_id, `[System] Erneut gemeldet: ${ev.summary}${ev.what ? `\n\n${[ev.what, ...(ev.details ?? [])].join('\n')}` : ev.message ? `\n\n${ev.message}` : ''}`);
          await storeRaw(tx, inc.ticket_id, ev.raw, true);
          await tx.query(`UPDATE alarm_incident SET last_occurred_at = $2, last_sequence = $3, last_event_at = now(), events = events + 1${comment ? ', last_comment_at = now()' : ''} WHERE id = $1`, [inc.id, ev.occurredAt, ev.sequence]);
        }
      } else {
        // Entstörung: Zustand und Verlauf aktualisieren, Ticketstatus bleibt (Abschluss durch Menschen)
        if (inc.state === 'firing') {
          if (inc.ticket_id && ev.closeTicket) await closeTicket(tx, inc.ticket_id, `Automatisch geschlossen: ${ev.message || ev.summary}`);
          else if (inc.ticket_id && !inc.t_deleted) await addComment(tx, inc.ticket_id, `[System] Entstört: ${ev.summary}${ev.message ? `\n\n${ev.message}` : ''}`);
          notify = { kind: 'resolved', incidentId: inc.id, cycle: inc.cycle, summary: ev.summary, ticketId: inc.ticket_id, number: inc.t_number ?? null, channels: ev.channels };
        }
        await tx.query("UPDATE alarm_incident SET state = 'resolved', last_occurred_at = $2, last_sequence = $3, last_event_at = now(), events = events + 1 WHERE id = $1", [inc.id, ev.occurredAt, ev.sequence]);
      }
      if (written) await tx.query('UPDATE alarm_incident SET ticket_text_hash = $2 WHERE id = $1', [inc.id, written]);
      if (isNew && source === 'wazuh' && ev.incidentKey === `vulns:${ev.resource}`) await closeOldVulnTickets(tx, ev.resource, notify?.number ?? null);
      await tx.query('INSERT INTO alarm_event (source, event_id, payload_hash, incident_id) VALUES ($1, $2, $3, $4)', [source, ev.eventId, hash, inc.id]);
      if (notify) await notifyAdmins(tx, notify.kind === 'firing' ? `Systemalarm${notify.number ? ` ${notify.number}` : ''}` : 'Systemalarm behoben', notify.summary, notify.ticketId ? `#/tickets/${notify.ticketId}?module=tickets` : '#/monitoring?module=monitoring');
      const cur = (await tx.query('SELECT ticket_id FROM alarm_incident WHERE id = $1', [inc.id])).rows[0];
      return { out: { schema: 1, accepted: true, incident_id: inc.id, ticket_id: cur.ticket_id, stale: !!stale }, notify };
    });
    if (res.notify && res.notify.channels.length) {
      const n = res.notify;
      const link = n.ticketId ? `${config.publicOrigin}/#/tickets/${n.ticketId}?module=tickets` : config.publicOrigin;
      const label = n.kind === 'firing' ? 'Systemalarm' : 'Systemalarm behoben';
      const p = deliver(db, keys, config, n.incidentId, n.kind, n.cycle, `CMX One: ${label} – ${n.summary}`.slice(0, 200), `${label}${n.number ? ` (Ticket ${n.number})` : ''}: ${n.summary}${n.news ? `\n${n.news}` : ''}\nTicket ansehen: ${link}`, undefined, n.channels)
        .then(() => undefined)
        .catch(() => undefined);
      pending.add(p);
      void p.finally(() => pending.delete(p));
    }
    return res.out;
  }
  /** Betreff und Beschreibung des Tickets */
  async function ticketText(tx: Tx, ev: AlarmEvent, source: AlarmSource): Promise<{ subject: string; description: string; hash: Buffer }> {
    const subject = `[System] ${ev.summary}`.slice(0, 255);
    // Link zum Ereignis im auslösenden Dienst (Footer-Dienst), sonst zur Alarmübersicht in CMX
    const svc = ({ 'uptime-kuma': 'uptime', beszel: 'servers', wazuh: 'security', patchmon: 'patch' } as const)[source as 'patchmon'];
    const base = svc ? config.serviceLinks[svc]?.replace(/\/$/, '') : undefined;
    // möglichst genau auf das auslösende Objekt (15.12.2026): Monitor in Uptime Kuma, Host in PatchMon, das Ereignis selbst in Wazuh (24.12.2026)
    let exact: string | null = null;
    const mon = /^monitor:(\d{1,9})$/.exec(ev.incidentKey);
    if (base && source === 'uptime-kuma' && mon) exact = `${base}/dashboard/${mon[1]}`;
    if (base && ev.link) exact = base + ev.link;
    if (base && source === 'patchmon' && ev.resource) {
      const h = (await tx.query('SELECT host_id FROM monitor_patch_host WHERE lower(name) = lower($1) LIMIT 1', [ev.resource])).rows[0]?.host_id as string | undefined;
      if (h && /^[A-Za-z0-9-]{1,64}$/.test(h)) exact = `${base}/hosts/${h}`;
    }
    const done = (description: string) => ({ subject, description, hash: sha(`${subject}\n${description}`) });
    if (ev.what) {
      const links = [];
      if (exact || base) links.push({ url: (exact || base)!, label: `In ${ALARM_SOURCES[source]} ansehen` });
      if (ev.instanceIds?.length) {
        const sites = (await tx.query("SELECT id, coalesce(nullif(btrim(domain), ''), name) AS name FROM instance WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL ORDER BY 2", [ev.instanceIds])).rows;
        for (const s of sites) links.push({ url: `${config.publicOrigin}/#/instances/${s.id}?module=server`, label: `Website ${s.name} in CMX One öffnen` });
      }
      if (ev.serverId) links.push({ url: `${config.publicOrigin}/#/servers/${ev.serverId}?module=server`, label: 'Server in CMX One öffnen' });
      if (ev.itemId) links.push({ url: `${config.publicOrigin}/#/inventory/${ev.itemId}?module=inventory`, label: 'Gerät in CMX One öffnen' });
      return done(alarmTicketText(ev, links));
    }
    const eventLink = exact || base || `${config.publicOrigin}/#/monitoring/alarms?module=monitoring`;
    const cmxLink = `${config.publicOrigin}/#/monitoring/${/^[a-z-]{2,20}$/.test(source) ? source : 'alarms'}?module=monitoring`;
    const desc = `${ev.message || ev.summary}\n\nEreignis öffnen: ${eventLink}\nVorfall in CMX: ${cmxLink}\n\nQuelle: ${source}${ev.resource ? `\nRessource: ${ev.resource}` : ''}\nVorfall: ${ev.incidentKey}\nSchwere: ${ev.severity}`;
    return done(lightFromPlain(desc.slice(0, 100_000)));
  }
  /** Stand im Ticket ersetzen; hat jemand Betreff oder Text geändert, bleibt beides stehen */
  async function updateTicket(tx: Tx, ev: AlarmEvent, source: AlarmSource, ticketId: string, last: Buffer | null): Promise<Buffer | null> {
    await storeRaw(tx, ticketId, ev.raw, false);
    const x = await ticketText(tx, ev, source);
    const cur = (await tx.query('SELECT subject, description FROM ticket WHERE id = $1 FOR UPDATE', [ticketId])).rows[0];
    if (last?.equals(x.hash) || !last?.equals(sha(`${cur.subject}\n${cur.description}`))) return last;
    await tx.query('UPDATE ticket SET subject = $2, description = $3, version = version + 1, updated_at = now() WHERE id = $1', [ticketId, x.subject, x.description]);
    return x.hash;
  }
  async function newTicket(tx: Tx, ev: AlarmEvent, source: AlarmSource) {
    const st = await statusColumns(tx, 'project.ticketStatus', { status: 'open', statusId: null }, null);
    const id = randomUUID();
    const { subject, description, hash } = await ticketText(tx, ev, source);
    const number = (
      await tx.query(`INSERT INTO ticket (id, subject, description, status, status_id, priority, group_id, contact_id) VALUES ($1, $2, $3, $4, $5, $6, (SELECT id FROM lookup_value WHERE type = 'ticket.group' AND normalized = 'system' AND active), (SELECT id FROM contact WHERE id = $7 AND deleted_at IS NULL)) RETURNING number`, [id, subject, description, st.status, st.status_id, ev.priority, ev.contactId ?? null])
    ).rows[0].number as string;
    await audit(tx, null, 'ticket', id, 'create', `${number} aus Systemalarm (${source}) angelegt`);
    await storeRaw(tx, id, ev.raw, false);
    return { id, number, hash };
  }
  return intake;
}

export function registerAlarmRoutes(r: Router, { db, config }: AppDeps): void {
  const intake = alarmIntake(db, config);
  /** Alarm-Schlüssel der Quelle prüfen; sonst die fertige Absage */
  const keyed = async (req: Req, source: string): Promise<{ id: string } | RawResponse> => {
    const ip = req.ip ?? '-';
    if (recent(`ip:${ip}`).length >= 20) return new RawResponse(429, { 'Retry-After': '900', 'Content-Type': 'application/json' }, JSON.stringify({ error: 'Zu viele Fehlversuche.' }));
    const token = /^Bearer\s+(\S{20,200})$/i.exec(String(req.raw.headers.authorization ?? ''))?.[1] ?? '';
    const key = isAlarmSource(source) && token ? (await db.query('SELECT id, source, token_hash FROM alarm_key WHERE source = $1', [source])).rows.find((k) => timingSafeEqual(k.token_hash, sha(token))) : undefined;
    if (!key) {
      failures.set(`ip:${ip}`, [...recent(`ip:${ip}`), Date.now()]);
      return new RawResponse(401, { 'WWW-Authenticate': 'Bearer', 'Content-Type': 'application/json' }, JSON.stringify({ error: 'Alarm-Schlüssel ungültig.' }));
    }
    await db.query("UPDATE alarm_key SET last_used_at = now() WHERE id = $1 AND (last_used_at IS NULL OR last_used_at < now() - interval '1 minute')", [key.id]);
    return key;
  };
  // Linux-PCs von Kunden (Regel 189): Damit unterscheidet services/wazuh/alarms.py sie von den Servern
  r.get(
    '/api/v1/monitoring/wazuh/devices',
    async (req) => {
      const key = await keyed(req, 'wazuh');
      if (key instanceof RawResponse) return key;
      const rows = (await db.query("SELECT w.agent_name, i.id, i.inventory_number || ' ' || i.name AS label, i.contact_id FROM device_watch w JOIN inventory_item i ON i.id = w.item_id WHERE w.enrolled_at IS NOT NULL AND w.wanted <> 'entfernen'")).rows;
      return { pcs: Object.fromEntries(rows.map((x) => [x.agent_name, { item: x.id, label: x.label, contact: x.contact_id }])) };
    },
    { public: true, noCsrf: true },
  );
  r.post(
    '/api/v1/monitoring/:source',
    async (req) => {
      const source = String(req.params.source ?? '').replace(/^uptime_kuma$/, 'uptime-kuma').replace(/^cmx_guard$/, 'cmx-guard');
      const key = await keyed(req, source);
      if (key instanceof RawResponse) return key;
      const body = await req.body();
      // Bereich Monitoring: Stand aller PatchMon-Hosts (kein Alarmereignis)
      if (source === 'patchmon' && isRecord(body) && body.kind === 'patchmon-hosts') return storePatchHosts(db, body);
      // Direkt in PatchMon gestartete Updates als Notiz am Server (Regel 162)
      if (source === 'patchmon' && isRecord(body) && body.kind === 'patchmon-run') return storePatchRun(db, body.run);
      const items = Array.isArray(body) ? body : [body];
      if (Array.isArray(body) && (source !== 'crowdsec' || body.length > 100)) throw new ApiError('validation', 'Ein Alarmstapel ist nur für CrowdSec (höchstens 100) zulässig.');
      const results = [];
      for (const item of items) results.push((await holdAlarm(db, source as AlarmSource, item)) ? { schema: 1, accepted: true, held: true } : await intake(source as AlarmSource, item, req.keys));
      return Array.isArray(body) ? { schema: 1, accepted: true, items: results } : results[0];
    },
    { public: true, noCsrf: true },
  );

  /* ------------------------------------------------------------------ Verwaltung (nur Administration) */
  r.get('/api/v1/alarms/settings', async (req) => {
    requirePerm(actorOf(req), 'settings.manage');
    return settingsDto(db);
  });
  r.put('/api/v1/alarms/settings', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'settings.manage');
    const b = await req.body();
    if (!isRecord(b) || typeof b.email !== 'string' || typeof b.phone !== 'string' || typeof b.expectedVersion !== 'number') throw new ApiError('validation', 'Erwartet { email, phone, expectedVersion }.');
    const email = b.email.trim();
    const phone = b.phone.trim() ? (smsNumber(b.phone) ?? b.phone.trim()) : '';
    const errs = [];
    if (email && (email.length > 254 || !EMAIL_RE.test(email))) errs.push({ field: 'email', message: 'Bitte eine gültige E-Mail-Adresse eingeben.' });
    if (phone && !SMS_NUMBER_RE.test(phone)) errs.push({ field: 'phone', message: 'Mobiltelefonnummer im internationalen Format eingeben, z. B. +41791234567.' });
    if (errs.length) throw new ApiError('validation', 'Bitte Eingaben prüfen.', errs);
    await withTx(db, async (tx) => {
      const cur = (await tx.query('SELECT version FROM alarm_settings WHERE id = 1 FOR UPDATE')).rows[0];
      if (cur.version !== b.expectedVersion) throw new ApiError('conflict', 'Die Alarm-Einstellungen wurden inzwischen geändert. Bitte neu laden.');
      // Ohne eigenes Absender-Konto gehen E-Mails vom persönlichen Postfach der speichernden Administration aus
      await tx.query('UPDATE alarm_settings SET email = $1, phone = $2, sender_user_id = $3, version = version + 1, updated_at = now() WHERE id = 1', [email, phone, actor.user.id]);
      await audit(tx, actor, 'settings', '00000000-0000-0000-0000-000000000002', 'update', 'Alarmempfänger gespeichert');
    });
    return settingsDto(db);
  });
  r.post('/api/v1/alarms/test', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'settings.manage');
    const b = await req.body();
    const channel = isRecord(b) && (b.channel === 'email' || b.channel === 'sms') ? b.channel : null;
    if (!channel) throw new ApiError('validation', 'Kanal email oder sms erwartet.');
    const last = (await db.query("SELECT created_at FROM alarm_delivery WHERE kind = 'test' AND channel = $1 ORDER BY created_at DESC LIMIT 1", [channel])).rows[0];
    if (last && Date.now() - new Date(last.created_at).getTime() < 30_000) throw new ApiError('conflict', 'Bitte 30 Sekunden bis zum nächsten Test warten.');
    const out = await deliver(db, req.keys, config, null, 'test', 0, 'CMX One: Test der Alarmbenachrichtigung', 'Dies ist eine Testnachricht der Alarmierung von CMX One.', channel);
    await audit(db, actor, 'settings', '00000000-0000-0000-0000-000000000002', 'update', `Test-${channel === 'email' ? 'E-Mail' : 'SMS'} der Alarmierung: ${out[channel]?.state ?? 'nicht gesendet'}`);
    return out[channel] ?? { state: 'not_configured', error: null };
  });

  const keyDto = (x: Record<string, unknown>): AlarmKey => ({
    id: x.id as string,
    label: x.label as string,
    source: x.source as AlarmSource,
    createdAt: new Date(x.created_at as string).toISOString(),
    lastUsedAt: x.last_used_at ? new Date(x.last_used_at as string).toISOString() : null,
  });
  r.get('/api/v1/alarms/keys', async (req) => {
    requirePerm(actorOf(req), 'settings.manage');
    return (await db.query('SELECT * FROM alarm_key ORDER BY created_at DESC')).rows.map(keyDto);
  });
  r.post('/api/v1/alarms/keys', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'settings.manage');
    const b = await req.body();
    const label = isRecord(b) && typeof b.label === 'string' ? b.label.replace(/[\u0000-\u001f\u007f]/g, '').trim() : '';
    const source = isRecord(b) && typeof b.source === 'string' ? b.source : '';
    if (!label || label.length > 80) throw new ApiError('validation', 'Bezeichnung (1–80 Zeichen) ist erforderlich.', [{ field: 'label', message: 'Bezeichnung ist erforderlich.' }]);
    if (!isAlarmSource(source)) throw new ApiError('validation', 'Unbekannte Quelle.', [{ field: 'source', message: 'Unbekannte Quelle.' }]);
    if (Number((await db.query('SELECT count(*) AS n FROM alarm_key')).rows[0].n) >= 50) throw new ApiError('conflict', 'Höchstens 50 Alarm-Schlüssel.');
    const key = `cmxa_${randomBytes(32).toString('base64url')}`;
    const id = randomUUID();
    const row = (await db.query('INSERT INTO alarm_key (id, label, source, token_hash, created_by) VALUES ($1, $2, $3, $4, $5) RETURNING *', [id, label, source, sha(key), actor.user.id])).rows[0];
    await audit(db, actor, 'alarm_key', id, 'create', `Alarm-Schlüssel „${label}“ (${source}) erstellt`);
    return { item: keyDto(row), key };
  }, { stepUp: true });
  r.delete('/api/v1/alarms/keys/:id', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'settings.manage');
    const id = req.params.id!;
    if (!UUID_RE.test(id)) throw new ApiError('not_found', 'Alarm-Schlüssel nicht gefunden.');
    const row = (await db.query('DELETE FROM alarm_key WHERE id = $1 RETURNING label', [id])).rows[0];
    if (!row) throw new ApiError('not_found', 'Alarm-Schlüssel nicht gefunden.');
    await audit(db, actor, 'alarm_key', id, 'delete', `Alarm-Schlüssel „${row.label}“ widerrufen`);
  });
  r.get('/api/v1/alarms/incidents', async (req): Promise<AlarmIncident[]> => {
    requirePerm(actorOf(req), 'settings.manage');
    const rows = (await db.query('SELECT i.*, t.number AS ticket_number FROM alarm_incident i LEFT JOIN ticket t ON t.id = i.ticket_id ORDER BY i.last_event_at DESC LIMIT 100')).rows;
    const del = rows.length ? (await db.query('SELECT * FROM alarm_delivery WHERE incident_id = ANY($1::uuid[]) ORDER BY created_at DESC', [rows.map((x) => x.id)])).rows : [];
    return rows.map((x) => ({
      id: x.id,
      source: x.source,
      incidentKey: x.incident_key,
      summary: x.summary,
      state: x.state,
      severity: x.severity,
      ticketId: x.ticket_id,
      ticketNumber: x.ticket_number ?? null,
      lastEventAt: new Date(x.last_event_at).toISOString(),
      events: x.events,
      deliveries: del
        .filter((d) => d.incident_id === x.id)
        .map((d) => ({ at: new Date(d.created_at).toISOString(), kind: d.kind, channel: d.channel, recipient: d.recipient, state: d.state === 'sending' ? 'unknown' : d.state, error: d.error })),
    }));
  });
}
