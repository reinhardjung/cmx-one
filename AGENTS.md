# CMX One Next – verbindliche Agentenregeln

Lies `DEVELOPMENT-RULES.md`, `SECURITY.md` und `DEFINITION-OF-DONE.md`; diese sind gemeinsame verbindliche Regeln für alle Agenten. Der Neuaufbau nach `MASTER-REBUILD-PROMPT.md` und `DEVELOPMENT-ROADMAP.md` ist umgesetzt; beide Dateien sind Hintergrund, kein laufender Auftrag.

## Arbeitsweise

Setze genau den aktuellen Auftrag um, berichte dann und warte auf den nächsten Auftrag. Keine weiteren Phasen, Module oder Verbesserungen auf eigene Faust. Bei grösseren oder unklaren Aufträgen zuerst einen kurzen Plan (betroffene Dateien, offene Fragen) vorlegen. Bei Widersprüchen keine Sicherheits- oder Produktentscheidung stillschweigend erfinden. Kein produktives Deployment ohne ausdrückliche Freigabe. Mock-Authentifizierung ausschliesslich in isolierter Entwicklung/Test; niemals produktiver Fallback. Geschützte Nutzerdaten und bestehende Änderungen erhalten, keine zusätzlichen Funktionen oder Frameworks ohne Auftrag.

## Testumfang nach Art der Änderung

Prüfungen passend zur Änderung wählen, nicht pauschal alles. Im Abschlussbericht nennen, was geprüft wurde und was nicht.

- **Nur Oberfläche** (Texte, Layout, Farben, Abstände, Komponenten ohne Logik): `npm run typecheck` und die E2E-Tests der betroffenen Ansicht (`npx playwright test -g "<Modul oder Ansicht>"`). Scheitern visuelle Referenzen (`tests/e2e/visual.spec.ts`) wegen der gewollten Änderung: **nicht anpassen oder „reparieren“**, sondern die betroffenen Bilder melden und auf Freigabe warten; erst danach Referenzen neu erzeugen (`--update-snapshots`, nur für diese Tests).
- **Frontend-Logik** (Zustände, Formulare, Validierung, Adapter): `npm run typecheck`, `npm test` und die E2E-Tests des Moduls.
- **Backend, Datenbank, Migrationen, Rechte, Anmeldung, Tresor, Integrationen**: `npm run typecheck`, `npm test`, `npm run test:server`, `npm run check:contracts` und die E2E-Tests des Moduls gegen das Backend.
- **Betrieb** (`deploy/`, `.github/workflows/`): Syntaxprüfung (`bash -n`, YAML) und ein Probelauf des betroffenen Befehls; keine App-Testsuiten.
- **Volle Suite** (alle obigen inkl. `test:e2e`, `test:e2e:backend`, `test:e2e:oidc`) nur auf ausdrückliche Anweisung oder vor einem Release-Tag `vX.Y.Z`. Die vollständigen E2E- und Server-Suiten nie gleichzeitig starten.
- **Fehlschläge:** Nach höchstens zwei erfolglosen Behebungsversuchen am selben Test stoppen und berichten (Test, Fehlermeldung, Vermutung), statt weiter zu probieren. Fehlschläge in Bereichen, die der Auftrag nicht berührt, nur melden, nicht beheben.

## Visuelle Referenzen

Bei **neuen Modulen oder grösseren Umbauten** einer Ansicht die zugehörigen Bilder und Zustände anhand von `SCREENSHOT-INVENTORY.md` und `VISUAL-REFERENCE-GUIDE.md` analysieren; Kontakte sind die zentrale UI-/UX-Referenz. `SCREENSHOT-COVERAGE.md`, `DESIGN-DECISIONS.md` und `UI-UX-ACCEPTANCE-CRITERIA.md` beachten. Bei kleinen Änderungen nur die betroffene Ansicht und ihr Referenzbild ansehen. Die alten Bilder dienen der Orientierung, nicht der pixelgenauen Kopie.

## Verbindliche UI-Regeln
Vor jeder UI-Änderung die „Verbindlichen UI-Regeln“ in `DESIGN-DECISIONS.md` (Nr. 8 ff.) lesen und einhalten – in allen Modulen. Änderungen daran nur auf ausdrücklichen Wunsch des Inhabers.
