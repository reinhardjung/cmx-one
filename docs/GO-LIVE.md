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

Prüfen: `https://git.cloudmeister.one` → „Mit pocketid anmelden“ (als Mitglied von `cmx_admin` wirst du Forgejo-Admin;
`cmx-admin` mit Passwort aus dem CMX-Tresor bleibt als Notfallzugang). Kunden: in Pocket ID anlegen und in die Gruppe
`cmx_git` aufnehmen, beim ersten Anmelden entsteht ihr Forgejo-Konto. Repo `cmx/astro-starter`
ist Vorlage, unter Organisation `cmx-websites` → Einstellungen → Actions → Runner ist `cmx-websites-…` online.

Entscheid 13.12.2026: kein Werkstatt-VPS. Der Runner läuft auf dem CMX-Server (Docker in Docker) und ist nur für die
Organisation `cmx-websites` registriert, in der CMX alle Website-Repos anlegt. Eigene Repos von Kunden in Forgejo
bekommen keine Builds. Wird die Last zu gross: `gitrunner` auf einem eigenen VPS starten und neu registrieren.
Forgejo ist in der täglichen Sicherung (`services/export.sh`, Volume `forgejo_data`, kurz angehalten).

Alarmregeln prüfen (`docs/ALARMREGELN.md`):
- CMX → Dateien → Ordner „CMX One“ → „Alarmregeln CMX One.pdf“ ist da.
- Einstellungen → SMS und Alarmierung: E-Mail- und SMS-Empfänger eintragen, „Test“ senden.
- Wazuh: auf einem Server zum Test `sudo useradd cmxtest && sudo userdel cmxtest` → nach einigen Minuten Ticket
  „[System] CMX: Neuer Benutzer auf dem Server (…)“ mit E-Mail; sonst `/var/ossec/logs/integrations.log` im
  Container `wazuh-manager` ansehen.
- PatchMon: `systemctl start cmx-patchmon-alarms.service && journalctl -u cmx-patchmon-alarms -n 20`.

Monitoring prüfen (`docs/MONITORING.md`):
- CMX → Monitoring: alle eingerichteten Dienste haben eine Kachel; Klick auf Beszel, Uptime Kuma, Wazuh, PatchMon zeigt Tabellen.
- Wazuh-Kachel „Keine Verbindung“: `./cmx.sh compose logs app | grep -i wazuh`; Lesebenutzer erneut übernehmen mit
  `touch secrets/wazuh/reload_users && ./services/setup.sh`.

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
