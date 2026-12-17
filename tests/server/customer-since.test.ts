import { sid } from '@cmx/fixtures';
import { describe, expect, it } from 'vitest';
import { Client, startServer } from './helpers';

/** „Kunde seit“: erste Verkaufsrechnung trägt ihr Datum ein, ein vorhandenes Datum bleibt (17.12.2026). */
describe('Kunde seit', () => {
  it('Rechnung füllt leeres „Kunde seit“, Offerte und vorhandenes Datum bleiben unberührt', async () => {
    const s = await startServer();
    const c = new Client(s.url);
    await c.login();
    const api = c.api();
    const quote = await api.receipts.get(sid(5, 1)); // Offerte an Atelier Nord
    const org = quote.contactId!;
    const before = await api.contacts.get(org);
    {
      const { id, version, ...rest } = before;
      await api.contacts.save({ id, expectedVersion: version, data: { ...rest, customerSince: null } as never });
    }
    // Offerte speichern: bleibt leer
    {
      const { id, version, ...rest } = quote;
      await api.receipts.save({ id, expectedVersion: version, data: { ...rest, receiptDate: '2026-12-01' } as never });
    }
    expect((await api.contacts.get(org)).customerSince).toBeNull();
    // als Rechnung: Datum der Rechnung
    const q2 = await api.receipts.get(sid(5, 1));
    {
      const { id, version, ...rest } = q2;
      await api.receipts.save({ id, expectedVersion: version, data: { ...rest, type: 'invoice', receiptDate: '2026-12-03' } as never });
    }
    expect((await api.contacts.get(org)).customerSince).toBe('2026-12-03');
    // spätere Rechnung ändert nichts mehr
    const q3 = await api.receipts.get(sid(5, 1));
    {
      const { id, version, ...rest } = q3;
      await api.receipts.save({ id, expectedVersion: version, data: { ...rest, receiptDate: '2026-12-10' } as never });
    }
    expect((await api.contacts.get(org)).customerSince).toBe('2026-12-03');
  });
});

/** Benutzername = Name des „Das bin ich“-Kontakts (17.12.2026) */
describe('Benutzername aus „Das bin ich“', () => {
  it('Vor- und Nachname des „Das bin ich“-Kontakts erscheinen in der Benutzerliste', async () => {
    const s = await startServer();
    const c = new Client(s.url);
    await c.login();
    const api = c.api();
    let full = await api.contacts.get(sid(3, 1));
    for (let n = 1; n <= 12 && !full.isMe; n++) full = await api.contacts.get(sid(3, n)).catch(() => full);
    const { id, version, ...rest } = full;
    expect(full.isMe).toBe(true);
    await api.contacts.save({ id, expectedVersion: version, data: { ...rest, firstName: 'Reinhard', lastName: 'Jung' } as never });
    const me = (await api.auth.session())!.user;
    const users = await api.users.list();
    expect(users.find((u: { id: string }) => u.id === me.id)?.displayName).toBe('Reinhard Jung');
  });
});
