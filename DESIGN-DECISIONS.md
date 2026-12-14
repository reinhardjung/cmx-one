# Designentscheidungen und Herkunft

1. Kontakte sind verbindliche funktionale Referenz für gleiche Aufgaben. Tabellen, Filter, gemeinsame Navigation und Aktionen sind zentral zu gestalten, fachliche Unterschiede bleiben erhalten (Nutzerauftrag).
2. Bilder bilden keine abschliessende Produktspezifikation. Gerade die isolierte Designvorschau enthält vereinfachte Formulare und 14 Platzhalter. Bestätigte Felder, Nutzerabläufe und Sicherheitsanforderungen stehen über Bildern.
3. CMX Core führt gemeinsame Tokens und Komponenten für Buttons, Felder, Selects, Tabellen, Modal-/Menü- und Zustandsdarstellungen. Keine redundanten Modulvarianten (Nutzerauftrag).
4. Kontaktlistenbilder sind als REFERENCE für das allgemeine Listenmuster klassifiziert, andere erreichte Startansichten als IMPROVE; Platzhalter als PLACEHOLDER; Backup-Aufnahmen mit fehlendem isolierten Datenzugang als INCONSISTENT. Die Klassifikation ist vorläufig und kein abschliessendes visuelles Audit.
5. REDESIGN ist als Kategorie vorhanden, wurde aber für kein vorliegendes Bild als belegte Entscheidung vergeben. Keine unaufgeforderte grundlegende Neugestaltung ableiten.
6. Phase 3 entwickelt die bestätigten Arbeitsabläufe zunächst mit Mockdaten und simulierten Schnittstellen; Mockauth ausschliesslich isoliert. Nach Prüfung der neuen Oberfläche neue visuelle Testreferenzen erzeugen.
7. Alte Aufnahmen unterstützen die Abnahme; pixelgenaues Kopieren ist nicht gefordert. Tests müssen tatsächliche Interaktionen und relevante Viewports / Themes abdecken.

## Verbindliche UI-Regeln (Entscheide 14.12.2026, gelten für alle Module und jede neue Version)

8. **Kein Bestand-Auswahlfeld über Listen** („Aktive …/Archivierte …“). Der Bestand ist ein Spaltenfilter „Bestand“ in der Tabelle (leer = Aktiv, Archiviert, Alle) – zentral in `ResourceListPage`.
9. **Keine zusätzlichen Neu-/Hochladen-Knöpfe in der Werkzeugleiste.** Neu anlegen/hochladen geschieht nur über das „+“ neben dem Seitentitel.
10. **„+“ legt immer einen Eintrag des aktuellen Bereichs an.** Auf bereichsübergreifenden Seiten (Dashboards) öffnet „+“ eine Auswahl der Bereiche, in denen etwas angelegt werden kann.
11. **Dashboard-Schloss (Sperren/Entsperren) steht ganz rechts** im Seitenkopf, nicht neben dem Titel.
12. **Ungespeicherte Änderungen:** Beim Verlassen eines Editors (Zurück, Menü, Link, Browser-Zurück) fragt CMX One nach, ob verworfen werden soll – in allen Modulen (`useUnsavedGuard` / `LeaveConfirmHost`).
13. **Tastatur in Formularen:** Enter in einem Feld speichert, Shift+Enter in einem Textbereich speichert (nicht in Dialogen und offenen Auswahllisten).
14. **Listen in Karten:** Trennlinien nur zwischen Einträgen – der letzte Eintrag (bzw. die unterste Zeile je Spalte) hat keine Linie.
15. **Kontakte:** keine Adressbuch-Auswahl und kein Dubletten-Knopf über der Liste.
16. **Monitoring:** Kennzahlen, „Gesamtlage“ und „Benötigt Aufmerksamkeit“ in einer Zeile.
17. **Nachschlagetabellen-Dialog** in halber Breite (`Dialog size="half"`).
18. **Neue Bereiche** im bestehenden Dashboard-Design (gleiche Kacheln, Karten, Elemente) – kein eigener Look pro Bereich.

Diese Regeln dürfen nur auf ausdrücklichen Wunsch des Inhabers geändert werden. Vor jeder UI-Änderung prüfen, dass keine davon verletzt wird.
