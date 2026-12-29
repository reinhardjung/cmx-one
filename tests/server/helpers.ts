import type { Role } from '@cmx/contracts';
import { randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { afterEach } from 'vitest';
import { createApp } from '../../apps/server/src/app';
import { loadConfig, type ServerConfig } from '../../apps/server/src/config';
import { createPool, type Db } from '../../apps/server/src/db/pool';
import { createHttpApi } from '../../apps/web/src/adapters/http/http-api';
import type { Harness } from '../contract/suite';
import { ADMIN_URL, dbUrl, TEMPLATE } from './env';

export const ORIGIN = 'http://localhost:5173';

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!().catch(() => undefined);
});

/** Frische Datenbank als Kopie der Vorlage (Migrationen + Seed). */
export const freshDb = () => createDb(TEMPLATE);
/** Leere Datenbank ohne Migrationen */
export const emptyDb = () => createDb('template0');

async function createDb(template: string): Promise<{ db: Db; name: string }> {
  const name = `cmx_t_${randomBytes(6).toString('hex')}`;
  const admin = new pg.Client({ connectionString: ADMIN_URL });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${name} TEMPLATE ${template}`);
  await admin.end();
  const db = createPool(dbUrl(name), 12);
  cleanups.push(async () => {
    await db.end();
    const a = new pg.Client({ connectionString: ADMIN_URL });
    await a.connect();
    await a.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    await a.end();
  });
  return { db, name };
}

export interface TestServer {
  db: Db;
  url: string;
  config: ServerConfig;
  server: Server;
}

export async function startServer(overrides: Partial<ServerConfig> = {}, existing?: Db): Promise<TestServer> {
  const db = existing ?? (await freshDb()).db;
  const storageDir = await mkdtemp(join(tmpdir(), 'cmx-storage-'));
  const config = { ...loadConfig({ CMX_DATABASE_URL: 'postgres://unused', NODE_ENV: 'test', CMX_DEV_LOGIN: '1', CMX_COOKIE_SECURE: 'false', CMX_PUBLIC_ORIGIN: ORIGIN }), storageDir, maxUploadBytes: 1024 * 1024, instanceKey: randomBytes(32), ...overrides };
  const app = createApp({ db, config, log: () => undefined });
  const server = createServer((req, res) => void app(req, res));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  cleanups.push(async () => {
    await new Promise<void>((r) => server.close(() => r()));
    await rm(storageDir, { recursive: true, force: true });
  });
  return { db, url, config, server };
}

/** Minimaler Browser-Ersatz: Cookie-Jar + Origin-Header (wie ein Browser bei gleicher Herkunft). */
export class Client {
  jar = new Map<string, string>();
  constructor(readonly base: string, readonly origin: string = ORIGIN) {}
  fetch: typeof fetch = async (input, init = {}) => {
    const headers = new Headers(init.headers);
    if (this.jar.size) headers.set('Cookie', [...this.jar].map(([k, v]) => `${k}=${v}`).join('; '));
    if (init.method && init.method !== 'GET') headers.set('Origin', this.origin);
    const res = await fetch(input, { ...init, headers, duplex: init.body instanceof ReadableStream || (typeof File !== 'undefined' && init.body instanceof File) ? 'half' : undefined } as RequestInit);
    for (const c of res.headers.getSetCookie()) {
      const [kv] = c.split(';');
      const i = kv!.indexOf('=');
      const k = kv!.slice(0, i);
      const v = kv!.slice(i + 1);
      if (/Max-Age=0/.test(c) || !v) this.jar.delete(k);
      else this.jar.set(k, v);
    }
    return res;
  };
  csrf = () => decodeURIComponent(this.jar.get('cmx_csrf') ?? '');
  async login(role: Role = 'admin') {
    const r = await this.fetch(`${this.base}/api/v1/dev/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ role }) });
    if (!r.ok) throw new Error(`Login fehlgeschlagen: ${r.status} ${await r.text()}`);
  }
  /** Rohe Anfrage mit CSRF-Token (für Sicherheitstests) */
  req(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
    return this.fetch(`${this.base}${path}`, {
      method,
      headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(method !== 'GET' ? { 'X-CSRF-Token': this.csrf() } : {}), ...headers },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  }
  api() {
    return createHttpApi({ baseUrl: this.base, fetch: this.fetch, csrf: this.csrf, navigate: () => undefined });
  }
}

export async function httpHarness(): Promise<Harness & { client: Client; srv: TestServer }> {
  const srv = await startServer();
  const client = new Client(srv.url);
  await client.login('admin');
  return {
    srv,
    client,
    api: client.api(),
    setRole: (role) => client.login(role),
    signOut: async () => {
      await client.api().auth.logout();
    },
  };
}
