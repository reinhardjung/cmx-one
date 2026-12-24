/** Filter einer Kachel in der Liste (Regel 132): liest `tile=…` aus der Adresse, zeigt ihn als Schild mit × und grenzt die Liste ein */
import type { ListQuery, ListResult, RecordMeta } from '@cmx/contracts';
import { todayIso, X } from '@cmx/core';
import { useEffect, useMemo, useRef } from 'react';
import { useApp, useUserName } from '../../app/context';
import { useLoad } from '../../app/hooks';
import { useRoute } from '../../app/router';
import { clearTile, parseTile, tileLabel, tileMatcher, TILE_AGAIN } from '../../app/tile-filters';

/** Schild eines Filters aus einer Kachel: sichtbar über der Liste, × hebt ihn auf */
export const TileChip = ({ label, onClear }: { label: string; onClear: () => void }) => (
  <span className="inline-flex max-w-full items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--surface)] pl-3.5 pr-1 min-h-10 text-sm font-medium" data-testid="tile-filter">
    <span className="truncate">{label}</span>
    <button type="button" className="grid size-8 shrink-0 place-items-center rounded-full text-[var(--muted)] hover:bg-[var(--default)] hover:text-[var(--foreground)]" aria-label="Filter aufheben" title="Filter aufheben" onClick={onClear} data-testid="tile-filter-clear">
      <X size={15} aria-hidden />
    </button>
  </span>
);

type Svc<T> = { list(q: ListQuery): Promise<ListResult<T>> };

async function everything<T>(svc: Svc<T>, q: ListQuery): Promise<T[]> {
  const out: T[] = [];
  for (let page = 1; page < 50; page++) {
    const r = await svc.list({ ...q, page, pageSize: 500 });
    out.push(...r.items);
    if (out.length >= r.total || !r.items.length) break;
  }
  return out;
}

/** Seite über einer Liste: eigene Schalter (Nur meine, Reiter …) zurücksetzen, wenn eine Kachel die Liste öffnet */
export function useTileOpened(fn: (tile: string) => void) {
  const raw = useRoute().params.get('tile') ?? '';
  const cb = useRef(fn);
  cb.current = fn;
  useEffect(() => {
    if (!raw) return;
    const run = () => cb.current(raw);
    run();
    window.addEventListener(TILE_AGAIN, run);
    return () => window.removeEventListener(TILE_AGAIN, run);
  }, [raw]);
}

export function useTileFilter<T extends RecordMeta>(listKey: string, svc: Svc<T>, ready: boolean, onOpen: (recent: boolean) => void) {
  const { api, lookups } = useApp();
  const userName = useUserName();
  const raw = useRoute().params.get('tile') ?? '';
  const tile = useMemo(() => parseTile(listKey, raw), [listKey, raw]);
  const on = tile.parts.length > 0;
  const source = useRef(svc);
  source.current = svc;

  // gleiche Sortierung, Suche und Spaltenfilter wie die Liste, danach die Prüfung der Kachel
  const matching = useMemo(
    () => async (q: ListQuery) => {
      const [rows, match] = await Promise.all([everything(source.current, q), tileMatcher(tile, api, { today: todayIso(), lookups })]);
      return rows.filter(match);
    },
    [tile, api, lookups],
  );
  const service = useMemo<Svc<T>>(
    () =>
      on
        ? {
            async list(q) {
              const rows = await matching(q);
              const pageSize = q.pageSize ?? 25;
              const page = Math.min(q.page ?? 1, Math.max(1, Math.ceil(rows.length / pageSize)));
              return { items: rows.slice((page - 1) * pageSize, page * pageSize), total: rows.length, page, pageSize };
            },
          }
        : { list: (q) => source.current.list(q) },
    [on, matching],
  );
  const label = useLoad(() => (on ? tileLabel(tile, { api, lookups, userName, today: todayIso() }) : Promise.resolve('')), [tile, api, lookups]).value;

  /* Von einer Kachel geöffnet: Spaltenfilter zurücksetzen und die Liste einmal ins Bild holen */
  const top = useRef<HTMLDivElement>(null);
  const scroll = useRef(false);
  const open = useRef(onOpen);
  open.current = onOpen;
  useEffect(() => {
    if (!raw) return;
    const start = () => {
      scroll.current = true;
      open.current(tile.recent);
    };
    start();
    const again = () => {
      start();
      top.current?.scrollIntoView({ block: 'start' });
    };
    window.addEventListener(TILE_AGAIN, again);
    return () => window.removeEventListener(TILE_AGAIN, again);
  }, [raw, tile.recent]);
  useEffect(() => {
    if (!ready || !scroll.current) return;
    // erst wenn die Kacheln darüber ihre Höhe haben
    const t = setTimeout(() => {
      scroll.current = false;
      const el = top.current;
      if (el && el.getBoundingClientRect().top > window.innerHeight * 0.4) el.scrollIntoView({ block: 'start' });
    }, 250);
    return () => clearTimeout(t);
  }, [ready, raw]);

  const chip = on ? <TileChip label={label || 'Filter'} onClear={clearTile} /> : null;
  return { on, key: raw, service, chip, top, matching };
}
