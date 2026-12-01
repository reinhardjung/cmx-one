import { ADDRESS_DIRECTORY_TEXT, ROUTE_PROVIDER_TEXT, ROUTE_PROVIDERS, type AddressDirectory, type MapSettings, type RouteProvider } from '@cmx/contracts';
import { Button, MapPin, notify, RefreshCw, SelectField, StatusChip, SwitchField, useFormat } from '@cmx/core';
import { useEffect, useState } from 'react';
import { useApp } from '../app/context';
import { errorMessage } from '../app/hooks';

const TONE = { empty: 'neutral', importing: 'warning', ready: 'success', failed: 'danger' } as const;
const num = (n: number) => n.toLocaleString('de-CH');

/** 1.4/1.5 Karte und Adresssuche: Kartenvorschau, Routenplaner, amtliches Adressverzeichnis (Administration) */
export function MapSettingsPanel({ manage }: { manage: boolean }) {
  const { api } = useApp();
  const fmt = useFormat();
  const [saved, setSaved] = useState<MapSettings | null>(null);
  const [dir, setDir] = useState<AddressDirectory | null>(null);
  const [busy, setBusy] = useState(false);
  const [starting, setStarting] = useState(false);

  useEffect(() => {
    api.geo.settings().then(setSaved, (e) => notify.error('Karteneinstellungen nicht geladen', errorMessage(e)));
    api.geo.directory().then(setDir, () => setDir(null));
  }, [api]);

  // Während der Aktualisierung den Fortschritt nachladen
  const importing = dir?.state === 'importing';
  useEffect(() => {
    if (!importing) return;
    const t = setInterval(
      () =>
        api.geo.directory().then((d) => {
          setDir(d);
          if (d.state !== 'importing') window.dispatchEvent(new Event('cmx:geo-changed'));
        }, () => undefined),
      3000,
    );
    return () => clearInterval(t);
  }, [api, importing]);

  if (!saved) return null;
  const save = async (next: MapSettings) => {
    setBusy(true);
    try {
      setSaved(await api.geo.saveSettings(next));
      window.dispatchEvent(new Event('cmx:geo-changed'));
      notify.success('Karteneinstellungen gespeichert');
    } catch (e) {
      notify.error('Nicht gespeichert', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const runImport = async () => {
    setStarting(true);
    try {
      const d = await api.geo.importDirectory();
      setDir(d);
      if (d.state !== 'importing') window.dispatchEvent(new Event('cmx:geo-changed'));
      if (d.state === 'failed' || (d.error && d.failedAt && d.state !== 'importing')) notify.error('Adressverzeichnis nicht aktualisiert', d.error ?? '');
      else notify.success(d.state === 'importing' ? 'Aktualisierung gestartet' : 'Adressverzeichnis aktualisiert');
    } catch (e) {
      notify.error('Aktualisierung nicht gestartet', errorMessage(e));
    } finally {
      setStarting(false);
    }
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
            {dir.state === 'importing'
              ? `Seit ${fmt.dateTime(dir.startedAt)} · ${num(dir.progress)} Adressen gelesen${dir.rows ? ` · bis zum Abschluss gilt der bisherige Stand (${num(dir.rows)} Adressen)` : ''}`
              : dir.importedAt
                ? `${num(dir.rows)} Adressen · Stand der Daten ${fmt.date(dir.sourceModified ?? dir.importedAt)} · aktualisiert ${fmt.dateTime(dir.importedAt)}`
                : 'Noch keine Adressen geladen – die Strassensuche ist erst nach der ersten Aktualisierung verfügbar.'}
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
            <Button size="sm" icon={RefreshCw} onPress={runImport} isPending={starting} isDisabled={importing} data-testid="address-directory-import">
              Jetzt aktualisieren
            </Button>
          ) : null}
        </div>
      </div>
      <p className="text-xs text-[var(--muted)]">
        Die Strassensuche verwendet das amtliche Gebäudeadressverzeichnis von swisstopo, das der CMX-Server herunterlädt und lokal speichert – Suchanfragen verlassen den
        Server nicht. Die Kartenvorschau (Landeskarte swisstopo) holt der CMX-Server und hält sie zwischengespeichert; übermittelt wird nur der Kartenausschnitt. Ein Klick auf
        die Karte öffnet die Route im gewählten Routenplaner in einem neuen Tab; dabei erhält dieser Dienst die Zieladresse als Koordinaten.
      </p>
    </section>
  );
}
