import { sid } from '@cmx/fixtures';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../apps/server/src/config';
import { Client, startServer } from './helpers';

/** Berechtigungs- und Sicherheitstests (SECURITY.md, docs/phase-0/04-sicherheitsmodell.md). */
describe('Authentifizierung und Sitzung', () => {
  it('ohne Sitzung: 401 für Daten, Health öffentlich', async () => {
    const s = await startServer();
    const c = new Client(s.url);
    expect((await c.req('GET', '/api/v1/contacts')).status).toBe(401);
    expect((await c.req('GET', '/api/v1/session')).status).toBe(401);
    expect((await c.req('GET', '/api/v1/health')).status).toBe(200);
  });
  it('Sitzungscookie ist HttpOnly + SameSite=Strict; Token nur als Hash gespeichert', async () => {
    const s = await startServer();
    const r = await fetch(`${s.url}/api/v1/dev/login`, { method: 'POST', headers: { Origin: s.config.publicOrigin, 'Content-Type': 'application/json' }, body: '{}' });
    const cookies = r.headers.getSetCookie();
    const session = cookies.find((c) => c.startsWith('cmx_session='))!;
    expect(session).toMatch(/HttpOnly/);
    expect(session).toMatch(/SameSite=Strict/);
    const token = session.split(';')[0]!.split('=')[1]!;
    const rows = await s.db.query('SELECT token_hash FROM user_session');
    expect(rows.rows.every((x) => !x.token_hash.toString('utf8').includes(token))).toBe(true);
  });
  it('Abmelden widerruft die Sitzung serverseitig', async () => {
    const s = await startServer();
    const c = new Client(s.url);
    await c.login();
    const cookie = c.jar.get('cmx_session')!;
    const out = await c.req('POST', '/api/v1/session/logout');
    expect(out.status).toBe(200);
    expect(await out.json()).toEqual({ redirect: null }); // Entwicklungssitzung: keine zentrale Abmeldung
    const replay = await fetch(`${s.url}/api/v1/contacts`, { headers: { Cookie: `cmx_session=${cookie}` } });
    expect(replay.status).toBe(401);
  });
  it('Entwicklungssitzungen sind ungültig, sobald CMX_DEV_LOGIN aus ist', async () => {
    const s = await startServer();
    const c = new Client(s.url);
    await c.login();
    const prod = await startServer({ devLogin: false }, s.db);
    const r = await fetch(`${prod.url}/api/v1/contacts`, { headers: { Cookie: `cmx_session=${c.jar.get('cmx_session')}` } });
    expect(r.status).toBe(401);
    expect((await fetch(`${prod.url}/api/v1/dev/login`, { method: 'POST', headers: { Origin: prod.config.publicOrigin } })).status).toBe(404);
  });
  it('Produktionskonfiguration verbietet Entwicklungsanmeldung und unsichere Cookies', () => {
    const base = {
      NODE_ENV: 'production',
      CMX_DATABASE_URL: 'postgres://x',
      CMX_PUBLIC_ORIGIN: 'https://cmx.example.invalid',
      CMX_OIDC_ISSUER: 'https://id.example.invalid',
      CMX_OIDC_CLIENT_ID: 'cmx',
      CMX_OIDC_CLIENT_SECRET: 'test-secret-nicht-produktiv',
      CMX_INSTANCE_KEY: Buffer.alloc(32, 7).toString('base64'),
    };
    expect(() => loadConfig({ ...base, CMX_DEV_LOGIN: '1' })).toThrow(/verboten/);
    expect(() => loadConfig({ ...base, CMX_COOKIE_SECURE: 'false' })).toThrow(/verboten/);
    expect(() => loadConfig({ ...base, CMX_PUBLIC_ORIGIN: 'http://cmx.example.invalid' })).toThrow(/https/);
    expect(loadConfig(base).devLogin).toBe(false);
    // Produktion ohne Pocket ID oder ohne Instanzschlüssel startet nicht (kein Betrieb ohne Anmeldung/Verschlüsselung)
    expect(() => loadConfig({ ...base, CMX_OIDC_ISSUER: '' })).toThrow(/Pocket ID/);
    expect(() => loadConfig({ ...base, CMX_INSTANCE_KEY: '' })).toThrow(/CMX_INSTANCE_KEY/);
    expect(() => loadConfig({ ...base, CMX_OIDC_ISSUER: 'http://id.example.invalid' })).toThrow(/https/);
    expect(() => loadConfig({ ...base, CMX_INSTANCE_KEY: 'kurz' })).toThrow(/32 Byte/);
  });
});

describe('CSRF und Herkunft', () => {
  it('Mutation ohne CSRF-Token → 403', async () => {
    const s = await startServer();
    const c = new Client(s.url);
    await c.login();
    const r = await c.req('POST', `/api/v1/contacts/${sid(3, 1)}/archive`, { archived: true }, { 'X-CSRF-Token': 'falsch' });
    expect(r.status).toBe(403);
  });
  it('Mutation von fremder Herkunft → 403, auch mit gültigem Token', async () => {
    const s = await startServer();
    const c = new Client(s.url);
    await c.login();
    const evil = new Client(s.url, 'https://evil.example.invalid');
    evil.jar = c.jar;
    const r = await evil.req('POST', `/api/v1/contacts/${sid(3, 1)}/archive`, { archived: true });
    expect(r.status).toBe(403);
  });
  it('Sicherheitsheader auf API-Antworten', async () => {
    const s = await startServer();
    const r = await fetch(`${s.url}/api/v1/health`);
    expect(r.headers.get('x-content-type-options')).toBe('nosniff');
    expect(r.headers.get('cache-control')).toBe('no-store');
    expect(r.headers.get('content-security-policy')).toContain("default-src 'none'");
  });
});

describe('Serverseitige Rechteprüfung je Rolle', () => {
  it('readonly: lesen ja, schreiben/löschen/exportieren nein', async () => {
    const s = await startServer();
    const c = new Client(s.url);
    await c.login('readonly');
    const api = c.api();
    expect((await api.contacts.list({ page: 1, pageSize: 5 })).total).toBeGreaterThan(0);
    const contact = await api.contacts.get(sid(3, 1));
    const { id, version, ...rest } = contact;
    await expect(api.contacts.save({ id, expectedVersion: version, data: rest as never })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(api.contacts.remove(id)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(api.portability.exportCsv('contacts')).rejects.toMatchObject({ code: 'forbidden' });
    await expect(api.lookups.create('contact.category', 'Neu')).rejects.toMatchObject({ code: 'forbidden' });
  });
  it('member: keine Systemeinstellungen, kein Gesamt-Audit', async () => {
    const s = await startServer();
    const c = new Client(s.url);
    await c.login('member');
    const api = c.api();
    await expect(api.settings.update({ dateFormat: 'yyyy-MM-dd' })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(api.audit()).rejects.toMatchObject({ code: 'forbidden' });
    expect(Array.isArray(await api.audit('contact', sid(3, 1)))).toBe(true);
  });
  it('individuell entzogenes Recht wirkt serverseitig (user_permission)', async () => {
    const s = await startServer();
    const c = new Client(s.url);
    await c.login('admin');
    await s.db.query("INSERT INTO user_permission (user_id, permission, granted) VALUES ($1, 'servers.read', false)", [sid(1, 1)]);
    const api = c.api();
    await expect(api.servers.list({ page: 1, pageSize: 5 })).rejects.toMatchObject({ code: 'forbidden' });
    expect((await api.search('Server')).every((h) => h.entity !== 'server')).toBe(true);
  });
  it('Clientseitig mitgeschickte Metadaten werden ignoriert (keine fremden IDs/Versionen)', async () => {
    const s = await startServer();
    const c = new Client(s.url);
    await c.login();
    const api = c.api();
    const k = await api.sshKeys.save({ data: { name: 'Neu', fileName: '', publicKey: 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIBq6t1v2nE6wQ2CwQZqv3o7vU3ycV2m5yYz8V3lJH7mN test', fingerprint: 'SHA256:gefaelscht', keyType: 'x', id: sid(1, 1), createdBy: sid(1, 2) } as never });
    expect(k.fingerprint).not.toBe('SHA256:gefaelscht');
    expect(k.keyType).toBe('ssh-ed25519');
    expect(k.id).not.toBe(sid(1, 1));
    expect(k.createdBy).toBe(sid(1, 1));
  });
  it('private Schlüssel werden abgewiesen', async () => {
    const s = await startServer();
    const c = new Client(s.url);
    await c.login();
    await expect(c.api().sshKeys.save({ data: { name: 'X', fileName: 'id', publicKey: '-----BEGIN OPENSSH PRIVATE KEY-----\nabc\n-----END OPENSSH PRIVATE KEY-----' } })).rejects.toMatchObject({ code: 'validation' });
  });
});

describe('Eingaben und Grenzen', () => {
  it('unbekannte Filter/Sortierung → validation (keine SQL-Ausdrücke vom Client)', async () => {
    const s = await startServer();
    const c = new Client(s.url);
    await c.login();
    expect((await c.req('GET', '/api/v1/contacts?f.name%3B%20DROP%20TABLE%20contact=x')).status).toBe(422);
    expect((await c.req('GET', '/api/v1/contacts?sort=1%3BSELECT%20pg_sleep(1)')).status).toBe(422);
    expect((await c.req('GET', `/api/v1/contacts?f.name=${encodeURIComponent("'; DROP TABLE contact; --")}`)).status).toBe(200);
  });
  it('Typfehler werden feldgenau gemeldet, nicht als Serverfehler', async () => {
    const s = await startServer();
    const c = new Client(s.url);
    await c.login();
    const r = await c.req('POST', '/api/v1/projects', { data: { name: 'X', status: 'unbekannt', progress: 'viel', startDate: '2026-13-45' } });
    expect(r.status).toBe(422);
    const body = await r.json();
    expect(body.fieldErrors.map((f: { field: string }) => f.field).sort()).toEqual(['progress', 'startDate', 'status']);
  });
  it('zu grosse JSON-Anfrage → 422', async () => {
    const s = await startServer({ maxJsonBytes: 1000 });
    const c = new Client(s.url);
    await c.login();
    const r = await c.req('POST', '/api/v1/projects', { data: { name: 'x'.repeat(5000) } });
    expect(r.status).toBe(422);
  });
  it('ungültige IDs → 404 statt Serverfehler', async () => {
    const s = await startServer();
    const c = new Client(s.url);
    await c.login();
    expect((await c.req('GET', '/api/v1/contacts/keine-uuid')).status).toBe(404);
    expect((await c.req('GET', '/api/v1/contacts/00000000-0000-4000-8000-000000000999')).status).toBe(404);
  });
});
