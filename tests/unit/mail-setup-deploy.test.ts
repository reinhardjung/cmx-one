import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Standard-Konten des Mailservers (24.12.2026): deploy/services/mail/stalwart.py setup gegen eine Nachbildung der
 * Verwaltung von Stalwart. postmaster@ und abuse@ kommen immer an, ein zweiter Lauf ändert nichts.
 */
const PY = `
import io, json, sys
from contextlib import redirect_stdout
sys.path.insert(0, sys.argv[1])
import stalwart as s
mails, start = json.loads(sys.argv[2]), json.loads(sys.argv[3])
acc = {str(i): a for i, a in enumerate([{'name': 'admin', 'aliases': {}}, *start])}
sets = []
class Fake:
    def call(self, method, args):
        if method == 'x:Account/set':
            sets.append(args)
            for u in (args.get('create') or {}).values():
                used = {n for a in acc.values() for n in [a['name'], *[x['name'] for x in a['aliases'].values()]]}
                if used & {u['name'], *[x['name'] for x in u['aliases'].values()]}:
                    raise s.JmapError('primaryKeyViolation')
                acc[str(len(acc))] = {'name': u['name'], 'aliases': u['aliases'], 'secret': u['credentials']['0']['secret']}
            for i, u in (args.get('update') or {}).items(): acc[i].update(u)
        if method == 'x:Domain/get': return {'list': [{'dnsZoneFile': ''}]}
        return {}
    def all(self, obj, props):
        if obj == 'Domain': return [{'id': 'd1', 'name': 'firma.test'}]
        if obj == 'Account': return [{'id': i, 'name': a['name'], 'aliases': a['aliases']} for i, a in acc.items()]
        return []
s.write('stalwart_admin_user', 'admin@firma.test'); s.write('stalwart_admin_password', 'verwaltung-geheim-1')
s.bootstrap = lambda: True
s.admin = lambda: Fake()
s.sync_cert = lambda j: False
s.compose = s.sh = lambda *a, **k: None
s.wait_http = lambda *a: True
runs = []
for m in mails:
    s.E['CMX_ADMIN_EMAIL'] = m
    n = len(sets)
    with redirect_stdout(io.StringIO()): rc = s.setup()
    runs.append({'rc': rc, 'changes': len(sets) - n})
print(json.dumps({'runs': runs, 'accounts': {a['name']: sorted(x['name'] for x in a['aliases'].values()) for a in acc.values()},
  'cmxPasswordOk': next(a.get('secret') for a in acc.values() if a['name'] == 'cmx') == s.read('stalwart_cmx_password'),
  'adopt': sorted(json.loads(s.read('stalwart_provision.json'))['adopt'])}))
`;

function setup(mails: string[], start: { name: string; aliases: Record<string, { name: string; domainId: string }> }[] = []) {
  const dir = mkdtempSync(join(tmpdir(), 'cmx-mail-setup-'));
  writeFileSync(join(dir, '.env'), 'CMX_BASE_DOMAIN=firma.test\n');
  return JSON.parse(execFileSync('python3', ['-B', '-c', PY, resolve('deploy/services/mail'), JSON.stringify(mails), JSON.stringify(start)], { cwd: dir, encoding: 'utf8' })) as {
    runs: { rc: number; changes: number }[];
    accounts: Record<string, string[]>;
    cmxPasswordOk: boolean;
    adopt: string[];
  };
}

describe('Standard-Konten des Mailservers', () => {
  it('Neuinstallation: Administrator mit postmaster@ und abuse@, cmx@ und newsletter@; der zweite Lauf ändert nichts', () => {
    const r = setup(['reinhard@firma.test', 'reinhard@firma.test']);
    expect(r.accounts).toEqual({ admin: [], reinhard: ['abuse', 'postmaster'], cmx: [], newsletter: [] });
    expect(r.runs[0]!.rc).toBe(0);
    expect(r.runs[1]).toEqual({ rc: 0, changes: 0 });
    expect(r.adopt).toEqual(['reinhard']);
  });

  it('Admin-E-Mail admin@: postmaster@ und abuse@ kommen beim Administratorkonto an', () => {
    const r = setup(['admin@firma.test', 'admin@firma.test']);
    expect(r.accounts).toEqual({ admin: ['abuse', 'postmaster'], cmx: [], newsletter: [] });
    expect(r.runs[1]).toEqual({ rc: 0, changes: 0 });
  });

  it.each(['cmx', 'newsletter', 'postmaster', 'abuse'])('Admin-E-Mail %s@: Systemkonten bleiben brauchbar', (name) => {
    const r = setup([`${name}@firma.test`, `${name}@firma.test`]);
    expect(r.accounts).toEqual({ admin: ['abuse', 'postmaster'], cmx: [], newsletter: [] });
    expect(r.cmxPasswordOk).toBe(true);
    expect(r.adopt).toEqual([]);
    expect(r.runs.map((x) => x.rc)).toEqual([0, 0]);
  });

  it('geänderte Admin-E-Mail: der Lauf scheitert nicht, postmaster@ bleibt, wo es ist', () => {
    const r = setup(['reinhard@firma.test', 'ricco@firma.test']);
    expect(r.runs.map((x) => x.rc)).toEqual([0, 0]);
    expect(r.accounts.reinhard).toEqual(['abuse', 'postmaster']);
  });

  it('vorhandene Aliase bleiben, nur das Fehlende kommt dazu', () => {
    const r = setup(['reinhard@firma.test'], [{ name: 'reinhard', aliases: { '0': { name: 'info', domainId: 'd1' }, '1': { name: 'abuse', domainId: 'd1' } } }]);
    expect(r.accounts.reinhard).toEqual(['abuse', 'info', 'postmaster']);
  });

  it('Abbruch zwischen Einrichtung und Neustart: der nächste Lauf holt den Neustart nach', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cmx-mail-setup-'));
    writeFileSync(join(dir, '.env'), 'CMX_BASE_DOMAIN=firma.test\n');
    const py = `
import sys
sys.path.insert(0, sys.argv[1])
import stalwart as s
s.write('stalwart_admin_user', 'admin@firma.test'); s.write('stalwart_admin_password', 'x'); s.write('stalwart.env', 'STALWART_RECOVERY_ADMIN=admin:x'); s.write('stalwart_restart_open', '1')
calls = []
s.compose = lambda *a, **k: calls.append(s.read('stalwart.env'))
s.wait_http = lambda *a: True
print(s.bootstrap(), s.bootstrap(), calls)
`;
    expect(execFileSync('python3', ['-B', '-c', py, resolve('deploy/services/mail')], { cwd: dir, encoding: 'utf8' }).trim()).toBe("True True ['']");
  });

  it('services/setup.sh behält die Admin-E-Mail der ersten Einrichtung (Konten in Beszel und FleetDM lauten darauf)', () => {
    const text = readFileSync('deploy/services/setup.sh', 'utf8');
    const line = text.match(/^ADMIN_EMAIL="\$\{CMX_ADMIN_EMAIL.*$/m)![0];
    const run = (env: Record<string, string>) => execFileSync('bash', ['-c', `ADMIN_EMAIL=neu@firma.test\n${line}\nprintf %s "$ADMIN_EMAIL"`], { env: { PATH: process.env.PATH!, ...env }, encoding: 'utf8' });
    expect(run({})).toBe('neu@firma.test');
    expect(run({ CMX_ADMIN_EMAIL: 'erste@firma.test' })).toBe('erste@firma.test');
    expect(text.indexOf(line)).toBeLessThan(text.indexOf('set_env CMX_ADMIN_EMAIL "$ADMIN_EMAIL"'));
  });
});
