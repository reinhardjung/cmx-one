-- WordPress-Verwaltung entfernt (Entscheid 07.12.2026): WordPress-Seiten werden ausserhalb von CMX One verwaltet;
-- an ihre Stelle tritt später das Modul „Websites“ für Astro-Sites. Entfernt werden die WordPress-Messwerte, -Aufträge
-- und -Sicherungen (7.3) sowie die Wordfence-Schwachstellendaten (7.4). Der CMX-Zugang je Server bleibt.
-- WAF/GeoBlocking gilt künftig je Instanz-Domain, unabhängig vom Instanztyp: Tabellen umbenannt, Daten bleiben.
DROP TABLE wp_job;
DROP TABLE wp_backup;
DROP TABLE wp_php_error;
DROP TABLE wp_component;
DROP TABLE wp_status_error;
DROP TABLE wp_status;

DROP TABLE vuln_advisory;
DROP TABLE vuln_source;

ALTER TABLE wp_security_policy RENAME TO instance_security_policy;
ALTER TABLE wp_waf_exclusion RENAME TO instance_waf_exclusion;
