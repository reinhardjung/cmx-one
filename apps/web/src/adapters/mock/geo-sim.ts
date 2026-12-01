import { ADDRESS_SEARCH_LIMIT, addressLocatable, addressSearchTokens, CANTON_REGION, foldSearchText, suggestionLabel, type AddressSuggestion, type GeoPoint, type LocateInput } from '@cmx/contracts';

/**
 * 1.4/1.5 Frontend Edition: simuliertes Adressverzeichnis und simulierte Kartenkacheln – keine Verbindung nach aussen.
 * Koordinaten sind Näherungen für die Darstellung, keine amtlichen Werte.
 */
const STREETS: Array<[street: string, postalCode: string, city: string, canton: string, lat: number, lon: number, count: number]> = [
  ['Seestrasse', '8002', 'Zürich', 'ZH', 47.3598, 8.5336, 30],
  ['Bahnhofstrasse', '8001', 'Zürich', 'ZH', 47.3717, 8.539, 40],
  ['Bahnhofstrasse', '8049', 'Zürich', 'ZH', 47.4022, 8.4977, 10],
  ['Limmatquai', '8001', 'Zürich', 'ZH', 47.3712, 8.5434, 60],
  ['Werkstrasse', '8049', 'Zürich', 'ZH', 47.4031, 8.4952, 10],
  ['Postgasse', '8049', 'Zürich', 'ZH', 47.4019, 8.4968, 10],
  ['Mühleweg', '3011', 'Bern', 'BE', 46.9471, 7.4465, 20],
  ['Bundesplatz', '3011', 'Bern', 'BE', 46.9466, 7.4441, 5],
  ['Rosenweg', '4051', 'Basel', 'BS', 47.5541, 7.5856, 30],
  ['Rue du Rhône', '1204', 'Genève', 'GE', 46.2035, 6.1476, 20],
];

interface SimAddress extends AddressSuggestion {
  search: string;
}

export const MOCK_ADDRESSES: SimAddress[] = STREETS.flatMap(([street, postalCode, city, canton, lat, lon, count], s) =>
  Array.from({ length: count }, (_, i) => {
    const houseNumber = String(i + 1);
    const a = { street, houseNumber, postalCode, city };
    return {
      id: `sim-${s}-${i + 1}`,
      label: suggestionLabel(a),
      ...a,
      region: CANTON_REGION[canton]!,
      countryCode: 'CH' as const,
      latitude: Math.round((lat + (i % 2 ? 0.00006 : -0.00006) + i * 0.00009) * 1e6) / 1e6,
      longitude: Math.round((lon + i * 0.00012) * 1e6) / 1e6,
      search: foldSearchText(`${street} ${houseNumber} ${postalCode} ${city}`),
    };
  }),
);

const houseOrder = (a: SimAddress, b: SimAddress) => a.street.length - b.street.length || a.street.localeCompare(b.street) || a.postalCode.localeCompare(b.postalCode) || Number(a.houseNumber) - Number(b.houseNumber);

export function simulatedSearch(q: string): AddressSuggestion[] {
  const tokens = addressSearchTokens(q);
  if (!tokens.length) return [];
  const hits = MOCK_ADDRESSES.filter((a) => {
    const words = a.search.split(' ');
    return tokens.every((t) => words.some((w) => w.startsWith(t)));
  });
  const exact = (v: string) => tokens.includes(v.toLowerCase());
  return hits
    .sort((a, b) => Number(exact(b.houseNumber)) - Number(exact(a.houseNumber)) || Number(exact(b.postalCode)) - Number(exact(a.postalCode)) || houseOrder(a, b))
    .slice(0, ADDRESS_SEARCH_LIMIT)
    .map(({ search: _s, ...a }) => a);
}

export function simulatedLocate(a: LocateInput): GeoPoint | null {
  if (!addressLocatable(a)) return null;
  const f = (s: string) => foldSearchText(s);
  const hit = MOCK_ADDRESSES.find(
    (x) => f(x.street) === f(a.street) && x.houseNumber.toLowerCase() === a.houseNumber.trim().toLowerCase() && (a.postalCode.trim() ? x.postalCode === a.postalCode.trim() : f(x.city) === f(a.city)),
  );
  return hit ? { latitude: hit.latitude, longitude: hit.longitude } : null;
}

/** Simulierte Kachel: ruhige Fläche mit Strassenraster (deterministisch je Kachel) */
export function simulatedTile(z: number, x: number, y: number): string {
  const h = (n: number) => ((Math.imul(x * 374761393 + y * 668265263 + z * 2246822519 + n, 1274126177) >>> 0) % 200) + 28;
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256">` +
    `<rect width="256" height="256" fill="#eef1ea"/>` +
    `<rect x="${h(5) - 20}" y="${h(6) - 20}" width="70" height="46" rx="4" fill="#dfe8d4"/>` +
    `<path d="M0 ${h(1)}H256M${h(2)} 0V256" stroke="#ffffff" stroke-width="9"/>` +
    `<path d="M0 ${h(3)}L256 ${h(4)}" stroke="#f7e3b5" stroke-width="6"/>` +
    `<path d="M0 ${h(1)}H256M${h(2)} 0V256" stroke="#d6d9d2" stroke-width="1"/>` +
    `</svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}
