import type { MonitoringStatus } from '@cmx/contracts';
import { render } from '@testing-library/react';
import { createElement } from 'react';
import { describe, expect, it } from 'vitest';
import { usageStat } from '../../apps/web/src/modules/server/Server';

/** Kachel „Auslastung“ über der Serverliste (Regel 103): Zuordnung und Stand, Fehler von Beszel bleiben sichtbar. */
const src = { configured: true, endpoint: '', lastRunAt: null, lastOkAt: '2026-12-22T16:00:00Z', errorCode: null, matched: 2, total: 2 };
const status = (beszel: Partial<typeof src> | { errorCode: string }, simulated = false): MonitoringStatus => ({ beszel: { ...src, ...beszel }, uptimeKuma: { ...src, configured: false }, simulated });
const tile = (st: MonitoringStatus) => {
  const v = usageStat(st, () => '22.12.2026 - 17:00');
  return { value: v.value, tone: v.tone, hint: render(createElement('div', null, v.hint)).container.textContent };
};

describe('Kachel „Auslastung“', () => {
  it('zeigt Zuordnung, Quelle und Stand', () => {
    expect(tile(status({}))).toEqual({ value: '2 von 2', tone: undefined, hint: 'Systemen zugeordnet · BeszelStand 22.12.2026 - 17:00' });
  });
  it('zeigt Fehler von Beszel rot mit Grund und letzten Werten', () => {
    expect(tile(status({ errorCode: 'unreachable' }))).toEqual({ value: 'Fehler', tone: 'danger', hint: 'Beszel: Dienst nicht erreichbarLetzte Werte 22.12.2026 - 17:00' });
  });
  it('sagt, wenn Beszel fehlt oder Testdaten gezeigt werden', () => {
    expect(tile(status({ configured: false })).hint).toContain('Beszel ist noch nicht angebunden');
    expect(tile(status({ configured: false }, true)).hint).toContain('simulierter Überwachung');
  });
});
