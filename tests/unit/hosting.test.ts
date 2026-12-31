import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { hostingDomain, isIpv4, isIpv6, parsePublicKeys, prepareIssues, stageDomainFor } from '@cmx/contracts';
import { parseDns, parseLines, parseState } from '../../apps/server/src/routes/hosting';
// @ts-expect-error – Plugin-Modul ohne Typen
import { jobScript, keysScript, parsePoll, pollScript, uploadScript, validateJob, validateKeys, validatePoll, validateUpload } from '../../deploy/termix-plugin/backend.mjs';

const KEY = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl inhaber@mac';
const base = { installation: 'x', host_id: 1, fingerprint: null };
const syntax = (script: string) => execFileSync('bash', ['-n', '-c', script]);

describe('Hosting – Eingaben', () => {
  it('Name „Domain · Typ“, IPv4 Pflicht, IPv6 optional, Schlüssel je Zeile, Kennwort nur bei Erstanmeldung', () => {
    expect(hostingDomain('kunde.ch · Hosting')).toBe('kunde.ch');
    expect(hostingDomain('Web 1')).toBeNull();
    expect(isIpv4('203.0.113.10')).toBe(true);
    expect(isIpv4('203.0.113.256')).toBe(false);
    for (const ok of ['2001:db8::10', '::1', 'fe80::1:2:3:4', '2001:0db8:0000:0000:0000:0000:0000:0001']) expect(isIpv6(ok)).toBe(true);
    for (const bad of ['2001:db8:::1', '1:2:3:4:5:6:7:8:9', '12345::', 'abc', '1.2.3.4']) expect(isIpv6(bad)).toBe(false);
    expect(parsePublicKeys(`${KEY}\n\n${KEY}\nssh-rsa kaputt`)).toEqual({ keys: [KEY], errors: ['Zeile 4: kein gültiger öffentlicher SSH-Schlüssel.'] });
    expect(parsePublicKeys('-----BEGIN OPENSSH PRIVATE KEY-----').errors).toHaveLength(1);
    const server = { name: 'kunde.ch · Hosting', ipAddress: '203.0.113.10' };
    expect(prepareIssues(server, { username: 'root', password: 'x', publicKeys: KEY }, true)).toEqual([]);
    expect(prepareIssues(server, { username: 'root', publicKeys: '' }, false)).toEqual([]);
    expect(prepareIssues(server, { username: 'root', publicKeys: KEY }, true).map((e) => e.field)).toEqual(['password']);
    expect(prepareIssues({ name: 'Web 1', ipAddress: '' }, { username: 'Root!', password: 'x', publicKeys: '', ipv6: 'x' }, true).map((e) => e.field)).toEqual(['name', 'ipAddress', 'ipv6', 'username', 'publicKeys']);
  });
});

describe('Hosting – Fortschritt und state.json', () => {
  it('liest JSON-Zeilen und Ergebnis, ignoriert Fremdes', () => {
    const out = ['Reading package lists...', '{"step":"os","state":"running","msg":"Betriebssystem prüfen"}', '{"step":"os","state":"ok","msg":"Ubuntu 24.04"}', '{"step":"x;rm","state":"ok"}', '{"ok":true,"domain":"kunde.ch"}', '{kaputt'].join('\n');
    expect(parseLines(out)).toEqual({ steps: [{ step: 'os', state: 'running', msg: 'Betriebssystem prüfen' }, { step: 'os', state: 'ok', msg: 'Ubuntu 24.04' }], result: { ok: true, domain: 'kunde.ch' } });
    expect(parseState('{"bootstrap_version":"1.0.0","os":"ubuntu 24.04","capabilities":["astro","wordpress","Böse Sache"],"proxy":"running"}')).toEqual({ version: '1.0.0', os: 'ubuntu 24.04', capabilities: ['astro', 'wordpress'], vpnIp: null });
    // NetBird-IP (Bootstrap 1.2.0): nur 100.64.0.0/10
    const st = (ip: string) => parseState(`{"bootstrap_version":"1.2.0","capabilities":[],"vpn_ip":"${ip}"}`)?.vpnIp;
    expect(st('100.92.10.7')).toBe('100.92.10.7');
    for (const bad of ['', '10.0.0.1', '100.63.0.1', '100.128.0.1', '100.64.0.256', '100.64.0.1; id']) expect(st(bad)).toBeNull();
    expect(parseState('nicht json')).toBeNull();
    expect(parseState('{"capabilities":[]}')).toBeNull();
  });
});

describe('Hosting – Termix-Plugin', () => {
  it('Erstanmeldung: Schlüssel geprüft, Kennwort nie im Befehl, gültiges Shell-Skript', () => {
    const p = validateKeys({ ...base, username: 'root', password: 'Geheim!123', keys: [KEY] });
    const s = keysScript(p) as string;
    expect(s).not.toContain('Geheim');
    expect(s).toContain('CMX_KEYS_OK');
    expect(s).not.toContain('sudo -n');
    expect(keysScript(validateKeys({ ...p, username: 'ubuntu' }))).toContain('sudo -n sh -c');
    // null = Anmeldung mit dem CMX-Schlüssel, der beim Anbieter hinterlegt wurde
    expect(validateKeys({ ...p, password: null }).password).toBeNull();
    syntax(s);
    for (const bad of [{ keys: ['ssh-ed25519 AAAA; rm -rf /'] }, { username: 'root;id' }, { password: '' }, { keys: [] }, { extra: 1 }]) expect(() => validateKeys({ ...p, ...bad })).toThrow();
  });

  it('Aufträge nur aus geprüften Werten; Entfernen nur mit confirm; Token nie als Argument', () => {
    expect(() => validateUpload({ ...base, file: '../../etc/passwd', content: 'YQ==' })).toThrow();
    syntax(uploadScript(validateUpload({ ...base, file: 'cmx-instance', content: Buffer.from('#!/bin/sh\n').toString('base64') })));
    const boot = jobScript(validateJob({ ...base, action: 'bootstrap', name: 'kunde.ch · Hosting', hostname: 'kunde.ch', monitor: ['BESZEL_KEY=abc'] })) as string;
    syntax(boot);
    expect(boot).toContain('setsid');
    expect(boot).toContain('CMX_JOB_RUNNING');
    expect(() => validateJob({ ...base, action: 'bootstrap', name: "x'; rm -rf / #", hostname: 'kunde.ch' })).toThrow();
    // unbekannte Namen gelangen nie auf den Server (weggelassen, 21.12.2026); unzulässige Zeichen lehnen den Auftrag ab
    expect(jobScript(validateJob({ ...base, action: 'bootstrap', name: 'kunde.ch · Hosting', hostname: 'kunde.ch', monitor: ['EVIL=1'] }))).not.toContain('monitor.env');
    expect(() => validateJob({ ...base, action: 'bootstrap', name: 'kunde.ch · Hosting', hostname: 'kunde.ch', monitor: ['EVIL=$(id)'] })).toThrow();
    const create = jobScript(validateJob({ ...base, action: 'create', type: 'wordpress', domain: 'blog.kunde.ch', aliases: ['www.blog.kunde.ch'], php: '8.3' })) as string;
    syntax(create);
    expect(create).toContain('/srv/cmx/bin/cmx-instance create wordpress');
    expect(() => validateJob({ ...base, action: 'create', type: 'joomla', domain: 'kunde.ch' })).toThrow();
    expect(() => validateJob({ ...base, action: 'create', type: 'astro', domain: 'kunde.ch;id' })).toThrow();
    expect(() => validateJob({ ...base, action: 'remove', domain: 'kunde.ch' })).toThrow();
    syntax(jobScript(validateJob({ ...base, action: 'remove', domain: 'kunde.ch', confirm: true })));
    const token = 'T'.repeat(30);
    const deploy = jobScript(validateJob({ ...base, action: 'deploy', domain: 'kunde.ch', artifact: 'https://git.example.ch/api/packages/org/generic/kunde/abc123/site.tar.zst', token })) as string;
    syntax(deploy);
    expect(deploy).toContain('--config "$a/curl.cfg"');
    expect(deploy).not.toMatch(new RegExp(`curl[^\\n]*${token}`));
    expect(() => validateJob({ ...base, action: 'deploy', domain: 'kunde.ch', artifact: 'http://evil/x.tar.zst', token })).toThrow();
    expect(() => validateJob({ ...base, action: 'shell' })).toThrow();
    for (const a of ['test', 'state', 'harden', 'status']) syntax(jobScript(validateJob({ ...base, action: a })));
  });

  it('Temp-Domain (Stage): Name aus der Domain des Servers, Aufträge create --stage und promote nur geprüft', () => {
    expect(stageDomainFor('www.kunde.ch', 'blumio.ch')).toBe('www-kunde-ch.blumio.ch');
    expect(stageDomainFor('x'.repeat(62) + '.ch', 'blumio.ch')).toBeNull();
    expect(stageDomainFor('kunde.ch', '')).toBeNull();
    const create = jobScript(validateJob({ ...base, action: 'create', type: 'astro', domain: 'www.kunde.ch', stage: 'www-kunde-ch.blumio.ch' })) as string;
    syntax(create);
    expect(create).toMatch(/--stage \S*www-kunde-ch\.blumio\.ch/);
    expect(() => validateJob({ ...base, action: 'create', type: 'astro', domain: 'kunde.ch', stage: 'kunde.ch' })).toThrow();
    expect(() => validateJob({ ...base, action: 'create', type: 'astro', domain: 'kunde.ch', stage: 'x;id' })).toThrow();
    expect(jobScript(validateJob({ ...base, action: 'create', type: 'wordpress', domain: 'kunde.ch', stage: 'kunde-ch.blumio.ch' })) as string).toMatch(/create wordpress \S*kunde\.ch\S* --stage /);
    const promote = jobScript(validateJob({ ...base, action: 'promote', type: 'astro', domain: 'www.kunde.ch', aliases: ['kunde.ch'] })) as string;
    syntax(promote);
    expect(promote).toContain('cmx-instance promote astro');
    expect(promote).toContain('setsid');
    expect(jobScript(validateJob({ ...base, action: 'promote', type: 'wordpress', domain: 'kunde.ch' })) as string).toContain('cmx-instance promote wordpress');
    expect(() => validateJob({ ...base, action: 'promote', type: 'node', domain: 'kunde.ch' })).toThrow();
    expect(validatePoll({ ...base, job: 'promote-www_kunde_ch', offset: 0 }).job).toBe('promote-www_kunde_ch');
  });

  it('Fortschritt abfragen: Zustand und neue Ausgabe ab Versatz', () => {
    syntax(pollScript(validatePoll({ ...base, job: 'create-kunde_ch', offset: 10 })));
    expect(() => validatePoll({ ...base, job: '../x', offset: 0 })).toThrow();
    expect(parsePoll('@@STATE running\n{"a":1}\n', 5)).toEqual({ state: 'running', exit_code: null, output: '{"a":1}\n', offset: 13 });
    expect(parsePoll('@@STATE done 1\n', 0)).toMatchObject({ state: 'done', exit_code: 1 });
    expect(parsePoll('Müll', 0)).toBeNull();
  });
});

describe('Hosting – Skripte', () => {
  it('Syntax aller Skripte in deploy/hosting', () => {
    const dir = resolve(__dirname, '../../deploy/hosting');
    // cmx-ports und cmx-geraet sind Python: nur übersetzen, nicht ausführen
    for (const f of readdirSync(dir)) ['cmx-ports', 'cmx-geraet'].includes(f) ? execFileSync('python3', ['-I', '-c', 'import ast,sys; ast.parse(open(sys.argv[1], encoding="utf-8").read())', resolve(dir, f)]) : execFileSync('bash', ['-n', resolve(dir, f)]);
  });
});

describe('Hosting – DNS-Prüfung (nur IPv4)', () => {
  it('Plugin: Auftrag dns nur mit gültiger Domain, Aliases geprüft', () => {
    expect(() => validateJob({ ...base, action: 'dns' })).toThrow();
    expect(() => validateJob({ ...base, action: 'dns', domain: 'kunde.ch', aliases: ['x;rm'] })).toThrow();
    const script = jobScript(validateJob({ ...base, action: 'dns', domain: 'kunde.ch', aliases: ['www.kunde.ch'] }));
    expect(script).toContain('cmx-instance dns');
    expect(script).toContain('--aliases');
    expect(script).not.toContain('CMX_JOB_STARTED');
    syntax(script);
  });

  it('parseDns übernimmt nur geprüfte Werte', () => {
    const d = parseDns({
      ok: true,
      domain: 'kunde.ch',
      expected: '203.0.113.10',
      status: 'teilweise',
      checks: [
        {
          domain: 'kunde.ch',
          expected: '203.0.113.10',
          status: 'teilweise',
          zone: 'kunde.ch',
          ttl: 3600,
          authoritative: [
            { ns: 'ns1.provider.ch', ip: '192.0.2.1', a: ['203.0.113.10'], cname: null, ok: true },
            { ns: 'ns2.provider.ch', ip: '192.0.2.2', a: ['198.51.100.7', '<script>'], cname: null, ok: false },
          ],
          public: [{ resolver: '9.9.9.9', a: ['198.51.100.7'], ttl_rest: 1840 }],
        },
      ],
    });
    expect(d?.status).toBe('teilweise');
    expect(d?.checks[0]!.authoritative[1]!.a).toEqual(['198.51.100.7']);
    expect(d?.checks[0]!.public[0]).toEqual({ resolver: '9.9.9.9', a: ['198.51.100.7'], ttlRest: 1840 });
    expect(parseDns({ ok: true, domain: 'x.ch', checks: [{ status: 'quatsch' }] })?.checks[0]!.status).toBe('fehler');
    expect(parseDns({ ok: false, error: 'x' })).toBeNull();
  });

  it('cmx-dns-check lehnt IPv6 und ungültige Domains ab', () => {
    const bin = resolve(__dirname, '../../deploy/hosting/cmx-dns-check');
    const run = (...a: string[]) => {
      try {
        execFileSync('bash', [bin, ...a], { stdio: 'pipe' });
        return 0;
      } catch (e) {
        return (e as { status: number }).status;
      }
    };
    expect(run('kunde.ch', '2001:db8::1', '--json')).toBe(1);
    expect(run('kunde ch', '203.0.113.10', '--json')).toBe(1);
  });
});

describe('WordPress fertig einrichten – Plugin-Auftrag wp_setup (20.12.2026)', () => {
  it('nur feste Schlüssel mit geprüften Werten, Werte nur über eine Datei, lang laufend, gültiges Bash', async () => {
    // @ts-expect-error – Plugin-Modul ohne Typen
    const m = await import('../../deploy/termix-plugin/backend.mjs');
    const ok = { ...base, action: 'wp_setup', domain: 'blog.kunde.ch', setup: { TITLE_B64: 'QmxvZw==', ADMIN_EMAIL: 'a@b.ch', PUBLIC: '0', PLUGINS: 'elementor,wp-seopress', DATE_FORMAT: 'd.m.Y', TIMEZONE: 'Europe/Zurich', SMTP_PASSWORD: 'Geheim-Passwort_42', SMTP_PASSWORD_B64: 'UGEkJHcwcmQhIw==', SMTP_USER: 'web%kunde@x.ch' } };
    expect(() => m.validateWp(structuredClone(ok))).not.toThrow();
    for (const bad of [{ PLUGINS: '../x' }, { DATE_FORMAT: 'd.m.Y; rm -rf /' }, { TIMEZONE: '$(id)' }, { UNBEKANNT: '1' }, { PUBLIC: 2 }, { SMTP_PASSWORD: "a'b" }, { SMTP_PASSWORD_B64: 'a b' }])
      expect(() => m.validateWp({ ...structuredClone(ok), setup: { ...ok.setup, ...bad } })).toThrow();
    const p = m.validateWp(structuredClone(ok));
    const script = m.wpScript(p);
    expect(script).toContain('CMX_JOB_STARTED');
    // Werte nur über die Standardeingabe: weder im Klartext noch als Base64 im Befehl (sudo protokolliert ihn)
    expect(m.wpStdin(p)).toContain('SMTP_PASSWORD=Geheim-Passwort_42\n');
    for (const v of ['Geheim-Passwort_42', 'UGEkJHcwcmQhIw==', Buffer.from(m.wpStdin(p)).toString('base64').slice(0, 40)]) expect(script).not.toContain(v);
    syntax(script);
    expect(() => m.validateWpPoll({ ...base, job: 'wp_setup-blog_kunde_ch', offset: 0 })).not.toThrow();
    const o = m.validateWp({ ...base, action: 'wp_oidc', domain: 'blog.kunde.ch', oidc: { client_id: 'wp-x', client_secret: 'Client-Geheimnis_1', issuer: 'https://id.test.ch', admins: ['a@b.ch'] } });
    expect(m.wpStdin(o)).toContain('OIDC_CLIENT_SECRET=Client-Geheimnis_1\n');
    expect(m.wpScript(o)).not.toContain('Client-Geheimnis_1');
    syntax(m.wpScript(o));
  });
  it('Anlegen (create) nimmt die Einrichtung mit: vorab hinterlegter Administrator nur über die Standardeingabe, nur für WordPress', async () => {
    // @ts-expect-error – Plugin-Modul ohne Typen
    const m = await import('../../deploy/termix-plugin/backend.mjs');
    const setup = { TITLE_B64: 'QmxvZw==', ADMIN_EMAIL: 'a@b.ch', ADMIN_USER: 'cmx-1a2b3c4d', ADMIN_PASSWORD: 'Vorab-Kennwort_0123456789', PUBLIC: '0' };
    const ok = { ...base, action: 'create', type: 'wordpress', domain: 'blog.kunde.ch', stage: 'blog-kunde-ch.test.ch', setup };
    const p = m.validateJob(structuredClone(ok));
    const script = m.jobScript(p);
    expect(m.jobStdin(p)).toContain('ADMIN_PASSWORD=Vorab-Kennwort_0123456789\n');
    expect(script).toContain('--setup');
    expect(script).not.toContain('Vorab-Kennwort');
    expect(script).not.toContain(Buffer.from(m.jobStdin(p)).toString('base64').slice(0, 40));
    syntax(script);
    expect(m.jobStdin(m.validateJob({ ...base, action: 'create', type: 'astro', domain: 'kunde.ch' }))).toBeUndefined();
    for (const bad of [{ type: 'astro' }, { action: 'promote' }, { setup: { ...setup, ADMIN_USER: 'admin' } }, { setup: { ...setup, ADMIN_PASSWORD: 'kurz' } }, { setup: { ...setup, X: '1' } }, { setup: 'x' }])
      expect(() => m.validateJob({ ...structuredClone(ok), ...bad })).toThrow();
  });
  it('die Datei mit den Werten entsteht nur für root (0600) aus der Standardeingabe und ist nach dem Lauf weg', async () => {
    // @ts-expect-error – Plugin-Modul ohne Typen
    const m = await import('../../deploy/termix-plugin/backend.mjs');
    const d = mkdtempSync(join(tmpdir(), 'cmx-job-'));
    writeFileSync(join(d, 'cmx-instance'), `#!/bin/bash\nf="\${@: -1}"\nstat -c %a "$f" >${d}/mode\ncat "$f" >${d}/seen\n`, { mode: 0o755 });
    const p = m.validateJob({ ...base, action: 'create', type: 'wordpress', domain: 'blog.kunde.ch', setup: { ADMIN_USER: 'cmx-1a2b3c4d' } });
    const script = (m.jobScript(p) as string).replaceAll('/var/lib/cmx-jobs', join(d, 'jobs')).replaceAll('/srv/cmx/bin', d).replace(/^sudo -n /, '');
    const r = spawnSync('bash', ['-c', script], { input: m.jobStdin(p), encoding: 'utf8' });
    expect(r.stdout).toContain('CMX_JOB_STARTED');
    for (let i = 0; i < 100 && !(existsSync(join(d, 'jobs/create-blog_kunde_ch.rc')) && readFileSync(join(d, 'jobs/create-blog_kunde_ch.rc'), 'utf8')); i++) await new Promise((x) => setTimeout(x, 50));
    expect(readFileSync(join(d, 'seen'), 'utf8')).toBe('ADMIN_USER=cmx-1a2b3c4d\n');
    expect(readFileSync(join(d, 'mode'), 'utf8').trim()).toBe('600');
    expect(existsSync(join(d, 'jobs/create-blog_kunde_ch.in'))).toBe(false);
  });
  it('übertragenes Skript kommt unverändert an (gepackt)', async () => {
    // @ts-expect-error – Plugin-Modul ohne Typen
    const m = await import('../../deploy/termix-plugin/backend.mjs');
    const d = mkdtempSync(join(tmpdir(), 'cmx-up-'));
    const want = readFileSync('deploy/hosting/cmx-instance');
    const dir = /mkdir -p (\S+);/.exec(m.uploadScript({ file: 'cmx-instance', content: 'YQ==' }))![1]!;
    const r = spawnSync('sh', ['-c', (m.uploadScript(m.validateUpload({ ...base, file: 'cmx-instance', content: want.toString('base64') })) as string).replaceAll(dir, d)], { encoding: 'utf8' });
    expect(readFileSync(join(d, 'cmx-instance')).equals(want)).toBe(true);
    expect(r.stdout.trim()).toBe(createHash('sha256').update(want).digest('hex'));
  });
  it('jedes Skript passt in einen Termix-Befehl (höchstens 64 KB)', async () => {
    // @ts-expect-error – Plugin-Modul ohne Typen
    const m = await import('../../deploy/termix-plugin/backend.mjs');
    for (const file of m.HOSTING_FILES) expect(m.uploadScript({ file, content: readFileSync(`deploy/hosting/${file}`).toString('base64') }).length).toBeLessThan(64 * 1024);
  });
});
