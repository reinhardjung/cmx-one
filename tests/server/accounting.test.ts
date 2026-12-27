import { EMPTY_ACCOUNTING, readZip, type AccountingProgram, type AccountingSettingsInput, type CmxApi, type Receipt } from '@cmx/contracts';
import { describe, expect, it } from 'vitest';
import { startFakeBexio } from './fake-bexio';
import { Client, startServer, type TestServer } from './helpers';

/** Regel 135: Übergabe an Banana, Abacus und bexio mit erfundenen Belegen */
const codes = (sales: string, purchase: string) => EMPTY_ACCOUNTING.vatCodes.map((v) => (v.rate === 8.1 ? { rate: 8.1, sales, purchase } : v));
const settings = (program: AccountingProgram | null, o: Partial<AccountingSettingsInput> = {}): AccountingSettingsInput => ({
  ...EMPTY_ACCOUNTING, program, receivables: '1100', payables: '2000', revenue: '3400', expense: '4400', vatCodes: codes('V81', 'M81'), bexioClientId: '', expectedVersion: 0, ...o,
});
async function open(): Promise<{ s: TestServer; c: Client; api: CmxApi }> {
  const s = await startServer();
  const c = new Client(s.url);
  await c.login();
  // nur die Belege dieses Tests zählen
  await s.db.query('UPDATE receipt SET deleted_at = now()');
  return { s, c, api: c.api() };
}
async function receipt(api: CmxApi, o: Record<string, unknown>): Promise<Receipt> {
  const base = await api.receipts.get('00000000-0005-4000-8000-000000000002');
  const { id: _i, version: _v, ...rest } = base;
  const position = { ...base.positions[0]!, id: crypto.randomUUID(), kind: 'article', articleId: null, quantity: 1, unitPrice: 1000, discountPercent: 0, discountAmount: null, vatPercent: 8.1, timeEntryId: null, taskId: null };
  return api.receipts.save({ data: { ...rest, area: 'sales', type: 'invoice', origin: 'created', status: 'sent', number: '', subject: 'Wartung <März>', billingAddressId: null, projectId: null, currency: 'CHF', vatIncluded: false, manualAmount: null, partialPayments: [], fileIds: [], notes: [], receiptDate: '2026-03-10', dueDate: '2026-04-09', servicePeriod: '2026-03', serviceFrom: null, serviceTo: null, filingYear: null, positions: [position], ...o } as never });
}
const purchase = { area: 'purchase', origin: 'received', status: 'accepted', subject: 'Hosting' };

describe('Regel 135: Buchhaltung', () => {
  it('Einstellungen nur für die Administration, geprüft und mit Version', async () => {
    const { s, api } = await open();
    expect(await api.bookkeeping.settings()).toMatchObject({ program: null, version: 0, bexio: { secretConfigured: false, company: null, redirectUrl: `${s.config.publicOrigin}/auth/bexio` } });
    await expect(api.bookkeeping.saveSettings(settings('banana', { revenue: '' }))).rejects.toMatchObject({ code: 'validation', fieldErrors: [{ field: 'revenue' }] });
    await expect(api.bookkeeping.saveSettings(settings('sap' as never))).rejects.toMatchObject({ code: 'validation' });
    const bank = (await api.bookkeeping.settings()).banks[0]!.bankAccountId;
    expect(await api.bookkeeping.saveSettings(settings('banana', { banks: [{ bankAccountId: bank, account: '1020' }, { bankAccountId: crypto.randomUUID(), account: '9' }] }))).toMatchObject({ program: 'banana', version: 1, vatCodes: codes('V81', 'M81'), banks: expect.arrayContaining([{ bankAccountId: bank, account: '1020' }]) });
    await expect(api.bookkeeping.saveSettings(settings('banana'))).rejects.toMatchObject({ code: 'conflict' });
    const ro = new Client(s.url);
    await ro.login('readonly');
    await expect(ro.api().bookkeeping.settings()).rejects.toMatchObject({ code: 'forbidden' });
    await expect(ro.api().bookkeeping.saveSettings(settings(null))).rejects.toMatchObject({ code: 'forbidden' });
    await expect(ro.api().bookkeeping.exportFile(2026, 'new')).rejects.toMatchObject({ code: 'forbidden' });
  });

  it('Banana: nur neue Belege, danach übergeben; Änderungen werden gemeldet', async () => {
    const { s, api } = await open();
    await expect(api.bookkeeping.exportFile(2026, 'new')).rejects.toMatchObject({ code: 'validation' });
    await api.bookkeeping.saveSettings(settings('banana'));
    const a = await receipt(api, {});
    await receipt(api, purchase);
    expect(await api.bookkeeping.status(2026)).toMatchObject({ program: 'banana', ready: true, open: 2, done: 0 });
    expect(await api.bookkeeping.status(2025)).toMatchObject({ open: 0 });
    const z = await api.bookkeeping.exportFile(2026, 'new');
    expect(z.fileName).toMatch(/^Banana 2026 vom \d\d\.\d\d\.\d{4}\.zip$/);
    const zip = await readZip(new Uint8Array(await z.blob.arrayBuffer()));
    const rows = new TextDecoder().decode(zip.find((e) => e.name === 'Buchungen 2026.txt')!.data).trim().split('\r\n').slice(1).map((l) => l.split('\t'));
    expect(rows.map((x) => [x[0], x[4], x[5], x[6], x[7]])).toEqual(expect.arrayContaining([['2026-03-10', '1100', '3400', '1081.00', 'V81'], ['2026-03-10', '4400', '2000', '1081.00', 'M81']]));
    expect(zip.some((e) => rows.some((x) => x[9] === e.name))).toBe(true);
    expect(await api.bookkeeping.status(2026)).toMatchObject({ open: 0, done: 2 });
    await expect(api.bookkeeping.exportFile(2026, 'new')).rejects.toMatchObject({ code: 'validation' });
    expect((await api.bookkeeping.exportFile(2026, 'all')).fileName).toBe(z.fileName);
    await s.db.query("UPDATE receipt SET status = 'cancelled' WHERE id = $1", [a.id]);
    expect((await api.bookkeeping.status(2026)).notes).toEqual([{ receiptId: a.id, label: a.number, text: 'nach der Übergabe storniert' }]);
  });

  it('Abacus: Kunde nur beim ersten Mal, Nummern bleiben', async () => {
    const { s, api } = await open();
    await api.bookkeeping.saveSettings(settings('abacus', { vatCodes: codes('311', '111') }));
    await receipt(api, {});
    const load = async (scope: 'new' | 'all') => readZip(new Uint8Array(await (await api.bookkeeping.exportFile(2026, scope)).blob.arrayBuffer()));
    const first = await load('new');
    expect(first.map((e) => e.name)).toEqual(['Anleitung.txt', '1 Kunden.xml', '2 Kundenrechnungen.xml', '3 PDF zu Kundenrechnungen.zip']);
    const numbers = async () => (await s.db.query('SELECT external_id FROM accounting_transfer UNION ALL SELECT external_id FROM accounting_partner')).rows.map((x) => x.external_id);
    const before = await numbers();
    expect(before).toHaveLength(2);
    await receipt(api, { receiptDate: '2026-03-11' });
    expect((await load('new')).map((e) => e.name)).not.toContain('1 Kunden.xml');
    expect(await numbers()).toEqual(expect.arrayContaining(before));
    expect(new TextDecoder().decode((await load('all')).find((e) => e.name === '2 Kundenrechnungen.xml')!.data).match(/<DocumentCode>/g)).toHaveLength(2);
  });

  describe('bexio', () => {
    async function connected() {
      const x = await open();
      const bexio = await startFakeBexio();
      const { api, c, s } = x;
      await api.bookkeeping.saveSettings(settings('bexio', { vatCodes: codes('UN81', 'VM81'), bexioClientId: 'app-1', bexioClientSecret: 'geheim-1' }));
      const connect = async () => {
        const u = new URL((await api.bookkeeping.bexioConnect()).url);
        return c.fetch(`${s.url}/auth/bexio?state=${u.searchParams.get('state')}&code=code-1`, { redirect: 'manual' });
      };
      return { ...x, bexio, connect };
    }

    it('Verbindung: an Browser gebunden, einmal gültig, Geheimnisse verschlüsselt', async () => {
      const { s, c, api, connect } = await connected();
      expect((await c.fetch(`${s.url}/auth/bexio?state=x&code=code-1`, { redirect: 'manual' })).headers.get('location')).toBe('/?bexio=failed');
      const u = new URL((await api.bookkeeping.bexioConnect()).url);
      expect(u.searchParams.get('redirect_uri')).toBe(`${s.config.publicOrigin}/auth/bexio`);
      // fremder Browser: kein Cookie
      expect((await fetch(`${s.url}/auth/bexio?state=${u.searchParams.get('state')}&code=code-1`, { redirect: 'manual' })).headers.get('location')).toBe('/?bexio=failed');
      expect((await connect()).headers.get('location')).toBe('/?bexio=ok');
      expect((await api.bookkeeping.settings()).bexio).toMatchObject({ company: 'Muster Treuhand 4711', secretConfigured: true });
      const raw = (await s.db.query('SELECT client_secret, refresh_token, access_token FROM accounting_bexio')).rows[0];
      for (const v of Object.values(raw)) expect((v as Buffer).toString('latin1')).not.toMatch(/geheim|erneuern|zugriff/);
      expect(JSON.stringify([await api.bookkeeping.settings(), (await s.db.query('SELECT * FROM audit_log')).rows])).not.toMatch(/geheim-1|erneuern-|zugriff-/);
      expect((await api.bookkeeping.bexioDisconnect()).bexio.company).toBeNull();
      await expect(api.bookkeeping.bexioTransfer(2026)).rejects.toMatchObject({ code: 'validation' });
    });

    it('übergibt Kontakt, Rechnung und Lieferantenrechnung mit PDF genau einmal', async () => {
      const { api, bexio, connect, s } = await connected();
      await connect();
      const file = await api.files.upload(new File(['%PDF-1.4 erfunden'], 'rechnung.pdf', { type: 'application/pdf' }), { area: 'business' } as never);
      const a = await receipt(api, {});
      const b = await receipt(api, { ...purchase, originalFileId: file.id });
      const g = await receipt(api, { type: 'credit_note' });
      // Zugriff abgelaufen: wird erneuert
      await s.db.query("UPDATE accounting_bexio SET access_until = now()");
      expect(await api.bookkeeping.bexioTransfer(2026)).toEqual({ transferred: 2, remaining: 0, notes: [] });
      expect(bexio.calls).toContain('token refresh_token');
      expect(bexio.contacts).toHaveLength(1);
      expect(bexio.invoices).toEqual([expect.objectContaining({ api_reference: a.id, document_nr: a.number, contact_id: 1, kb_item_status_id: 8, is_valid_from: '2026-03-10', is_valid_to: '2026-04-09', total: '1081.00', positions: [expect.objectContaining({ account_id: 101, tax_id: 28, text: expect.stringContaining('&lt;März&gt;') })] })]);
      expect(bexio.bills).toEqual([expect.objectContaining({ supplier_id: 1, status: 'BOOKED', amount_calc: 1081, attachment_ids: ['datei-1'], line_items: [expect.objectContaining({ amount: 1081, tax_id: 29, booking_account_id: 102 })] })]);
      expect(bexio.files[0]).toContain('%PDF-1.4 erfunden');
      const st = await api.bookkeeping.status(2026);
      expect(st).toMatchObject({ open: 0, done: 2, notes: [{ receiptId: g.id }] });
      expect(await api.bookkeeping.bexioTransfer(2026)).toEqual({ transferred: 0, remaining: 0, notes: [] });
      expect((await s.db.query('SELECT external_id FROM accounting_transfer WHERE receipt_id = $1', [b.id])).rows).toEqual([{ external_id: 'r-1' }]);
      // andere Firma: dort ist noch nichts übergeben
      bexio.company = '4712';
      await connect();
      expect(await api.bookkeeping.status(2026)).toMatchObject({ open: 2, done: 0 });
    });

    it('Abbruch, Ablehnung und eigene Nummern von bexio', async () => {
      const { api, bexio, connect, s } = await connected();
      await connect();
      await receipt(api, {});
      // Abbruch nach dem Anlegen: beim nächsten Mal wird die Rechnung gefunden, nicht nochmals angelegt
      bexio.next = { path: '/2.0/kb_invoice/1/issue', status: 503 };
      await expect(api.bookkeeping.bexioTransfer(2026)).rejects.toMatchObject({ code: 'unavailable' });
      expect(await api.bookkeeping.status(2026)).toMatchObject({ open: 1, done: 0 });
      expect(await api.bookkeeping.bexioTransfer(2026)).toMatchObject({ transferred: 1 });
      expect(bexio.invoices).toHaveLength(1);
      expect(bexio.issued).toBe(1);
      bexio.autoNumber = true;
      const b = await receipt(api, { receiptDate: '2026-03-11' });
      expect(await api.bookkeeping.bexioTransfer(2026)).toMatchObject({ transferred: 1 });
      expect(bexio.invoices[1]).toMatchObject({ api_reference: b.id });
      expect(bexio.invoices[1]).not.toHaveProperty('document_nr');
      // zu viele Anfragen: warten; Ablehnung: Hinweis am Beleg
      await receipt(api, { ...purchase, receiptDate: '2026-03-12' });
      bexio.next = { path: '/3.0/users/me', status: 429 };
      expect(await api.bookkeeping.bexioTransfer(2026)).toMatchObject({ transferred: 1 });
      const c = await receipt(api, { ...purchase, receiptDate: '2026-03-13' });
      bexio.next = { path: '/4.0/purchase/bills', status: 422, body: { message: 'Zeitraum geschlossen' } };
      expect(await api.bookkeeping.bexioTransfer(2026)).toEqual({ transferred: 0, remaining: 0, notes: [{ receiptId: c.id, label: c.number, text: 'von bexio nicht angenommen: Zeitraum geschlossen' }] });
      // Verbindung in bexio entzogen
      bexio.revoked = true;
      await s.db.query("UPDATE accounting_bexio SET access_until = now()");
      await expect(api.bookkeeping.bexioTransfer(2026)).rejects.toMatchObject({ code: 'unavailable', message: expect.stringContaining('neu verbinden') });
      expect((await api.bookkeeping.settings()).bexio.company).toBeNull();
    });

    it('unbekanntes Konto oder falscher MWST-Code: nichts wird übergeben', async () => {
      const { api, bexio, connect } = await connected();
      await connect();
      await receipt(api, {});
      await api.bookkeeping.saveSettings(settings('bexio', { revenue: '3999', vatCodes: codes('XX', 'VM81'), bexioClientId: 'app-1', expectedVersion: 1 }));
      await expect(api.bookkeeping.bexioTransfer(2026)).rejects.toMatchObject({ code: 'validation', message: expect.stringMatching(/3999.*XX/) });
      expect(bexio.invoices).toHaveLength(0);
    });
  });
});
