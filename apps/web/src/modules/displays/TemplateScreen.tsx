/**
 * Bildschirm mit eigenen Kacheln (Regel 111): feste Zeichenfläche (quer 1920 × 1080, hoch 1080 × 1920), als Ganzes auf
 * den Platz skaliert. Vorschau in CMX und Display zeigen dadurch genau dasselbe.
 */
import { templateGrid, type TemplateDesign, type TemplateFormat, type TileView } from '@cmx/contracts';
import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { designClass, TileCard, useClock } from './TileCard';

export interface ScreenTile {
  key: string;
  x: number;
  y: number;
  w: number;
  h: number;
  view: TileView | null;
}
export const SCREEN_GAP = 20;
const PAD = { x: 48, top: 36, bottom: 40, head: 64, gap: 24 };
export const screenSize = (f: TemplateFormat) => (f === 'portrait' ? { w: 1080, h: 1920 } : { w: 1920, h: 1080 });
/** Raster auf der Zeichenfläche: Ursprung und Grösse eines Feldes samt Abstand */
export function screenCell(f: TemplateFormat) {
  const { w, h } = screenSize(f);
  const g = templateGrid(f);
  const top = PAD.top + PAD.head + PAD.gap;
  return { left: PAD.x, top, stepX: (w - 2 * PAD.x + SCREEN_GAP) / g.cols, stepY: (h - top - PAD.bottom + SCREEN_GAP) / g.rows };
}

function Head({ company, stale }: { company: string; stale?: string }) {
  const now = useClock();
  return (
    <header className="screen-head">
      <div className="who">
        <img src="/cmx-logo.png" alt="" />
        {company}
      </div>
      <div className="when">
        {stale ? <span className="stale">{stale}</span> : null}
        <span>{now.day}</span>
        <b>{now.time}</b>
      </div>
    </header>
  );
}

export function TemplateScreen({
  design,
  format,
  tiles,
  company,
  stale,
  fit = 'width',
  wrapTile,
  overlay,
  className,
}: {
  design: TemplateDesign;
  format: TemplateFormat;
  tiles: ScreenTile[];
  company: string;
  /** Hinweis im Kopf, z. B. „Keine Verbindung“ */
  stale?: string;
  /** width = füllt die Breite, Höhe ergibt sich; both = zentriert in Breite und Höhe */
  fit?: 'width' | 'both';
  /** Editor: Kachel mit Auswahl und Griffen */
  wrapTile?: (t: ScreenTile, card: ReactNode, scale: number) => ReactNode;
  overlay?: (scale: number) => ReactNode;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current?.parentElement;
    if (!el) return;
    const read = () => {
      const s = getComputedStyle(el);
      setBox({ w: el.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight), h: el.clientHeight - parseFloat(s.paddingTop) - parseFloat(s.paddingBottom) });
    };
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const size = screenSize(format);
  const g = templateGrid(format);
  const scale = fit === 'both' ? Math.min(box.w / size.w, box.h / size.h) : box.w / size.w;
  const frame: CSSProperties = { width: size.w * scale, height: size.h * scale, ...(fit === 'both' ? { position: 'absolute', left: (box.w - size.w * scale) / 2, top: (box.h - size.h * scale) / 2 } : {}) };
  return (
    <div ref={ref} className={`cmx-screen ${designClass(design)} ${className ?? ''}`} style={frame} data-testid="template-screen" data-design={design} data-format={format}>
      <div className="screen" style={{ width: size.w, height: size.h, transform: `scale(${scale})` }}>
        <Head company={company} stale={stale} />
        <main className="screen-grid" style={{ gridTemplateColumns: `repeat(${g.cols}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${g.rows}, minmax(0, 1fr))` }}>
          {tiles.map((t) => {
            const card = t.view ? <TileCard view={t.view} scale={1} /> : <div className="cmx-tile" aria-hidden />;
            return (
              <div key={t.key} className="screen-cell" style={{ gridColumn: `${t.x + 1} / span ${t.w}`, gridRow: `${t.y + 1} / span ${t.h}` }}>
                {wrapTile ? wrapTile(t, card, scale) : card}
              </div>
            );
          })}
        </main>
        {overlay?.(scale)}
      </div>
    </div>
  );
}
