import { listmonkLink } from '@cmx/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { loadConfig, loadServiceLinks } from '../../apps/server/src/config';
import { listmonkClient, listmonkHooks, planLists, sqlEmail } from '../../apps/server/src/newsletter/listmonk';
import { contactEmail } from '../../apps/server/src/routes/newsletter';
import { splitName, wantsContact } from '../../apps/server/src/newsletter/sync';

const ch = (value: string, isDefault = false) => ({ id: value, type: 'email' as const, value, isDefault }) as never;

describe('Newsletter (Listmonk)', () => {
  it('Abmeldungen bleiben bestehen, neue Listen werden hinzugefügt, abgewählte entfernt', () => {
    const cur = [
      { id: 1, name: 'RZ Berlin', status: 'confirmed' as const },
      { id: 2, name: 'RZ Zürich', status: 'unsubscribed' as const },
      { id: 3, name: 'Kunden-Info', status: 'unconfirmed' as const },
    ];
    expect(planLists(cur, [2, 4])).toEqual({ add: [4], remove: [1, 3], blockedByUnsubscribe: [2] });
    expect(planLists([], [1])).toEqual({ add: [1], remove: [], blockedByUnsubscribe: [] });
  });
  it('E-Mail des Kontakts: Standardadresse zuerst, sonst erste Person der Organisation', () => {
    expect(contactEmail({ channels: [ch('a@example.ch'), ch('B@Example.ch', true)], persons: [] })).toBe('b@example.ch');
    expect(contactEmail({ channels: [], persons: [{ channels: [ch('p@example.ch')] }] as never })).toBe('p@example.ch');
    expect(contactEmail({ channels: [ch("x'@example.ch")], persons: [] })).toBeNull();
  });
  it('Suchausdruck für die E-Mail ist maskiert', () => {
    expect(sqlEmail("O'Neil@Example.ch")).toBe("subscribers.email = 'o''neil@example.ch'");
  });
  it('Symbol in der Fusszeile führt in die Verwaltung von Listmonk', () => {
    expect(loadServiceLinks({ CMX_NEWSLETTER_HOST: 'news.example.ch' })).toEqual({ newsletter: 'https://news.example.ch/admin' });
  });
  it('ohne Token gilt Listmonk als nicht angebunden (kein Startfehler)', () => {
    const base = { CMX_DATABASE_URL: 'postgres://x', NODE_ENV: 'production', CMX_PUBLIC_ORIGIN: 'https://one.example.ch', CMX_OIDC_ISSUER: 'https://login.example.ch', CMX_OIDC_CLIENT_ID: 'c', CMX_OIDC_CLIENT_SECRET: 's', CMX_INSTANCE_KEY: Buffer.alloc(32).toString('base64'), CMX_LISTMONK_URL: 'http://listmonk:9000' };
    expect(loadConfig(base as never).listmonk).toBeNull();
    expect(loadConfig({ ...base, CMX_LISTMONK_USER: 'cmx', CMX_LISTMONK_TOKEN: 'abc' } as never).listmonk).toMatchObject({ url: 'http://listmonk:9000', user: 'cmx' });
  });
});

describe('Newsletter-Abgleich', () => {
  it('teilt Namen in Vor- und Nachname, ohne Namen der Teil vor dem @', () => {
    expect(splitName('Anna Maria Muster', 'a@example.ch')).toEqual({ firstName: 'Anna Maria', lastName: 'Muster' });
    expect(splitName('', 'peter@example.ch')).toEqual({ firstName: '', lastName: 'peter' });
    expect(splitName('Muster', 'm@example.ch')).toEqual({ firstName: '', lastName: 'Muster' });
  });
  it('übernimmt nur aktive Abonnenten mit mindestens einem Abonnement', () => {
    const s = (status: 'enabled' | 'blocklisted', subs: ('confirmed' | 'unsubscribed')[]) =>
      ({ id: 1, email: 'a@example.ch', name: '', contactId: null, attribs: {}, status, lists: subs.map((x, i) => ({ id: i, name: 'L', status: x })) });
    expect(wantsContact(s('enabled', ['confirmed']))).toBe(true);
    expect(wantsContact(s('enabled', ['unsubscribed']))).toBe(false);
    expect(wantsContact(s('blocklisted', ['confirmed']))).toBe(false);
  });
});

describe('Links nach Listmonk (Kacheln und Zeilen der Newsletter-Seite)', () => {
  it('führen in die Verwaltung; ohne Adresse gibt es keinen Link', () => {
    expect(listmonkLink('https://news.example.ch', 'subscribers/lists/3')).toBe('https://news.example.ch/admin/subscribers/lists/3');
    expect(listmonkLink('', 'lists')).toBe('');
  });
});

describe('Kennzahlen aus Listmonk', () => {
  afterEach(() => void delete listmonkHooks.fetch);
  it('«Abgemeldet» zählt nur Personen mit einer Abmeldung, nicht alle Abonnenten', async () => {
    // wie Listmonk 6.2: subscription_status ohne list_id wird nicht beachtet, nur `query` schränkt ein
    listmonkHooks.fetch = (async (u: string) => {
      const q = new URL(u).searchParams.get('query') ?? '';
      const total = !q ? 5 : q.includes("status = 'blocklisted'") ? 0 : /^subscribers\.id IN \(SELECT subscriber_id FROM subscriber_lists WHERE status = 'unsubscribed'\)$/.test(q) ? 1 : -1;
      return new Response(JSON.stringify({ data: { results: [], total } }));
    }) as typeof fetch;
    expect(await listmonkClient({ url: 'http://listmonk:9000', user: 'cmx', token: 't', publicUrl: '' }).counts()).toEqual({ subscribers: 5, blocklisted: 0, unsubscribed: 1 });
  });
});
