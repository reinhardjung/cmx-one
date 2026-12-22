import { randomCardSlug, type BusinessCard, type BusinessCardInput } from '@cmx/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { resetCardThrottle } from '../../apps/server/src/routes/business-cards';
import { Client, startServer, type TestServer } from './helpers';
import { loginAs, oidcLogin, setupOidc } from './oidc-helpers';

/** Digitale Visitenkarte (Regel 116) */
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(400, 7)]).toString('base64');
const input = ({ enabled, slug, values, hidden, links, color, center, photo }: BusinessCard, o: Partial<BusinessCardInput> = {}): BusinessCardInput => ({ enabled, slug, values, hidden, links, color, center, photo, ...o });
const code = (p: Promise<unknown>) => p.then(() => 'ok', (e: { code?: string; fieldErrors?: { field: string }[] }) => [e.code, ...(e.fieldErrors ?? []).map((f) => f.field)].join(' '));
/** wie Gäste: ohne Anmeldung, ohne Cookies */
const open = (s: TestServer, path: string, init?: RequestInit) => fetch(`${s.url}/api/v1/card/${path}`, init);
const login = async (s: TestServer, role: 'admin' | 'readonly' = 'admin') => {
  const c = new Client(s.url);
  await c.login(role);
  return c.api();
};
beforeEach(resetCardThrottle);

describe('Visitenkarte', () => {
  it('ist vorausgefüllt und aus; öffentlich erst nach dem Einschalten, mit Foto und Kontaktdatei', async () => {
    const s = await startServer({ cardOrigin: 'https://karte.example.ch' });
    const api = await login(s);
    const c = await api.businessCard.get();
    expect(c).toMatchObject({ saved: false, enabled: false, version: 0, baseUrl: 'https://karte.example.ch/' });
    expect(c.values).toMatchObject({ firstName: 'Toni', lastName: 'Fischer' });
    const off = await api.businessCard.save(input(c, { photo: JPEG }), 0);
    expect((await open(s, c.slug)).status).toBe(404);

    const on = await api.businessCard.save(input(off, { enabled: true, links: [{ kind: 'linkedin', url: 'linkedin.com/in/toni' }] }), off.version);
    expect(on).toMatchObject({ saved: true, enabled: true, version: 2, links: [{ kind: 'linkedin', url: 'linkedin.com/in/toni' }], photo: JPEG });
    const page = await open(s, c.slug);
    expect(page.status).toBe(200);
    expect(page.headers.get('x-robots-tag')).toContain('noindex');
    expect(page.headers.get('content-security-policy')).toContain("default-src 'none'");
    expect(page.headers.get('set-cookie')).toBeNull();
    const html = await page.text();
    expect(html).toContain('Toni Fischer');
    expect(html).toContain('https://linkedin.com/in/toni');
    const foto = await open(s, `${c.slug}/foto`);
    expect(foto.headers.get('content-type')).toBe('image/jpeg');
    expect(Buffer.from(await foto.arrayBuffer()).toString('base64')).toBe(JPEG);
    const vcf = await open(s, `${c.slug}/kontakt.vcf`);
    expect(vcf.headers.get('content-type')).toBe('text/vcard; charset=utf-8');
    expect((await vcf.text()).replace(/\r\n /g, '')).toContain(`PHOTO;ENCODING=b;TYPE=JPEG:${JPEG}`);
    // Gross geschrieben abgetippt geht auch; nur lesen
    expect((await open(s, c.slug.toUpperCase())).status).toBe(200);
    expect((await open(s, c.slug, { method: 'POST' })).status).not.toBe(200);
  });

  it('Ausgeblendetes verlässt den Server nicht', async () => {
    const s = await startServer();
    const api = await login(s);
    const c = await api.businessCard.get();
    await api.businessCard.save(input(c, { enabled: true, photo: JPEG, values: { ...c.values, mobile: '+41 79 555 77 88', street: 'Geheimweg 3' }, hidden: ['mobile', 'address', 'photo'] }), 0);
    const all = (await (await open(s, c.slug)).text()) + (await (await open(s, `${c.slug}/kontakt.vcf`)).text());
    for (const x of ['555 77 88', '795557788', 'Geheimweg', 'PHOTO']) expect(all, x).not.toContain(x);
    expect((await open(s, `${c.slug}/foto`)).status).toBe(404);
  });

  it('folgt der Firma, solange die Angabe unverändert ist; Eigenes und Leeres bleibt', async () => {
    const s = await startServer();
    const api = await login(s);
    const c = await api.businessCard.get();
    expect(c.values.company).not.toBe('');
    await api.businessCard.save(input(c, { enabled: true, values: { ...c.values, jobTitle: 'Leitung', website: '' } }), 0);
    await s.db.query("UPDATE contact SET company_name = 'Neue Firma AG', website = 'https://neu.example' WHERE is_own_company");
    const html = await (await open(s, c.slug)).text();
    expect(html).toContain('Neue Firma AG');
    expect(html).toContain('Leitung');
    expect(html).not.toContain('neu.example');
  });

  it('neuer Link macht den alten ungültig; vergebene Adresse und veraltete Fassung werden abgelehnt', async () => {
    const { srv: s, idp } = await setupOidc();
    const { api: admin } = await loginAs(s, idp, 'sub-toni', 'cmx_admin', 'Toni Fischer');
    const { api: member } = await loginAs(s, idp, 'sub-lina', 'cmx_member', 'Lina Muster');
    const a = await admin.businessCard.get();
    const a1 = await admin.businessCard.save(input(a, { enabled: true, slug: 'toni' }), 0);
    const m = await member.businessCard.get();
    expect(m.saved).toBe(false);
    expect(await code(member.businessCard.save(input(m, { slug: 'toni' }), 0))).toBe('validation slug');
    expect(await code(admin.businessCard.save(input(a1), 0))).toBe('conflict');
    expect(await code(admin.businessCard.save(input(a1, { photo: Buffer.from('<svg/>').toString('base64') }), 1))).toBe('validation photo');
    const slug = randomCardSlug();
    await admin.businessCard.save(input(a1, { slug }), 1);
    expect((await open(s, 'toni')).status).toBe(404);
    expect((await open(s, slug)).status).toBe(200);
  });

  it('verschwindet mit dem Benutzer; Administration sieht und schaltet fremde Karten aus, andere nicht', async () => {
    const { srv: s, idp } = await setupOidc();
    const { api: member } = await loginAs(s, idp, 'sub-lina', 'cmx_member', 'Lina Muster');
    const m = await member.businessCard.get();
    const m1 = await member.businessCard.save(input(m, { enabled: true, slug: 'mitglied' }), 0);
    const { api: admin } = await loginAs(s, idp, 'sub-toni', 'cmx_admin', 'Toni Fischer');
    const [t] = await admin.businessCard.team();
    expect(t!.url).toContain('/mitglied');
    expect(await code(member.businessCard.team())).toBe('forbidden');
    expect(await code(member.businessCard.disable(t!.userId))).toBe('forbidden');

    await s.db.query('UPDATE app_user SET active = false WHERE id = $1', [t!.userId]);
    expect((await open(s, 'mitglied')).status).toBe(404);
    expect(await admin.businessCard.team()).toEqual([]);
    await s.db.query('UPDATE app_user SET active = true WHERE id = $1', [t!.userId]);
    expect((await open(s, 'mitglied')).status).toBe(200);
    await admin.businessCard.disable(t!.userId);
    expect((await open(s, 'mitglied')).status).toBe(404);
    // die Person kann nicht versehentlich mit ihrem alten Stand wieder einschalten
    expect(await code(member.businessCard.save(input(m1), m1.version))).toBe('conflict');
  });

  it('ist aus, sobald Pocket ID der Person die CMX-Gruppe entzogen hat und die Anmeldung abgelehnt wird', async () => {
    const { srv, idp } = await setupOidc();
    const { api } = await loginAs(srv, idp, 'sub-lina', 'cmx_member', 'Lina Muster');
    const c = await api.businessCard.get();
    expect(c.values).toMatchObject({ firstName: 'Lina', lastName: 'Muster' });
    await api.businessCard.save(input(c, { enabled: true }), 0);
    expect((await open(srv, c.slug)).status).toBe(200);
    idp.nextClaims = { sub: 'sub-lina', groups: [] };
    expect((await oidcLogin(srv, idp)).location).toBe('/?auth_error=denied');
    expect((await open(srv, c.slug)).status).toBe(404);
  });

  it('bremst das Durchprobieren von Adressen, nicht aber viele Aufrufe einer Karte', async () => {
    const s = await startServer();
    const api = await login(s);
    const c = await api.businessCard.get();
    await api.businessCard.save(input(c, { enabled: true }), 0);
    for (let i = 0; i < 70; i++) expect((await open(s, c.slug)).status).toBe(200);
    for (let i = 0; i < 60; i++) expect((await open(s, randomCardSlug())).status).toBe(404);
    expect((await open(s, c.slug)).status).toBe(404);
  });

  it('auch mit Nur-Lese-Rolle gehört die eigene Karte der Person', async () => {
    const s = await startServer();
    const api = await login(s, 'readonly');
    const c = await api.businessCard.get();
    expect((await api.businessCard.save(input(c, { enabled: true }), 0)).enabled).toBe(true);
  });

  it('ohne Anmeldung ist nur die Karte erreichbar', async () => {
    const s = await startServer();
    for (const p of ['business-card', 'business-cards']) expect((await fetch(`${s.url}/api/v1/${p}`)).status, p).toBe(401);
  });
});
