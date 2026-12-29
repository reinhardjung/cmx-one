/**
 * Alarmregel S4 (Reiny 29.12.2026): Scheitert der stündliche Sicherheitsstatus eines Servers zweimal hintereinander, gibt
 * es ein Ticket mit E-Mail; klappt er wieder, schliesst es sich selbst. „Zweimal hintereinander“ = der erste Fehler der
 * Reihe liegt mindestens HOST_CHECK_FAILED_MINUTES zurück, damit mehrmaliges Klicken auf „Status abrufen“ nicht zählt.
 * Während eines Neustarts aus CMX One zählen Fehler nicht. Antwortet Termix selbst nicht, betrifft das jeden Server:
 * dann entsteht ein einziges Ticket.
 */
import { HOST_CHECK_FAILED_MINUTES, regionTimeZone } from '@cmx/contracts';
import { KeyRing } from '../auth/keys';
import type { ServerConfig } from '../config';
import type { Db } from '../db/pool';
import { alreadyReported } from '../platform/auto-entry';
import { alarmIntake } from '../routes/alarms';
import { PLUGIN_OFF } from '../termix/client';
import { REBOOT_WINDOW_SQL } from './reboot';

const SHARED = 'hostcheck:alle';

/** gescheiterte Abfrage merken und bei der zweiten in Folge melden */
export async function statusFailed(db: Db, config: ServerConfig, serverId: string, error: string, shared = false): Promise<void> {
  const row = (
    await db.query(
      `INSERT INTO host_security AS h (server_id, error, error_at, error_since)
       SELECT $1, $2, now(), CASE WHEN $1 IN (${REBOOT_WINDOW_SQL}) THEN NULL ELSE now() END
       ON CONFLICT (server_id) DO UPDATE SET error = $2, error_at = now(), error_since = CASE WHEN $1 IN (${REBOOT_WINDOW_SQL}) THEN NULL ELSE coalesce(h.error_since, now()) END
       RETURNING error_since, checked_at, error_since <= now() - make_interval(mins => $3) AS due`,
      [serverId, error, HOST_CHECK_FAILED_MINUTES],
    )
  ).rows[0];
  if (!row.due) return;
  const server = (await db.query('SELECT name FROM server WHERE id = $1 AND deleted_at IS NULL', [serverId])).rows[0] as { name: string } | undefined;
  if (!server) return;
  // Hat seither ein anderer Server geantwortet, läuft Termix, und es liegt doch an diesem Server
  const all = shared && !(await db.query('SELECT 1 FROM host_security WHERE checked_at > $1 LIMIT 1', [row.error_since])).rowCount;
  const key = all ? SHARED : `hostcheck:${serverId}`;
  const inc = (await db.query("SELECT i.state, t.status AS t_status, t.deleted_at AS t_deleted FROM alarm_incident i LEFT JOIN ticket t ON t.id = i.ticket_id WHERE i.source = 'system' AND i.incident_key = $1", [key])).rows[0];
  if (alreadyReported(inc)) return;
  const access = /schlüssel|zugang/i.test(error);
  const last = row.checked_at ? new Date(row.checked_at).toLocaleString('de-CH', { timeZone: regionTimeZone(), dateStyle: 'medium', timeStyle: 'short' }) : 'noch nie';
  await alarmIntake(db, config)(
    'system',
    {
      schema: 1,
      event_id: `${key}:firing:${Date.now()}`,
      incident_key: key,
      resource: all ? 'alle Server' : server.name,
      summary: all ? 'CMX One kann die Server nicht abfragen' : `CMX One kann den Server nicht abfragen (${server.name})`,
      what: all
        ? 'CMX One kommt seit mindestens zwei Abfragen auf keinen Server mehr. Solange das so bleibt, bemerkt CMX One Sicherheitsprobleme auf den Servern nicht.'
        : `CMX One konnte den Server «${server.name}» zweimal hintereinander nicht abfragen. Solange das so bleibt, bemerkt CMX One Sicherheitsprobleme auf diesem Server nicht.`,
      todo: `${error === PLUGIN_OFF ? 'CMX One schaltet die CMX-Erweiterung in Termix normalerweise selbst wieder ein, das hat bisher nicht geklappt. Öffne Termix in der Fusszeile, gehe zu den Plugins und schalte «CMX One» ein.' : all ? 'Der Dienst für den Zugang zu den Servern (Termix) antwortet nicht. Öffne Termix in der Fusszeile und prüfe, ob es läuft.' : access ? 'Öffne den Server in CMX One und prüfe den Zugang.' : 'Prüfe, ob der Server läuft. Klicke danach beim Server in der Kachel «Sicherheit» auf «Status abrufen».'} Das Ticket schliesst sich von selbst, sobald die Abfrage wieder klappt.`,
      details: [`Fehlermeldung: ${error}`, `Letzte gelungene Abfrage${all ? ` von «${server.name}»` : ''}: ${last}`],
      ...(all ? {} : { server_id: serverId }),
      state: 'firing',
      severity: 'warning',
    },
    new KeyRing(config.instanceKey),
  ).catch(() => undefined);
}

/** gelungene Abfrage: Reihe beenden, offene Tickets schliessen */
export async function statusWorked(db: Db, config: ServerConfig, serverId: string): Promise<void> {
  await db.query('UPDATE host_security SET error_since = NULL WHERE server_id = $1 AND error_since IS NOT NULL', [serverId]);
  const open = (await db.query("SELECT i.incident_key, s.name FROM alarm_incident i LEFT JOIN server s ON s.id = $1 WHERE i.source = 'system' AND i.state = 'firing' AND i.incident_key = ANY($2)", [serverId, [SHARED, `hostcheck:${serverId}`]])).rows;
  for (const i of open) {
    const all = i.incident_key === SHARED;
    await alarmIntake(db, config)(
      'system',
      {
        schema: 1,
        event_id: `${i.incident_key}:resolved:${Date.now()}`,
        incident_key: i.incident_key,
        resource: all ? 'alle Server' : i.name,
        summary: all ? 'CMX One kann die Server wieder abfragen' : `CMX One kann den Server wieder abfragen (${i.name})`,
        message: all ? 'CMX One kann die Server wieder abfragen.' : `CMX One kann den Server «${i.name}» wieder abfragen.`,
        state: 'resolved',
        severity: 'info',
        channels: ['email'],
        close_ticket: true,
      },
      new KeyRing(config.instanceKey),
    ).catch(() => undefined);
  }
}
