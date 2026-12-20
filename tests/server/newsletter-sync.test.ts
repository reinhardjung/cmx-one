import { describe, expect, it } from 'vitest';
import type { Contact } from '@cmx/contracts';
import type { ListmonkClient, ListmonkSubscriber } from '../../apps/server/src/newsletter/listmonk';
import { runNewsletterSync } from '../../apps/server/src/newsletter/sync';
import { Client, startServer } from './helpers';

/** Newsletter-Abgleich (Regel 60): Selbstanmeldung wird Kontakt (Person mit E-Mail beim Ansprechpartner). */
describe('Newsletter-Abgleich', () => {
  it('legt für eine Selbstanmeldung eine Person an und verknüpft sie in Listmonk', async () => {
    const s = await startServer();
    const c = new Client(s.url);
    await c.login();
    const sub: ListmonkSubscriber = { id: 1, email: 'neu.abo@example.ch', name: 'Erika Muster', contactId: null, attribs: {}, status: 'enabled', lists: [{ id: 1, name: 'News', status: 'confirmed' }] };
    const patches: { id: number; body: Record<string, unknown> }[] = [];
    const lm = { all: async () => [sub], patch: async (id: number, body: Record<string, unknown>) => void patches.push({ id, body }) } as unknown as ListmonkClient;
    const logs: string[] = [];
    const r = await runNewsletterSync(s.db, lm, (m) => logs.push(m));
    expect(logs).toEqual([]);
    expect(r.created).toBe(1);
    const id = (patches[0]?.body.attribs as { cmx_contact_id: string }).cmx_contact_id;
    const contact = (await c.api().contacts.get(id)) as Contact;
    expect(contact).toMatchObject({ kind: 'person', firstName: 'Erika', lastName: 'Muster', channels: [] });
    expect(contact.persons[0]?.channels[0]?.value).toBe('neu.abo@example.ch');
  });
});
