import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/** Gruppe je Tool (Regel 97): Betriebsteile – Schranke je Site, oauth2-proxy, NetBird-Abgleich, Skripte. */
const rows = readFileSync('deploy/tool-groups.txt', 'utf8')
  .split('\n')
  .filter((l) => l.trim() && !l.startsWith('#'))
  .map((l) => l.split('|'));
const gateGroups = rows.filter((r) => r[2] === 'cmx-apps').map((r) => r[0]);
const sites = readdirSync('deploy/services', { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => `deploy/services/${d.name}/site.caddy`)
  .filter((f) => {
    try {
      return !!readFileSync(f);
    } catch {
      return false;
    }
  });

describe('Gruppe je Tool – Betrieb (Regel 97)', () => {
  it('jede Prüfung der Schranke verlangt Administration oder eine Tool-Gruppe der Schranke', () => {
    const checks: string[] = [];
    for (const f of sites) {
      const text = readFileSync(f, 'utf8').replace(/^\s*#.*$/gm, '');
      for (const m of text.matchAll(/uri (\/oauth2\/auth\S*)/g)) checks.push(`${f} ${m[1]}`);
      for (const m of text.matchAll(/import cmx_gate (\S+)(?: (\S+))?/g)) checks.push(`${f} gate ${m[2] ?? ''}`);
    }
    expect(checks.length).toBeGreaterThanOrEqual(7);
    for (const c of checks) {
      if (c.includes('{args[1]}')) continue; // Snippet selbst
      const g = c.match(/allowed_groups=\{\$CMX_OIDC_GROUP_ADMIN\},(cmx_tool_\w+)$/)?.[1] ?? c.match(/ gate (cmx_tool_\w+)$/)?.[1];
      expect(g, c).toBeTruthy();
      expect(gateGroups, c).toContain(g);
    }
  });

  it('oauth2-proxy lässt genau Administration und die Tool-Gruppen der Schranke anmelden; Caddy kennt die Admin-Gruppe', () => {
    const compose = readFileSync('deploy/services/gate/compose.yaml', 'utf8');
    const allowed = compose.match(/OAUTH2_PROXY_ALLOWED_GROUPS: (\S+)/)![1].split(',');
    expect(allowed[0]).toBe('${CMX_OIDC_GROUP_ADMIN:-cmx_admin}');
    expect(allowed.slice(1).sort()).toEqual([...gateGroups].sort());
    expect(compose).toMatch(/web:\n {4}environment:\n(?: {6}#.*\n)* {6}CMX_OIDC_GROUP_ADMIN: \$\{CMX_OIDC_GROUP_ADMIN:-cmx_admin\}/);
  });

  it('Tool-Gruppen werden bei Installation, Update, Termix-Einrichtung und nächtlich abgeglichen', () => {
    const cmx = readFileSync('deploy/cmx.sh', 'utf8');
    expect(cmx.match(/^ {6}tool_groups \|\| true$/gm)).toHaveLength(2); // up und update
    expect(cmx).toMatch(/tool_groups \|\| true {3}# neuer Client cmx-termix/);
    expect(cmx).toMatch(/--member-lists secrets\/netbird_users\.json/);
    expect(readFileSync('deploy/services/setup.sh', 'utf8')).toMatch(/--tool-groups tool-groups\.txt --verify-admin-emails --member-lists secrets\/netbird_users\.json/);
    for (const f of ['deploy/cmx.sh', 'deploy/services/setup.sh']) execFileSync('bash', ['-n', f]);
    execFileSync('python3', ['-m', 'py_compile', 'deploy/pocket-client.py', 'deploy/services/vpn/netbird.py']);
  });

  it('NetBird: Administratoren voll, Tool-Gruppen und Unbekannte nur CMX-Server, ohne Listen wie bisher', () => {
    const out = execFileSync('python3', ['-I', 'tests/unit/py/netbird-users.py', 'deploy/services/vpn/netbird.py'], { encoding: 'utf8' });
    expect(out).toContain('alle Fälle ok');
  });
});
