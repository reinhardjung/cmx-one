/**
 * Offene Ports je Server (31.12.2026, Reiny, Regel 184): Taucht ein unbekannter offener Port auf, entscheidet ein Mensch im
 * Ticket „Erlauben“ oder „Schliessen“. Ohne Antwort schliesst CMX One ihn nach 24 Stunden, aber nur auf Servern, die es selbst
 * eingerichtet hat. Nie geschlossen: SSH, nötige Ports (prüft auch cmx-ports) und was beim ersten Nachsehen schon offen war.
 */
import { ApiError, regionTimeZone, type ServerPorts } from '@cmx/contracts';
import { rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ServerConfig } from '../config';
import type { Db, Queryable } from '../db/pool';
import { addServerNote, ownServerId } from './actions';
import { label, type PortReport } from './ports';

/** so lange hat ein Mensch Zeit für die Antwort */
export const PORT_ANSWER_HOURS = 24;
/** nicht mehr gesehen und nie entschieden: nach so vielen Tagen vergessen */
const FORGET_DAYS = 14;

export interface PortRule {
  port: string;
  program: string;
  state: 'open' | 'allowed' | 'close';
  known: boolean;
  close_at: Date | null;
  failed: boolean;
  applied: boolean;
  seen: boolean;
}

/** hat CMX One diesen Server eingerichtet (eigener Server oder Hosting-Server)? */
export const isManaged = async (q: Queryable, serverId: string) =>
  (await ownServerId(q)) === serverId || !!(await q.query("SELECT 1 FROM server_hosting WHERE server_id = $1 AND state = 'ready'", [serverId])).rowCount;

export const closeList = async (q: Queryable, serverId: string): Promise<string[]> =>
  (await q.query("SELECT port FROM host_port_rule WHERE server_id = $1 AND state = 'close' ORDER BY port LIMIT 100", [serverId])).rows.map((r) => r.port as string);

/** eigener Server: Der Reparatur-Dienst liest die zu schliessenden Ports aus dem Eingang (alle 15 Minuten) */
export async function writeCloseList(db: Db, config: Pick<ServerConfig, 'hostsecDir'>, serverId: string): Promise<void> {
  if (!config.hostsecDir) return;
  const f = join(config.hostsecDir, 'inbox', 'ports-close');
  await writeFile(`${f}.neu`, (await closeList(db, serverId)).join(','), { mode: 0o600 });
  await rename(`${f}.neu`, f);
}

/** gelesenen Stand übernehmen; liefert die offenen Punkte fürs Ticket und ob danach gleich nochmals gelesen werden soll */
export async function syncRules(db: Db, config: ServerConfig, serverId: string, r: PortReport, managed: boolean): Promise<{ rules: PortRule[]; due: boolean }> {
  const seen = r.extra.map((x) => x.port);
  // Ist die Firewall aus oder erst seither an, war der Bestand noch nicht bekannt
  const baseline = !(await db.query('SELECT ports_known_at FROM host_security WHERE server_id = $1', [serverId])).rows[0]?.ports_known_at;
  for (const x of r.extra)
    await db.query(
      `INSERT INTO host_port_rule (server_id, port, program, state, known) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (server_id, port) DO UPDATE SET program = $3, last_seen = now()`,
      // Bestand auf fremden Servern gilt als gewollt: Dort weiss der Kunde, was er betreibt
      [serverId, x.port, x.by, baseline && !managed ? 'allowed' : 'open', baseline],
    );
  await db.query('UPDATE host_security SET ports_known_at = CASE WHEN $2 THEN coalesce(ports_known_at, now()) END WHERE server_id = $1', [serverId, r.fw === 'active']);
  await db.query("DELETE FROM host_port_rule WHERE server_id = $1 AND state = 'open' AND last_seen < now() - make_interval(days => $2)", [serverId, FORGET_DAYS]);

  // Bestätigung vom Server
  const shut = (await db.query("UPDATE host_port_rule SET applied = true, failed = false WHERE server_id = $1 AND state = 'close' AND NOT applied AND port = ANY($2) RETURNING port, decided_by", [serverId, r.shut])).rows as { port: string; decided_by: string | null }[];
  await db.query("UPDATE host_port_rule SET applied = false, failed = port = ANY($2) WHERE server_id = $1 AND state = 'close' AND NOT port = ANY($3)", [serverId, r.failed, r.shut]);
  const auto = shut.filter((x) => !x.decided_by).map((x) => label(x.port));
  if (auto.length) await addServerNote(db, serverId, `Von selbst geschlossen: ${auto.join(', ')}. Niemand hat innert ${PORT_ANSWER_HOURS} Stunden geantwortet. Wieder öffnen: in der Karte «Sicherheit» unter «Offene Ports» auf «Erlauben» klicken.`);

  // Frist erst ab der Meldung im Ticket: Was niemand sehen konnte, wird nicht geschlossen
  let due = false;
  if (managed) {
    const told = ((await db.query('SELECT items FROM alarm_reported WHERE incident_key = $1', [`ports:${serverId}`])).rows[0]?.items ?? []) as string[];
    const reported = told.filter((k) => k.startsWith('extra:')).map((k) => k.slice(6));
    due = !!(await db.query(
      "UPDATE host_port_rule SET state = 'close', decided_at = now(), decided_by = NULL, applied = false WHERE server_id = $1 AND state = 'open' AND NOT known AND close_at < now() AND port = ANY($2) AND port = ANY($3)",
      [serverId, seen, reported],
    )).rowCount;
    await db.query("UPDATE host_port_rule SET close_at = now() + make_interval(hours => $2) WHERE server_id = $1 AND state = 'open' AND NOT known AND (close_at IS NULL OR NOT port = ANY($3))", [serverId, PORT_ANSWER_HOURS, reported]);
  }
  if ((await ownServerId(db)) === serverId) await writeCloseList(db, config, serverId).catch(() => undefined);
  const rules = (await db.query("SELECT port, program, state, known, close_at, failed, applied, port = ANY($2) AS seen FROM host_port_rule WHERE server_id = $1 ORDER BY split_part(port, '/', 2), length(port), port", [serverId, seen])).rows as PortRule[];
  return { rules, due };
}

/* ------------------------------------------------------------------ Texte fürs Ticket */
const when = (d: Date) => new Date(d).toLocaleString('de-CH', { timeZone: regionTimeZone(), day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const names = (x: PortRule[]) => x.map((r) => label(r.port) + (r.program ? `, Programm «${r.program}»` : '')).join('; ');

export function ruleTexts(rules: PortRule[], server: string, managed: boolean) {
  const open = rules.filter((r) => r.state === 'open' && r.seen);
  const known = open.filter((r) => r.known);
  const fresh = open.filter((r) => !r.known);
  const failed = rules.filter((r) => r.state === 'close' && r.failed);
  const are = (n: number) => (n === 1 ? 'ist ein Port' : 'sind Ports');
  return {
    count: open.length + failed.length,
    what: [
      ...(fresh.length ? [`Auf dem Server «${server}» ${are(fresh.length)} neu aus dem Internet erreichbar: ${names(fresh)}.`] : []),
      ...(known.length ? [`Schon länger aus dem Internet erreichbar, aber nicht von CMX One: ${names(known)}.`] : []),
      ...(failed.length ? [`Liess sich nicht schliessen: ${names(failed)}.`] : []),
    ],
    todo: [
      ...(open.length ? ['Entscheide in der Karte «Offene Ports» für jeden Port: «Erlauben», wenn du das Programm kennst und es von aussen erreichbar sein soll, sonst «Schliessen». Beides lässt sich später ändern.'] : []),
      ...(fresh.length && managed ? [`Ohne Antwort schliesst CMX One selbst: ${fresh.map((r) => `${label(r.port)} am ${when(r.close_at!)} Uhr`).join(', ')}. Das Ticket nur zu schliessen zählt nicht als Antwort.`] : []),
      ...(fresh.length && !managed ? ['Diesen Server hat CMX One nicht eingerichtet. Darum schliesst es dort nichts von selbst.'] : []),
      ...(known.length && managed ? ['Was schon länger offen ist, bleibt offen, bis du entscheidest.'] : []),
      ...(failed.length ? ['Schalte auf dem Server zuerst die Firewall ein (Karte «Sicherheit»). Läuft sie schon, gib das Ticket an die Person weiter, die den Server betreut.'] : []),
    ],
    items: [
      ...open.map((r) => ({ key: `extra:${r.port}`, news: `${label(r.port)} ist aus dem Internet erreichbar.`, urgent: !r.known })),
      ...failed.map((r) => ({ key: `failed:${r.port}`, news: `${label(r.port)} liess sich nicht schliessen.` })),
    ],
  };
}

/* ------------------------------------------------------------------ Anzeige und Entscheid */
export async function serverPorts(q: Queryable, serverId: string): Promise<ServerPorts> {
  const rows = (
    await q.query(
      `SELECT r.*, u.display_name AS by_name FROM host_port_rule r LEFT JOIN app_user u ON u.id = r.decided_by WHERE r.server_id = $1
        ORDER BY r.state <> 'open', split_part(r.port, '/', 2), length(r.port), r.port`,
      [serverId],
    )
  ).rows;
  const iso = (d: Date | null) => (d ? new Date(d).toISOString() : null);
  return {
    serverId,
    ports: rows.map((r) => ({
      port: r.port,
      label: label(r.port),
      program: r.program,
      state: r.state,
      applied: r.applied,
      failed: r.failed,
      closeAt: r.state === 'open' ? iso(r.close_at) : null,
      decidedAt: iso(r.decided_at),
      decidedBy: r.decided_at ? (r.by_name ?? 'CMX One') : null,
    })),
  };
}

export async function decidePort(db: Db, config: ServerConfig, serverId: string, port: string, allow: boolean, userId: string): Promise<void> {
  const needed = (await db.query("SELECT 1 FROM host_port WHERE server_id = $1 AND kind = 'need' AND port = $2", [serverId, port])).rowCount;
  if (!allow && needed) throw new ApiError('validation', 'Diesen Port braucht CMX One, er bleibt offen.');
  const n = await db.query('UPDATE host_port_rule SET state = $3, decided_at = now(), decided_by = $4, applied = false, failed = false, close_at = NULL WHERE server_id = $1 AND port = $2', [serverId, port, allow ? 'allowed' : 'close', userId]);
  if (!n.rowCount) throw new ApiError('not_found', 'Dieser Port ist auf dem Server nicht (mehr) offen.');
  if ((await ownServerId(db)) === serverId) await writeCloseList(db, config, serverId).catch(() => undefined);
}
