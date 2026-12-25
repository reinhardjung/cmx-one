import { describe, expect, it } from 'vitest';
import { canPlace, displayTemplateIssues, displayTileIssues, EMPTY_TILE, fitTile, freePlace, minutesToSeconds, movePlace, publicBlock, READY_TEMPLATES, rearrange, secondsToMinutes, TEMPLATE_SECONDS, TILE_SOURCES, tileTypesFor, type TemplatePlace } from '../../packages/contracts/src';
import { isAmountColumn, tileColumn, tileScale, tileTrend } from '../../apps/web/src/modules/displays/tile-format';

/** Kacheln und Vorlagen (Regel 113) */
const id = (i: number) => `00000000-0000-4000-8000-0000000000${String(i).padStart(2, '0')}`;
const place = (tileId: string, x: number, y: number, w: number, h: number): TemplatePlace => ({ tileId, x, y, w, h });

describe('Dauer im Wechsel', () => {
  it('Vorgabe 1 Minute, freie Eingabe mit Komma oder Punkt', () => {
    expect(secondsToMinutes(TEMPLATE_SECONDS.default)).toBe('1');
    expect(['0,1', '0.5', '1', '2,25', '', '0,', ',5'].map(minutesToSeconds)).toEqual([6, 30, 60, 135, 0, 0, 30]);
    expect(['abc', '-1', '1,2,3', '1e3'].map(minutesToSeconds)).toEqual([null, null, null, null]);
  });
  it('gespeicherte Sekunden bleiben beim Hin und Zurück gleich', () => {
    expect(secondsToMinutes(20)).toBe('0.33');
    for (let s = TEMPLATE_SECONDS.min; s <= TEMPLATE_SECONDS.max; s++) expect(minutesToSeconds(secondsToMinutes(s))).toBe(s);
  });
});

describe('Kachel', () => {
  it('jeder Messwert hat mindestens einen Typ, und ein Wechsel der Quelle ergibt immer eine gültige Kachel', () => {
    for (const s of TILE_SOURCES)
      for (const m of s.metrics) {
        expect(tileTypesFor(m).length, `${s.key}/${m.key}`).toBeGreaterThan(0);
        if (s.key === 'cameras') continue; // Kamera muss gewählt werden
        const t = fitTile({ ...EMPTY_TILE, name: 'x', text: 'x', target: 1, source: s.key, metric: m.key });
        expect(displayTileIssues(t), `${s.key}/${m.key}`).toEqual([]);
      }
  });

  it('öffentlich gesperrt sind Beträge, Namen und Kameras ohne Freigabe', () => {
    const t = (source: string, metric: string, type: string, camera?: string) => ({ ...EMPTY_TILE, source, metric, type: type as never, subjects: camera ? [{ id: camera, label: camera }] : [] });
    expect(publicBlock(t('receipts', 'open', 'number'))).toBeNull();
    expect(publicBlock(t('receipts', 'open', 'table'))).toBe('Namen');
    expect(publicBlock(t('receipts', 'open-amount', 'number'))).toBe('Beträge');
    expect(publicBlock(t('cameras', 'image', 'camera', 'parkplatz'))).toBe('Kamera nicht freigegeben');
    expect(publicBlock(t('cameras', 'image', 'camera', 'parkplatz'), new Set(['parkplatz']))).toBeNull();
    expect(publicBlock(t('unbekannt', 'x', 'number'))).toBe('Namen');
  });
});

describe('Vorlage', () => {
  it('fertige Vorlagen sind gültig, ohne Überschneidung, und halten ihren Einsatz ein', () => {
    for (const r of READY_TEMPLATES) {
      const tiles = r.tiles.map((t, i) => ({ ...t, tileId: id(i) }));
      for (const t of tiles) expect(canPlace(t, tiles.filter((o) => o !== t), r.format), `${r.key} ${t.tileId}`).toBe(true);
      expect(displayTemplateIssues({ name: r.name, usage: r.usage, format: r.format, tiles: tiles.map(({ tileId, x, y, w, h }) => place(tileId, x, y, w, h)) }, (k) => r.tiles[Number(k.slice(-2))]!.tile), r.key).toEqual([]);
    }
  });

  it('verschieben tauscht mit einer gleich grossen Kachel, sonst bleibt der Platz belegt', () => {
    const tiles = [place('a', 0, 0, 3, 2), place('b', 3, 0, 3, 2), place('c', 0, 2, 6, 2)];
    const swapped = movePlace(tiles, 'a', { x: 3, y: 0, w: 3, h: 2 }, 'landscape')!;
    expect(swapped.find((t) => t.tileId === 'a')).toMatchObject({ x: 3, y: 0 });
    expect(swapped.find((t) => t.tileId === 'b')).toMatchObject({ x: 0, y: 0 });
    expect(movePlace(tiles, 'a', { x: 1, y: 2, w: 3, h: 2 }, 'landscape')).toBeNull();
    expect(movePlace(tiles, 'a', { x: 10, y: 0, w: 3, h: 2 }, 'landscape')).toBeNull();
  });

  it('neue Kachel nimmt den ersten freien Platz; Wechsel ins Hochformat lässt nichts überlappen', () => {
    const tiles = [place('a', 0, 0, 3, 2), place('b', 3, 0, 9, 2), place('c', 0, 2, 12, 2)];
    expect(freePlace(tiles, 'landscape', 'number')).toMatchObject({ x: 0, y: 4 });
    const tall = rearrange(tiles, 'portrait', () => 'number');
    expect(tall).toHaveLength(3);
    for (const t of tall) expect(canPlace(t, tall.filter((o) => o !== t), 'portrait')).toBe(true);
  });
});

describe('Zahlen der Kachel', () => {
  it('Skala der Achse hat bei Stückzahlen nur ganze Schritte', () => {
    const s = tileScale([1, 2, 1], true);
    expect(s.ticks.every(Number.isInteger)).toBe(true);
    expect(s.hi).toBeGreaterThanOrEqual(2);
  });
  it('mehr Überfällige ist schlecht, weniger gut', () => {
    const d = { value: 5, compare: 3, compareText: 'als letzte Woche', unit: 'count' as const, currency: '' };
    expect(tileTrend(d, 'less')).toMatchObject({ good: false });
    expect(tileTrend(d, 'more')).toMatchObject({ good: true });
  });
});

describe('Beträge untereinander (Regel 119)', () => {
  it('alle Beträge einer Kachel haben gleich viele Nachkommastellen, andere Werte bleiben', () => {
    const digits = (xs: number[]) => tileColumn(xs, { unit: 'money', currency: 'CHF' }).map((x) => /^[^.]*(?:\.(\d+))?\u00a0CHF$/.exec(x)?.[1]?.length ?? 0);
    expect(digits([48.5, 20, 7.25])).toEqual([2, 2, 2]);
    expect(digits([1200, 48.5, 20])).toEqual([0, 0, 0]);
    expect(tileColumn([12, 3], { unit: 'percent', currency: '' })).toEqual(['12\u00a0%', '3\u00a0%']);
  });
  it('erkennt Spalten mit Beträgen', () => {
    expect(isAmountColumn(['CHF 1’200.00', '–', 'CHF -50.00'])).toBe(true);
    expect(isAmountColumn(['–', ''])).toBe(false);
    expect(isAmountColumn(['12.12.2026', 'CHF 5.00'])).toBe(false);
    expect(isAmountColumn(['RAM 12 GB', '4'])).toBe(false);
  });
});
