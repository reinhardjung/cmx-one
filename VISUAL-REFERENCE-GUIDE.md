# Visuelle Referenzen – verbindlicher Umgang

Bevor Du ein Modul implementierst, lies `SCREENSHOT-INVENTORY.md`, analysiere sämtliche für dieses Modul und seine Benutzerabläufe zugeordneten Bilder und gleiche sie mit `PRODUCT-REQUIREMENTS.md`, `UI-UX-GUIDELINES.md` und `DESIGN-DECISIONS.md` ab. Kontakte sind die zentrale funktionale UI-/UX-Referenz für vergleichbare Listen, Filter, Navigation und Aktionen. Die Bilder zeigen eine isolierte Designvorschau und keine bestätigte produktive Funktion.

| Klasse | Bedeutung / Verwendung |
|---|---|
| REFERENCE | Verbindliches vorhandenes Referenzmuster; nicht als pixelgenaues Ziel und nicht als vollständigen Funktionsvertrag verstehen. |
| IMPROVE | Grundstruktur als Ausgangspunkt; Abweichungen und funktionale Ergänzungen anhand der bestätigten Anforderungen verbessern. |
| REDESIGN | Bestehendes Bild für Neuplanung ungeeignet; derzeit kein Bild so klassifiziert. Keine neue Oberfläche ohne fachlichen Auftrag erfinden. |
| PLACEHOLDER | Die Vorschau zeigt keine vollständige Fachansicht. Nicht als fertiges Modul oder Design kopieren. |
| INCONSISTENT | Die Aufnahme zeigt einen belegten Fehlerzustand oder eine nicht belastbare Darstellung; Ursache und erwartetes Verhalten anhand der Anforderungen prüfen. |

Die Zuordnung ist vorläufig und bei der späteren echten visuellen Abnahme zu bestätigen. Routen ohne Bilder und fehlende Zustände stehen in `SCREENSHOT-COVERAGE.md`. Verwende die alten Aufnahmen zur Orientierung und als Grundlage für Prüfung und Regressionstests; nach Prüfung der neuen Oberfläche erstelle eigene verbindliche Testreferenzen. Ziel ist konsistente professionelle Weiterentwicklung, keine pixelgenaue Kopie.

Der sichtbare Kontakt-Anlegebildschirm der Designvorschau ist vereinfacht und ersetzt nicht die detaillierten Kontaktanforderungen; das gilt entsprechend für die übrigen Formulare der Vorschau.

## Ergänzende Fachkomponenten

Nutze auch die 120 im Inventar gesondert aufgeführten Fixture-Aufnahmen. Die Kontakteditoren zeigen die gemeinsamen Core-Komponenten; die Inventaransichten sind wegen der vom Benutzer beanstandeten uneinheitlichen Inventarbedienung als INCONSISTENT zur kritischen Prüfung eingeordnet. Die Bilder enthalten isolierte Testdaten und teilweise nicht veröffentlichte Arbeitsbaumänderungen. Sie sind keine Abnahme des Produktivstands.
