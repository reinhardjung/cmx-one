import * as fx from '@cmx/fixtures';
import { describe, expect, it } from 'vitest';
import { contactEvents } from '../../apps/web/src/modules/contacts/ContactDashboard';

const base = fx.contacts.find((c) => c.kind === 'person')!;
const person = (id: string, birthday: string | null, extra: Partial<typeof base> = {}) => ({ ...base, id, displayName: id, firstName: id, lastName: '', persons: [{ ...base.persons[0]!, isDefault: true, birthday }], foundedOn: null, customerSince: null, ...extra });

describe('Kontakttermine (Altversion)', () => {
  it('nächster Geburtstag, Jahrestag „Kunde seit“, sortiert, mit Jahren', () => {
    const ev = contactEvents([person('Ana', '1990-12-05'), person('Ben', '1985-11-30', { customerSince: '2020-01-15' })], '2026-11-30');
    expect(ev.map((e) => [e.name, e.type, e.date, e.years])).toEqual([
      ['Ben', 'Geburtstag', '2026-11-30', 41],
      ['Ana', 'Geburtstag', '2026-12-05', 36],
      ['Ben', 'Kunde seit', '2027-01-15', 7],
    ]);
  });
  it('29. Februar nur an echten Schalttagen; ungültige Daten werden ignoriert', () => {
    const ev = contactEvents([person('Leo', '2000-02-29'), person('Bad', '2001-02-30')], '2026-11-30');
    expect(ev).toEqual([expect.objectContaining({ name: 'Leo', date: '2028-02-29', years: 28 })]);
  });
});
