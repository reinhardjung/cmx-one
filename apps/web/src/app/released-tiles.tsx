/**
 * Freigegebene Kacheln in den Dashboards der Module (Regel 112): Kacheln aus Display → Kacheln mit eingeschalteter
 * Freigabe. Jede Person wählt je Dashboard selbst (`dashboardTiles` in den Präferenzen); der Server liefert nur, was sie
 * sehen darf. Kameras sind eine Kachel wie jede andere.
 */
import { MAX_DASHBOARD_TILES, tileSource, type DashboardTile, type TileType, type TileView } from '@cmx/contracts';
import { Check, cx, notify, tileCloseClass, useTheme, X } from '@cmx/core';
import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { useApp } from './context';
import { useTileDrag } from './dashboard-config';
import { errorMessage, useLoad } from './hooks';
import { releasedLink, type ReleasedLink } from './released-tile-link';
import './released-tiles.css';

const TileCard = lazy(() => import('../modules/displays/TileCard').then((m) => ({ default: m.TileCard })));

const REFRESH_MS = 60_000;
/** Der Server rechnet höchstens so viele Kacheln je Abfrage */
const CHUNK = 50;
const SMALL: readonly TileType[] = ['number', 'gauge', 'clock'];

type Views = Map<string, TileView>;
type TilesApi = ReturnType<typeof useApp>['api']['dashboardTiles'];
async function loadViews(api: TilesApi, ids: string[]): Promise<Views> {
  const parts: string[][] = [];
  for (let i = 0; i < ids.length; i += CHUNK) parts.push(ids.slice(i, i + CHUNK));
  return new Map((await Promise.all(parts.map((p) => api.views(p)))).flat().map((v) => [v.id, v.view]));
}

/** Auswahl eines Dashboards: Kachel-Ids in der Reihenfolge, in der sie gewählt wurden */
export function useBoardSelection(board: string) {
  const { prefs, updatePrefs } = useApp();
  const all = prefs.dashboardTiles;
  const ids = useMemo(() => all?.[board] ?? [], [all, board]);
  const set = useCallback(
    async (id: string, on: boolean) => {
      const next = { ...all, [board]: on ? [...ids.filter((x) => x !== id), id] : ids.filter((x) => x !== id) };
      if (!next[board]!.length) delete next[board];
      try {
        await updatePrefs({ dashboardTiles: next });
      } catch (e) {
        notify.error('Die Auswahl wurde nicht gespeichert.', errorMessage(e));
      }
    },
    [all, board, ids, updatePrefs],
  );
  return { ids, set };
}

/** Farben passend zu Hell oder Dunkel; `scale`: Schrift so gross wie in den eingebauten Kacheln statt nach Platz wie auf einem Bildschirm */
function View({ view, scale, link }: { view: TileView | undefined; scale: number; link?: ReleasedLink | null }) {
  const { resolved } = useTheme();
  return (
    <div className={cx('cmx-released absolute inset-0', resolved === 'dark' ? 't-dark' : 't-light')}>
      <Suspense fallback={null}>{view ? <TileCard view={view} scale={scale} link={link ?? undefined} /> : null}</Suspense>
    </div>
  );
}

function ReleasedTile({ board, tile, view, onRemove }: { board: string; tile: DashboardTile; view: TileView | undefined; onRemove: () => void }) {
  const small = SMALL.includes(tile.type);
  const drag = useTileDrag(`${board}:released-${tile.id}`, small ? 'stat' : 'list');
  const { lookups, users } = useApp();
  const link = useMemo(() => releasedLink(tile, view, { lookups, users }), [tile, view, lookups, users]);
  return (
    <div className={cx('relative min-w-0', small ? 'min-h-[150px]' : 'min-h-[280px]', drag.className)} {...drag.props} data-testid="released-tile">
      {/* beim Verschieben keine Klicks in die Kachel */}
      <div className={cx(drag.edit && 'pointer-events-none select-none')}>
        <View view={view} scale={0.62} link={drag.edit ? null : link} />
      </div>
      <button type="button" aria-label={`Kachel ${tile.name} entfernen`} title="Aus diesem Dashboard entfernen" onClick={onRemove} className={cx(tileCloseClass, tile.type === 'camera' && 'on-image')}>
        <X size={14} aria-hidden />
      </button>
    </div>
  );
}

/** Gewählte Kacheln eines Dashboards; direkt in ein DashGrid setzen */
export function ReleasedTiles({ board }: { board: string }) {
  const { api } = useApp();
  const { ids, set } = useBoardSelection(board);
  const [data, setData] = useState<{ tiles: DashboardTile[]; views: Views } | null>(null);
  const key = ids.join(',');
  useEffect(() => {
    if (!key) return;
    let alive = true;
    const load = async () => {
      // zuerst fragen, was die Person noch sehen darf: Freigabe und Rechte können sich seit der Auswahl geändert haben
      const allowed = new Map((await api.dashboardTiles.list()).map((t) => [t.id, t]));
      const tiles = key.split(',').flatMap((id) => allowed.get(id) ?? []);
      const views = tiles.length ? await loadViews(api.dashboardTiles, tiles.map((t) => t.id)) : new Map<string, TileView>();
      if (alive) setData({ tiles, views });
    };
    // beim Auffrischen bleibt nach einem Fehler der letzte Stand stehen
    load().catch((e) => alive && notify.error('Freigegebene Kacheln nicht geladen', errorMessage(e)));
    const timer = window.setInterval(() => !document.hidden && void load().catch(() => undefined), REFRESH_MS);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [api, key]);
  if (!key) return null;
  return (
    <>
      {data?.tiles
        .filter((t) => ids.includes(t.id))
        .map((t) => <ReleasedTile key={t.id} board={board} tile={t} view={data.views.get(t.id)} onRemove={() => void set(t.id, false)} />)}
    </>
  );
}

/** Freigegebene Kacheln, die die Person sehen darf (Auswahl im Dialog) */
export const useReleasedList = (enabled: boolean) => {
  const { api } = useApp();
  return useLoad<DashboardTile[]>(() => (enabled ? api.dashboardTiles.list() : Promise.resolve([])), [api, enabled]);
};

/** Reiter „Freigegebene Kacheln“ im Dialog „Dashboard konfigurieren“ */
export function ReleasedTilePicker({ board, list }: { board: string; list: ReturnType<typeof useReleasedList> }) {
  const { api } = useApp();
  const { ids, set } = useBoardSelection(board);
  const tiles = list.value ?? [];
  const views = useLoad<Views>(() => loadViews(api.dashboardTiles, tiles.map((t) => t.id)), [api, tiles.map((t) => t.id).join(',')]);
  if (list.status === 'error' || list.status === 'forbidden') return <p className="text-sm text-[var(--muted)]">Freigegebene Kacheln sind derzeit nicht verfügbar: {list.error}</p>;
  if (!list.value) return <p className="text-sm text-[var(--muted)]">Wird geladen …</p>;
  if (!tiles.length) return <p className="text-sm text-[var(--muted)]">Noch keine Kachel freigegeben. Kacheln werden unter Display → Kacheln erstellt und dort für Dashboards freigegeben.</p>;
  const full = ids.length >= MAX_DASHBOARD_TILES;
  return (
    <div className="min-w-0" data-testid="released-picker">
      <p className="text-[13px] text-[var(--muted)] mb-3">Diese Kacheln wurden unter Display → Kacheln für Dashboards freigegeben. Angehakte erscheinen in diesem Dashboard.</p>
      <ul className="released-picker p-1 grid gap-4 grid-cols-[repeat(auto-fill,minmax(min(100%,240px),1fr))]">
        {tiles.map((t) => {
          const on = ids.includes(t.id);
          return (
            <li key={t.id} className="min-w-0">
              <label className={cx('relative block h-[180px] rounded-2xl', full && !on ? 'cursor-not-allowed opacity-60' : 'cursor-pointer')}>
                <View view={views.value?.get(t.id)} scale={0.55} />
                <input type="checkbox" className="peer sr-only" checked={on} disabled={full && !on} onChange={(e) => void set(t.id, e.target.checked)} aria-label={t.name} data-testid={`released-${t.id}`} />
                <span className={cx('absolute inset-0 rounded-2xl pointer-events-none peer-focus-visible:outline-2 peer-focus-visible:outline-offset-4 peer-focus-visible:outline-[var(--accent)]', on ? 'ring-2 ring-[var(--accent)] ring-offset-2 ring-offset-[var(--surface)]' : 'ring-1 ring-[var(--border)]')} aria-hidden />
                <span className={cx('absolute top-2.5 right-2.5 size-6 rounded-md border-2 grid place-items-center pointer-events-none', on ? 'bg-[var(--accent)] border-[var(--accent)] text-[var(--accent-foreground)]' : 'bg-[var(--surface)] border-[var(--muted)]')} aria-hidden>
                  {on ? <Check size={16} strokeWidth={3} /> : null}
                </span>
              </label>
              <p className="mt-2 text-[13px] font-medium truncate">{t.name}</p>
              <p className="text-xs text-[var(--muted)]">Quelle: {tileSource(t.source)?.label ?? t.source}</p>
            </li>
          );
        })}
      </ul>
      {full ? <p className="mt-3 text-[13px] text-[var(--muted)]">Höchstens {MAX_DASHBOARD_TILES} Kacheln je Dashboard.</p> : null}
    </div>
  );
}
