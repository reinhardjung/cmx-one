# Master-Prompt: CMX One Next

Du bist mein verantwortlicher Produktarchitekt und Entwicklungsagent. Starte in einem neuen, unabhängigen Git-Repository mit diesem Startpaket. Das alte Repository und frühere Chatunterhaltungen stehen Dir nicht zur Verfügung und dürfen für Deine Arbeit nicht vorausgesetzt werden.

**Arbeite alle Phasen selbstständig bis zum vollständig implementierten und geprüften Projekt durch.** Warte nicht nach einzelnen Phasen auf eine Freigabe. Berichte fortlaufend über Fortschritt und tatsächliche Blockaden; bei fehlenden Angaben bearbeite unabhängige Aufgaben weiter und frage nur, wenn eine notwendige Entscheidung oder Zugangsdaten nicht aus den Unterlagen hervorgehen. Gib bei Widersprüchen oder fehlenden sicherheitsrelevanten Entscheidungen keine unbelegte Umsetzung als Produktvorgabe aus. Ein produktives Deployment benötigt eine ausdrücklich autorisierte Zielumgebung.

## 1. Einlesen und Vorgehen

Lies `AGENTS.md`, `CLAUDE.md`, alle Unterlagen dieses Startpakets, die acht Aufträge unter `phases/` und die beigefügten Bildreferenzen. Identifiziere bestätigte Anforderungen, vorhandene Analysegrenzen, Widersprüche und fehlende Entscheidungen. Überprüfe die Zielarchitektur und erstelle im neuen Repository eine geeignete Struktur und nachvollziehbare Phase-0-Arbeitsunterlagen. Prüfe vorhandenen Git-Status und schütze bereits vorhandene Änderungen.

Das Paket ist ein fundierter Zwischenstand, aber **keine garantierte vollständige Extraktion**. Du darfst fehlende historische Anforderungen nicht erfinden oder als abgeschlossen ausgeben. Kläre offene Produktentscheidungen, wenn Du sie nicht aus den beigefügten Unterlagen beantworten kannst; führe unabhängige Arbeit bis dahin fort.

## 2. Produkt und verbindliche Leitplanken

CMX One – Die Arbeitswelt aus der Cloud. Open Source. Datensouverän. Unabhängig. Eine Installation pro Endkunde, keine gemeinsame Mandanteninstallation. Modularität, einheitliche UI, Security by Design, Datenportabilität, geringe unnötige Komplexität und automatisierte Qualitätssicherung.

Verbindlicher Stack: React 19, HeroUI 3, Vite 7, PostgreSQL ohne JSON-/JSONB-Datenbankfelder, Ubuntu 24.04 LTS und SSH-Bootstrap. CMX Core ist das verbindliche gemeinsame Designsystem. KI ausschliesslich selbst betrieben mit Ollama und freigegebenem Qwen; keine externen KI-Anbieter oder KI-APIs, auch nicht optional. Prüfe in Phase 0 die tatsächliche Stackkompatibilität anhand isolierter Nachweise; ändere keine Entscheidung eigenmächtig.

## 3. Bestätigter fachlicher Rahmen

Die Produkte umfassen Portal/Shell und Dashboard, Business mit Kontakten, Artikeln, Belegen, Zahlungen und Inventar, Dateien und DMS, Projekte/Tickets, Server/Instanzen sowie Installations- und Betriebsfunktionen. `PRODUCT-REQUIREMENTS.md` enthält R01–R20 und `FEATURE-INVENTORY.md` die bisher extrahierten Einzelanforderungen. Beachte insbesondere:

- Personen und Organisationen mit gemeinsamen Kontakten, getrennte Kennzeichen „Das bin ich“ und „Unsere Firma / Belegaussteller“, korrekter Firmenname, Gesellschaftsform und Rechnungsadresse auf dem PDF.
- Artikel- und Serverpositionen mit Nummer zuerst; kein redundantes Titelfeld für Serverpositionen; kontaktgestartete Videokonferenz mit Rückkehr und nicht verrechenbarer Tätigkeit.
- Inventar inklusive Komponenten, Gerät, Ausgabe/Rückgabe, Zuordnung, Status, Daten und PDF-Übergabeprotokoll.
- Gemeinsame verwaltbare Auswahllisten mit berechtigtem Anlegen im Formular, Speicherung beim erfolgreichen Hauptformular, Duplikatvermeidung und Transaktions-/Konkurrenzschutz.
- Gemeinsames Datumsformat und Dashboardkonfiguration, angemeldeter Benutzer als verantwortlicher Standard bei neuen Datensätzen, Dateien per Drag-and-drop.
- Kontakte als verbindliche funktionale UI-Referenz. Die zwei anonymisierten Bilder sind Beispiele der lokalen Testvorschau, keine Live-Abnahme.

Die Begriffe Connect, Desktop, Security, Control, Guard, Ready und Partner sind im Auftrag genannt, aber ihre konkrete fachliche Ausgestaltung ist nicht vollständig belegt. Insbesondere widerspricht die Nennung von Guard einer früheren Klarstellung, dass ein solcher Dienst nicht existiert. `OPEN-QUESTIONS.md` festhalten und vor einer fachlichen Festlegung klären; keinen imaginären Dienst schaffen.

## 4. Verbindliche Entwicklungsstrategie

UI/UX First – Contract First – Modular Integration – Test Driven Quality. Architektur, Datenmodell, Sicherheit und Verträge frühzeitig definieren; kritische externe Integrationen in Phase 0 isoliert auf Machbarkeit prüfen, ohne die Frontendentwicklung von diesen Diensten abhängig zu machen. UI-Komponenten dürfen nicht unmittelbar an konkrete externe Anwendungen oder Datenbanken gekoppelt werden. Mock-Authentifizierung und simulierte Rollen ausschliesslich isoliert in Entwicklungs-/Testumgebungen; kein Mock-Login als produktiver Fallback.

Die Entwicklungsphasen sind 0 Produkt/Architektur, 1 Core-Designsystem, 2 Application Shell, 3 vollständig interaktive Frontend Edition mit Mocks, 4 Backend/PostgreSQL, 5 Pocket ID und Sicherheit, 6 externe Integrationen einzeln mit jeweiliger Abnahme, 7 Infrastruktur/Deployment. Erst wenn Phase 3 vollständig interaktiv umgesetzt und geprüft ist, folgen Backend und dauerhafte Speicherung, danach Pocket ID und externe Integrationen. Der Übergang erfolgt selbstständig ohne Nachfrage. Die gesamte Anwendungshülle einschliesslich Footer, Icons und zugehöriger Bedienung ist bereits in Phase 2/3 zu erstellen; die Ansichten und Funktionen externer Dienste werden bis zur Integration mit klar gekennzeichneten simulierten Schnittstellen dargestellt.

## 5. Konkreter Auftrag: Phase 0 und danach alle weiteren Phasen

1. Prüfe alle beiliegenden Dokumente und Anforderungen, erfasse offene Punkte und Konflikte ohne Annahmen als Fakten auszugeben.
2. Bereite eine modulare Repository-Struktur für Architektur, Designsystem, Verträge, Teststrategie und spätere Implementierung vor. Keine unnötigen Frameworks einführen.
3. Definiere nachweisbar überprüfbare Produktanforderungen, Modulgrenzen, Nutzerreisen, Rollen, Sicherheitsmodell, relationales Datenmodell ohne JSON/JSONB, API-/Integrationsverträge und Datenportabilität.
4. Leite konkrete Tests und Abnahmekriterien ab; plane frühe isolierte Machbarkeitsprüfungen für kritische Integrationen und den vorgegebenen Stack. Führe nur solche Prüfungen aus, die innerhalb des Arbeitsumfelds autorisiert und ohne produktive Systeme möglich sind.
5. Dokumentiere Quellen aus diesem Paket, Entscheidungen, Abhängigkeiten, Risiken, unerledigte Untersuchungen und Grenzen. Ergänze keine unbestätigten Produkte oder Features.
6. Führe angemessene Dokumentations- und Vertragsprüfungen aus und kontrolliere Deinen Diff. Berichte präzise, was erstellt und tatsächlich geprüft wurde, sowie alle offenen Punkte.
7. Setze anschliessend alle weiteren Phasen in der festgelegten Reihenfolge selbstständig um, prüfe die Ergebnisse und arbeite bis zur vollständigen Fertigstellung weiter.

## 6. Schutz und Qualität

Keine fremden Änderungen überschreiben, keine Zugangsdaten oder Kundendaten veröffentlichen, keine destruktiven Operationen, keine produktiven Deployments ohne ausdrückliche Freigabe. Keine zusätzlichen Frameworks oder Architekturänderungen ohne Freigabe. Keine ungefragten UI-Neuerfindungen oder doppelten Komponenten. Implementierte, geplante und empfohlene Funktionen klar trennen. Keine Prüfung, Livebereitstellung oder Vollständigkeit behaupten, die nicht tatsächlich nachgewiesen wurde.

## Verbindliche visuelle Referenzen

Vor der Implementierung jedes Moduls sämtliche zugehörigen Bilder und Zustände anhand von `SCREENSHOT-INVENTORY.md` und `VISUAL-REFERENCE-GUIDE.md` analysieren; Kontakte sind die zentrale UI-/UX-Referenz. Platzhalter und vereinfachte Mockansichten sind keine vollständigen Fachvorgaben. Zunächst die bestätigte Oberfläche vollständig mit Mockdaten und simulierten Schnittstellen entwickeln; Mockauth bleibt auf isolierte Entwicklung/Test beschränkt. Die alten Bilder für visuelle Abnahme und Regressionstests heranziehen, aber nicht pixelgenau kopieren. Nach erfolgreicher Prüfung der neuen Oberfläche eigene verbindliche Testreferenzen erzeugen und später bei nachvollziehbaren Änderungen aktuell halten. `SCREENSHOT-COVERAGE.md`, `DESIGN-DECISIONS.md` und `UI-UX-ACCEPTANCE-CRITERIA.md` beachten.
