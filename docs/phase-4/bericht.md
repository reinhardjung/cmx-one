# Phase 4 – Backend und Datenbank: Abschlussbericht

Stand: 27.11.2026. Branch `phase-4-backend`. Kein Deployment, keine produktiven Systeme berührt; alle Prüfungen lokal gegen eine isolierte PostgreSQL-16-Instanz mit synthetischen Daten.

## 1. Freigaben und Entscheidungen

- **Backend-Stack (O3), freigegeben am 27.11.2026:** Node.js ≥ 22 + TypeScript, HTTP über `node:http`, PostgreSQL-Treiber `pg` 8.23.1, kein ORM, reine SQL-Migrationen. Gebaut wird mit dem bereits vorhandenen Vite (SSR-Build). Neue Laufzeitabhängigkeit ist **nur `pg`**.
- **Fachentscheidungen vom 27.11.2026** (Details in `docs/phase-0/00-analyse.md` §2):
  - O5: zweiter Inventarstatus als pflegbare Liste, Vorgabe „Verfügbar“.
  - O6: Statusübergänge bestätigt.
  - O7: MWST je Position; CAMT-Import mit automatischer Zuordnung.
  - O4, O8, O9, O13: bestätigt.
  - O1: Guard gestrichen.
  - O10, O14: Tresor und Zugangsdaten folgen in Phase 5.
  - O12: Videokonferenz über MiroTalk (Phase 6).

## 2. Umgesetzter Umfang

| Bereich | Umsetzung | Ort |
|---|---|---|
| Migrationen | 0001 Schema, 54 Tabellen, aus geprüftem Phase-0-Modell. 0002 Integrität: Sortierkollation `de-CH-u-kn`, Audit-Log unveränderlich per Trigger, Existenzprüfung polymorpher Bezüge (Notizen, Dateibezüge, Zusatzfelder), Aufräumen beim endgültigen Löschen, Indizes, Systemvorgaben. 0003 CAMT. Runner mit Prüfsumme, Advisory Lock, eine Transaktion je Datei | `apps/server/migrations`, `src/db/migrate.ts` |
| Relationale Abbildung | 16 Ressourcen deklarativ: Spalten, 1:n-Unterdatensätze (verschachtelt, z. B. Ansprechpartner → Kanäle), n:m-Zuordnungen, Zusatzfelder als EAV. Keine JSON-Spalten | `src/entities.ts`, `src/engine/*` |
| Transaktionen | Speichern vollständig in einer Transaktion: Zeilensperre und Version, Typprüfung, Nachschlagewerte (R13), Fachvalidierung, Hauptzeile, Unterdatensätze, Folgeänderungen, Audit. Unterdatensätze werden per ID abgeglichen statt gelöscht und neu angelegt, damit Verweise wie Rechnungsadresse oder Variante stabil bleiben | `src/engine/repo.ts` |
| Konflikte | `PUT` verlangt `If-Match`. Veraltete Version → 409 `conflict`. Löschen, Wiederherstellen und Archivieren mit Version | ebd. |
| Listen | Seitenweise Ausgabe, Spaltenfilter „enthält“, Volltextsuche und Sortierung nur über freigegebene SQL-Ausdrücke je Schlüssel. Unbekannte Schlüssel → 422; der Client kann keine SQL-Fragmente einschleusen | ebd. |
| Fachregeln | Identisch zum Mock: <br>• R05 genau ein Belegaussteller (DB-Index + Validierung); „Das bin ich“ je Benutzer <br>• R06 Belegnummer je Typ und Jahr konkurrenzsicher; Serverposition ohne Titel <br>• R11 Inventarnummer per Sequenz <br>• R12/O6 Übergabe ändert „Status des Teils“ <br>• Gerät ↔ Komponenten synchron <br>• SSH-Fingerprint wird serverseitig berechnet; private Schlüssel werden abgewiesen <br>• R16 Videokonferenz → nicht verrechenbare Tätigkeit | `src/entities.ts`, `src/routes/resources.ts` |
| CAMT (O7) | Parser für CAMT.053/.054 ohne Abhängigkeiten; DOCTYPE/ENTITY werden abgewiesen. Zuordnung, wenn die Rechnungsnummer in der Referenz steht und Betrag und Währung dem offenen Betrag exakt entsprechen; nur bei eindeutigem Treffer. Duplikaterkennung über Datei-Prüfsumme und Bankreferenz. Mock nutzt dieselbe Logik | `packages/contracts/src/camt.ts`, `src/routes/camt.ts` |
| Dateien | Upload als Stream: Grössenlimit, SHA-256, gesperrte Dateitypen, Objektschlüssel nur serverseitig (nie aus Benutzerpfaden). Download mit `nosniff`; ausser Rasterbildern immer als Anhang | `src/routes/files.ts` |
| Weitere Endpunkte | Benutzer, Nachschlagewerte, Zusatzfelder, Einstellungen, Präferenzen (relational), Benachrichtigungen, globale Suche (nach Rechten gefiltert), Audit, Papierkorb inkl. endgültigem Löschen, CSV-Export mit stabilen IDs (Schutz vor Formel-Injektion), CSV-Import Kontakte | `src/routes/system.ts` |
| Sicherheit | Sitzungstoken (256 Bit) nur als Hash gespeichert. Cookie HttpOnly, SameSite=Strict, Secure. CSRF-Token als Hash mit zeitkonstantem Vergleich, zusätzlich Origin-Prüfung. Rechte serverseitig je Rolle plus `user_permission`. Sicherheitsheader und Grössenlimits. Interne Fehler werden nie ausgeliefert | `src/app.ts`, `src/auth/session.ts`, `src/http/http.ts` |
| Entwicklungsanmeldung | Nur mit `CMX_DEV_LOGIN=1`. `NODE_ENV=production` verweigert den Start mit dieser Option. Entwicklungssitzungen werden ungültig, sobald die Option aus ist. Kein Produktions-Fallback | `src/config.ts`, `src/routes/auth.ts` |
| Web-App | HTTP-Adapter mit echtem Upload (Fortschritt, Abbruch) und Rücksprung nach der Anmeldung. Modus `backend` mit Proxy. UI für MWST je Position, Inventarstatus und CAMT-Import | `apps/web` |
| Gemeinsame Testdaten | `@cmx/fixtures`: Mock, Entwicklungsdatenbank und Tests nutzen dieselben synthetischen Daten. Der Seed läuft über die Engine und durchläuft dieselbe Validierung wie die API | `packages/fixtures`, `src/dev/seed.ts` |

## 3. Tatsächlich ausgeführte Prüfungen

| Prüfung | Ergebnis |
|---|---|
| `npm run typecheck` (Root, Web, Server) | bestanden |
| `npm test`: Unit-Tests und Vertragssuite gegen den Mock | 39/39 |
| `npm run test:server`: dieselbe Vertragssuite über den **HTTP-Adapter der Web-App** gegen Server und PostgreSQL, dazu Sicherheits-, Integritäts-, Konkurrenz- und Datentests | 84/84 |
| `npm run test:e2e`: Frontend Edition (Mock), funktional und visuell | 69/69 (21 + 48) |
| `npm run test:e2e:backend`: dieselben Abläufe im Browser gegen den echten Server | 18/18. 3 Tests übersprungen: Sie brauchen Fehlerinjektion aus der Mock-Steuerung |
| `npm run check:contracts` | kein JSON/JSONB, kein Mock im Produktionsbuild |
| `npm audit` | 0 Schwachstellen |

Abnahmenachweise im Einzelnen (`tests/server/`):

- **Vertrag:** identische Fälle gegen beide Adapter (`tests/contract/suite.ts`). Die Rundreise Fixture → PostgreSQL → API ist für 12 Ressourcen verlustfrei; damit bekommt die geprüfte UI dieselbe Datenform.
- **Integrität:**
  - Schema ohne JSON-Spalten.
  - Migrationen sind idempotent; Manipulation wird erkannt.
  - Audit-Log unveränderlich.
  - CHECK- und UNIQUE-Regeln für R05, R06 und R13 sowie für private Schlüssel.
  - Polymorphe Bezüge werden geprüft.
  - Verknüpfte Datensätze lassen sich nicht endgültig löschen.
  - Nachschlagewerte vom falschen Typ werden abgewiesen.
  - Die Rechnungsadresse muss zum Kontakt gehören.
- **Konflikt:** `PUT` ohne `If-Match`, veraltete Version, Datensatz im Papierkorb.
- **Konkurrenz** (echte Parallelität):
  - 6 gleichzeitige Saves → genau einer gewinnt.
  - Paralleles Anlegen desselben Nachschlagewerts → genau ein Wert.
  - 8 parallele Rechnungen → Nummern RE-2026-0001 bis 0008 lückenlos.
  - Paralleles Setzen des Belegausstellers → genau einer.
  - Vollständiger Rollback inklusive Nachschlagewerten und Audit.
- **Berechtigung:**
  - Rollen `readonly` und `member`; Entzug über `user_permission` wirkt auch in der Suche.
  - CSRF-Token und Origin werden geprüft.
  - Sitzungswiderruf, Cookie-Attribute und Token-Hash.
  - Produktionskonfiguration ohne Entwicklungsanmeldung.
  - Vom Client gesendete Metadaten werden ignoriert.
- **Export und Datenbezüge:** CSV mit stabilen IDs, Audit des Exports, Verlauf je Datensatz, Upload mit Verknüpfung zum Projekt und byte-genauem Download.

## 4. Abweichungen und offene Punkte

| Punkt | Stand |
|---|---|
| Anmeldung | Pocket ID/OIDC folgt in Phase 5. Bis dahin gibt es nur die Entwicklungsanmeldung, die im Produktionsmodus nachweislich gesperrt ist. |
| Tresor und Zugangsdaten (O10, O14) | Neues Konzept aus der Entscheidung vom 27.11.: Besitzer und Admins lesen ohne Passphrase, Admin-Zugriffe werden protokolliert. Die Umsetzung folgt in Phase 5; die API antwortet bis dahin mit `unavailable`. Das alte Passphrase-Schema wurde bewusst nicht migriert. |
| Externe Dienste | Kopia (Backup), Monitoring und MiroTalk folgen in Phase 6. Der Server meldet sie ehrlich als „nicht angebunden“ und nicht als simuliert. |
| PDF | Beleg-PDF und Übergabeprotokoll bleiben druckbare HTML-Vorschauen. Ein serverseitiger PDF-Renderer wäre eine neue Abhängigkeit und braucht eine Freigabe. |
| CAMT-Teilzahlungen | Gemäss Entscheidung werden nur exakte Treffer automatisch zugeordnet. Teilzahlungen und mehrdeutige Treffer bleiben bei der manuellen Zuordnung. |
| SQL/ZIP-Export, Restore (R17) | CSV ist umgesetzt. SQL-/ZIP-Sicherung und geprüfte Wiederherstellung hängen an Kopia und der Infrastruktur (Phase 6/7). |
| Notiz-Betreffe bei Artikeln und Belegen | Ohne Typbindung an eine Nachschlagetabelle, weil die Fachvorgabe fehlt. |
| Seed-Dateien | Synthetische Dateien haben keinen Inhalt; ein Download meldet „Dateiinhalt fehlt im Speicher“. |
| Browser | Getestet nur in Chromium. |

## 5. Risiken

| Risiko | Massnahme |
|---|---|
| Listenausdrücke mit Unterabfragen bei sehr grossen Datenmengen | Eine Installation je Kunde (R01), Mengen im KMU-Bereich. Indizes sind gesetzt; Lasttest in Phase 7. |
| Eigener HTTP-Router (keine Framework-Härtung) | Kleiner Umfang. Grenzen, Header und Fehlerabbildung sind getestet; das Sicherheitsreview folgt in Phase 5. |
| Eigener CAMT-Parser | Defensiv (kein DTD, Tiefen- und Grössenlimit). Tests mit synthetischen Dateien; echte Bankdateien der Kunden in Phase 6 prüfen. |
