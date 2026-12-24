/**
 * Grundhärtung (deploy/hosting/cmx-haertung) und Werbebalken im Wazuh-Dashboard – Betrieb, 24.12.2026. Das Skript läuft
 * in einem Testordner als Wurzel; sshd, systemctl, logger und docker sind Attrappen. Wichtigste Zusage: Es sperrt
 * niemanden aus und lässt Weiterleitung und rp_filter (Docker, NetBird) in Ruhe.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { HOSTING_FILES } from '../../apps/server/src/routes/hosting';
// @ts-expect-error – Plugin-Modul ohne Typen
import { HOSTING_FILES as PLUGIN_FILES } from '../../deploy/termix-plugin/backend.mjs';

const SSH = 'etc/ssh/sshd_config.d/20-cmx-haertung.conf';
const REDIRECTS = ['accept_redirects', 'secure_redirects', 'send_redirects', 'accept_source_route'];

function server(sshd = 'exit 0') {
  const root = mkdtempSync(join(tmpdir(), 'cmx-haertung-'));
  const put = (f: string, s: string, mode = 0o644) => { mkdirSync(dirname(join(root, f)), { recursive: true }); writeFileSync(join(root, f), s); chmodSync(join(root, f), mode); };
  const get = (f: string) => readFileSync(join(root, f), 'utf8');
  put('calls', '');
  put('bin/sshd', `#!/usr/bin/env bash\nR="${root}"\n${sshd}\n`, 0o755);
  put('bin/systemctl', `#!/usr/bin/env bash\necho "systemctl $*" >> "${root}/calls"\n`, 0o755);
  put('bin/logger', `#!/usr/bin/env bash\necho "logger $*" >> "${root}/calls"\n`, 0o755);
  put('etc/ssh/sshd_config', 'Include /etc/ssh/sshd_config.d/*.conf\n');
  put('etc/crontab', 'x\n');
  put('etc/cron.d/job', 'x\n');
  put('etc/default/apport', 'enabled=1\n');
  put('proc/modules', 'overlay 1 0 - Live\n');
  put('proc/sys/fs/suid_dumpable', '2\n');
  put('proc/sys/net/ipv4/ip_forward', '1\n');
  for (const i of ['all', 'default', 'eth0', 'docker0', 'wt0']) {
    put(`proc/sys/net/ipv4/conf/${i}/rp_filter`, '2\n');
    for (const k of REDIRECTS) put(`proc/sys/net/ipv4/conf/${i}/${k}`, '1\n');
  }
  const run = (env: Record<string, string> = {}) => {
    writeFileSync(join(root, 'calls'), '');
    const r = spawnSync('bash', ['deploy/hosting/cmx-haertung'], { encoding: 'utf8', env: { ...process.env, PATH: `${root}/bin:${process.env.PATH}`, CMX_HAERTUNG_ROOT: root, ...env } });
    return { status: r.status, out: r.stdout, err: r.stderr, calls: get('calls') };
  };
  return { root, put, get, run, mode: (f: string) => (statSync(join(root, f)).mode & 0o777).toString(8) };
}

describe('Grundhärtung', () => {
  it('richtet alles ein und ändert beim zweiten Lauf nichts mehr', () => {
    const s = server();
    const r = s.run();
    expect(r, r.err).toMatchObject({ status: 0, out: '✓ Grundhärtung eingerichtet\n', err: '' });
    for (const m of ['dccp', 'tipc', 'rds', 'sctp']) expect(s.get('etc/modprobe.d/cmx-haertung.conf')).toContain(`install ${m} /bin/false`);
    expect([s.mode('etc/crontab'), s.mode('etc/cron.d')]).toEqual(['600', '700']);
    expect(s.get('etc/default/apport')).toBe('enabled=0\n');
    expect(s.get('proc/sys/fs/suid_dumpable').trim()).toBe('0');
    for (const i of ['all', 'eth0', 'docker0']) for (const k of REDIRECTS) expect(s.get(`proc/sys/net/ipv4/conf/${i}/${k}`).trim()).toBe('0');
    expect(r.calls).toContain('systemctl reload ssh');
    expect(s.get('etc/tmpfiles.d/cmx-haertung.conf')).toContain('d /run/sshd 0755 root root');
    expect(s.run()).toMatchObject({ status: 0, out: '✓ Grundhärtung in Ordnung\n', calls: '' });
  });

  it('sperrt niemanden aus und stört Docker und NetBird nicht', () => {
    const s = server();
    s.run();
    expect(s.get(SSH)).not.toMatch(/^(AllowUsers|AllowGroups|DenyUsers|DenyGroups|Port|ListenAddress|PasswordAuthentication|PubkeyAuthentication|KbdInteractiveAuthentication|PermitRootLogin|AuthenticationMethods|MaxAuthTries|DisableForwarding|AllowTcpForwarding|Ciphers|KexAlgorithms|MACs|Match)\b/im);
    expect(s.get('etc/sysctl.d/90-cmx-haertung.conf')).not.toMatch(/ip_forward|rp_filter/);
    expect(s.get('proc/sys/net/ipv4/ip_forward').trim()).toBe('1');
    expect(s.get('proc/sys/net/ipv4/conf/wt0/rp_filter').trim()).toBe('2');
  });

  it('nimmt eine abgelehnte SSH-Ergänzung zurück und lässt eine schon fehlerhafte Konfiguration in Ruhe', () => {
    const rejected = server(`[[ ! -f "$R/${SSH}" ]]`);
    const r = rejected.run();
    expect(r.out).toContain('! SSH-Ergänzung nicht angenommen, zurückgesetzt');
    expect(existsSync(join(rejected.root, SSH))).toBe(false);
    expect(r.calls).not.toContain('reload');
    const broken = server('exit 1');
    const b = broken.run();
    expect(b).toMatchObject({ status: 0 });
    expect(b.out).toContain('! SSH-Einstellungen sind schon vorher fehlerhaft');
    expect(existsSync(join(broken.root, SSH))).toBe(false);
    expect(b.calls).not.toContain('reload');
  });

  it('sperrt kein geladenes Modul; CMX_NO_HAERTUNG=1 lässt alles unverändert', () => {
    const s = server();
    s.put('proc/modules', 'sctp 1 0 - Live\n');
    expect(s.run({ CMX_NO_HAERTUNG: '1' }).out).toContain('abgewählt');
    expect(existsSync(join(s.root, 'etc/modprobe.d'))).toBe(false);
    s.run();
    expect(s.get('etc/modprobe.d/cmx-haertung.conf')).not.toContain('install sctp');
    expect(s.get('etc/modprobe.d/cmx-haertung.conf')).toContain('install dccp');
  });

  it('nennt das Skript, das die falsch benannte Datei in /dev anlegt, und löscht nichts', () => {
    const s = server();
    s.put('dev/null\r', '');
    s.put('usr/local/bin/alt.sh', 'x 2>/dev/null\r\n');
    const r = s.run();
    expect(r.out).toContain('usr/local/bin/alt.sh');
    expect(r.calls).toContain('logger -t cmx-haertung');
    expect(existsSync(join(s.root, 'dev/null\r'))).toBe(true);
  });

  it('berichtigt die Cron-Datei aus der Servervorlage und entfernt nur die falsch benannte Datei', () => {
    const s = server();
    s.put('dev/null', 'x');
    s.put('dev/null\r', '');
    s.put('etc/cron.d/staticroute', '@reboot root ip route add 10.0.0.0/8 via 10.0.0.1 &>/dev/null\r\n');
    expect(s.run().out).toContain('✓ Windows-Zeilenenden berichtigt: /etc/cron.d/staticroute');
    expect(readFileSync(join(s.root, 'etc/cron.d/staticroute'), 'utf8')).not.toContain('\r');
    expect(existsSync(join(s.root, 'dev/null\r'))).toBe(false);
    expect(existsSync(join(s.root, 'dev/null'))).toBe(true);
    expect(s.run().out).not.toContain('Windows');
  });

  it('läuft bei up, nach dem Update und auf Hosting-Servern; Übertragung in CMX und Plugin gleich', () => {
    const cmx = readFileSync('deploy/cmx.sh', 'utf8');
    expect(cmx.match(/^ {6}haertung_ensure \|\| true$/gm)).toHaveLength(2);
    const boot = readFileSync('deploy/hosting/cmx-host-bootstrap.sh', 'utf8');
    expect(boot).toContain('step haertung "Grundhärtung" s_haertung');
    const fn = boot.match(/^s_haertung\(\) \{\n[\s\S]*?\n\}\n/m)![0];
    for (const [out, want] of [['✓ Grundhärtung in Ordnung', 'Grundhärtung in Ordnung\n'], ['! a\n! b', 'WARN:a\nb\n'], ['', 'WARN:Grundhärtung nicht ausgeführt\n']]) {
      const d = mkdtempSync(join(tmpdir(), 'cmx-haertung-boot-'));
      writeFileSync(join(d, 'cmx-haertung'), `printf '%s' '${out}'\n`);
      writeFileSync(join(d, 'boot.sh'), `${fn}\ns_haertung\n`);
      expect(spawnSync('bash', [join(d, 'boot.sh')], { encoding: 'utf8' }).stdout).toBe(want);
    }
    expect(HOSTING_FILES).toContain('cmx-haertung');
    expect(PLUGIN_FILES).toEqual([...HOSTING_FILES]);
  });

  it('Alarmregel W2 kennt genau den Inhalt der eigenen SSH-Datei', () => {
    const s = server();
    s.run();
    const alarms = readFileSync('deploy/services/wazuh/alarms.py', 'utf8');
    expect(alarms).toContain(`('/${SSH}', '${createHash('sha256').update(s.get(SSH)).digest('hex')}')`);
  });
});

describe('Wazuh: Werbebalken', () => {
  const run = (docker: string) => {
    const d = mkdtempSync(join(tmpdir(), 'cmx-banner-'));
    writeFileSync(join(d, 'admin_password'), 'geheim');
    writeFileSync(join(d, 'docker'), `#!/usr/bin/env bash\ncat >> "${d}/stdin"\necho "$*" >> "${d}/args"\n${docker}\n`);
    chmodSync(join(d, 'docker'), 0o755);
    const r = spawnSync('bash', ['deploy/services/wazuh/banner.sh'], { encoding: 'utf8', env: { ...process.env, PATH: `${d}:${process.env.PATH}`, WZ_SECRETS: d, WZ_TRIES: '2', WZ_WAIT: '0' } });
    return { ...r, args: readFileSync(join(d, 'args'), 'utf8') };
  };
  it('blendet ihn einmal aus, das Passwort steht nie in der Befehlszeile', () => {
    const r = run(`[[ "$*" == *PATCH* ]] && echo '{"hide_cti_upsell":true}' || echo '{}'`);
    expect(r.stdout).toBe('✓ Wazuh: Werbebalken ausgeblendet\n');
    expect(r.args).not.toContain('geheim');
    expect(run(`echo '{"hide_cti_upsell":true}'`).args).not.toContain('PATCH');
  });
  it('ein Fehler hält das Update nicht auf', () => {
    expect(run('exit 7')).toMatchObject({ status: 0, stdout: expect.stringContaining('! Wazuh: Werbebalken nicht ausgeblendet') });
  });
});
