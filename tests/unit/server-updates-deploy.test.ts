/**
 * Updates installieren und neu starten (deploy/hosting/cmx-updates, Regel 162): Skript ohne root mit Ersatzbefehlen.
 * Wichtigste Zusage: Neu gestartet wird nur, wenn alles sauber installiert ist.
 */
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error – Plugin-Modul ohne Typen
import { updatesScript, validateUpdates } from '../../deploy/termix-plugin/backend.mjs';

const SRC = readFileSync('deploy/hosting/cmx-updates', 'utf8');
const BOOT = '11111111-1111-4111-8111-111111111111';

function server(o: { upgrade?: string; update?: string; audit?: string; shutdown?: string; upgradable?: string } = {}) {
  const d = mkdtempSync(join(tmpdir(), 'cmx-updates-'));
  for (const p of ['bin', 'proc/sys/kernel/random', 'var/lib/dpkg', 'var/lib/apt/lists', 'var/cache/apt/archives', 'var/lib/cmx-jobs', 'var/log', 'srv/cmx', 'deploy/backups']) mkdirSync(join(d, p), { recursive: true });
  const put = (f: string, c: string) => writeFileSync(join(d, f), c);
  put('calls', '');
  put('proc/locks', '');
  put('proc/sys/kernel/random/boot_id', `${BOOT}\n`);
  put('var/lib/dpkg/lock-frontend', '');
  put('pkgs', 'ii \tlibssl3:amd64\t3.0.1\nii \topenssh-server\t9.6\nrc \talt\t1.0\n');
  const sh = (n: string, body: string) => (writeFileSync(join(d, 'bin', n), `#!/bin/bash\necho "${n} $*" >>${d}/calls\n${body}\n`), chmodSync(join(d, 'bin', n), 0o755));
  const good = `printf 'ii \\tlibssl3:amd64\\t3.0.2\\nii \\topenssh-server\\t9.6\\nii \\tlinux-image-6.8.0-99\\t6.8.0-99\\n' >${d}/pkgs`;
  sh('apt-get', `case "$*" in *upgrade*) env | grep -E '^(DEBIAN_FRONTEND|NEEDRESTART_MODE|UCF_FORCE)' >>${d}/calls; ${o.upgrade ?? good} ;; *update*) ${o.update ?? 'exit 0'} ;; esac`);
  sh('apt', `printf '%s' '${o.upgradable ?? ''}'`);
  sh('dpkg-query', `cat ${d}/pkgs`);
  sh('dpkg', `case "$*" in *--audit*) printf '%s' '${o.audit ?? ''}' ;; esac; exit 0`);
  sh('shutdown', o.shutdown ?? 'exit 0');
  sh('systemctl', `cat ${d}/unit 2>/dev/null || echo inactive`);
  // Wartezeiten: die Uhr springt statt zu schlafen
  sh('sleep', `[ -x ${d}/onsleep ] && ${d}/onsleep; exit 0`);
  const script = SRC.replace(/(?<![\w.:}$])\/(proc|srv|var\/(?:lib|log|cache))\//g, `${d}/$1/`);
  put('cmx-updates', script);
  const run = () => {
    const r = spawnSync('bash', [join(d, 'cmx-updates')], { encoding: 'utf8', env: { PATH: `${d}/bin:${process.env.PATH}`, CMX_DEPLOY: join(d, 'deploy') } });
    return { code: r.status, out: r.stdout + r.stderr, calls: readFileSync(join(d, 'calls'), 'utf8') };
  };
  return { d, put, run, inode: (f: string) => statSync(join(d, f)).ino };
}

describe('cmx-updates', () => {
  it('installiert ohne Rückfragen, nennt die geänderten Pakete und startet danach neu', () => {
    const r = server().run();
    expect(r.code, r.out).toBe(0);
    expect(r.calls).toContain('DEBIAN_FRONTEND=noninteractive');
    expect(r.calls).toContain('NEEDRESTART_MODE=l');
    expect(r.calls).toMatch(/apt-get .*--force-confdef.*--force-confold.* --with-new-pkgs upgrade/);
    expect(r.out).toContain('2 Pakete aktualisiert:\nlibssl3:amd64 3.0.1 → 3.0.2\nlinux-image-6.8.0-99 6.8.0-99 (neu)\n');
    expect(r.out).not.toContain('openssh-server');
    expect(r.out).toContain(`CMX_BOOT:${BOOT}`);
    expect(r.calls.indexOf('upgrade')).toBeLessThan(r.calls.indexOf('shutdown -r +1'));
  });

  it('scheitert die Installation, wird nicht neu gestartet; Grund und bereits Installiertes stehen im Ergebnis', () => {
    const s = server();
    writeFileSync(join(s.d, 'bin/apt-get'), `#!/bin/bash\ncase "$*" in *upgrade*) printf 'ii \\tlibssl3:amd64\\t3.0.2\\nii \\topenssh-server\\t9.6\\n' >${s.d}/pkgs; echo 'E: Sub-process /usr/bin/dpkg returned an error code (1)'; exit 100 ;; esac\n`);
    const r = s.run();
    expect(r.code).toBe(6);
    expect(r.out).toContain('Sub-process /usr/bin/dpkg returned an error code (1)');
    expect(r.out).toContain('libssl3:amd64 3.0.1 → 3.0.2');
    expect(r.out).toContain('nicht neu gestartet');
    expect(r.out).not.toContain('CMX_BOOT');
    expect(r.calls).not.toContain('shutdown');
  });

  it('halb eingerichtete Pakete oder nicht ladbare Paketlisten: kein Neustart', () => {
    for (const o of [{ audit: 'The following packages are only half configured: x' }, { update: 'echo "E: Failed to fetch"; exit 100' }]) {
      const r = server(o).run();
      expect(r.code).not.toBe(0);
      expect(r.calls).not.toContain('shutdown');
    }
  });

  it('apt ist belegt (unattended-upgrades, PatchMon): wartet, danach bricht es ab und ändert nichts', () => {
    const s = server();
    s.put('proc/locks', `1: POSIX  ADVISORY  WRITE 77 08:01:${s.inode('var/lib/dpkg/lock-frontend')} 0 EOF\n`);
    const r = s.run();
    expect(r.code).toBe(4);
    expect(r.out).toMatch(/andere Updates installiert/);
    expect(r.calls).not.toContain('apt-get');
    expect(r.calls).not.toContain('shutdown');
    // wird es während des Wartens frei, geht es normal weiter
    s.put('onsleep', `#!/bin/bash\n: >${s.d}/proc/locks\n`);
    chmodSync(join(s.d, 'onsleep'), 0o755);
    expect(s.run().code).toBe(0);
  });

  it('läuft ein Update oder eine Sicherung von CMX One, passiert nichts', () => {
    const s = server();
    s.put('unit', 'activating\n');
    const r = s.run();
    expect(r.code).toBe(5);
    expect(r.calls).not.toContain('apt-get');
    const b = server();
    b.put('deploy/backups/.lock', '');
    const holder = spawnSync('bash', ['-c', `exec 9>${b.d}/deploy/backups/.lock; flock -n 9; PATH=${b.d}/bin:$PATH CMX_DEPLOY=${b.d}/deploy bash ${b.d}/cmx-updates 9>&-; echo "rc=$?"`], { encoding: 'utf8' });
    expect(holder.stdout).toContain('rc=5');
    expect(readFileSync(join(b.d, 'calls'), 'utf8')).not.toContain('apt-get');
  });

  it('beginnt während der Installation ein anderer Auftrag, ist installiert, aber nicht neu gestartet', () => {
    const s = server({ upgrade: `echo activating >"$(dirname "$0")/../unit"` });
    const r = s.run();
    expect(r.code).toBe(7);
    expect(r.out).toMatch(/nicht neu gestartet/);
    expect(r.calls).not.toContain('shutdown');
  });

  it('nennt zurückgehaltene Pakete und meldet einen abgelehnten Neustart', () => {
    const r = server({ upgradable: 'Listing...\nnetbird/stable 0.61 amd64 [upgradable from: 0.60]\n', shutdown: 'exit 1' }).run();
    expect(r.out).toContain('Zurückgehalten (nicht installiert): netbird');
    expect(r.code).toBe(7);
    expect(r.out).not.toContain('CMX_BOOT');
  });

  it('Plugin: Skript nur über die Standardeingabe, keine freien Eingaben, losgelöst als eigener Auftrag', () => {
    const base = { installation: 'x', host_id: 1, fingerprint: null };
    expect(validateUpdates({ ...base, script: SRC }).script).toBe(SRC);
    expect(() => validateUpdates({ ...base, script: 'rm -rf /' })).toThrow();
    expect(() => validateUpdates({ ...base, script: SRC, paket: 'x' })).toThrow();
    const cmd = updatesScript() as string;
    expect(spawnSync('bash', ['-n', '-c', cmd]).status).toBe(0);
    expect(cmd).toContain('/var/lib/cmx-jobs/updates');
    expect(cmd).not.toContain('apt-get');
  });

  it('Reparatur-Dienst kennt die Aktion; „Server neu starten“ wartet nicht mitten in eine Installation hinein', () => {
    const hs = readFileSync('deploy/host-security/cmx-hostsec.sh', 'utf8');
    expect(/^ACTIONS="([^"]+)"/m.exec(hs)![1]!.split(' ')).toContain('updates_reboot');
    expect(hs).toMatch(/^a_updates_reboot\(\) \{ CMX_DEPLOY="\$DEPLOY" bash "\$DEPLOY\/hosting\/cmx-updates"; \}$/m);
    const s = server();
    s.put('proc/locks', `1: POSIX  ADVISORY  WRITE 77 08:01:${s.inode('var/lib/dpkg/lock-frontend')} 0 EOF\n`);
    const fn = /^a_reboot\(\) \{\n[\s\S]*?\n\}\n/m.exec(hs)![0].replace(/\/(proc|var\/lib)\//g, `${s.d}/$1/`);
    const go = () => spawnSync('bash', ['-c', `${fn}a_reboot`], { encoding: 'utf8', env: { PATH: `${s.d}/bin:${process.env.PATH}` } });
    expect(go().status).not.toBe(0);
    expect(readFileSync(join(s.d, 'calls'), 'utf8')).not.toContain('shutdown');
    s.put('proc/locks', '');
    expect(go().status).toBe(0);
    expect(existsSync(join(s.d, 'calls'))).toBe(true);
    expect(readFileSync(join(s.d, 'calls'), 'utf8')).toContain('shutdown -r +1');
  });

  it('PatchMon-Abfrage kennzeichnet den eigenen CMX-Server, auch wenn er in PatchMon anders heisst', () => {
    const sh = readFileSync('deploy/services/patchmon/alarms.sh', 'utf8');
    expect(spawnSync('bash', ['-n', '-c', sh]).status).toBe(0);
    expect(sh).toContain('secrets/patchmon_host');
    expect(sh).toContain('OWN_API_ID');
    expect(readFileSync('deploy/services/patchmon/alarms.py', 'utf8')).toContain("'own': bool(OWN) and str(h.get('api_id')) == OWN");
  });
});

describe('PatchMon: selbst gestartete Updates (services/patchmon/alarms.py)', () => {
  // Antwort wie GET /api/v1/patching/runs in PatchMon 2.1.8
  const raw = (o: Record<string, unknown>) => ({ id: 'r', host_id: 'h1', patch_type: 'patch_all', package_name: null, status: 'completed', shell_output: '', error_message: null, started_at: '2026-12-29T05:10:00Z', completed_at: '2026-12-29T05:20:00Z', updated_at: '2026-12-29T05:20:00Z', triggered_by_username: 'reiny', dry_run: false, ...o });
  const read = (runs: unknown[]) => {
    const r = spawnSync('python3', ['-B', '-c', "import sys,json,datetime as dt; sys.path.insert(0,'deploy/services/patchmon'); import alarms; print(json.dumps(alarms.patch_runs(json.load(sys.stdin), dt.datetime(2026,12,29,6,0,tzinfo=dt.timezone.utc))))"], { input: JSON.stringify({ runs }), encoding: 'utf8', env: { ...process.env, PATCHMON_HOST: 'patch.example.ch' } });
    expect(r.stderr).toBe('');
    return JSON.parse(r.stdout) as Record<string, unknown>[];
  };

  it('liest Pakete mit alter und neuer Version aus der Ausgabe von apt', () => {
    const [r] = read([raw({ shell_output: 'Unpacking libc6:amd64 (2.39-2) over (2.39-1) ...\nUnpacking linux-image-6.8 (6.8.1) ...\nSetting up libc6:amd64 (2.39-2) ...\n' })]);
    expect(r).toEqual({ id: 'r', host_id: 'h1', state: 'succeeded', user: 'reiny', started_at: '2026-12-29T05:10:00Z', finished_at: '2026-12-29T05:20:00Z', packages: [['libc6:amd64', '2.39-1', '2.39-2'], ['linux-image-6.8', '', '6.8.1']], error: '', output: '' });
  });

  it('ohne lesbare Ausgabe nur die Namen; die Ausgabe selbst kommt nur bei einem Fehler mit', () => {
    const [a, b] = read([raw({ id: 'b', status: 'failed', error_message: 'exit status 100', shell_output: 'x'.repeat(9000) + 'E: kaputt', completed_at: '2026-12-29T05:30:00Z' }), raw({ id: 'a', package_names: ['curl'] })]);
    expect(a).toMatchObject({ id: 'a', packages: [['curl', '', '']], output: '' });
    expect(b).toMatchObject({ id: 'b', state: 'failed', error: 'exit status 100', output: expect.stringMatching(/E: kaputt$/) });
    expect((b!.output as string).length).toBeLessThanOrEqual(4000);
  });

  it('Probeläufe, laufende, nie gestartete und alte Läufe zählen nicht', () => {
    expect(read([raw({ dry_run: true }), raw({ status: 'running', completed_at: '' }), raw({ status: 'cancelled', started_at: '' }), raw({ status: 'validated' }), raw({ completed_at: '2026-11-01T05:00:00Z' })])).toEqual([]);
    expect(read([raw({ status: 'agent_disconnected' }), raw({ status: 'cancelled' })]).map((r) => r.state)).toEqual(['unknown_result', 'cancelled']);
  });

  it('meldet jeden Lauf einmal; ohne passenden Server in CMX One beim nächsten Mal wieder', () => {
    const code = `
import sys, json, datetime as dt
sys.path.insert(0, 'deploy/services/patchmon')
import alarms
alarms.NOW = dt.datetime(2026, 12, 29, 6, 0, tzinfo=dt.timezone.utc)
runs = json.load(sys.stdin)
sent = []
stored = {'a': True, 'b': False}
def req(method, url, body=None, headers=None):
    if method == 'GET': return runs
    sent.append(body['run']['id']); return {'stored': stored[body['run']['id']]}
alarms.req = req
state = {'h1': {'P1': True}}
alarms.report_runs('t', 'k', state)
alarms.report_runs('t', 'k', state)
print(json.dumps([sent, state]))
`;
    const r = spawnSync('python3', ['-B', '-c', code], { input: JSON.stringify({ runs: [raw({ id: 'a' }), raw({ id: 'b' })] }), encoding: 'utf8', env: { ...process.env, PATCHMON_HOST: 'patch.example.ch' } });
    expect(r.stderr).toBe('');
    expect(JSON.parse(r.stdout)).toEqual([['a', 'b', 'b'], { h1: { P1: true }, _runs: { a: 'succeeded' } }]);
  });
});
