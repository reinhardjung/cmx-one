import type { HostSecurity } from '@cmx/contracts';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PLUGIN_OFF } from '../../apps/server/src/termix/client';
import { hostActionTick } from '../../apps/server/src/hostsec/actions';
import { evaluateHostAlarms, hostWatchTick } from '../../apps/server/src/hostsec/watch';
import { statusFailed, statusWorked } from '../../apps/server/src/hostsec/check-failed';
import { ensureDoctorSnippet, OWN_SERVER_NOTE } from '../../apps/server/src/platform/install-owner';
import { Client, startServer } from './helpers';

/**
 * Sicherheit des eigenen CMX-Servers (17.12.2026): Reparaturen über den Reparatur-Dienst (Auftrag in hostsec/inbox,
 * Ergebnis als Notiz), stündlicher Sicherheitsstatus mit System-Ticket (Alarmregeln S1/S2), Snippet „CMX One Doctor“.
 */
const OK: HostSecurity = {
  checkedAt: '2026-12-17T20:00:00.000Z',
  caddy: 'active',
  coraza: 'active',
  geoip: 'installed',
  cmxLayout: 'writable',
  crowdsec: 'active',
  crowdsecBouncers: 1,
  wazuh: 'active',
  wazuhConnection: 'connected',
  wazuhFim: 'enabled',
  firewall: 'active',
  sshPasswordAuth: 'no',
  sshRootLogin: 'no',
  securityUpdates: 0,
  rebootRequired: false,
  sudo: true,
  geoDbAt: null,
  domains: [],
  events: [],
  decisions: [],
  error: null,
  effectiveness: 'unverified',
};

async function setup(withService = true) {
  const dir = await mkdtemp(join(tmpdir(), 'cmx-hostsec-'));
  await mkdir(join(dir, 'inbox'), { recursive: true });
  await mkdir(join(dir, 'runs'), { recursive: true });
  if (withService) await writeFile(join(dir, 'host-ready'), '2026-12-17T20:00:00Z\n');
  const s = await startServer({ hostsecDir: dir });
  const c = new Client(s.url);
  await c.login();
  const api = c.api();
  const base = { status: 'active' as const, hostname: 'one.example.ch', ipAddress: '', os: 'Ubuntu', ramUsagePercent: null, diskUsagePercent: null, contactId: null, sshKeyIds: [], responsibleUserId: null, sshPort: 22, sshUser: 'cloudmeister' };
  const own = await api.servers.save({ data: { ...base, name: 'CMX One' } });
  // wie deploy/services/setup.sh: eigener Server ohne Ersteller
  await s.db.query('UPDATE server SET created_by = NULL, notes = $2 WHERE id = $1', [own.id, OWN_SERVER_NOTE]);
  const other = await api.servers.save({ data: { ...base, name: 'Kunde 1', notes: [], hostname: 'k1.example.ch' } });
  return { s, api, dir, own, other };
}

const tickets = async (s: { db: { query: (q: string) => Promise<{ rows: { subject: string; priority: string }[] }> } }) => (await s.db.query("SELECT subject, priority FROM ticket WHERE subject LIKE '[System]%' ORDER BY created_at")).rows;

describe('Reparaturen auf dem eigenen Server', () => {
  it('Auftrag landet in inbox, nur einer gleichzeitig; Ergebnis wird Notiz am Server', async () => {
    const { s, api, dir, own, other } = await setup();
    expect(await api.hostSecurity.actions(other.id)).toEqual({ available: false, reason: null, runs: [] });
    await expect(api.hostSecurity.runAction(other.id, 'crowdsec_start')).rejects.toThrow(/eigenen CMX-Server/);
    expect((await api.hostSecurity.actions(own.id)).available).toBe(true);
    expect((await api.hostSecurity.status(own.id)).own).toBe(true);

    const run = await api.hostSecurity.runAction(own.id, 'crowdsec_start');
    expect(run).toMatchObject({ action: 'crowdsec_start', label: 'CrowdSec starten', state: 'queued' });
    expect(await readFile(join(dir, 'inbox', 'request'), 'utf8')).toBe(`${run.id} crowdsec_start\n`);
    await expect(api.hostSecurity.runAction(own.id, 'doctor')).rejects.toThrow(/bereits eine Aktion/);
    // @ts-expect-error unbekannte Aktion
    await expect(api.hostSecurity.runAction(own.id, 'rm -rf /')).rejects.toThrow(/Unbekannte Aktion/);

    // Dienst übernimmt und meldet „läuft“
    await writeFile(join(dir, 'runs', `${run.id}.state`), 'state=running\naction=crowdsec_start\n');
    await hostActionTick(s.db, s.config);
    expect((await api.hostSecurity.actions(own.id)).runs[0]!.state).toBe('running');
    // fertig: Notiz am Server mit Ausgabe, Sicherheitsstatus wird nicht ohne CMX-Zugang eingereiht
    await writeFile(join(dir, 'runs', `${run.id}.log`), 'active\nName  IP  Valid\ncs-firewall-bouncer  ✔️\n');
    await writeFile(join(dir, 'runs', `${run.id}.state`), 'state=succeeded\naction=crowdsec_start\nexit=0\n');
    expect(await hostActionTick(s.db, s.config)).toBe(1);
    const after = await api.hostSecurity.actions(own.id);
    expect(after.runs[0]).toMatchObject({ state: 'succeeded', output: expect.stringContaining('cs-firewall-bouncer') });
    const srv = await api.servers.get(own.id);
    expect(srv.notes).toHaveLength(1);
    expect(srv.notes![0]!.text).toMatch(/^CrowdSec starten: erledigt \(ausgelöst von .+\)\n\nactive/);
    expect(srv.version).toBeGreaterThan(own.version);
    // danach ist wieder ein Auftrag möglich
    await api.hostSecurity.runAction(own.id, 'doctor');
  });

  it('ohne eingerichteten Dienst: Hinweis statt Knopf; nicht übernommener Auftrag gilt nach 10 Minuten als unklar', async () => {
    const { s, api, own } = await setup(false);
    const st = await api.hostSecurity.actions(own.id);
    expect(st.available).toBe(false);
    expect(st.reason).toMatch(/noch nicht eingerichtet/);
    await expect(api.hostSecurity.runAction(own.id, 'doctor')).rejects.toThrow(/noch nicht eingerichtet/);
    await s.db.query("INSERT INTO host_action (id, server_id, action, created_at) VALUES ($1, $2, 'doctor', now() - interval '11 minutes')", [crypto.randomUUID(), own.id]);
    await hostActionTick(s.db, s.config);
    const runs = (await api.hostSecurity.actions(own.id)).runs;
    expect(runs[0]).toMatchObject({ state: 'unknown_result', output: expect.stringContaining('nicht übernommen') });
    expect((await api.servers.get(own.id)).notes![0]!.text).toMatch(/^Doctor ausführen: Ergebnis unklar/);
  });
});

const count = async (s: { db: { query: (q: string) => Promise<{ rows: { n: number }[] }> } }, from: string) => (await s.db.query(`SELECT count(*)::int AS n FROM ${from}`)).rows[0]!.n;

describe('Stündlicher Sicherheitsstatus mit System-Ticket (S1/S2)', () => {
  it('eigener Server: Problem → ein Ticket mit E-Mail-Regel, kein zweites; behoben → entstört', async () => {
    const { s, own } = await setup();
    await evaluateHostAlarms(s.db, s.config, own.id, OK, { ...OK, crowdsec: 'not_installed', rebootRequired: true });
    let t = await tickets(s);
    expect(t.map((x) => x.subject).sort()).toEqual(['[System] CrowdSec ist nicht installiert (CMX One)', '[System] Neustart nach Updates erforderlich (CMX One)']);
    expect(t.find((x) => x.subject.includes('Neustart'))!.priority).toBe('low');
    // gleiche Lage eine Stunde später: kein weiteres Ticket, kein Kommentar
    await evaluateHostAlarms(s.db, s.config, own.id, { ...OK, crowdsec: 'not_installed', rebootRequired: true }, { ...OK, crowdsec: 'not_installed', rebootRequired: true });
    t = await tickets(s);
    expect(t).toHaveLength(2);
    expect((await s.db.query("SELECT count(*)::int AS n FROM record_comment WHERE text LIKE '[System] Erneut%'")).rows[0].n).toBe(0);
    // Tickets gelöscht (eines auch endgültig), Problem besteht weiter: es kommen keine neuen (Regel 143)
    await s.db.query("UPDATE ticket SET deleted_at = now() WHERE subject LIKE '[System]%'");
    await s.db.query("DELETE FROM ticket WHERE subject LIKE '[System] Neustart%'");
    await evaluateHostAlarms(s.db, s.config, own.id, OK, { ...OK, crowdsec: 'not_installed', rebootRequired: true });
    expect(await count(s, "ticket WHERE subject LIKE '[System]%'")).toBe(1);
    await s.db.query('UPDATE ticket SET deleted_at = NULL');
    // behoben
    await evaluateHostAlarms(s.db, s.config, own.id, { ...OK, crowdsec: 'not_installed' }, OK);
    const inc = (await s.db.query("SELECT incident_key, state FROM alarm_incident WHERE source = 'system' ORDER BY incident_key")).rows;
    expect(inc).toEqual([
      { incident_key: `hostsec:${own.id}:crowdsec`, state: 'resolved' },
      { incident_key: `hostsec:${own.id}:reboot`, state: 'resolved' },
    ]);
    expect((await s.db.query("SELECT count(*)::int AS n FROM record_comment WHERE text LIKE '[System] Entstört%'")).rows[0].n).toBe(1);
    // tritt es danach erneut auf, gibt es ein neues Ticket
    await evaluateHostAlarms(s.db, s.config, own.id, OK, { ...OK, crowdsec: 'not_installed' });
    expect(await count(s, "ticket WHERE subject LIKE '[System]%'")).toBe(2);
  });

  it('anderer Server: erste Prüfung und Bekanntes melden nichts, neu Auftretendes schon; Neustart nie', async () => {
    const { s, other } = await setup();
    const known = { ...OK, sshRootLogin: 'yes' };
    await evaluateHostAlarms(s.db, s.config, other.id, null, known);
    await evaluateHostAlarms(s.db, s.config, other.id, known, { ...known, rebootRequired: true });
    expect(await tickets(s)).toEqual([]);
    await evaluateHostAlarms(s.db, s.config, other.id, known, { ...known, firewall: 'inactive' });
    expect(await tickets(s)).toEqual([{ subject: '[System] Keine aktive Firewall erkannt (Kunde 1)', priority: 'urgent' }]);
  });

  it('anderer Server: Firewall und CrowdSec fehlen schon länger → einmal ein Ticket, geschlossen heisst so gewollt (Regel 179)', async () => {
    const { s, api, other } = await setup();
    const bad = { ...OK, crowdsec: 'not_installed', firewall: 'inactive' };
    await evaluateHostAlarms(s.db, s.config, other.id, null, bad);
    await evaluateHostAlarms(s.db, s.config, other.id, bad, bad);
    const t = await tickets(s);
    expect(t.map((x) => [x.subject, x.priority]).sort()).toEqual([
      ['[System] CrowdSec ist nicht installiert (Kunde 1)', 'high'],
      ['[System] Keine aktive Firewall erkannt (Kunde 1)', 'high'],
    ]);
    const id = (await s.db.query("SELECT id FROM ticket WHERE subject LIKE '%Firewall%'")).rows[0].id;
    expect((await api.tickets.get(id)).description).toContain('CMX One kann sich dabei nicht aussperren');
    await s.db.query("UPDATE ticket SET status = 'closed'");
    await evaluateHostAlarms(s.db, s.config, other.id, bad, bad);
    expect(await tickets(s)).toHaveLength(2);
  });

  it('reiht den Status für Server mit geprüftem CMX-Zugang höchstens stündlich ein', async () => {
    const { s, own, other } = await setup();
    const cfg = { termix: { credentialId: 5 } } as unknown as Parameters<typeof hostWatchTick>[1];
    expect(await hostWatchTick(s.db, cfg)).toBe(0);
    await s.db.query('UPDATE server SET access_verified_at = now() WHERE id = ANY($1)', [[own.id, other.id]]);
    expect(await hostWatchTick(s.db, cfg)).toBe(2);
    expect(await hostWatchTick(s.db, cfg)).toBe(0);
    await s.db.query("UPDATE server_job SET state = 'succeeded', created_at = now() - interval '2 hours'");
    await s.db.query("INSERT INTO host_security (server_id, checked_at) VALUES ($1, now() - interval '10 minutes')", [own.id]);
    expect(await hostWatchTick(s.db, cfg)).toBe(1);
    expect(await hostWatchTick(s.db, {} as Parameters<typeof hostWatchTick>[1])).toBe(0);
  });
});

describe('Snippet „CMX One Doctor“', () => {
  it('wird einmal für den eigenen Server angelegt, auch nach dem Löschen nicht wieder', async () => {
    const { s, api, own } = await setup();
    expect(await ensureDoctorSnippet(s.db)).toBe(true);
    expect(await ensureDoctorSnippet(s.db)).toBe(false);
    const list = (await api.snippets.list({ page: 1, pageSize: 50 })).items;
    const doc = list.find((x) => x.name === 'CMX One Doctor')!;
    expect(doc).toMatchObject({ scope: 'server' });
    expect((await s.db.query('SELECT server_id FROM snippet WHERE id = $1', [doc.id])).rows[0].server_id).toBe(own.id);
    expect(doc.content).toContain('cd /opt/cmx-one/deploy && sudo ./cmx.sh doctor');
    await api.snippets.remove(doc.id, doc.version);
    expect(await ensureDoctorSnippet(s.db)).toBe(false);
  });
});

describe('Abfrage gescheitert (S4)', () => {
  const ago = (s: Awaited<ReturnType<typeof setup>>['s'], id: string) => s.db.query("UPDATE host_security SET error_since = now() - interval '1 hour' WHERE server_id = $1", [id]);
  const list = async (s: Awaited<ReturnType<typeof setup>>['s']) => (await s.db.query("SELECT subject, status, priority FROM ticket WHERE subject LIKE '[System]%' ORDER BY created_at")).rows;

  it('erst beim zweiten Mal in Folge, mehrmals klicken zählt nicht; klappt es wieder, schliesst sich das Ticket', async () => {
    const { s, api, other } = await setup();
    const fail = () => statusFailed(s.db, s.config, other.id, 'Server nicht erreichbar.');
    await fail();
    await fail();
    expect(await list(s)).toEqual([]);
    // dazwischen gelungen: die Reihe beginnt neu
    await ago(s, other.id);
    await statusWorked(s.db, s.config, other.id);
    await fail();
    expect(await list(s)).toEqual([]);
    await ago(s, other.id);
    await fail();
    await fail();
    expect(await list(s)).toEqual([{ subject: '[System] CMX One kann den Server nicht abfragen (Kunde 1)', status: 'open', priority: 'high' }]);
    const id = (await s.db.query("SELECT id FROM ticket WHERE subject LIKE '[System]%'")).rows[0].id;
    const text = (await api.tickets.get(id)).description;
    expect(text).toContain('Fehlermeldung: Server nicht erreichbar.');
    expect(text).toContain(`#/servers/${other.id}?module=server`);
    await statusWorked(s.db, s.config, other.id);
    expect((await list(s))[0].status).toBe('closed');
  });

  it('während eines Neustarts und danach beginnt die Zählung von vorn', async () => {
    const { s, other } = await setup();
    const job = (await s.db.query("INSERT INTO server_job (id, server_id, action, state) VALUES (gen_random_uuid(), $1, 'reboot', 'succeeded') RETURNING id", [other.id])).rows[0].id;
    await statusFailed(s.db, s.config, other.id, 'Server nicht erreichbar.');
    await ago(s, other.id);
    await s.db.query("INSERT INTO host_action (id, server_id, action, state, job_id, actor_id) VALUES (gen_random_uuid(), $1, 'reboot', 'running', $2, (SELECT id FROM app_user LIMIT 1))", [other.id, job]);
    await statusFailed(s.db, s.config, other.id, 'Server nicht erreichbar.');
    await s.db.query("UPDATE host_action SET state = 'succeeded', finished_at = now() - interval '10 minutes'");
    await statusFailed(s.db, s.config, other.id, 'Server nicht erreichbar.');
    expect(await list(s)).toEqual([]);
  });

  it('CMX-Erweiterung in Termix aus (Regel 164): verständliches Ticket, nach 10 Minuten nochmals abfragen', async () => {
    const { s, api, other } = await setup();
    const cfg = { termix: { credentialId: 5 } } as unknown as Parameters<typeof hostWatchTick>[1];
    await s.db.query('UPDATE server SET access_verified_at = now() WHERE id = $1', [other.id]);
    await s.db.query('UPDATE server SET access_verified_at = NULL WHERE id <> $1', [other.id]);
    await statusFailed(s.db, s.config, other.id, PLUGIN_OFF, true);
    expect(await hostWatchTick(s.db, cfg)).toBe(0);
    await s.db.query("UPDATE host_security SET error_at = now() - interval '11 minutes' WHERE server_id = $1", [other.id]);
    expect(await hostWatchTick(s.db, cfg)).toBe(1);
    await ago(s, other.id);
    await statusFailed(s.db, s.config, other.id, PLUGIN_OFF, true);
    const id = (await s.db.query("SELECT id FROM ticket WHERE subject LIKE '[System]%'")).rows[0].id;
    const text = (await api.tickets.get(id)).description;
    expect(text).toContain('gehe zu den Plugins und schalte «CMX One» ein');
    expect(text).not.toContain('503');
  });

  it('Termix antwortet nicht: ein Ticket für alle Server; antwortet ein anderer Server, liegt es am einzelnen', async () => {
    const { s, own, other } = await setup();
    const both = async () => {
      for (const id of [own.id, other.id]) {
        await statusFailed(s.db, s.config, id, 'Termix antwortet mit 503.', true);
        await ago(s, id);
        await statusFailed(s.db, s.config, id, 'Termix antwortet mit 503.', true);
      }
    };
    await both();
    expect((await list(s)).map((t) => t.subject)).toEqual(['[System] CMX One kann die Server nicht abfragen']);
    await s.db.query('UPDATE host_security SET checked_at = now() WHERE server_id = $1', [own.id]);
    await statusWorked(s.db, s.config, own.id);
    await statusFailed(s.db, s.config, other.id, 'Termix antwortet mit 503.', true);
    expect((await list(s)).map((t) => [t.subject, t.status])).toEqual([
      ['[System] CMX One kann die Server nicht abfragen', 'closed'],
      ['[System] CMX One kann den Server nicht abfragen (Kunde 1)', 'open'],
    ]);
  });
});
