import { ApiError, TOOL_GROUPS } from '@cmx/contracts';
import { createHash, createPublicKey, randomBytes, verify as verifySig, type JsonWebKeyInput, type KeyObject } from 'node:crypto';
import type { OidcConfig } from '../config';

/**
 * OIDC-Client für Pocket ID: Authorization Code Flow mit PKCE (S256), vertraulicher Client (client_secret_basic).
 * Ohne Fremdbibliothek: Discovery, JWKS (mit Rotation), ID-Token- und Logout-Token-Prüfung nach OIDC Core / Back-Channel Logout.
 * Tokens verlassen den Server nie; der Browser erhält nur das Sitzungscookie.
 */
export interface Discovery {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
  end_session_endpoint?: string;
  pushed_authorization_request_endpoint?: string;
  id_token_signing_alg_values_supported?: string[];
}

export interface IdClaims {
  iss: string;
  sub: string;
  aud: string | string[];
  exp: number;
  iat: number;
  nonce?: string;
  azp?: string;
  /** Zeitpunkt der Anmeldung bei Pocket ID (Sekunden) */
  auth_time?: number;
  /** Art der Anmeldung (RFC 8176), z. B. phr = Passkey */
  amr?: string[];
  sid?: string;
  email?: string;
  name?: string;
  display_name?: string;
  given_name?: string;
  family_name?: string;
  preferred_username?: string;
  groups?: string[];
}

const TIMEOUT_MS = 8000;
const CLOCK_SKEW_S = 60;
const ALGS: Record<string, { hash: string; kty: string }> = {
  RS256: { hash: 'sha256', kty: 'RSA' },
  RS384: { hash: 'sha384', kty: 'RSA' },
  RS512: { hash: 'sha512', kty: 'RSA' },
  ES256: { hash: 'sha256', kty: 'EC' },
  ES384: { hash: 'sha384', kty: 'EC' },
};

export const b64url = (b: Buffer) => b.toString('base64url');
export const randomToken = (bytes = 32) => b64url(randomBytes(bytes));
export const pkceChallenge = (verifier: string) => b64url(createHash('sha256').update(verifier).digest());

export class OidcError extends Error {
  constructor(
    readonly reason: 'unavailable' | 'invalid_token' | 'token_exchange' | 'config',
    message: string,
  ) {
    super(message);
  }
}

async function getJson<T>(url: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    throw new OidcError('unavailable', 'Pocket ID ist nicht erreichbar.');
  }
  const text = await res.text();
  if (!res.ok) throw new OidcError(init.method === 'POST' ? 'token_exchange' : 'unavailable', `Pocket ID antwortet mit ${res.status}.`);
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new OidcError('unavailable', 'Ungültige Antwort von Pocket ID.');
  }
}

export class OidcClient {
  private discovery: { value: Discovery; at: number } | null = null;
  private keys = new Map<string, KeyObject>();
  private keysAt = 0;

  constructor(
    readonly cfg: OidcConfig,
    private readonly now: () => number = () => Date.now(),
  ) {}

  /** Server-zu-Server-Adresse: öffentlichen Issuer-Präfix durch die interne Adresse ersetzen (falls konfiguriert). */
  private internal(url: string): string {
    const { issuer, internalUrl } = this.cfg;
    return internalUrl && (url === issuer || url.startsWith(`${issuer}/`)) ? internalUrl + url.slice(issuer.length) : url;
  }

  async meta(): Promise<Discovery> {
    if (this.discovery && this.now() - this.discovery.at < 3600_000) return this.discovery.value;
    const d = await getJson<Discovery>(this.internal(`${this.cfg.issuer}/.well-known/openid-configuration`));
    if (d.issuer !== this.cfg.issuer) throw new OidcError('config', 'Issuer der Discovery stimmt nicht mit der Konfiguration überein.');
    for (const k of ['authorization_endpoint', 'token_endpoint', 'jwks_uri'] as const) if (typeof d[k] !== 'string') throw new OidcError('config', `Discovery ohne ${k}.`);
    this.discovery = { value: d, at: this.now() };
    return d;
  }

  private async key(kid: string | undefined, alg: string): Promise<KeyObject> {
    const pick = () => {
      if (kid) return this.keys.get(kid);
      const all = [...this.keys.values()];
      return all.length === 1 ? all[0] : undefined;
    };
    let k = pick();
    // Unbekannte kid → JWKS neu laden (Schlüsselrotation), höchstens alle 30 s
    if (!k && this.now() - this.keysAt > 30_000) {
      const jwks = await getJson<{ keys: (JsonWebKeyInput['key'] & { kid?: string; use?: string; alg?: string })[] }>(this.internal((await this.meta()).jwks_uri));
      this.keys.clear();
      for (const j of jwks.keys ?? []) {
        if (j.use && j.use !== 'sig') continue;
        try {
          this.keys.set(j.kid ?? '', createPublicKey({ key: j, format: 'jwk' }));
        } catch {
          /* ungültigen Schlüssel ignorieren */
        }
      }
      this.keysAt = this.now();
      k = pick();
    }
    if (!k || k.asymmetricKeyType?.toUpperCase().replace('-', '') !== (ALGS[alg]!.kty === 'RSA' ? 'RSA' : 'EC')) throw new OidcError('invalid_token', 'Kein passender Signaturschlüssel.');
    return k;
  }

  /** Signatur + Pflichtclaims prüfen. Nur asymmetrische Algorithmen, nie „none“ oder HS*. */
  async verifyJwt(token: string): Promise<{ header: Record<string, unknown>; claims: Record<string, unknown> }> {
    const parts = token.split('.');
    if (parts.length !== 3 || token.length > 16_000) throw new OidcError('invalid_token', 'Ungültiges Token.');
    let header: Record<string, unknown>;
    let claims: Record<string, unknown>;
    try {
      header = JSON.parse(Buffer.from(parts[0]!, 'base64url').toString('utf8'));
      claims = JSON.parse(Buffer.from(parts[1]!, 'base64url').toString('utf8'));
    } catch {
      throw new OidcError('invalid_token', 'Ungültiges Token.');
    }
    const alg = String(header.alg);
    if (!ALGS[alg]) throw new OidcError('invalid_token', `Signaturverfahren ${alg} nicht erlaubt.`);
    const key = await this.key(typeof header.kid === 'string' ? header.kid : undefined, alg);
    const ok = verifySig(ALGS[alg]!.hash, Buffer.from(`${parts[0]}.${parts[1]}`), ALGS[alg]!.kty === 'EC' ? { key, dsaEncoding: 'ieee-p1363' } : key, Buffer.from(parts[2]!, 'base64url'));
    if (!ok) throw new OidcError('invalid_token', 'Signatur ungültig.');
    const nowS = Math.floor(this.now() / 1000);
    if (claims.iss !== this.cfg.issuer) throw new OidcError('invalid_token', 'Aussteller (iss) ungültig.');
    const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (!aud.includes(this.cfg.clientId)) throw new OidcError('invalid_token', 'Empfänger (aud) ungültig.');
    if (aud.length > 1 && claims.azp !== this.cfg.clientId) throw new OidcError('invalid_token', 'azp ungültig.');
    if (typeof claims.iat !== 'number' || claims.iat > nowS + CLOCK_SKEW_S) throw new OidcError('invalid_token', 'Ausstellungszeit (iat) ungültig.');
    return { header, claims };
  }

  async verifyIdToken(token: string, nonce: string): Promise<IdClaims> {
    const { claims } = await this.verifyJwt(token);
    const nowS = Math.floor(this.now() / 1000);
    if (typeof claims.exp !== 'number' || claims.exp < nowS - CLOCK_SKEW_S) throw new OidcError('invalid_token', 'Token abgelaufen.');
    if (claims.nonce !== nonce) throw new OidcError('invalid_token', 'Nonce stimmt nicht überein.');
    if (typeof claims.sub !== 'string' || !claims.sub || claims.sub.length > 255) throw new OidcError('invalid_token', 'Subjekt (sub) fehlt.');
    return claims as unknown as IdClaims;
  }

  /** OIDC Back-Channel Logout 1.0: logout_token prüfen (events-Claim, kein nonce, sub oder sid). */
  async verifyLogoutToken(token: string): Promise<{ sub?: string; sid?: string }> {
    const { header, claims } = await this.verifyJwt(token);
    if (header.typ !== undefined && header.typ !== 'logout+jwt' && header.typ !== 'JWT') throw new OidcError('invalid_token', 'Falscher Tokentyp.');
    const events = claims.events as Record<string, unknown> | undefined;
    if (!events || typeof events !== 'object' || !('http://schemas.openid.net/event/backchannel-logout' in events)) throw new OidcError('invalid_token', 'Kein Logout-Ereignis.');
    if ('nonce' in claims) throw new OidcError('invalid_token', 'Logout-Token darf keine nonce enthalten.');
    const nowS = Math.floor(this.now() / 1000);
    if (typeof claims.exp === 'number' && claims.exp < nowS - CLOCK_SKEW_S) throw new OidcError('invalid_token', 'Token abgelaufen.');
    const sub = typeof claims.sub === 'string' ? claims.sub : undefined;
    const sid = typeof claims.sid === 'string' ? claims.sid : undefined;
    if (!sub && !sid) throw new OidcError('invalid_token', 'sub oder sid erforderlich.');
    return { sub, sid };
  }

  /** Vertraulicher Client: client_secret_basic */
  private basic(): string {
    return `Basic ${Buffer.from(`${encodeURIComponent(this.cfg.clientId)}:${encodeURIComponent(this.cfg.clientSecret)}`).toString('base64')}`;
  }

  private authorizationParams(p: { state: string; nonce: string; verifier: string }): Record<string, string> {
    return {
      response_type: 'code',
      client_id: this.cfg.clientId,
      redirect_uri: this.cfg.redirectUri,
      scope: 'openid profile email groups',
      state: p.state,
      nonce: p.nonce,
      code_challenge: pkceChallenge(p.verifier),
      code_challenge_method: 'S256',
    };
  }

  async authorizationUrl(p: { state: string; nonce: string; verifier: string }): Promise<string> {
    const u = new URL((await this.meta()).authorization_endpoint);
    u.search = new URLSearchParams(this.authorizationParams(p)).toString();
    return u.toString();
  }

  /**
   * Neue Anmeldung mit Passkey verlangen, auch bei bestehender Sitzung (prompt=login). Die Anfrage geht vorab vom Server an
   * Pocket ID (PAR, RFC 9126): So sieht der Browser weder nonce noch prompt und kann die Pflicht nicht herausnehmen.
   * pushed=false: Der Anbieter kennt PAR nicht; dann muss das Token den Passkey selbst nennen.
   */
  async reauthenticationUrl(p: { state: string; nonce: string; verifier: string }): Promise<{ url: string; pushed: boolean }> {
    const m = await this.meta();
    const u = new URL(m.authorization_endpoint);
    const params = { ...this.authorizationParams(p), prompt: 'login', max_age: '0' };
    if (!m.pushed_authorization_request_endpoint) {
      u.search = new URLSearchParams(params).toString();
      return { url: u.toString(), pushed: false };
    }
    const r = await getJson<{ request_uri?: string }>(this.internal(m.pushed_authorization_request_endpoint), {
      method: 'POST',
      headers: { Authorization: this.basic(), 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams(params).toString(),
    });
    if (typeof r.request_uri !== 'string') throw new OidcError('token_exchange', 'Antwort ohne request_uri.');
    u.search = new URLSearchParams({ client_id: this.cfg.clientId, request_uri: r.request_uri }).toString();
    return { url: u.toString(), pushed: true };
  }

  async exchangeCode(code: string, verifier: string): Promise<{ id_token: string }> {
    const m = await this.meta();
    const r = await getJson<{ id_token?: string; token_type?: string }>(this.internal(m.token_endpoint), {
      method: 'POST',
      headers: { Authorization: this.basic(), 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: this.cfg.redirectUri, code_verifier: verifier }).toString(),
    });
    if (typeof r.id_token !== 'string') throw new OidcError('token_exchange', 'Antwort ohne ID-Token.');
    // Access-/Refresh-Token werden bewusst verworfen: CMX benötigt keinen Zugriff auf Pocket-ID-APIs.
    return { id_token: r.id_token };
  }

  async endSessionUrl(idTokenHint: string | null): Promise<string | null> {
    const m = await this.meta().catch(() => null);
    if (!m?.end_session_endpoint) return null;
    const u = new URL(m.end_session_endpoint);
    const q = new URLSearchParams({ client_id: this.cfg.clientId, post_logout_redirect_uri: this.cfg.postLogoutRedirectUri });
    if (idTokenHint) q.set('id_token_hint', idTokenHint);
    u.search = q.toString();
    return u.toString();
  }
}

/** Rolle aus Pocket-ID-Gruppen; höchste Rolle gewinnt. Ohne CMX-Gruppe kein Zugang (null). */
export function roleFromGroups(groups: unknown, map: OidcConfig['groups']): 'admin' | 'member' | 'readonly' | null {
  const g = Array.isArray(groups) ? groups.filter((x): x is string => typeof x === 'string') : [];
  if (g.includes(map.admin)) return 'admin';
  if (g.includes(map.member)) return 'member';
  if (g.includes(map.readonly)) return 'readonly';
  return null;
}

/** Tool-Gruppen (cmx_tool_*, Regel 97) aus dem Claim „groups“: nur bekannte Namen, sortiert, ohne Doppelte. */
export function toolGroupsFrom(groups: unknown): string[] {
  const known = new Set(Object.values(TOOL_GROUPS));
  const g = Array.isArray(groups) ? groups.filter((x): x is string => typeof x === 'string' && known.has(x)) : [];
  return [...new Set(g)].sort();
}

export const toApiError = (e: unknown) => (e instanceof OidcError && e.reason === 'unavailable' ? new ApiError('unavailable', e.message) : e);
