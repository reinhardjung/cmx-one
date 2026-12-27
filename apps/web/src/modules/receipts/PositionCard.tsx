import { IconButton, Package, Trash2 } from '@cmx/core';
import { useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';

/** Neue Positionen direkt unter `afterId` einfügen, ohne Angabe am Schluss (Regel 108, 27.12.2026). */
export function insertPositions<T extends { id: string }>(positions: T[], added: T[], afterId?: string): T[] {
  const at = afterId ? positions.findIndex((x) => x.id === afterId) : -1;
  return at < 0 ? [...positions, ...added] : [...positions.slice(0, at + 1), ...added, ...positions.slice(at + 1)];
}

/** Eine eben eingefügte Position ins Bild holen, falls sie ausserhalb liegt – nie unter der festen Kopfzeile des Editors. */
export function revealPosition(id: string | undefined) {
  if (!id) return;
  requestAnimationFrame(() => {
    const card = document.querySelector<HTMLElement>(`[data-position-id="${id}"]`);
    if (!card) return;
    const head = document.querySelector('[data-testid="editor-title"]')?.closest<HTMLElement>('.sticky');
    card.style.scrollMarginTop = `${head?.offsetHeight ?? 0}px`;
    card.scrollIntoView({ block: 'nearest' });
  });
}

/**
 * Karte einer Position („1 Artikel“) mit Ziehgriff und Papierkorb, gemeinsam für Belege und Verträge.
 * Reihenfolge per Ziehen am Symbol oder per Tastatur (Symbol fokussieren, Pfeil hoch/runter).
 */
export function usePositionOrder<T extends { id: string }>(positions: T[], onChange: (next: T[]) => void) {
  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const [announce, setAnnounce] = useState('');
  const handles = useRef(new Map<string, HTMLButtonElement | null>());
  const move = (from: number, to: number) => {
    if (to < 0 || to >= positions.length || from === to) return;
    const next = [...positions];
    const [x] = next.splice(from, 1);
    next.splice(to, 0, x!);
    onChange(next);
    setAnnounce(`Position ${from + 1} ist jetzt Position ${to + 1}.`);
    requestAnimationFrame(() => handles.current.get(x!.id)?.focus());
  };
  const remove = (i: number) => onChange(positions.filter((_, k) => k !== i));
  return { ids: positions.map((x) => x.id), dragId, setDragId, overId, setOverId, announce, handles, move, remove };
}

type Order = ReturnType<typeof usePositionOrder>;

/** Verschiebbarer Eintrag: Ziel beim Ablegen und Bild beim Ziehen */
export function OrderRow({ order, index: i, className, style, testId, children }: { order: Order; index: number; className?: string; style?: CSSProperties; testId: string; children: ReactNode }) {
  const { ids, dragId, setDragId, overId, setOverId, move } = order;
  const id = ids[i]!;
  return (
    <div
      className={`${className ?? ''} ${overId === id && dragId !== id ? 'outline outline-2 -outline-offset-2 outline-[var(--accent)]' : ''}`}
      style={style}
      data-testid={testId}
      data-position-id={id}
      onDragOver={(e) => {
        if (!dragId) return;
        e.preventDefault();
        setOverId(id);
      }}
      onDrop={(e) => {
        e.preventDefault();
        const from = dragId ? ids.indexOf(dragId) : -1;
        setDragId(null);
        setOverId(null);
        if (from >= 0) move(from, i);
      }}
    >
      {children}
    </div>
  );
}

/** Symbol zum Ziehen; mit Fokus verschieben auch Pfeil hoch/runter */
export function OrderHandle({ order, index: i, label, ro, testId }: { order: Order; index: number; label: string; ro: boolean; testId: string }) {
  const { ids, setDragId, setOverId, handles, move } = order;
  const id = ids[i]!;
  const onHandleKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowUp') (e.preventDefault(), move(i, i - 1));
    else if (e.key === 'ArrowDown') (e.preventDefault(), move(i, i + 1));
  };
  return (
    <button
      type="button"
      ref={(el) => {
        handles.current.set(id, el);
      }}
      draggable={!ro}
      disabled={ro || ids.length < 2}
      onDragStart={(e) => {
        setDragId(id);
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', id);
        const card = (e.currentTarget as HTMLElement).closest('[data-position-id]');
        if (card) e.dataTransfer.setDragImage(card, 16, 16);
      }}
      onDragEnd={() => (setDragId(null), setOverId(null))}
      onKeyDown={onHandleKey}
      className="cursor-grab disabled:cursor-default rounded p-0.5 text-[var(--accent)] focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
      aria-label={label}
      title="Ziehen oder mit Pfeiltasten verschieben."
      data-testid={testId}
    >
      <Package size={18} aria-hidden />
    </button>
  );
}

export function PositionCard({ order, index: i, label, ro, testId, add, children }: { order: Order; index: number; label: string; ro: boolean; testId: string; /** „+“ rechts neben der Überschrift: fügt direkt unter dieser Position ein */ add?: ReactNode; children: ReactNode }) {
  return (
    <OrderRow order={order} index={i} className="cmx-subcard p-3 md:p-4" testId={testId}>
      <div className="flex items-center gap-2 mb-3">
        <OrderHandle order={order} index={i} label={`Position ${i + 1} verschieben`} ro={ro} testId="position-handle" />
        <h3 className="font-semibold text-sm" data-testid="position-number">
          {i + 1} {label}
        </h3>
        {!ro ? add : null}
        <span className="flex-1" />
        {!ro ? <IconButton icon={Trash2} size="sm" label={`Position ${i + 1} entfernen`} onPress={() => order.remove(i)} tooltip={false} data-testid="position-remove" /> : null}
      </div>
      {children}
    </OrderRow>
  );
}
