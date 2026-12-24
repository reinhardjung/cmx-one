import { describe, expect, it } from 'vitest';
import { freeTemplateName } from '../../packages/contracts/src';
import { feedText, feedWhen, rowMeta } from '../../apps/web/src/display/feed-format';
import { tileScale } from '../../apps/web/src/modules/displays/tile-format';

const now = new Date('2026-12-24T04:41:00+01:00');
describe('Texte der festen Bildschirme (Regel 129)', () => {
  it('trennt Tausender, lässt anderes stehen', () => {
    expect(feedText('12422')).toMatch(/^12.422$/);
    expect(feedText('2 / 2')).toBe('2 / 2');
  });
  it('sagt Heute und Gestern, sonst Datum ohne Jahr', () => {
    expect(['24.12.2026, 03:41', '23.12.2026, 21:28', '20.12.2026, 08:00', 'web-01'].map((x) => feedWhen(x, now))).toEqual(['Heute, 03:41', 'Gestern, 21:28', '20.12. 08:00', 'web-01']);
  });
  it('Nebenangaben: Zahlen mit Bezeichnung, Ja als Bezeichnung, Nein und leer weg', () => {
    const t = { title: '', empty: '', rows: [], columns: ['Host', 'System', 'Updates', 'Neustart', 'Offen seit'] };
    expect(rowMeta(t, { health: 'ok', cells: ['web-01', 'Ubuntu', '12', 'Ja', '—'] }, now)).toBe('Ubuntu · Updates 12 · Neustart');
    expect(rowMeta({ ...t, main: 1 }, { health: 'ok', cells: ['web-01', 'Ubuntu', '0', 'Nein', ''] }, now)).toBe('web-01 · Updates 0');
  });
});
it('Linien weit über null beginnen nahe am kleinsten Wert, andere bei null', () => {
  expect(tileScale([150, 190, 170], false, true).lo).toBeGreaterThan(100);
  expect(tileScale([150, 190, 170], false, true).lo).toBeLessThanOrEqual(150);
  expect(tileScale([10, 190], false, true).lo).toBe(0);
  expect(tileScale([5, 5], false, true).lo).toBe(0);
});
it('freier Name für eine frisch angelegte Vorlage', () => {
  expect(freeTemplateName('Support', [])).toBe('Support');
  expect(freeTemplateName('Support', ['support', 'Support 2'])).toBe('Support 3');
});
