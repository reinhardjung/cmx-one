import {
  regionNumber,
  ADDRESS_DIRECTORY_TEXT,
  countryName,
  normalizeLookupLabel,
  OSM_COUNTRY_CODES,
  ROUTE_PROVIDER_TEXT,
  ROUTE_PROVIDERS,
  type AddressDirectory,
  type MapSettings,
  type RouteProvider,
} from '@cmx/contracts';
import { Button, IconButton, MapPin, notify, Plus, RefreshCw, Search, SelectField, StatusChip, SwitchField, Trash2, useFormat } from '@cmx/core';
import { useEffect, useState } from 'react';
import { useApp } from '../app/context';
import { errorMessage } from '../app/hooks';

const TONE = { empty: 'neutral', importing: 'warning', ready: 'success', failed: 'danger' } as const;
const num = (n: number) => regionNumber(n);

/** Stand eines Verzeichnisses in einer Zeile */
function directoryText(d: AddressDirectory, fmt: ReturnType<typeof useFormat>) {
  return d.state === 'importing'
    ? `Seit ${fmt.dateTime(d.startedAt)} · ${num(d.progress)} Adressen gelesen${d.rows ? ` · bis zum Abschluss gilt der bisherige Stand (${num(d.rows)} Adressen)` : ''}`
    : d.importedAt
      ? `${num(d.rows)} Adressen · Stand der Daten ${fmt.date(d.sourceModified ?? d.importedAt)} · aktualisiert ${fmt.dateTime(d.importedAt)}`
      : 'Noch keine Adressen geladen – die Strassensuche ist erst nach der ersten Aktualisierung verfügbar.';
}

/**
 * 1.4/1.5 Karte und Adresssuche: Kartenvorschau, Routenplaner, amtliches Adressverzeichnis (Administration).
 * Weitere Länder (17.12.2026): Standard nur Schweiz; gewählte Länder lädt der Server aus OpenStreetMap, Entfernen löscht ihre Adressen.
 */
export function MapSettingsPanel({ manage }: { manage: boolean }) {
  const { api } = useApp();
  const fmt = useFormat();
  const [saved, setSaved] = useState<MapSettings | null>(null);
  const [dirs, setDirs] = useState<AddressDirectory[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [starting, setStarting] = useState<string | null>(null);
  const [search, setSearch] = useState('');

  useEffect(() => {
    api.geo.settings().then(setSaved, (e) => notify.error('Karteneinstellungen nicht geladen', errorMessage(e)));
    api.geo.directories().then(setDirs, () => setDirs(null));
  }, [api]);

  // Während einer Aktualisierung den Fortschritt nachladen
  const importing = !!dirs?.some((d) => d.state === 'importing');
  useEffect(() => {
    if (!importing) return;
    const t = setInterval(
      () =>
        api.geo.directories().then((d) => {
          setDirs(d);
          if (!d.some((x) => x.state === 'importing')) window.dispatchEvent(new Event('cmx:geo-changed'));
        }, () => undefined),
      3000,
    );
    return () => clearInterval(t);
  }, [api, importing]);

  if (!saved) return null;
  const dir = dirs?.find((d) => d.country === 'CH') ?? null;
  const save = async (next: MapSettings, ok = 'Karteneinstellungen gespeichert') => {
    setBusy(true);
    try {
      setSaved(await api.geo.saveSettings(next));
      setDirs(await api.geo.directories().catch(() => dirs));
      window.dispatchEvent(new Event('cmx:geo-changed'));
      notify.success(ok);
    } catch (e) {
      notify.error('Nicht gespeichert', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const runImport = async (country = 'CH') => {
    setStarting(country);
    try {
      const d = await api.geo.importDirectory(country === 'CH' ? undefined : country);
      setDirs((all) => (all ? all.map((x) => (x.country === country ? d : x)) : all));
      if (d.state !== 'importing') window.dispatchEvent(new Event('cmx:geo-changed'));
      if (d.state === 'failed' || (d.error && d.failedAt && d.state !== 'importing')) notify.error('Adressverzeichnis nicht aktualisiert', d.error ?? '');
      else notify.success(d.state === 'importing' ? 'Aktualisierung gestartet' : 'Adressverzeichnis aktualisiert');
    } catch (e) {
      notify.error('Aktualisierung nicht gestartet', errorMessage(e));
    } finally {
      setStarting(null);
    }
  };
  const needle = normalizeLookupLabel(search);
  const hits = needle
    ? OSM_COUNTRY_CODES.filter((c) => !saved.countries.includes(c) && (normalizeLookupLabel(countryName(c)).includes(needle) || c.toLowerCase() === needle)).slice(0, 8)
    : [];
  const add = (code: string) => {
    setSearch('');
    void save({ ...saved, countries: [...saved.countries, code] }, `${countryName(code)} hinzugefügt – Adressen werden geladen`);
  };

  return (
    <section className="space-y-3" data-testid="map-settings">
      <h3 className="font-semibold flex items-center gap-2">
        <MapPin size={18} className="text-[var(--accent)]" aria-hidden /> Karte und Adresssuche
      </h3>
      <div className="flex flex-wrap items-end gap-x-6 gap-y-3 text-sm">
        <SwitchField label="Kartenvorschau bei Adressen" checked={saved.enabled} onChange={(v) => void save({ ...saved, enabled: v })} isDisabled={!manage || busy} />
        <div className="w-56">
          <SelectField<RouteProvider>
            label="Routenplaner"
            value={saved.routeProvider}
            onChange={(v) => v && v !== saved.routeProvider && void save({ ...saved, routeProvider: v })}
            options={ROUTE_PROVIDERS.map((p) => ({ value: p, label: ROUTE_PROVIDER_TEXT[p] }))}
            isDisabled={!manage || busy}
            data-testid="map-route-provider"
          />
        </div>
      </div>
      <div className="rounded-xl border border-[var(--border)] p-3 space-y-2" data-testid="address-directory">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="font-medium">Amtliches Gebäudeadressverzeichnis der Schweiz</span>
          {dir ? (
            <StatusChip tone={TONE[dir.state]} dot>
              {ADDRESS_DIRECTORY_TEXT[dir.state]}
            </StatusChip>
          ) : null}
        </div>
        {dir ? (
          <p className="text-xs text-[var(--muted)]" data-testid="address-directory-info">
            {directoryText(dir, fmt)}
          </p>
        ) : null}
        {dir?.error && dir.state !== 'importing' ? (
          <p className="text-xs text-[var(--danger)]" role="alert">
            Letzte Aktualisierung fehlgeschlagen ({fmt.dateTime(dir.failedAt)}): {dir.error}
            {dir.importedAt ? ' – der bisherige Stand bleibt in Gebrauch.' : ''}
          </p>
        ) : null}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <SwitchField label="Monatlich automatisch aktualisieren" checked={saved.autoUpdate} onChange={(v) => void save({ ...saved, autoUpdate: v })} isDisabled={!manage || busy} />
          {manage ? (
            <Button size="sm" icon={RefreshCw} onPress={() => void runImport()} isPending={starting === 'CH'} isDisabled={dir?.state === 'importing'} data-testid="address-directory-import">
              Jetzt aktualisieren
            </Button>
          ) : null}
        </div>
      </div>
      <div className="rounded-xl border border-[var(--border)] p-3 space-y-2" data-testid="address-countries">
        <div className="flex flex-wrap items-baseline gap-2 text-sm">
          <span className="font-medium">Weitere Länder (OpenStreetMap)</span>
          <span className="text-xs text-[var(--muted)]">{saved.countries.length ? `${saved.countries.length} ${saved.countries.length === 1 ? 'Land' : 'Länder'}` : 'Nur Schweiz'}</span>
        </div>
        {manage ? (
          <div className="relative max-w-sm">
            <label className="h-9 flex items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--surface-secondary)] px-3.5 text-[var(--muted)] focus-within:border-[var(--accent)]">
              <Search size={15} aria-hidden />
              <input
                type="search"
                className="flex-1 bg-transparent outline-none text-[var(--foreground)] text-sm"
                placeholder="Land hinzufügen …"
                aria-label="Land für die Adresssuche hinzufügen"
                value={search}
                disabled={busy}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && hits[0]) add(hits[0]);
                  if (e.key === 'Escape' && search) {
                    e.stopPropagation();
                    setSearch('');
                  }
                }}
                data-testid="address-country-search"
              />
            </label>
            {needle ? (
              <ul className="mt-1 rounded-xl border border-[var(--border)] divide-y divide-[var(--separator)] overflow-hidden bg-[var(--surface)]" data-testid="address-country-hits">
                {hits.length ? (
                  hits.map((c) => (
                    <li key={c}>
                      <button type="button" className="w-full flex items-center gap-2 px-3 py-2 text-sm text-left hover:bg-[var(--default)]" disabled={busy} onClick={() => add(c)}>
                        <Plus size={14} aria-hidden />
                        <span className="flex-1">{countryName(c)}</span>
                        <span className="text-xs text-[var(--muted)]">{c}</span>
                      </button>
                    </li>
                  ))
                ) : (
                  <li className="px-3 py-2 text-sm text-[var(--muted)]">Für dieses Land gibt es keinen Adressauszug.</li>
                )}
              </ul>
            ) : null}
          </div>
        ) : null}
        {saved.countries.length ? (
          <ul className="divide-y divide-[var(--separator)]" data-testid="address-country-list">
            {saved.countries.map((code) => {
              const d = dirs?.find((x) => x.country === code);
              return (
                <li key={code} className="flex items-center gap-2 py-1.5" data-testid="address-country-row">
                  <span className="w-8 text-xs font-semibold text-[var(--muted)]">{code}</span>
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-2 text-sm">
                      {countryName(code)}
                      {d ? (
                        <StatusChip tone={TONE[d.state]} dot>
                          {ADDRESS_DIRECTORY_TEXT[d.state]}
                        </StatusChip>
                      ) : null}
                    </span>
                    {d ? <span className="block text-xs text-[var(--muted)]">{directoryText(d, fmt)}</span> : null}
                    {d?.error && d.state !== 'importing' ? (
                      <span className="block text-xs text-[var(--danger)]" role="alert">
                        Letzte Aktualisierung fehlgeschlagen ({fmt.dateTime(d.failedAt)}): {d.error}
                      </span>
                    ) : null}
                  </span>
                  {manage ? (
                    <>
                      <IconButton
                        icon={RefreshCw}
                        size="sm"
                        variant="ghost"
                        label={`Adressen ${countryName(code)} jetzt aktualisieren`}
                        isDisabled={busy || starting === code || d?.state === 'importing'}
                        onPress={() => void runImport(code)}
                      />
                      <IconButton
                        icon={Trash2}
                        size="sm"
                        variant="ghost"
                        label={`${countryName(code)} entfernen (Adressen werden gelöscht)`}
                        isDisabled={busy}
                        onPress={() => void save({ ...saved, countries: saved.countries.filter((c) => c !== code) }, `${countryName(code)} entfernt`)}
                      />
                    </>
                  ) : null}
                </li>
              );
            })}
          </ul>
        ) : null}
      </div>
      <p className="text-xs text-[var(--muted)]">
        Die Strassensuche verwendet das amtliche Gebäudeadressverzeichnis von swisstopo, das der CMX-Server herunterlädt und lokal speichert – Suchanfragen verlassen den
        Server nicht. Die Kartenvorschau (Landeskarte swisstopo) holt der CMX-Server und hält sie zwischengespeichert; übermittelt wird nur der Kartenausschnitt. Ein Klick auf
        die Karte öffnet die Route im gewählten Routenplaner in einem neuen Tab; dabei erhält dieser Dienst die Zieladresse als Koordinaten. Für weitere Länder lädt der
        CMX-Server die Adressen aus OpenStreetMap (Datenauszug von GraphHopper, für Deutschland rund 2,4 GB Download) und speichert sie ebenfalls lokal; die Karte kommt
        dort von OpenStreetMap, ebenfalls über den CMX-Server.
      </p>
    </section>
  );
}
