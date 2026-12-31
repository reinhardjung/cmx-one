/**
 * Stündliche Sicherheitsprüfung (17.12.2026, Alarmregeln S1/S2): CMX liest den Sicherheitsstatus jedes Servers mit
 * geprüftem CMX-Zugang einmal pro Stunde selbst und meldet Probleme als System-Ticket mit E-Mail (Quelle „system“ im
 * Alarm-Eingang, ein Vorfall je Server und Punkt). Eigener CMX-Server: jedes Problem; andere Server: was neu
 * auftritt (vorher in Ordnung), dazu einmal eine fehlende Firewall und fehlendes CrowdSec (Regel 179). Ist der Punkt wieder in Ordnung, wird der Vorfall entstört.
 */
import { HOST_ALARM_KEYS, hostIssues, type HostSecurity } from '@cmx/contracts';
import { KeyRing } from '../auth/keys';
import type { ServerConfig } from '../config';
import type { Db } from '../db/pool';
import { alreadyReported } from '../platform/auto-entry';
import { alarmIntake } from '../routes/alarms';
import { ownServerId } from './actions';
import { PLUGIN_OFF } from '../termix/client';
import { enqueueServerJob } from './jobs';
import { REBOOT_WINDOW_SQL } from './reboot';

/** Abstand der Prüfungen je Server */
export const WATCH_INTERVAL_MINUTES = 60;
/** War nur die CMX-Erweiterung in Termix aus (Regel 164), früher nochmals: bis dahin läuft sie meist wieder */
const PLUGIN_OFF_RETRY_MINUTES = 10;

/** fällige Status-Abfragen einreihen (Server mit geprüftem CMX-Zugang, letzte Abfrage älter als eine Stunde) */
export async function hostWatchTick(db: Db, config: Pick<ServerConfig, 'termix'>): Promise<number> {
  if (!config.termix?.credentialId) return 0;
  const due = (
    await db.query(
      `SELECT s.id FROM server s LEFT JOIN host_security h ON h.server_id = s.id
       WHERE s.deleted_at IS NULL AND s.access_verified_at IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM server_job j WHERE j.server_id = s.id AND j.action = 'security_status' AND j.state IN ('queued','running'))
         -- während eines Neustarts und kurz danach laufen die Dienste noch nicht alle: nicht lesen, sonst Fehlalarm (S1)
         AND s.id NOT IN (${REBOOT_WINDOW_SQL})
         AND ((coalesce(greatest(h.checked_at, h.error_at), 'epoch') < now() - make_interval(mins => $1)
               AND NOT EXISTS (SELECT 1 FROM server_job j WHERE j.server_id = s.id AND j.action = 'security_status' AND j.created_at > now() - make_interval(mins => $1)))
              OR (h.error = $2 AND h.error_at < now() - make_interval(mins => $3))
              -- am Tag nach dem Verschärfen der Web-Firewall jede Viertelstunde, damit abgewiesene Besucher sofort auffallen (Regel 184)
              OR (h.checked_at < now() - interval '15 minutes' AND EXISTS (SELECT 1 FROM instance i JOIN instance_security_policy p ON p.instance_id = i.id
                    WHERE i.server_id = s.id AND i.deleted_at IS NULL AND p.waf_mode = 'auto' AND p.waf_stage > 0 AND p.applied_at > now() - interval '1 day')
                  AND NOT EXISTS (SELECT 1 FROM server_job j WHERE j.server_id = s.id AND j.action = 'security_status' AND j.created_at > now() - interval '15 minutes'))
              -- nach einem Neustart sofort neu lesen
              OR EXISTS (SELECT 1 FROM host_action a WHERE a.server_id = s.id AND a.job_id IS NOT NULL AND a.state = 'succeeded' AND a.finished_at > now() - interval '1 hour'
                         AND a.finished_at > coalesce(greatest(h.checked_at, h.error_at), 'epoch')))
       ORDER BY s.created_at LIMIT 20`,
      [WATCH_INTERVAL_MINUTES - 5, PLUGIN_OFF, PLUGIN_OFF_RETRY_MINUTES],
    )
  ).rows;
  for (const s of due) await enqueueServerJob(db, s.id, 'security_status');
  return due.length;
}

/**
 * Installierte Version der Instanzen (Reiny 19.12.2026): einmal täglich je Instanz mit Installationspfad auf einem
 * Server mit geprüftem CMX-Zugang den Auftrag „app_version“ einreihen.
 */
export async function appVersionTick(db: Db, config: Pick<ServerConfig, 'termix'>): Promise<number> {
  if (!config.termix?.credentialId) return 0;
  const due = (
    await db.query(
      `UPDATE instance SET app_version_checked_at = now()
       WHERE id IN (SELECT i.id FROM instance i JOIN server s ON s.id = i.server_id
                    WHERE i.deleted_at IS NULL AND s.deleted_at IS NULL AND s.access_verified_at IS NOT NULL AND btrim(i.install_path) <> ''
                      AND coalesce(i.app_version_checked_at, 'epoch') < now() - interval '1 day'
                      AND NOT EXISTS (SELECT 1 FROM server_job j WHERE j.instance_id = i.id AND j.action = 'app_version' AND j.state IN ('queued','running'))
                    ORDER BY i.app_version_checked_at NULLS FIRST LIMIT 20)
       RETURNING id, server_id`,
    )
  ).rows;
  for (const i of due) await enqueueServerJob(db, i.server_id, 'app_version', { instanceId: i.id });
  return due.length;
}

/** gespeicherte Zeile host_security → Felder für hostIssues */
export function rowToStatus(r: Record<string, unknown> | undefined): HostSecurity | null {
  if (!r || !r.checked_at) return null;
  return {
    checkedAt: new Date(r.checked_at as string).toISOString(),
    caddy: (r.caddy as string) ?? 'unknown',
    coraza: (r.coraza as string) ?? 'unknown',
    geoip: (r.geoip as string) ?? 'unknown',
    cmxLayout: (r.cmx_layout as string) ?? 'unknown',
    crowdsec: (r.crowdsec as string) ?? 'unknown',
    crowdsecBouncers: (r.crowdsec_bouncers as number | null) ?? null,
    wazuh: (r.wazuh as string) ?? 'unknown',
    wazuhConnection: (r.wazuh_connection as string) ?? 'unknown',
    wazuhFim: (r.wazuh_fim as string) ?? 'unknown',
    firewall: (r.firewall as string) ?? 'unknown',
    sshPasswordAuth: (r.ssh_password_auth as string) ?? 'unknown',
    sshRootLogin: (r.ssh_root_login as string) ?? 'unknown',
    securityUpdates: (r.security_updates as number | null) ?? null,
    rebootRequired: (r.reboot_required as boolean | null) ?? null,
    sudo: (r.sudo as boolean | null) ?? null,
    geoDbAt: null,
    domains: [],
    events: [],
    decisions: [],
    error: null,
    effectiveness: 'unverified',
  };
}

/** verständlicher Text je Punkt (Regel 163): was los ist und was zu tun ist */
export function hostAlarmText(key: string, server: string, own: boolean): { what: string; todo: string } {
  const on = `auf dem Server «${server}»`;
  const button = 'Öffne den Server und klicke in der Karte «Sicherheit» auf den Knopf neben dem Hinweis.';
  const prepare = 'Öffne den Server und klicke in der Karte «Hosting» auf «Erneut vorbereiten».';
  const care = 'Gib das Ticket an die Person weiter, die diesen Server betreut.';
  const fix = own ? button : `Laufen auf dem Server Websites aus CMX One: ${prepare} Sonst: ${care}`;
  const T: Record<string, [string, string]> = {
    crowdsec: [`CrowdSec läuft ${on} nicht. Es sperrt Adressen, die den Server angreifen, zum Beispiel beim Ausprobieren von Passwörtern.`, fix],
    firewall: [
      `Die Firewall ${on} ist aus. Dienste, die nur für den Server selbst gedacht sind, können damit aus dem Internet erreichbar sein.`,
      own ? button : `Schützt eine Anbieter-Firewall den Server: Schliesse dieses Ticket, es kommt dafür nicht wieder. Sonst: ${button} Was heute von aussen erreichbar ist, bleibt offen, und CMX One kann sich dabei nicht aussperren.`,
    ],
    wazuh: [`Die Überwachung mit Wazuh läuft ${on} nicht. Angriffe und Sicherheitslücken auf diesem Server fallen nicht mehr auf.`, own ? button : care],
    wazuh_connection: [`Wazuh läuft ${on}, meldet sich aber nicht. Angriffe und Sicherheitslücken auf diesem Server fallen nicht mehr auf.`, own ? button : care],
    ssh_password: [`Die Anmeldung mit einem Passwort ist ${on} erlaubt. Passwörter lassen sich ausprobieren, Schlüssel nicht.`, own ? care : fix],
    ssh_root: [`Das oberste Konto (root) darf sich ${on} direkt von aussen anmelden.`, own ? care : fix],
    caddy: ['Der Webserver von CMX One läuft nicht. CMX One und die Zusatzdienste sind darum vielleicht nicht erreichbar.', care],
    coraza: ['Die Web-Firewall vor CMX One fehlt.', 'Installiere unter System → Updates die neueste Version, damit kommt sie zurück.'],
    geoip: ['Die Liste, die eine Internet-Adresse einem Land zuordnet, fehlt. Ländersperren wirken darum nicht.', button],
    permissions: [`CMX One darf ${on} nicht alles lesen und kann den Schutz darum nicht vollständig prüfen.`, own ? button : fix],
    reboot: [`Der Server «${server}» braucht nach Updates einen Neustart. Bis dahin sind einige Updates noch nicht wirksam.`, 'Öffne den Server und klicke in der Karte «Sicherheit» auf «Server neu starten». CMX One ist dann einige Minuten nicht erreichbar, am besten also am Abend.'],
  };
  const [what, todo] = T[key] ?? [`Bei der stündlichen Prüfung ist ${on} etwas aufgefallen.`, care];
  return { what, todo };
}

/** Alarme nach einem erfolgreichen Sicherheitsstatus auslösen bzw. entstören */
export async function evaluateHostAlarms(db: Db, config: ServerConfig, serverId: string, prev: HostSecurity | null, cur: HostSecurity): Promise<void> {
  const own = (await ownServerId(db)) === serverId;
  const server = (await db.query('SELECT name FROM server WHERE id = $1', [serverId])).rows[0] as { name: string } | undefined;
  if (!server) return;
  const now = hostIssues(cur, own).filter((i) => i.key in HOST_ALARM_KEYS && (i.key !== 'reboot' || own));
  const before = new Set(prev ? hostIssues(prev, own).map((i) => i.key) : []);
  const firing = new Map(
    (await db.query("SELECT i.incident_key, i.state, t.status AS t_status, t.deleted_at AS t_deleted FROM alarm_incident i LEFT JOIN ticket t ON t.id = i.ticket_id WHERE i.source = 'system' AND i.incident_key LIKE $1", [`hostsec:${serverId}:%`])).rows.map((r) => [
      r.incident_key as string,
      r as { state: string; t_status: string | null; t_deleted: string | null },
    ]),
  );
  const intake = alarmIntake(db, config);
  const keys = new KeyRing(config.instanceKey);
  const stamp = Date.now();
  for (const i of now) {
    const key = `hostsec:${serverId}:${i.key}`;
    const inc = firing.get(key);
    // läuft bereits ein gemeldeter Vorfall (Ticket offen oder gelöscht): nichts Neues melden
    if (alreadyReported(inc)) continue;
    // andere Server: neu Auftretendes; was schon länger so ist, nur bei fehlender Firewall und CrowdSec, und nur einmal
    // (Ticket geschlossen = so gewollt, z. B. Firewall beim Anbieter)
    const known = !own && (!prev || before.has(i.key));
    if (known && (!(i.key === 'firewall' || i.key === 'crowdsec') || inc?.state === 'firing')) continue;
    const rule = known ? { severity: 'warning' as const, email: true } : HOST_ALARM_KEYS[i.key]!;
    const text = hostAlarmText(i.key, server.name, own);
    await intake(
      'system',
      {
        schema: 1,
        event_id: `${key}:firing:${stamp}`,
        incident_key: key,
        resource: server.name,
        summary: `${i.text} (${server.name})`,
        what: text.what,
        todo: text.todo,
        details: [`Festgestellt: ${i.text}`],
        server_id: serverId,
        state: 'firing',
        severity: i.key === 'reboot' ? 'info' : rule.severity,
        priority: i.key === 'reboot' ? 'low' : undefined,
        channels: rule.email ? (rule.severity === 'critical' ? ['email', 'sms'] : ['email']) : [],
      },
      keys,
    ).catch(() => undefined);
  }
  const active = new Set(now.map((i) => `hostsec:${serverId}:${i.key}`));
  for (const [key, inc] of firing) {
    if (inc.state !== 'firing' || active.has(key)) continue;
    await intake(
      'system',
      { schema: 1, event_id: `${key}:resolved:${stamp}`, incident_key: key, resource: server.name, summary: `Wieder in Ordnung (${server.name})`, message: `Der Sicherheitsstatus von „${server.name}“ ist in diesem Punkt wieder in Ordnung.`, state: 'resolved', severity: 'info', channels: HOST_ALARM_KEYS[key.split(':')[2] ?? '']?.email ? ['email'] : [] },
      keys,
    ).catch(() => undefined);
  }
}
