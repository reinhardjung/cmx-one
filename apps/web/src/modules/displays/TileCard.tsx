/**
 * Eine Kachel (Regel 113): dieselbe Komponente auf Displays, in den Editoren und in Dashboards. Sie zeigt nur, was der
 * Server fertig gerechnet hat (`TileView`), kennt also keine Datensätze. Grösse: passt sich dem Platz an; auf einem
 * Bildschirm gibt `scale` eine gemeinsame Schriftgrösse für alle Kacheln vor. Farben: nur --t-* (tiles.css). Reines SVG
 * ohne Animation, damit auch ein Raspberry Pi nichts nachrechnen muss.
 */
import { regionTimeZone, TEMPLATE_DESIGNS, tileSource, weatherKind, weatherText, type TileHealth, type TilePart, type TileView, type WeatherKind, isLightHtml, lightToHtml, lightToPlain } from '@cmx/contracts';
import {
  Boxes,
  Box,
  Calendar,
  Cctv,
  CircleCheck,
  Clock,
  Cloud,
  CloudDrizzle,
  CloudFog,
  CloudLightning,
  CloudMoon,
  CloudRain,
  CloudSnow,
  CloudSun,
  CreditCard,
  DatabaseBackup,
  Files,
  FolderKanban,
  Globe,
  Laptop,
  ListChecks,
  Moon,
  Package,
  Receipt,
  RefreshCw,
  ScrollText,
  Server,
  ShieldCheck,
  Siren,
  Sun,
  Ticket,
  Timer,
  Users,
  type LucideIcon,
} from '@cmx/core';
import { createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { isAmountColumn, tileColumn, tileNumber, tileScale, tileShort, tileText, tileTrend } from './tile-format';
import './tiles.css';

export const TILE_ICONS: Record<string, LucideIcon> = {
  receipts: Receipt,
  payments: CreditCard,
  articles: Package,
  contacts: Users,
  agreements: ScrollText,
  servers: Server,
  instances: Boxes,
  files: Files,
  tickets: Ticket,
  projects: FolderKanban,
  tasks: ListChecks,
  time: Timer,
  calendar: Calendar,
  inventory: Laptop,
  reachability: Globe,
  updates: RefreshCw,
  security: ShieldCheck,
  incidents: Siren,
  backups: DatabaseBackup,
  devices: Laptop,
  cameras: Cctv,
  general: Clock,
};
/** Klasse mit den Farben eines Designs */
export const designClass = (d: (typeof TEMPLATE_DESIGNS)[number]['key']) => (d === 'light' ? 't-light' : 't-dark');

const time = (d: Date) => new Intl.DateTimeFormat('de-CH', { timeZone: regionTimeZone(), hour: '2-digit', minute: '2-digit' }).format(d);
const day = (d: Date) => new Intl.DateTimeFormat('de-CH', { timeZone: regionTimeZone(), weekday: 'long', day: 'numeric', month: 'long' }).format(d);
export function useClock(ms = 10_000) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return { time: time(now), day: day(now) };
}

/** Platz der Kachel ohne Rücksicht auf Skalierung des Bildschirms (clientWidth) */
function useSize() {
  const ref = useRef<HTMLElement | null>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => setSize((s) => (s && s.w === el.clientWidth && s.h === el.clientHeight ? s : { w: el.clientWidth, h: el.clientHeight }));
    read();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(read) : null;
    ro?.observe(el);
    return () => ro?.disconnect();
  }, []);
  return { ref, size };
}

const WORD: Record<TileHealth, string> = { ok: 'Gut', warning: 'Ansehen', critical: 'Handeln' };
const COLOR: Record<TileHealth, string> = { ok: 'var(--t-ok)', warning: 'var(--t-warn)', critical: 'var(--t-crit)' };
/** Zeichen je Zustand: Form und Farbe, nie nur Farbe */
function Mark({ health }: { health: TileHealth }) {
  return (
    <svg viewBox="0 0 24 24" className="tile-mark" role="img" aria-label={WORD[health]}>
      {health === 'ok' ? <circle cx="12" cy="12" r="11" fill="var(--t-ok)" /> : health === 'warning' ? <path d="M12 2.2 23 21.5H1z" fill="var(--t-warn)" stroke="var(--t-warn)" strokeWidth="1.6" strokeLinejoin="round" /> : <rect x="1.5" y="1.5" width="21" height="21" rx="6" fill="var(--t-crit)" />}
      <path d={health === 'ok' ? 'M7 12.4l3.3 3.3L17 9' : health === 'warning' ? 'M12 9v5.4M12 17.6v.4' : 'M8 8l8 8M16 8l-8 8'} fill="none" stroke="var(--mark, var(--hole))" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
function Arrow({ dir, good }: { dir: 'up' | 'down' | 'same'; good: boolean | null }) {
  return (
    <span className="tile-arrow" data-good={good ?? undefined} aria-hidden>
      <svg viewBox="0 0 20 20">{dir === 'same' ? <path d="M3 10h14" stroke="currentColor" strokeWidth="4" /> : <path d={dir === 'up' ? 'M10 3l7 11H3z' : 'M10 17l7-11H3z'} fill="currentColor" />}</svg>
    </span>
  );
}

interface Space {
  view: TileView;
  /** Platz unter der Überschrift */
  w: number;
  h: number;
  k: number;
}
const seriesColor = (i: number) => `var(--t-s${(i % 6) + 1})`;
/** eine Reihe in der Farbe der Kachel; Einnahmen und Ausgaben grün und rot, dieses und letztes Jahr kräftig und blass */
/** Stufen tragen ihre Bedeutung, nicht die Farbe ihrer Position */
const LEVEL_COLOR: Record<string, string> = { Kritisch: 'var(--t-crit)', Hoch: 'var(--t-warn)', Mittel: 'var(--t-s1)', 'Niedrig und Info': 'var(--t-faint)' };
/** Verlauf für Flächen und Säulen: oben kräftig, unten blasser */
function Fade({ id, color, from, to }: { id: string; color: string; from: number; to: number }) {
  return (
    <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" style={{ stopColor: color, stopOpacity: from }} />
      <stop offset="1" style={{ stopColor: color, stopOpacity: to }} />
    </linearGradient>
  );
}
const colorsOf = (names: string[]): { color: string; faint?: boolean }[] =>
  names.map((n, i) => (n === 'Einnahmen' ? { color: 'var(--t-ok)' } : n === 'Ausgaben' ? { color: 'var(--t-crit)' } : /^\d{4}$/.test(n) ? { color: 'var(--main)', faint: i > 0 } : { color: names.length === 1 ? 'var(--main)' : seriesColor(i) }));
/** null ist bei „weniger ist besser“ nie ein Problem */
const alarming = (p: TilePart, view: TileView) => !!p.health && p.health !== 'ok' && !(p.value === 0 && view.better === 'less');
const useful = (parts: TilePart[]) => parts.filter((p) => Number.isFinite(p.value));

/* ------------------------------------------------------------------------------- Typen */
function Figure({ view, w, h, k }: Space) {
  const d = view.data;
  const n = tileNumber(d.value, d.unit, d.currency);
  const unit = n.unit || (d.of != null ? `/ ${tileText(d.of, d)}` : '');
  const trend = tileTrend(d, view.better);
  const sub = trend || d.caption;
  const goal = view.target != null && d.value != null ? Math.max(0, Math.min(1, d.value / view.target)) : null;
  if (h < 105 * k) {
    // eine Rasterzeile hoch: Zahl links, Vergleich rechts daneben
    const size = Math.min(h * 0.92, w / ((n.text.length + unit.length * 0.4) * 0.6));
    return (
      <div className="tile-short">
        <div className="tile-figure" style={{ fontSize: size, margin: 0 }}>
          {n.text}
          {unit ? <small>{unit}</small> : null}
        </div>
        {trend && trend.dir !== 'same' && (n.text.length + unit.length * 0.4) * size * 0.6 + (trend.amount.length * 14 + 70) * k < w ? (
          <p className="tile-sub" title={`${trend.amount} ${trend.text}`}>
            <Arrow dir={trend.dir} good={trend.good} />
            <b>{trend.amount}</b>
          </p>
        ) : d.caption && !trend ? (
          <p className="tile-sub">
            <span>{d.caption}</span>
          </p>
        ) : null}
      </div>
    );
  }
  // „5 / 6“: je Stück ein Feld, ab 13 ein Balken
  const share = goal == null && d.of && d.value != null ? { value: Math.max(0, Math.min(d.of, d.value)), of: d.of } : null;
  const subH = (sub ? 44 : 0) * k;
  const goalH = (goal != null ? 58 : share ? 28 : 0) * k;
  const points = d.series.points.map((p) => p.values[0]).filter((v): v is number => v != null);
  // kleiner Verlauf nur, wenn die Zahl trotzdem gross bleibt
  const sparkH = goal == null && !share && points.length > 2 && new Set(points).size > 1 && h > 190 * k ? Math.min(66 * k, h * 0.3) : 0;
  const room = h - subH - goalH - sparkH - 10 * k;
  const size = Math.max(22 * k, Math.min(room * 0.92, w / (n.text.length * 0.6 + (unit ? unit.length * 0.25 + 0.15 : 0)), 104 * k));
  return (
    <>
      <div className="tile-figure" style={{ fontSize: size }}>
        {n.text}
        {unit ? <small>{unit}</small> : null}
      </div>
      {goal != null ? (
        <>
          <div className="tile-bar">
            <i style={{ width: `${goal * 100}%` }} />
          </div>
          <p className="tile-goal">
            {Math.round((d.value! / view.target!) * 100)} % von {tileText(view.target, d)}
          </p>
        </>
      ) : null}
      {sub ? (
        <p className="tile-sub">
          {trend ? (
            <>
              <Arrow dir={trend.dir} good={trend.good} />
              {trend.amount ? <b>{trend.amount}</b> : null}
              <span>{trend.text}</span>
            </>
          ) : (
            <span>{d.caption}</span>
          )}
        </p>
      ) : null}
      {share ? (
        <div className="tile-share" aria-hidden>
          {share.of <= 12 ? Array.from({ length: share.of }, (_, i) => <i key={i} data-on={i < share.value || undefined} />) : <i data-on style={{ flexGrow: share.value }} />}
          {share.of > 12 && share.of > share.value ? <i style={{ flexGrow: share.of - share.value }} /> : null}
        </div>
      ) : null}
      {sparkH ? <Spark values={d.series.points.map((p) => p.values[0] ?? null)} w={w + 56 * k} h={sparkH + 24 * k} k={k} /> : null}
    </>
  );
}
const linePath = (pts: ([number, number] | null)[]) => {
  let d = '';
  let open = false;
  for (const p of pts) {
    if (!p) open = false;
    else {
      d += `${open ? 'L' : 'M'}${p[0].toFixed(1)},${p[1].toFixed(1)}`;
      open = true;
    }
  }
  return d;
};
/** Weiche Linie durch alle Punkte ohne Überschwingen (monotone Kurve); Lücken bleiben Lücken */
function smoothPath(pts: ([number, number] | null)[]): string {
  const runs: [number, number][][] = [[]];
  for (const p of pts) {
    if (p) runs.at(-1)!.push(p);
    else if (runs.at(-1)!.length) runs.push([]);
  }
  return runs
    .map((r) => {
      if (r.length < 3) return linePath(r);
      const slope = r.slice(1).map((p, i) => (p[1] - r[i]![1]) / (p[0] - r[i]![0] || 1));
      const t = r.map((_, i) => {
        const [a, b] = [slope[i - 1] ?? slope[0]!, slope[i] ?? slope.at(-1)!];
        return a * b <= 0 ? 0 : (2 * a * b) / (a + b);
      });
      return r.reduce((d, p, i) => {
        if (!i) return `M${p[0].toFixed(1)},${p[1].toFixed(1)}`;
        const q = r[i - 1]!;
        const dx = (p[0] - q[0]) / 3;
        return `${d}C${(q[0] + dx).toFixed(1)},${(q[1] + dx * t[i - 1]!).toFixed(1)} ${(p[0] - dx).toFixed(1)},${(p[1] - dx * t[i]!).toFixed(1)} ${p[0].toFixed(1)},${p[1].toFixed(1)}`;
      }, '');
    })
    .join('');
}
function Spark({ values, w, h, k }: { values: (number | null)[]; w: number; h: number; k: number }) {
  const id = useId();
  const known = values.filter((v): v is number => v != null);
  const [lo, hi] = [Math.min(...known), Math.max(...known)];
  const top = 14 * k;
  const pts = values.map((v, i): [number, number] | null => (v == null ? null : [(i / Math.max(1, values.length - 1)) * w, top + (h - top - 26 * k) * (hi === lo ? 0.5 : 1 - (v - lo) / (hi - lo))]));
  const first = pts.findIndex(Boolean);
  const last = pts.reduce((a, p, i) => (p ? i : a), 0);
  return (
    <svg className="chart tile-spark" width={w} height={h} aria-hidden>
      <defs>
        <Fade id={id} color="var(--tone)" from={0.42} to={0.02} />
      </defs>
      {pts.every(Boolean) ? <path d={`${smoothPath(pts)}L${pts[last]![0]},${h}L${pts[first]![0]},${h}Z`} fill={`url(#${id})`} /> : null}
      <path d={smoothPath(pts)} fill="none" stroke="var(--tone)" strokeWidth={3.5 * k} strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}
/** Beschriftung der Zeitachse: so viele, wie nebeneinander passen; die letzte immer */
const labelStep = (labels: string[], w: number, k: number) => Math.max(1, Math.ceil((labels.length * (Math.max(1, ...labels.map((l) => l.length)) * 12 + 18) * k) / Math.max(1, w)));
function Limits({ view, y, x1, x2, lo = 0, hi, k }: { view: TileView; y: (v: number) => number; x1: number; x2: number; lo?: number; hi: number; k: number }) {
  return (
    <>
      {(['warn', 'crit'] as const).map((key) => {
        const v = view[key];
        return v != null && v > 0 && v >= lo && v <= hi ? <line key={key} x1={x1} x2={x2} y1={y(v)} y2={y(v)} stroke={key === 'crit' ? 'var(--t-crit)' : 'var(--t-warn)'} strokeWidth={2.5 * k} strokeDasharray={`${9 * k} ${8 * k}`} /> : null;
      })}
    </>
  );
}
function Line({ view, w, h, k }: Space) {
  const id = useId();
  const { names, points } = view.data.series;
  const all = points.flatMap((p) => p.values).filter((v): v is number => v != null);
  const { lo, hi, ticks: every } = tileScale(all, view.data.unit === 'count', view.type === 'line');
  // flach: nur jede zweite Linie
  const thin = (h - 48 * k) / Math.max(1, every.length - 1) < 26 * k ? 2 : 1;
  const ticks = every.filter((_, i) => i % thin === 0);
  const fill = view.type === 'area';
  const colors = colorsOf(names);
  const lastOf = names.map((_, s) => points.reduce((a, p, i) => (p.values[s] != null ? i : a), -1));
  const endText = names.map((_, s) => (lastOf[s]! >= 0 ? tileShort(points[lastOf[s]!]!.values[s]!, view.data) : ''));
  const L = (Math.max(...ticks.map((t) => tileShort(t, view.data).length)) * 12.5 + 14) * k;
  const R = (Math.max(1, ...endText.map((t) => t.length)) * 15 + 24) * k;
  const [T, B] = [14 * k, 34 * k];
  const X = (i: number) => L + (i * (w - L - R)) / Math.max(1, points.length - 1);
  const Y = (v: number) => T + (h - T - B) * (1 - (v - lo) / (hi - lo));
  const step = labelStep(points.map((p) => p.label), w - L - R, k);
  // Endwerte mehrerer Linien: Abstand halten
  const ends = names.map((_, s) => ({ s, y: lastOf[s]! >= 0 ? Y(points[lastOf[s]!]!.values[s]!) : 0 })).filter((e) => lastOf[e.s]! >= 0).sort((a, b) => a.y - b.y);
  ends.forEach((e, i) => (e.y = i ? Math.max(e.y, ends[i - 1]!.y + 26 * k) : e.y));
  const over = Math.max(0, (ends.at(-1)?.y ?? 0) - Y(lo));
  ends.forEach((e) => (e.y -= over));
  return (
    <svg className="chart" width={w} height={h} role="img" aria-label={view.title}>
      {ticks.map((t) => (
        <g key={t}>
          <line x1={L} x2={w - R + 8 * k} y1={Y(t)} y2={Y(t)} stroke="var(--t-line)" strokeWidth={1.5 * k} strokeDasharray={t === lo ? undefined : `${2 * k} ${7 * k}`} strokeLinecap="round" />
          <text x={L - 10 * k} y={Y(t) + 7 * k} textAnchor="end">
            {tileShort(t, view.data)}
          </text>
        </g>
      ))}
      <Limits view={view} y={Y} x1={L} x2={w - R + 8 * k} lo={lo} hi={hi} k={k} />
      {points.map((p, i) => ((points.length - 1 - i) % step === 0 && p.label ? <text key={i} x={X(i)} y={h - 4 * k} textAnchor="middle">{p.label}</text> : null))}
      {names.map((n, s) => {
        const pts = points.map((p, i): [number, number] | null => (p.values[s] == null ? null : [X(i), Y(p.values[s]!)]));
        const known = pts.filter((p): p is [number, number] => !!p);
        if (!known.length) return null;
        const end = known.at(-1)!;
        return (
          <g key={n + s} opacity={colors[s]!.faint ? 0.45 : 1}>
            {(fill || names.length === 1) && pts.slice(pts.findIndex(Boolean), lastOf[s]! + 1).every(Boolean) ? (
              <>
                <defs>
                  <Fade id={`${id}${s}`} color={colors[s]!.color} from={fill ? 0.5 : 0.22} to={fill ? 0.04 : 0} />
                </defs>
                <path d={`${smoothPath(pts)}L${end[0]},${Y(Math.max(0, lo))}L${known[0]![0]},${Y(Math.max(0, lo))}Z`} fill={`url(#${id}${s})`} />
              </>
            ) : null}
            <path d={smoothPath(pts)} fill="none" stroke={colors[s]!.color} strokeWidth={5 * k} strokeLinejoin="round" strokeLinecap="round" />
            <circle cx={end[0]} cy={end[1]} r={18 * k} fill={colors[s]!.color} opacity="0.22" />
            <circle cx={end[0]} cy={end[1]} r={9 * k} fill={colors[s]!.color} stroke="var(--hole)" strokeWidth={4 * k}>
              <title>{`${n}: ${tileText(points[lastOf[s]!]!.values[s]!, view.data)}`}</title>
            </circle>
          </g>
        );
      })}
      {ends.map((e) => (
        <text key={e.s} className="v" x={X(lastOf[e.s]!) + 17 * k} y={e.y + 8 * k}>
          {endText[e.s]}
        </text>
      ))}
    </svg>
  );
}
function Columns({ view, w, h, k }: Space) {
  const id = useId();
  const { names, points } = view.data.series;
  const stacked = view.type === 'stacked';
  const colors = colorsOf(names);
  const total = (vs: (number | null)[]) => vs.reduce<number>((a, v) => a + (v ?? 0), 0);
  const tops = stacked ? points.map((p) => total(p.values)) : points.flatMap((p) => p.values).filter((v): v is number => v != null);
  const { lo, hi } = tileScale(tops, view.data.unit === 'count');
  const [T, B] = [30 * k, 34 * k];
  const slot = w / Math.max(1, points.length);
  const per = stacked ? 1 : Math.max(1, names.length);
  const gap = 3 * k;
  const bw = Math.min(72 * k, (slot * (per > 1 ? 0.74 : 0.62) - gap * (per - 1)) / per);
  const Y = (v: number) => T + (h - T - B) * (1 - (v - lo) / (hi - lo));
  const step = labelStep(points.map((p) => p.label), w, k);
  // Werte über den Säulen: alle, wenn sie passen, sonst nur höchster und letzter
  const texts = (stacked ? points.map((p) => total(p.values)) : points.map((p) => p.values[0] ?? null)).map((v) => (v ? tileShort(v, view.data) : ''));
  const roomy = per === 1 && Math.max(...texts.map((t) => t.length)) * 15 * k + 8 * k < slot;
  const peak = texts.length ? tops.indexOf(Math.max(...tops)) : -1;
  const bar = (x: number, y0: number, y1: number, round: boolean, key: string, c: { color: string; faint?: boolean }, title: string, s: number) => {
    const [top, bottom] = y0 < y1 ? [y0, y1] : [y1, y0];
    const r = round ? Math.min(10 * k, bw / 2, bottom - top) : 0;
    return (
      <path key={key} d={`M${x},${bottom}V${top + r}q0,${-r} ${r},${-r}H${x + bw - r}q${r},0 ${r},${r}V${bottom}Z`} fill={stacked ? c.color : `url(#${id}${s})`} opacity={c.faint ? 0.45 : 1}>
        <title>{title}</title>
      </path>
    );
  };
  return (
    <svg className="chart" width={w} height={h} role="img" aria-label={view.title}>
      <defs>
        {colors.map((c, i) => (
          <Fade key={i} id={`${id}${i}`} color={c.color} from={1} to={0.55} />
        ))}
      </defs>
      {/* blasse Bahn hinter jeder Säule: auch leere Tage sind zu sehen */}
      {points.map((_, i) => (
        <rect key={i} x={i * slot + (slot - bw * per - gap * (per - 1)) / 2} y={T} width={bw * per + gap * (per - 1)} height={Math.max(0, Y(0) - T)} rx={Math.min(10 * k, bw / 2)} fill="var(--t-track)" opacity="0.38" />
      ))}
      <Limits view={view} y={Y} x1={0} x2={w} hi={hi} k={k} />
      {points.map((p, i) => {
        const x0 = i * slot + (slot - bw * per - gap * (per - 1)) / 2;
        let sum = 0;
        return (
          <g key={i}>
            {p.values.map((v, s) => {
              if (!v) return null;
              const from = stacked ? sum : 0;
              if (stacked) sum += v;
              const lastPart = !stacked || !p.values.slice(s + 1).some(Boolean);
              return bar(stacked ? x0 : x0 + s * (bw + gap), Y(from + v), Y(from) - (stacked && s ? 2.5 * k : 0), lastPart, String(s), colors[s]!, `${[p.label, names.length > 1 ? names[s] : ''].filter(Boolean).join(' ')}: ${tileText(v, view.data)}`, s);
            })}
            {per === 1 && texts[i] && (roomy || ((i === peak || i === points.length - 1) && !(i === points.length - 1 && points.length - 1 - peak < 3 && i !== peak))) ? (
              <text className="v" x={Math.min(w - (texts[i]!.length * 7.5) * k, Math.max(texts[i]!.length * 7.5 * k, x0 + bw / 2))} y={Math.min(Y(stacked ? total(p.values) : (p.values[0] ?? 0)), Y(0)) - 9 * k} textAnchor="middle">
                {texts[i]}
              </text>
            ) : null}
            {(points.length - 1 - i) % step === 0 && p.label ? (
              <text x={Math.min(w - p.label.length * 5.5 * k, i * slot + slot / 2)} y={h - 4 * k} textAnchor="middle">
                {p.label}
              </text>
            ) : null}
          </g>
        );
      })}
      <line x1={0} x2={w} y1={Y(0)} y2={Y(0)} stroke="var(--t-line)" strokeWidth={2 * k} />
    </svg>
  );
}
function Gauge({ view, w, h, k }: Space) {
  const d = view.data;
  // ohne Ziel: Gesamtzahl, Prozent bis 100, sonst ein runder Wert über dem höchsten im Zeitraum
  const max = view.target ?? d.of ?? (d.unit === 'percent' ? 100 : tileScale([d.value ?? 0, ...d.series.points.map((p) => p.values[0] ?? 0)], d.unit === 'count').hi);
  const sw = Math.min(28 * k, h * 0.12);
  const r = Math.max(10, Math.min(w / 2 - sw * 1.4, h - sw * 1.1 - 36 * k));
  const [cx, cy] = [w / 2, sw * 1.1 + r + Math.max(0, (h - 36 * k - sw * 1.1 - r) / 2)];
  const at = (f: number, rr = r) => `${(cx - rr * Math.cos(Math.PI * f)).toFixed(1)},${(cy - rr * Math.sin(Math.PI * f)).toFixed(1)}`;
  const arc = (f: number) => `M${at(0)}A${r},${r} 0 0 1 ${at(f)}`;
  const f = Math.max(0.012, Math.min(1, (d.value ?? 0) / max));
  // schmaler Ring aussen: wo Gut aufhört und Gelb und Rot beginnen
  const at100 = (v: number | null) => (v != null && v > 0 && v < max ? v / max : null);
  const cut = view.better === 'less' ? ([[at100(view.warn), 'var(--t-warn)'], [at100(view.crit), 'var(--t-crit)']] as const) : ([[at100(view.crit), 'var(--t-warn)'], [at100(view.warn), 'var(--t-ok)']] as const);
  const cuts = cut.flatMap(([f0, color]) => (f0 == null ? [] : [{ f0, color }]));
  const firstColor = view.better === 'less' ? 'var(--t-ok)' : at100(view.crit) == null ? 'var(--t-warn)' : 'var(--t-crit)';
  const zones = cuts.length ? [{ f0: 0, color: firstColor }, ...cuts].map((z, i, all) => ({ from: z.f0 + (i ? 0.012 : 0), to: (all[i + 1]?.f0 ?? 1) - (i < all.length - 1 ? 0.012 : 0), color: z.color })).filter((z) => z.to > z.from) : [];
  const outer = r + sw * 0.85;
  const ring = (from: number, to: number) => `M${at(from, outer)}A${outer},${outer} 0 0 1 ${at(to, outer)}`;
  const text = tileText(d.value, d);
  const size = Math.min(r * 0.6, (r * 2 - sw * 4) / (text.length * 0.56), 92 * k);
  const note = view.target != null ? `Ziel ${tileText(view.target, d)}` : d.caption;
  return (
    <svg className="chart" width={w} height={h} role="img" aria-label={`${view.title}: ${text}`}>
      <path d={arc(1)} fill="none" stroke="var(--t-track)" strokeWidth={sw} strokeLinecap="round" />
      <path d={arc(f)} fill="none" stroke="var(--tone)" strokeWidth={sw} strokeLinecap="round" />
      {zones.map((z, i) => (
        <path key={i} d={ring(z.from, z.to)} fill="none" stroke={z.color} strokeWidth={5 * k} strokeLinecap="round" opacity="0.85" />
      ))}
      <text x={cx} y={cy - 4 * k} textAnchor="middle" style={{ fontSize: size, fontWeight: 720, fill: 'var(--fig)', letterSpacing: '-0.03em' }}>
        {text}
      </text>
      <text x={cx} y={cy + 30 * k} textAnchor="middle" style={{ fill: 'var(--t-sec)', fontSize: 23 * k }}>
        {note}
      </text>
    </svg>
  );
}
/** höchstens sechs Farben; der Rest steht als „Übrige“ */
function folded(parts: TilePart[]): TilePart[] {
  const p = useful(parts).filter((x) => x.value > 0);
  return p.length <= 6 ? p : [...p.slice(0, 5), { label: 'Übrige', value: Math.round(p.slice(5).reduce((a, x) => a + x.value, 0) * 100) / 100 }];
}
function Donut({ view, w, h, k }: Space) {
  const parts = folded(view.data.parts);
  const sum = parts.reduce((a, p) => a + p.value, 0);
  const byHealth = parts.length > 0 && parts.every((p) => p.health);
  const color = (p: TilePart, i: number) => (byHealth ? COLOR[p.health!] : (LEVEL_COLOR[p.label] ?? seriesColor(i)));
  const tall = h > w * 1.05;
  const D = tall ? Math.min(w, h - parts.length * 38 * k - 16 * k) : Math.min(h, w * 0.42);
  const sw = D * 0.14;
  const r = Math.max(8, (D - sw) / 2);
  const c = D / 2;
  let from = -Math.PI / 2;
  const gap = parts.length > 1 ? Math.min(0.08, (5 * k) / r) : 0;
  const point = (a: number) => `${(c + r * Math.cos(a)).toFixed(1)},${(c + r * Math.sin(a)).toFixed(1)}`;
  const middle = tileShort(sum, view.data);
  const texts = tileColumn(parts.map((p) => p.value), view.data);
  return (
    <div style={{ display: 'flex', flexDirection: tall ? 'column' : 'row', alignItems: 'center', gap: (tall ? 16 : 24) * k, height: '100%' }}>
      <svg className="chart" width={D} height={D} style={{ flex: 'none' }} role="img" aria-label={view.title}>
        {!sum ? <circle cx={c} cy={c} r={r} fill="none" stroke="var(--t-track)" strokeWidth={sw} /> : null}
        {parts.map((p, i) => {
          const to = from + (p.value / sum) * 2 * Math.PI;
          const [a, b] = [from + gap / 2, Math.max(from + gap / 2 + 0.01, to - gap / 2)];
          from = to;
          return parts.length === 1 ? (
            <circle key={i} cx={c} cy={c} r={r} fill="none" stroke={color(p, i)} strokeWidth={sw} />
          ) : (
            <path key={i} d={`M${point(a)}A${r},${r} 0 ${b - a > Math.PI ? 1 : 0} 1 ${point(b)}`} fill="none" stroke={color(p, i)} strokeWidth={sw}>
              <title>{`${p.label}: ${tileText(p.value, view.data)}`}</title>
            </path>
          );
        })}
        <text x={c} y={c} dy="0.35em" textAnchor="middle" style={{ fontSize: Math.min(D * 0.26, (D * 0.6) / (middle.length * 0.58)), fontWeight: 720, fill: 'var(--t-text)', letterSpacing: '-0.03em' }}>
          {middle}
        </text>
      </svg>
      <div className="tile-rows plain" style={{ width: tall ? '100%' : undefined, height: tall ? undefined : Math.min(h, parts.length * 54 * k), flex: tall ? '1 1 auto' : '1 1 0', minWidth: 0, margin: 0 }}>
        {parts.map((p, i) => (
          <div className="tile-row" key={i}>
            <span className="name">
              <i className="tile-key" style={{ background: color(p, i) }} />
              <Part label={p.label} />
            </span>
            <span className="val" style={{ color: 'var(--t-text)' }}>
              {view.data.unit === 'money' ? texts[i]!.split('\u00a0')[0] : texts[i]}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
function Bars({ view, h, k }: Space) {
  const rank = view.type === 'rank';
  const parts = useful(view.data.parts).slice(0, Math.max(1, Math.floor(h / ((rank ? 56 : 58) * k))));
  const max = view.data.unit === 'percent' ? 100 : Math.max(1e-9, ...parts.map((p) => p.value));
  const texts = tileColumn(parts.map((p) => p.value), view.data);
  return (
    <div className="tile-rows plain">
      {parts.map((p, i) => {
        const bad = alarming(p, view);
        const tone = bad ? COLOR[p.health!] : 'var(--main)';
        return (
          <div className="tile-row" key={i}>
            {rank ? <span className="pos">{i + 1}</span> : null}
            <div className="grow">
              <div className="line">
                <span className="name">
                  <Part label={p.label} />
                </span>
                <span className="val">{texts[i]}</span>
              </div>
              <div className="tile-bar" style={{ height: (rank ? 6 : 12) * k, marginTop: 6 * k }}>
                <i style={{ width: `${Math.max(p.value > 0 ? 2 : 0, Math.min(100, (p.value / max) * 100))}%`, background: tone }} />
              </div>
            </div>
            {!rank && bad ? <Mark health={p.health!} /> : null}
          </div>
        );
      })}
    </div>
  );
}
function StatusRows({ view, h, k }: Space) {
  const n = Math.max(1, Math.floor(h / (46 * k)));
  return (
    <div className="tile-rows">
      {view.data.parts.slice(0, n).map((p, i) => (
        <div className="tile-row" key={i}>
          <Mark health={p.health ?? 'ok'} />
          <span className="name">
            <Part label={p.label} />
          </span>
          <span className="val soft" style={p.health && p.health !== 'ok' ? { color: COLOR[p.health], fontWeight: 700 } : undefined}>
            {p.text ?? tileText(p.value, view.data)}
          </span>
        </div>
      ))}
    </div>
  );
}
function TableRows({ view, w, h, k }: Space) {
  const { columns, rows } = view.data.table;
  // schmal: erste Spalten und die letzte bleiben
  const n = Math.max(2, Math.min(columns.length, Math.floor(w / (132 * k))));
  const cols = columns.map((_, i) => i).filter((i) => i < n - 1 || i === columns.length - 1);
  const shown = rows.slice(0, Math.max(1, Math.floor((h - 46 * k) / (47 * k))));
  // wenige Zeilen: etwas mehr Luft statt leerer Fläche
  const rowH = Math.max(46 * k, Math.min(66 * k, (h - 46 * k) / Math.max(1, shown.length)));
  // mehrere Beträge nebeneinander: ohne Währung und Rappen, damit sie ganz zu lesen sind
  const plain = (c: string) => (n * 165 * k > w || w < 420 * k ? c.replace(/^([A-Z]{3}) (?=[-−\d])/, '').replace(/\.\d\d$/, '') : c);
  // Beträge (Regel 119): ganze Spalte samt Kopf rechtsbündig
  const amount = columns.map((_, c) => isAmountColumn(rows.map((r) => r.cells[c] ?? '')));
  const marks = rows.some((r) => r.health && r.health !== 'ok');
  // breitere erste Textspalte, Rest nach Inhalt
  const len = cols.map((c) => Math.min(26, Math.max(columns[c]!.length, ...shown.map((r) => plain(r.cells[c] ?? '').length)) + (c === cols[0] && marks ? 3 : 0) + 2));
  const sum = len.reduce((a, b) => a + b, 0);
  return (
    <table>
      <colgroup>
        {cols.map((c, i) => (
          <col key={c} style={{ width: `${(len[i]! / sum) * 100}%` }} />
        ))}
      </colgroup>
      <thead>
        <tr>
          {cols.map((c) => (
            <th key={c} className={amount[c] ? 'amount' : undefined}>
              {columns[c]}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {shown.map((r, i) => (
          <tr key={i} style={{ height: rowH }}>
            {cols.map((c, j) => (
              <td key={c} className={amount[c] ? 'amount' : undefined}>
                {!j && marks ? r.health ? <Mark health={r.health} /> : <span className="tile-mark" style={{ display: 'inline-block' }} /> : null}
                {j ? plain(r.cells[c] ?? '') : <Part label={r.cells[0] ?? ''}>{plain(r.cells[c] ?? '')}</Part>}
                {j && j < cols.length - 1 && w > 620 * k && /^\d{1,3}\s?%$/.test(r.cells[c] ?? '') ? (
                  <i className="tile-meter" aria-hidden>
                    <i style={{ width: `${Math.min(100, parseInt(r.cells[c]!, 10))}%` }} />
                  </i>
                ) : null}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
function ClockFace({ w, h, k }: Space) {
  const now = useClock();
  return (
    <>
      <div className="tile-figure" style={{ fontSize: Math.min((h - 44 * k) * 0.92, w / 2.75, 300 * k), margin: 'auto 0 0' }}>{now.time}</div>
      <p className="tile-sub" style={{ marginBottom: 'auto' }}>
        <span>{now.day}</span>
      </p>
    </>
  );
}
const SKY: Record<WeatherKind, [LucideIcon, LucideIcon]> = {
  clear: [Sun, Moon],
  partly: [CloudSun, CloudMoon],
  cloudy: [Cloud, Cloud],
  fog: [CloudFog, CloudFog],
  drizzle: [CloudDrizzle, CloudDrizzle],
  rain: [CloudRain, CloudRain],
  snow: [CloudSnow, CloudSnow],
  thunder: [CloudLightning, CloudLightning],
  unknown: [Cloud, Cloud],
};
function Sky({ view, w, h, k }: Space) {
  const x = view.data.weather;
  if (!x) return null;
  const Icon = SKY[weatherKind(x.code)][x.isDay === false ? 1 : 0];
  return (
    <>
      <div className="tile-figure" style={{ fontSize: Math.min((h - 44 * k) * 0.92, w / 3.1, 240 * k) }}>
        <Icon className="tile-sky" aria-hidden />
        {x.temperature == null ? '–' : `${Math.round(x.temperature)}°`}
      </div>
      <p className="tile-sub" style={{ marginBottom: 'auto' }}>
        <span>{[x.place, weatherText(x.code)].filter(Boolean).join(' · ')}</span>
      </p>
    </>
  );
}
function Words({ view, w, h, k }: Space) {
  const html = isLightHtml(view.text) ? lightToHtml(view.text) : null;
  const lines = lightToPlain(view.text, { links: false }).split('\n');
  // grösste Schrift, bei der alle Zeilen in Breite und Höhe passen
  let size = 150 * k;
  while (size > 18 * k && lines.reduce((a, l) => a + Math.max(1, Math.ceil((l.length * size * 0.56) / w)), 0) * size * 1.14 > h) size -= 2 * k;
  // Formatierter Text (Regel 102): Fett hebt sich nur ab, wenn der übrige Text dünner ist
  if (html) return <div className={`tile-words cmx-rich cmx-light${html.includes('<strong>') ? ' has-bold' : ''}`} style={{ fontSize: size }} dangerouslySetInnerHTML={{ __html: html }} />;
  return (
    <p className="tile-words" style={{ fontSize: size }}>
      {view.text}
    </p>
  );
}
function Cameras({ view }: { view: TileView }) {
  const { images } = view.data;
  const cols = images.length > 1 ? 2 : 1;
  return (
    <div className="tile-cams" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${Math.ceil(images.length / cols)}, minmax(0, 1fr))` }}>
      {images.map((x, i) => (
        <figure key={i} style={images.length === 3 && i === 2 ? { gridColumn: 'span 2' } : undefined}>
          <img src={x.src} alt={x.label || view.title} />
          <figcaption>
            <span>{x.label || (i ? '' : view.title)}</span>
            <span>{x.time}</span>
          </figcaption>
        </figure>
      ))}
    </div>
  );
}

const bodyOf = (s: Space): ReactNode => {
  switch (s.view.type) {
    case 'number':
      return <Figure {...s} />;
    case 'line':
    case 'area':
      return <Line {...s} />;
    case 'columns':
    case 'stacked':
      return <Columns {...s} />;
    case 'gauge':
      return <Gauge {...s} />;
    case 'donut':
      return <Donut {...s} />;
    case 'bars':
    case 'rank':
      return <Bars {...s} />;
    case 'status':
      return <StatusRows {...s} />;
    case 'table':
      return <TableRows {...s} />;
    case 'clock':
      return <ClockFace {...s} />;
    case 'weather':
      return <Sky {...s} />;
    case 'text':
      return <Words {...s} />;
    case 'camera':
      return <Cameras view={s.view} />;
  }
};
/** Uhr, Wetter und Text tragen einen farbigen Grund und geben dem Bildschirm einen Blickfang */
const FEATURE: readonly string[] = ['clock', 'weather', 'text'];
const TIMED: readonly string[] = ['line', 'area', 'columns', 'stacked'];
const CHARTS: readonly string[] = ['line', 'area', 'columns', 'stacked', 'gauge', 'donut'];
const PARTS: readonly string[] = ['bars', 'rank', 'status', 'donut'];
/** leere Listen sind meist eine gute Nachricht, kein Fehler */
const emptyOf = (v: TileView) => (PARTS.includes(v.type) ? !v.data.parts.some((p) => v.type !== 'donut' || p.value > 0) : v.type === 'table' ? !v.data.table.rows.length : false);

/** Klicks in den Dashboards (Regel 132); auf Bildschirmen und in der Vorschau fehlt der Kontext, dort bleibt alles Text */
export interface TileLink {
  open: () => void;
  part: (label: string) => (() => void) | undefined;
}
const Link = createContext<TileLink | null>(null);
/** Name einer Zeile: mit eigener Liste ein Knopf, sonst Text */
function Part({ label, children = label }: { label: string; children?: ReactNode }) {
  const go = useContext(Link)?.part(label);
  return go ? (
    <button type="button" className="tile-link" onClick={go}>
      {children}
    </button>
  ) : (
    <>{children}</>
  );
}

export function TileCard({ view, scale, link }: { view: TileView; /** feste Schriftgrösse (1 = Bildschirm 1920 × 1080); sonst nach Platz */ scale?: number; link?: TileLink }) {
  const { ref, size } = useSize();
  const base = tileSource(view.source)?.color ?? 1;
  const Icon = TILE_ICONS[view.source] ?? Box;
  const w = size?.w ?? 0;
  const h = size?.h ?? 0;
  const k = scale ?? Math.max(0.4, Math.min(1.15, w / 430, h / 270));
  const d = view.data;
  const plain = view.type === 'text' && !view.title.trim();
  // Uhr und eigener Text brauchen keine Überschrift, ausser sie ist gesetzt
  const head = view.type !== 'clock' && !(view.type === 'text' && (plain || view.title === 'Eigener Text'));
  const chart = CHARTS.includes(view.type);
  // flache Kachel (eine Rasterzeile): kleinere Ränder
  const flat = h > 0 && h < 175 * k;
  const pad = flat ? 14 : 24;
  const inner = w - 56 * k;
  const titleW = 53 * k + view.title.length * 14.6 * k;
  const legend = TIMED.includes(view.type) && d.series.names.length > 1 && d.state === 'ok';
  const legendW = legend ? d.series.names.reduce((a, n) => a + (n.length * 11.5 + 52) * k, 0) : 0;
  const below = legend && titleW + legendW > inner;
  const space: Space = { view, k, w: inner, h: h - 2 * pad * k - (below ? 34 * k : 0) - (head ? 40 * k : 0) - (chart ? 12 * k : view.type === 'table' ? 8 * k : ['bars', 'rank', 'status'].includes(view.type) ? 10 * k : 0) };
  const ready = !!size && space.w > 20 && space.h > 10;
  const state = d.state === 'ok' && (view.type === 'number' || view.type === 'gauge') ? d.health : null;
  const word = !!state && titleW + 150 * k <= inner;
  const camera = view.type === 'camera' && d.state === 'ok';
  const key = legend ? (
    <span className="tile-legend">
      {colorsOf(d.series.names).map((c, i) => (
        <span key={i}>
          <i style={{ background: c.color, opacity: c.faint ? 0.45 : 1 }} />
          {d.series.names[i]}
        </span>
      ))}
    </span>
  ) : null;
  return (
    <Link.Provider value={link ?? null}>
      <article ref={ref} className="cmx-tile" data-type={view.type} data-state={d.state} data-color={base} data-health={state ?? undefined} data-flat={flat ? '' : undefined} data-feature={FEATURE.includes(view.type) && d.state === 'ok' ? '' : undefined} data-testid="tile" style={{ ['--k' as string]: k }}>
        {head && !camera ? (
          <header className="tile-head">
            <span className="tile-icon" aria-hidden>
              <Icon />
            </span>
            <span className="tile-title" title={view.title}>
              {link ? (
                <button type="button" className="tile-open" onClick={link.open} data-testid="released-open">
                  {view.title}
                </button>
              ) : (
                view.title
              )}
            </span>
            {state ? (
              <span className="tile-state" data-short={word ? undefined : ''}>
                <Mark health={state} />
                {word ? WORD[state] : null}
              </span>
            ) : null}
            {legend && !below ? key : null}
          </header>
        ) : null}
        {below ? <div style={{ flex: 'none', display: 'flex', alignItems: 'end', height: 34 * k }}>{key}</div> : null}
        {!ready ? null : d.state !== 'ok' ? (
          <p className="tile-message" data-testid="tile-message">
            {d.message}
          </p>
        ) : emptyOf(view) ? (
          <p className="tile-message">
            <CircleCheck className="tile-quiet" aria-hidden />
            Zurzeit nichts
          </p>
        ) : chart ? (
          <div className="tile-chart">{bodyOf(space)}</div>
        ) : (
          bodyOf(space)
        )}
      </article>
    </Link.Provider>
  );
}
