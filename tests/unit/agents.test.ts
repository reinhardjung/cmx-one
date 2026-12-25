/**
 * Überwachungs-Agenten (deploy/hosting/cmx-agents, Regel 131): Skript ohne root mit Ersatzbefehlen ausgeführt.
 */
import { describe, expect, it } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
// @ts-expect-error – Plugin-Modul ohne Typen
import { agentsScript, agentsStdin, validateAgents } from '../../deploy/termix-plugin/backend.mjs';

const SRC = readFileSync('deploy/hosting/cmx-agents', 'utf8');
const ALL = ['BESZEL_URL=https://beszel.example.ch', 'BESZEL_KEY=ssh-ed25519 AAAAhub', 'BESZEL_TOKEN=tok-1', 'WAZUH_ENROLLMENT_TOKEN=abc.def', 'PATCHMON_URL=https://patch.example.ch', 'PATCHMON_ENROLL_KEY=pk', 'PATCHMON_ENROLL_SECRET=ps', 'FLEET_URL=https://fleet.example.ch', 'FLEET_ENROLL_SECRET=fleet-geheim'];

/** Server im Temp-Ordner: alle Pfade umgebogen, Systembefehle ersetzt und protokolliert */
function server(opts: { journal?: string; files?: Record<string, string>; env?: string[] } = {}) {
  const d = mkdtempSync(join(tmpdir(), 'cmx-agents-'));
  const bin = join(d, 'bin');
  for (const p of ['bin', 'etc/systemd/system', 'etc/cmx', 'etc/default', 'opt/orbit', 'run/systemd/system', 'tmp', 'var/log']) mkdirSync(join(d, p), { recursive: true });
  const sh = (n: string, body: string) => (writeFileSync(join(bin, n), `#!/bin/bash\necho "${n} $*" >>${d}/calls\n${body}\n`), chmodSync(join(bin, n), 0o755));
  sh('id', '[ "$1" = -u ] && echo 0; exit 0');
  sh('systemctl', `[ "$1 $2" = "restart orbit" ] && echo node >${d}/opt/orbit/secret-orbit-node-key.txt; exit 0`);
  sh('journalctl', `echo '${opts.journal ?? 'INFO WebSocket connected host=beszel.example.ch'}'`);
  // das Paket von fleetctl legt Adresse und Secret in /etc/default/orbit ab (geprüft mit fleetctl 5.0.1)
  sh('apt-get', `case "$*" in *fleet.deb) printf 'ORBIT_UPDATE_INTERVAL=15m0s\\nORBIT_FLEET_URL=https://fleet.example.ch\\nORBIT_ENROLL_SECRET=platzhalter\\n' >${d}/etc/default/orbit ;; esac; exit 0`);
  sh('dpkg', 'exit 1');
  sh('sleep', 'exit 0');
  sh('jq', 'exit 1');
  sh('getent', 'exit 2');
  // Downloads: kleine Archive mit Programm, dazu passende Prüfsummen
  mkdirSync(join(d, 'dl/x'), { recursive: true });
  writeFileSync(join(d, 'dl/beszel-agent'), '#!/bin/bash\necho "beszel-agent 0.0.0"\n', { mode: 0o755 });
  // wie fleetctl 5.0.1: bricht ab, wenn die umask keinen Ordner mit 0755 zulässt
  writeFileSync(join(d, 'dl/x/fleetctl'), `#!/bin/bash\necho "fleetctl $*" >>${d}/calls\n[ "$(umask)" = 0022 ] || { echo "Error: create orbit dir: mode"; exit 1; }\n: >fleet.deb\n`, { mode: 0o755 });
  execFileSync('tar', ['-czf', 'b.tgz', 'beszel-agent'], { cwd: join(d, 'dl') });
  execFileSync('tar', ['-czf', 'f.tgz', 'x'], { cwd: join(d, 'dl') });
  sh('curl', `for a; do u=$a; done; while [ $# -gt 0 ]; do [ "$1" = -o ] && o=$2; shift; done
case "$u" in *checksums.txt) for f in "beszel-agent_linux_amd64.tar.gz:b" "beszel-agent_linux_arm64.tar.gz:b" "fleetctl_v5_amd64:f"; do echo "$(sha256sum ${d}/dl/\${f##*:}.tgz | cut -d' ' -f1)  \${f%%:*}"; done
  v=\${u%/checksums.txt}; v=\${v##*fleet-}; for a in amd64 arm64; do echo "$(sha256sum ${d}/dl/f.tgz | cut -d' ' -f1)  fleetctl_\${v}_linux_$a.tar.gz"; done ;;
*beszel-agent*) cp ${d}/dl/b.tgz "$o" ;; *fleetctl*) cp ${d}/dl/f.tgz "$o" ;; *) exit 22 ;; esac`);
  for (const [f, c] of Object.entries(opts.files ?? {})) (mkdirSync(join(d, f, '..'), { recursive: true }), writeFileSync(join(d, f), c));
  const script = SRC.replaceAll("cr=/dev/null$'", () => `cr=${d}/dev/null$'`).replace(/(?<![\w.:}])\/(etc|opt|srv|usr\/local|usr\/share|var\/(?:log|ossec)|root|run)\//g, `${d}/$1/`);
  writeFileSync(join(d, 'cmx-agents'), script);
  writeFileSync(join(d, 'env'), (opts.env ?? ALL).join('\n') + '\n');
  const run = () => {
    const r = spawnSync('bash', ['-c', 'umask 077; exec bash "$@"', '-', join(d, 'cmx-agents'), '--name', 'CMX · Scanner', '--monitor-env', join(d, 'env')], { encoding: 'utf8', env: { PATH: `${bin}:${process.env.PATH}`, TMPDIR: join(d, 'tmp') } });
    const steps = r.stdout.trim().split('\n').map((l) => JSON.parse(l) as { step: string; state: string; msg: string });
    return { code: r.status, steps, of: (s: string) => steps.find((x) => x.step === s) };
  };
  return { d, run, calls: () => readFileSync(join(d, 'calls'), 'utf8'), read: (f: string) => readFileSync(join(d, f), 'utf8') };
}

describe('cmx-agents auf einem Server ohne Docker', () => {
  it('Beszel als Dienst unter dem Namen aus CMX, Fleet mit echtem Secret nur in der Datei; Werte-Datei ist danach weg', () => {
    const s = server();
    const r = s.run();
    expect(r.of('beszel')).toMatchObject({ state: 'ok', msg: 'Beszel ok' });
    expect(r.of('fleet')).toMatchObject({ state: 'ok', msg: 'Fleet ok' });
    expect(r.steps.at(-1)!.step).toBe('done');
    expect(r.code).toBe(0);
    expect(s.read('etc/cmx/beszel-agent.env')).toContain('SYSTEM_NAME="CMX · Scanner"');
    expect(s.read('etc/systemd/system/cmx-beszel-agent.service')).toContain('User=cmx-beszel');
    expect(s.read('etc/default/orbit')).toBe('ORBIT_UPDATE_INTERVAL=15m0s\nORBIT_FLEET_URL=https://fleet.example.ch\nORBIT_ENROLL_SECRET=fleet-geheim\n');
    expect(statSync(join(s.d, 'etc/default/orbit')).mode & 0o777).toBe(0o600);
    for (const v of ['fleet-geheim', 'tok-1']) expect(s.calls()).not.toContain(v);
    expect(existsSync(join(s.d, 'env'))).toBe(false);
    // Docker wird auf fremden Servern weder verlangt noch installiert
    expect(s.calls()).not.toMatch(/^docker |docker-ce/m);
  });

  it('berichtigt Cron-Dateien mit Windows-Zeilenenden, damit Wazuh kein „Rootkit“ meldet', () => {
    const route = '@reboot root ip route add 10.0.0.0/8 via 10.0.0.1 &>/dev/null';
    const s = server({ files: { 'etc/cron.d/staticroute': `${route}\r\n`, 'etc/cron.d/fremd': 'x\r\n', 'dev/null\r': '' } });
    s.run();
    expect(s.read('etc/cron.d/staticroute')).toBe(`${route}\n`);
    expect(s.read('etc/cron.d/fremd')).toBe('x\r\n');
    expect(existsSync(join(s.d, 'dev/null\r'))).toBe(false);
  });
  it('lehnt der Hub die Anmeldung ab, ist das ein Fehler und nicht „ok“', () => {
    const r = server({ journal: 'WARN WebSocket connection failed err="unexpected status code: 401"' }).run();
    expect(r.of('beszel')).toMatchObject({ state: 'warn', msg: 'Beszel fehlgeschlagen (Anmeldung am Hub)' });
  });

  it('schon angemeldete Agenten bleiben, auch die eines anderen Systems', () => {
    const s = server({ files: { 'var/ossec/etc/client.keys': '001 fremd any key', 'etc/patchmon/config.yml': 'x: 1', 'opt/orbit/secret-orbit-node-key.txt': 'fremd', 'etc/default/orbit': 'ORBIT_ENROLL_SECRET=fremd' } });
    const r = s.run();
    expect(r.steps.map((x) => x.state)).toEqual(['ok', 'ok', 'ok', 'ok', 'ok']);
    expect(s.calls()).not.toMatch(/purge|wazuh-agent=|fleetctl|auto-enrollment/);
    expect(s.read('etc/default/orbit')).toBe('ORBIT_ENROLL_SECRET=fremd');
    expect(s.read('var/ossec/etc/client.keys')).toBe('001 fremd any key');
  });

  it('nur die Tools, die in CMX eingerichtet sind', () => {
    const s = server({ env: ALL.filter((l) => l.startsWith('BESZEL')) });
    expect(s.run().steps.map((x) => x.step)).toEqual(['beszel', 'done']);
  });

  it('zweiter Lauf lädt Fleet nicht nochmals', () => {
    const s = server();
    s.run();
    writeFileSync(join(s.d, 'env'), ALL.join('\n') + '\n');
    s.run();
    expect(s.calls().match(/^fleetctl /gm)).toHaveLength(1);
  });

  it('scheitert das Fleet-Paket, steht der Grund aus dem Protokoll in der Meldung', () => {
    const s = server();
    writeFileSync(join(s.d, 'bin/apt-get'), `#!/bin/bash\ncase "$*" in *fleet.deb) printf 'Reading\\nE: Paket "x\\\\y"\\tkaputt\\r\\nfertig\\n'; exit 100 ;; esac\n`, { mode: 0o755 });
    expect(s.run().of('fleet')).toMatchObject({ state: 'warn', msg: expect.stringMatching(/^Fleet fehlgeschlagen \(Paket: E: Paket .*kaputt\)$/) });
  });
});

describe('Termix-Plugin', () => {
  const base = { installation: 'x', host_id: 1, fingerprint: null, name: 'CMX · Scanner', monitor: ALL, script: SRC };
  it('prüft die Angaben und gibt Geheimnisse nur über die Standardeingabe weiter', () => {
    const p = validateAgents(structuredClone(base));
    const cmd = agentsScript(p) as string;
    for (const v of ['tok-1', 'fleet-geheim', 'abc.def']) expect(cmd).not.toContain(v);
    expect(cmd.length).toBeLessThan(64 * 1024);
    expect(spawnSync('bash', ['-n', '-c', cmd]).status).toBe(0);
    for (const bad of [{ name: 'a$(id)' }, { name: '' }, { monitor: [] }, { monitor: ['BESZEL_TOKEN=$(id)'] }, { script: 'rm -rf /' }, { x: 1 }]) expect(() => validateAgents({ ...structuredClone(base), ...bad })).toThrow();
  });
  it('Lauf auf dem Server: Skript und Werte kommen an, nichts bleibt liegen', async () => {
    const d = mkdtempSync(join(tmpdir(), 'cmx-agents-job-'));
    const script = '#!/usr/bin/env bash\necho "NAME=$2"; cat "$4"\n';
    const p = validateAgents({ ...structuredClone(base), script });
    const cmd = (agentsScript(p) as string).replaceAll('/var/lib/cmx-jobs', d).replace('S="sudo -n"', 'S=');
    expect(spawnSync('bash', ['-c', cmd], { input: agentsStdin(p), encoding: 'utf8' }).stdout).toContain('CMX_JOB_STARTED');
    for (let i = 0; i < 100 && !(existsSync(join(d, 'agents.rc')) && readFileSync(join(d, 'agents.rc'), 'utf8')); i++) await new Promise((x) => setTimeout(x, 50));
    expect(readFileSync(join(d, 'agents.rc'), 'utf8').trim()).toBe('0');
    expect(readFileSync(join(d, 'agents.log'), 'utf8')).toBe(`NAME=CMX · Scanner\n${ALL.join('\n')}\n`);
    for (const x of ['in', 'env', 'sh']) expect(existsSync(join(d, `agents.${x}`))).toBe(false);
  });
});
