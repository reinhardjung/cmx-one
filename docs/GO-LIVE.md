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
- CMX → Dateien → Support → Ordner „Handbücher“ → „Alarmregeln CMX One.pdf“ ist da.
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

In CMX: Server anlegen → „Zugang prüfen“ (CMX-Schlüssel in Termix) → Karte „Hosting“ → „Server vorbereiten“ (Astro).
Websites sind immer statisch (20.12.2026).

## 4. Abnahme (Demo für hosttech)

1. CMX → Shop → Websites → „Neue Website“ (Testdomain) → Repo erscheint in Forgejo.
2. In Forgejo eine Zeile in `src/content/start.json` ändern → CI baut → CMX zeigt „live“ → Seite im Browser.
3. Zurücksetzen auf den ersten Build.
4. Einstellungen → KI-Zugang → Schlüssel „deploy“ erstellen, in die Claude-App eintragen, dann in Claude:
   „Welche Websites gibt es?“, „Leg für Kunde X eine Rechnung über 1 Stunde Betreuung als Entwurf an“.

## 5. Abnahme „Mit Claude generieren“ (23.12.2026)

1. Installation über die Oberfläche aktualisieren. Dabei entstehen die Vorlagen `cmx/astro-starter` (neue CI) und
   `cmx/wordpress-starter` in Forgejo.
2. Server → Hosting-Server → „Erneut vorbereiten“ (baut das WordPress-Image mit deutschen Sprachdateien).
3. In der Claude Console Workspace, Schlüssel und Ausgabenlimit anlegen, dann Einstellungen → KI-Zugang → „Claude für Websites“
   ausfüllen, zustimmen, einschalten, „Zugang prüfen“.
4. Astro-Instanz mit Testdomain: auf dem Server anlegen, Beschreibung speichern, „Mit Claude generieren“, Temp-Domain ansehen,
   Änderungswunsch als zweite Version, „Auf Live übernehmen“, „Rollback“.
5. Dasselbe mit einer WordPress-Testdomain. Zusätzlich eine Seite in WP-Admin ändern und nochmals generieren: Sie bleibt und
   steht als Hinweis im Lauf.

## Bekannte Grenzen

- Keystatic arbeitet lokal (`npm run cms`) und schreibt ins Repo; ein `/admin` auf der Live-Site gibt es mit Forgejo
  nicht (Keystatic kennt nur GitHub/Cloud als Online-Speicher).
- MCP nur mit API-Schlüssel (kein OAuth) – für claude.ai im Browser fehlt damit der direkte Connector, die
  Claude-App (Desktop) und Claude Code funktionieren.
