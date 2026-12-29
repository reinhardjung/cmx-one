/**
 * Land der Installation (Regel 140): Aus dem Land folgen Währung, Zahlenformat und Zeitzone.
 * Einziger Ort dafür: Anzeige, PDF und Server fragen hier nach, statt „de-CH“, „CHF“ oder „Europe/Zurich“ einzutragen.
 * Die Texte und das Datumsformat bleiben davon unberührt.
 */
import { COUNTRY_CATALOG, countryName, CURRENCY_NAMES, isCatalogCountry, type CountryModule } from './countries';

/** Land und Zeitzone, wie sie der Server an die Oberflächen gibt */
export interface RegionInfo {
  country: string;
  timeZone: string;
}

/**
 * Zeitzone je Land. Quelle: IANA tz database, zone.tab (gemeinfrei), abgerufen am 27.12.2026.
 * Länder mit mehreren Zeitzonen: jene der Hauptstadt oder des grössten Ballungsraums.
 */
const TIME_ZONES: Record<string, string> = {
  AC: 'Atlantic/St_Helena', AD: 'Europe/Andorra', AE: 'Asia/Dubai', AF: 'Asia/Kabul', AG: 'America/Antigua', AI: 'America/Anguilla',
  AL: 'Europe/Tirane', AM: 'Asia/Yerevan', AO: 'Africa/Luanda', AQ: 'Antarctica/McMurdo', AR: 'America/Argentina/Buenos_Aires',
  AS: 'Pacific/Pago_Pago', AT: 'Europe/Vienna', AU: 'Australia/Sydney', AW: 'America/Aruba', AX: 'Europe/Mariehamn', AZ: 'Asia/Baku',
  BA: 'Europe/Sarajevo', BB: 'America/Barbados', BD: 'Asia/Dhaka', BE: 'Europe/Brussels', BF: 'Africa/Ouagadougou', BG: 'Europe/Sofia',
  BH: 'Asia/Bahrain', BI: 'Africa/Bujumbura', BJ: 'Africa/Porto-Novo', BL: 'America/St_Barthelemy', BM: 'Atlantic/Bermuda', BN: 'Asia/Brunei',
  BO: 'America/La_Paz', BQ: 'America/Kralendijk', BR: 'America/Sao_Paulo', BS: 'America/Nassau', BT: 'Asia/Thimphu', BW: 'Africa/Gaborone',
  BY: 'Europe/Minsk', BZ: 'America/Belize', CA: 'America/Toronto', CC: 'Indian/Cocos', CD: 'Africa/Kinshasa', CF: 'Africa/Bangui',
  CG: 'Africa/Brazzaville', CH: 'Europe/Zurich', CI: 'Africa/Abidjan', CK: 'Pacific/Rarotonga', CL: 'America/Santiago', CM: 'Africa/Douala',
  CN: 'Asia/Shanghai', CO: 'America/Bogota', CR: 'America/Costa_Rica', CU: 'America/Havana', CV: 'Atlantic/Cape_Verde', CW: 'America/Curacao',
  CX: 'Indian/Christmas', CY: 'Asia/Nicosia', CZ: 'Europe/Prague', DE: 'Europe/Berlin', DG: 'Indian/Chagos', DJ: 'Africa/Djibouti',
  DK: 'Europe/Copenhagen', DM: 'America/Dominica', DO: 'America/Santo_Domingo', DZ: 'Africa/Algiers', EA: 'Africa/Ceuta', EC: 'America/Guayaquil',
  EE: 'Europe/Tallinn', EG: 'Africa/Cairo', EH: 'Africa/El_Aaiun', ER: 'Africa/Asmara', ES: 'Europe/Madrid', ET: 'Africa/Addis_Ababa',
  FI: 'Europe/Helsinki', FJ: 'Pacific/Fiji', FK: 'Atlantic/Stanley', FM: 'Pacific/Pohnpei', FO: 'Atlantic/Faroe', FR: 'Europe/Paris',
  GA: 'Africa/Libreville', GB: 'Europe/London', GD: 'America/Grenada', GE: 'Asia/Tbilisi', GF: 'America/Cayenne', GG: 'Europe/Guernsey',
  GH: 'Africa/Accra', GI: 'Europe/Gibraltar', GL: 'America/Nuuk', GM: 'Africa/Banjul', GN: 'Africa/Conakry', GP: 'America/Guadeloupe',
  GQ: 'Africa/Malabo', GR: 'Europe/Athens', GS: 'Atlantic/South_Georgia', GT: 'America/Guatemala', GU: 'Pacific/Guam', GW: 'Africa/Bissau',
  GY: 'America/Guyana', HK: 'Asia/Hong_Kong', HN: 'America/Tegucigalpa', HR: 'Europe/Zagreb', HT: 'America/Port-au-Prince', HU: 'Europe/Budapest',
  IC: 'Atlantic/Canary', ID: 'Asia/Jakarta', IE: 'Europe/Dublin', IL: 'Asia/Jerusalem', IM: 'Europe/Isle_of_Man', IN: 'Asia/Kolkata',
  IO: 'Indian/Chagos', IQ: 'Asia/Baghdad', IR: 'Asia/Tehran', IS: 'Atlantic/Reykjavik', IT: 'Europe/Rome', JE: 'Europe/Jersey', JM: 'America/Jamaica',
  JO: 'Asia/Amman', JP: 'Asia/Tokyo', KE: 'Africa/Nairobi', KG: 'Asia/Bishkek', KH: 'Asia/Phnom_Penh', KI: 'Pacific/Tarawa', KM: 'Indian/Comoro',
  KN: 'America/St_Kitts', KP: 'Asia/Pyongyang', KR: 'Asia/Seoul', KW: 'Asia/Kuwait', KY: 'America/Cayman', KZ: 'Asia/Almaty', LA: 'Asia/Vientiane',
  LB: 'Asia/Beirut', LC: 'America/St_Lucia', LI: 'Europe/Vaduz', LK: 'Asia/Colombo', LR: 'Africa/Monrovia', LS: 'Africa/Maseru', LT: 'Europe/Vilnius',
  LU: 'Europe/Luxembourg', LV: 'Europe/Riga', LY: 'Africa/Tripoli', MA: 'Africa/Casablanca', MC: 'Europe/Monaco', MD: 'Europe/Chisinau',
  ME: 'Europe/Podgorica', MF: 'America/Marigot', MG: 'Indian/Antananarivo', MH: 'Pacific/Majuro', MK: 'Europe/Skopje', ML: 'Africa/Bamako',
  MM: 'Asia/Yangon', MN: 'Asia/Ulaanbaatar', MO: 'Asia/Macau', MP: 'Pacific/Saipan', MQ: 'America/Martinique', MR: 'Africa/Nouakchott',
  MS: 'America/Montserrat', MT: 'Europe/Malta', MU: 'Indian/Mauritius', MV: 'Indian/Maldives', MW: 'Africa/Blantyre', MX: 'America/Mexico_City',
  MY: 'Asia/Kuala_Lumpur', MZ: 'Africa/Maputo', NA: 'Africa/Windhoek', NC: 'Pacific/Noumea', NE: 'Africa/Niamey', NF: 'Pacific/Norfolk',
  NG: 'Africa/Lagos', NI: 'America/Managua', NL: 'Europe/Amsterdam', NO: 'Europe/Oslo', NP: 'Asia/Kathmandu', NR: 'Pacific/Nauru', NU: 'Pacific/Niue',
  NZ: 'Pacific/Auckland', OM: 'Asia/Muscat', PA: 'America/Panama', PE: 'America/Lima', PF: 'Pacific/Tahiti', PG: 'Pacific/Port_Moresby',
  PH: 'Asia/Manila', PK: 'Asia/Karachi', PL: 'Europe/Warsaw', PM: 'America/Miquelon', PN: 'Pacific/Pitcairn', PR: 'America/Puerto_Rico',
  PS: 'Asia/Hebron', PT: 'Europe/Lisbon', PW: 'Pacific/Palau', PY: 'America/Asuncion', QA: 'Asia/Qatar', RE: 'Indian/Reunion', RO: 'Europe/Bucharest',
  RS: 'Europe/Belgrade', RU: 'Europe/Moscow', RW: 'Africa/Kigali', SA: 'Asia/Riyadh', SB: 'Pacific/Guadalcanal', SC: 'Indian/Mahe',
  SD: 'Africa/Khartoum', SE: 'Europe/Stockholm', SG: 'Asia/Singapore', SH: 'Atlantic/St_Helena', SI: 'Europe/Ljubljana', SJ: 'Arctic/Longyearbyen',
  SK: 'Europe/Bratislava', SL: 'Africa/Freetown', SM: 'Europe/San_Marino', SN: 'Africa/Dakar', SO: 'Africa/Mogadishu', SR: 'America/Paramaribo',
  SS: 'Africa/Juba', ST: 'Africa/Sao_Tome', SV: 'America/El_Salvador', SX: 'America/Lower_Princes', SY: 'Asia/Damascus', SZ: 'Africa/Mbabane',
  TA: 'Atlantic/St_Helena', TC: 'America/Grand_Turk', TD: 'Africa/Ndjamena', TF: 'Indian/Kerguelen', TG: 'Africa/Lome', TH: 'Asia/Bangkok',
  TJ: 'Asia/Dushanbe', TK: 'Pacific/Fakaofo', TL: 'Asia/Dili', TM: 'Asia/Ashgabat', TN: 'Africa/Tunis', TO: 'Pacific/Tongatapu',
  TR: 'Europe/Istanbul', TT: 'America/Port_of_Spain', TV: 'Pacific/Funafuti', TW: 'Asia/Taipei', TZ: 'Africa/Dar_es_Salaam', UA: 'Europe/Kyiv',
  UG: 'Africa/Kampala', UM: 'Pacific/Midway', US: 'America/New_York', UY: 'America/Montevideo', UZ: 'Asia/Tashkent', VA: 'Europe/Vatican',
  VC: 'America/St_Vincent', VE: 'America/Caracas', VG: 'America/Tortola', VI: 'America/St_Thomas', VN: 'Asia/Ho_Chi_Minh', VU: 'Pacific/Efate',
  WF: 'Pacific/Wallis', WS: 'Pacific/Apia', XK: 'Europe/Belgrade', YE: 'Asia/Aden', YT: 'Indian/Mayotte', ZA: 'Africa/Johannesburg',
  ZM: 'Africa/Lusaka', ZW: 'Africa/Harare',
};

const DEFAULT_COUNTRY = 'CH';
export const countryTimeZone = (code: string): string => TIME_ZONES[code] ?? 'UTC';
export const countryCurrency = (code: string): string => COUNTRY_CATALOG.find((c) => c.code === code)?.currencies[0] ?? '';

interface Separators {
  group: string;
  decimal: string;
}
/** Trennzeichen aus den Unicode-Länderdaten des Browsers bzw. von Node, nach der Hauptsprache des Landes */
function separatorsOf(code: string): Separators {
  const language = new Intl.Locale(`und-${code}`).maximize().language;
  const parts = new Intl.NumberFormat(`${language}-${code}-u-nu-latn`, { minimumFractionDigits: 2 }).formatToParts(1234567.5);
  const of = (t: string) => parts.find((p) => p.type === t)?.value;
  const group = of('group') ?? '';
  // gerades und typografisches Apostroph sowie schmale und normale Leerzeichen vereinheitlichen
  return { group: /['’]/.test(group) ? '’' : /\s/.test(group) ? '\u00a0' : group, decimal: of('decimal') ?? '.' };
}

let current = { country: DEFAULT_COUNTRY, timeZone: countryTimeZone(DEFAULT_COUNTRY), ...separatorsOf(DEFAULT_COUNTRY) };

/** Land der Installation setzen: Server beim Start und beim Speichern, Oberflächen aus der Antwort des Servers */
export function setRegion(country: string, timeZone?: string): void {
  const code = isCatalogCountry(country) ? country : DEFAULT_COUNTRY;
  const zone = timeZone || countryTimeZone(code);
  if (code === current.country && zone === current.timeZone) return;
  current = { country: code, timeZone: zone, ...separatorsOf(code) };
}
export const regionInfo = (): RegionInfo => ({ country: current.country, timeZone: current.timeZone });
export const regionTimeZone = (): string => current.timeZone;
/** Formatierer (Datum, Uhrzeit) in der Ortszeit; je Zeitzone nur einmal angelegt, weil das Anlegen teuer ist */
export function perTimeZone<T>(make: (timeZone: string) => T): () => T {
  let cached: { zone: string; value: T } | null = null;
  return () => {
    if (cached?.zone !== current.timeZone) cached = { zone: current.timeZone, value: make(current.timeZone) };
    return cached.value;
  };
}

/* Ortszeit der Installation (Regel 173): einzige Stelle für „heute“, „jetzt“ und Zeitangaben in Dateinamen. Nie toISOString()
 * (UTC) und nie die Uhr des Geräts (getHours, getDate …) dafür nehmen. Gespeichert wird weiterhin in UTC. */
export interface ZoneParts {
  year: number;
  /** 1 bis 12 */
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  /** 0 = Sonntag, wie Date.getDay() */
  weekday: number;
}
type Instant = Date | string | number;
const partsFmt = perTimeZone((timeZone) => new Intl.DateTimeFormat('en-GB', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }));
/** Zeitpunkt (Vorgabe: jetzt) in der Ortszeit der Installation */
export function zoneParts(at: Instant = new Date()): ZoneParts {
  const p = Object.fromEntries(partsFmt().formatToParts(new Date(at)).map((x) => [x.type, Number(x.value)])) as Record<string, number>;
  const [year, month, day] = [p.year!, p.month!, p.day!];
  return { year, month, day, hour: p.hour!, minute: p.minute!, second: p.second!, weekday: new Date(Date.UTC(year, month - 1, day)).getUTCDay() };
}
const two = (n: number) => String(n).padStart(2, '0');
/** Kalendertag in der Ortszeit: „2026-12-29“ */
export const zoneDay = (at?: Instant): string => {
  const p = zoneParts(at);
  return `${p.year}-${two(p.month)}-${two(p.day)}`;
};
/** Uhrzeit in der Ortszeit: „21:51“ */
export const zoneTime = (at?: Instant): string => {
  const p = zoneParts(at);
  return `${two(p.hour)}:${two(p.minute)}`;
};
/** Zeitangabe für Dateinamen: „2026-12-29-21-51“ */
export const zoneFileStamp = (at: Instant = new Date()): string => `${zoneDay(at)}-${zoneTime(at).replace(':', '-')}`;

export const regionCurrency = (): string => countryCurrency(current.country) || 'CHF';
export const regionSeparators = (): Separators => ({ group: current.group, decimal: current.decimal });

/**
 * Zahl oder Betrag mit den Trennzeichen eines Landes. Die Währung steht überall vor der Zahl, damit Beträge
 * verschiedener Währungen untereinander am Dezimalzeichen ausgerichtet bleiben (Regel 119).
 */
function formatWith(sep: Separators, n: number, options?: Intl.NumberFormatOptions): string {
  const f = new Intl.NumberFormat('de-CH', options);
  if (sep.group === '’' && sep.decimal === '.') return f.format(n);
  return f.formatToParts(n).map((p) => (p.type === 'group' ? sep.group : p.type === 'decimal' ? sep.decimal : p.value)).join('');
}
export const regionNumber = (n: number, options?: Intl.NumberFormatOptions): string => formatWith(current, n, options);

/** Symbol einer Währung (€, $, £); Währungen ohne eigenes Symbol behalten ihr Kürzel */
export const currencySymbol = (currency: string): string =>
  new Intl.NumberFormat('de', { style: 'currency', currency, currencyDisplay: 'narrowSymbol' }).formatToParts(1).find((p) => p.type === 'currency')?.value ?? currency;

/** Was aus einem Land folgt, in einer Zeile: „CHF · Schweizer Franken · 1’234.50 · Europe/Zurich“ */
export function countryDetails(code: string, timeZone = countryTimeZone(code)): string {
  const currency = countryCurrency(code);
  const symbol = currency ? currencySymbol(currency) : '';
  return [
    currency ? (symbol === currency ? currency : `${currency} (${symbol})`) : 'ohne Währung',
    CURRENCY_NAMES[currency] ?? '',
    formatWith(separatorsOf(code), 1234.5, { minimumFractionDigits: 2 }),
    timeZone,
  ].filter(Boolean).join(' · ');
}

/** Länder, die sich als Land der Installation eignen */
export const REGION_COUNTRIES = COUNTRY_CATALOG.filter((c) => c.currencies.length && TIME_ZONES[c.code]).map((c) => c.code);

type DefaultCountry = { code: string; name: string; currency: string };
/** Land der Installation: erstes Standardland mit der Standardwährung */
export const homeCountry = (list: readonly DefaultCountry[], currency: string): string =>
  (list.find((c) => c.currency === currency) ?? COUNTRY_CATALOG.find((c) => c.currencies[0] === currency) ?? list[0])?.code ?? DEFAULT_COUNTRY;

/** Neues Land der Installation: steht in jeder Länderauswahl zuoberst, seine Währung wird zur Vorgabe. */
export function withHomeCountry(code: string, list: readonly DefaultCountry[], selection: Record<CountryModule, string[]>) {
  const currency = countryCurrency(code);
  const first = (codes: string[]) => [code, ...codes.filter((c) => c !== code)];
  return {
    currency,
    defaultCountries: [{ code, name: countryName(code), currency }, ...list.filter((c) => c.code !== code)],
    moduleCountries: { contacts: first(selection.contacts), articles: first(selection.articles), receipts: first(selection.receipts) },
  };
}
