import { formatUptime, frigateLink, isBackupEntryName, simulatedCameras, simulatedDisplays, simulatedReachability, simulatedServerMonitoring, simulatedVideoEvents, stableRandom } from '@cmx/contracts';
import { describe, expect, it } from 'vitest';

describe('Welle 7: simulierte Adapter (gleiche Werte in Mock, Server und Tests)', () => {
  const at = '2026-11-26T09:00:00.000Z';
  it('stabile Pseudozufallszahl', () => {
    expect(stableRandom('a')).toBe(stableRandom('a'));
    expect(stableRandom('a')).not.toBe(stableRandom('b'));
    expect(stableRandom('x')).toBeGreaterThanOrEqual(0);
    expect(stableRandom('x')).toBeLessThan(1);
  });
  it('Überwachung: Stammdaten übernommen, ohne Messung leer', () => {
    expect(simulatedServerMonitoring({ id: 's', status: 'active', ramUsagePercent: 40, diskUsagePercent: 50, updatedAt: at })).toMatchObject({ ramPercent: 40, diskPercent: 50, reportedAt: at, simulated: true });
    expect(simulatedServerMonitoring({ id: 's', status: 'unknown', ramUsagePercent: 40, diskUsagePercent: 50, updatedAt: at })).toMatchObject({ cpuPercent: null, ramPercent: null, reportedAt: null });
    expect(simulatedReachability({ id: 'i', status: 'error', updatedAt: at }).state).toBe('down');
    expect(simulatedReachability({ id: 'i', status: 'active', updatedAt: at }).uptimePercent24h).toBeGreaterThanOrEqual(99.5);
  });
  it('Laufzeit lesbar', () => {
    expect(formatUptime(null)).toBe('—');
    expect(formatUptime(90)).toBe('1 min');
    expect(formatUptime(3 * 3600 + 120)).toBe('3 h 2 min');
    expect(formatUptime(12 * 86_400 + 3 * 3600)).toBe('12 Tage 3 h');
  });
  it('Video- und Display-Testdaten', () => {
    const now = new Date('2026-11-26T09:00:00Z');
    expect(simulatedVideoEvents(now)).toHaveLength(8);
    const cams = simulatedCameras(now);
    expect(cams.find((c) => c.id === 'cam-lager')).toMatchObject({ detect: false, lastDetectionAt: null });
    expect(cams.find((c) => c.id === 'cam-eingang')?.lastDetectionLabel).toBe('Person');
    expect(simulatedDisplays(now).filter((d) => !d.online).map((d) => d.id)).toEqual(['scr-lager']);
    expect(frigateLink('', 'cameras/x')).toBe('');
    expect(frigateLink('https://nvr.example.ch/', '/cameras/x')).toBe('https://nvr.example.ch/cameras/x');
  });
  it('G01: Eintragsnamen ohne Pfadtrenner', () => {
    for (const ok of ['datei.txt', 'Ordner mit Leerzeichen', 'ä.pdf']) expect(isBackupEntryName(ok)).toBe(true);
    for (const bad of ['', '.', '..', 'a/b', 'a\\b', 'x\u0000', 'a'.repeat(256), 3]) expect(isBackupEntryName(bad)).toBe(false);
  });
});
