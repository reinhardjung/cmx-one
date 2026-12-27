# Statusbericht CMX One Next

Stand: 08.12.2026. Produktiv auf dem eigenen VPS (one.cloudmeister.one, Release-Betrieb mit Docker); lokal Probebetrieb und Testlabor (OrbStack).

| Phase | Status | Nachweis |
|---|---|---|
| 0 Produkt/Architektur | **abgeschlossen**; O1, O3–O14 am 27.11. entschieden, O2 (Umfang weiterer Module) folgt vom Auftraggeber | `docs/phase-0/` |
| 1 CMX Core | **abgeschlossen** | `packages/core`, Katalog `#/catalog?module=start` (nur Preview) |
| 2 Application Shell | **abgeschlossen** | Shell, Navigation, Suche, Benachrichtigungen, Einstellungen, Themes, Responsive |
| 3 Frontend Edition | **abgeschlossen für bestätigte Anforderungen**; Platzhalter für unspezifizierte Bereiche | 21 Funktions-E2E-, 48 visuelle Tests bestanden |
| 4 Backend/PostgreSQL | **abgeschlossen** (Node.js + pg, SQL-Migrationen, alle Ressourcen, CAMT) | `apps/server`, `docs/phase-4/bericht.md` |
| 5 Pocket ID + Sicherheit | **abgeschlossen** (OIDC + PKCE, zentrale Abmeldung, Back-Channel-Widerruf, Tresor und Zugangsdaten nach O10/O14) | `docs/phase-5/bericht.md` |
| 6 Integrationen | **läuft**: umgesetzt sind E-Mail-Versand der Belege (SMTP, 3.5), Ticket-E-Mail-Eingang (IMAP/SMTP, 5.7), Wetter/Postfach/Systemstatus (8.3), Karte und Adresssuche (1.4/1.5), Adressbücher mit Stalwart-Abgleich (CardDAV, 1.12), Videokonferenzen mit MiroTalk (1.13/G30), KI-Auswertung mit Ollama/Qwen (1.14), Payrexx „Jetzt online bezahlen“ (3.6), Office-Bearbeitung mit Dateiversionen, Video-Player, DMS-Angaben, Texterkennung/OCR mit Volltextsuche und WebDAV-Zugang mit Anwendungspasswörtern (6.4), SMS über SMSly, Alarmierung mit Systemalarm-Tickets und Fernwartung mit RustDesk (8.5), Backup mit Kopia auf eigenem S3 (8.6), Terminal und Snippet-Ausführung mit Termix (7.1), Plattformdienste mit Prüfaufträgen und Supportzugang (7.2), CMX-Zugang je Server (7.3; WordPress-Verwaltung am 07.12.2026 entfernt, Migration 0067), Host-Sicherheit mit WAF/GeoBlocking je Instanz-Domain und Host-Reparatur (7.4; Wordfence-Schwachstellen am 07.12.2026 entfernt), Überwachung mit Beszel (Server) und Uptime Kuma (Instanzen) (G32, Migration 0061, 06.12.2026 – Einzelabnahme mit echten Instanzen offen), Kalender-Abgleich mit dem eigenen Stalwart-Kalender (CalDAV, G25, Migration 0062, 06.12.2026 – Einzelabnahme mit echtem Stalwart offen); Video mit Frigate (G04, Migration 0063, 06.12.2026 – Einzelabnahme mit echter Instanz offen); Display mit ScreenTinker (G08, Migration 0064, 06.12.2026 – Einzelabnahme mit echter Instanz offen) | `docs/ALT-NEU-ABGLEICH.md` |
| Websites | **umgesetzt 07.12.2026** (Migration 0068): Shop → Websites, Repo aus Vorlage in Forgejo, signierte Build-Meldung, Auslieferung über den CMX-Zugang (seit 20.12.2026 immer statisch auf den Hosting-Server), Zurücksetzen, Domains – Live-Abnahme mit Forgejo und Werkstatt-VPS offen | `docs/WEBSITES-PLAN.md` |
| Website exportieren und importieren | **umgesetzt 26.12.2026** (Migration 0156, Regel 134, Termix-Plugin 3.11.0, `cmx-instance export` und `create --import`): Astro und WordPress als eine verschlüsselte Datei auf ein anderes CMX One bringen. Packen und Einspielen liefen mit einem echten WordPress 6.8 und MariaDB in Docker. Grenze: Ein Auftrag auf dem Hosting-Server dauert höchstens eine Stunde. Offen: Abnahme mit zwei echten CMX-Servern | `tests/server/site-transfer.test.ts`, `tests/unit/site-transfer.test.ts`, `tests/e2e/site-transfer.spec.ts` |
| Überwachung aller Server | **umgesetzt 24.12.2026** (Migration 0153, Regel 131, Termix-Plugin 3.9.0, Bootstrap 1.3.0, `deploy/hosting/cmx-agents`): Agenten von Beszel, Wazuh, PatchMon und Fleet kommen auf jedem verwalteten Server mit geprüftem Zugang von selbst. Offen: Abnahme auf echten Servern | `tests/server/agents.test.ts`, `tests/unit/agents.test.ts` |
| WebScan | **umgesetzt 24.12.2026** (Migration 0146, Regel 123, Termix-Plugin 3.8.0, `deploy/webscan`): Internetanschluss und Domains von aussen prüfen, wahlweise von einem eigenen Scanner-Server, Bericht als PDF; Auswahl aus den eingetragenen Servern, externe Server (Migration 0152); bekannte Lücken und Unteradressen (27.12.2026, für 1.0.70). Offen: erster echter Scan mit Lückenprüfung über das Internet | `tests/server/webscan.test.ts`, `tests/unit/webscan.test.ts`, `tests/unit/webscan-luecken.test.ts` |
| NetScan | **umgesetzt 24.12.2026** (Regeln 79 und 124, `deploy/netscan`): Netz des Kunden von innen prüfen, Bericht als PDF, Netze mit allen Scans; bekannte Lücken über Versionen (NVD) und Testanfragen, Skript nur noch in CMX One (27.12.2026, für 1.0.70). Offen: erster Lauf von 3.3 auf einem Mac in einem echten Netz | `tests/server/netscan.test.ts`, `tests/unit/netscan-luecken.test.ts` |
| Website mit Claude generieren | **umgesetzt 23.12.2026** (Migrationen 0142 bis 0145, Regel 122, Termix-Plugin 3.7.0, Bootstrap 1.2.3): Beschreibung an der Instanz, Lauf mit Live-Schritten, Kostengrenzen, Zustimmung zu den AGB, Auslieferung auf die Temp-Domain; WordPress mit Block-Theme, Schutz geänderter Seiten und Rollback. Das WordPress-Einspielen lief gegen ein echtes WordPress 6.8.3. Offen: Abnahme mit echter Claude-API, echtem Forgejo samt Runner und Hosting-Server | `docs/GO-LIVE.md` Abschnitt 5, `tests/server/site-generation.test.ts` |
| WordPress-Wartung | **umgesetzt 20.12.2026** (Migration 0104, Termix-Plugin 2.8.0, `deploy/hosting/cmx-wp`): Ersatz für WP Remote – Sicherheitslücken aus WPVulnerability als System-Ticket, sichere Updates mit Sicherung und automatischem Zurücksetzen, Bildvergleich (Chromium), Malware-Prüfung, PHP-Fehler, Monatsbericht als PDF (Dateien + E-Mail), Anmeldung im WordPress-Admin über Pocket ID (Client über den Reparatur-Dienst). Auf blumio noch nicht getestet. | `apps/server/src/wordpress/`, `tests/server/wordpress.test.ts` |
| Online-Shop | **umgesetzt 20.12.2026** (Migration 0115, Regel 82, Dienst `deploy/services/shop`): Schaufenster `shop.<Domain>` auf dem CMX-Server, Registrierung mit E-Mail-Bestätigung, Bestellung als automatisch versendete Rechnung, Payrexx (Webhook mit Rückfrage), Versand je Artikel; auf blumio noch nicht geprüft | `tests/server/shop.test.ts`, `tests/unit/shop.test.ts`, `tests/e2e/shop.spec.ts` |
| MailScan (Spamfilter) | **umgesetzt 24.12.2026** (Migration 0147, Regel 125): Kundenpostfächer per IMAP und eigene Postfächer, KI-Prüfung mit der lokalen KI (Vorgabe aus), Sperrliste (Stalwart weist ab), Ticket bei Ausfall, Abschnitt im Kundenbericht. Am 25.12.2026 mit echten IMAP-Servern (Dovecot, Stalwart) und qwen2.5:7b gemessen: 124 selbst geschriebene erwünschte deutsche Mails, 1 falsch aussortiert; 59 von 64 deutschen Spam- und Betrugsmails erkannt. Öffentliche englische Mails: 3 von 30 erwünschten falsch (Werbung, RSS, Kennwort-Erinnerung einer Liste), 14 von 15 Spam und 20 von 30 Phishing-Mails von 2024/25 erkannt. Die deutschen Mails dienten auch zum Verbessern; bei den letzten 40 neuen waren im ersten Anlauf 5 falsch. Echte Kundenpostfächer noch nicht geprüft | `tests/server/spam.test.ts`, `tests/unit/spam.test.ts`, `tests/e2e/mailscan.spec.ts` |
| Wissen und SLAs | **umgesetzt 20.12.2026** (Migration 0116, Regeln 83/84, Dienst `deploy/services/help`): Modul „Wissen“ mit Textbausteinen im Ticket-Antwortfeld, öffentliche Hilfeseite `help.<Domain>`, SLA-Stufen am Abo-Artikel, Fristen am Ticket in Bürozeiten (seit 22.12.2026, Migration 0125) mit Mitteilung bei 75 % und bei Überschreitung; auf blumio noch nicht geprüft | `tests/server/knowledge-sla.test.ts`, `tests/unit/knowledge-sla.test.ts` |
| Digitale Visitenkarte | **umgesetzt 22.12.2026** (Migration 0138, Regel 116, Dienst `deploy/services/karte`): Kachel am eigenen Kontakt, öffentlich unter `karte.<Domain>`, vCard mit Foto, QR-Code und iPhone-Bild; auf blumio und mit echten Handys noch nicht geprüft | `tests/server/business-card.test.ts`, `tests/unit/business-card.test.ts`, `tests/e2e/business-card.spec.ts` |
| KI-Zugang (MCP) | **umgesetzt 13.12.2026** (Migration 0071): API-Schlüssel je Benutzer (read/write/deploy), `/mcp` mit 10 Werkzeugen über dieselben Routen wie die Oberfläche; Belege nur als Entwurf, Auslieferung nur mit Intent-Hash | `docs/KI-ZUGANG.md` |
| KI-Assistent | **umgesetzt 14.12.2026** (Migration 0074): lokales Qwen als Hauptclient (Menü „KI“), Werkzeuge wie MCP mit Benutzerrechten; Lesen direkt, Ändern nur nach Freigabe; externer MCP-Zugang standardmässig aus (`CMX_MCP_EXTERNAL`) – Abnahme mit echtem Modell offen | `docs/KI-ZUGANG.md` |
| Alarmregeln | **umgesetzt 13.12.2026** (Migration 0072): ein Katalog für Wazuh (seit 20.12. Wazuh 5: Abfrage jede Minute, Stufen kritisch/hoch), PatchMon (stündlich, Entstörung), Ticket-Priorität und Kanäle (SMS nur dringend); PDF „Alarmregeln CMX One“ im Modul Dateien, neue Version bei Änderung – Abnahme mit echtem Wazuh/PatchMon offen | `docs/ALARMREGELN.md` |
| Forgejo + Vorlage | **vorbereitet 13.12.2026**: Dienste `git` und `gitrunner` (Forgejo 15 LTS, auch für eigene Kunden-Repos; Runner 13 mit Docker in Docker nur für `cmx-websites`, kein Werkstatt-VPS; täglich gesichert), Tokens und Vorlage `cmx/astro-starter` (Astro 7, Keystatic, CI) per `services/setup.sh` – Live-Einrichtung offen | `docs/GO-LIVE.md` |
| 7 Infrastruktur | **läuft live (08.12.2026)**: Installer `install.sh` (Härtung, Docker, Pocket ID, TLS) und Zusatzdienste `deploy/services` als Kundenstandard: Schranke (oauth2-proxy, `cmx_admin`), Uptime Kuma, Beszel, PatchMon, Wazuh 5.0 (seit 20.12.2026, 4.x entfernt), FleetDM, MiroTalk, Frigate, ScreenTinker, Stalwart; eigener Server jeweils eingebunden, alle Dienste in Uptime Kuma; Footer-Symbole als Links mit Status; nächtlicher Abgleich Pocket-ID-Admins → `cmx_admin`. Stalwart richtet die Basisdomain mit DKIM und das erste Postfach (Pocket-ID-Administrator) automatisch ein; ScreenTinker-Registrierung geschlossen. Offen: RustDesk, Wildcard-Zertifikat mit Tippfehler-Weiterleitung, Wazuh-SSO. Entscheid 06.12. (Podman ohne Root) zurückgestellt: Erstinstallation mit Docker auf Wunsch des Auftraggebers (08.12.), Podman folgt | `deploy/README.md` (Zusatzdienste) |

## Prüfungen (zuletzt ausgeführt, 09.12.2026, vor Release 0.1.7)

- `npm run typecheck` (Root, Web, Server) – bestanden
- `npm test` – 275 bestanden, 1 übersprungen (41 Dateien)
- `npm run check:contracts` – kein JSON/JSONB, kein Mock im Produktionsbuild
- `npm run test:server` – 303/303 (38 Dateien, inkl. Sicherung mit Dienste-Export und Installationsnotizen im Tresor)
- `npm run test:e2e` – 186/186 (Mock, inkl. visuell)
- `npm run test:e2e:backend` – 132/132 gegen echtes Backend
- `npm run test:e2e:oidc` – 3/3 gegen echtes Pocket ID
- `npm audit --omit=dev` – 0 Schwachstellen
- Live auf dem VPS: Mail (DNS, DKIM, SPF, DMARC, PTR, IMAP/SMTP, Zustellung), Export der Zusatzdienste (Prüfsummen, 9 Dienste) und tägliche Sicherung mit Diensten, Kopia-Ziel bei Contabo (eigener Bucket lesen/schreiben/löschen)

## Bekannte Einschränkungen

- Datumsfelder sind native Eingaben; Darstellung folgt der Browsersprache.
- Kein automatischer axe-Barrierefreiheitsscan (Werkzeugfreigabe offen); Tastatur/Labels manuell und per E2E geprüft.
- Nur Chromium getestet.
- PDF bleibt druckbare HTML-Vorschau; Backup, Monitoring, MiroTalk folgen in Phase 6 (Backend meldet sie als „nicht angebunden“).
- Back-Channel-Logout mit echtem Pocket ID wird erst auf dem VPS (Phase 7) nachgewiesen.

## Offene Risiken Release 0.1.7 (08.12.2026)

| Schweregrad | Risiko | Auswirkung |
|---|---|---|
| mittel | Contabo-Rolle „S3 Read and Write“ erlaubt dem Backup-Benutzer, eigene Buckets anzulegen; Isolation zwischen Kunden erst mit zweitem Kunden-Bucket geprüft | gestohlener Kundenschlüssel kann Speicher auf Betreiberkosten belegen |
| mittel | Wiederherstellung der Zusatzdienste nur auf Vollständigkeit geprüft, noch keine Probe auf einem Testserver | Fehler beim Zurückspielen fallen erst im Ernstfall auf |
| niedrig | Wazuh-Dashboard: nach der Schranke zusätzlich Wazuh-Anmeldung `admin` | doppelte Anmeldung, kein SSO |
| erledigt 13.12.2026 | MiroTalk (Digest), Frigate 0.18.3, ScreenTinker 3.2.6 fest; überschreibbar mit `CMX_MEET_IMAGE`, `CMX_FRIGATE_IMAGE`, `CMX_DISPLAY_IMAGE` | Updates nur noch bewusst |
| niedrig | Admin-Abgleich startet Pocket ID nachts (03:40) kurz neu; Stalwart liest das Caddy-Zertifikat beim wöchentlichen Neustart | wenige Sekunden ohne Anmeldung bzw. Mail-Verbindungen |

## Bereich Monitoring (13.12.2026)

Leitstand aller eingebundenen Dienste unter Shop mit CMX-eigener Detailansicht je Dienst (Uptime Kuma, Beszel, Wazuh, PatchMon, Kopia, Alarme, Erreichbarkeit der übrigen Dienste). Details: `docs/MONITORING.md`.
