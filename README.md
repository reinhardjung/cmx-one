# CMX One Next – Startpaket

Dieses Paket bereitet einen unabhängigen Neuaufbau vor. Lies zuerst `MASTER-REBUILD-PROMPT.md`, dann die darin genannten Unterlagen und `PROJECT-STATUS.md`. Der Prompt beauftragt alle Phasen selbstständig in der vorgegebenen Reihenfolge; es gibt keine Freigabepflicht zwischen den Entwicklungsphasen.

**Wichtige Grenze:** Der historische Projektbestand wurde bisher nicht vollständig analysiert. Dieses Paket enthält bestätigte Anforderungen und einen nachvollziehbaren Zwischenstand, jedoch keine Garantie, dass sämtliche alten Funktionen, Integrationen und UI-Zustände enthalten sind. Lücken sind in `OPEN-QUESTIONS.md` vermerkt. Ein Agent darf fehlende Spezifikationen nicht erfinden.

Die zwei beigefügten Kontaktlistenbilder sind anonymisierte Aufnahmen einer lokalen Designvorschau mit Testdaten. Sie belegen weder den Produktivstand noch Backendfunktion. Herkunft, Bildgrössen und Grenzen stehen in `UI-UX-GUIDELINES.md`.

## Entwicklung (Frontend Edition)

```bash
npm install
npx playwright install chromium   # einmalig für E2E
npm run dev                        # http://localhost:5173 – simulierte Daten, Mock-Steuerung über „Simulierte Daten“
npm run typecheck && npm test && npm run test:e2e && npm run check:contracts
```

Struktur: `packages/contracts` (Verträge, Fachregeln), `packages/core` (CMX Core Designsystem), `apps/web` (Shell + Module, Mock-/HTTP-Adapter), `tests/` (Unit, E2E, visuelle Referenzen), `docs/phase-0` (Architektur, Datenmodell, Sicherheit), `docs/STATUS.md` (Phasenstatus).
