/**
 * Wöchentliche Prüfung (Reiny 22.12.2026): scripts/bump-service-versions.py hebt kleine Updates der Zusatzdienste als
 * getestete Vorgabe an (für einen Pull Request), nie Hauptversionen; fester Digest wird mitgezogen, ersetzte Digests
 * ohne Versionsnummer kommen in „superseded“, Begleit-Abbilder (fleetctl) und andere Fundstellen ziehen mit.
 */
import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const REPO = resolve(__dirname, '../..');
const d = (c: string) => `sha256:${c.repeat(64)}`;

const COMPOSE = `services:
  mirotalk: { image: "\${CMX_MEET_IMAGE:-mirotalk/sfu@${d('a')}}" }
  termix: { image: "\${CMX_TERMIX_IMAGE:-ghcr.io/termix-ssh/termix:26.12.2@${d('1')}}" }
  manager: { image: "\${CMX_WAZUH_MANAGER_IMAGE:-wazuh/wazuh-manager:5.0.0}" }
  indexer: { image: "\${CMX_WAZUH_INDEXER_IMAGE:-wazuh/wazuh-indexer:5.0.0}" }
  dashboard: { image: "\${CMX_WAZUH_DASHBOARD_IMAGE:-wazuh/wazuh-dashboard:5.0.0}" }
  ollama: { image: "\${CMX_OLLAMA_IMAGE:-ollama/ollama:0.40.25}" }
  fleet: { image: "\${CMX_FLEET_IMAGE:-fleetdm/fleet:v5.0.1}" }
  pocket-id: { image: "\${CMX_POCKETID_IMAGE:-pocketid/pocket-id:v3.3.0}" }
  gate: { image: "\${CMX_GATE_IMAGE:-quay.io/oauth2-proxy/oauth2-proxy:v7.15.6}" }
`;
const TAGS: Record<string, [string, string | null][]> = {
  'mirotalk/sfu': [['latest', d('b')]],
  'ghcr.io/termix-ssh/termix': [['26.12.3', null], ['27.1.0', null]],
  'wazuh/wazuh-manager': [['5.0.1', null]],
  'wazuh/wazuh-indexer': [['5.0.1', null]],
  'wazuh/wazuh-dashboard': [['5.0.0', null]], // 5.0.1 fehlt noch → Wazuh bleibt
  'ollama/ollama': [['0.40.26', null], ['0.41.0', null]], // 0.x: nur letzte Stelle
  'fleetdm/fleet': [['v5.0.2', null], ['v5.1.0', null], ['v6.0.0', null]],
  'fleetdm/fleetctl': [['v5.1.0', null]],
  'pocketid/pocket-id': [['v3.3.0', null], ['v4.0.0', null]], // nur Hauptversion
};

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'cmx-bump-'));
  const dep = join(dir, 'deploy');
  mkdirSync(join(dep, 'services', 'fleet'), { recursive: true });
  mkdirSync(join(dir, 'scripts'));
  for (const f of ['registry_versions.py', 'update-catalog.json']) cpSync(join(REPO, 'deploy', f), join(dep, f));
  cpSync(join(REPO, 'scripts', 'bump-service-versions.py'), join(dir, 'scripts', 'bump-service-versions.py'));
  writeFileSync(join(dep, 'compose.yaml'), COMPOSE);
  writeFileSync(join(dep, 'services', 'fleet', 'bootstrap.sh'), 'IMG=fleetdm/fleetctl:v5.0.1\n');
  writeFileSync(join(dir, 'scripts', 'pocketid-test.sh'), 'IMAGE=ollama/ollama:0.40.25\nX=ollama/ollama:0.40.250\n');
  const out = execFileSync('python3', ['-c', `
import json, runpy, sys
sys.path.insert(0, 'deploy')
import registry_versions as r
T = json.loads(sys.argv[1])
def tags(repo):
    if repo not in T: raise OSError('Registry nicht erreichbar')
    return T[repo]
r.tags = tags
r.digest = lambda repo, tag: 'sha256:' + '2' * 64
sys.argv = ['bump', '--json', 'changes.json', '--md', 'body.md']
runpy.run_path('scripts/bump-service-versions.py', run_name='__main__')`, JSON.stringify(TAGS)], { cwd: dir, encoding: 'utf8' });
  const read = (f: string) => readFileSync(join(dir, f), 'utf8');
  return { out, read, changes: JSON.parse(read('changes.json')) as { env: string; new: string }[] };
}

describe('bump-service-versions.py (wöchentliche Prüfung)', () => {
  it('hebt kleine Updates an, nie Hauptversionen', () => {
    const { read, changes } = setup();
    const compose = read('deploy/compose.yaml');
    expect(compose).toContain(`\${CMX_MEET_IMAGE:-mirotalk/sfu@${d('b')}}`);
    expect(compose).toContain(`\${CMX_TERMIX_IMAGE:-ghcr.io/termix-ssh/termix:26.12.3@${d('2')}}`);
    expect(compose).toContain('${CMX_OLLAMA_IMAGE:-ollama/ollama:0.40.26}');
    expect(compose).toContain('${CMX_FLEET_IMAGE:-fleetdm/fleet:v5.1.0}');
    expect(compose).toContain('${CMX_POCKETID_IMAGE:-pocketid/pocket-id:v3.3.0}');
    expect(compose).toContain('wazuh/wazuh-manager:5.0.0}');
    expect(compose).toContain('oauth2-proxy:v7.15.6}');
    expect(changes.map((c) => c.env).sort()).toEqual(['CMX_FLEET_IMAGE', 'CMX_MEET_IMAGE', 'CMX_OLLAMA_IMAGE', 'CMX_TERMIX_IMAGE']);
  });

  it('zieht Begleit-Abbilder und Fundstellen mit, ersetzter Digest kommt in superseded', () => {
    const { read, out } = setup();
    expect(read('deploy/services/fleet/bootstrap.sh')).toBe('IMG=fleetdm/fleetctl:v5.1.0\n');
    expect(read('scripts/pocketid-test.sh')).toBe('IMAGE=ollama/ollama:0.40.26\nX=ollama/ollama:0.40.250\n');
    const meet = JSON.parse(read('deploy/update-catalog.json')).services.find((s: { key: string }) => s.key === 'meet');
    expect(meet.superseded).toContain(`mirotalk/sfu@${d('a')}`);
    expect(out).toContain('| Wazuh | nicht angehoben: Abbilder haben verschiedene neue Versionen |');
    expect(out).toContain('Schranke (oauth2-proxy) | nicht angehoben');
  });
});
