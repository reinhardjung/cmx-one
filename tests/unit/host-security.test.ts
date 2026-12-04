import { describe, expect, it } from 'vitest';
import { compareVersion, hostIssues, parseCountries, versionAffected, wpPolicyIssues, DEFAULT_WP_POLICY, type HostSecurity } from '@cmx/contracts';
import { parseContainers, parseHostSecurity } from '../../apps/server/src/hostsec/parse';
// @ts-expect-error – Plugin-Modul ohne Typen
import { hostScript, validateHost, wafSnippet } from '../../deploy/termix-plugin/backend.mjs';

const base = { installation: 'x', host_id: 1, fingerprint: null };

describe('7.4 Host-Sicherheit – Regeln', () => {
  it('Richtlinie: Länder, Schweiz bei „Nur erlauben“, Ausnahmen nur exakte Pfade', () => {
    expect(wpPolicyIssues(DEFAULT_WP_POLICY)).toEqual([]);
    expect(wpPolicyIssues({ ...DEFAULT_WP_POLICY, geoMode: 'allow', geoCountries: ['DE'] }).map((e) => e.field)).toEqual(['geoCountries']);
    expect(wpPolicyIssues({ ...DEFAULT_WP_POLICY, geoMode: 'block', geoCountries: ['CN', 'cn'] }).map((e) => e.field)).toContain('geoCountries');
    expect(wpPolicyIssues({ ...DEFAULT_WP_POLICY, anomalyThreshold: 2 }).map((e) => e.field)).toEqual(['anomalyThreshold']);
    expect(wpPolicyIssues({ ...DEFAULT_WP_POLICY, exclusions: [{ ruleId: 942100, exactPath: '/wp-admin/*', reason: 'x' }] }).map((e) => e.field)).toEqual(['exclusions.0.exactPath']);
    expect(parseCountries('ch, de;at  CH')).toEqual(['CH', 'DE', 'AT']);
  });

  it('Versionsbereiche wie Wordfence (offen, inklusiv/exklusiv)', () => {
    expect(compareVersion('6.10', '6.9')).toBeGreaterThan(0);
    expect(versionAffected('2.0.5', { from: '*', fromIncl: true, to: '2.0.5', toIncl: true })).toBe(true);
    expect(versionAffected('2.0.5', { from: '*', fromIncl: true, to: '2.0.5', toIncl: false })).toBe(false);
    expect(versionAffected('1.0', { from: '1.0', fromIncl: false, to: '*', toIncl: true })).toBe(false);
    expect(versionAffected('', { from: '*', fromIncl: true, to: '*', toIncl: true })).toBe(false);
  });

  it('Plugin: WAF-Snippet nur aus geprüften Werten, Validierung lehnt Fremdes ab', () => {
    const p = validateHost({ ...base, action: 'waf_apply', domain: 'shop.example.ch', waf_mode: 'blocking', threshold: 7, geo_mode: 'block', countries: ['CN', 'RU'], exclusions: [{ rule_id: 941100, path: '/wp-json/x' }] });
    const s = wafSnippet(p) as string;
    expect(s).toContain('# cmx-geo: block:CN,RU');
    expect(s).toContain('@cmx_geo_blocked not maxmind_geolocation {');
    expect(s).toContain('deny_countries CN RU');
    expect(s).toContain('SecRuleEngine On');
    expect(s).toContain('SecAuditLog /var/log/caddy/cmx-coraza-shop.example.ch.log');
    expect(s.indexOf('ctl:ruleRemoveById=941100')).toBeLessThan(s.indexOf('Include @owasp_crs/*.conf'));
    expect(wafSnippet({ ...p, waf_mode: 'off', geo_mode: 'off', countries: [] })).not.toContain('coraza_waf');
    for (const bad of [{ domain: 'shop.example.ch; rm -rf /' }, { countries: ['C N'] }, { exclusions: [{ rule_id: 941100, path: '/a b' }] }, { threshold: 1 }, { geo_mode: 'allow', countries: [] }])
      expect(() => validateHost({ ...p, ...bad })).toThrow();
    expect(() => validateHost({ ...base, action: 'container_start', container_id: 'x', image_id: 'y', window_end: 1 })).toThrow();
    expect(() => validateHost({ ...base, action: 'shell' })).toThrow();
    const start = hostScript(validateHost({ ...base, action: 'container_start', container_id: 'a'.repeat(64), image_id: 'sha256:' + 'b'.repeat(64), window_end: 1 })) as string;
    expect(start).toContain(`docker start '${'a'.repeat(64)}'`);
    expect(start.indexOf('exit 143')).toBeLessThan(start.indexOf('docker start'));
    const apply = hostScript(p) as string;
    expect(apply).toContain('caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile');
    expect(apply).toContain('restore;');
  });

  it('Status-Auswertung: fehlende Rechte, Container nur gültige Zeilen, Handlungsbedarf', () => {
    const out = '\n@@CMX:caddy\n\n@@CMX:crowdsec_active\ninstalled\n@@CMX:crowdsec_decisions\nNOPERM\n@@CMX:wazuh_active\n\n@@CMX:firewall\nNOPERM\n@@CMX:ssh_password\n\n@@CMX:updates\n0;0\n@@CMX:reboot\nno\n@@CMX:end\n';
    const h = parseHostSecurity(out);
    expect(h).toMatchObject({ caddy: 'not_installed', coraza: 'not_installed', crowdsec: 'installed', decisions: [], wazuh: 'not_installed', wazuhConnection: 'unknown', firewall: 'no_permission', sshPasswordAuth: 'unknown', securityUpdates: 0, rebootRequired: false });
    expect(() => parseHostSecurity('abgebrochen')).toThrow();
    expect(parseContainers(`\n@@CMX:containers\n${'c'.repeat(64)}|sha256:${'d'.repeat(64)}|/x|dead||\n$(rm)|x\n@@CMX:end\n`)).toEqual([{ containerId: 'c'.repeat(64), imageId: 'sha256:' + 'd'.repeat(64), name: 'x', state: 'dead', project: '', service: '' }]);
    const issues = hostIssues({ ...(h as unknown as HostSecurity), domains: [], events: [], error: null, checkedAt: 'x', geoDbAt: null, effectiveness: 'unverified', securityUpdates: 12 });
    expect(issues.map((i) => i.text)).toContain('12 Sicherheitsupdates ausstehend');
  });
});
