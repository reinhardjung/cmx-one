/**
 * Welle 7: Adapter für Integrationen (Anbindung Phase 6, ADR-07). Bis dahin:
 * - G32 Überwachung: Werte simuliert aus den Stammdaten (Beszel bzw. Uptime Kuma), nur lesend, mit Zeilenrecht.
 * - G04 Video: Frigate (Phase 6, CMX_FRIGATE_*), nur lesend; ohne Anbindung Testdaten nur ausserhalb der Produktion.
 * - G08 Display: ScreenTinker (Phase 6, CMX_SCREENTINKER_*): Bildschirme lesen, nur Neu laden und Bildschirm ein/aus;
 *   ohne Anbindung Testdaten nur ausserhalb der Produktion.
 * Nur Administration; Video-Zugriffe und Display-Befehle werden protokolliert.
 */
import {
  ApiError,
  DISPLAY_COMMAND_TEXT,
  isDisplayCommand,
  simulatedCameras,
  simulatedDisplays,
  simulatedReachability,
  simulatedServerMonitoring,
  simulatedStill,
  simulatedVideoEvents,
  VIDEO_EVENT_LABELS,
  type DisplayCommandResult,
  type DisplayConfig,
  type DisplayScreen,
  type InstanceReachability,
  type MonitoringSourceStatus,
  type MonitoringStatus,
  type ServerMonitoring,
  type VideoCamera,
  type VideoConfig,
  type VideoEvent,
  type VideoEventLabel,
  type VideoSnapshot,
  FRIGATE_CAMERA_RE,
  FRIGATE_ERROR_TEXT,
  SCREENTINKER_DEVICE_RE,
  SCREENTINKER_ERROR_TEXT,
} from '@cmx/contracts';
import { randomUUID } from 'node:crypto';
import { actorOf, type AppDeps } from '../app';
import { audit } from '../audit';
import { getRecord, requirePerm } from '../engine/repo';
import { instances, servers } from '../entities';
import type { Router } from '../http/http';
import { FRESH_SQL } from '../monitoring/poller';
import { FrigateFailure, frigateClient } from '../video/frigate';
import { ScreenTinkerFailure, screenTinkerClient } from '../display/screentinker';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuid = (id: string | undefined, what: string) => {
  if (!id || !UUID_RE.test(id)) throw new ApiError('not_found', `${what} nicht gefunden.`);
  return id.toLowerCase();
};

export function registerIntegrationRoutes(r: Router, { db, config }: AppDeps): void {
  const simulate = config.env !== 'production';

  /* ------------------------------------------------------------------ G32 Überwachung (Phase 6: Beszel, Uptime Kuma) */
  const mon = config.monitoring;
  const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
  const n = (v: unknown) => (v == null ? null : Number(v));
  r.get('/api/v1/monitoring/servers/:id', async (req): Promise<ServerMonitoring> => {
    const s = await getRecord(db, servers as never, uuid(req.params.id, 'Server'), actorOf(req));
    if (!mon.beszel) {
      const sim = simulatedServerMonitoring(s as never);
      return simulate ? sim : { ...sim, simulated: false, matched: false, cpuPercent: null, ramPercent: null, diskPercent: null, uptimeSeconds: null, reportedAt: null };
    }
    const row = (await db.query(`SELECT * FROM monitoring_server WHERE server_id = $1 AND ${FRESH_SQL}`, [(s as { id: string }).id])).rows[0];
    return { source: 'beszel', simulated: false, connected: true, matched: !!row, cpuPercent: n(row?.cpu_percent), ramPercent: n(row?.ram_percent), diskPercent: n(row?.disk_percent), uptimeSeconds: n(row?.uptime_seconds), reportedAt: iso(row?.reported_at) };
  });
  r.get('/api/v1/monitoring/instances/:id', async (req): Promise<InstanceReachability> => {
    const i = await getRecord(db, instances as never, uuid(req.params.id, 'Instanz'), actorOf(req));
    if (!mon.uptimeKuma) {
      const sim = simulatedReachability(i as never);
      return simulate ? sim : { ...sim, simulated: false, matched: false, state: 'unknown', responseMs: null, uptimePercent24h: null, checkedAt: null };
    }
    const row = (await db.query(`SELECT * FROM monitoring_instance WHERE instance_id = $1 AND ${FRESH_SQL}`, [(i as { id: string }).id])).rows[0];
    return { source: 'uptime-kuma', simulated: false, connected: true, matched: !!row, state: row?.state ?? 'unknown', responseMs: n(row?.response_ms), uptimePercent24h: null, checkedAt: iso(row?.checked_at) };
  });
  r.get('/api/v1/monitoring/status', async (req): Promise<MonitoringStatus> => {
    const actor = actorOf(req);
    if (!['servers.read', 'instances.read'].some((p) => actor.user.permissions.includes(p as never))) requirePerm(actor, 'servers.read');
    const rows = (await db.query('SELECT * FROM monitoring_source')).rows as Record<string, unknown>[];
    const src = (key: 'beszel' | 'uptime-kuma', url: string | undefined): MonitoringSourceStatus => {
      const r0 = rows.find((x) => x.source === key);
      return { configured: !!url, endpoint: url ?? '', lastRunAt: iso(r0?.last_run_at), lastOkAt: iso(r0?.last_ok_at), errorCode: url ? ((r0?.error_code as string | null) ?? null) : null, matched: Number(r0?.matched ?? 0), total: Number(r0?.total ?? 0) };
    };
    return { beszel: src('beszel', mon.beszel?.url), uptimeKuma: src('uptime-kuma', mon.uptimeKuma?.url), simulated: simulate && (!mon.beszel || !mon.uptimeKuma) };
  });

  /* ------------------------------------------------------------------ G04 Video (Frigate) */
  const fr = config.frigate ? frigateClient(config.frigate) : null;
  const simVideo = simulate && !fr;
  /** Frigate-Fehler → feste Meldung (nie Texte des fremden Dienstes) */
  const live = async <T>(f: () => Promise<T>): Promise<T> => {
    try {
      return await f();
    } catch (e) {
      if (e instanceof FrigateFailure) throw new ApiError('unavailable', FRIGATE_ERROR_TEXT[e.code]);
      throw e;
    }
  };
  r.get('/api/v1/video/config', async (req): Promise<VideoConfig> => {
    requirePerm(actorOf(req), 'settings.manage');
    return { configured: !!fr, simulated: simVideo, frigateUrl: fr ? config.frigate!.publicUrl : '' };
  });
  r.get('/api/v1/video/cameras', async (req): Promise<VideoCamera[]> => {
    const actor = actorOf(req);
    requirePerm(actor, 'settings.manage');
    await audit(db, actor, 'video', 'cameras', 'export', `Kameraübersicht abgerufen${simVideo ? ' (simuliert)' : ''}`);
    if (fr) return live(() => fr.cameras());
    return simVideo ? simulatedCameras(new Date()) : [];
  });
  r.get('/api/v1/video/cameras/:id/snapshot', async (req): Promise<VideoSnapshot> => {
    requirePerm(actorOf(req), 'settings.manage');
    const id = req.params.id ?? '';
    if (fr) {
      const cam = await live(() => fr.camera(id));
      if (!cam) throw new ApiError('not_found', 'Kamera nicht gefunden.');
      return live(() => fr.snapshot(cam.name));
    }
    const c = simVideo && FRIGATE_CAMERA_RE.test(id) ? simulatedCameras(new Date()).find((x) => x.id === id) : undefined;
    if (!c) throw new ApiError('not_found', 'Kamera nicht gefunden.');
    const at = new Date();
    return { cameraId: c.id, at: at.toISOString(), image: simulatedStill(c.label, at, c.state === 'offline', c.id) };
  });
  r.get('/api/v1/video/events', async (req): Promise<VideoEvent[]> => {
    const actor = actorOf(req);
    requirePerm(actor, 'settings.manage');
    const cameraId = req.query.get('cameraId') ?? '';
    const label = req.query.get('label') ?? '';
    if ((cameraId && !FRIGATE_CAMERA_RE.test(cameraId)) || (label && !(VIDEO_EVENT_LABELS as readonly string[]).includes(label))) throw new ApiError('validation', 'Ungültiger Filter.');
    await audit(db, actor, 'video', 'events', 'export', `Aufnahmen abgerufen${simVideo ? ' (simuliert)' : ''}`);
    if (fr) {
      if (cameraId && !(await live(() => fr.camera(cameraId)))) throw new ApiError('validation', 'Ungültiger Filter.');
      return live(() => fr.events({ camera: cameraId || undefined, group: (label || undefined) as VideoEventLabel | undefined }));
    }
    return simVideo ? simulatedVideoEvents(new Date()).filter((e) => (!cameraId || e.cameraId === cameraId) && (!label || e.label === label)) : [];
  });

  /* ------------------------------------------------------------------ G08 Display (ScreenTinker) */
  const st = config.screenTinker ? screenTinkerClient(config.screenTinker) : null;
  const simDisplay = simulate && !st;
  const stLive = async <T>(f: () => Promise<T>): Promise<T> => {
    try {
      return await f();
    } catch (e) {
      if (e instanceof ScreenTinkerFailure) throw new ApiError('unavailable', SCREENTINKER_ERROR_TEXT[e.code]);
      throw e;
    }
  };
  // Simulation: Zustand „Bildschirm ein/aus“ je Prozess
  const screenOn = new Map<string, boolean>();
  const screens = async (): Promise<DisplayScreen[]> => {
    if (st) return stLive(() => st.screens());
    return simDisplay ? simulatedDisplays(new Date()).map((d) => ({ ...d, screenOn: screenOn.get(d.id) ?? d.screenOn })) : [];
  };
  const mark = simDisplay ? ' (simuliert)' : '';
  r.get('/api/v1/displays/config', async (req): Promise<DisplayConfig> => {
    requirePerm(actorOf(req), 'settings.manage');
    return { configured: !!st, simulated: simDisplay, screenTinkerUrl: st ? config.screenTinker!.publicUrl : '' };
  });
  r.get('/api/v1/displays', async (req): Promise<DisplayScreen[]> => {
    const actor = actorOf(req);
    requirePerm(actor, 'settings.manage');
    const list = await screens();
    // offline → Benachrichtigung (einmal je Gerät und Benutzer, solange ungelesen)
    for (const d of list.filter((x) => !x.online)) {
      const title = `Bildschirm offline: ${d.name}`.slice(0, 200);
      if ((await db.query('SELECT 1 FROM notification WHERE user_id = $1 AND title = $2 AND read_at IS NULL LIMIT 1', [actor.user.id, title])).rowCount) continue;
      const seen = d.lastSeenAt ? new Date(d.lastSeenAt).toLocaleString('de-CH', { timeZone: 'Europe/Zurich' }) : 'nie';
      await db.query('INSERT INTO notification (id, user_id, title, body, href) VALUES ($1, $2, $3, $4, $5)', [randomUUID(), actor.user.id, title, `${d.location ? `${d.location} – ` : ''}zuletzt gesehen ${seen}${mark}`.slice(0, 500), '#/displays?module=display']);
    }
    return list;
  });
  r.post('/api/v1/displays/:id/command', async (req): Promise<DisplayCommandResult> => {
    const actor = actorOf(req);
    requirePerm(actor, 'settings.manage');
    const body = (await req.body()) as { command?: unknown } | null;
    const command = body?.command;
    if (!isDisplayCommand(command)) throw new ApiError('validation', 'Unbekannter Befehl.');
    const id = req.params.id ?? '';
    // nur Bildschirme, die die Quelle selbst führt (Kennung nie ungeprüft weitergeben)
    const d = SCREENTINKER_DEVICE_RE.test(id) ? (await screens()).find((x) => x.id === id) : undefined;
    if (!d) throw new ApiError('not_found', 'Bildschirm nicht gefunden.');
    if (!d.online) throw new ApiError('conflict', `„${d.name}“ ist offline – der Befehl kann nicht zugestellt werden.`);
    if (st) {
      const delivery = await stLive(() => st.command(d.id, command));
      if (delivery === 'offline') throw new ApiError('conflict', `„${d.name}“ ist offline – der Befehl kann nicht zugestellt werden.`);
      await audit(db, actor, 'display', d.id, 'update', `${DISPLAY_COMMAND_TEXT[command]}: ${d.name}${delivery === 'queued' ? ' (in Warteschlange)' : ''}`);
      return { screen: d, delivery };
    }
    if (command !== 'reload') screenOn.set(d.id, command === 'screen_on');
    await audit(db, actor, 'display', d.id, 'update', `${DISPLAY_COMMAND_TEXT[command]}: ${d.name} (simuliert)`);
    return { screen: { ...d, screenOn: screenOn.get(d.id) ?? d.screenOn }, delivery: 'simulated' };
  });
}
