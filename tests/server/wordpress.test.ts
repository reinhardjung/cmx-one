import { afterEach, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { TermixConfig } from '../../apps/server/src/termix/client';
import { hostingHooks } from '../../apps/server/src/routes/hosting';
import { objectPath } from '../../apps/server/src/routes/files';
import { wpRemoteHooks } from '../../apps/server/src/wordpress/remote';
import { vulnHooks } from '../../apps/server/src/wordpress/vuln';
import { visualHooks } from '../../apps/server/src/wordpress/visual';
import { domainHooks } from '../../apps/server/src/wordpress/domain-expiry';
import { wpLoginHooks } from '../../apps/server/src/wordpress/login';
import { previousMonth, reportTick } from '../../apps/server/src/wordpress/report';
import { alarmHooks } from '../../apps/server/src/routes/alarms';
import { startFakeTermix, type FakeTermix } from './fake-termix';
import { Client, startServer } from './helpers';

/**
 * WordPress-Wartung (20.12.2026, Ersatz für WP Remote): Zustand über cmx-wp, Sicherheitslücken aus WPVulnerability als
 * System-Ticket (und wieder entstört), sichere Updates mit Schritten, Domain-Ablauf, Monatsbericht, Anmeldung über
 * Pocket ID (Secret nie in Antwort oder Protokoll), Rechte.
 */
const CONNECTOR = { username: 'cmx-connector', password: 'p'.repeat(32), userId: 'connector-1' };
const PUB = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIK0wmN/Cr3JXqmLW7u+g9pTh+wyqDHpSQEIQczXkVx9q cmx-one@test';
hostingHooks.dir = resolve(__dirname, '../../deploy/hosting');
wpRemoteHooks.pollMs = 5;
wpLoginHooks.pollMs = 10;
wpLoginHooks.waitMs = 20_000;
visualHooks.shot = async () => null;

let fake: FakeTermix | null = null;
const dirs: string[] = [];
afterEach(async () => {
  await fake?.close();
  fake = null;
  vulnHooks.fetch = undefined;
  domainHooks.fetch = undefined;
  alarmHooks.transport = undefined;
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true });
});
const fp = (hex: string) => 'SHA256:' + createHash('sha256').update(Buffer.from(hex, 'hex')).digest('base64').replace(/=+$/, '');
const line = (step: string, state: string, msg: string) => JSON.stringify({ step, state, msg });
const until = async <T,>(load: () => Promise<T>, ok: (v: T) => boolean) => {
  for (let i = 0; i < 3000; i++) {
    const v = await load();
    if (ok(v)) return v;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error('Zeitüberschreitung');
};

function status(pluginVersion: string) {
  return {
    ok: true,
    core: '6.7.1',
    coreUpdate: '',
    php: '8.3.14',
    db: '11.4.4-MariaDB',
    admins: 2,
    debugDisplay: false,
    oidc: false,
    diskBytes: 123456,
    backups: { count: 14, latest: '20261219021500' },
    plugins: [
      { slug: 'contact-form-7', name: 'Contact Form 7', status: 'active', version: pluginVersion, update: pluginVersion === '5.9.0' ? '5.9.8' : null },
      { slug: 'akismet', name: 'Akismet', status: 'inactive', version: '5.3', update: null },
    ],
    themes: [{ slug: 'twentytwentyfour', name: 'Twenty Twenty-Four', status: 'active', version: '1.3', update: null }],
    errors: [{ level: 'fatal', message: 'PHP Fatal error: Uncaught Error in wp-content/plugins/x/x.php:12' }],
    health: { home: 200, login: 200, ms: 180, errorPage: false, php: true },
  };
}

/** simulierter Hosting-Server: beantwortet die festen cmx-wp-Aufrufe des Plugins */
function vps(f: FakeTermix, st: { plugin: string; oidcEnv?: string }) {
  const commands: string[] = [];
  let polls = 0;
  f.execHandler.fn = (cmd) => {
    commands.push(cmd);
    const up = /printf %s '([A-Za-z0-9+/=]+)' \| base64 -d > \/tmp\/cmx-hosting\/[a-z.-]+\.new/.exec(cmd);
    if (up) return { stdout: createHash('sha256').update(Buffer.from(up[1]!, 'base64')).digest('hex') + '\n', code: 0 };
    if (cmd.includes('@@STATE')) {
      polls++;
      if (polls === 1) return { stdout: '@@STATE running\n' + [line('before', 'ok', 'Startseite 200'), line('backup', 'ok', 'update-20261220101500')].join('\n') + '\n', code: 0 };
      st.plugin = '5.9.8';
      return { stdout: '@@STATE done 0\n' + [line('plugins', 'ok', 'contact-form-7 5.9.0 → 5.9.8'), line('after', 'ok', 'Startseite 200'), JSON.stringify({ ok: true, snapshot: 'update-20261220101500', updated: ['contact-form-7'] })].join('\n') + '\n', code: 0 };
    }
    if (cmd.includes('CMX_JOB_STARTED')) return { stdout: 'CMX_JOB_STARTED\n', code: 0 };
    if (cmd.includes('cmx-wp status')) return { stdout: JSON.stringify(status(st.plugin)) + '\n', code: 0 };
    if (cmd.includes('cmx-wp oidc')) {
      const m = /printf %s '\\''([A-Za-z0-9+/=]+)'\\''/.exec(cmd) ?? /printf %s '([A-Za-z0-9+/=]+)'/.exec(cmd);
      st.oidcEnv = m ? Buffer.from(m[1]!, 'base64').toString() : '';
      return { stdout: [line('plugin', 'ok', 'Aktiv'), JSON.stringify({ ok: true, created: 1 })].join('\n') + '\n', code: 0 };
    }
    return { stdout: '', stderr: 'unerwartet', code: 99 };
  };
  return commands;
}

const ADV = (max: string) => ({
  error: 0,
  data: {
    name: 'Contact Form 7',
    vulnerability: [
      {
        uuid: 'a1b2c3',
        name: 'Contact Form 7 < 5.9.5 - Unauthenticated Open Redirect',
        operator: { min_version: null, min_operator: null, max_version: max, max_operator: 'lt', unfixed: '0' },
        source: [{ id: 'CVE-2024-4704', name: 'CVE', link: 'https://www.cve.org/CVERecord?id=CVE-2024-4704' }],
        impact: { cvss: { version: '3.1', score: '9.1', severity: 'c' } },
      },
    ],
  },
});

async function setup(extra: Record<string, unknown> = {}) {
  fake = await startFakeTermix({ connector: CONNECTOR, installation: 'one.example.ch' });
  const termix: TermixConfig = { url: fake.url, publicUrl: 'https://term.example.ch', username: CONNECTOR.username, password: CONNECTOR.password, userId: CONNECTOR.userId, shareRoleId: 7, installation: 'one.example.ch', credentialId: 5, publicKey: PUB };
  const s = await startServer({ termix, ...extra });
  const c = new Client(s.url);
  await c.login();
  const api = c.api();
  const server = await api.servers.save({ data: { name: 'test.example.ch · Hosting', status: 'unknown', hostname: '', ipAddress: '203.0.113.10', os: '', ramUsagePercent: null, diskUsagePercent: null, contactId: null, sshKeyIds: [], notes: '', responsibleUserId: null, sshPort: 22, sshUser: 'cloudmeister' } });
  await s.db.query('UPDATE server SET access_fingerprint = $2, access_verified_at = now() WHERE id = $1', [server.id, fp(fake.serverKey.hex)]);
  await s.db.query("INSERT INTO server_hosting (server_id, state, ready_at) VALUES ($1, 'ready', now())", [server.id]);
  const contact = await api.contacts.save({ data: { kind: 'organization', displayName: 'Kunde AG', companyName: 'Kunde AG' } as never }).catch(() => null);
  const inst = await api.instances.save({ data: { name: 'Blog', status: 'unknown', serverId: server.id, domain: 'blog.kunde.ch', application: 'WordPress', appVersion: '', contactId: contact?.id ?? null, notes: '', responsibleUserId: null, installPath: '' } });
  return { s, c, api, server, inst, f: fake, contactId: contact?.id ?? null };
}
const json = async (r: Response) => {
  const t = await r.text();
  if (!r.ok) throw new Error(`${r.status} ${t}`);
  return JSON.parse(t);
};

describe('WordPress-Wartung', () => {
  it('Zustand, Sicherheitslücke → System-Ticket, sicheres Update → Ticket entstört, Kacheln', async () => {
    const { s, c, inst, f } = await setup();
    const st = { plugin: '5.9.0' };
    const cmds = vps(f, st);
    const urls: string[] = [];
    vulnHooks.fetch = (async (u: string) => {
      urls.push(u);
      return new Response(JSON.stringify(u.includes('/plugin/contact-form-7/') ? ADV('5.9.5') : { error: 0, data: { vulnerability: [] } }), { status: 200 });
    }) as typeof fetch;

    const site = await json(await c.req('POST', `/api/v1/instances/${inst.id}/wordpress/refresh`));
    expect(site).toMatchObject({ core: '6.7.1', php: '8.3.14', admins: 2, backups: { count: 14, latest: '2026-12-19T02:15:00.000Z' }, errors24h: { fatal: 1, total: 1 } });
    expect(site.plugins.map((p: { slug: string; update: string | null }) => [p.slug, p.update])).toEqual([
      ['akismet', null],
      ['contact-form-7', '5.9.8'],
    ]);
    expect(site.vulnerabilities).toEqual([expect.objectContaining({ kind: 'plugin', slug: 'contact-form-7', version: '5.9.0', cve: 'CVE-2024-4704', severity: 'critical', fixedIn: '5.9.5' })]);
    expect(urls).toEqual(expect.arrayContaining(['https://www.wpvulnerability.net/plugin/contact-form-7/', 'https://www.wpvulnerability.net/core/6.7.1/']));
    // cmx-wp wird vor dem Auftrag übertragen und nur mit fester Domain aufgerufen
    expect(cmds.some((x) => x.includes('/tmp/cmx-hosting/cmx-wp.new'))).toBe(true);
    expect(cmds.some((x) => x.includes("/srv/cmx/bin/cmx-wp status 'blog.kunde.ch'") || x.includes('/srv/cmx/bin/cmx-wp status blog.kunde.ch') || x.includes("cmx-wp status '\\''blog.kunde.ch'\\''"))).toBe(true);
    // Sicherheitslücke und PHP-Fehler als System-Tickets
    const inc = async (key: string) => (await s.db.query("SELECT i.state, i.severity, t.subject, t.description FROM alarm_incident i LEFT JOIN ticket t ON t.id = i.ticket_id WHERE i.source = 'system' AND i.incident_key LIKE $1", [key])).rows;
    const vuln = await inc(`wpvuln:${inst.id}:%`);
    expect(vuln).toHaveLength(1);
    expect(vuln[0]).toMatchObject({ state: 'firing', severity: 'critical' });
    expect(vuln[0].subject).toContain('blog.kunde.ch');
    expect((await inc(`wpphp:${inst.id}`))[0]).toMatchObject({ state: 'firing' });
    // Kacheln
    expect(await json(await c.req('GET', '/api/v1/wordpress/overview'))).toEqual({ sites: 1, vulnerable: 1, vulnerabilities: 1, updates: 1 });

    // Eingaben prüfen
    expect((await c.req('POST', `/api/v1/instances/${inst.id}/wordpress/update`, {})).status).toBe(422);
    expect((await c.req('POST', `/api/v1/instances/${inst.id}/wordpress/update`, { plugins: ['../x'] })).status).toBe(422);
    // sicheres Update
    await new Promise((r) => setTimeout(r, 5));
    await s.db.query('UPDATE wp_advisory_source SET fetched_at = now() - interval \'1 day\'');
    const { runId } = await json(await c.req('POST', `/api/v1/instances/${inst.id}/wordpress/update`, { plugins: ['contact-form-7'] }));
    const done = await until(
      async () => json(await c.req('GET', `/api/v1/instances/${inst.id}/wordpress`)),
      (x) => x.runs[0]?.id === runId && x.runs[0].state !== 'running' && x.plugins.find((p: { slug: string }) => p.slug === 'contact-form-7')?.version === '5.9.8',
    );
    expect(done.runs[0]).toMatchObject({ kind: 'update', state: 'ok', snapshot: 'update-20261220101500' });
    expect(done.runs[0].steps.map((x: { step: string; state: string }) => [x.step, x.state])).toEqual([
      ['shots_before', 'warn'],
      ['before', 'ok'],
      ['backup', 'ok'],
      ['plugins', 'ok'],
      ['after', 'ok'],
    ]);
    expect(cmds.some((x) => x.includes('--plugins'))).toBe(true);
    // Lücke behoben → Ticket entstört
    expect(done.vulnerabilities).toEqual([]);
    await until(() => inc(`wpvuln:${inst.id}:%`), (r) => r[0]?.state === 'resolved');
  });

  it('Domain-Ablauf: RDAP, von Hand, Warnung als System-Ticket', async () => {
    const { s, c, server, api } = await setup();
    const astro = await api.instances.save({ data: { name: 'Shop', status: 'unknown', serverId: server.id, domain: 'www.shop.de', application: 'Astro', appVersion: '', contactId: null, notes: '', responsibleUserId: null, installPath: '' } });
    domainHooks.today = () => '2026-12-20';
    domainHooks.fetch = (async (u: string) => {
      if (u.includes('dns.json')) return new Response(JSON.stringify({ services: [[['de'], ['https://rdap.denic.de/']]] }), { status: 200 });
      if (u.startsWith('https://rdap.denic.de/domain/shop.de')) return new Response(JSON.stringify({ events: [{ eventAction: 'expiration', eventDate: '2027-01-10T00:00:00Z' }] }), { status: 200 });
      return new Response('nein', { status: 404 });
    }) as typeof fetch;
    const e = await json(await c.req('POST', `/api/v1/instances/${astro.id}/domain-expiry/refresh`));
    expect(e).toMatchObject({ domain: 'shop.de', expiresAt: '2027-01-10', source: 'rdap', error: null });
    const inc = (await s.db.query("SELECT state, severity FROM alarm_incident WHERE source = 'system' AND incident_key = $1", [`domainexpiry:${astro.id}`])).rows[0];
    expect(inc).toMatchObject({ state: 'firing', severity: 'warning' });
    // von Hand: gilt, wenn keine Quelle etwas liefert
    expect((await c.req('PUT', `/api/v1/instances/${astro.id}/domain-expiry`, { expiresAt: '31.12.2027' })).status).toBe(422);
    expect(await json(await c.req('PUT', `/api/v1/instances/${astro.id}/domain-expiry`, { expiresAt: '2027-12-31' }))).toMatchObject({ expiresAt: '2027-12-31', source: 'manual' });
    domainHooks.fetch = (async () => new Response('nein', { status: 404 })) as typeof fetch;
    const again = await json(await c.req('POST', `/api/v1/instances/${astro.id}/domain-expiry/refresh`));
    expect(again).toMatchObject({ expiresAt: '2027-12-31', source: 'manual' });
    expect((await s.db.query("SELECT state FROM alarm_incident WHERE source = 'system' AND incident_key = $1", [`domainexpiry:${astro.id}`])).rows[0].state).toBe('resolved');
    domainHooks.today = undefined;
  });

  it('Monatsbericht: PDF in Dateien (Ordner Website-Berichte, Kunde zugeordnet), E-Mail an die eingetragene Adresse', async () => {
    const { s, c, inst, f, contactId } = await setup();
    vps(f, { plugin: '5.9.0' });
    vulnHooks.fetch = (async () => new Response(JSON.stringify({ error: 0, data: { vulnerability: [] } }), { status: 200 })) as typeof fetch;
    await json(await c.req('POST', `/api/v1/instances/${inst.id}/wordpress/refresh`));
    expect((await c.req('PUT', `/api/v1/instances/${inst.id}/wordpress/report-email`, { email: 'kein-mail' })).status).toBe(422);
    expect((await json(await c.req('PUT', `/api/v1/instances/${inst.id}/wordpress/report-email`, { email: 'info@kunde.ch' }))).reportEmail).toBe('info@kunde.ch');
    // Knopf „Bericht als PDF“: laufender Monat, ohne Versand
    const sent: { to: string; subject: string; attachments: { name: string; content: Buffer }[] }[] = [];
    alarmHooks.transport = async (_cfg, msg) => void sent.push(msg as never);
    const { fileId } = await json(await c.req('POST', `/api/v1/instances/${inst.id}/wordpress/report`, {}));
    const file = (await s.db.query('SELECT f.*, d.name AS folder FROM file f JOIN folder d ON d.id = f.folder_id WHERE f.id = $1', [fileId])).rows[0];
    expect(file).toMatchObject({ folder: 'Website-Berichte', mime_type: 'application/pdf', area: 'files' });
    expect(file.name).toMatch(/^Website-Bericht blog\.kunde\.ch \d{4}-\d{2}\.pdf$/);
    const pdf = await readFile(objectPath(s.config.storageDir, file.storage_key));
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.toString('latin1')).toContain('Website-Bericht');
    if (contactId) expect((await s.db.query("SELECT 1 FROM file_link WHERE file_id = $1 AND entity_type = 'contact' AND entity_id = $2", [fileId, contactId])).rowCount).toBe(1);
    expect(sent).toEqual([]);
    // Zeitplan am 1.: Vormonat, an die Adresse (ohne SMTP-Konto: Fehler wird vermerkt, nichts gesendet)
    const next = new Date(Date.now() + 40 * 86_400_000);
    const month = previousMonth(next);
    await s.db.query("UPDATE wp_site SET checked_at = $2::date WHERE instance_id = $1", [inst.id, month]);
    await reportTick(s.db, s.config, next);
    const rep = (await s.db.query('SELECT * FROM wp_report WHERE instance_id = $1 AND month = $2', [inst.id, month])).rows[0];
    expect(rep).toMatchObject({ sent_to: 'info@kunde.ch', sent_at: null });
    expect(rep.error).toContain('SMTP');
    // pro Monat nur einmal
    await reportTick(s.db, s.config, next);
    expect((await s.db.query('SELECT count(*)::int AS n FROM wp_report WHERE instance_id = $1 AND month = $2', [inst.id, month])).rows[0].n).toBe(1);
  });

  it('Anmeldung über Pocket ID: Client über den Reparatur-Dienst, Secret nur als Datei, Adresse mit force_redirect', async () => {
    const hs = await mkdtemp(join(tmpdir(), 'cmx-hostsec-'));
    dirs.push(hs);
    await mkdir(join(hs, 'inbox'), { recursive: true });
    await mkdir(join(hs, 'runs'), { recursive: true });
    await writeFile(join(hs, 'host-ready'), '');
    const SECRET = 'S3cr3tPocketIdClientSecretValue42';
    const { s, c, inst, f } = await setup({
      hostsecDir: hs,
      oidc: { issuer: 'https://id.example.ch', clientId: 'cmx', clientSecret: 'x'.repeat(32), groups: { admin: 'cmx_admin', member: 'cmx_member', readonly: 'cmx_readonly' }, redirectUri: 'http://localhost/auth/callback', postLogoutRedirectUri: 'http://localhost/' },
    });
    const st: { plugin: string; oidcEnv?: string } = { plugin: '5.9.8' };
    vps(f, st);
    // simulierter Reparatur-Dienst
    let request = '';
    const service = (async () => {
      for (let i = 0; i < 2000 && !request; i++) {
        request = await readFile(join(hs, 'inbox', 'request'), 'utf8').catch(() => '');
        if (!request) await new Promise((r) => setTimeout(r, 10));
      }
      const [id, action, domain] = request.trim().split(' ');
      expect([action, domain]).toEqual(['wp_oidc', 'blog.kunde.ch']);
      await mkdir(join(hs, 'wp-oidc'), { recursive: true });
      await writeFile(join(hs, 'wp-oidc', `${domain}.secret`), `${SECRET}\n`, { mode: 0o600 });
      await writeFile(join(hs, 'runs', `${id}.state`), 'state=succeeded\nexit=0\n');
    })();
    const res = await json(await c.req('POST', `/api/v1/instances/${inst.id}/wordpress/login`, {}));
    await service;
    expect(res).toEqual({ url: 'https://blog.kunde.ch/wp-login.php?force_redirect=1&redirect_to=https%3A%2F%2Fblog.kunde.ch%2Fwp-admin%2F', setup: true });
    expect(st.oidcEnv).toContain(`OIDC_CLIENT_SECRET=${SECRET}`);
    expect(st.oidcEnv).toContain('OIDC_CLIENT_ID=wp-blog.kunde.ch');
    expect(st.oidcEnv).toContain('OIDC_ISSUER=https://id.example.ch');
    // zweites Mal: direkt die Adresse, kein neuer Auftrag
    await rm(join(hs, 'inbox', 'request'));
    expect(await json(await c.req('POST', `/api/v1/instances/${inst.id}/wordpress/login`, {}))).toMatchObject({ setup: false });
    await expect(readFile(join(hs, 'inbox', 'request'), 'utf8')).rejects.toBeTruthy();
    // Secret weder im Protokoll noch in der Datenbank
    const dump = JSON.stringify((await s.db.query('SELECT summary FROM audit_log')).rows) + JSON.stringify((await s.db.query('SELECT * FROM wp_site')).rows) + JSON.stringify(f.audits);
    expect(dump).not.toContain(SECRET);
  });

  it('nur Administration ändert; Leserechte sehen den Zustand; Astro-Instanz abgelehnt', async () => {
    const { s, inst, server, api } = await setup();
    const astro = await api.instances.save({ data: { name: 'Shop', status: 'unknown', serverId: server.id, domain: 'shop.ch', application: 'Astro', appVersion: '', contactId: null, notes: '', responsibleUserId: null, installPath: '' } });
    const ro = new Client(s.url);
    await ro.login('readonly');
    expect((await ro.req('GET', `/api/v1/instances/${inst.id}/wordpress`)).status).toBe(200);
    for (const [m, p, b] of [
      ['POST', 'refresh', {}],
      ['POST', 'update', { core: true }],
      ['POST', 'scan', {}],
      ['POST', 'login', {}],
      ['POST', 'report', {}],
      ['PUT', 'report-email', { email: 'a@b.ch' }],
    ] as const)
      expect((await ro.req(m, `/api/v1/instances/${inst.id}/wordpress/${p}`, b)).status).toBe(403);
    const admin = new Client(s.url);
    await admin.login();
    expect((await admin.req('GET', `/api/v1/instances/${astro.id}/wordpress`)).status).toBe(422);
  });
});
