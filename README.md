# CMX One

**Die Business-Plattform auf dem eigenen Server.** Kontakte, Artikel, Belege und Zahlungen, Projekte, Aufgaben und
Tickets, Dateien und Tresor, Kalender, Videokonferenzen, E-Mail, Server und Websites – in einer Anwendung, auf deinem
eigenen Server, mit deinen Daten. Freie Software unter der AGPL-3.0.

## Installation

Auf einem frischen Ubuntu- oder Debian-Server (als root):

```bash
curl -fsSL https://raw.githubusercontent.com/reinhardjung/cmx-one/main/install.sh | sudo bash
```

Der Installer fragt nach Domain und Administrator, richtet Docker, HTTPS, Anmeldung (Pocket ID) und tägliche
Sicherung ein. Betrieb, Updates und Wiederherstellung: [`deploy/README.md`](deploy/README.md).

## Technik

React 19 + HeroUI 3 im Browser, Node.js + PostgreSQL 16 auf dem Server, Anmeldung über Pocket ID (OIDC).
Tests und Releases laufen über GitHub Actions; jede Version `vX.Y.Z` wird getestet, als Abbild in
`ghcr.io/reinhardjung/cmx-one` veröffentlicht und kann mit `deploy/cmx.sh update X.Y.Z` eingespielt werden.

Die folgenden Abschnitte richten sich an Entwicklerinnen und Entwickler.

## Funktionsstand

| Bereich | Stand |
|---|---|
| Fachmodule (Kontakte, Artikel, Belege, Zahlungen, Projekte, Aufgaben, Tickets, Inventar, Dateien, Tresor, Server, Portal) | umgesetzt, Mock und Backend |
| Anmeldung, Rechte, Sicherheit | Pocket ID (OIDC + PKCE, Back-Channel-Logout), Rollen, Freigaben je Eintrag, Tresor mit Ende-zu-Ende-Verschlüsselung |
| E-Mail | Belegversand per SMTP (3.5), Ticket-E-Mail-Eingang IMAP/SMTP (5.7) |
| Kontakte | Karte und Adresssuche (1.4/1.5), Adressbücher mit Stalwart-Abgleich über CardDAV (1.12), Videokonferenzen mit MiroTalk (1.13), KI-Auswertung mit Ollama/Qwen (1.14) |
| Kalender | Termine mit Erinnerung und Videokonferenz (G25); persönlicher Abgleich mit dem eigenen Stalwart-Kalender über CalDAV (Einstellungen → Kalender, Konfliktentscheid im Termin) |
| Belege | PDF mit QR-Rechnung, PDF-Signatur, Versand per E-Mail mit einem Klick, Rechnung und Offerte online ansehen, Payrexx „Online bezahlen“ (3.6) |
| Dateien (6.4) | Versionen, Office lokal bearbeiten, Video-Player, DMS-Angaben, Texterkennung/OCR mit Volltextsuche, WebDAV-Zugang mit Anwendungspasswörtern |
| Portal | Wetter, Postfach, Systemstatus (8.3) |
| Display | Bildschirme direkt in CMX (Raspberry Pi/TV-Browser unter `display.<Domain>`): Anmeldung per Code, eigene Kacheln und Vorlagen (Regel 113) auch im Wechsel und Hochformat, fertige Übersichten und KPI-Dashboards, Wetter, Tickets nach Gruppe; offline → System-Ticket; Neu laden |
| Online-Shop | Schaufenster für Geschäftskunden unter `shop.<Domain>` auf dem CMX-Server: Artikel mit Kennzeichen „Online-Shop“, Preise ohne MWST, Registrierung mit E-Mail-Bestätigung, Bestellung = Rechnung (automatisch versendet), Zahlung per Rechnung (QR) oder Payrexx, Versand je Versandart einmal; Freischaltung unter Einstellungen → Online-Shop |
| Video | Frigate angebunden (nur lesend): Live-Standbilder, Kameras mit Zustand und Erkennung, Ereignisse mit Vorschaubild und Filter; Wiedergabe in Frigate |
| SMS, Alarmierung, Fernwartung (8.5) | Versand über das eigene SMSly-Konto aus dem Kontakt, Postausgang; Systemalarme (Uptime Kuma, Beszel, Wazuh, CrowdSec, Kopia …) werden Tickets „[System]“, Alarmempfänger per E-Mail und SMS; eigener RustDesk-Server mit Seite „Fernwartung“ |
| Backup (8.6) | Kopia: verschlüsselte Sicherungen von Datenbank, Dateiablage, Pocket ID und RustDesk-Schlüssel auf eigenem S3, Zeitplan, Prüfung, Wiederherstellung mit `deploy/cmx.sh kopia-restore` |
| Terminal (7.1) | Termix im Stack: Server werden ohne SSH-Geheimnisse eingetragen, „Per SSH öffnen“ (in CMX eingebettet oder in Termix), Snippets nur nach Freigabe des angezeigten Inhalts (SHA-256) in der echten SSH-Sitzung, Ergebnis mit Exit-Code im Protokoll |
| Plattformdienste (7.2) | Sicherheit → Verbundene Dienste: Zustand der Dienste der Installation, lesende Prüfaufträge und Prüfabläufe über den Plattform-Worker, begrenzter Supportzugang (30 Minuten, nur lesend), Plattformnachweise mit CSV |
| CMX-Zugang (7.3) | Eigener CMX-Schlüssel je Server über Termix, Host-Schlüssel per SHA-256 bestätigt – Grundlage für Host-Sicherheit und künftige Website-Deployments. Die WordPress-Verwaltung wurde am 07.12.2026 entfernt (WordPress-Seiten werden ausserhalb von CMX One verwaltet); an ihre Stelle tritt das Modul „Websites“ für Astro-Sites |
| Oberfläche (GUI-Wellen) | Welle 1 (Fundament) und Welle 2 (Stammdaten: Kontakt-Editor ohne Leerflächen, allgemeine Kontaktdaten für Organisationen, Artikel mit MWST-Satz und Standardspalten, Inventar mit Status/Zustand, Kauf und Garantie, Ausgaben und Dateien im Editor) und Welle 3 (Belege: kompakte Positionstabelle, Nummern RE-JJMMTT-hhmmss, Liste mit Überfällig-Markierung, Zahlungsübersicht mit Zeitraum) und Welle 4 (Arbeit organisieren: Kennzahlenleiste, Termine im Kalender mit Erinnerung und Videokonferenz, Zeiterfassung mit Timer und Übernahme in Rechnungen, Projekt-Editor mit Karten, Ticketliste) und Welle 5 (gemeinsamer Ticketverlauf, Dateien mit Ordnerbaum, Kacheln und Vorschau-Seitenleiste, Papierkorb mit 90-Tage-Frist) und Welle 6 (Dashboards wie das Original CMX One 1.17 mit Reitern, Modul-Dashboards und Zusatzkacheln, „Dashboard konfigurieren“ als Baum je Benutzerkonto, Übersichtsleiste über allen Listen, Nachschlagetabellen und Einstellungen je Bereich wie im Original) und Welle 7 (Server-/Instanz-Editor mit Überwachung, Video und Display mit Testdaten, einzelne Dateien aus Sicherungen herunterladen) umgesetzt; seit 06.12.2026 abends werden alle Listen und Masken wieder wie im Original CMX One 1.17.39 gestaltet (Belege, Artikel, Kontakte umgesetzt, übrige Module folgen), siehe `docs/GUI-AENDERUNGEN.md` |
| Host-Sicherheit (7.4) | Sicherheitsstatus je Server (Caddy/Coraza, CrowdSec, Wazuh, Firewall, SSH, Updates), WAF und GeoBlocking je Instanz-Domain nach Freigabe (Caddy + Coraza/OWASP CRS, Rücknahme bei Ablehnung), Host-Reparatur gestoppter Container im 5-Minuten-Fenster; Zielserver-Bausatz `deploy/host-security` |
| Websites | Shop → Websites: Astro-Websites aus Forgejo-Repos (Repo aus der Vorlage je Kunde, CI-Build signiert gemeldet), Auslieferung über den CMX-Zugang auf den Hosting-Server – immer statisch (Releases mit Zurücksetzen, Stage und Live) –, Domains je Website, Inhalte mit Keystatic unter `/admin`; siehe `docs/WEBSITES-PLAN.md` |

Live-Abnahmen mit echten Fremdsystemen stehen noch aus für Stalwart (1.12 Adressbücher, Kalender-Abgleich CalDAV), Frigate (Video), MiroTalk (1.13), Payrexx (3.6), SMSly, Monitoring-Quellen und RustDesk-Verbindungen (8.5);
Details in `docs/ALT-NEU-ABGLEICH.md`.

## Entwicklung

Frontend Edition (Mock, ohne Backend):

```bash
npm install
npx playwright install chromium   # einmalig für E2E
npm run dev                        # http://localhost:5173 – simulierte Daten, Mock-Steuerung über „Simulierte Daten“
```

Mit Backend (lokal, isoliert, synthetische Daten):

```bash
npm run db:up                                   # PostgreSQL 16 in Docker, nur 127.0.0.1:55432
npm run build:server && CMX_DATABASE_URL=postgres://cmx@127.0.0.1:55432/cmx_dev npm run seed -w @cmx/server   # einmalig: Testdaten
npm run dev:server                              # API auf http://127.0.0.1:8080 (Migrationen laufen beim Start)
npm run dev:backend -w @cmx/web                 # Web auf http://localhost:5173 mit HTTP-Adapter
```

Struktur: `packages/contracts` (Verträge, Fachregeln, PDF, CAMT, ZIP), `packages/core` (Designsystem CMX Core),
`packages/fixtures` (synthetische Testdaten), `apps/web` (Shell und Module, Mock- und HTTP-Adapter), `apps/server`
(Backend, SQL-Migrationen `apps/server/migrations`), `tests/` (Unit, Vertragssuite, Server, E2E, visuelle Referenzen),
`deploy/` (Betrieb), `marketplace/` (Server-Vorlage für den Marktplatz von Exoscale), `docs/` (Abgleich, Status, Phasenberichte).

## Prüfungen

```bash
npm run typecheck          # Root, Web, Server
npm test                   # Unit + Vertragssuite gegen den Mock
npm run test:server        # Vertragssuite über HTTP, Sicherheit, Integrationen mit lokalen Ersatzdiensten
npm run test:e2e           # Oberfläche + visuelle Referenzen (Mock)
npm run test:e2e:backend   # dieselben Abläufe gegen das echte Backend (braucht npm run db:up)
npm run test:e2e:oidc      # Anmeldung gegen eine isolierte Pocket-ID-Testinstanz (scripts/pocketid-test.sh up)
npm run check:contracts    # kein JSON/JSONB in der Datenbank, kein Mock im Produktionsbuild
```

Letzter Gesamtlauf (04.12.2026): Unit 230, Server 254, E2E Mock 159, E2E Backend 107 (+4 übersprungen).
Tests sprechen nie mit externen Diensten; Fremdsysteme (SMTP/IMAP, CardDAV, Ollama, SMSly, OCR-Werkzeuge …) werden lokal
ersetzt. Die vollständigen E2E- und Server-Suiten nicht gleichzeitig starten.

## Betrieb

Docker Compose mit `db` (PostgreSQL), `app` (Node-Server inkl. Poppler/Tesseract) und `web` (Caddy); optional
Pocket ID, Ollama, RustDesk, Termix und der Kopia-Sicherungsdienst im selben Stack. Gebaut wird direkt aus diesem Repository:

```bash
deploy/cmx.sh init     # Secrets und deploy/.env anlegen
deploy/cmx.sh up       # bauen, migrieren, starten
deploy/cmx.sh status | logs | backup | restore | pocket-setup | ai-model <modell> | kopia-runs | kopia-restore <lauf> | termix-setup
```

Ausführlich: [`deploy/README.md`](deploy/README.md). `deploy/.env` und `deploy/secrets/` gehören nie ins Repository;
`deploy/secrets/instance_key` zusätzlich ausserhalb des Servers sichern (ohne ihn sind Tresor und Zugangsdaten
nicht lesbar).

## Konfiguration

Ausschliesslich über Umgebungsvariablen (`apps/server/src/config.ts`), im Betrieb über `deploy/.env`:

| Bereich | Variablen |
|---|---|
| Grundlagen | `CMX_DATABASE_URL`, `CMX_PUBLIC_ORIGIN`, `CMX_PORT`, `CMX_STORAGE_DIR`, `CMX_MAX_UPLOAD_BYTES`, `CMX_TRUST_PROXY`, `CMX_INSTANCE_KEY(_FILE)` |
| Pocket ID | `CMX_OIDC_ISSUER`, `CMX_OIDC_CLIENT_ID`, `CMX_OIDC_CLIENT_SECRET(_FILE)`, `CMX_OIDC_GROUP_ADMIN/MEMBER/READONLY` |
| Videokonferenzen | `CMX_MEET_URL` (MiroTalk, nur https-Ursprung) |
| Stalwart-Abgleich | Zugänge je Adressbuch bzw. je Benutzer in der Oberfläche (verschlüsselt); `CMX_CARDDAV_SYNC_SECONDS`, `CMX_CALDAV_SYNC_SECONDS` (Vorgabe 300), `CMX_CARDDAV_WORKER=0`/`CMX_CALDAV_WORKER=0` zum Abschalten |
| Video | `CMX_FRIGATE_URL`, optional `CMX_FRIGATE_USER`/`CMX_FRIGATE_PASSWORD(_FILE)`, `CMX_FRIGATE_PUBLIC_URL` |
| Überwachung | `CMX_BESZEL_URL`, `CMX_BESZEL_EMAIL`, `CMX_BESZEL_PASSWORD(_FILE)`; `CMX_UPTIME_KUMA_URL`, `CMX_UPTIME_KUMA_API_KEY(_FILE)` |
| KI | `CMX_OLLAMA=1`, `CMX_AI_URL`, `CMX_AI_MODEL`, `CMX_AI_MODEL_DIGEST` (Freigabe), optional `CMX_AI_TOKEN` |
| Texterkennung | `CMX_OCR_LANGUAGES` (Vorgabe `deu+eng`), `CMX_OCR_TIMEOUT_SECONDS`, `CMX_OCR_WORKER=0` zum Abschalten |
| Fernwartung | `CMX_RUSTDESK=1`, `CMX_RUSTDESK_HOST` (öffentlicher Hostname für die Clients), optional `CMX_RUSTDESK_BIND` |
| Backup | `CMX_KOPIA=1` (S3-Zugang und Repository-Passwort werden in der Anwendung unter Backup eingerichtet) |
| Plattformdienste | keine eigenen Variablen (Dienste aus der übrigen Konfiguration), `CMX_PLATFORM_WORKER=0` schaltet den Plattform-Worker ab |
| Serveraufträge | `CMX_HOST_WORKER=0` schaltet den Worker für Host-Sicherheit ab, `CMX_WEBSITE_WORKER=0` den für Website-Auslieferungen |
| Websites | `CMX_FORGEJO_URL`, `CMX_FORGEJO_TOKEN(_FILE)`, `CMX_FORGEJO_DEPLOY_TOKEN(_FILE)` (nur read:package), `CMX_FORGEJO_TEMPLATE` (Standard `cmx/astro-starter`), `CMX_FORGEJO_TEMPLATE_WORDPRESS` (Standard `cmx/wordpress-starter`) |
| Terminal | `CMX_TERMIX=1`, `CMX_TERMIX_HOST` (eigene Adresse), danach `deploy/cmx.sh termix-setup`; die App liest den Connector aus `CMX_TERMIX_CONFIG_FILE` |

Produktion startet nur mit Pocket ID (https) und Instanzschlüssel; `CMX_DEV_LOGIN` ist dort gesperrt. E-Mail-Konten,
Adressbücher, Payrexx und SMSly (SMS) werden in der Anwendung eingerichtet (Einstellungen), Zugangsdaten dort
verschlüsselt mit dem Instanzschlüssel gespeichert.

## Verbindliche Unterlagen

`AGENTS.md`, `DEVELOPMENT-RULES.md`, `SECURITY.md`, `DEFINITION-OF-DONE.md`; visuelle
Referenzen `SCREENSHOT-INVENTORY.md` und `VISUAL-REFERENCE-GUIDE.md` (Kontakte sind die zentrale UI-Referenz).
Statusbericht: [`docs/STATUS.md`](docs/STATUS.md).

## Lizenz

CMX One ist freie Software unter der **GNU Affero General Public License v3.0 oder später** (AGPL-3.0-or-later). Den vollständigen Text findest du in der Datei [LICENSE](LICENSE).

Kurz gesagt:

- Du darfst CMX One kostenlos nutzen, verändern und weitergeben, auch kommerziell.
- Wenn du CMX One verändert über ein Netzwerk anbietest (zum Beispiel als gehosteten Dienst), musst du den veränderten Quellcode deinen Nutzerinnen und Nutzern ebenfalls unter der AGPL zur Verfügung stellen.
- Die Software wird ohne jede Gewährleistung bereitgestellt.

Programme anderer Hersteller, die CMX One als eigene Dienste startet, behalten ihre Lizenz: siehe [Programme anderer Hersteller](docs/DRITTPROGRAMME.md).

Die Namen „CMX One“ und „CLOUD Meister“ sind nicht Teil dieser Lizenz.

Für andere Lizenzbedingungen (z. B. für Hoster oder OEM-Partner) melde dich bei hallo@cloudmeister.ch.

Copyright © 2026 CLOUD Meister OÜ
