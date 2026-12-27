/**
 * Diagramme für Kacheln (Regel 112): Säulen, Ring, Balken, kleiner Verlauf. Farben nur über die --t-*-Tokens, damit sie
 * in Hell und Dunkel stimmen. Jede Farbe hat eine Beschriftung; Vorleseprogramme bekommen die Werte als Tabelle.
 */
import { formatNumber } from './format';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { cx } from './util';

/** Farbe einer Datenreihe = Name eines --t-*-Tokens */
export type ChartColor = 's1' | 's2' | 's3' | 's4' | 's5' | 's6' | 'in' | 'out' | 'now' | 'prev' | 'fill-ok' | 'fill-warn' | 'fill-crit';
const fill = (c: ChartColor) => `var(--t-${c})`;
const num = (v: number) => formatNumber(v);

/** Runde Achsenschritte, die alle Werte und 0 einschliessen */
export function axisTicks(min: number, max: number, count = 4): number[] {
  const lo = Math.min(0, min);
  const hi = Math.max(0, max);
  if (lo === hi) return [0, 1];
  const raw = (hi - lo) / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = Math.max([1, 2, 2.5, 5, 10].find((f) => f * mag >= raw)! * mag, Number.isInteger(min) && Number.isInteger(max) ? 1 : 0);
  const out: number[] = [];
  for (let i = Math.floor(lo / step); i <= Math.ceil(hi / step); i++) out.push(Number((i * step).toFixed(6)));
  return out;
}

function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    setW(el.clientWidth);
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

const Swatch = ({ color }: { color: ChartColor }) => <i className="inline-block size-[11px] rounded-[3px] shrink-0" style={{ background: fill(color) }} aria-hidden />;

export interface ChartSeries {
  name: string;
  color: ChartColor;
  values: number[];
}

/**
 * Säulen je Zeitabschnitt. `mirror`: die zweite Reihe zeigt nach unten (Einnahmen oben, Ausgaben unten).
 * `labels`: leere Beschriftung = nicht angeschrieben; `titles`: voller Name für Hinweis und Tabelle.
 */
export function ColumnChart({ label, labels, titles = labels, series, mirror = false, height = 200, format = num, onOpen }: { label: string; labels: string[]; titles?: string[]; series: ChartSeries[]; mirror?: boolean; height?: number; format?: (v: number) => string; /** Klick auf eine Säule (`at`) bzw. auf den Namen einer Reihe (`at` = null) öffnet die passende Liste; ohne Wert kein Klick */ onOpen?: (at: number | null, series: number) => void }) {
  const [ref, w] = useWidth();
  const [at, setAt] = useState<number | null>(null);
  const signed = series.map((s, i) => (mirror && i === 1 ? s.values.map((v) => -v) : s.values));
  const ticks = axisTicks(Math.min(...signed.flat()), Math.max(...signed.flat()));
  const max = ticks[ticks.length - 1]!;
  const min = ticks[0]!;
  const left = 12 + 7 * Math.max(...ticks.map((t) => num(Math.abs(t)).length));
  const y = (v: number) => 8 + ((height - 28 - 8) * (max - v)) / (max - min);
  const step = Math.max(0, w - left) / labels.length;
  const side = mirror ? 1 : series.length;
  const bar = Math.max(2, Math.min(mirror ? 18 : 16, (step * (mirror ? 0.5 : 0.76)) / side - (side > 1 ? 2 : 0)));
  const barX = (i: number, s: number) => {
    const cx0 = left + step * i + step / 2;
    return side === 1 ? cx0 - bar / 2 : cx0 - (side * (bar + 2) - 2) / 2 + s * (bar + 2);
  };
  const rect = (x: number, v: number) => {
    const y0 = y(0);
    const y1 = y(v);
    const r = Math.min(4, Math.abs(y1 - y0), bar / 2);
    const d = v > 0 ? 1 : -1;
    return `M${x},${y0}V${y1 + d * r}q0,${-d * r} ${r},${-d * r}H${x + bar - r}q${r},0 ${r},${d * r}V${y0}Z`;
  };
  // schmal: nur so viele Beschriftungen, wie nebeneinander Platz haben
  const longest = Math.max(...labels.map((l) => l.length));
  const every = Math.max(1, Math.ceil((longest * 7 + 6) / Math.max(1, step)));
  return (
    <div className="min-w-0">
      {series.length > 1 ? (
        <div className="flex flex-wrap gap-x-4 gap-y-1 mb-2 text-xs text-[var(--t-sec)]" aria-hidden={!onOpen}>
          {series.map((s, i) =>
            onOpen && s.values.some(Boolean) ? (
              <button key={s.name} type="button" className="inline-flex items-center gap-1.5 hover:underline" onClick={() => onOpen(null, i)}>
                <Swatch color={s.color} />
                {s.name}
              </button>
            ) : (
              <span key={s.name} className="inline-flex items-center gap-1.5">
                <Swatch color={s.color} />
                {s.name}
              </span>
            ),
          )}
        </div>
      ) : null}
      <div ref={ref} className="relative" onPointerLeave={() => setAt(null)} style={{ height }} aria-hidden={!onOpen}>
        {w ? (
          <svg aria-hidden width={w} height={height} className="block overflow-visible text-xs tabular-nums" fill="var(--t-dim)">
            {ticks.map((t) => (
              <g key={t}>
                <line x1={left} x2={w} y1={y(t)} y2={y(t)} stroke="var(--t-line)" strokeWidth={t === 0 ? 1.6 : 1} />
                <text x={left - 8} y={y(t) + 4} textAnchor="end">
                  {num(Math.abs(t))}
                </text>
              </g>
            ))}
            {at != null ? <rect x={left + step * at} y={8} width={step} height={height - 36} fill="var(--t-track)" opacity={0.5} rx={4} /> : null}
            {labels.map((l, i) => {
              const cx0 = left + step * i + step / 2;
              return (
                <g key={i}>
                  {signed.map((vals, s) => {
                    return vals[i] ? <path key={s} d={rect(barX(i, s), vals[i]!)} fill={fill(series[s]!.color)} /> : null;
                  })}
                  {l && i % every === 0 ? (
                    <text x={cx0} y={height - 8} textAnchor="middle">
                      {l}
                    </text>
                  ) : null}
                  <rect x={left + step * i} y={0} width={step} height={height} fill="transparent" onPointerEnter={() => setAt(i)} onPointerDown={() => setAt(i)} />
                </g>
              );
            })}
          </svg>
        ) : null}
        {onOpen && w
          ? labels.flatMap((_, i) =>
              signed.map((vals, s) => {
                if (!vals[i]) return null;
                // Fläche etwas grösser als die Säule, damit auch kleine Werte zu treffen sind
                const top = Math.min(y(0), y(vals[i]!));
                const h = Math.max(24, Math.abs(y(vals[i]!) - y(0)));
                return (
                  <button
                    key={`${i}-${s}`}
                    type="button"
                    className="absolute z-[2] rounded cursor-pointer"
                    style={{ left: barX(i, s) - 1, width: bar + 2, top: vals[i]! > 0 ? Math.max(0, y(0) - h) : top, height: h }}
                    aria-label={`${titles[i]}, ${series[s]!.name}: ${format(series[s]!.values[i]!)} anzeigen`}
                    onPointerEnter={() => setAt(i)}
                    onFocus={() => setAt(i)}
                    onBlur={() => setAt(null)}
                    onClick={() => onOpen(i, s)}
                  />
                );
              }),
            )
          : null}
        {at != null && w ? (
          <div aria-hidden className="absolute z-[3] pointer-events-none rounded-lg bg-[#0f1730] text-white text-xs px-2.5 py-2 shadow-lg whitespace-nowrap" style={{ top: 0, ...(at < labels.length / 2 ? { left: left + step * (at + 1) + 4 } : { right: w - (left + step * at) + 4 }) }}>
            <b className="block mb-1">{titles[at]}</b>
            {series.map((s) => (
              <span key={s.name} className="flex justify-between gap-3">
                <span>{s.name}</span>
                <span className="tabular-nums font-semibold">{format(s.values[at] ?? 0)}</span>
              </span>
            ))}
          </div>
        ) : null}
      </div>
      <table className="sr-only">
        <caption>{label}</caption>
        <thead>
          <tr>
            <th scope="col">Zeitraum</th>
            {series.map((s) => (
              <th key={s.name} scope="col">
                {s.name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {titles.map((t, i) => (
            <tr key={i}>
              <th scope="row">{t}</th>
              {series.map((s) => (
                <td key={s.name}>{format(s.values[i] ?? 0)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Zeile einer Kachel: mit `onOpen` ein Knopf über die ganze Breite, sonst nur Text */
export function TileRow({ onOpen, className, children, testId }: { onOpen?: () => void; className?: string; children: ReactNode; testId?: string }) {
  return onOpen ? (
    <button type="button" onClick={onOpen} className={cx('w-full text-left rounded-lg hover:bg-[var(--default)]', className)} data-testid={testId}>
      {children}
    </button>
  ) : (
    <div className={className} data-testid={testId}>
      {children}
    </div>
  );
}

export interface ChartPart {
  name: string;
  value: number;
  color: ChartColor;
  /** Text statt der Zahl */
  text?: ReactNode;
  /** Klick auf die Zeile oder den Ringabschnitt öffnet die Liste mit genau diesem Teil */
  onOpen?: () => void;
}
/** Ring mit Summe in der Mitte; jede Farbe steht mit Name und Wert daneben */
export function DonutChart({ label, parts, center, sub, children }: { label: string; parts: ChartPart[]; center: ReactNode; sub?: string; children?: ReactNode }) {
  const total = parts.reduce((s, p) => s + p.value, 0);
  const R = 68;
  const C = 2 * Math.PI * R;
  const many = parts.filter((p) => p.value > 0).length > 1;
  let off = 0;
  const big = String(center).length > 7;
  return (
    <div className="@container flex-1 flex flex-col justify-center">
      <div className="flex flex-col @[300px]:flex-row items-center gap-x-5 gap-y-3">
        <svg viewBox="0 0 160 160" className="block shrink-0 w-[148px] @[380px]:w-[172px]" role="img" aria-label={`${label}: ${parts.map((p) => `${p.name} ${p.value}`).join(', ')}`}>
          <circle cx="80" cy="80" r={R} fill="none" stroke="var(--t-track)" strokeWidth="20" />
          {parts.map((p) => {
            const len = total ? (p.value / total) * C : 0;
            const start = off;
            off += len;
            return p.value ? <circle key={p.name} onClick={p.onOpen} className={p.onOpen ? 'cursor-pointer' : undefined} cx="80" cy="80" r={R} fill="none" stroke={fill(p.color)} strokeWidth="20" strokeDasharray={`${Math.max(1.5, len - (many ? 3 : 0))} ${C}`} strokeDashoffset={-start} transform="rotate(-90 80 80)" /> : null;
          })}
          <text className="pointer-events-none" x="80" y={sub ? 83 : 88} textAnchor="middle" fontSize={big ? 19 : 26} fontWeight="720" letterSpacing="-0.02em" fill="var(--t-text)">
            {center}
          </text>
          {sub ? (
            <text className="pointer-events-none" x="80" y="100" textAnchor="middle" fontSize="12" fill="var(--t-dim)">
              {sub}
            </text>
          ) : null}
        </svg>
        <ul className="w-full min-w-0 flex-1 text-[13px]">
          {parts.map((p) => (
            <li key={p.name} className="border-t border-[var(--t-line)] first:border-t-0 min-w-0">
              <TileRow onOpen={p.onOpen} className="flex items-center gap-2 py-[7px] min-w-0">
                <Swatch color={p.color} />
                <span className="min-w-0 flex-1 truncate">{p.name}</span>
                <span className="font-semibold tabular-nums whitespace-nowrap">{p.text ?? num(p.value)}</span>
              </TileRow>
            </li>
          ))}
          {children}
        </ul>
      </div>
    </div>
  );
}

export interface BarItem {
  key: string;
  name: string;
  value: number;
  text: ReactNode;
  color?: ChartColor;
  onOpen?: () => void;
}
/** Waagrechte Balken mit Name und Wert; `mark` = Grenzwert als Strich (gleiche Einheit wie `value`) */
export function BarList({ items, max = Math.max(...items.map((i) => i.value), 0), mark }: { items: BarItem[]; max?: number; mark?: number }) {
  const pct = (v: number) => `${max > 0 ? Math.max(0, Math.min(100, (v / max) * 100)) : 0}%`;
  return (
    <ul className="grid gap-3 content-start">
      {items.map((i) => (
        <li key={i.key} className="min-w-0">
          <TileRow onOpen={i.onOpen}>
            <span className="flex justify-between gap-3 text-[13.5px] font-medium">
              <span className="truncate">{i.name}</span>
              <span className="tabular-nums whitespace-nowrap">{i.text}</span>
            </span>
            <span className="relative block mt-1.5 h-[9px] rounded-full bg-[var(--t-track)]" aria-hidden>
              <span className="block h-full rounded-full" style={{ width: pct(i.value), background: fill(i.color ?? 'now') }} />
              {mark != null ? <span className="absolute -inset-y-[3px] w-0.5 bg-[var(--t-text)]" style={{ left: pct(mark) }} /> : null}
            </span>
          </TileRow>
        </li>
      ))}
    </ul>
  );
}

/** Kleiner Verlauf ohne Achsen unter einer Kennzahl */
export function Sparkline({ values, className }: { values: number[]; className?: string }) {
  const max = Math.max(...values);
  const min = Math.min(...values, max * 0.8);
  const pts = values.map((v, i) => `${(i * 200) / (values.length - 1)},${max === min ? 30 : 30 - ((v - min) / (max - min)) * 26}`).join('L');
  return (
    <span className={cx('w-full', className)} aria-hidden>
      <svg viewBox="0 0 200 34" preserveAspectRatio="none" className="block w-full h-[34px]">
        <path d={`M${pts}L200,34L0,34Z`} fill="var(--t-spark)" opacity="0.16" />
        <path d={`M${pts}`} fill="none" stroke="var(--t-spark)" strokeWidth="2" vectorEffect="non-scaling-stroke" />
      </svg>
    </span>
  );
}
