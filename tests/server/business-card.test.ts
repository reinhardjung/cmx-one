import { emptyContactInput, randomCardSlug, type BusinessCard, type BusinessCardInput, type CmxApi, type Contact, type ContactInput } from '@cmx/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { cardHooks, MAX_CARD_MAILS, resetCardThrottle } from '../../apps/server/src/routes/business-cards';
import { startServer, type TestServer } from './helpers';
import { loginAs, oidcLogin, setupOidc } from './oidc-helpers';

/** Digitale Visitenkarte am eigenen Kontakt (Regel 116) */
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(400, 7)]).toString('base64');
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const input = ({ enabled, slug, shown, color, center }: BusinessCard, o: Partial<BusinessCardInput> = {}): BusinessCardInput => ({ enabled, slug, shown, color, center, photo: null, ...o });
const code = (p: Promise<unknown>) => p.then(() => 'ok', (e: { code?: string; fieldErrors?: { field: string }[] }) => [e.code, ...(e.fieldErrors ?? []).map((f) => f.field)].join(' '));
/** wie Gäste: ohne Anmeldung, ohne Cookies */
const open = (s: TestServer, path: string, init?: RequestInit) => fetch(`${s.url}/api/v1/card/${path}`, init);
const status = async (s: TestServer, path: string) => (await open(s, path)).status;
const everything = async (s: TestServer, slug: string) => (await (await open(s, slug)).text()) + (await (await open(s, `${slug}/kontakt.vcf`)).text());

const lina = (o: Partial<ContactInput> = {}): ContactInput => ({
  ...emptyContactInput(null, 'person'),
  firstName: 'Lina',
  lastName: 'Muster',
  isMe: true,
  persons: [
    {
      id: crypto.randomUUID(), isDefault: true, salutationId: null, firstName: 'Lina', lastName: 'Muster', jobTitle: 'Beratung', department: '', role: '', greeting: '', birthday: null, label: 'nur intern',
      channels: [
        { id: crypto.randomUUID(), type: 'phone', value: '+41 44 555 01 02', isDefault: true, label: 'Geschäftlich' },
        { id: crypto.randomUUID(), type: 'mobile', value: '+41 79 555 77 88', isDefault: true, label: 'Privat' },
      ],
    },
  ],
  ...o,
});
const edit = (api: CmxApi, c: Contact, o: Partial<ContactInput>) => {
  const { id, version, createdAt: _a, updatedAt: _b, ...data } = c as Contact & Record<string, unknown>;
  return api.contacts.save({ id, expectedVersion: version, data: { ...(data as unknown as ContactInput), ...o } });
};
/** Administration (erste Anmeldung) und Lina mit eigenem Kontakt */
async function team() {
  const { srv: s, idp } = await setupOidc({ extra: { cardOrigin: 'https://karte.example.ch' } });
  const { api: admin } = await loginAs(s, idp, 'sub-toni', 'cmx_admin', 'Toni Fischer');
  const { api, id } = await loginAs(s, idp, 'sub-lina', 'cmx_member', 'Lina Muster');
  const c = await api.contacts.save({ data: lina() });
  const card = (await api.businessCard.get(c.id))!;
  const on = (o: Partial<BusinessCardInput> = {}) => api.businessCard.save(c.id, input(card, { enabled: true, slug: 'lina-muster', ...o }), card.version);
  return { s, idp, admin, api, userId: id, c, card, on };
}
beforeEach(() => {
  resetCardThrottle();
  cardHooks.transport = undefined;
});

describe('Visitenkarte', () => {
  it('kommt aus dem Kontakt und ist aus; öffentlich erst nach dem Einschalten, mit Foto und Kontaktdatei', async () => {
    const { s, api, c: c0 } = await team();
    const f = await api.files.upload(new File([PNG], 'lina.png', { type: 'image/png' }), {});
    const c = await edit(api, c0, { photoFileId: f.id });
    const card = (await api.businessCard.get(c.id))!;
    expect(card).toMatchObject({ saved: false, enabled: false, version: 0, baseUrl: 'https://karte.example.ch/', photoFileId: f.id });
    expect(card.data).toMatchObject({ firstName: 'Lina', lastName: 'Muster' });
    const off = await api.businessCard.save(c.id, input(card, { photo: JPEG }), 0);
    expect(off.photoCurrent).toBe(true);
    expect(await status(s, card.slug)).toBe(404);

    const on = await api.businessCard.save(c.id, input(off, { enabled: true, photo: JPEG }), off.version);
    expect(on).toMatchObject({ saved: true, enabled: true, version: 2 });
    const page = await open(s, card.slug);
    expect(page.status).toBe(200);
    expect(page.headers.get('x-robots-tag')).toContain('noindex');
    expect(page.headers.get('content-security-policy')).toContain("default-src 'none'");
    expect(page.headers.get('set-cookie')).toBeNull();
    expect(await page.text()).toContain('Lina Muster');
    const foto = await open(s, `${card.slug}/foto`);
    expect(foto.headers.get('content-type')).toBe('image/jpeg');
    expect(Buffer.from(await foto.arrayBuffer()).toString('base64')).toBe(JPEG);
    const vcf = await open(s, `${card.slug}/kontakt.vcf`);
    expect(vcf.headers.get('content-type')).toBe('text/vcard; charset=utf-8');
    expect((await vcf.text()).replace(/\r\n /g, '')).toContain(`PHOTO;ENCODING=b;TYPE=JPEG:${JPEG}`);
    // Gross geschrieben abgetippt geht auch; nur lesen
    expect(await status(s, card.slug.toUpperCase())).toBe(200);
    expect((await open(s, card.slug, { method: 'POST' })).status).not.toBe(200);

    // Kontaktbild entfernt: sofort nicht mehr öffentlich
    await edit(api, c, { photoFileId: null });
    expect(await status(s, `${card.slug}/foto`)).toBe(404);
    expect(await everything(s, card.slug)).not.toContain('PHOTO');
    expect((await api.businessCard.get(c.id))!.photoCurrent).toBe(false);
  });

  it('Privates und nicht Gewähltes verlässt den Server nicht, auch nicht später Eingetragenes; Änderungen am Kontakt wirken sofort', async () => {
    const { s, api, c, on } = await team();
    await on();
    let all = await everything(s, 'lina-muster');
    expect(all).not.toContain('nur intern'); // Kurzinfo bleibt im Haus
    expect(all).toContain('+41 44 555 01 02');
    for (const x of ['555 77 88', '795557788']) expect(all, x).not.toContain(x);

    const p = c.persons[0]!;
    await edit(api, c, {
      addresses: [{ id: crypto.randomUUID(), kind: 'private', isDelivery: false, street: 'Geheimweg', houseNumber: '3', addition: '', poBox: '', postalCode: '8000', city: 'Zürich', countryCode: 'CH', region: '', label: '', latitude: null, longitude: null }],
      persons: [{ ...p, jobTitle: 'Leitung', channels: [{ ...p.channels[0]!, value: '+41 44 555 01 77' }, p.channels[1]!, { id: crypto.randomUUID(), type: 'mobile', value: '+41 79 555 66 55', isDefault: false, label: 'Geschäftlich' }] }],
    });
    all = await everything(s, 'lina-muster');
    for (const x of ['+41 44 555 01 77', 'Leitung']) expect(all, x).toContain(x);
    for (const x of ['555 01 02', '555 77 88', '555 66 55', 'Geheimweg']) expect(all, x).not.toContain(x);
  });

  it('Firma ist die Organisation des Kontakts, sonst die eigene Firma', async () => {
    const { s, api, c, on } = await team();
    await on();
    await s.db.query("UPDATE contact SET company_name = 'Eigene Firma AG' WHERE is_own_company");
    expect(await everything(s, 'lina-muster')).toContain('ORG:Eigene Firma AG');
    const org = await api.contacts.save({ data: { ...emptyContactInput(null, 'organization'), companyName: 'Tochter GmbH' } });
    await edit(api, c, { organizationId: org.id });
    expect(await everything(s, 'lina-muster')).toContain('ORG:Tochter GmbH');
  });

  it('gehört der Person: andere sehen sie im Kontakt nicht, die Administration schon', async () => {
    const { s, idp, admin, api, c, on } = await team();
    const m1 = await on();
    const { api: other } = await loginAs(s, idp, 'sub-max', 'cmx_member', 'Max Test');
    expect(await other.businessCard.get(c.id)).toBeNull();
    expect(await code(other.businessCard.save(c.id, input(m1, { enabled: false }), m1.version))).toBe('forbidden');
    // Kontakt ohne Benutzer (Kunde): nie eine Karte, auch nicht für die Administration
    const kunde = await admin.contacts.save({ data: lina({ isMe: false, firstName: 'Kundin' }) });
    expect(await admin.businessCard.get(kunde.id)).toBeNull();
    expect(await code(admin.businessCard.save(kunde.id, input(m1, { slug: 'kundin' }), 0))).toBe('forbidden');
    expect(await code(admin.businessCard.get(crypto.randomUUID()))).toBe('not_found');

    const seen = (await admin.businessCard.get(c.id))!;
    expect(seen).toMatchObject({ enabled: true, slug: 'lina-muster' });
    await admin.businessCard.save(c.id, input(seen, { enabled: false }), seen.version);
    expect(await status(s, 'lina-muster')).toBe(404);
    // die Person kann nicht versehentlich mit ihrem alten Stand wieder einschalten
    expect(await code(api.businessCard.save(c.id, input(m1), m1.version))).toBe('conflict');
  });

  it('ist weg, sobald Benutzer oder Kontakt fehlt oder «Das bin ich» entfernt ist', async () => {
    const { s, api, userId, c, on } = await team();
    await on();
    await s.db.query('UPDATE app_user SET active = false WHERE id = $1', [userId]);
    expect(await status(s, 'lina-muster')).toBe(404);
    await s.db.query('UPDATE app_user SET active = true WHERE id = $1', [userId]);
    expect(await status(s, 'lina-muster')).toBe(200);
    await s.db.query('UPDATE contact SET deleted_at = now() WHERE id = $1', [c.id]);
    expect(await status(s, 'lina-muster')).toBe(404);
    await s.db.query('UPDATE contact SET deleted_at = NULL WHERE id = $1', [c.id]);

    await edit(api, c, { isMe: false });
    expect(await status(s, 'lina-muster')).toBe(404);
    expect(await api.businessCard.get(c.id)).toBeNull();
    // anderer eigener Kontakt: neuer Vorschlag, ausgeschaltet, gleiche Adresse
    const neu = await api.contacts.save({ data: lina({ lastName: 'Neu' }) });
    expect(await status(s, 'lina-muster')).toBe(404);
    const card = (await api.businessCard.get(neu.id))!;
    expect(card).toMatchObject({ saved: false, enabled: false, slug: 'lina-muster' });
    await api.businessCard.save(neu.id, input(card, { enabled: true }), card.version);
    expect(await status(s, 'lina-muster')).toBe(200);
  });

  it('bleibt beim Zusammenführen des eigenen Kontakts erhalten', async () => {
    const { s, admin, api, c, on } = await team();
    await on();
    const keep = await admin.contacts.save({ data: lina({ isMe: false }) });
    const { id: _i, version, ...data } = keep as Contact & Record<string, unknown>;
    await admin.contacts.merge({ keepId: keep.id, expectedVersion: version, removeId: c.id, data: data as unknown as ContactInput });
    expect(await status(s, 'lina-muster')).toBe(200);
    expect(await api.businessCard.get(keep.id)).toMatchObject({ saved: true, enabled: true });
  });

  it('neuer Link macht den alten ungültig; vergebene Adresse und veraltete Fassung werden abgelehnt', async () => {
    const { s, admin, c, api, on } = await team();
    const m1 = await on();
    const toni = await admin.contacts.save({ data: lina({ firstName: 'Toni', lastName: 'Fischer' }) }).catch(async () => (await admin.contacts.list({ page: 1, pageSize: 500 } as never)).items.find((x) => x.isMe)! as Contact);
    const a = (await admin.businessCard.get(toni.id))!;
    expect(await code(admin.businessCard.save(toni.id, input(a, { slug: 'lina-muster' }), 0))).toBe('validation slug');
    expect(await code(api.businessCard.save(c.id, input(m1), 0))).toBe('conflict');
    expect(await code(api.businessCard.save(c.id, input(m1, { photo: Buffer.from('<svg/>').toString('base64') }), 1))).toBe('validation photo');
    const slug = randomCardSlug();
    await api.businessCard.save(c.id, input(m1, { slug }), 1);
    expect(await status(s, 'lina-muster')).toBe(404);
    expect(await status(s, slug)).toBe(200);
  });

  it('ist aus, sobald Pocket ID der Person die CMX-Gruppe entzogen hat und die Anmeldung abgelehnt wird', async () => {
    const { s, idp, on } = await team();
    await on();
    expect(await status(s, 'lina-muster')).toBe(200);
    idp.nextClaims = { sub: 'sub-lina', groups: [] };
    expect((await oidcLogin(s, idp)).location).toBe('/?auth_error=denied');
    expect(await status(s, 'lina-muster')).toBe(404);
  });

  it('bremst das Durchprobieren von Adressen, nicht aber viele Aufrufe einer Karte', async () => {
    const { s, on } = await team();
    await on();
    for (let i = 0; i < 70; i++) expect(await status(s, 'lina-muster')).toBe(200);
    for (let i = 0; i < 60; i++) expect(await status(s, randomCardSlug())).toBe(404);
    expect(await status(s, 'lina-muster')).toBe(404);
  });

  it('auch mit Nur-Lese-Rolle gehört die eigene Karte der Person', async () => {
    const { s, idp, c, card } = await team();
    const { api } = await loginAs(s, idp, 'sub-lina', 'cmx_readonly', 'Lina Muster');
    expect((await api.businessCard.save(c.id, input(card, { enabled: true }), 0)).enabled).toBe(true);
  });

  it('ohne Anmeldung ist nur die Karte erreichbar', async () => {
    const s = await startServer();
    expect((await fetch(`${s.url}/api/v1/contacts/${crypto.randomUUID()}/business-card`)).status).toBe(401);
  });

  /* ------------------------------------------------ /user/<Anzeigename> (27.12.2026) */
  const user = (s: TestServer, path: string) => fetch(`${s.url}/user/${path}`);

  it('steht unter /user/<Anzeigename>, mit Foto-, Logo- und Kontaktweg; aus oder unbekannt gibt dieselbe Seite', async () => {
    const { s, api, c, card, on } = await team();
    expect(card.url).toBe(`${s.config.publicOrigin}/user/lina-muster`);
    const off = await user(s, 'lina-muster');
    const none = await user(s, 'gibt-es-nicht');
    expect([off.status, none.status]).toEqual([404, 404]);
    expect(await off.text()).toBe(await none.text());
    await on({ photo: null });
    const page = await user(s, 'Lina-Muster');
    expect(page.status).toBe(200);
    expect(page.headers.get('x-robots-tag')).toContain('noindex');
    const text = await page.text();
    expect(text).toContain('lina-muster/kontakt.vcf');
    expect(text).not.toContain('555 77 88');
    const vcf = await user(s, 'lina-muster/kontakt.vcf');
    expect(vcf.headers.get('content-type')).toBe('text/vcard; charset=utf-8');
    expect(vcf.headers.get('content-disposition')).toMatch(/^inline/);
    expect((await user(s, 'lina-muster/contacts')).status).toBe(404);
    // die zweite Adresse (gedruckte QR-Codes) gilt weiter
    expect(await status(s, 'lina-muster')).toBe(200);
    await edit(api, c, { isMe: false });
    expect((await user(s, 'lina-muster')).status).toBe(404);
  });

  it('nach einer Umbenennung gelten alter und neuer Name; gleiche Namen bekommen eine Zahl, nie die Karte einer anderen Person', async () => {
    const { s, idp, api, c, on } = await team();
    await on();
    const neu = await edit(api, c, { displayName: 'Jürg Müller' });
    const card = (await api.businessCard.get(neu.id))!;
    expect(card.url).toMatch(/\/user\/juerg-mueller$/);
    for (const n of ['lina-muster', 'juerg-mueller', encodeURIComponent('Jürg.Müller')]) expect((await user(s, n)).status, n).toBe(200);

    const { api: max } = await loginAs(s, idp, 'sub-max', 'cmx_member', 'Max Test');
    const m = await max.contacts.save({ data: lina({ displayName: 'Lina Muster' }) });
    const second = (await max.businessCard.get(m.id))!;
    expect(second.url).toMatch(/\/user\/lina-muster-2$/);
    expect((await max.businessCard.get(m.id))!.url).toBe(second.url);
    expect((await user(s, 'lina-muster-2')).status).toBe(404);
    // wieder der alte Name: dieselbe Adresse wie früher
    await edit(api, neu, { displayName: 'Lina Muster' });
    expect((await api.businessCard.get(c.id))!.url).toMatch(/\/user\/lina-muster$/);
  });

  it('bremst das Durchprobieren von Namen nach 20 Fehlversuchen', async () => {
    const { s, on } = await team();
    await on();
    for (let i = 0; i < 20; i++) expect((await user(s, `name-${i}`)).status).toBe(404);
    expect((await user(s, 'lina-muster')).status).toBe(404);
  });

  /* ------------------------------------------------ Versand per E-Mail */
  it('geht aus dem eigenen Postfach an genau eine Adresse, mit Link und Kontaktdatei; nur eingeschaltet, nur eigene, begrenzt', async () => {
    const { s, idp, admin, api, c, card, on } = await team();
    const mails: { cfg: { password: string }; msg: { to: string; from: { address: string }; subject: string; text: string; html?: string; attachments: { name: string; mime: string; content: Buffer }[] } }[] = [];
    cardHooks.transport = async (cfg, msg) => (mails.push({ cfg, msg }), { messageId: 'x' });
    expect(await code(api.businessCard.send(c.id, 'gast@example.ch'))).toBe('validation');
    await on();
    // kein Postfach eingetragen
    await expect(api.businessCard.send(c.id, 'gast@example.ch')).rejects.toThrow(/Persönlicher E-Mail-Versand/);
    const box = { smtpHost: 'smtp.example.ch', smtpPort: 465, smtpTls: 'smtps' as const, fromName: 'Lina Muster', smtpUser: 'lina', password: 'geheim', timezone: 'Europe/Zurich', expectedVersion: 0 };
    await api.mail.saveSettings({ ...box, fromAddress: 'lina@example.ch' });
    for (const bad of ['', 'gast', 'a@example.ch, b@example.ch', 'a@example.ch;b@example.ch', 'a@example.ch\r\nBcc: b@example.ch']) expect(await code(api.businessCard.send(c.id, bad)), bad).toBe('validation to');
    expect(mails).toHaveLength(0);

    await api.businessCard.send(c.id, ' gast@example.ch ');
    expect(mails).toHaveLength(1);
    const { cfg, msg } = mails[0]!;
    expect(cfg.password).toBe('geheim');
    expect(msg).toMatchObject({ to: 'gast@example.ch', from: { address: 'lina@example.ch' }, subject: 'Visitenkarte Lina Muster' });
    for (const part of [msg.text, msg.html!]) {
      expect(part).toContain(card.url);
      expect(part).toContain('meine digitale Visitenkarte');
      expect(part).not.toContain('555 77 88');
    }
    expect(msg.attachments).toMatchObject([{ name: 'Lina Muster.vcf', mime: 'text/vcard' }]);
    expect(msg.attachments[0]!.content.toString()).toContain('FN:Lina Muster');

    // die Administration sendet aus ihrem Postfach und nicht im Namen der Person
    await admin.mail.saveSettings({ ...box, fromAddress: 'toni@example.ch', fromName: 'Toni Fischer' });
    await admin.businessCard.send(c.id, 'gast@example.ch');
    expect(mails[1]!.msg.from.address).toBe('toni@example.ch');
    expect(mails[1]!.msg.text).toContain('Visitenkarte von Lina Muster');
    const { api: other } = await loginAs(s, idp, 'sub-max', 'cmx_member', 'Max Test');
    expect(await code(other.businessCard.send(c.id, 'gast@example.ch'))).toBe('forbidden');
    expect((await fetch(`${s.url}/api/v1/contacts/${c.id}/business-card/send`, { method: 'POST' })).status).toBeGreaterThanOrEqual(401);

    for (let i = 1; i < MAX_CARD_MAILS; i++) await api.businessCard.send(c.id, 'gast@example.ch');
    await expect(api.businessCard.send(c.id, 'gast@example.ch')).rejects.toThrow(/pro Stunde/);
    expect(mails).toHaveLength(MAX_CARD_MAILS + 1);
  });
});
