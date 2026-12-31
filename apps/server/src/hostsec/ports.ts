/**
 * Ports der Server (31.12.2026, Reiny, Regel 179, Alarmregel S9). Das Skript deploy/hosting/cmx-ports trägt auf Servern von
 * CMX One (eigener und Hosting-Server) nötige Ports in der Server-Firewall nach; auf allen übrigen liest es nur. CMX prüft dazu
 * von aussen, ob die Ports wirklich erreichbar sind: Hosting-Server vom CMX-Server aus, den CMX-Server von einem Hosting-Server
 * aus. So fällt auch eine zu strenge Firewall beim Anbieter auf, die CMX nicht selbst ändern kann.
 */
import type { HostSecurity } from '@cmx/contracts';
import { lstat, readFile } from 'node:fs/promises';
import { connect, isIP } from 'node:net';
import { join } from 'node:path';
import type { ServerConfig } from '../config';
import { withTx, type Db } from '../db/pool';
import { hostingFile } from '../routes/hosting';
import { withTermix, type TermixConfig } from '../termix/client';
import { addServerNote, ownServerId } from './actions';
import { closeList, isManaged, ruleTexts, syncRules, type PortRule } from './port-rules';
import { reportState } from './state-ticket';

/** Testersatz: Erreichbarkeit vom CMX-Server aus */
export const portHooks = { reach: tcpReach };
/** zweimal in Folge nicht erreichbar (stündliche Abfrage), erst dann melden */
const CONFIRM_MS = 50 * 60_000;
const PORT = /^(\d{1,5})(?:-(\d{1,5}))?\/(tcp|udp)$/;

export interface PortReport {
  fw: 'active' | 'other' | 'inactive';
  need: string[];
  blocked: string[];
  extra: { port: string; by: string }[];
  opened: { port: string; at: number }[];
  /** auf Wunsch geschlossen bzw. nicht möglich (Regel 184) */
  shut: string[];
  failed: string[];
  /** von diesem Server aus nicht erreichbare Ports des CMX-Servers */
  closed: number[] | null;
}
/** host_port und host_security: seit wann von aussen zu, bis wohin die Nachträge als Notiz stehen */
interface PortState {
  closed: Record<string, string>;
  seen: number;
  report: Pick<PortReport, 'need' | 'blocked' | 'extra'> | null;
}

export function parsePorts(text: string): PortReport | null {
  let o: Record<string, unknown>;
  try {
    o = JSON.parse(text.trim().split('\n').at(-1) ?? '') as Record<string, unknown>;
  } catch {
    return null;
  }
  if (o?.v !== 1 || !['active', 'other', 'inactive'].includes(o.fw as string)) return null;
  const list = <T>(v: unknown, f: (x: never) => T | null): T[] => (Array.isArray(v) ? v.slice(0, 60).map((x) => f(x as never)).filter((x): x is T => x !== null && x !== undefined) : []);
  const port = (x: unknown) => (typeof x === 'string' && PORT.test(x) ? x : null);
  return {
    fw: o.fw as PortReport['fw'],
    need: list(o.need, port),
    blocked: list(o.blocked, port),
    extra: list(o.extra, (x: { port?: unknown; by?: unknown }) => (port(x?.port) ? { port: x.port as string, by: String(x.by ?? '').replace(/[^\w .:@-]/g, '').slice(0, 60) } : null)),
    opened: list(o.opened, (x: { port?: unknown; at?: unknown }) => (port(x?.port) && Number.isSafeInteger(x.at) ? { port: x.port as string, at: x.at as number } : null)),
    shut: list(o.shut, port),
    failed: list(o.failed, port),
    closed: Array.isArray(o.closed) ? o.closed.filter((x): x is number => Number.isInteger(x)) : null,
  };
}

async function tcpReach(host: string, port: number): Promise<boolean> {
  for (let i = 0; i < 2; i++) {
    const ok = await new Promise<boolean>((resolve) => {
      const s = connect({ host, port });
      const end = (v: boolean) => {
        s.destroy();
        resolve(v);
      };
      s.setTimeout(5000, () => end(false));
      s.once('connect', () => end(true));
      s.once('error', () => end(false));
    });
    if (ok) return true;
  }
  return false;
}

/** öffentliche IPv4-Adresse oder Name; private und NetBird-Adressen sagen nichts über den Weg von aussen */
export function publicHost(ip: string | null, hostname: string): string | null {
  const h = (ip ?? '').trim() || hostname.trim().toLowerCase();
  if (isIP(h) === 4) return /^(0|10|127|169\.254|172\.(1[6-9]|2\d|3[01])|192\.168|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\./.test(h) ? null : h;
  return /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(h) ? h : null;
}

/** Ports des CMX-Servers, die ein Hosting-Server prüfen kann: einzelne TCP-Ports, ohne 25 (viele Anbieter sperren ihn ausgehend) */
export const probePorts = (need: string[]) => need.flatMap((p) => (/^(\d+)\/tcp$/.exec(p)?.[1] ? [Number(p.split('/')[0])] : [])).filter((p) => p !== 25 && p !== 1514).slice(0, 20);

type Mode = 'look' | 'keep hosting' | 'enable hosting' | 'enable other' | 'confirm';
async function runPorts(cfg: TermixConfig, hostId: number, fingerprint: string | null, mode: Mode, x: { probe?: string; close?: string[] } = {}): Promise<string> {
  const r = await withTermix(cfg, (api) =>
    api<{ stdout: string }>('POST', '/plugin-api/cmx-one/ports/run', { installation: cfg.installation, host_id: hostId, fingerprint, mode, ...(x.probe ? { probe: x.probe } : {}), ...(x.close ? { close: x.close } : {}), script: hostingFile('cmx-ports').toString('utf8') }, mode.startsWith('enable') ? 250_000 : 120_000),
  );
  return r.stdout;
}

/** nur ausserhalb des eigenen Servers gefragt */
const isHosting = (db: Db, serverId: string) => isManaged(db, serverId);

export interface PortRead {
  report: PortReport;
  own: boolean;
  hosting: boolean;
}
/** Stand lesen und dabei Fehlendes nachtragen lassen; null = nicht lesbar (kein sudo, altes Plugin, kein Python) */
export async function readPorts(db: Db, config: ServerConfig, serverId: string, hostId: number, fingerprint: string | null): Promise<PortRead | null> {
  try {
    if ((await ownServerId(db)) === serverId) {
      // eigener Server: schreibt der Reparatur-Dienst alle 15 Minuten
      if (!config.hostsecDir) return null;
      const f = join(config.hostsecDir, 'ports');
      const st = await lstat(f);
      if (!st.isFile() || st.size > 100_000 || Date.now() - st.mtimeMs > 2 * 3600_000) return null;
      const report = parsePorts(await readFile(f, 'utf8'));
      return report && { report, own: true, hosting: false };
    }
    const hosting = await isHosting(db, serverId);
    const report = parsePorts(await runPorts(config.termix!, hostId, fingerprint, hosting ? 'keep hosting' : 'look', { probe: hosting ? await probeTarget(db, serverId) : undefined, close: await closeList(db, serverId) }));
    return report && { report, own: false, hosting };
  } catch {
    return null;
  }
}

/** Der älteste Hosting-Server prüft den CMX-Server von aussen (immer derselbe, sonst widersprechen sich die Ergebnisse) */
async function probeTarget(db: Db, serverId: string): Promise<string | undefined> {
  const first = (await db.query("SELECT s.id FROM server s JOIN server_hosting h ON h.server_id = s.id AND h.state = 'ready' WHERE s.deleted_at IS NULL AND s.access_verified_at IS NOT NULL ORDER BY s.created_at, s.id LIMIT 1")).rows[0];
  const own = await ownServerId(db);
  if (first?.id !== serverId || !own) return undefined;
  const o = (await db.query("SELECT s.hostname, host(s.ip_address) AS ip, ARRAY(SELECT port FROM host_port WHERE server_id = s.id AND kind = 'need' ORDER BY port) AS need FROM server s WHERE s.id = $1", [own])).rows[0];
  const host = o && publicHost(o.ip, o.hostname);
  const ports = probePorts((o?.need as string[] | undefined) ?? []);
  return host && ports.length ? `${host}:${ports.join(',')}` : undefined;
}

/** Stand der Firewall aus dem Skript: erkennt auch eine ausgeschaltete neben den Tabellen von Docker */
export const firewallState = (r: PortReport) => (r.fw === 'inactive' ? 'inactive' : 'active');
/** Beim ersten Mal ist eine fehlende Firewall nur neu erkannt, nicht neu aufgetreten */
export const beforePorts = (prev: HostSecurity | null, firstRead: boolean, firewall: string): HostSecurity | null => (prev && firstRead ? { ...prev, firewall } : prev);

const PURPOSE: [RegExp, string][] = [
  [/^(80|443)\//, 'Websites'],
  [/^(25|465|587|993|4190)\//, 'E-Mail'],
  [/^3478\//, 'VPN'],
  [/^4\d{4}-4\d{4}\//, 'Meetings'],
  [/^(1514|1517)\//, 'Überwachung mit Wazuh'],
  [/^2111[5-9]/, 'Fernwartung'],
];
export const label = (p: string) => {
  const m = PORT.exec(p)!;
  const use = PURPOSE.find(([re]) => re.test(p))?.[1];
  return `${m[3]!.toUpperCase()} ${m[1]}${m[2] ? ` bis ${m[2]}` : ''}${use ? ` (${use})` : ''}`;
};

async function loadState(db: Db, serverId: string): Promise<PortState> {
  const h = (await db.query('SELECT ports_read_at, ports_noted_at FROM host_security WHERE server_id = $1', [serverId])).rows[0];
  const rows = (await db.query('SELECT kind, port, program, since FROM host_port WHERE server_id = $1 ORDER BY kind, port', [serverId])).rows as { kind: string; port: string; program: string; since: string }[];
  const of = (kind: string) => rows.filter((x) => x.kind === kind);
  return {
    closed: Object.fromEntries(of('closed').map((x) => [x.port, new Date(x.since).toISOString()])),
    seen: h?.ports_noted_at ? Math.floor(new Date(h.ports_noted_at).getTime() / 1000) : 0,
    report: h?.ports_read_at ? { need: of('need').map((x) => x.port), blocked: of('blocked').map((x) => x.port), extra: of('extra').map((x) => ({ port: x.port, by: x.program })) } : null,
  };
}
const saveState = (db: Db, serverId: string, s: PortState) =>
  withTx(db, async (tx) => {
    await tx.query('DELETE FROM host_port WHERE server_id = $1', [serverId]);
    const add = (kind: string, port: string, program = '', since: string | null = null) => tx.query('INSERT INTO host_port (server_id, kind, port, program, since) VALUES ($1, $2, $3, $4, coalesce($5, now())) ON CONFLICT DO NOTHING', [serverId, kind, port, program, since]);
    for (const p of s.report?.need ?? []) await add('need', p);
    for (const p of s.report?.blocked ?? []) await add('blocked', p);
    for (const x of s.report?.extra ?? []) await add('extra', x.port, x.by);
    for (const [p, since] of Object.entries(s.closed)) await add('closed', p, '', since);
    await tx.query('UPDATE host_security SET ports_read_at = CASE WHEN $2 THEN now() ELSE ports_read_at END, ports_noted_at = CASE WHEN $3::bigint > 0 THEN to_timestamp($3::bigint) ELSE ports_noted_at END WHERE server_id = $1', [serverId, !!s.report, s.seen]);
  });
/** seit wann ist ein Port zu; geprüfte Ports, die wieder antworten, fallen weg */
const mergeClosed = (old: Record<string, string>, bad: number[]) => Object.fromEntries(bad.map((p) => [`${p}/tcp`, old[`${p}/tcp`] ?? new Date().toISOString()]));

/** true = gleich nochmals lesen: Eine Frist ist abgelaufen, der Port ist zu schliessen */
export async function evaluatePorts(db: Db, config: ServerConfig, serverId: string, read: PortRead | null): Promise<boolean> {
  if (!read) return false;
  const { report: r, own, hosting } = read;
  const st = await loadState(db, serverId);
  const fresh = r.opened.filter((x) => x.at > st.seen);
  if (fresh.length) {
    const names = [...new Set(fresh.map((x) => label(x.port)))].join(', ');
    await addServerNote(db, serverId, `Die Firewall dieses Servers liess nötige Verbindungen nicht durch. CMX One hat das selbst behoben und wieder geöffnet: ${names}.`);
    st.seen = Math.max(...fresh.map((x) => x.at));
  }
  st.report = { need: r.need, blocked: r.blocked, extra: r.extra };
  if (hosting) {
    const s = (await db.query('SELECT hostname, host(ip_address) AS ip FROM server WHERE id = $1', [serverId])).rows[0];
    const host = s && publicHost(s.ip, s.hostname);
    const bad: number[] = [];
    if (host) for (const p of [80, 443]) if (!(await portHooks.reach(host, p))) bad.push(p);
    st.closed = mergeClosed(st.closed, bad);
  }
  await saveState(db, serverId, st);
  const { rules, due } = await syncRules(db, config, serverId, r, own || hosting);
  await report(db, config, serverId, own, own || hosting, st, rules);
  // Ergebnis für den CMX-Server, von hier aus geprüft
  const ownId = r.closed ? await ownServerId(db) : null;
  if (r.closed && ownId) {
    const o = await loadState(db, ownId);
    o.closed = mergeClosed(o.closed, r.closed);
    await saveState(db, ownId, o);
    if (o.report) await report(db, config, ownId, true, true, o, await seenRules(db, ownId, o));
  }
  return due;
}
const seenRules = async (db: Db, serverId: string, st: PortState) =>
  (await db.query('SELECT port, program, state, known, close_at, failed, applied, port = ANY($2) AS seen FROM host_port_rule WHERE server_id = $1 ORDER BY split_part(port, \'/\', 2), length(port), port', [serverId, st.report!.extra.map((x) => x.port)])).rows as PortRule[];

async function report(db: Db, config: ServerConfig, serverId: string, own: boolean, managed: boolean, st: PortState, rules: PortRule[]) {
  const name = (await db.query('SELECT name FROM server WHERE id = $1', [serverId])).rows[0]?.name as string;
  // eigene Regel auf dem Server sperrt: das erklärt auch, warum der Port von aussen zu ist
  const closed = Object.entries(st.closed).filter(([p, since]) => Date.now() - Date.parse(since) > CONFIRM_MS && !st.report!.blocked.includes(p)).map(([p]) => p);
  const { blocked } = st.report!;
  const extra = ruleTexts(rules, name, managed);
  const shut = closed.length + blocked.length > 0;
  const what = [
    ...(closed.length ? [`Von aussen nicht erreichbar: ${closed.map(label).join(', ')}. ${own ? 'CMX One oder ein Zusatzdienst lässt sich' : 'Die Websites auf diesem Server lassen sich'} damit vielleicht nicht öffnen. Der Server selbst lässt die Verbindung zu.`] : []),
    ...(blocked.length ? [`Eine Regel auf dem Server «${name}» sperrt: ${blocked.map(label).join(', ')}. CMX One überschreibt Regeln nicht, die jemand selbst eingetragen hat.`] : []),
    ...extra.what,
  ];
  const todo = [
    ...(closed.length ? [`Öffne im Kundenportal deines Anbieters die Anbieter-Firewall und erlaube diese Ports für alle Absender: ${closed.map((p) => label(p)).join(', ')}. Gibt es dort keine Firewall, läuft auf dem Server der Webserver oder der Dienst nicht.`] : []),
    ...(blocked.length ? ['Gib das Ticket an die Person weiter, die den Server betreut: Die Sperre für diese Ports entfernen.'] : []),
    ...extra.todo,
  ];
  await reportState(db, config, {
    key: `ports:${serverId}`,
    resource: name,
    serverId,
    items: [
      ...closed.map((p) => ({ key: `closed:${p}`, news: `${label(p)} ist von aussen nicht erreichbar.` })),
      ...blocked.map((p) => ({ key: `blocked:${p}`, news: `${label(p)} ist auf dem Server gesperrt.` })),
      ...extra.items,
    ],
    summary: `${shut ? 'Nötige Ports sind zu' : 'Unbekannte offene Ports'} (${name})`,
    what: what.join('\n'),
    todo: `${todo.join('\n')}\nDas Ticket schliesst sich von selbst, sobald alles stimmt.`,
    details: [],
    severity: shut || extra.items.some((x) => 'urgent' in x && x.urgent) ? 'warning' : 'info',
    priority: shut || extra.items.some((x) => 'urgent' in x && x.urgent) ? 'high' : 'normal',
    closed: { summary: `Ports wieder in Ordnung (${name})`, message: `Auf dem Server «${name}» ist bei den Ports nichts mehr zu entscheiden.` },
  });
}

/**
 * Firewall auf einem anderen Server einschalten (nur nach einem Klick): SSH und alles, was heute von aussen erreichbar ist,
 * bleibt offen. Klappt danach keine neue Verbindung, schaltet der Server die Firewall nach 3 Minuten selbst wieder aus.
 */
export async function enableFirewall(db: Db, cfg: TermixConfig, serverId: string, hostId: number, fingerprint: string | null): Promise<{ exit_code: number; timed_out: boolean; stdout: string; stderr: string }> {
  const done = (exit_code: number, stdout: string) => ({ exit_code, timed_out: false, stdout, stderr: '' });
  const answer = (t: string): { error: string | null; rules?: string } => {
    try {
      const o = JSON.parse(t.trim().split('\n').at(-1) ?? '') as { v?: number; error?: string | null; rules?: string };
      if (o.v === 1) return { error: o.error ?? null, rules: o.rules };
    } catch {
      /* unten */
    }
    return { error: 'Der Server hat nicht wie erwartet geantwortet.' };
  };
  const on = answer(await runPorts(cfg, hostId, fingerprint, (await isHosting(db, serverId)) ? 'enable hosting' : 'enable other'));
  if (on.error) return done(1, on.error);
  const ok = await runPorts(cfg, hostId, fingerprint, 'confirm').then(answer, () => ({ error: 'Der Server hat nach dem Einschalten nicht mehr geantwortet.' }));
  if (ok.error) return done(1, `${ok.error} Die Firewall schaltet sich darum nach 3 Minuten von selbst wieder aus.`);
  return done(0, `Die Firewall ist eingeschaltet. Alles, was vorher von aussen erreichbar war, bleibt erreichbar.\n\n${on.rules ?? ''}`.trim());
}
