/**
 * Eigene Aufgaben dieser Installation als System-Ticket (31.12.2026, Reiny, Regel 179):
 * S7 – keine, gescheiterte oder zu alte Sicherung ausserhalb des Servers (schliesst sich selbst),
 * S8 – Instanzschlüssel sicher abgelegt? CMX One kann das nicht prüfen, darum einmal ein Ticket zum Abhaken.
 * S10 – das VPN (NetBird) dieses Servers ist länger getrennt (Regel 181); schliesst sich selbst.
 */
import { BACKUP_STALE_HOURS, regionTimeZone, VPN_DOWN_MINUTES } from '@cmx/contracts';
import { KeyRing } from '../auth/keys';
import type { ServerConfig } from '../config';
import type { Db } from '../db/pool';
import { firstTime } from '../platform/auto-entry';
import { alarmIntake } from '../routes/alarms';
import { readVpnState } from '../routes/system-vpn';
import { reportState } from './state-ticket';

export async function selfCheckTick(db: Db, config: ServerConfig): Promise<void> {
  await checkBackup(db, config);
  await askInstanceKey(db, config);
  await checkVpn(db, config);
}

async function checkBackup(db: Db, config: ServerConfig) {
  const r = (
    await db.query(
      `SELECT s.connected, s.updated_at < now() - make_interval(hours => $1) AS settled,
              (SELECT seen_at FROM backup_worker WHERE id = 1) > now() - interval '10 minutes' AS worker,
              ok.finished_at AS ok_at, coalesce(ok.finished_at < now() - make_interval(hours => $1), true) AS old,
              bad.finished_at AS bad_at, bad.error
         FROM backup_settings s
         LEFT JOIN LATERAL (SELECT finished_at FROM backup_job WHERE kind = 'backup' AND state = 'succeeded' ORDER BY finished_at DESC LIMIT 1) ok ON true
         LEFT JOIN LATERAL (SELECT finished_at, error FROM backup_job WHERE kind = 'backup' AND state = 'failed' AND finished_at > coalesce(ok.finished_at, 'epoch') ORDER BY finished_at DESC LIMIT 1) bad ON true
        WHERE s.id = 1`,
      [BACKUP_STALE_HOURS],
    )
  ).rows[0];
  if (!r) return;
  const time = (d: Date) => new Date(d).toLocaleString('de-CH', { timeZone: regionTimeZone(), dateStyle: 'medium', timeStyle: 'short' });
  const kind = !r.connected ? 'none' : r.bad_at ? 'failed' : r.old && (r.ok_at || r.settled) ? 'old' : null;
  const T = {
    none: {
      summary: 'Es gibt keine Sicherung ausserhalb des Servers',
      what: 'CMX One legt im Moment keine Sicherung an einem anderen Ort ab. Geht dieser Server kaputt oder wird er übernommen, sind die Daten verloren.',
      todo: r.worker
        ? 'Öffne System → Backup, klicke auf das Zahnrad oben und trage den Speicher und ein Repository-Passwort ein. Bewahre das Passwort im Passwort-Manager auf, ohne es ist die Sicherung nicht lesbar. Klicke danach auf «Repository verbinden/erstellen» und schalte den Zeitplan ein.'
        : 'Der Sicherungsdienst ist auf diesem Server nicht eingeschaltet. Das geht noch nicht per Klick, darum kümmert sich, wer deinen Server betreut. Bis dahin: Öffne System → Daten, klicke auf «ZIP herunterladen» und bewahre die Datei an einem sicheren Ort ausserhalb des Servers auf. Wiederhole das regelmässig.',
    },
    failed: { summary: 'Die letzte Sicherung ist fehlgeschlagen', what: 'Die letzte Sicherung an den anderen Ort hat nicht geklappt. Ältere Sicherungen sind davon nicht betroffen.', todo: 'Öffne System → Backup und klicke auf «Jetzt sichern». Klappt es wieder nicht, prüfe mit dem Zahnrad oben, ob die Angaben zum Speicher noch stimmen.' },
    old: { summary: 'Die letzte Sicherung ist zu alt', what: `Seit mehr als ${BACKUP_STALE_HOURS} Stunden gab es keine Sicherung mehr an einem anderen Ort.`, todo: 'Öffne System → Backup. Prüfe mit dem Zahnrad oben, ob der Zeitplan eingeschaltet ist, und klicke auf «Jetzt sichern».' },
  };
  const t = T[kind ?? 'none'];
  await reportState(db, config, {
    key: 'backup:offsite',
    resource: 'CMX One',
    items: kind ? [{ key: kind, news: `${t.summary}.` }] : [],
    summary: t.summary,
    what: t.what,
    todo: `${t.todo}\nDas Ticket schliesst sich von selbst, sobald eine Sicherung geklappt hat.`,
    details: [`Letzte gelungene Sicherung: ${r.ok_at ? time(r.ok_at) : 'noch nie'}`, ...(kind === 'failed' ? [`Fehlermeldung vom ${time(r.bad_at)}: ${r.error || 'keine Angabe'}`] : [])],
    severity: 'warning',
    priority: 'high',
    closed: { summary: 'Die Sicherung ausserhalb des Servers läuft', message: 'Die Sicherung ausserhalb des Servers ist aktuell.' },
  });
}

/** Der Server versucht den Neustart selbst (deploy/services/vpn/lock.sh); ein veralteter Stand sagt nichts */
async function checkVpn(db: Db, config: ServerConfig) {
  const v = await readVpnState(config.updateDir);
  if (!v || Date.now() / 1000 - v.at > 30 * 60) return;
  const off = v.mode === 'aus';
  if (!off && v.downSince && Date.now() / 1000 - v.downSince <= VPN_DOWN_MINUTES * 60) return;
  const down = !off && v.downSince !== null;
  const where = v.shared ? 'dem gemeinsamen VPN-Server' : 'dem VPN';
  await reportState(db, config, {
    key: 'vpn:down',
    resource: 'CMX One',
    items: down ? [{ key: 'down', news: 'Das VPN ist ausgefallen.' }] : [],
    summary: 'Das VPN ist ausgefallen',
    what: `Dieser Server ist nicht mehr mit ${where} verbunden. ${v.locked ? 'Terminal, Verwaltung der Dienste und SSH bleiben darum zu. ' : ''}CMX One, Webmail, Kundenportal und Websites laufen normal weiter. Der Server startet NetBird alle 10 Minuten selbst neu.`,
    todo: `${v.locked ? 'Du musst sofort ins Terminal: Öffne System → VPN und klicke auf «Notzugang öffnen». Er gilt 30 Minuten und nur für deine Internet-Adresse.\n' : ''}${v.shared ? 'Prüfe im Portal deines Server-Anbieters, ob der VPN-Server läuft, und starte ihn dort neu.' : 'Bleibt der Ausfall länger als eine Stunde, starte diesen Server neu.'}\nDas Ticket schliesst sich von selbst, sobald die Verbindung wieder steht.`,
    details: down ? [`Getrennt seit: ${new Date(v.downSince! * 1000).toLocaleString('de-CH', { timeZone: regionTimeZone(), dateStyle: 'medium', timeStyle: 'short' })}`] : [],
    severity: 'critical',
    priority: 'high',
    closed: { summary: 'Das VPN läuft wieder', message: 'Dieser Server ist wieder mit dem VPN verbunden.' },
  });
}

async function askInstanceKey(db: Db, config: ServerConfig) {
  if (!(await firstTime(db, 'ticket:instance-key'))) return;
  try {
    await alarmIntake(db, config)(
      'system',
      {
        schema: 1,
        event_id: 'instance-key:firing',
        incident_key: 'instance-key',
        resource: 'CMX One',
        summary: 'Ist der Instanzschlüssel sicher aufbewahrt?',
        what: 'Der Instanzschlüssel öffnet den Tresor und alle gespeicherten Zugangsdaten. Er steckt absichtlich nicht offen in den Sicherungen. Fehlt er im Ernstfall, bleiben Tresor und Zugangsdaten auch mit einer Sicherung für immer verschlossen.',
        todo: 'Schau in deinem Passwort-Manager nach. Der Schlüssel wurde am Schluss der Installation angezeigt.\nEr ist da: Schliesse dieses Ticket, mehr ist nicht zu tun.\nEr fehlt: Er liegt noch auf dem Server. Bitte die Person, die deinen Server betreut, ihn direkt in deinen Passwort-Manager einzutragen. Schreibe ihn nie in ein Ticket, eine E-Mail oder einen Chat.',
        details: ['CMX One kann nicht prüfen, ob der Schlüssel in deinem Passwort-Manager liegt. Darum kommt dieses Ticket genau einmal.'],
        state: 'firing',
        severity: 'info',
        priority: 'high',
        channels: ['email'],
      },
      new KeyRing(config.instanceKey),
    );
  } catch (e) {
    await db.query("DELETE FROM auto_entry WHERE key = 'ticket:instance-key'");
    throw e;
  }
}
