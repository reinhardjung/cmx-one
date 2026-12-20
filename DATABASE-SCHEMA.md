# Datenmodell – Zielentwurf

**Verbindlich:** PostgreSQL, relationale Modelle, keine JSON- oder JSONB-Datenbankfelder. Stabile IDs, Fremdschlüssel, geeignete Typen und nachvollziehbare Dateibezüge; keine automatische Übernahme oder Löschung produktiver Daten.

**Phase-0-Entwurf:** Nutzer/Rollen/Rechte und Installation; Kontakt mit Personen-/Organisationsdaten und mehrwertigen Adressen/Kommunikationsdaten; Artikel/Varianten; Beleg/Position/Zahlungsjournal; Projekte/Tickets; Dateien und Zuordnung; Server/Instanzen; Inventar/Gerät/Komponenten/Übergaben; Nachschlagewerte; Audit und Benutzerpräferenzen. Tatsächliche Kardinalitäten, Datenhoheit, Retention, Konflikt- und Exportverträge sind zu definieren.

Bei der bisherigen statischen Suche wurden 294 CREATE-TABLE-Fundstellen in historischen Migrationsdateien gefunden; diese sind keine geprüfte vollständige aktuelle Schemaaufnahme und werden nicht blind in das neue Modell übernommen.

**Modul „Websites“ (Migration 0068):** `website` (1:1 zu `instance`, Repo, verschlüsseltes CI-Geheimnis), `website_domain`, `website_build`, `website_deploy` (höchstens eine aktive Auslieferung je Website). Migration 0114 entfernte die Art „mit Server“ (`site_type`, `port`, `website_env`, `website_secret`; Astro immer statisch, 20.12.2026). Migration 0067 entfernte die WordPress- und Wordfence-Tabellen und benannte `wp_security_policy`/`wp_waf_exclusion` in `instance_security_policy`/`instance_waf_exclusion` um.

**Temp-Domain und Live (Migration 0102, 20.12.2026):** `instance_stage` (1:1 zu `instance`): Temp-Domain der Stage (eindeutig) und `live_at` (erstes „Auf Live übernehmen“). `hosting_run.kind` kennt zusätzlich `promote`.

**WordPress-Wartung (Migration 0104, 20.12.2026):** `wp_site` (Zustand je WordPress-Instanz, Monatsbericht-Adresse, Fälligkeiten), `wp_component` (Plugins/Themes), `wp_php_error`, `wp_advisory_source`/`wp_advisory` (Zwischenspeicher WPVulnerability), `wp_vuln` (Befunde je Instanz), `wp_scan` (Malware-Prüfung, Textlisten), `wp_run`/`wp_run_step` (Aufträge, höchstens einer laufend je Instanz), `wp_visual` (Bildvergleich), `wp_report` (Monatsbericht → `file`), `instance_uptime_day` (Verfügbarkeit je Tag aus Uptime Kuma). 0103 ist unbenutzt. **WordPress-Vorlage (Migration 0113, 20.12.2026):** `system_setting` Schlüssel `wp_template` (Plugins und Grundeinstellungen als JSON-Text, wie `maps`).

**Backup-Überwachung der Hosting-Server (Migration 0108, 20.12.2026):** `site_backup_check` (je Hosting-Server: letzte Abfrage, Fehler, täglicher Lauf eingerichtet), `site_backup` (je Server und Website: Anzahl, jüngste Sicherung, Grösse, letzter Lauf mit Ergebnis). Vorfälle als System-Tickets (`alarm_incident`, Schlüssel `sitebackup:<server>:<domain>`, Regel S3).
**Kundenbericht (Migration 0109, 20.12.2026):** `contact_report` (je Kontakt und Zeitraum ab dem 25.: Datei, Empfänger, Versandzeit, Fehler; `file_id` leer = keine Daten im Zeitraum). `contact_report_setting` (Migration 0112): je Kontakt aktiv und gewählte Abschnitte (websites, servers, tickets, hours, devices); ohne Zeile kein Bericht am 25.
