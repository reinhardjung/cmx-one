# CMX One Next – Startpaket

Dieses Paket bereitet einen unabhängigen Neuaufbau vor. Lies zuerst `MASTER-REBUILD-PROMPT.md`, dann die darin genannten Unterlagen und `PROJECT-STATUS.md`. Der Prompt beauftragt alle Phasen selbstständig in der vorgegebenen Reihenfolge; es gibt keine Freigabepflicht zwischen den Entwicklungsphasen.

**Wichtige Grenze:** Der historische Projektbestand wurde bisher nicht vollständig analysiert. Dieses Paket enthält bestätigte Anforderungen und einen nachvollziehbaren Zwischenstand, jedoch keine Garantie, dass sämtliche alten Funktionen, Integrationen und UI-Zustände enthalten sind. Lücken sind in `OPEN-QUESTIONS.md` vermerkt. Ein Agent darf fehlende Spezifikationen nicht erfinden.

Die zwei beigefügten Kontaktlistenbilder sind anonymisierte Aufnahmen einer lokalen Designvorschau mit Testdaten. Sie belegen weder den Produktivstand noch Backendfunktion. Herkunft, Bildgrössen und Grenzen stehen in `UI-UX-GUIDELINES.md`.

## Entwicklung

Frontend Edition (Mock, ohne Backend):

```bash
npm install
npx playwright install chromium   # einmalig für E2E
npm run dev                        # http://localhost:5173 – simulierte Daten, Mock-Steuerung über „Simulierte Daten“
```

Mit Backend (Phase 4, lokal und isoliert, synthetische Daten):

```bash
npm run db:up                                   # PostgreSQL 16 in Docker, nur 127.0.0.1:55432
npm run build:server && CMX_DATABASE_URL=postgres://cmx@127.0.0.1:55432/cmx_dev npm run seed -w @cmx/server   # einmalig: Testdaten
npm run dev:server                              # API auf http://127.0.0.1:8080 (Migrationen laufen beim Start)
npm run dev:backend -w @cmx/web                 # Web auf http://localhost:5173 mit HTTP-Adapter
```

Prüfungen:

```bash
npm run typecheck && npm test && npm run test:server && npm run test:e2e && npm run test:e2e:backend && npm run check:contracts
```

Struktur: `packages/contracts` (Verträge, Fachregeln, CAMT), `packages/core` (CMX Core Designsystem), `packages/fixtures` (synthetische Testdaten), `apps/web` (Shell + Module, Mock-/HTTP-Adapter), `apps/server` (Backend, SQL-Migrationen), `tests/` (Unit, Vertrag, Server, E2E, visuelle Referenzen), `docs/` (Phasenberichte), `docs/STATUS.md` (Phasenstatus).

Anmeldung über Pocket ID gegen eine isolierte Testinstanz (Phase 5):

```bash
scripts/pocketid-test.sh up      # eigener Wegwerf-Container nur für Tests (127.0.0.1:1412), getrennt von jeder bestehenden Installation
npm run test:e2e:oidc            # richtet Testbenutzer/Client per Admin-API ein, Server ohne Entwicklungsanmeldung
```

Serverkonfiguration ausschliesslich über Umgebungsvariablen (`apps/server/src/config.ts`): `CMX_DATABASE_URL`, `CMX_PUBLIC_ORIGIN`, `CMX_PORT`, `CMX_STORAGE_DIR`, `CMX_TRUST_PROXY`, `CMX_OIDC_ISSUER`, `CMX_OIDC_CLIENT_ID`, `CMX_OIDC_CLIENT_SECRET(_FILE)`, `CMX_OIDC_GROUP_ADMIN|MEMBER|READONLY`, `CMX_INSTANCE_KEY(_FILE)` u. a. Produktion startet nur mit Pocket ID (https) und Instanzschlüssel; `CMX_DEV_LOGIN` ist dort gesperrt. Den Instanzschlüssel getrennt von Datenbank-Backups sichern – ohne ihn sind Tresor und Zugangsdaten nicht lesbar.
