import { AlarmPayloadError, alarmPriority, normalizeAlarm, stableKey } from '@cmx/contracts';
import { describe, expect, it } from 'vitest';

/** 8.5 Alarmierung: Quellformate wie Altversion (Projects MONITORING.md) → kanonisches Ereignis. */
const NOW = 1_900_000_000;
describe('Alarmierung – Normalisierung', () => {
  it('kanonisches Ereignis; Pflichtfelder und Zustand geprüft', () => {
    expect(normalizeAlarm('system', { schema: 1, event_id: 'e1', incident_key: 'backup:main', summary: 'Backup fehlgeschlagen', state: 'firing', occurred_at: 5, sequence: 2, severity: 'critical' }, NOW)).toMatchObject({
      eventId: 'e1',
      incidentKey: 'backup:main',
      state: 'firing',
      occurredAt: 5,
      sequence: 2,
      severity: 'critical',
    });
    expect(normalizeAlarm('kopia', { schema: 1, event_id: 'e1', resource: 'r', summary: 'S', state: 'resolved' }, NOW)).toMatchObject({ incidentKey: 'r', occurredAt: NOW, severity: 'warning' });
    expect(() => normalizeAlarm('system', { schema: 1, event_id: 'e', summary: 'S', state: 'kaputt' }, NOW)).toThrow(AlarmPayloadError);
    expect(() => normalizeAlarm('system', { schema: 1, summary: 'S', state: 'firing' }, NOW)).toThrow('event_id');
    expect(() => normalizeAlarm('system', [], NOW)).toThrow(AlarmPayloadError);
  });
  it('Uptime Kuma (monitor/heartbeat), Beszel ohne Entstörung, Wazuh 5, CrowdSec', () => {
    const down = normalizeAlarm('uptime-kuma', { monitor: { id: 3, name: 'Shop' }, heartbeat: { status: 0, time: '2027-01-15 08:00:00', msg: 'timeout' } }, NOW);
    expect(down).toMatchObject({ incidentKey: 'monitor:3', state: 'firing', summary: 'Shop ist nicht erreichbar', message: 'timeout', occurredAt: Date.UTC(2027, 0, 15, 8) / 1000 });
    expect(normalizeAlarm('uptime-kuma', { monitor: { id: 3, name: 'Shop' }, heartbeat: { status: 1, time: '2027-01-15 08:05:00' } }, NOW)).toMatchObject({ state: 'resolved', summary: 'Shop ist wieder erreichbar' });
    const b = normalizeAlarm('beszel', { title: 'CPU hoch auf web1', message: 'resolved?' }, NOW);
    expect(b).toMatchObject({ state: 'firing', incidentKey: `beszel:${stableKey('CPU hoch auf web1')}` });
    // Wazuh 5 meldet nur noch kanonisch (alarms.py); das alte 4.x-Format wird abgelehnt
    expect(normalizeAlarm('wazuh', { schema: 1, event_id: 'wazuh:1.2', incident_key: 'rule:abc:web1', resource: 'web1', summary: 'SSH brute force (web1)', state: 'firing', severity: 'critical' }, NOW)).toMatchObject({ incidentKey: 'rule:abc:web1', severity: 'critical', resource: 'web1', channels: ['email', 'sms'] });
    expect(() => normalizeAlarm('wazuh', { id: '1.3', rule: { level: 3 } }, NOW)).toThrow(AlarmPayloadError);
    expect(normalizeAlarm('crowdsec', { uuid: 'u1', scenario: 'crowdsecurity/ssh-bf', source: { ip: '203.0.113.9' } }, NOW)).toMatchObject({ incidentKey: 'alert:u1', summary: 'crowdsecurity/ssh-bf (203.0.113.9)' });
    expect(() => normalizeAlarm('kopia', { title: 'x' }, NOW)).toThrow('kanonisches Ereignis');
    expect([alarmPriority('critical'), alarmPriority('warning'), alarmPriority('info')]).toEqual(['urgent', 'high', 'normal']);
  });
});
