/** Gemeinsames Kachelraster aller Dashboards und Modulübersichten: Zeilen ohne Lücken (Regel 109, siehe tile-rows.ts) */
import type { TileSize } from '@cmx/contracts';
import { cx } from '@cmx/core';
import { createContext, useContext, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { sizedWidths, tileWidths, type TileKind } from './tile-rows';

interface Slot {
  order: number;
  width: string;
}
const SlotCtx = createContext<ReadonlyMap<string, Slot> | null>(null);

/** Platz einer Kachel im Raster; ausserhalb eines Rasters nur die gespeicherte Reihenfolge */
export function useTileStyle(id: string, order: number | undefined): CSSProperties {
  const slot = useContext(SlotCtx)?.get(id);
  return slot ? { order: slot.order, flex: `0 0 ${slot.width}` } : { order };
}

/**
 * Raster für Kacheln (DashTile, StatColumn, StripColumn) als direkte Kinder. Zählt die sichtbaren Kacheln selbst,
 * ordnet sie nach der gespeicherten Reihenfolge und teilt bei jeder Breite neu auf. `sized`: Kacheln mit selbst
 * gewählter Grösse (`data-size`).
 */
export function TileGrid({ order, minStat = 210, gap = 16, sized = false, className, label, testId, children }: { order: (id: string) => number | undefined; minStat?: number; gap?: number; sized?: boolean; className?: string; label?: string; testId?: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [slots, setSlots] = useState<ReadonlyMap<string, Slot>>(new Map());
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    let last = '';
    const update = () => {
      const tiles = [...el.children]
        .filter((c): c is HTMLElement => c instanceof HTMLElement && !!c.dataset.dashboardTile)
        .map((c) => ({ id: c.dataset.dashboardTile!, kind: (c.dataset.tileKind ?? 'stat') as TileKind, size: (c.dataset.size ?? 'medium') as TileSize }))
        .map((t, i) => ({ ...t, o: order(t.id) ?? 0, i }))
        .sort((a, b) => a.o - b.o || a.i - b.i);
      const widths = sized ? sizedWidths(tiles.map((t) => t.size), el.clientWidth, gap) : tileWidths(tiles.map((t) => t.kind), el.clientWidth, gap, minStat);
      const next = tiles.map((t, i): [string, Slot] => [t.id, { order: i + 1, width: widths[i]! }]);
      const key = JSON.stringify(next);
      if (key === last) return;
      last = key;
      setSlots(new Map(next));
    };
    update();
    // Kacheln kommen und gehen (×, Dialog, Laden), die Breite ändert mit Fenster und Seitenleiste
    const mo = new MutationObserver(update);
    mo.observe(el, sized ? { childList: true, subtree: true, attributeFilter: ['data-size'] } : { childList: true });
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null;
    ro?.observe(el);
    return () => {
      mo.disconnect();
      ro?.disconnect();
    };
  }, [order, gap, minStat, sized]);
  return (
    <SlotCtx.Provider value={slots}>
      <div ref={ref} role={label ? 'region' : undefined} aria-label={label} className={cx('flex flex-wrap min-w-0', className)} style={{ gap }} data-testid={testId}>
        {children}
      </div>
    </SlotCtx.Provider>
  );
}
