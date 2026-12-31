import { leaveGuard } from './router';
import { stopOnInvalidDate } from '@cmx/core';
import { isApiError, type ListQuery, type ListResult, type ResourceService } from '@cmx/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { tileLabel } from '../modules/dashboard/registry';
import { useApp } from './context';
import { useDashboardConfig } from './dashboard-config';
import { moduleOfRoute } from './nav';
import { useRoute } from './router';

/** Ruft `fn` auf, sobald man zu diesem Tab zurückkehrt (z. B. nachdem in einem anderen Tab etwas erfasst wurde). */
export function useReturnToTab(fn: () => void) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    let timer = 0;
    const run = () => {
      window.clearTimeout(timer);
      // beim Tabwechsel melden sich „sichtbar“ und „Fokus“ kurz nacheinander: einmal genügt
      if (document.visibilityState === 'visible') timer = window.setTimeout(() => ref.current(), 50);
    };
    document.addEventListener('visibilitychange', run);
    window.addEventListener('focus', run);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', run);
      window.removeEventListener('focus', run);
    };
  }, []);
}

export type LoadStatus = 'loading' | 'ready' | 'error' | 'forbidden';

export function errorMessage(e: unknown): string {
  if (isApiError(e)) return e.message;
  if (e instanceof Error) return e.message;
  return 'Unbekannter Fehler';
}

/** Lädt eine Liste über den Adaptervertrag; Filtereingaben werden entprellt. */
export function useResourceList<T>(svc: Pick<ResourceService<T, unknown>, 'list'>, query: ListQuery, deps: unknown[] = []) {
  const [data, setData] = useState<ListResult<T>>({ items: [], total: 0, page: 1, pageSize: query.pageSize });
  const [status, setStatus] = useState<LoadStatus>('loading');
  const [error, setError] = useState<string>('');
  const [tick, setTick] = useState(0);
  const seq = useRef(0);
  const key = JSON.stringify(query);
  useEffect(() => {
    const my = ++seq.current;
    setStatus((s) => (s === 'ready' ? 'ready' : 'loading'));
    const t = setTimeout(async () => {
      try {
        const r = await svc.list(query);
        if (my !== seq.current) return;
        setData(r);
        setStatus('ready');
      } catch (e) {
        if (my !== seq.current) return;
        setError(errorMessage(e));
        setStatus(isApiError(e) && e.code === 'forbidden' ? 'forbidden' : 'error');
      }
    }, 180);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, tick, ...deps]);
  const reload = useCallback(() => {
    setStatus('loading');
    setTick((t) => t + 1);
  }, []);
  return { data, status, error, reload };
}

/** Einmaliges Laden mit Status. */
export function useLoad<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [value, setValue] = useState<T | null>(null);
  const [status, setStatus] = useState<LoadStatus>('loading');
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    setStatus('loading');
    fn().then(
      (v) => alive && (setValue(v), setStatus('ready')),
      (e) => alive && (setError(errorMessage(e)), setStatus(isApiError(e) && e.code === 'forbidden' ? 'forbidden' : 'error')),
    );
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);
  return { value, setValue, status, error, reload: () => setTick((t) => t + 1) };
}

/** Warnung bei ungespeicherten Änderungen beim Verlassen der Seite. */
export function useUnsavedGuard(dirty: boolean, save?: () => Promise<unknown>) {
  useEffect(() => (dirty ? leaveGuard.acquire() : undefined), [dirty]);
  // „Speichern und verlassen“ im Rückfrage-Dialog (17.12.2026); immer die aktuelle Speicherfunktion
  const saveRef = useRef(save);
  saveRef.current = save;
  useEffect(() => (dirty && save ? leaveGuard.setSaver(async () => !stopOnInvalidDate() && !!(await saveRef.current?.())) : undefined), [dirty, !!save]);
  useEffect(() => {
    if (!dirty) return;
    const h = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [dirty]);
}

export function downloadText(fileName: string, content: string, mime = 'text/csv;charset=utf-8') {
  // BOM nur für CSV (Excel erkennt sonst UTF-8 nicht); vCard und andere Formate ohne BOM
  downloadBlob(fileName, new Blob(mime.startsWith('text/csv') ? ['\uFEFF', content] : [content], { type: mime }));
}
export function downloadBlob(fileName: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/**
 * Ausgangsstand eines Dialog-Entwurfs (G36 „+“ im Formular): `mark` beim Laden/Zurücksetzen aufrufen,
 * `dirty` meldet danach jede Abweichung des Entwurfs.
 */
export function useDraftBaseline<T>(draft: T, save?: () => Promise<unknown>) {
  const [base, setBase] = useState<string | null>(null);
  const mark = useCallback((v: T) => (setBase(JSON.stringify(v)), leaveGuard.markSaved()), []);
  const dirty = base !== null && JSON.stringify(draft) !== base;
  useUnsavedGuard(dirty, save);
  return { dirty, mark };
}

export interface DashboardTile {
  key: string;
  label: string;
}
/**
 * Übersicht über einer Liste (Original: ModuleOverview): Kacheln des aktuellen Bereichs im Dashboard-Baum
 * `<modul>:<bereich>:<kachel>`; ausblendbar per × und über den Dialog „Dashboard konfigurieren“, gespeichert je
 * Benutzerkonto. `module` ist der Listenschlüssel (Ersatz, falls die Route keinen Bereich nennt).
 */
/** Bereich der Übersichtskacheln einer Listenseite (gleich wie in useDashboardTiles): „<Modul>:<Seite>“ */
export function useOverviewScope(): string {
  const route = useRoute();
  return `${moduleOfRoute(route.segments.join('/'), route.params.get('module')).key}:${route.segments[0] ?? ''}`;
}

export function useDashboardTiles(module: string, tiles: DashboardTile[]) {
  const cfg = useDashboardConfig();
  const route = useRoute();
  const mod = moduleOfRoute(route.segments.join('/'), route.params.get('module')).key;
  const area = route.segments[0] ?? module;
  const scope = `${mod}:${area}`;
  const sig = JSON.stringify(tiles);
  const { register } = cfg;
  useEffect(() => {
    register([{ id: scope, parentId: mod, label: tileLabel(area), kind: 'module' }, ...tiles.map((t) => ({ id: `${scope}:${t.key}`, parentId: scope, label: t.label, kind: 'tile' as const }))]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [register, scope, mod, area, sig]);
  const show = useCallback((key: string) => cfg.visible(`${scope}:${key}`), [cfg, scope]);
  const hide = useCallback((key: string) => void cfg.setVisible([`${scope}:${key}`], false), [cfg, scope]);
  const toggle = useCallback((key: string) => void cfg.setVisible([`${scope}:${key}`], !cfg.visible(`${scope}:${key}`)), [cfg, scope]);
  const setAll = useCallback((on: boolean) => void cfg.setVisible(tiles.map((t) => `${scope}:${t.key}`), on), [cfg, scope, tiles]);
  const reset = useCallback(() => void cfg.restore([scope, ...tiles.map((t) => `${scope}:${t.key}`)]), [cfg, scope, tiles]);
  // gewählte freigegebene Kacheln stehen in derselben Leiste (Regel 112)
  const chosen = !!useApp().prefs.dashboardTiles?.[scope]?.length;
  return { scope, tiles, show, hide, toggle, setAll, reset, any: chosen || tiles.some((t) => show(t.key)) };
}
