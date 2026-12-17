import {
  addressLocatable,
  addressPoint,
  MAP_ZOOM,
  mapSourceFor,
  ROUTE_PROVIDER_TEXT,
  routeUrl,
  TILE_SIZE,
  tileXY,
  type Address,
  type AddressDirectory,
  type AddressSuggestion,
  type CmxApi,
  type GeoPoint,
  type MapSettings,
} from '@cmx/contracts';
import { cx, MapPin, Navigation, TextField } from '@cmx/core';
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { useApp } from '../../app/context';

/* ------------------------------------------------------------------------------- Einstellungen + Verzeichnisstatus */
type GeoInfo = { settings: MapSettings; directories: AddressDirectory[] };
const infoCache = new WeakMap<CmxApi, Promise<GeoInfo>>();
const loadInfo = (api: CmxApi) => {
  let p = infoCache.get(api);
  if (!p) {
    p = Promise.all([api.geo.settings(), api.geo.directories().catch(() => [])]).then(([settings, directories]) => ({ settings, directories }));
    p.catch(() => infoCache.delete(api));
    infoCache.set(api, p);
  }
  return p;
};

/** Länder mit geladenem Adressverzeichnis (Strassensuche und Kartenpunkt) */
export const lookupCountries = (info: GeoInfo | null): string[] => (info?.directories ?? []).filter((d) => d.rows > 0).map((d) => d.country);
const directoryOf = (info: GeoInfo | null, country: string) => info?.directories.find((d) => d.country === country) ?? null;

/** Karteneinstellungen und Stand der Adressverzeichnisse (einmal je Sitzung; „cmx:geo-changed“ lädt neu) */
export function useGeoInfo(): GeoInfo | null {
  const { api } = useApp();
  const [info, setInfo] = useState<GeoInfo | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () => loadInfo(api).then((v) => alive && setInfo(v), () => alive && setInfo(null));
    void load();
    const changed = () => {
      infoCache.delete(api);
      void load();
    };
    window.addEventListener('cmx:geo-changed', changed);
    return () => {
      alive = false;
      window.removeEventListener('cmx:geo-changed', changed);
    };
  }, [api]);
  return info;
}

/* ------------------------------------------------------------------------------- Strassensuche */
/**
 * Altversion „Strasse“ mit Adresssuche: Vorschläge aus dem Adressverzeichnis des Landes (Schweiz amtlich, weitere Länder
 * OpenStreetMap) ab drei Zeichen.
 * Erst die ausdrückliche Auswahl überträgt Strasse, Hausnummer, PLZ, Ort, Kanton und Kartenpunkt; freie Eingabe bleibt möglich.
 */
export function AddressStreetField({ address, ro, lookup, onChange, onSelect }: { address: Address; ro: boolean; lookup: boolean; onChange: (street: string) => void; onSelect: (s: AddressSuggestion) => void }) {
  const { api } = useApp();
  const listId = useId();
  const [typed, setTyped] = useState(false);
  const [items, setItems] = useState<AddressSuggestion[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [loading, setLoading] = useState(false);
  const [hint, setHint] = useState('');
  const seq = useRef(0);
  const street = address.street;
  const country = address.countryCode;
  // Ohne Ziffer in der Strasse wird die Hausnummer mitgesucht (wie Altversion)
  const query = [street.trim(), /\p{N}/u.test(street) ? '' : address.houseNumber.trim()].filter(Boolean).join(' ');

  useEffect(() => {
    const n = ++seq.current;
    if (!lookup || ro || !typed || Array.from(street.trim()).length < 3) {
      setItems([]);
      setOpen(false);
      setLoading(false);
      setHint('');
      return;
    }
    setLoading(true);
    const t = setTimeout(() => {
      api.geo.searchAddresses(query, country).then(
        (r) => {
          if (n !== seq.current) return;
          setItems(r);
          setActive(r.length ? 0 : -1);
          setOpen(r.length > 0);
          setHint(r.length ? '' : 'Keine passende Adresse gefunden. Bitte Strasse, Hausnummer oder Ort ergänzen.');
          setLoading(false);
        },
        (e: Error) => {
          if (n !== seq.current) return;
          setItems([]);
          setOpen(false);
          setHint(e.message || 'Die Adresssuche ist momentan nicht verfügbar.');
          setLoading(false);
        },
      );
    }, 200);
    return () => clearTimeout(t);
  }, [api, lookup, ro, typed, street, query, country]);

  const choose = (s: AddressSuggestion) => {
    seq.current++;
    setTyped(false);
    setOpen(false);
    setItems([]);
    setHint('');
    setLoading(false);
    onSelect(s);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'ArrowDown' && items.length) {
      e.preventDefault();
      setOpen(true);
      setActive((i) => (i + 1) % items.length);
    } else if (e.key === 'ArrowUp' && items.length) {
      e.preventDefault();
      setOpen(true);
      setActive((i) => (i <= 0 ? items.length - 1 : i - 1));
    } else if (e.key === 'Enter' && open && items[active]) {
      e.preventDefault();
      choose(items[active]!);
    } else if (e.key === 'Escape' && open) {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
    }
  };

  if (!lookup || ro) return <TextField label="Strasse" value={street} onChange={onChange} disabled={ro} data-testid="addr-street" />;
  return (
    <div className="relative" onBlur={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && (setOpen(false), setTyped(false))}>
      <TextField
        label="Strasse"
        value={street}
        onChange={(v) => {
          setTyped(true);
          onChange(v);
        }}
        hint={loading ? 'Adresse wird gesucht …' : hint || undefined}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={open && active >= 0 ? `${listId}-${active}` : undefined}
        autoComplete="off"
        onKeyDown={onKeyDown}
        data-testid="addr-street"
      />
      {open ? (
        <ul
          id={listId}
          role="listbox"
          aria-label="Adressvorschläge"
          className="absolute z-30 left-0 right-0 mt-1 max-h-72 overflow-auto rounded-xl border border-[var(--border)] bg-[var(--overlay,var(--surface))] shadow-lg py-1 cmx-scrollbar-thin md:min-w-[22rem]"
          data-testid="addr-suggestions"
        >
          {items.map((s, i) => (
            <li
              key={s.id}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              tabIndex={-1}
              className={cx('px-3 py-1.5 text-sm cursor-pointer flex items-baseline gap-2', i === active ? 'bg-[var(--cmx-nav-active)]' : 'hover:bg-[var(--default)]')}
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => setActive(i)}
              onClick={() => choose(s)}
              data-testid="addr-suggestion"
            >
              <MapPin size={13} className="text-[var(--muted)] shrink-0 self-center" aria-hidden />
              <span className="truncate">{s.label}</span>
              <span className="ml-auto text-xs text-[var(--muted)] shrink-0">{s.region}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------------------- Kartenvorschau */
const HEIGHT = 96;

/**
 * Altversion Kartenvorschau unter der Adresse: ruhender Kartenausschnitt mit Markierung; Klick öffnet die Route im gewählten
 * Routenplaner (neuer Tab). Kacheln kommen über den CMX-Server (Schweiz: Landeskarte swisstopo, weitere Länder: OpenStreetMap),
 * nie direkt vom Kartendienst.
 */
export function AddressMap({ address, label, info }: { address: Address; label: string; info: GeoInfo | null }) {
  const { api } = useApp();
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [visible, setVisible] = useState(false);
  const [located, setLocated] = useState<{ key: string; point: GeoPoint | null } | null>(null);
  const [failed, setFailed] = useState<{ key: string; n: number }>({ key: '', n: 0 });
  const stored = addressPoint(address);
  const locKey = JSON.stringify([address.street, address.houseNumber, address.postalCode, address.city, address.countryCode]);
  const countries = lookupCountries(info);
  const canLocate = !stored && addressLocatable(address, countries);
  const source = mapSourceFor(address.countryCode);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => setWidth(el.clientWidth)) : null;
    ro?.observe(el);
    setWidth(el.clientWidth);
    if (typeof IntersectionObserver === 'undefined') setVisible(true);
    const io =
      typeof IntersectionObserver !== 'undefined'
        ? new IntersectionObserver((e) => {
            if (e.some((x) => x.isIntersecting)) {
              setVisible(true);
              io?.disconnect();
            }
          })
        : null;
    io?.observe(el);
    return () => {
      ro?.disconnect();
      io?.disconnect();
    };
  }, [info?.settings.enabled]);

  // Manuell erfasste Schweizer Adresse: Kartenpunkt im Verzeichnis nachschlagen (erst sichtbar und nach kurzer Ruhe)
  useEffect(() => {
    if (!canLocate || !visible || located?.key === locKey) return;
    let alive = true;
    const t = setTimeout(() => {
      api.geo.locate(address).then(
        (point) => alive && setLocated({ key: locKey, point }),
        () => alive && setLocated({ key: locKey, point: null }),
      );
    }, 500);
    return () => {
      alive = false;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, canLocate, visible, locKey]);

  if (!info?.settings.enabled) return null;
  const point = stored ?? (located?.key === locKey ? located.point : null);
  const pointKey = point ? `${point.latitude},${point.longitude},${width}` : '';
  const tiles: { key: string; src: string; left: number; top: number }[] = [];
  if (point && width > 0) {
    const c = tileXY(point, MAP_ZOOM);
    const left = c.x * TILE_SIZE - width / 2;
    const top = c.y * TILE_SIZE - HEIGHT / 2;
    for (let ty = Math.floor(top / TILE_SIZE); ty <= Math.floor((top + HEIGHT - 1) / TILE_SIZE); ty++)
      for (let tx = Math.floor(left / TILE_SIZE); tx <= Math.floor((left + width - 1) / TILE_SIZE); tx++)
        tiles.push({ key: `${tx}/${ty}`, src: api.geo.tileUrl(MAP_ZOOM, tx, ty, source), left: Math.round(tx * TILE_SIZE - left), top: Math.round(ty * TILE_SIZE - top) });
  }
  const broken = failed.key === pointKey && failed.n >= tiles.length && tiles.length > 0;
  const simulated = tiles[0]?.src.startsWith('data:image/svg') ?? false;
  const message = point
    ? broken
      ? 'Karte konnte nicht geladen werden.'
      : ''
    : !directoryOf(info, address.countryCode)
      ? 'Kartenvorschau nur für Länder mit Adressverzeichnis (Einstellungen → Karte und Adresssuche).'
      : !addressLocatable(address, [address.countryCode])
        ? 'Adresse vervollständigen, um die Karte anzuzeigen.'
        : !countries.includes(address.countryCode)
          ? 'Adressverzeichnis noch nicht geladen – Karte folgt nach der Aktualisierung.'
          : located?.key === locKey
            ? 'Adresse nicht im Adressverzeichnis gefunden. Strasse über die Suche auswählen.'
            : 'Karte wird geladen …';
  const provider = info.settings.routeProvider;

  return (
    <div
      ref={box}
      className="relative mt-3 overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--cmx-canvas,var(--surface-secondary))]"
      style={{ height: HEIGHT }}
      role="group"
      aria-label={`Karte für ${label}`}
      data-testid="addr-map"
      data-state={point ? (broken ? 'error' : 'ready') : 'placeholder'}
    >
      {point && !broken ? (
        <>
          <div className="absolute inset-0 cmx-map-tiles" aria-hidden>
            {tiles.map((t) => (
              <img
                key={`${pointKey}:${t.key}`}
                src={t.src}
                alt=""
                width={TILE_SIZE}
                height={TILE_SIZE}
                draggable={false}
                className="absolute max-w-none select-none"
                style={{ left: t.left, top: t.top }}
                onError={() => setFailed((f) => (f.key === pointKey ? { key: f.key, n: f.n + 1 } : { key: pointKey, n: 1 }))}
              />
            ))}
          </div>
          <MapPin size={26} strokeWidth={2.2} className="absolute text-white fill-[#bd3030] drop-shadow" style={{ left: width / 2 - 13, top: HEIGHT / 2 - 25 }} aria-hidden data-testid="addr-map-marker" />
          <a
            href={routeUrl(provider, point)}
            target="_blank"
            rel="noopener noreferrer"
            className="absolute inset-0 z-[1] rounded-[inherit] focus-visible:outline-2 focus-visible:outline-[var(--accent)] focus-visible:-outline-offset-2"
            aria-label={`Route zu ${label} in ${ROUTE_PROVIDER_TEXT[provider]} öffnen (neuer Tab)`}
            title={`Route ab meinem Standort öffnen (${ROUTE_PROVIDER_TEXT[provider]})`}
            data-testid="addr-map-route"
          >
            <span className="absolute bottom-1.5 left-1.5 inline-flex items-center gap-1 rounded-md bg-[var(--surface)]/90 px-1.5 py-0.5 text-[11px] font-medium text-[var(--foreground)] shadow-sm">
              <Navigation size={11} aria-hidden /> Route
            </span>
          </a>
          <span className="absolute right-0 top-0 z-[2] bg-[var(--surface)]/85 px-1 text-[10px] leading-4 text-[var(--muted)]">
            {simulated ? (
              'Simulierte Karte'
            ) : source === 'osm' ? (
              <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer" className="hover:underline">
                © OpenStreetMap
              </a>
            ) : (
              <a href="https://www.swisstopo.admin.ch/" target="_blank" rel="noopener noreferrer" className="hover:underline">
                © swisstopo
              </a>
            )}
          </span>
        </>
      ) : null}
      {message ? (
        <span className="absolute inset-0 flex items-center justify-center px-3 text-center text-xs text-[var(--muted)]" role="status">
          {message}
        </span>
      ) : null}
    </div>
  );
}
