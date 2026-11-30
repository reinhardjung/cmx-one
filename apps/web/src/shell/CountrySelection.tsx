import { COUNTRY_CATALOG, COUNTRY_MODULES, countryName, currenciesFor, currencyLabel, normalizeLookupLabel, selectedCountries, type CountryModule } from '@cmx/contracts';
import { ArrowDown, ArrowUp, IconButton, notify, Plus, Search, StatusChip, Trash2 } from '@cmx/core';
import { useState } from 'react';
import { useApp, useCan } from '../app/context';
import { errorMessage } from '../app/hooks';

/**
 * Länderauswahl je Fachbereich (Altversion „Nachschlagetabellen → Länder“): Länder aus dem ISO-Verzeichnis hinzufügen,
 * entfernen und ordnen. Die Währungen ergeben sich aus den Ländern. Entfernen ändert nur die Auswahl –
 * bestehende Adressen, Artikel und Belege behalten ihre Codes.
 */
export function CountrySelection({ module }: { module: CountryModule }) {
  const { settings, updateSettings } = useApp();
  const can = useCan();
  const write = can('lookups.write');
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const selected = selectedCountries(settings.moduleCountries, module);
  const currencies = currenciesFor(selected);
  const needle = normalizeLookupLabel(search);
  const hits = needle
    ? COUNTRY_CATALOG.filter((c) => !selected.includes(c.code) && (normalizeLookupLabel(c.name).includes(needle) || c.code.toLowerCase() === needle)).slice(0, 8)
    : [];

  const save = async (next: string[], ok: string) => {
    setBusy(true);
    try {
      await updateSettings({ moduleCountries: { ...settings.moduleCountries, [module]: next } });
      notify.success(ok);
    } catch (e) {
      notify.error('Länderauswahl nicht gespeichert', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const move = (i: number, dir: -1 | 1) => {
    const next = [...selected];
    [next[i], next[i + dir]] = [next[i + dir]!, next[i]!];
    void save(next, 'Reihenfolge gespeichert');
  };

  return (
    <section className="md:pl-5 min-w-0 flex flex-col gap-3" aria-label={`Länder ${COUNTRY_MODULES[module]}`} data-testid="country-selection">
      <div className="flex items-baseline gap-2 flex-wrap">
        <h3 className="text-lg font-semibold">Länder – {COUNTRY_MODULES[module]}</h3>
        <span className="text-sm text-[var(--muted)]">{selected.length === 1 ? '1 Land' : `${selected.length} Länder`}</span>
      </div>
      <p className="text-sm text-[var(--muted)]">
        Diese Länder stehen in {COUNTRY_MODULES[module]} zur Auswahl{module === 'contacts' ? ' (Adressen)' : ''}. Die Währungen folgen den Ländern; Entfernen ändert bestehende Einträge nicht.
      </p>
      <div className="flex flex-wrap gap-1.5" data-testid="country-currencies" aria-label="Währungen">
        {currencies.map((c) => (
          <StatusChip key={c} tone="neutral">
            {currencyLabel(c)}
          </StatusChip>
        ))}
      </div>
      {write ? (
        <div className="relative max-w-sm">
          <label className="h-10 flex items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--surface-secondary)] px-3.5 text-[var(--muted)] focus-within:border-[var(--accent)]">
            <Search size={16} aria-hidden />
            <input
              type="search"
              className="flex-1 bg-transparent outline-none text-[var(--foreground)] text-sm"
              placeholder="Land hinzufügen …"
              aria-label="Land suchen und hinzufügen"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && hits[0]) {
                  void save([...selected, hits[0].code], `${hits[0].name} hinzugefügt`);
                  setSearch('');
                }
                if (e.key === 'Escape' && search) {
                  e.stopPropagation();
                  setSearch('');
                }
              }}
              data-testid="country-search"
            />
          </label>
          {needle ? (
            <ul className="mt-1 rounded-xl border border-[var(--border)] divide-y divide-[var(--separator)] overflow-hidden bg-[var(--surface)]" data-testid="country-hits">
              {hits.length ? (
                hits.map((c) => (
                  <li key={c.code}>
                    <button
                      type="button"
                      className="w-full flex items-center gap-2 px-3 py-2 text-sm text-left hover:bg-[var(--default)]"
                      disabled={busy}
                      onClick={() => {
                        void save([...selected, c.code], `${c.name} hinzugefügt`);
                        setSearch('');
                      }}
                    >
                      <Plus size={14} aria-hidden />
                      <span className="flex-1">{c.name}</span>
                      <span className="text-xs text-[var(--muted)]">
                        {c.code} · {c.currencies.join(', ') || 'ohne Währung'}
                      </span>
                    </button>
                  </li>
                ))
              ) : (
                <li className="px-3 py-2 text-sm text-[var(--muted)]">Kein weiteres Land passt zur Suche.</li>
              )}
            </ul>
          ) : null}
        </div>
      ) : (
        <p className="text-sm text-[var(--muted)]">Du kannst die Auswahl ansehen, aber nicht verändern.</p>
      )}
      <ul className="rounded-xl border border-[var(--border)] divide-y divide-[var(--separator)] overflow-hidden" data-testid="country-list">
        {selected.map((code, i) => (
          <li key={code} className="flex items-center gap-2 px-3 min-h-11 py-1" data-testid="country-row">
            {write ? (
              <span className="inline-flex flex-col -my-1">
                <IconButton icon={ArrowUp} label={`${countryName(code)} nach oben`} size="sm" variant="ghost" isDisabled={busy || i === 0} onPress={() => move(i, -1)} tooltip={false} />
                <IconButton icon={ArrowDown} label={`${countryName(code)} nach unten`} size="sm" variant="ghost" isDisabled={busy || i === selected.length - 1} onPress={() => move(i, 1)} tooltip={false} />
              </span>
            ) : null}
            <span className="w-8 text-xs font-semibold text-[var(--muted)]">{code}</span>
            <span className="flex-1 text-sm">{countryName(code)}</span>
            <span className="text-xs text-[var(--muted)]">{COUNTRY_CATALOG.find((c) => c.code === code)?.currencies.join(', ')}</span>
            {write ? (
              <IconButton
                icon={Trash2}
                size="sm"
                label={selected.length === 1 ? 'Mindestens ein Land muss ausgewählt bleiben' : `${countryName(code)} aus der Auswahl entfernen`}
                isDisabled={busy || selected.length === 1}
                onPress={() => void save(selected.filter((c) => c !== code), `${countryName(code)} entfernt`)}
              />
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
