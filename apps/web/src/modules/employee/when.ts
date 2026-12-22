import { addDays, zurichParts } from '@cmx/contracts';

/** „heute 05:12“, „gestern 16:20“, sonst „20.12. 09:15“ */
export function whenText(at: string): string {
  const p = zurichParts(at);
  const today = zurichParts(new Date().toISOString()).date;
  return `${p.date === today ? 'heute' : p.date === addDays(today, -1) ? 'gestern' : `${p.date.slice(8)}.${p.date.slice(5, 7)}.`} ${p.time}`;
}
