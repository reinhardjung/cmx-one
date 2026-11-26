# Modulgrenzen und Rollen

## Module und fachliche Eigentümer

| Modul (Navigation) | Ressourcen (Vertrag `CmxApi`) | Eigentum / Abhängigkeiten |
|---|---|---|
| Start / Dashboard | Aggregation | liest nur, besitzt keine Daten (ausser Präferenzen) |
| Kontakte (gemeinsam) | `contacts` | Eigentümer Kontakt, Person, Adresse, Kanal, Beziehung, Tätigkeit, Notiz |
| Business | `articles`, `receipts`, `bankAccounts`, `transactions`, `inventory`, `devices`, `handovers` | referenziert Kontakte, Projekte, Server, Dateien |
| Projekte / Tickets / Support / Meeting | `projects`, `tasks`, `tickets` | referenziert Kontakte, Dateien |
| Dateien | `files`, `vault` | Eigentümer Datei + `file_link`; andere Module verknüpfen nur |
| Server | `servers`, `instances`, `snippets`, `sshKeys` | Monitoring/Aktionen über Integrationsadapter (Phase 6) |
| Backup | `backup` | Integrationsadapter Kopia |
| Video, Display | – | nicht spezifiziert (Platzhalter) |
| Querschnitt | `lookups`, `customFields`, `settings`, `preferences`, `notifications`, `search`, `audit`, `trash`, `portability`, `integrations` | Core-Plattform |

UI-Komponenten kennen nur `@cmx/contracts`; kein Modul spricht direkt mit externen Diensten oder der Datenbank.

## Rollen (Entwurf, `permissionsForRole`)

| Recht | admin | member | readonly |
|---|---|---|---|
| `<modul>.read` | ✓ | ✓ | ✓ (ausser `credentials`) |
| `<modul>.write/delete/export/import` | ✓ | ✓ | – |
| `settings.manage`, `credentials.*` (ausser lesen) | ✓ | – | – |
| `lookups.write` (neue Auswahlwerte) | ✓ | ✓ | – |

Feinere Rechte je Benutzer: Tabelle `user_permission`. Datensatzrechte (z. B. nur eigene Projekte) sind **nicht** bestätigt und daher nicht modelliert.
