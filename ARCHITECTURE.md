# Zielarchitektur

```mermaid
flowchart LR
 Shell[Shell und CMX Core UI] --> Contracts[Anwendungs- und API-Verträge]
 Contracts --> Mock[Mock-Adapter: nur isolierte Entwicklung und Test]
 Contracts --> Backend[Fachmodule und serverseitige Autorisierung]
 Backend --> PG[(PostgreSQL: relational)]
 Backend --> Adapters[Explizite Integrationsadapter]
 Adapters --> Services[Selbst betriebene Dienste]
```

Das Diagramm ist ein Vorschlag, keine bereits implementierte Architektur. UI darf nicht direkt von einer konkreten externen Anwendung oder Datenbank abhängen. Geschäftsdaten haben einen eindeutigen fachlichen Eigentümer; Zugriff über definierte Verträge. Mock-Anmeldung ist aus produktiven Artefakten ausgeschlossen.

Phase 0 definiert Modulgrenzen, Installation, API-Schemas, Datenmodelle, Rechte, Fehlermodell, Audit, Exporte, Migrations- und Backup-/Restore-Konzept sowie konkrete technische Machbarkeitsprüfungen. Keine zusätzlichen Frameworks oder eigenmächtigen Änderungen der verbindlichen Technologien.
