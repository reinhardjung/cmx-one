# Abdeckung und Grenzen der Aufnahmen

## Vorhanden

- 272 unverändert kopierte PNG-Dateien: 34 Routenkombinationen, vier Viewports und zwei Farbmodi. Je Bild stehen Route, Zustand, Klasse, Anforderungszuordnung und Hash im `SCREENSHOT-INVENTORY.md`.
- Zusätzlich fünf neue Ansichten der isolierten Designvorschau bei 1440 × 900 hell: Kontakt, Artikel, Beleg und Projekt anlegen sowie Kontakt-Spaltenkonfiguration.
- 112 Bilder aus 14 Routenkombinationen zeigen explizit Platzhalter und sind entsprechend klassifiziert. Das bedeutet nicht, dass die produktiven Module selbst nicht existieren.
- Acht Backup-Aufnahmen zeigen in der isolierten Vorschau einen Ladefehler und sind als INCONSISTENT gekennzeichnet; sie belegen keinen Produktionsfehler.

## Nicht oder nur teilweise erfasst

- Die Designvorschau bildet keine echten Pocket-ID- oder Produktionssitzungen ab. Login, produktive Rollen, serverseitige Fehler und tatsächliche Backendaktionen wurden nicht aufgenommen.
- Die 14 Platzhalterrouten konnten in dieser isolierten Vorschau nicht als vollständige Fachansicht erfasst werden: Zahlungen, Displays, Tresor, Inventar, Kalender (zwei Kontexte), Gantt, Kanban, Aufgaben, Zugangsdaten, Support, NVR-Kameras, NVR-Live und NVR-Aufnahmen.
- Konkrete Kontakt-/Artikel-/Beleg-/Projekterfassungen zeigen vereinfachte Mockformulare, nicht die vollständigen Produkteditoren. Weitere Detailansichten, Dropdowns, Such- und Filterzustände, Kontextmenüs, Einstellungen, Nachschlagetabellen und Fehlerzustände fehlen. Ein Versuch „Kontakt-Dashboard konfigurieren“ lief nach 5 Sekunden in ein Timeout; die Ursache wurde nicht abschliessend ermittelt.
- Die bestehenden 272 Bilder wurden nicht alle einzeln in Originalauflösung visuell bewertet: Es wurden repräsentative Ansichten je Route als Kontaktbögen und ausgewählte Einzelbilder betrachtet, alle Bilder mit OCR auf bestimmte sensitive Muster untersucht und die Treffer nachgeprüft. OCR ist keine Garantie für vollständige Erkennung vertraulicher Inhalte. Die fünf neuen Ansichten wurden einzeln visuell angesehen.
- Funktionaler Nachweis, Barrierefreiheits-, Interaktions- und responsives Layoutaudit aller Ansichten stehen aus. Alte Bilder dürfen nicht unbesehen als visuelle Regressionstest-Goldstandards gelten.

## Nachtrag: zusätzliche isolierte Fachansichten

120 zusätzliche Aufnahmen aus Test-Fixtures sind im Inventar ergänzt: Inventarliste, Nachschlagetabellen und Editor (24); Zahlungsübersicht und Bankkonten (16); vollständige Core-Editoren für Kontakt, Artikel und Beleg (24); Aufgaben, Kanban, Projektkalender, Zeitleiste, gesperrter Tresor und öffentliche Test-SSH-Schlüssel (48); Supportübersicht (8). Jeweils vier Viewports und beide Farbmodi; Editor- und Modulaufnahmen teilweise als Ganzseitenbild. Die alten Angaben, diese Bereiche seien ausschliesslich Platzhalter, beschreiben nur den ursprünglichen Vorschaulauf und sind durch die neuen Fixtures ergänzt.

Test-Fixtures simulieren Daten und Rechte, keine echte Pocket-ID-Anmeldung oder Produktion. Die Inventar- und Core-Editoraufnahmen verwenden eine isolierte Kopie des lokalen Arbeitsbaums mit vorhandenen uncommittierten Änderungen; sie belegen keine veröffentlichte Fassung. Einige Komponenten sind ausserhalb der Portalhülle aufgenommen. Der Tresor zeigt nur Einrichtung/gesperrten Zustand; die Schlüsselaufnahme nur künstliche öffentliche Testschlüssel.

Die separat im Kontext Meeting eingebettete Kalenderansicht, Display sowie NVR-Live, -Kameras und -Aufnahmen liegen weiterhin nur als ursprüngliche Platzhalter vor. Nicht alle Zustände, Dialoge und realen Integrationen sind vollständig erfasst. Die individuellen Aufnahmen wurden mit OCR auf ausgewählte sensitive Muster geprüft; dies ersetzt keine vollständige personenbezogene und sicherheitstechnische Einzelprüfung.

## Nachtrag 26. November: Meeting und verbleibende Ansichten

Die Kalenderansicht im Kontext Meeting wurde zusätzlich in der isolierten Portalhülle mit synthetischen Projektdaten und simulierten Diensten aufgenommen: acht Bilder in vier Viewports und zwei Farbmodi. Die frühere Angabe, diese Ansicht liege nur als Platzhalter vor, ist damit überholt.

Weiterhin fehlen funktionsfähige Aufnahmen für Display, NVR-Live, NVR-Kameras und NVR-Aufnahmen. Die lokale Portalvorschau zeigt dort Platzhalter (`tools/control-center-preview/src/App.tsx`, `tools/control-center-preview/src/AreaPanels.tsx`). Für Video beschreibt `platform/deployment/FRIGATE.md` eine separate Frigate-Oberfläche; dort sind isolierte Installation, Testidentität und für belegte Ansichten geeignete Testkameras beziehungsweise Testaufzeichnungen nötig. Aus dem Portalplatzhalter allein lässt sich deren Oberfläche nicht ableiten. Für Display wurden vorhandene Runtime-/Builder-Dateien gefunden; daraus folgt keine vollständig erfasste Bedienoberfläche. Diese Aussagen betreffen den untersuchten Bestand und beweisen weder die Abwesenheit einer produktiven Oberfläche noch deren Funktion.

Auch weitere Dialoge, reale Integrationen, Berechtigungen und Benutzerabläufe sind nicht vollständig dokumentiert. Die Aufnahmen sind als IMPROVE klassifiziert und keine freigegebenen visuellen Regressionstest-Referenzen.
