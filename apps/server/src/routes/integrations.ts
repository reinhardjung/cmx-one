/**
 * Welle 7: Adapter für Integrationen (Anbindung Phase 6, ADR-07). Bis dahin:
 * - G32 Überwachung: Werte simuliert aus den Stammdaten (Beszel bzw. Uptime Kuma), nur lesend, mit Zeilenrecht.
 * - G04 Video und G08 Display: Testdaten nur ausserhalb der Produktion; in Produktion ehrlich „nicht angebunden“
 *   (leere Listen). Nur Administration; Video-Zugriffe und Display-Befehle werden protokolliert.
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
  type DisplayConfig,
  type DisplayScreen,
  type InstanceReachability,
  type ServerMonitoring,
  type VideoCamera,
  type VideoConfig,
  type VideoEvent,
  type VideoSnapshot,
} from '@cmx/contracts';
import { randomUUID } from 'node:crypto';
import { actorOf, type AppDeps } from '../app';
import { audit } from '../audit';
import { getRecord, requirePerm } from '../engine/repo';
import { instances, servers } from '../entities';
import type { Router } from '../http/http';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG_RE = /^[a-z0-9-]{1,64}$/;
const uuid = (id: string | undefined, what: string) => {
  if (!id || !UUID_RE.test(id)) throw new ApiError('not_found', `${what} nicht gefunden.`);
  return id.toLowerCase();
};

export function registerIntegrationRoutes(r: Router, { db, config }: AppDeps): void {
  const simulate = config.env !== 'production';

  /* ------------------------------------------------------------------ G32 Überwachung */
  r.get('/api/v1/monitoring/servers/:id', async (req): Promise<ServerMonitoring> => {
    const s = await getRecord(db, servers as never, uuid(req.params.id, 'Server'), actorOf(req));
    return simulatedServerMonitoring(s as never);
  });
  r.get('/api/v1/monitoring/instances/:id', async (req): Promise<InstanceReachability> => {
    const i = await getRecord(db, instances as never, uuid(req.params.id, 'Instanz'), actorOf(req));
    return simulatedReachability(i as never);
  });

  /* ------------------------------------------------------------------ G04 Video (Frigate) */
  r.get('/api/v1/video/config', async (req): Promise<VideoConfig> => {
    requirePerm(actorOf(req), 'settings.manage');
    return { configured: false, simulated: simulate, frigateUrl: '' };
  });
  r.get('/api/v1/video/cameras', async (req): Promise<VideoCamera[]> => {
    const actor = actorOf(req);
    requirePerm(actor, 'settings.manage');
    await audit(db, actor, 'video', 'cameras', 'export', `Kameraübersicht abgerufen${simulate ? ' (simuliert)' : ''}`);
    return simulate ? simulatedCameras(new Date()) : [];
  });
  r.get('/api/v1/video/cameras/:id/snapshot', async (req): Promise<VideoSnapshot> => {
    requirePerm(actorOf(req), 'settings.manage');
    const id = req.params.id ?? '';
    const c = simulate && SLUG_RE.test(id) ? simulatedCameras(new Date()).find((x) => x.id === id) : undefined;
    if (!c) throw new ApiError('not_found', 'Kamera nicht gefunden.');
    const at = new Date();
    return { cameraId: c.id, at: at.toISOString(), image: simulatedStill(c.label, at, c.state === 'offline', c.id) };
  });
  r.get('/api/v1/video/events', async (req): Promise<VideoEvent[]> => {
    const actor = actorOf(req);
    requirePerm(actor, 'settings.manage');
    const cameraId = req.query.get('cameraId') ?? '';
    const label = req.query.get('label') ?? '';
    if ((cameraId && !SLUG_RE.test(cameraId)) || (label && !(VIDEO_EVENT_LABELS as readonly string[]).includes(label))) throw new ApiError('validation', 'Ungültiger Filter.');
    await audit(db, actor, 'video', 'events', 'export', `Aufnahmen abgerufen${simulate ? ' (simuliert)' : ''}`);
    return simulate ? simulatedVideoEvents(new Date()).filter((e) => (!cameraId || e.cameraId === cameraId) && (!label || e.label === label)) : [];
  });

  /* ------------------------------------------------------------------ G08 Display (ScreenTinker) */
  // Simulation: Zustand „Bildschirm ein/aus“ und bereits gemeldete Offline-Geräte je Prozess
  const screenOn = new Map<string, boolean>();
  const screens = (): DisplayScreen[] => (simulate ? simulatedDisplays(new Date()).map((d) => ({ ...d, screenOn: screenOn.get(d.id) ?? d.screenOn })) : []);
  r.get('/api/v1/displays/config', async (req): Promise<DisplayConfig> => {
    requirePerm(actorOf(req), 'settings.manage');
    return { configured: false, simulated: simulate, screenTinkerUrl: '' };
  });
  r.get('/api/v1/displays', async (req): Promise<DisplayScreen[]> => {
    const actor = actorOf(req);
    requirePerm(actor, 'settings.manage');
    const list = screens();
    // offline → Benachrichtigung (einmal je Gerät und Benutzer, solange ungelesen)
    for (const d of list.filter((x) => !x.online)) {
      const title = `Bildschirm offline: ${d.name}`.slice(0, 200);
      if ((await db.query('SELECT 1 FROM notification WHERE user_id = $1 AND title = $2 AND read_at IS NULL LIMIT 1', [actor.user.id, title])).rowCount) continue;
      const seen = d.lastSeenAt ? new Date(d.lastSeenAt).toLocaleString('de-CH', { timeZone: 'Europe/Zurich' }) : 'nie';
      await db.query('INSERT INTO notification (id, user_id, title, body, href) VALUES ($1, $2, $3, $4, $5)', [randomUUID(), actor.user.id, title, `${d.location} – zuletzt gesehen ${seen} (simuliert)`.slice(0, 500), '#/displays?module=display']);
    }
    return list;
  });
  r.post('/api/v1/displays/:id/command', async (req): Promise<DisplayScreen> => {
    const actor = actorOf(req);
    requirePerm(actor, 'settings.manage');
    const body = (await req.body()) as { command?: unknown } | null;
    const command = body?.command;
    if (!isDisplayCommand(command)) throw new ApiError('validation', 'Unbekannter Befehl.');
    const id = req.params.id ?? '';
    const d = SLUG_RE.test(id) ? screens().find((x) => x.id === id) : undefined;
    if (!d) throw new ApiError('not_found', 'Bildschirm nicht gefunden.');
    if (!d.online) throw new ApiError('conflict', `„${d.name}“ ist offline – der Befehl kann nicht zugestellt werden.`);
    if (command !== 'reload') screenOn.set(d.id, command === 'screen_on');
    await audit(db, actor, 'display', d.id, 'update', `${DISPLAY_COMMAND_TEXT[command]}: ${d.name} (simuliert)`);
    return { ...d, screenOn: screenOn.get(d.id) ?? d.screenOn };
  });
}
