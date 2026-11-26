# Teststrategie und Abnahme

| Ebene | Werkzeug | Umfang (Stand) | Befehl |
|---|---|---|---|
| Fachregeln | Vitest | R04–R07, R11, R13, R15, SSH, Rollen | `npm test` |
| Simuliertes Serververhalten | Vitest | Transaktion/Rollback, Konflikt, Rechte, Papierkorb, Filter/Sort/Pagination, Nummernvergabe, R12, R16 | `npm test` |
| Nutzerreisen J1–J6 + R05/R14 | Playwright | alle 6 Reisen aus USER-JOURNEYS.md | `npm run test:e2e` |
| Listen & Zustände | Playwright | Filter, Sortierung, Pagination, Kacheln, Spaltenkonfiguration, Papierkorb, Lade-/Leer-/Fehler-/Rechtezustände, Validierung, Dienstausfall, Tastatur, Mobile | `npm run test:e2e` |
| Visuelle Regression | Playwright | 6 Ansichten × 4 Viewports × 2 Farbmodi = 48 neue Referenzen | `npm run test:e2e` |
| Sicherheit Build | Node-Skript | kein Mock im Produktionsbuild; Abbruch bei Mock | `npm run check:contracts` |
| Datenmodell | Node-Skript + PostgreSQL 16 | kein JSON/JSONB; DDL + Constraints isoliert geprüft | `npm run check:contracts` |

Visuelle Referenzen liegen in `tests/e2e/__screenshots__/` und sind die neuen verbindlichen Testreferenzen (feste Uhrzeit 26.11.2026 10:00, Locale de-CH, deterministische Mockdaten). Bei gewollten UI-Änderungen: `npx playwright test --update-snapshots` und Diff prüfen.

Nicht abgedeckt (offen): automatisierter Barrierefreiheits-Scan (axe) – kein zusätzliches Werkzeug ohne Freigabe; Screenreader-Praxistest; Cross-Browser (Firefox/WebKit).
