import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * Lokaler CardDAV-/CalDAV-Ersatz für Tests (wie Stalwart: PROPFIND, addressbook-/calendar-multiget, bedingtes PUT/DELETE, Basic-Auth).
 * Keine externen Dienste. Inhalte lassen sich direkt verändern, um Änderungen „in Stalwart“ nachzustellen.
 */
export interface FakeCardDav {
  url: string;
  base: string;
  cards: Map<string, { card: string; etag: string }>;
  /** Anfragen mitschreiben (Methode + Pfad + Bedingungen) */
  log: { method: string; path: string; ifMatch?: string; ifNoneMatch?: string }[];
  put(name: string, card: string): string;
  remove(name: string): void;
  password: string;
  close(): Promise<void>;
}

const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const read = (req: IncomingMessage) =>
  new Promise<string>((res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => res(Buffer.concat(chunks).toString('utf8')));
  });

export async function startFakeCardDav(user = 'anna@example.invalid', password = 'app-passwort', kind: 'card' | 'cal' = 'card'): Promise<FakeCardDav> {
  // Pfad mit @ wie Stalwart (/dav/card/<konto>/default/ bzw. /dav/cal/…); Antworten kodieren @ als %40
  const base = `/dav/${kind}/${user}/default/`;
  const encBase = `/dav/${kind}/${encodeURIComponent(user)}/default/`;
  const cal = kind === 'cal';
  const dataProp = cal ? 'C:calendar-data' : 'A:address-data';
  let n = 0;
  const etag = () => `"e${++n}"`;
  const cards = new Map<string, { card: string; etag: string }>();
  const log: FakeCardDav['log'] = [];
  const state = { password };
  const nameOf = (path: string) => {
    const p = decodeURIComponent(path);
    return p.startsWith(base) ? p.slice(base.length) : null;
  };
  const server: Server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    const body = await read(req);
    log.push({ method: req.method ?? '', path: decodeURIComponent(url.pathname), ifMatch: req.headers['if-match'] as string | undefined, ifNoneMatch: req.headers['if-none-match'] as string | undefined });
    const auth = req.headers.authorization ?? '';
    if (auth !== `Basic ${Buffer.from(`${user}:${state.password}`).toString('base64')}`) {
      res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="Stalwart"' }).end();
      return;
    }
    const name = nameOf(url.pathname);
    if (name === null) {
      res.writeHead(404).end();
      return;
    }
    const ms = (inner: string) => {
      res.writeHead(207, { 'Content-Type': 'application/xml; charset=utf-8' }).end(`<?xml version="1.0" encoding="utf-8"?><D:multistatus xmlns:D="DAV:" xmlns:A="urn:ietf:params:xml:ns:carddav" xmlns:C="urn:ietf:params:xml:ns:caldav">${inner}</D:multistatus>`);
    };
    const entry = (nm: string, props: string) => `<D:response><D:href>${encBase}${encodeURIComponent(nm)}</D:href><D:propstat><D:prop>${props}</D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>`;
    if (req.method === 'PROPFIND') {
      if (!name) {
        const self = `<D:response><D:href>${encBase}</D:href><D:propstat><D:prop><D:resourcetype><D:collection/>${cal ? '<C:calendar/>' : '<A:addressbook/>'}</D:resourcetype><D:displayname>${cal ? 'Kalender' : 'Kontakte'}</D:displayname></D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>`;
        if (req.headers.depth === '0') return ms(self);
        return ms(self + [...cards].map(([nm, c]) => entry(nm, `<D:getetag>${xml(c.etag)}</D:getetag><D:resourcetype/>`)).join(''));
      }
      const c = cards.get(name);
      if (!c) return void res.writeHead(404).end();
      return ms(entry(name, `<D:getetag>${xml(c.etag)}</D:getetag>`));
    }
    if (req.method === 'REPORT' && !name) {
      const hrefs = [...body.matchAll(/<(?:\w+:)?href>([^<]+)<\/(?:\w+:)?href>/g)].map((m) => nameOf(m[1]!)).filter((x): x is string => !!x);
      return ms(
        hrefs
          .map((nm) => {
            const c = cards.get(nm);
            return c
              ? entry(nm, `<D:getetag>${xml(c.etag)}</D:getetag><${dataProp}>${xml(c.card)}</${dataProp}>`)
              : `<D:response><D:href>${encBase}${encodeURIComponent(nm)}</D:href><D:status>HTTP/1.1 404 Not Found</D:status></D:response>`;
          })
          .join(''),
      );
    }
    if (req.method === 'PUT' && name) {
      const cur = cards.get(name);
      const im = req.headers['if-match'];
      const inm = req.headers['if-none-match'];
      if ((inm === '*' && cur) || (im && (!cur || cur.etag !== im))) return void res.writeHead(412).end();
      if (!(cal ? /^BEGIN:VCALENDAR/m : /^BEGIN:VCARD/m).test(body)) return void res.writeHead(415).end();
      const e = etag();
      cards.set(name, { card: body, etag: e });
      return void res.writeHead(cur ? 204 : 201, { ETag: e }).end();
    }
    if (req.method === 'DELETE' && name) {
      const cur = cards.get(name);
      if (!cur) return void res.writeHead(404).end();
      if (req.headers['if-match'] && req.headers['if-match'] !== cur.etag) return void res.writeHead(412).end();
      cards.delete(name);
      return void res.writeHead(204).end();
    }
    res.writeHead(405).end();
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${port}${encBase}`,
    base,
    cards,
    log,
    get password() {
      return state.password;
    },
    set password(v: string) {
      state.password = v;
    },
    put(nm, card) {
      const e = etag();
      cards.set(nm, { card: card.replace(/\r?\n/g, '\r\n'), etag: e });
      return e;
    },
    remove(nm) {
      cards.delete(nm);
    },
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}

/** Kalender (CalDAV) wie Stalwart unter /dav/cal/<konto>/default/ */
export const startFakeCalDav = (user = 'anna@example.invalid', password = 'app-passwort') => startFakeCardDav(user, password, 'cal');
