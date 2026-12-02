import { isApiError, type ListQuery, type ListResult, type ResourceService } from '@cmx/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';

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
export function useUnsavedGuard(dirty: boolean) {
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
  const blob = new Blob(mime.startsWith('text/csv') ? ['\uFEFF', content] : [content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Ausgangsstand eines Dialog-Entwurfs (G36 „+“ im Formular): `mark` beim Laden/Zurücksetzen aufrufen,
 * `dirty` meldet danach jede Abweichung des Entwurfs.
 */
export function useDraftBaseline<T>(draft: T) {
  const [base, setBase] = useState<string | null>(null);
  const mark = useCallback((v: T) => setBase(JSON.stringify(v)), []);
  return { dirty: base !== null && JSON.stringify(draft) !== base, mark };
}

/**
 * Ein-/Ausblenden eines Listen-Dashboards (Altversion „Dashboard anzeigen/ausblenden“), je Browser gemerkt.
 * Speicher kann fehlen (privates Fenster) – dann gilt die Vorgabe „eingeblendet“.
 */
export interface DashboardTile {
  key: string;
  label: string;
}
/**
 * Dashboard-Kacheln eines Moduls ein-/ausblenden (Menü am Symbol links vom Modulnamen).
 * Gemerkt je Browser; frühere Einstellung „Dashboard ausgeblendet“ wird übernommen.
 */
export function useDashboardTiles(module: string, tiles: DashboardTile[]) {
  const storageKey = `cmx.${module}.dashboardHidden`;
  const [hidden, setHidden] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw) return JSON.parse(raw) as string[];
      return localStorage.getItem(`cmx.${module}.dashboard`) === '0' ? tiles.map((t) => t.key) : [];
    } catch {
      return [];
    }
  });
  const store = useCallback(
    (next: string[] | null) => {
      try {
        if (next === null) {
          localStorage.removeItem(storageKey);
          localStorage.removeItem(`cmx.${module}.dashboard`);
        } else localStorage.setItem(storageKey, JSON.stringify(next));
      } catch {
        /* nur Komfort */
      }
    },
    [storageKey, module],
  );
  const toggle = useCallback(
    (key: string) =>
      setHidden((h) => {
        const next = h.includes(key) ? h.filter((x) => x !== key) : [...h, key];
        store(next);
        return next;
      }),
    [store],
  );
  /** Alle Kacheln ein- bzw. ausblenden */
  const setAll = useCallback(
    (on: boolean) => {
      const next = on ? [] : tiles.map((t) => t.key);
      store(next);
      setHidden(next);
    },
    [store, tiles],
  );
  /** Standard: alle Kacheln des Moduls sichtbar, gespeicherte Auswahl verwerfen */
  const reset = useCallback(() => {
    store(null);
    setHidden([]);
  }, [store]);
  const show = useCallback((key: string) => !hidden.includes(key), [hidden]);
  return { tiles, show, toggle, setAll, reset, any: tiles.some((t) => !hidden.includes(t.key)) };
}
