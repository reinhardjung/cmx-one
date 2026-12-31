/**
 * Netzwerkdokumentation aus cmx-netscan (Reiny 20.12.2026): ZIP bzw. inventur.json am Kontakt hochladen → PDF in
 * Dateien → „Netzwerkdokumentationen“, dem Kontakt zugeordnet. Rechte: Kontakt bearbeiten und Dateien anlegen.
 * Seite „NetScan“ unter System: Netzscans mit Link (28.12.2026, Regel 150) und Netze mit allen Scans; nur Administration.
 *
 * Öffentlich (deploy/Caddyfile gibt genau diese Wege frei und schreibt sie nicht ins Zugriffsprotokoll):
 * - GET  /netscan/<Link>, /start, /skript: Anleitung, Startzeile und Skript. Sie nennen weder Kunde noch Daten aus CMX.
 * - POST /netscan/<Link>/unterschrift: Einverständnis des Kunden (auch für WebScans); vorher zeigt der Link nur, was geprüft wird
 * - POST /netscan/<Link>/start: Link verbrauchen, Schlüssel für eine Stunde
 * - POST /netscan/<Link>/offen: WebScan, öffentliche IP des Kunden als Vorschlag merken (Regel 169)
 * - POST /netscan/<Link>/ergebnis: Ergebnis hochladen, nur mit diesem Schlüssel
 * - GET  /netscan/ergebnis/<Link der Rechnung>, /pdf: Bericht für den Kunden, 14 Tage (von Reiny so bestellt)
 */
import { ApiError, CONSENT_PAGE_JS, consentDoneHtml, consentPageHtml, consentText, NETSCAN_PAGE_JS, regionTimeZone, netscanGoneHtml, netscanPageHtml, netscanResultGoneHtml, netscanResultHtml, type NetscanDocResult, type NetscanOverview, type NetscanStatus, type NetscanTargets } from '@cmx/contracts';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { actorOf, type AppDeps } from '../app';
import { SESSION_COOKIE } from '../auth/session';
import { requirePerm } from '../engine/repo';
import type { Actor } from '../engine/types';
import { isRecord, UUID_RE } from '../engine/values';
import { RawResponse, readBody, type Req, type Router } from '../http/http';
import { createNetscanDoc, NETSCAN_MAX_BYTES, netscanOverview, netscanSkript } from '../netscan/create';
import { netscanInvoice, netscanLink, netscanNewLink, netscanReceive, netscanResult, netscanSend, netscanStart, netscanStatus, netscanTargets, netscanUpload, wakeNetscan } from '../netscan/requests';
import { noteConsentIp, ownCompany, revokeConsent, signConsent, webConsentPage } from '../scan-consent';
import { webscanResult } from '../webscan/customer';
import { sitescanResult } from '../sitescan/customer';
import { guardBuffer } from '../virus/guard';
import { objectPath } from './files';

function admin(req: Req, perm: 'files.read' | 'files.write'): Actor {
  const actor = actorOf(req);
  requirePerm(actor, perm);
  if (actor.user.role !== 'admin') throw new ApiError('forbidden', 'Nur für die Administration.');
  return actor;
}

const HEAD = { 'X-Robots-Tag': 'noindex, nofollow, noarchive', 'Cache-Control': 'private, no-store' };
const PAGE = {
  ...HEAD,
  'Content-Type': 'text/html; charset=utf-8',
  'Content-Security-Policy': `default-src 'none'; style-src 'unsafe-inline'; connect-src 'self'; script-src ${[NETSCAN_PAGE_JS, CONSENT_PAGE_JS].map((js) => `'sha256-${createHash('sha256').update(js).digest('base64')}'`).join(' ')}; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
};
const plain = (status: number, text: string) => new RawResponse(status, { ...HEAD, 'Content-Type': 'text/plain; charset=utf-8' }, text);

/** Läuft beim Kunden als `bash -c`: Skript in einen eigenen Ordner laden und starten */
const launcher = (url: string) => `set -e
umask 077
mkdir -p "$HOME/cmx-netscan"
cd "$HOME/cmx-netscan"
curl -fsSL "${url}/skript" -o cmx-netscan.sh || { echo "Das Skript liess sich nicht laden. Bitte die Internetverbindung prüfen und die Zeile nochmals einsetzen."; exit 1; }
exec bash cmx-netscan.sh
`;
// mit Status 200, sonst zeigt die Startzeile beim Kunden gar nichts an
const GONE = 'echo "Dieser Link gilt nicht mehr. Er wurde schon benutzt oder ist abgelaufen. Bitte einen neuen Link verlangen."\nexit 1\n';
const UNSIGNED = 'echo "Bitte zuerst auf der Seite des Links das Einverständnis unterschreiben."\nexit 1\n';
/** Unterschrift und Name, als JSON */
const CONSENT_MAX_BYTES = 100_000;

export function registerNetscanRoutes(r: Router, { db, config }: AppDeps): void {
  const datei = async (raw: Req['raw'], by?: string) => {
    const b = await readBody(raw, NETSCAN_MAX_BYTES);
    if (!b.length) throw new ApiError('validation', 'Bitte die ZIP-Datei von cmx-netscan wählen.');
    await guardBuffer({ db, config, source: 'NetScan', by }, b, 'Ergebnis von NetScan');
    return b;
  };
  r.post('/api/v1/contacts/:id/netscan', async (req): Promise<NetscanDocResult> => {
    const actor = actorOf(req);
    requirePerm(actor, 'contacts.write');
    requirePerm(actor, 'files.write');
    const id = req.params.id!;
    if (!UUID_RE.test(id)) throw new ApiError('not_found', 'Kontakt nicht gefunden.');
    const { fileId, name, devices, findings } = await createNetscanDoc(db, config, actor, id, await datei(req.raw, actor.user.displayName));
    return { fileId, name, devices, findings };
  });

  r.get('/api/v1/netscan', async (req): Promise<NetscanOverview> => {
    admin(req, 'files.read');
    return netscanOverview(db);
  });

  r.get('/api/v1/netscan/targets/:contact', async (req): Promise<NetscanTargets> => {
    requirePerm(admin(req, 'files.write'), 'contacts.read');
    return netscanTargets(db, req.params.contact!);
  });
  r.get('/api/v1/netscans/:id/status', async (req): Promise<NetscanStatus> => {
    admin(req, 'files.read');
    return netscanStatus(db, config, req.params.id!);
  });
  r.post('/api/v1/netscans/:id/send', async (req): Promise<NetscanStatus> => {
    const actor = admin(req, 'files.write');
    const b = await req.body();
    const via = isRecord(b) ? b.via : null;
    if (via !== 'email' && via !== 'sms' && via !== 'copy') throw new ApiError('validation', 'E-Mail, SMS oder Kopieren erwartet.');
    return netscanSend(db, req.keys, config, actor, req.params.id!, via, String((b as Record<string, unknown>).to ?? ''));
  });
  r.post('/api/v1/netscans/:id/link', async (req): Promise<NetscanStatus> => netscanNewLink(db, config, admin(req, 'files.write'), req.params.id!));
  r.post('/api/v1/netscans/:id/result', async (req): Promise<NetscanStatus> => netscanUpload(db, config, admin(req, 'files.write'), req.params.id!, await datei(req.raw)));
  r.post('/api/v1/netscans/:id/receipt', async (req) => {
    const actor = admin(req, 'files.write');
    requirePerm(actor, 'receipts.write');
    return netscanInvoice(db, config, actor, req.params.id!);
  });

  r.post('/api/v1/scan-consents/:id/revoke', async (req) => {
    await revokeConsent(db, admin(req, 'files.write'), req.params.id!);
  });

  /* ------------------------------------------------------------------------------- öffentlich */
  const company = () => ownCompany(db);
  const today = () => new Date().toLocaleDateString('de-CH', { timeZone: regionTimeZone(), day: '2-digit', month: '2-digit', year: 'numeric' });
  const urlOf = (req: Req) => `${config.publicOrigin}/netscan/${req.params.token}`;
  const open = { public: true, noCsrf: true };
  r.get('/netscan/:token', async (req) => {
    const token = req.params.token!;
    const name = await company();
    const link = await netscanLink(db, token);
    if (link) return new RawResponse(200, PAGE, link.ok ? netscanPageHtml(urlOf(req), name, link.standing) : consentPageHtml('net', name, consentText('net', name), today()));
    const web = await webConsentPage(db, token, name);
    if (!web) return new RawResponse(404, PAGE, netscanGoneHtml());
    return new RawResponse(200, PAGE, web.state === 'open' ? consentPageHtml('web', name, web.text, today()) : consentDoneHtml(name, web.signer, web.at));
  }, open);
  const script = (text: (url: string) => string) => async (req: Req) => {
    const link = await netscanLink(db, req.params.token!);
    return plain(200, !link ? GONE : link.ok ? text(urlOf(req)) : UNSIGNED);
  };
  r.get('/netscan/:token/start', script(launcher), open);
  r.get('/netscan/:token/skript', script(netscanSkript), open);
  r.post('/netscan/:token/unterschrift', async (req) => {
    let body: unknown;
    try {
      body = JSON.parse((await readBody(req.raw, CONSENT_MAX_BYTES)).toString('utf8'));
      if (!(await signConsent(db, req.params.token!, body))) return plain(410, 'Dieser Link gilt nicht mehr.');
    } catch (e) {
      if (e instanceof SyntaxError) return plain(422, 'Die Angaben sind ungültig.');
      if (e instanceof ApiError && e.code === 'validation') return plain(422, e.message);
      throw e;
    }
    wakeNetscan();
    return plain(200, 'ok');
  }, open);
  // die Seite meldet sich selbst, damit Linkprüfer von Mailprogrammen nicht zählen; eigene Benutzer, die den Link ansehen, auch nicht
  r.post('/netscan/:token/offen', async (req) => {
    if (!req.cookies[SESSION_COOKIE]) await noteConsentIp(db, req.params.token!, req.ip);
    return plain(200, 'ok');
  }, open);
  r.post('/netscan/:token/start', async (req) => {
    const key = await netscanStart(db, req.params.token!);
    return key ? plain(200, key) : plain(410, 'Dieser Link gilt nicht mehr.');
  }, open);
  r.post('/netscan/:token/ergebnis', async (req) => {
    const key = /^Bearer ([0-9a-f]{64})$/.exec(String(req.raw.headers.authorization ?? ''))?.[1] ?? '';
    const done = await netscanReceive(db, config, req.params.token!, key, () => datei(req.raw));
    return done === 'ok' ? plain(200, 'ok') : done === 'busy' ? plain(409, 'Das Ergebnis kommt gerade an.') : plain(403, 'Der Schlüssel zum Hochladen gilt nicht mehr.');
  }, open);

  /** Jeder Link gehört zu genau einem Scan */
  const result = async (token: string, seen: '' | 'geöffnet' | 'heruntergeladen (PDF)') => {
    const as = (what: string) => (seen ? `${what} ${seen}` : null);
    const net = await netscanResult(db, token, as('Ergebnis'));
    if (net) return { ...net, kind: 'net' as const };
    const web = await webscanResult(db, token, as('Bericht'));
    if (web) return { ...web, kind: 'web' as const };
    const site = await sitescanResult(db, token, as('Bericht'));
    return site && { ...site, kind: 'site' as const };
  };
  r.get('/netscan/ergebnis/:token', async (req) => {
    const x = await result(req.params.token!, req.method === 'GET' ? 'geöffnet' : '');
    return x ? new RawResponse(200, PAGE, netscanResultHtml(`${config.publicOrigin}/netscan/ergebnis/${req.params.token}`, await company(), x.until, x.kind)) : new RawResponse(404, PAGE, netscanResultGoneHtml());
  }, open);
  r.get('/netscan/ergebnis/:token/pdf', async (req) => {
    const x = await result(req.params.token!, req.method === 'GET' ? 'heruntergeladen (PDF)' : '');
    const path = x ? objectPath(config.storageDir, x.storageKey) : '';
    const st = x ? await stat(path).catch(() => null) : null;
    if (!x || !st) return new RawResponse(404, PAGE, netscanResultGoneHtml());
    return new RawResponse(
      200,
      { ...HEAD, 'Content-Type': 'application/pdf', 'Content-Length': String(st.size), 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(x.name)}` },
      req.method === 'HEAD' ? null : createReadStream(path),
    );
  }, open);
}
