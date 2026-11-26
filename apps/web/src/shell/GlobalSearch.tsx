import type { SearchHit } from '@cmx/contracts';
import { IconButton, Search, X, cx } from '@cmx/core';
import { useEffect, useId, useRef, useState, type RefObject } from 'react';
import { useApp } from '../app/context';
import { errorMessage } from '../app/hooks';
import { navigate } from '../app/router';

/** Globale Suche über alle berechtigten Module (Rechte filtert der Adapter/Server). */
export function GlobalSearch() {
  const { api } = useApp();
  const id = useId();
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const deskRef = useRef<HTMLInputElement>(null);
  const mobRef = useRef<HTMLInputElement>(null);
  const focus = () => {
    if (window.matchMedia('(min-width: 1280px)').matches) deskRef.current?.focus();
    else {
      setMobileOpen(true);
      setTimeout(() => mobRef.current?.focus(), 0);
    }
  };

  useEffect(() => {
    if (q.trim().length < 2) {
      setHits([]);
      return;
    }
    let alive = true;
    setBusy(true);
    const t = setTimeout(() => {
      api.search(q).then(
        (h) => alive && (setHits(h), setErr(''), setActive(0), setBusy(false)),
        (e) => alive && (setErr(errorMessage(e)), setBusy(false)),
      );
    }, 200);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [q, api]);

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        focus();
      }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);

  const go = (h: SearchHit) => {
    navigate(h.href);
    setOpen(false);
    setMobileOpen(false);
    setQ('');
  };

  const box = (ref: RefObject<HTMLInputElement | null>) => (
    <div className="relative w-full max-w-xl">
      <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--muted)]" aria-hidden />
      <input
        ref={ref}
        type="search"
        role="combobox"
        aria-expanded={open && q.length >= 2}
        aria-controls={`${id}-results`}
        aria-activedescendant={open && hits[active] ? `${id}-h${active}` : undefined}
        aria-label="Alle Daten durchsuchen"
        placeholder="Alle Daten durchsuchen …"
        className="cmx-field pl-9 h-10 bg-[var(--surface)]"
        value={q}
        onChange={(e) => (setQ(e.target.value), setOpen(true))}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') (e.preventDefault(), setActive((a) => Math.min(a + 1, hits.length - 1)));
          else if (e.key === 'ArrowUp') (e.preventDefault(), setActive((a) => Math.max(a - 1, 0)));
          else if (e.key === 'Enter' && hits[active]) go(hits[active]!);
          else if (e.key === 'Escape') (setOpen(false), setMobileOpen(false));
        }}
        data-testid="global-search"
      />
      {open && q.trim().length >= 2 ? (
        <ul id={`${id}-results`} role="listbox" className="absolute z-50 mt-1 w-full max-h-96 overflow-auto rounded-xl border border-[var(--border)] bg-[var(--overlay)] p-1 shadow-lg" data-testid="search-results">
          {err ? (
            <li className="px-3 py-2 text-sm text-[var(--danger)]" role="alert">
              {err}
            </li>
          ) : busy && !hits.length ? (
            <li className="px-3 py-2 text-sm text-[var(--muted)]">Suche …</li>
          ) : hits.length === 0 ? (
            <li className="px-3 py-2 text-sm text-[var(--muted)]">Keine Treffer für „{q}“</li>
          ) : (
            hits.map((h, i) => (
              <li
                key={`${h.entity}-${h.id}`}
                id={`${id}-h${i}`}
                role="option"
                aria-selected={i === active}
                className={cx('px-3 py-2 rounded-lg cursor-pointer flex items-center justify-between gap-3', i === active && 'bg-[var(--default)]')}
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => setActive(i)}
                onClick={() => go(h)}
              >
                <span className="truncate text-sm font-medium">{h.title}</span>
                <span className="text-xs text-[var(--muted)] shrink-0">{h.subtitle}</span>
              </li>
            ))
          )}
        </ul>
      ) : null}
    </div>
  );

  return (
    <>
      <div className="hidden xl:flex w-full justify-center">{box(deskRef)}</div>
      <div className="xl:hidden">
        <IconButton icon={Search} label="Suche öffnen" onPress={focus} data-testid="open-search" />
      </div>
      {mobileOpen ? (
        <div className="xl:hidden fixed inset-x-0 top-0 z-50 p-3 bg-[var(--cmx-chrome)] border-b border-[var(--border)] flex items-center gap-2 shadow" role="search">
          {box(mobRef)}
          <IconButton icon={X} label="Suche schliessen" onPress={() => setMobileOpen(false)} />
        </div>
      ) : null}
    </>
  );
}
