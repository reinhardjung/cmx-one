import { ApiError } from '@cmx/contracts';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { KeyRing } from './auth/keys';
import { CONFIRM_COOKIE, confirmationRequired, isConfirmed } from './auth/confirm';
import { csrfValid, resolveSession, SESSION_COOKIE } from './auth/session';
import type { ServerConfig } from './config';
import type { Db } from './db/pool';
import type { Actor } from './engine/types';
import { needsStepUp, parseCookies, RawResponse, readJson, Router, send, sendError, sendRaw, toApiError, type Req } from './http/http';
import { registerArticlePageRoutes } from './routes/article-pages';
import { registerBusinessCardRoutes } from './routes/business-cards';
import { registerSiteLogoRoutes } from './routes/site-logo';
import { registerAddressBookRoutes } from './routes/address-books';
import { registerCalendarSyncRoutes } from './routes/calendar-sync';
import { registerAuthRoutes } from './routes/auth';
import { registerMeetingRoutes } from './routes/meetings';
import { registerAiRoutes } from './routes/ai';
import { registerEmployeeRoutes } from './routes/employee';
import { registerAssistantRoutes } from './ai/assistant';
import { registerBudgetBookingRoutes } from './routes/budget-bookings';
import { registerBookkeepingRoutes } from './routes/bookkeeping';
import { registerAccountingRoutes } from './routes/accounting';
import { registerCamtRoutes } from './routes/camt';
import { registerPaymentOrderRoutes } from './routes/payment-orders';
import { registerCommentRoutes } from './routes/comments';
import { registerNoteRoutes } from './routes/notes';
import { registerGrantRoutes } from './routes/grants';
import { registerSigningRoutes } from './routes/signing';
import { registerDeliveryRoutes } from './mail/delivery';
import { registerTicketMailRoutes } from './mail/ticket-mail';
import { registerDashboardInfoRoutes } from './routes/dashboard-info';
import { registerMailDashboardRoutes } from './routes/mail-dashboard';
import { registerReceiptInboxRoutes } from './mail/receipt-inbox';
import { registerSenderRoutes } from './mail/senders';
import { registerSpamRoutes } from './routes/spam';
import { registerNewsletterRoutes } from './routes/newsletter';
import { registerDataTransferRoutes } from './routes/data-transfer';
import { registerSystemUpdateRoutes } from './routes/system-updates';
import { registerSystemVpnRoutes } from './routes/system-vpn';
import { registerGeoRoutes } from './routes/geo';
import { registerServerAccessRoutes } from './routes/server-access';
import { registerHostingRoutes } from './routes/hosting';
import { registerSiteGenerationRoutes } from './routes/site-generation';
import { registerWebsiteRoutes } from './routes/websites';
import { registerSiteTransferRoutes } from './routes/site-transfer';
import { registerWebsiteStatsRoutes } from './routes/website-stats';
import { registerAppPasswordRoutes } from './dav/app-passwords';
import { createDavHandler } from './dav/webdav';
import { registerFileRoutes } from './routes/files';
import { registerClaudeRoutes } from './routes/claude';
import { registerSmsRoutes } from './routes/sms';
import { registerAlarmRoutes } from './routes/alarms';
import { registerMonitorRoutes } from './routes/monitor';
import { registerRemoteSupportRoutes } from './routes/remote-support';
import { registerIntegrationRoutes } from './routes/integrations';
import { registerDisplayDeviceRoutes } from './routes/display-devices';
import { registerDisplayTileRoutes } from './routes/display-tiles';
import { refreshPayrexx, registerShopRoutes } from './routes/shop';
import { registerShopOrderRoutes } from './shop/orders';
import { registerBookingRoutes } from './routes/booking';
import { registerPortalRoutes } from './routes/portal';
import { registerPayrexxRoutes } from './routes/payrexx';
import { registerReceiptCopyRoutes } from './routes/receipt-copy';
import { registerReceiptPageRoutes } from './routes/receipt-page';
import { registerDeviceWatchRoutes } from './routes/device-watch';
import { registerFleetRoutes } from './routes/fleet';
import { registerBackupRoutes } from './routes/backup';
import { registerTerminalRoutes } from './routes/terminal';
import { registerPlatformRoutes } from './routes/platform';
import { registerHostSecurityRoutes } from './routes/host-security';
import { registerWordPressRoutes } from './routes/wordpress';
import { registerSiteBackupRoutes } from './routes/site-backups';
import { registerNetscanRoutes } from './routes/netscan';
import { registerVirusMailRoute } from './virus/mail';
import { registerWebscanRoutes } from './routes/webscan';
import { registerSitescanRoutes } from './routes/sitescan';
import { registerContactReportRoutes } from './routes/contact-report';
import { registerSecurityNoticeRoutes } from './routes/security-notices';
import { registerResourceRoutes } from './routes/resources';
import { registerPortabilityRoutes } from './routes/portability';
import { registerSystemRoutes } from './routes/system';
import { registerVaultRoutes } from './routes/vault';
import { registerServiceRoutes } from './routes/services';
import { registerWorkRoutes } from './routes/work';
import { registerAgreementRoutes } from './routes/agreements';
import { registerHandbookRoutes } from './routes/handbooks';
import { registerKnowledgeRoutes } from './routes/knowledge';
import { registerApiKeyRoutes } from './mcp/api-keys';
import { createMcpHandler } from './mcp/mcp';

export interface AppDeps {
  db: Db;
  config: ServerConfig;
  log?: (m: string) => void;
}

export const actorOf = (req: Req): Actor => {
  if (!req.user) throw new ApiError('unauthenticated', 'Sitzung abgelaufen. Bitte erneut anmelden.');
  return { user: req.user, ip: req.ip, keys: req.keys };
};

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);

export function createApp(deps: AppDeps) {
  const log = deps.log ?? ((m: string) => console.error(m));
  const { config, db } = deps;
  const keys = new KeyRing(config.instanceKey);
  const router = new Router();
  registerAuthRoutes(router, { ...deps, log });
  registerFileRoutes(router, deps);
  registerCamtRoutes(router, deps);
  registerPaymentOrderRoutes(router, deps);
  registerBookkeepingRoutes(router, deps);
  registerAccountingRoutes(router, { ...deps, log });
  registerBudgetBookingRoutes(router, deps);
  registerCommentRoutes(router, deps);
  registerNoteRoutes(router, deps);
  registerGrantRoutes(router, deps);
  registerSigningRoutes(router, deps);
  registerDeliveryRoutes(router, deps);
  registerTicketMailRoutes(router, deps);
  registerDashboardInfoRoutes(router, deps);
  registerMailDashboardRoutes(router, deps);
  registerSpamRoutes(router, deps);
  registerReceiptInboxRoutes(router, deps);
  registerSenderRoutes(router, deps);
  registerNewsletterRoutes(router, deps);
  registerDataTransferRoutes(router, deps);
  registerSystemUpdateRoutes(router, deps);
  registerSystemVpnRoutes(router, deps);
  registerGeoRoutes(router, deps);
  registerServerAccessRoutes(router, deps);
  const hosting = registerHostingRoutes(router, deps);
  registerWebsiteRoutes(router, deps);
  registerSiteTransferRoutes(router, deps, hosting);
  registerWebsiteStatsRoutes(router, deps);
  registerSiteGenerationRoutes(router, { ...deps, log });
  registerAddressBookRoutes(router, deps);
  registerCalendarSyncRoutes(router, deps);
  registerMeetingRoutes(router, deps);
  registerAiRoutes(router, deps);
  registerEmployeeRoutes(router, deps);
  // KI-Assistent: Qwen als Hauptclient (ruft intern dieselben Routen auf wie die Oberfläche)
  registerAssistantRoutes(router, { ...deps, log });
  registerVaultRoutes(router, deps);
  registerWorkRoutes(router, deps);
  registerServiceRoutes(router, deps);
  registerAgreementRoutes(router, deps);
  registerHandbookRoutes(router, deps);
  registerKnowledgeRoutes(router, deps);
  registerArticlePageRoutes(router, deps);
  registerReceiptCopyRoutes(router, deps);
  registerReceiptPageRoutes(router, deps);
  registerBusinessCardRoutes(router, deps);
  registerSiteLogoRoutes(router, deps);
  registerSystemRoutes(router, deps);
  registerPortabilityRoutes(router, deps);
  registerAppPasswordRoutes(router, deps);
  registerApiKeyRoutes(router, deps);
  registerClaudeRoutes(router, deps);
  registerSmsRoutes(router, deps);
  registerAlarmRoutes(router, deps);
  registerMonitorRoutes(router, deps);
  registerRemoteSupportRoutes(router, deps);
  registerIntegrationRoutes(router, deps);
  registerDisplayDeviceRoutes(router, deps);
  registerDisplayTileRoutes(router, deps);
  registerShopRoutes(router, { ...deps, log });
  registerShopOrderRoutes(router, deps);
  registerPayrexxRoutes(router, { ...deps, log }, (orderId) => refreshPayrexx(deps.db, deps.config, new KeyRing(deps.config.instanceKey), orderId));
  registerPortalRoutes(router, { ...deps, log });
  registerBookingRoutes(router, deps);
  registerFleetRoutes(router, deps);
  registerDeviceWatchRoutes(router, deps);
  registerBackupRoutes(router, deps);
  registerTerminalRoutes(router, deps);
  registerPlatformRoutes(router, deps);
  registerHostSecurityRoutes(router, deps);
  registerWordPressRoutes(router, deps);
  registerSiteBackupRoutes(router, deps);
  registerNetscanRoutes(router, deps);
  registerVirusMailRoute(router, deps);
  registerWebscanRoutes(router, deps);
  registerSitescanRoutes(router, deps);
  registerContactReportRoutes(router, deps);
  registerSecurityNoticeRoutes(router, deps);
  registerResourceRoutes(router, deps);
  // 6.4 WebDAV (eigene Anmeldung per Anwendungspasswort, ohne Sitzungs-Cookies)
  const dav = createDavHandler({ db, config, log });
  // KI-Zugang: MCP mit eigenem API-Schlüssel (Bearer), ruft intern dieselben Routen auf
  const mcp = createMcpHandler({ db, config, router, keys, log });

  async function handle(raw: IncomingMessage, res: ServerResponse): Promise<void> {
    try {
      const url = new URL(raw.url ?? '/', 'http://localhost');
      const method = (raw.method ?? 'GET').toUpperCase();
      if (url.pathname === '/dav' || url.pathname.startsWith('/dav/')) {
        const fwdDav = String(raw.headers['x-forwarded-for'] ?? '').split(',')[0]?.trim();
        return await dav(raw, res, url, (config.trustProxy && fwdDav ? fwdDav : raw.socket.remoteAddress ?? null)?.replace(/^::ffff:/, '') ?? null);
      }
      // externer KI-Zugang (MCP) nur, wenn die Installation ihn ausdrücklich einschaltet (CMX_MCP_EXTERNAL=1)
      if (url.pathname === '/mcp' && config.mcpExternal) {
        const fwdMcp = String(raw.headers['x-forwarded-for'] ?? '').split(',')[0]?.trim();
        return await mcp(raw, res, (config.trustProxy && fwdMcp ? fwdMcp : raw.socket.remoteAddress ?? null)?.replace(/^::ffff:/, '') ?? null);
      }
      const m = router.match(method, url.pathname);
      if (m === null) throw new ApiError('not_found', 'Unbekannte Adresse.');
      if (m === 'method') {
        send(res, 405, { code: 'validation', message: 'Methode nicht erlaubt.', fieldErrors: [] });
        return;
      }
      const fwd = String(raw.headers['x-forwarded-for'] ?? '').split(',')[0]?.trim();
      const ip = (config.trustProxy && fwd ? fwd : raw.socket.remoteAddress ?? null)?.replace(/^::ffff:/, '') ?? null;
      const cookies = parseCookies(raw.headers.cookie);
      const req: Req = {
        raw,
        method,
        path: url.pathname,
        query: url.searchParams,
        params: m.params,
        cookies,
        ip,
        user: null,
        sessionId: null,
        sessionKind: null,
        sessionExpiresAt: null,
        confirmed: async () => false,
        body: () => readJson(raw, config.maxJsonBytes),
        keys,
      };

      // Origin-Prüfung für alle Mutationen (zusätzlich zu SameSite=Strict und CSRF-Token)
      if (!SAFE.has(method)) {
        const origin = raw.headers.origin;
        const site = raw.headers['sec-fetch-site'];
        // Online-Shop (20.12.2026): das Schaufenster shop.<Domain> darf nur die Shop-Routen aufrufen
        const shopCall = !!config.shopOrigin && origin === config.shopOrigin && url.pathname.startsWith('/api/v1/shop/');
        // Kundenportal (Regel 152): portal.<Domain> darf nur die Portal-Routen aufrufen
        const portalCall = !!config.portalOrigin && origin === config.portalOrigin && url.pathname.startsWith('/api/v1/portal/');
        // Formulare auf Websites (Regel 90): fremde Herkunft gewollt; die Route lässt nur die Domains der Website zu
        const formCall = method === 'POST' && url.pathname.startsWith('/api/v1/forms/');
        if (!formCall && ((origin && origin !== config.publicOrigin && !shopCall && !portalCall) || (!origin && site && site !== 'same-origin'))) throw new ApiError('forbidden', 'Anfrage von fremder Herkunft abgelehnt.');
      }

      const session = await resolveSession(db, config, cookies[SESSION_COOKIE]);
      if (session) {
        req.user = session.user;
        req.sessionId = session.id;
        req.sessionKind = session.kind;
        req.sessionExpiresAt = session.expiresAt;
        req.confirmed = () => isConfirmed(db, session, cookies[CONFIRM_COOKIE]);
      }
      if (!m.route.opts.public && !session) throw new ApiError('unauthenticated', 'Sitzung abgelaufen. Bitte erneut anmelden.');
      if (!SAFE.has(method) && !m.route.opts.noCsrf) {
        const header = raw.headers['x-csrf-token'];
        if (!session || !csrfValid(session.csrfHash, Array.isArray(header) ? header[0] : header)) throw new ApiError('forbidden', 'Sicherheitsprüfung (CSRF) fehlgeschlagen. Bitte Seite neu laden.');
      }

      // Regel 182: heikle Aktion → Passkey nochmals, geprüft bevor die Anfrage gelesen wird
      if (needsStepUp(m.route.opts, m.params) && !(await req.confirmed())) throw confirmationRequired();

      const out = await m.route.handler(req);
      if (out instanceof RawResponse) sendRaw(res, out);
      else send(res, out === undefined ? 204 : 200, out);
    } catch (e) {
      const err = toApiError(e, log);
      if (!res.headersSent) sendError(res, err);
      else res.destroy();
    }
  }
  return Object.assign(handle, { routes: router.list() });
}
