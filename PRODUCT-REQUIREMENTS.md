# Produktanforderungen

Status: bestätigte Anforderungen aus Nutzeraufträgen und vorläufiger Bestandserhebung; keine vollständige historische Abnahme. IDs sind Paketkennungen.

- R01 Ein Kunde erhält eine eigene Installation. Authentifizierung, Rechte und Daten bleiben installations- und benutzergebunden.
- R02 Einheitliche Shell, Navigation, Dashboard, modulbezogene Kacheln und Suche; alle Module verwenden gemeinsame UI-Bausteine.
- R03 Pocket ID/OIDC, einheitliche Anmeldung, serverseitige Autorisierung und zentrale Abmeldung.
- R04 Kontakte: Personen und Organisationen, Kommunikationsmittel, Adressen, Beziehungen, Kategorien, Projekte, Tätigkeiten, Notizen und Dateien. Listen zeigen bei Personen Vor- und Nachname und bei Organisationen den Firmennamen.
- R05 Personenkennzeichen „Das bin ich“ und Organisationskennzeichen „Unsere Firma / Belegaussteller“ sind getrennt. Eigene Organisation kann gespeichert werden und liefert Belegen Firmenname, Gesellschaftsform und Logo. MWST-Feld im Kontakteditor rechts neben dem Organisationskennzeichen, responsiv.
- R06 Artikel mit Varianten, Klassifikationen, Preisen, Lieferanten, Notizen und Dateien; Belege mit Positionen, Zuordnungen, Zahlung und PDF. Positionstitel zeigt Nummer zuerst, z. B. „2 Artikel“ oder „4 Server“; bei Serverposition kein redundantes Titelfeld.
- R07 Beleg-PDF verwendet die als Rechnung angegebene Adresse; Ortszeile mit Ländercode wie „CH 8049 Zürich“, keine doppelten Orts-/Länderzeilen. Exakte Steuern und Zahlungsregeln nicht erfinden.
- R08 Dateien und Ordner, Datei-/DMS-Bezüge, Upload und Auswahl; Drag-and-drop in der bestehenden Dateiauswahl lädt automatisch hoch. Dashboard-Dateiname und Grösse auf einer Zeile, ohne unnötige Trennlinien.
- R09 Projekte und Tickets inklusive der tatsächlich bestätigten Listen, Ansichten, Beziehungen und Dateien.
- R10 Server und Instanzen mit technischen Daten, Snippets, SSH-Schlüsseln, Monitoring und berechtigten Aktionen. Die mandantenfähige WordPress-Provisionierung wurde ausdrücklich zurückgenommen; nicht als Anforderung einführen.
- R11 Inventar mit automatischer Inventarnummer, Name, Kategorie/Unterkategorie, Hersteller, Modell, Seriennummer, Beschreibung, Zustand, Status, Kontakt/Kunde, Standort, Zugewiesen an, Verantwortlicher, Tags, Notizen, Festplattenanzahl, numerischer Grösse, Betriebssystem und IP-Adresse. Komponentenstatus umfasst Lager, verliehen, gestohlen und defekt.
- R12 Inventarteile können als Gerät zusammengefasst, gemeinsam ausgegeben und zurückgenommen werden; Ausgabe/Rückgabe, geplanter und tatsächlicher Termin, ausführende Person, Zubehör und PDF-Übergabeprotokoll nachvollziehen.
- R13 Eine zentrale Creatable-Select-Komponente für geeignete verwaltbare Nachschlagewerte: erst beim erfolgreichen Speichern persistieren, atomar soweit möglich, Duplikate und parallele Konflikte verhindern, Rechte serverseitig prüfen. Keine freie Erweiterung von festen System-, Workflow- oder Sicherheitswerten ohne fachliche Erlaubnis.
- R14 Zuständiger ist bei einem neuen Datensatz standardmässig der angemeldete Bearbeiter; bestehende oder explizit ausgewählte Zuordnungen nicht ungefragt überschreiben.
- R15 System-Datumsformat standardmässig in Modulen und Listen anwenden. Dashboard-Konfiguration synchronisiert Modul-/Kachelsichtbarkeit und bietet passendes Alle-ein-/ausblenden.
- R16 Kontaktgestartete Videokonferenz: Rückkehr zum Ausgangskontakt; Tätigkeit mit Datum, Uhrzeit und Dauer, Info „Videokonferenz“, zunächst nicht verrechenbar.
- R17 Datenportabilität: geeignete CSV-, SQL- und ZIP-Ausgaben mit stabilen IDs, Dateizuordnungen und nachvollziehbaren Beziehungen; vollständige Wiederherstellung überprüfen.
- R18 Ein zentrales Designsystem; Kontakte als funktionale Vorlage für vergleichbare Listen, Aktionen, Dialoge und Detailansichten. Keine ungefragte abweichende Oberfläche.
- R19 Kontaktbeziehungen unter Adressbuch und vor Projektzuweisungen; Adressen nicht im Kommunikationsmenü anlegen. Estland EE/EUR in Standardländern. Kontaktstatus „Aktiv“ statt „Start“.
- R20 Alle tatsächlichen Funktionen und Integrationen der Referenz müssen vor Abschluss von Phase 0 anhand noch zu beschaffender, sicher freigegebener Quellen vervollständigt werden; unbestätigte Details nicht als Tatsache ausgeben.
