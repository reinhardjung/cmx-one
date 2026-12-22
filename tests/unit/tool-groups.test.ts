import { readFileSync } from 'node:fs';
import { INTEGRATION_SERVICES, TOOL_GROUPS, type ExternalServiceStatus } from '@cmx/contracts';
import { describe, expect, it } from 'vitest';
import { toolGroupsFrom } from '../../apps/server/src/auth/oidc';
import { visibleFor } from '../../apps/server/src/platform/footer-services';

/** Gruppe je Tool (Regel 97) */
const item = (key: string, state: ExternalServiceStatus['state'] = 'connected'): ExternalServiceStatus =>
  ({ ...INTEGRATION_SERVICES.find((s) => s.key === key)!, url: `https://${key}.example.ch`, state, detail: '' }) as ExternalServiceStatus;
const all = INTEGRATION_SERVICES.map((s) => item(s.key));

describe('Gruppe je Tool (Regel 97)', () => {
  it('deploy/tool-groups.txt nennt dieselben Gruppen wie TOOL_GROUPS, jede mit Anzeigename und Client', () => {
    const lines = readFileSync('deploy/tool-groups.txt', 'utf8').split('\n').filter((l) => l.trim() && !l.startsWith('#'));
    const rows = lines.map((l) => l.split('|'));
    expect(rows.every((r) => r.length === 3 && r[1].startsWith('Tool: ') && /^(cmx-apps|cmx-patchmon|cmx-newsletter|cmx-termix|-)$/.test(r[2]))).toBe(true);
    expect(rows.map((r) => r[0]).sort()).toEqual(Object.values(TOOL_GROUPS).sort());
    // jedes Tool der Fusszeile ausser Webmail hat eine Gruppe
    expect(Object.keys(TOOL_GROUPS).sort()).toEqual(INTEGRATION_SERVICES.map((s) => s.key).filter((k) => k !== 'webmail').sort());
  });

  it('merkt nur bekannte Tool-Gruppen aus dem Claim', () => {
    expect(toolGroupsFrom(['cmx_member', 'cmx_tool_uptime', 'cmx_tool_mail', 'cmx_tool_uptime', 'cmx_tool_fremd', 3])).toEqual(['cmx_tool_mail', 'cmx_tool_uptime']);
    expect(toolGroupsFrom(undefined)).toEqual([]);
    expect(toolGroupsFrom('cmx_tool_uptime')).toEqual([]);
  });

  it('Administration sieht alles, auch nicht installierte Tools', () => {
    const withGrey = [...all, item('video', 'not_installed')];
    expect(visibleFor(withGrey, 'admin', [])).toBe(withGrey);
  });

  it('ohne Tool-Gruppe sieht man kein Tool', () => {
    expect(visibleFor(all, 'member', [])).toEqual([]);
    expect(visibleFor(all, 'readonly', ['cmx_member'])).toEqual([]);
  });

  it('mit Gruppe nur die eigenen, installierten Tools; Webmail kommt mit Mail', () => {
    const items = all.map((s) => (s.key === 'video' ? { ...s, state: 'not_installed' as const } : s));
    const keys = (g: string[]) => visibleFor(items, 'member', g).map((s) => s.key);
    expect(keys(['cmx_tool_uptime'])).toEqual(['uptime']);
    expect(keys(['cmx_tool_mail', 'cmx_tool_newsletter'])).toEqual(['mail', 'webmail', 'newsletter']);
    expect(keys(['cmx_tool_video'])).toEqual([]);
    expect(keys(['cmx_admin'])).toEqual([]);
  });
});
