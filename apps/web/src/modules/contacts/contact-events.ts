import { contactListName, type Contact } from '@cmx/contracts';

export type ContactEventType = 'Geburtstag' | 'Firmengründung' | 'Kunde seit';
export interface ContactEvent {
  contactId: string;
  name: string;
  type: ContactEventType;
  /** nächstes Datum (YYYY-MM-DD) */
  date: string;
  /** Jahre seit dem ursprünglichen Datum */
  years: number;
}

const valid = (v: string | null | undefined) => {
  if (!v || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const d = new Date(`${v}T00:00:00Z`);
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === v ? v : null;
};

/**
 * Altversion „Kontakttermine“: nächste Geburtstage, Firmengründungen und „Kunde seit“-Jahrestage. Ein 29. Februar
 * wiederholt sich nur an einem echten 29. Februar (kein erfundener 28.2./1.3.).
 */
export function contactEvents(contacts: Contact[], today: string): ContactEvent[] {
  const year = Number(today.slice(0, 4));
  const out: ContactEvent[] = [];
  for (const c of contacts) {
    const p = c.persons.find((x) => x.isDefault) ?? c.persons[0];
    const fields: [ContactEventType, string | null | undefined][] = [
      ['Geburtstag', c.kind === 'person' ? p?.birthday : null],
      ['Firmengründung', c.foundedOn],
      ['Kunde seit', c.customerSince],
    ];
    for (const [type, raw] of fields) {
      const orig = valid(raw);
      if (!orig) continue;
      const start = Math.max(year, Number(orig.slice(0, 4)));
      for (let y = start; y <= start + 8; y++) {
        const d = `${String(y).padStart(4, '0')}${orig.slice(4)}`;
        if (d < today || !valid(d)) continue;
        out.push({ contactId: c.id, name: contactListName(c), type, date: d, years: y - Number(orig.slice(0, 4)) });
        break;
      }
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name, 'de-CH'));
}
