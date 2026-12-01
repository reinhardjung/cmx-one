import { isStatusLookup, STATUS_CATEGORY_TEXT, LOOKUP_DESCRIBED, LOOKUP_TYPES, normalizeLookupLabel, selectedCountries, type CountryModule, type LookupType } from '@cmx/contracts';
import { ArrowDown, ArrowUp, Button, Check, Checkbox, cx, Dialog, IconButton, notify, Pencil, Plus, Search, StatusChip, SwitchField, Trash2, Users, X } from '@cmx/core';
import { Fragment, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useApp, useCan } from '../app/context';
import { errorMessage } from '../app/hooks';
import { CountrySelection } from './CountrySelection';

/** Gruppen der Seitenleiste nach Modul (Designentscheid 30.11.2026). */
const GROUPS: { label: string; prefix: string; countries?: CountryModule }[] = [
  { label: 'Kontakte', prefix: 'contact.', countries: 'contacts' },
  { label: 'Artikel', prefix: 'article.', countries: 'articles' },
  { label: 'Belege', prefix: 'receipt.', countries: 'receipts' },
  { label: 'Inventar', prefix: 'inventory.' },
  { label: 'Dateien', prefix: 'file.' },
  { label: 'Projekte', prefix: 'project.' },
];
const TYPES = Object.keys(LOOKUP_TYPES) as LookupType[];

/**
 * Verwaltung der Nachschlagewerte (R13). Links die Tabellen nach Modul, rechts Suchen (links, mit Lupe)
 * und „+ Neuer Wert“ (rechts, blau). „+“ fügt oben eine hervorgehobene Zeile ein: Enter speichert, Esc bricht ab.
 */
export function LookupTablesDialog({ open, onClose, initialType }: { open: boolean; onClose: () => void; initialType?: LookupType }) {
  const { api, lookups, refreshLookups, settings } = useApp();
  const can = useCan();
  const [type, setType] = useState<LookupType>(initialType ?? 'contact.category');
  const [search, setSearch] = useState('');
  const [adding, setAdding] = useState<string | null>(null);
  // Status-Tabellen: Grundbedeutung des neuen Status
  const [newCategory, setNewCategory] = useState('');
  const [membersOf, setMembersOf] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: string; label: string; description: string } | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  // Altversion: Länder je Fachbereich als eigener Reiter der Nachschlagetabellen
  const [countries, setCountries] = useState<CountryModule | null>(null);
  const newRef = useRef<HTMLInputElement>(null);
  const write = can('lookups.write');
  const del = can('lookups.delete');
  // Altversion: Reihenfolge pflegbar – Anzeige nach Reihenfolge, dann Bezeichnung
  const all = lookups.filter((l) => l.type === type).sort((a, b) => a.sortOrder - b.sortOrder || a.label.localeCompare(b.label, 'de-CH'));
  const [usage, setUsage] = useState<Record<string, number>>({});
  const loadUsage = () => (write ? api.lookups.usage().then(setUsage, () => setUsage({})) : undefined);
  const needle = normalizeLookupLabel(search);
  const values = needle ? all.filter((l) => l.normalized.includes(needle)) : all;
  const duplicate = adding !== null && adding.trim() !== '' && all.some((l) => l.normalized === normalizeLookupLabel(adding));
  const count = (t: LookupType) => lookups.filter((l) => l.type === t).length;

  useEffect(() => {
    if (open) {
      setType(initialType ?? 'contact.category');
      setCountries(null);
      void loadUsage();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  useEffect(() => {
    if (adding !== null) newRef.current?.focus();
  }, [adding === null]); // eslint-disable-line react-hooks/exhaustive-deps

  const select = (t: LookupType) => {
    setNewCategory('');
    setType(t);
    setCountries(null);
    setSearch('');
    setAdding(null);
    setEditing(null);
    setError('');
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
    const label = (adding ?? '').trim();
    if (!label) return;
    const opts = isStatusLookup(type) ? { category: newCategory || Object.keys(STATUS_CATEGORY_TEXT[type])[0] } : undefined;
    if (await run(() => api.lookups.create(type, label, opts), `„${label}“ angelegt`)) setAdding(null);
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
  // Altversion: Kontaktstufen tragen eine Beschreibung (Bedeutung der Stufe)
  const described = LOOKUP_DESCRIBED.includes(type);
  const saveEdit = () => {
    if (!editing) return;
    const cur = all.find((x) => x.id === editing.id);
    const patch = { ...(editing.label !== cur?.label ? { label: editing.label } : {}), ...(described && editing.description.trim() !== (cur?.description ?? '') ? { description: editing.description } : {}) };
    if (!Object.keys(patch).length) return setEditing(null);
    void run(() => api.lookups.update(editing.id, patch), 'Gespeichert').then((ok) => ok && setEditing(null));
  };
  const escape = (e: KeyboardEvent, fn: () => void) => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    fn();
  };

  return (
    <Dialog open={open} onClose={onClose} title="Nachschlagetabellen" size="cover" testId="lookup-dialog" footer={<Button onPress={onClose}>Schliessen</Button>}>
      <div className="grid md:grid-cols-[230px_1fr] gap-0 md:min-h-[60dvh] min-w-0">
        <nav aria-label="Tabellen" className="md:border-r border-[var(--border)] md:pr-3 pb-3 md:pb-0 flex md:flex-col gap-0.5 overflow-x-auto md:overflow-visible" data-testid="lookup-type">
          {GROUPS.map((g) => (
            <div key={g.prefix} className="shrink-0">
              <div className="text-[11px] font-semibold tracking-[0.14em] uppercase text-[var(--muted)] px-2.5 pt-3 pb-1">{g.label}</div>
              {/* Innerhalb der Gruppe alphabetisch (inkl. „Länder“), damit man nicht suchen muss */}
              {[...TYPES.filter((t) => t.startsWith(g.prefix)).map((t) => ({ key: t as string, label: LOOKUP_TYPES[t] as string, type: t as LookupType | null })), ...(g.countries ? [{ key: `countries-${g.countries}`, label: 'Länder', type: null }] : [])]
                .sort((a, b) => a.label.localeCompare(b.label, 'de-CH'))
                .map((it) =>
                  it.type ? (
                    <button
                      key={it.key}
                      type="button"
                      aria-current={it.type === type && !countries ? 'true' : undefined}
                      onClick={() => select(it.type!)}
                      className={cx('w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-sm text-left whitespace-nowrap', it.type === type && !countries ? 'bg-[var(--cmx-nav-active)] text-[var(--cmx-nav-active-foreground)] font-semibold' : 'hover:bg-[var(--default)]')}
                      data-testid={`lookup-type-${it.type}`}
                    >
                      <span className="flex-1">{it.label}</span>
                      <span className="text-xs text-[var(--muted)] font-normal">{count(it.type)}</span>
                    </button>
                  ) : (
                    <button
                      key={it.key}
                      type="button"
                      aria-current={countries === g.countries ? 'true' : undefined}
                      onClick={() => setCountries(g.countries!)}
                      className={cx('w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-sm text-left whitespace-nowrap', countries === g.countries ? 'bg-[var(--cmx-nav-active)] text-[var(--cmx-nav-active-foreground)] font-semibold' : 'hover:bg-[var(--default)]')}
                      data-testid={`lookup-countries-${g.countries}`}
                    >
                      <span className="flex-1">Länder</span>
                      <span className="text-xs text-[var(--muted)] font-normal">{selectedCountries(settings.moduleCountries, g.countries!).length}</span>
                    </button>
                  ),
                )}
            </div>
          ))}
        </nav>
        {countries ? <CountrySelection module={countries} /> : (
        <section className="md:pl-5 min-w-0 flex flex-col gap-3" aria-label={LOOKUP_TYPES[type]}>
          <div className="flex items-baseline gap-2 flex-wrap">
            <h3 className="text-lg font-semibold">{LOOKUP_TYPES[type]}</h3>
            <span className="text-sm text-[var(--muted)]">{all.length === 1 ? '1 Wert' : `${all.length} Werte`}</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex-1 min-w-48 max-w-sm h-10 flex items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--surface-secondary)] px-3.5 text-[var(--muted)] focus-within:border-[var(--accent)]">
              <Search size={16} aria-hidden />
              <input
                type="search"
                className="flex-1 bg-transparent outline-none text-[var(--foreground)] text-sm"
                placeholder={`${LOOKUP_TYPES[type]} durchsuchen …`}
                aria-label={`${LOOKUP_TYPES[type]} durchsuchen`}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => escape(e, () => setSearch(''))}
                data-testid="lookup-search"
              />
            </label>
            <span className="flex-1" />
            {write ? (
              <Button variant="primary" icon={Plus} onPress={() => (setAdding((a) => a ?? ''), setError(''))} data-testid="lookup-add">
                Neuer Wert
              </Button>
            ) : (
              <p className="text-sm text-[var(--muted)]">Du kannst Werte ansehen, aber nicht verändern.</p>
            )}
          </div>
          {error ? (
            <p role="alert" className="text-sm text-[var(--danger)]" data-testid="lookup-error">
              {error}
            </p>
          ) : null}
          <ul className="rounded-xl border border-[var(--border)] divide-y divide-[var(--separator)] overflow-hidden" data-testid="lookup-values">
            {adding !== null ? (
              <li className="flex items-start gap-2 px-3 py-2.5 bg-[var(--accent-soft)] shadow-[inset_3px_0_0_var(--accent)]" data-testid="lookup-new-row">
                <span className="text-[11px] font-semibold text-[var(--accent)] pt-2.5 w-9">NEU</span>
                <span className="flex-1 min-w-0">
                  <input
                    ref={newRef}
                    className="cmx-field h-9 min-h-9 w-full border-2 border-[var(--accent)] bg-[var(--surface)]"
                    value={adding}
                    onChange={(e) => setAdding(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        if (!duplicate) void create();
                      }
                      escape(e, () => (setAdding(null), setError('')));
                    }}
                    aria-label="Bezeichnung des neuen Werts"
                    aria-invalid={duplicate || undefined}
                    data-testid="lookup-new"
                  />
                  {isStatusLookup(type) ? (
                    <select
                      className="cmx-field h-9 min-h-9 w-full mt-1.5"
                      aria-label="Grundbedeutung des neuen Status"
                      value={newCategory || Object.keys(STATUS_CATEGORY_TEXT[type])[0]}
                      onChange={(e) => setNewCategory(e.target.value)}
                      data-testid="lookup-new-category"
                    >
                      {Object.entries(STATUS_CATEGORY_TEXT[type]).map(([k, l]) => (
                        <option key={k} value={k}>
                          Bedeutung: {l}
                        </option>
                      ))}
                    </select>
                  ) : null}
                  <span className={cx('block text-xs mt-1', duplicate ? 'text-[var(--danger)]' : 'text-[var(--muted)]')}>{duplicate ? `„${adding.trim()}“ existiert bereits in ${LOOKUP_TYPES[type]}.` : 'Enter speichert · Esc bricht ab'}</span>
                </span>
                <IconButton icon={Check} label="Anlegen" variant="primary" size="sm" onPress={() => void create()} isDisabled={!adding.trim() || busy} />
                <IconButton icon={X} label="Abbrechen" size="sm" onPress={() => (setAdding(null), setError(''))} />
              </li>
            ) : null}
            {values.map((v) => (
              <Fragment key={v.id}>
              <li className="flex items-center gap-2 px-3 min-h-11 py-1">
                {editing?.id === v.id ? (
                  <>
                    <span className="flex-1 min-w-0 space-y-1.5 py-1">
                      <input
                        className="cmx-field h-9 min-h-9 w-full"
                        value={editing.label}
                        onChange={(e) => setEditing({ ...editing, label: e.target.value })}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') saveEdit();
                          escape(e, () => setEditing(null));
                        }}
                        aria-label="Neue Bezeichnung"
                        autoFocus
                      />
                      {described ? (
                        <textarea
                          className="cmx-field w-full min-h-16 py-1.5"
                          rows={2}
                          maxLength={4000}
                          value={editing.description}
                          onChange={(e) => setEditing({ ...editing, description: e.target.value })}
                          onKeyDown={(e) => escape(e, () => setEditing(null))}
                          placeholder="Bedeutung der Stufe (optional)"
                          aria-label="Beschreibung"
                          data-testid="lookup-description"
                        />
                      ) : null}
                    </span>
                    <IconButton icon={Check} label="Übernehmen" size="sm" onPress={saveEdit} />
                    <IconButton icon={X} label="Abbrechen" size="sm" onPress={() => setEditing(null)} />
                  </>
                ) : (
                  <>
                    {write && !needle ? (
                      <span className="inline-flex flex-col -my-1">
                        <IconButton icon={ArrowUp} label={`${v.label} nach oben`} size="sm" variant="ghost" isDisabled={busy || all[0]?.id === v.id} onPress={() => move(v.id, -1)} tooltip={false} />
                        <IconButton icon={ArrowDown} label={`${v.label} nach unten`} size="sm" variant="ghost" isDisabled={busy || all[all.length - 1]?.id === v.id} onPress={() => move(v.id, 1)} tooltip={false} />
                      </span>
                    ) : null}
                    <span className="flex-1 min-w-0">
                      <span className={cx('block text-sm', !v.active && 'text-[var(--muted)] line-through')}>{v.label}</span>
                      {described && v.description ? <span className="block text-xs text-[var(--muted)] whitespace-pre-line" data-testid="lookup-description-text">{v.description}</span> : null}
                    </span>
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
                    {type === 'inventory.subcategory' ? (
                      // Altversion Inventar: Unterkategorie gehört zu einer Kategorie
                      <select
                        className="cmx-field h-8 min-h-8 text-xs max-w-40"
                        aria-label={`Kategorie von ${v.label}`}
                        value={v.parentId ?? ''}
                        disabled={!write || busy}
                        onChange={(e) => void run(() => api.lookups.update(v.id, { parentId: e.target.value || null }), 'Kategorie zugeordnet')}
                        data-testid="lookup-parent"
                      >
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
                      <span className="text-xs text-[var(--muted)] whitespace-nowrap" data-testid="lookup-usage">
                        {usage[v.id] ? `verwendet in ${usage[v.id]}` : 'nicht verwendet'}
                      </span>
                    ) : null}
                    {write ? (
                      <span title={v.active ? 'Aktiv – für neue Einträge wählbar' : 'Inaktiv – bleibt in bestehenden Einträgen sichtbar'}>
                        <span data-testid="lookup-active"><SwitchField label={<span className="sr-only">{v.label} aktiv</span>} checked={v.active} onChange={(on) => void run(() => api.lookups.update(v.id, { active: on }), on ? `„${v.label}“ aktiviert` : `„${v.label}“ deaktiviert`)} isDisabled={busy} /></span>
                      </span>
                    ) : null}
                    {type === 'project.group' && can('settings.manage') ? (
                      // Altversion: organisatorische Gruppe mit Mitgliedern (für Freigaben je Eintrag)
                      <IconButton icon={Users} label={`Mitglieder von ${v.label}`} size="sm" variant={membersOf === v.id ? 'primary' : 'ghost'} onPress={() => setMembersOf(membersOf === v.id ? null : v.id)} data-testid="lookup-members" />
                    ) : null}
                    {write ? <IconButton icon={Pencil} label={`${v.label} umbenennen`} size="sm" onPress={() => setEditing({ id: v.id, label: v.label, description: v.description ?? '' })} /> : null}
                    {del ? (
                      <IconButton
                        icon={Trash2}
                        label={usage[v.id] ? `${v.label} wird verwendet – stattdessen deaktivieren` : `${v.label} löschen`}
                        size="sm"
                        isDisabled={!!usage[v.id]}
                        onPress={() => void run(() => api.lookups.remove(v.id), `„${v.label}“ gelöscht`)}
                      />
                    ) : null}
                  </>
                )}
              </li>
              {membersOf === v.id ? <GroupMembers groupId={v.id} label={v.label} /> : null}
              </Fragment>
            ))}
            {values.length === 0 && adding === null ? <li className="px-3 py-4 text-sm text-[var(--muted)]">{needle ? 'Kein Wert passt zur Suche.' : 'Noch keine Werte.'}</li> : null}
          </ul>
        </section>
        )}
      </div>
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
    <li className="px-3 py-2.5 bg-[var(--surface-secondary)]" data-testid="group-members">
      <div className="text-xs font-semibold text-[var(--muted)] mb-1.5">Mitglieder von „{label}“</div>
      {!ids ? null : (
        <div className="flex flex-wrap gap-x-5 gap-y-1.5">
          {users.map((u) => (
            <Checkbox key={u.id} label={u.displayName} checked={ids.includes(u.id)} onChange={(on) => void toggle(u.id, on)} isDisabled={busy} />
          ))}
        </div>
      )}
    </li>
  );
}
