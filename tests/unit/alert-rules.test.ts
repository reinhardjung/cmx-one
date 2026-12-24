import { execFileSync } from 'node:child_process';
import { ALERT_RULES, normalizeAlarm, PATCHMON_SECURITY_DAYS, PATCHMON_STALE_HOURS, WAZUH_CRITICAL_FILES, WAZUH_DISCONNECTED_MINUTES } from '@cmx/contracts';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { alertRulesHash, buildAlertRulesPdf } from '../../apps/server/src/pdf/alert-rules-pdf';

/** Alarmregeln: der Katalog ist die eine Quelle – Wazuh, PatchMon und PDF müssen dazu passen */
const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');

describe('Alarmregeln (Katalog)', () => {
  it('Wazuh 5: Abfrage (alarms.py) mit den Schwellen und Schweren aus dem Katalog', () => {
    const py = read('deploy/services/wazuh/alarms.py');
    const files = /^CRITICAL_FILES = \(([^)]*)\)$/m.exec(py)?.[1] ?? '';
    expect(files.replace(/'/g, '').split(',').map((x) => x.trim()).filter(Boolean)).toEqual([...WAZUH_CRITICAL_FILES]);
    expect(Number(/^DISCONNECTED_MIN = (\d+)$/m.exec(py)?.[1])).toBe(WAZUH_DISCONNECTED_MINUTES);
    expect(py).toContain("CMX = 'http://app:8080/api/v1/monitoring/wazuh'");
    expect(py).toContain("'critical' if level == 'critical' else 'warning'");
    const sev = (id: string) => ALERT_RULES.find((r) => r.id === id)?.severity;
    expect([sev('W1'), sev('W2'), sev('W3'), sev('W4'), sev('W5')]).toEqual(['critical', 'critical', 'warning', 'warning', 'warning']);
  });
  it('Wazuh 5: keine Integration und keine 4.x-Reste mehr', () => {
    const compose = read('deploy/services/wazuh/compose.yaml');
    expect(compose).not.toMatch(/integrations|wazuh-config-mount|filebeat/);
    expect(compose).toMatch(/wazuh\/wazuh-manager:5\./);
    expect(read('deploy/services/wazuh/finish.sh')).toContain('cmx-wazuh-alarms.timer');
    // Umstieg auch beim Update ohne setup.sh: vor dem Start Zertifikate, danach Agent, Zugänge, Alarm-Abfrage
    const cmx = read('deploy/cmx.sh');
    expect(cmx).toContain('bash services/wazuh/prepare.sh');
    expect(cmx).toContain('bash services/wazuh/finish.sh');
    expect(read('deploy/services/setup.sh')).toContain('bash services/wazuh/finish.sh');
  });
  it('PatchMon: Schwellen der Abfrage wie im Katalog', () => {
    const py = read('deploy/services/patchmon/alarms.py');
    expect(Number(/^SECURITY_DAYS = (\d+)$/m.exec(py)?.[1])).toBe(PATCHMON_SECURITY_DAYS);
    expect(Number(/^STALE_HOURS = (\d+)$/m.exec(py)?.[1])).toBe(PATCHMON_STALE_HOURS);
    for (const r of ALERT_RULES.filter((x) => x.source === 'patchmon')) {
      const m = new RegExp(`'${r.id}': \\('[^']+', '(\\w+)', '(\\w+)', \\[([^\\]]*)\\]`).exec(py);
      expect(m, r.id).not.toBeNull();
      expect(m![1]).toBe(r.severity);
      expect(m![2]).toBe(r.priority);
      expect(m![3]!.replace(/'/g, '').split(',').map((s) => s.trim()).filter(Boolean)).toEqual(r.channels);
    }
  });
  it('Katalog: eindeutige IDs, SMS nur bei dringend', () => {
    expect(new Set(ALERT_RULES.map((r) => r.id)).size).toBe(ALERT_RULES.length);
    for (const r of ALERT_RULES) if (r.channels.includes('sms')) expect(r.severity).toBe('critical');
  });
});

describe('Alarmregeln (Wazuh-Meldungen)', () => {
  const ev = (id: string, key: string, severity: string) => ({ schema: 1, event_id: id, incident_key: key, resource: 'web1', summary: 's', state: 'firing', severity });
  it('Wazuh 5 meldet kanonisch: gleiche Regel auf gleichem Server = ein Vorfall; Schwere → Priorität, Kanäle', () => {
    const a = normalizeAlarm('wazuh', ev('wazuh:1', 'rule:abc:web1', 'warning'), 0);
    const b = normalizeAlarm('wazuh', ev('wazuh:2', 'rule:abc:web1', 'warning'), 0);
    expect(a.incidentKey).toBe(b.incidentKey);
    expect(a).toMatchObject({ severity: 'warning', priority: 'high', channels: ['email'] });
    expect(normalizeAlarm('wazuh', ev('wazuh:3', 'rule:cmx-critical-file:web1', 'critical'), 0)).toMatchObject({ priority: 'urgent', channels: ['email', 'sms'] });
  });
  it('Pfad zum Ereignis: nur die Formen des Wazuh-Dashboards, nie eine fremde Adresse', () => {
    const link = (l: unknown, source: 'wazuh' | 'system' = 'wazuh') => normalizeAlarm(source, { ...ev('wazuh:1', 'k', 'warning'), link: l }, 0).link;
    const doc = (id: string) =>
      execFileSync('python3', ['-c', `import runpy,sys;print(runpy.run_path('deploy/services/wazuh/alarms.py')['doc']('wazuh-findings-v5', {'_index': '.ds-wazuh-findings-v5-security-000001', '_id': sys.argv[1]}))`, id], { encoding: 'utf8' }).trim();
    const ok = doc('SBgM_x-1');
    expect(ok).toBe('/cmx/ereignis/wazuh-findings-v5/.ds-wazuh-findings-v5-security-000001/SBgM_x-1');
    expect(doc('a/../b?c')).toBe('');
    for (const l of [ok, '/cmx/agent/004']) expect(link(l)).toBe(l);
    for (const bad of ['https://x.ch/cmx/agent/1', '//x.ch', '@x.ch/app', `${ok} x`, `${ok}/..`, '/cmx/agent/', '/app/other', 5, undefined]) expect(link(bad), String(bad)).toBe('');
    // dieselben Pfade nimmt die Weiterleitung an, und zwar nach der Anmeldung (handle steht hinter forward_auth)
    const caddy = read('deploy/services/wazuh/site.caddy');
    const re = (n: string) => new RegExp(new RegExp(`path_regexp ${n} (\\S+)`).exec(caddy)![1]!);
    expect(re('e').test(ok) && re('a').test('/cmx/agent/004')).toBe(true);
    expect(caddy).toMatch(/handle @ereignis \{\s+redir \* "\/app\/discover#\/doc\/\{re\.e\.1\}\*/);
    expect(link(ok, 'system')).toBe('');
  });
  it('altes Wazuh-4-Format wird abgelehnt', () => {
    expect(() => normalizeAlarm('wazuh', { id: '1', rule: { id: '5712', level: 10 }, agent: { name: 'web1' } }, 0)).toThrow();
  });
  it('kanonisches Ereignis: Priorität und Kanäle aus der Meldung', () => {
    const e = normalizeAlarm('patchmon', { schema: 1, event_id: 'x', incident_key: 'P2:1', summary: 'Neustart nötig', state: 'firing', severity: 'info', priority: 'low', channels: [] }, 0);
    expect(e).toMatchObject({ priority: 'low', channels: [] });
    expect(normalizeAlarm('system', { schema: 1, event_id: 'y', incident_key: 'k', summary: 's', state: 'firing', severity: 'critical' }, 0).channels).toEqual(['email', 'sms']);
  });
});

describe('Alarmregeln (PDF)', () => {
  it('gültiges PDF mit allen Regeln; Prüfsumme nur vom Katalog abhängig', () => {
    const pdf = buildAlertRulesPdf(new Date('2026-12-13T12:00:00Z'), 'one.example.ch');
    const s = pdf.toString('latin1');
    expect(s.startsWith('%PDF-1.4')).toBe(true);
    expect(s.trimEnd().endsWith('%%EOF')).toBe(true);
    for (const r of ALERT_RULES) expect(s).toContain(`(${r.id})`);
    const xref = Number(/startxref\n(\d+)/.exec(s)?.[1]);
    expect(s.slice(xref, xref + 4)).toBe('xref');
    expect(alertRulesHash().equals(alertRulesHash())).toBe(true);
    expect(buildAlertRulesPdf(new Date('2027-01-01T00:00:00Z')).equals(pdf)).toBe(false);
  });
});
