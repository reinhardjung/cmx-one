/**
 * Phase 6 (G04): Anbindung an Frigate – ausschliesslich lesend. Ziel und Zugangsdaten stammen nur aus der
 * Installationskonfiguration (CMX_FRIGATE_*), nie aus dem Browser. Kameranamen und Ereigniskennungen werden geprüft,
 * bevor sie in eine Adresse gelangen; Kameras nur, wenn Frigate sie in seiner Konfiguration führt.
 * Kein Videostrom durch CMX: nur Standbilder (latest.jpg) und Vorschaubilder der Ereignisse.
 * Jede Abfrage mit Zeitgrenze, ohne Weiterleitungen und mit begrenzter Antwortgrösse; Fehler nur als feste Codes.
 */
import {
  FRIGATE_CAMERA_RE,
  FRIGATE_EVENT_RE,
  FRIGATE_LABEL_GROUPS,
  frigateCameraLabel,
  frigateLabelGroup,
  type FrigateError,
  type VideoCamera,
  type VideoEvent,
  type VideoEventLabel,
  type VideoSnapshot,
} from '@cmx/contracts';
import type { FrigateConfig } from '../config';

export class FrigateFailure extends Error {
  constructor(readonly code: FrigateError) {
    super(code);
  }
}

/** Testersatz */
export const frigateHooks: { fetch?: typeof fetch } = {};
const TIMEOUT_MS = 10_000;
const MAX_JSON = 8 * 1024 * 1024;
const MAX_IMAGE = 3 * 1024 * 1024;
const CONFIG_TTL_MS = 30_000;
const EVENT_LIMIT = 50;
const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

interface CameraConfig {
  name: string;
  label: string;
  enabled: boolean;
  detect: boolean;
}

export class FrigateClient {
  private token: string | null = null;
  /** laufende Anmeldung (gleichzeitige Abfragen melden sich nur einmal an) */
  private pending: Promise<void> | null = null;
  private cams: { at: number; list: CameraConfig[] } | null = null;
  private thumbs = new Map<string, string>();

  constructor(private readonly c: FrigateConfig) {}

  private async raw(path: string, init: RequestInit = {}): Promise<Response> {
    try {
      return await (frigateHooks.fetch ?? fetch)(`${this.c.url}${path}`, {
        ...init,
        redirect: 'manual',
        headers: { 'User-Agent': 'CMX-One', ...(this.token ? { Cookie: `frigate_token=${this.token}` } : {}), ...(init.headers as Record<string, string> | undefined) },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (e) {
      throw new FrigateFailure((e as Error).name === 'TimeoutError' ? 'timeout' : 'unreachable');
    }
  }

  /** Anmeldung (eingebaute Authentifizierung ab Frigate 0.14): Token aus dem Cookie frigate_token */
  private login(): Promise<void> {
    this.pending ??= this.doLogin().finally(() => (this.pending = null));
    return this.pending;
  }
  private async doLogin(): Promise<void> {
    if (!this.c.login) return;
    this.token = null;
    const res = await this.raw('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ user: this.c.login.user, password: this.c.login.password }) });
    await res.arrayBuffer().catch(() => undefined);
    if (res.status === 401 || res.status === 403 || res.status === 400) throw new FrigateFailure('denied');
    if (res.status < 200 || res.status >= 300) throw new FrigateFailure('http_error');
    const cookie = res.headers.getSetCookie().find((x) => x.startsWith('frigate_token='));
    const token = cookie?.slice('frigate_token='.length).split(';')[0] ?? '';
    if (!/^[A-Za-z0-9._-]{10,4096}$/.test(token)) throw new FrigateFailure('invalid_response');
    this.token = token;
  }

  /** Anfrage mit Anmeldung; abgelaufenes Token → einmal neu anmelden */
  private async get(path: string, max: number): Promise<{ body: Buffer; type: string }> {
    if (this.c.login && !this.token) await this.login();
    const used = this.token;
    let res = await this.raw(path);
    if ((res.status === 401 || res.status === 403) && this.c.login) {
      await res.arrayBuffer().catch(() => undefined);
      // nur neu anmelden, wenn nicht inzwischen eine andere Abfrage das Token erneuert hat
      if (this.token === used) await this.login();
      res = await this.raw(path);
    }
    if (res.status === 401 || res.status === 403) throw new FrigateFailure('denied');
    if (res.status < 200 || res.status >= 300) {
      await res.arrayBuffer().catch(() => undefined);
      throw new FrigateFailure('http_error');
    }
    if (Number(res.headers.get('content-length') ?? 0) > max) throw new FrigateFailure('invalid_response');
    const body = Buffer.from(await res.arrayBuffer());
    if (body.length > max) throw new FrigateFailure('invalid_response');
    return { body, type: (res.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase() };
  }
  private async json(path: string): Promise<unknown> {
    const r = await this.get(path, MAX_JSON);
    try {
      return JSON.parse(r.body.toString('utf8'));
    } catch {
      throw new FrigateFailure('invalid_response');
    }
  }
  private async image(path: string): Promise<string> {
    const r = await this.get(path, MAX_IMAGE);
    if (!IMAGE_TYPES.has(r.type) || !r.body.length) throw new FrigateFailure('invalid_response');
    return `data:${r.type};base64,${r.body.toString('base64')}`;
  }

  /** Kameras aus /api/config (zwischengespeichert, 30 Sekunden; fresh = Dienstprüfung) */
  async cameraConfig(fresh = false): Promise<CameraConfig[]> {
    if (!fresh && this.cams && Date.now() - this.cams.at < CONFIG_TTL_MS) return this.cams.list;
    const cfg = (await this.json('/api/config')) as { cameras?: unknown };
    if (!cfg || typeof cfg !== 'object' || !cfg.cameras || typeof cfg.cameras !== 'object') throw new FrigateFailure('invalid_response');
    const list = Object.entries(cfg.cameras as Record<string, unknown>)
      .filter(([name]) => FRIGATE_CAMERA_RE.test(name))
      .slice(0, 200)
      .map(([name, v]): CameraConfig => {
        const c = (v ?? {}) as { enabled?: unknown; detect?: { enabled?: unknown }; friendly_name?: unknown; ui?: { order?: unknown } };
        const friendly = typeof c.friendly_name === 'string' && c.friendly_name.trim() ? c.friendly_name.trim().slice(0, 100) : '';
        return { name, label: friendly || frigateCameraLabel(name), enabled: c.enabled !== false, detect: c.detect?.enabled !== false };
      });
    this.cams = { at: Date.now(), list };
    return list;
  }

  /** Kamera nur, wenn Frigate sie führt (Name geprüft) */
  async camera(name: string): Promise<CameraConfig | null> {
    if (!FRIGATE_CAMERA_RE.test(name)) return null;
    return (await this.cameraConfig()).find((c) => c.name === name) ?? null;
  }

  /** Ereignisse (neueste zuerst), Klassen in CMX-Gruppen */
  private async rawEvents(f: { camera?: string; group?: VideoEventLabel; limit: number }): Promise<{ id: string; camera: string; label: string; start: number; end: number | null; thumb: string | null }[]> {
    const q = new URLSearchParams({ limit: String(f.limit), include_thumbnails: '1' });
    if (f.camera) q.set('camera', f.camera);
    if (f.group && f.group !== 'Sonstiges') q.set('labels', FRIGATE_LABEL_GROUPS[f.group].join(','));
    const list = await this.json(`/api/events?${q.toString()}`);
    if (!Array.isArray(list)) throw new FrigateFailure('invalid_response');
    return list.slice(0, 500).flatMap((x) => {
      const e = (x ?? {}) as { id?: unknown; camera?: unknown; label?: unknown; start_time?: unknown; end_time?: unknown; thumbnail?: unknown };
      if (typeof e.id !== 'string' || !FRIGATE_EVENT_RE.test(e.id) || typeof e.camera !== 'string' || typeof e.label !== 'string' || typeof e.start_time !== 'number') return [];
      const thumb = typeof e.thumbnail === 'string' && /^[A-Za-z0-9+/=]{20,}$/.test(e.thumbnail) && e.thumbnail.length < MAX_IMAGE * 1.4 ? `data:image/jpeg;base64,${e.thumbnail}` : null;
      return [{ id: e.id, camera: e.camera, label: e.label, start: e.start_time, end: typeof e.end_time === 'number' ? e.end_time : null, thumb }];
    });
  }

  /** Kameras mit Zustand (Bilder je Sekunde aus /api/stats) und letzter Erkennung */
  async cameras(): Promise<VideoCamera[]> {
    const [cfg, stats, events] = await Promise.all([this.cameraConfig(), this.json('/api/stats'), this.rawEvents({ limit: 100 })]);
    const s = ((stats as { cameras?: unknown })?.cameras ?? {}) as Record<string, { camera_fps?: unknown; detection_enabled?: unknown }>;
    return cfg.map((c) => {
      const st = s[c.name];
      const fps = typeof st?.camera_fps === 'number' ? st.camera_fps : 0;
      const detect = st && st.detection_enabled !== undefined ? !!st.detection_enabled : c.detect;
      const last = events.find((e) => e.camera === c.name);
      return {
        id: c.name,
        name: c.name,
        label: c.label,
        state: c.enabled && fps > 0 ? 'online' : 'offline',
        detect,
        lastDetectionAt: last ? new Date(last.start * 1000).toISOString() : null,
        lastDetectionLabel: last ? frigateLabelGroup(last.label) : null,
      };
    });
  }

  async snapshot(name: string): Promise<VideoSnapshot> {
    const image = await this.image(`/api/${encodeURIComponent(name)}/latest.jpg?h=360`);
    return { cameraId: name, at: new Date().toISOString(), image };
  }

  async events(f: { camera?: string; group?: VideoEventLabel }, now = Date.now()): Promise<VideoEvent[]> {
    const raw = await this.rawEvents({ ...f, limit: f.group === 'Sonstiges' ? 200 : EVENT_LIMIT });
    const list = raw.filter((e) => !f.group || frigateLabelGroup(e.label) === f.group).slice(0, EVENT_LIMIT);
    // Vorschaubilder: eingebettet (bis 0.13) oder einzeln (ab 0.14), höchstens sechs gleichzeitig, zwischengespeichert
    const thumbs = new Map<string, string>();
    let next = 0;
    const worker = async () => {
      while (next < list.length) {
        const e = list[next++]!;
        const cached = e.thumb ?? this.thumbs.get(e.id);
        if (cached) {
          thumbs.set(e.id, cached);
          continue;
        }
        try {
          const t = await this.image(`/api/events/${encodeURIComponent(e.id)}/thumbnail.jpg`);
          this.thumbs.set(e.id, t);
          if (this.thumbs.size > 500) this.thumbs.delete(this.thumbs.keys().next().value!);
          thumbs.set(e.id, t);
        } catch (err) {
          if (err instanceof FrigateFailure && (err.code === 'unreachable' || err.code === 'timeout' || err.code === 'denied')) throw err;
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(6, list.length) }, worker));
    return list.map((e) => ({
      id: e.id,
      cameraId: e.camera,
      label: frigateLabelGroup(e.label),
      startedAt: new Date(e.start * 1000).toISOString(),
      durationSeconds: Math.max(0, Math.round((e.end ?? now / 1000) - e.start)),
      thumbnail: thumbs.get(e.id) ?? '',
    }));
  }
}

/** Ein Client je Konfiguration (Token und Zwischenspeicher bleiben erhalten) */
const clients = new WeakMap<FrigateConfig, FrigateClient>();
export const frigateClient = (c: FrigateConfig) => {
  let x = clients.get(c);
  if (!x) clients.set(c, (x = new FrigateClient(c)));
  return x;
};
