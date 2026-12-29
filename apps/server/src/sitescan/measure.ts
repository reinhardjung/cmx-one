/**
 * SiteScan (Regel 160): fremde Website mit Chromium öffnen, lesen und messen. Läuft nur im abgeschotteten Dienst (worker.ts),
 * nie im Server selbst. Aller Verkehr geht durch den Filter (filter-proxy.ts). Es wird nur gelesen: nichts ausgefüllt,
 * nichts abgeschickt, keine Cookies angenommen.
 */
import { sitescanNoMeasure, type SitescanFinding, type SitescanReading, type SitescanResult } from '@cmx/contracts';
import lighthouse, { desktopConfig } from 'lighthouse';
import { launch, type Browser, type HTTPResponse, type Page } from 'puppeteer-core';
import { chromiumPath } from '../wordpress/visual';
import { chooseLinks, findTrackers, measured, PAGE_SCRIPT, reading, seoFindings, type Lhr, type RawPage } from './detect';
import { FILTER_HEADER, startFilterProxy, type FilterOptions } from './filter-proxy';

export interface Measured {
  url: string;
  measures: SitescanResult['measures'];
  trackers: string[];
  findings: SitescanFinding[];
  reading: SitescanReading;
}
/** Meldung für Menschen, wird so angezeigt */
export class SiteError extends Error {}

const SUBPAGES = 4;
const GOTO_MS = 30_000;
const SETTLE_MS = 6_000;
const PHONE = { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
const PHONE_AGENT = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36 CMX-SiteScan';

async function open(page: Page, url: string): Promise<HTTPResponse | null> {
  const res = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: GOTO_MS });
  // Schriften, Bilder und nachgeladene Inhalte; manche Seiten werden nie ruhig
  await page.waitForNetworkIdle({ idleTime: 700, timeout: SETTLE_MS }).catch(() => undefined);
  return res;
}

async function openHome(page: Page, address: string): Promise<void> {
  let res: HTTPResponse | null = null;
  try {
    res = await open(page, `https://${address}`);
  } catch {
    try {
      res = await open(page, `http://${address}`);
      if (res?.headers()[FILTER_HEADER]) throw new Error('nicht erreichbar');
    } catch {
      throw new SiteError('Die Website ist nicht erreichbar. Bitte die Adresse prüfen, eventuell mit www. davor.');
    }
  }
  const status = res?.status() ?? 0;
  if (status === 401 || status === 403 || status === 429) throw new SiteError(`Die Website lässt die Prüfung nicht zu (Status ${status}).`);
  if (status >= 400) throw new SiteError(`Die Website meldet einen Fehler (Status ${status}).`);
}

export async function measureSite(address: string, onStep: (s: string) => void, signal: AbortSignal, filter: FilterOptions = {}): Promise<Measured> {
  const bin = chromiumPath();
  if (!bin) throw new SiteError('Chromium fehlt, die Website kann nicht geprüft werden.');
  const proxy = await startFilterProxy(filter);
  let browser: Browser | null = null;
  const stop = () => void browser?.process()?.kill('SIGKILL');
  try {
    browser = await launch({
      executablePath: bin,
      headless: true,
      args: [
        '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--no-first-run', '--disable-extensions', '--disable-background-networking',
        `--proxy-server=http://127.0.0.1:${proxy.port}`,
        // auch localhost geht durch den Filter und wird dort abgelehnt
        '--proxy-bypass-list=<-loopback>',
        // an keinem Weg am Filter vorbei: weder QUIC noch WebRTC, Namen löst nur der Filter auf
        '--disable-quic', '--force-webrtc-ip-handling-policy=disable_non_proxied_udp', '--webrtc-ip-handling-policy=disable_non_proxied_udp',
        '--dns-prefetch-disable', '--lang=de-CH',
        // seit Chrome 154 sperrt Chromium Websites ohne https mit einer Warnseite; die sollen wir aber gerade prüfen und melden
        '--disable-features=HttpsFirstBalancedMode,HttpsFirstBalancedModeAutoEnable',
      ],
    });
    signal.addEventListener('abort', stop);
    signal.throwIfAborted();
    const cdp = await browser.target().createCDPSession();
    await cdp.send('Browser.setDownloadBehavior', { behavior: 'deny' });

    onStep('Startseite wird gelesen …');
    const page = await browser.newPage();
    page.on('dialog', (d) => void d.dismiss().catch(() => undefined));
    await page.setViewport(PHONE);
    await page.setUserAgent({ userAgent: PHONE_AGENT });
    await page.setExtraHTTPHeaders({ 'Accept-Language': 'de-CH,de;q=0.9' });
    const requests: string[] = [];
    page.on('request', (r) => {
      if (requests.length < 1000) requests.push(r.url().slice(0, 300));
    });
    await openHome(page, address);
    const home = (await page.evaluate(PAGE_SCRIPT)) as RawPage;
    if (!home.text && !home.title) throw new SiteError('Die Website zeigt keinen Inhalt.');
    const trackers = findTrackers((await page.content()).slice(0, 3_000_000), requests);

    const pages = [home];
    const links = chooseLinks(home, SUBPAGES);
    for (const [i, url] of links.entries()) {
      signal.throwIfAborted();
      onStep(`Unterseite ${i + 1} von ${links.length} wird gelesen …`);
      try {
        const res = await open(page, url);
        if ((res?.status() ?? 0) < 400) pages.push((await page.evaluate(PAGE_SCRIPT)) as RawPage);
      } catch {
        // eine Unterseite, die nicht antwortet, hält den Scan nicht auf
      }
    }
    await page.close();

    const chrome = browser;
    const run = async (config?: typeof desktopConfig) => {
      signal.throwIfAborted();
      const tab = await chrome.newPage();
      const r = await lighthouse(home.url, { logLevel: 'silent', output: 'json', locale: 'de', onlyCategories: ['performance', 'accessibility', 'best-practices', 'seo'], maxWaitForLoad: 45_000 }, config, tab);
      await tab.close().catch(() => undefined);
      const lhr = r?.lhr as unknown as Lhr | undefined;
      return lhr && !lhr.runtimeError ? measured(lhr) : null;
    };
    onStep('Die Werte am Handy werden gemessen …');
    const phone = await run();
    onStep('Die Werte am Computer werden gemessen …');
    // Der Bericht stützt sich auf das Handy; ohne Werte vom Computer bleibt er brauchbar
    const desktop = await run(desktopConfig).catch(() => null);
    signal.throwIfAborted();
    const only = (m: typeof phone) => (m ? { scores: m.scores, metrics: m.metrics } : sitescanNoMeasure());
    return { url: home.url, measures: { phone: only(phone), desktop: only(desktop) }, trackers, findings: [...seoFindings(home, phone?.crawlable ?? null), ...(phone?.hints ?? [])], reading: reading(pages) };
  } catch (e) {
    if (signal.aborted) throw new SiteError('Der Scan hat zu lange gedauert. Bitte nochmals versuchen.');
    throw e;
  } finally {
    signal.removeEventListener('abort', stop);
    await browser?.close().catch(() => undefined);
    await proxy.close();
  }
}
