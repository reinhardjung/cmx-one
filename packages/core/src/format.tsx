import { createContext, useContext, useMemo, type ReactNode } from 'react';

export type DateFormatPattern = 'dd.MM.yyyy' | 'dd.MM.yy' | 'yyyy-MM-dd';

const pad = (n: number) => String(n).padStart(2, '0');

/** Formatiert ISO-Datum/-Zeitstempel nach System-Datumsformat (R15). Ungültig/leer → „–“. */
export function formatDatePattern(value: string | null | undefined, pattern: DateFormatPattern): string {
  if (!value) return '–';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!m) return '–';
  let y: number, mo: number, d: number;
  if (value.length > 10) {
    const dt = new Date(value);
    if (Number.isNaN(dt.getTime())) return '–';
    y = dt.getFullYear();
    mo = dt.getMonth() + 1;
    d = dt.getDate();
  } else {
    y = Number(m[1]);
    mo = Number(m[2]);
    d = Number(m[3]);
  }
  switch (pattern) {
    case 'dd.MM.yy':
      return `${pad(d)}.${pad(mo)}.${String(y).slice(2)}`;
    case 'yyyy-MM-dd':
      return `${y}-${pad(mo)}-${pad(d)}`;
    default:
      return `${pad(d)}.${pad(mo)}.${y}`;
  }
}

export function formatTime(value: string | null | undefined): string {
  if (!value) return '';
  const dt = new Date(value);
  if (Number.isNaN(dt.getTime())) return '';
  return `${pad(dt.getHours())}:${pad(dt.getMinutes())}`;
}

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes == null) return '–';
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = bytes / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v < 10 ? v.toFixed(1).replace(/\.0$/, '') : v.toFixed(1).replace(/\.0$/, '')} ${units[i]}`;
}

type NumberFormatter = (n: number, options?: Intl.NumberFormatOptions) => string;
let numbers: { format: NumberFormatter; currency: string } = { format: (n, options) => new Intl.NumberFormat('de-CH', options).format(n), currency: 'CHF' };
/** Zahlenformat und Währung des Landes; setzt die App beim Laden der Einstellungen (Regel 137) */
export const setNumberFormat = (next: typeof numbers): void => {
  numbers = next;
};
export const formatNumber: NumberFormatter = (n, options) => numbers.format(n, options);
/** Eingetippte Zahl lesen: Tausenderzeichen weg, Komma oder Punkt als Dezimalzeichen; null = leer, NaN = keine Zahl */
export function parseNumberInput(text: string): number | null {
  // Wo der Punkt das Dezimalzeichen und das Komma das Tausenderzeichen ist, darf „1,234“ nicht 1.234 werden
  const t = (numbers.format(1000).includes(',') ? text.replace(/,/g, '') : text).replace(/['’]/g, '').replace(',', '.').trim();
  return t === '' || t === '-' ? null : Number(t);
}

export function formatMoney(value: number | null | undefined, currency = numbers.currency): string {
  if (value == null || Number.isNaN(value)) return '–';
  return formatNumber(value, { style: 'currency', currency, minimumFractionDigits: 2 });
}

export const todayIso = (d = new Date()): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const nowTime = (d = new Date()): string => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

interface FormatCtx {
  datePattern: DateFormatPattern;
  date: (v: string | null | undefined) => string;
  dateTime: (v: string | null | undefined) => string;
}
const Ctx = createContext<FormatCtx>({
  datePattern: 'dd.MM.yyyy',
  date: (v) => formatDatePattern(v, 'dd.MM.yyyy'),
  // Datum und Uhrzeit überall mit „ - “ getrennt (Entscheid 15.12.2026): 15.12.2026 - 07:28
  dateTime: (v) => (v ? `${formatDatePattern(v, 'dd.MM.yyyy')} - ${formatTime(v)}` : '–'),
});

export function FormatProvider({ datePattern, children }: { datePattern: DateFormatPattern; children: ReactNode }) {
  const v = useMemo<FormatCtx>(
    () => ({
      datePattern,
      date: (x) => formatDatePattern(x, datePattern),
      dateTime: (x) => (x ? `${formatDatePattern(x, datePattern)} - ${formatTime(x)}` : '–'),
    }),
    [datePattern],
  );
  return <Ctx.Provider value={v}>{children}</Ctx.Provider>;
}

export const useFormat = () => useContext(Ctx);
