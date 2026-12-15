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
13. **Tastatur in Formularen:** Enter in einem Feld speichert, Shift+Enter in einem Textbereich speichert (nicht in Dialogen und offenen Auswahllisten). Zusätzlich speichert Cmd+Enter (Mac) bzw. Ctrl+Enter aus jedem Feld, auch aus Textbereichen und Rich-Text-Editoren (14.12.2026).
14. **Listen in Karten:** Trennlinien nur zwischen Einträgen – der letzte Eintrag (bzw. die unterste Zeile je Spalte) hat keine Linie.
15. **Kontakte:** keine Adressbuch-Auswahl und kein Dubletten-Knopf über der Liste.
16. **Monitoring:** Kennzahl-Kacheln nebeneinander in einer Zeile mit fester Kachelbreite (nie gestapelt, eine einzelne Kachel nie seitenbreit), darunter „Gesamtlage“ und „Benötigt Aufmerksamkeit“ nebeneinander.
17. **Nachschlagetabellen- und Einstellungen-Dialog** in halber Breite (`Dialog size="half"`, max. 880 px).
19. **Wetter neben der Uhr** ist persönlich ausschaltbar – in der Wettervorhersage selbst („Wetter neben der Uhr anzeigen“), nicht in den Uhr-Optionen. Ausgeschaltet bleibt nur ein kleines Symbol zum Wiedereinschalten.
18. **Neue Bereiche** im bestehenden Dashboard-Design (gleiche Kacheln, Karten, Elemente) – kein eigener Look pro Bereich.

20. **Keine eigenen Ablageflächen/Upload-Karten.** Wo Dateien angenommen werden (Dateien, SSH-Schlüssel …), ist die ganze Seite bzw. Liste Drag-&-Drop-Ziel; „+“ öffnet die Dateiauswahl.
21. **Keine Zusatzlisten unter Tabellen** (z. B. „Verbundene Dienste“, „Deine Aufträge“, „Prüfabläufe“, „Begrenzter Supportzugang“ auf der SSH-Schlüssel-Seite entfernt). Zustände von Diensten gehören ins Monitoring.
22. **Monitoring-Navigation** listet alle eingebundenen Dienste (Uptime Kuma, Beszel, Wazuh, PatchMon, Kopia, FleetDM, Frigate, ScreenTinker, Stalwart, MiroTalk, Termix, Alarme).
23. **Snippets ausführen** über eine eigene Spalte „Ausführen“ in der Snippet-Liste (Ziel-Server/-Instanz wählen, Freigabe, Ausführung über Termix) – nicht versteckt im Zeilenmenü.
24. **Instanztyp** ist eine Auswahl aus der Nachschlagetabelle „Instanztypen“ (Standard: WordPress, Astro), änderbar unter Nachschlagetabellen → Server.
25. **Websites sind Instanzen vom Typ „Astro“** – kein eigener Menüpunkt „Websites“. Neue Website: Instanz anlegen, Typ „Astro“ wählen, Art wählen → beim Speichern wird auch das Repo in Forgejo angelegt. Repo, Auslieferungen und Einstellungen stehen im Instanz-Editor.
26. **Mauszeiger:** Alles Klickbare (Knöpfe, Symbole wie das Schloss, Reiter, Menüeinträge, Auswahlfelder) zeigt beim Darüberfahren die Hand – zentral in `packages/core/src/styles.css`.
27. **Fernwartung (RustDesk-Server)** ist Standard jeder Installation (remote.<Domain>, Ports 21115–21117 offen) – nicht mehr „nicht eingerichtet“.
28. **Anmeldung an Zusatzdiensten:** Jeder Dienst ist entweder hinter der Schranke (Pocket ID, nur cmx_admin, eigene Anmeldung aus) oder per OIDC an Pocket ID angebunden. Stalwart: Verwaltung hinter der Schranke, Mail-Wege (JMAP, DAV, .well-known, Autoconfig) offen. ScreenTinker: „Mit CMX One anmelden“ (OIDC), keine Werbe-Startseite (`/` → `/app`).
29. **Hell/Dunkel bei Zusatzdiensten** folgt der Einstellung des Geräts (prefers-color-scheme), wo der Dienst das zulässt.

Diese Regeln dürfen nur auf ausdrücklichen Wunsch des Inhabers geändert werden. Vor jeder UI-Änderung prüfen, dass keine davon verletzt wird.
30. **Leere Listen:** kein Symbol, kein Titel, kein Knopf „Ersten Eintrag anlegen“ – angelegt wird überall nur über „+“ beim Titel. Ausnahme: Listen, in die man Einträge hineinziehen kann (Dateien), zeigen den kurzen Hinweis „Dateien einfach hierher ziehen“; beim Ziehen legt sich die Ablagefläche über die Liste (14.12.2026).
31. **Eine Kachel = ein Inhalt (15.12.2026):** Jede Kennzahl ist eine eigene kleine Kachel (StatTile bzw. Bereichskachel: Titel, grosse Zahl/Wort, Hinweis darunter), ohne Knöpfe in der Kachel; die ganze Kachel ist anklickbar. Keine Karte bündelt mehrere Listen oder Kennzahlen (z. B. „Überfällig“ und „Diese Woche fällig“ sind zwei Karten). Jede Kachel ist einzeln aus-/einblendbar (×, Einstellungs-Symbol links vom Seitentitel) und verschiebbar. Seiten ohne Modulübersicht nutzen dafür `KpiTiles`.
32. **Listen in Kacheln (15.12.2026):** höchstens 6 Einträge, immer gleiche Zeile (Trennlinien, `py-1.5`, Titel fett und kürzbar, Detail klein grau, Wert rechtsbündig). Gilt für Dashboards, Modulübersichten und Übersichtskarten.
33. **Bearbeitungsmasken (15.12.2026):** zwei Spalten wie Kontakte/Projekte – links die Hauptkarten, rechts eine schmale Spalte (360 px) mit Zuständig/Beteiligte, Zuordnung und Dateien; jede Karte mit Symbol und Titel. Labels ohne Pfeile (Link erkennt man beim Überfahren).
34. **Office und Mail (15.12.2026):** Der Bereich heisst „Office“ (Schlüssel bleibt `meeting`). „Mail“ öffnet das Webmail (webmail.<Basisdomain>) immer im selben benannten Tab `cmx-webmail`; E-Mail-Adressen öffnen dort „Neue Mail“. Die Dienste-Symbole in der Fusszeile sieht nur die Administration; alle anderen sehen Papierkorb und Version. Die Version zeigt beim Überfahren die neueste veröffentlichte Version; Admins legen per Klick ein Update-Ticket an.
35. **Postfach je Benutzer (15.12.2026):** Jeder CMX-Benutzer erhält beim ersten Login über Pocket ID automatisch ein Postfach unter der Basisdomain (Schema bei der Installation: vorname, vorname.nachname oder nachname; Umlaute ausgeschrieben, bei Kollision mit Zahl). Passwort nur verschlüsselt im Tresor des Benutzers, „Ungelesen“ wird automatisch verbunden. Das Postfach des Administrators aus der Installation wird übernommen, nicht verdoppelt.
36. **Mail-Dashboard (15.12.2026):** „Mail“ öffnet zuerst die Übersicht des eigenen Postfachs (Kacheln: ungelesen, heute, gesendet, unbeantwortet, markiert, Spam, Eingang je Tag, neueste, ungelesene, wartet auf Antwort, markierte, gesendete, häufigste Absender; je VIP-Absender eine eigene Kachel). Das Webmail öffnet nur auf Knopfdruck im eigenen Tab. CMX liest nur (IMAP, BODY.PEEK) und markiert nichts als gelesen. Kontakte zeigen den E-Mail-Verlauf mit letztem Kontakt je Richtung.
37. **Töne und Hinweise (15.12.2026):** Je Ereignis (neue E-Mail, E-Mail von VIP, neues Ticket, Systemticket) ein Ton in drei Stufen (leicht, mittel, hoch, im Browser erzeugt) und ein Hinweisfenster mit „Öffnen“ und „Ausblenden“; im Hintergrund zusätzlich Desktop-Mitteilung. Einstellbar je Benutzer unter Einstellungen → Töne und Hinweise. Mehrere CMX-Tabs melden dasselbe Ereignis nur einmal.
38. **Ordner und Listen (15.12.2026):** Bei Seiten mit Ordnerspalte steht die Symbolleiste über beiden Spalten; Ordnerkachel und Liste beginnen auf derselben Höhe. Der Tresor hat denselben Ordnerbaum wie die Dateien (Ordnernamen verschlüsselt; Löschen schiebt die Einträge auf die oberste Ebene).
