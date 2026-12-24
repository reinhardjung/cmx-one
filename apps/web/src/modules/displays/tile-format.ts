import { type TileData, type TileUnit } from '@cmx/contracts';

/** Zahl und Einheit getrennt: auf der Kachel steht die Einheit klein neben der grossen Zahl */
export function tileNumber(v: number | null, unit: TileUnit, currency = ''): { text: string; unit: string } {
  if (v == null) return { text: '–', unit: '' };
  const n = (x: number, digits: number) => new Intl.NumberFormat('de-CH', { minimumFractionDigits: 0, maximumFractionDigits: digits }).format(x);
  switch (unit) {
    case 'money':
      return { text: n(v, Math.abs(v) < 100 ? 2 : 0), unit: currency || 'CHF' };
    case 'percent':
      return { text: n(v, Math.abs(v) >= 99 && v < 100 ? 2 : 0), unit: '%' };
    case 'hours':
      return { text: n(v, Math.abs(v) < 100 ? 1 : 0), unit: 'Std.' };
    case 'ms':
      return { text: n(v, 0), unit: 'ms' };
    case 'bytes': {
      const steps = ['B', 'KB', 'MB', 'GB', 'TB'];
      let i = 0;
      let x = Math.abs(v);
      while (x >= 1024 && i < steps.length - 1) {
        x /= 1024;
        i++;
      }
      return { text: n(Math.sign(v) * x, x < 10 && i > 0 ? 1 : 0), unit: steps[i]! };
    }
    default:
      return { text: n(v, Number.isInteger(v) ? 0 : 1), unit: '' };
  }
}
/** Zahl mit Einheit, für Balken, Listen und Tacho */
export const tileText = (v: number | null, d: Pick<TileData, 'unit' | 'currency'>) => {
  const x = tileNumber(v, d.unit, d.currency);
  return x.unit ? `${x.text}\u00a0${x.unit}` : x.text;
};
/** Werte untereinander: Beträge einer Kachel haben alle gleich viele Nachkommastellen (Regel 119) */
export function tileColumn(values: number[], d: Pick<TileData, 'unit' | 'currency'>): string[] {
  if (d.unit !== 'money') return values.map((v) => tileText(v, d));
  const digits = values.some((v) => Math.abs(v) >= 100) ? 0 : 2;
  const f = new Intl.NumberFormat('de-CH', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return values.map((v) => `${f.format(v)}\u00a0${d.currency || 'CHF'}`);
}
/** Spalte einer Tabellenkachel mit Beträgen, z. B. „CHF 1’200.00“ */
export const isAmountColumn = (cells: string[]) => cells.some((c) => c && c !== '–') && cells.every((c) => !c || c === '–' || /^[A-Z]{3} [-−]?\d/.test(c));
/** kurze Beschriftung an Achsen und Säulen: 48’200 wird zu 48k */
export function tileShort(v: number | null, d: Pick<TileData, 'unit' | 'currency'>): string {
  if (v == null) return '';
  const a = Math.abs(v);
  if (d.unit === 'bytes') return tileText(v, d);
  const s = (x: number, suffix: string) => `${new Intl.NumberFormat('de-CH', { maximumFractionDigits: Math.abs(x) < 10 ? 1 : 0 }).format(x)}${suffix}`;
  return a >= 1e6 ? s(v / 1e6, 'M') : a >= 10_000 || (a >= 1000 && d.unit === 'money') ? s(v / 1000, 'k') : s(v, '');
}
/** „4 weniger als letzte Woche“ samt Richtung und Bewertung */
export function tileTrend(d: Pick<TileData, 'value' | 'compare' | 'compareText' | 'unit' | 'currency'>, better: 'more' | 'less') {
  if (d.value == null || d.compare == null) return null;
  const delta = Math.round((d.value - d.compare) * 100) / 100;
  if (!delta) return { dir: 'same' as const, good: null, amount: '', text: `gleich viel ${d.compareText.replace(/^als /, 'wie ')}` };
  const share = d.unit === 'money' && d.compare > 0 ? Math.round((Math.abs(delta) / d.compare) * 100) : null;
  return { dir: delta > 0 ? ('up' as const) : ('down' as const), good: delta > 0 === (better === 'more'), amount: share ? `${share}\u00a0%` : tileText(Math.abs(delta), d), text: `${delta > 0 ? 'mehr' : 'weniger'} ${d.compareText}` };
}
/** runde Achse: höchster Wert und zwei bis vier Schritte; `whole` = nur ganze Zahlen (Anzahlen), `tight` = Linien, die weit über null liegen, beginnen nahe am kleinsten Wert */
export function tileScale(values: number[], whole = false, tight = false): { lo: number; hi: number; ticks: number[] } {
  const hi0 = Math.max(0, ...values);
  const min = Math.min(...values);
  const near = tight && values.length > 1 && min > hi0 / 2 && min < hi0;
  const lo0 = near ? min - (hi0 - min) * 0.4 : Math.min(0, ...values);
  const span = hi0 - lo0 || 1;
  const base = 10 ** Math.floor(Math.log10(span / 3));
  const steps = [1, 2, 2.5, 5, 10].map((k) => k * base).filter((k) => !whole || Number.isInteger(k));
  const step = steps.find((k) => span / k <= 4) ?? Math.max(whole ? 1 : 0, base * 10);
  const lo = Math.max(near ? 0 : -Infinity, Math.floor(lo0 / step + 1e-9) * step);
  const hi = Math.max(Math.ceil(hi0 / step - 1e-9) * step, lo + step);
  const ticks: number[] = [];
  for (let t = lo; t <= hi + step / 1e6; t += step) ticks.push(Math.round(t * 1e6) / 1e6);
  return { lo, hi, ticks };
}
