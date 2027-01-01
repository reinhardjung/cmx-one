import { startPlatformWorker } from './platform/worker';
import { startServerJobWorker } from './hostsec/jobs';
import { startSiteStore } from './site-backups/store';
import { startWordPressWorker } from './wordpress/worker';
import { startContactReportWorker } from './reports/contact-report';
import { hostingOps } from './routes/hosting';
import { startWebsiteStatsWorker } from './websites/stats';
import { startMeetingTranscriptWorker } from './meetings/transcript';
import { startWebsiteDeployWorker } from './websites/deploy';
import { closeGenerationsAtStart } from './websites/generate';
import { resumeWebscans } from './webscan/run';
import { closeSitescansAtStart } from './sitescan/scan';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { createApp } from './app';
import { ConfigError, loadConfig } from './config';
import { migrate } from './db/migrate';
import { seedReadyTemplates } from './routes/display-tiles';
import { createPool } from './db/pool';
import { KeyRing } from './auth/keys';
import { startDeliveryWorker } from './mail/delivery';
import { startReminderWorker } from './work-reminders';
import { startBookingWorker } from './booking/mail';
import { startNetscanWorker } from './netscan/requests';
import { startAgreementWorker } from './agreements';
import { startShopWorker } from './shop/orders';
import { startSlaWorker } from './sla';
import { startSiteLogoWorker } from './site-logo';
import { startEmployeeWorker } from './ai/employee';
import { startTrashPurgeWorker } from './trash';
import { startTransferSweep } from './websites/site-transfer';
import { startMonitoringWorker } from './monitoring/poller';
import { startDisplayHistory } from './display/history';
import { startDisplayWatch } from './display/watch';
import { startFleetWorker } from './fleet/hosts';
import { startReceiptInboxWorker } from './mail/receipt-inbox';
import { startVirusWorker } from './virus/guard';
import { startSpamWorker } from './mail/spam';
import { startNoticeWorker } from './notices';
import { startTicketMailWorker } from './mail/ticket-mail';
import { startGeoWorker } from './routes/geo';
import { startTermixAutoSync } from './routes/terminal';
import { startAgentWorker } from './monitoring/agents';
import { startDeviceWatchWorker } from './device-watch/watch';
import { startAddressSyncWorker } from './dav/address-sync';
import { startNewsletterSyncWorker } from './newsletter/sync';
import { startCalendarSyncWorker } from './dav/calendar-sync';
import { startTextWorker } from './documents/worker';
import { startSystemDocuments } from './pdf/system-docs';
import { applyRegion, loadRegion } from './region';

/**
 * Start: `node dist/main.js` (Server) bzw. `node dist/main.js migrate` (nur Migrationen).
 * Migrationen laufen beim Serverstart automatisch (vorwärts, idempotent, Advisory Lock).
 */
async function main(): Promise<void> {
  let config;
  try {
    config = loadConfig();
  } catch (e) {
    if (e instanceof ConfigError) {
      console.error(`[config] ${e.message}`);
      process.exit(2);
    }
    throw e;
  }
  const db = createPool(config.databaseUrl);
  const dir = process.env.CMX_MIGRATIONS_DIR ?? fileURLToPath(new URL('../migrations/', import.meta.url));
  const m = await migrate(db, dir, (msg) => console.log(`[migrate] ${msg}`));
  console.log(`[migrate] ${m.applied.length} angewandt, ${m.skipped} bereits vorhanden`);
  if (process.argv[2] === 'migrate') {
    await db.end();
    return;
  }
  applyRegion(await loadRegion(db));
  // Fehlt etwas an den Vorlagen, soll der Server trotzdem starten; der nächste Start versucht es wieder
  await seedReadyTemplates(db).then(
    (n) => n && console.log(`[display] ${n} mitgelieferte Vorlagen angelegt`),
    (e: unknown) => console.error(`[display] Mitgelieferte Vorlagen nicht angelegt: ${e instanceof Error ? e.message : String(e)}`),
  );
  if (config.devLogin) console.warn('[warn] CMX_DEV_LOGIN aktiv – Entwicklungsanmeldung ohne Identitätsanbieter. Niemals produktiv verwenden.');
  const app = createApp({ db, config });
  // Frist für den ganzen Empfang einer Anfrage: Grosse Uploads (Datensicherung bis 3.5 GB) brauchen bei üblichen
  // Leitungen länger als zwei Minuten und wurden sonst mittendrin getrennt. Kopfzeilen weiterhin höchstens 30 Sekunden.
  const server = createServer({ requestTimeout: 3_600_000, headersTimeout: 30_000 }, (req, res) => void app(req, res));
  server.listen(config.port, config.host, () => console.log(`[http] CMX One API ${__CMX_VERSION__} auf http://${config.host}:${config.port} (${config.env})`));
  // Versandaufträge (E-Mail) im selben Prozess, ohne zusätzlichen Dienst
  const ring = new KeyRing(config.instanceKey);
  const stopWorker = config.env === 'test' ? () => undefined : startDeliveryWorker(db, ring, (m) => console.log(m), { storageDir: config.storageDir, config });
  // E-Mail-Eingänge (IMAP-Abruf) und Ticket-Antworten
  const stopInbox = config.env === 'test' ? () => undefined : startTicketMailWorker(db, ring, { storageDir: config.storageDir, maxUploadBytes: config.maxUploadBytes, config }, (m) => console.log(m));
  // Adressverzeichnis (swisstopo) monatlich aktualisieren
  const stopGeo = config.env === 'test' ? () => undefined : startGeoWorker(db, (m) => console.log(m));
  // 1.12 Adressbücher mit Stalwart abgleichen (CardDAV)
  const stopDav = config.env === 'test' || process.env.CMX_CARDDAV_WORKER === '0' ? () => undefined : startAddressSyncWorker(db, ring, (m) => console.log(m));
  // Newsletter (Listmonk): Selbstanmeldungen → Kontakte, Name/E-Mail → Listmonk (alle 10 Minuten)
  const stopNews = config.env === 'test' || !config.listmonk || process.env.CMX_NEWSLETTER_WORKER === '0' ? () => undefined : startNewsletterSyncWorker(db, config.listmonk, (m) => console.log(m));
  // Phase 6 (G25): Termine mit dem eigenen Stalwart-Kalender abgleichen (CalDAV)
  const stopCal = config.env === 'test' || process.env.CMX_CALDAV_WORKER === '0' ? () => undefined : startCalendarSyncWorker(db, ring, (m) => console.log(m));
  // 6.4 Texterkennung (OCR) und Textextraktion für die Volltextsuche
  const stopText = config.env === 'test' || process.env.CMX_OCR_WORKER === '0' ? () => undefined : startTextWorker(db, config, (m) => console.log(m));
  // Systemdokumente im Modul Dateien (z. B. „Alarmregeln CMX One.pdf“): beim Start anlegen bzw. neue Version
  if (config.env !== 'test') startSystemDocuments(db, config, (m) => console.log(m));
  // 7.2 Plattform-Worker: lesende Dienstprüfungen
  const stopPlatform = config.env === 'test' || process.env.CMX_PLATFORM_WORKER === '0' ? () => undefined : startPlatformWorker(db, config, (m) => console.log(m));
  // 7.4 Serveraufträge (Sicherheitsstatus, Host-Reparatur, WAF)
  const stopHost = config.env === 'test' || process.env.CMX_HOST_WORKER === '0' ? () => undefined : startServerJobWorker(db, config, (m) => console.log(m));
  // WordPress-Wartung: Zustand, Sicherheitslücken, Malware-Prüfung, Monatsbericht (20.12.2026)
  const stopWp = config.env === 'test' || process.env.CMX_WORDPRESS_WORKER === '0' ? () => undefined : startWordPressWorker(db, config, (m) => console.log(m));
  // Websites in den Speicher unter System → Backup (Regel 186)
  const stopStore = config.env === 'test' ? () => undefined : startSiteStore(db, config, (m) => console.log(m));
  // Kundenbericht pro Kontakt: am 25. für den Zeitraum 25. Vormonat bis 24. (Reiny 20.12.2026)
  const stopReports = config.env === 'test' || process.env.CMX_REPORT_WORKER === '0' ? () => undefined : startContactReportWorker(db, config, (m) => console.log(m));
  // Besucherstatistik (Regel 153): jede gehostete Website von selbst zählen
  const stopStats = config.env === 'test' || !config.umami ? () => undefined : startWebsiteStatsWorker(db, config, hostingOps({ db, config }), (m) => console.log(m));
  // Meeting-Transkript: Aufnahmen aus MiroTalk mit dem lokalen Whisper abschreiben (19.12.2026)
  const stopTranscript = config.env === 'test' || !config.meetRecDir || !config.whisperUrl ? () => undefined : startMeetingTranscriptWorker(db, config, (m) => console.log(m));
  // Website mit Claude generieren: Läufe des vorigen Prozesses gelten als unterbrochen
  await closeGenerationsAtStart(db);
  await resumeWebscans(db, ring, config);
  await closeSitescansAtStart(db);
  // Modul „Websites“: Auslieferungen über den CMX-Zugang
  // Server ohne Klick in Termix eintragen (beim Start, dann stündlich)
  const stopTermix = config.env === 'test' ? () => undefined : startTermixAutoSync(db, config.termix, (m) => console.log(m));
  // Überwachungs-Agenten (Beszel, Wazuh, PatchMon, Fleet) auf jedem verwalteten Server (Regel 131)
  const stopAgents = config.env === 'test' || process.env.CMX_AGENT_WORKER === '0' ? () => undefined : startAgentWorker(db, config, (m) => console.log(m));
  const stopSites = config.env === 'test' || process.env.CMX_WEBSITE_WORKER === '0' ? () => undefined : startWebsiteDeployWorker(db, config, (m) => console.log(m));
  // G25 Terminerinnerungen (Benachrichtigungen)
  const stopReminders = config.env === 'test' ? () => undefined : startReminderWorker(db, (m) => console.log(m));
  // Terminbuchung (Regel 190): weitere Kalender lesen, einmal erinnern, E-Mails; im Minutentakt und gleich nach einer Buchung
  const stopBooking = config.env === 'test' ? () => undefined : startBookingWorker(db, config, ring, (m) => console.log(m));
  const stopAgreements = config.env === 'test' ? () => undefined : startAgreementWorker(db, { storageDir: config.storageDir, keys: ring, config }, (m) => console.log(m));
  // Online-Shop (Regel 191): Verträge, Terminwahl und Liefermeldung, sobald eine Bestellung bezahlt ist
  const stopShop = config.env === 'test' ? () => undefined : startShopWorker(db, (m) => console.log(m));
  // Netzscans (Regel 150): Fristen, eingegangene Ergebnisse, Rechnungen; jede Minute und sofort nach einem Eingang
  const stopNetscan = config.env === 'test' ? () => undefined : startNetscanWorker(db, config, (m) => console.log(m));
  // SLAs (20.12.2026): Übernahme der Stufe und Warnung bei 75 % bzw. Überschreitung im Minutentakt
  const stopSla = config.env === 'test' ? () => undefined : startSlaWorker(db, (m) => console.log(m));
  // KI-Mitarbeiter (Regel 117): Tickets vorbereiten und Einleitungssatz des Tagesüberblicks, im Minutentakt
  const stopEmployee = config.env === 'test' ? () => undefined : startEmployeeWorker(db, config, (m) => console.log(m));
  // MailScan (Regel 125): Sperrliste und neue Mails unbekannter Absender, im Minutentakt
  const stopSpam = config.env === 'test' || process.env.CMX_SPAM_WORKER === '0' ? () => undefined : startSpamWorker(db, config, (m) => console.log(m));
  // Belegeingang (Regel 133): PDF-Belege aus ausgewählten Postfächern, alle zwei Minuten
  const stopReceipts = config.env === 'test' || process.env.CMX_RECEIPT_INBOX_WORKER === '0' ? () => undefined : startReceiptInboxWorker(db, config, (m) => console.log(m));
  // Virenschutz (Regel 188): vorgemerkte Dateien nachprüfen, Erreichbarkeit und Signaturen, im Minutentakt
  const stopVirus = config.env === 'test' || !config.clamav ? () => undefined : startVirusWorker(db, config, (m) => console.log(m));
  // Aktuelle Warnungen des BACS (Regel 126): einmal am Tag Titel, Datum und Link
  const stopNotices = config.env === 'test' || process.env.CMX_NOTICE_WORKER === '0' ? () => undefined : startNoticeWorker(db, (m) => console.log(m));
  // G33: Papierkorb nach 90 Tagen automatisch leeren
  const stopTrash = config.env === 'test' ? () => undefined : startTrashPurgeWorker(db, config.storageDir, (m) => console.log(m));
  // Website-Export und -Import: abgelaufene Dateien löschen (Regel 134), stündlich
  const stopTransfer = config.env === 'test' ? () => undefined : startTransferSweep(db, config, (m) => console.log(m));
  // Phase 6: Beszel/Uptime Kuma jede Minute abfragen (nur wenn angebunden)
  const stopMonitoring = config.env === 'test' ? () => undefined : startMonitoringWorker(db, config.monitoring, (m) => console.log(m));
  // Bildschirme: offline → Meldung im Dashboard und System-Ticket (jede Minute)
  const stopDisplay = config.env === 'test' ? () => undefined : startDisplayWatch(db, config, (m) => console.log(m));
  // Verlauf der Überwachung für die Kacheln (Regel 113)
  const stopHistory = config.env === 'test' ? () => undefined : startDisplayHistory(db, config, (m) => console.log(m));
  // Geräte pro Kunde: FleetDM alle 15 Minuten abgleichen (nur wenn angebunden)
  const stopFleet = config.env === 'test' ? () => undefined : startFleetWorker(db, config.monitoring, (m) => console.log(m));
  // Linux-PCs von Kunden (Regel 189): Zustand lesen, offene Aufträge wiederholen, eindeutige Angriffe sperren
  const stopDevices = config.env === 'test' ? () => undefined : startDeviceWatchWorker(db, config, (m) => console.log(m));
  // Logo der Hauptdomain für CMX One und Hilfeseite: beim Start, dann stündlich (Regel 120)
  const stopLogo = config.env === 'test' ? () => undefined : startSiteLogoWorker(db, config.publicOrigin, (m) => console.log(m));
  const stop = () => {
    stopLogo();
    stopFleet();
    stopDevices();
    stopDisplay();
    stopHistory();
    stopCal();
    stopNews();
    stopReminders();
    stopBooking();
    stopAgreements();
    stopShop();
    stopNetscan();
    stopSla();
    stopEmployee();
    stopSpam();
    stopReceipts();
    stopVirus();
    stopNotices();
    stopTrash();
    stopTransfer();
    stopMonitoring();
    stopHost();
    stopWp();
    stopStore();
    stopReports();
    stopStats();
    stopTranscript();
    stopSites();
    stopTermix();
    stopAgents();
    stopPlatform();
    stopText();
    stopWorker();
    stopInbox();
    stopGeo();
    stopDav();
    server.close(() => void db.end().then(() => process.exit(0)));
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}

main().catch((e) => {
  console.error('[fatal]', (e as Error).message);
  process.exit(1);
});
