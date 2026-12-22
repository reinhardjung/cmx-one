import { IconButton, Package, Trash2 } from '@cmx/core';
import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react';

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

export function PositionCard({ order, index: i, label, ro, testId, children }: { order: ReturnType<typeof usePositionOrder>; index: number; label: string; ro: boolean; testId: string; children: ReactNode }) {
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
        <h3 className="font-semibold text-sm flex-1" data-testid="position-number">
          {i + 1} {label}
        </h3>
        {!ro ? <IconButton icon={Trash2} size="sm" label={`Position ${i + 1} entfernen`} onPress={() => remove(i)} tooltip={false} data-testid="position-remove" /> : null}
      </div>
      {children}
    </div>
  );
}
