/**
 * Newsletter (16.12.2026, Regel 60): Anbindung an Listmonk (v6, API-Benutzer, „Authorization: token user:token“).
 * Lesend: Listen, Kampagnen, Abonnenten. Schreibend ausschliesslich Abonnent anlegen und Listen eines Abonnenten
 * hinzufügen/entfernen – nie „bestätigt“ setzen, nie eine Abmeldung oder Sperre aufheben. Gelöscht werden nur die
 * unveränderten Beispieldaten von Listmonk (samples.ts, Regel 143).
 * Jede Abfrage mit Zeitgrenze, ohne Weiterleitungen, mit begrenzter Antwortgrösse.
 */
import { isSesHost, type NewsletterSending } from '@cmx/contracts';
import type { NewsletterCampaign, NewsletterHistoryItem, NewsletterList, NewsletterSubscriberStatus, NewsletterSubscriptionStatus } from '@cmx/contracts';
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
  /** CMX-Kontakt, falls verknüpft (attribs.cmx_contact_id) */
  contactId: string | null;
  attribs: Record<string, unknown>;
  status: NewsletterSubscriberStatus;
  /** `at` = letzte An- oder Bestätigung dieses Abonnements */
  lists: { id: number; name: string; status: NewsletterSubscriptionStatus; at?: string }[];
}

/** E-Mail für einen SQL-Ausdruck der Listmonk-Suche (nur geprüfte Adressen; Hochkomma verdoppelt) */
export const sqlEmail = (email: string) => `subscribers.email = '${email.toLowerCase().replace(/'/g, "''")}'`;

/**
 * Name des Versandwegs, den CMX in Listmonk setzt (Listmonk stellt „email-“ voran). Daran erkennt ihn auch
 * deploy/services/newsletter/listmonk.py und lässt ihn stehen.
 */
const CMX_SMTP = 'cmx-absender';
const isCmxSmtp = (s: Row) => str(s.name).replace(/^email-/, '') === CMX_SMTP;
/** Listmonk liefert Passwörter als „••••“ und speichert genau das, wenn man es zurückschickt; leer = unverändert */
function unmask(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(unmask);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, unmask(x)]));
  return typeof v === 'string' && /^•+$/.test(v) ? '' : v;
}
const smtpBlocks = (s: Row) => (Array.isArray(s.smtp) ? (s.smtp as Row[]) : []);
function sendingOf(s: Row): NewsletterSending {
  const on = smtpBlocks(s).find((b) => b.enabled === true && isSesHost(str(b.host, 253)));
  return { state: on ? 'on' : 'off', from: str(s['app.from_email'], 500), existing: smtpBlocks(s).some((b) => !isCmxSmtp(b) && isSesHost(str(b.host, 253))) };
}

export class ListmonkClient {
  constructor(private readonly c: ListmonkConfig) {}

  private async request(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: unknown): Promise<unknown> {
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

  /**
   * Anzahl Abonnenten: gesamt, gesperrt und abgemeldet (von mindestens einer Liste, jede Person einmal). Listmonk 6.2
   * beachtet `subscription_status` nur zusammen mit `list_id`, darum die Abmeldungen als Suchausdruck.
   */
  async counts(): Promise<{ subscribers: number; blocklisted: number; unsubscribed: number }> {
    const [all, blocked, unsub] = await Promise.all([
      this.results('/subscribers?per_page=1'),
      this.results(`/subscribers?per_page=1&query=${encodeURIComponent("subscribers.status = 'blocklisted'")}`),
      this.results(`/subscribers?per_page=1&query=${encodeURIComponent("subscribers.id IN (SELECT subscriber_id FROM subscriber_lists WHERE status = 'unsubscribed')")}`),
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

  /** alle Abonnenten (für den Abgleich), höchstens `max` */
  async all(max = 20_000): Promise<ListmonkSubscriber[]> {
    const out: ListmonkSubscriber[] = [];
    for (let page = 1; out.length < max; page++) {
      const { results, total } = await this.results(`/subscribers?per_page=500&page=${page}&order_by=id&order=ASC`);
      out.push(...results.map(toSubscriber));
      if (!results.length || out.length >= total) break;
    }
    return out.slice(0, max);
  }

  /* ---- Versand (Regel 146) */
  private async settings(): Promise<Row> {
    const d = await this.request('GET', '/settings');
    if (!d || typeof d !== 'object' || !Array.isArray((d as Row).smtp)) throw new ListmonkFailure('invalid_response');
    return unmask(d) as Row;
  }
  async sending(): Promise<NewsletterSending> {
    return sendingOf(await this.settings());
  }
  async campaignRunning(): Promise<boolean> {
    return (await this.results('/campaigns?per_page=1&status=running&no_body=true')).total > 0;
  }
  /**
   * Konto von CMX als einzigen Versandweg setzen; die bisherigen bleiben ausgeschaltet stehen. Ohne Konto gilt wieder
   * Amazon SES aus der Einrichtung auf dem Server, sonst wird nichts versendet. Listmonk verlangt einen eingeschalteten
   * Weg, darum zeigt er dann auf eine nie auflösbare Adresse (wie in listmonk.py). `fromBefore` = früherer Absender.
   */
  async setSender(box: { cfg: { host: string; port: number; tls: 'starttls' | 'smtps'; user: string; password: string }; from: { address: string; name: string } } | null, fromBefore: string): Promise<NewsletterSending> {
    const s = await this.settings();
    const rest = smtpBlocks(s).filter((b) => !isCmxSmtp(b)).map((b): Row => ({ ...b, enabled: false }));
    const base = { hello_hostname: str(smtpBlocks(s)[0]?.hello_hostname, 253), max_conns: 5, max_msg_retries: 2, msg_retry_delay: '5s', idle_timeout: '15s', wait_timeout: '5s', email_headers: [], tls_skip_verify: false, enabled: true };
    if (box) {
      s.smtp = [{ ...base, name: CMX_SMTP, host: box.cfg.host, port: box.cfg.port, auth_protocol: 'login', username: box.cfg.user, password: box.cfg.password, tls_type: box.cfg.tls === 'smtps' ? 'TLS' : 'STARTTLS' }, ...rest];
      s['app.from_email'] = `${box.from.name.replace(/[<>"]/g, '').trim() || 'Newsletter'} <${box.from.address}>`;
    } else {
      const own = rest.find((b) => isSesHost(str(b.host, 253))) ?? rest.find((b) => str(b.host, 253).endsWith('.invalid'));
      if (own) own.enabled = true;
      else rest.unshift({ ...base, name: 'Kein Versand (Amazon SES fehlt)', host: 'ses-nicht-eingerichtet.invalid', port: 25, auth_protocol: 'none', username: '', password: '', tls_type: 'none' });
      s.smtp = rest;
      if (fromBefore) s['app.from_email'] = fromBefore;
    }
    await this.request('PUT', '/settings', s);
    return sendingOf(s);
  }

  /* ---- Rohdaten und Löschen, nur für die Beispieldaten (samples.ts) */
  async rawCampaigns(): Promise<Row[]> {
    return (await this.results('/campaigns?per_page=all&no_body=true')).results;
  }
  async rawLists(): Promise<Row[]> {
    return (await this.results('/lists?per_page=all')).results;
  }
  async rawTemplates(): Promise<Row[]> {
    const d = await this.request('GET', '/templates?no_body=true');
    if (!Array.isArray(d)) throw new ListmonkFailure('invalid_response');
    return d as Row[];
  }
  /** Abonnenten einer Liste (jeder Status), gezählt statt aus dem Zwischenspeicher von Listmonk */
  async listSize(listId: number): Promise<number> {
    return (await this.results(`/subscribers?per_page=1&query=${encodeURIComponent(`subscribers.id IN (SELECT subscriber_id FROM subscriber_lists WHERE list_id = ${Math.trunc(listId)})`)}`)).total;
  }
  async remove(what: 'subscribers' | 'lists' | 'campaigns' | 'templates', id: number): Promise<void> {
    await this.request('DELETE', `/${what}/${Math.trunc(id)}`);
  }

  /** Name, E-Mail und Zusatzangaben ändern (Listen bleiben unverändert) */
  async patch(id: number, p: { name?: string; email?: string; attribs?: Record<string, unknown> }): Promise<void> {
    await this.request('PATCH', `/subscribers/${id}`, p);
  }

  /** Verlauf: geöffnete Kampagnen, Klicks (Datenauszug des Abonnenten) und Bounces, neueste zuerst */
  async history(id: number, limit = 30): Promise<NewsletterHistoryItem[]> {
    const out: NewsletterHistoryItem[] = [];
    const ex = (await this.request('GET', `/subscribers/${id}/export`).catch(() => null)) as Row | null;
    const camp = (r: Row) => str(r.campaign, 200) || str(r.subject, 200) || str((r.campaign as Row | undefined)?.name, 200);
    for (const v of Array.isArray(ex?.campaign_views) ? (ex!.campaign_views as Row[]) : []) out.push({ kind: 'view', campaign: camp(v), at: str(v.created_at, 40), detail: '' });
    for (const c of Array.isArray(ex?.link_clicks) ? (ex!.link_clicks as Row[]) : []) out.push({ kind: 'click', campaign: camp(c), at: str(c.created_at, 40), detail: str(c.url, 300) });
    const b = (await this.request('GET', `/subscribers/${id}/bounces`).catch(() => null)) as unknown;
    for (const x of Array.isArray(b) ? (b as Row[]) : []) out.push({ kind: 'bounce', campaign: camp(x), at: str(x.created_at, 40), detail: str(x.type, 20) });
    return out.filter((h) => h.at).sort((a, c) => c.at.localeCompare(a.at)).slice(0, limit);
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
  const attribs = s.attribs && typeof s.attribs === 'object' && !Array.isArray(s.attribs) ? (s.attribs as Record<string, unknown>) : {};
  const cid = typeof attribs.cmx_contact_id === 'string' && /^[0-9a-f-]{36}$/i.test(attribs.cmx_contact_id) ? attribs.cmx_contact_id : null;
  return {
    id: num(s.id),
    email: str(s.email, 320),
    name: str(s.name),
    contactId: cid,
    attribs,
    status: STATUS.includes(s.status as NewsletterSubscriberStatus) ? (s.status as NewsletterSubscriberStatus) : 'enabled',
    lists: lists.map((l) => ({
      id: num(l.id),
      name: str(l.name),
      status: SUB_STATUS.includes(l.subscription_status as NewsletterSubscriptionStatus) ? (l.subscription_status as NewsletterSubscriptionStatus) : 'unconfirmed',
      at: [str(l.subscription_created_at, 40), str(l.subscription_updated_at, 40)].filter((d) => Date.parse(d)).sort((a, b) => Date.parse(b) - Date.parse(a))[0],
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
