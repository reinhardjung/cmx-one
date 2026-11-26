# Phase 0 – Analyse, Entscheidungen, offene Punkte

Stand: 26.11.2026. Quellen: alle Dokumente des Startpakets im Repository-Wurzelverzeichnis, `phases/00–07`, 405 Bildreferenzen gemäss `SCREENSHOT-INVENTORY.md` (repräsentativ je Route und Zustand gesichtet, alle Fixture-Editoren einzeln).

## 1. Bestätigte Anforderungen → Umsetzungsstand (Frontend Edition)

| ID | Inhalt (Kurz) | Umsetzung | Nachweis |
|---|---|---|---|
| R01 | Eine Installation je Kunde | Datenmodell ohne Mandanten-ID; Deployment je Kunde (Phase 7) | `02-datenmodell.sql` |
| R02 | Shell, Navigation, Dashboard, Kacheln, Suche, gemeinsame Bausteine | umgesetzt | E2E `lists-states`, visuell |
| R03 | Pocket ID/OIDC, serverseitige Autorisierung, Logout | Vertrag + HTTP-Adapter vorbereitet; Mock-Anmeldung nur Preview | J1, `check-no-mock-in-prod` |
| R04 | Kontakte: Personen/Organisationen, Kommunikation, Adressen, Beziehungen, Kategorien, Projekte, Tätigkeiten, Notizen, Dateien; Listennamen | umgesetzt | Unit `rules`, E2E |
| R05 | „Das bin ich“ / „Unsere Firma / Belegaussteller“ getrennt; MWST rechts daneben; Aussteller auf PDF | umgesetzt (DB-Index + Mock-Regel) | E2E R05, J2, DB-Check |
| R06 | Artikel mit Varianten …; Belege mit Positionen; Nummer zuerst; Serverposition ohne Titel | umgesetzt | J2, Unit, DB-Check |
| R07 | PDF mit Rechnungsadresse, „CH 8049 Zürich“, keine Doppelzeilen | umgesetzt als druckbare Vorschau; serverseitiges PDF folgt Phase 4 | J2, Unit |
| R08 | Dateien/Ordner/DMS, Drag-and-drop lädt sofort, Name+Grösse einzeilig | umgesetzt (Upload simuliert) | J5 |
| R09 | Projekte, Tickets | umgesetzt inkl. Aufgaben, Kanban, Kalender, Zeitleiste, Support | E2E Sweep, visuell |
| R10 | Server, Instanzen, Snippets, SSH-Schlüssel, Monitoring, berechtigte Aktionen; keine WordPress-Provisionierung | umgesetzt; Monitoring/Aktionen simuliert | Unit (SSH), Sweep |
| R11 | Inventar mit allen Feldern, autom. Nummer, Komponentenstatus | umgesetzt | Unit, DB-Check |
| R12 | Gerät, Ausgabe/Rückgabe, Termine, Person, Zubehör, PDF-Protokoll | umgesetzt | J3 |
| R13 | Zentrale Creatable-Select, Anlage erst beim Speichern, atomar, Duplikat-/Konkurrenzschutz, Rechte | umgesetzt (UI, Mock, DB-Constraint) | J4, Unit, DB-Check |
| R14 | Angemeldeter Benutzer als Verantwortlicher bei neuen Datensätzen | umgesetzt | E2E R14 |
| R15 | Systemweites Datumsformat; Dashboard-Konfiguration inkl. Alle ein/aus | umgesetzt | E2E R15 |
| R16 | Kontaktgestartete Videokonferenz, Rückkehr, nicht verrechenbare Tätigkeit | umgesetzt (Konferenz simuliert) | J6, Unit |
| R17 | CSV/SQL/ZIP-Export mit stabilen IDs; Restore prüfen | CSV-Export aller Listen + CSV-Import Kontakte; SQL/ZIP/Restore: Phase 4/7 | Unit (indirekt), offen |
| R18 | Ein Designsystem; Kontakte als Vorlage | CMX Core + `ResourceListPage` für alle Listen | Katalog `#/catalog` |
| R19 | Beziehungen unter Adressen/vor Projekten; Adressen nicht im Kommunikationsmenü; EE/EUR; „Aktiv“ | umgesetzt | Editor-Reihenfolge, Seed |
| R20 | Vollständige historische Funktionsinventur | **offen** – Quellen nicht verfügbar | – |

## 2. Widersprüche und offene Entscheidungen

| # | Thema | Stand / Bedarf |
|---|---|---|
| O1 | CMX Guard (ADR-08) | Widerspruch bleibt; nichts implementiert. |
| O2 | Connect, Desktop, Security, Control, Ready, Partner | Keine belegte Fachdefinition; nichts implementiert. |
| O3 | **Backend-Technologie (Phase 4)** | Nicht vorgegeben (OPEN-QUESTIONS 5). Ohne Freigabe kein neues Framework. **Entscheidung erforderlich**, siehe §4. |
| O4 | Belegaussteller | Annahme: genau eine Organisation; per DB-Index erzwungen. Mehrere Aussteller (z. B. Holding) wären eine Produktentscheidung. |
| O5 | Inventar „Status“ vs. „Status des Teils“ | INCONSISTENT-Bild zeigt beides, R11 nennt einen Komponentenstatus (Lager/verliehen/gestohlen/defekt). Umgesetzt: ein Status. Klärung nötig. |
| O6 | Statusübergänge Inventar | Vorläufig: mit tatsächlichem Termin Ausgabe → verliehen, Rückgabe → Lager; „gestohlen“ bleibt. Zu bestätigen. |
| O7 | Steuern/Zahlungen/CAMT | Ein MWST-Satz je Beleg (wie Referenzeditor); CAMT-Import nur protokolliert. Exakte Regeln offen (R07). |
| O8 | Footer-Symbole | Zuordnung zu Diensten (Uptime Kuma, Beszel, PatchMon, Wazuh/CrowdSec, Ollama, NetBird, Meilisearch) abgeleitet aus Icons + INTEGRATION-CONTRACTS; zu bestätigen. |
| O9 | Toolbar-Symbole der Listen | Referenz zeigt 4 Symbole ohne Beschriftung. Umgesetzt: Import, Export, Änderungsverlauf, Mehrfachbearbeitung. Zu bestätigen. |
| O10 | Zugangsdaten (Server) | Sicherheitskritisch, keine Spezifikation (Verschlüsselung, Freigabe, Protokoll) – bewusst nicht gebaut. |
| O11 | Video/NVR, Display | Nur Platzhalter belegt – bewusst „nicht spezifiziert“. |
| O12 | Videokonferenzlösung (R16) | Produkt nicht festgelegt; Ablauf simuliert. |
| O13 | Meeting-Navigation | Referenz zeigt Dateibereiche unter Meeting; umgesetzt: Dashboard, Kontakte, Kalender, Projekte. |
| O14 | Tresor-Kryptografie | Clientseitige Verschlüsselung (Argon2id/AES-GCM) und Wiederherstellungsschlüssel vorgesehen; Detailentwurf + Review vor Phase 4/5. |

## 3. Getroffene technische Entscheidungen (innerhalb der Vorgaben)

| ADR | Entscheidung | Begründung |
|---|---|---|
| ADR-09 | Tailwind CSS 4 | Pflicht-Peer von HeroUI 3 (nachgewiesen), keine Zusatzwahl. |
| ADR-10 | `@vitejs/plugin-react` 5.2 statt 6 | Version 6 verlangt Vite 8; Vite 7 ist verbindlich. |
| ADR-11 | npm-Workspaces: `packages/contracts`, `packages/core`, `apps/web` | Verträge und Core zentral, später vom Backend nutzbar; keine weitere Build-Infrastruktur. |
| ADR-12 | Eigener Hash-Router (~40 Zeilen) | Referenzrouten `#/…?module=…`; kein Router-Framework nötig. |
| ADR-13 | `lucide-react` als Icon-Quelle, gekapselt in `@cmx/core/icons` | Icons im Shell-Auftrag; Bibliothek austauschbar; ISC-Lizenz. |
| ADR-14 | DataTable auf nativer `<table>` mit HeroUI-Bedienelementen | Spaltenfilter im Tabellenkopf (Referenz) kollidieren mit dem Grid-Tastaturmodell der RAC-Tabelle. |
| ADR-15 | Mock-Adapter nur über Build-Konstante; Produktionsbuild bricht bei Mock ab | SECURITY.md; geprüft durch `scripts/check-no-mock-in-prod.mjs`. |
| ADR-16 | Vitest 5 + Testing Library + Playwright | Vite-nativ; Playwright in Phase 3 gefordert. |

## 4. Vorschlag zur offenen Backend-Entscheidung (O3) – nicht umgesetzt

Empfehlung: Node.js 22 LTS + TypeScript, damit `@cmx/contracts` und `rules.ts` unverändert serverseitig gelten; schlanker HTTP-Server, SQL-Migrationen als reine `.sql`-Dateien (`02-datenmodell.sql` als Ausgangspunkt), PostgreSQL-Treiber ohne ORM. Konkrete Bibliotheken erst nach Freigabe.

## 5. Risiken

| Risiko | Schwere | Auswirkung / Massnahme |
|---|---|---|
| Unvollständige historische Anforderungen (R20) | hoch | Fachliche Lücken bei Abnahme; Quellen beschaffen. |
| HeroUI 3 jung (3.x, React-Aria-Basis) | mittel | API-Änderungen; Kapselung in CMX Core begrenzt Auswirkungen. |
| Vite 7 ↔ aktuelles Ökosystem (Vite 8) | mittel | Plugins müssen gepinnt bleiben; Upgrade-Entscheid später. |
| Clientseitige Tresor-Kryptografie | hoch | Fehlerhafte Umsetzung = Datenverlust/Leck; externes Review einplanen. |
| Bundle 800 KB (unkomprimiert) | niedrig | Code-Splitting je Modul in Phase 4. |
