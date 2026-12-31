/**
 * System-Ticket, das einen Stand mit mehreren Punkten zeigt (Regel 179): ein Ticket je Thema und Server, der Text wird
 * nachgeführt. Neue Punkte kommen als Kommentar dazu, eine weitere E-Mail höchstens einmal am Tag. Ist nichts mehr
 * offen, schliesst es sich selbst. Schliesst ein Mensch das Ticket, kommt es erst bei einem neuen Punkt wieder.
 */
import type { AlarmSeverity, TicketPriority } from '@cmx/contracts';
import { createHash } from 'node:crypto';
import { KeyRing } from '../auth/keys';
import type { ServerConfig } from '../config';
import type { Db } from '../db/pool';
import { alarmIntake } from '../routes/alarms';

export interface StateTicket {
  key: string;
  resource: string;
  /** offene Punkte: feste Kennung und der Satz, falls der Punkt neu dazukommt; leer = nichts offen */
  items: { key: string; news: string; /** läuft eine Frist: E-Mail auch, wenn heute schon eine kam */ urgent?: boolean }[];
  summary: string;
  what: string;
  todo: string;
  details: string[];
  severity: AlarmSeverity;
  priority: TicketPriority;
  serverId?: string;
  instanceIds?: string[];
  /** Betreff und Grund beim Schliessen */
  closed: { summary: string; message: string };
}

const DAY = 86_400_000;

export async function reportState(db: Db, config: ServerConfig, t: StateTicket): Promise<void> {
  const intake = alarmIntake(db, config);
  const keys = new KeyRing(config.instanceKey);
  const base = { schema: 1, incident_key: t.key, resource: t.resource };
  if (!t.items.length) {
    if ((await db.query("SELECT 1 FROM alarm_incident WHERE source = 'system' AND incident_key = $1 AND state = 'firing'", [t.key])).rowCount)
      await intake('system', { ...base, event_id: `${t.key}:resolved:${Date.now()}`, summary: t.closed.summary, message: t.closed.message, state: 'resolved', severity: 'info', channels: [], close_ticket: true }, keys);
    await db.query('DELETE FROM alarm_reported WHERE incident_key = $1', [t.key]);
    return;
  }
  const body = { summary: t.summary, what: t.what, todo: t.todo, details: t.details, severity: t.severity, priority: t.priority, server_id: t.serverId, instance_ids: t.instanceIds };
  const items = t.items.map((i) => i.key).sort();
  // Zahlen in den Einzelheiten ändern sich stündlich: allein deswegen wird kein Ticket umgeschrieben
  const hash = createHash('sha256').update(JSON.stringify([{ ...body, details: undefined }, items])).digest();
  const last = (await db.query('SELECT items, text_hash, notified_at FROM alarm_reported WHERE incident_key = $1', [t.key])).rows[0] as { items: string[]; text_hash: Buffer | null; notified_at: Date | null } | undefined;
  if (last?.text_hash?.equals(hash)) return;
  const fresh = t.items.filter((i) => !last?.items.includes(i.key));
  const notify = !!fresh.length && (!last?.notified_at || Date.now() - new Date(last.notified_at).getTime() > DAY || fresh.some((i) => i.urgent));
  await intake(
    'system',
    { ...base, ...body, event_id: `${t.key}:firing:${Date.now()}`, state: 'firing', channels: ['email'], replace: true, news: last && fresh.length ? `Neu: ${fresh.map((i) => i.news).join(' ')}`.slice(0, 1000) : fresh.length ? t.summary : '', notify_again: notify },
    keys,
  );
  await db.query(
    `INSERT INTO alarm_reported (incident_key, items, text_hash, notified_at) VALUES ($1, $2, $3, now())
     ON CONFLICT (incident_key) DO UPDATE SET items = $2, text_hash = $3, notified_at = CASE WHEN $4 THEN now() ELSE alarm_reported.notified_at END`,
    [t.key, items, hash, notify],
  );
}
