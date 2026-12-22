import { randomBytes } from 'node:crypto';
import { expect } from 'vitest';
import { startFakeIdp, type FakeIdp } from './fake-idp';
import type { ServerConfig } from '../../apps/server/src/config';
import { Client, ORIGIN, startServer, type TestServer } from './helpers';

/** Server mit Test-Identitätsanbieter (OIDC) statt Entwicklungsanmeldung. */
export async function setupOidc(opts: { devLogin?: boolean; internal?: boolean; extra?: Partial<ServerConfig> } = {}): Promise<{ idp: FakeIdp; srv: TestServer }> {
  const idp = await startFakeIdp();
  // internal: öffentlicher Issuer ist unerreichbar, Server-zu-Server-Aufrufe laufen über die interne Adresse
  const internalUrl = opts.internal ? idp.issuer : undefined;
  if (opts.internal) idp.issuer = 'https://login.example.invalid';
  const srv = await startServer({
    devLogin: opts.devLogin ?? false,
    instanceKey: randomBytes(32),
    oidc: {
      issuer: idp.issuer,
      internalUrl,
      clientId: idp.clientId,
      clientSecret: idp.clientSecret,
      groups: { admin: 'cmx_admin', member: 'cmx_member', readonly: 'cmx_readonly' },
      redirectUri: `${ORIGIN}/auth/callback`,
      postLogoutRedirectUri: `${ORIGIN}/`,
    },
    ...opts.extra,
  });
  return { idp, srv };
}

/** Browser-Ablauf: /auth/login → (Anmeldung bei IdP) → /auth/callback */
export async function oidcLogin(srv: TestServer, idp: FakeIdp, c = new Client(srv.url), mutate?: (cb: URL) => void): Promise<{ c: Client; location: string }> {
  const start = await c.fetch(`${srv.url}/auth/login?returnTo=${encodeURIComponent('#/contacts?module=start')}`, { redirect: 'manual' });
  expect(start.status).toBe(302);
  const authorize = start.headers.get('location')!;
  const state = new URL(authorize).searchParams.get('state')!;
  const cb = new URL(`${srv.url}/auth/callback`);
  cb.searchParams.set('code', idp.issueCode(authorize));
  cb.searchParams.set('state', state);
  mutate?.(cb);
  const done = await c.fetch(cb.toString(), { redirect: 'manual' });
  expect(done.status).toBe(302);
  return { c, location: done.headers.get('location')! };
}

/** Benutzer mit eigener Identität und Gruppe anmelden; liefert Client + API + Benutzer-ID. */
export async function loginAs(srv: TestServer, idp: FakeIdp, sub: string, group: 'cmx_admin' | 'cmx_member' | 'cmx_readonly', name = sub) {
  idp.nextClaims = { sub, groups: [group], name, email: `${sub}@example.invalid` };
  const { c } = await oidcLogin(srv, idp);
  const api = c.api();
  const s = await api.auth.session();
  if (!s) throw new Error(`Anmeldung ${sub} fehlgeschlagen`);
  return { c, api, id: s.user.id };
}
