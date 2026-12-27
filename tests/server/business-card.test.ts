import { emptyContactInput, randomCardSlug, type BusinessCard, type BusinessCardInput, type CmxApi, type Contact, type ContactInput } from '@cmx/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { resetCardThrottle } from '../../apps/server/src/routes/business-cards';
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
beforeEach(resetCardThrottle);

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
});
