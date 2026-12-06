/**
 * Schlanker CardDAV-/CalDAV-Client (RFC 6352/4791/4918) ohne Zusatzbibliothek für den Abgleich mit Stalwart.
 * Sicherheitsregeln: nur https (http ausschliesslich in isolierten Tests), Zertifikatsprüfung durch Node,
 * keine Weiterleitungen (Zugangsdaten verlassen nie den eingerichteten Server), nur Einträge innerhalb der
 * eingerichteten Sammlung, Grössen- und Zeitlimits je Anfrage.
 */
export interface DavConfig {
  /** Sammlungsadresse (endet mit /) */
  url: string;
  username: string;
  password: string;
  timeoutMs?: number;
}

export class DavError extends Error {
  constructor(
    message: string,
    readonly status = 0,
  ) {
    super(message);
  }
  get precondition() {
    return this.status === 412;
  }
}

export interface DavEntry {
  href: string;
  etag: string;
}
export interface DavCard extends DavEntry {
  card: string;
}

const MAX_RESPONSE = 32 * 1024 * 1024;
const MAX_CARD = 2 * 1024 * 1024;
const MULTIGET_BATCH = 50;

/** Unterschiede zwischen Adressbuch (CardDAV) und Kalender (CalDAV) */
interface DavProfile {
  ns: string;
  resource: string;
  multiget: string;
  dataProp: string;
  contentType: string;
  ext: string;
  noun: string;
  item: string;
  agent: string;
}
const CARD: DavProfile = { ns: 'urn:ietf:params:xml:ns:carddav', resource: 'addressbook', multiget: 'addressbook-multiget', dataProp: 'address-data', contentType: 'text/vcard; charset=utf-8', ext: 'vcf', noun: 'Adressbuch', item: 'Karte', agent: 'CMX-One-CardDAV' };
const CAL: DavProfile = { ns: 'urn:ietf:params:xml:ns:caldav', resource: 'calendar', multiget: 'calendar-multiget', dataProp: 'calendar-data', contentType: 'text/calendar; charset=utf-8', ext: 'ics', noun: 'Kalender', item: 'Eintrag', agent: 'CMX-One-CalDAV' };

const decodeXml = (s: string) =>
  s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
const escXml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/** Element unabhängig vom Namensraum-Präfix */
const tag = (name: string) => new RegExp(`<(?:[\\w.-]+:)?${name}\\b[^>]*?(?:/>|>([\\s\\S]*?)</(?:[\\w.-]+:)?${name}>)`, 'gi');
const first = (xml: string, name: string) => {
  const m = tag(name).exec(xml);
  return m ? m[1] ?? '' : null;
};
const all = (xml: string, name: string) => [...xml.matchAll(tag(name))].map((m) => m[1] ?? '');

/** Gemeinsamer Teil für Fehlertexte (nie Zugangsdaten oder Serverantworten im Klartext) */
function statusText(status: number, p: DavProfile): string {
  if (status === 401) return 'Anmeldung abgelehnt (Benutzername oder App-Passwort prüfen).';
  if (status === 403) return `Kein Zugriff auf ${p === CAL ? 'diesen Kalender' : 'dieses Adressbuch'}.`;
  if (status === 404) return `${p.noun} nicht gefunden (Adresse prüfen).`;
  if (status === 412) return `${p === CAL ? 'Der Eintrag' : 'Die Karte'} wurde inzwischen in Stalwart geändert.`;
  if (status === 507) return 'Kein Speicherplatz mehr in Stalwart.';
  if (status >= 300 && status < 400) return `Der Server leitet weiter – bitte die endgültige ${p === CAL ? 'CalDAV' : 'CardDAV'}-Adresse eintragen.`;
  if (status >= 500) return `Stalwart meldet einen Serverfehler (${status}).`;
  return `Unerwartete Antwort von Stalwart (${status}).`;
}

export class DavCollectionClient {
  readonly base: URL;
  private readonly auth: string;
  private readonly timeout: number;

  constructor(
    cfg: DavConfig,
    allowHttp: boolean,
    private readonly p: DavProfile,
  ) {
    this.base = new URL(cfg.url.endsWith('/') ? cfg.url : `${cfg.url}/`);
    if (this.base.protocol !== 'https:' && !(allowHttp && this.base.protocol === 'http:')) throw new DavError('Nur verschlüsselte Verbindungen (https://) sind erlaubt.');
    this.auth = `Basic ${Buffer.from(`${cfg.username}:${cfg.password}`, 'utf8').toString('base64')}`;
    this.timeout = cfg.timeoutMs ?? 30_000;
  }

  /** Eintrag innerhalb der Sammlung? (gleicher Ursprung, Pfad unterhalb, keine Pfadtricks) */
  resolve(href: string): URL | null {
    let u: URL;
    try {
      u = new URL(href, this.base);
    } catch {
      return null;
    }
    if (u.origin !== this.base.origin || u.search || u.hash) return null;
    // Server kodieren Pfade unterschiedlich (@ ↔ %40): dekodiert vergleichen
    let path: string, base: string;
    try {
      path = decodeURIComponent(u.pathname);
      base = decodeURIComponent(this.base.pathname);
    } catch {
      return null;
    }
    if (!path.startsWith(base)) return null;
    const rest = path.slice(base.length);
    if (!rest || rest.includes('/') || rest.includes('\\') || rest === '.' || rest === '..') return null;
    return u;
  }

  /** Vergleichsschlüssel einer Kartenadresse: dekodierter Pfad (Server kodieren unterschiedlich) */
  static key(u: URL): string {
    return decodeURIComponent(u.pathname);
  }

  /** Adresse für eine neue Karte */
  hrefFor(name: string): string {
    return DavCollectionClient.key(new URL(`${name.replace(/[^A-Za-z0-9._-]/g, '')}.${this.p.ext}`, this.base));
  }

  private async request(method: string, url: URL, opts: { body?: string; headers?: Record<string, string>; ok: number[] }): Promise<{ status: number; text: string; headers: Headers }> {
    let res: Response;
    try {
      res = await fetch(url, {
        method,
        redirect: 'manual',
        headers: { Authorization: this.auth, 'User-Agent': this.p.agent, ...(opts.body !== undefined ? { 'Content-Type': method === 'PUT' ? this.p.contentType : 'application/xml; charset=utf-8' } : {}), ...opts.headers },
        body: opts.body,
        signal: AbortSignal.timeout(this.timeout),
      });
    } catch (e) {
      const err = e as Error & { cause?: { code?: string } };
      const code = err.cause?.code ?? '';
      if (err.name === 'TimeoutError') throw new DavError('Stalwart antwortet nicht (Zeitüberschreitung).');
      if (/CERT|SELF_SIGNED|UNABLE_TO_VERIFY/.test(code)) throw new DavError('Das Zertifikat von Stalwart ist nicht gültig.');
      if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') throw new DavError('Server nicht gefunden (Adresse prüfen).');
      throw new DavError('Stalwart ist nicht erreichbar.');
    }
    const len = Number(res.headers.get('content-length') ?? 0);
    if (len > MAX_RESPONSE) throw new DavError('Antwort von Stalwart ist zu gross.');
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > MAX_RESPONSE) throw new DavError('Antwort von Stalwart ist zu gross.');
    if (!opts.ok.includes(res.status)) throw new DavError(statusText(res.status, this.p), res.status);
    return { status: res.status, text: buf.toString('utf8'), headers: res.headers };
  }

  /** Verbindung prüfen: Sammlung muss ein Adressbuch bzw. Kalender sein. Liefert den Anzeigenamen. */
  async check(): Promise<string> {
    const r = await this.request('PROPFIND', this.base, {
      headers: { Depth: '0' },
      body: `<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:" xmlns:c="${this.p.ns}"><d:prop><d:resourcetype/><d:displayname/></d:prop></d:propfind>`,
      ok: [207],
    });
    const rt = first(r.text, 'resourcetype') ?? '';
    if (!new RegExp(`<(?:[\\w.-]+:)?${this.p.resource}\\b`, 'i').test(rt))
      throw new DavError(this.p === CAL ? 'Diese Adresse ist kein Kalender (CalDAV-Sammlung).' : 'Diese Adresse ist kein Adressbuch (CardDAV-Sammlung).');
    return decodeXml(first(r.text, 'displayname') ?? '').trim();
  }

  /** Alle Karten der Sammlung mit ETag */
  async list(): Promise<DavEntry[]> {
    const r = await this.request('PROPFIND', this.base, {
      headers: { Depth: '1' },
      body: '<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:"><d:prop><d:getetag/><d:resourcetype/></d:prop></d:propfind>',
      ok: [207],
    });
    const out: DavEntry[] = [];
    for (const resp of all(r.text, 'response')) {
      const href = decodeXml(first(resp, 'href') ?? '').trim();
      const u = this.resolve(href);
      if (!u) continue;
      // nur Ergebnisse mit Status 200 und ohne Sammlung
      const ok = all(resp, 'propstat').find((ps) => /\s200\s/.test(first(ps, 'status') ?? ''));
      if (!ok || /<(?:[\w.-]+:)?collection\b/i.test(first(ok, 'resourcetype') ?? '')) continue;
      const etag = decodeXml(first(ok, 'getetag') ?? '').trim();
      if (etag) out.push({ href: DavCollectionClient.key(u), etag });
    }
    return out;
  }

  /** Einträge gezielt holen (addressbook-multiget bzw. calendar-multiget); der Inhalt steht in `card` */
  async fetch(hrefs: string[]): Promise<DavCard[]> {
    const out: DavCard[] = [];
    for (let i = 0; i < hrefs.length; i += MULTIGET_BATCH) {
      const batch = hrefs.slice(i, i + MULTIGET_BATCH);
      const r = await this.request('REPORT', this.base, {
        headers: { Depth: '1' },
        body: `<?xml version="1.0" encoding="utf-8"?><c:${this.p.multiget} xmlns:d="DAV:" xmlns:c="${this.p.ns}"><d:prop><d:getetag/><c:${this.p.dataProp}/></d:prop>${batch.map((h) => `<d:href>${escXml(new URL(h, this.base).pathname)}</d:href>`).join('')}</c:${this.p.multiget}>`,
        ok: [207],
      });
      for (const resp of all(r.text, 'response')) {
        const u = this.resolve(decodeXml(first(resp, 'href') ?? '').trim());
        if (!u) continue;
        const ok = all(resp, 'propstat').find((ps) => /\s200\s/.test(first(ps, 'status') ?? ''));
        if (!ok) continue;
        const card = decodeXml(first(ok, this.p.dataProp) ?? '');
        const etag = decodeXml(first(ok, 'getetag') ?? '').trim();
        if (card && etag && card.length <= MAX_CARD) out.push({ href: DavCollectionClient.key(u), etag, card });
      }
    }
    return out;
  }

  /** Karte schreiben. create = nur anlegen, wenn nicht vorhanden; sonst nur, wenn unverändert (If-Match). Liefert den neuen ETag. */
  async put(href: string, card: string, cond: { create: true } | { ifMatch: string }): Promise<string> {
    const u = this.resolve(href);
    if (!u) throw new DavError(`Ungültige Adresse (${this.p.item}).`);
    const r = await this.request('PUT', u, { body: card, headers: 'create' in cond ? { 'If-None-Match': '*' } : { 'If-Match': cond.ifMatch }, ok: [200, 201, 204] });
    const etag = r.headers.get('etag');
    if (etag) return etag;
    // ohne ETag in der Antwort (erlaubt) gezielt nachfragen
    const p = await this.request('PROPFIND', u, { headers: { Depth: '0' }, body: '<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:"><d:prop><d:getetag/></d:prop></d:propfind>', ok: [207] });
    const e = decodeXml(first(p.text, 'getetag') ?? '').trim();
    if (!e) throw new DavError('Stalwart liefert keinen ETag.');
    return e;
  }

  /** Karte löschen, nur wenn unverändert. Bereits gelöscht gilt als erledigt. */
  async remove(href: string, ifMatch: string): Promise<void> {
    const u = this.resolve(href);
    if (!u) throw new DavError(`Ungültige Adresse (${this.p.item}).`);
    await this.request('DELETE', u, { headers: { 'If-Match': ifMatch }, ok: [200, 204, 404] });
  }
}

/** Adressbuch (CardDAV, vCard) */
export class CardDavClient extends DavCollectionClient {
  constructor(cfg: DavConfig, allowHttp = false) {
    super(cfg, allowHttp, CARD);
  }
}

/** Kalender (CalDAV, iCalendar) */
export class CalDavClient extends DavCollectionClient {
  constructor(cfg: DavConfig, allowHttp = false) {
    super(cfg, allowHttp, CAL);
  }
}
