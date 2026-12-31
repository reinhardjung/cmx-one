import { readZip, receiptFolderPath, renderReceiptPdf, type Contact, type PaymentPart, type ReceiptInboxInput, type ReceiptPdfData } from '@cmx/contracts';
import { camt053 } from '@cmx/fixtures/camt';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { KeyRing } from '../../apps/server/src/auth/keys';
import { ImapSession } from '../../apps/server/src/mail/imap';
import { pollReceiptInbox, receiptInboxHooks } from '../../apps/server/src/mail/receipt-inbox';
import { fileSentReceipts } from '../../apps/server/src/mail/sent-receipts';
import { EICAR, fakeClamd } from './fake-clamd';
import { fakeImap as fakeImapServer, testCert } from './fake-imap';
import { Client, startServer } from './helpers';

/** Belegeingang (Regel 133): erfundene Beispielbelege, echtes Poppler, echter IMAP-Dialog gegen einen lokalen Testserver. */
let key: Buffer;
let cert: Buffer;
let cleanup = () => undefined as void;
beforeAll(() => {
  ({ key, cert, cleanup } = testCert());
});
afterAll(() => cleanup());
afterEach(() => {
  delete receiptInboxHooks.imap;
});
const BIN = ['/usr/bin', '/usr/local/bin', '/opt/homebrew/bin'].find((d) => existsSync(`${d}/pdftotext`)) ?? '/usr/bin';

const IBAN = 'CH6630808001234567890';
const REF = '210000000003139471430009017';
interface Sample {
  type?: string;
  number?: string;
  date?: string;
  supplier?: string;
  iban?: string;
  total?: string;
  qr?: boolean;
  extra?: { label: string; value: string }[];
}
function samplePdf({ type = 'Rechnung', number = 'R-4711', date = '24.12.2026', supplier = 'Muster Hosting AG', iban = IBAN, total = '108.10', qr = true, extra = [] }: Sample = {}): Buffer {
  const payload = ['SPC', '0200', '1', iban, 'S', supplier, 'Bahnhofstrasse', '7', '8001', 'Zürich', 'CH', '', '', '', '', '', '', '', total, 'CHF', 'S', 'Meine Firma GmbH', 'Weg', '1', '6300', 'Zug', 'CH', 'QRR', REF, '', 'EPD'].join('\r\n');
  const payment: PaymentPart = { kind: 'swiss', payload, currency: 'CHF', amount: total, iban, creditorLines: [supplier, 'Bahnhofstrasse 7', '8001 Zürich'], debtorLines: ['Meine Firma GmbH', 'Weg 1', '6300 Zug'], referenceType: 'QRR', reference: REF, message: '' };
  const d: ReceiptPdfData = {
    title: `${type} ${number}`, profile: 'c5_left', letterhead: { lines: [supplier, 'Bahnhofstrasse 7', '8001 Zürich'], contact: [{ text: 'CHE-106.017.086 MWST' }], logo: null }, senderLine: supplier,
    recipientLines: ['Meine Firma GmbH', 'Weg 1', '6300 Zug'], meta: [{ label: 'Datum', value: date }, ...extra], subject: '', introText: '', currency: 'CHF', prices: true, rows: [],
    totals: { subtotal: '100.00', vat: ['8.1 % MWST: 8.10'], total }, payments: null, bankLines: null, notes: { mwst: '', paymentTerms: 'Zahlbar innert 30 Tagen', footer: '', terms: '' }, payment: qr ? payment : null,
  };
  return Buffer.from(renderReceiptPdf(d));
}
let n = 0;
const mail = (files: { name: string; data: Buffer | string }[], p: { from?: string; subject?: string; extra?: string[] } = {}) =>
  [
    `From: ${p.from ?? 'Muster Hosting <rechnung@muster-hosting.example>'}`, 'To: belege@example.ch', `Subject: ${p.subject ?? 'Ihre Unterlagen'}`, `Message-ID: <b${++n}@muster-hosting.example>`, ...(p.extra ?? []), 'MIME-Version: 1.0',
    'Content-Type: multipart/mixed; boundary="xyz"', '', '--xyz', 'Content-Type: text/plain; charset=utf-8', '', 'Siehe Anhang.',
    ...files.flatMap((f) => ['--xyz', `Content-Type: application/pdf; name="${f.name}"`, 'Content-Transfer-Encoding: base64', `Content-Disposition: attachment; filename="${f.name}"`, '', Buffer.from(f.data).toString('base64').replace(/(.{76})/g, '$1\n')]),
    '--xyz--', '',
  ].join('\n');

async function setup() {
  const imap = await fakeImapServer(key, cert, { user: 'belege@example.ch' });
  receiptInboxHooks.imap = (cfg) => ImapSession.open({ ...cfg, host: 'localhost', port: imap.port, ca: cert, timeoutMs: 3000 });
  const srv = await startServer();
  srv.config.ocr = { ...srv.config.ocr, binDir: BIN };
  const c = new Client(srv.url);
  await c.login('admin');
  const api = c.api();
  const me = (await api.auth.session())!.user.id;
  const input: ReceiptInboxInput = { label: 'Belege', enabled: true, imapHost: 'mail.example.ch', imapPort: 993, imapTls: 'imaps', imapFolder: 'INBOX', username: 'belege@example.ch', password: 'Imap-Geheim-7', responsibleUserId: me, expectedVersion: 0 };
  const save = async (over: Partial<ReceiptInboxInput> = {}, id?: string) => {
    const r = await c.req(id ? 'PUT' : 'POST', `/api/v1/receipt-inboxes${id ? `/${id}` : ''}`, { ...input, ...over });
    return { status: r.status, body: (await r.json()) as { id: string; version: number; message?: string } };
  };
  const keys = new KeyRing(srv.config.instanceKey);
  const poll = (id: string) => pollReceiptInbox(srv.db, keys, srv.config, id);
  const drafts = async () => (await api.receipts.list({ page: 1, pageSize: 500 })).items.filter((r) => r.intake);
  const pathOf = async (name: string) =>
    (
      await srv.db.query(
        `WITH RECURSIVE up AS (SELECT f.id, d.name::text AS p, d.parent_id FROM file f JOIN folder d ON d.id = f.folder_id WHERE f.name = $1
           UNION ALL SELECT up.id, d.name || '/' || up.p, d.parent_id FROM up JOIN folder d ON d.id = up.parent_id) SELECT p FROM up WHERE parent_id IS NULL`,
        [name],
      )
    ).rows.map((x) => x.p as string);
  return { imap, srv, c, api, me, save, poll, drafts, pathOf };
}

describe('Belegeingang (Regel 133)', () => {
  it('speichert nur funktionierende Postfächer, zeigt nie das Passwort und beginnt ab jetzt', async () => {
    const { imap, srv, c, save, poll } = await setup();
    try {
      expect((await save({ password: 'falsch' })).status).toBe(422);
      expect((await save({ password: undefined })).status).toBe(422);
      imap.add(mail([{ name: 'alt.pdf', data: samplePdf() }]));
      const { status, body } = await save();
      expect(status).toBe(200);
      expect(body).toMatchObject({ label: 'Belege', passwordConfigured: true });
      expect(JSON.stringify(body)).not.toContain('Geheim');
      // Mails von früher bleiben unberührt
      expect(await poll(body.id)).toMatchObject({ drafts: 0, review: 0 });
      // anderer Server: das gespeicherte Passwort geht nicht mit
      expect((await save({ imapHost: 'fremd.example.ch', password: undefined, expectedVersion: body.version }, body.id)).status).toBe(422);
      expect((await save()).status).toBe(409);
      expect((await c.req('DELETE', `/api/v1/receipt-inboxes/${body.id}`)).status).toBe(200);
      const user = new Client(srv.url);
      await user.login('member');
      expect((await user.req('GET', '/api/v1/receipt-inboxes')).status).toBe(403);
      expect(imap.box.commands.some((x) => x.startsWith('SELECT') || x.startsWith('UID STORE'))).toBe(false);
    } finally {
      await imap.close();
    }
  });

  it('Virenschutz (Regel 188): PDF mit Virus wird nicht übernommen, andere schon', async () => {
    const { imap, srv, save, poll } = await setup();
    const clamd = await fakeClamd();
    srv.config.clamav = clamd.target;
    try {
      const { body } = await save();
      imap.add(mail([{ name: 'boese.pdf', data: `%PDF-1.4 ${EICAR}` }, { name: 'gut.pdf', data: samplePdf() }]));
      expect(await poll(body.id)).toMatchObject({ drafts: 1, review: 0 });
      expect((await srv.db.query("SELECT 1 FROM file WHERE name = 'boese.pdf'")).rowCount).toBe(0);
      expect((await srv.db.query("SELECT summary FROM alarm_incident WHERE incident_key = 'virus:upload:Belegeingang Belege'")).rows[0].summary).toContain('boese.pdf');
    } finally {
      await clamd.close();
      await imap.close();
    }
  });

  it('legt aus einer QR-Rechnung einen Entwurf mit PDF im richtigen Ordner an, zählt ihn nirgends und erkennt Dubletten', async () => {
    const { imap, srv, api, save, poll, drafts, pathOf } = await setup();
    try {
      const { body } = await save();
      const pdf = samplePdf();
      imap.add(mail([{ name: 'invoice.pdf', data: pdf }, { name: 'AGB.pdf', data: samplePdf({ type: 'Allgemeine Geschäftsbedingungen', number: '', qr: false, total: '' }) }]));
      expect(await poll(body.id), JSON.stringify((await srv.db.query('SELECT text FROM receipt_intake_hint')).rows)).toMatchObject({ drafts: 1, review: 0 });
      const [r] = await drafts();
      expect(r).toMatchObject({ area: 'purchase', type: 'invoice', origin: 'received', status: 'draft', receiptDate: '2026-12-24', dueDate: '2027-01-23', currency: 'CHF', filedIn: 'Business / 2026 / Lieferanten / Rechnungen' });
      expect(r!.intake).toMatchObject({ externalNumber: 'R-4711', supplier: 'Muster Hosting AG', iban: IBAN, reference: REF, sender: 'rechnung@muster-hosting.example' });
      expect(r!.originalFileId).toBeTruthy();
      const name = '2026-12-24 Muster Hosting AG R-4711.pdf';
      expect(await pathOf(name)).toEqual(['2026/Lieferanten/Rechnungen']);
      expect(await pathOf('AGB.pdf')).toEqual(['2026/Lieferanten/Rechnungen']);
      expect((await srv.db.query('SELECT count(*)::int AS n FROM payment_allocation WHERE receipt_id = $1', [r!.id])).rows[0].n).toBe(0);
      // dieselbe Datei nochmals: nichts; dieselbe Rechnung als neue Datei: «Noch zu prüfen»
      imap.add(mail([{ name: 'invoice.pdf', data: pdf }]));
      expect(await poll(body.id)).toMatchObject({ drafts: 0, review: 0 });
      imap.add(mail([{ name: 'kopie.pdf', data: samplePdf({ extra: [{ label: 'Kopie', value: 'ja' }] }) }]));
      expect(await poll(body.id)).toMatchObject({ drafts: 0, review: 1 });
      expect(await pathOf('kopie.pdf')).toEqual(['Noch zu prüfen']);

      // Jahr am Beleg ändern: das PDF zieht mit, der leere Ordner verschwindet
      const moved = await api.receipts.save({ id: r!.id, expectedVersion: r!.version, data: { ...r!, filingYear: 2027 } as never });
      expect(moved.filedIn).toBe('Business / 2027 / Lieferanten / Rechnungen');
      // Papierkorb: gilt nicht mehr als abgelegt; wiederhergestellt liegt es wieder richtig
      await api.receipts.remove(r!.id);
      expect(await pathOf(name)).toEqual(['Noch zu prüfen']);
      await api.receipts.restore(r!.id);
      expect(await pathOf(name)).toEqual(['2027/Lieferanten/Rechnungen']);
    } finally {
      await imap.close();
    }
  });

  it('ordnet den Lieferanten zu, warnt bei neuer IBAN und gefälschtem Absender, Unklares kommt in «Noch zu prüfen»', async () => {
    const { imap, api, save, poll, drafts, pathOf, srv } = await setup();
    try {
      const { body } = await save();
      const supplier = (await api.contacts.list({ page: 1, pageSize: 50 })).items.find((x: Contact) => !x.isOwnCompany && x.kind === 'organization')!;
      const name = supplier.displayName;
      imap.add(mail([{ name: 'a.pdf', data: samplePdf({ supplier: name }) }]));
      await poll(body.id);
      const [first] = await drafts();
      expect(first).toMatchObject({ contactId: supplier.id });
      expect(first!.intake!.hints).toEqual([]);
      await api.receipts.save({ id: first!.id, expectedVersion: first!.version, data: { ...first!, status: 'accepted' } as never });
      imap.add(mail([{ name: 'b.pdf', data: samplePdf({ supplier: name, number: 'R-4712', iban: 'CH7409000000300012345' }) }], { extra: ['Authentication-Results: mx.example.ch; dmarc=fail header.from=muster-hosting.example'] }));
      await poll(body.id);
      const second = (await drafts()).find((r) => r.id !== first!.id)!;
      expect(second.contactId).toBe(supplier.id);
      const warn = second.intake!.hints.filter((h) => h.tone === 'warn').map((h) => h.text);
      expect(warn.some((t) => t.startsWith('Neue IBAN'))).toBe(true);
      expect(warn.some((t) => t.includes('gefälscht'))).toBe(true);

      // Unklares, Mahnungen und Kaputtes: kein Entwurf, aber die Datei geht nie verloren
      imap.add(mail([{ name: 'prospekt.pdf', data: samplePdf({ type: 'Prospekt', number: '', qr: false, total: '' }) }]));
      imap.add(mail([{ name: 'mahnung.pdf', data: samplePdf({ type: '2. Mahnung zur Rechnung', number: 'M-1' }) }]));
      imap.add(mail([{ name: 'kaputt.pdf', data: '%PDF-1.4 kaputt' }]));
      expect(await poll(body.id)).toMatchObject({ drafts: 0, review: 3 });
      for (const f of ['prospekt.pdf', 'mahnung.pdf', 'kaputt.pdf']) expect(await pathOf(f)).toEqual(['Noch zu prüfen']);
      expect((await srv.db.query('SELECT count(*)::int AS n FROM notification WHERE title = $1', ['Neue Datei in «Noch zu prüfen»'])).rows[0].n).toBe(3);
    } finally {
      await imap.close();
    }
  });

  it('gleicht Belastungen aus der CAMT-Datei mit bestätigten Lieferantenrechnungen ab, nie mit Entwürfen', async () => {
    const { imap, srv, api, save, poll, drafts } = await setup();
    try {
      const { body } = await save();
      imap.add(mail([{ name: 'a.pdf', data: samplePdf() }]));
      await poll(body.id);
      const [r] = await drafts();
      const own = (await srv.db.query("SELECT iban FROM bank_account WHERE deleted_at IS NULL AND iban <> '' LIMIT 1")).rows[0].iban as string;
      const file = (ref: string, bank: string) => new File([camt053(own, [{ amount: 108.1, credit: false, date: '2026-12-28', ref, party: 'Muster Hosting AG', acctSvcrRef: bank, structured: true }])], `${bank}.xml`, { type: 'application/xml' });
      expect((await api.transactions.previewCamt(file(REF, 'S1'))).matchedCount).toBe(0);
      await api.receipts.save({ id: r!.id, expectedVersion: r!.version, data: { ...r!, status: 'accepted' } as never });
      expect((await api.transactions.importCamt(file(REF, 'S2'))).matchedCount).toBe(1);
      expect(await api.receipts.get(r!.id)).toMatchObject({ paymentStatus: 'paid', paidOn: '2026-12-28' });
      // Download für den Treuhänder: das PDF und beide Übersichten
      const { fileName, blob } = await api.bookkeeping.yearZip(2026);
      expect(fileName).toBe('Buchhaltung 2026.zip');
      const zip = await readZip(new Uint8Array(await blob.arrayBuffer()));
      const pdf = zip.find((e) => e.name.endsWith('Muster Hosting AG R-4711.pdf'))!;
      expect(pdf.name).toBe(`2026/Lieferanten/Rechnungen/${r!.number} 2026-12-24 Muster Hosting AG R-4711.pdf`);
      expect(Buffer.from(pdf.data).equals(samplePdf())).toBe(true);
      const text = (n: string) => new TextDecoder().decode(zip.find((e) => e.name === n)!.data);
      expect(text('Zahlungen 2026.csv').split('\r\n').find((l) => l.startsWith('28.12.2026'))).toMatch(new RegExp(`-108\\.10;CHF;${r!.number};R-4711;.*Beleg vorhanden;.*R-4711\\.pdf`));
      expect(text('Belege 2026.csv')).toContain('PDF beim Download erzeugt');
    } finally {
      await imap.close();
    }
  });

  it('legt eigene Belege genau so ab, wie sie versendet wurden; Änderungen überschreiben nichts', async () => {
    const { imap, srv, api, me, pathOf } = await setup();
    try {
      let r = (await api.receipts.list({ page: 1, pageSize: 200 })).items.find((x) => x.area === 'sales' && x.type === 'invoice')!;
      const send = async (body: string, version: number) =>
        srv.db.query(
          `INSERT INTO receipt_delivery (id, user_id, receipt_id, receipt_version, request_id, fingerprint, settings_version, recipient, subject, body, pdf_name, pdf_bytes, pdf_sha256, message_id, available_at, state, accepted_at)
           VALUES (gen_random_uuid(), $1, $2, $3, $4::text, $4::text, 1, 'kunde@example.ch', 'Rechnung', 'Hallo', $5, $6, encode(sha256($6), 'hex'), $4::text, now(), 'accepted', now())`,
          [me, r.id, version, randomBytes(32).toString('hex'), `${r.number}.pdf`, Buffer.from(body)],
        );
      await send('%PDF-1.4 erste Fassung', r.version);
      expect(await fileSentReceipts(srv.db, srv.config.storageDir)).toBe(1);
      expect(await pathOf(`${r.number}.pdf`)).toEqual([receiptFolderPath(r).join('/')]);
      const stale = r;
      r = await api.receipts.get(r.id);
      expect(r.sentFileIds).toHaveLength(1);
      expect(r.fileIds).toContain(r.sentFileIds![0]);
      // ein Editor mit altem Stand löst das versendete PDF nicht vom Beleg
      r = await api.receipts.save({ id: r.id, expectedVersion: r.version, data: { ...stale, subject: 'Neuer Betreff' } as never });
      expect((await api.receipts.get(r.id)).fileIds).toContain(r.sentFileIds![0]);
      await send('%PDF-1.4 erste Fassung', r.version);
      await send('%PDF-1.4 zweite Fassung', r.version);
      expect(await fileSentReceipts(srv.db, srv.config.storageDir)).toBe(1);
      r = await api.receipts.get(r.id);
      expect(r.sentFileIds).toHaveLength(2);
      const texts = await Promise.all(r.sentFileIds!.map(async (id) => (await api.files.content(id)).text()));
      expect(texts.sort()).toEqual(['%PDF-1.4 erste Fassung', '%PDF-1.4 zweite Fassung']);
    } finally {
      await imap.close();
    }
  });
});
