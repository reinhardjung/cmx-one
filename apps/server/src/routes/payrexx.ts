/**
 * Payrexx für alle Rechnungen (Reiny 22.12.2026): Mit API-Schlüssel zeigt „Jetzt online bezahlen“ auf einen festen
 * CMX-Link je Rechnung (/api/v1/pay/<Beleg>/<Prüfwert>). Erst beim Klick legt CMX bei Payrexx eine Zahlungsseite
 * („Gateway“) für den dann offenen Betrag an (oder nimmt die vorhandene mit gleichem Betrag) und leitet dorthin weiter.
 * So weiss CMX, zu welcher Rechnung eine Zahlung gehört, und verbucht sie automatisch. Ohne API-Schlüssel bleibt der
 * alte VPOS-Link (Altversion), dessen Zahlungen nicht automatisch verbucht werden.
 *
 * Der Zahlungseingang wird nie aus der Rückmeldung (Webhook) übernommen, sondern immer bei Payrexx nachgefragt.
 * Der API-Schlüssel liegt verschlüsselt in shop_settings.payrexx_secret (seit 20.12.2026, eine Stelle für Shop und Belege).
 */
import { ApiError, PAYREXX_LOOK_ERROR, PAYREXX_LOOK_RE, receiptEmails, receiptTotals, type PayrexxLinkInfo, type PayrexxSettings, type Receipt, type Role } from '@cmx/contracts';
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { actorOf, type AppDeps } from '../app';
import { audit } from '../audit';
import { zurichToday } from '../agreements';
import { decField, encField, KeyRing } from '../auth/keys';
import { permissionsFor } from '../auth/session';
import { withTx, type Db, type Queryable, type Tx } from '../db/pool';
import { loadRecords } from '../engine/repo';
import type { Actor } from '../engine/types';
import { isRecord } from '../engine/values';
import { contacts, receipts, syncReceiptPayments } from '../entities';
import { RawResponse, type Req, type Router } from '../http/http';
import { checkAccess, createGateway, getGateway, PayrexxError, type PayrexxConfig, type PayrexxGateway } from '../shop/payrexx';
import { loadSettings } from './system';

/** Testersatz für den Payrexx-Abruf (Shop und Rechnungen) */
export const payrexxHooks: { fetch?: typeof fetch } = {};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const round2 = (n: number) => Math.round(n * 100) / 100;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/* ------------------------------------------------------------------------------- Benutzer im Namen von CMX */
export async function userActor(q: Queryable, id: string | null): Promise<Actor | null> {
  if (!id) return null;
  const u = (await q.query('SELECT id::text, display_name, email, role, active FROM app_user WHERE id = $1', [id])).rows[0];
  if (!u?.active) return null;
  return { user: { id: u.id, displayName: u.display_name, email: u.email, role: u.role as Role, permissions: await permissionsFor(q, u.id, u.role as Role) }, ip: null };
}
/** Lesen/Verbuchen im Namen von CMX (erste aktive Administration) */
export async function systemActor(q: Queryable): Promise<Actor> {
  const id = (await q.query(`SELECT id::text FROM app_user WHERE role = 'admin' AND active ORDER BY created_at LIMIT 1`)).rows[0]?.id as string | undefined;
  const a = await userActor(q, id ?? null);
  if (!a) throw new ApiError('unavailable', 'CMX ist noch nicht eingerichtet.');
  return a;
}

/* ------------------------------------------------------------------------------- Zugang */
export async function payrexxConfigOf(q: Queryable, config: Pick<AppDeps['config'], 'payrexxApi'>, keys: KeyRing): Promise<PayrexxConfig | null> {
  const row = (await q.query('SELECT payrexx_secret, payrexx_look FROM shop_settings WHERE id = 1')).rows[0] as { payrexx_secret: Buffer | null; payrexx_look: string } | undefined;
  const instance = (await loadSettings(q)).receiptPrint.payrexxInstance;
  if (!row?.payrexx_secret || !instance || !keys.available) return null;
  const secret = decField(keys.sharedKey(), 'shop_settings', 'payrexx_secret', '1', row.payrexx_secret);
  return secret ? { api: config.payrexxApi ?? 'https://api.payrexx.com/v1.0', instance, secret, look: row.payrexx_look, fetch: payrexxHooks.fetch } : null;
}

/** Prüfwert des Zahlungslinks einer Rechnung (nicht erratbar, ohne Speicher) */
function payToken(keys: KeyRing, receiptId: string): string {
  return createHmac('sha256', keys.sharedKey()).update(`cmx-payrexx-pay:${receiptId.toLowerCase()}`).digest('base64url').slice(0, 32);
}
export const payUrl = (config: Pick<AppDeps['config'], 'publicOrigin'>, keys: KeyRing, receiptId: string) => `${config.publicOrigin}/api/v1/pay/${receiptId.toLowerCase()}/${payToken(keys, receiptId)}`;
const webhookUrl = (config: AppDeps['config']) => `${config.publicOrigin}/api/v1/payrexx/webhook`;

/** Link für „Jetzt online bezahlen“: mit API-Zugang der CMX-Link, sonst null (dann VPOS wie Altversion) */
export async function payrexxLinkFor(q: Queryable, config: Pick<AppDeps['config'], 'publicOrigin' | 'payrexxApi'>, keys: KeyRing, receiptId: string): Promise<PayrexxLinkInfo> {
  const cfg = await payrexxConfigOf(q, config, keys).catch(() => null);
  return cfg ? { api: true, url: payUrl(config, keys, receiptId) } : { api: false, url: null };
}

/* ------------------------------------------------------------------------------- Verbuchen */
/** Zahlungsseite nachfragen und bei „confirmed“ einmal als Zahlung zur Rechnung verbuchen. true = bezahlt verbucht. */
export async function bookGateway(db: Db, cfg: PayrexxConfig, receiptId: string, gatewayId: number, opts: { actor?: Actor | null; label?: string } = {}): Promise<{ status: string; booked: boolean }> {
  const g = await getGateway(cfg, gatewayId);
  await db.query('UPDATE payrexx_gateway SET status = $2, checked_at = now() WHERE id = $1', [gatewayId, g.status.slice(0, 40)]);
  if (g.status !== 'confirmed') return { status: g.status, booked: false };
  const booked = await withTx(db, async (tx) => {
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`payrexx:${g.id}`]);
    const ref = `payrexx:${g.id}`;
    if ((await tx.query('SELECT 1 FROM payment_transaction WHERE bank_account_id IS NULL AND external_ref = $1', [ref])).rowCount) return true;
    const actor = opts.actor ?? (await systemActor(tx));
    const [r] = await loadRecords<Receipt>(tx, receipts as never, [receiptId], actor);
    if (!r) return false;
    if (g.currency && g.currency.toUpperCase() !== r.currency.toUpperCase()) throw new ApiError('validation', 'Payrexx meldet eine andere Währung.');
    const amount = round2(g.amount / 100);
    const today = await zurichToday(tx);
    const txId = randomUUID();
    await tx.query(
      `INSERT INTO payment_transaction (id, bank_account_id, booking_date, amount, currency, counterparty, reference, receipt_id, external_ref, created_by, updated_by, value_date, purpose)
       VALUES ($1, NULL, $2, $3, $4, 'Payrexx', $5, $6, $7, $8, $8, $2, $9)`,
      [txId, today, amount, r.currency, `Payrexx ${g.id}`, r.id, ref, actor.user.id, `${r.number} ${opts.label ?? 'Online bezahlt'}`.slice(0, 500)],
    );
    await tx.query('INSERT INTO payment_allocation (id, transaction_id, receipt_id, amount, position) VALUES ($1, $2, $3, $4, 0)', [randomUUID(), txId, r.id, amount]);
    await audit(tx, actor, 'receipt', r.id, 'update', `${r.number}: Zahlung über Payrexx (${amount.toFixed(2)} ${r.currency}) eingegangen`);
    await syncReceiptPayments(tx, [r.id], actor);
    return true;
  });
  return { status: g.status, booked };
}

/** Alle noch nicht bestätigten Zahlungsseiten einer Rechnung nachfragen (höchstens die letzten 5) */
export async function refreshReceiptGateways(db: Db, cfg: PayrexxConfig, receiptId: string): Promise<boolean> {
  const rows = (await db.query("SELECT id FROM payrexx_gateway WHERE receipt_id = $1 AND status <> 'confirmed' ORDER BY created_at DESC LIMIT 5", [receiptId])).rows;
  let any = false;
  for (const x of rows) if ((await bookGateway(db, cfg, receiptId, Number(x.id))).booked) any = true;
  return any;
}

/* ------------------------------------------------------------------------------- Seiten für Zahlende */
function page(status: number, title: string, text: string): RawResponse {
  const html = `<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)}</title><style>body{font-family:system-ui,-apple-system,sans-serif;max-width:32rem;margin:15vh auto;padding:0 1.5rem;color:#1f2937;line-height:1.5}h1{font-size:1.5rem}</style></head><body><h1>${esc(title)}</h1><p>${esc(text)}</p></body></html>`;
  return new RawResponse(status, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'", 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }, html);
}

const hits = new Map<string, number[]>();
function limited(key: string, max: number): boolean {
  const now = Date.now();
  const list = (hits.get(key) ?? []).filter((t) => now - t < 15 * 60_000);
  list.push(now);
  hits.set(key, list);
  if (hits.size > 10_000) hits.clear();
  return list.length > max;
}
export const resetPayrexxThrottle = () => hits.clear();

/** Referenz aus der Payrexx-Rückmeldung (JSON oder Formular); nur sie zählt */
async function webhookRef(req: Req): Promise<string> {
  const ct = String(req.raw.headers['content-type'] ?? '');
  if (ct.startsWith('application/json')) {
    const b = await req.body();
    const t = isRecord(b) && isRecord(b.transaction) ? b.transaction : null;
    return t && typeof t.referenceId === 'string' ? t.referenceId : '';
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req.raw) {
    size += (c as Buffer).length;
    if (size > 256_000) break;
    chunks.push(c as Buffer);
  }
  return new URLSearchParams(Buffer.concat(chunks).toString('utf8')).get('transaction[referenceId]') ?? '';
}

export function registerPayrexxRoutes(r: Router, { db, config, log }: AppDeps & { log: (m: string) => void }, onShopOrder: (orderId: string) => Promise<unknown>): void {
  const keys = new KeyRing(config.instanceKey);
  /* --------------------------------------------------------------------------- Link für das Beleg-PDF */
  r.get('/api/v1/receipts/:id/payrexx-link', async (req) => {
    const actor = actorOf(req);
    if (!actor.user.permissions.includes('receipts.read') && actor.user.role !== 'admin') throw new ApiError('forbidden', 'Keine Berechtigung.');
    const id = req.params.id ?? '';
    if (!UUID.test(id)) throw new ApiError('validation', 'Ungültiger Beleg.');
    return { ...(await payrexxLinkFor(db, config, keys, id)), portalUrl: config.portalOrigin ?? null };
  });

  /* --------------------------------------------------------------------------- Klick auf „Jetzt online bezahlen“ */
  r.get(
    '/api/v1/pay/:id/:token',
    async (req) => {
      const id = (req.params.id ?? '').toLowerCase();
      const token = req.params.token ?? '';
      if (limited(`pay:${req.ip ?? '-'}`, 60)) return page(429, 'Zu viele Aufrufe', 'Bitte in einigen Minuten erneut versuchen.');
      if (!UUID.test(id) || !keys.available) return page(404, 'Link ungültig', 'Dieser Zahlungslink ist ungültig.');
      const want = Buffer.from(payToken(keys, id));
      const got = Buffer.from(token);
      if (got.length !== want.length || !timingSafeEqual(got, want)) return page(404, 'Link ungültig', 'Dieser Zahlungslink ist ungültig.');
      const cfg = await payrexxConfigOf(db, config, keys);
      if (!cfg) return page(503, 'Online-Zahlung nicht verfügbar', 'Bitte bezahlen Sie die Rechnung per Banküberweisung (QR-Rechnung).');
      const back = String(req.query.get('r') ?? '');
      try {
        await refreshReceiptGateways(db, cfg, id);
      } catch (e) {
        log(`[payrexx] Nachfrage fehlgeschlagen: ${(e as Error).message}`);
      }
      const actor = await systemActor(db);
      const [rec] = await loadRecords<Receipt>(db, receipts as never, [id], actor);
      if (!rec || rec.type !== 'invoice' || rec.area !== 'sales' || rec.status === 'cancelled') return page(404, 'Link ungültig', 'Zu diesem Link gibt es keine offene Rechnung.');
      const open = receiptTotals(rec).open;
      const cents = Math.round(open * 100);
      if (rec.paymentStatus === 'paid' || cents <= 0) return page(200, 'Bereits bezahlt', `Die Rechnung ${rec.number} ist bezahlt. Vielen Dank!`);
      if (back === 'success') return page(200, 'Vielen Dank', `Ihre Zahlung für die Rechnung ${rec.number} wird von Payrexx noch bestätigt. Sie müssen nichts weiter tun.`);
      const reuse = (await db.query("SELECT link FROM payrexx_gateway WHERE receipt_id = $1 AND amount_cents = $2 AND currency = $3 AND status IN ('', 'waiting') AND created_at > now() - interval '30 days' ORDER BY created_at DESC LIMIT 1", [id, cents, rec.currency])).rows[0];
      if (reuse) return new RawResponse(302, { Location: String(reuse.link), 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }, null);
      if (limited(`pay-new:${id}`, 10)) return page(429, 'Zu viele Aufrufe', 'Bitte in einigen Minuten erneut versuchen.');
      const [c] = rec.contactId ? await loadRecords<import('@cmx/contracts').Contact>(db, contacts as never, [rec.contactId], actor) : [];
      const person = c ? (c.persons.find((p) => p.isDefault) ?? c.persons[0] ?? null) : null;
      const email = receiptEmails(c)[0] ?? '';
      const self = payUrl(config, keys, id);
      let gw: PayrexxGateway;
      try {
        gw = await createGateway(cfg, {
          amountCents: cents,
          currency: rec.currency,
          referenceId: `receipt:${id}`,
          purpose: `Rechnung ${rec.number}`.slice(0, 200),
          successUrl: `${self}?r=success`,
          failedUrl: `${self}?r=failed`,
          cancelUrl: `${self}?r=cancel`,
          email,
          company: c?.kind === 'organization' ? c.companyName : '',
          firstName: person?.firstName ?? '',
          lastName: person?.lastName ?? '',
        });
      } catch (e) {
        log(`[payrexx] Zahlungsseite nicht angelegt: ${(e as Error).message}`);
        return page(502, 'Online-Zahlung gerade nicht möglich', 'Bitte später erneut versuchen oder per Banküberweisung (QR-Rechnung) bezahlen.');
      }
      if (!gw.link) return page(502, 'Online-Zahlung gerade nicht möglich', 'Bitte später erneut versuchen oder per Banküberweisung (QR-Rechnung) bezahlen.');
      await db.query('INSERT INTO payrexx_gateway (id, receipt_id, amount_cents, currency, link, status) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (id) DO NOTHING', [gw.id, id, cents, rec.currency, gw.link, gw.status.slice(0, 40)]);
      return new RawResponse(302, { Location: gw.link, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }, null);
    },
    { public: true },
  );

  /* --------------------------------------------------------------------------- Rückmeldung von Payrexx */
  // Payrexx ruft diese Adresse nach jeder Zahlung auf (alte Shop-Adresse /api/v1/shop/payrexx gilt weiter).
  // Der Inhalt wird nicht geglaubt: nur die Referenz zählt, der Zustand kommt immer aus einer Nachfrage bei Payrexx.
  const webhook = async (req: Req) => {
    if (limited(`payrexx:${req.ip ?? '-'}`, 300)) return { ok: true };
    const ref = await webhookRef(req);
    try {
      if (UUID.test(ref)) await onShopOrder(ref);
      else if (/^receipt:/.test(ref) && UUID.test(ref.slice(8))) {
        const cfg = await payrexxConfigOf(db, config, keys);
        if (cfg) await refreshReceiptGateways(db, cfg, ref.slice(8).toLowerCase());
      }
    } catch (e) {
      log(`[payrexx] Rückmeldung: ${(e as Error).message}`);
    }
    return { ok: true };
  };
  r.post('/api/v1/payrexx/webhook', webhook, { public: true, noCsrf: true });
  r.post('/api/v1/shop/payrexx', webhook, { public: true, noCsrf: true });

  /* --------------------------------------------------------------------------- Einstellungen (Administration) */
  const requireAdmin = (req: Req) => {
    const actor = actorOf(req);
    if (actor.user.role !== 'admin') throw new ApiError('forbidden', 'Nur für die Administration.');
    return actor;
  };
  const dto = async (q: Queryable): Promise<PayrexxSettings> => {
    const s = (await q.query('SELECT payrexx_secret IS NOT NULL AS configured, payrexx_look, version FROM shop_settings WHERE id = 1')).rows[0];
    return { instance: (await loadSettings(q)).receiptPrint.payrexxInstance, configured: !!s.configured, lookAndFeel: s.payrexx_look as string, webhookUrl: webhookUrl(config), version: Number(s.version) };
  };
  r.get('/api/v1/payrexx-settings', async (req) => {
    requireAdmin(req);
    return dto(db);
  });
  r.put('/api/v1/payrexx-settings', async (req) => {
    const actor = requireAdmin(req);
    const b = await req.body();
    if (!isRecord(b) || typeof b.version !== 'number' || typeof b.secret !== 'string') throw new ApiError('validation', 'Angaben fehlen.');
    const secret = b.secret.trim();
    if (secret.length > 200 || /[\s\u0000-\u001f]/.test(secret)) throw new ApiError('validation', 'Payrexx-API-Schlüssel ungültig.', [{ field: 'secret', message: 'API-Schlüssel ungültig.' }]);
    if (!keys.available) throw new ApiError('unavailable', 'Instanzschlüssel fehlt – der API-Schlüssel kann nicht verschlüsselt werden.');
    return withTx(db, async (tx: Tx) => {
      const cur = (await tx.query('SELECT version FROM shop_settings WHERE id = 1 FOR UPDATE')).rows[0];
      if (Number(cur.version) !== b.version) throw new ApiError('conflict', 'Die Einstellungen wurden inzwischen geändert. Bitte neu laden.');
      await tx.query('UPDATE shop_settings SET payrexx_secret = $1, version = version + 1, updated_at = now(), updated_by = $2 WHERE id = 1', [
        secret ? encField(keys.sharedKey(), 'shop_settings', 'payrexx_secret', '1', secret) : null,
        actor.user.id,
      ]);
      await audit(tx, actor, 'settings', actor.user.id, 'update', secret ? 'Payrexx-API-Schlüssel gesetzt' : 'Payrexx-API-Schlüssel entfernt');
      return dto(tx);
    });
  });
  r.put('/api/v1/payrexx-settings/look', async (req) => {
    const actor = requireAdmin(req);
    const b = await req.body();
    if (!isRecord(b) || typeof b.version !== 'number' || typeof b.lookAndFeel !== 'string') throw new ApiError('validation', 'Angaben fehlen.');
    const look = b.lookAndFeel.trim();
    if (!PAYREXX_LOOK_RE.test(look)) throw new ApiError('validation', PAYREXX_LOOK_ERROR, [{ field: 'lookAndFeel', message: PAYREXX_LOOK_ERROR }]);
    return withTx(db, async (tx: Tx) => {
      const cur = (await tx.query('SELECT version FROM shop_settings WHERE id = 1 FOR UPDATE')).rows[0];
      if (Number(cur.version) !== b.version) throw new ApiError('conflict', 'Die Einstellungen wurden inzwischen geändert. Bitte neu laden.');
      await tx.query('UPDATE shop_settings SET payrexx_look = $1, version = version + 1, updated_at = now(), updated_by = $2 WHERE id = 1', [look, actor.user.id]);
      await audit(tx, actor, 'settings', actor.user.id, 'update', look ? 'Payrexx Look & Feel gesetzt' : 'Payrexx Look & Feel entfernt');
      return dto(tx);
    });
  });
  r.post('/api/v1/payrexx-settings/check', async (req) => {
    requireAdmin(req);
    if (limited(`payrexx-check:${req.ip ?? '-'}`, 20)) throw new ApiError('unavailable', 'Bitte einige Minuten warten.');
    const instance = (await loadSettings(db)).receiptPrint.payrexxInstance;
    if (!instance) throw new ApiError('validation', 'Zuerst die Payrexx-Instanz eintragen (Druckvorlage).');
    const cfg = await payrexxConfigOf(db, config, keys);
    if (!cfg) throw new ApiError('validation', 'Zuerst den API-Schlüssel speichern.');
    try {
      await checkAccess(cfg);
    } catch (e) {
      throw new ApiError('unavailable', e instanceof PayrexxError ? e.message : 'Payrexx ist nicht erreichbar.');
    }
    return { ok: true, instance };
  });
}
