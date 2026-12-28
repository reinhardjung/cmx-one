/**
 * Besucherstatistik (Regel 153, Reiny 28.12.2026): Anbindung an Umami. CMX legt je Website einen Eintrag an und liest
 * die Zahlen eines Zeitraums. Jede Abfrage mit Zeitgrenze, ohne Weiterleitungen, mit begrenzter Antwortgrösse.
 */
import type { VisitorSeriesPoint, WebsiteStatsDetail, WebsiteStatsNumbers } from '@cmx/contracts';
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
/** im Kuchen: vier Websites, dazu „Übrige“ und „Direkt“ */
const TOP_SOURCES = 4;
const count = (v: unknown): number => {
  const n = typeof v === 'string' ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) throw new UmamiFailure('invalid_response');
  return Math.round(n);
};

const spanOf = (from: Date, to: Date) => `startAt=${from.getTime()}&endAt=${to.getTime() - 1}`;
/** Liste aus Name und Anzahl; Einträge ohne Namen fallen weg */
const rows = (v: unknown, name = 'x', n = 'y'): { name: string; n: number }[] => {
  if (!Array.isArray(v)) throw new UmamiFailure('invalid_response');
  return (v as (Record<string, unknown> | null)[]).filter((x) => typeof x?.[name] === 'string' && x[name] !== '').map((x) => ({ name: (x![name] as string).slice(0, 300), n: count(x![n]) }));
};
const totals = (v: unknown) => {
  const s = v as { visitors?: unknown; pageviews?: unknown } | null;
  return { visitors: count(s?.visitors), pageviews: count(s?.pageviews) };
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
    const span = spanOf(from, to);
    const metric = (type: string) => this.request('GET', `/websites/${id}/metrics?${span}&type=${type}&limit=${TOP}`);
    const [stats, pages, sources] = await Promise.all([this.request('GET', `/websites/${id}/stats?${span}`), metric('path'), metric('domain')]);
    const list = (v: unknown) => rows(v).slice(0, TOP).map((x) => ({ name: x.name, visitors: x.n }));
    return { ...totals(stats), pages: list(pages), sources: list(sources) };
  }

  /** Besucher, Seitenaufrufe und Verlauf; `slots` = alle Tage bzw. Stunden des Zeitraums, damit keiner fehlt */
  async traffic(id: string, from: Date, to: Date, timezone: string, slots: string[]): Promise<{ visitors: number; pageviews: number; series: VisitorSeriesPoint[] }> {
    const span = spanOf(from, to);
    const hourly = !slots[0]?.includes('-');
    const [stats, v] = await Promise.all([this.request('GET', `/websites/${id}/stats?${span}`), this.request('GET', `/websites/${id}/pageviews?${span}&unit=${hourly ? 'hour' : 'day'}&timezone=${encodeURIComponent(timezone)}`)]);
    const by = (x: unknown) => {
      const m = new Map<string, number>();
      // Umami schreibt die Ortszeit als „2026-12-28T09:00:00Z“
      for (const r of rows(x)) m.set(hourly ? String(Number(r.name.slice(11, 13))) : r.name.slice(0, 10), r.n);
      return m;
    };
    const d = v as { pageviews?: unknown; sessions?: unknown } | null;
    const [views, visitors] = [by(d?.pageviews), by(d?.sessions)];
    return { ...totals(stats), series: slots.map((at) => ({ at, visitors: visitors.get(at) ?? 0, pageviews: views.get(at) ?? 0 })) };
  }

  /** alles für die Kachel einer Website */
  async detail(id: string, from: Date, to: Date, timezone: string, slots: string[]): Promise<WebsiteStatsDetail> {
    const span = spanOf(from, to);
    const metric = async (type: string, limit: number) => rows(await this.request('GET', `/websites/${id}/metrics?${span}&type=${type}&limit=${limit}`));
    const [traffic, pages, sources, events, links] = await Promise.all([
      this.traffic(id, from, to, timezone, slots),
      metric('path', TOP),
      metric('domain', 500),
      metric('event', 10),
      // Ziel des Klicks, siehe klicks.js in deploy/services/stats/site.caddy
      this.request('GET', `/websites/${id}/event-data/values?${span}&propertyName=link`),
    ]);
    const known = sources.reduce((s, x) => s + x.n, 0);
    const top = sources.slice(0, TOP_SOURCES);
    return {
      ...traffic,
      pages: pages.slice(0, TOP).map((x) => ({ name: x.name, visitors: x.n })),
      sources: top.map((x) => ({ name: x.name, visitors: x.n })),
      otherSources: known - top.reduce((s, x) => s + x.n, 0),
      direct: Math.max(0, traffic.visitors - known),
      links: rows(links, 'value', 'total').slice(0, 10).map((x) => ({ name: x.name, count: x.n })),
      events: events.slice(0, 10).map((x) => ({ name: x.name, count: x.n })),
    };
  }
}
