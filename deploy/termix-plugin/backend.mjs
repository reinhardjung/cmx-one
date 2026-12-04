// CMX One – Termix-Plugin (Backend). Abgeleitet vom CMX-Server-Plugin der Altversion (AGPL-3.0-only).
// Nur Snippet-Ausführung über den vorhandenen Dienst sessions.live; keine eigenen SSH-Verbindungen, keine Geheimnisse.
// Ein einziges Modul (wie Altversion): Termix lädt es bei Plugin-Updates neu; ein importiertes Hilfsmodul bliebe im
// Node-Cache auf dem alten Stand.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

export async function activate(ctx) {
  const router = ctx.http.router({ bodyLimit: '64kb' });
  // Bindung an den CMX-Connector (von deploy/cmx.sh termix-setup im privaten Plugin-Datenordner abgelegt)
  const binding = async () => JSON.parse(await readFile(join(await ctx.files.dataDir(), 'connector.json'), 'utf8'));
  createExecutions(ctx, binding, router);
  // Rücksprung zu CMX One für das Frontend (keine Geheimnisse)
  router.get('/config', async (req, res) => {
    try {
      const { dashboard } = await binding();
      return res.json({ dashboard: typeof dashboard === 'string' ? dashboard : null });
    } catch {
      return res.json({ dashboard: null });
    }
  });
}

// Snippet-Ausführung in der echten Termix-Sitzung (abgeleitet von execution.mjs der Altversion).
// Ablauf: CMX bereitet über den Connector vor (prepare) → der angemeldete Termix-Benutzer übernimmt mit dem einmaligen
// Token in seiner verbundenen Sitzung (claim) → das Snippet läuft in einer Kind-Shell; die interaktive Shell bleibt offen.
// Ergebnis über eine zufällige Markierung; Sitzungsabbruch = „unknown“, nie ein erfundener Erfolg, kein Neustart.

const quote = (value) => "'" + value.replaceAll("'", "'\\''") + "'";
const digest = (value) => createHash('sha256').update(value).digest('hex');
const now = () => Math.floor(Date.now() / 1000);
// Lange Eingaben in begrenzten Base64-Zeilen (kanonischer PTY-Modus)
const decoded = (script) => '"$(printf %s ' + (Buffer.from(script).toString('base64').match(/.{1,512}/g) || ['']).map(quote).join(' \\\n') + ' | base64 -d)"';
export const command = (script) => 'sh -c ' + decoded(script);

export function createExecutions(ctx, binding, router) {
  const active = new Map();
  const locks = new Set();
  const key = (id) => 'execution:' + id;
  const store = (row) => ctx.kv.set(key(row.id), row);
  const invalid = (status, reason) => Object.assign(new Error(reason), { status, reason });
  const check = (ok, reason = 'invalid_execution') => {
    if (!ok) throw invalid(422, reason);
  };
  async function read(id) {
    check(typeof id === 'string' && /^[a-f0-9]{32}$/.test(id));
    const row = await ctx.kv.get(key(id));
    if (!row) throw invalid(404, 'execution_missing');
    return row;
  }
  const publicStatus = (row) => ({ id: row.id, state: row.state, started_at: row.started_at ?? null, finished_at: row.finished_at ?? null, exit_code: row.exit_code ?? null });
  async function finish(row, state, code = null) {
    if (['succeeded', 'failed', 'unknown', 'expired'].includes(row.state)) return;
    row.state = state;
    row.exit_code = code;
    row.finished_at = now();
    delete row.content;
    delete row.token_hash;
    await store(row);
    const running = active.get(row.id);
    if (running) {
      clearInterval(running.timer);
      running.unsubscribe();
      active.delete(row.id);
    }
    await ctx.audit.record({
      action: 'cmx_snippet_' + state,
      resourceType: row.object_type,
      resourceId: row.object_id,
      details: JSON.stringify({ cmx_actor: row.actor_id, execution: row.id, server: row.server_id, content_sha256: row.content_sha256, exit_code: code }),
      success: state === 'succeeded',
    });
  }
  async function guarded(req, res, connector, run) {
    try {
      const config = await binding();
      if (connector) {
        if (req.userId !== config.user_id || req.body?.installation !== config.installation) throw invalid(403, 'connector_only');
      } else {
        if (!req.userId || req.userId === config.user_id) throw invalid(403, 'native_user_required');
        if (req.headers?.origin && new URL(ctx.http.baseUrl(req)).origin !== req.headers.origin) throw invalid(403, 'invalid_origin');
      }
      return res.json(await run(config));
    } catch (error) {
      if (!error.status) ctx.log?.error?.('CMX-Ausführung fehlgeschlagen: ' + String(error?.message || error).slice(0, 300));
      return res.status(error.status || 503).json({ reason: error.reason || 'execution_unavailable' });
    }
  }
  async function locked(id, run) {
    if (locks.has(id)) throw invalid(409, 'execution_busy');
    locks.add(id);
    try {
      return await run();
    } finally {
      locks.delete(id);
    }
  }

  router.post('/executions/prepare', ctx.rbac.require('execute'), (req, res) =>
    guarded(req, res, true, async (config) => {
      const p = req.body;
      check(Object.keys(p).every((n) => ['installation', 'id', 'actor_id', 'object_type', 'object_id', 'server_id', 'host_id', 'target', 'path', 'content', 'content_sha256'].includes(n)));
      for (const field of ['id', 'object_id', 'server_id']) check(typeof p[field] === 'string' && /^[a-f0-9]{32}$/.test(p[field]));
      check(/^[a-f0-9]{64}$/.test(p.actor_id || '') && ['server', 'instance'].includes(p.object_type));
      check(Number.isSafeInteger(p.host_id) && p.host_id > 0);
      check(
        p.target && Object.keys(p.target).length === 3 && typeof p.target.ip === 'string' && /^[a-zA-Z0-9.:-]{1,255}$/.test(p.target.ip) &&
          typeof p.target.username === 'string' && /^[a-zA-Z0-9_][a-zA-Z0-9_.@-]{0,127}$/.test(p.target.username) && Number.isInteger(p.target.port) && p.target.port > 0 && p.target.port <= 65535,
      );
      check(p.path === null || (typeof p.path === 'string' && p.path.startsWith('/') && p.path.length <= 2048 && !/[\x00-\x1f\x7f]|(?:^|\/)\.\.(?:\/|$)/.test(p.path)));
      check(typeof p.content === 'string' && Array.from(p.content).length <= 16000 && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(p.content) && p.content_sha256 === digest(p.content));
      if (await ctx.kv.get(key(p.id))) throw invalid(409, 'execution_exists');
      const token = randomBytes(32).toString('hex');
      await store({ ...p, installation: config.installation, token_hash: digest(token), state: 'prepared', created_at: now(), expires_at: now() + 120 });
      return { id: p.id, token };
    }),
  );

  for (const operation of ['status', 'cancel'])
    router.post('/executions/' + operation, ctx.rbac.require('execute'), (req, res) =>
      guarded(req, res, true, async (config) => {
        check(Object.keys(req.body).every((n) => ['installation', 'id'].includes(n)));
        return locked(req.body.id, async () => {
          if (operation === 'status' && /^[a-f0-9]{32}$/.test(req.body.id || '') && !(await ctx.kv.get(key(req.body.id))))
            return { id: req.body.id, state: 'unknown', started_at: null, finished_at: now(), exit_code: null };
          const row = await read(req.body.id);
          if (row.installation !== config.installation) throw invalid(403, 'installation_mismatch');
          if (row.state === 'prepared' && row.expires_at <= now()) await finish(row, 'expired');
          if (row.state === 'running' && !active.has(row.id)) await finish(row, 'unknown');
          if (operation === 'cancel') await finish(row, row.started_at ? 'unknown' : 'failed');
          return publicStatus(row);
        });
      }),
    );

  router.post('/executions/claim', ctx.rbac.require('execute'), (req, res) =>
    guarded(req, res, false, () =>
      locked(req.body?.id, async () => {
        const p = req.body;
        check(p && Object.keys(p).every((n) => ['id', 'token', 'session_id'].includes(n)) && /^[a-f0-9]{64}$/.test(p.token || '') && typeof p.session_id === 'string' && p.session_id.length <= 200);
        const row = await read(p.id);
        if (row.state !== 'prepared' || row.expires_at <= now()) throw invalid(409, 'execution_used');
        if (!timingSafeEqual(Buffer.from(digest(p.token), 'hex'), Buffer.from(row.token_hash, 'hex'))) throw invalid(403, 'execution_token');
        const live = ctx.services.get('sessions.live', { provider: 'ssh', userId: req.userId });
        const session = await live.getSession(p.session_id);
        if (!session || session.userId !== req.userId || session.hostId !== row.host_id || !session.isConnected) throw invalid(403, 'session_mismatch');
        // Metadaten ohne Geheimnisse; null, wenn der angemeldete Benutzer den Server nicht verbinden darf
        const host = await ctx.hosts.get(row.host_id);
        if (!host || host.ip !== row.target.ip || Number(host.port) !== row.target.port || host.username !== row.target.username) throw invalid(409, 'host_changed');
        const nonce = randomBytes(16).toString('hex');
        const prefix = '\x1eCMX_' + nonce + '_';
        row.native_user = req.userId;
        row.session_id = session.id;
        row.state = 'running';
        row.started_at = now();
        delete row.token_hash;
        await store(row);
        let buffer = '';
        let checking = false;
        const unsubscribe = await live.subscribe(session.id, (data) => {
          buffer = (buffer + (Buffer.isBuffer(data) ? data.toString('utf8') : String(data))).slice(-32768);
        });
        const timer = setInterval(async () => {
          if (checking) return;
          checking = true;
          try {
            const current = await live.getSession(session.id);
            if (!current?.isConnected || current.userId !== row.native_user || current.hostId !== row.host_id) return void (await finish(row, 'unknown'));
            const result = buffer.match(new RegExp(prefix + 'DONE:([0-9]{1,3})\x1f'));
            if (result) {
              const code = Number(result[1]);
              await finish(row, code === 0 ? 'succeeded' : 'failed', code);
            }
          } catch {
            await finish(row, 'unknown');
          } finally {
            checking = false;
          }
        }, 200);
        timer.unref?.();
        active.set(row.id, { timer, unsubscribe });
        const script =
          (row.path === null ? '' : 'cd ' + quote(row.path) + ' || exit 125\n') +
          'CMX_SERVER_ID=' + quote(row.server_id) + ' CMX_INSTANCE_ID=' + quote(row.object_type === 'instance' ? row.object_id : '') + ' CMX_INSTANCE_PATH=' + quote(row.path || '') +
          ' sh -c ' + quote(row.content || ':') + '\n';
        // Kind-Shell: exit/set -e beenden nur das Snippet; die interaktive Shell bleibt offen
        const line = command(script) + "; printf '\\036CMX_" + nonce + "_DONE:%s\\037\\n' \"$?\"\r";
        await ctx.audit.record({ action: 'cmx_snippet_started', resourceType: row.object_type, resourceId: row.object_id, details: JSON.stringify({ cmx_actor: row.actor_id, execution: row.id, server: row.server_id, content_sha256: row.content_sha256 }), success: true, request: req });
        if (!(await live.write(session.id, line))) await finish(row, 'unknown');
        return publicStatus(row);
      }),
    ),
  );

  router.post('/executions/progress', ctx.rbac.require('execute'), (req, res) =>
    guarded(req, res, false, async () => {
      check(Object.keys(req.body).every((n) => n === 'id'));
      const row = await read(req.body.id);
      if (row.native_user && row.native_user !== req.userId) throw invalid(403, 'execution_owner');
      return publicStatus(row);
    }),
  );
  ctx.disposables.add(() => {
    for (const item of active.values()) {
      clearInterval(item.timer);
      item.unsubscribe();
    }
    active.clear();
  });
}
