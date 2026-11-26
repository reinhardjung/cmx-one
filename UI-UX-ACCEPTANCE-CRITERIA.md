# UI-/UX-Abnahmekriterien

- Vor jeder Modulimplementierung sind sämtliche zugeordneten Referenzen, ihre Klassifikation und bestätigten Fachanforderungen ausgewertet. Platzhalter gelten nicht als umgesetzter Funktionsumfang.
- CMX-Core-Komponenten und Kontakte als Referenz für vergleichbare Listen und Arbeitsabläufe sind konsistent verwendet; sichtbare Abweichungen sind fachlich begründet und dokumentiert.
- Sämtliche bestätigten Nutzerreisen der Frontend Edition sind mit reproduzierbaren Mocks und simulierten Schnittstellen interaktiv; keine produktiven Dienste nötig und keine Mockauth im Produktivbuild.
- Listen, Filter, Sortierung, Formulare, Dialoge, Kontextmenüs, Lade-, Leer-, Fehler- und Rechtezustände werden durch passende Tests geprüft; Tastatur, Fokus und Beschriftungen sind bedienbar.
- Light/Dark und 1920 × 1080, 1440 × 900, 1024 × 768 und 390 × 844 werden je relevanter Ansicht geprüft; kein verdeckter Inhalt oder unerreichbare Aktion.
- Vorliegende Altbilder werden mit Anforderungen und neuen Screenshots verglichen; keine pixelgenaue Übereinstimmung verlangt. Nach erfolgreicher Prüfung der neuen Oberfläche werden eigene Versionen als Referenzen für automatisierte visuelle Regressionen erstellt.
- Fehlende Bilder, fachliche Entscheidungen und nicht ausführbare Tests sind im Abnahmebericht sichtbar. Bestandene Funktionstests allein sind keine visuelle Abnahme.
