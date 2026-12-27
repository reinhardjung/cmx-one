/**
 * Bildschirme offline (Reiny 20.12.2026): Meldet sich ein angemeldetes Gerät länger als DISPLAY_OFFLINE_MINUTES nicht,
 * erhält die Administration eine Meldung im Dashboard (Benachrichtigung) und es entsteht ein System-Ticket (Gruppe
 * System, über die Alarmierung, ein Ticket je Vorfall, ohne E-Mail/SMS). Meldet es sich wieder, wird der Vorfall
 * entstört. Geräte, die sich nie gemeldet haben, zählen nicht.
 */
import { regionTimeZone, DISPLAY_OFFLINE_MINUTES } from '@cmx/contracts';
import { KeyRing } from '../auth/keys';
import type { ServerConfig } from '../config';
import type { Db } from '../db/pool';
import { notifyAdmins } from '../mail/ticket-inbound';
import { alreadyReported } from '../platform/auto-entry';
import { alarmIntake } from '../routes/alarms';

const KEY = (id: string) => `display:${id}`;

export async function checkDisplayDevices(db: Db, config: ServerConfig): Promise<void> {
  const devices = (
    await db.query(`SELECT id, name, last_seen_at, last_seen_at < now() - make_interval(mins => $1) AS offline FROM display_device WHERE last_seen_at IS NOT NULL`, [DISPLAY_OFFLINE_MINUTES])
  ).rows as { id: string; name: string; last_seen_at: Date; offline: boolean }[];
  const firing = new Map(
    (await db.query("SELECT i.incident_key, t.status AS t_status, t.deleted_at AS t_deleted FROM alarm_incident i LEFT JOIN ticket t ON t.id = i.ticket_id WHERE i.source = 'system' AND i.state = 'firing' AND i.incident_key LIKE 'display:%'")).rows.map((r) => [
      r.incident_key as string,
      r as { t_status: string | null; t_deleted: string | null },
    ]),
  );
  const intake = alarmIntake(db, config);
  const keys = new KeyRing(config.instanceKey);
  const stamp = Date.now();
  const tz = regionTimeZone();
  for (const d of devices) {
    const key = KEY(d.id);
    const inc = firing.get(key);
    if (d.offline) {
      if (alreadyReported(inc)) continue;
      const seen = new Date(d.last_seen_at).toLocaleString('de-CH', { timeZone: tz, dateStyle: 'short', timeStyle: 'short' });
      const link = `${config.publicOrigin}/#/displays/${d.id}?module=display`;
      await intake(
        'system',
        {
          schema: 1,
          event_id: `${key}:firing:${stamp}`,
          incident_key: key,
          resource: d.name,
          summary: `Bildschirm offline: ${d.name}`,
          message: `Der Bildschirm „${d.name}“ hat sich seit ${seen} nicht mehr gemeldet (Strom, Netz oder Browser prüfen).\n\nBildschirm in CMX: ${link}`,
          state: 'firing',
          severity: 'warning',
          priority: 'normal',
          channels: [],
        },
        keys,
      ).catch(() => undefined);
      await notifyAdmins(db, `Bildschirm offline: ${d.name}`, `zuletzt gemeldet ${seen}`, `#/displays/${d.id}?module=display`);
    } else if (inc) {
      await intake(
        'system',
        { schema: 1, event_id: `${key}:resolved:${stamp}`, incident_key: key, resource: d.name, summary: `Bildschirm wieder online: ${d.name}`, message: `Der Bildschirm „${d.name}“ meldet sich wieder.`, state: 'resolved', severity: 'info', channels: [] },
        keys,
      ).catch(() => undefined);
    }
  }
  // abgemeldete Geräte: offene Vorfälle entstören
  const known = new Set(devices.map((d) => KEY(d.id)));
  for (const key of firing.keys()) {
    if (known.has(key)) continue;
    await intake('system', { schema: 1, event_id: `${key}:resolved:${stamp}`, incident_key: key, summary: 'Bildschirm abgemeldet', message: 'Der Bildschirm wurde in CMX abgemeldet.', state: 'resolved', severity: 'info', channels: [] }, keys).catch(() => undefined);
  }
}

export function startDisplayWatch(db: Db, config: ServerConfig, log: (m: string) => void, everyMs = 60_000): () => void {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await checkDisplayDevices(db, config);
    } catch (e) {
      log(`[display] Fehler: ${(e as Error).message}`);
    } finally {
      running = false;
    }
  };
  const t = setInterval(() => void tick(), everyMs);
  t.unref();
  return () => clearInterval(t);
}
