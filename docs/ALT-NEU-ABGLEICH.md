# Abgleich CMX One (Altversion) → CMX One Next

Stand: 30.11.2026. Quelle: `/Volumes/Daten/VPS/cmx-one` (core/ui, apps/business, apps/projects, apps/server,
apps/files, portal) gegen `apps/web` + `packages`. Methode: alle Bedientexte der Altoberflächen, die in der neuen
Version nicht vorkommen (≈ 2700, inkl. Testtexte), dazu die Moduldokumente (`apps/*/docs`) und Migrationen.

Legende: **A** = reine App-Funktion, ohne Fremddienst umsetzbar · **I** = braucht eine Integration
(Stalwart/Mail, Meet, Kalender, KI, Karten-/Adressdienst, Termix, WordPress, Kopia, SMS, Payrexx …).
Status: ☐ offen · ◐ teilweise · ☑ erledigt.

## 0. Nachschlagetabellen und Stammdaten

| | Funktion | Art | Status |
|---|---|---|---|
| 0.1 | Standardwerte (Anreden, Gesellschaftsformen, Beziehungsarten, Artikeltypen/-kategorien/Marken/Einheiten, Inventar) | A | ☑ 0010 |
| 0.2 | Kommunikationsarten: E-Mail/Telefon/Web je Geschäftlich/Privat/Sonstige, Messenger (WhatsApp, Signal, Telegram, Matrix, Skype), soziale Netzwerke (LinkedIn, X, Facebook, Instagram, Mastodon), Adressarten | A | ☑ 0011 (Adressarten fest) |
| 0.3 | Kontaktstufen mit Beschreibung | A | ☑ 0020 (Pflege im Nachschlagedialog, Anzeige im Kontakt) |
| 0.4 | Artikelgrössen und -farben (Varianten) | A | ☑ 0017 |
| 0.5 | Beleg-Nachschlagetabellen: MWST-Sätze (0 / 2,6 / 3,8 / 8,1 %), Zahlungsbedingungen, Zahlungsarten, Zahlungsgründe | A | ☑ 0014 |
| 0.6 | Länder mit Währungen, Länderauswahl je Modul, Regionen (Kantone, Bundesländer, Regionen IT/FR, US-Staaten …) | A | ☑ 0021 (ISO-Verzeichnis CLDR, Auswahl je Kontakte/Artikel/Belege, Währungen folgen, historische Werte bleiben) |
| 0.7 | Inventar: Unterkategorien, Teilestatus, Tags | A | ☑ 0029 (Unterkategorie gehört zur Kategorie und wird danach gefiltert, Tag-Vorschläge Produktion/Test/Kritisch, Teilestatus) |
| 0.8 | Nachschlagetabellen: Aktiv-Schalter, Sortierung, „verwendet in“, Konflikterkennung | A | ☑ |

## 1. Kontakte (zentrale Referenz)

| | Funktion | Art | Status |
|---|---|---|---|
| 1.1 | Status: Aktiv, Inaktiv, Pause, Stop, Kontakt-Verbot (+ Archiv) mit Statusspalte/-markierung in der Liste | A | ☑ |
| 1.2 | Kontaktbild/Logo hochladen, Avatar in Liste und Kacheln | A | ☑ |
| 1.3 | Kommunikation je Typ inkl. Messenger, soziale Netzwerke, Webseiten | A | ☑ |
| 1.4 | Adressen: Region-Auswahl je Land, Adressart, Kartenvorschau + Route | A/I | ☑ 0040 (Kartenstreifen unter jeder Adresse mit Markierung, Landeskarte swisstopo über den CMX-Server – nur Schweiz, 30 Tage zwischengespeichert, kein offener Proxy; Kartenpunkt aus der Auswahl gespeichert bzw. für manuelle Schweizer Adressen im Verzeichnis nachgeschlagen; Klick öffnet die Route in OpenStreetMap/Google Maps/Apple Karten nach Wahl der Administration; Vorschau abschaltbar). Abweichung: kein eigener Routenplaner (OSRM) |
| 1.5 | Strassen-/Adresssuche (lokaler Adressindex) | I | ☑ 0040 (amtliches Gebäudeadressverzeichnis swisstopo lokal in PostgreSQL, gestreamter Import ohne Zusatzbibliothek, Tabellentausch erst nach Prüfsumme/Mindestanzahl; Vorschläge ab 3 Zeichen, Tastatur, Auswahl füllt Strasse, Nr., PLZ, Ort, Kanton, Kartenpunkt; monatlich automatisch bzw. „Jetzt aktualisieren“ unter Einstellungen → Allgemein). Abweichung: ohne OSM-Adressen anderer Länder |
| 1.6 | vCard-Export je Kontakt; Import CSV/vCard/JSContact mit Feldzuordnung, Trennzeichen, Bildern | A | ☑ (ohne JSContact) |
| 1.7 | Dubletten erkennen, Kontakte zusammenführen (Feld für Feld A/B) | A | ☑ |
| 1.8 | Kontakt-Dashboard: Belege, Infrastruktur (Server/Instanzen), Kontakttermine (Geburtstage, Jubiläen) | A | ☑ |
| 1.9 | Liste: Filter Kategorien/Stufe, UND/ODER, Sortierung Neueste/Älteste/Zuletzt bearbeitet, Statusspalte | A | ☑ (Sortierung über Spalten Erstellt/Letzte Änderung) |
| 1.10 | Tätigkeiten: zugeordneter Artikel, Reihenfolge per Ziehen/Pfeiltasten | A | ☑ (Pfeil-Knöpfe) |
| 1.11 | Ansprechpartner als verknüpfte Kontakte (Person ↔ Organisation), „Das bin ich“ | A | ☑ 0022 (verknüpfen, Reihenfolge/Hauptkontakt, lösen ohne Löschen, neue Person aus der Organisation; „Das bin ich“ vorhanden) |
| 1.12 | Adressbücher (Global/Team/Privat) + Stalwart-Synchronisation, Konfliktentscheid | I | ☑ 0041 (jeder Kontakt gehört zu genau einem Adressbuch – vereinfacht gegenüber der Altversion mit Mehrfach-Mitgliedschaft; bestehende Kontakte im Firmenadressbuch (global); Sichtbarkeit serverseitig über book_visible: Global alle mit Kontaktrecht, Team nur Mitglieder der Projektgruppe und Administration, Privat ausschliesslich Eigentümer – auch nicht die Administration; gilt für Liste, Suche, Papierkorb, Export, Dubletten, Ansprechpartner, Zusammenführen; Bücher in Einstellungen → Adressbücher (Global/Team: Administration, Privat: jeder für sich), Löschen verschiebt Kontakte in ein Zielbuch; Kachel „Adressbuch“ im Kontakt über den Kontaktbeziehungen, Auswahl nach Buch in der Liste. Stalwart-Abgleich je Buch per CardDAV (eigener Client ohne Zusatzbibliothek, nur https mit Zertifikatsprüfung, keine Weiterleitungen, nur Einträge der eingerichteten Sammlung; App-Passwort mit Instanzschlüssel verschlüsselt): gemeinsame Standardfelder (Name, Organisation, Funktion, E-Mail, Telefon, Webseite, Messenger, Adressen, Geburtstag, Kategorien), CMX-Geschäftsfelder bleiben lokal, fremde Eigenschaften in Stalwart (Foto, Notiz, X-…) bleiben erhalten; Änderungserkennung über Fingerabdruck des gemeinsamen Inhalts, Schreiben nur bedingt (If-Match/If-None-Match); nur eine Seite geändert → übertragen, beide unterschiedlich → Konflikt mit Vergleich CMX/Stalwart im Kontakt und Entscheid (auch für Löschung gegen Änderung); in Stalwart gelöscht → Papierkorb; Hintergrundabgleich alle 5 Minuten (CMX_CARDDAV_SYNC_SECONDS) mit Lease, „Verbindung testen“ und „Jetzt abgleichen“; lokale Bearbeitung unabhängig von Stalwart. Abnahme mit echtem Stalwart offen) |
| 1.13 | Videochat starten/planen aus dem Kontakt | I | ☑ 0042 (MiroTalk SFU wie Altversion: Konferenzadresse gehört der Installation – CMX_MEET_URL, nur https-Ursprung, nie aus Kontakt-/Benutzerdaten; Kamera/Mikrofon/Bildschirm per Permissions-Policy nur für CMX und diesen Ursprung; im Kontakt Menü „Jetzt starten“ / „Planen …“; Videokonferenzen als eigene Datensätze geplant → läuft → beendet, nur für den anlegenden Benutzer sichtbar, Raum = zufällige 128-Bit-Kennung, mehrere Kontakte (nur sichtbare), Notiz; Raum eingebettet (iframe mit den von MiroTalk dokumentierten Berechtigungen) mit Zeit, Teilnehmenden, Notiz, „In neuem Fenster“; Gäste per „Link kopieren“ oder E-Mail-Einladung über den persönlichen SMTP-Versand (Protokoll je Empfänger); beim Beenden Tätigkeit „Videokonferenz: <Titel>“ mit Dauer und Notiz (nicht verrechenbar) bei allen beteiligten Kontakten (G30, R16); Meeting → Videokonferenzen als Liste/Editor wie die übrigen Module; ohne CMX_MEET_URL ehrlicher Hinweis, Erfassen bleibt möglich. Termine im Kalender (G25) und CalDAV folgen separat. Abnahme mit echter MiroTalk-Instanz offen) |
| 1.14 | KI-Auswertung | I | ☑ 0043 (wie Altversion ausschliesslich selbst betriebenes Ollama mit ausdrücklich freigegebenem Qwen-Modell: CMX_AI_URL – http nur intern, sonst https –, CMX_AI_MODEL nur getaggtes Qwen, CMX_AI_MODEL_DIGEST als Freigabe; Modell und Digest werden vor und nach jeder Inferenz geprüft, es wird nie etwas heruntergeladen; gemeinsame Karte „KI-Auswertung“ rechts in Kontakt („Kontakt zusammenfassen“), Ticket („Ticket einschätzen“) und Server („KI-Diagnose“): ausdrücklicher Start, Abfrage bis zum Ergebnis, Quelleninformationen getrennt von der Interpretation (Zusammenfassung, Klassifikation, Prioritätsvorschlag, mögliche Ursache, Empfehlung, zitierte Quellen), ähnliche Tickets per Textähnlichkeit nur sofern sichtbar; Quellen mit den Rechten des Benutzers gelesen (Modul + Zeilenrechte, private Adressbücher), höchstens 6 Quellen/5800 Zeichen, Quellen mit Zugangsdaten werden ausgelassen, keine Kommunikationsdaten/Adressen/Dateien; strikter Antwortvertrag (JSON-Schema, feste Wertelisten, nur vorgelegte Quellen, keine Zugangsdaten) – Fehler sichtbar statt erfundener Ergebnisse; nur eigene Auswertungen, beim Lesen erneute Rechteprüfung, Audit „access“; installationsweit eine Inferenz zugleich, je Benutzer höchstens zwei laufende, 120 s Zeitbudget, die letzten fünf je Datensatz bleiben; Ollama optional im Stack (CMX_OLLAMA=1, ohne Hostport, `cmx.sh ai-model`). Open-WebUI-Chat und Suchassistent der Altversion nicht übernommen. Live-Abnahme 03.12. lokal mit Ollama 0.40.8 und qwen2.5:1.5b bestanden: Kontakt 17 s inkl. Kaltstart, Ticket 12 s, Antworten im Vertrag, Quellen zitiert) |

## 2. Artikel

| | Funktion | Art | Status |
|---|---|---|---|
| 2.1 | Varianten mit Grösse, Farbe, Menge, Einheit, Online-Shop-Kennzeichen, Variantenstatus | A | ☑ |
| 2.2 | Artikelbilder (PNG/JPEG), Rich-Text-Beschreibung | A | ☑ 0032 (Bild; formatierte Beschreibung mit Fett, Kursiv, Listen, Zitat, Links – Erlaubnisliste wie Altversion in contracts/rich-text.ts, Einfügen bereinigt, Klartext übernommen, Liste/Suche ohne Markup) |
| 2.3 | Lieferanten mit Bezugsquelle, Kosten, Deckungsbeitrag, Verkaufspreis in der Liste | A | ☑ (Spalten Art, Währung, Marke, Lieferant, EK, VK, Kosten, DB, Marge; SK = EK + Aufwand) |
| 2.4 | Artikel-Dashboard: meistverkaufte Artikel, Kunden mit höchstem Artikelumsatz | A | ☑ |
| 2.5 | „Beleg erstellen“ aus dem Artikel, Duplizieren, Statusfilter | A | ☑ („Beleg erstellen“ übernimmt Artikel als Position, Betreff, Währung) |
| 2.6 | Artikeleinstellungen (Vorgaben) | A | ☑ 0023 (Standardwährung je Artikel/Belege aus der Länderauswahl, Zusatzfelder im Reiter „Artikel“) |

## 3. Belege

| | Funktion | Art | Status |
|---|---|---|---|
| 3.1 | MWST je Position/Satz, „Davon MWST“, Belegbetrag | A | ☑ 0030 (MWST je Position/Satz, Preise inkl. MWST mit „Davon MWST“ auch im PDF, Belegbetrag ohne Positionen) |
| 3.2 | Leistungszeitraum (von/bis), Projekt- und Kontaktquellenreferenz, Belegherkunft | A | ☑ 0028 (Belegherkunft Eigen-/Fremdbeleg folgt dem Geschäftsbereich, Projekt und Kontakt zugeordnet, Spalte „Belegherkunft“) |
| 3.3 | Originalbeleg (Fremdbeleg) anhängen, Belegdateien | A | ☑ (Originalbeleg PDF/PNG/JPEG nur beim Fremdbeleg, nicht dupliziert; Belegdateien) |
| 3.4 | PDF-Optionen: AGB-/Fusstext, Aussteller, Mahnung als PDF, Signatur (Zertifikat) | A | ☑ 0035 (Mahnung; digitale Signatur mit eigenem, selbst erzeugtem Zertifikat: X.509 + CMS adbe.pkcs7.detached als inkrementelles Update, geprüft mit OpenSSL und pdfsig; Schlüssel verschlüsselt, Zertifikat herunterladbar, ein/aus, erneuern) |
| 3.5 | E-Mail-Versand mit Versandauftrag, Terminversand, Versandhistorie, SMTP-Einstellungen | I | ☑ 0037 (persönliche SMTP-Einstellungen, Passwort mit Benutzerschlüssel verschlüsselt; nur STARTTLS/SMTPS mit Zertifikatsprüfung, eigener SMTP-Client ohne Zusatzbibliothek; ausdrücklich bestätigter Auftrag mit eingefrorenem PDF (signiert, wenn eingeschaltet) und bis zu 10 Anhängen/8 MiB; Terminversand mit Zeitzone; Versandplan täglich–jährlich, verpasste Termine übersprungen, Belegänderung/Archiv/Papierkorb/geänderte Einstellungen halten an; Worker im Serverprozess mit Lease, Wiederholung vor DATA, „unklar“ nach DATA ohne Neuversand; Historie nur für den Auftraggeber; Mitteilung bei Fehlern. Abnahme mit echtem Postfach offen) |
| 3.6 | Payrexx „Jetzt online bezahlen“ | I | ☑ 0044 (wie Altversion `Payrexx.php` ohne API-Aufruf und ohne Zugangsdaten: Einstellungen → Belege → Druckvorlage mit „Payrexx-Instanz“ – Name oder https://Instanz.payrexx.com, normalisiert – und „Payrexx-Terminal-ID“; eigene, nicht stornierte Verkaufsrechnungen mit offenem Betrag zeigen im PDF 11 mm unter dem Datumsblock den Kasten „Jetzt online bezahlen“ mit „TWINT, Visa, Apple Pay etc.“ und QR-Code (22,6 mm), beide anklickbar; Link `https://<instanz>.payrexx.com/de/vpos?tid&amount&currency&purpose&contact_*` mit offenem Betrag auf zwei Stellen, Belegnummer als Zweck und Firma/Vorname/Nachname/E-Mail des Kontakts; Offerten, Einkauf, Fremdbelege, bezahlte Rechnungen ohne Kasten; das PDF löst nie eine Zahlung aus. Annahme/Ablehnung von Offerten per Link nicht Teil von 3.6. Abnahme mit echter Payrexx-Instanz offen) |
| 3.7 | Zuletzt bearbeitete Belege, Belegeinstellungen | A | ☑ (Beleg-Dashboard: zuletzt bearbeitet, offene Rechnungen; Standardwährung; Versandeinstellungen → 3.5) |

## 4. Zahlungen

| | Funktion | Art | Status |
|---|---|---|---|
| 4.1 | CAMT-Import mit Vorschau, Prüfsumme, Duplikatprüfung | A | ☑ |
| 4.2 | Automatische/manuelle Zuordnung, mehrere Zuordnungen, offener Restbetrag | A | ☑ 0031 (Zahlung auf mehrere Belege verteilen, Vorschlag = offener Belegbetrag, Rest offen, Zustand „Teilzuordnung“ + Spalte „Rest“; Beleg zählt zugeordnete Zahlungen, Zahlungsstatus bezahlt/teilweise/offen folgt auch bei Papierkorb; CAMT ordnet automatisch zu; Rückbuchung übernimmt Zuordnungen negativ) |
| 4.3 | Rückbuchungen, ungeklärte Transaktionen, Transaktionsexport | A | ☑ (Export über ZIP) |
| 4.4 | Rechnung als bezahlt erfassen (auch vom Dashboard) | A | ☑ (im Beleg und im Beleg-Dashboard „Offene Rechnungen“) |

## 5. Projekte / Aufgaben / Tickets

| | Funktion | Art | Status |
|---|---|---|---|
| 5.1 | Kommentare (intern/öffentlich), bearbeiten/löschen mit Audit | A | ☑ (Aufgaben, Tickets, Projekte) |
| 5.2 | Zeiterfassung mit Korrektur | A | ☑ Zeitbuchungen je Aufgabe |
| 5.3 | Abhängigkeiten, Unteraufgaben, Meilensteine, Durchlauf-/Wartezeit | A | ☑ 0024 (Tickets: Statushistorie, Durchlauf-/Wartezeit getrennt von Arbeitszeit) |
| 5.4 | Konfigurierbare Status, organisatorische Gruppen, Berechtigungen je Eintrag | A | ☑ 0033/0034 (Status als Nachschlagetabellen mit Grundbedeutung; Projektgruppen mit Mitgliedern; Freigaben Lesen/Kommentieren/Bearbeiten/Verwalten an Benutzer oder Gruppen je Projekt/Aufgabe/Ticket, Aufgaben/Tickets erben vom Projekt, ohne Freigaben offen wie bisher, Administration und Verantwortliche immer; gilt für Listen, Suche, Kommentare, Papierkorb) |
| 5.5 | Dateien aus CMX Files verknüpfen | A | ☑ (vorhandene Datei suchen und verknüpfen in allen Datensatz-Dateikarten, Upload mit Verknüpfung) |
| 5.6 | Filter Benutzer/Priorität/Fälligkeit/Erstellung/Änderung, Archiv anzeigen | A | ☑ (Filter Verantwortlich/Priorität/Fälligkeit/Projekt, Spalten Erstellt/Letzte Änderung; „Archiv anzeigen“ in allen Listen) |
| 5.7 | Ticket-E-Mail-Eingang, öffentliche Kundenantwort per E-Mail | I | ☑ 0038 (E-Mail-Eingänge in Einstellungen → Tickets, nur Administration: IMAP/SMTP des Postfachs, Passwort mit Instanzschlüssel verschlüsselt, nur IMAPS/STARTTLS bzw. SMTPS/STARTTLS mit Zertifikatsprüfung, eigener IMAP-Client und MIME-Parser ohne Zusatzbibliothek; Postfach wird nur gelesen (EXAMINE/BODY.PEEK), übernommen werden Nachrichten ab Aktivierung; Ticketnummer T-000001; neue Nachricht → Ticket mit Text (HTML nur als Text), Anhängen (Bereich Support, gefährliche Typen/zu grosse nicht), Kontakt per E-Mail-Adresse, Zuständigkeit/Projektgruppen vom Eingang, optionale Eingangsbestätigung (begrenzt je Absender); Antworten über Message-ID/In-Reply-To/References oder Ticketnummer im Betreff nur von freigegebenen Gesprächspartnern als öffentliche Kundenantwort (Zitat entfernt); Quarantäne mit Grund bei mehrdeutigem Empfänger, Schleife/automatischer Nachricht/Verteiler, unbekanntem Bezug, nicht zugelassenem Absender, Übergrösse – erneut prüfen, als neues Ticket übernehmen, verwerfen; Duplikate per Message-ID; öffentliche Antworten nur auf ausdrücklichen Wunsch per E-Mail (interne Kommentare nie), neue Empfänger nur mit „Verwalten“; Ausgang mit Lease/Wiederholung/„unklar“; Mitteilungen bei Fehlern und neuen Tickets. Abnahme mit echtem Postfach offen) |

## 6. Dateien / Tresor

| | Funktion | Art | Status |
|---|---|---|---|
| 6.1 | Filter Typ/Grösse/Datum, Verschieben in Ordner, Import/Export | A | ☑ 0027 (Ordner mit Unterordnern je Ablage, Brotkrumen, markierte verschieben, Ordner im Detail; Filter Typ/Datum, Grösse sortierbar; Import/Export über ZIP) |
| 6.2 | Papierkorb mit endgültigem Löschen | A | ☑ (endgültig löschen entfernt den Dateiinhalt, „Papierkorb leeren“) |
| 6.3 | Tresor mit Ende-zu-Ende-Verschlüsselung im Browser (Passphrase) | A | ☑ 0036 (Datenschlüssel AES-256-GCM, mit Passphrase verpackt via PBKDF2 600 000; Server sieht nur Chiffretext; Notizen und Dateien; entsperren/sperren, Passphrase ändern ohne Neuverschlüsselung; Passphrase vergessen = Zurücksetzen löscht E2E-Einträge, Entscheid 01.12.2026) |
| 6.4 | DMS/OCR-Verarbeitung, Office-Bearbeitung, WebDAV-Zugang, Video-Player | I | ☑ 0045/0046/0047 Office-Bearbeitung, Video-Player, DMS/OCR, WebDAV (Office wie Altversion lokal: „Herunterladen“ und „Bearbeitete Datei als neue Version hochladen“ mit Prüfung der aktuellen Version (If-Match), Formate wie `office-formats.json`; Versionen für alle Dateien: bisheriger Inhalt bleibt erhalten, frühere Versionen herunterladen oder wiederherstellen (als neue Version), höchstens 20 frühere je Datei, endgültiges Löschen entfernt alle Inhalte, Verlauf im Änderungsverlauf; Video-Player im Datei-Detail mit den Steuerelementen des Browsers, Videos inline mit Range (Spulen), direkt geöffnete Inhalte in einer Sandbox, ohne video.js/HLS-Umwandlung; serverseitiger Office-Editor (Euro-Office) war in der Altversion nicht freigegeben und entfällt); DMS/OCR wie Altversion: Dokumentangaben Dokumenttyp (Nachschlagetabelle), Korrespondent, Dokumentdatum, Beschreibung im Datei-Detail; Texterkennung im Hintergrund (Warteschlange im Serverprozess mit Lease, begrenzte Wiederholung, ein Dokument zugleich): Text/HTML/CSV direkt, docx/xlsx/pptx/odt/ods/odp ohne Zusatzbibliothek mit Grenzen gegen ZIP-Bomben und ohne DTD/Entitäten, PDF mit vorhandenem Text je Seite und OCR nur für Seiten ohne Text (Poppler + Tesseract deu+eng im App-Abbild, ohne Shell, Zeit-/Ausgabe-/Seiten-/Pixelgrenzen; „Texterkennung erzwingen“), Bilder per OCR; Text gilt nur für die aktuelle Inhaltsversion, neue Version plant neu ein; Status „Eingeplant/läuft/Abgeschlossen/Vorhandener Text übernommen/Fehlgeschlagen/Nicht unterstützt“ mit „Erneut verarbeiten“; Volltextsuche in Dateiliste und globaler Suche mit Textausschnitt, Rechte wie bisher; Fehlertexte nie aus Werkzeugen oder Dokumentinhalt; Frontend Edition: Text-/Office-Dateien simuliert, PDF/Bilder nur mit Server; WebDAV-Zugang wie Altversion ohne Zusatzbibliothek (RFC 4918 Klasse 1 und 2): /dav/ zeigt alle Ablagen als Ordner (Dateien … DMS), Ordner/Dateien wie in CMX, Anmeldung nur per Basic mit E-Mail und Anwendungspasswort (nie Sitzungs-Cookies), Anwendungspasswörter im Dialog „WebDAV-Zugang“ (Werkzeugleiste der Dateiseiten) erstellen – nur einmal angezeigt, nur als Hash gespeichert, höchstens 20 – und widerrufen, „Verbindung prüfen“, Anleitung Mac/Windows; Fehlversuche begrenzt (10 je IP bzw. Benutzer in 15 Minuten); Rechte wie Oberfläche (Leserolle nur lesend); PUT neue Datei bzw. neue Version, DELETE in den Papierkorb (Ordner rekursiv), MKCOL, MOVE/COPY (auch über Ablagen hinweg; Verschieben auf vorhandene Datei behält ID, Verknüpfungen und Versionen, kurz zuvor angelegte Zwischendateien werden entfernt), Sperren LOCK/UNLOCK mit Token (LOCK auf neue Adresse legt leere Datei an, deren leere Fassung nicht versioniert wird), die Oberfläche meldet gesperrte Dateien; Punktdateien (.DS_Store, ._*) getrennt je Benutzer, nie in der Ablage; doppelte Dateinamen erhalten in WebDAV einen eindeutigen Zusatz; Browser-Ansicht der Ordner; Office-Dokumente zeigen ihre WebDAV-Dateiadresse („Mit WebDAV lokal bearbeiten“) |

## 7. Server / Instanzen

| | Funktion | Art | Status |
|---|---|---|---|
| 7.1 | Snippets in CMX ausführen (Terminal), Termix | I | ☐ |
| 7.2 | Plattformdienste, Prüfaufträge, begrenzter Supportzugang | I | ☐ |
| 7.3 | WordPress: Plugins/Themes, Backup, Updates, Sicherheit/GeoBlocking | I | ☐ |
| 7.4 | Host-Sicherheit (CrowdSec, Coraza, Wazuh) | I | ☐ |
| 7.5 | SSH-Schlüssel hochladen/Sicherheitsschlüssel | A | ☑ (.pub hochladen, private Schlüssel abgewiesen, Sicherheitsschlüssel sk-ssh-ed25519 und sk-ecdsa) |

## 8. Portal / Dashboard / Einstellungen

| | Funktion | Art | Status |
|---|---|---|---|
| 8.1 | Dashboard-Kacheln mit Grösse, Ein-/Ausblenden, Lieblinks | A | ☑ 0026 (Grösse klein/mittel/gross je Karte, ausblenden, persönliche Lieblinks) |
| 8.2 | Kacheln: Aktuelle Kontakte, Jahrestage, Letzte Belege, Kürzlich bearbeitet, Nächste Termine, Offene Rechnungen | A | ☑ (Nächste Termine aus Aufgaben/Meilensteinen; Kalender-Termine mit CalDAV → I) |
| 8.3 | Wetter, neue E-Mails, Server-Status, Mitteilungen | I | ☑ 0039 (Wetter neben der Uhr über den CMX-Server von Open-Meteo, 10 Min. zwischengespeichert, nur Koordinaten, bei Ausfall letzte Werte; stündliche Vorhersage Heute/Morgen; Ort/Anzeige durch Administration mit Ortssuche. Kachel „Neue E-Mails“ aus dem persönlichen Postfach (IMAP, nur lesend: EXAMINE/BODY.PEEK, Passwort verschlüsselt), Webmail-Link. Systemstatus in der Fusszeile für die Administration: Datenbank, Ablage, Arbeitsspeicher, Last, Verschlüsselung, Ticket-Eingang, Mail-Warteschlangen. Mitteilungen aktualisieren sich jede Minute. Abnahme mit echtem Postfach offen) |
| 8.4 | Zusatzfelder verwalten (Feldtypen inkl. Ganzzahl, geschützte Werte) | A | ☑ 0025 (Ganzzahl; geschützter Wert verschlüsselt, nur Administration sieht/ändert, sonst ausgeblendet und unverändert übernommen) |
| 8.5 | Support, SMS, Alarmierung, Remote-Desktop (RustDesk) | I | ☑ 0048/0049 SMS wie Altversion über das eigene SMSly-Konto (veröffentlichte API): Einstellungen → SMS (nur Administration) mit freigegebenem Absender und API-Schlüssel (mit dem Instanzschlüssel verschlüsselt, nie angezeigt), „Zugang prüfen“ (Guthaben und Absender, keine SMS); „SMS senden“ im Kontakt mit Nummern aus dem Kontakt (Schweizer Schreibweisen werden umgewandelt), Zeichen- und Teilezähler, eine Versandkennung je Dialog (doppeltes Absenden löst keine zweite SMS aus), höchstens 30 SMS je Benutzer und Stunde, nicht verrechenbare Tätigkeit „SMS“ beim Kontakt; Zustände „Vom Anbieter angenommen / Abgewiesen / Status unklar“, nie automatischer Neuversand (Annahme ≠ Zustellung); Postausgang (Administration alle, sonst eigene); Alarmierung wie Altversion: Eingang `POST /api/v1/monitoring/<quelle>` (system, uptime-kuma, beszel, wazuh, crowdsec, kopia, cmx-guard) nur mit eigenem Alarm-Schlüssel je Quelle (einmal angezeigt, nur Hash, widerrufbar, Fehlversuche begrenzt), kanonisches Ereignis sowie echte Formate von Uptime Kuma, Beszel, Wazuh und CrowdSec; ein Ticket „[System] …“ je aktivem Vorfall (Priorität aus der Schwere), weitere Meldungen als interner Kommentar (höchstens alle 15 Minuten), Entstörung als Kommentar ohne Ticketabschluss, erneuter Ausfall nach Entstörung bzw. abgeschlossenem/gelöschtem Ticket → neues Ticket, veraltete Ereignisse ändern nichts, gleiche Ereignis-ID nur einmal (anderer Inhalt → 409); Alarmempfänger E-Mail (über den persönlichen SMTP-Versand der Administration) und SMS (SMSly) je Vorfallzustand genau einmal, Mitteilung an die Administration, Test-E-Mail/-SMS (30 s Sperre), „Letzte Vorfälle“ mit Versandstand in Einstellungen → SMS und Alarmierung; Fernwartung mit RustDesk wie Altversion („Online Support“): eigener RustDesk Server OSS 1.1.16 (hbbs/hbbr, Abbild auf Digest festgelegt, nur Clients mit dem öffentlichen Schlüssel) optional im Stack (CMX_RUSTDESK=1, CMX_RUSTDESK_HOST), Seite Tickets → Fernwartung mit ID-/Relay-Server, öffentlichem Schlüssel aus dem RustDesk-Volume (schreibgeschützt eingebunden), Serverstatus (TCP-Prüfung hbbs/hbbr, je Minute) und Downloads des RustDesk-Clients 1.5.3 (offizielle GitHub-Releases); ohne Einrichtung Hinweis. Live-Abnahmen offen: echtes SMSly-Konto, echte Monitoring-Quellen, RustDesk-Verbindung zwischen zwei Geräten |

## Reihenfolge

1. Abschnitt 0 (Nachschlagetabellen) und 1 (Kontakte), Teil **A**.
2. Belege und Zahlungen (3, 4), dann Artikel (2).
3. Projekte (5), Dateien (6), Dashboard (8).
4. Integrationen (**I**) je Dienst einzeln mit Abnahme, sobald der jeweilige Dienst verfügbar ist.
