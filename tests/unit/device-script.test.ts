import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** deploy/hosting/cmx-geraet (Regel 189) in einem eigenen Ordner mit Ersatzbefehlen; am echten nftables und Wazuh 5 geprüft */
const NAME = 'pc-inv-00001';
function pc(o: { address?: string; nftFails?: boolean } = {}) {
  const d = mkdtempSync(join(tmpdir(), 'cmx-geraet-'));
  for (const x of ['bin', 'etc/cmx', 'var/ossec/etc', 'var/ossec/logs', 'var/ossec/var/run']) mkdirSync(join(d, x), { recursive: true });
  const put = (n: string, body: string) => {
    writeFileSync(join(d, 'bin', n), `#!/bin/bash\n${body}\n`);
    chmodSync(join(d, 'bin', n), 0o755);
  };
  put('nft', `case "$1" in list) [ -e ${d}/table ] ;; *) ${o.nftFails ? 'exit 1' : ':'}; t=$(cat); printf '%s\\n--\\n' "$t" >> ${d}/nft; case "$t" in "delete table inet cmx_geraet"*) rm -f ${d}/table ;; *"inet cmx_geraet"*) touch ${d}/table ;; esac ;; esac`);
  put('getent', `[ -s ${d}/address ] && echo "$(cat ${d}/address) STREAM"`);
  put('ip', 'case "$*" in *route*) echo "default via 192.168.1.1 dev eth0" ;; *) echo "2: eth0 inet 192.168.1.20/24" ;; esac');
  put('id', 'echo 0');
  for (const n of ['systemctl', 'systemd-run', 'resolvectl']) put(n, `echo "${n} $*" >> ${d}/calls`);
  writeFileSync(join(d, 'address'), o.address ?? '198.51.100.7');
  writeFileSync(join(d, 'etc/cmx/geraet.json'), JSON.stringify({ name: NAME }));
  writeFileSync(join(d, 'var/ossec/etc/ossec.conf'), '<ossec_config><client><server><endpoint>https://secure.example.invalid:1517</endpoint></server></client></ossec_config>');
  // als root nötig; der Ersatz überspringt nur diese Prüfung
  const run = (args: string[], input = '') => spawnSync('python3', ['-c', `import os,sys,runpy; os.geteuid=lambda:0; sys.argv=['cmx-geraet',*sys.argv[1:]]; sys.dont_write_bytecode=True; runpy.run_path('deploy/hosting/cmx-geraet', run_name='__main__')`, ...args], { input, encoding: 'utf8', env: { ...process.env, CMX_GERAET_BASE: d, PATH: `${d}/bin:${process.env.PATH}` } });
  const order = (text: string, command = 'enable') => run([], `${JSON.stringify({ command, wazuh: { active_response: { extra_arguments: text } } })}\n`);
  const report = () => (existsSync(join(d, 'var/lib/cmx-geraet/stand')) ? readdirSync(join(d, 'var/lib/cmx-geraet/stand')) : []);
  const file = (n: string) => (existsSync(join(d, n)) ? readFileSync(join(d, n), 'utf8') : '');
  return { d, run, order, report, file, cut: () => existsSync(join(d, 'table')) };
}

describe('cmx-geraet', () => {
  it('trennt bis auf Wazuh und verbindet wieder; alte und doppelte Aufträge ändern nichts', () => {
    const p = pc();
    expect(p.order(`${NAME} trennen 1`).status).toBe(0);
    expect([p.cut(), p.report()]).toEqual([true, ['getrennt-1']]);
    const rules = p.file('nft');
    expect(rules).toContain('policy drop');
    expect(rules).toMatch(/198\.51\.100\.7\D+tcp dport 1517 accept/);
    expect(rules).not.toMatch(/dport (53|80|443)\b/);
    p.order(`${NAME} verbinden 1`);
    expect(p.cut()).toBe(true);
    p.order(`${NAME} verbinden 2`);
    expect([p.cut(), p.report()]).toEqual([false, ['verbunden-2']]);
    p.order(`${NAME} trennen 1`);
    expect(p.cut()).toBe(false);
  });

  it('nimmt nur Aufträge für diesen PC und nur bekannte Befehle an', () => {
    const p = pc();
    for (const t of ['pc-inv-00002 trennen 1', `${NAME} trennen`, `${NAME} trennen 0`, `${NAME} trennen 1;reboot`, `${NAME} loeschen 1`, 'trennen 1', '']) expect(p.order(t).status, t).toBe(1);
    p.order(`${NAME} trennen 1`, 'disable');
    expect(p.cut()).toBe(false);
  });

  it('bleibt nach einem Neustart getrennt; Notweg am PC hebt auf', () => {
    const p = pc();
    p.order(`${NAME} trennen 1`);
    spawnSync('rm', [join(p.d, 'table')]); // Neustart: nftables ist leer
    p.run(['start']);
    expect(p.cut()).toBe(true);
    expect(p.run(['verbinden']).stdout).toContain('wieder mit dem Netz verbunden');
    expect([p.cut(), p.report()]).toEqual([false, ['verbunden-1']]);
  });

  it('trennt nicht, wenn Wazuh nicht auffindbar ist oder die Sperre scheitert, und meldet es', () => {
    for (const p of [pc({ address: '' }), pc({ nftFails: true })]) {
      p.order(`${NAME} trennen 1`);
      expect([p.cut(), p.report()]).toEqual([false, ['fehler-1']]);
    }
  });

  it('sperrt eine fremde Adresse für eine Stunde, nie Wazuh, den Router oder den PC selbst', () => {
    const p = pc();
    expect(p.order(`${NAME} sperren 203.0.113.9`).status).toBe(0);
    expect(p.file('nft')).toContain('203.0.113.9 timeout 1h');
    for (const a of ['198.51.100.7', '192.168.1.1', '192.168.1.20', '127.0.0.1', 'alle']) expect(p.order(`${NAME} sperren ${a}`).status, a).toBe(1);
    expect(p.cut()).toBe(false);
  });
});

describe('cmx-geraet-aufnahme', () => {
  const s = readFileSync('deploy/hosting/cmx-geraet-aufnahme', 'utf8');
  it('bricht auf Servern ab, bevor etwas installiert oder der Link verbraucht wird', () => {
    const start = s.indexOf('$url/start');
    for (const x of ['/opt/cmx-one', '/srv/cmx', '/etc/cmx/beszel-agent.env', 'display-manager.service']) expect(s.indexOf(x), x).toBeGreaterThan(0);
    for (const x of ['/srv/cmx', 'display-manager.service']) expect(s.indexOf(x)).toBeLessThan(Math.min(start, s.indexOf('apt-get install')));
  });
});
