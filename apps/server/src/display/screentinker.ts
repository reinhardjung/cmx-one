/**
 * Phase 6 (G08): Anbindung an ScreenTinker (öffentliche REST-API, ab 3.x, persönliches Token „st_…“).
 * Lesend: Bildschirme (/api/devices), Gruppen und Playlists für die Namen. Schreibend ausschliesslich die drei
 * rückgängig zu machenden Befehle refresh, screen_on, screen_off (Token-Stufe „write“) – kein Neustart, kein
 * Herunterfahren, keine Shell. Ziel und Token stammen nur aus der Installationskonfiguration (CMX_SCREENTINKER_*).
 * Jede Abfrage mit Zeitgrenze, ohne Weiterleitungen, mit begrenzter Antwortgrösse; Fehler nur als feste Codes.
 */
import { SCREENTINKER_COMMAND, SCREENTINKER_DEVICE_RE, type DisplayCommand, type DisplayDelivery, type DisplayScreen, type ScreenTinkerError } from '@cmx/contracts';
import type { ScreenTinkerConfig } from '../config';

export class ScreenTinkerFailure extends Error {
  constructor(readonly code: ScreenTinkerError) {
    super(code);
  }
}

/** Testersatz */
export const screenTinkerHooks: { fetch?: typeof fetch } = {};
const TIMEOUT_MS = 10_000;
const MAX_BYTES = 8 * 1024 * 1024;
const PAGE = 500;
const MAX_DEVICES = 2000;

type Row = Record<string, unknown>;
const str = (v: unknown, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const PLATFORM: Record<string, string> = { android: 'Android', web: 'Browser', tizen: 'Samsung Tizen', webos: 'LG webOS', brightsign: 'BrightSign', linux: 'Linux', windows: 'Windows', roku: 'Roku', vega: 'Fire TV', ios: 'iOS', macos: 'macOS', embedded: 'Eingebettet' };

export class ScreenTinkerClient {
  constructor(private readonly c: ScreenTinkerConfig) {}

  private async request(method: 'GET' | 'POST', path: string, body?: unknown): Promise<{ status: number; data: unknown }> {
    let res: Response;
    try {
      res = await (screenTinkerHooks.fetch ?? fetch)(`${this.c.url}/api${path}`, {
        method,
        redirect: 'manual',
        headers: { Authorization: `Bearer ${this.c.token}`, Accept: 'application/json', 'User-Agent': 'CMX-One', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (e) {
      throw new ScreenTinkerFailure((e as Error).name === 'TimeoutError' ? 'timeout' : 'unreachable');
    }
    if (Number(res.headers.get('content-length') ?? 0) > MAX_BYTES) throw new ScreenTinkerFailure('invalid_response');
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > MAX_BYTES) throw new ScreenTinkerFailure('invalid_response');
    let data: unknown = null;
    try {
      data = buf.length ? JSON.parse(buf.toString('utf8')) : null;
    } catch {
      if (res.status >= 200 && res.status < 300) throw new ScreenTinkerFailure('invalid_response');
    }
    return { status: res.status, data };
  }
  private async get(path: string): Promise<unknown> {
    const r = await this.request('GET', path);
    if (r.status === 401 || r.status === 403) throw new ScreenTinkerFailure('denied');
    if (r.status < 200 || r.status >= 300) throw new ScreenTinkerFailure('http_error');
    return r.data;
  }
  private async list(path: string): Promise<Row[]> {
    const d = await this.get(path);
    if (!Array.isArray(d)) throw new ScreenTinkerFailure('invalid_response');
    return d.filter((x): x is Row => !!x && typeof x === 'object');
  }

  /** Rohe Geräteliste (seitenweise) */
  async devices(): Promise<Row[]> {
    const out: Row[] = [];
    for (let offset = 0; offset < MAX_DEVICES; offset += PAGE) {
      const page = await this.list(`/devices?limit=${PAGE}&offset=${offset}`);
      out.push(...page);
      if (page.length < PAGE) break;
    }
    return out;
  }

  /** Bildschirme mit Gruppen- und Playlist-Namen */
  async screens(): Promise<DisplayScreen[]> {
    const [devices, groups, playlists] = await Promise.all([this.devices(), this.list('/groups'), this.list('/playlists')]);
    const groupName = new Map(groups.map((g) => [str(g.id), str(g.name, 100)]));
    const playlistName = new Map(playlists.map((p) => [str(p.id), str(p.name, 100)]));
    return devices.flatMap((d): DisplayScreen[] => {
      const id = str(d.id, 100);
      if (!SCREENTINKER_DEVICE_RE.test(id)) return [];
      const seen = num(d.last_heartbeat);
      const total = num(d.storage_total_mb);
      const free = num(d.storage_free_mb);
      const w = num(d.screen_width);
      const h = num(d.screen_height);
      const family = str(d.platform_family, 40).toLowerCase();
      const os = str(d.android_version, 40);
      const temp = num(d.temperature_c);
      return [
        {
          id,
          name: str(d.name, 200) || 'Unbenannt',
          location: str(d.location_label, 200),
          group: (Array.isArray(d.group_ids) ? d.group_ids : []).map((g) => groupName.get(str(g)) ?? '').filter(Boolean).join(', '),
          online: d.status === 'online',
          lastSeenAt: seen && seen > 0 ? new Date(seen * 1000).toISOString() : null,
          playlist: playlistName.get(str(d.playlist_id)) ?? '',
          screenOn: null,
          platform: [PLATFORM[family] ?? family, family === 'android' && os ? os : ''].filter(Boolean).join(' '),
          ipAddress: str(d.local_ip, 64) || str(d.ip_address, 64),
          resolution: w && h ? `${w}×${h}` : '',
          storageUsedPercent: total && total > 0 && free !== null ? Math.min(100, Math.max(0, Math.round(((total - free) / total) * 100))) : null,
          temperatureC: temp === null ? null : Math.round(temp),
          appVersion: str(d.app_version, 40),
        },
      ];
    });
  }

  /** Befehl an einen Bildschirm (nur refresh, screen_on, screen_off) */
  async command(id: string, command: DisplayCommand): Promise<Exclude<DisplayDelivery, 'simulated'> | 'offline'> {
    if (!SCREENTINKER_DEVICE_RE.test(id)) throw new ScreenTinkerFailure('http_error');
    const r = await this.request('POST', `/devices/${encodeURIComponent(id)}/command`, { type: SCREENTINKER_COMMAND[command] });
    if (r.status === 401) throw new ScreenTinkerFailure('denied');
    const code = (r.data as { code?: unknown } | null)?.code;
    if (r.status === 403) throw new ScreenTinkerFailure(typeof code === 'string' && code.startsWith('CORPORATE') ? 'refused' : 'scope');
    if (r.status === 400 && (r.data as { capability?: unknown } | null)?.capability) throw new ScreenTinkerFailure('unsupported');
    if (r.status < 200 || r.status >= 300) throw new ScreenTinkerFailure('http_error');
    const status = (r.data as { status?: unknown } | null)?.status;
    if (status === 'sent' || status === 'relayed') return 'sent';
    if (status === 'queued') return 'queued';
    if (status === 'offline') return 'offline';
    throw new ScreenTinkerFailure('invalid_response');
  }
}

const clients = new WeakMap<ScreenTinkerConfig, ScreenTinkerClient>();
export const screenTinkerClient = (c: ScreenTinkerConfig) => {
  let x = clients.get(c);
  if (!x) clients.set(c, (x = new ScreenTinkerClient(c)));
  return x;
};
