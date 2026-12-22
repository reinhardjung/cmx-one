import type { TileSize } from '@cmx/contracts';

/**
 * Kacheln lückenlos in Zeilen verteilen (Regel 109, 22.12.2026). Die Reihenfolge der Kacheln bleibt immer erhalten; bestimmt
 * wird nur, wo eine neue Zeile beginnt. Jede Zeile füllt danach die ganze Breite.
 */
export type TileKind = 'stat' | 'list';

/** Eine Liste ist doppelt so breit wie eine Kennzahl in derselben Zeile */
const UNITS: Record<TileKind, number> = { stat: 1, list: 2 };
const MIN_LIST = 340;
const unitsOf = (row: TileKind[]) => row.reduce((n, k) => n + UNITS[k], 0);

/** Haben alle Kacheln der Zeile genug Platz? Eine einzelne Kachel passt immer. */
function fits(row: TileKind[], width: number, gap: number, minStat: number): boolean {
  if (row.length === 1) return true;
  const unit = (width - (unitsOf(row) - 1) * gap) / unitsOf(row);
  return (!row.includes('stat') || unit >= minStat) && (!row.includes('list') || 2 * unit + gap >= MIN_LIST);
}

/** Je kleiner, desto ruhiger die Zeile */
function cost(row: TileKind[], ideal: number): number {
  const units = unitsOf(row);
  const stats = row.filter((k) => k === 'stat').length;
  // Kennzahlen neben einer Liste werden so hoch wie die Liste: für eine oder zwei gut, für viele nicht
  const mixed = stats && stats < row.length ? 4 * stats ** 2 : 0;
  // fast leere Zeile: eine einzelne Kachel würde über die ganze Breite gezogen
  const lonely = row.length === 1 && units < ideal / 2 ? 24 : 0;
  return (ideal - units) ** 2 + mixed + lonely;
}

/** Anzahl Kacheln je Zeile */
export function tileRows(kinds: TileKind[], width: number, gap: number, minStat: number): number[] {
  const ideal = Math.max(1, (width + gap) / (minStat + gap));
  // best[i] = günstigste Aufteilung der ersten i Kacheln
  const best: { cost: number; rows: number[] }[] = [{ cost: 0, rows: [] }];
  for (let end = 1; end <= kinds.length; end++) {
    for (let start = end - 1; start >= 0; start--) {
      const row = kinds.slice(start, end);
      if (!fits(row, width, gap, minStat)) break;
      const total = best[start]!.cost + cost(row, ideal);
      if (!best[end] || total < best[end]!.cost) best[end] = { cost: total, rows: [...best[start]!.rows, row.length] };
    }
  }
  return best[kinds.length]!.rows;
}

/** 0.1px weniger, damit gerundete Breiten nie in die nächste Zeile umbrechen */
const share = (units: number, of: number, gap: number) => (units === of ? '100%' : `calc((100% + ${gap}px) * ${units} / ${of} - ${gap + 0.1}px)`);

/** Breite jeder Kachel als CSS-Wert (flex-basis), in der Reihenfolge der Kacheln */
export function tileWidths(kinds: TileKind[], width: number, gap: number, minStat: number): string[] {
  const out: string[] = [];
  for (const count of tileRows(kinds, width, gap, minStat)) {
    const row = kinds.slice(out.length, out.length + count);
    // eine einzige Kennzahl im ganzen Raster wird nie seitenbreit
    const units = kinds.length === 1 && kinds[0] === 'stat' ? Math.min(3, Math.max(1, Math.floor((width + gap) / (minStat + gap)))) : unitsOf(row);
    for (const k of row) out.push(share(UNITS[k], units, gap));
  }
  return out;
}

/**
 * Portal-Kacheln auf Start mit selbst gewählter Grösse: klein = ein Viertel, mittel = ein Drittel, gross = ganze Breite
 * (auf mittleren Breiten ein Drittel, die Hälfte, ganz; auf dem Handy immer ganz). Hätte in einer Zeile noch eine Kachel
 * Platz, teilen sich die vorhandenen den Rest.
 */
export function sizedWidths(sizes: TileSize[], width: number, gap: number): string[] {
  if (width < 560) return sizes.map(() => '100%');
  const total = width < 1000 ? 6 : 12;
  const units: Record<TileSize, number> = total === 6 ? { small: 2, medium: 3, large: 6 } : { small: 3, medium: 4, large: 12 };
  const rows: number[][] = [];
  let used = total;
  for (const s of sizes) {
    if (used + units[s] > total) (rows.push([]), (used = 0));
    rows.at(-1)!.push(units[s]);
    used += units[s];
  }
  return rows.flatMap((row) => {
    const sum = row.reduce((a, b) => a + b, 0);
    return row.map((u) => share(u, total - sum >= units.small ? sum : total, gap));
  });
}
