import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, chmodSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error Termix-Plugin ohne Typen
import { portsScript, validatePorts } from '../../deploy/termix-plugin/backend.mjs';
import { probePorts, publicHost } from '../../apps/server/src/hostsec/ports';

/** deploy/hosting/cmx-ports (Regel 179) ohne root mit Ersatzbefehlen; Regelzeilen wie von ufw 0.36.2 ausgegeben */
const SRC = 'deploy/hosting/cmx-ports';
function box(x: { rules?: string[]; active?: boolean; ss?: string; docker?: string; udp?: string; wt0?: boolean; added?: string; noTimer?: boolean }) {
  const d = mkdtempSync(join(tmpdir(), 'cmx-ports-'));
  mkdirSync(join(d, 'bin'));
  const put = (n: string, body: string) => {
    writeFileSync(join(d, 'bin', n), `#!/bin/bash\n${body}\n`);
    chmodSync(join(d, 'bin', n), 0o755);
  };
  writeFileSync(join(d, 'status'), x.active === false ? 'Status: inactive\n' : ['Status: active', 'Default: deny (incoming), allow (outgoing), disabled (routed)', '', 'To                         Action      From', '--                         ------      ----', ...(x.rules ?? []), ''].join('\n'));
  writeFileSync(join(d, 'added'), x.added ?? '');
  put('ufw', `echo "ufw $*" >> ${d}/calls; case "$*" in "status verbose"|status) cat ${d}/status ;; "show added") cat ${d}/added ;; esac`);
  put('ss', `case "$1" in *u*) printf '%s\\n' ${JSON.stringify(x.udp ?? '')} ;; *) printf '%s\\n' ${JSON.stringify(x.ss ?? '')} ;; esac`);
  put('docker', `[ "$1" = ps ] && printf '%b\\n' ${JSON.stringify(x.docker ?? '')}; exit 0`);
  put('sshd', "echo 'port 22'");
  put('iptables', `echo "iptables $*" >> ${d}/calls; [ "$2" = -C ] && exit 1; exit 0`);
  put('ip6tables', 'exit 0');
  put('ip', `[ "$2" = link ] && exit ${x.wt0 ? 0 : 1}; echo 'default via 203.0.113.1 dev eth0 proto static'`);
  put('nft', 'exit 0');
  put('systemctl', `echo "systemctl $*" >> ${d}/calls`);
  put('systemd-run', `echo "systemd-run $*" >> ${d}/calls; exit ${x.noTimer ? 1 : 0}`);
  const run = (...args: string[]) => {
    const r = spawnSync('python3', ['-I', SRC, ...args], { encoding: 'utf8', env: { PATH: `${d}/bin:${process.env.PATH}`, CMX_PORTS_STATE: join(d, 'state.json'), CMX_PORTS_UNIT: join(d, 'zu.service') } });
    return JSON.parse(r.stdout) as Record<string, unknown>;
  };
  const changes = () => readFileSync(join(d, 'calls'), 'utf8').split('\n').filter((l) => l && !/^ufw (status|show|version)|is-active|^iptables (-S|-w -C)/.test(l));
  return { run, changes };
}
const rule = (to: string, action = 'ALLOW IN', from = 'Anywhere') => `${to.padEnd(27)}${action.padEnd(12)}${from}`;
const WEB = [rule('80,443/tcp (Nginx Full)'), rule('443/udp')];

describe('cmx-ports', () => {
  it('trägt nur Fehlendes nach und lässt bewusste Regeln stehen', () => {
    const b = box({ rules: [rule('22/tcp on wt0'), rule('80/tcp', 'DENY IN'), rule('443/udp', 'ALLOW IN', '203.0.113.0/24'), rule('443/tcp (v6)', 'ALLOW IN', 'Anywhere (v6)')] });
    expect(b.run('keep', 'hosting')).toMatchObject({ fw: 'active', blocked: ['80/tcp'], opened: [{ port: '443/tcp' }] });
    expect(b.changes()).toEqual(['ufw allow 443/tcp comment CMX One']);
  });
  it('fehlt der SSH-Zugang ganz, wird er zuerst geöffnet', () => {
    const b = box({ rules: WEB });
    b.run('keep', 'hosting');
    expect(b.changes()).toEqual(['ufw allow 22/tcp']);
  });
  it('schliesst etwas den Port immer wieder, hält CMX nach dreimal nicht mehr dagegen', () => {
    const b = box({ rules: [rule('22/tcp'), rule('80/tcp'), rule('443/udp')] });
    for (let i = 0; i < 3; i++) expect(b.run('keep', 'hosting').blocked).toEqual([]);
    expect(b.run('keep', 'hosting').blocked).toEqual(['443/tcp']);
    expect(b.changes()).toHaveLength(3);
  });
  it('CMX-Server: Ports der eigenen Container sind nötig, fremde Container und offene Programme unbekannt', () => {
    const b = box({
      rules: [rule('22/tcp'), ...WEB, rule('8099')],
      docker: 'mail\\tcmx-one\\t0.0.0.0:25->25/tcp, [::]:25->25/tcp, 127.0.0.1:18080->8080/tcp\nmeet\\tcmx-one\\t0.0.0.0:40000-40100->40000-40100/udp\nfremd\\tandere\\t0.0.0.0:9000->9000/tcp',
      ss: 'LISTEN 0 5 0.0.0.0:8099 0.0.0.0:* users:(("python3",pid=1,fd=3))\nLISTEN 0 5 0.0.0.0:3306 0.0.0.0:* users:(("mysqld",pid=2,fd=3))\nLISTEN 0 5 127.0.0.1:8098 0.0.0.0:* users:(("x",pid=3,fd=3))',
    });
    const r = b.run('keep', 'cmx');
    expect(r.need).toEqual(['80/tcp', '443/tcp', '443/udp', '25/tcp', '40000-40100/udp']);
    expect(r.extra).toEqual([{ port: '9000/tcp', by: 'fremd' }, { port: '8099/tcp', by: 'python3' }]);
    // Docker öffnet selbst: Regel ergänzen, aber nicht als Reparatur melden
    expect(r.opened).toEqual([]);
    expect(b.changes()).toEqual(['ufw allow 25/tcp comment CMX One', 'ufw allow 40000:40100/udp comment CMX One']);
  });
  it('schliesst nur Genanntes, nie SSH oder nötige Ports, auch bei Docker, und öffnet es wieder', () => {
    const b = box({
      rules: [rule('22/tcp'), ...WEB, rule('8099')],
      docker: 'fremd\\tandere\\t0.0.0.0:9000->80/tcp',
      ss: 'LISTEN 0 5 0.0.0.0:8099 0.0.0.0:* users:(("python3",pid=1,fd=3))',
    });
    expect(b.run('keep', 'hosting', '--close=22/tcp,443/tcp,1-65535/tcp,x').shut).toEqual([]);
    expect(b.changes()).toEqual([]);
    expect(b.run('keep', 'hosting', '--close=8099/tcp,9000/tcp')).toMatchObject({ shut: ['8099/tcp', '9000/tcp'], failed: [] });
    const c = b.changes();
    expect(c[0]).toBe('ufw prepend deny in on eth0 to any port 8099 proto tcp comment CMX One');
    expect(c[1]).toMatch(/^iptables -w -I DOCKER-USER -i eth0 -p tcp .*--ctorigdstport 9000:9000 .*-j DROP$/);
    expect(c.at(-1)).toBe('systemctl enable zu.service');
    expect(b.run('keep', 'hosting', '--close=').shut).toEqual([]);
    expect(b.changes().slice(c.length)).toEqual(['ufw delete deny in on eth0 to any port 8099 proto tcp', expect.stringMatching(/^iptables -w -D DOCKER-USER .*9000:9000/), 'systemctl disable zu.service', 'systemctl daemon-reload']);
  });
  it('NetBird: App (auch WireGuard im Kernel) und eigener NetBird-Server werden nie gemeldet oder geschlossen', () => {
    const wg = (x: string) => `UNCONN 0 0 0.0.0.0:51820 0.0.0.0:* ${x}`;
    const rules = [rule('22/tcp'), ...WEB, rule('51820/udp')];
    for (const b of [box({ rules, udp: wg('users:(("netbird",pid=1,fd=3))') }), box({ rules, udp: wg(''), wt0: true }), box({ rules, docker: 'netbird-server\\tvpn\\t0.0.0.0:3478->3478/udp, 0.0.0.0:51820->51820/udp' })]) {
      for (const mode of [['keep', 'hosting'], ['look']]) expect(b.run(...mode, '--close=51820/udp,3478/udp')).toMatchObject({ extra: [], shut: [] });
      expect(b.changes()).toEqual([]);
    }
    // ohne NetBird ist derselbe Port unbekannt
    expect(box({ rules, udp: wg('') }).run('keep', 'hosting').extra).toEqual([{ port: '51820/udp', by: '' }]);
  });
  it('ausgeschaltete Firewall und fremde Server bleiben unberührt', () => {
    const off = box({ active: false });
    expect(off.run('keep', 'hosting').fw).toBe('inactive');
    const other = box({ rules: [] });
    expect(other.run('look')).toMatchObject({ fw: 'active', need: [], extra: [] });
    for (const b of [off, other]) expect(b.changes()).toEqual([]);
  });
  it('Einschalten: SSH und heute Erreichbares zuerst, vorher die Rückfalluhr; ohne sie passiert nichts', () => {
    const ss = 'LISTEN 0 5 0.0.0.0:8099 0.0.0.0:* users:(("app",pid=1,fd=3))';
    const b = box({ active: false, ss });
    expect(b.run('enable', 'other', '--ssh=1.1.1.1 1 2.2.2.2 2222').error).toBeNull();
    const c = b.changes();
    expect(c.findIndex((x) => x.startsWith('systemd-run'))).toBeLessThan(c.indexOf('ufw default deny incoming'));
    expect(c.slice(-4)).toEqual(['ufw allow 22/tcp', 'ufw allow 2222/tcp', 'ufw allow 8099/tcp', 'ufw --force enable']);
    // dieselbe Verbindung bestätigt nichts
    expect(b.run('confirm', '--ssh=1.1.1.1 1 2.2.2.2 2222').error).toMatch(/neue Verbindung/);
    const no = box({ active: false, ss, noTimer: true });
    expect(no.run('enable', 'other').error).toMatch(/Nichts geändert/);
    expect(no.changes().some((x) => x.startsWith('ufw'))).toBe(false);
    const locked = box({ active: false, ss, added: 'ufw deny 22/tcp\n' });
    expect(locked.run('enable', 'other').error).toMatch(/sperrt den SSH-Zugang/);
  });
});

describe('Übergabe an den Server', () => {
  const p = { installation: 'x', host_id: 1, fingerprint: null, script: '#!/usr/bin/env python3\n' };
  it('nimmt nur feste Modi und geprüfte Adressen an', () => {
    expect(portsScript(validatePorts({ ...p, mode: 'keep hosting', probe: 'one.beispiel.ch:80,443' }))).toContain("python3 -I - keep hosting \"--ssh=${SSH_CONNECTION:-}\" '--probe=one.beispiel.ch:80,443'");
    for (const bad of [{ mode: 'keep cmx' }, { mode: 'look; id' }, { mode: 'look', probe: 'a.ch:80' }, { mode: 'keep hosting', probe: "a.ch:80'; id" }, { mode: 'look', script: 'id' }, { mode: 'look', close: ['80; id'] }, { mode: 'confirm', close: [] }]) expect(() => validatePorts({ ...p, ...bad })).toThrow();
  });
  it('prüft nur öffentliche Adressen', () => {
    expect([publicHost('203.0.113.5', 'x'), publicHost('100.64.0.5', 'a.ch'), publicHost('10.0.0.1', 'a.ch'), publicHost(null, 'Web.Beispiel.ch'), publicHost(null, 'localhost')]).toEqual(['203.0.113.5', null, null, 'web.beispiel.ch', null]);
    expect(probePorts(['80/tcp', '443/udp', '25/tcp', '40000-40100/tcp', '993/tcp'])).toEqual([80, 993]);
  });
});
