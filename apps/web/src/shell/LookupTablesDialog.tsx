import { isKindLookup, LOOKUP_KIND_TEXT, isStatusLookup, STATUS_CATEGORY_TEXT, LOOKUP_DESCRIBED, LOOKUP_TYPES, normalizeLookupLabel, PRIORITY_TEXT, selectedCountries, SLA_DEFAULT_TIMES, SLA_PRIORITIES, slaTimesIssues, type CountryModule, type LookupType, type SlaTime } from '@cmx/contracts';
import { ArrowDown, ArrowUp, Button, Checkbox, cx, Dialog, IconButton, notify, NumberField, Pagination, Save, StatusChip, SwitchField, Timer, Trash2, Users } from '@cmx/core';
import { Fragment, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useApp, useCan } from '../app/context';
import { errorMessage } from '../app/hooks';
import { useRoute } from '../app/router';
import { LightTextField } from '../modules/shared/RichTextField';
import { CountrySelection } from './CountrySelection';

/** Nachschlagetabellen je Bereich (Original CMX One: „Nachschlagetabellen · Kontakte“ mit Reitern quer). */
const GROUPS: { key: string; label: string; prefix: string | string[]; exclude?: string[]; countries?: CountryModule }[] = [
  { key: 'contacts', label: 'Kontakte', prefix: 'contact.', countries: 'contacts' },
  { key: 'articles', label: 'Artikel', prefix: 'article.', countries: 'articles' },
  { key: 'receipts', label: 'Belege', prefix: 'receipt.', countries: 'receipts' },
  { key: 'inventory', label: 'Inventar', prefix: 'inventory.' },
  { key: 'files', label: 'Dateien', prefix: 'file.' },
  { key: 'projects', label: 'Projekte', prefix: ['project.', 'time.'], exclude: ['project.ticketStatus'] },
  // Tickets: eigene Nachschlagetabellen (15.12.2026) – Status und Gruppen
  { key: 'tickets', label: 'Tickets', prefix: ['ticket.', 'project.ticketStatus'] },
  { key: 'server', label: 'Server', prefix: ['server.', 'instance.'] },
];
const TYPES = Object.keys(LOOKUP_TYPES) as LookupType[];
/** Bereich der aktuellen Seite → Nachschlagetabellen dieses Bereichs */
const AREA_GROUP: Record<string, string> = {
  contacts: 'contacts',
  articles: 'articles',
  receipts: 'receipts',
  payments: 'receipts',
  inventory: 'inventory',
  'inventory-sets': 'inventory',
  'inventory-usage': 'inventory',
  'inventory-handovers': 'inventory',
  'inventory-scan': 'inventory',
  files: 'files',
  images: 'files',
  videos: 'files',
  vault: 'files',
  projects: 'projects',
  tasks: 'projects',
  calendar: 'projects',
  appointments: 'projects',
  time: 'projects',
  tickets: 'tickets',
  support: 'tickets',
  'remote-support': 'tickets',
  servers: 'server',
  instances: 'server',
  websites: 'server',
  snippets: 'server',
  keys: 'server',
};
const inGroup = (t: string, g: (typeof GROUPS)[number]) => !g.exclude?.includes(t) && (Array.isArray(g.prefix) ? g.prefix : [g.prefix]).some((p) => t.startsWith(p));
const groupOfType = (t: LookupType) => GROUPS.find((g) => inGroup(t, g))!;
const PAGE = 25;
type Tab = LookupType | `countries-${CountryModule}`;

/**
 * Verwaltung der Nachschlagewerte (R13) wie CMX One 1.17 (LocalContactLookups): Reiter je Tabelle, eine Tabelle mit
 * Feld im Spaltenkopf (filtert und legt bei neuem Namen an – Enter speichert, Esc leert), Bearbeiten direkt in der
 * Zeile mit Speichern-Symbol, Entfernen mit Rückfrage, Seiten. Ergänzt um Reihenfolge, „verwendet in“, Aktiv,
 * Grundbedeutung (Status), Kategorie (Inventar) und Gruppenmitglieder aus den früheren Anforderungen.
 */
export function LookupTablesDialog({ open, onClose, initialType, initialValue }: { open: boolean; onClose: () => void; initialType?: LookupType; /** neuer Wert, schon ins Kopffeld eingetragen */ initialValue?: string }) {
  const { api, lookups, refreshLookups, settings } = useApp();
  const can = useCan();
  const route = useRoute();
  const area = route.segments[0] ?? '';
  const defaultGroup = initialType ? groupOfType(initialType).key : AREA_GROUP[area] ?? 'contacts';
  const [groupKey, setGroupKey] = useState(defaultGroup);
  const group = GROUPS.find((g) => g.key === groupKey) ?? GROUPS[0]!;
  const tabsOf = (g: (typeof GROUPS)[number]): { key: Tab; label: string; count: number }[] =>
    [
      ...TYPES.filter((t) => inGroup(t, g)).map((t) => ({ key: t as Tab, label: LOOKUP_TYPES[t] as string, count: lookups.filter((l) => l.type === t).length })),
      ...(g.countries ? [{ key: `countries-${g.countries}` as Tab, label: 'Länder', count: selectedCountries(settings.moduleCountries, g.countries).length }] : []),
    ].sort((a, b) => a.label.localeCompare(b.label, 'de-CH'));
  const tabs = tabsOf(group);
  const [tab, setTab] = useState<Tab>(initialType ?? tabs[0]!.key);
  const type = (tab.startsWith('countries-') ? null : tab) as LookupType | null;
  const countries = tab.startsWith('countries-') ? (tab.slice('countries-'.length) as CountryModule) : null;
  const [filter, setFilter] = useState('');
  const [newCategory, setNewCategory] = useState('');
  const [newDescription, setNewDescription] = useState('');
  const [membersOf, setMembersOf] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, { label: string; description: string }>>({});
  const [confirm, setConfirm] = useState<{ id: string; label: string } | null>(null);
  const [sort, setSort] = useState<'order' | 'asc' | 'desc'>('order');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(PAGE);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const headRef = useRef<HTMLInputElement>(null);
  const write = can('lookups.write');
  const del = can('lookups.delete');
  const [usage, setUsage] = useState<Record<string, number>>({});
  const loadUsage = () => (write ? api.lookups.usage().then(setUsage, () => setUsage({})) : undefined);
  // Altversion: Reihenfolge pflegbar – Anzeige nach Reihenfolge, dann Bezeichnung; Kopfzeile sortiert alphabetisch
  const all = type ? lookups.filter((l) => l.type === type).sort((a, b) => a.sortOrder - b.sortOrder || a.label.localeCompare(b.label, 'de-CH')) : [];
  const needle = normalizeLookupLabel(filter);
  const matches = needle ? all.filter((l) => l.normalized.includes(needle)) : all;
  const sorted = sort === 'order' ? matches : [...matches].sort((a, b) => (sort === 'asc' ? 1 : -1) * a.label.localeCompare(b.label, 'de-CH', { numeric: true }));
  const pages = Math.max(1, Math.ceil(sorted.length / pageSize));
  const cur = Math.min(page, pages);
  const shown = sorted.slice((cur - 1) * pageSize, cur * pageSize);
  const existing = !!needle && all.some((l) => l.normalized === needle);
  const canCreate = write && !!type && !!filter.trim() && !existing && !busy;
  const described = !!type && LOOKUP_DESCRIBED.includes(type);
  // Vorlagen für Belegpositionen: die Beschreibung wird zur zusätzlichen Notiz der Position
  const template = type === 'receipt.section' || type === 'receipt.text';

  useEffect(() => {
    if (open) {
      const g = initialType ? groupOfType(initialType).key : AREA_GROUP[area] ?? 'contacts';
      setGroupKey(g);
      setTab(initialType ?? tabsOf(GROUPS.find((x) => x.key === g)!)[0]!.key);
      reset();
      setFilter(initialValue ?? '');
      void loadUsage();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const reset = () => {
    setFilter('');
    setNewCategory('');
    setNewDescription('');
    setDrafts({});
    setConfirm(null);
    setPage(1);
    setError('');
    setMembersOf(null);
  };
  const choose = (t: Tab) => {
    setTab(t);
    reset();
  };
  const chooseGroup = (k: string) => {
    setGroupKey(k);
    choose(tabsOf(GROUPS.find((g) => g.key === k)!)[0]!.key);
  };
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setError('');
    setBusy(true);
    try {
      await fn();
      await refreshLookups();
      void loadUsage();
      if (ok) notify.success(ok);
      return true;
    } catch (e) {
      setError(errorMessage(e));
      return false;
    } finally {
      setBusy(false);
    }
  };
  const create = async () => {
    if (!type || !canCreate) return;
    const label = filter.trim();
    const opts = { ...(isStatusLookup(type) ? { category: newCategory || Object.keys(STATUS_CATEGORY_TEXT[type])[0] } : {}) };
    const ok = await run(async () => {
      const v = await api.lookups.create(type, label, Object.keys(opts).length ? opts : undefined);
      if (described && newDescription.trim()) await api.lookups.update(v.id, { description: newDescription });
    }, `„${label}“ angelegt`);
    if (ok) {
      setFilter('');
      setNewDescription('');
      headRef.current?.focus();
    }
  };
  /** Wert um eine Position verschieben: Reihenfolge der ganzen Tabelle neu durchnummerieren, nur Geänderte speichern. */
  const move = (id: string, dir: -1 | 1) => {
    const list = [...all];
    const i = list.findIndex((x) => x.id === id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j]!, list[i]!];
    const changes = list.map((x, k) => ({ x, k: (k + 1) * 10 })).filter(({ x, k }) => x.sortOrder !== k);
    void run(() => Promise.all(changes.map(({ x, k }) => api.lookups.update(x.id, { sortOrder: k }))), '');
  };
  const draftOf = (v: (typeof all)[number]) => drafts[v.id] ?? { label: v.label, description: v.description ?? '' };
  const changed = (v: (typeof all)[number]) => {
    const d = draftOf(v);
    return (d.label.trim() !== v.label && !!d.label.trim()) || (described && d.description.trim() !== (v.description ?? ''));
  };
  const save = (v: (typeof all)[number]) => {
    const d = draftOf(v);
    if (!changed(v)) return;
    const patch = { ...(d.label.trim() !== v.label ? { label: d.label.trim() } : {}), ...(described && d.description.trim() !== (v.description ?? '') ? { description: d.description } : {}) };
    // Fokus im Dialog halten (der Speichern-Knopf wird danach inaktiv; sonst wirkte Esc nicht mehr)
    const row = (document.activeElement as HTMLElement | null)?.closest('tr');
    void run(() => api.lookups.update(v.id, patch), 'Nachschlagewert gespeichert').then((ok) => {
      if (ok) row?.querySelector<HTMLInputElement>('[data-testid="lookup-label"]')?.focus();
      if (ok)
        setDrafts((x) => {
          const n = { ...x };
          delete n[v.id];
          return n;
        });
    });
  };
  const revert = (id: string) =>
    setDrafts((x) => {
      const n = { ...x };
      delete n[id];
      return n;
    });
  /** Original (lookupEntryKeys): Enter speichert, Esc verwirft; im Editor speichert Shift+Enter bzw. Ctrl+Enter (Regel 102) */
  const keys = (e: KeyboardEvent<HTMLElement>, onSave: () => void, onRevert: () => void) => {
    if (e.nativeEvent.isComposing) return;
    // Rahmen um den Editor: Werkzeugknöpfe und Link-Eingabe behalten ihre Tasten
    if (e.currentTarget.tagName !== 'INPUT' && !(e.target as HTMLElement).matches('[contenteditable="true"], textarea')) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onRevert();
    } else if (e.key === 'Enter' && (e.currentTarget.tagName === 'INPUT' || e.shiftKey || e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      onSave();
    }
  };
  const title = `Nachschlagetabellen · ${group.label}`;

  return (
    <Dialog open={open} onClose={onClose} title={title} size="half" testId="lookup-dialog" footer={<Button onPress={onClose}>Schliessen</Button>}>
      <div className="min-w-0 flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-sm text-[var(--muted)] flex-1">Nachschlagetabellen für {group.label}.</p>
          <label className="flex items-center gap-2 text-xs text-[var(--muted)]">
            Bereich
            <select className="cmx-field h-8 min-h-8 text-sm" value={group.key} onChange={(e) => chooseGroup(e.target.value)} data-testid="lookup-group">
              {GROUPS.map((g) => (
                <option key={g.key} value={g.key}>
                  {g.label}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div role="tablist" aria-label={title} className="flex gap-x-5 gap-y-1 flex-wrap border-b border-[var(--border)]" data-testid="lookup-type">
          {tabs.map((t) => (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={tab === t.key}
              aria-current={tab === t.key ? 'true' : undefined}
              onClick={() => choose(t.key)}
              className={cx('inline-flex items-center gap-1.5 pb-2.5 -mb-px border-b-2 text-[13px] font-semibold whitespace-nowrap', tab === t.key ? 'text-[var(--accent)] border-[var(--accent)]' : 'text-[var(--muted)] border-transparent hover:text-[var(--foreground)]')}
              data-testid={t.key.startsWith('countries-') ? `lookup-${t.key}` : `lookup-type-${t.key}`}
            >
              {t.label}
              <span className="rounded-md px-1.5 py-0.5 text-[10px] bg-[var(--default)] font-normal">{t.count}</span>
            </button>
          ))}
        </div>
        {countries ? (
          <CountrySelection module={countries} />
        ) : type ? (
          <section className="min-w-0 flex flex-col gap-3" aria-label={LOOKUP_TYPES[type]}>
            {!write ? <p className="text-sm text-[var(--muted)]">Du kannst diese Nachschlagewerte ansehen. Für Änderungen fehlt die Berechtigung.</p> : null}
            {error ? (
              <p role="alert" className="text-sm text-[var(--danger)]" data-testid="lookup-error">
                {error}
              </p>
            ) : null}
            <div className="rounded-xl border border-[var(--border)] overflow-x-auto bg-[var(--surface)]">
              <table className="w-full text-sm" data-testid="lookup-table">
                <caption className="sr-only">{LOOKUP_TYPES[type]}</caption>
                <thead>
                  <tr className="border-b border-[var(--border)] align-top">
                    <th scope="col" className="text-left font-normal p-3" aria-sort={sort === 'asc' ? 'ascending' : sort === 'desc' ? 'descending' : 'none'}>
                      <button type="button" className="text-xs text-[var(--muted)] hover:text-[var(--foreground)] mb-2" onClick={() => setSort((x) => (x === 'order' ? 'asc' : x === 'asc' ? 'desc' : 'order'))} title="Sortieren (Reihenfolge → A–Z → Z–A)" data-testid="lookup-sort">
                        Bezeichnung {sort === 'asc' ? '↑' : sort === 'desc' ? '↓' : ''}
                      </button>
                      <input
                        ref={headRef}
                        className="cmx-field h-9 min-h-9 w-full"
                        aria-label="Nachschlagewerte filtern oder neuen Wert eingeben"
                        placeholder={write ? 'Filtern oder neuen Wert eingeben …' : 'Filtern …'}
                        value={filter}
                        maxLength={255}
                        onChange={(e) => (setFilter(e.target.value), setPage(1), setError(''))}
                        onKeyDown={(e) => keys(e, () => void create(), () => (setFilter(''), setPage(1)))}
                        data-testid="lookup-new"
                      />
                      {isStatusLookup(type) && canCreate ? (
                        <select className="cmx-field h-9 min-h-9 w-full mt-1.5" aria-label="Grundbedeutung des neuen Status" value={newCategory || Object.keys(STATUS_CATEGORY_TEXT[type])[0]} onChange={(e) => setNewCategory(e.target.value)} data-testid="lookup-new-category">
                          {Object.entries(STATUS_CATEGORY_TEXT[type]).map(([k, l]) => (
                            <option key={k} value={k}>
                              Bedeutung: {l}
                            </option>
                          ))}
                        </select>
                      ) : null}
                      {existing ? (
                        <span className="block text-xs mt-1 text-[var(--muted)]" data-testid="lookup-duplicate">
                          „{filter.trim()}“ existiert bereits in {LOOKUP_TYPES[type]}.
                        </span>
                      ) : canCreate ? (
                        <span className="block text-xs mt-1 text-[var(--muted)]">Enter speichert den neuen Wert · Esc leert das Feld</span>
                      ) : null}
                    </th>
                    {described ? (
                      <th scope="col" className="text-left font-normal p-3 w-[40%]">
                        <span className="block text-xs text-[var(--muted)] mb-2">{template ? 'Zusätzliche Notiz' : 'Beschreibung'}</span>
                        <div onKeyDown={(e) => keys(e, () => void create(), () => setNewDescription(''))}>
                          <LightTextField rows={template ? 3 : 2} aria-label={template ? 'Zusätzliche Notiz für neuen Wert' : 'Beschreibung für neuen Wert'} value={newDescription} disabled={!write} onChange={setNewDescription} data-testid="lookup-new-description" />
                        </div>
                      </th>
                    ) : null}
                    <th scope="col" className="p-3 w-px whitespace-nowrap text-right align-bottom">
                      {canCreate ? <IconButton icon={Save} label="Neuen Nachschlagewert speichern" size="sm" variant="primary" onPress={() => void create()} data-testid="lookup-save-new" tooltip={false} /> : <span className="sr-only">Aktionen</span>}
                    </th>
                  </tr>
                </thead>
                <tbody data-testid="lookup-values">
                  {shown.map((v) => {
                    const d = draftOf(v);
                    return (
                      <Fragment key={v.id}>
                        <tr className="border-b border-[var(--separator)] last:border-0 align-middle" data-active={v.active} data-testid="lookup-row">
                          <td className="px-3 py-1.5">
                            <div className="flex items-center gap-2">
                              {write && sort === 'order' && !needle ? (
                                <span className="inline-flex flex-col -my-1">
                                  <IconButton icon={ArrowUp} label={`${v.label} nach oben`} size="sm" variant="ghost" isDisabled={busy || all[0]?.id === v.id} onPress={() => move(v.id, -1)} tooltip={false} />
                                  <IconButton icon={ArrowDown} label={`${v.label} nach unten`} size="sm" variant="ghost" isDisabled={busy || all[all.length - 1]?.id === v.id} onPress={() => move(v.id, 1)} tooltip={false} />
                                </span>
                              ) : null}
                              <input
                                className={cx('cmx-field h-9 min-h-9 w-full', !v.active && 'text-[var(--muted)] line-through')}
                                aria-label={`${v.label} bearbeiten`}
                                value={d.label}
                                readOnly={!write}
                                maxLength={255}
                                onChange={(e) => setDrafts((x) => ({ ...x, [v.id]: { ...d, label: e.target.value } }))}
                                onKeyDown={(e) => keys(e, () => save(v), () => revert(v.id))}
                                data-testid="lookup-label"
                              />
                            </div>
                          </td>
                          {described ? (
                            <td className="px-3 py-1.5">
                              <div onKeyDown={(e) => keys(e, () => save(v), () => revert(v.id))}>
                                <LightTextField
                                  rows={template ? 3 : 2}
                                  aria-label={`${v.label} Beschreibung bearbeiten`}
                                  placeholder={template ? 'optional' : 'Bedeutung der Stufe (optional)'}
                                  value={d.description}
                                  disabled={!write}
                                  onChange={(description) => setDrafts((x) => ({ ...x, [v.id]: { ...(x[v.id] ?? d), description } }))}
                                  data-testid="lookup-description"
                                />
                              </div>
                            </td>
                          ) : null}
                          <td className="px-3 py-1.5">
                            <div className="flex items-center justify-end gap-2 whitespace-nowrap">
                              {!v.active ? <StatusChip tone="neutral">inaktiv</StatusChip> : null}
                              {isStatusLookup(type) && v.category ? (
                                // Altversion: Grundbedeutung steuert Abschluss, Fortschritt und Wartezeit; bei verwendeten Status fest
                                <select
                                  className="cmx-field h-8 min-h-8 text-xs max-w-44"
                                  aria-label={`Grundbedeutung von ${v.label}`}
                                  title={usage[v.id] ? 'Verwendet – Grundbedeutung bleibt fest' : 'Grundbedeutung'}
                                  value={v.category}
                                  disabled={!write || busy || !!usage[v.id]}
                                  onChange={(e) => void run(() => api.lookups.update(v.id, { category: e.target.value }), 'Grundbedeutung geändert')}
                                  data-testid="lookup-category"
                                >
                                  {Object.entries(STATUS_CATEGORY_TEXT[type]).map(([k, l]) => (
                                    <option key={k} value={k}>
                                      {l}
                                    </option>
                                  ))}
                                </select>
                              ) : null}
                              {isKindLookup(type) ? (
                                // Artikelkategorien (16.12.2026): gehören zu Produkt oder Dienstleistung, ohne Zuordnung zu beiden
                                <select className="cmx-field h-8 min-h-8 text-xs max-w-40" aria-label={`Art von ${v.label}`} value={v.category ?? ''} disabled={!write || busy} onChange={(e) => void run(() => api.lookups.update(v.id, { category: e.target.value || null }), 'Art zugeordnet')} data-testid="lookup-kind">
                                  <option value="">für beide</option>
                                  {Object.entries(LOOKUP_KIND_TEXT[type]).map(([k, l]) => (
                                    <option key={k} value={k}>
                                      {l}
                                    </option>
                                  ))}
                                </select>
                              ) : null}
                              {type === 'inventory.subcategory' ? (
                                // Altversion Inventar: Unterkategorie gehört zu einer Kategorie
                                <select className="cmx-field h-8 min-h-8 text-xs max-w-40" aria-label={`Kategorie von ${v.label}`} value={v.parentId ?? ''} disabled={!write || busy} onChange={(e) => void run(() => api.lookups.update(v.id, { parentId: e.target.value || null }), 'Kategorie zugeordnet')} data-testid="lookup-parent">
                                  <option value="">ohne Kategorie</option>
                                  {lookups
                                    .filter((l) => l.type === 'inventory.category')
                                    .sort((a, b) => a.sortOrder - b.sortOrder || a.label.localeCompare(b.label, 'de-CH'))
                                    .map((l) => (
                                      <option key={l.id} value={l.id}>
                                        {l.label}
                                      </option>
                                    ))}
                                </select>
                              ) : null}
                              {write ? (
                                <span className="text-xs text-[var(--muted)]" data-testid="lookup-usage">
                                  {usage[v.id] ? `verwendet in ${usage[v.id]}` : 'nicht verwendet'}
                                </span>
                              ) : null}
                              {write ? (
                                <span title={v.active ? 'Aktiv – für neue Einträge wählbar' : 'Inaktiv – bleibt in bestehenden Einträgen sichtbar'} data-testid="lookup-active">
                                  <SwitchField label={<span className="sr-only">{v.label} aktiv</span>} checked={v.active} onChange={(on) => void run(() => api.lookups.update(v.id, { active: on }), on ? `„${v.label}“ aktiviert` : `„${v.label}“ deaktiviert`)} isDisabled={busy} />
                                </span>
                              ) : null}
                              {type === 'project.group' && can('settings.manage') ? (
                                // Altversion: organisatorische Gruppe mit Mitgliedern (für Freigaben je Eintrag)
                                <IconButton icon={Users} label={`Mitglieder von ${v.label}`} size="sm" variant={membersOf === v.id ? 'primary' : 'ghost'} onPress={() => setMembersOf(membersOf === v.id ? null : v.id)} data-testid="lookup-members" />
                              ) : null}
                              {type === 'ticket.slaLevel' ? (
                                // SLAs (20.12.2026): Reaktions- und Lösungszeit je Priorität
                                <IconButton icon={Timer} label={`Zeiten von ${v.label}`} size="sm" variant={membersOf === v.id ? 'primary' : 'ghost'} onPress={() => setMembersOf(membersOf === v.id ? null : v.id)} data-testid="lookup-sla-times" />
                              ) : null}
                              {write ? <IconButton icon={Save} label={`${v.label} speichern`} size="sm" variant="ghost" isDisabled={busy || !changed(v)} onPress={() => save(v)} data-testid="lookup-save" tooltip={false} /> : null}
                              {del ? (
                                <IconButton
                                  icon={Trash2}
                                  label={usage[v.id] ? `${v.label} wird verwendet – stattdessen deaktivieren` : `${v.label} entfernen`}
                                  size="sm"
                                  variant="ghost"
                                  isDisabled={busy || !!usage[v.id]}
                                  onPress={() => setConfirm({ id: v.id, label: v.label })}
                                  data-testid="lookup-remove"
                                  tooltip={false}
                                />
                              ) : null}
                            </div>
                          </td>
                        </tr>
                        {membersOf === v.id ? (
                          <tr>
                            <td colSpan={described ? 3 : 2} className="p-0">
                              {type === 'ticket.slaLevel' ? <SlaTimesEditor levelId={v.id} label={v.label} write={write} /> : <GroupMembers groupId={v.id} label={v.label} />}
                            </td>
                          </tr>
                        ) : null}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
              {!shown.length ? <p className="px-3 py-4 text-sm text-[var(--muted)]" data-testid="lookup-empty">Keine Nachschlagewerte gefunden.</p> : null}
            </div>
            {sorted.length > Math.min(pageSize, PAGE) || pageSize !== PAGE ? (
              <Pagination page={cur} pages={pages} pageSize={pageSize} summary={`${sorted.length ? (cur - 1) * pageSize + 1 : 0}–${Math.min(cur * pageSize, sorted.length)} von ${sorted.length} ${sorted.length === 1 ? 'Eintrag' : 'Einträgen'}`} onPage={setPage} onPageSize={(n) => (setPageSize(n), setPage(1))} />
            ) : null}
          </section>
        ) : null}
      </div>
      <Dialog
        open={!!confirm}
        onClose={() => setConfirm(null)}
        title="Nachschlagewert entfernen"
        size="sm"
        testId="lookup-confirm"
        footer={
          <>
            <Button onPress={() => setConfirm(null)}>Abbrechen</Button>
            <Button
              variant="danger"
              isDisabled={busy}
              onPress={() => {
                const c = confirm;
                if (c)
                  void run(() => api.lookups.remove(c.id), `„${c.label}“ gelöscht`).then((ok) => {
                    if (!ok) return;
                    setConfirm(null);
                    requestAnimationFrame(() => headRef.current?.focus());
                  });
              }}
              data-testid="lookup-confirm-ok"
            >
              Entfernen bestätigen
            </Button>
          </>
        }
      >
        <p>„{confirm?.label}“ entfernen?</p>
      </Dialog>
    </Dialog>
  );
}

/** Mitglieder einer organisatorischen Gruppe: Häkchen speichert sofort (nur Administration). */
function GroupMembers({ groupId, label }: { groupId: string; label: string }) {
  const { api, users } = useApp();
  const [ids, setIds] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api.groups.members(groupId).then(setIds, (e) => notify.error('Mitglieder nicht geladen', errorMessage(e)));
  }, [api, groupId]);
  const toggle = async (uid: string, on: boolean) => {
    if (!ids) return;
    setBusy(true);
    try {
      setIds(await api.groups.setMembers(groupId, on ? [...ids, uid] : ids.filter((x) => x !== uid)));
    } catch (e) {
      notify.error('Mitglieder nicht gespeichert', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="px-3 py-2.5 bg-[var(--surface-secondary)]" data-testid="group-members">
      <div className="text-xs font-semibold text-[var(--muted)] mb-1.5">Mitglieder von „{label}“</div>
      {!ids ? null : (
        <div className="flex flex-wrap gap-x-5 gap-y-1.5">
          {users.map((u) => (
            <Checkbox key={u.id} label={u.displayName} checked={ids.includes(u.id)} onChange={(on) => void toggle(u.id, on)} isDisabled={busy} />
          ))}
        </div>
      )}
    </div>
  );
}

/** SLAs (20.12.2026): Reaktions- und Lösungszeit einer Service-Level-Stufe je Priorität, in Bürostunden (22.12.2026). */
function SlaTimesEditor({ levelId, label, write }: { levelId: string; label: string; write: boolean }) {
  const { api } = useApp();
  const [times, setTimes] = useState<SlaTime[] | null>(null);
  const [saved, setSaved] = useState<SlaTime[] | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api.slaTimes.list().then(
      (all) => {
        const t = all.find((x) => x.levelId === levelId)?.times;
        const full = SLA_PRIORITIES.map((p) => t?.find((x) => x.priority === p) ?? SLA_DEFAULT_TIMES.find((x) => x.priority === p)!);
        setTimes(full);
        setSaved(t?.length === SLA_PRIORITIES.length ? full : null);
      },
      (e) => notify.error('Zeiten nicht geladen', errorMessage(e)),
    );
  }, [api, levelId]);
  if (!times) return null;
  const hours = (m: number) => Math.round((m / 60) * 100) / 100;
  const put = (p: string, k: 'responseMinutes' | 'resolveMinutes', h: number | null) => setTimes(times.map((t) => (t.priority === p ? { ...t, [k]: Math.round((h ?? 0) * 60) } : t)));
  const issues = slaTimesIssues(times);
  const dirty = JSON.stringify(times) !== JSON.stringify(saved);
  const save = async () => {
    setBusy(true);
    try {
      const r = await api.slaTimes.save(levelId, times);
      setTimes(r.times);
      setSaved(r.times);
      notify.success(`Zeiten von „${label}“ gespeichert`);
    } catch (e) {
      notify.error('Zeiten nicht gespeichert', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="px-3 py-2.5 bg-[var(--surface-secondary)]" data-testid="sla-times">
      <div className="text-xs font-semibold text-[var(--muted)] mb-1.5">Zeiten von „{label}“ in Stunden (Bürostunden: die Uhr läuft nur in den Bürozeiten unter Einstellungen → Tickets, „Wartet“ hält sie an)</div>
      <div className="grid grid-cols-[minmax(80px,1fr)_minmax(0,1fr)_minmax(0,1fr)] gap-x-3 gap-y-1.5 items-center text-sm">
        <span />
        <span className="text-xs text-[var(--muted)]">Reaktion</span>
        <span className="text-xs text-[var(--muted)]">Lösung</span>
        {times.map((t) => (
          <Fragment key={t.priority}>
            <span>{PRIORITY_TEXT[t.priority]}</span>
            <NumberField label={<span className="sr-only">Reaktion {PRIORITY_TEXT[t.priority]} (Stunden)</span>} value={hours(t.responseMinutes)} onChange={(v) => put(t.priority, 'responseMinutes', v)} disabled={!write} data-testid={`sla-response-${t.priority}`} />
            <NumberField label={<span className="sr-only">Lösung {PRIORITY_TEXT[t.priority]} (Stunden)</span>} value={hours(t.resolveMinutes)} onChange={(v) => put(t.priority, 'resolveMinutes', v)} disabled={!write} data-testid={`sla-resolve-${t.priority}`} />
          </Fragment>
        ))}
      </div>
      {issues.length ? <p className="text-xs text-[var(--danger)] mt-1.5">{issues[0]}</p> : null}
      {write ? (
        <div className="flex justify-end mt-2">
          <Button size="sm" variant="primary" isDisabled={busy || !!issues.length || !dirty} onPress={() => void save()} data-testid="sla-times-save">
            Zeiten speichern
          </Button>
        </div>
      ) : null}
    </div>
  );
}
