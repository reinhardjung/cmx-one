import { sid } from '@cmx/fixtures';
import { beforeEach, describe, expect, it } from 'vitest';
import { resetApiKeyFailures } from '../../apps/server/src/mcp/api-keys';
import { Client, startServer, type TestServer } from './helpers';

/** KI-Zugang: API-Schlüssel und MCP-Schnittstelle /mcp */
async function setup(scope: 'read' | 'write' | 'deploy' = 'write') {
  const srv = await startServer({ mcpExternal: true });
  const c = new Client(srv.url);
  await c.login('admin');
  const r = await c.req('POST', '/api/v1/me/api-keys', { label: 'Claude Test', scope, expiresInDays: 30 });
  expect(r.status).toBe(200);
  const { token, item } = (await r.json()) as { token: string; item: { id: string; prefix: string } };
  return { srv, c, token, item };
}

let seq = 0;
async function rpc(srv: TestServer, token: string | null, method: string, params?: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(`${srv.url}/mcp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++seq, method, ...(params !== undefined ? { params } : {}) }),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}
async function tool(srv: TestServer, token: string, name: string, args: Record<string, unknown> = {}) {
  const r = await rpc(srv, token, 'tools/call', { name, arguments: args });
  expect(r.status).toBe(200);
  const res = r.body.result as { isError?: boolean; content: { text: string }[] };
  return { isError: res.isError === true, text: res.content[0]!.text, data: res.isError ? null : JSON.parse(res.content[0]!.text) };
}

describe('KI-Zugang (MCP)', () => {
  beforeEach(() => resetApiKeyFailures());

  it('Schlüssel: nur einmal sichtbar, Hash gespeichert, Liste ohne Schlüssel', async () => {
    const { srv, c, token, item } = await setup('read');
    expect(token).toMatch(/^cmx_[a-z0-9]{6}_[a-z0-9]{40}$/);
    expect(token.startsWith(item.prefix)).toBe(true);
    const list = await (await c.req('GET', '/api/v1/me/api-keys')).json();
    expect(JSON.stringify(list)).not.toContain(token);
    const row = (await srv.db.query('SELECT token_hash FROM api_key')).rows[0];
    expect(Buffer.from(row.token_hash).toString('utf8')).not.toContain(token);
  });

  it('Externer Zugang ist standardmässig aus (Hauptclient ist die lokale KI)', async () => {
    const { srv, token } = await setup('read');
    srv.config.mcpExternal = false;
    expect((await rpc(srv, token, 'initialize')).status).toBe(404);
    srv.config.mcpExternal = true;
    expect((await rpc(srv, token, 'initialize')).status).toBe(200);
  });

  it('Schreibschlüssel nur für die Administration', async () => {
    const srv = await startServer();
    const c = new Client(srv.url);
    await c.login('member');
    const r = await c.req('POST', '/api/v1/me/api-keys', { label: 'x', scope: 'write', expiresInDays: null });
    expect(r.status).toBe(403);
  });

  it('Anmeldung: ohne/falscher Schlüssel 401, fremde Herkunft 403, GET 405, Benachrichtigung 202', async () => {
    const { srv, token } = await setup();
    expect((await rpc(srv, null, 'initialize')).status).toBe(401);
    expect((await rpc(srv, `cmx_abcdef_${'a'.repeat(40)}`, 'initialize')).status).toBe(401);
    expect((await rpc(srv, token, 'initialize', {}, { Origin: 'https://evil.example' })).status).toBe(403);
    expect((await fetch(`${srv.url}/mcp`, { headers: { Authorization: `Bearer ${token}` } })).status).toBe(405);
    const n = await fetch(`${srv.url}/mcp`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) });
    expect(n.status).toBe(202);
  });

  it('Fehlversuchsbremse nach 10 falschen Schlüsseln', async () => {
    const { srv, token } = await setup();
    for (let i = 0; i < 10; i++) await rpc(srv, 'falsch', 'ping');
    expect((await rpc(srv, token, 'ping')).status).toBe(429);
  });

  it('initialize und tools/list je nach Recht', async () => {
    const { srv, token } = await setup('write');
    const init = await rpc(srv, token, 'initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 't', version: '1' } });
    expect(init.body.result.protocolVersion).toBe('2025-03-26');
    expect(init.body.result.serverInfo.name).toBe('cmx-one');
    const names = (await rpc(srv, token, 'tools/list')).body.result.tools.map((t: { name: string }) => t.name);
    expect(names).toContain('create_record');
    expect(names).toContain('create_website');
    expect(names).not.toContain('deploy_website');
    const ro = await setup('read');
    const roNames = (await rpc(ro.srv, ro.token, 'tools/list')).body.result.tools.map((t: { name: string }) => t.name);
    expect(roNames).not.toContain('create_record');
    expect((await tool(ro.srv, ro.token, 'create_record', { resource: 'contacts', data: {} })).text).toContain('nur das Recht');
  });

  it('lesen: Felder, Suche, Datensatz; gesperrte Arten', async () => {
    const { srv, token } = await setup('read');
    const d = await tool(srv, token, 'describe_resource', { resource: 'receipts' });
    expect(d.data.fields.map((f: { field: string }) => f.field)).toContain('qrStandard');
    expect(d.data.lists.map((f: { field: string }) => f.field)).toContain('positions');
    const list = await tool(srv, token, 'list_records', { resource: 'contacts', pageSize: 5 });
    expect(list.data.items.length).toBeGreaterThan(0);
    const one = await tool(srv, token, 'get_record', { resource: 'contacts', id: list.data.items[0].id });
    expect(one.data.id).toBe(list.data.items[0].id);
    for (const r of ['credentials', 'ssh-keys', 'bank-accounts', 'transactions']) expect((await tool(srv, token, 'list_records', { resource: r })).isError).toBe(true);
  });

  it('Rechnung nur als Entwurf; versendete Belege unveränderbar', async () => {
    const { srv, token } = await setup('write');
    const base = (await tool(srv, token, 'get_record', { resource: 'receipts', id: sid(5, 2) })).data;
    const { id: _i, version: _v, number: _n, createdAt: _c, updatedAt: _u, createdBy: _cb, updatedBy: _ub, ...rest } = base;
    const sent = await tool(srv, token, 'create_record', { resource: 'receipts', data: { ...rest, type: 'invoice', status: 'sent' } });
    expect(sent.isError).toBe(true);
    const created = await tool(srv, token, 'create_record', { resource: 'receipts', data: { ...rest, type: 'invoice', status: undefined, subject: 'Betreuung Dezember' } });
    expect(created.isError).toBe(false);
    expect(created.data.status).toBe('draft');
    expect(created.data.number).toBeTruthy();
    const upd = await tool(srv, token, 'update_record', { resource: 'receipts', id: created.data.id, version: created.data.version, data: { ...rest, type: 'invoice', status: 'review', subject: 'Betreuung Dezember 2026' } });
    expect(upd.isError).toBe(false);
    expect(upd.data.subject).toBe('Betreuung Dezember 2026');
    await srv.db.query("UPDATE receipt SET status = 'sent' WHERE id = $1", [created.data.id]);
    const blocked = await tool(srv, token, 'update_record', { resource: 'receipts', id: created.data.id, version: upd.data.version, data: { ...rest, type: 'invoice', status: 'review' } });
    expect(blocked.isError).toBe(true);
    const log = (await srv.db.query("SELECT summary FROM audit_log WHERE entity = 'receipt' AND entity_id = $1", [created.data.id])).rows;
    expect(log.length).toBeGreaterThan(0);
  });

  it('widerrufener oder abgelaufener Schlüssel wird abgelehnt', async () => {
    const { srv, c, token, item } = await setup('read');
    expect((await rpc(srv, token, 'ping')).status).toBe(200);
    await srv.db.query("UPDATE api_key SET expires_at = now() - interval '1 minute'");
    expect((await rpc(srv, token, 'ping')).status).toBe(401);
    await srv.db.query('UPDATE api_key SET expires_at = NULL');
    expect((await c.req('DELETE', `/api/v1/me/api-keys/${item.id}`)).status).toBe(204);
    expect((await rpc(srv, token, 'ping')).status).toBe(401);
  });
});
