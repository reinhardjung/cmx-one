/**
 * Dashboard-Konfiguration wie CMX One 1.17 (DashboardConfiguration.tsx): Baum aus Dashboards, Modulen und Kacheln,
 * Sichtbarkeit je Benutzerkonto. Ausgeblendete Elemente bleiben im Dialog erreichbar; ein ausgeblendeter Elternknoten
 * blendet alles darunter aus. Speicherung: Rail-Module in `hiddenModules` (Navigation + Dashboard), alles übrige in
 * `hiddenTiles` (hierarchische Schlüssel).
 */
import { Button, Dialog, LayoutDashboard, notify, X } from '@cmx/core';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { staticEntries, type DashEntry } from '../modules/dashboard/registry';
import { MODULES } from './nav';
import { useApp } from './context';
import { errorMessage } from './hooks';

const ROOTS = new Set(MODULES.map((m) => m.key));
/** Rail-Module (ausser Start) werden zusammen mit der Navigation ausgeblendet (R15) */
const isNavRoot = (id: string) => ROOTS.has(id) && id !== 'start';

export interface DashboardConfig {
  entries: DashEntry[];
  register: (items: DashEntry[]) => void;
  unregister: (ids: string[]) => void;
  /** sichtbar, wenn weder der Eintrag noch ein Elternknoten ausgeblendet ist */
  visible: (id: string) => boolean;
  ownVisible: (id: string) => boolean;
  setVisible: (ids: string[], on: boolean) => Promise<void>;
  restore: (ids: string[]) => Promise<void>;
  busy: boolean;
}
const Ctx = createContext<DashboardConfig | null>(null);
const STATIC = staticEntries();

export function DashboardConfigProvider({ children }: { children: ReactNode }) {
  const { prefs, updatePrefs } = useApp();
  const [dynamic, setDynamic] = useState<DashEntry[]>([]);
  const [busy, setBusy] = useState(false);
  const entries = useMemo(() => {
    const m = new Map(STATIC.map((e) => [e.id, e]));
    for (const e of dynamic) m.set(e.id, { ...m.get(e.id), ...e });
    return [...m.values()];
  }, [dynamic]);
  const byId = useMemo(() => new Map(entries.map((e) => [e.id, e])), [entries]);
  const saved = useMemo(() => new Set([...prefs.hiddenTiles, ...prefs.hiddenModules.filter((x) => ROOTS.has(x))]), [prefs.hiddenTiles, prefs.hiddenModules]);
  // Original: Änderung sofort sichtbar (optimistisch), Speichern der Reihe nach; bei Fehler zurück auf den gespeicherten Stand
  const [pending, setPending] = useState<Set<string> | null>(null);
  const pendingRef = useRef<Set<string> | null>(null);
  const chain = useRef<Promise<void>>(Promise.resolve());
  const hidden = pending ?? saved;
  const parentOf = useCallback((id: string) => byId.get(id)?.parentId ?? (id.includes(':') ? id.slice(0, id.lastIndexOf(':')) : undefined), [byId]);
  const visible = useCallback(
    (id: string) => {
      const seen = new Set<string>();
      for (let cur: string | undefined = id; cur && !seen.has(cur); cur = parentOf(cur)) {
        if (hidden.has(cur)) return false;
        seen.add(cur);
      }
      return true;
    },
    [hidden, parentOf],
  );
  const modsRef = useRef(prefs.hiddenModules);
  modsRef.current = prefs.hiddenModules;
  const save = useCallback(
    (next: Set<string>) => {
      pendingRef.current = next;
      setPending(next);
      setBusy(true);
      chain.current = chain.current.then(async () => {
        const tiles = [...next].filter((x) => !isNavRoot(x));
        const mods = [...modsRef.current.filter((x) => !ROOTS.has(x)), ...[...next].filter(isNavRoot)];
        try {
          await updatePrefs({ hiddenTiles: tiles, hiddenModules: mods });
        } catch (e) {
          pendingRef.current = null;
          notify.error('Die Änderung wurde nicht gespeichert. Die vorherige Ansicht wurde wiederhergestellt.', errorMessage(e));
        }
        if (pendingRef.current === next || pendingRef.current === null) {
          pendingRef.current = null;
          setPending(null);
          setBusy(false);
        }
      });
      return chain.current;
    },
    [updatePrefs],
  );
  const setVisible = useCallback(
    async (ids: string[], on: boolean) => {
      const next = new Set(pendingRef.current ?? hidden);
      for (const id of ids) {
        if (on) {
          next.delete(id);
          // einblenden macht auch die Elternknoten sichtbar
          const seen = new Set<string>();
          for (let p = parentOf(id); p && !seen.has(p); p = parentOf(p)) {
            next.delete(p);
            seen.add(p);
          }
        } else next.add(id);
      }
      await save(next);
    },
    [hidden, parentOf, save],
  );
  const restore = useCallback(
    async (ids: string[]) => {
      const next = new Set(pendingRef.current ?? hidden);
      for (const id of ids) next.delete(id);
      await save(next);
    },
    [hidden, save],
  );
  const register = useCallback(
    (items: DashEntry[]) =>
      setDynamic((old) => {
        const fresh = items.filter((i) => !old.some((o) => o.id === i.id && o.label === i.label && o.parentId === i.parentId && o.kind === i.kind));
        return fresh.length ? [...old.filter((o) => !fresh.some((f) => f.id === o.id)), ...fresh] : old;
      }),
    [],
  );
  const unregister = useCallback((ids: string[]) => setDynamic((old) => (old.some((o) => ids.includes(o.id)) ? old.filter((o) => !ids.includes(o.id)) : old)), []);
  const value = useMemo<DashboardConfig>(() => ({ entries, register, unregister, visible, ownVisible: (id) => !hidden.has(id), setVisible, restore, busy }), [entries, register, unregister, visible, hidden, setVisible, restore, busy]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useDashboardConfig(): DashboardConfig {
  const c = useContext(Ctx);
  if (!c) throw new Error('useDashboardConfig ausserhalb DashboardConfigProvider');
  return c;
}

/* --------------------------------------------------------------------------------- Bereich und Kachel */
const ScopeCtx = createContext<string | undefined>(undefined);
export const useDashboardScope = () => useContext(ScopeCtx);

export function DashboardScope({ id, label, kind = 'module', children }: { id: string; label?: string; kind?: 'dashboard' | 'module'; children: ReactNode }) {
  const cfg = useDashboardConfig();
  const parent = useDashboardScope();
  const parentId = parent === id ? undefined : parent ?? (id.includes(':') ? id.slice(0, id.lastIndexOf(':')) : undefined);
  useEffect(() => {
    cfg.register([{ id, parentId, label: label ?? id, kind }]);
  }, [cfg.register, id, parentId, label, kind]);
  return <ScopeCtx.Provider value={id}>{children}</ScopeCtx.Provider>;
}

/** Kachel mit × oben rechts (Original: DashboardTile). `transient` = Datensatz-Karte, meldet sich beim Verlassen ab. */
export function DashTile({ id, label, children, className = '', transient = false, testId, hideLabel }: { id: string; label: string; children: ReactNode; className?: string; transient?: boolean; testId?: string; hideLabel?: string }) {
  const cfg = useDashboardConfig();
  const scope = useDashboardScope();
  const full = scope ? `${scope}:${id}` : id;
  useEffect(() => {
    cfg.register([{ id: full, parentId: scope, label, kind: 'tile' }]);
    return () => {
      if (transient) cfg.unregister([full]);
    };
  }, [cfg.register, cfg.unregister, full, scope, label, transient]);
  if (!cfg.visible(full)) return null;
  return (
    <div className={`relative min-w-0 ${className}`} data-dashboard-tile={full} data-testid={testId}>
      {children}
      <button
        type="button"
        aria-label={hideLabel ?? `Kachel ${label} ausblenden`}
        title="Kachel ausblenden"
        onClick={() => void cfg.setVisible([full], false)}
        className="absolute top-1.5 right-1.5 z-[2] size-7 rounded-full border border-[var(--border)] bg-[var(--surface)] grid place-items-center text-[var(--muted)] hover:text-[var(--foreground)] hover:bg-[var(--default)] disabled:opacity-45"
      >
        <X size={14} aria-hidden />
      </button>
    </div>
  );
}

/* --------------------------------------------------------------------------------- Konfigurationsdialog */
/**
 * Dialog „Dashboard konfigurieren“: Baum ab `rootId` (bzw. aktuellem Bereich); `central` = alle Dashboards
 * (Kopfzeile „Dashboards konfigurieren“). Jede Änderung wird sofort gespeichert.
 */
export function DashboardConfigDialog({ open, onClose, rootId, central = false, testId }: { open: boolean; onClose: () => void; rootId?: string; central?: boolean; testId?: string }) {
  const cfg = useDashboardConfig();
  const within = (e: DashEntry): boolean => {
    if (central || !rootId) return true;
    const seen = new Set<string>();
    for (let cur: DashEntry | undefined = e; cur && !seen.has(cur.id); cur = cur.parentId ? cfg.entries.find((x) => x.id === cur!.parentId) : undefined) {
      if (cur.id === rootId) return true;
      seen.add(cur.id);
    }
    return false;
  };
  const entries = cfg.entries.filter(within);
  const ids = entries.map((e) => e.id);
  const allVisible = entries.length > 0 && entries.every((e) => cfg.visible(e.id));
  const branch = (id: string) => {
    const out = new Set([id]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const e of entries) if (e.parentId && out.has(e.parentId) && !out.has(e.id)) (out.add(e.id), (changed = true));
    }
    return [...out];
  };
  const tree = (parentId?: string): ReactNode => {
    const kids = entries.filter((e) => (parentId === undefined ? !entries.some((p) => p.id === e.parentId) : e.parentId === parentId));
    if (!kids.length) return null;
    return (
      <ul className={parentId === undefined ? '' : 'pl-[18px] ml-[9px] border-l border-[var(--border)]'}>
        {kids.map((e) => (
          <li key={e.id}>
            <label className="flex items-center gap-[9px] min-h-9 py-1 text-[13px] cursor-pointer">
              <input
                type="checkbox"
                className="size-[13px] accent-[var(--accent)] shrink-0"
                checked={cfg.visible(e.id)}
                onChange={(ev) => {
                  // nicht sperren: Fokus bleibt im Dialog (Escape schliesst ihn auch während des Speicherns)
                  const on = ev.target.checked;
                  void cfg.setVisible(on ? [e.id] : branch(e.id), on);
                }}
                data-testid={ROOTS.has(e.id) ? `cfg-module-${e.id}` : `cfg-${e.id.replace(/:/g, '-')}`}
              />
              <span className="flex-1 min-w-0 break-words">{e.label}</span>
              <small className="text-[10px] text-[var(--muted)]">{e.kind === 'dashboard' ? 'Dashboard' : e.kind === 'module' ? 'Modul' : 'Kachel'}</small>
            </label>
            {tree(e.id)}
          </li>
        ))}
      </ul>
    );
  };
  return (
    <Dialog open={open} onClose={onClose} title={central ? 'Dashboards konfigurieren' : 'Dashboard konfigurieren'} size="md" testId={testId}>
      <div className="min-w-0" aria-busy={cfg.busy} data-testid={testId ? `${testId}-tree` : undefined}>
        <p className="text-[13px] text-[var(--muted)] mb-2">Ausgeblendete Elemente bleiben hier erreichbar. Deine Auswahl gilt für Dein Benutzerkonto.</p>
        {tree()}
        <footer className="flex flex-wrap gap-2 mt-4">
          <Button variant="outline" isDisabled={!ids.length} onPress={() => void cfg.setVisible(ids, !allVisible)} data-testid="tiles-toggle-all">
            {allVisible ? 'Alle ausblenden' : 'Alle einblenden'}
          </Button>
          <Button variant="ghost" isDisabled={!ids.length} onPress={() => void cfg.restore(ids)} data-testid="dashboard-menu-default">
            Standardansicht wiederherstellen
          </Button>
        </footer>
      </div>
    </Dialog>
  );
}

/** Symbol links vom Seitentitel (Original: DashboardSettingsButton) – öffnet den Dialog für diesen Bereich. */
export function DashboardSettingsButton({ rootId, label = 'Dashboard konfigurieren', testId = 'dashboard-menu' }: { rootId: string; label?: string; testId?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        aria-label={label}
        title="Dashboard konfigurieren"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
        className="inline-flex size-8 items-center justify-center rounded-lg cursor-pointer text-[var(--muted)] hover:bg-[var(--default)] hover:text-[var(--foreground)] focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
        data-testid={testId}
      >
        <LayoutDashboard size={18} aria-hidden />
      </button>
      <DashboardConfigDialog open={open} onClose={() => setOpen(false)} rootId={rootId} testId={`${testId}-panel`} />
    </>
  );
}
