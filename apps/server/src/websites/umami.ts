/**
 * Besucherstatistik (Regel 153, Reiny 28.12.2026): Anbindung an Umami. CMX legt je Website einen Eintrag an und liest
 * die Zahlen eines Zeitraums. Jede Abfrage mit Zeitgrenze, ohne Weiterleitungen, mit begrenzter Antwortgrösse.
 */
import type { WebsiteStatsNumbers } from '@cmx/contracts';
import type { UmamiConfig } from '../config';

export class UmamiFailure extends Error {
  constructor(readonly code: 'unreachable' | 'denied' | 'http_error' | 'invalid_response') {
    super(code);
  }
}
export const UMAMI_ERROR_TEXT: Record<UmamiFailure['code'], string> = {
  unreachable: 'Umami ist nicht erreichbar.',
  denied: 'Umami lehnt den Zugang von CMX ab.',
  http_error: 'Umami meldet einen Fehler.',
  invalid_response: 'Unerwartete Antwort von Umami.',
};
export const umamiErrorText = (e: unknown) => UMAMI_ERROR_TEXT[e instanceof UmamiFailure ? e.code : 'http_error'];

/** Testersatz */
export const umamiHooks: { fetch?: typeof fetch } = {};
const TIMEOUT_MS = 10_000;
const MAX_BYTES = 1024 * 1024;
const ID_RE = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const TOP = 5;
const count = (v: unknown): number => {
  const n = typeof v === 'string' ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) throw new UmamiFailure('invalid_response');
  return Math.round(n);
};

export class UmamiClient {
  constructor(private readonly c: UmamiConfig) {}

  private async request(method: 'GET' | 'POST', path: string, body?: unknown): Promise<unknown> {
    let res: Response;
    let text: string;
    try {
      res = await (umamiHooks.fetch ?? fetch)(`${this.c.url}/api${path}`, {
        method,
        headers: { Authorization: `Bearer ${this.c.apiKey}`, Accept: 'application/json', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
        body: body === undefined ? undefined : JSON.stringify(body),
        redirect: 'error',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      text = await res.text();
    } catch {
      throw new UmamiFailure('unreachable');
    }
    // eine unbekannte Website beantwortet Umami wie einen falschen Schlüssel mit 401
    if (res.status === 401 || res.status === 403) throw new UmamiFailure('denied');
    if (!res.ok) throw new UmamiFailure('http_error');
    if (text.length > MAX_BYTES) throw new UmamiFailure('invalid_response');
    try {
      return JSON.parse(text);
    } catch {
      throw new UmamiFailure('invalid_response');
    }
  }

  async createWebsite(name: string, domain: string): Promise<string> {
    const r = (await this.request('POST', '/websites', { name: name.slice(0, 100), domain })) as { id?: unknown } | null;
    if (typeof r?.id !== 'string' || !ID_RE.test(r.id)) throw new UmamiFailure('invalid_response');
    return r.id;
  }

  /** gibt es den Eintrag noch? (nach einer Neuinstallation von Umami nicht mehr) */
  async hasWebsite(id: string): Promise<boolean> {
    try {
      await this.request('GET', `/websites/${id}`);
      return true;
    } catch (e) {
      if (e instanceof UmamiFailure && e.code === 'denied') return false;
      throw e;
    }
  }

  /** Zahlen von `from` bis vor `to`; Seiten und Herkunft nach Anzahl Besucher */
  async numbers(id: string, from: Date, to: Date): Promise<WebsiteStatsNumbers> {
    const span = `startAt=${from.getTime()}&endAt=${to.getTime() - 1}`;
    const metric = (type: string) => this.request('GET', `/websites/${id}/metrics?${span}&type=${type}&limit=${TOP}`);
    const [stats, pages, sources] = await Promise.all([this.request('GET', `/websites/${id}/stats?${span}`), metric('path'), metric('domain')]);
    const list = (v: unknown) => {
      if (!Array.isArray(v)) throw new UmamiFailure('invalid_response');
      return v
        .filter((x): x is { x: string; y: unknown } => typeof x?.x === 'string' && x.x !== '')
        .slice(0, TOP)
        .map((x) => ({ name: x.x.slice(0, 300), visitors: count(x.y) }));
    };
    const s = stats as { visitors?: unknown; pageviews?: unknown } | null;
    return { visitors: count(s?.visitors), pageviews: count(s?.pageviews), pages: list(pages), sources: list(sources) };
  }
}
