# Go-live: Websites + KI-Zugang (für das hosttech-Gespräch)

Stand: 13.12.2026. Code fertig und getestet (Typprüfung, 276 Unit-, 309 Server-Tests, Verträge). Was nur auf echten
Servern geht, steht hier – in dieser Reihenfolge.

## 1. Auf dem Mac (ca. 15 Min.)

```bash
cd /Volumes/Daten/VPS/base
npm ci
npm run test:e2e            # Referenzbilder der Einstellungen ändern sich (neuer Reiter „KI-Zugang“)
npm run test:e2e:backend
npm run release 0.1.9
```

## 2. CMX-One-Server (one.cloudmeister.one)

```bash
cd /opt/cmx-one/deploy            # bzw. Installationsordner
./cmx.sh backup
./cmx.sh update 0.1.9             # Migration 0071 (API-Schlüssel) läuft beim Start
# DNS: git.cloudmeister.one → IP dieses Servers (A/AAAA)
# in deploy/.env: CMX_SERVICES um „git gitrunner“ ergänzen
sudo services/setup.sh            # richtet u. a. Forgejo, Tokens, Vorlage cmx/astro-starter und Runner ein
```

Prüfen: `https://git.cloudmeister.one` (Anmeldung `cmx-admin`, Passwort im CMX-Tresor), Repo `cmx/astro-starter`
ist Vorlage, unter Site-Administration → Actions → Runner ist `cmx-…` online.

Runner lieber auf dem Werkstatt-VPS? Dort nur Dienst `gitrunner` und auf dem CMX-Server `gitrunner` weglassen.

## 3. Hosting-Server für Kunden-Websites (hosttech)

```bash
sudo bash setup-host.sh            # aus deploy/host-security, legt /srv/cmx-sites und Caddy-Import an
```

In CMX: Server anlegen → „Zugang prüfen“ (CMX-Schlüssel in Termix).

## 4. Abnahme (Demo für hosttech)

1. CMX → Shop → Websites → „Neue Website“ (statisch, Testdomain) → Repo erscheint in Forgejo.
2. In Forgejo eine Zeile in `src/content/start.json` ändern → CI baut → CMX zeigt „live“ → Seite im Browser.
3. Zurücksetzen auf den ersten Build.
4. Einstellungen → KI-Zugang → Schlüssel „deploy“ erstellen, in die Claude-App eintragen, dann in Claude:
   „Welche Websites gibt es?“, „Leg für Kunde X eine Rechnung über 1 Stunde Betreuung als Entwurf an“.

## Bekannte Grenzen

- Keystatic arbeitet lokal (`npm run cms`) und schreibt ins Repo; ein `/admin` auf der Live-Site gibt es mit Forgejo
  nicht (Keystatic kennt nur GitHub/Cloud als Online-Speicher).
- Websites „mit Server“: Build per buildah in der CI ist vorbereitet, aber noch nie gegen echtes Forgejo gelaufen.
- MCP nur mit API-Schlüssel (kein OAuth) – für claude.ai im Browser fehlt damit der direkte Connector, die
  Claude-App (Desktop) und Claude Code funktionieren.
