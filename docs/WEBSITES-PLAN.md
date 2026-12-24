# Modul „Websites“ (Astro) – Bestandsaufnahme und Plan

Stand: 07.12.2026. Teil B des Umbaus nach dem Entfernen der WordPress-Verwaltung (Commit `8b21475`).
**Status: freigegeben und umgesetzt am 07.12.2026** (Entscheid A: über den CMX-Zugang; Entscheid B: mit Forgejo-Ersatz gebaut, Live-Abnahme mit echtem Forgejo und Werkstatt-VPS offen). Stand der Umsetzung: Abschnitt 5.

## 1. Bestand, auf dem das Modul aufbaut

| Baustein | Wo | Nutzen für „Websites“ |
|---|---|---|
| Instanzen (Name, Server, Typ, Kunde, Domain, Installationspfad, URL, Tags) | `instance`, `apps/web/src/modules/server/Server.tsx` | Eine Website ist eine Instanz vom Typ „Astro“ |
| CMX-Zugang je Server (eigener Schlüssel in Termix, Host-Schlüssel per SHA-256 gebunden) | `routes/server-access.ts`, `deploy/termix-plugin/backend.mjs` | Sicherer Weg auf den Hosting-Server, schon abgenommen |
| Serveraufträge mit Freigabe, Intent-Hash, Anfrageschlüssel, Lease, „Ergebnis unklar“ | `hostsec/jobs.ts`, Tabelle `server_job` | Muster für Deploy-Aufträge |
| WAF/GeoBlocking je Instanz-Domain (`/etc/caddy/cmx/<domain>.caddy`) | `routes/host-security.ts` | Gilt automatisch auch für Websites |
| Verschlüsselte Felder (`encField`/`decField` mit Instanzschlüssel) | `apps/server/src/auth/keys.ts` | Geheimnisse je Website (SMTP, Zahlungsschlüssel, Forgejo-Token) |
| Kontakte als Kunden | `contact` | Kunde je Website, Organisation in Forgejo |

## 2. Ziel

- Jede Website = ein Repo in Forgejo (`git.cloudmeister.one`), erzeugt aus der Vorlage `cmx/astro-starter`.
- Manifest `cmx.yaml` im Repo: `type: static|server`, Domains, Datenbank ja/nein, Umgebungsvariablen (ohne Geheimnisse).
- In CMX One: Kunde, Hosting-Server und Domains zuweisen; Deploy bei Push auf `main`; Rollback; Geheimnisse verschlüsselt.
- Kunden pflegen Inhalte mit Keystatic unter `https://<domain>/admin`.

## 3. Vorschlag

> **20.12.2026 (Entscheid Inhaber):** Die Art „mit Server“ (`site_type` server, Podman, Port, Laufzeit-Variablen und
> -Geheimnisse) ist gestrichen. Astro-Websites sind immer statisch; Formulare, Shop und Login laufen über CMX One.
> Migration 0114 entfernt `site_type`, `port`, `website_env` und `website_secret`. Der Plan unten ist der Stand vom 07.12.

### Datenmodell (Migration 0068, keine JSON-Spalten)
- `website` (1:1 zu `instance`): `forgejo_owner`, `forgejo_repo`, `default_branch`, `site_type` (static/server), `webhook_id`, `last_commit`, `manifest_checked_at`, `manifest_error`
- `website_domain` (Domain, Haupt-Domain ja/nein, Position)
- `website_env` (Name, Wert – nur nicht geheime Variablen)
- `website_secret` (Name, Wert verschlüsselt mit `encField`)
- `website_deploy` (Commit, Artefakt aus der Forgejo-Registry, Zustand queued/running/succeeded/failed/unknown_result/rolled_back, Release-Name, Auslöser, Ausgabe, Zeiten) – höchstens ein laufender Deploy je Website
- Forgejo-Anbindung in der Konfiguration: `CMX_FORGEJO_URL`, `CMX_FORGEJO_TOKEN(_FILE)`, Webhook-Geheimnis

### Ablauf
1. **Neue Website:** Kunde, Name, Domain, Server → CMX legt das Repo aus der Vorlage an (Forgejo-API, Organisation je Kunde), setzt den Webhook, legt Instanz + Website an.
2. **Push auf `main`:** Forgejo Actions baut auf dem Werkstatt-Runner und legt das Ergebnis in die Registry. Der Webhook (HMAC geprüft) meldet Commit und Build an CMX → Deploy-Auftrag.
3. **Ausliefern (Entscheid A, siehe unten):** fester Ablauf im Termix-Plugin über den CMX-Zugang:
   - static: Artefakt nach `~/sites/<domain>/releases/<commit>`, Symlink `current` umschalten, alte Releases behalten (Rollback = Symlink zurück)
   - server: Abbild ziehen, rootless Podman per Quadlet unter eigenem Benutzer je Website, Gesundheitsprüfung, bei Fehler alter Stand
   - Caddy-Site für die Domains schreiben (inkl. `import /etc/caddy/cmx/<domain>.caddy` für WAF/GeoBlocking), `caddy reload` mit Rücknahme bei Ablehnung
4. **Geheimnisse** werden nur beim Deploy als Datei mit Rechten 600 auf den Server gelegt, nie im Repo, nie in der Ausgabe.

### Oberfläche (HeroUI + `@cmx/core`, Muster Kontakte)
- **Shop → Websites** (Übersicht statt des entfernten „Home“): Kennzahlen (Websites, Deploy fehlgeschlagen, Zertifikat läuft ab, ohne Sicherung), Filter, Suche, Tabelle/Karten mit Kunde, Domain, Server, Status, letztem Deploy.
- **Neue Website** (Dialog): Kunde, Name, Domain, Server.
- **Instanz-Editor bei Typ „Astro“** zusätzlich: Karten „Repository“ (Link zu Forgejo, letzter Commit, Manifest-Prüfung), „Deployments“ (Liste, Rollback mit Freigabe), „Domains“, „Umgebungsvariablen und Geheimnisse“, Button „Inhalte bearbeiten“ → `https://<domain>/admin`. Die Karte „WAF und GeoBlocking“ bleibt.
- **Server-Editor:** vorhandene Karte „Instanzen“ zeigt die Websites des Servers.

### Tests
- Unit: `cmx.yaml`-Schema, Webhook-Signatur, Deploy-Skripte (wie `hostScript`).
- Server: Forgejo-Ersatz (wie `fake-termix`) für Repo/Webhook, Deploy über das echte Plugin mit lokaler Shell.
- E2E (Mock): neue Website anlegen, Deploy, Rollback, Geheimnis setzen.
- Live-Abnahme erst, wenn Forgejo und der Werkstatt-VPS laufen.

### Schritte (je mit Tests und Commit)
1. Contracts + Migration 0068 + Mock-Adapter
2. Forgejo-Client und Webhook-Route
3. Deploy-Aufträge (Server-Worker) und Plugin-Abläufe static/server/caddy
4. Oberfläche (Übersicht, Dialog, Karten im Instanz-Editor)
5. Doku (README, ARCHITECTURE, DATABASE-SCHEMA, FEATURE-INVENTORY, deploy/README)

## 4. Offene Entscheide

- **A – Auslieferung:** (1) über den bestehenden CMX-Zugang (Termix/SSH, feste Abläufe im Plugin) – *empfohlen*: schon gebaut und abgenommen, Host-Schlüssel gebunden, kein neuer Dienst auf den Servern; oder (2) eigener Pull-Agent je Hosting-Server – CMX braucht dann keinen Zugang zum Server, dafür ein weiterer Dienst, der gepflegt und abgesichert werden muss.
- **B – Zeitpunkt:** jetzt mit Forgejo-Ersatz bauen und testen (*empfohlen*), Live-Abnahme später; oder warten, bis Forgejo läuft.

## 5. Umsetzung (07.12.2026)

| Teil | Wo |
|---|---|
| Verträge, `cmx.yaml`-Prüfung, Regeln | `packages/contracts/src/websites.ts` |
| Tabellen | `apps/server/migrations/0068_websites.sql` |
| API, Build-Meldung (öffentlich, HMAC, 10 Minuten, Fehlversuchsbremse) | `apps/server/src/routes/websites.ts` |
| Forgejo-Client | `apps/server/src/websites/forgejo.ts` |
| Auslieferungs-Worker | `apps/server/src/websites/deploy.ts` (`CMX_WEBSITE_WORKER=0` schaltet ab) |
| Auslieferung auf den Hosting-Server | Termix-Plugin, Auftrag `deploy` → `cmx-instance deploy astro` (`deploy/hosting/`) |
| Zielserver | Hosting-Server „Bereit“ mit Fähigkeit `astro` (`docs/server-bootstrap.md`) |
| Oberfläche | `apps/web/src/modules/server/Websites.tsx` (Shop → Websites, Dialog, Karten im Instanz-Editor) |
| Tests | `tests/unit/websites*.test.ts`, `tests/server/websites.test.ts`, `tests/e2e/websites.spec.ts` |

Abweichungen vom Plan, bewusst:
- **Kein Push-Webhook:** Die CI meldet erst den fertigen Build (sonst würde CMX ausliefern, bevor gebaut ist).
- **`cmx.yaml`:** Prüfung ist da (`parseCmxManifest`), wird aber noch nicht aus dem Repo gelesen – massgebend sind die Domains in CMX; `type` ist immer `static`.
- **Vorschau-Deployments je Branch:** noch nicht (Phase 2).

### CI der Starter-Vorlage (`cmx/astro-starter`, `.forgejo/workflows/deploy.yml`)

CMX setzt beim Anlegen je Repo das Actions-Geheimnis `CMX_HOOK_SECRET` und die Variable `CMX_HOOK_URL` (dazu
`CMX_SITE_TYPE=static` nur noch für ältere Stände der Vorlage). Für das Hochladen in die Registry braucht die CI ein
Token mit `write:package` (Actions-Geheimnis `CMX_PACKAGE_TOKEN`). Ablauf (siehe `deploy/services/git/astro-starter`):
Push auf `main` → `npm run build` → `site.tar.zst` in die Registry → signierte Build-Meldung an CMX.


**20.12.2026 (Entscheid Inhaber):** Statische Websites werden nur noch auf vorbereitete Hosting-Server ausgeliefert
(`cmx-instance deploy astro`, `docs/server-bootstrap.md`). Ablauf: Push → CI baut `site.tar.zst` in die Registry → signierte
Build-Meldung → CMX startet auf dem Server den Auftrag `deploy` (nur lesendes Token) und fragt ihn bis zum Ende ab. Voraussetzung:
Server „Bereit“ mit Fähigkeit `astro` und die Instanz ist dort angelegt („Auf Server anlegen“). Der alte statische Weg
(`/srv/cmx-sites`, Plugin-Ablauf `site_deploy`) ist entfernt, ebenso die Art „mit Server“ (siehe oben).

**13.12.2026:** Alle Website-Repos liegen in der Organisation `cmx-websites` (Name `<kunde>-<website>`, seit 20.12.2026 die Domain, z. B. `cmx-websites/www.kunde.ch`), nicht mehr je Kunde,
weil der Runner nur dort registriert ist; Forgejo dient zugleich Kunden für eigene Repos (ohne Builds). Kein Werkstatt-VPS.

**23.12.2026 – Website mit Claude generieren (Regel 122):** Karte „Website erstellen“ in jeder Astro- und WordPress-Instanz.
- **Lauf:** Repo lesen → Claude ändert Dateien im Arbeitsspeicher → CMX prüft → ein Commit auf `cmx-entwurf` → CI baut
  (höchstens zwei Reparaturen) → Übernahme nach `main` nur als Fast-Forward → Auslieferung auf die Temp-Domain. Live geht es mit
  „Auf Live übernehmen“. Hat sich `main` inzwischen geändert, bricht der Lauf ab.
- **CI:** Zwei Jobs, der Bau-Job ohne Geheimnisse. Die Meldung enthält zusätzlich Ergebnis, Branch und bis zu 8 KB Protokoll,
  alles signiert; Meldungen im alten Format gelten weiter. CMX aktualisiert eine unveränderte CI-Datei vor dem ersten Lauf selbst.
- **WordPress:** Vorlage `cmx/wordpress-starter` (Block-Theme und Seiten als Blockmarkup). Das Repo `cmx-websites/<domain>`
  entsteht beim ersten Lauf; ausgeliefert wird mit `cmx-instance deploy wordpress` (`docs/server-bootstrap.md`).
- Beide Vorlagen führt `services/git/templates.sh` bei der Einrichtung und bei jedem Update nach.

### Live-Abnahme (offen)
Ablauf mit Befehlen: `docs/GO-LIVE.md`. Forgejo, Tokens (inkl. `CMX_FORGEJO_PACKAGE_TOKEN`, das CMX je Repo als
`CMX_PACKAGE_TOKEN` setzt) und die Vorlage richtet `services/git/setup.sh` ein; die Vorlage liegt in
`deploy/services/git/astro-starter`.
1. Forgejo mit Vorlage `cmx/astro-starter` (inkl. Workflow oben), Tokens in `deploy/.env`.
2. Hosting-Server vorbereitet („Server vorbereiten“, Fähigkeit `astro`), CMX-Zugang geprüft.
3. Neue Website anlegen → „Auf Server anlegen“ → Push → Build-Meldung → Auslieferung → Zurücksetzen.
