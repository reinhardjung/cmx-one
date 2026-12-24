import { gunzipSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { TermixConfig } from '../../apps/server/src/termix/client';
import { hostingHooks } from '../../apps/server/src/routes/hosting';
import { provisionHooks } from '../../apps/server/src/mail/provision';
import { wpRemoteHooks } from '../../apps/server/src/wordpress/remote';
import { wpSetupHooks } from '../../apps/server/src/wordpress/setup';
import { formHooks } from '../../apps/server/src/websites/forms';
import { startFakeTermix, type FakeTermix } from './fake-termix';
import { Client, startServer } from './helpers';

/**
 * WordPress fertig einrichten (20.12.2026, Reiny): eine WordPress-Vorlage (Plugins aus wordpress.org, Grundeinstellungen),
 * beim Anlegen getrennt wählbar; Installation, Temp-Domain ohne Suchmaschinen, eigenes Absender-Postfach in Stalwart
 * (Passwort nie in Datenbank oder Protokoll), Postfach beim Entfernen gelöscht.
 */
const CONNECTOR = { username: 'cmx-connector', password: 'p'.repeat(32), userId: 'connector-1' };
const PUB = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIK0wmN/Cr3JXqmLW7u+g9pTh+wyqDHpSQEIQczXkVx9q cmx-one@test';
hostingHooks.pollMs = 5;
hostingHooks.dir = resolve(__dirname, '../../deploy/hosting');
wpRemoteHooks.pollMs = 5;

let fake: FakeTermix | null = null;
const dirs: string[] = [];
afterEach(async () => {
  await fake?.close();
  fake = null;
  provisionHooks.fetch = undefined;
  wpSetupHooks.fetch = undefined;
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

/** simulierter Hosting-Server: cmx-instance create/remove und cmx-wp setup */
function vps(f: FakeTermix, opts: { taken?: boolean; fail?: boolean } = {}, commands: string[] = []) {
  const setups: string[] = [];
  let current = '';
  const env = () => Object.fromEntries((setups.at(-1) ?? '').trim().split('\n').map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
  const setupSteps = () => [
    opts.taken ? line('install', 'ok', 'Schon installiert') : line('install', 'ok', 'Installiert'),
    opts.taken ? line('admin', 'warn', 'Bestehende Administratoren bleiben unverändert') : line('admin', 'ok', `${env().ADMIN_USER}, Kennwort in den Zugangsdaten`),
    ...(setups.at(-1)?.includes('PLUGINS=') ? [line('plugins', 'ok', 'Aktiv: elementor')] : []),
    ...(setups.at(-1)?.includes('SMTP_HOST=') ? [line('mail', 'ok', 'Absender')] : []),
  ];
  f.execHandler.fn = (cmd, stdin) => {
    commands.push(cmd);
    const up = /printf %s '([A-Za-z0-9+/=]+)' \| base64 -d \| gzip -dc > \/tmp\/cmx-hosting\/[a-z.-]+\.new/.exec(cmd);
    if (up) return { stdout: createHash('sha256').update(gunzipSync(Buffer.from(up[1]!, 'base64'))).digest('hex') + '\n', code: 0 };
    if (cmd.includes('@@STATE')) {
      if (cmd.includes('wp_setup-')) return { stdout: '@@STATE done 0\n' + [...setupSteps(), JSON.stringify({ ok: true, installed: true })].join('\n') + '\n', code: 0 };
      if (current === 'remove') return { stdout: '@@STATE done 0\n' + JSON.stringify({ ok: true, removed: true, backup: '/srv/cmx/backups/x' }) + '\n', code: 0 };
      if (current === 'promote') return { stdout: '@@STATE done 0\n' + JSON.stringify({ ok: true, domain: 'blog.kunde.ch', type: 'wordpress', first: true }) + '\n', code: 0 };
      if (opts.fail) return { stdout: '@@STATE done 1\n' + [line('install', 'fail', 'Installation fehlgeschlagen'), JSON.stringify({ ok: false, error: 'WordPress liess sich nicht installieren.' })].join('\n') + '\n', code: 0 };
      return { stdout: '@@STATE done 0\n' + setupSteps().join('\n') + '\n' + JSON.stringify({ ok: true, ...(opts.taken ? { existing: true } : {}), domain: 'blog.kunde.ch', type: 'wordpress', stage: 'blog-kunde-ch.test.example.ch', live: false }) + '\n', code: 0 };
    }
    if (cmd.includes('cmx-wp setup')) {
      setups.push(stdin ?? '');
      return { stdout: 'CMX_JOB_STARTED\n', code: 0 };
    }
    if (cmd.includes('CMX_JOB_STARTED')) {
      current = cmd.includes('cmx-instance remove') ? 'remove' : cmd.includes('cmx-instance promote') ? 'promote' : 'create';
      if (current === 'create') setups.push(stdin ?? '');
      return { stdout: 'CMX_JOB_STARTED\n', code: 0 };
    }
    return { stdout: '', stderr: 'unerwartet', code: 99 };
  };
  return setups;
}

/** Nachbildung der Stalwart-Verwaltung (x:Account) */
function fakeStalwart() {
  const accounts: { id: string; name: string }[] = [];
  const secrets: string[] = [];
  provisionHooks.fetch = (async (_url: string, init: RequestInit) => {
    const [[method, args]] = JSON.parse(String(init.body)).methodCalls as [string, Record<string, unknown>][];
    const reply = (out: unknown) => new Response(JSON.stringify({ methodResponses: [[method, out, '0']] }), { status: 200 });
    if (method === 'x:Domain/query') return reply({ ids: ['d1'] });
    if (method === 'x:Domain/get') return reply({ list: [{ id: 'd1', name: 'example.ch' }] });
    if (method === 'x:Account/query') return reply({ ids: accounts.map((a) => a.id) });
    if (method === 'x:Account/get') return reply({ list: accounts });
    if (method === 'x:Account/set') {
      for (const id of (args.destroy as string[] | undefined) ?? []) accounts.splice(accounts.findIndex((a) => a.id === id), 1);
      const w = (args.create as Record<string, { name: string; credentials: Record<string, { secret: string }> }> | undefined)?.w;
      if (w) {
        accounts.push({ id: `a${secrets.length}`, name: w.name });
        secrets.push(w.credentials['0']!.secret);
      }
      return reply({});
    }
    return reply({});
  }) as typeof fetch;
  return { accounts, secrets };
}

async function setup() {
  fake = await startFakeTermix({ connector: CONNECTOR, installation: 'one.example.ch' });
  const termix: TermixConfig = { url: fake.url, publicUrl: 'https://term.example.ch', username: CONNECTOR.username, password: CONNECTOR.password, userId: CONNECTOR.userId, shareRoleId: 7, installation: 'one.example.ch', credentialId: 5, publicKey: PUB };
  const dir = await mkdtemp(join(tmpdir(), 'cmx-wpsetup-'));
  dirs.push(dir);
  const prov = join(dir, 'prov.json');
  await writeFile(prov, JSON.stringify({ url: 'http://stalwart:8080', user: 'admin', password: 'verwaltung-geheim-1', domain: 'example.ch', imapHost: 'mail.example.ch', imapPort: 993, webmailUrl: 'https://webmail.example.ch', scheme: 'vorname' }));
  const s = await startServer({ termix, mailProvisionFile: prov });
  const c = new Client(s.url);
  await c.login();
  const api = c.api();
  const server = await api.servers.save({ data: { name: 'test.example.ch · Hosting', status: 'unknown', hostname: '', ipAddress: '203.0.113.10', os: '', ramUsagePercent: null, diskUsagePercent: null, contactId: null, sshKeyIds: [], notes: [], responsibleUserId: null, sshPort: 22, sshUser: 'cloudmeister' } });
  await s.db.query('UPDATE server SET access_fingerprint = $2, access_verified_at = now() WHERE id = $1', [server.id, fp(fake.serverKey.hex)]);
  await s.db.query("INSERT INTO server_hosting (server_id, state, ready_at) VALUES ($1, 'ready', now())", [server.id]);
  await s.db.query("INSERT INTO server_capability (server_id, capability) VALUES ($1, 'wordpress')", [server.id]);
  const inst = await api.instances.save({ data: { name: 'Blog Kunde', status: 'unknown', serverId: server.id, domain: 'blog.kunde.ch', application: 'WordPress', appVersion: '', contactId: null, notes: [], responsibleUserId: null, installPath: '' } });
  return { s, c, api, inst, f: fake };
}

describe('WordPress-Vorlage', () => {
  it('Vorgabe, Prüfung, Speichern; Plugin-Suche auf wordpress.org; nur Administration ändert', async () => {
    const { s, api } = await setup();
    expect(await api.wordpress.template()).toEqual({ plugins: [], settings: { locale: 'de_CH', timezone: 'Europe/Zurich', startOfWeek: 1, uploadsByMonth: false, dateFormat: 'd.m.Y', timeFormat: 'H:i' } });
    const good = { plugins: [{ slug: 'elementor', name: 'Elementor' }, { slug: 'wp-seopress', name: 'SEOPress' }], settings: { locale: 'de_CH', timezone: 'Europe/Zurich', startOfWeek: 1, uploadsByMonth: false, dateFormat: 'd.m.Y', timeFormat: 'H:i' } };
    await expect(api.wordpress.saveTemplate({ ...good, plugins: [{ slug: '../x', name: 'x' }] })).rejects.toMatchObject({ code: 'validation' });
    await expect(api.wordpress.saveTemplate({ ...good, settings: { ...good.settings, dateFormat: 'd.m.Y; rm' } })).rejects.toMatchObject({ code: 'validation' });
    await expect(api.wordpress.saveTemplate({ ...good, plugins: [good.plugins[0]!, good.plugins[0]!] })).rejects.toMatchObject({ code: 'validation' });
    expect(await api.wordpress.saveTemplate(good)).toEqual(good);
    expect(await api.wordpress.template()).toEqual(good);

    const urls: string[] = [];
    wpSetupHooks.fetch = (async (u: string) => {
      urls.push(u);
      return new Response(JSON.stringify({ plugins: [{ slug: 'fluent-smtp', name: 'FluentSMTP &#8211; Mail', version: '2.2.80', active_installs: 400000 }, { slug: '../böse', name: 'x' }] }), { status: 200 });
    }) as typeof fetch;
    expect(await api.wordpress.searchPlugins('fluent')).toEqual([{ slug: 'fluent-smtp', name: 'FluentSMTP – Mail', version: '2.2.80', activeInstalls: 400000 }]);
    expect(urls[0]).toMatch(/^https:\/\/api\.wordpress\.org\/plugins\/info\/1\.2\/\?action=query_plugins&request\[search\]=fluent/);
    expect(await api.wordpress.searchPlugins('f')).toEqual([]);

    const ro = new Client(s.url);
    await ro.login('readonly');
    expect((await ro.req('PUT', '/api/v1/wordpress/template', good)).status).toBe(403);
    expect((await ro.req('GET', '/api/v1/wordpress/plugins?q=elementor')).status).toBe(403);
  });
});

describe('WordPress fertig einrichten', () => {
  it('Benutzername und Kennwort liegen vor dem Anlegen in den Zugangsdaten der Instanz; der Auftrag installiert damit, bevor die Website online geht', async () => {
    const { s, api, inst, f } = await setup();
    s.config.mailProvisionFile = null;
    const cmds: string[] = [];
    const opts = { fail: true };
    const setups = vps(f, opts, cmds);
    const envOf = (t: string) => Object.fromEntries(t.trim().split('\n').map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
    const done = () => until(() => api.hosting.instance(inst.id), (x) => !!x.run && x.run.state !== 'running');
    // Installation scheitert: Lauf rot, keine Adresse, Zugangsdaten bleiben für den nächsten Versuch
    await api.hosting.provision(inst.id);
    expect((await done()).run).toMatchObject({ state: 'fail', error: 'WordPress liess sich nicht installieren.' });
    expect((await api.instances.get(inst.id)).status).toBe('unknown');
    const list = async () => (await api.credentials.list({ page: 1, pageSize: 50 })).items;
    const [c] = await list();
    expect(c).toMatchObject({ title: 'WordPress blog.kunde.ch', instanceId: inst.id, address: 'https://blog-kunde-ch.test.example.ch/wp-login.php', hasPassword: true });
    expect(c!.username).toMatch(/^cmx-[0-9a-f]{8}$/);
    const pw = envOf(setups[0]!).ADMIN_PASSWORD!;
    expect(pw).toMatch(/^[A-Za-z0-9]{32}$/);
    expect(envOf(setups[0]!)).toMatchObject({ ADMIN_USER: c!.username, PUBLIC: '0' });
    expect(await api.credentials.reveal(c!.id, 'show')).toMatchObject({ password: pw });
    // zweiter Versuch: dieselben Zugangsdaten, kein zweiter Eintrag
    opts.fail = false;
    await api.hosting.provision(inst.id);
    expect((await done()).run).toMatchObject({ state: 'ok' });
    expect(envOf(setups[1]!)).toMatchObject({ ADMIN_USER: c!.username, ADMIN_PASSWORD: pw });
    expect(await list()).toHaveLength(1);
    // Installation steckt im Auftrag „create“, kein zweiter Auftrag nach dem Veröffentlichen
    expect(cmds.some((x) => x.includes('cmx-wp setup'))).toBe(false);
    // Kennwort in keinem Befehl, Schritt, Protokoll
    const dump = cmds.join('\n') + JSON.stringify((await s.db.query('SELECT summary FROM audit_log')).rows) + JSON.stringify((await s.db.query('SELECT * FROM hosting_run_step')).rows) + JSON.stringify(f.audits);
    expect(dump).not.toContain(pw);
    // erster Livegang: Adresse zeigt auf die Live-Domain
    await api.hosting.promote(inst.id);
    expect((await done()).run).toMatchObject({ kind: 'promote', state: 'ok' });
    expect((await list())[0]).toMatchObject({ address: 'https://blog.kunde.ch/wp-login.php' });
  });

  it('bestehende Website übernommen: keine falschen Zugangsdaten', async () => {
    const { s, api, inst, f } = await setup();
    s.config.mailProvisionFile = null;
    vps(f, { taken: true });
    await api.hosting.provision(inst.id);
    const h = await until(() => api.hosting.instance(inst.id), (x) => !!x.run && x.run.state !== 'running');
    expect(h.run).toMatchObject({ state: 'ok' });
    expect((await api.credentials.list({ page: 1, pageSize: 50 })).items).toEqual([]);
  });

  it('ohne E-Mail für den Administrator startet auf dem Server nichts', async () => {
    const { s, api, inst, f } = await setup();
    const cmds: string[] = [];
    vps(f, {}, cmds);
    await s.db.query("UPDATE app_user SET email = 'x@localhost' || left(id::text, 8) WHERE role = 'admin'");
    await api.hosting.provision(inst.id);
    const h = await until(() => api.hosting.instance(inst.id), (x) => !!x.run && x.run.state !== 'running');
    expect(h.run).toMatchObject({ state: 'fail' });
    expect(h.run!.error).toContain('E-Mail-Adresse');
    expect(cmds.some((x) => x.includes('cmx-instance create'))).toBe(false);
  });

  it('Anlegen mit Vorlage: Installation, Plugins und Grundeinstellungen, Temp-Domain ohne Suchmaschinen, eigenes Absender-Postfach; Entfernen löscht es', async () => {
    const { s, api, inst, f } = await setup();
    await api.wordpress.saveTemplate({ plugins: [{ slug: 'elementor', name: 'Elementor' }, { slug: 'wp-seopress', name: 'SEOPress' }], settings: { locale: 'de_CH', timezone: 'Europe/Zurich', startOfWeek: 1, uploadsByMonth: false, dateFormat: 'd.m.Y', timeFormat: 'H:i' } });
    const setups = vps(f);
    const mail = fakeStalwart();

    // nur Plugins, ohne Grundeinstellungen
    await api.hosting.provision(inst.id, { wpTemplate: { plugins: true, settings: false } });
    const h = await until(() => api.hosting.instance(inst.id), (x) => !!x.run && x.run.state !== 'running');
    expect(h).toMatchObject({ stageDomain: 'blog-kunde-ch.test.example.ch', run: { kind: 'create', state: 'ok' } });
    expect(h.run!.steps.map((x) => [x.step, x.state])).toEqual(expect.arrayContaining([['install', 'ok'], ['admin', 'ok'], ['plugins', 'ok'], ['mail', 'ok'], ['login', 'warn']]));
    const env = Object.fromEntries(setups[0]!.trim().split('\n').map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
    expect(env).toMatchObject({ TITLE_B64: Buffer.from('Blog Kunde').toString('base64'), PUBLIC: '0', PLUGINS: 'elementor,wp-seopress', SMTP_HOST: 'mail.example.ch', SMTP_PORT: '465', SMTP_USER: 'web-blog-kunde-ch@example.ch', SMTP_FROM: 'web-blog-kunde-ch@example.ch' });
    expect(env.ADMIN_EMAIL).toMatch(/@/);
    expect(env).not.toHaveProperty('LOCALE');
    expect(env).not.toHaveProperty('TIMEZONE');
    expect(mail.accounts.map((a) => a.name)).toEqual(['web-blog-kunde-ch']);
    expect(Buffer.from(env.SMTP_PASSWORD_B64!, 'base64').toString('utf8')).toBe(mail.secrets[0]);
    expect(env).not.toHaveProperty('SMTP_PASSWORD');
    // Passwort weder in Datenbank noch Protokoll
    const dump = JSON.stringify((await s.db.query('SELECT summary FROM audit_log')).rows) + JSON.stringify((await s.db.query('SELECT * FROM hosting_run_step')).rows) + JSON.stringify(f.audits);
    expect(dump).not.toContain(mail.secrets[0]!);
    expect(dump).not.toContain(env.SMTP_PASSWORD_B64!);

    // Entfernen löscht das Absender-Postfach
    await api.hosting.remove(inst.id, 'blog.kunde.ch');
    await until(async () => mail.accounts.length, (n) => n === 0);
  });

  it('SMTP-Zugang des Kunden an der Instanz (Regel 91): verschlüsselt gespeichert, als Base64 an WordPress übernommen; zurück zum Absender-Postfach', async () => {
    const { s, api, inst, f } = await setup();
    const setups = vps(f);
    const mail = fakeStalwart();
    await api.hosting.provision(inst.id);
    await until(() => api.hosting.instance(inst.id), (x) => !!x.run && x.run.state !== 'running');
    const f0 = await api.websites.forms(inst.id);
    expect(f0).toMatchObject({ kind: 'wordpress', endpoint: null, mode: 'stalwart', mailbox: 'web-blog-kunde-ch@example.ch', recipients: [] });
    // WordPress: Empfänger nicht nötig, nur Port 465/587
    await expect(api.websites.saveForms(inst.id, { ...f0, mode: 'custom', smtpHost: 'smtp.kunde.ch', smtpPort: 2525, smtpUser: 'web@kunde.ch', password: 'x', fromAddress: 'web@kunde.ch', expectedVersion: f0.version })).rejects.toMatchObject({ code: 'validation' });
    const pw = `Pa$$w0rd!#'"ä`;
    const f1 = await api.websites.saveForms(inst.id, { ...f0, mode: 'custom', smtpHost: 'smtp.kunde.ch', smtpPort: 587, smtpTls: 'starttls', smtpUser: 'web@kunde.ch', password: pw, fromAddress: 'web@kunde.ch', fromName: 'Kunde AG', expectedVersion: f0.version });
    expect(f1.applied).toMatchObject({ ok: true });
    const env = Object.fromEntries(setups.at(-1)!.trim().split('\n').map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
    expect(env).toMatchObject({ SMTP_HOST: 'smtp.kunde.ch', SMTP_PORT: '587', SMTP_USER: 'web@kunde.ch', SMTP_FROM: 'web@kunde.ch', SMTP_FROM_NAME_B64: Buffer.from('Kunde AG').toString('base64') });
    expect(Buffer.from(env.SMTP_PASSWORD_B64!, 'base64').toString('utf8')).toBe(pw);
    expect(env).not.toHaveProperty('ADMIN_EMAIL');
    // Testmail mit eingegebenen Werten geht an die angemeldete Person (WordPress hat keine Empfänger)
    const sent: { host: string; to: string }[] = [];
    formHooks.transport = async (cfg, msg) => void sent.push({ host: cfg.host, to: msg.to });
    try {
      const { applied: _a, ...entered } = { ...f1, smtpHost: 'smtp2.kunde.ch', password: '' };
      const r = await api.websites.testForms(inst.id, entered);
      expect(r.sentTo).toHaveLength(1);
      expect(sent).toEqual([{ host: 'smtp2.kunde.ch', to: r.sentTo[0] }]);
      await expect(api.websites.testForms(inst.id, { ...entered, smtpPort: 2525 })).rejects.toMatchObject({ code: 'validation' });
    } finally {
      formHooks.transport = undefined;
    }
    const row = (await s.db.query('SELECT smtp_password FROM website_form WHERE instance_id = $1', [inst.id])).rows[0];
    expect(Buffer.from(row.smtp_password).toString('utf8')).not.toContain('Pa$$w0rd');
    // zurück zum Absender-Postfach: gespeichertes Postfach wird wieder verwendet (kein neues)
    const n = mail.accounts.length;
    const f2 = await api.websites.saveForms(inst.id, { ...f1, mode: 'stalwart', expectedVersion: f1.version });
    expect(f2.applied).toMatchObject({ ok: true });
    expect(mail.accounts.length).toBe(n);
    expect(setups.at(-1)).toContain('SMTP_USER=web-blog-kunde-ch@example.ch');
  });

  it('ohne Vorlage nackt: nur Installation, keine Plugins und Grundeinstellungen; ohne Mailserver Hinweis', async () => {
    const { s, api, inst, f } = await setup();
    s.config.mailProvisionFile = null;
    const setups = vps(f);
    await api.hosting.provision(inst.id);
    const h = await until(() => api.hosting.instance(inst.id), (x) => !!x.run && x.run.state !== 'running');
    expect(h.run).toMatchObject({ kind: 'create', state: 'ok' });
    expect(h.run!.steps.find((x) => x.step === 'mail')).toMatchObject({ state: 'warn' });
    expect(setups[0]).not.toMatch(/PLUGINS=|LOCALE=|TIMEZONE=|DATE_FORMAT=|SMTP_/);
    expect(setups[0]).toMatch(/^PUBLIC=0$/m);
  });
});
