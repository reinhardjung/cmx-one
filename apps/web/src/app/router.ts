import { useSyncExternalStore } from 'react';

/** Minimaler Hash-Router (kein zusätzliches Framework). Routenformat der Referenz: #/<pfad>?module=<modul>&… */
export interface Route {
  segments: string[];
  params: URLSearchParams;
  hash: string;
}

export function parseHash(hash: string): Route {
  const h = hash.replace(/^#/, '') || '/dashboard?module=start';
  const [path = '', query = ''] = h.split('?');
  return { segments: path.split('/').filter(Boolean).map(decodeURIComponent), params: new URLSearchParams(query), hash: `#${h}` };
}

const subscribe = (cb: () => void) => {
  window.addEventListener('hashchange', cb);
  return () => window.removeEventListener('hashchange', cb);
};
const snapshot = () => window.location.hash;

export function useRoute(): Route {
  const h = useSyncExternalStore(subscribe, snapshot, () => '');
  return parseHash(h);
}

export function navigate(href: string, opts: { replace?: boolean } = {}) {
  const target = href.startsWith('#') ? href : `#${href}`;
  if (opts.replace) {
    window.history.replaceState(null, '', target);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  } else window.location.hash = target;
}

/** Erzeugt einen Link im aktuellen Modulkontext. */
export function href(path: string, module: string, extra: Record<string, string> = {}): string {
  const p = new URLSearchParams({ module, ...extra });
  return `#/${path.replace(/^\//, '')}?${p.toString()}`;
}
