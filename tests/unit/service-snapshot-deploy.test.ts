/**
 * Dienst-Überwachung (26.12.2026): Der Stand aller Zusatzdienste kommt aus einer einzigen Abfrage statt einer je Dienst.
 * Ausfälle müssen dabei gleich gemeldet werden. Datenbanken: beim Start schnell geprüft, im Betrieb alle 30 Sekunden.
 */
import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const DEPLOY = resolve(__dirname, '../../deploy');
type Container = { Service: string; State: string; Health?: string };

/** snapshot() mit nachgestelltem „compose“; batchFails: die Sammelabfrage liefert nichts */
function snapshot(list: Container[], batchFails = false) {
  const dir = mkdtempSync(join(tmpdir(), 'cmx-snapshot-'));
  for (const f of ['update-services.py', 'registry_versions.py']) cpSync(join(DEPLOY, f), join(dir, f));
  mkdirSync(join(dir, 'update'));
  const out = execFileSync('python3', ['-c', `
import importlib.util as u, json, sys, types
s = u.spec_from_file_location('us', 'update-services.py'); m = u.module_from_spec(s); s.loader.exec_module(m)
L, fails = json.loads(sys.argv[1]); calls = []
img = lambda *n: [{'service': x, 'env': 'E_' + x} for x in n]
m.catalog = lambda: {k: {'key': k, 'label': k, 'images': i} for k, i in {'git': img('forgejo'), 'mail': img('stalwart'), 'wazuh': img('manager', 'indexer'), 'fehlt': img('nicht-da')}.items()}
m.compose_defaults = lambda: {}
m.compose_config = lambda: {'services': {x: {'image': x + ':1'} for x in ('forgejo', 'stalwart', 'manager', 'indexer', 'db')}}
def compose(*a, **k):
    svcs = a[4:]; calls.append(svcs)
    hit = [] if fails and len(svcs) > 2 else [c for c in L if c['Service'] in svcs]
    return types.SimpleNamespace(stdout='\\n'.join(json.dumps(c) for c in hit), returncode=0)
m.compose = compose
m.snapshot()
print(json.dumps({'calls': len(calls), 'health': {x['key']: x['health'] for x in json.load(open('update/services.json'))['services']}}))`,
    JSON.stringify([list, batchFails])], { cwd: dir, encoding: 'utf8' });
  return JSON.parse(out) as { calls: number; health: Record<string, string> };
}
const up = (Service: string, Health = 'healthy'): Container => ({ Service, State: 'running', Health });
const ALL = [up('forgejo'), up('stalwart'), up('manager', ''), up('indexer', '')];

describe('Stand der Dienste (update-watch)', () => {
  it('fragt alle Dienste mit einer Abfrage ab', () => {
    expect(snapshot(ALL)).toEqual({ calls: 1, health: { git: 'healthy', mail: 'healthy', wazuh: 'healthy' } });
  });

  it('meldet Absturz, ungesund und fehlende Container je Dienst', () => {
    const { health } = snapshot([{ Service: 'forgejo', State: 'restarting' }, up('stalwart', 'unhealthy'), up('manager', '')]);
    expect(health).toEqual({ git: 'crashed', mail: 'starting', wazuh: 'stopped' });
  });

  it('fragt einzeln nach, wenn die Sammelabfrage scheitert', () => {
    expect(snapshot(ALL, true)).toEqual({ calls: 4, health: { git: 'healthy', mail: 'healthy', wazuh: 'healthy' } });
  });
});

describe('Gesundheitsprüfung der Datenbanken', () => {
  it.each([['compose.yaml', 1], ['services/fleet/compose.yaml', 1], ['services/newsletter/compose.yaml', 1], ['services/patchmon/compose.yaml', 2]])(
    '%s: Start alle 5 s, Betrieb alle 30 s', (file, count) => {
      const text = readFileSync(join(DEPLOY, file), 'utf8');
      expect(text).not.toMatch(/^\s+interval: 5s/m);
      expect(text.match(/interval: 30s\n\s+timeout: 5s\n\s+retries: \d\n\s+start_period: (150|200)s\n\s+start_interval: 5s/g)).toHaveLength(count);
    });
});
