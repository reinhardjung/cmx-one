import { afterEach, describe, expect, it } from 'vitest';
import { receiptTotals, type PayrexxLinkInfo, type PayrexxSettings } from '@cmx/contracts';
import { payrexxHooks, resetPayrexxThrottle } from '../../apps/server/src/routes/payrexx';
import { Client, startServer } from './helpers';

/** Payrexx für alle Rechnungen (Reiny 22.12.2026): fester CMX-Link je Rechnung, Zahlungsseite erst beim Klick, automatisch verbucht. */
afterEach(() => {
  payrexxHooks.fetch = undefined;
  resetPayrexxThrottle();
});

async function setup() {
  const s = await startServer({ payrexxApi: 'https://payrexx.test/v1.0' });
  const admin = new Client(s.url);
  await admin.login('admin');
  const id = (await s.db.query("SELECT id::text FROM receipt WHERE type = 'invoice' AND area = 'sales' AND origin = 'created' AND status <> 'cancelled' AND payment_status <> 'paid' AND deleted_at IS NULL ORDER BY number LIMIT 1")).rows[0].id as string;
  return { s, admin, id };
}

describe('Payrexx für Rechnungen', () => {
  it('Zugang: Schlüssel nur schreibend, nur Administration, Verbindung prüfen über SignatureCheck', async () => {
    const { s, admin } = await setup();
    let cur = (await (await admin.req('GET', '/api/v1/payrexx-settings')).json()) as PayrexxSettings;
    expect(cur).toMatchObject({ instance: '', configured: false });
    expect(cur.webhookUrl).toMatch(/\/api\/v1\/payrexx\/webhook$/);
    expect((await admin.req('POST', '/api/v1/payrexx-settings/check')).status).toBe(422);
    expect((await admin.req('PUT', '/api/v1/payrexx-settings', { secret: 'mit leerzeichen', version: cur.version })).status).toBe(422);
    const saved = await admin.req('PUT', '/api/v1/payrexx-settings', { secret: 'api-geheim', version: cur.version });
    expect(saved.status).toBe(200);
    expect(await saved.clone().text()).not.toContain('api-geheim');
    cur = (await saved.json()) as PayrexxSettings;
    expect(cur.configured).toBe(true);
    expect((await admin.req('PUT', '/api/v1/payrexx-settings', { secret: 'x', version: cur.version - 1 })).status).toBe(409);
    await s.db.query("UPDATE system_setting SET value = 'meinefirma' WHERE key = 'receipt_payrexx_instance'");
    let ok = true;
    const seen: string[] = [];
    payrexxHooks.fetch = (async (url: string | URL, init?: RequestInit) => {
      seen.push(`${String(url)} ${new Headers(init?.headers).get('X-API-KEY')}`);
      return new Response(JSON.stringify(ok ? { status: 'success', data: [] } : { status: 'error', message: 'Signature invalid' }), { status: ok ? 200 : 401 });
    }) as typeof fetch;
    const r1 = await admin.req('POST', '/api/v1/payrexx-settings/check');
    expect(r1.status).toBe(200);
    expect(seen[0]).toBe('https://payrexx.test/v1.0/SignatureCheck/?instance=meinefirma api-geheim');
    ok = false;
    const r2 = await admin.req('POST', '/api/v1/payrexx-settings/check');
    expect(r2.status).toBe(503);
    expect(await r2.text()).toContain('Signature invalid');
    const user = new Client(s.url);
    await user.login('readonly');
    expect((await user.req('GET', '/api/v1/payrexx-settings')).status).toBe(403);
  });

  it('ohne API-Schlüssel: kein CMX-Link (VPOS wie bisher)', async () => {
    const { admin, id } = await setup();
    expect((await (await admin.req('GET', `/api/v1/receipts/${id}/payrexx-link`)).json()) as PayrexxLinkInfo).toEqual({ api: false, url: null, portalUrl: null });
  });

  it('Klick auf den Link legt die Zahlungsseite an, Rückmeldung bucht erst nach Nachfrage, danach „bereits bezahlt“', async () => {
    const { s, admin, id } = await setup();
    await s.db.query("UPDATE system_setting SET value = 'meinefirma' WHERE key = 'receipt_payrexx_instance'");
    const cur = (await (await admin.req('GET', '/api/v1/payrexx-settings')).json()) as PayrexxSettings;
    await admin.req('PUT', '/api/v1/payrexx-settings', { secret: 'api-geheim', version: cur.version });
    const info = (await (await admin.req('GET', `/api/v1/receipts/${id}/payrexx-link`)).json()) as PayrexxLinkInfo;
    expect(info.api).toBe(true);
    expect(info.url).toMatch(new RegExp(`/api/v1/pay/${id}/[A-Za-z0-9_-]{32}$`));
    const r = await admin.api().receipts.get(id);
    const cents = Math.round(receiptTotals(r).open * 100);
    let status = 'waiting';
    const calls: { method: string; url: string; body: string }[] = [];
    payrexxHooks.fetch = (async (url: string | URL, init?: RequestInit) => {
      calls.push({ method: init?.method ?? 'GET', url: String(url), body: String(init?.body ?? '') });
      return new Response(JSON.stringify({ status: 'success', data: [{ id: 815, link: 'https://meinefirma.payrexx.com/?payment=x1', status, amount: cents, currency: r.currency, referenceId: `receipt:${id}` }] }), { status: 200 });
    }) as typeof fetch;
    const path = new URL(info.url!).pathname;
    const open = (p: string) => fetch(`${s.url}${p}`, { redirect: 'manual' });
    // falscher Prüfwert
    expect((await open(path.replace(/[^/]{4}$/, 'AAAA'))).status).toBe(404);
    const c1 = await open(path);
    expect(c1.status).toBe(302);
    expect(c1.headers.get('location')).toBe('https://meinefirma.payrexx.com/?payment=x1');
    const created = calls.filter((c) => c.method === 'POST');
    expect(created).toHaveLength(1);
    const form = new URLSearchParams(created[0]!.body);
    expect(form.get('amount')).toBe(String(cents));
    expect(form.get('referenceId')).toBe(`receipt:${id}`);
    expect(form.get('successRedirectUrl')).toBe(`${info.url}?r=success`);
    // zweiter Klick: dieselbe Zahlungsseite, keine neue
    expect((await open(path)).headers.get('location')).toBe('https://meinefirma.payrexx.com/?payment=x1');
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1);
    // Rückmeldung mit „confirmed“ im Inhalt, Payrexx sagt aber noch „waiting“ → nicht bezahlt
    const hook = (body: unknown) => fetch(`${s.url}/api/v1/payrexx/webhook`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    expect((await hook({ transaction: { referenceId: `receipt:${id}`, status: 'confirmed' } })).status).toBe(200);
    expect((await admin.api().receipts.get(id)).paymentStatus).not.toBe('paid');
    status = 'confirmed';
    await hook({ transaction: { referenceId: `receipt:${id}`, status: 'confirmed' } });
    await hook({ transaction: { referenceId: `receipt:${id}`, status: 'confirmed' } });
    expect((await admin.api().receipts.get(id)).paymentStatus).toBe('paid');
    expect((await s.db.query("SELECT count(*)::int AS n FROM payment_transaction WHERE external_ref = 'payrexx:815'")).rows[0].n).toBe(1);
    const after = await open(path);
    expect(after.status).toBe(200);
    expect(await after.text()).toContain('Bereits bezahlt');
  });
});
