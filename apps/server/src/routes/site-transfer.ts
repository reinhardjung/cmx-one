/** Website exportieren und importieren (Regel 134): nur Administration und nur in einer Browser-Sitzung, nie für KI-Zugänge */
import { ApiError, sitePasswordIssue } from '@cmx/contracts';
import { randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { rm, stat, statfs } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { actorOf, type AppDeps } from '../app';
import { requirePerm } from '../engine/repo';
import { isRecord, UUID_RE } from '../engine/values';
import { RawResponse, type Req, type Router } from '../http/http';
import { exportOf, receiveTransfer, sendTransfer, startSiteExport, startSiteImport, sweepTransfers, transferDir, transferPath } from '../websites/site-transfer';
import { readSalt } from '../websites/transfer-file';
import type { HostingOps } from './hosting';

/** so viel bleibt auf dem Speicher des CMX-Servers immer frei */
const RESERVE = 2 * 1024 ** 3;

function person(req: Req) {
  const actor = actorOf(req);
  requirePerm(actor, 'instances.write');
  if (actor.user.role !== 'admin' || !req.sessionId) throw new ApiError('forbidden', 'Nur für die Administration, angemeldet in CMX One.');
  return actor;
}
const idOf = (req: Req) => {
  if (!UUID_RE.test(req.params.id ?? '')) throw new ApiError('not_found', 'Nicht gefunden.');
  return req.params.id!.toLowerCase();
};

export function registerSiteTransferRoutes(r: Router, deps: AppDeps, ops: HostingOps): void {
  const { db, config } = deps;

  r.post('/api/v1/instances/:id/site-export', async (req) => {
    const actor = person(req);
    const b = await req.body();
    const password = isRecord(b) && typeof b.password === 'string' ? b.password : '';
    const issue = sitePasswordIssue(password);
    if (issue) throw new ApiError('validation', 'Bitte Eingaben prüfen.', [{ field: 'password', message: issue }]);
    return startSiteExport(deps, ops, req.keys, actor, idOf(req), password);
  }, { stepUp: true });
  r.get('/api/v1/site-exports/:id', async (req) => exportOf(deps, person(req), idOf(req)));
  r.get('/api/v1/site-exports/:id/download', async (req) => {
    const x = await exportOf(deps, person(req), idOf(req));
    const path = transferPath(config, x.id);
    const st = await stat(path).catch(() => null);
    if (x.state !== 'ready' || !st) throw new ApiError('not_found', 'Die Export-Datei gibt es nicht mehr. Bitte erneut exportieren.');
    return new RawResponse(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': String(st.size), 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(x.fileName)}`, 'Cache-Control': 'private, no-store' }, createReadStream(path));
  });

  r.post('/api/v1/site-imports', async (req) => {
    const actor = person(req);
    await sweepTransfers(deps);
    await transferDir(config);
    const size = Number(req.raw.headers['content-length'] ?? NaN);
    if (!Number.isSafeInteger(size) || size <= 0) throw new ApiError('validation', 'Bitte eine Datei wählen.', [{ field: 'file', message: 'Datei wählen.' }]);
    const fs = await statfs(config.storageDir);
    if (size + RESERVE > fs.bavail * fs.bsize) throw new ApiError('validation', 'Auf dem CMX-Server ist zu wenig Speicher frei für diese Datei.', [{ field: 'file', message: 'Zu wenig Speicher frei.' }]);
    const id = randomUUID();
    const path = transferPath(config, id);
    try {
      await pipeline(req.raw, createWriteStream(path, { flags: 'wx', mode: 0o600 }));
      if ((await stat(path)).size !== size) throw new ApiError('unavailable', 'Upload abgebrochen.');
      await readSalt(path);
      await db.query("INSERT INTO site_transfer (id, kind, state, bytes, created_by, expires_at) VALUES ($1, 'import', 'uploaded', $2, $3, now() + interval '24 hours')", [id, size, actor.user.id]);
    } catch (e) {
      await rm(path, { force: true });
      if (e instanceof ApiError) throw e;
      throw new ApiError('unavailable', 'Upload abgebrochen.');
    }
    return { id };
  });
  r.post('/api/v1/site-imports/:id', async (req) => {
    const actor = person(req);
    const b = await req.body();
    if (!isRecord(b) || typeof b.password !== 'string' || !b.password || b.password.length > 200) throw new ApiError('validation', 'Bitte Eingaben prüfen.', [{ field: 'password', message: 'Kennwort eingeben.' }]);
    if (typeof b.serverId !== 'string' || !UUID_RE.test(b.serverId)) throw new ApiError('validation', 'Bitte Eingaben prüfen.', [{ field: 'serverId', message: 'Server wählen.' }]);
    return startSiteImport(deps, ops, req.keys, actor, idOf(req), { password: b.password, serverId: b.serverId });
  }, { stepUp: true });

  // Paket vom und zum Hosting-Server: ohne Sitzung, nur mit dem Einmal-Schlüssel eines gerade laufenden Auftrags
  r.put('/api/v1/websites/hooks/transfer', receiveTransfer, { public: true, noCsrf: true });
  r.get('/api/v1/websites/hooks/transfer', async (req) => sendTransfer(req), { public: true, noCsrf: true });
}
