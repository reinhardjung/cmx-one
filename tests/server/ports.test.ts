import { createHash } from 'node:crypto';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { serverJobTick, enqueueServerJob } from '../../apps/server/src/hostsec/jobs';
import { hostRebootTick } from '../../apps/server/src/hostsec/reboot';
import { evaluatePorts, parsePorts, portHooks, readPorts } from '../../apps/server/src/hostsec/ports';
import { OWN_SERVER_NOTE } from '../../apps/server/src/platform/install-owner';
import type { TermixConfig } from '../../apps/server/src/termix/client';
import { startFakeTermix, type FakeTermix } from './fake-termix';
import { Client, startServer, type TestServer } from './helpers';

/** Ports der Server-Firewall (Regel 179, Alarmregel S9) über das echte Termix-Plugin; der Server ist nachgebildet */
const CONNECTOR = { username: 'cmx-connector', password: 'p'.repeat(32), userId: 'connector-1' };
const PUB = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIK0wmN/Cr3JXqmLW7u+g9pTh+wyqDHpSQEIQczXkVx9q cmx-one@test';
const fp = (hex: string) => 'SHA256:' + createHash('sha256').update(Buffer.from(hex, 'hex')).digest('base64').replace(/=+$/, '');
let fake: FakeTermix | null = null;
const reach = portHooks.reach;
afterEach(async () => {
  await fake?.close();
  fake = null;
  portHooks.reach = reach;
});
const rep = (x: Record<string, unknown> = {}) => ({ v: 1, fw: 'active', ssh: [22], need: ['80/tcp', '443/tcp', '443/udp'], blocked: [], extra: [], opened: [], shut: [], failed: [], ...x });

async function setup(hosting = true) {
  fake = await startFakeTermix({ connector: CONNECTOR, installation: 'one.example.ch' });
  const termix: TermixConfig = { url: fake.url, publicUrl: 'https://term.example.ch', username: CONNECTOR.username, password: CONNECTOR.password, userId: CONNECTOR.userId, shareRoleId: 7, installation: 'one.example.ch', credentialId: 5, publicKey: PUB };
  const hostsecDir = await mkdtemp(join(tmpdir(), 'cmx-ports-'));
  const s = await startServer({ termix, hostsecDir });
  const c = new Client(s.url);
  await c.login();
  const api = c.api();
  const server = await api.servers.save({ data: { name: 'Web 1', status: 'active', hostname: 'web1.example.ch', ipAddress: '', os: 'Debian', ramUsagePercent: null, diskUsagePercent: null, contactId: null, sshKeyIds: [], notes: [], responsibleUserId: null, sshPort: 22, sshUser: 'cloudmeister' } });
  await api.serverAccess.verify(server.id);
  await api.serverAccess.verify(server.id, fp(fake.serverKey.hex));
  if (hosting) await s.db.query("INSERT INTO server_hosting (server_id, state, ready_at) VALUES ($1, 'ready', now())", [server.id]);
  const calls: string[] = [];
  const closes: (string | null)[] = [];
  const m = { report: rep() as Record<string, unknown>, enable: null as string | null, confirm: null as string | null, ufw: 'Status: active' };
  fake.execHandler.fn = (cmd, stdin) => {
    const mode = /python3 -I - (look|keep hosting|enable hosting|enable other|confirm)/.exec(cmd)?.[1];
    if (mode) {
      expect(stdin).toContain('CMX One – Ports der Server-Firewall');
      closes.push(/--close=([^']*)'/.exec(cmd)?.[1] ?? null);
      calls.push(mode + (/--probe=([^']+)/.exec(cmd)?.[1] ? ` ${/--probe=([^']+)/.exec(cmd)![1]}` : ''));
      const o = mode.startsWith('enable') ? { v: 1, error: m.enable, rules: '22/tcp ALLOW Anywhere' } : mode === 'confirm' ? { v: 1, error: m.confirm } : m.report;
      return { stdout: JSON.stringify(o) + '\n', code: 0 };
    }
    if (cmd.includes('@@CMX')) return { stdout: `\n@@CMX:firewall\n${m.ufw}\ntable ip nat\n@@CMX:end\n`, code: 0 };
    return null;
  };
  const read = async () => {
    await enqueueServerJob(s.db, server.id, 'security_status');
    while (await serverJobTick(s.db, s.config));
  };
  return { s, api, server, calls, closes, m, read, hostsecDir };
}
const tickets = async (s: TestServer) => (await s.db.query("SELECT subject, status, priority, description FROM ticket WHERE subject LIKE '[System]%Port%' ORDER BY created_at, number")).rows;
const later = (s: TestServer) => s.db.query("UPDATE host_port SET since = since - interval '1 hour'");
const notes = async (s: TestServer, id: string) => JSON.stringify((await s.db.query('SELECT * FROM internal_note WHERE entity_id = $1', [id]).catch(() => ({ rows: [] }))).rows);

describe('Ports der Server-Firewall', () => {
  it('Hosting-Server: 443 von aussen zu gibt erst beim zweiten Mal ein Ticket mit dem Weg beim Anbieter; danach schliesst es sich', async () => {
    const { s, calls, read } = await setup();
    let open = false;
    const asked: string[] = [];
    portHooks.reach = async (h, p) => (asked.push(`${h}:${p}`), open || p === 80);
    await read();
    expect(calls).toEqual(['keep hosting']);
    expect(asked).toEqual(['web1.example.ch:80', 'web1.example.ch:443']);
    expect(await tickets(s)).toEqual([]);
    await later(s);
    await read();
    const [t] = await tickets(s);
    expect([t.subject, t.status, t.priority]).toEqual(['[System] Nötige Ports sind zu (Web 1)', 'open', 'high']);
    expect(t.description).toContain('TCP 443 (Websites)');
    expect(t.description).toContain('Anbieter-Firewall');
    expect(t.description).not.toContain('Contabo');
    open = true;
    await read();
    expect((await tickets(s)).map((x) => x.status)).toEqual(['closed']);
  });

  it('nachgetragene Ports stehen einmal als Notiz am Server; unbekannte offene kommen ins Ticket und bleiben nach dem Schliessen weg', async () => {
    const { s, api, server, m, read } = await setup();
    portHooks.reach = async () => true;
    m.report = rep({ opened: [{ port: '443/tcp', at: 1000 }], extra: [{ port: '8080/tcp', by: 'phpmyadmin' }] });
    await read();
    await read();
    const n = JSON.stringify((await api.servers.get(server.id)).notes) + (await notes(s, server.id));
    expect(n.split('wieder geöffnet: TCP 443 (Websites)').length).toBeGreaterThan(1);
    const [t, ...more] = await tickets(s);
    expect(more).toEqual([]);
    expect(t.subject).toBe('[System] Unbekannte offene Ports (Web 1)');
    expect(t.description).toContain('TCP 8080, Programm «phpmyadmin»');
    await s.db.query("UPDATE ticket SET status = 'closed' WHERE subject LIKE '%Unbekannte offene Ports%'");
    await read();
    expect((await tickets(s)).map((x) => x.status)).toEqual(['closed']);
  });

  const extra = (...p: string[]) => ({ extra: p.map((port) => ({ port, by: 'app' })) });
  const rules = async (s: TestServer) => (await s.db.query("SELECT port, state, known, applied, decided_by IS NULL AS auto FROM host_port_rule ORDER BY port")).rows.map((r) => `${r.port} ${r.state}${r.known ? ' Bestand' : ''}${r.applied ? ' zu' : ''}`);
  const day = (s: TestServer) => s.db.query("UPDATE host_port_rule SET close_at = close_at - interval '25 hours'");

  it('neuer offener Port: Ticket mit Frist, ohne Antwort nach 24 Stunden zu; Bestand bleibt offen, «Erlauben» öffnet wieder', async () => {
    const { s, api, server, m, read, closes } = await setup();
    portHooks.reach = async () => true;
    m.report = rep(extra('8080/tcp'));
    await read();
    m.report = rep(extra('8080/tcp', '9000/tcp'));
    await read();
    expect(await rules(s)).toEqual(['8080/tcp open Bestand', '9000/tcp open']);
    const [t, ...more] = await tickets(s);
    expect(more).toEqual([]);
    expect(t.description).toContain('Ohne Antwort schliesst CMX One selbst: TCP 9000 am ');
    // vor Ablauf passiert nichts
    await read();
    expect(closes.every((c) => c === '')).toBe(true);
    await day(s);
    // der Server schliesst beim nächsten Lesen, das gleich anschliesst
    const real = fake!.execHandler.fn!;
    fake!.execHandler.fn = (cmd, stdin) => {
      if (/--close='?9000\/tcp/.test(cmd) || cmd.includes("--close=9000/tcp")) m.report = rep({ ...extra('8080/tcp'), shut: ['9000/tcp'] });
      return real(cmd, stdin);
    };
    await read();
    expect(closes.at(-1)).toBe('9000/tcp');
    expect(await rules(s)).toEqual(['8080/tcp open Bestand', '9000/tcp close zu']);
    expect(JSON.stringify((await api.servers.get(server.id)).notes)).toContain('Von selbst geschlossen: TCP 9000');
    // im Ticket entscheiden: Bestand schliessen, den anderen wieder öffnen
    const id = (await s.db.query("SELECT id FROM ticket WHERE subject LIKE '%Unbekannte offene Ports%'")).rows[0].id as string;
    expect((await api.hostSecurity.ticketPorts(id))!.ports.map((p) => [p.port, p.state, p.decidedBy])).toEqual([['8080/tcp', 'open', null], ['9000/tcp', 'close', 'CMX One']]);
    await api.hostSecurity.decidePort(server.id, '9000/tcp', true);
    await api.hostSecurity.decidePort(server.id, '8080/tcp', false);
    m.report = rep({ ...extra('9000/tcp'), shut: ['8080/tcp'] });
    while (await serverJobTick(s.db, s.config));
    expect(closes.at(-1)).toBe('8080/tcp');
    expect((await tickets(s)).map((x) => x.status)).toEqual(['closed']);
    await expect(api.hostSecurity.decidePort(server.id, '443/tcp', false)).rejects.toThrow(/bleibt offen/);
    await expect(api.hostSecurity.decidePort(server.id, '1234/tcp', false)).rejects.toThrow(/nicht \(mehr\) offen/);
  });

  it('die Frist läuft erst ab der Meldung; Einschalten der Firewall macht Bestehendes nicht zu Neuem', async () => {
    const { s, m, read } = await setup();
    portHooks.reach = async () => true;
    m.report = rep({ fw: 'inactive' });
    await read();
    m.report = rep(extra('8080/tcp'));
    await read();
    expect(await rules(s)).toEqual(['8080/tcp open Bestand']);
    m.report = rep(extra('8080/tcp', '9000/tcp'));
    await read();
    // Ticket nie angekommen: nicht schliessen, Frist neu
    await s.db.query("DELETE FROM alarm_reported");
    await day(s);
    await read();
    expect(await rules(s)).toEqual(['8080/tcp open Bestand', '9000/tcp open']);
    expect((await s.db.query("SELECT close_at > now() + interval '23 hours' AS ok FROM host_port_rule WHERE port = '9000/tcp'")).rows[0].ok).toBe(true);
  });

  it('von CMX One nicht eingerichteter Server: Bestand gilt als gewollt, Neues wird gemeldet, aber nie von selbst geschlossen', async () => {
    const { s, m, read, closes } = await setup(false);
    m.report = rep({ need: [], ...extra('8080/tcp') });
    await read();
    expect(await tickets(s)).toEqual([]);
    m.report = rep({ need: [], ...extra('8080/tcp', '9000/tcp') });
    await read();
    const [t] = await tickets(s);
    expect(t.description).toContain('schliesst es dort nichts von selbst');
    await day(s);
    await read();
    expect(await rules(s)).toEqual(['8080/tcp allowed Bestand', '9000/tcp open']);
    expect(closes.every((c) => c === '')).toBe(true);
  });

  it('anderer Server: nur lesen, keine Tickets zu Ports; ausgeschaltete Firewall wird auch neben Docker erkannt', async () => {
    const { s, server, calls, m, read } = await setup(false);
    portHooks.reach = async () => { throw new Error('nicht erlaubt'); };
    m.report = rep({ fw: 'inactive', need: [], extra: [] });
    m.ufw = 'Status: inactive';
    await read();
    expect(calls).toEqual(['look']);
    expect((await s.db.query('SELECT firewall FROM host_security WHERE server_id = $1', [server.id])).rows[0].firewall).toBe('inactive');
    expect(await tickets(s)).toEqual([]);
    const t = (await s.db.query("SELECT description FROM ticket WHERE subject LIKE '%Firewall erkannt%'")).rows;
    expect(t).toHaveLength(1);
    expect(t[0].description).toContain('Knopf neben dem Hinweis');
  });

  it('Firewall per Klick: bestätigt über eine zweite Verbindung; ohne Antwort danach meldet CMX, dass sie wieder ausgeht', async () => {
    const { s, api, server, calls, m } = await setup(false);
    const click = async () => {
      const run = await api.hostSecurity.runAction(server.id, 'firewall_enable');
      while (await serverJobTick(s.db, s.config));
      await hostRebootTick(s.db, s.config);
      return (await api.hostSecurity.actions(server.id)).runs.find((r) => r.id === run.id)!;
    };
    const ok = await click();
    expect([ok.state, calls.slice(0, 2)]).toEqual(['succeeded', ['enable other', 'confirm']]);
    m.confirm = 'Eine neue Verbindung liess sich nicht nachweisen.';
    const bad = await click();
    expect(bad.state).toBe('failed');
    expect(bad.output).toContain('nach 3 Minuten von selbst wieder aus');
    m.enable = 'Auf dem Server ist schon eine andere Firewall aktiv. Nichts geändert.';
    calls.length = 0;
    expect((await click()).output).toContain('andere Firewall aktiv');
    expect(calls).not.toContain('confirm');
  });

  it('eigener Server: Stand aus der Datei des Reparatur-Dienstes, Prüfung von aussen durch einen Hosting-Server', async () => {
    const { s, server, calls, m, read, hostsecDir } = await setup();
    portHooks.reach = async () => true;
    const own = (await s.db.query("INSERT INTO server (id, name, status, hostname, notes) VALUES (gen_random_uuid(), 'CMX', 'active', 'one.example.ch', $1) RETURNING id", [OWN_SERVER_NOTE])).rows[0].id as string;
    await s.db.query('INSERT INTO host_security (server_id, checked_at) VALUES ($1, now())', [own]);
    expect(await readPorts(s.db, s.config, own, 1, null)).toBeNull();
    await writeFile(join(hostsecDir, 'ports'), JSON.stringify(rep({ need: ['80/tcp', '443/tcp', '443/udp', '25/tcp', '993/tcp', '40000-40100/tcp'] })));
    await evaluatePorts(s.db, s.config, own, await readPorts(s.db, s.config, own, 1, null));
    m.report = rep({ closed: [993] });
    await read();
    expect(calls).toHaveLength(1);
    expect(calls[0]!.replace(/^.*:/, '').split(',').sort()).toEqual(['443', '80', '993']);
    expect(calls[0]).toMatch(/^keep hosting one\.example\.ch:/);
    expect(await tickets(s)).toEqual([]);
    await later(s);
    await read();
    const [t] = await tickets(s);
    expect(t.subject).toBe('[System] Nötige Ports sind zu (CMX)');
    expect(t.description).toContain('TCP 993 (E-Mail)');
    expect(server.id).not.toBe(own);
  });

  it('nimmt nur die erwartete Antwort an', () => {
    expect(parsePorts('kaputt')).toBeNull();
    expect(parsePorts('{"v":1,"fw":"x"}')).toBeNull();
    expect(parsePorts(JSON.stringify(rep({ need: ['1; rm', '80/tcp'], extra: [{ port: '9/tcp', by: '<b>x' }] })))).toMatchObject({ need: ['80/tcp'], extra: [{ port: '9/tcp', by: 'bx' }], closed: null });
  });
});
