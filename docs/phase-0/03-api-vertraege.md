# API- und Integrationsverträge

**Maschinenlesbare Quelle:** `packages/contracts/src/` (TypeScript). `api.ts` definiert `CmxApi`; Mock- und HTTP-Adapter implementieren denselben Vertrag (Typprüfung erzwingt Vollständigkeit).

## REST-Abbildung (für Phase 4 verbindlich)

| Operation | HTTP | Hinweise |
|---|---|---|
| Liste | `GET /api/v1/<res>?page&pageSize&sort&dir&q&archived&f.<feld>=` | Filter „enthält“, case-insensitiv; serverseitige Rechte filtern Ergebnis |
| Lesen | `GET /api/v1/<res>/<id>` | |
| Anlegen | `POST /api/v1/<res>` Body `{data, pendingLookups}` | Nachschlagewerte in **derselben Transaktion** |
| Ändern | `PUT /api/v1/<res>/<id>` + `If-Match: <version>` | 409 `conflict` bei veralteter Version |
| Papierkorb | `DELETE /api/v1/<res>/<id>` (+ If-Match) | setzt `deleted_at` |
| Wiederherstellen / Archiv / Duplizieren | `POST …/restore`, `…/archive`, `…/duplicate` | |

**Fehlermodell:** `{ code, message, fieldErrors[] }` mit `code ∈ unauthenticated | forbidden | confirmation_required (Regel 182, 403) | not_found | validation | conflict | duplicate | unavailable | internal` (HTTP 401/403/404/422/409/409/503/500).

**Sicherheit je Mutation:** Session-Cookie (HttpOnly, Secure, SameSite=Strict), `X-CSRF-Token` + Origin-Prüfung, Rechteprüfung, Audit-Eintrag, Grössen-/Typprüfung bei Uploads.

## Integrationsverträge (Phase 6, je Adapter einzeln)

| Dienst | Zweck in CMX One | Status |
|---|---|---|
| Pocket ID | OIDC Authorization Code + PKCE, Logout | Phase 5 |
| Kopia | Backup-Übersicht, Auslösen | simuliert |
| Beszel / Uptime Kuma / PatchMon / Wazuh / CrowdSec | Monitoring/Sicherheit (Footer, Server) | simuliert, Zuordnung vorläufig (O8) |
| Stalwart | E-Mail-Versand Belege; Kontaktsynchronisierung (lokales CRUD unabhängig) | simuliert |
| Ollama + Qwen | KI, ausschliesslich selbst betrieben | nicht begonnen; keine externen KI-APIs (seit 23.12.2026 eine Ausnahme: Websites mit Claude generieren, ADR-05) |
| NetBird, Caddy, Meilisearch, Nextcloud, LibreChat, WordPress, FreePBX | genannt, Umfang unbestätigt | offen |

Jeder Adapter: Zeitlimit, Fehlerabbildung auf `unavailable`, kein Blockieren unbeteiligter UI (nachgewiesen für Backup per E2E).
