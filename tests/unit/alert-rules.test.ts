import { ALERT_RULES, normalizeAlarm, PATCHMON_SECURITY_DAYS, PATCHMON_STALE_HOURS, WAZUH_CMX_RULES, WAZUH_CRITICAL_LEVEL, WAZUH_MIN_LEVEL } from '@cmx/contracts';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { alertRulesHash, buildAlertRulesPdf } from '../../apps/server/src/pdf/alert-rules-pdf';

/** Alarmregeln: der Katalog ist die eine Quelle – Wazuh, PatchMon und PDF müssen dazu passen */
const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');

describe('Alarmregeln (Katalog)', () => {
  it('Wazuh: eigene Regeln mit den Stufen aus dem Katalog', () => {
    const xml = read('deploy/services/wazuh/config/wazuh_cluster/local_rules.xml');
    const level = (id: number) => Number(new RegExp(`<rule id="${id}" level="(\\d+)"`).exec(xml)?.[1]);
    expect(level(WAZUH_CMX_RULES.criticalFile)).toBe(WAZUH_CRITICAL_LEVEL);
    expect(level(WAZUH_CMX_RULES.agentDisconnected)).toBe(WAZUH_MIN_LEVEL);
    expect(level(WAZUH_CMX_RULES.newUser)).toBe(WAZUH_MIN_LEVEL);
  });
  it('Wazuh: Integration ab der Mindeststufe an den Alarm-Eingang', () => {
    const conf = read('deploy/services/wazuh/config/wazuh_cluster/wazuh_manager.conf');
    const block = /<integration>\s*<name>custom-cmx<\/name>([\s\S]*?)<\/integration>/.exec(conf)?.[1] ?? '';
    expect(block).toContain('<hook_url>http://app:8080/api/v1/monitoring/wazuh</hook_url>');
    expect(Number(/<level>(\d+)<\/level>/.exec(block)?.[1])).toBe(WAZUH_MIN_LEVEL);
    const compose = read('deploy/services/wazuh/compose.yaml');
    expect(compose).toContain('/wazuh-config-mount/etc/rules/local_rules.xml');
    expect(compose).toContain('/wazuh-config-mount/integrations/custom-cmx');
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
  const alert = (id: string, ruleId: string, level: number, agent = 'web1', groups: string[] = []) => ({ id, rule: { id: ruleId, level, description: 'sshd: Brute-Force', groups }, agent: { name: agent }, full_log: 'log' });
  it('gleiche Regel auf gleichem Server = ein Vorfall; Stufen → Schwere, Priorität, Kanäle', () => {
    const a = normalizeAlarm('wazuh', alert('1', '5712', 10), 1_800_000_000);
    const b = normalizeAlarm('wazuh', alert('2', '5712', 10), 1_800_000_100);
    const c = normalizeAlarm('wazuh', alert('3', '5712', 10, 'web2'), 1_800_000_100);
    expect(a.incidentKey).toBe(b.incidentKey);
    expect(a.incidentKey).not.toBe(c.incidentKey);
    expect(a.eventId).not.toBe(b.eventId);
    expect(a).toMatchObject({ severity: 'warning', priority: 'high', channels: ['email'] });
    expect(normalizeAlarm('wazuh', alert('4', '40112', 12), 0)).toMatchObject({ severity: 'critical', priority: 'urgent', channels: ['email', 'sms'] });
  });
  it('Schwachstellen je Server und Tag, Agent getrennt je Server', () => {
    const v1 = normalizeAlarm('wazuh', alert('5', '23505', 13, 'web1', ['vulnerability-detector']), 1_800_000_000);
    const v2 = normalizeAlarm('wazuh', alert('6', '23506', 10, 'web1', ['vulnerability-detector']), 1_800_000_500);
    expect(v1.incidentKey).toBe(v2.incidentKey);
    expect(v1.summary).toBe('Schwachstellen auf web1');
    expect(normalizeAlarm('wazuh', alert('7', String(WAZUH_CMX_RULES.agentDisconnected), 10), 0).incidentKey).toBe('agent:web1');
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
