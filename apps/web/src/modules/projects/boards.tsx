import type { ListQuery, ListResult } from '@cmx/contracts';
import { Button, cx, EmptyState, ErrorState, IconButton, LoadingState, Plus, todayIso, useFormat, type Tone } from '@cmx/core';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';

/** Alle Einträge zu den Filtern laden (seitenweise, Kanban und Zeitleiste brauchen keine Pagination). */
export async function listAll<T>(svc: { list(q: ListQuery): Promise<ListResult<T>> }, filters: Record<string, string>): Promise<T[]> {
  const out: T[] = [];
  for (let page = 1; page < 50; page++) {
    const r = await svc.list({ page, pageSize: 500, filters });
    out.push(...r.items);
    if (out.length >= r.total || r.items.length === 0) break;
  }
  return out;
}

const TONE_DOT: Record<Tone, string> = {
  neutral: 'bg-[var(--muted)]',
  accent: 'bg-[var(--accent)]',
  success: 'bg-[var(--success)]',
  warning: 'bg-[var(--warning)]',
  danger: 'bg-[var(--danger)]',
};

/* ======================================================================= Kanban */

export interface KanbanColumn<K extends string> {
  key: K;
  label: string;
  tone: Tone;
  /** Stabiler Testschlüssel (z. B. Grundbedeutung des Startstatus); sonst key */
  testKey?: string;
}

/**
 * Kanban nach Status (Designentscheid 30.11.2026): Spalten mit „+“, Karten ziehen ändert den Status.
 * Tastatur: Karte fokussieren, Alt+Pfeil links/rechts verschiebt in die Nachbarspalte, Enter öffnet.
 */
/** Datentyp der gezogenen Kanban-Karte (nur innerhalb von CMX) */
const KANBAN_MIME = 'application/x-cmx-kanban';

export function KanbanBoard<T extends { id: string }, K extends string>({
  columns,
  items,
  statusOf,
  title,
  onMove,
  onOpen,
  onAdd,
  renderCard,
  canWrite,
  label,
}: {
  columns: KanbanColumn<K>[];
  items: T[];
  statusOf: (t: T) => K;
  title: (t: T) => string;
  onMove: (t: T, to: K) => void;
  onOpen: (t: T) => void;
  onAdd?: (status: K) => void;
  renderCard: (t: T) => ReactNode;
  canWrite: boolean;
  label: string;
}) {
  const [drag, setDrag] = useState<string | null>(null);
  const [over, setOver] = useState<K | null>(null);
  const key = (t: T, e: KeyboardEvent) => {
    if (e.key === 'Enter') return onOpen(t);
    if (!canWrite || !e.altKey || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
    e.preventDefault();
    const i = columns.findIndex((c) => c.key === statusOf(t));
    const next = columns[i + (e.key === 'ArrowRight' ? 1 : -1)];
    if (next) onMove(t, next.key);
  };
  return (
    <div className="grid gap-4 overflow-x-auto pb-2" style={{ gridTemplateColumns: `repeat(${columns.length}, minmax(260px, 1fr))` }} role="list" aria-label={label} data-testid="kanban">
      {columns.map((c) => {
        const col = items.filter((t) => statusOf(t) === c.key);
        return (
          <section
            key={c.key}
            role="listitem"
            aria-label={`${c.label}, ${col.length}`}
            className={cx('rounded-2xl border bg-[var(--surface-secondary)] p-3 min-h-80 flex flex-col gap-2.5 transition-colors', over === c.key && drag ? 'border-[var(--accent)] bg-[var(--accent-soft)]' : 'border-[var(--border)]')}
            onDragOver={(e) => {
              if (!canWrite || (!drag && !e.dataTransfer.types.includes(KANBAN_MIME))) return;
              e.preventDefault();
              setOver(c.key);
            }}
            onDragLeave={() => setOver((o) => (o === c.key ? null : o))}
            onDrop={(e) => {
              e.preventDefault();
              const id = drag ?? e.dataTransfer.getData(KANBAN_MIME);
              const t = items.find((x) => x.id === id);
              setDrag(null);
              setOver(null);
              if (t && statusOf(t) !== c.key) onMove(t, c.key);
            }}
            data-testid={`kanban-col-${c.testKey ?? c.key}`}
          >
            <div className="flex items-center gap-2 px-1">
              <span className={cx('size-2 rounded-full', TONE_DOT[c.tone])} aria-hidden />
              <h2 className="font-semibold text-[15px]">{c.label}</h2>
              <span className="text-xs text-[var(--muted)] rounded-full border border-[var(--border)] bg-[var(--surface)] px-2">{col.length}</span>
              <span className="flex-1" />
              {onAdd && canWrite ? <IconButton icon={Plus} label={`Neu in „${c.label}“`} size="sm" variant="outline" onPress={() => onAdd(c.key)} data-testid={`kanban-add-${c.testKey ?? c.key}`} /> : null}
            </div>
            {col.map((t) => (
              <div
                key={t.id}
                role="button"
                data-entry=""
                tabIndex={0}
                draggable={canWrite}
                aria-label={`${title(t)} öffnen${canWrite ? ' – Alt+Pfeiltaste verschiebt' : ''}`}
                onDragStart={(e) => {
                  // Zustand erst nach dem Start setzen: eine DOM-Änderung im dragstart bricht das Ziehen in Chrome ab
                  setTimeout(() => setDrag(t.id), 0);
                  // Daten im dataTransfer: Firefox startet sonst kein Ziehen; Ziel erkennt die Karte auch ohne React-Zustand
                  e.dataTransfer.setData(KANBAN_MIME, t.id);
                  e.dataTransfer.effectAllowed = 'move';
                }}
                onDragEnd={() => (setDrag(null), setOver(null))}
                onClick={() => onOpen(t)}
                onKeyDown={(e) => key(t, e)}
                className={cx('cmx-card p-3 text-left flex flex-col gap-1.5 hover:border-[var(--accent)] focus-visible:outline-2 focus-visible:outline-[var(--accent)]', canWrite && 'cursor-grab', drag === t.id && 'opacity-50')}
                data-testid="kanban-card"
              >
                {renderCard(t)}
              </div>
            ))}
            {col.length === 0 ? <p className="text-xs text-[var(--muted)] px-1">{drag ? 'Hierher ziehen' : 'Keine Einträge'}</p> : null}
          </section>
        );
      })}
    </div>
  );
}

/* ======================================================================= Zeitleiste (Gantt) */

export interface TimelineRow {
  id: string;
  title: string;
  sub?: string;
  start: string | null;
  end: string | null;
  progress: number;
  done: boolean;
  open: () => void;
  children?: TimelineRow[];
}

type Scale = 'day' | 'week' | 'month';
const DAY = 86400000;
const t = (d: string) => Date.parse(`${d}T00:00:00Z`);
const isoOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const kw = (ms: number) => {
  const d = new Date(ms);
  const day = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - day + 3);
  const first = new Date(Date.UTC(d.getUTCFullYear(), 0, 4));
  return 1 + Math.round(((d.getTime() - first.getTime()) / DAY - 3 + ((first.getUTCDay() + 6) % 7)) / 7);
};
const MONTHS = ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'];

/** Gantt-Zeitleiste (Designentscheid 30.11.2026): Massstab Tag/Woche/Monat, Linie „heute“, Überfälliges rot, Gruppen aufklappbar. */
export function Timeline({ rows, label, nameHeader }: { rows: TimelineRow[]; label: string; nameHeader: string }) {
  const fmt = useFormat();
  const [scale, setScale] = useState<Scale>('week');
  const [closed, setClosed] = useState<Record<string, boolean>>({});
  const today = todayIso();
  const flat = rows.flatMap((r) => [r, ...(r.children ?? [])]).filter((r) => r.start || r.end);
  const range = useMemo(() => {
    const ds = flat.flatMap((r) => [r.start ?? r.end!, r.end ?? r.start!]).concat(today);
    let a = Math.min(...ds.map(t));
    let b = Math.max(...ds.map(t));
    if (scale === 'month') {
      const s = new Date(a);
      a = Date.UTC(s.getUTCFullYear(), s.getUTCMonth(), 1);
      const e = new Date(b);
      b = Date.UTC(e.getUTCFullYear(), e.getUTCMonth() + 1, 1) - DAY;
    } else {
      a -= ((new Date(a).getUTCDay() + 6) % 7) * DAY; // Montag
      b += (6 - ((new Date(b).getUTCDay() + 6) % 7)) * DAY; // Sonntag
    }
    return { a, days: Math.round((b - a) / DAY) + 1 };
  }, [flat, scale, today]);
  const ticks = useMemo(() => {
    const out: { key: string; label: string; sub: string; at: number; width: number; now: boolean }[] = [];
    if (scale === 'month') {
      let m = range.a;
      while (m < range.a + range.days * DAY) {
        const d = new Date(m);
        const next = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
        out.push({ key: isoOf(m), label: MONTHS[d.getUTCMonth()]!, sub: String(d.getUTCFullYear()), at: (m - range.a) / DAY, width: (next - m) / DAY, now: today.slice(0, 7) === isoOf(m).slice(0, 7) });
        m = next;
      }
    } else {
      const step = scale === 'week' ? 7 : 1;
      for (let i = 0; i < range.days; i += step) {
        const ms = range.a + i * DAY;
        const d = new Date(ms);
        out.push({
          key: isoOf(ms),
          label: scale === 'week' ? `KW ${kw(ms)}` : ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'][d.getUTCDay()]!,
          sub: `${String(d.getUTCDate()).padStart(2, '0')}.${String(d.getUTCMonth() + 1).padStart(2, '0')}.`,
          at: i,
          width: step,
          now: t(today) >= ms && t(today) < ms + step * DAY,
        });
      }
    }
    return out;
  }, [range, scale, today]);
  const pxPerDay = scale === 'day' ? 36 : scale === 'week' ? 14 : 5;
  const width = range.days * pxPerDay;
  const pos = (d: string) => ((t(d) - range.a) / DAY) * pxPerDay;
  const todayX = pos(today) + pxPerDay / 2;
  const scroller = useRef<HTMLDivElement>(null);
  const centerToday = (smooth = false) => {
    const el = scroller.current;
    if (el) el.scrollTo({ left: Math.max(0, 300 + todayX - (el.clientWidth + 300) / 2), behavior: smooth ? 'smooth' : 'auto' });
  };
  // beim Öffnen und beim Wechsel des Massstabs „heute“ in die Mitte holen
  useEffect(() => centerToday(), [scale, flat.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const visible = rows.flatMap((r) => [{ r, child: false }, ...(closed[r.id] ? [] : (r.children ?? []).map((c) => ({ r: c, child: true })))]);

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <div className="inline-flex rounded-xl border border-[var(--border)] bg-[var(--surface)] p-0.5" role="group" aria-label="Massstab">
          {(['day', 'week', 'month'] as Scale[]).map((s) => (
            <button key={s} type="button" aria-pressed={scale === s} onClick={() => setScale(s)} className={cx('px-3 py-1 text-xs rounded-lg', scale === s ? 'bg-[var(--cmx-nav-active)] text-[var(--cmx-nav-active-foreground)] font-medium' : 'text-[var(--muted)]')} data-testid={`timeline-scale-${s}`}>
              {{ day: 'Tag', week: 'Woche', month: 'Monat' }[s]}
            </button>
          ))}
        </div>
        <Button size="sm" onPress={() => centerToday(true)}>
          Heute
        </Button>
        <span className="text-xs text-[var(--muted)] ml-auto flex flex-wrap gap-3">
          <span className="inline-flex items-center gap-1.5"><span className="w-4 h-2 rounded bg-[var(--accent)]" aria-hidden />Fortschritt</span>
          <span className="inline-flex items-center gap-1.5"><span className="w-4 h-2 rounded border border-[var(--danger)] bg-[var(--danger)]/10" aria-hidden />Überfällig</span>
          <span className="inline-flex items-center gap-1.5"><span className="w-4 h-2 rounded bg-[var(--success)]" aria-hidden />Abgeschlossen</span>
          <span className="inline-flex items-center gap-1.5"><span className="w-0.5 h-3 bg-[var(--danger)]" aria-hidden />Heute</span>
        </span>
      </div>
      {flat.length === 0 ? (
        <div className="cmx-card">
          <EmptyState title="Keine Einträge mit Start oder Fälligkeit" description="Ergänze Start- und Fälligkeitsdaten, damit sie in der Zeitleiste erscheinen." />
        </div>
      ) : (
        <div ref={scroller} className="cmx-card overflow-x-auto" role="table" aria-label={label} data-testid="timeline">
          <div style={{ minWidth: 300 + width }}>
            <div role="row" className="grid border-b border-[var(--border)] sticky top-0 bg-[var(--surface)] z-10" style={{ gridTemplateColumns: `300px ${width}px` }}>
              <div role="columnheader" className="px-4 py-2 text-sm font-semibold border-r border-[var(--border)] sticky left-0 bg-[var(--surface)] z-10">
                {nameHeader}
              </div>
              <div role="columnheader" className="relative h-11">
                {ticks.map((k) => (
                  <div key={k.key} className={cx('absolute top-0 bottom-0 border-l border-[var(--separator)] px-1.5 py-1 text-[11px] leading-tight overflow-hidden', k.now ? 'text-[var(--danger)] font-semibold' : 'text-[var(--foreground)]')} style={{ left: k.at * pxPerDay, width: k.width * pxPerDay }}>
                    <div>{k.label}</div>
                    <div className="text-[var(--muted)] font-normal">{k.sub}</div>
                  </div>
                ))}
              </div>
            </div>
            {visible.map(({ r, child }) => {
              const s = r.start ?? r.end;
              const e = r.end ?? r.start;
              const over = !r.done && !!r.end && r.end < today;
              const hasKids = !child && (r.children?.length ?? 0) > 0;
              return (
                <div key={`${child ? 'c' : 'p'}-${r.id}`} role="row" className={cx('grid border-b border-[var(--separator)]', child && 'bg-[var(--surface-secondary)]')} style={{ gridTemplateColumns: `300px ${width}px` }} data-testid={child ? 'timeline-child' : 'gantt-row'}>
                  <div role="rowheader" className={cx('flex items-center gap-1.5 py-2 pr-3 border-r border-[var(--border)] min-w-0 sticky left-0 z-[1]', child ? 'pl-10 bg-[var(--surface-secondary)]' : 'pl-3 bg-[var(--surface)]')}>
                    {hasKids ? (
                      <button type="button" className="size-6 grid place-items-center rounded-md text-[var(--muted)] hover:bg-[var(--default)]" aria-expanded={!closed[r.id]} aria-label={`${r.title}: Aufgaben ${closed[r.id] ? 'einblenden' : 'ausblenden'}`} onClick={() => setClosed({ ...closed, [r.id]: !closed[r.id] })}>
                        {closed[r.id] ? '▸' : '▾'}
                      </button>
                    ) : !child ? (
                      <span className="size-6" aria-hidden />
                    ) : null}
                    <button type="button" data-entry="" className="min-w-0 text-left" onClick={r.open}>
                      <span className={cx('block truncate hover:text-[var(--accent)]', child ? 'text-sm' : 'font-semibold')}>{r.title}</span>
                      <span className="block text-[11px] text-[var(--muted)] truncate">
                        {s ? fmt.date(s) : '–'} – {e ? fmt.date(e) : '–'}
                        {r.sub ? ` · ${r.sub}` : ''}
                      </span>
                    </button>
                  </div>
                  <div role="cell" className={cx('relative', child ? 'h-11' : 'h-14')}>
                    {ticks.map((k) => (
                      <span key={k.key} className="absolute top-0 bottom-0 border-l border-[var(--separator)]" style={{ left: k.at * pxPerDay }} aria-hidden />
                    ))}
                    <span className="absolute top-0 bottom-0 w-0.5 bg-[var(--danger)]/70" style={{ left: todayX }} aria-hidden />
                    {s && e ? (
                      <>
                        <div
                          role="img"
                          aria-label={`${r.title}: ${fmt.date(s)} bis ${fmt.date(e)}, ${r.progress} %${over ? ', überfällig' : ''}`}
                          className={cx(
                            'absolute top-1/2 -translate-y-1/2 rounded-lg overflow-hidden border',
                            child ? 'h-3.5' : 'h-5',
                            over ? 'border-[var(--danger)] bg-[var(--danger)]/10' : r.done ? 'border-[var(--success)] bg-[var(--success)]/15' : 'border-[var(--accent)]/50 bg-[var(--accent-soft)]',
                          )}
                          style={{ left: pos(s), width: Math.max(pxPerDay, pos(e) - pos(s) + pxPerDay) }}
                          data-testid={over ? 'timeline-overdue' : 'timeline-bar'}
                        >
                          <span className={cx('block h-full', r.done ? 'bg-[var(--success)]' : over ? 'bg-[var(--danger)]/50' : 'bg-[var(--accent)]')} style={{ width: `${r.progress}%` }} />
                        </div>
                        <span className={cx('absolute top-1/2 -translate-y-1/2 text-[11px] whitespace-nowrap pl-2', over ? 'text-[var(--danger)]' : 'text-[var(--muted)]')} style={{ left: pos(e) + pxPerDay }}>
                          {r.progress} %{over ? ' · überfällig' : ''}
                        </span>
                      </>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

export function BoardState({ status, error, onRetry }: { status: string; error: string; onRetry: () => void }) {
  if (status === 'loading') return <LoadingState />;
  return <ErrorState message={error} onRetry={onRetry} />;
}
