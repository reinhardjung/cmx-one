/**
 * Eigener Dienst für SiteScan (Regel 160, deploy/compose.yaml → sitescan): Fremde Websites öffnet nur dieser Container. Er hat
 * keine Zugangsdaten, keine Datenbank und keine Dateien; er kennt nur die Adresse und liefert Messwerte und Text zurück.
 *
 * POST /scan {"address":"muster.ch"} → Zeilen mit je einem JSON-Objekt: {"step"} …, zuletzt {"result"} oder {"error"}.
 */
import { sitescanAddress } from '@cmx/contracts';
import { createServer } from 'node:http';
import { measureSite, SiteError } from './measure';

const SCAN_MS = 4 * 60_000;
let busy = false;

const server = createServer((req, res) => {
  const plain = (status: number, text: string) => res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8' }).end(text);
  if (req.method === 'GET' && req.url === '/health') return void plain(200, 'ok');
  if (req.method !== 'POST' || req.url !== '/scan') return void plain(404, 'Nicht gefunden');
  let body = '';
  req.setEncoding('utf8').on('data', (c: string) => {
    body += c;
    if (body.length > 2000) req.destroy();
  });
  req.on('end', () => {
    let address: string | null = null;
    try {
      const a = (JSON.parse(body) as { address?: unknown }).address;
      address = typeof a === 'string' ? sitescanAddress(a) : null;
    } catch {
      // unten beantwortet
    }
    if (!address) return void plain(422, 'Adresse fehlt');
    if (busy) return void plain(409, 'Es läuft schon ein Scan');
    busy = true;
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), SCAN_MS);
    res.on('close', () => abort.abort());
    res.writeHead(200, { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store' });
    const line = (x: unknown) => void (res.writable && res.write(`${JSON.stringify(x)}\n`));
    measureSite(address, (step) => line({ step }), abort.signal)
      .then((result) => line({ result }))
      .catch((e: unknown) => {
        if (!(e instanceof SiteError)) console.error(`[sitescan] ${(e as Error).message}`);
        line({ error: e instanceof SiteError ? e.message : 'Die Website konnte nicht geprüft werden.' });
      })
      .finally(() => {
        clearTimeout(timer);
        busy = false;
        res.end();
      });
  });
});
// Chromium-Prozesse sterben manchmal, während noch Antworten offen sind; der Dienst bleibt stehen
process.on('unhandledRejection', (e) => console.error(`[sitescan] ${(e as Error)?.message ?? e}`));
server.listen(Number(process.env.CMX_SITESCAN_PORT ?? 8090), '0.0.0.0');
for (const s of ['SIGTERM', 'SIGINT'] as const) process.on(s, () => process.exit(0));
