/**
 * Dashboard-Konfiguration wie CMX One 1.17 (DashboardConfiguration.tsx): Baum aus Dashboards, Modulen und Kacheln,
 * Sichtbarkeit je Benutzerkonto. Ausgeblendete Elemente bleiben im Dialog erreichbar; ein ausgeblendeter Elternknoten
 * blendet alles darunter aus. Speicherung: Rail-Module in `hiddenModules` (Navigation + Dashboard), alles übrige in
 * `hiddenTiles` (hierarchische Schlüssel).
 */
import { Button, cx, Dialog, LayoutDashboard, Lock, notify, Tabs, tileCloseClass, Unlock, X } from '@cmx/core';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ComponentProps, type DragEvent, type ReactNode } from 'react';
import { staticEntries, type DashEntry } from '../modules/dashboard/registry';
import { MODULES, tileInstalled } from './nav';
import { useApp } from './context';
import { errorMessage } from './hooks';
import { ReleasedTilePicker, useReleasedList } from './released-tiles';
import { TileGrid, useTileStyle } from './tile-grid';
import { type TileKind } from './tile-rows';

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
  /** Schloss offen: Kacheln per Drag & Drop verschieben */
  editing: boolean;
  setEditing: (on: boolean) => void;
  /** gespeicherte Position einer Kachel innerhalb ihres Rasters; undefined = Reihenfolge wie im Code */
  order: (id: string) => number | undefined;
  /** `dragId` vor bzw. nach `targetId` setzen (nur Kacheln desselben Rasters) */
  move: (dragId: string, targetId: string, after: boolean) => void;
  /** Anzahl angezeigter Übersichtsleisten über Listen (Schloss im Seitenkopf nur, wenn > 0) */
  strips: number;
  addStrip: (delta: 1 | -1) => void;
}

/** Reihenfolge der Kacheln: persönlich, in diesem Browser gespeichert (wie die Uhr) */
const ORDER_KEY = 'cmx.dashboard.order';
function loadOrder(): Record<string, number> {
  try {
    const o = JSON.parse(localStorage.getItem(ORDER_KEY) ?? '{}') as unknown;
    return o && typeof o === 'object' ? (o as Record<string, number>) : {};
  } catch {
    return {};
  }
}
const tileEl = (id: string) => [...document.querySelectorAll<HTMLElement>('[data-dashboard-tile]')].find((el) => el.dataset.dashboardTile === id);
const Ctx = createContext<DashboardConfig | null>(null);
const STATIC = staticEntries();

export function DashboardConfigProvider({ children }: { children: ReactNode }) {
  const { prefs, updatePrefs, settings } = useApp();
  const { packages } = settings;
  const [dynamic, setDynamic] = useState<DashEntry[]>([]);
  const [busy, setBusy] = useState(false);
  const entries = useMemo(() => {
    const m = new Map(STATIC.map((e) => [e.id, e]));
    for (const e of dynamic) m.set(e.id, { ...m.get(e.id), ...e });
    return [...m.values()].filter((e) => tileInstalled(e.id, packages));
  }, [dynamic, packages]);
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
      if (!tileInstalled(id, packages)) return false;
      const seen = new Set<string>();
      for (let cur: string | undefined = id; cur && !seen.has(cur); cur = parentOf(cur)) {
        if (hidden.has(cur)) return false;
        seen.add(cur);
      }
      return true;
    },
    [hidden, parentOf, packages],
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
  const [editing, setEditing] = useState(false);
  // Offenes Schloss schliesst sich nach 5 s ohne Bedienung wieder (15.12.2026); jede Maus-, Tastatur- oder
  // Ziehbewegung startet die Frist neu – während eines Drag & Drop bleibt es also offen.
  useEffect(() => {
    if (!editing) return;
    let t = window.setTimeout(() => setEditing(false), LOCK_IDLE_MS);
    const reset = () => {
      window.clearTimeout(t);
      t = window.setTimeout(() => setEditing(false), LOCK_IDLE_MS);
    };
    const evs = ['pointermove', 'pointerdown', 'keydown', 'wheel', 'dragover', 'drag'] as const;
    evs.forEach((e) => window.addEventListener(e, reset, { passive: true, capture: true }));
    return () => {
      window.clearTimeout(t);
      evs.forEach((e) => window.removeEventListener(e, reset, { capture: true }));
    };
  }, [editing]);
  const [strips, setStrips] = useState(0);
  const addStrip = useCallback((delta: 1 | -1) => setStrips((n) => Math.max(0, n + delta)), []);
  const [orders, setOrders] = useState<Record<string, number>>(loadOrder);
  const order = useCallback((id: string) => orders[id], [orders]);
  const move = useCallback((dragId: string, targetId: string, after: boolean) => {
    const drag = tileEl(dragId);
    const target = tileEl(targetId);
    const parent = drag?.parentElement;
    if (!drag || !target || dragId === targetId || !parent || target.parentElement !== parent) return;
    // aktuelle sichtbare Reihenfolge des Rasters (CSS order, sonst DOM-Reihenfolge)
    const ids = [...parent.children]
      .filter((el): el is HTMLElement => el instanceof HTMLElement && !!el.dataset.dashboardTile)
      .map((el, i) => ({ id: el.dataset.dashboardTile!, o: Number(getComputedStyle(el).order) || 0, i }))
      .sort((x, y) => x.o - y.o || x.i - y.i)
      .map((x) => x.id)
      .filter((id) => id !== dragId);
    ids.splice(ids.indexOf(targetId) + (after ? 1 : 0), 0, dragId);
    setOrders((cur) => {
      const next = { ...cur };
      ids.forEach((id, i) => (next[id] = i + 1));
      try {
        localStorage.setItem(ORDER_KEY, JSON.stringify(next));
      } catch {
        /* nur Komfort */
      }
      return next;
    });
  }, []);
  const value = useMemo<DashboardConfig>(
    () => ({ entries, register, unregister, visible, ownVisible: (id) => !hidden.has(id), setVisible, restore, busy, editing, setEditing, order, move, strips, addStrip }),
    [entries, register, unregister, visible, hidden, setVisible, restore, busy, editing, order, move, strips, addStrip],
  );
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

export function DashboardScope({ id, parentId: ownParent, label, kind = 'module', children }: { id: string; parentId?: string; label?: string; kind?: 'dashboard' | 'module'; children: ReactNode }) {
  const cfg = useDashboardConfig();
  const parent = useDashboardScope();
  const parentId = ownParent ?? (parent === id ? undefined : parent ?? (id.includes(':') ? id.slice(0, id.lastIndexOf(':')) : undefined));
  useEffect(() => {
    cfg.register([{ id, parentId, label: label ?? id, kind }]);
  }, [cfg.register, id, parentId, label, kind]);
  return <ScopeCtx.Provider value={id}>{children}</ScopeCtx.Provider>;
}

/** Frist bis das offene Schloss von selbst wieder zugeht */
export const LOCK_IDLE_MS = 5000;

/** Raster für Kacheln eines Dashboards oder einer Übersicht: füllt jede Zeile, in der Reihenfolge der Person (Regel 110) */
export function DashGrid(p: Omit<ComponentProps<typeof TileGrid>, 'order'>) {
  return <TileGrid {...p} order={useDashboardConfig().order} />;
}

/** gerade gezogene Kachel (nur eine gleichzeitig) */
let dragging: string | null = null;

/**
 * Schloss rechts neben dem Dashboard-Titel: zu (grau) = Kacheln fest; Maus darüber = schwarz und offen;
 * Klick = offen bleiben (schwarz), Kacheln per Drag & Drop verschieben; nochmals Klick = zu.
 */
export function DashboardLockButton() {
  const cfg = useDashboardConfig();
  const { editing, setEditing } = cfg;
  // beim Verlassen des Dashboards wieder abschliessen
  useEffect(() => () => setEditing(false), [setEditing]);
  return (
    <button
      type="button"
      aria-pressed={editing}
      aria-label={editing ? 'Kacheln fixieren (Schloss schliessen)' : 'Kacheln verschieben (Schloss öffnen)'}
      title={editing ? 'Kacheln fixieren' : 'Kacheln verschieben'}
      onClick={() => setEditing(!editing)}
      className={cx('max-md:order-1! max-md:mt-0! group grid place-items-center size-8 rounded-md focus-visible:outline-2 focus-visible:outline-[var(--accent)]', editing ? 'text-[var(--foreground)]' : 'text-[var(--muted)] hover:text-[var(--foreground)]')}
      data-testid="dashboard-lock"
    >
      {editing ? (
        <Unlock size={18} aria-hidden />
      ) : (
        <>
          <Lock size={18} aria-hidden className="group-hover:hidden" />
          <Unlock size={18} aria-hidden className="hidden group-hover:block" />
        </>
      )}
    </button>
  );
}

/**
 * Verschieben einer Kachel per Drag & Drop, solange das Schloss offen ist (Dashboards und Übersichten über den
 * Listen, Entscheid 14.12.2026). Liefert Klassen und Ereignisse für das Element, das direkt im Raster liegt.
 * `kind`: Listen sind doppelt so breit wie Kennzahlen (DashGrid).
 */
export function useTileDrag(full: string, kind: TileKind = 'stat') {
  const cfg = useDashboardConfig();
  const style = useTileStyle(full, cfg.order(full));
  const [over, setOver] = useState<'before' | 'after' | null>(null);
  const edit = cfg.editing;
  const side = (e: DragEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    // breite Kacheln nebeneinander: links/rechts; sonst oben/unten
    return (r.width < window.innerWidth * 0.6 ? e.clientX - r.left > r.width / 2 : e.clientY - r.top > r.height / 2) ? 'after' : 'before';
  };
  return {
    edit,
    className: cx(
      edit && 'cursor-grab active:cursor-grabbing rounded-[var(--radius-xl,16px)] outline-2 outline-dashed outline-offset-2 outline-[var(--border)] hover:outline-[var(--accent)]',
      over === 'before' && 'shadow-[-4px_0_0_0_var(--accent)]',
      over === 'after' && 'shadow-[4px_0_0_0_var(--accent)]',
    ),
    props: {
      style,
      'data-dashboard-tile': full,
      'data-tile-kind': kind,
      draggable: edit,
      onDragStart: (e: DragEvent<HTMLElement>) => {
        if (!edit) return;
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('application/x-cmx-dash-tile', full);
        dragging = full;
      },
      onDragEnd: () => {
        dragging = null;
        setOver(null);
      },
      onDragOver: (e: DragEvent<HTMLElement>) => {
        if (!edit || !dragging || dragging === full || tileEl(dragging)?.parentElement !== e.currentTarget.parentElement) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        setOver(side(e));
      },
      onDragLeave: () => setOver(null),
      onDrop: (e: DragEvent<HTMLElement>) => {
        if (!edit || !dragging) return;
        e.preventDefault();
        cfg.move(dragging, full, side(e) === 'after');
        setOver(null);
      },
    },
  };
}

/** Schloss im Kopf einer Seite – nur sichtbar, solange darüber Übersichtskacheln stehen; `always` = immer
 *  (Listen: offen = Kacheln und Spalten verschiebbar, 15.12.2026). */
export function OverviewLockButton({ always }: { always?: boolean } = {}) {
  const { strips } = useDashboardConfig();
  return always || strips > 0 ? <DashboardLockButton /> : null;
}

/** Kachel mit × oben rechts (Original: DashboardTile). `transient` = Datensatz-Karte, meldet sich beim Verlassen ab. */
export function DashTile({ id, label, children, className = '', transient = false, kind, testId, hideLabel }: { id: string; label: string; children: ReactNode; className?: string; kind?: TileKind; transient?: boolean; testId?: string; hideLabel?: string }) {
  const cfg = useDashboardConfig();
  const scope = useDashboardScope();
  const full = scope ? `${scope}:${id}` : id;
  useEffect(() => {
    cfg.register([{ id: full, parentId: scope, label, kind: 'tile' }]);
    return () => {
      if (transient) cfg.unregister([full]);
    };
  }, [cfg.register, cfg.unregister, full, scope, label, transient]);
  const drag = useTileDrag(full, kind);
  if (!cfg.visible(full)) return null;
  const edit = cfg.editing;
  return (
    <div className={cx('relative min-w-0', className, drag.className)} {...drag.props} data-testid={testId}>
      {/* beim Verschieben keine Klicks in die Kachel (Links, Knöpfe) */}
      <div className={cx('h-full', edit && 'pointer-events-none select-none')}>{children}</div>
      <button
        type="button"
        aria-label={hideLabel ?? `Kachel ${label} ausblenden`}
        title="Kachel ausblenden"
        onClick={() => void cfg.setVisible([full], false)}
        className={tileCloseClass}
      >
        <X size={14} aria-hidden />
      </button>
    </div>
  );
}

/* --------------------------------------------------------------------------------- Konfigurationsdialog */
/**
 * Dialog „Dashboard konfigurieren“: Baum ab `rootId` (bzw. aktuellem Bereich); `central` = alle Dashboards
 * (Kopfzeile „Dashboards konfigurieren“); `board` = Dashboard, das freigegebene Kacheln aufnimmt (Regel 112). Jede Änderung wird sofort gespeichert.
 */
export function DashboardConfigDialog({ open, onClose, rootId, board, central = false, testId }: { open: boolean; onClose: () => void; rootId?: string; board?: string; central?: boolean; testId?: string }) {
  const cfg = useDashboardConfig();
  const [tab, setTab] = useState<'built-in' | 'released'>('built-in');
  const released = useReleasedList(open && !!board);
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
    <Dialog open={open} onClose={onClose} title={central ? 'Dashboards konfigurieren' : 'Dashboard konfigurieren'} size={board ? 'half' : 'md'} testId={testId}>
      {board ? (
        <div className="mb-3 border-b border-[var(--border)]">
          <Tabs
            label="Art der Kacheln"
            selected={tab}
            onChange={setTab}
            tabs={[
              { key: 'built-in', label: 'Eingebaute Kacheln' },
              { key: 'released', label: 'Freigegebene Kacheln', count: released.value?.length },
            ]}
          />
        </div>
      ) : null}
      {board && tab === 'released' ? <ReleasedTilePicker board={board} list={released} /> : null}
      <div className="min-w-0" hidden={!!board && tab === 'released'} aria-busy={cfg.busy} data-testid={testId ? `${testId}-tree` : undefined}>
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
export function DashboardSettingsButton({ rootId, board, label = 'Dashboard konfigurieren', testId = 'dashboard-menu' }: { rootId: string; board?: string; label?: string; testId?: string }) {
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
      <DashboardConfigDialog open={open} onClose={() => setOpen(false)} rootId={rootId} board={board} testId={`${testId}-panel`} />
    </>
  );
}
