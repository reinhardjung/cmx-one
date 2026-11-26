# Datenmodell – Zielentwurf

**Verbindlich:** PostgreSQL, relationale Modelle, keine JSON- oder JSONB-Datenbankfelder. Stabile IDs, Fremdschlüssel, geeignete Typen und nachvollziehbare Dateibezüge; keine automatische Übernahme oder Löschung produktiver Daten.

**Phase-0-Entwurf:** Nutzer/Rollen/Rechte und Installation; Kontakt mit Personen-/Organisationsdaten und mehrwertigen Adressen/Kommunikationsdaten; Artikel/Varianten; Beleg/Position/Zahlungsjournal; Projekte/Tickets; Dateien und Zuordnung; Server/Instanzen; Inventar/Gerät/Komponenten/Übergaben; Nachschlagewerte; Audit und Benutzerpräferenzen. Tatsächliche Kardinalitäten, Datenhoheit, Retention, Konflikt- und Exportverträge sind zu definieren.

Bei der bisherigen statischen Suche wurden 294 CREATE-TABLE-Fundstellen in historischen Migrationsdateien gefunden; diese sind keine geprüfte vollständige aktuelle Schemaaufnahme und werden nicht blind in das neue Modell übernommen.
