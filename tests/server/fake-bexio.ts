import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach } from 'vitest';
import { bexioHooks } from '../../apps/server/src/accounting/bexio-client';

type Row = Record<string, unknown>;
/** Nachgebildetes bexio: Anmeldung, Stammdaten, Kontakte, Rechnungen, Lieferantenrechnungen. Alle Daten erfunden. */
export interface FakeBexio {
  contacts: Row[];
  invoices: Row[];
  bills: Row[];
  files: string[];
  calls: string[];
  issued: number;
  company: string;
  /** nummeriert selbst: eine mitgegebene Rechnungsnummer wird abgelehnt */
  autoNumber: boolean;
  /** Antwort auf den nächsten Aufruf, dessen Pfad so beginnt */
  next: { path: string; status: number; body?: unknown; after?: boolean } | null;
  revoked: boolean;
}
const stops: (() => Promise<void>)[] = [];
afterEach(async () => {
  bexioHooks.api = bexioHooks.auth = undefined;
  while (stops.length) await stops.pop()!();
});

export async function startFakeBexio(): Promise<FakeBexio> {
  const x: FakeBexio = { contacts: [], invoices: [], bills: [], files: [], calls: [], issued: 0, company: '4711', autoNumber: false, next: null, revoked: false };
  let access = '';
  let refresh = '';
  const raw = async (req: IncomingMessage) => {
    const parts: Buffer[] = [];
    for await (const c of req) parts.push(c as Buffer);
    return Buffer.concat(parts);
  };
  const match = (rows: Row[], q: { field: string; value: string }[]) => rows.filter((r) => q.every((c) => String(r[c.field]) === c.value));
  const answer = (method: string, path: string, query: URLSearchParams, body: never): [number, unknown] => {
    const b = body as Row & { positions: { unit_price: string }[]; line_items: Row[] };
    if (path === '/2.0/company_profile') return [200, [{ id: 1, name: `Muster Treuhand ${x.company}` }]];
    if (path === '/3.0/users/me') return [200, { id: 7 }];
    if (path === '/2.0/accounts') return [200, [{ id: 101, account_no: '3400', is_active: true }, { id: 102, account_no: '4400', is_active: true }]];
    if (path === '/3.0/taxes') return [200, [{ id: 28, code: 'UN81', value: 8.1 }, { id: 29, code: 'VM81', value: 8.1 }]];
    if (path === '/3.0/currencies') return [200, [{ id: 1, name: 'CHF' }]];
    if (path === '/2.0/country') return [200, [{ id: 1, iso_3166_alpha2: 'CH' }]];
    if (path === '/2.0/contact/search') return [200, match(x.contacts, body)];
    if (path === '/2.0/contact') return x.contacts.push({ id: x.contacts.length + 1, ...b }), [201, x.contacts.at(-1)];
    if (path.startsWith('/2.0/contact/')) return x.contacts.find((c) => String(c.id) === path.split('/')[3]) ? [200, {}] : [404, { message: 'not found' }];
    if (path === '/2.0/kb_invoice/search') return [200, match(x.invoices, body)];
    if (path === '/2.0/kb_invoice') {
      if (x.autoNumber === !!b.document_nr) return [422, { message: 'document_nr' }];
      x.invoices.push({ ...b, id: x.invoices.length + 1, kb_item_status_id: 7, total: b.positions.reduce((s, p) => s + Number(p.unit_price), 0).toFixed(2) });
      return [201, x.invoices.at(-1)];
    }
    if (path.endsWith('/issue')) return (x.invoices[Number(path.split('/')[3]) - 1]!.kb_item_status_id = 8), x.issued++, [200, { success: true }];
    if (path === '/3.0/files') return x.files.push(String(body)), [201, [{ uuid: `datei-${x.files.length}` }]];
    if (path === '/4.0/purchase/bills' && method === 'GET') return [200, { data: x.bills.filter((r) => String(r.supplier_id) === query.get('supplier_id')), paging: {} }];
    if (path === '/4.0/purchase/bills') return x.bills.push({ ...b, id: `r-${x.bills.length + 1}`, status: 'DRAFT' }), [201, x.bills.at(-1)];
    if (path.endsWith('/bookings/BOOKED')) return (x.bills.find((r) => r.id === path.split('/')[4])!.status = 'BOOKED'), [200, {}];
    return [404, { message: path }];
  };
  const server = createServer(async (req, res) => {
    const u = new URL(req.url!, 'http://x');
    const data = await raw(req);
    const send = (status: number, body: unknown, headers = {}) => void res.writeHead(status, { 'Content-Type': 'application/json', ...headers }).end(JSON.stringify(body));
    if (u.pathname === '/auth/token') {
      const p = new URLSearchParams(data.toString());
      const ok = p.get('client_secret') === 'geheim-1' && (p.get('grant_type') === 'authorization_code' ? p.get('code') === 'code-1' : p.get('refresh_token') === refresh && !x.revoked);
      if (!ok) return send(400, { error: 'invalid_grant' });
      x.calls.push(`token ${p.get('grant_type')}`);
      access = `zugriff-${x.calls.length}`;
      refresh = `erneuern-${x.calls.length}`;
      return send(200, { access_token: access, refresh_token: refresh, expires_in: 3600, id_token: `x.${Buffer.from(JSON.stringify({ company_id: x.company, company_name: 'Muster' })).toString('base64url')}.y` });
    }
    x.calls.push(`${req.method} ${u.pathname}`);
    if (req.headers.authorization !== `Bearer ${access}`) return send(401, { message: 'token' });
    const json = String(req.headers['content-type']).startsWith('application/json');
    const run = () => answer(req.method!, u.pathname, u.searchParams, (json ? JSON.parse(data.toString()) : data.toString('latin1')) as never);
    const n = x.next;
    if (n && u.pathname.startsWith(n.path)) {
      x.next = null;
      if (n.after) run();
      return send(n.status, n.body ?? {}, { 'RateLimit-Reset': '1' });
    }
    send(...run());
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  bexioHooks.api = url;
  bexioHooks.auth = `${url}/auth`;
  stops.push(() => new Promise<void>((r) => (server.closeAllConnections(), server.close(() => r()))));
  return x;
}
