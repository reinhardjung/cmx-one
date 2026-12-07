import { contactListName, type Article, type Contact, type CustomFieldDefinition, type CustomFieldValue, type LookupType, type Project, countryName, currenciesFor, currencyLabel, selectedCountries, type CountryModule, SECRET_FIELD_PERMISSION } from '@cmx/contracts';
import { ArrowUpRight, DateField, Checkbox, CreatableSelect, Users, FormGrid, NumberField, SectionCard, SelectField, TextArea, TextField, todayIso, nowTime, StickyNote, type PendingValue } from '@cmx/core';
import { useEffect, useState, type ReactNode } from 'react';
import { useApp, useCan, useLookups } from '../../app/context';
import { href } from '../../app/router';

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
}: {
  /** Altversion Inventar: nur Werte dieser Kategorie (und solche ohne Kategorie) anbieten. */
  parentId?: string | null;
  label: ReactNode;
  type: LookupType;
  value: string | string[] | null;
  onChange: (v: string | string[] | null) => void;
  multiple?: boolean;
  pending: PendingValue[];
  setPending: (p: PendingValue[]) => void;
  disabled?: boolean;
  testId?: string;
}) {
  const active = useLookups(type);
  const { lookups } = useApp();
  // Deaktivierte Werte bleiben in bestehenden Datensätzen sichtbar, sind aber nicht neu wählbar
  const chosen = new Set(Array.isArray(value) ? value : value ? [value] : []);
  const inCategory = (id: string) => {
    if (parentId === undefined) return true;
    const p = lookups.find((l) => l.id === id)?.parentId ?? null;
    return !p || p === parentId || chosen.has(id);
  };
  const options = [...active.filter((o) => inCategory(o.id)), ...lookups.filter((l) => l.type === type && !l.active && chosen.has(l.id)).map((l) => ({ id: l.id, label: `${l.label} (inaktiv)` }))];
  const can = useCan();
  return (
    <div className="contents" data-lookup-type={type}>
    <CreatableSelect
      label={label}
      type={type}
      options={options}
      pending={pending}
      onPendingChange={setPending}
      multiple={multiple}
      value={value}
      onChange={onChange}
      canCreate={can('lookups.write') && !disabled}
      isDisabled={disabled}
      placeholder={multiple ? '' : 'Bitte wählen'}
      data-testid={testId}
    />
    </div>
  );
}

/** Verantwortlicher (R14): Standard = angemeldeter Benutzer bei neuen Datensätzen (setzt der Aufrufer im leeren Entwurf). */
export function UserField({ label = 'Verantwortlicher', value, onChange, disabled }: { label?: string; value: string | null; onChange: (v: string | null) => void; disabled?: boolean }) {
  const { users } = useApp();
  return <SelectField label={label} value={value} onChange={onChange} isDisabled={disabled} options={users.map((u) => ({ value: u.id, label: u.displayName }))} data-testid="field-responsible" />;
}

let contactCache: { at: number; items: Contact[] } | null = null;
/** Nach dem Speichern von Kontakten aufrufen, damit Auswahlfelder und Briefkopf (Logo) den neuen Stand laden. */
export const invalidateContactCache = () => {
  contactCache = null;
};
export function useContactOptions(filter?: (c: Contact) => boolean) {
  const { api } = useApp();
  const [items, setItems] = useState<Contact[]>(contactCache?.items ?? []);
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

export function ContactField({ label = 'Kontakt', value, onChange, filter, disabled, testId }: { label?: string; value: string | null; onChange: (v: string | null) => void; filter?: (c: Contact) => boolean; disabled?: boolean; testId?: string }) {
  const opts = useContactOptions(filter);
  return <SelectField label={label} value={value} onChange={onChange} options={opts} isDisabled={disabled} data-testid={testId} />;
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
export function ArticleField({ label = 'Artikel', value, onChange, disabled, testId }: { label?: string; value: string | null; onChange: (v: string | null, a: Article | null) => void; disabled?: boolean; testId?: string }) {
  const items = useArticles();
  const opts = items.filter((a) => a.active || a.id === value).map((a) => ({ value: a.id, label: a.number ? `${a.number} · ${a.title}` : a.title }));
  return <SelectField label={label} placeholder="Kein Artikel" value={value} onChange={(v) => onChange(v, items.find((a) => a.id === v) ?? null)} options={opts} isDisabled={disabled} data-testid={testId} />;
}

export function useProjects() {
  const { api } = useApp();
  const [items, setItems] = useState<Project[]>([]);
  useEffect(() => {
    api.projects.list({ page: 1, pageSize: 500 }).then((r) => setItems(r.items), () => setItems([]));
  }, [api]);
  return items;
}

export function ProjectField({ label = 'Projekt', value, onChange, disabled, testId = 'field-project' }: { label?: string; value: string | null; onChange: (v: string | null) => void; disabled?: boolean; testId?: string }) {
  const projects = useProjects();
  return <SelectField label={label} value={value} onChange={onChange} isDisabled={disabled} options={projects.map((p) => ({ value: p.id, label: p.name }))} data-testid={testId} />;
}

/** Datumsfeld mit Schnellaktion „heute“ (Referenz Tätigkeiten/Konditionen). */
export function DateWithToday({ label, value, onChange, disabled, error }: { label: string; value: string | null; onChange: (v: string | null) => void; disabled?: boolean; error?: string }) {
  return (
    <DateField
      label={label}
      value={value ?? ''}
      onChange={(v) => onChange(v || null)}
      disabled={disabled}
      error={error}
      labelAction={
        disabled ? undefined : (
          <button type="button" className="text-xs text-[var(--accent)] hover:underline mb-1.5" onClick={() => onChange(todayIso())}>
            heute
          </button>
        )
      }
    />
  );
}

export function TimeWithNow({ label, value, onChange, disabled }: { label: string; value: string; onChange: (v: string) => void; disabled?: boolean }) {
  return (
    <TextField
      label={label}
      type="time"
      value={value}
      onChange={onChange}
      disabled={disabled}
      labelAction={
        disabled ? undefined : (
          <button type="button" className="text-xs text-[var(--accent)] hover:underline mb-1.5" onClick={() => onChange(nowTime())}>
            jetzt
          </button>
        )
      }
    />
  );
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
export function useCurrencyOptions(module: CountryModule, keep: string | null | undefined) {
  const { settings } = useApp();
  const cur = currenciesFor(selectedCountries(settings.moduleCountries, module));
  return [...cur, ...(keep && !cur.includes(keep) ? [keep] : [])].map((c) => ({ value: c, label: cur.includes(c) ? currencyLabel(c) : `${currencyLabel(c)} (nicht in Auswahl)` }));
}

/** Altversion „geschützter Wert“: verdeckt angezeigt, nur mit Berechtigung sichtbar und änderbar. */
function SecretField({ label, value, redacted, onChange, disabled }: { label: string; value: string; redacted: boolean; onChange: (v: string) => void; disabled?: boolean }) {
  const [show, setShow] = useState(false);
  if (redacted)
    return (
      <div data-testid="cf-secret-redacted">
        <TextField label={label} value="••••••••" onChange={() => undefined} readOnly disabled />
        <p className="mt-1 text-xs text-[var(--muted)]">Geschützter Wert – nur für die Administration sichtbar.</p>
      </div>
    );
  return (
    <div className="relative" data-testid="cf-secret">
      <TextField label={label} type={show ? 'text' : 'password'} value={value} onChange={onChange} disabled={disabled} autoComplete="off" />
      <button type="button" className="absolute right-2 bottom-2 text-xs text-[var(--accent)]" onClick={() => setShow((x) => !x)} aria-pressed={show}>
        {show ? 'Verbergen' : 'Anzeigen'}
      </button>
    </div>
  );
}

/** Tags als kommagetrennte Eingabe (Original 1.17.39: Server, Instanzen); Leere entfernt der Server. */
export function TagsField({ value, onChange, disabled, testId }: { value: string[] | undefined; onChange: (v: string[]) => void; disabled?: boolean; testId?: string }) {
  return <TextField label="Tags" value={(value ?? []).join(', ')} onChange={(v) => onChange(v.split(',').map((x) => x.trimStart()))} onBlur={() => onChange((value ?? []).map((x) => x.trim()).filter(Boolean))} disabled={disabled} hint="Mehrere Tags mit Komma trennen." data-testid={testId} />;
}

/** Original 1.17.39 (ObjectForm): aufklappbar „Beteiligte und Pocket-ID-Gruppen“ – Gruppen nur als Hinweis, Rechte über Freigaben. */
export function ParticipantsBox({ participantIds, responsibleGroups, onChange, disabled, error }: { participantIds: string[] | undefined; responsibleGroups: string[] | undefined; onChange: (v: { participantIds?: string[]; responsibleGroups?: string[] }) => void; disabled?: boolean; error?: string }) {
  const { users } = useApp();
  const ids = participantIds ?? [];
  const groups = responsibleGroups ?? [];
  return (
    <details className="mt-4 rounded-xl border border-[var(--border)] px-4 py-3" open={ids.length > 0 || groups.length > 0} data-testid="project-participants">
      <summary className="cursor-pointer text-sm font-semibold">Beteiligte und Pocket-ID-Gruppen</summary>
      <div className="mt-3 grid gap-4 md:grid-cols-2">
        <fieldset>
          <legend className="text-sm font-medium mb-1">Beteiligte Benutzer</legend>
          <div className="grid gap-1">
            {users.map((u) => (
              <Checkbox key={u.id} label={u.displayName} checked={ids.includes(u.id)} isDisabled={disabled} onChange={(v) => onChange({ participantIds: v ? [...ids, u.id] : ids.filter((x) => x !== u.id) })} />
            ))}
          </div>
          <p className="text-xs text-[var(--muted)] mt-1">Mehrfachauswahl möglich.</p>
        </fieldset>
        <TextArea
          label="Zuständige Pocket-ID-Gruppen"
          rows={3}
          value={groups.join('\n')}
          onChange={(v) => onChange({ responsibleGroups: v.split('\n').filter((x, i, a) => x.trim() || i === a.length - 1) })}
          onBlur={() => onChange({ responsibleGroups: groups.map((x) => x.trim()).filter(Boolean) })}
          error={error}
          disabled={disabled}
          hint="Ein exakter Gruppenname pro Zeile. Zugriffsrechte separat unter Freigaben vergeben."
          data-testid="field-responsible-groups"
        />
      </div>
    </details>
  );
}
