import { backupEndpoint, backupReady, backupSafeError, backupScheduleDue, backupBucketFor, backupPrefix, backupSettingsIssues, type BackupSettingsInput } from '@cmx/contracts';
import { describe, expect, it } from 'vitest';

/** Kopia-Sicherung: Regeln wie Altversion (nur https, Passwort nach Verbinden fest, Zeitplan Zürich, keine Geheimnisse in Fehlern). */
const input = (o: Partial<BackupSettingsInput> = {}): BackupSettingsInput => ({ endpoint: 's3.example.ch', region: '', bucket: 'cmx-backup', prefix: 'one/', accessKeyId: 'AKIA1234', scheduleEnabled: true, scheduleTime: '02:30', retention: 'protected', objectLock: true, expectedVersion: 0, ...o });

describe('Kopia-Sicherung – Regeln', () => {
  it('S3-Endpunkt: Hostname (optional Port), https wird entfernt, http und Pfade abgelehnt', () => {
    expect(backupEndpoint('https://S3.Example.ch/')).toBe('s3.example.ch');
    expect(backupEndpoint('s3.example.ch:9000')).toBe('s3.example.ch:9000');
    expect(backupEndpoint('')).toBe('');
    for (const bad of ['http://s3.example.ch', 's3.example.ch/bucket', 'user@s3.example.ch', 's3.example.ch:99999', 'ftp://x']) expect(backupEndpoint(bad)).toBeNull();
  });
  it('Einstellungen: Felder geprüft, Repository-Passwort nur vor dem Verbinden und mindestens 12 Zeichen', () => {
    expect(backupSettingsIssues(input({ repositoryPassword: 'lang-genug-123' }), { connected: false, passwordConfigured: false })).toEqual([]);
    expect(backupSettingsIssues(input({ repositoryPassword: 'kurz' }), { connected: false, passwordConfigured: false }).map((e) => e.field)).toEqual(['repositoryPassword']);
    expect(backupSettingsIssues(input({ repositoryPassword: 'lang-genug-123' }), { connected: true, passwordConfigured: true })[0]!.message).toContain('nicht mehr geändert');
    expect(backupSettingsIssues(input({ bucket: 'Gross', scheduleTime: '25:00', prefix: '/abs', retention: 'nie' as never }), { connected: false, passwordConfigured: false }).map((e) => e.field)).toEqual(['bucket', 'prefix', 'scheduleTime', 'retention']);
    expect(backupReady({ endpoint: 'x', bucket: 'b', accessKeyId: 'a', secretKeyConfigured: true, passwordConfigured: false })).toBe(false);
  });
  it('Zeitplan: täglich ab Uhrzeit in Zürich, höchstens einmal pro Tag', () => {
    const at = (iso: string) => new Date(iso);
    // 02:30 Zürich = 01:30 UTC im Winter
    expect(backupScheduleDue(at('2026-12-04T01:20:00Z'), '02:30', null)).toBe(false);
    expect(backupScheduleDue(at('2026-12-04T01:31:00Z'), '02:30', null)).toBe(true);
    expect(backupScheduleDue(at('2026-12-04T05:00:00Z'), '02:30', at('2026-12-04T01:31:00Z'))).toBe(false);
    expect(backupScheduleDue(at('2026-12-05T01:31:00Z'), '02:30', at('2026-12-04T01:31:00Z'))).toBe(true);
    // Mitternacht Zürich vs. UTC: 23:30 UTC am 4.12. ist bereits der 5.12. in Zürich
    expect(backupScheduleDue(at('2026-12-04T23:30:00Z'), '00:15', at('2026-12-04T05:00:00Z'))).toBe(true);
  });
  it('Fehlertexte ohne Geheimnisse', () => {
    expect(backupSafeError('error: access denied for key AKIA123 secret=abc123xyz password: hunter2', ['AKIA123'])).toBe('error: access denied for key *** secret=*** password: ***');
    expect(backupSafeError('x'.repeat(3000)).length).toBe(500);
  });

  it('Bucket heisst wie die Adresse von CMX One, der Ordner darin endet mit Schrägstrich', () => {
    expect(['one.beispiel.ch', 'localhost', '192.0.2.10'].map(backupBucketFor)).toEqual(['one.beispiel.ch', '', '']);
    expect(backupPrefix('cmx-one', '')).toBe('cmx-one/');
    expect(backupPrefix('alt-ohne', 'alt-ohne')).toBe('alt-ohne');
    expect(backupPrefix('', 'x/')).toBe('');
  });
});
