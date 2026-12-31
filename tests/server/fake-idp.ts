import { createHash, createSign, generateKeyPairSync, randomBytes, type KeyObject } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach } from 'vitest';

/**
 * Test-Identitätsanbieter (OIDC) für isolierte Negativtests. Verhält sich wie Pocket ID (RS256, groups-Claim,
 * PKCE, client_secret_basic), lässt sich aber gezielt manipulieren (falsche Signatur, aud, iss, exp, nonce …).
 */
export interface FakeIdp {
  issuer: string;
  clientId: string;
  clientSecret: string;
  /** Claims für den nächsten ausgestellten Code (überschreibt Standard) */
  nextClaims: Record<string, unknown>;
  /** Manipulationen am nächsten Token */
  tamper: { signWith?: KeyObject; alg?: string; header?: Record<string, unknown> };
  /** Code ausstellen wie /authorize nach erfolgreicher Anmeldung */
  issueCode(authorizeUrl: string): string;
  /** Logout-Token signieren (Back-Channel Logout) */
  logoutToken(claims: Record<string, unknown>, key?: KeyObject): string;
  sign(header: Record<string, unknown>, claims: Record<string, unknown>, key?: KeyObject): string;
  otherKey: KeyObject;
  down: boolean;
  tokenRequests: number;
  /** Pushed Authorization Requests anbieten (wie Pocket ID); aus = fremder Anbieter */
  par: boolean;
  /** Parameter der letzten Anfrage (aus PAR oder Adresse) */
  lastRequest: URLSearchParams;
}

const servers: Server[] = [];
afterEach(async () => {
  while (servers.length) await new Promise<void>((r) => servers.pop()!.close(() => r()));
});

export async function startFakeIdp(): Promise<FakeIdp> {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const other = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
  const kid = 'k1';
  const codes = new Map<string, { challenge: string; nonce: string; claims: Record<string, unknown>; redirect: string }>();
  const pushed = new Map<string, URLSearchParams>();
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');

  const idp: FakeIdp = {
    issuer: '',
    clientId: 'cmx-test-client',
    clientSecret: randomBytes(16).toString('hex'),
    nextClaims: {},
    tamper: {},
    down: false,
    tokenRequests: 0,
    par: true,
    lastRequest: new URLSearchParams(),
    otherKey: other,
    sign(header, claims, key = privateKey) {
      const input = `${b64(header)}.${b64(claims)}`;
      const sig = header.alg === 'none' ? '' : createSign('RSA-SHA256').update(input).sign(key).toString('base64url');
      return `${input}.${sig}`;
    },
    issueCode(authorizeUrl) {
      const u = new URL(authorizeUrl);
      const uri = u.searchParams.get('request_uri');
      const q = uri ? pushed.get(uri)! : u.searchParams;
      idp.lastRequest = q;
      if (q.get('code_challenge_method') !== 'S256' || !q.get('code_challenge') || q.get('response_type') !== 'code' || q.get('client_id') !== idp.clientId) throw new Error('ungültige Autorisierungsanfrage');
      const code = randomBytes(16).toString('hex');
      codes.set(code, { challenge: q.get('code_challenge')!, nonce: q.get('nonce')!, claims: { ...idp.nextClaims }, redirect: q.get('redirect_uri')! });
      return code;
    },
    logoutToken(claims, key = privateKey) {
      const now = Math.floor(Date.now() / 1000);
      return idp.sign({ alg: 'RS256', kid, typ: 'logout+jwt' }, { iss: idp.issuer, aud: idp.clientId, iat: now, exp: now + 120, jti: randomBytes(8).toString('hex'), events: { 'http://schemas.openid.net/event/backchannel-logout': {} }, ...claims }, key);
    },
  };

  const server = createServer(async (req, res) => {
    const url = new URL(req.url!, idp.issuer);
    if (idp.down) return void res.writeHead(503).end();
    const json = (code: number, body: unknown) => res.writeHead(code, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
    if (url.pathname === '/.well-known/openid-configuration')
      return json(200, { issuer: idp.issuer, authorization_endpoint: `${idp.issuer}/authorize`, token_endpoint: `${idp.issuer}/token`, jwks_uri: `${idp.issuer}/jwks`, end_session_endpoint: `${idp.issuer}/end-session`, ...(idp.par ? { pushed_authorization_request_endpoint: `${idp.issuer}/par` } : {}), id_token_signing_alg_values_supported: ['RS256'] });
    if (url.pathname === '/jwks') return json(200, { keys: [{ ...publicKey.export({ format: 'jwk' }), kid, use: 'sig', alg: 'RS256' }] });
    if (url.pathname === '/par' && req.method === 'POST') {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      if (Buffer.from(String(req.headers.authorization ?? '').replace(/^Basic /, ''), 'base64').toString() !== `${idp.clientId}:${idp.clientSecret}`) return json(401, { error: 'invalid_client' });
      const uri = `urn:ietf:params:oauth:request_uri:${randomBytes(16).toString('hex')}`;
      pushed.set(uri, new URLSearchParams(Buffer.concat(chunks).toString()));
      return json(201, { request_uri: uri, expires_in: 60 });
    }
    if (url.pathname === '/token' && req.method === 'POST') {
      idp.tokenRequests++;
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      const body = new URLSearchParams(Buffer.concat(chunks).toString());
      const auth = Buffer.from(String(req.headers.authorization ?? '').replace(/^Basic /, ''), 'base64').toString();
      if (auth !== `${idp.clientId}:${idp.clientSecret}`) return json(401, { error: 'invalid_client' });
      const c = codes.get(body.get('code') ?? '');
      codes.delete(body.get('code') ?? '');
      if (!c) return json(400, { error: 'invalid_grant' });
      const verifier = body.get('code_verifier') ?? '';
      if (createHash('sha256').update(verifier).digest('base64url') !== c.challenge) return json(400, { error: 'invalid_grant', error_description: 'PKCE' });
      if (body.get('redirect_uri') !== c.redirect) return json(400, { error: 'invalid_grant' });
      const now = Math.floor(Date.now() / 1000);
      const claims = { iss: idp.issuer, aud: idp.clientId, sub: 'sub-ada', iat: now, exp: now + 300, nonce: c.nonce, name: 'Ada Test', email: 'ada@example.invalid', groups: ['cmx_admin'], auth_time: now, amr: ['phr'], ...c.claims };
      const header = { alg: idp.tamper.alg ?? 'RS256', kid, typ: 'JWT', ...(idp.tamper.header ?? {}) };
      const idToken = idp.sign(header, claims, idp.tamper.signWith ?? privateKey);
      return json(200, { access_token: 'opaque-access', token_type: 'Bearer', expires_in: 3600, id_token: idToken, refresh_token: 'opaque-refresh' });
    }
    res.writeHead(404).end();
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  servers.push(server);
  idp.issuer = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return idp;
}
