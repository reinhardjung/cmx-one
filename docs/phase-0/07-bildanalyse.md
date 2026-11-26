# Bildreferenzen – Auswertung und Designentscheide

| Bereich | Klasse | Übernommen | Bewusste Abweichung / Ergänzung (Begründung) |
|---|---|---|---|
| Shell | REF/IMPROVE | Rail mit 3 Gruppen, Modulnavigation, Speicheranzeige, Benutzerkarte, Header (Uhr, KW, Breadcrumb, Suche, Aktionen), Footer | Badge „Simulierte Daten“ statt „Design-Vorschau“ (ehrliche Kennzeichnung); Wetter ohne Dienst „—°C“ |
| Kontakte Liste | REFERENCE | Spaltenfilter, Auswahl, „…“ sticky, Pagination, Spaltendialog | Reiter Alle/Personen/Organisationen (R04: beide Arten); Organisationen in Liste |
| Kontakteditor | REFERENCE | Kartenlayout Stammdaten/Kommunikation/Adressen/Beziehungen/Kategorien/Stufe/Zusatzfelder/Zuständig/Tätigkeiten/Notizen | „Das bin ich“, MWST neben Belegaussteller (R05), Rechnungsadresse (R07), Projekte, Dateien |
| Artikel/Beleg-Editor | IMPROVE | Abschnitte gemäss Fixture | Positionsarten inkl. Server ohne Titel (R06); berechnete DB/Marge; PDF-Vorschau |
| Zahlungen | IMPROVE | Übersicht, Transaktionen, Bankkonten | CAMT als simuliert gekennzeichnet |
| Inventar | INCONSISTENT | Felder gemäss R11 | Einheitliches Kontaktmuster; Nachschlagetabellen über zentralen Dialog; ein Status (O5) |
| Aufgaben/Kanban/Kalender/Zeitleiste/Support | IMPROVE | Kennzahlen, anstehende Aufgaben, Filterleiste, Ansichten | Kanban zusätzlich per Auswahlfeld bedienbar (Tastatur) |
| Backup | INCONSISTENT | – | „Failed to fetch“ ersetzt durch verständlichen Fehlerzustand mit Wiederholen |
| Video, Display, Zugangsdaten | PLACEHOLDER | – | „Fachansicht noch nicht spezifiziert“, keine Erfindung |

Neue verbindliche Referenzen: `tests/e2e/__screenshots__/visual.spec.ts/`.
