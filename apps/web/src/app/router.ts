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

/* Vorherige Adresse in der App (für „zurück zum Ausgangspunkt“, z. B. nach dem Verlassen eines Meetings) */
let currentHash = typeof window === 'undefined' ? '' : window.location.hash;
let previousHash = '';
if (typeof window !== 'undefined') {
  window.addEventListener('hashchange', () => {
    if (window.location.hash === currentHash) return;
    previousHash = currentHash;
    currentHash = window.location.hash;
  });
}
/** Adresse der Seite, von der aus die aktuelle geöffnet wurde ('' nach Neuladen oder direktem Aufruf). */
export function previousRoute(): string {
  return previousHash;
}

export function useRoute(): Route {
  const h = useSyncExternalStore(subscribe, snapshot, () => '');
  return parseHash(h);
}

/* ------------------------------------------------------------------ Schutz vor ungespeicherten Änderungen
 * Editoren melden „ungespeichert“ (useUnsavedGuard). Solange das gilt, fragt jede Navigation in der App erst nach
 * (LeaveConfirmHost im Shell). Direkt nach dem Speichern kurz ausgesetzt, damit „Speichern → weiter“ nicht fragt. */
let guarded = 0;
let savedAt = 0;
let bypass = false;
let pendingLeave: (() => void) | null = null;
/** Speichern des offenen Editors für „Speichern und verlassen“ (true = gespeichert) */
let saver: (() => Promise<boolean>) | null = null;
const leaveListeners = new Set<() => void>();
const emitLeave = () => leaveListeners.forEach((l) => l());
export const leaveGuard = {
  acquire: () => { guarded++; return () => { guarded = Math.max(0, guarded - 1); }; },
  markSaved: () => { savedAt = Date.now(); },
  active: () => guarded > 0 && !bypass && Date.now() - savedAt > 1500,
  ask: (proceed: () => void) => { pendingLeave = proceed; emitLeave(); },
  pending: () => pendingLeave,
  subscribe: (cb: () => void) => { leaveListeners.add(cb); return () => leaveListeners.delete(cb); },
  cancel: () => { pendingLeave = null; emitLeave(); },
  setSaver: (f: () => Promise<boolean>) => { saver = f; return () => { if (saver === f) saver = null; }; },
  canSave: () => !!saver,
  /** Speichern; gelingt es, wie „verlassen“ weiter, sonst bleibt der Editor mit seinen Fehlermeldungen offen. */
  saveAndLeave: async () => {
    const f = pendingLeave;
    const ok = saver ? await saver().catch(() => false) : false;
    if (!ok) { pendingLeave = null; emitLeave(); return; }
    pendingLeave = f;
    leaveGuard.confirm();
  },
  confirm: () => {
    const f = pendingLeave;
    pendingLeave = null;
    emitLeave();
    bypass = true;
    try { f?.(); } finally { setTimeout(() => { bypass = false; }, 0); }
  },
};

/** `force`: Verwerfen wurde schon bestätigt (z. B. „+“ im Editor mit eigener Rückfrage) – nicht ein zweites Mal fragen. */
export function navigate(href: string, opts: { replace?: boolean; force?: boolean } = {}) {
  if (leaveGuard.active()) {
    leaveGuard.ask(() => navigate(href, { ...opts, force: false }));
    // bestätigt: wie „Verwerfen und verlassen“ (setzt die Sperre kurz aus, auch für den hashchange-Abfang im Shell)
    if (opts.force) leaveGuard.confirm();
    return;
  }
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
