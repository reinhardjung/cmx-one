# Claude Code – CMX One Next

Lies und befolge `AGENTS.md` (verbindliche Agentenregeln inkl. **Testumfang nach Art der Änderung**), dazu `DEVELOPMENT-RULES.md`, `SECURITY.md` und `DEFINITION-OF-DONE.md`. Für Claude gelten dieselben Regeln wie für alle Agenten; bei Abweichungen gilt `AGENTS.md`.

**Vor jeder UI-Änderung:** die „Verbindlichen UI-Regeln“ in `DESIGN-DECISIONS.md` (Nr. 8 ff.) lesen und einhalten. Sie gelten für alle Module und dürfen nur auf ausdrücklichen Wunsch des Inhabers geändert werden.

## Git-Arbeitsweise

Am Repository arbeiten mehrere Personen gleichzeitig. Deshalb gilt für jede Arbeit:

1. **Vorher:** `git fetch origin` und vom aktuellen `origin/main` einen eigenen Branch anlegen. Nie direkt auf `main` arbeiten.
2. **Am Ende:** Branch pushen und einen Pull Request gegen `main` öffnen.
3. **Releases und Tags** setzt nur Reiny.
