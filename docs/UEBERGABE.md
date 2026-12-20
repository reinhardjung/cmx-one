# Übergabe – Stand 07.12.2026, 04:30

Für die nächste Arbeitssitzung (Claude Code oder Claude Desktop, Projektordner `/Volumes/Daten/VPS/base`).
Zuerst lesen: `AGENTS.md`, `DEVELOPMENT-RULES.md`, `SECURITY.md`, `DEFINITION-OF-DONE.md`, dann dieses Dokument.

## 1. Wo wir stehen

- Phasen 0–5 fertig, GUI-Wellen 1–7 fertig, **alle Phase-6-Anbindungen umgesetzt**: Kopia, Open-Meteo, MiroTalk, Beszel/Uptime Kuma, Stalwart CalDAV (persönlicher Kalender-Abgleich), Frigate (Video), Display (seit 20.12.2026 direkt in CMX, ScreenTinker entfernt).
- G54 (Pocket-ID-Anmeldebild) fertig: Bahnhof 2 s unbeleuchtet → beleuchtet, passt bei jeder Fenstergrösse ganz hinein (`deploy/branding.sh`, `deploy/branding-align.py`), Caddy kürzt die Zwischenspeicherung der Branding-Bilder auf 5 Minuten (`deploy/Caddyfile.pocketid`).
- **Laufende Arbeit: „alles so machen wie der damalige Stand war“** (Entscheid 06.12.2026 abends). Alle Listen und Masken in allen Modulen sollen aussehen wie das Original CMX One 1.17.39.
  - Fertig (Teil 1): **Belege, Artikel, Kontakte** – Details in `docs/GUI-AENDERUNGEN.md` (Absatz „Entscheid 06.12.2026 (abends)“).
  - Teil 2: Projekte abgenommen (06.12.2026, inkl. Nachrüstung Priorität/Schätzung/Beteiligte/Pocket-ID-Gruppen, Migration 0065). Danach Auftrag „alle übrigen der Reihe nach, Bericht am Ende“: Aufgaben, Tickets, Dateien, Server, Instanzen, Inventar und Zahlungen umgesetzt (07.12.2026) – **Teil 2 fertig, Abnahme durch den Auftraggeber offen**.

## 2. Stand im Git (07.12.2026, 04:30)

- `7e5fa09` Original-UI Teil 2 inkl. Migrationen 0065/0066 committet, Tag **`v0.1.4-mit-wordpress`** (letzter Stand mit WordPress-Verwaltung).
- Danach: **WordPress-Verwaltung entfernt** (Entscheid 07.12.2026, Migration `0067_remove_wordpress.sql`, Details `docs/GUI-AENDERUNGEN.md`). Nicht gepusht, kein Release.
- Geprüft in der Cloud-Arbeitskopie: Typprüfung (Root, Web, Server), `npm test` 266/266, `npm run test:server` 293 bestanden / 3 übersprungen (echtes PostgreSQL 16), `npm run check:contracts` OK. **Nicht geprüft:** E2E (kein Chrome in der Cloud-Sitzung) – auf dem Mac `npm run test:e2e` und `npm run test:e2e:backend` laufen lassen; geänderte Tests in `tests/e2e/gui-welle1.spec.ts` (Instanz-Spalten, CMX-Zugang, Host-Sicherheit mit „WAF und GeoBlocking“ im Instanz-Editor; Shop → Home-Test entfernt). Visuelle Referenz Dashboard kann sich ändern (Shop ohne „Home“).
- Lokaler Stack: vor `deploy/cmx.sh up` mit neuer Version `deploy/cmx.sh backup`; Migrationen 0065–0067 laufen beim Start. Termix-Plugin neu einspielen (WP-CLI-Route entfernt).
- **Modul „Websites“ umgesetzt** (Migration 0068, `docs/WEBSITES-PLAN.md`): mit Forgejo-Ersatz getestet – Typprüfung, `npm test` 272/272, `npm run test:server` 298 bestanden / 3 übersprungen, `check:contracts` OK; neue E2E `tests/e2e/websites.spec.ts` noch nicht ausgeführt (kein Chrome in der Cloud).
- Offen: E2E auf dem Mac; Forgejo (Prompt 1) und Werkstatt-VPS (Prompt 2) einrichten; Starter-Vorlage `cmx/astro-starter` mit dem Workflow aus `docs/WEBSITES-PLAN.md`; Live-Abnahme (Abschnitt 5 dort).

## 2a. Testlabor (08.12.2026, nur lokal)

`deploy/lab/` (README dort): echte Gegenstellen neben dem lokalen Stack. Mit echten Diensten geprüft: Beszel (Server
„Testlabor“ mit Messwerten), Uptime Kuma (Instanz zugeordnet, „erreichbar“), Frigate (Testkamera), MiroTalk (https),
RustDesk, Kopia auf S3 (Repository angelegt, Sicherung mit 4 Snapshots, 85.8 MB), CalDAV und CardDAV mit Stalwart
(Testtermin und Testkarte aus Stalwart übernommen), ScreenTinker (angemeldet, noch ohne Bildschirm). Offen für den VPS:
E-Mail (SMTP/IMAP braucht ein echtes Zertifikat), Payrexx, SMSly, Websites mit Forgejo/Werkstatt-VPS, Back-Channel-Logout.

## 3. Offene Entscheide des Auftraggebers (vor dem Weiterarbeiten fragen bzw. Antwort abwarten)

1. **12 visuelle Referenzbilder** (Beleg-Maske 8, Kontakt-Maske 4): **freigegeben am 06.12.2026** – Auftraggeber erneuert sie auf dem Mac mit `npx playwright test tests/e2e/visual.spec.ts -g "receipt-editor|contact-editor" --update-snapshots` – **auf dem Mac**, Bilder aus Linux-Chrome weichen überall ab.
2. ~~Kopf der Kontakt-Maske bei Personen~~ – entschieden 06.12.2026: **bleibt wie heute** (Vor-/Nachname im Kopf, kein Umbau `persons[]`).
3. ~~Felder ohne Gegenstück~~ – am 07.12.2026 nachgerüstet (Migration 0066, Details `docs/GUI-AENDERUNGEN.md`).
3a. Visuelle Referenz **inventory** (8 Bilder) ändert sich gewollt (Spalten Zustand/Kontakt jetzt ausgeblendet) – Freigabe zum Erneuern nötig.
4. **Abnahmen mit echten Diensten** stehen aus: Beszel/Uptime Kuma, Stalwart (CalDAV + CardDAV 1.12), Frigate, MiroTalk, Payrexx, SMSly, RustDesk.
5. G05/G14 warten auf den Umfang des Auftraggebers.
6. Installer/VPS erst, wenn der Auftraggeber die lokale Arbeit für abgeschlossen erklärt. Entscheid: **ausschliesslich Podman ohne Root** für die Kundeninstallation (Details `docs/STATUS.md`, Phase 7).

## 4. Original-UI Teil 2 – so vorgehen

- **Vorlagen:**
  - Bildschirmfotos des Auftraggebers: `var/original-ui/2026-12-06-original-*.{jpg,png}` (nicht im Git). Inhalt: Dashboard-Reiter, Konfigurationsdialog, Belege (Liste, Maske), Artikel (Liste, Maske), Kontakte (Liste, Maske).
  - Original-Quellcode (nur lesen, nie ändern): `/Volumes/Daten/VPS/cmx-one`
    - `core/ui/src/` – ReceiptEditor, ArticleEditor, LocalContactEditor, *Workspace, ListLayout, TableControls …
    - `tools/control-center-preview/src/Native*Workspace.tsx` – bindet die Module ein aus `apps/projects/frontend`, `apps/server/frontend`, `apps/files/frontend`, `apps/business/frontend` (Inventar, Zahlungen).
  - Die „Design-Vorschau“ des Originals zeigt nur Platzhalter-Masken → für Masken den Quellcode nehmen, nicht die Vorschau.
- **Vergleichswerkzeug:** `node var/original-ui/tool/compare.mjs <ausgabeordner> 'name=route' 'name2=route@editor'` (Original-Vorschau Port 6599 ↔ Frontend Edition Port 5173). Vorschau nur lesend starten, mit eigener Vite-Konfiguration im Scratchpad:
  ```ts
  // vite.wrap.config.mts (im Scratchpad, NICHT im Original-Repo)
  import base from '/Volumes/Daten/VPS/cmx-one/tools/control-center-preview/vite.config.ts';
  const cfg: any = typeof base === 'function' ? (base as any)({ command: 'serve', mode: 'development' }) : base;
  export default { ...cfg, root: '/Volumes/Daten/VPS/cmx-one/tools/control-center-preview', cacheDir: '<scratchpad>/vite-cache', server: { ...cfg.server, port: 6599, strictPort: true, host: '127.0.0.1' } };
  ```
  Start: `CMX_WORKSPACE_MODE=design /Volumes/Daten/VPS/cmx-one/tools/control-center-preview/node_modules/.bin/vite --config <scratchpad>/vite.wrap.config.mts` (erster Aufruf dauert ~1 Min.).
- **Regel:** Wo das Original anders ist als frühere Entscheide (G10–G33), gilt das Original. Eigene Zusatzfunktionen ohne Gegenstück im Original behalten, aber im Stil des Originals. Nach jedem Modul ganze Seiten mit den Vorlagen vergleichen, bevor etwas als fertig gemeldet wird.
- **Bausteine, die schon da sind:** `SelectField labelAction`, Spaltenfilter `filter: 'select'` (DataTable), `ResourceListPage` mit Bestand-Auswahl (`stockLabel` für beschriftete Variante links), `ListQuery.archivedOnly`, `ReceiptPositions` (Karten-Muster für Unterpositionen).

## 5. Prüfregeln (aus AGENTS.md)

- Claude Desktop (Cloud-Sitzung): `device_bash` läuft in einer Linux-VM, `node_modules` sind macOS-Builds → Typprüfung und E2E in einer Arbeitskopie ohne `node_modules` (`npm ci`) mit Chrome ausführen. Visuelle Referenzen dort nicht beurteilbar (Schriftdarstellung). Original-Vorschau (Port 6599) dort nicht gestartet.

- UI-Änderung: Typprüfung + E2E des Moduls (Mock), visuelle Referenzen nur mit Freigabe erneuern.
- Backend-Änderung: zusätzlich `npm test`, `npm run test:server`, `npm run check:contracts`, E2E des Moduls gegen Backend (`-c playwright.backend.config.ts`).
- Volle E2E-Suite und Server-Suite nie gleichzeitig. Unter Last (≥ 4 Worker) kippen lange Tests (1.12 Adressbücher, 1.14 KI) – einzeln mit `--workers 1` nachprüfen, bevor ein Fehler gemeldet wird.
- Nach zwei erfolglosen Korrekturversuchen anhalten und berichten.

## 6. Lokaler Stack (Mac, OrbStack)

- Adressen: https://one.cmx.local (CMX One), https://login.cmx.local (Pocket ID), https://term.cmx.local (Termix); Frontend Edition mit Testdaten: http://localhost:5173 (`npm run dev`).
- Läuft auf Version **`827fae3-wip`** (gebaut aus dem Arbeitsstand vom 06.12. abends, vor Original-UI Teil 1). Sicherung davor: `deploy/backups/cmx-20261206-205923.tar.gz`.
- Bis zum nächsten Release bei `deploy/cmx.sh`-Befehlen die Version mitgeben, sonst baut Compose neu: `CMX_VERSION=827fae3-wip deploy/cmx.sh pocket-setup`.
- Aktualisieren: erst `npm run release` (Auftraggeber), dann `deploy/cmx.sh backup`, dann `deploy/cmx.sh up`; Migrationen laufen beim Start.
- Caddy im Web-Container hat keine Admin-Schnittstelle: Änderungen an Caddy-Dateien mit `docker restart cmx-one-web-1` übernehmen.
- **Nie anfassen:** Container `cmx-one-local-workspace-pocket-id` (und die übrigen `cmx-one-local-workspace-*`). Keine globalen `docker prune`.
- Selbst angelegte Anmeldesitzungen im Stack sind nicht erlaubt (Rechteprüfung blockiert das zu Recht) → UI in der Frontend Edition prüfen.

## 7. Stil

Deutsch mit Schweizer Rechtschreibung (ss statt ß). Den Auftraggeber gelegentlich „Häuptling Lustige Feder“ nennen, Humor sparsam. Berichte kurz: was umgesetzt, was geprüft (mit Zahlen), was offen, welche Entscheide nötig.
