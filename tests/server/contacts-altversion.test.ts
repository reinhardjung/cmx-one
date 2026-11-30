import { describe, expect, it } from 'vitest';
import { Client, startServer } from './helpers';

/** Übernahmen aus CMX One (Altversion): Nachschlage-Standardwerte, Kanäle mit Art/Dienst, erweiterter Status. */
describe('Kontakte wie CMX One', () => {
  it('Standard-Nachschlagewerte der Altversion sind vorhanden', async () => {
    const s = await startServer();
    const r = await s.db.query("SELECT type, label FROM lookup_value WHERE type IN ('contact.salutation','contact.messenger','contact.social','contact.channelPurpose','article.unit') ORDER BY type, sort_order");
    const by = (t: string) => r.rows.filter((x) => x.type === t).map((x) => x.label);
    expect(by('contact.salutation')).toEqual(expect.arrayContaining(['Herr', 'Frau', 'Divers']));
    expect(by('contact.messenger')).toEqual(expect.arrayContaining(['WhatsApp', 'Signal', 'Telegram', 'Matrix', 'Skype']));
    expect(by('contact.social')).toEqual(expect.arrayContaining(['LinkedIn', 'X', 'Facebook', 'Instagram', 'Mastodon']));
    expect(by('contact.channelPurpose')).toEqual(expect.arrayContaining(['Geschäftlich', 'Privat', 'Sonstige']));
    expect(by('article.unit')).toEqual(expect.arrayContaining(['Stück', 'Monat', 'Jahr']));
  });

  it('Messenger/soziales Netzwerk mit Dienst und Status „Kontakt-Verbot“ werden gespeichert und gelistet', async () => {
    const s = await startServer();
    const c = new Client(s.url);
    await c.login();
    const api = c.api();
    const base = (await api.contacts.list({ page: 1, pageSize: 50, filters: { kind: 'person' } })).items[0]!;
    const { id, version, createdAt: _c, updatedAt: _u, ...rest } = base as unknown as Record<string, unknown> & { id: string; version: number };
    const persons = base.persons.map((p, i) =>
      i === 0
        ? {
            ...p,
            channels: [
              { id: crypto.randomUUID(), type: 'messenger' as const, value: '+41 79 000 00 00', isDefault: true, label: 'Signal' },
              { id: crypto.randomUUID(), type: 'social' as const, value: 'https://www.linkedin.com/in/mira', isDefault: true, label: 'LinkedIn' },
              { id: crypto.randomUUID(), type: 'email' as const, value: 'mira@example.invalid', isDefault: true, label: 'Privat' },
            ],
          }
        : p,
    );
    const draft = await api.contacts.save({ id, expectedVersion: version, data: { ...rest, status: 'blocked', persons } as never });
    const got = await api.contacts.get(draft.id);
    expect(got.status).toBe('blocked');
    expect(got.persons[0]!.channels.map((ch) => [ch.type, ch.label])).toEqual([['messenger', 'Signal'], ['social', 'LinkedIn'], ['email', 'Privat']]);
    const list = await api.contacts.list({ page: 1, pageSize: 10, filters: { status: 'Verbot' } });
    expect(list.items.map((x) => x.id)).toContain(draft.id);
  });
});
