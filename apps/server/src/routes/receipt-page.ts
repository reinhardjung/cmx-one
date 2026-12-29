/**
 * „Rechnung online ansehen“ (28.12.2026, Reiny, Regel 151), seit 29.12.2026 auch „Offerte online ansehen“:
 * - GET /api/v1/receipts/:id/online: Adresse und Aufrufe für den Beleg-Editor
 * - /beleg/<UUID> mit /logo, /anzeigen und /rechnung.pdf bzw. /offerte.pdf: öffentlich, auch bei aktiver NetBird-Sperre (deploy/Caddyfile
 *   gibt genau diese Wege weiter und schreibt sie nicht ins Zugriffsprotokoll)
 * Gezählt wird nur der Klick auf „Rechnung/Offerte anzeigen“ und nur bei Kunden, nicht bei angemeldeten Mitarbeitenden.
 * Unbekannt, noch nicht versendet, storniert und gelöscht antworten gleich.
 */
import { ApiError, RECEIPT_PAGE_RE, receiptPageGoneHtml, receiptPageHtml, RECEIPT_TYPE_LABEL, type Receipt, type ReceiptType, type ReceiptOnline } from '@cmx/contracts';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { receiptMailFacts, serverReceiptPdf } from '../agreement-send';
import { actorOf, type AppDeps } from '../app';
import { KeyRing } from '../auth/keys';
import { withTx } from '../db/pool';
import { loadRecords, requirePerm } from '../engine/repo';
import { UUID_RE } from '../engine/values';
import { receipts } from '../entities';
import { RawResponse, type Req, type Router } from '../http/http';
import { lastSentPdf, RECEIPT_PUBLIC_SQL, receiptPublicUrl, recordReceiptView } from '../mail/receipt-link';
import { objectPath } from './files';
import { systemActor } from './payrexx';

const HEAD = { 'X-Robots-Tag': 'noindex, nofollow, noarchive', 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' };
const PAGE = { ...HEAD, 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'" };
const gone = () => new RawResponse(404, PAGE, receiptPageGoneHtml());

export function registerReceiptPageRoutes(r: Router, { db, config }: AppDeps): void {
  const opts = { storageDir: config.storageDir, keys: new KeyRing(config.instanceKey), config };

  r.get('/api/v1/receipts/:id/online', async (req): Promise<ReceiptOnline | null> => {
    requirePerm(actorOf(req), 'receipts.read');
    const id = req.params.id!;
    if (!UUID_RE.test(id)) throw new ApiError('not_found', 'Beleg nicht gefunden.');
    if (!(await db.query(`SELECT 1 FROM receipt r WHERE r.id = $1 AND ${RECEIPT_PUBLIC_SQL}`, [id])).rowCount) return null;
    const views = (await db.query('SELECT viewed_at FROM receipt_view WHERE receipt_id = $1 ORDER BY viewed_at DESC LIMIT 50', [id])).rows;
    return { url: await receiptPublicUrl(db, config, id), views: views.map((x) => new Date(x.viewed_at as string).toISOString()) };
  });

  const find = async (req: Req): Promise<{ id: string; type: ReceiptType; base: string } | null> => {
    const token = req.params.token ?? '';
    if (!RECEIPT_PAGE_RE.test(token)) return null;
    const x = (await db.query(`SELECT r.id::text, r.type FROM receipt_link l JOIN receipt r ON r.id = l.receipt_id WHERE l.token = $1 AND ${RECEIPT_PUBLIC_SQL}`, [token])).rows[0];
    return x ? { id: x.id as string, type: x.type as ReceiptType, base: `/beleg/${token}` } : null;
  };
  const load = async (id: string) => {
    const actor = await systemActor(db);
    const [rec] = await loadRecords<Receipt>(db as never, receipts as never, [id], actor);
    return { actor, rec: rec! };
  };
  const logoFile = async () =>
    (
      await db.query(
        `SELECT f.storage_key, f.mime_type FROM contact c JOIN file f ON f.id = coalesce(c.logo_file_id, c.photo_file_id)
          WHERE c.is_own_company AND c.kind = 'organization' AND c.deleted_at IS NULL AND f.deleted_at IS NULL AND f.mime_type IN ('image/png','image/jpeg','image/webp','image/gif','image/avif') LIMIT 1`,
      )
    ).rows[0] as { storage_key: string; mime_type: string } | undefined;

  r.get('/beleg/:token', async (req) => {
    const f = await find(req);
    if (!f) return gone();
    const { actor, rec } = await load(f.id);
    const d = await receiptMailFacts(db as never, rec, actor, opts);
    const rows = [...d.rows.filter((x) => x.strong || x.label === 'Gültig bis'), ...(rec.type === 'invoice' && rec.paymentStatus === 'paid' ? [{ label: 'Status', value: 'Bezahlt' }] : [])];
    return new RawResponse(200, PAGE, receiptPageHtml({ label: RECEIPT_TYPE_LABEL[rec.type], company: d.company, logo: !!(await logoFile()), title: d.title, subject: d.subject, rows, payUrl: d.payUrl }, f.base));
  }, { public: true });

  r.get('/beleg/:token/logo', async (req) => {
    const file = (await find(req)) ? await logoFile() : undefined;
    const path = file ? objectPath(config.storageDir, file.storage_key) : '';
    const st = file ? await stat(path).catch(() => null) : null;
    if (!file || !st) return gone();
    return new RawResponse(200, { ...HEAD, 'X-Content-Type-Options': 'nosniff', 'Content-Type': file.mime_type, 'Content-Length': String(st.size) }, createReadStream(path));
  }, { public: true });

  r.post('/beleg/:token/anzeigen', async (req) => {
    const f = await find(req);
    if (!f) return gone();
    if (!req.user) await recordReceiptView(db, f.id);
    return new RawResponse(303, { ...HEAD, Location: `${f.base}/${f.type === 'quote' ? 'offerte' : 'rechnung'}.pdf` }, null);
  }, { public: true, noCsrf: true });

  const file = async (req: Req) => {
    const f = await find(req);
    if (!f) return gone();
    let pdf = await lastSentPdf(db, f.id);
    if (!pdf) {
      const { actor, rec } = await load(f.id);
      const made = await withTx(db, (tx) => serverReceiptPdf(tx, rec, actor, opts));
      if ('error' in made) return gone();
      pdf = { name: made.fileName, bytes: Buffer.from(made.bytes) };
    }
    return new RawResponse(200, { ...HEAD, 'X-Content-Type-Options': 'nosniff', 'Content-Type': 'application/pdf', 'Content-Length': String(pdf.bytes.length), 'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(pdf.name)}` }, pdf.bytes);
  };
  r.get('/beleg/:token/rechnung.pdf', file, { public: true });
  r.get('/beleg/:token/offerte.pdf', file, { public: true });
}
