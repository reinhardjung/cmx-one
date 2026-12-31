/**
 * Termix-Ersatz für Tests (keine externen Dienste): Benutzer-/Host-API wie Termix 26.12.1 und das ECHTE CMX-Plugin
 * (deploy/termix-plugin/backend.mjs) mit nachgebildetem Plugin-Kontext (Plugin-API 2: Dienste liefern Promises,
 * ausgegebene Hosts tragen hostRef und übernehmen beim Verbinden nur Geheimnisse). „sessions.live“ ist eine lokale sh, damit
 * Befehlszeile, Quoting und Exit-Code-Markierung real geprüft werden.
 */
import { execFile, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export interface FakeHost {
  id: number;
  userId: string;
  name: string;
  ip: string;
  port: number;
  username: string;
  notes: string;
  [k: string]: unknown;
}
type Handler = (req: PluginReq, res: PluginRes, next: () => void) => unknown;
interface PluginReq {
  body: Record<string, unknown>;
  userId: string | null;
  headers: Record<string, string | undefined>;
}
interface PluginRes {
  status(code: number): PluginRes;
  json(v: unknown): void;
}
interface LiveSession {
  id: string;
  userId: string;
  hostId: number;
  isConnected: boolean;
  sh: ChildProcessWithoutNullStreams;
  listeners: Set<(d: Buffer) => void>;
}

export interface FakeTermix {
  url: string;
  hosts: FakeHost[];
  shares: { hostId: number; body: unknown }[];
  users: Map<string, { id: string; password: string }>;
  kv: Map<string, Record<string, unknown>>;
  audits: { action: string; success: boolean }[];
  /** 7.3: gespeicherter Host-Schlüssel je Host (hex) und Schlüssel, den der „Server“ vorzeigt */
  hostKeys: Map<number, string>;
  serverKey: { hex: string };
  /** Umgebung für ctx.ssh.exec (z. B. PATH, HOME) */
  execEnv: Record<string, string>;
  /** CMX-Schlüssel beim Server eingetragen? */
  authorized: { value: boolean };
  /** Hosting: Kennwort der Erstanmeldung (nur einmaliger Aufruf mit authType „password“) und gesehene Kennwörter */
  loginPassword: { value: string; seen: string[] };
  /** 7.4: Antworten des „Servers“ steuern statt lokaler Shell (null = lokale Shell) */
  execHandler: { fn: ((command: string, stdin?: string) => { stdout: string; stderr?: string; code: number } | null) | null };
  /** SSH-Benutzer je ctx.ssh.exec-Aufruf (wie Termix ihn verbindet) */
  execUsers: string[];
  /** Anzahl Anmeldungen (Termix 26.12 begrenzt auf 10/min und Konto) */
  logins: { count: number };
  /** CMX-Plugin in Termix ausgeschaltet (503 wie Termix 26.12) */
  pluginOff: { value: boolean };
  /** alle Sitzungen verwerfen (wie abgelaufenes JWT) */
  expireSessions(): void;
  /** native Termix-Sitzung des Browser-Benutzers (lokale sh) öffnen */
  openSession(userId: string, hostId: number): string;
  /** wie der Browser: Freigabe einlösen und Fortschritt abfragen */
  pluginCall(userId: string, path: string, body: unknown): Promise<{ status: number; body: Record<string, unknown> }>;
  dropSession(id: string): void;
  close(): Promise<void>;
}

export async function startFakeTermix(opts: { connector: { username: string; password: string; userId: string }; installation: string }): Promise<FakeTermix> {
  const users = new Map([[opts.connector.username, { id: opts.connector.userId, password: opts.connector.password }]]);
  users.set('admin', { id: 'native-admin', password: 'x' });
  const tokens = new Map<string, string>();
  const hosts: FakeHost[] = [];
  const shares: { hostId: number; body: unknown }[] = [];
  const kv = new Map<string, Record<string, unknown>>();
  const audits: { action: string; success: boolean }[] = [];
  const sessions = new Map<string, LiveSession>();
  const hostKeys = new Map<number, string>();
  const serverKey = { hex: 'ab'.repeat(51) };
  const execEnv: Record<string, string> = {};
  const authorized = { value: true };
  const loginPassword = { value: 'Erst-Kennwort-123', seen: [] as string[] };
  const execHandler: FakeTermix['execHandler'] = { fn: null };
  const execUsers: string[] = [];
  const loginTimes = new Map<string, number[]>();
  const logins = { count: 0 };
  const pluginOff = { value: false };
  const routes: { path: string; handlers: Handler[] }[] = [];
  let nextHost = 1;

  const dataDir = await mkdtemp(join(tmpdir(), 'cmx-termix-plugin-'));
  await writeFile(join(dataDir, 'connector.json'), JSON.stringify({ user_id: opts.connector.userId, installation: opts.installation, dashboard: 'https://one.example.ch/servers' }));
  const ctx = {
    http: {
      router: () => ({
        post: (path: string, ...handlers: Handler[]) => routes.push({ path: 'POST ' + path, handlers }),
        get: (path: string, ...handlers: Handler[]) => routes.push({ path: 'GET ' + path, handlers }),
      }),
      baseUrl: () => url,
    },
    files: { dataDir: async () => dataDir },
    kv: { get: async (k: string) => structuredClone(kv.get(k) ?? null), set: async (k: string, v: Record<string, unknown>) => void kv.set(k, structuredClone(v)) },
    audit: { record: async (a: { action: string; success: boolean }) => void audits.push({ action: a.action, success: a.success }) },
    rbac: { require: () => (_req: PluginReq, _res: PluginRes, next: () => void) => next() },
    hosts: { get: async (id: number) => hosts.find((h) => h.id === id) ?? null },
    log: { error: () => undefined, info: () => undefined, warn: () => undefined },
    ssh: {
      // wie Termix 26.12: Kopie mit hostRef (mit credentials:read samt Geheimnissen)
      resolveHost: async (id: number) => {
        const h = hosts.find((x) => x.id === id);
        return h ? { ...structuredClone(h), hostRef: 'ref-' + h.id } : null;
      },
      // wie Termix: gespeicherter Schlüssel wird verglichen; neuer Schlüssel → Rückfrage über hostKeySocket (sonst ohne Rückfrage angenommen)
      exec: async (given: FakeHost | number, command: string, opts: { timeoutMs?: number; stdin?: string; prompt?: { hostKeySocket?: { readyState?: number; OPEN?: number; on: (e: string, f: (d: Buffer) => void) => void; once: (e: string, f: () => void) => void; removeListener: (e: string, f: (d: Buffer) => void) => void; send: (s: string) => void } } }) => {
        // Termix 26.12: Id oder ausgegebener Host (hostRef) → gespeicherter Eintrag, nur Geheimnisse und authType übernommen
        let host: FakeHost;
        if (typeof given === 'number' || typeof given.hostRef === 'string') {
          const id = typeof given === 'number' ? given : Number(String(given.hostRef).slice(4));
          const saved = hosts.find((h) => h.id === id);
          if (!saved) throw new Error('Host not found');
          host = { ...saved };
          if (typeof given === 'object') for (const f of ['password', 'key', 'privateKey', 'keyPassword', 'passphrase']) if (typeof given[f] === 'string' && given[f]) host[f] = given[f];
          if (typeof given === 'object' && typeof given.password === 'string' && given.password && typeof given.authType === 'string') host.authType = given.authType;
        } else host = given;
        execUsers.push(host.username);
        const stored = hostKeys.get(host.id);
        const ws = opts.prompt?.hostKeySocket;
        if (ws && typeof ws.readyState === 'number' && ws.readyState !== ws.OPEN) throw new Error('Host key verification socket closed');
        if (stored !== serverKey.hex) {
          if (!ws) {
            if (stored) throw new Error('Host key mismatch');
          } else {
            const accepted = await new Promise<boolean>((resolve) => {
              const handler = (d: Buffer) => {
                const m = JSON.parse(String(d));
                if (m.type === 'host_key_verification_response') {
                  ws.removeListener('message', handler);
                  resolve(m.data.action === 'accept');
                }
              };
              ws.on('message', handler);
              ws.once('close', () => resolve(false));
              ws.send(JSON.stringify({ type: 'host_key_verification_required', data: { scenario: stored ? 'changed' : 'new', fingerprint: serverKey.hex } }));
            });
            if (!accepted) throw new Error('Host key verification rejected');
            if (!stored) hostKeys.set(host.id, serverKey.hex);
          }
        }
        if (host.authType === 'password') {
          const pw = String((host as FakeHost & { password?: string }).password ?? '');
          loginPassword.seen.push(pw);
          if (pw !== loginPassword.value) throw new Error('All configured authentication methods failed');
        } else if (host.authType !== 'key' || !authorized.value) throw new Error('All configured authentication methods failed');
        const handled = execHandler.fn?.(command, opts.stdin);
        // cmx-ports nie auf dem Rechner ausführen, auf dem die Tests laufen (echte Firewall): wie ein Server ohne sudo
        if (!handled && /python3 -I - (look|keep|enable|confirm)/.test(command)) return { stdout: '', stderr: '', code: 1, truncated: false, timedOut: false };
        if (handled) return { stdout: handled.stdout, stderr: handled.stderr ?? '', code: handled.code, truncated: false, timedOut: false };
        return new Promise((resolve) => {
          const child = execFile('sh', ['-c', command], { env: { ...process.env, ...execEnv }, timeout: opts.timeoutMs ?? 30_000, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
            const code = err ? (typeof (err as { code?: unknown }).code === 'number' ? ((err as { code: number }).code) : null) : 0;
            resolve({ stdout, stderr, code, truncated: false, timedOut: !!(err as { killed?: boolean } | null)?.killed });
          });
          if (opts.stdin !== undefined) child.stdin?.end(opts.stdin);
        });
      },
    },
    disposables: { add: () => undefined },
    services: {
      get: async (_name: string, o: { userId: string }) => ({
        getSession: async (id: string) => {
          const s = sessions.get(id);
          return s && s.userId === o.userId ? { id: s.id, userId: s.userId, hostId: s.hostId, isConnected: s.isConnected } : null;
        },
        subscribe: async (id: string, fn: (d: Buffer) => void) => {
          sessions.get(id)?.listeners.add(fn);
          return () => sessions.get(id)?.listeners.delete(fn);
        },
        write: async (id: string, data: string) => {
          const s = sessions.get(id);
          if (!s?.isConnected) return false;
          // PTY: Enter (\r) wird zur Zeilenende
          s.sh.stdin.write(data.replace(/\r/g, '\n'));
          return true;
        },
      }),
    },
  };
  const plugin = (await import(new URL('../../deploy/termix-plugin/backend.mjs', import.meta.url).href)) as { activate: (c: unknown) => Promise<void> };
  await plugin.activate(ctx);

  const read = (req: IncomingMessage) =>
    new Promise<Record<string, unknown>>((res) => {
      let b = '';
      req.on('data', (c) => (b += c));
      req.on('end', () => {
        try {
          res(b ? JSON.parse(b) : {});
        } catch {
          res({});
        }
      });
    });
  const who = (req: IncomingMessage) => {
    const jwt = /(?:^|;\s*)jwt=([^;]+)/.exec(req.headers.cookie ?? '')?.[1];
    return jwt ? (tokens.get(jwt) ?? null) : null;
  };
  const send = (res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) => {
    res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
    res.end(JSON.stringify(body));
  };
  const runPlugin = async (path: string, userId: string | null, body: Record<string, unknown>, headers: Record<string, string | undefined>) => {
    const route = routes.find((r) => r.path === path);
    if (!route) return { status: 404, body: { reason: 'not_found' } };
    return new Promise<{ status: number; body: Record<string, unknown> }>((resolve) => {
      let code = 200;
      const res: PluginRes = {
        status(c) {
          code = c;
          return res;
        },
        json(v) {
          resolve({ status: code, body: v as Record<string, unknown> });
        },
      };
      const req: PluginReq = { body, userId, headers };
      const step = (i: number) => void route.handlers[i]?.(req, res, () => step(i + 1));
      step(0);
    });
  };

  const server: Server = createServer(async (req, res) => {
    const u = new URL(req.url ?? '/', 'http://x');
    const body = req.method === 'GET' ? {} : await read(req);
    const userId = who(req);
    const p = u.pathname;
    if (req.method === 'POST' && p === '/users/auth/password/verify') {
      // wie Termix 26.12: höchstens 10 Anmeldungen pro Minute und Konto, sonst 429
      const now = Date.now();
      const recent = (loginTimes.get(String(body.username)) ?? []).filter((t) => now - t < 60_000);
      if (recent.length >= 10) return send(res, 429, { error: 'Too many requests' }, { 'Retry-After': '1' });
      loginTimes.set(String(body.username), [...recent, now]);
      logins.count++;
      const user = users.get(String(body.username));
      if (!user || user.password !== body.password) return send(res, 401, { error: 'invalid' });
      const t = randomBytes(16).toString('hex');
      tokens.set(t, user.id);
      return send(res, 200, { success: true }, { 'Set-Cookie': `jwt=${t}; HttpOnly; Path=/` });
    }
    if (pluginOff.value && p.startsWith('/plugin-api/cmx-one/')) return send(res, 503, { error: 'This feature is not available', pluginId: 'cmx-one' });
    if (!userId) return send(res, 401, { error: 'unauthenticated' });
    if (req.method === 'POST' && p === '/users/logout') return send(res, 200, { success: true });
    if (req.method === 'GET' && p === '/host/db/host') return send(res, 200, hosts.filter((h) => h.userId === userId));
    if (req.method === 'POST' && p === '/host/db/host') {
      const h = { ...body, id: nextHost++, userId } as FakeHost;
      hosts.push(h);
      return send(res, 200, h);
    }
    let m = /^\/host\/db\/host\/(\d+)$/.exec(p);
    if (req.method === 'PUT' && m) {
      const h = hosts.find((x) => x.id === Number(m![1]) && x.userId === userId);
      if (!h) return send(res, 404, { error: 'not found' });
      for (const k of Object.keys(h)) if (k !== 'id' && k !== 'userId') delete h[k];
      Object.assign(h, body);
      return send(res, 200, h);
    }
    m = /^\/rbac\/host\/(\d+)\/share$/.exec(p);
    if (req.method === 'POST' && m) {
      shares.push({ hostId: Number(m[1]), body });
      return send(res, 200, { success: true });
    }
    if (p.startsWith('/plugin-api/cmx-one/')) {
      const r = await runPlugin(`${req.method} ${p.slice('/plugin-api/cmx-one'.length)}`, userId, body, { origin: req.headers.origin });
      return send(res, r.status, r.body);
    }
    send(res, 404, { error: 'not found' });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  return {
    url,
    hosts,
    shares,
    users,
    kv,
    audits,
    hostKeys,
    serverKey,
    execEnv,
    authorized,
    loginPassword,
    execHandler,
    execUsers,
    logins,
    pluginOff,
    expireSessions: () => tokens.clear(),
    openSession(user, hostId) {
      const id = 'sess-' + randomBytes(4).toString('hex');
      const sh = spawn('sh', [], { stdio: ['pipe', 'pipe', 'pipe'] });
      const s: LiveSession = { id, userId: user, hostId, isConnected: true, sh, listeners: new Set() };
      const out = (d: Buffer) => s.listeners.forEach((fn) => fn(d));
      sh.stdout.on('data', out);
      sh.stderr.on('data', out);
      sh.on('exit', () => (s.isConnected = false));
      sessions.set(id, s);
      return id;
    },
    pluginCall: (user, path, body) => runPlugin(`POST ${path}`, user, body as Record<string, unknown>, {}),
    dropSession(id) {
      const s = sessions.get(id);
      if (s) {
        s.isConnected = false;
        s.sh.kill();
      }
    },
    async close() {
      for (const s of sessions.values()) s.sh.kill();
      await new Promise<void>((r) => server.close(() => r()));
    },
  };
}
