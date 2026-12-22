/**
 * Neuinstallation (22.12.2026): update-services.py newest wählt je Zusatzdienst das neueste kleine Update, fällt bei
 * Fehlern auf die getestete Vorgabe zurück und align lässt später die Vorgabe eines neuen CMX-Release gelten.
 */
import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const DEPLOY = resolve(__dirname, '../../deploy');
const d = (c: string) => `sha256:${c.repeat(64)}`;

const COMPOSE = `services:
  mirotalk: { image: "\${CMX_MEET_IMAGE:-mirotalk/sfu@${d('a')}}" }
  forgejo: { image: "\${CMX_FORGEJO_IMAGE:-data.forgejo.org/forgejo/forgejo:17.0.4}" }
  frigate: { image: "\${CMX_FRIGATE_IMAGE:-ghcr.io/blakeblackshear/frigate:0.18.4}" }
  manager: { image: "\${CMX_WAZUH_MANAGER_IMAGE:-wazuh/wazuh-manager:5.0.0}" }
  indexer: { image: "\${CMX_WAZUH_INDEXER_IMAGE:-wazuh/wazuh-indexer:5.0.0}" }
  dashboard: { image: "\${CMX_WAZUH_DASHBOARD_IMAGE:-wazuh/wazuh-dashboard:5.0.0}" }
  ollama: { image: "\${CMX_OLLAMA_IMAGE:-ollama/ollama:0.40.25}" }
  gate: { image: "\${CMX_GATE_IMAGE:-quay.io/oauth2-proxy/oauth2-proxy:v7.15.6}" }
  webmail: { image: "\${CMX_WEBMAIL_IMAGE:-ghcr.io/bulwarkmail/webmail:1.24.0}" }
`;
const TAGS = {
  'mirotalk/sfu': [['latest', d('b')]],
  'data.forgejo.org/forgejo/forgejo': [['17', null], ['17.0.4', null], ['17.0.10', null], ['17.0.9', null], ['18.0.0', null], ['17.1.0-rc1', null]],
  'ghcr.io/blakeblackshear/frigate': [['0.18.5', null], ['0.19.0', null]],
  'wazuh/wazuh-manager': [['5.0.1', null], ['5.1.0', null]],
  'wazuh/wazuh-indexer': [['5.0.1', null]],
  'wazuh/wazuh-dashboard': [['5.0.0', null]], // 5.0.1 fehlt noch → alle drei bleiben
  'ollama/ollama': [['0.40.25', null]],
  'quay.io/oauth2-proxy/oauth2-proxy': [['v7.15.7', null]], // nicht ladbar
};

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'cmx-newest-'));
  for (const f of ['update-services.py', 'registry_versions.py', 'update-catalog.json']) cpSync(join(DEPLOY, f), join(dir, f));
  mkdirSync(join(dir, 'services'));
  mkdirSync(join(dir, 'update'));
  writeFileSync(join(dir, 'compose.yaml'), COMPOSE);
  writeFileSync(join(dir, '.env'), 'CMX_VERSION=1.0.44\n');
  const py = (cmd: string) =>
    execFileSync('python3', ['-c', `
import importlib.util as u, json, sys
s = u.spec_from_file_location('us', 'update-services.py'); m = u.module_from_spec(s); s.loader.exec_module(m)
T = json.loads(sys.argv[1])
def tags(repo):
    if repo not in T: raise OSError('Registry nicht erreichbar')
    return T[repo]
m.registry_versions.tags = tags
m.image_available = lambda ref: 'oauth2-proxy' not in ref
sys.exit(m.${cmd}())`, JSON.stringify(TAGS)], { cwd: dir, encoding: 'utf8' });
  const env = () => readFileSync(join(dir, '.env'), 'utf8');
  return { dir, py, env };
}

describe('update-services.py newest (Neuinstallation)', () => {
  it('nimmt kleine Updates, nie Hauptversionen; Fehler lassen die getestete Vorgabe', () => {
    const { py, env } = setup();
    const out = py('newest');
    expect(env()).toContain(`CMX_MEET_IMAGE=mirotalk/sfu@${d('b')}\n`);
    expect(env()).toContain('CMX_FORGEJO_IMAGE=data.forgejo.org/forgejo/forgejo:17.0.10\n');
    expect(env()).toContain('CMX_FRIGATE_IMAGE=ghcr.io/blakeblackshear/frigate:0.18.5\n');
    for (const k of ['WAZUH', 'OLLAMA', 'GATE', 'WEBMAIL']) expect(env()).not.toContain(`CMX_${k}`);
    expect(out).toContain('Bulwark (Webmail): getestete Version bleibt');
  });

  it('align: neue CMX-Vorgabe ersetzt den gewählten MiroTalk-Stand, unveränderte nicht', () => {
    const { dir, py, env } = setup();
    py('newest');
    py('align');
    expect(env()).toContain('CMX_MEET_IMAGE=');
    writeFileSync(join(dir, 'compose.yaml'), COMPOSE.replace(d('a'), d('c')));
    py('align');
    expect(env()).not.toContain('CMX_MEET_IMAGE=');
    expect(env()).toContain('CMX_FORGEJO_IMAGE=');
  });
});

describe('install.sh: Neuinstallation nur mit getesteten Versionen (Regel 72, Reiny 22.12.2026)', () => {
  const install = readFileSync(resolve(__dirname, '../../install.sh'), 'utf8');

  it('ruft newest nur mit CMX_NEWEST=1 auf', () => {
    const lines = install.split('\n');
    const call = lines.findIndex((l) => l.includes('update-services.py newest'));
    expect(call).toBeGreaterThan(0);
    expect(lines[call - 1]).toMatch(/\$\{CMX_NEWEST:-0\}" == "1"/);
    expect(install).not.toMatch(/CMX_TESTED_ONLY/);
  });
});
