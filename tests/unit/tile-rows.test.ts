import { describe, expect, it } from 'vitest';
import { sizedWidths, tileRows, tileWidths, type TileKind } from '../../apps/web/src/app/tile-rows';

const kinds = (s: string): TileKind[] => [...s].map((c) => (c === 'L' ? 'list' : 'stat'));
const rows = (s: string, width: number) => tileRows(kinds(s), width, 16, 210);

describe('Kacheln ohne Lücken (Regel 110)', () => {
  it('Tickets: vier Kennzahlen oben, die zwei Listen darunter nebeneinander', () => {
    for (const w of [900, 1040, 1160, 1360, 1900]) expect(rows('SSSSLL', w)).toEqual([4, 2]);
  });
  it('wenige Kennzahlen stehen neben der Liste', () => {
    expect(rows('SL', 1360)).toEqual([2]);
    expect(rows('SLS', 1360)).toEqual([3]);
  });
  it('viele Kennzahlen verteilen sich gleichmässig statt mit einer einzelnen am Schluss', () => {
    expect(rows('SSSSSSS', 1360)).toEqual([4, 3]);
    expect(rows('SSSSSSSS', 1360)).toEqual([4, 4]);
  });
  it('Handy: alles untereinander', () => {
    expect(rows('SSLL', 358)).toEqual([1, 1, 1, 1]);
  });
  it('jede Zeile ist voll und verliert keine Kachel, bei jeder Mischung und Breite', () => {
    for (let n = 1; n <= 7; n++)
      for (let bits = 0; bits < 2 ** n; bits++) {
        const k = Array.from({ length: n }, (_, i): TileKind => (bits & (1 << i) ? 'list' : 'stat'));
        for (const w of [0, 358, 600, 780, 1040, 1360, 2000]) {
          const r = tileRows(k, w, 16, 210);
          expect(r.reduce((a, b) => a + b, 0)).toBe(n);
          expect(Math.min(...r)).toBeGreaterThan(0);
          expect(tileWidths(k, w, 16, 210)).toHaveLength(n);
        }
      }
  });
  it('Portal-Kacheln behalten ihre gewählte Grösse; nur eine Zeile mit Platz für eine weitere wird gefüllt', () => {
    const w = sizedWidths(['medium', 'medium', 'small', 'large', 'medium'], 1360, 16);
    expect(w[0]).toContain('* 4 / 12');
    expect(w[2]).toContain('* 3 / 12');
    expect(w.slice(3)).toEqual(['100%', '100%']);
    expect(sizedWidths(['small', 'medium'], 358, 16)).toEqual(['100%', '100%']);
  });
  it('eine einzige Kennzahl wird nie seitenbreit', () => {
    expect(tileWidths(['stat'], 1360, 16, 210)[0]).toContain('/ 3');
    expect(tileWidths(['stat'], 358, 16, 210)).toEqual(['100%']);
  });
});
