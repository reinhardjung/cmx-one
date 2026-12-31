// CMX One – Termix-Plugin (Backend). Abgeleitet vom CMX-Server-Plugin der Altversion (AGPL-3.0-only).
// Snippet-Ausführung über sessions.live, Serveraufträge über ctx.ssh (CMX-Schlüssel), Hosting-Vorbereitung (einmaliges Kennwort, nie gespeichert).
// Ein einziges Modul (wie Altversion): Termix lädt es bei Plugin-Updates neu; ein importiertes Hilfsmodul bliebe im
// Node-Cache auf dem alten Stand.
import { gzipSync } from 'node:zlib';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

export async function activate(ctx) {
  // 96 KB: Hosting-Skripte werden Base64-kodiert übertragen (je Datei ein Aufruf)
  const router = ctx.http.router({ bodyLimit: '96kb' });
  // Bindung an den CMX-Connector (von deploy/cmx.sh termix-setup im privaten Plugin-Datenordner abgelegt)
  const binding = async () => JSON.parse(await readFile(join(await ctx.files.dataDir(), 'connector.json'), 'utf8'));
  createExecutions(ctx, binding, router);
  createHostAccess(ctx, binding, router);
  createHosting(ctx, binding, router);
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
      active.delete(row.id);
      await Promise.resolve(running.unsubscribe()).catch(() => undefined);
    }
    await ctx.audit.record({
      action: 'cmx_snippet_' + state,
      resourceType: row.object_type,
      resourceId: row.object_id,
      details: JSON.stringify({ cmx_actor: row.actor_id, execution: row.id, server: row.server_id, content_sha256: row.content_sha256, exit_code: code }),
      success: state === 'succeeded',
    });
  }
  // Ergebnis einer laufenden Ausführung auswerten: Markierung in der Ausgabe; Sitzungsprüfung nur für den Benutzer der
  // Sitzung (progress), CMX (status) erkennt eine verlassene Ausführung daran, dass seit 30 s niemand mehr nachfragt.
  async function evaluate(row, viewer) {
    const running = active.get(row.id);
    if (row.state !== 'running' || !running) return;
    const result = running.buffer.match(new RegExp(running.prefix + 'DONE:([0-9]{1,3})\x1f'));
    if (result) {
      const code = Number(result[1]);
      return finish(row, code === 0 ? 'succeeded' : 'failed', code);
    }
    if (viewer) {
      running.seen = Date.now();
      if (Date.now() - running.checked < 2000) return;
      running.checked = Date.now();
      try {
        const current = await running.live.getSession(row.session_id);
        if (!current?.isConnected || current.userId !== row.native_user || current.hostId !== row.host_id) await finish(row, 'unknown');
      } catch {
        await finish(row, 'unknown');
      }
    } else if (Date.now() - running.seen > 30_000) await finish(row, 'unknown');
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
          if (operation === 'status') await evaluate(row, false);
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
        // Plugin-API 2: Dienste anderer Plugins liefern Promises
        const live = await ctx.services.get('sessions.live', { provider: 'ssh', userId: req.userId });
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
        // Plugin-API 2: kein eigener Zeitgeber mehr – Aufrufe ausserhalb einer Anfrage hätten keinen angemeldeten Benutzer.
        // Die Ausgabe wird hier nur gesammelt; ausgewertet wird bei „progress“ (Benutzer im Terminal) und „status“ (CMX).
        const running = { buffer: '', prefix, live, checked: 0, seen: Date.now(), unsubscribe: () => undefined };
        running.unsubscribe = await live.subscribe(session.id, (data) => {
          running.buffer = (running.buffer + (Buffer.isBuffer(data) ? data.toString('utf8') : String(data))).slice(-32768);
        });
        active.set(row.id, running);
        const script =
          (row.path === null ? '' : 'cd ' + quote(row.path) + ' || exit 125\n') +
          'CMX_SERVER_ID=' + quote(row.server_id) + ' CMX_INSTANCE_ID=' + quote(row.object_type === 'instance' ? row.object_id : '') + ' CMX_INSTANCE_PATH=' + quote(row.path || '') +
          ' sh -c ' + quote(row.content || ':') + '\n';
        // Kind-Shell: exit/set -e beenden nur das Snippet; die interaktive Shell bleibt offen
        const line = command(script) + "; printf '\\036CMX_" + nonce + "_DONE:%s\\037\\n' \"$?\"\r";
        await ctx.audit.record({ action: 'cmx_snippet_started', resourceType: row.object_type, resourceId: row.object_id, details: JSON.stringify({ cmx_actor: row.actor_id, execution: row.id, server: row.server_id, content_sha256: row.content_sha256 }), success: true });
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
      if (row.state === 'running' && !active.has(row.id)) await finish(row, 'unknown');
      await evaluate(row, true);
      return publicStatus(row);
    }),
  );
  ctx.disposables.add(() => {
    for (const item of active.values()) Promise.resolve(item.unsubscribe()).catch(() => undefined);
    active.clear();
  });
}

// ---------------------------------------------------------------------------------------------------------------
// 7.3 CMX-Zugang (abgeleitet von onboarding.mjs der Altversion): nur der Connector ruft auf; verbunden wird mit dem in
// Termix hinterlegten CMX-Schlüssel des Connectors. Der Host-Schlüssel muss dem in CMX bestätigten SHA-256-Fingerabdruck
// entsprechen – nie stillschweigend angenommen. Befehle sind hier fest definiert; CMX liefert nur geprüfte Parameter.
export const hostFingerprint = (hex) => 'SHA256:' + createHash('sha256').update(Buffer.from(hex, 'hex')).digest('base64').replace(/=+$/, '');

/** Ersatz für den Rückfrage-Socket von Termix: entscheidet anhand des in CMX bestätigten Fingerabdrucks */
export function hostKeyGuard(expected) {
  const listeners = new Set();
  let observed = null;
  // Plugin-API 2: Termix ruft diese Funktionen über die Prozessgrenze auf (Rückgaben ohne Klasseninstanzen);
  // die Prüfung vergleicht readyState mit OPEN und meldet sich mit once('close') an.
  const ws = {
    readyState: 1,
    OPEN: 1,
    on: (event, fn) => void (event === 'message' && listeners.add(fn)),
    once: () => undefined,
    off: (event, fn) => void listeners.delete(fn),
    removeListener: (event, fn) => void listeners.delete(fn),
    send(raw) {
      let message;
      try {
        message = JSON.parse(String(raw));
      } catch {
        return;
      }
      if (message?.type !== 'host_key_verification_required') return;
      observed = /^[a-f0-9]+$/i.test(message.data?.fingerprint || '') ? hostFingerprint(message.data.fingerprint) : 'invalid';
      // neuer Schlüssel nur mit bestätigtem, gleichem Fingerabdruck; geänderter Schlüssel nie
      const accept = message.data?.scenario === 'new' && typeof expected === 'string' && observed === expected;
      const reply = Buffer.from(JSON.stringify({ type: 'host_key_verification_response', data: { action: accept ? 'accept' : 'reject' } }));
      setImmediate(() => listeners.forEach((fn) => fn(reply)));
    },
  };
  return { ws, observed: () => observed };
}

const shQuote = (value) => "'" + String(value).replaceAll("'", "'\\''") + "'";
export function createHostAccess(ctx, binding, router) {
  const busy = new Set();
  const failure = (status, reason) => Object.assign(new Error(reason), { status, reason });
  async function connector(req, run) {
    const config = await binding();
    if (req.userId !== config.user_id || req.body?.installation !== config.installation) throw failure(403, 'connector_only');
    return run(config);
  }
  const respond = (res, promise) =>
    promise.then(
      (out) => res.json(out),
      (error) => {
        if (!error.status) ctx.log?.error?.('CMX-Serverauftrag fehlgeschlagen: ' + String(error?.message || error).slice(0, 300));
        res.status(error.status || 503).json({ reason: error.reason || 'host_unavailable' });
      },
    );
  // nur vom Connector angelegte Hosts mit hinterlegtem CMX-Schlüssel
  async function ownHost(hostId, config) {
    const host = await ctx.ssh.resolveHost(hostId);
    if (!host || host.userId !== config.user_id || !String(host.notes || '').startsWith('CMX One ' + config.installation + '/')) throw failure(404, 'host_missing');
    if (host.authType !== 'key') throw failure(409, 'access_not_configured');
    return host;
  }
  async function run(host, command, expected, timeoutMs) {
    const guard = hostKeyGuard(expected);
    try {
      const out = await ctx.ssh.exec(host, command, { timeoutMs, maxOutputBytes: 1024 * 1024, purpose: 'cmx-host', prompt: { hostKeySocket: guard.ws } });
      return { out, observed: guard.observed() };
    } catch (error) {
      const observed = guard.observed();
      if (observed && observed !== expected) throw Object.assign(failure(409, expected ? 'host_key_changed' : 'host_key_unconfirmed'), { observed });
      const text = String(error?.message || '');
      if (/authentication|auth methods|permission denied/i.test(text)) throw failure(422, 'access_denied');
      if (/timed out|timeout/i.test(text)) throw failure(504, 'timeout');
      throw failure(503, 'unreachable');
    }
  }

  router.post('/access/verify', ctx.rbac.require('execute'), (req, res) =>
    respond(
      res,
      connector(req, async (config) => {
        const p = req.body;
        if (Object.keys(p).some((k) => !['installation', 'host_id', 'expected'].includes(k)) || !Number.isSafeInteger(p.host_id) || (p.expected !== null && !/^SHA256:[A-Za-z0-9+/]{43}$/.test(p.expected || ''))) throw failure(422, 'invalid_access');
        const host = await ownHost(p.host_id, config);
        try {
          const { out, observed } = await run(host, "printf 'CMX_ACCESS_OK\\n'", p.expected, 20_000);
          if (out.code !== 0 || !String(out.stdout).includes('CMX_ACCESS_OK')) throw failure(422, 'access_denied');
          return { state: 'verified', fingerprint: observed };
        } catch (error) {
          // erster Kontakt: Fingerabdruck zur Bestätigung in CMX zurückgeben, nichts gespeichert
          if (error.reason === 'host_key_unconfirmed') return { state: 'confirm', fingerprint: error.observed };
          throw error;
        }
      }),
    ),
  );

  router.post('/host/run', ctx.rbac.require('execute'), (req, res) =>
    respond(
      res,
      connector(req, async (config) => {
        const p = validateHost(req.body);
        if (p.window_end && Date.now() / 1000 > p.window_end) throw failure(409, 'window_expired');
        const host = await ownHost(p.host_id, config);
        const key = 'host:' + p.host_id;
        const changing = ['container_start', 'waf_apply', 'reboot'].includes(p.action);
        if (changing && busy.has(key)) throw failure(409, 'host_busy');
        if (changing) busy.add(key);
        try {
          const { out } = await run(host, hostScript(p), p.fingerprint, p.action === 'reboot_check' ? 20_000 : p.action === 'security_status' ? 90_000 : 180_000);
          await ctx.audit.record({ action: 'cmx_host_' + p.action, resourceType: 'host', resourceId: String(p.host_id), details: JSON.stringify({ exit_code: out.code, domain: p.domain ?? null, container: p.container_id ?? null }), success: out.code === 0 });
          return { exit_code: out.code, timed_out: !!out.timedOut, stdout: String(out.stdout), stderr: String(out.stderr).slice(-16384) };
        } finally {
          busy.delete(key);
        }
      }),
    ),
  );
}

// ---------------------------------------------------------------------------------------------------------------
// 7.4 Host-Sicherheit (abgeleitet von monitoring.py/HostSecurity der Altversion): fester Ablauf je Aktion.
// Layout auf dem Zielserver: /etc/caddy/cmx/<domain>.caddy (von CMX erzeugt, in der Site per „import“ eingebunden),
// GeoIP-Datenbank /etc/caddy/cmx/geoip/country.mmdb, Coraza-Protokoll /var/log/caddy/cmx-coraza-<domain>.log.
const DOMAIN = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const HOST_ACTIONS = ['security_status', 'containers', 'container_start', 'waf_apply', 'app_version', 'reboot', 'reboot_check'];
/** Installationspfad einer Instanz (nur lesen): absolut, ohne „..“ und Sonderzeichen */
const INSTALL_PATH = /^\/(?!.*(?:^|\/)\.\.(?:\/|$))[A-Za-z0-9._\/-]{1,255}$/;

export function validateHost(p) {
  const bad = (reason = 'invalid_host_action') => Object.assign(new Error(reason), { status: 422, reason });
  if (!p || Object.keys(p).some((k) => !['installation', 'host_id', 'fingerprint', 'action', 'domain', 'waf_mode', 'threshold', 'geo_mode', 'countries', 'exclusions', 'container_id', 'image_id', 'window_end', 'install_path', 'waf_since'].includes(k))) throw bad();
  if (!Number.isSafeInteger(p.host_id) || p.host_id < 1 || (p.fingerprint !== null && !/^SHA256:[A-Za-z0-9+/]{43}$/.test(p.fingerprint || ''))) throw bad();
  if (!HOST_ACTIONS.includes(p.action)) throw bad();
  if (p.action === 'container_start') {
    if (!/^[a-f0-9]{64}$/.test(p.container_id || '') || !/^sha256:[a-f0-9]{64}$/.test(p.image_id || '') || !Number.isSafeInteger(p.window_end)) throw bad('invalid_container');
  }
  if (p.waf_since !== undefined && (p.action !== 'security_status' || !Number.isSafeInteger(p.waf_since) || p.waf_since < 0)) throw bad();
  if (p.action === 'app_version' && !INSTALL_PATH.test(p.install_path || '')) throw bad('invalid_path');
  if (p.action === 'waf_apply') {
    if (!DOMAIN.test(p.domain || '') || p.domain.length > 253) throw bad('invalid_domain');
    if (!['off', 'detection', 'blocking'].includes(p.waf_mode) || !Number.isInteger(p.threshold) || p.threshold < 5 || p.threshold > 100) throw bad('invalid_policy');
    if (!['off', 'allow', 'block'].includes(p.geo_mode) || !Array.isArray(p.countries) || p.countries.length > 100 || p.countries.some((c) => !/^[A-Z]{2}$/.test(c))) throw bad('invalid_policy');
    if (p.geo_mode !== 'off' && !p.countries.length) throw bad('invalid_policy');
    if (!Array.isArray(p.exclusions) || p.exclusions.length > 50 || p.exclusions.some((x) => !x || Object.keys(x).some((k) => !['rule_id', 'path'].includes(k)) || !Number.isInteger(x.rule_id) || x.rule_id < 900000 || x.rule_id > 999999 || !/^\/[A-Za-z0-9._~/%-]{0,255}$/.test(x.path || ''))) throw bad('invalid_policy');
  }
  return p;
}

/** Caddy-Snippet für eine Domain (nur aus geprüften Werten) */
export function wafSnippet(p) {
  const geo = p.geo_mode === 'off' ? 'off' : p.geo_mode + ':' + p.countries.join(',');
  const lines = [
    `# CMX One – WAF und GeoBlocking für ${p.domain} (von CMX erzeugt, nicht von Hand bearbeiten)`,
    `# cmx-domain: ${p.domain}`,
    `# cmx-waf: ${p.waf_mode}`,
    `# cmx-geo: ${geo}`,
  ];
  if (p.geo_mode !== 'off')
    lines.push(
      '@cmx_geo_blocked not maxmind_geolocation {',
      '\tdb_path /etc/caddy/cmx/geoip/country.mmdb',
      `\t${p.geo_mode === 'allow' ? 'allow_countries' : 'deny_countries'} ${p.countries.join(' ')}`,
      '}',
      'respond @cmx_geo_blocked "Zugriff aus diesem Land nicht erlaubt" 403',
    );
  if (p.waf_mode !== 'off')
    lines.push(
      'coraza_waf {',
      '\tload_owasp_crs',
      '\tdirectives `',
      '\t\tInclude @coraza.conf-recommended',
      `\t\tSecRuleEngine ${p.waf_mode === 'blocking' ? 'On' : 'DetectionOnly'}`,
      '\t\tSecAuditEngine RelevantOnly',
      '\t\tSecAuditLogFormat JSON',
      '\t\tSecAuditLogType Serial',
      // K = ausgelöste Regeln (sonst fehlen die Meldungen im JSON-Protokoll)
      '\t\tSecAuditLogParts ABHKZ',
      '\t\tSecAuditLogFileMode 0640',
      `\t\tSecAuditLog /var/log/caddy/cmx-coraza-${p.domain}.log`,
      '\t\tInclude @crs-setup.conf.example',
      `\t\tSecAction "id:9900001,phase:1,pass,nolog,t:none,setvar:tx.inbound_anomaly_score_threshold=${p.threshold}"`,
      ...p.exclusions.map((x, i) => `\t\tSecRule REQUEST_FILENAME "@streq ${x.path}" "id:${9901000 + i},phase:1,pass,nolog,t:none,ctl:ruleRemoveById=${x.rule_id}"`),
      '\t\tInclude @owasp_crs/*.conf',
      // unter dem Limit: durchlassen, aber aufschreiben, sonst weiss CMX nicht, ob es das Limit senken darf (Regel 184)
      ...(p.waf_mode === 'blocking' && p.threshold > 5
        ? [`\t\tSecRule TX:BLOCKING_INBOUND_ANOMALY_SCORE "@ge 5" "id:9900002,phase:2,pass,nolog,auditlog,t:none,ctl:auditEngine=On,msg:'CMX (Total Score: %{TX.BLOCKING_INBOUND_ANOMALY_SCORE})'"`]
        : []),
      '\t`',
      '}',
    );
  return lines.join('\n') + '\n';
}

/**
 * Treffer der Web-Firewall für die Auswertung in CMX (Regel 179). Zählt nur Anfragen, die im Modus „Blockieren“ abgewiesen
 * würden (Regel 949110) oder nur wegen eines höheren Limits durchkamen (9900002). Den Server verlassen je Anfrage: Zeit, IP-Adresse, Pfad ohne Parameter, Regelnummern, Punkte, ob angemeldet
 * bzw. von der Website selbst gekommen, abgewiesen oder nicht, und wie viele Pfade diese Adresse traf. Nie Inhalte,
 * Parameter oder Cookies. Anfragen mit Hinweis auf echte Besucher zuerst, damit ein Scanner sie nicht verdrängt.
 */
export const WAF_JQ = `[inputs | fromjson? | select(type == "object") | .transaction as $t | select($t != null)
  | (($t.unix_timestamp // 0) / 1e9) as $at | select($at > $since and $at <= $now)
  | [.messages[]?.data.id | numbers] as $ids | select($ids | (index(949110) or index(9900002)))
  | ($t.request.headers // {}) as $h
  | { i: ($t.id // ""), t: ($at | floor), c: ($t.client_ip // ""), u: (($t.request.uri // "") | split("?")[0] | .[0:256]),
      r: ($ids | unique | map(select(. >= 911000 and . < 949000))),
      l: (($h.cookie // []) | any(test("(^|; ?)wordpress_logged_in_"))),
      s: (($h.referer // [""])[0] as $r | (($h.host // [$t.server_id // ""])[0]) as $o | ($o != "" and (($r | startswith("https://" + $o + "/")) or ($r | startswith("http://" + $o + "/"))))),
      k: ([.messages[]?.data.msg | strings | capture("Total Score: (?<n>[0-9]{1,6})").n | tonumber] | max // 5),
      b: ($t.is_interrupted == true) }]
| (group_by(.c) | map({ key: .[0].c, value: (map(.u) | unique | length) }) | from_entries) as $p
| map(. + { p: $p[.c] }) | (map(select(.l or .s)) | .[-500:]) as $real | (map(select((.l or .s) | not)) | .[-100:]) as $rest
| ({ d: $d, n: length }), (($real + $rest)[] | { d: $d } + .)`;
const wafHits = (since) => [
  `W=${since}; N=$(($(date +%s) - 5)); echo "now $N"`,
  'for f in /etc/caddy/cmx/*.caddy; do [ -f "$f" ] || continue; d=${f##*/}; d=${d%.caddy}; g=/var/log/caddy/cmx-coraza-$d.log',
  '  if ! command -v jq >/dev/null 2>&1 || ! [ -r "$g" ]; then printf \'{"d":"%s","x":1}\\n\' "$d"; continue; fi',
  '  if [ "$(stat -c %Y "$g")" -lt "$W" ]; then printf \'{"d":"%s","n":0}\\n\' "$d"; continue; fi',
  `  tail -c 8388608 "$g" | jq -cnR --arg d "$d" --argjson since "$W" --argjson now "$N" ${shQuote(WAF_JQ)} 2>/dev/null || printf '{"d":"%s","x":1}\\n' "$d"`,
  'done',
].join('\n');

export function hostScript(p) {
  const sec = (name) => `printf '\\n@@CMX:%s\\n' ${shQuote(name)}`;
  switch (p.action) {
    case 'security_status':
      return [
        'set -u',
        'S() { sudo -n "$@" 2>/dev/null; }',
        // Hosting-Server (cmx-host-bootstrap.sh): Caddy mit Coraza und GeoIP läuft im Container cmx-caddy
        'C=caddy; H=0; if [ -f /srv/cmx/state.json ] && S docker inspect cmx-caddy >/dev/null; then H=1; C="S docker exec cmx-caddy caddy"; fi',
        sec('caddy'), 'if [ $H = 1 ] || command -v caddy >/dev/null 2>&1; then $C version 2>/dev/null | head -1; fi',
        sec('caddy_active'), 'if [ $H = 1 ]; then [ "$(S docker inspect -f "{{.State.Status}}" cmx-caddy)" = running ] && echo active || echo inactive; else systemctl is-active caddy 2>/dev/null || (pgrep -x caddy >/dev/null && echo active); fi',
        sec('caddy_modules'), "if [ $H = 1 ] || command -v caddy >/dev/null 2>&1; then $C list-modules 2>/dev/null | grep -E '^(http\\.handlers\\.waf|http\\.matchers\\.maxmind_geolocation|crowdsec|http\\.handlers\\.crowdsec)$'; fi",
        sec('cmx_layout'), 'if [ -d /etc/caddy/cmx ]; then [ -w /etc/caddy/cmx ] && echo writable || echo readonly; else echo missing; fi',
        sec('cmx_files'), 'for f in /etc/caddy/cmx/*.caddy; do [ -f "$f" ] && grep -E "^# cmx-(domain|waf|geo): " "$f" | head -3; done',
        sec('imports'), "cat /etc/caddy/Caddyfile /etc/caddy/*.caddy /etc/caddy/conf.d/* /srv/cmx/proxy/sites/*.caddy 2>/dev/null | grep -oE 'import /etc/caddy/cmx/[A-Za-z0-9.-]+\\.caddy' | sort -u",
        // nur eine gültige MaxMind-DB zählt (Metadaten-Kennung am Dateiende)
        sec('geodb'), 'db=/etc/caddy/cmx/geoip/country.mmdb; [ -s "$db" ] && tail -c 131072 "$db" | LC_ALL=C grep -a -q "MaxMind\\.com" && stat -c %Y "$db" 2>/dev/null',
        sec('coraza_events'), 'for f in /var/log/caddy/cmx-coraza-*.log; do [ -r "$f" ] || continue; d=${f##*/cmx-coraza-}; d=${d%.log}; tail -n 100 "$f" | while IFS= read -r l; do printf \'%s\\t%s\\n\' "$d" "$l"; done; done | tail -c 262144',
        ...(p.waf_since === undefined ? [] : [sec('waf_hits'), wafHits(p.waf_since)]),
        // „systemctl is-active“ meldet bei fehlender Unit ebenfalls „inactive“ – erst prüfen, ob es die Unit gibt
        sec('crowdsec_active'), 'if systemctl cat crowdsec.service >/dev/null 2>&1; then systemctl is-active crowdsec 2>/dev/null; elif command -v cscli >/dev/null 2>&1; then echo installed; fi',
        sec('crowdsec_decisions'), 'command -v cscli >/dev/null 2>&1 && { S cscli decisions list -o json || echo NOPERM; }',
        sec('crowdsec_bouncers'), 'command -v cscli >/dev/null 2>&1 && { S cscli bouncers list -o json || echo NOPERM; }',
        sec('wazuh_active'), 'if systemctl cat wazuh-agent.service >/dev/null 2>&1; then systemctl is-active wazuh-agent 2>/dev/null; elif [ -d /var/ossec ]; then echo installed; fi',
        // nur „sudo -n cat <Datei>“ – eng begrenzte Sudoers-Regel genügt (deploy/host-security)
        sec('wazuh_state'), '[ -d /var/ossec ] && { o=$(S cat /var/ossec/var/run/wazuh-agentd.state) && printf %s "$o" | grep -E "^status=" || { sudo -n true 2>/dev/null && echo NOSTATE || echo NOPERM; }; }',
        sec('wazuh_fim'), "[ -d /var/ossec ] && { o=$(S cat /var/ossec/etc/ossec.conf) && printf %s \"$o\" | sed -n '/<syscheck>/,/<\\/syscheck>/p' | grep -m1 -E '<disabled>' || { sudo -n true 2>/dev/null && echo NOSTATE || echo NOPERM; }; }",
        sec('firewall'), 'if command -v ufw >/dev/null 2>&1; then S ufw status | head -1 || echo NOPERM; fi; S nft list tables 2>/dev/null | head -5',
        sec('ssh_password'), 'grep -hiE "^[[:space:]]*PasswordAuthentication[[:space:]]" /etc/ssh/sshd_config.d/*.conf /etc/ssh/sshd_config 2>/dev/null | head -1',
        sec('ssh_root'), 'grep -hiE "^[[:space:]]*PermitRootLogin[[:space:]]" /etc/ssh/sshd_config.d/*.conf /etc/ssh/sshd_config 2>/dev/null | head -1',
        sec('updates'), 'if [ -x /usr/lib/update-notifier/apt-check ]; then /usr/lib/update-notifier/apt-check 2>&1 | tail -1; elif command -v apt-get >/dev/null 2>&1; then apt-get -s upgrade 2>/dev/null | grep -ci "^Inst.*securi"; fi',
        sec('reboot'), '[ -f /var/run/reboot-required ] && echo yes || echo no',
        sec('sudo'), 'sudo -n true 2>/dev/null && echo yes || echo no',
        sec('end'),
      ].join('\n');
    // Installierte Version einer Instanz (Reiny 19.12.2026): WordPress aus wp-includes/version.php, sonst
    // <meta name="generator"> der Startseite (Astro, Hugo …), sonst Astro aus node_modules bzw. package.json
    case 'app_version': {
      const d = shQuote(p.install_path.replace(/\/+$/, '') || '/');
      return [
        'set -u',
        `d=${d}`,
        '[ -d "$d" ] || { echo "Installationspfad nicht gefunden" >&2; exit 147; }',
        sec('wordpress'), 'for b in "$d" "$d/html"; do f="$b/wp-includes/version.php"; [ -r "$f" ] && { grep -m1 -E \'^[$]wp_version[[:space:]]*=\' "$f"; break; }; done',
        sec('generator'), 'for b in "$d" "$d/current" "$d/html" "$d/dist" "$d/public"; do f="$b/index.html"; [ -r "$f" ] && { head -c 65536 "$f" | grep -oiE "<meta[^>]*name=.generator.[^>]*>" | head -1; break; }; done',
        sec('astro'), 'for b in "$d" "$d/current"; do f="$b/node_modules/astro/package.json"; [ -r "$f" ] && { grep -m1 -E \'"version"\' "$f"; break; }; f="$b/package.json"; [ -r "$f" ] && { grep -m1 -E \'"astro"[[:space:]]*:\' "$f"; break; }; done',
        sec('end'),
      ].join('\n');
    }
    // Hosting-Server neu starten (Reiny 22.12.2026): in einer Minute, wie am CMX-Server. Nicht während apt/dpkg läuft
    // (z. B. PatchMon spielt gerade Updates ein). Die Boot-Kennung belegt danach den Neustart (reboot_check).
    case 'reboot':
      return [
        'set -u',
        'S="sudo -n"; [ "$(id -u)" = 0 ] && S=',
        '$S true 2>/dev/null || { echo "Neustart braucht sudo ohne Rückfrage" >&2; exit 149; }',
        'for l in /var/lib/dpkg/lock-frontend /var/lib/dpkg/lock; do i=$(stat -c %i "$l" 2>/dev/null) || continue; grep -q ":$i " /proc/locks && { echo "Auf dem Server werden gerade Updates installiert" >&2; exit 148; }; done',
        'b=$(cat /proc/sys/kernel/random/boot_id) || exit 150',
        '$S shutdown -r +1 "CMX One: Neustart, ausgelöst in CMX One" 2>&1 || exit 150',
        "printf 'CMX_REBOOT:%s\\n' \"$b\"",
      ].join('\n');
    case 'reboot_check':
      return "printf 'CMX_BOOT:%s\\n' \"$(cat /proc/sys/kernel/random/boot_id)\"";
    case 'containers':
      return [
        'set -u',
        'command -v docker >/dev/null 2>&1 || { echo "Docker fehlt" >&2; exit 140; }',
        'ids=$(docker ps -aq --no-trunc --filter status=exited --filter status=dead 2>/dev/null) || { echo "Keine Docker-Berechtigung" >&2; exit 141; }',
        sec('containers'),
        '[ -n "$ids" ] && docker inspect --format \'{{.Id}}|{{.Image}}|{{.Name}}|{{.State.Status}}|{{index .Config.Labels "com.docker.compose.project"}}|{{index .Config.Labels "com.docker.compose.service"}}\' $ids | head -200',
        sec('end'),
      ].join('\n');
    case 'container_start': {
      const id = shQuote(p.container_id);
      return [
        'set -u',
        `cur=$(docker inspect --format '{{.Id}}|{{.Image}}|{{.State.Status}}' ${id} 2>/dev/null) || { echo "Container nicht gefunden" >&2; exit 142; }`,
        `[ "\${cur%|*}" = ${shQuote(p.container_id + '|' + p.image_id)} ] || { echo "Container oder Abbild hat sich geändert – nichts gestartet" >&2; exit 143; }`,
        'case "${cur##*|}" in exited|dead|created) ;; *) echo "Container läuft bereits oder ist nicht gestoppt" >&2; exit 144;; esac',
        `docker start ${id} >/dev/null || exit 145`,
        'sleep 5',
        `st=$(docker inspect --format '{{.State.Status}}|{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' ${id})`,
        'echo "Zustand: $st"',
        'case "$st" in running\\|none|running\\|healthy|running\\|starting) echo CMX_STARTED;; *) exit 146;; esac',
      ].join('\n');
    }
    case 'waf_apply': {
      const d = p.domain;
      const f = shQuote(`/etc/caddy/cmx/${d}.caddy`);
      const content = Buffer.from(wafSnippet(p)).toString('base64');
      return [
        'set -u',
        'umask 022',
        '[ -d /etc/caddy/cmx ] && [ -w /etc/caddy/cmx ] || { echo "CMX-Layout /etc/caddy/cmx fehlt oder ist nicht beschreibbar" >&2; exit 130; }',
        // Hosting-Server: Sites in /srv/cmx/proxy/sites, Caddy im Container cmx-caddy (neu laden über sudo docker)
        'C=caddy; if [ -f /srv/cmx/state.json ] && sudo -n docker inspect cmx-caddy >/dev/null 2>&1; then C="sudo -n docker exec cmx-caddy caddy"; fi',
        `cat /etc/caddy/Caddyfile /etc/caddy/*.caddy /etc/caddy/conf.d/* /etc/caddy/cmx/sites/*.caddy /srv/cmx/proxy/sites/*.caddy 2>/dev/null | grep -qF ${shQuote(`import /etc/caddy/cmx/${d}.caddy`)} || { echo ${shQuote(`Snippet nicht eingebunden: in der Site ${d} „import /etc/caddy/cmx/${d}.caddy“ ergänzen`)} >&2; exit 131; }`,
        // Caddy akzeptiert eine beschädigte GeoIP-Datenbank und sperrt dann jede Anfrage → vorher selbst prüfen
        p.geo_mode !== 'off' ? 'db=/etc/caddy/cmx/geoip/country.mmdb; [ -s "$db" ] && tail -c 131072 "$db" | LC_ALL=C grep -a -q "MaxMind\\.com" || { echo "GeoIP-Datenbank /etc/caddy/cmx/geoip/country.mmdb fehlt oder ist beschädigt" >&2; exit 132; }' : ':',
        `f=${f}`,
        `tmp=$(mktemp /etc/caddy/cmx/.cmx-${d}.XXXXXX) || exit 133`,
        `printf %s ${shQuote(content)} | base64 -d > "$tmp" || exit 133`,
        'chmod 644 "$tmp"',
        'if [ -f "$f" ]; then cp -p "$f" "$f.cmx-prev"; else rm -f "$f.cmx-prev"; fi',
        'mv "$tmp" "$f"',
        'restore() { if [ -f "$f.cmx-prev" ]; then mv "$f.cmx-prev" "$f"; else rm -f "$f"; fi; }',
        // caddy reload prüft die Konfiguration vollständig; bei Fehler bleibt die laufende Konfiguration aktiv
        'if ! $C reload --config /etc/caddy/Caddyfile --adapter caddyfile 2>&1; then restore; echo "Neue Konfiguration abgelehnt – vorherige wiederhergestellt" >&2; exit 134; fi',
        `printf 'CMX_WAF_APPLIED:%s\\n' ${shQuote(d)}`,
        'cat "$f"',
      ].join('\n');
    }
    default:
      throw new Error('unbekannte Aktion');
  }
}

/** Paket-Token für die Forgejo-Registry (nur lesend) */
const TOKEN = /^[A-Za-z0-9]{20,100}$/;


// ---------------------------------------------------------------------------------------------------------------
// Hosting-Server vorbereiten (Entscheid 16.12.2026, Option A): Die Erstanmeldung mit Kennwort läuft hier im Plugin.
// CMX reicht das Kennwort genau einmal im Request durch; es wird weder gespeichert noch protokolliert noch in einer
// Antwort oder Fehlermeldung zurückgegeben. Danach arbeitet alles mit dem CMX-Schlüssel als „cloudmeister“.
// Lange Abläufe laufen auf dem Server losgelöst (setsid) und schreiben JSON-Zeilen in eine Logdatei; CMX fragt ab.
export const ADMIN_USER = 'cloudmeister';
const PUBKEY = /^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp(256|384|521)|sk-ssh-ed25519@openssh\.com|sk-ecdsa-sha2-nistp256@openssh\.com) [A-Za-z0-9+/]{40,1000}={0,2}( [^\x00-\x1f\x7f]{0,200})?$/;
const SSH_USER = /^[a-z_][a-z0-9_-]{0,31}$/;
const FP = /^SHA256:[A-Za-z0-9+/]{43}$/;
export const HOSTING_FILES = ['cmx-host-bootstrap.sh', 'cmx-agents', 'cmx-haertung', 'cmx-instance', 'cmx-backup', 'cmx-dns-check', 'cmx-wp'];
const JOB_DIR = '/var/lib/cmx-jobs';
const UP_DIR = '/tmp/cmx-hosting';
export const HELPER_FILES = ['cmx-instance', 'cmx-backup', 'cmx-dns-check', 'cmx-wp'];
const NAME_RE = /^[^\x00-\x1f\x7f'"`$\\]{1,120}$/;
const HOSTING_ARTIFACT = /^https:\/\/[a-z0-9.-]+(:\d+)?\/api\/packages\/[a-z0-9][a-z0-9._-]{0,99}\/generic\/[a-z0-9][a-z0-9._-]{0,99}\/[A-Za-z0-9._-]{1,100}\/[A-Za-z0-9._-]{1,100}\.tar\.(zst|gz)$/;

const hbad = (reason = 'invalid_hosting') => Object.assign(new Error(reason), { status: 422, reason });
function hostingBase(p, keys) {
  if (!p || typeof p !== 'object' || Object.keys(p).some((k) => !['installation', 'host_id', 'fingerprint', ...keys].includes(k))) throw hbad();
  if (!Number.isSafeInteger(p.host_id) || p.host_id < 1 || (p.fingerprint !== null && !FP.test(p.fingerprint || ''))) throw hbad();
  return p;
}

/** Schritt 1–2: Erstanmeldung mit Kennwort (null = der CMX-Schlüssel liegt schon auf dem Server); Schlüssel für Login-Benutzer und cloudmeister eintragen (idempotent) */
export function validateKeys(p) {
  hostingBase(p, ['username', 'password', 'keys']);
  if (!SSH_USER.test(p.username || '') || (p.password !== null && (typeof p.password !== 'string' || !p.password || p.password.length > 1024))) throw hbad();
  if (!Array.isArray(p.keys) || !p.keys.length || p.keys.length > 20 || p.keys.some((k) => typeof k !== 'string' || !PUBKEY.test(k))) throw hbad('invalid_keys');
  return p;
}
export function keysScript(p) {
  const keys = Buffer.from([...new Set(p.keys)].join('\n') + '\n').toString('base64');
  const inner = [
    'set -eu',
    `K=$(printf %s ${shQuote(keys)} | base64 -d)`,
    'add() { h=$1; u=$2; mkdir -p "$h/.ssh"; touch "$h/.ssh/authorized_keys"; printf "%s\\n" "$K" | while read -r k; do [ -z "$k" ] || grep -qxF "$k" "$h/.ssh/authorized_keys" || printf "%s\\n" "$k" >> "$h/.ssh/authorized_keys"; done; chmod 700 "$h/.ssh"; chmod 600 "$h/.ssh/authorized_keys"; chown -R "$u:$u" "$h/.ssh"; }',
    `id ${ADMIN_USER} >/dev/null 2>&1 || useradd -m -s /bin/bash ${ADMIN_USER}`,
    `usermod -aG sudo ${ADMIN_USER}`,
    `printf '%s ALL=(ALL) NOPASSWD:ALL\\n' ${ADMIN_USER} > /etc/sudoers.d/90-cmx-${ADMIN_USER}; chmod 440 /etc/sudoers.d/90-cmx-${ADMIN_USER}`,
    `add "$(getent passwd ${ADMIN_USER} | cut -d: -f6)" ${ADMIN_USER}`,
    `add "$(getent passwd ${p.username} | cut -d: -f6)" ${p.username}`,
  ].join('\n');
  // root direkt, andere Benutzer brauchen sudo ohne Rückfrage (sonst Abbruch mit klarer Meldung)
  return `${p.username === 'root' ? '' : 'sudo -n '}sh -c ${shQuote(inner)} && printf 'CMX_KEYS_OK\\n'`;
}

/** Übertragen einer der festen Dateien */
export function validateUpload(p) {
  hostingBase(p, ['file', 'content']);
  if (!HOSTING_FILES.includes(p.file) || typeof p.content !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(p.content) || p.content.length > 200_000) throw hbad();
  return p;
}
/** Gepackt übertragen: ein Termix-Befehl fasst höchstens 64 KB, cmx-instance ist mit WordPress grösser geworden (23.12.2026) */
export const uploadScript = (p) =>
  ['set -eu', `mkdir -p ${UP_DIR}; chmod 700 ${UP_DIR}`, `printf %s ${shQuote(gzipSync(Buffer.from(p.content, 'base64'), { level: 9 }).toString('base64'))} | base64 -d | gzip -dc > ${UP_DIR}/${p.file}.new`, `chmod 700 ${UP_DIR}/${p.file}.new; mv -f ${UP_DIR}/${p.file}.new ${UP_DIR}/${p.file}`, `sha256sum ${UP_DIR}/${p.file} | cut -c1-64`].join('\n');

/** Aufträge: lange laufen losgelöst (Fortschritt über /hosting/poll), kurze direkt */
export const HOSTING_ACTIONS = ['bootstrap', 'harden', 'state', 'test', 'helpers', 'create', 'export', 'deploy', 'promote', 'rollback', 'stats', 'status', 'dns', 'backup', 'backups', 'send', 'restore', 'remove'];
export const LONG_ACTIONS = ['bootstrap', 'create', 'export', 'deploy', 'promote', 'backup', 'send', 'restore', 'remove'];
/** Rücknahme bei WordPress sichert vorher und prüft danach, läuft darum auch losgelöst */
export const isLong = (p) => LONG_ACTIONS.includes(p.action) || (p.action === 'rollback' && p.type === 'wordpress');
const MONITOR_ANY = /^[A-Z][A-Z0-9_]{0,40}=[^\x00-\x1f\x7f'"`$\\]{1,500}$/;
const MONITOR_LINE = /^(BESZEL_URL|BESZEL_KEY|BESZEL_TOKEN|WAZUH_ENROLLMENT_TOKEN|PATCHMON_URL|PATCHMON_ENROLL_KEY|PATCHMON_ENROLL_SECRET|FLEET_URL|FLEET_ENROLL_SECRET|NETBIRD_URL|NETBIRD_SETUP_KEY|SSH_ALLOW|SERVER_TIMEZONE)=[^\x00-\x1f\x7f'"`$\\]{1,500}$/;
const STATS_SCRIPT = /^https:\/\/([a-z0-9-]+\.)+[a-z0-9-]+\/script\.js$/;
const STATS_SITE = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
export function validateJob(p) {
  hostingBase(p, ['action', 'name', 'hostname', 'monitor', 'type', 'domain', 'aliases', 'php', 'artifact', 'token', 'confirm', 'stage', 'setup', 'overwrite_pages', 'content', 'transfer', 'script', 'website', 'stamp']);
  if (!HOSTING_ACTIONS.includes(p.action)) throw hbad();
  // WordPress gleich beim Anlegen einrichten, bevor die Website online geht (23.12.2026)
  if (p.setup !== undefined && (p.action !== 'create' || p.type !== 'wordpress' || !setupOk(p.setup))) throw hbad();
  const dom = (d) => typeof d === 'string' && d.length <= 253 && DOMAIN.test(d);
  // Website exportieren und importieren (Regel 134): Einmal-Schlüssel und Adresse der Übertragung zwischen Server und CMX
  if (p.action === 'export' && (p.type !== 'wordpress' || !transferOk(p.transfer, false))) throw hbad();
  // Tagessicherung abholen und früheren Stand zurückspielen (Regel 186)
  if (p.action === 'send' ? !/^\d{14}$/.test(p.stamp || '') || !transferOk(p.transfer, false) : p.stamp !== undefined) throw hbad();
  if (p.action === 'restore' && !transferOk(p.transfer, true)) throw hbad();
  if (p.transfer !== undefined && !['export', 'send', 'restore'].includes(p.action) && (p.action !== 'create' || p.type !== 'wordpress' || !p.setup || !p.stage || !transferOk(p.transfer, true))) throw hbad();
  if (p.action === 'bootstrap') {
    if (!NAME_RE.test(p.name || '') || !dom(p.hostname)) throw hbad();
    if (p.monitor !== undefined && (!Array.isArray(p.monitor) || p.monitor.length > 24 || p.monitor.some((x) => typeof x !== 'string' || !MONITOR_ANY.test(x)))) throw hbad();
    // unbekannte Namen (neuere CMX-Version, Plugin noch nicht übernommen) weglassen statt den Auftrag abzulehnen (21.12.2026)
    if (p.monitor !== undefined) p.monitor = p.monitor.filter((x) => MONITOR_LINE.test(x));
  }
  if (['create', 'export', 'deploy', 'promote', 'rollback', 'stats', 'backup', 'send', 'restore', 'remove'].includes(p.action) && !dom(p.domain)) throw hbad('invalid_domain');
  // Besucher zählen (Regel 153): Adresse des Zählskripts und Kennung der Website; ohne beide = ausschalten
  if (p.action === 'stats' && (!['astro', 'wordpress'].includes(p.type) || (p.script === undefined) !== (p.website === undefined))) throw hbad();
  if (p.script !== undefined && (p.action !== 'stats' || !STATS_SCRIPT.test(p.script) || !STATS_SITE.test(p.website))) throw hbad();
  if (p.website !== undefined && p.action !== 'stats') throw hbad();
  if (p.action === 'status' && p.domain !== undefined && !dom(p.domain)) throw hbad('invalid_domain');
  if (p.action === 'dns') {
    if (!dom(p.domain)) throw hbad('invalid_domain');
    if (p.aliases !== undefined && (!Array.isArray(p.aliases) || p.aliases.length > 10 || !p.aliases.every(dom))) throw hbad('invalid_domain');
  }
  if (p.action === 'create') {
    if (!['astro', 'wordpress'].includes(p.type)) throw hbad();
    if (p.aliases !== undefined && (!Array.isArray(p.aliases) || p.aliases.length > 10 || !p.aliases.every(dom))) throw hbad('invalid_domain');
    if (p.php !== undefined && !/^8\.[1-4]$/.test(p.php)) throw hbad();
    // Temp-Domain (Stage, 20.12.2026): Astro und WordPress, nie gleich der Domain
    if (p.stage !== undefined && (!dom(p.stage) || p.stage === p.domain)) throw hbad('invalid_domain');
  }
  if (p.action === 'promote') {
    if (!['astro', 'wordpress'].includes(p.type)) throw hbad();
    if (p.aliases !== undefined && (!Array.isArray(p.aliases) || p.aliases.length > 10 || !p.aliases.every(dom))) throw hbad('invalid_domain');
  }
  if (p.action === 'deploy' && (!HOSTING_ARTIFACT.test(p.artifact || '') || !TOKEN.test(p.token || ''))) throw hbad('invalid_artifact');
  // Theme und Seiten einer WordPress-Website (23.12.2026): nur feste Werte, der freie Befehl „wp“ ist hier nicht erreichbar
  if (['deploy', 'rollback'].includes(p.action) && p.type !== undefined && !['astro', 'wordpress'].includes(p.type)) throw hbad();
  if (p.overwrite_pages !== undefined && (p.action !== 'deploy' || p.type !== 'wordpress' || typeof p.overwrite_pages !== 'boolean')) throw hbad();
  if (p.content !== undefined && (p.action !== 'rollback' || p.type !== 'wordpress' || typeof p.content !== 'boolean')) throw hbad();
  if (p.action === 'remove' && p.confirm !== true) throw hbad('confirm_required');
  return p;
}
export const jobId = (p) => (p.action === 'bootstrap' ? 'bootstrap' : p.action + '-' + p.domain.replaceAll('.', '_'));

/** Befehl als root (Inhalt des losgelösten Laufs bzw. des kurzen Aufrufs) – nur aus geprüften Werten */
export function jobBody(p) {
  const bin = '/srv/cmx/bin/cmx-instance';
  switch (p.action) {
    case 'test':
      return "printf 'CMX_SUDO_OK\\n'";
    case 'state':
      return 'cat /srv/cmx/state.json';
    case 'helpers':
      // Hilfsbefehle aus der aktuellen CMX-Version übernehmen (vor jedem Auftrag, ohne „Erneut vorbereiten“, 23.12.2026)
      return [
        'n=0',
        `for f in ${HELPER_FILES.join(' ')}; do`,
        `  [ -f ${UP_DIR}/$f ] || { echo "$f fehlt"; exit 3; }`,
        `  cmp -s ${UP_DIR}/$f /srv/cmx/bin/$f 2>/dev/null || { install -m 750 ${UP_DIR}/$f /srv/cmx/bin/$f; n=$((n + 1)); }`,
        'done',
        'printf "CMX_HELPERS_OK %s\\n" "$n"',
      ].join('\n');
    case 'harden':
      return `bash ${UP_DIR}/cmx-host-bootstrap.sh --harden`;
    case 'rollback':
      return `${bin} rollback ${p.type ?? 'astro'} ${shQuote(p.domain)}${p.content ? ' --content' : ''}`;
    case 'stats':
      return `${bin} stats ${p.type} ${shQuote(p.domain)} ${p.script ? `on ${shQuote(p.script)} ${shQuote(p.website)}` : 'off'}`;
    case 'status':
      return `${bin} status${p.domain ? ' ' + shQuote(p.domain) : ''}`;
    case 'dns':
      return `${bin} dns ${shQuote(p.domain)}${p.aliases?.length ? ' --aliases ' + shQuote(p.aliases.join(',')) : ''}`;
    case 'bootstrap': {
      const env = p.monitor?.length ? Buffer.from(p.monitor.join('\n') + '\n').toString('base64') : '';
      return [
        env ? `(umask 077; printf %s ${shQuote(env)} | base64 -d > ${UP_DIR}/monitor.env)` : '',
        `bash ${UP_DIR}/cmx-host-bootstrap.sh --name ${shQuote(p.name)} --hostname ${shQuote(p.hostname)}${env ? ` --monitor-env ${UP_DIR}/monitor.env` : ''}`,
      ].filter(Boolean).join('\n');
    }
    case 'create':
      return `${bin} create ${p.type} ${shQuote(p.domain)}${p.aliases?.length ? ' --aliases ' + shQuote(p.aliases.join(',')) : ''}${p.php ? ' --php ' + p.php : ''}${p.stage ? ' --stage ' + shQuote(p.stage) : ''}${p.setup ? ` --setup ${JOB_DIR}/${jobId(p)}.in` : ''}${p.transfer ? ` --import ${JOB_DIR}/${jobId(p)}.in` : ''}`;
    case 'export':
      return `${bin} export wordpress ${shQuote(p.domain)} ${JOB_DIR}/${jobId(p)}.in`;
    case 'promote':
      return `${bin} promote ${p.type} ${shQuote(p.domain)}${p.aliases?.length ? ' --aliases ' + shQuote(p.aliases.join(',')) : ''}`;
    case 'deploy': {
      // nur lesendes Paket-Token, nie als Programmargument (curl-Konfigurationsdatei)
      const file = p.artifact.endsWith('.gz') ? 'site.tar.gz' : 'site.tar.zst';
      return [
        'a=$(mktemp -d /var/tmp/cmx-art.XXXXXX)',
        `(umask 077; printf 'header = "Authorization: token %s"\\n' ${shQuote(p.token)} > "$a/curl.cfg")`,
        `curl -fsSL --proto =https --max-time 300 --config "$a/curl.cfg" -o "$a/${file}" ${shQuote(p.artifact)} || { echo '{"ok":false,"error":"Artefakt nicht geladen"}'; exit 152; }`,
        'shred -u "$a/curl.cfg" 2>/dev/null || unlink "$a/curl.cfg"',
        `${bin} deploy ${p.type ?? 'astro'} ${shQuote(p.domain)} "$a/${file}"${p.overwrite_pages ? ' --overwrite-pages' : ''}; rc=$?`,
        `unlink "$a/${file}"; rmdir "$a"; exit $rc`,
      ].join('\n');
    }
    case 'send':
      return `${bin} send ${shQuote(p.domain)} ${p.stamp} ${JOB_DIR}/${jobId(p)}.in`;
    case 'restore':
      return `${bin} restore ${shQuote(p.domain)} ${JOB_DIR}/${jobId(p)}.in`;
    case 'backup':
      return `${bin} backup ${shQuote(p.domain)}`;
    case 'backups': {
      // Backup-Überwachung (20.12.2026): cmx-backup aus dem Upload-Ordner übernehmen (Stand dieser CMX-Version), dann Stand aller Instanzen
      const b = '/srv/cmx/bin/cmx-backup';
      return `if [ -f ${UP_DIR}/cmx-backup ]; then cmp -s ${UP_DIR}/cmx-backup ${b} || install -m 750 ${UP_DIR}/cmx-backup ${b}; fi; [ -x ${b} ] || { echo '{"ok":false,"error":"cmx-backup fehlt"}'; exit 1; }\n${b} --status`;
    }
    case 'remove':
      return `${bin} remove ${shQuote(p.domain)} --confirm`;
  }
  throw hbad();
}
/**
 * Geheimnisse (Kennwörter, Client-Secret) gehen nur über die Standardeingabe der SSH-Verbindung auf den Server und dort in
 * eine Datei nur für root: Der Befehl selbst steht in der Prozessliste und im sudo-Protokoll (23.12.2026).
 */
const envText = (o) => Object.entries(o).map(([k, v]) => `${k}=${v}\n`).join('');
export const jobStdin = (p) => (p.setup || p.transfer ? envText({ ...p.setup, ...p.transfer }) : undefined);
const TRANSFER = {
  TRANSFER_URL: /^https:\/\/[a-z0-9.-]+(:\d{1,5})?\/api\/v1\/websites\/hooks\/transfer$/,
  TRANSFER_TOKEN: TOKEN,
  TRANSFER_SHA256: /^[0-9a-f]{64}$/,
  TRANSFER_SIZE: /^[1-9]\d{0,14}$/,
};
function transferOk(t, incoming) {
  const keys = Object.keys(TRANSFER).slice(0, incoming ? 4 : 2);
  return !!t && typeof t === 'object' && Object.keys(t).length === keys.length && keys.every((k) => typeof t[k] === 'string' && TRANSFER[k].test(t[k]));
}
/** losgelöster Auftrag als root; mit input kommt <auftrag>.in aus der Standardeingabe und ist nach dem Lauf weg */
const detached = (id, body, input) => `sudo -n bash -c ${shQuote(detachedInner(id, body, input))}`;
function detachedInner(id, body, input) {
  const f = `${JOB_DIR}/${id}`;
  // läuft derselbe Auftrag noch, nicht doppelt starten (Neustart nach Abbruch setzt fort)
  return [
    `mkdir -p ${JOB_DIR}; chmod 700 ${JOB_DIR}`,
    `if [ -f ${f}.pid ] && kill -0 "$(cat ${f}.pid)" 2>/dev/null; then echo CMX_JOB_RUNNING; exit 0; fi`,
    ...(input ? [`rm -f ${f}.in; (umask 077; cat > ${f}.in)`] : []),
    `: > ${f}.log; printf '' > ${f}.rc`,
    `setsid bash -c ${shQuote(`echo $$ > ${f}.pid; ( ${body}\n) >> ${f}.log 2>&1; rc=$?; ${input ? `rm -f ${f}.in; ` : ''}echo $rc > ${f}.rc; : > ${f}.pid`)} </dev/null >/dev/null 2>&1 &`,
    'echo CMX_JOB_STARTED',
  ].join('\n');
}
export function jobScript(p) {
  const body = jobBody(p);
  if (!isLong(p)) return `sudo -n bash -c ${shQuote(body)}`;
  return detached(jobId(p), body, !!(p.setup || p.transfer));
}
export function validatePoll(p) {
  hostingBase(p, ['job', 'offset']);
  if (!/^(bootstrap|(create|export|deploy|promote|rollback|backup|send|restore|remove)-[a-z0-9_-]{1,253})$/.test(p.job || '') || !Number.isSafeInteger(p.offset) || p.offset < 0 || p.offset > 1e9) throw hbad();
  return p;
}
export const pollScript = (p) => `sudo -n bash -c ${shQuote(pollInner(p))}`;
const pollInner = (p) => {
  const f = `${JOB_DIR}/${p.job}`;
  return `if [ -s ${f}.pid ] && kill -0 "$(cat ${f}.pid)" 2>/dev/null; then echo "@@STATE running"; elif [ -s ${f}.rc ]; then echo "@@STATE done $(cat ${f}.rc)"; else echo "@@STATE none"; fi; tail -c +${p.offset + 1} ${f}.log 2>/dev/null | head -c 262144`;
};
/** erste Zeile „@@STATE …“, danach die neue Ausgabe */
export function parsePoll(text, offset) {
  const nl = text.indexOf('\n');
  const head = (nl < 0 ? text : text.slice(0, nl)).trim();
  const m = /^@@STATE (running|none|done (\d+))$/.exec(head);
  if (!m) return null;
  const output = nl < 0 ? '' : text.slice(nl + 1);
  return { state: m[1].startsWith('done') ? 'done' : m[1], exit_code: m[2] !== undefined ? Number(m[2]) : null, output, offset: offset + Buffer.byteLength(output) };
}

export function createHosting(ctx, binding, router) {
  const failure = (status, reason, extra) => Object.assign(new Error(reason), { status, reason }, extra);
  async function connector(req, run) {
    const config = await binding();
    if (req.userId !== config.user_id || req.body?.installation !== config.installation) throw failure(403, 'connector_only');
    return run(config);
  }
  // nie Inhalte aus dem Request (Kennwort, Token) in Antwort oder Protokoll
  const respond = (res, promise) =>
    promise.then(
      (out) => res.json(out),
      (error) => res.status(error.status || 503).json({ reason: error.reason || 'host_unavailable', ...(error.observed ? { fingerprint: error.observed } : {}) }),
    );
  async function hostOf(hostId, config) {
    const host = await ctx.ssh.resolveHost(hostId);
    if (!host || host.userId !== config.user_id || !String(host.notes || '').startsWith('CMX One ' + config.installation + '/')) throw failure(404, 'host_missing');
    return host;
  }
  async function exec(host, command, expected, timeoutMs, stdin) {
    const guard = hostKeyGuard(expected);
    try {
      return await ctx.ssh.exec(host, command, { timeoutMs, maxOutputBytes: 1024 * 1024, purpose: 'cmx-hosting', prompt: { hostKeySocket: guard.ws }, ...(stdin === undefined ? {} : { stdin }) });
    } catch (error) {
      const observed = guard.observed();
      if (observed && observed !== expected) throw failure(409, expected ? 'host_key_changed' : 'host_key_unconfirmed', { observed });
      const text = String(error?.message || '');
      if (/authentication|auth methods|permission denied/i.test(text)) throw failure(422, 'access_denied');
      if (/timed out|timeout/i.test(text)) throw failure(504, 'timeout');
      throw failure(503, 'unreachable');
    }
  }
  // Ein von Termix ausgegebener Host (Feld hostRef) wird beim Verbinden auf den gespeicherten Eintrag zurückgeführt; dabei
  // übernimmt Termix nur Geheimnisse, nie einen anderen Benutzernamen. Eigene Varianten daher ohne hostRef
  // (Plugin-API 2; den CMX-Schlüssel liefert resolveHost dank credentials:read mit).
  const own = ({ hostRef, ...host }) => host;
  // alle Aufträge nach der Erstanmeldung: CMX-Schlüssel als cloudmeister
  const asAdmin = (host) => ({ ...own(host), username: ADMIN_USER, overrideCredentialUsername: true });

  router.post('/hosting/keys', ctx.rbac.require('execute'), (req, res) =>
    respond(
      res,
      connector(req, async (config) => {
        const p = validateKeys(req.body);
        const host = await hostOf(p.host_id, config);
        // einmalige Anmeldung mit Kennwort: nur im Speicher dieses Aufrufs
        const once =
          p.password === null
            ? { ...asAdmin(host), username: p.username }
            : { ...own(host), username: p.username, authType: 'password', password: p.password, credentialId: null, key: null, privateKey: null, keyPassword: null };
        try {
          const out = await exec(once, keysScript(p), p.fingerprint, 60_000);
          if (out.code !== 0 || !String(out.stdout).includes('CMX_KEYS_OK')) throw failure(422, 'keys_failed');
        } catch (error) {
          if (error.reason === 'host_key_unconfirmed') return { state: 'confirm', fingerprint: error.observed };
          throw error;
        } finally {
          if (p.password !== null) once.password = '';
          req.body.password = '';
        }
        await ctx.audit.record({ action: 'cmx_hosting_keys', resourceType: 'host', resourceId: String(p.host_id), details: JSON.stringify({ keys: p.keys.length }), success: true });
        return { state: 'ok', fingerprint: p.fingerprint };
      }),
    ),
  );

  router.post('/hosting/upload', ctx.rbac.require('execute'), (req, res) =>
    respond(
      res,
      connector(req, async (config) => {
        const p = validateUpload(req.body);
        const out = await exec(asAdmin(await hostOf(p.host_id, config)), uploadScript(p), p.fingerprint, 60_000);
        if (out.code !== 0) throw failure(422, 'upload_failed');
        return { sha256: String(out.stdout).trim().slice(0, 64) };
      }),
    ),
  );

  router.post('/hosting/job', ctx.rbac.require('execute'), (req, res) =>
    respond(
      res,
      connector(req, async (config) => {
        const p = validateJob(req.body);
        const out = await exec(asAdmin(await hostOf(p.host_id, config)), jobScript(p), p.fingerprint, isLong(p) ? 60_000 : 300_000, jobStdin(p));
        await ctx.audit.record({ action: 'cmx_hosting_' + p.action, resourceType: 'host', resourceId: String(p.host_id), details: JSON.stringify({ domain: p.domain ?? null, exit_code: out.code }), success: out.code === 0 });
        const secret = p.token ?? p.transfer?.TRANSFER_TOKEN;
        const scrub = (t) => (secret ? String(t).split(secret).join('***') : String(t));
        return { job: isLong(p) ? jobId(p) : null, exit_code: out.code, stdout: scrub(out.stdout).slice(-65536), stderr: scrub(out.stderr).slice(-8192) };
      }),
    ),
  );

  router.post('/hosting/poll', ctx.rbac.require('execute'), (req, res) =>
    respond(
      res,
      connector(req, async (config) => {
        const p = validatePoll(req.body);
        const out = await exec(asAdmin(await hostOf(p.host_id, config)), pollScript(p), p.fingerprint, 30_000);
        const r = parsePoll(String(out.stdout), p.offset);
        if (!r) throw failure(503, 'poll_failed');
        return r;
      }),
    ),
  );

  createWordPress(ctx, router, { connector, respond, hostOf, exec, asAdmin, failure });

  // Überwachungs-Agenten auf jedem verwalteten Server (Regel 131): Anmeldung mit dem Benutzer, der am Server eingetragen ist
  router.post('/agents/start', ctx.rbac.require('execute'), (req, res) =>
    respond(
      res,
      connector(req, async (config) => {
        const p = validateAgents(req.body);
        const out = await exec(own(await hostOf(p.host_id, config)), agentsScript(p), p.fingerprint, 60_000, agentsStdin(p));
        await ctx.audit.record({ action: 'cmx_agents', resourceType: 'host', resourceId: String(p.host_id), details: JSON.stringify({ exit_code: out.code }), success: out.code === 0 });
        if (out.code !== 0) throw failure(422, 'agents_failed');
        return { ok: true };
      }),
    ),
  );
  router.post('/agents/poll', ctx.rbac.require('execute'), (req, res) =>
    respond(
      res,
      connector(req, async (config) => {
        const p = hostingBase(req.body, ['offset']);
        if (!Number.isSafeInteger(p.offset) || p.offset < 0 || p.offset > 1e9) throw hbad();
        const out = await exec(own(await hostOf(p.host_id, config)), asRoot(pollInner({ job: 'agents', offset: p.offset })), p.fingerprint, 30_000);
        const r = parsePoll(String(out.stdout), p.offset);
        if (!r) throw failure(503, 'poll_failed');
        return r;
      }),
    ),
  );

  // Updates installieren und neu starten (Regel 162): cmx-updates losgelöst als root, das Skript kommt über die Standardeingabe
  router.post('/updates/start', ctx.rbac.require('execute'), (req, res) =>
    respond(
      res,
      connector(req, async (config) => {
        const p = validateUpdates(req.body);
        const out = await exec(own(await hostOf(p.host_id, config)), updatesScript(), p.fingerprint, 60_000, p.script);
        await ctx.audit.record({ action: 'cmx_updates', resourceType: 'host', resourceId: String(p.host_id), details: JSON.stringify({ exit_code: out.code }), success: out.code === 0 });
        if (out.code !== 0) throw failure(422, 'updates_failed');
        return { ok: true };
      }),
    ),
  );
  router.post('/updates/poll', ctx.rbac.require('execute'), (req, res) =>
    respond(
      res,
      connector(req, async (config) => {
        const p = hostingBase(req.body, []);
        const out = await exec(own(await hostOf(p.host_id, config)), asRoot(pollInner({ job: 'updates', offset: 0 })), p.fingerprint, 30_000);
        const r = parsePoll(String(out.stdout), 0);
        if (!r) throw failure(503, 'poll_failed');
        return r;
      }),
    ),
  );

  // Ports der Server-Firewall (Regel 179): lesen, nötige nachtragen, einschalten und bestätigen
  router.post('/ports/run', ctx.rbac.require('execute'), (req, res) =>
    respond(
      res,
      connector(req, async (config) => {
        const p = validatePorts(req.body);
        const out = await exec(own(await hostOf(p.host_id, config)), portsScript(p), p.fingerprint, p.mode.startsWith('enable') ? 240_000 : 110_000, p.script);
        if (p.mode !== 'look') await ctx.audit.record({ action: 'cmx_ports', resourceType: 'host', resourceId: String(p.host_id), details: JSON.stringify({ mode: p.mode, exit_code: out.code }), success: out.code === 0 });
        if (out.code !== 0) throw failure(422, 'ports_failed');
        return { stdout: String(out.stdout).slice(-60_000) };
      }),
    ),
  );

  // WebScan braucht keinen vorbereiteten Hosting-Server: Anmeldung mit dem Benutzer, der am Server eingetragen ist
  for (const [path, validate, script, timeoutMs] of [
    ['/webscan/start', validateWebscan, webscanScript, 60_000],
    ['/webscan/stop', validateWebscanRun, webscanStopScript, 30_000],
  ])
    router.post(path, ctx.rbac.require('execute'), (req, res) =>
      respond(
        res,
        connector(req, async (config) => {
          const p = validate(req.body);
          const out = await exec(own(await hostOf(p.host_id, config)), script(p), p.fingerprint, timeoutMs, p.script);
          await ctx.audit.record({ action: 'cmx_' + path.slice(1).replace('/', '_'), resourceType: 'host', resourceId: String(p.host_id), details: JSON.stringify({ exit_code: out.code }), success: out.code === 0 });
          if (out.code !== 0) throw failure(422, 'webscan_failed');
          return { ok: true };
        }),
      ),
    );
  router.post('/webscan/poll', ctx.rbac.require('execute'), (req, res) =>
    respond(
      res,
      connector(req, async (config) => {
        const p = validateWebscanRun(req.body, ['offset']);
        const out = await exec(own(await hostOf(p.host_id, config)), asRoot(pollInner({ job: webscanJob(p), offset: p.offset })), p.fingerprint, 30_000);
        const r = parsePoll(String(out.stdout), p.offset);
        if (!r) throw failure(503, 'poll_failed');
        return r;
      }),
    ),
  );
}

// Überwachungs-Agenten (Regel 131): cmx-agents losgelöst als root. Anmeldedaten (erste Zeile, Base64) und Skript kommen nur
// über die Standardeingabe, der Befehl selbst enthält ausser dem Servernamen nichts.
export function validateAgents(p) {
  hostingBase(p, ['name', 'monitor', 'script']);
  if (!NAME_RE.test(p.name || '')) throw hbad();
  if (!Array.isArray(p.monitor) || !p.monitor.length || p.monitor.length > 24 || p.monitor.some((x) => typeof x !== 'string' || !MONITOR_ANY.test(x))) throw hbad();
  p.monitor = p.monitor.filter((x) => MONITOR_LINE.test(x));
  if (typeof p.script !== 'string' || !p.script.startsWith('#!/usr/bin/env bash\n') || p.script.length > 200_000) throw hbad();
  return p;
}
export const agentsStdin = (p) => Buffer.from(p.monitor.join('\n') + '\n').toString('base64') + '\n' + p.script;
export function agentsScript(p) {
  const f = `${JOB_DIR}/agents`;
  const body = [
    'umask 077',
    `head -n 1 ${f}.in | base64 -d > ${f}.env; tail -n +2 ${f}.in > ${f}.sh; rm -f ${f}.in`,
    `bash ${f}.sh --name ${shQuote(p.name)} --monitor-env ${f}.env; rc=$?`,
    `rm -f ${f}.env ${f}.sh; exit $rc`,
  ].join('\n');
  return asRoot(detachedInner('agents', body, true));
}

// Updates installieren und neu starten (Regel 162): Der Befehl ist fest, das Skript hat keine Parameter
export function validateUpdates(p) {
  hostingBase(p, ['script']);
  if (typeof p.script !== 'string' || !p.script.startsWith('#!/usr/bin/env bash\n') || p.script.length > 200_000) throw hbad();
  return p;
}
export const updatesScript = () => asRoot(detachedInner('updates', `bash ${JOB_DIR}/updates.in`, true));

// Ports der Server-Firewall (Regel 179): cmx-ports kommt über die Standardeingabe, der Modus ist einer von wenigen festen.
// $SSH_CONNECTION wird vor sudo gelesen: „confirm“ muss über eine neue Verbindung kommen.
const PORT_MODES = ['look', 'keep hosting', 'enable hosting', 'enable other', 'confirm'];
const PROBE = /^((([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63})|(\d{1,3}(\.\d{1,3}){3})):\d{1,5}(,\d{1,5}){0,19}$/;
export function validatePorts(p) {
  hostingBase(p, ['mode', 'probe', 'close', 'script']);
  if (!PORT_MODES.includes(p.mode) || (p.probe !== undefined && (p.mode !== 'keep hosting' || typeof p.probe !== 'string' || !PROBE.test(p.probe)))) throw hbad();
  // in CMX One entschieden: diese Ports von aussen schliessen (Regel 184)
  if (p.close !== undefined && (!['look', 'keep hosting'].includes(p.mode) || !Array.isArray(p.close) || p.close.length > 100 || p.close.some((x) => typeof x !== 'string' || !/^\d{1,5}(-\d{1,5})?\/(tcp|udp)$/.test(x)))) throw hbad();
  if (typeof p.script !== 'string' || !p.script.startsWith('#!/usr/bin/env python3\n') || p.script.length > 200_000) throw hbad();
  return p;
}
export const portsScript = (p) => `S="sudo -n"; [ "$(id -u)" = 0 ] && S=; $S python3 -I - ${p.mode} "--ssh=\${SSH_CONNECTION:-}"${p.probe ? ` ${shQuote(`--probe=${p.probe}`)}` : ''}${p.close ? ` ${shQuote(`--close=${p.close.join(',')}`)}` : ''}`;

// WebScan (Reiny 24.12.2026): cmx-webscan.py läuft auf einem gewählten Server (z. B. eigener Scanner-VPS). Das Skript kommt
// über die Standardeingabe, Ziele und Name sind geprüft und einzeln quotiert, das Ergebnis (ZIP) steht als Base64 im Protokoll.
const RUN_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const SCAN_TARGET = /^(?=.{2,45}$)[0-9a-fA-F:.]+$/;
const strings = (v, re) => Array.isArray(v) && v.length <= 32 && v.every((x) => typeof x === 'string' && x.length <= 253 && re.test(x));
export function validateWebscanRun(p, keys = []) {
  hostingBase(p, ['run', ...keys]);
  if (!RUN_ID.test(p.run || '')) throw hbad();
  if (keys.includes('offset') && (!Number.isSafeInteger(p.offset) || p.offset < 0 || p.offset > 1e9)) throw hbad();
  return p;
}
export function validateWebscan(p) {
  validateWebscanRun(p, ['name', 'targets', 'domains', 'script', 'keep']);
  if (typeof p.name !== 'string' || !p.name || p.name.length > 200 || /[\x00-\x1f\x7f]/.test(p.name)) throw hbad();
  if (p.keep !== undefined && !strings(p.keep, RUN_ID)) throw hbad();
  if (!strings(p.targets, SCAN_TARGET) || !strings(p.domains, DOMAIN) || !(p.targets.length + p.domains.length)) throw hbad();
  if (typeof p.script !== 'string' || !p.script.startsWith('#!/usr/bin/env python3\n') || p.script.length > 200_000) throw hbad();
  return p;
}
/** je CMX One eigene Aufträge: Mehrere Installationen dürfen denselben Scanner benutzen, auch gleichzeitig (29.12.2026) */
const webscanOwner = (p) => 'webscan-' + createHash('sha256').update(p.installation).digest('hex').slice(0, 12) + '-';
const webscanJob = (p) => webscanOwner(p) + p.run;
/** root braucht kein sudo (kleine Abbilder haben keines) */
const asRoot = (inner) => `S="sudo -n"; [ "$(id -u)" = 0 ] && S=; $S bash -c ${shQuote(inner)}`;
/** Läufe samt nmap beenden und ihre Dateien entfernen: Kundendaten bleiben nicht auf dem Scanner */
const webscanClean = (job) =>
  [
    `for f in ${JOB_DIR}/${job}.pid; do [ -s "$f" ] && kill -KILL -- "-$(cat "$f")" 2>/dev/null; done`,
    `rm -f ${['pid', 'in', 'log', 'rc'].map((x) => `${JOB_DIR}/${job}.${x}`).join(' ')}`,
    `rm -rf /var/tmp/cmx-${job}`,
  ].join('\n');
export const webscanStopScript = (p) => asRoot(webscanClean(webscanJob(p)));
export function webscanScript(p) {
  const job = webscanJob(p);
  const w = `/var/tmp/cmx-${job}`;
  const args = [`--name=${p.name}`, ...p.targets.map((t) => `--ziel=${t}`), ...p.domains.map((d) => `--domain=${d}`)].map(shQuote).join(' ');
  const body = [
    'ready() { command -v python3 && command -v nmap && command -v dig && command -v openssl; } >/dev/null',
    // starten mehrere Scans auf einem neuen Scanner, installiert nur einer, die anderen warten
    'if ! ready; then',
    `  exec 9>${JOB_DIR}/webscan.lock; flock -w 900 9`,
    'fi',
    'if ! ready; then',
    '  echo "Werkzeuge werden auf dem Scanner installiert …"',
    '  command -v apt-get >/dev/null || { echo "Abbruch: Der Scanner braucht Debian oder Ubuntu."; exit 3; }',
    '  export DEBIAN_FRONTEND=noninteractive',
    '  { apt-get -o DPkg::Lock::Timeout=300 update && apt-get -o DPkg::Lock::Timeout=300 install -y --no-install-recommends python3 nmap bind9-dnsutils openssl ca-certificates; } >/dev/null 2>&1 || { echo "Abbruch: Die Werkzeuge liessen sich auf dem Scanner nicht installieren."; exit 3; }',
    'fi',
    'exec 9>&-',
    `umask 077; mkdir -p ${w}`,
    `python3 -I ${JOB_DIR}/${job}.in --ja --ausgabe=${w} ${args}; rc=$?`,
    `for z in ${w}/*.zip; do [ -f "$z" ] && { printf "CMX_WEBSCAN_ZIP:"; base64 -w0 "$z"; echo; }; done`,
    `rm -rf ${w}; exit $rc`,
  ].join('\n');
  // Reste unterbrochener Läufe dieses CMX One zuerst beenden, ausser den laufenden (keep). Läufe anderer CMX One bleiben
  // unberührt, nur was über einen Tag alt ist, verschwindet immer (ein Scan dauert höchstens 3 Stunden)
  const own = webscanOwner(p);
  const keep = [p.run, ...(p.keep ?? [])].map((r) => own + r).join('|');
  const stale = [
    `for j in $(ls -d ${JOB_DIR}/${own}*.* /var/tmp/cmx-${own}* 2>/dev/null | sed -E 's#.*/(cmx-)?##; s#\\.[a-z]+$##' | sort -u); do`,
    `  case "$j" in ${keep}) continue;; esac`,
    `  f=${JOB_DIR}/$j; [ -s "$f.pid" ] && kill -KILL -- "-$(cat "$f.pid")" 2>/dev/null`,
    '  rm -f "$f.pid" "$f.in" "$f.log" "$f.rc"; rm -rf "/var/tmp/cmx-$j"',
    'done',
  ].join('\n');
  const old = `find ${JOB_DIR} /var/tmp -maxdepth 1 \\( -name 'webscan-*' -o -name 'cmx-webscan-*' \\) -mmin +1440 -exec rm -rf {} + 2>/dev/null`;
  return asRoot([stale, old, detachedInner(job, body, true)].join('\n'));
}

// WordPress-Wartung (20.12.2026, Ersatz für WP Remote): /srv/cmx/bin/cmx-wp mit festen Befehlen und geprüften Werten.
// Status und Anmeldung kurz, Update/Scan/Zurückspielen losgelöst (Fortschritt über /wordpress/poll).
export const WP_ACTIONS = ['wp_status', 'wp_update', 'wp_scan', 'wp_restore', 'wp_oidc', 'wp_setup'];
export const WP_LONG = ['wp_update', 'wp_scan', 'wp_restore', 'wp_setup'];
const WP_SLUG = /^[a-z0-9][a-z0-9._-]{0,99}$/;
const WP_VALUE = /^[A-Za-z0-9@.,:/_+=-]{1,2000}$/;
const EMAIL = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;
const slugList = (v) => v === undefined || (Array.isArray(v) && v.length <= 100 && v.every((x) => typeof x === 'string' && WP_SLUG.test(x)));
export function validateWp(p) {
  hostingBase(p, ['action', 'domain', 'core', 'plugins', 'themes', 'all_plugins', 'all_themes', 'snapshot', 'oidc', 'setup']);
  if (!WP_ACTIONS.includes(p.action)) throw hbad();
  if (typeof p.domain !== 'string' || p.domain.length > 253 || !DOMAIN.test(p.domain)) throw hbad('invalid_domain');
  if (p.action === 'wp_update') {
    if (!slugList(p.plugins) || !slugList(p.themes)) throw hbad();
    for (const k of ['core', 'all_plugins', 'all_themes']) if (p[k] !== undefined && typeof p[k] !== 'boolean') throw hbad();
    if (!p.core && !p.plugins?.length && !p.themes?.length && !p.all_plugins && !p.all_themes) throw hbad();
  }
  if (p.action === 'wp_restore' && !/^update-\d{14}$/.test(p.snapshot || '')) throw hbad();
  if (p.action === 'wp_oidc') {
    const o = p.oidc;
    if (!o || typeof o !== 'object' || Object.keys(o).some((k) => !['client_id', 'client_secret', 'issuer', 'admins'].includes(k))) throw hbad();
    if (!WP_VALUE.test(o.client_id || '') || !WP_VALUE.test(o.client_secret || '') || !/^https:\/\/[a-z0-9.-]+(:\d{1,5})?$/.test(o.issuer || '')) throw hbad();
    if (!Array.isArray(o.admins) || o.admins.length > 50 || o.admins.some((e) => typeof e !== 'string' || !EMAIL.test(e))) throw hbad();
  }
  if (p.action === 'wp_setup') {
    // fertig einrichten (20.12.2026): nur feste Schlüssel, jeder Wert einzeln geprüft (cmx-wp prüft nochmals)
    if (!setupOk(p.setup)) throw hbad();
  }
  return p;
}
function setupOk(o) {
  return !!o && typeof o === 'object' && !Array.isArray(o) && Object.entries(o).every(([k, v]) => Object.hasOwn(WP_SETUP, k) && typeof v === 'string' && WP_SETUP[k].test(v));
}
const WP_SETUP = {
  TITLE_B64: /^[A-Za-z0-9+/=]{0,400}$/,
  SMTP_FROM_NAME_B64: /^[A-Za-z0-9+/=]{0,400}$/,
  ADMIN_EMAIL: EMAIL,
  // vorab in den Zugangsdaten von CMX abgelegt (23.12.2026)
  ADMIN_USER: /^(?!admin$)[a-z0-9][a-z0-9._-]{2,59}$/,
  ADMIN_PASSWORD: /^[A-Za-z0-9._-]{16,200}$/,
  SMTP_FROM: EMAIL,
  PUBLIC: /^[01]$/,
  UPLOADS_YEARMONTH: /^[01]$/,
  START_OF_WEEK: /^[0-6]$/,
  LOCALE: /^[a-z]{2,3}(_[A-Z]{2})?(_[a-z]+)?$/,
  TIMEZONE: /^([A-Za-z_]+(\/[A-Za-z0-9_+-]+){0,2}|UTC[+-][0-9.]{1,5})$/,
  DATE_FORMAT: /^[A-Za-z0-9 .:,/-]{1,40}$/,
  TIME_FORMAT: /^[A-Za-z0-9 .:,/-]{1,40}$/,
  PLUGINS: /^[a-z0-9][a-z0-9._-]{0,99}(,[a-z0-9][a-z0-9._-]{0,99}){0,49}$/,
  SMTP_HOST: DOMAIN,
  SMTP_PORT: /^(465|587)$/,
  SMTP_USER: /^[A-Za-z0-9@._%+=-]{1,200}$/,
  SMTP_PASSWORD: /^[A-Za-z0-9@._+=-]{1,200}$/,
  // SMTP-Zugang des Kunden (Regel 91): Kennwort mit Sonderzeichen als Base64
  SMTP_PASSWORD_B64: /^[A-Za-z0-9+/=]{1,1400}$/,
};
export const wpJobId = (p) => p.action + '-' + p.domain.replaceAll('.', '_');
export function wpBody(p) {
  // Skript aus dem Upload-Ordner übernehmen (immer der Stand dieser CMX-Version)
  const bin = '/srv/cmx/bin/cmx-wp';
  const install = `if [ -f ${UP_DIR}/cmx-wp ]; then cmp -s ${UP_DIR}/cmx-wp ${bin} || install -m 750 ${UP_DIR}/cmx-wp ${bin}; fi; [ -x ${bin} ] || { echo '{"ok":false,"error":"cmx-wp fehlt"}'; exit 1; }`;
  const d = shQuote(p.domain);
  switch (p.action) {
    case 'wp_status':
      return `${install}\n${bin} status ${d}`;
    case 'wp_scan':
      return `${install}\n${bin} scan ${d}`;
    case 'wp_restore':
      return `${install}\n${bin} restore ${d} ${shQuote(p.snapshot)}`;
    case 'wp_update': {
      const a = [p.core ? '--core' : '', p.all_plugins ? '--all-plugins' : p.plugins?.length ? '--plugins ' + shQuote(p.plugins.join(',')) : '', p.all_themes ? '--all-themes' : p.themes?.length ? '--themes ' + shQuote(p.themes.join(',')) : ''];
      return `${install}\n${bin} update ${d} ${a.filter(Boolean).join(' ')}`;
    }
    case 'wp_oidc': {
      // Client-Secret nur über Standardeingabe und Datei (0600); cmx-wp löscht sie nach dem Lesen
      return [install, 'f=$(mktemp /var/tmp/cmx-oidc.XXXXXX)', '(umask 077; cat > "$f")', `${bin} oidc ${d} "$f"; rc=$?`, 'rm -f "$f"; exit $rc'].join('\n');
    }
    case 'wp_setup':
      return `${install}\n${bin} setup ${d} ${JOB_DIR}/${wpJobId(p)}.in`;
  }
  throw hbad();
}
export const wpStdin = (p) =>
  p.action === 'wp_setup' ? envText(p.setup)
  : p.action === 'wp_oidc' ? envText({ OIDC_CLIENT_ID: p.oidc.client_id, OIDC_CLIENT_SECRET: p.oidc.client_secret, OIDC_ISSUER: p.oidc.issuer, ADMIN_EMAILS: p.oidc.admins.join(',') })
  : undefined;
export function wpScript(p) {
  const body = wpBody(p);
  if (!WP_LONG.includes(p.action)) return `sudo -n bash -c ${shQuote(body)}`;
  return detached(wpJobId(p), body, p.action === 'wp_setup');
}
export function validateWpPoll(p) {
  hostingBase(p, ['job', 'offset']);
  if (!/^wp_(update|scan|restore|setup)-[a-z0-9_-]{1,253}$/.test(p.job || '') || !Number.isSafeInteger(p.offset) || p.offset < 0 || p.offset > 1e9) throw hbad();
  return p;
}

function createWordPress(ctx, router, { connector, respond, hostOf, exec, asAdmin, failure }) {
  router.post('/wordpress/job', ctx.rbac.require('execute'), (req, res) =>
    respond(
      res,
      connector(req, async (config) => {
        const p = validateWp(req.body);
        const long = WP_LONG.includes(p.action);
        const out = await exec(asAdmin(await hostOf(p.host_id, config)), wpScript(p), p.fingerprint, long ? 60_000 : 300_000, wpStdin(p));
        await ctx.audit.record({ action: 'cmx_' + p.action, resourceType: 'host', resourceId: String(p.host_id), details: JSON.stringify({ domain: p.domain, exit_code: out.code }), success: out.code === 0 });
        const secret = p.oidc?.client_secret || p.setup?.SMTP_PASSWORD;
        const scrub = (t) => (secret ? String(t).split(secret).join('***') : String(t));
        if (p.oidc) p.oidc.client_secret = '';
        if (p.setup?.SMTP_PASSWORD) p.setup.SMTP_PASSWORD = '';
        return { job: long ? wpJobId(p) : null, exit_code: out.code, stdout: scrub(out.stdout).slice(-262144), stderr: scrub(out.stderr).slice(-8192) };
      }),
    ),
  );
  router.post('/wordpress/poll', ctx.rbac.require('execute'), (req, res) =>
    respond(
      res,
      connector(req, async (config) => {
        const p = validateWpPoll(req.body);
        const out = await exec(asAdmin(await hostOf(p.host_id, config)), pollScript(p), p.fingerprint, 30_000);
        const r = parsePoll(String(out.stdout), p.offset);
        if (!r) throw failure(503, 'poll_failed');
        return r;
      }),
    ),
  );
}
