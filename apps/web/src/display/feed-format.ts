/** Texte der Datenbildschirme: Tausender trennen, „Heute“ und „Gestern“ statt Datum, Nebenangaben einer Zeile */
import { regionTimeZone, regionNumber } from '@cmx/contracts';
import type { DisplayFeedRow, DisplayFeedTable } from '@cmx/contracts';

const day = (d: Date) => new Intl.DateTimeFormat('de-CH', { timeZone: regionTimeZone(), day: '2-digit', month: '2-digit', year: 'numeric' }).format(d);

/** 12422 → 12’422; alles andere bleibt */
export const feedText = (v: string | undefined) => (v && /^\d{4,}$/.test(v) ? regionNumber(Number(v)) : (v ?? ''));

/** „24.12.2026, 03:41“ → „Heute, 03:41“ bzw. „Gestern, 03:41“, sonst ohne Jahr */
export function feedWhen(v: string, now: Date): string {
  const m = /^(\d{2}\.\d{2}\.)(\d{4}), (\d{2}:\d{2})$/.exec(v);
  if (!m) return v;
  const d = m[1]! + m[2]!;
  if (d === day(now)) return `Heute, ${m[3]}`;
  if (d === day(new Date(now.getTime() - 86_400_000))) return `Gestern, ${m[3]}`;
  return `${m[1]} ${m[3]}`;
}

/** Zweite Zeile im Hochformat: Zahlen und Ja/Nein brauchen ihre Bezeichnung, Texte und Zeitpunkte nicht */
export function rowMeta(t: DisplayFeedTable, r: DisplayFeedRow, now: Date): string {
  return t.columns
    .map((label, i) => {
      const raw = r.cells[i] ?? '';
      if (i === (t.main ?? 0) || !raw || raw === '—' || raw === 'Nein') return '';
      const v = feedWhen(feedText(raw), now);
      if (raw === 'Ja') return label;
      return label !== 'Zeit' && /^\d/.test(raw) ? `${label} ${v}` : v;
    })
    .filter(Boolean)
    .join(' · ');
}
