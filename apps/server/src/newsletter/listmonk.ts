/**
 * Newsletter (16.12.2026, Regel 60): Anbindung an Listmonk (v6, API-Benutzer, „Authorization: token user:token“).
 * Lesend: Listen, Kampagnen, Abonnenten. Schreibend ausschliesslich Abonnent anlegen und Listen eines Abonnenten
 * hinzufügen/entfernen – nie „bestätigt“ setzen, nie eine Abmeldung oder Sperre aufheben.
 * Jede Abfrage mit Zeitgrenze, ohne Weiterleitungen, mit begrenzter Antwortgrösse.
 */
import type { NewsletterCampaign, NewsletterList, NewsletterSubscriberStatus, NewsletterSubscriptionStatus } from '@cmx/contracts';
import type { ListmonkConfig } from '../config';

export class ListmonkFailure extends Error {
  constructor(readonly code: 'unreachable' | 'timeout' | 'denied' | 'http_error' | 'invalid_response') {
    super(code);
  }
}
export const LISTMONK_ERROR_TEXT: Record<ListmonkFailure['code'], string> = {
  unreachable: 'Listmonk ist nicht erreichbar.',
  timeout: 'Listmonk antwortet nicht rechtzeitig.',
  denied: 'Listmonk lehnt den Zugang von CMX ab (API-Benutzer prüfen).',
  http_error: 'Listmonk meldet einen Fehler.',
  invalid_response: 'Unerwartete Antwort von Listmonk.',
};

/** Testersatz */
export const listmonkHooks: { fetch?: typeof fetch } = {};
const TIMEOUT_MS = 10_000;
const MAX_BYTES = 8 * 1024 * 1024;

type Row = Record<string, unknown>;
const str = (v: unknown, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const SUB_STATUS: NewsletterSubscriptionStatus[] = ['unconfirmed', 'confirmed', 'unsubscribed'];
const STATUS: NewsletterSubscriberStatus[] = ['enabled', 'disabled', 'blocklisted'];

export interface ListmonkSubscriber {
  id: number;
  email: string;
  name: string;
  status: NewsletterSubscriberStatus;
  lists: { id: number; name: string; status: NewsletterSubscriptionStatus }[];
}

/** E-Mail für einen SQL-Ausdruck der Listmonk-Suche (nur geprüfte Adressen; Hochkomma verdoppelt) */
export const sqlEmail = (email: string) => `subscribers.email = '${email.toLowerCase().replace(/'/g, "''")}'`;

export class ListmonkClient {
  constructor(private readonly c: ListmonkConfig) {}

  private async request(method: 'GET' | 'POST' | 'PUT', path: string, body?: unknown): Promise<unknown> {
    let res: Response;
    try {
      res = await (listmonkHooks.fetch ?? fetch)(`${this.c.url}/api${path}`, {
        method,
        redirect: 'manual',
        headers: { Authorization: `token ${this.c.user}:${this.c.token}`, Accept: 'application/json', 'User-Agent': 'CMX-One', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (e) {
      throw new ListmonkFailure((e as Error).name === 'TimeoutError' ? 'timeout' : 'unreachable');
    }
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > MAX_BYTES) throw new ListmonkFailure('invalid_response');
    if (res.status === 401 || res.status === 403) throw new ListmonkFailure('denied');
    if (res.status < 200 || res.status >= 300) throw new ListmonkFailure('http_error');
    try {
      const j = JSON.parse(buf.toString('utf8')) as Row;
      return j.data;
    } catch {
      throw new ListmonkFailure('invalid_response');
    }
  }
  private async results(path: string): Promise<{ results: Row[]; total: number }> {
    const d = (await this.request('GET', path)) as Row | null;
    if (!d || !Array.isArray(d.results)) throw new ListmonkFailure('invalid_response');
    return { results: d.results as Row[], total: num(d.total) };
  }

  async lists(): Promise<NewsletterList[]> {
    const { results } = await this.results('/lists?per_page=all&status=active');
    return results.map((l) => ({
      id: num(l.id),
      name: str(l.name),
      optin: l.optin === 'double' ? 'double' : 'single',
      type: l.type === 'public' ? 'public' : 'private',
      subscriberCount: num(l.subscriber_count),
    }));
  }

  async campaigns(limit = 10): Promise<NewsletterCampaign[]> {
    const { results } = await this.results(`/campaigns?per_page=${limit}&order_by=created_at&order=DESC`);
    return results.map((c) => ({
      id: num(c.id),
      name: str(c.name),
      status: str(c.status, 20),
      sent: num(c.sent),
      views: num(c.views),
      clicks: num(c.clicks),
      at: str(c.started_at, 40) || str(c.send_at, 40) || null,
    }));
  }

  /** Anzahl Abonnenten (gesamt, gesperrt) und abgemeldete Abonnements */
  async counts(): Promise<{ subscribers: number; blocklisted: number; unsubscribed: number }> {
    const [all, blocked, unsub] = await Promise.all([
      this.results('/subscribers?per_page=1'),
      this.results(`/subscribers?per_page=1&query=${encodeURIComponent("subscribers.status = 'blocklisted'")}`),
      this.results('/subscribers?per_page=1&subscription_status=unsubscribed'),
    ]);
    return { subscribers: all.total, blocklisted: blocked.total, unsubscribed: unsub.total };
  }

  async byEmail(email: string): Promise<ListmonkSubscriber | null> {
    const { results } = await this.results(`/subscribers?per_page=1&query=${encodeURIComponent(sqlEmail(email))}`);
    const s = results[0];
    return s ? toSubscriber(s) : null;
  }

  /** neu anlegen: Listen „Bestätigung offen“ (Listmonk schickt bei Double-Opt-in die Bestätigungsmail) */
  async create(email: string, name: string, listIds: number[], attribs: Record<string, string>): Promise<ListmonkSubscriber> {
    const d = await this.request('POST', '/subscribers', { email, name, status: 'enabled', lists: listIds, attribs, preconfirm_subscriptions: false });
    if (!d || typeof d !== 'object') throw new ListmonkFailure('invalid_response');
    return toSubscriber(d as Row);
  }

  async addLists(id: number, listIds: number[]): Promise<void> {
    if (listIds.length) await this.request('PUT', '/subscribers/lists', { ids: [id], action: 'add', target_list_ids: listIds, status: 'unconfirmed' });
  }
  async removeLists(id: number, listIds: number[]): Promise<void> {
    if (listIds.length) await this.request('PUT', '/subscribers/lists', { ids: [id], action: 'remove', target_list_ids: listIds });
  }
}

function toSubscriber(s: Row): ListmonkSubscriber {
  const lists = Array.isArray(s.lists) ? (s.lists as Row[]) : [];
  return {
    id: num(s.id),
    email: str(s.email, 320),
    name: str(s.name),
    status: STATUS.includes(s.status as NewsletterSubscriberStatus) ? (s.status as NewsletterSubscriberStatus) : 'enabled',
    lists: lists.map((l) => ({
      id: num(l.id),
      name: str(l.name),
      status: SUB_STATUS.includes(l.subscription_status as NewsletterSubscriptionStatus) ? (l.subscription_status as NewsletterSubscriptionStatus) : 'unconfirmed',
    })),
  };
}

export const listmonkClient = (c: ListmonkConfig) => new ListmonkClient(c);

/**
 * Listen eines Abonnenten auf die gewünschte Auswahl bringen. Abgemeldete Listen bleiben abgemeldet (kein erneutes
 * Anmelden), gesperrte Abonnenten erhalten keine neuen Listen.
 */
export function planLists(current: ListmonkSubscriber['lists'], wanted: number[]): { add: number[]; remove: number[]; blockedByUnsubscribe: number[] } {
  const have = new Map(current.map((l) => [l.id, l.status]));
  const add = wanted.filter((id) => !have.has(id));
  const remove = current.filter((l) => l.status !== 'unsubscribed' && !wanted.includes(l.id)).map((l) => l.id);
  const blockedByUnsubscribe = wanted.filter((id) => have.get(id) === 'unsubscribed');
  return { add, remove, blockedByUnsubscribe };
}
