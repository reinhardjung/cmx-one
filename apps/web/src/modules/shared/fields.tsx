import { contactListName, lightPreview, isApiError, normalizeLookupLabel, type Article, type Contact, type CustomFieldDefinition, type CustomFieldValue, type LookupType, type Permission, type Project, countryName, currenciesFor, currencyLabel, selectedCountries, type CountryModule, SECRET_FIELD_PERMISSION, moduleDefaultCurrency } from '@cmx/contracts';
import { ArrowUpRight, notify, SearchSelect, DateField, Checkbox, CreatableSelect, Users, FormGrid, NumberField, SectionCard, TextField, todayIso, StickyNote, newId, type PendingValue } from '@cmx/core';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useApp, useCan, useLookups } from '../../app/context';
import { href, useRoute } from '../../app/router';
import { errorMessage, useReturnToTab } from '../../app/hooks';
import { LookupTablesDialog } from '../../shell/LookupTablesDialog';

/**
 * Neuer Wert direkt aus einem Such-/Auswahlfeld (17.12.2026): bei fehlendem Treffer bietet das Feld „„X“ hinzufügen“ an.
 * Erst diese Bestätigung legt den Wert in der Nachschlagetabelle an und wählt ihn; blosses Eintippen wird nicht gespeichert.
 * Ein deaktivierter gleicher Wert wird wieder aktiviert. Ohne Recht `lookups.write` gibt es kein Anlegen.
 * `as` = gespeicherter Wert im Feld (ID oder Bezeichnung).
 */
export function useCreateLookup() {
  const { api, refreshLookups } = useApp();
  const can = useCan();
  const allowed = can('lookups.write');
  return useCallback(
    (type: LookupType, as: 'id' | 'label' = 'id') =>
      allowed
        ? async (label: string): Promise<string | null> => {
            try {
              const v = await api.lookups.create(type, label).catch(async (e: unknown) => {
                // inzwischen von jemand anderem angelegt: diesen Wert nehmen
                const same = isApiError(e) && e.code === 'duplicate' ? (await api.lookups.list(type)).find((l) => l.normalized === normalizeLookupLabel(label)) : undefined;
                if (!same) throw e;
                return same;
              });
              await refreshLookups();
              return as === 'id' ? v.id : v.label;
            } catch (e) {
              notify.error(`„${label}“ nicht hinzugefügt`, errorMessage(e));
              return null;
            }
          }
        : undefined,
    [api, refreshLookups, allowed],
  );
}

/** Werte einer Nachschlagetabelle in ihrer Reihenfolge, dazu die Bezeichnungen der deaktivierten */
function useLookupTable(type: LookupType) {
  const { lookups } = useApp();
  return useMemo(() => {
    const all = lookups.filter((l) => l.type === type).sort((a, b) => a.sortOrder - b.sortOrder || a.label.localeCompare(b.label, 'de-CH'));
    return { values: all.filter((l) => l.active), inactive: all.filter((l) => !l.active).map((l) => l.label) };
  }, [lookups, type]);
}

/**
 * Auswahl aus einer Nachschlagetabelle, gespeichert wird die Bezeichnung (z. B. Farbe, Provider, Zahlungsart).
 * Früher frei eingetippte oder inzwischen entfernte Werte bleiben erhalten und wählbar.
 */
export function LookupLabelField({ label, type, value, onChange, disabled, error, placeholder, className, testId, 'aria-label': ariaLabel }: { label?: ReactNode; type: LookupType; value: string; onChange: (v: string) => void; disabled?: boolean; error?: string | null; placeholder?: string; className?: string; testId?: string; 'aria-label'?: string }) {
  const { values, inactive } = useLookupTable(type);
  const create = useCreateLookup();
  const own = normalizeLookupLabel(value);
  const known = values.some((l) => l.normalized === own);
  return (
    <div className={className ?? 'min-w-0'} data-lookup-type={type}>
      <SearchSelect
        label={label}
        aria-label={ariaLabel ?? (typeof label === 'string' ? label : undefined)}
        placeholder={placeholder}
        value={value || null}
        onChange={(v) => onChange(v ?? '')}
        // gleicher Wert in anderer Schreibweise: die gespeicherte bleibt, kein zweiter Eintrag
        options={[...values.map((l) => (l.normalized === own ? { value, label: value } : { value: l.label, label: l.label })), ...(value && !known ? [{ value, label: value, loose: true }] : [])]}
        isDisabled={disabled}
        error={error}
        onCreate={disabled ? undefined : create(type, 'label')}
        inactive={inactive}
        strict
        data-testid={testId}
      />
    </div>
  );
}

/** Mehrere Bezeichnungen aus einer Nachschlagetabelle als Chips (Inventar-Tags); frühere freie Werte bleiben erhalten */
export function LookupTagsField({ type, value, onChange, disabled, testId }: { type: LookupType; value: string[]; onChange: (v: string[]) => void; disabled?: boolean; testId?: string }) {
  const { values, inactive } = useLookupTable(type);
  const create = useCreateLookup()(type, 'label');
  return (
    <div className="min-w-0" data-lookup-type={type}>
      <CreatableSelect
        label="Tags"
        type={type}
        multiple
        options={[...values.map((l) => ({ id: value.find((t) => normalizeLookupLabel(t) === l.normalized) ?? l.label, label: l.label })), ...value.filter((t) => !values.some((l) => l.normalized === normalizeLookupLabel(t))).map((t) => ({ id: t, label: t, loose: true }))]}
        pending={[]}
        onPendingChange={() => undefined}
        value={value}
        onChange={(v) => onChange((v as string[] | null) ?? [])}
        canCreate={!!create && !disabled}
        onCreateNow={create}
        inactive={inactive}
        strict
        isDisabled={disabled}
        data-testid={testId}
      />
    </div>
  );
}

/** Zahl aus einer Eingabe oder Bezeichnung („8,1 %“, „1'200“); sonst null */
const lookupNumber = (text: string): number | null => {
  const t = text.replace(/['’%\s]/g, '').replace(',', '.');
  return /^\d+(\.\d+)?$/.test(t) ? Number(t) : null;
};
/** Vergleichsform für Zahlentabellen: „8.1“ und „8,1 %“ sind derselbe Wert */
export const lookupNumberKey = (text: string): string => String(lookupNumber(text) ?? '');

type NumberLookupType = 'receipt.vatRate' | 'time.hourlyRate';
/** Sätze (MWST, Stundensatz) aus der Nachschlagetabelle als Zahlen, mit Hinzufügen in der Schreibweise der Tabelle */
export function useNumberLookup(type: NumberLookupType) {
  const { values, inactive } = useLookupTable(type);
  const create = useCreateLookup()(type, 'label');
  const options = values.flatMap((l) => {
    const n = lookupNumber(l.label);
    return n === null ? [] : [{ value: n, label: l.label, description: lightPreview(l.description) || undefined }];
  });
  return {
    options: options.filter((o, i) => options.findIndex((x) => x.value === o.value) === i),
    inactive,
    onCreate: create
      ? async (text: string) => {
          const n = lookupNumber(text);
          if (n === null) return null;
          // deaktivierter Wert: in seiner Schreibweise, damit er wieder aktiviert statt doppelt angelegt wird
          const label = inactive.find((l) => lookupNumber(l) === n) ?? (type === 'receipt.vatRate' ? `${String(n).replace('.', ',')} %` : String(n));
          return (await create(label)) === null ? null : String(n);
        }
      : undefined,
  };
}

/** Zahlenfeld mit Werten aus einer Nachschlagetabelle: Eingetipptes gilt sofort und lässt sich zusätzlich in die Tabelle aufnehmen. */
export function NumberLookupField({ label, type, value, onChange, disabled, error, hint, placeholder, testId, 'aria-label': ariaLabel }: { label: ReactNode; type: NumberLookupType; value: number | null; onChange: (v: number | null) => void; disabled?: boolean; error?: string | null; hint?: ReactNode; placeholder?: string; testId?: string; 'aria-label'?: string }) {
  const { options, inactive, onCreate } = useNumberLookup(type);
  const own = value === null ? null : String(value);
  return (
    <div className="min-w-0" data-lookup-type={type}>
      <SearchSelect
        label={label}
        aria-label={ariaLabel ?? (typeof label === 'string' ? label : undefined)}
        placeholder={placeholder ?? ''}
        value={own}
        onChange={(v) => onChange(v === null ? null : Number(v))}
        onQueryChange={(text) => {
          const n = lookupNumber(text);
          if (n !== null || !text.trim()) onChange(n);
        }}
        options={[...(own !== null && !options.some((o) => o.value === value) ? [{ value: own, label: own, loose: true }] : []), ...options.map((o) => ({ ...o, value: String(o.value) }))]}
        displayLabel={(l) => lookupNumberKey(l)}
        normalize={lookupNumberKey}
        onCreate={disabled ? undefined : onCreate}
        inactive={inactive}
        strict
        isDisabled={disabled}
        error={error}
        data-testid={testId}
      />
      {hint ? <p className="mt-1 text-xs text-[var(--muted)]">{hint}</p> : null}
    </div>
  );
}

/** Nachschlagewertfeld (R13) – bindet die zentrale Creatable-Select an Rechte und Formularzustand. */
/*
 * Zuletzt benutztes Nachschlagefeld: Öffnet man danach die Nachschlagetabellen (Kopfzeile), erscheint direkt
 * die passende Tabelle. Gilt, solange das Feld noch auf der Seite steht und kein anderes Eingabefeld fokussiert wurde.
 */
let lastLookup: { type: LookupType; el: Element } | null = null;
if (typeof document !== 'undefined') {
  document.addEventListener(
    'focusin',
    (e) => {
      const el = e.target instanceof Element ? e.target : null;
      const host = el?.closest('[data-lookup-type]');
      if (host) lastLookup = { type: host.getAttribute('data-lookup-type') as LookupType, el: host };
      else if (el?.matches('input, textarea, select, [role="combobox"], [contenteditable="true"]') && !el.closest('[data-testid="lookup-dialog"]')) lastLookup = null;
    },
    true,
  );
}
export const lastLookupType = (): LookupType | undefined => (lastLookup?.el.isConnected ? lastLookup.type : undefined);

export function LookupField({
  label,
  type,
  value,
  onChange,
  multiple,
  pending,
  setPending,
  disabled,
  testId,
  parentId,
  kind,
  quiet,
  manageTable,
  error,
}: {
  /** Grund unter dem Feld (z. B. Feldfehler beim Speichern, Regel 86) */
  error?: string | null;
  /** Artikelkategorien (16.12.2026): nur Werte dieser Art (und solche ohne Art) anbieten. */
  kind?: string;
  /** Beschriftung öffnet die Nachschlagetabelle dieses Typs (Werte hinzufügen/bearbeiten, 15.12.2026) */
  manageTable?: boolean;
  /** Altversion Inventar: nur Werte dieser Kategorie (und solche ohne Kategorie) anbieten. */
  parentId?: string | null;
  label: ReactNode;
  type: LookupType;
  value: string | string[] | null;
  onChange: (v: string | string[] | null) => void;
  multiple?: boolean;
  /** Neue Werte bis zum Speichern des Formulars vormerken; ohne Angabe werden sie sofort angelegt */
  pending?: PendingValue[];
  setPending?: (p: PendingValue[]) => void;
  disabled?: boolean;
  testId?: string;
  /** wie ein schreibgeschütztes Feld aussehen, trotzdem wählbar */
  quiet?: boolean;
}) {
  const active = useLookups(type);
  const { lookups } = useApp();
  const { inactive } = useLookupTable(type);
  const createLookup = useCreateLookup();
  const addInTab = useAddLookupInTab(type, 'Service-Level');
  // Ein Service-Level braucht Zeiten je Priorität: nicht mit einem Klick, sondern in der Nachschlagetabelle (neuer Tab)
  const needsTable = type === 'ticket.slaLevel';
  // Deaktivierte Werte bleiben in bestehenden Datensätzen sichtbar, sind aber nicht neu wählbar
  const chosen = new Set(Array.isArray(value) ? value : value ? [value] : []);
  const inCategory = (id: string) => {
    if (parentId === undefined) return true;
    const p = lookups.find((l) => l.id === id)?.parentId ?? null;
    return !p || p === parentId || chosen.has(id);
  };
  const ofKind = (id: string) => {
    if (kind === undefined) return true;
    const k = lookups.find((l) => l.id === id)?.category ?? null;
    return !k || k === kind || chosen.has(id);
  };
  const options = [...active.filter((o) => inCategory(o.id) && ofKind(o.id)), ...lookups.filter((l) => l.type === type && !l.active && chosen.has(l.id)).map((l) => ({ id: l.id, label: `${l.label} (inaktiv)` }))];
  const can = useCan();
  const [tableOpen, setTableOpen] = useState(false);
  const shownLabel =
    manageTable && can('lookups.read') ? (
      <button
        type="button"
        tabIndex={-1}
        className="cursor-pointer hover:text-[var(--accent)]"
        title="Nachschlagetabelle öffnen (Werte hinzufügen, umbenennen)"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setTableOpen(true);
        }}
        data-testid={testId ? `${testId}-table` : undefined}
      >
        {label}
      </button>
    ) : (
      label
    );
  return (
    <div className="min-w-0" data-lookup-type={type}>
    {tableOpen ? <LookupTablesDialog open onClose={() => setTableOpen(false)} initialType={type} /> : null}
    <CreatableSelect
      label={shownLabel}
      type={type}
      options={options}
      pending={pending ?? []}
      onPendingChange={setPending ?? (() => undefined)}
      onCreateNow={pending ? undefined : createLookup(type)}
      action={needsTable && !disabled ? addInTab : undefined}
      inactive={inactive}
      strict
      multiple={multiple}
      value={value}
      onChange={onChange}
      canCreate={can('lookups.write') && !disabled && !needsTable}
      isDisabled={disabled}
      placeholder={multiple || quiet ? '' : 'Bitte wählen'}
      quiet={quiet}
      error={error}
      data-testid={testId}
    />
    </div>
  );
}

/** Verantwortlicher (R14): Standard = angemeldeter Benutzer bei neuen Datensätzen (setzt der Aufrufer im leeren Entwurf). */
export function UserField({ label = 'Verantwortlicher', value, onChange, disabled, error }: { label?: string; value: string | null; onChange: (v: string | null) => void; disabled?: boolean; error?: string | null }) {
  const { users } = useApp();
  // Label als Link (17.12.2026): gewählte Person → ihr Kontakt, sonst die Kontaktliste; immer neuer Tab, kein Tab-Stopp
  const contactId = users.find((u) => u.id === value)?.contactId;
  const link = (
    <a
      href={contactId ? href(`contacts/${contactId}`, 'start') : href('contacts', 'start')}
      tabIndex={-1}
      target="_blank"
      rel="noopener"
      className="hover:text-[var(--accent)] hover:underline"
      title={contactId ? 'Kontakt in neuem Tab öffnen' : 'Alle Kontakte in neuem Tab öffnen'}
      onClick={(e) => e.stopPropagation()}
      data-testid="field-responsible-link"
    >
      {label}
    </a>
  );
  return <SearchSelect label={link} aria-label={label} value={value} onChange={onChange} isDisabled={disabled} options={users.map((u) => ({ value: u.id, label: u.displayName }))} error={error} data-testid="field-responsible" />;
}

let contactCache: { at: number; items: Contact[] } | null = null;
/** Nach dem Speichern von Kontakten aufrufen, damit Auswahlfelder und Briefkopf (Logo) den neuen Stand laden. */
export const invalidateContactCache = () => {
  contactCache = null;
};
/** offene Auswahlen: erhalten nach dem Anlegen eines Kontakts sofort die neue Liste */
const contactLists = new Set<(items: Contact[]) => void>();
export function useContactOptions(filter?: (c: Contact) => boolean) {
  const { api } = useApp();
  const [items, setItems] = useState<Contact[]>(contactCache?.items ?? []);
  useEffect(() => {
    contactLists.add(setItems);
    return () => void contactLists.delete(setItems);
  }, []);
  useEffect(() => {
    if (contactCache && Date.now() - contactCache.at < 5000) return setItems(contactCache.items);
    api.contacts.list({ page: 1, pageSize: 1000 }).then(
      (r) => {
        contactCache = { at: Date.now(), items: r.items };
        setItems(r.items);
      },
      () => setItems([]),
    );
  }, [api]);
  return (filter ? items.filter(filter) : items).map((c) => ({ value: c.id, label: contactListName(c), contact: c }));
}

/** Kontakte für Auswahlen: nur aktive (nicht archiviert, Status „aktiv“) – der gewählte bleibt sichtbar (14.12.2026) */
export const activeContactOption = (c: Contact, value: string | null) => c.id === value || (!c.archived && c.status === 'active');

/** Label „Kontakt“ (beim Überfahren als Link erkennbar): öffnet die Kontaktübersicht in einem neuen Tab (dort neu anlegen, danach hier wählen) */
export function ContactListLabel({ label = 'Kontakt', cat }: { label?: string; cat?: string }) {
  return (
    <a href={href('contacts', 'start', cat ? { cat } : {})} tabIndex={-1} target="_blank" rel="noopener" className="hover:text-[var(--accent)] hover:underline" title="Alle Kontakte in neuem Tab öffnen" onClick={(e) => e.stopPropagation()}>
      {label}
    </a>
  );
}

const CONTACT_CREATED = 'cmx:contact-created';
/** Der Kontakt-Editor meldet einen neuen Kontakt an das Feld, aus dem heraus er in einem neuen Tab angelegt wurde */
export function announceContact(pick: string, id: string) {
  const channel = new BroadcastChannel(CONTACT_CREATED);
  channel.postMessage({ pick, id });
  channel.close();
}

/**
 * Zeile „Kontakt hinzufügen“ am Ende jeder Kontaktauswahl (29.12.2026, Regel 170): öffnet den Kontakt-Editor in einem neuen Tab
 * mit dem eingetippten Namen. Nach dem Speichern ist der neue Kontakt im Feld gewählt, das offene Formular bleibt unberührt.
 */
export function useAddContact(options: { value: string }[], onChange: (id: string) => void, kind: Contact['kind'] = 'organization') {
  const { api } = useApp();
  const allowed = useCan()('contacts.write');
  const [created, setCreated] = useState<string | null>(null);
  const channel = useRef<BroadcastChannel | null>(null);
  const change = useRef(onChange);
  change.current = onChange;
  useEffect(() => () => channel.current?.close(), []);
  const listed = !!created && options.some((o) => o.value === created);
  useEffect(() => {
    if (!listed) return;
    setCreated(null);
    change.current(created!);
  }, [listed, created]);
  if (!allowed) return undefined;
  return {
    label: 'Kontakt hinzufügen',
    onAction: (query: string) => {
      const pick = newId();
      channel.current?.close();
      const c = (channel.current = new BroadcastChannel(CONTACT_CREATED));
      c.onmessage = (e: MessageEvent<{ pick: string; id: string }>) => {
        if (e.data.pick !== pick) return;
        c.close();
        api.contacts.list({ page: 1, pageSize: 1000 }).then(
          (r) => {
            contactCache = { at: Date.now(), items: r.items };
            for (const set of contactLists) set(r.items);
            setCreated(e.data.id);
          },
          (err) => notify.error('Kontakte nicht geladen', errorMessage(err)),
        );
      };
      window.open(href('contacts/new', 'start', { kind, ...(query ? { name: query } : {}), pick }), '_blank', 'noopener');
    },
  };
}

/** `addKind` = Kontaktart beim Hinzufügen; `noAdd` = nur bestehende Kontakte (z. B. beim Zusammenführen) */
export function ContactField({ label = 'Kontakt', value, onChange, filter, disabled, testId, error, addKind, noAdd }: { label?: ReactNode; value: string | null; onChange: (v: string | null) => void; filter?: (c: Contact) => boolean; disabled?: boolean; testId?: string; error?: string | null; addKind?: Contact['kind']; noAdd?: boolean }) {
  const opts = useContactOptions((c) => activeContactOption(c, value) && (!filter || filter(c)));
  const add = useAddContact(opts, onChange, addKind);
  return (
    <SearchSelect
      label={typeof label === 'string' ? <ContactListLabel label={label} /> : label}
      aria-label={typeof label === 'string' ? label : 'Kontakt'}
      value={value}
      onChange={onChange}
      options={opts}
      action={noAdd || disabled ? undefined : add}
      isDisabled={disabled}
      error={error}
      data-testid={testId}
    />
  );
}

/**
 * Kontaktzuordnung eines Datensatzes (Kunde/Organisation/Person) – einheitlich in der rechten Spalte der Editoren
 * und immer „Kontakt“ genannt (Entscheid 02.12.2026). Mit Sprung zum zugeordneten Kontakt.
 */
export function ContactCard({ value, onChange, disabled, testId = 'field-contact', children }: { value: string | null; onChange: (v: string | null) => void; disabled?: boolean; testId?: string; children?: ReactNode }) {
  return (
    <SectionCard title="Kontakt" icon={Users}>
      <ContactField value={value} onChange={onChange} disabled={disabled} testId={testId} />
      {value ? (
        <a href={href(`contacts/${value}`, 'start')} className="mt-2 inline-flex items-center gap-1 text-sm text-[var(--accent)] hover:underline" data-testid="contact-open">
          Kontakt öffnen <ArrowUpRight size={14} aria-hidden />
        </a>
      ) : null}
      {children}
    </SectionCard>
  );
}

let articleCache: { at: number; items: Article[] } | null = null;
export const invalidateArticleCache = () => {
  articleCache = null;
};
export function useArticles() {
  const { api } = useApp();
  const [items, setItems] = useState<Article[]>(articleCache?.items ?? []);
  useEffect(() => {
    if (articleCache && Date.now() - articleCache.at < 5000) return setItems(articleCache.items);
    api.articles.list({ page: 1, pageSize: 1000 }).then(
      (r) => {
        articleCache = { at: Date.now(), items: r.items };
        setItems(r.items);
      },
      () => setItems([]),
    );
  }, [api]);
  return items;
}

/** Artikel aus dem Artikelstamm (Altversion „Zugeordneter Artikel“). */
/** `filter` grenzt die Auswahl ein (z. B. nur Abos im Vertrag); der gewählte Artikel bleibt immer sichtbar. */
export function ArticleField({ label = 'Artikel', value, onChange, disabled, testId, filter, error, className, 'aria-label': ariaLabel }: { label?: string; value: string | null; onChange: (v: string | null, a: Article | null) => void; disabled?: boolean; testId?: string; filter?: (a: Article) => boolean; error?: string; className?: string; 'aria-label'?: string }) {
  const items = useArticles();
  const opts = items.filter((a) => (a.active && (!filter || filter(a))) || a.id === value).map((a) => ({ value: a.id, label: a.number ? `${a.number} · ${a.title}` : a.title }));
  return <SearchSelect label={label} aria-label={ariaLabel} className={className} placeholder="Kein Artikel – suchen …" value={value} onChange={(v) => onChange(v, items.find((a) => a.id === v) ?? null)} options={opts} error={error} isDisabled={disabled} data-testid={testId} />;
}

/**
 * Tätigkeit (Kontakt): Dienstleistung bzw. Produkt aus den Artikeln wählen, durchsuchbar (17.12.2026).
 * Gespeichert wird die Bezeichnung (wie bisher); ältere frei eingetippte Werte bleiben sichtbar und wählbar.
 */
export function ActivityArticleSelect({ label, kind, value, onChange, disabled, testId }: { label: string; kind: Article['kind']; value: string; onChange: (title: string, articleId: string | null) => void; disabled?: boolean; testId?: string }) {
  const items = useArticles();
  const list = items.filter((a) => a.kind === kind && a.active);
  const opts = [...new Set(list.map((a) => a.title))].map((t) => ({ value: t, label: t }));
  if (value && !opts.some((o) => o.value === value)) opts.push({ value, label: value });
  return (
    <SearchSelect
      label={label}
      value={value || null}
      onChange={(v) => onChange(v ?? '', v ? list.find((a) => a.title === v)?.id ?? null : null)}
      options={opts}
      isDisabled={disabled}
      data-testid={testId}
    />
  );
}

export function useProjects() {
  const { api } = useApp();
  const [items, setItems] = useState<Project[]>([]);
  useEffect(() => {
    api.projects.list({ page: 1, pageSize: 500 }).then((r) => setItems(r.items), () => setItems([]));
  }, [api]);
  return items;
}

/**
 * Projektauswahl (14.12.2026): durchsuchbar, nur aktive Projekte (nicht abgeschlossen, nicht archiviert) – das
 * gewählte bleibt sichtbar. Klick aufs Label öffnet die Projektübersicht in einem neuen Tab (dort neu anlegen).
 * `onChange` liefert das Projekt mit, z. B. um dessen Kontakt zu übernehmen.
 */
export function ProjectField({ label = 'Projekt', value, onChange, disabled, testId = 'field-project' }: { label?: string; value: string | null; onChange: (v: string | null, project: Project | null) => void; disabled?: boolean; testId?: string }) {
  const projects = useProjects();
  const options = projects.filter((p) => (p.status !== 'done' && !p.archived) || p.id === value).map((p) => ({ value: p.id, label: p.name }));
  return (
    <SearchSelect
      label={
        <a href={href('projects', 'projects')} tabIndex={-1} target="_blank" rel="noopener" className="hover:text-[var(--accent)] hover:underline" title="Alle Projekte in neuem Tab öffnen" onClick={(e) => e.stopPropagation()} data-testid={`${testId}-list-link`}>
          {label}
        </a>
      }
      aria-label={label}
      value={value}
      onChange={(v) => onChange(v, projects.find((p) => p.id === v) ?? null)}
      isDisabled={disabled}
      options={options}
      data-testid={testId}
    />
  );
}

/** Datumsfeld (Tätigkeiten/Konditionen); „heute“ per Klick auf das Label wie bei allen Datumsfeldern (Regel 66). */
export function DateWithToday({ label, value, onChange, disabled, error }: { label: string; value: string | null; onChange: (v: string | null) => void; disabled?: boolean; error?: string }) {
  return <DateField label={label} value={value ?? ''} onChange={(v) => onChange(v || null)} disabled={disabled} error={error} />;
}

/** Uhrzeitfeld; „jetzt“ per Klick auf das Label wie bei allen Uhrzeitfeldern (Regel 66). */
export function TimeWithNow({ label, value, onChange, disabled }: { label: string; value: string; onChange: (v: string) => void; disabled?: boolean }) {
  return <TextField label={label} type="time" value={value} onChange={onChange} disabled={disabled} />;
}

/** Zusatzfelder (relational: Definition + Wert je Datensatz). */
export function CustomFieldsCard({ module, values, onChange, disabled }: { module: CustomFieldDefinition['module']; values: CustomFieldValue[]; onChange: (v: CustomFieldValue[]) => void; disabled?: boolean }) {
  const { api } = useApp();
  const can = useCan();
  const [defs, setDefs] = useState<CustomFieldDefinition[]>([]);
  useEffect(() => {
    api.customFields.list(module).then(setDefs, () => setDefs([]));
  }, [api, module]);
  const get = (id: string) => values.find((v) => v.fieldId === id)?.value ?? '';
  const isRedacted = (id: string) => !!values.find((v) => v.fieldId === id)?.redacted;
  const set = (id: string, value: string) => onChange([...values.filter((v) => v.fieldId !== id), { fieldId: id, value }]);
  return (
    <SectionCard title="Zusatzfelder" icon={StickyNote} warm>
      {defs.length === 0 ? (
        <p className="text-sm text-[var(--muted)]">Zusatzfelder werden über das Zahnrad in den Einstellungen dieses Moduls angelegt.</p>
      ) : (
        <FormGrid cols={2}>
          {defs.map((d) =>
            d.type === 'checkbox' ? (
              <Checkbox key={d.id} label={d.label} checked={get(d.id) === 'true'} onChange={(v) => set(d.id, String(v))} isDisabled={disabled} />
            ) : d.type === 'number' ? (
              <NumberField key={d.id} label={d.label} value={get(d.id) ? Number(get(d.id)) : null} onChange={(v) => set(d.id, v == null ? '' : String(v))} disabled={disabled} />
            ) : d.type === 'integer' ? (
              <NumberField key={d.id} label={d.label} value={get(d.id) ? Number(get(d.id)) : null} onChange={(v) => set(d.id, v == null ? '' : String(Math.round(v)))} disabled={disabled} data-testid={`cf-${d.id}`} />
            ) : d.type === 'secret' ? (
              <SecretField key={d.id} label={d.label} value={get(d.id)} redacted={isRedacted(d.id) || !can(SECRET_FIELD_PERMISSION)} onChange={(v) => set(d.id, v)} disabled={disabled} />
            ) : d.type === 'date' ? (
              <DateField key={d.id} label={d.label} value={get(d.id)} onChange={(v) => set(d.id, v)} disabled={disabled} />
            ) : (
              <TextField key={d.id} label={d.label} value={get(d.id)} onChange={(v) => set(d.id, v)} disabled={disabled} />
            ),
          )}
        </FormGrid>
      )}
    </SectionCard>
  );
}

export { todayIso };

/**
 * Altversion: Länder-/Währungsauswahl je Fachbereich. Bereits gespeicherte Werte ausserhalb der Auswahl bleiben
 * wählbar (gekennzeichnet), damit bestehende Datensätze unverändert gespeichert werden können.
 */
export function useCountryOptions(module: CountryModule, keep: readonly string[] = []) {
  const { settings } = useApp();
  const sel = selectedCountries(settings.moduleCountries, module);
  return [...sel, ...keep.filter((c, i) => c && !sel.includes(c) && keep.indexOf(c) === i)].map((c) => ({ value: c, label: sel.includes(c) ? `${c} – ${countryName(c)}` : `${c} – ${countryName(c)} (nicht in Auswahl)` }));
}
/** Vorschläge für den Spaltenfilter „Währung“: gleiche Liste wie in den Editoren, Standardwährung zuoberst (nicht vorgewählt) */
export function useCurrencyFilterOptions(module: 'articles' | 'receipts') {
  const { settings } = useApp();
  const first = moduleDefaultCurrency(settings, module);
  return [...new Set([first, ...currenciesFor(selectedCountries(settings.moduleCountries, module))])].map((c) => ({ value: c, label: c, text: currencyLabel(c) }));
}
export function useCurrencyOptions(module: CountryModule, keep: string | null | undefined) {
  const { settings } = useApp();
  const cur = currenciesFor(selectedCountries(settings.moduleCountries, module));
  return [...cur, ...(keep && !cur.includes(keep) ? [keep] : [])].map((c) => ({ value: c, label: cur.includes(c) ? currencyLabel(c) : `${currencyLabel(c)} (nicht in Auswahl)` }));
}

/** Altversion „geschützter Wert“: verdeckt angezeigt, nur mit Berechtigung sichtbar und änderbar. */
function SecretField({ label, value, redacted, onChange, disabled }: { label: string; value: string; redacted: boolean; onChange: (v: string) => void; disabled?: boolean }) {
  if (redacted)
    return (
      <div data-testid="cf-secret-redacted">
        <TextField label={label} value="••••••••" onChange={() => undefined} readOnly disabled />
        <p className="mt-1 text-xs text-[var(--muted)]">Geschützter Wert – nur für die Administration sichtbar.</p>
      </div>
    );
  return (
    <div data-testid="cf-secret">
      <TextField label={label} type="password" value={value} onChange={onChange} disabled={disabled} autoComplete="off" />
    </div>
  );
}

/** Tags als kommagetrennte Eingabe (Original 1.17.39: Server, Instanzen); Leere entfernt der Server. */
export function TagsField({ value, onChange, disabled, testId }: { value: string[] | undefined; onChange: (v: string[]) => void; disabled?: boolean; testId?: string }) {
  return <TextField label="Tags" value={(value ?? []).join(', ')} onChange={(v) => onChange(v.split(',').map((x) => x.trimStart()))} onBlur={() => onChange((value ?? []).map((x) => x.trim()).filter(Boolean))} disabled={disabled} hint="Mehrere Tags mit Komma trennen." data-testid={testId} />;
}

/** Original 1.17.39 (ObjectForm): aufklappbar „Beteiligte und Pocket-ID-Gruppen“ – Gruppen nur als Hinweis, Rechte über Freigaben. */
/**
 * Beteiligte (15.12.2026, vereinfacht): in der rechten Spalte unter „Zuständig“ – gewählte Benutzer als Chips,
 * weitere über die übliche Suche hinzufügen. Pocket-ID-Gruppen werden nicht mehr erfasst (bestehende bleiben gespeichert).
 */
export function ParticipantsField({ participantIds, onChange, disabled }: { participantIds: string[] | undefined; onChange: (v: { participantIds: string[] }) => void; disabled?: boolean }) {
  const { users } = useApp();
  const ids = participantIds ?? [];
  const name = (id: string) => users.find((u) => u.id === id)?.displayName ?? 'Unbekannter Benutzer';
  return (
    <div className="mt-3" data-testid="project-participants">
      {disabled ? null : (
        <SearchSelect
          label="Beteiligte"
          value={null}
          placeholder="Person suchen und hinzufügen"
          onChange={(v) => v && !ids.includes(v) && onChange({ participantIds: [...ids, v] })}
          options={users.filter((u) => !ids.includes(u.id)).map((u) => ({ value: u.id, label: u.displayName }))}
          data-testid="field-participants"
        />
      )}
      {disabled && ids.length ? <p className="text-sm font-medium mb-1">Beteiligte</p> : null}
      {ids.length ? (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {ids.map((id) => (
            <span key={id} className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-soft)] pl-2.5 pr-1 py-0.5 text-xs" data-testid="participant-chip">
              {name(id)}
              {disabled ? null : (
                <button type="button" className="size-5 grid place-items-center rounded-full hover:bg-[var(--default)]" aria-label={`${name(id)} entfernen`} onClick={() => onChange({ participantIds: ids.filter((x) => x !== id) })}>
                  ×
                </button>
              )}
            </span>
          ))}
        </div>
      ) : disabled ? null : (
        <p className="mt-1 text-xs text-[var(--muted)]">Noch niemand beteiligt.</p>
      )}
    </div>
  );
}

/** Nachschlagetabellen beim Typ öffnen (Shell hört auf das Ereignis) */
export const openLookupTables = (type: LookupType) => window.dispatchEvent(new CustomEvent('cmx:open-lookups', { detail: type }));

const ADD_IN_TAB = {
  article: { label: 'Artikel hinzufügen', permission: 'articles.write', url: (name: string) => href('articles/new', 'business', { name }) },
  server: { label: 'Server hinzufügen', permission: 'servers.write', url: (name: string) => href('servers/new', 'business', { name }) },
  instance: { label: 'Instanz hinzufügen', permission: 'instances.write', url: (name: string, server?: string) => href('instances/new', server ? 'server' : 'business', { name, ...(server ? { server } : {}) }) },
  section: { label: 'Abschnitt hinzufügen', permission: 'lookups.write', url: (name: string) => href('receipts', 'business', { lookup: 'receipt.section', name }) },
  text: { label: 'Text hinzufügen', permission: 'lookups.write', url: (name: string) => href('receipts', 'business', { lookup: 'receipt.text', name }) },
} as const;
/**
 * Zeile „… hinzufügen“ am Ende einer Auswahl (27.12.2026): öffnet die Verwaltung mit dem eingetippten Namen in einem
 * neuen Tab, das offene Formular bleibt unberührt. Ohne Schreibrecht keine Zeile.
 */
export function useAddInTab() {
  const can = useCan();
  /** `server`: nur bei „Instanz“, wählt den Server in der neuen Instanz vor */
  return (kind: keyof typeof ADD_IN_TAB, server?: string) => {
    const a: { label: string; permission: Permission; url: (name: string, server?: string) => string } = ADD_IN_TAB[kind];
    return can(a.permission) ? { label: a.label, onAction: (query: string) => void window.open(a.url(query, server), '_blank', 'noopener') } : undefined;
  };
}

/**
 * „… hinzufügen“ für Werte mit weiteren Pflichtangaben (Status: Grundbedeutung, Service-Level: Zeiten, Gruppe: Mitglieder):
 * öffnet die Nachschlagetabelle mit dem eingetippten Namen in einem neuen Tab. Nach der Rückkehr ist der Wert wählbar.
 */
export function useAddLookupInTab(type: LookupType, noun: string) {
  const { refreshLookups } = useApp();
  const can = useCan();
  const route = useRoute();
  const opened = useRef(false);
  useReturnToTab(() => {
    if (opened.current) void refreshLookups().catch(() => undefined);
  });
  if (!can('lookups.write')) return undefined;
  return {
    label: `${noun} hinzufügen`,
    onAction: (query: string) => {
      opened.current = true;
      window.open(href(route.segments[0] ?? 'start', route.params.get('module') ?? 'start', { lookup: type, name: query }), '_blank', 'noopener');
    },
  };
}

/** Feld-Label als Link: Klick öffnet die Nachschlagetabelle des Felds (z. B. Einheiten), dort direkt erfassen. Labels sind nie Tab-Stopps – Tab geht von Feld zu Feld (17.12.2026). */
export function LookupLabel({ type, children }: { type: LookupType; children: ReactNode }) {
  return (
    <button
      type="button"
      tabIndex={-1}
      className="hover:text-[var(--accent)] hover:underline cursor-pointer"
      title="Werte in den Nachschlagetabellen bearbeiten"
      onMouseDown={(e) => e.preventDefault()}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        openLookupTables(type);
      }}
    >
      {children}
    </button>
  );
}

/** Kontaktname als Link zum Kontakt (Übersichtskacheln, Listen), 14.12.2026 */
export function ContactLink({ id, children, className }: { id: string | null | undefined; children: ReactNode; className?: string }) {
  if (!id || !children) return <span className={className}>{children}</span>;
  return (
    <a
      href={href(`contacts/${id}`, 'start')}
      className={`hover:text-[var(--accent)] hover:underline ${className ?? ''}`}
      onClick={(e) => e.stopPropagation()}
      data-testid="contact-link"
    >
      {children}
    </a>
  );
}
