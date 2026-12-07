# Statusbericht CMX One Next

Stand: 03.12.2026. Lokaler Probebetrieb (OrbStack), kein produktives Deployment.

| Phase | Status | Nachweis |
|---|---|---|
| 0 Produkt/Architektur | **abgeschlossen**; O1, O3–O14 am 27.11. entschieden, O2 (Umfang weiterer Module) folgt vom Auftraggeber | `docs/phase-0/` |
| 1 CMX Core | **abgeschlossen** | `packages/core`, Katalog `#/catalog?module=start` (nur Preview) |
| 2 Application Shell | **abgeschlossen** | Shell, Navigation, Suche, Benachrichtigungen, Einstellungen, Themes, Responsive |
| 3 Frontend Edition | **abgeschlossen für bestätigte Anforderungen**; Platzhalter für unspezifizierte Bereiche | 21 Funktions-E2E-, 48 visuelle Tests bestanden |
| 4 Backend/PostgreSQL | **abgeschlossen** (Node.js + pg, SQL-Migrationen, alle Ressourcen, CAMT) | `apps/server`, `docs/phase-4/bericht.md` |
| 5 Pocket ID + Sicherheit | **abgeschlossen** (OIDC + PKCE, zentrale Abmeldung, Back-Channel-Widerruf, Tresor und Zugangsdaten nach O10/O14) | `docs/phase-5/bericht.md` |
| 6 Integrationen | **läuft**: umgesetzt sind E-Mail-Versand der Belege (SMTP, 3.5), Ticket-E-Mail-Eingang (IMAP/SMTP, 5.7), Wetter/Postfach/Systemstatus (8.3), Karte und Adresssuche (1.4/1.5), Adressbücher mit Stalwart-Abgleich (CardDAV, 1.12), Videokonferenzen mit MiroTalk (1.13/G30), KI-Auswertung mit Ollama/Qwen (1.14), Payrexx „Jetzt online bezahlen“ (3.6), Office-Bearbeitung mit Dateiversionen, Video-Player, DMS-Angaben, Texterkennung/OCR mit Volltextsuche und WebDAV-Zugang mit Anwendungspasswörtern (6.4), SMS über SMSly, Alarmierung mit Systemalarm-Tickets und Fernwartung mit RustDesk (8.5), Backup mit Kopia auf eigenem S3 (8.6), Terminal und Snippet-Ausführung mit Termix (7.1), Plattformdienste mit Prüfaufträgen und Supportzugang (7.2), CMX-Zugang je Server (7.3; WordPress-Verwaltung am 07.12.2026 entfernt, Migration 0067), Host-Sicherheit mit WAF/GeoBlocking je Instanz-Domain und Host-Reparatur (7.4; Wordfence-Schwachstellen am 07.12.2026 entfernt), Überwachung mit Beszel (Server) und Uptime Kuma (Instanzen) (G32, Migration 0061, 06.12.2026 – Einzelabnahme mit echten Instanzen offen), Kalender-Abgleich mit dem eigenen Stalwart-Kalender (CalDAV, G25, Migration 0062, 06.12.2026 – Einzelabnahme mit echtem Stalwart offen); Video mit Frigate (G04, Migration 0063, 06.12.2026 – Einzelabnahme mit echter Instanz offen); Display mit ScreenTinker (G08, Migration 0064, 06.12.2026 – Einzelabnahme mit echter Instanz offen) | `docs/ALT-NEU-ABGLEICH.md` |
| Websites | **umgesetzt 07.12.2026** (Migration 0068): Shop → Websites, Repo aus Vorlage in Forgejo, signierte Build-Meldung, Auslieferung statisch/mit Server über den CMX-Zugang, Zurücksetzen, Domains/Variablen/Geheimnisse – Live-Abnahme mit Forgejo und Werkstatt-VPS offen | `docs/WEBSITES-PLAN.md` |
| 7 Infrastruktur | wartet; benötigt autorisierte isolierte Zielumgebung. Installer-Plan (Entscheid 06.12.2026): ausschliesslich Podman ohne Root für die Kundeninstallation, kein Docker mehr (Ausnahme: Host-Reparatur 7.4 behandelt Docker-Container auf Zielservern der Kunden; lokale Entwicklung darf OrbStack bleiben); `cmx.sh`/Installer auf Podman, Ports 80/443 und Datenträger-Rechte ohne Root, Kopia-Sicherung und -Wiederherstellung, Host-Reparatur 7.4 zusätzlich für Podman-Zielserver; Test auf einer Linux-VM) | – |

## Prüfungen (zuletzt ausgeführt, 27.11.2026)

- `npm run typecheck` (Root, Web, Server) – bestanden
- `npm test` – 42/42 (Regeln, CAMT, Vertragssuite gegen Mock)
- `npm run test:server` – 128/128 (Vertragssuite über HTTP-Adapter, Sicherheit, Integrität, Konflikt, Konkurrenz, Daten, OIDC-Negativfälle, Tresor/Zugangsdaten)
- `npm run test:e2e` – 71/71 (23 funktional, 48 visuell, Mock)
- `npm run test:e2e:backend` – 20/20 gegen echtes Backend (3 Mock-Steuerungstests übersprungen)
- `npm run test:e2e:oidc` – 3/3 gegen echtes Pocket ID (isolierte Testinstanz) ohne Entwicklungsanmeldung
- `npm run check:contracts` – kein JSON/JSONB, kein Mock im Produktionsbuild
- `npm audit` – 0 Schwachstellen

## Bekannte Einschränkungen

- Datumsfelder sind native Eingaben; Darstellung folgt der Browsersprache.
- Kein automatischer axe-Barrierefreiheitsscan (Werkzeugfreigabe offen); Tastatur/Labels manuell und per E2E geprüft.
- Nur Chromium getestet.
- PDF bleibt druckbare HTML-Vorschau; Backup, Monitoring, MiroTalk folgen in Phase 6 (Backend meldet sie als „nicht angebunden“).
- Back-Channel-Logout mit echtem Pocket ID wird erst auf dem VPS (Phase 7) nachgewiesen.
