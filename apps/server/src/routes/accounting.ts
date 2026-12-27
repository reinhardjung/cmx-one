/**
 * Regel 135: Übergabe an das Buchhaltungsprogramm. Einstellungen nur für die Administration, Übergabe mit den Rechten auf
 * Zahlungen, Belege und Dateien. Über MCP und KI-Assistent nicht erreichbar.
 */
import {
  ACCOUNTING_PROGRAM_TEXT, ACCOUNTING_RATES, ApiError, abacusArchive, accountingFileName, accountingIssues, accountingItems, accountingReady, bananaArchive, writeZip,
  type AccountingProgram, type AccountingSettingsInput, type AccountingStatus, type Contact,
} from '@cmx/contracts';
import { createHash } from 'node:crypto';
import { Bexio, bexioLoginUrl, exchangeBexioCode, forgetBexioTokens, secretField, storeBexioTokens } from '../accounting/bexio-client';
import { transferToBexio } from '../accounting/bexio-transfer';
import { accountingSettings, accountingSource, bexioRedirect, loadPartners, markTransferred, savePartners } from '../accounting/store';
import { zurichToday } from '../agreements';
import { actorOf, type AppDeps } from '../app';
import { audit } from '../audit';
import { decField, encField } from '../auth/keys';
import { randomToken } from '../auth/oidc';
import { withTx } from '../db/pool';
import { loadRecords, requirePerm } from '../engine/repo';
import type { Actor } from '../engine/types';
import { isRecord } from '../engine/values';
import { contacts } from '../entities';
import { RawResponse, type Req, type Router } from '../http/http';
import { receiptFileSource } from './bookkeeping';

const AUDIT_ID = '00000000-0000-0000-0000-000000000005';
const STATE_COOKIE = 'cmx_bexio';
const sha = (s: string) => createHash('sha256').update(s).digest();
const text = (v: unknown, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

function settingsInput(b: unknown): AccountingSettingsInput {
  if (!isRecord(b)) throw new ApiError('validation', 'Bitte Eingaben prüfen.');
  const codes = (Array.isArray(b.vatCodes) ? b.vatCodes : []).filter(isRecord);
  return {
    program: (text(b.program) || null) as AccountingProgram | null,
    receivables: text(b.receivables), payables: text(b.payables), revenue: text(b.revenue), expense: text(b.expense),
    vatCodes: ACCOUNTING_RATES.map((rate) => {
      const c = codes.find((x) => x.rate === rate);
      return { rate, sales: text(c?.sales), purchase: text(c?.purchase) };
    }),
    banks: (Array.isArray(b.banks) ? b.banks : []).filter(isRecord).slice(0, 200).map((x) => ({ bankAccountId: text(x.bankAccountId), account: text(x.account) })),
    bexioClientId: text(b.bexioClientId),
    bexioClientSecret: text(b.bexioClientSecret, 500) || undefined,
    expectedVersion: Number(b.expectedVersion),
  };
}
const yearOf = (req: Req) => {
  const year = Number(req.params.year);
  if (!Number.isInteger(year) || year < 2000 || year > 2100) throw new ApiError('validation', 'Bitte ein Jahr wählen.');
  return year;
};

export function registerAccountingRoutes(r: Router, { db, config, log }: AppDeps): void {
  const admin = (actor: Actor) => {
    if (actor.user.role !== 'admin') throw new ApiError('forbidden', 'Nur für die Administration.');
    return actor;
  };
  const secure = config.cookieSecure ? '; Secure' : '';
  let running = false;
  /** Immer nur eine Übergabe, sonst könnte ein Beleg doppelt hinausgehen */
  const alone = async <T>(work: () => Promise<T>): Promise<T> => {
    if (running) throw new ApiError('conflict', 'Eine Übergabe läuft gerade. Bitte gleich nochmals versuchen.');
    running = true;
    try {
      return await work();
    } finally {
      running = false;
    }
  };

  r.get('/api/v1/accounting/settings', async (req) => {
    admin(actorOf(req));
    return accountingSettings(db, config);
  });

  r.put('/api/v1/accounting/settings', async (req) => {
    const actor = admin(actorOf(req));
    const x = settingsInput(await req.body());
    return withTx(db, async (tx) => {
      await tx.query('INSERT INTO accounting_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING');
      const { version } = (await tx.query('SELECT version FROM accounting_settings WHERE id = 1 FOR UPDATE')).rows[0];
      if (version !== x.expectedVersion) throw new ApiError('conflict', 'Die Einstellungen wurden inzwischen geändert. Bitte neu laden.');
      const cur = await accountingSettings(tx, config);
      const errs = accountingIssues(x, cur.bexio.secretConfigured);
      if (errs.length) throw new ApiError('validation', 'Bitte Eingaben prüfen.', errs);
      await tx.query('UPDATE accounting_settings SET program = $1, receivables = $2, payables = $3, revenue = $4, expense = $5, version = version + 1, updated_at = now() WHERE id = 1', [x.program, x.receivables, x.payables, x.revenue, x.expense]);
      for (const v of x.vatCodes) await tx.query('INSERT INTO accounting_vat_code (rate, sales, purchase) VALUES ($1, $2, $3) ON CONFLICT (rate) DO UPDATE SET sales = EXCLUDED.sales, purchase = EXCLUDED.purchase', [v.rate, v.sales, v.purchase]);
      await tx.query('DELETE FROM accounting_bank_account');
      for (const b of cur.banks) {
        const account = x.banks.find((y) => y.bankAccountId === b.bankAccountId)?.account;
        if (account) await tx.query('INSERT INTO accounting_bank_account (bank_account_id, account) VALUES ($1, $2)', [b.bankAccountId, account]);
      }
      // andere App bei bexio: die alte Verbindung gilt nicht mehr
      if (x.bexioClientId !== cur.bexio.clientId || x.bexioClientSecret) {
        await forgetBexioTokens(tx);
        await tx.query('UPDATE accounting_bexio SET client_id = $1, client_secret = coalesce($2, client_secret) WHERE id = 1', [x.bexioClientId, x.bexioClientSecret ? encField(req.keys.sharedKey(), ...secretField('client_secret'), x.bexioClientSecret) : null]);
      }
      await audit(tx, actor, 'settings', AUDIT_ID, 'update', `Buchhaltung: ${x.program ? ACCOUNTING_PROGRAM_TEXT[x.program] : 'kein Programm'}${x.bexioClientSecret ? ', Zugang zu bexio ersetzt' : ''}`);
      return accountingSettings(tx, config);
    });
  });

  r.get('/api/v1/accounting/status/:year', async (req): Promise<AccountingStatus> => {
    const actor = actorOf(req);
    for (const p of ['payments.read', 'receipts.read']) requirePerm(actor, p);
    const year = yearOf(req);
    const s = await accountingSettings(db, config);
    if (!s.program) return { program: null, ready: false, open: 0, done: 0, notes: [] };
    return withTx(db, async (tx) => {
      const { items, notes } = accountingItems(await accountingSource(tx, actor, s, year, 'new'));
      const done = Number((await tx.query('SELECT count(*) AS n FROM accounting_transfer WHERE program = $1 AND NOT pending AND extract(year FROM booked_on) = $2::int', [s.program, year])).rows[0].n);
      return { program: s.program, ready: accountingReady(s), open: items.length, done, notes };
    });
  });

  r.post('/api/v1/accounting/export/:year', async (req) => {
    const actor = actorOf(req);
    for (const p of ['payments.read', 'receipts.read', 'files.read', 'receipts.write']) requirePerm(actor, p);
    const year = yearOf(req);
    const b = await req.body();
    const scope = isRecord(b) && b.scope === 'all' ? 'all' : 'new';
    return alone(async () => {
      const s = await accountingSettings(db, config);
      const program = s.program;
      if (!program || program === 'bexio' || !accountingReady(s)) throw new ApiError('validation', 'Zuerst unter Einstellungen → Buchhaltung die Konten eintragen.');
      const { zip, name } = await withTx(db, async (tx) => {
        const source = { ...(await accountingSource(tx, actor, s, year, scope)), ...receiptFileSource(tx, actor, config.storageDir) };
        const today = await zurichToday(tx);
        const fileName = accountingFileName(program, year, today);
        let entries;
        let count: number;
        if (program === 'banana') {
          const x = await bananaArchive(source);
          for (const i of x.items) await markTransferred(tx, program, actor.user.id, { receiptId: i.receipt.id, gross: i.gross, bookedOn: i.bookedOn });
          await tx.query('INSERT INTO accounting_payment_transfer (transaction_id) SELECT unnest($1::uuid[]) ON CONFLICT (transaction_id) DO UPDATE SET transferred_at = now()', [x.payments.map((p) => p.transaction.id)]);
          ({ entries } = x);
          count = x.items.length;
        } else {
          const known = await loadPartners(tx, program);
          const people = await loadRecords<Contact>(tx, contacts as never, [...new Set(source.receipts.flatMap((v) => (v.contactId ? [v.contactId] : [])))], actor);
          const x = await abacusArchive({ ...source, ...known, contacts: new Map(people.map((c) => [c.id, c])) });
          await savePartners(tx, program, x.partners);
          for (const i of x.items) await markTransferred(tx, program, actor.user.id, { receiptId: i.receipt.id, gross: i.gross, bookedOn: i.bookedOn, externalId: String(x.numbers.get(i.receipt.id)) });
          ({ entries } = x);
          count = x.items.length;
        }
        if (!entries.length) throw new ApiError('validation', 'Für dieses Jahr gibt es nichts Neues zu übergeben.');
        // zuerst die Datei, dann der Abschluss: Scheitert sie, gilt nichts als übergeben
        const data = await writeZip(entries);
        await audit(tx, actor, 'payments', String(year), 'export', `${fileName}: ${count} Belege`);
        return { zip: data, name: fileName };
      });
      return new RawResponse(200, { 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="${name}"`, 'Cache-Control': 'no-store' }, Buffer.from(zip));
    });
  });

  /* ------------------------------------------------------------------------------- bexio */
  r.post('/api/v1/accounting/bexio/connect', async (req) => {
    const actor = admin(actorOf(req));
    const s = await accountingSettings(db, config);
    if (s.program !== 'bexio' || !s.bexio.clientId || !s.bexio.secretConfigured) throw new ApiError('validation', 'Zuerst Client-ID und Client-Secret speichern.');
    const state = randomToken();
    await db.query('DELETE FROM accounting_bexio_login WHERE expires_at < now()');
    await db.query("INSERT INTO accounting_bexio_login (state_hash, user_id, expires_at) VALUES ($1, $2, now() + interval '10 minutes')", [sha(state), actor.user.id]);
    // Rückkehr ist eine Navigation von bexio aus, darum SameSite=Lax wie bei der Anmeldung
    return new RawResponse(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Set-Cookie': `${STATE_COOKIE}=${state}; Path=/auth; HttpOnly; SameSite=Lax; Max-Age=600${secure}` }, JSON.stringify({ url: bexioLoginUrl(s.bexio.clientId, bexioRedirect(config), state) }));
  });

  r.get('/auth/bexio', async (req) => {
    const back = (result: 'ok' | 'cancelled' | 'failed') => new RawResponse(302, { Location: `/?bexio=${result}`, 'Set-Cookie': `${STATE_COOKIE}=; Path=/auth; HttpOnly; SameSite=Lax; Max-Age=0${secure}` }, null);
    const state = req.query.get('state') ?? '';
    const code = req.query.get('code') ?? '';
    if (!state || state !== req.cookies[STATE_COOKIE]) return back('failed');
    const login = (await db.query('DELETE FROM accounting_bexio_login l USING app_user u WHERE l.state_hash = $1 AND u.id = l.user_id RETURNING l.expires_at > now() AS valid, u.id, u.display_name, u.email, u.role, u.active', [sha(state)])).rows[0];
    if (!login?.valid || !login.active || login.role !== 'admin') return back('failed');
    if (req.query.get('error')) return back('cancelled');
    if (!code || code.length > 4000) return back('failed');
    try {
      const b = (await db.query('SELECT client_id, client_secret FROM accounting_bexio WHERE id = 1')).rows[0];
      const t = await exchangeBexioCode(b.client_id, decField(req.keys.sharedKey(), ...secretField('client_secret'), b.client_secret), code, bexioRedirect(config));
      if (!t?.refresh) return back('failed');
      const profile = (await new Bexio(async () => t.access).get<{ id: number; name: string }[]>('/2.0/company_profile'))[0];
      const company = { id: t.company?.id ?? `${profile?.id ?? ''} ${profile?.name ?? ''}`.trim(), name: (profile?.name || t.company?.name || 'bexio').slice(0, 200) };
      await withTx(db, async (tx) => {
        await storeBexioTokens(tx, req.keys, t);
        await tx.query('UPDATE accounting_bexio SET company = $1 WHERE id = 1', [company.name]);
        const before = (await tx.query('SELECT bexio_company_id FROM accounting_settings WHERE id = 1 FOR UPDATE')).rows[0]?.bexio_company_id as string | null;
        // andere Firma (zum Beispiel zuerst das Testkonto): dort ist noch nichts übergeben
        if (before && before !== company.id) for (const table of ['accounting_transfer', 'accounting_partner']) await tx.query(`DELETE FROM ${table} WHERE program = 'bexio'`);
        await tx.query('UPDATE accounting_settings SET bexio_company_id = $1 WHERE id = 1', [company.id]);
        await audit(tx, { user: { id: login.id, displayName: login.display_name, email: login.email, role: login.role, permissions: [] }, ip: req.ip }, 'settings', AUDIT_ID, 'update', `Buchhaltung: mit bexio verbunden (${company.name})`);
      });
      return back('ok');
    } catch (e) {
      log?.(`[bexio] Verbindung fehlgeschlagen: ${(e as Error).message}`);
      return back('failed');
    }
  }, { public: true });

  r.post('/api/v1/accounting/bexio/disconnect', async (req) => {
    const actor = admin(actorOf(req));
    await forgetBexioTokens(db);
    await audit(db, actor, 'settings', AUDIT_ID, 'update', 'Buchhaltung: Verbindung mit bexio getrennt');
    return accountingSettings(db, config);
  });

  r.post('/api/v1/accounting/bexio/transfer/:year', async (req) => {
    const actor = actorOf(req);
    for (const p of ['payments.read', 'receipts.read', 'files.read', 'receipts.write']) requirePerm(actor, p);
    const year = yearOf(req);
    return alone(async () => {
      const s = await accountingSettings(db, config);
      if (s.program !== 'bexio' || !accountingReady(s)) throw new ApiError('validation', 'Zuerst unter Einstellungen → Buchhaltung mit bexio verbinden.');
      const source = await withTx(db, (tx) => accountingSource(tx, actor, s, year, 'new'));
      const result = await transferToBexio({ db, bexio: Bexio.stored(db, req.keys), actor, storageDir: config.storageDir }, s, source.currency, accountingItems(source).items);
      if (result.transferred) await audit(db, actor, 'payments', String(year), 'export', `An bexio übergeben: ${result.transferred} Belege`);
      return result;
    });
  });
}
