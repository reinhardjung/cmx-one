import { Fragment, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Check, Plus, X } from './icons';
import { StatusChip } from './feedback';
import type { LucideIcon } from './icons';
import { cx, newId } from './util';

export interface CreatableOption {
  id: string;
  label: string;
  /** Zwischenüberschrift in der Liste; gleiche Gruppen stehen hintereinander */
  group?: string;
  /** zweite Zeile in der Liste (z. B. IP-Adresse), wird mitdurchsucht */
  hint?: string;
  /** wird mitdurchsucht, aber nicht angezeigt */
  keywords?: string;
  /** Symbol rechts in der Liste mit Beschriftung (z. B. Artikel mit Stückliste) */
  icon?: { icon: LucideIcon; label: string };
  /** kleine Marke rechts, auch im Feld, wenn gewählt (z. B. „Extern“) */
  badge?: string;
  /** steht nicht in der Tabelle (früher eingetippter oder gerade getippter Wert): wählbar, zählt aber nicht als vorhanden */
  loose?: boolean;
}

export interface PendingValue {
  tempId: string;
  type: string;
  label: string;
}

export const TEMP_PREFIX = 'tmp:';
export const isTempId = (id: string | null | undefined): boolean => !!id && id.startsWith(TEMP_PREFIX);

const norm = (s: string) => s.normalize('NFC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('de-CH');

export interface CreatableSelectProps {
  label?: ReactNode;
  /** Nachschlagetyp, z. B. 'contact.category'. */
  type: string;
  options: CreatableOption[];
  /** Vorgemerkte, noch nicht gespeicherte Werte (formularweit). */
  pending: PendingValue[];
  onPendingChange: (p: PendingValue[]) => void;
  multiple?: boolean;
  value: string[] | string | null;
  onChange: (v: string[] | string | null) => void;
  /** Recht zum Anlegen neuer Werte (serverseitig erneut geprüft). */
  canCreate: boolean;
  /** Legt einen neuen Wert sofort in der Nachschlagetabelle an und liefert seine ID (statt ihn vorzumerken). */
  onCreateNow?: (label: string) => Promise<string | null>;
  /** Freier Text ist erlaubt: „„X“ verwenden“ in der Liste; beim Verlassen des Felds gilt, was eingetippt ist */
  onFreeText?: (text: string) => void;
  /** Zeile am Ende der Liste (z. B. „Externen Server hinzufügen“); erhält den eingetippten Text */
  action?: { label: string; onAction: (query: string) => void };
  /** Nur Ausgewähltes gilt: beim Verlassen des Felds verschwindet eingetippter, nicht gewählter Text */
  strict?: boolean;
  /** Bezeichnungen deaktivierter Werte der Tabelle: statt „hinzufügen“ bietet die Liste „wieder aktivieren“ an */
  inactive?: string[];
  /** Vergleichsform eines Werts (Standard: ohne Gross-/Kleinschreibung und Mehrfachleerzeichen); leer = kein gültiger Wert */
  normalize?: (text: string) => string;
  /** Meldet jede Eingabe, wenn schon das Eingetippte gilt (Zahlen, freie Kategorie) */
  onQueryChange?: (text: string) => void;
  /** Pflichtfeld: kein × zum Leeren der Auswahl */
  isRequired?: boolean;
  placeholder?: string;
  error?: string | null;
  className?: string;
  isDisabled?: boolean;
  /** Unauffällig wie ein schreibgeschütztes Feld (grau, ohne Pfeil), trotzdem wählbar – z. B. Einheit in Belegpositionen */
  quiet?: boolean;
  /** Anzeige des gewählten Werts im Feld (Einfachauswahl), z. B. nur die Artikelnummer */
  displayLabel?: (o: CreatableOption) => string;
  'aria-label'?: string;
  'data-testid'?: string;
}

/**
 * Zentrale Creatable-Select-Komponente (R13).
 * - Neue Werte werden nur vorgemerkt (tmp:-ID) und erst beim erfolgreichen Speichern des Hauptformulars angelegt.
 * - Gleichwertige Werte (normalisiert) werden wiederverwendet statt doppelt angelegt.
 * - ARIA-Combobox mit Tastaturbedienung (Pfeile, Enter, Escape, Backspace).
 */
export function CreatableSelect({
  label,
  type,
  options,
  pending,
  onPendingChange,
  multiple,
  value,
  onChange,
  canCreate,
  onCreateNow,
  onFreeText,
  action,
  strict,
  inactive,
  normalize = norm,
  onQueryChange,
  isRequired,
  placeholder,
  error,
  className,
  isDisabled,
  displayLabel,
  quiet,
  ...rest
}: CreatableSelectProps) {
  const id = useId();
  const listId = `${id}-list`;
  const inputRef = useRef<HTMLInputElement>(null);
  const blurTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);

  const pendingOfType = pending.filter((p) => p.type === type);
  const all: CreatableOption[] = useMemo(
    () => [...options, ...pendingOfType.map((p) => ({ id: p.tempId, label: p.label }))],
    [options, pendingOfType],
  );
  const selectedIds: string[] = multiple ? ((value as string[] | null) ?? []) : value ? [value as string] : [];
  const selected = selectedIds.map((sid) => all.find((o) => o.id === sid)).filter(Boolean) as CreatableOption[];

  const findExact = (text: string, list: CreatableOption[]) => {
    const key = normalize(text);
    return key ? list.find((o) => !o.loose && normalize(o.label) === key) : undefined;
  };
  const matching = (text: string) => {
    const t = norm(text);
    const key = normalize(text);
    return all.filter((o) => (!t || norm(o.label).includes(t) || (!!key && normalize(o.label).startsWith(key)) || (!!o.hint && norm(o.hint).includes(t)) || (!!o.keywords && norm(o.keywords).includes(t))) && (!multiple || !selectedIds.includes(o.id)));
  };
  const q = norm(query);
  const filtered = matching(query);
  const exact = findExact(query, all);
  const showCreate = (canCreate || !!onFreeText) && !!q && !!normalize(query) && !exact;
  // Deaktivierter Wert der Tabelle: nicht doppelt anlegen, sondern wieder aktivieren
  const dormant = showCreate && !onFreeText ? inactive?.find((l) => normalize(l) === normalize(query)) : undefined;
  const showHint = canCreate && !onFreeText && !q;
  const entries: Array<{ kind: 'opt'; opt: CreatableOption } | { kind: 'create'; label: string } | { kind: 'action' }> = [
    ...filtered.map((opt) => ({ kind: 'opt' as const, opt })),
    ...(showCreate ? [{ kind: 'create' as const, label: dormant ?? query.trim().replace(/\s+/g, ' ') }] : []),
    ...(action ? [{ kind: 'action' as const }] : []),
  ];

  const choose = (optId: string) => {
    if (multiple) onChange([...selectedIds.filter((x) => x !== optId), optId]);
    else {
      onChange(optId);
      setOpen(false);
    }
    setQuery('');
    setActive(0);
  };
  // Anlegen dauert einen Moment: danach mit dem dann aktuellen Formularstand wählen, sonst gingen Eingaben von dazwischen verloren
  // Wer inzwischen weitertippt, behält Text und Liste; im Zahlenfeld gilt dann schon die neue Eingabe statt des angelegten Werts.
  const created = (optId: string, before: string) => {
    if (!query.trim() || query === before) return choose(optId);
    if (multiple) onChange([...selectedIds.filter((x) => x !== optId), optId]);
    else if (!onQueryChange) onChange(optId);
  };
  const createdRef = useRef(created);
  createdRef.current = created;

  const create = (lbl: string) => {
    // Gleichwertiger vorgemerkter Wert vorhanden? → wiederverwenden
    const existing = findExact(lbl, all);
    if (existing) return choose(existing.id);
    if (onFreeText) {
      onFreeText(lbl);
      setOpen(false);
      setQuery('');
      setActive(0);
      return;
    }
    if (onCreateNow) {
      void onCreateNow(lbl).then((newIdValue) => {
        if (newIdValue) createdRef.current(newIdValue, query);
      });
      return;
    }
    const p: PendingValue = { tempId: `${TEMP_PREFIX}${newId()}`, type, label: lbl };
    onPendingChange([...pending, p]);
    choose(p.tempId);
  };

  const runAction = () => {
    const text = query.trim();
    // zuerst leeren: Der Dialog nimmt dem Feld den Fokus, der Text gälte sonst als eingegeben
    setQuery('');
    setOpen(false);
    setActive(0);
    action?.onAction(text);
  };

  const remove = (optId: string) => {
    if (multiple) onChange(selectedIds.filter((x) => x !== optId));
    else onChange(null);
    // Nicht mehr verwendete vorgemerkte Werte verwerfen
    if (isTempId(optId)) onPendingChange(pending.filter((p) => p.tempId !== optId));
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setOpen(true);
      setActive((a) => Math.min(a + 1, Math.max(entries.length - 1, 0)));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === 'Enter') {
      if (!open) return;
      e.preventDefault();
      const en = entries[active];
      if (!en) return;
      if (en.kind === 'opt') choose(en.opt.id);
      else if (en.kind === 'create') create(en.label);
      else runAction();
    } else if (e.key === 'Escape') {
      // 1. Escape schliesst die Liste, 2. Escape leert das Feld (Text und Auswahl) – 15.12.2026
      if (open) {
        setOpen(false);
      } else if (query || selectedIds.length) {
        e.preventDefault();
        e.stopPropagation();
        setQuery('');
        if (!multiple && selectedIds.length) remove(selectedIds[0]!);
        else if (multiple) onChange([]);
      }
    } else if (e.key === 'Backspace' && !query && selectedIds.length) {
      remove(selectedIds[selectedIds.length - 1]!);
    }
  };

  // Beim Öffnen steht die Liste auf dem gewählten Wert: Enter ändert so nichts aus Versehen
  const selectedIndex = multiple || q ? -1 : entries.findIndex((en) => en.kind === 'opt' && en.opt.id === selectedIds[0]);
  const wasOpen = useRef(false);
  useEffect(() => {
    if (open && !wasOpen.current && selectedIndex >= 0) setActive(selectedIndex);
    wasOpen.current = open;
  }, [open, selectedIndex]);
  // Pfeiltasten: die gewählte Zeile bleibt in langen Listen sichtbar
  // (nur die Liste rollt, nicht die Seite; mit der Maus rollt nichts)
  const listRef = useRef<HTMLUListElement>(null);
  const byMouse = useRef(false);
  // Unten kein Platz (Rand der Seite oder des Dialogs): die Liste öffnet sich nach oben
  const rootRef = useRef<HTMLDivElement>(null);
  const [above, setAbove] = useState<number | null>(null);
  useLayoutEffect(() => {
    const field = inputRef.current?.parentElement?.getBoundingClientRect();
    const height = listRef.current?.offsetHeight;
    if (!open || !field || !height) return setAbove(null);
    let top = 0;
    let bottom = window.innerHeight;
    for (let el = rootRef.current?.parentElement; el; el = el.parentElement) {
      if (!/auto|scroll|hidden|clip/.test(getComputedStyle(el).overflowY)) continue;
      const box = el.getBoundingClientRect();
      top = Math.max(top, box.top);
      bottom = Math.min(bottom, box.bottom);
    }
    const room = height + 8;
    setAbove(bottom - field.bottom < room && field.top - top >= room ? rootRef.current!.getBoundingClientRect().bottom - field.top + 4 : null);
  }, [open]);
  useEffect(() => {
    const list = listRef.current;
    const row = list?.querySelector<HTMLElement>('[data-active]');
    if (byMouse.current || !open || !list || !row) return void (byMouse.current = false);
    const foot = row.matches('[data-foot]') ? 0 : (list.querySelector<HTMLElement>('[data-foot]')?.offsetHeight ?? 0);
    if (row.offsetTop < list.scrollTop) list.scrollTop = row.offsetTop - 4;
    else if (row.offsetTop + row.offsetHeight > list.scrollTop + list.clientHeight - foot) list.scrollTop = row.offsetTop + row.offsetHeight - list.clientHeight + foot + 4;
  }, [open, active]);

  const activeId = open && entries[active] ? `${id}-opt-${active}` : undefined;

  return (
    <div ref={rootRef} className={cx('min-w-0 relative', className)} data-testid={rest['data-testid']}>
      {label !== undefined ? (
        <label htmlFor={`${id}-input`} className="cmx-label">
          {label}
        </label>
      ) : null}
      <div
        className={cx('cmx-field relative flex items-center gap-1 py-1 cursor-text', multiple ? 'flex-wrap' : 'flex-nowrap', quiet && 'cmx-field-quiet', isDisabled && 'opacity-60')}
        aria-invalid={!!error || undefined}
        onClick={() => {
          if (isDisabled) return;
          inputRef.current?.focus();
          setOpen(true);
        }}
      >
        {selected.map((o) =>
          multiple ? (
            <span key={o.id} className="inline-flex items-center gap-1 rounded-md bg-[var(--accent-soft)] text-[var(--accent-soft-foreground)] px-2 py-0.5 text-xs font-medium">
              {o.label}
              {isTempId(o.id) ? <span className="opacity-70">(neu)</span> : null}
              <button type="button" aria-label={`${o.label} entfernen`} onClick={(e) => (e.stopPropagation(), remove(o.id))} disabled={isDisabled}>
                <X size={12} aria-hidden />
              </button>
            </span>
          ) : null,
        )}
        {!multiple && selected[0] && !query ? (
          <span id={`${id}-value`} className={cx('absolute left-3 truncate text-sm pointer-events-none', isRequired || isDisabled ? 'right-3' : 'right-8')} data-testid="creatable-value">
            {displayLabel ? displayLabel(selected[0]) : selected[0].label}
            {isTempId(selected[0].id) ? <span className="text-[var(--muted)]"> (neu)</span> : null}
            {selected[0].badge ? <span className="ms-2"><StatusChip tone="warning">{selected[0].badge}</StatusChip></span> : null}
          </span>
        ) : null}
        <input
          ref={inputRef}
          id={`${id}-input`}
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-label={rest['aria-label']}
          aria-activedescendant={activeId}
          // Der gewählte Wert steht neben dem leeren Eingabefeld: so liest ihn die Sprachausgabe vor
          aria-describedby={!multiple && selected[0] && !query ? `${id}-value` : undefined}
          disabled={isDisabled}
          className={cx('flex-1 bg-transparent outline-none text-sm h-7', multiple ? 'min-w-16' : 'min-w-0')}
          placeholder={!multiple && selected[0] ? '' : selected.length ? '' : placeholder}
          value={query}
          onChange={(e) => {
            const text = e.target.value;
            setQuery(text);
            setOpen(true);
            // genau Eingetipptes ist vorgewählt, auch wenn andere Treffer davor stehen („15“ bei 150 und 15)
            const hit = findExact(text, all);
            setActive(hit ? Math.max(matching(text).indexOf(hit), 0) : 0);
            onQueryChange?.(text);
          }}
          onFocus={() => {
            // verzögertes Schliessen vom vorherigen Verlassen abbrechen, sonst klappt die Liste beim schnellen Zurückkehren wieder zu
            if (blurTimer.current) clearTimeout(blurTimer.current);
            // Sprung zum Fehler nach dem Speichern: die Liste würde den Grund darunter verdecken; Klick und Tippen öffnen sie
            // (auch schliessen: beim schnellen Zurückspringen wäre sie sonst noch vom letzten Mal offen)
            setOpen(!(strict && error));
          }}
          onBlur={() => {
            if (onFreeText && query.trim()) create(query.trim().replace(/\s+/g, ' '));
            else if (strict) setQuery('');
            blurTimer.current = setTimeout(() => setOpen(false), 120);
          }}
          onKeyDown={onKeyDown}
        />
        {/* × leert das Feld, sobald etwas gewählt oder eingetippt ist – auch in den Filtern der Listen (15.12.2026) */}
        {((!multiple && selected[0] && !isRequired) || query) && !isDisabled ? (
          <button
            type="button"
            aria-label="Feld leeren"
            title="Feld leeren (Escape zweimal)"
            className="text-[var(--muted)] hover:text-[var(--foreground)] relative z-[1]"
            onClick={(e) => {
              e.stopPropagation();
              setQuery('');
              if (!multiple && selected[0] && !isRequired) remove(selected[0].id);
              inputRef.current?.focus();
            }}
            data-testid="field-clear"
          >
            <X size={14} aria-hidden />
          </button>
        ) : null /* kein Pfeil bei Auswahlfeldern mit Nachschlagewerten (15.12.2026, Regel 46); Klick ins Feld öffnet die Liste */}
      </div>
      {open && !isDisabled ? (
        <ul
          ref={listRef}
          id={listId}
          role="listbox"
          aria-multiselectable={multiple || undefined}
          style={above === null ? undefined : { bottom: above }}
          className="absolute z-50 mt-1 w-full min-w-44 max-h-60 overflow-auto rounded-xl border border-[var(--border)] bg-[var(--overlay)] p-1 text-[var(--foreground)] shadow-lg"
        >
          {entries.length === 0 ? (
            showHint ? null : <li className="px-3 py-2 text-sm text-[var(--muted)]">Keine Treffer</li>
          ) : (
            entries.map((en, i) => {
              const group = en.kind === 'opt' ? en.opt.group : undefined;
              const before = entries[i - 1];
              const head = group && (before?.kind !== 'opt' || before.opt.group !== group) ? group : null;
              return (
              <Fragment key={en.kind === 'opt' ? en.opt.id : `__${en.kind}`}>
              {head ? (
                <li role="presentation" className="px-3 pt-2 pb-1 text-xs font-medium text-[var(--muted)]">
                  {head}
                </li>
              ) : null}
              <li
                id={`${id}-opt-${i}`}
                role="option"
                data-active={i === active || undefined}
                data-foot={en.kind === 'action' || undefined}
                aria-selected={en.kind === 'opt' && selectedIds.includes(en.opt.id)}
                className={cx('flex items-center gap-2 rounded-lg px-3 py-2 text-sm cursor-pointer', i === active && 'bg-[var(--default)]', en.kind === 'action' && 'sticky -bottom-1 border-t border-[var(--separator)] bg-[var(--overlay)]')}
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => ((byMouse.current = i !== active), setActive(i))}
                onClick={() => (en.kind === 'opt' ? choose(en.opt.id) : en.kind === 'create' ? create(en.label) : runAction())}
              >
                {en.kind === 'opt' ? (
                  <>
                    <span className="flex-1 min-w-0">
                      {en.opt.label}
                      {en.opt.hint ? <span className="block text-xs text-[var(--muted)] break-words">{en.opt.hint}</span> : null}
                    </span>
                    {en.opt.icon ? (
                      <span role="img" aria-label={en.opt.icon.label} title={en.opt.icon.label} className="shrink-0 text-[var(--muted)]">
                        <en.opt.icon.icon size={14} aria-hidden />
                      </span>
                    ) : null}
                    {en.opt.badge ? <StatusChip tone="warning">{en.opt.badge}</StatusChip> : null}
                    {isTempId(en.opt.id) ? <span className="text-xs text-[var(--muted)]">vorgemerkt</span> : null}
                    {selectedIds.includes(en.opt.id) ? <Check size={14} className="shrink-0" aria-hidden /> : null}
                  </>
                ) : en.kind === 'action' ? (
                  <>
                    <Plus size={14} className="shrink-0 text-[var(--accent)]" aria-hidden />
                    <span className="font-medium text-[var(--accent)]">{action!.label}</span>
                  </>
                ) : (
                  <>
                    <Plus size={14} className="shrink-0 text-[var(--accent)]" aria-hidden />
                    <span className="min-w-0 break-words">
                      {onFreeText ? (
                        <>„{en.label}“ verwenden</>
                      ) : onCreateNow ? (
                        <>„{en.label}“ {dormant ? 'wieder aktivieren' : 'hinzufügen'}</>
                      ) : (
                        <>
                          „{en.label}“ {dormant ? 'wieder aktivieren' : 'hinzufügen'} <span className="text-xs text-[var(--muted)]">(beim Speichern)</span>
                        </>
                      )}
                    </span>
                  </>
                )}
              </li>
              </Fragment>
              );
            })
          )}
          {showHint ? (
            <li role="presentation" data-foot className={cx('px-3 py-2 text-xs text-[var(--muted)]', entries.length > 0 && 'sticky -bottom-1 border-t border-[var(--separator)] bg-[var(--overlay)]')} data-testid="creatable-hint">
              Eintippen zum Hinzufügen
            </li>
          ) : null}
        </ul>
      ) : null}
      {error ? (
        <p role="alert" className="mt-1 text-xs text-[var(--danger)]">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/**
 * Durchsuchbare Auswahl (14.12.2026) – gleiche Optik und Bedienung wie die Auswahl mit Anlegen (Kategorien usw.):
 * Tippen sucht, Pfeiltasten + Enter wählen, × leert. Für feste Listen wie Artikel, ohne neue Werte.
 */
export function SearchSelect<V extends string>({
  label,
  value,
  onChange,
  options,
  placeholder = 'Suchen oder wählen …',
  displayLabel,
  className,
  isDisabled,
  error,
  onCreate,
  onFreeText,
  action,
  strict,
  inactive,
  normalize,
  onQueryChange,
  isRequired,
  ...rest
}: {
  label?: ReactNode;
  value: V | null;
  onChange: (v: V | null) => void;
  options: ({ value: V; description?: string } & Pick<CreatableOption, 'label' | 'group' | 'keywords' | 'icon' | 'badge' | 'loose'>)[];
  placeholder?: string;
  displayLabel?: (label: string) => string;
  className?: string;
  isDisabled?: boolean;
  error?: string | null;
  /** Neuen Wert in der Nachschlagetabelle anlegen (bei „Keine Treffer“); liefert den neuen Wert. */
  onCreate?: (label: string) => Promise<V | null>;
  onFreeText?: (text: string) => void;
  action?: { label: string; onAction: (query: string) => void };
  strict?: boolean;
  inactive?: string[];
  normalize?: (text: string) => string;
  onQueryChange?: (text: string) => void;
  isRequired?: boolean;
  'aria-label'?: string;
  'data-testid'?: string;
}) {
  const opts = useMemo(() => options.map((o) => ({ id: o.value, label: o.label, group: o.group, hint: o.description, keywords: o.keywords, icon: o.icon, badge: o.badge, loose: o.loose })), [options]);
  return (
    <CreatableSelect
      label={label}
      type="search"
      options={opts}
      pending={[]}
      onPendingChange={() => undefined}
      canCreate={!!onCreate}
      onCreateNow={onCreate}
      onFreeText={onFreeText}
      action={action}
      strict={strict}
      inactive={inactive}
      normalize={normalize}
      onQueryChange={onQueryChange}
      isRequired={isRequired}
      value={value}
      onChange={(v) => onChange((v as V | null) ?? null)}
      placeholder={placeholder}
      displayLabel={displayLabel ? (o) => displayLabel(o.label) : undefined}
      className={className}
      isDisabled={isDisabled}
      error={error}
      aria-label={rest['aria-label']}
      data-testid={rest['data-testid']}
    />
  );
}
