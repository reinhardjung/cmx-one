import { findHandbooks, type HandbookOverview } from '@cmx/contracts';
import { FileText, Search, X } from '@cmx/core';
import { useState } from 'react';
import { EmptyBox } from '../dashboard/DashboardParts';
import { whenText } from '../employee/when';

/** Kachel „Handbücher“ (Regel 185): zuletzt angesehene, darüber die Suche nach Name; Klick öffnet das Handbuch im neuen Tab */
export function HandbooksTile({ value, error, onViewed }: { value: HandbookOverview | null; error: boolean; onViewed: (id: string) => void }) {
  const [text, setText] = useState('');
  if (!value) return error ? <EmptyBox>Handbücher sind gerade nicht abrufbar.</EmptyBox> : null;
  if (!value.items.length) return <EmptyBox>Keine Handbücher vorhanden.</EmptyBox>;
  const items = findHandbooks(value.items, text);
  return (
    <>
      <label className="relative block mb-2">
        <span className="sr-only">Handbuch nach Namen suchen</span>
        <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--muted)]" aria-hidden />
        <input
          className="cmx-field h-9 w-full pl-9 pr-9 text-sm"
          placeholder="Handbuch suchen"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === 'Escape' && text && (e.stopPropagation(), setText(''))}
          data-testid="handbooks-search"
        />
        {text ? (
          <button type="button" aria-label="Suche leeren" onClick={() => setText('')} className="absolute right-1.5 top-1/2 -translate-y-1/2 grid size-7 place-items-center text-[var(--muted)] hover:text-[var(--foreground)]">
            <X size={14} aria-hidden />
          </button>
        ) : null}
      </label>
      {items.length ? (
        <ul className="divide-y divide-[var(--t-line)] max-h-[330px] overflow-y-auto" data-testid="handbooks-list">
          {items.map((h) => (
            <li key={h.id}>
              <a
                href={h.url}
                target="_blank"
                rel="noopener"
                onClick={() => onViewed(h.id)}
                onAuxClick={(e) => e.button === 1 && onViewed(h.id)}
                className="flex items-center gap-3 py-2 text-sm rounded-lg hover:bg-[var(--default)]"
              >
                <FileText size={16} className="shrink-0 text-[var(--muted)]" aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block font-medium truncate" title={h.title}>
                    {h.title}
                  </span>
                  <span className="block text-xs text-[var(--muted)] tabular-nums truncate">{h.viewedAt ? whenText(h.viewedAt) : 'noch nicht angesehen'}</span>
                </span>
              </a>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyBox>Kein Handbuch mit diesem Namen.</EmptyBox>
      )}
    </>
  );
}
