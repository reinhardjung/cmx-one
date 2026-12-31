/**
 * E2E gegen echtes Pocket ID (isolierter Test-Container, scripts/pocketid-test.sh) und echtes Backend:
 * richtet Gruppe, synthetische Benutzer und OIDC-Client per Admin-API ein, bereitet die Datenbank vor
 * und startet den Server OHNE Entwicklungsanmeldung (Anmeldung ausschliesslich über Pocket ID).
 */
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import pg from 'pg';

const envFile = Object.fromEntries(readFileSync('var/pocketid-test.env', 'utf8').trim().split('\n').map((l) => l.split(/=(.*)/s).slice(0, 2)));
const PID = envFile.POCKETID_URL; // http://localhost:1412
const API = `${PID.replace('localhost', '127.0.0.1')}/api`;
const H = { 'X-API-KEY': envFile.POCKETID_API_KEY, 'Content-Type': 'application/json' };
const WEB = 'http://localhost:5175';
// Pocket ID 3 (21.12.2026): Verwaltung unter /api/admin/… (users, user-groups, clients statt oidc/clients), wie deploy/pocket-client.py
const V3 = (await fetch(`${API}/admin/users?pagination[limit]=1`, { headers: H })).ok;
const ADMIN = V3 ? `${API}/admin` : API;
const adminPath = (path) => (V3 ? path.replace(/^\/oidc\/clients/, '/clients') : path);
const call = async (method, path, body) => {
  const r = await fetch(`${ADMIN}${adminPath(path)}`, { method, headers: H, body: body ? JSON.stringify(body) : undefined });
  if (!r.ok) throw new Error(`Pocket ID ${method} ${path}: ${r.status} ${await r.text()}`);
  return r.status === 204 ? null : r.json();
};
const list = async (path) => (await call('GET', `${path}?pagination[limit]=100`)).data;

const groups = {};
for (const [name, friendlyName] of [['cmx_admin', 'CMX Admin'], ['cmx_readonly', 'CMX Nur lesen']]) {
  groups[name] = (await list('/user-groups')).find((g) => g.name === name) ?? (await call('POST', '/user-groups', { name, friendlyName }));
}
const users = {};
for (const [username, first, last, group] of [['ada', 'Ada', 'Test', 'cmx_admin'], ['lea', 'Lea', 'Leser', 'cmx_readonly'], ['kim', 'Kim', 'Ohnegruppe', null], ['pia', 'Pia', 'Passkey', 'cmx_admin']]) {
  let u = (await list('/users')).find((x) => x.username === username);
  // Pia legt im Test selbst einen Passkey an (Regel 182): jeder Lauf beginnt ohne
  if (u && username === 'pia') u = void (await call('DELETE', `/users/${u.id}`));
  u ??= await call('POST', '/users', { username, email: `${username}@example.invalid`, firstName: first, lastName: last, displayName: `${first} ${last}`, isAdmin: false });
  await call('PUT', `/users/${u.id}/user-groups`, { userGroupIds: group ? [groups[group].id] : [] });
  users[username] = u.id;
}
for (const c of await list('/oidc/clients')) if (c.name === 'CMX One E2E') await call('DELETE', `/oidc/clients/${c.id}`);
const client = await call('POST', '/oidc/clients', {
  name: 'CMX One E2E',
  callbackURLs: [`${WEB}/auth/callback`],
  logoutCallbackURLs: [`${WEB}/`],
  isPublic: false,
  pkceEnabled: true,
  skipConsent: true,
});
writeFileSync('var/oidc-e2e.json', JSON.stringify({ pocketId: PID, api: API, admin: ADMIN, v3: V3, users }, null, 2), { mode: 0o600 });

const BASE = (process.env.CMX_TEST_PG_URL ?? 'postgres://cmx@127.0.0.1:55432').replace(/\/$/, '');
const env = {
  ...process.env,
  NODE_ENV: 'development',
  CMX_PORT: '8181',
  CMX_PUBLIC_ORIGIN: WEB,
  CMX_DEV_LOGIN: '0',
  CMX_COOKIE_SECURE: 'false',
  CMX_STORAGE_DIR: 'var/oidc-e2e-storage',
  CMX_OIDC_ISSUER: PID,
  CMX_OIDC_CLIENT_ID: client.id,
  CMX_OIDC_CLIENT_SECRET: client.createdSecret.secret,
  CMX_INSTANCE_KEY: randomBytes(32).toString('base64'),
  // Tests sprechen nie mit externen Diensten: Wetter/Ortssuche auf eine unerreichbare lokale Adresse
  CMX_WEATHER_URL: 'http://127.0.0.1:9',
  CMX_GEOCODING_URL: 'http://127.0.0.1:9',
  CMX_ADDRESS_SOURCE_URL: 'http://127.0.0.1:9/addresses.zip',
  CMX_MAP_TILE_URL: 'http://127.0.0.1:9/{z}/{x}/{y}.jpeg',
  CMX_DATABASE_URL: `${BASE}/cmx_oidc_e2e`,
};
const admin = new pg.Client({ connectionString: `${BASE}/postgres` });
await admin.connect();
await admin.query('DROP DATABASE IF EXISTS cmx_oidc_e2e WITH (FORCE)');
await admin.query('CREATE DATABASE cmx_oidc_e2e');
await admin.end();
const seed = spawnSync('node', ['apps/server/dist/dev-seed.js'], { env, stdio: 'inherit' });
if (seed.status !== 0) process.exit(seed.status ?? 1);
const srv = spawn('node', ['apps/server/dist/main.js'], { env, stdio: 'inherit' });
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => srv.kill(sig));
srv.on('exit', (c) => process.exit(c ?? 0));
