import { IconButton, Package, Trash2 } from '@cmx/core';
import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react';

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

export function PositionCard({ order, index: i, label, ro, testId, add, children }: { order: ReturnType<typeof usePositionOrder>; index: number; label: string; ro: boolean; testId: string; /** „+“ rechts neben der Überschrift: fügt direkt unter dieser Position ein */ add?: ReactNode; children: ReactNode }) {
  const { ids, dragId, setDragId, overId, setOverId, handles, move, remove } = order;
  const id = ids[i]!;
  const onHandleKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowUp') (e.preventDefault(), move(i, i - 1));
    else if (e.key === 'ArrowDown') (e.preventDefault(), move(i, i + 1));
  };
  return (
    <div
      className={`cmx-subcard p-3 md:p-4 ${overId === id && dragId !== id ? 'outline outline-2 -outline-offset-2 outline-[var(--accent)]' : ''}`}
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
      <div className="flex items-center gap-2 mb-3">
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
            const card = (e.currentTarget as HTMLElement).closest('.cmx-subcard');
            if (card) e.dataTransfer.setDragImage(card, 16, 16);
          }}
          onDragEnd={() => (setDragId(null), setOverId(null))}
          onKeyDown={onHandleKey}
          className="cursor-grab disabled:cursor-default rounded p-0.5 text-[var(--accent)] focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
          aria-label={`Position ${i + 1} verschieben`}
          title="Ziehen oder mit Pfeiltasten verschieben."
          data-testid="position-handle"
        >
          <Package size={18} aria-hidden />
        </button>
        <h3 className="font-semibold text-sm" data-testid="position-number">
          {i + 1} {label}
        </h3>
        {!ro ? add : null}
        <span className="flex-1" />
        {!ro ? <IconButton icon={Trash2} size="sm" label={`Position ${i + 1} entfernen`} onPress={() => remove(i)} tooltip={false} data-testid="position-remove" /> : null}
      </div>
      {children}
    </div>
  );
}
