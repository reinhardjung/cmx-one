# CMX One Next – verbindliche Agentenregeln

Lies `DEVELOPMENT-RULES.md`, `DEVELOPMENT-ROADMAP.md`, `SECURITY.md` und `DEFINITION-OF-DONE.md`; diese sind gemeinsame verbindliche Regeln für alle Agenten. `MASTER-REBUILD-PROMPT.md` ist der anfängliche Auftrag. Bei Widersprüchen keine Sicherheits- oder Produktentscheidung stillschweigend erfinden.

Arbeite alle Phasen in der vorgeschriebenen Reihenfolge selbstständig durch. Berichte Fortschritt und tatsächliche Blockaden; warte nicht auf Phasenfreigaben. Kein produktives Deployment ohne ausdrückliche Freigabe. Mock-Authentifizierung ausschliesslich in isolierter Entwicklung/Test; niemals produktiver Fallback. Geschützte Nutzerdaten und bestehende Änderungen erhalten, keine zusätzlichen Funktionen oder Frameworks ohne Auftrag.

## Verbindliche visuelle Referenzen

Vor der Implementierung jedes Moduls sämtliche zugehörigen Bilder und Zustände anhand von `SCREENSHOT-INVENTORY.md` und `VISUAL-REFERENCE-GUIDE.md` analysieren; Kontakte sind die zentrale UI-/UX-Referenz. Platzhalter und vereinfachte Mockansichten sind keine vollständigen Fachvorgaben. Zunächst die bestätigte Oberfläche vollständig mit Mockdaten und simulierten Schnittstellen entwickeln; Mockauth bleibt auf isolierte Entwicklung/Test beschränkt. Die alten Bilder für visuelle Abnahme und Regressionstests heranziehen, aber nicht pixelgenau kopieren. Nach erfolgreicher Prüfung der neuen Oberfläche eigene verbindliche Testreferenzen erzeugen. `SCREENSHOT-COVERAGE.md`, `DESIGN-DECISIONS.md` und `UI-UX-ACCEPTANCE-CRITERIA.md` beachten.
