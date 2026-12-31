# Hosting-Server vorbereiten (Server-Bootstrap)

Stand 16.12.2026. Grundsatz: Ein Hosting-Server betreibt **Astro und WordPress nebeneinander**; es gibt keine getrennten
Server mehr. CMX One richtet ihn über das Termix-Plugin ein und spricht danach nur über
`/srv/cmx/bin/cmx-instance` mit ihm.

Bei jedem Befehl steht, wo er läuft: **[Mac]** = Arbeitsrechner des Inhabers, **[VPS]** = der neue Hosting-Server,
**[CMX]** = Server, auf dem CMX One und Termix laufen.

## 1. Bestandteile

| Datei | Läuft auf | Zweck |
| --- | --- | --- |
| `deploy/hosting/cmx-host-bootstrap.sh` | VPS (root, via sudo) | Grundeinrichtung, idempotent, JSON-Zeilen je Schritt |
| `deploy/hosting/cmx-instance` → `/srv/cmx/bin/cmx-instance` | VPS | einzige Schnittstelle für Instanzen, Ausgabe JSON |
| `deploy/hosting/cmx-backup` → `/srv/cmx/bin/cmx-backup` | VPS | Backup (DB-Dump und wp-content bzw. aktives Release) |
| `deploy/termix-plugin/backend.mjs` (`/hosting/*`) | CMX (Termix) | Erstanmeldung, Upload, Aufträge, Fortschritt |
| `apps/server/src/routes/hosting.ts` | CMX | Ablauf, Speicherung, Setup-Protokoll |

Im Abbild liegen die Skripte unter `/app/hosting` (`CMX_HOSTING_DIR` überschreibt).

## 2. Ablauf „Server vorbereiten“

1. **Eingabe** im Modul Server: Name nach „Domain · Typ“ (z. B. `kunde.ch · Hosting`), IPv4 (Feld „Öffentliche IP“,
   Pflicht). **Nur IPv4**: CMX-Server arbeiten nie mit IPv6 (Entscheid des Inhabers, 16.12.2026). Im Dialog
   „Server vorbereiten“: Benutzer (meist `root`), Kennwort, SSH-Public-Keys
   (einer pro Zeile, werden geprüft).
2. **Erstverbindung** mit Kennwort im Termix-Plugin. Der Host-Key-Fingerabdruck wird angezeigt und muss bestätigt
   werden. Er wird gespeichert und bei jeder weiteren Verbindung geprüft; ein geänderter Schlüssel bricht ab.
   Das Kennwort steht nur in diesem einen Request: nicht in DB, Log, Audit, Setup-Protokoll oder Fehlermeldungen.
3. **Schlüssel**: Die eingegebenen Keys und der CMX-Schlüssel kommen zum Login-Benutzer und zu `cloudmeister`
   (wird dabei mit sudo angelegt).
4. **Skripte** werden übertragen (Prüfsumme), `cmx-host-bootstrap.sh` läuft losgelöst (`setsid`, Log unter
   `/var/lib/cmx-jobs/bootstrap.log`). CMX fragt alle 2 Sekunden ab und zeigt je Schritt eine Zeile mit LED
   (grau = offen, blau pulsierend mit Spinner = läuft, grün = ok, gelb = Warnung, rot = Fehler).
5. **Aussperr-Schutz**: CMX baut eine neue Verbindung als `cloudmeister` mit Schlüssel auf und prüft `sudo -n`.
   Erst dann härtet `--harden` sshd (`PasswordAuthentication no`, `PermitRootLogin no`, `AllowUsers cloudmeister`).
   Klappt der Test nicht, bleibt das Kennwort-Login aktiv und der Schritt wird rot.
6. **state.json**: CMX liest `/srv/cmx/state.json` (`bootstrap_version`, `os`, `capabilities`, `proxy`, `runtime`,
   `instances`), speichert die capabilities am Server, setzt den Status „Bereit“ und legt das Setup-Protokoll in
   **Dateien** ab, dem Server zugeordnet.

**Idempotenz und Abbruch**: Jeder Schritt prüft zuerst, ob er erledigt ist. Bricht ein Lauf ab (Netz, CMX-Neustart),
zeigt CMX „Unterbrochen“. „Erneut vorbereiten“ setzt fort; das Kennwort ist dann nicht mehr nötig, solange der
CMX-Schlüssel eingetragen ist. Läuft auf dem VPS noch ein Lauf, startet kein zweiter (`flock`).

## 3. Was das Skript einrichtet

- **System**: Ubuntu 24.04, Debian 12 als Fallback; andere Systeme brechen sauber ab. Warnung bei weniger als 2 vCPU,
  4 GB RAM, 40 GB Disk oder belegten Ports 80/443.
- **Netzwerk**: nur IPv4 (IPv6 per sysctl aus), Resolver 9.9.9.9 mit 1.1.1.1 als Ausweich.
- **Zugang**: `cloudmeister` mit sudo, ufw nur 22/80/443, sshd-Härtung erst nach dem Aussperr-Test.
- **CrowdSec** (seit 20.12.2026 statt fail2ban, wie der CMX-Server): Regeln Linux, SSH, Caddy und WordPress aus dem
  Zugriffsprotokoll `/var/log/caddy/access.log`; Sperren per Firewall-Bouncer in den Ketten `INPUT` (SSH) und
  `DOCKER-USER` (Web, weil Docker veröffentlichte Ports an `INPUT` vorbei leitet). Ein vorhandenes fail2ban wird entfernt.
- **Grundeinrichtung**: nur Sicherheitsupdates automatisch (`unattended-upgrades`), Zeitzone Europe/Zurich,
  Hostname, 2 GB Swap falls keiner da ist, Docker mit Compose. Podman ist vorbereitet: CMX spricht nur über
  `cmx-instance`; die Laufzeit steht in `state.json` (`runtime.engine`).
- **Verzeichnisse**: `/srv/cmx/{proxy,proxy/sites,astro,wordpress,db,backups,bin,state.json}`; je Instanz
  `astro/<domain>/releases`, `astro/<domain>/current`, `wordpress/<domain>`.
- **Caddy** als Container, einziger Dienst nach aussen, automatisches HTTPS mit Redirect, Sicherheits-Header und
  Zugriffsprotokoll (`import cmx_headers`), liest `sites/*.caddy`, Reload ohne Unterbruch (`caddy reload`). Das Image
  `cmx/caddy:2.11.9-waf1` baut der Server selbst (Caddy 2.11.9 mit coraza-caddy 2.7.1 und caddy-maxmind-geolocation,
  wie das Abbild des CMX-Servers); die neue Konfiguration wird vor dem Austausch mit `caddy validate` geprüft.
- **WAF und GeoBlocking** (20.12.2026): Layout wie `deploy/host-security` – je Site `import /etc/caddy/cmx/<domain>.caddy`
  (zu Beginn Coraza mit OWASP CRS nur im Erkennungsmodus, danach stufenweise schärfer nach Regel 184, kein GeoBlocking), `cloudmeister` darf die Snippets schreiben,
  CMX ersetzt sie über die Karte „WAF und GeoBlocking“ der Instanz. GeoIP-Datenbank `/etc/caddy/cmx/geoip/country.mmdb`
  (DB-IP Lite, monatlich), Coraza-Protokolle `/var/log/caddy/cmx-coraza-<domain>.log`. Bestehende Sites erhalten die
  Einbindung bei „Erneut vorbereiten“ (`cmx-instance waf-init`).
- **Astro**: statisch über Caddy, `/srv/cmx/astro` read-only gemountet, 5 Releases für den Rollback, Umschalten per
  atomarem Symlink.
- **WordPress**: gemeinsame MariaDB (`mariadb:11.4`) nur im internen Netz `cmx-db`, Root-Kennwort in
  `/srv/cmx/db/.env` (600). Image `cmx/wordpress:<WP>-php<PHP>` mit PHP-FPM und WP-CLI, Versionen zentral oben im
  Skript (`versions.env`), deutsche Sprachdateien (de_CH, de_DE) sind seit Bootstrap 1.2.3 im Image, weil die Container kein
  Internet haben; ältere Images baut „Erneut vorbereiten“ neu. Es wird noch keine Instanz angelegt.
- **Isolation**: je WordPress-Instanz eigener Container, eigenes internes Netz `cmx-wp-<slug>` (nur Caddy hängt
  zusätzlich daran), eigene DB mit eigenem Benutzer, `cpus: 1.0`, `mem_limit: 768m`, `pids_limit`,
  `no-new-privileges`. Kein Zugriff auf andere Instanzen, Astro oder das DB-Root.
- **Überwachung**: Beszel-Agent (verbindet sich selbst zum Hub, kein offener Port), Wazuh-Agent 5 und PatchMon-Agent
  (meldet sich mit dem Auto-Enrollment-Token an); die Werte stellt CMX selbst bereit (siehe 6). Fehlt etwas, wird der
  Schritt „Überwachung“ gelb, der Lauf geht weiter. Termix-Verbindung legt CMX
  im Ordner der Domain an (Name „Domain · Typ“).
- **Backup**: `cmx-backup --all` täglich 03:17 nach `/srv/cmx/backups/<domain>/`, 14 Stände je Instanz. Jeder Lauf hält sein Ergebnis in `.last` fest; CMX liest stündlich `cmx-backup --status` (Monitor → Sites-Backup, Karte im Server-Editor, Ticket nach Regel S3).

## 4. Befehle auf dem Server

Alle Befehle **[VPS]**, als `cloudmeister` mit `sudo`. Jede Ausgabe endet mit einer JSON-Zeile `{"ok":…}`.

```bash
sudo cmx-instance create astro kunde.ch --aliases www.kunde.ch
```

```bash
sudo cmx-instance create wordpress blog.kunde.ch --php 8.3
```

```bash
sudo cmx-instance deploy astro kunde.ch /var/tmp/site.tar.zst
```

```bash
sudo cmx-instance rollback astro kunde.ch
```

```bash
sudo cmx-instance deploy wordpress blog.kunde.ch /var/tmp/site.tar.zst
```

```bash
sudo cmx-instance rollback wordpress blog.kunde.ch
```

WordPress bekommt Theme und Seiten aus dem Repo (`theme/`, `content/`), mit Temp-Domain immer auf Stage: Sicherung, Theme
tauschen, Seiten einspielen, Website prüfen; bei einem Fehler ist danach der alte Stand aktiv. Seiten tragen eine
CMX-Kennung und eine Prüfsumme. In WP-Admin geänderte Seiten bleiben stehen und werden gemeldet, ausser mit
`--overwrite-pages`. `rollback` setzt das Theme zurück, die Seiten nur mit `--content`. Beide Archivformate (`.tar.zst`,
`.tar.gz`) gehen.

```bash
sudo cmx-instance status
```

```bash
sudo cmx-instance backup blog.kunde.ch
```

```bash
sudo cmx-instance remove blog.kunde.ch --confirm
```

`cmx-instance export wordpress <domain> <datei>` und `create wordpress … --import <datei>` ruft nur CMX One auf (Regel 134).
`<datei>` enthält Adresse und Einmal-Schlüssel der Übertragung (`TRANSFER_URL`, `TRANSFER_TOKEN`, beim Import auch
`TRANSFER_SHA256` und `TRANSFER_SIZE`). Der Hosting-Server verbindet sich dafür per HTTPS mit CMX One. Ein Import geht nur in
eine neue Instanz mit Temp-Domain; `.import` im Ordner der Instanz merkt, ob er fertig ist.

```bash
sudo cmx-instance wp blog.kunde.ch -- plugin list
```

`create` prüft vorher beim zuständigen Nameserver, ob Domain und Aliase (A, nur IPv4) auf diesen Server zeigen
(siehe Abschnitt 8). `remove` macht vorher ein
Backup und bricht ohne Backup ab. Das Skript selbst nur bei Bedarf von Hand:

```bash
sudo bash /tmp/cmx-hosting/cmx-host-bootstrap.sh --state
```

## 5. Bedienung in CMX One

**Temp-Domain, Stage und Live (Entscheid 20.12.2026, Astro und WordPress):** Eine neue Astro- oder WordPress-Instanz läuft zuerst unter einer
Temp-Domain: gewünschte Domain mit Bindestrichen, direkt unter der Domain des Hosting-Servers aus seinem Namen
(„blumio.ch · Hosting“ → `www-kunde-ch.blumio.ch`). Dafür braucht die Server-Domain einen Wildcard-Eintrag
(`*.blumio.ch` → IPv4 des Servers). Beim Anlegen prüft `cmx-instance create … --stage <temp>` nur die Temp-Domain, die
gewünschte Domain zeigt meist noch auf die alte Website. Jede Auslieferung (Push in Forgejo oder „Ausliefern“) geht
auf Stage (`/srv/cmx/astro/<domain>/stage`); Live (`current`) bleibt. „Auf Live übernehmen“ (`cmx-instance promote`)
setzt Live auf den Stand von Stage; beim ersten Mal prüft es DNS der gewünschten Domain (und der weiteren Domains der
Website) und holt das Zertifikat. Die Temp-Domain bleibt danach als Stage. In CMX bleibt es eine Instanz: Karte
„Auf dem Server“ mit den Zeilen Stage und Live (Tabelle `instance_stage`). Früher ohne Stage angelegte Instanzen
bleiben ohne Stage.

**WordPress mit Stage:** Stage liegt in `/srv/cmx/wordpress/<domain>/stage` mit eigenem Container
(`cmx-wp-<slug der Temp-Domain>`) und eigener Datenbank (Präfix `ws_`, Live `wp_`). Der erste „Auf Live übernehmen“
richtet Live ein und übernimmt alles (Dateien, Uploads, Datenbank; Adressen per `wp search-replace` von der Temp-Domain
auf die Domain). Danach (Entscheid Reiny 20.12.2026) nur noch Dateien: WordPress-Kern, Themes, Plugins, mu-plugins,
Sprachen – vorher Sicherung von Live, danach `wp core update-db`. Datenbank und Uploads von Live bleiben unangetastet
(Kommentare, Bestellungen, Formulare). Ausnahme sind die Seiten aus dem Repo (23.12.2026): „Auf Live übernehmen“ spielt sie
auf Live ein, auf Live geänderte Seiten bleiben. Für alles andere gilt: neue Plugins nach dem Übernehmen auf Live in wp-admin aktivieren,
Einstellungen und Inhalte auf Live pflegen.


- **Modul Server** → Server öffnen → Karte „Hosting“ → „Server vorbereiten“. Nur die Administration.
- **Modul Instanzen**: Typ aus der Nachschlagetabelle „Instanztypen“. Bei Astro oder WordPress zeigt die
  Server-Auswahl nur Server mit Status „Bereit“, die den Typ in den capabilities haben. Speichern, dann in der Karte
  „Auf dem Server“ → „Auf Server anlegen“ (Live-Fortschritt). Dort auch „Rollback“ (Astro; WordPress mit Theme aus dem Repo) und
  „Vom Server entfernen“ (Domain zur Bestätigung eingeben, mit Backup).
- **Astro ausliefern**: Push → Forgejo-Build auf dem CMX-Server → CMX holt das Artefakt (`.tar.zst` aus der
  Forgejo-Registry, nur lesendes Paket-Token in einer Datei mit Rechten 600) → `cmx-instance deploy`.
- **MCP** (KI-Zugang): `prepare_server` (nur Fortsetzen, kein Kennwort), `server_hosting_status`,
  `create_instance_on_server`, `deploy_instance`, `rollback_instance`, `instance_hosting_status`,
  `request_instance_removal`. Entfernen kann die KI nur anfragen; ein Mensch bestätigt in CMX One.

## 6. Einrichtung auf dem CMX-Server

1. **[Mac]** Plugin-Version 2.4.0 ausrollen (wie bisher `deploy/cmx.sh termix-setup` bzw. Plugin-Update in Termix).
2. **[CMX]** Agenten-Werte setzt CMX selbst (seit 20.12.2026, bei Neuinstallation, `cmx.sh up` und jedem Update über
   `cmx.sh hosting-agents`); übertragen werden nur diese Namen, als Datei mit Rechten 600, nach dem Lauf gelöscht:
   `CMX_HOSTING_BESZEL_URL`, `CMX_HOSTING_BESZEL_KEY(_FILE)`, `CMX_HOSTING_BESZEL_TOKEN(_FILE)` (Hub-Schlüssel und
   dauerhafter Universal-Token, `services/beszel/hosting.sh`; der Agent verbindet sich selbst über
   `beszel.<Domain>/api/beszel/agent-connect`), `CMX_HOSTING_WAZUH_TOKEN(_FILE)` (Anmeldetoken von Wazuh 5),
   `CMX_HOSTING_PATCHMON_URL`, `CMX_HOSTING_PATCHMON_ENROLL_KEY(_FILE)`, `CMX_HOSTING_PATCHMON_ENROLL_SECRET(_FILE)`
   (Auto-Enrollment-Token, `services/patchmon/hosting.sh`).
3. **[CMX]** Migration `0090_hosting_bootstrap.sql` läuft beim Start von CMX automatisch.

Beszel-Eintrag und PatchMon-Host legen die Agenten beim Vorbereiten selbst an (Name „Domain · Hosting“).
Offen: Die Uptime-Kuma-Gruppe legt CMX noch nicht selbst an. Die angebundenen
Schnittstellen sind nur lesend (Uptime Kuma `/metrics`, Beszel-Benutzer „readonly“). Bis dahin von Hand in der
jeweiligen Oberfläche anlegen, Name „Domain · Typ“.

## 7. Abnahme auf einem frischen Test-VPS (nicht auf dem Live-Server)

| # | Prüfung | Wo | Erwartet |
| --- | --- | --- | --- |
| 1 | Server anlegen („test.example.ch · Hosting“, IPv4), „Server vorbereiten“ mit root-Kennwort und eigenem Key | CMX | Fingerabdruck erscheint; nach Bestätigung laufen die Schritte live bis „Bereit“, capabilities `astro, wordpress` |
| 2 | Fingerabdruck vergleichen: `for f in /etc/ssh/ssh_host_*_key.pub; do ssh-keygen -lf "$f"; done` | VPS (Provider-Konsole) | gleicher SHA256-Wert wie in CMX |
| 3 | `ssh -o PubkeyAuthentication=no root@<ip>` | Mac | Anmeldung abgelehnt (kein Kennwort-Login) |
| 4 | `ssh cloudmeister@<ip> sudo -n true && echo ok` | Mac | `ok` |
| 5 | „Erneut vorbereiten“ ohne Kennwort | CMX | alle Schritte grün, nichts doppelt (`grep -c cmx /etc/fstab`, `sudo crontab -l`, `docker ps` unverändert) |
| 6 | Lauf mitten in „Docker“ abbrechen (z. B. CMX neu starten), dann erneut vorbereiten | CMX | „Unterbrochen“, danach Fortsetzung bis „Bereit“ |
| 7 | Astro-Instanz `astro.test.example.ch` (DNS zeigt auf den VPS) anlegen | CMX | HTTPS-Seite „Bald online“, Header `Strict-Transport-Security` (`curl -sI https://astro.test.example.ch` auf dem Mac) |
| 8 | WordPress-Instanz `wp.test.example.ch` anlegen | CMX | fertig installiertes WordPress auf der Temp-Domain per HTTPS, Zugangsdaten im Tresor der Instanz; `/wp-admin/install.php` antwortet mit 403 |
| 9 | Isolation: `sudo docker exec cmx-wp-wp_test_example_ch getent hosts cmx-caddy cmx-wp-<andere>` und DB-Zugriff mit dem Instanz-Benutzer auf eine fremde DB | VPS | andere Instanz nicht erreichbar, fremde DB verweigert, DB-Root unbekannt |
| 10 | Deploy: zwei Releases nacheinander ausliefern; dabei auf dem Mac `while true; do curl -so /dev/null -w '%{http_code}\n' https://astro.test.example.ch; sleep 0.2; done` | Mac + CMX | durchgehend 200 |
| 11 | Rollback | CMX | vorheriges Release aktiv, weiterhin 200 |
| 12 | Überwachung | Beszel, Wazuh, PatchMon, Termix | Server erscheint mit Namen „test.example.ch · Hosting“ (Uptime Kuma und Beszel-Eintrag siehe „Offen“) |
| 13 | „Vom Server entfernen“ (Domain eingeben) | CMX | `ls /srv/cmx/backups/wp.test.example.ch/` (VPS) zeigt die Sicherung; Site, Container, DB weg |
| 14 | Setup-Protokoll | CMX → Business → Dateien | Datei „Setup-Protokoll …“ dem Server zugeordnet, ohne Kennwort |

## 8. DNS-Prüfung (zuständiger Nameserver, nur IPv4)

Ein normaler Resolver liefert nach einer DNS-Änderung bis zum Ablauf der TTL den alten Stand aus seinem Cache.
Deshalb fragt `cmx-dns-check` die **zuständigen (autoritativen) Nameserver** der Domain direkt. Die haben keinen
Cache. Geprüft wird nur der A-Eintrag (IPv4); AAAA wird nicht geprüft.

```bash
# [VPS]
cmx-dns-check kunde.ch 203.0.113.10
cmx-dns-check one.kunde.ch 203.0.113.10 --json
```

Ablauf:

1. Zone suchen: von der Domain schrittweise nach oben, bis NS-Einträge da sind (`one.kunde.ch` → `kunde.ch`).
   Gegenprobe der Nameserver mit `dig +trace` (Delegation ab den Root-Servern, ohne Cache); weichen sie ab, gilt
   die Delegation.
2. Jeden zuständigen Nameserver einzeln ohne Rekursion fragen (`dig +norecurse A <domain> @<ns>`); CNAME-Ketten
   werden bis zum Ziel verfolgt (auch in andere Zonen).
3. Ergebnis (Exit-Code in Klammern):
   - `ok` (0): alle zuständigen Nameserver liefern genau die erwartete IP
   - `teilweise` (2): nur ein Teil (Änderung läuft noch durch die Nameserver)
   - `falsch` (3): keiner liefert sie; die gefundenen IPs stehen in der Ausgabe
   - `fehlt` (4): kein A-Eintrag
4. Nur zur Info: Antwort und Rest-TTL von 9.9.9.9, 1.1.1.1 und 8.8.8.8 (wie lange diese den alten Stand noch haben).

Vor jeder Prüfung leert das Skript den lokalen Cache (`resolvectl flush-caches`). Das Bootstrap-Skript (Schritt
„Netzwerk“) setzt 9.9.9.9 als System-Resolver mit 1.1.1.1 als Ausweich, schaltet IPv6 ab
(`/etc/sysctl.d/90-cmx-ipv4-only.conf`) und installiert `dnsutils`.

**In `cmx-instance create`:**

1. Alle Namen (Domain und Aliase) mit `cmx-dns-check` prüfen. `falsch` oder `fehlt`: Abbruch mit Meldung, welche
   IP gefunden und welche erwartet wurde. `teilweise`: bis 10 Minuten warten, alle 30 Sekunden neu prüfen.
2. Nach `ok` 60 Sekunden warten (`CMX_DNS_SETTLE` in `/srv/cmx/bin/versions.env`), weil Let's Encrypt über eigene
   Resolver prüft, die noch den alten Stand haben können.
3. Zuerst ein Zertifikat von **Let's Encrypt Staging** holen (kein Rate-Limit), danach das echte. Schlägt die
   Validierung fehl: neuer Versuch nach 2, 5 und 10 Minuten.
4. Klappt es nicht: Die Caddy-Site wird wieder entfernt, die Instanz steht auf **„Wartet auf DNS“**
   (`/srv/cmx/<typ>/<domain>/.state`). In CMX heisst der Knopf dann „Erneut prüfen“; er startet `create` neu
   (idempotent). Hat die Domain schon ein gültiges echtes Zertifikat, entfallen Wartezeit und Staging.

Testbetrieb nur mit Staging: in `/srv/cmx/bin/versions.env` `CMX_ACME_STAGING_ONLY=1` setzen [VPS]; dann bleibt das
Staging-Zertifikat aktiv (Browser warnen, das ist gewollt).

Einzeln prüfen, ohne etwas zu ändern:

```bash
# [VPS]
sudo cmx-instance dns kunde.ch --aliases www.kunde.ch
```

**In CMX** (Instanz-Editor, Karte „Auf dem Server“): Zeile „DNS“ mit LED (grün `ok`, orange `teilweise`, rot
`falsch`/`fehlt`) und Knopf „DNS prüfen“. „Details“ zeigt die zuständigen Nameserver mit ihrer Antwort und darunter
die öffentlichen Resolver mit Rest-TTL. Liegt die TTL über 300 Sekunden, steht dort: „Deine TTL ist hoch. Setz sie
vor einem Umzug auf 300 Sekunden, dann geht es schneller.“

### Abnahme DNS (auf dem Test-VPS)

| # | Schritt | Wo | Erwartung |
|---|---------|----|-----------|
| D1 | Domain zeigt auf den Server, `cmx-instance create` | CMX | DNS `ok`, Zertifikat ausgestellt (zuerst Staging, dann echt) |
| D2 | A-Record frisch ändern, öffentliche Resolver haben noch die alte IP | VPS: `cmx-dns-check` | trotzdem `ok` (zuständiger Nameserver) |
| D3 | Domain zeigt auf eine fremde IP | CMX | `falsch` mit gefundener IP, keine Zertifikatsanfrage |
| D4 | Domain ohne A-Eintrag | CMX | `fehlt` |
| D5 | Subdomain `one.kunde.ch` und ein CNAME | VPS: `cmx-dns-check` | korrekt aufgelöst |
| D6 | Port 80/443 kurz in der ufw sperren, dann wieder öffnen | VPS | Validierung schlägt fehl, Wiederholung nach 2 Minuten klappt |
| D7 | `CMX_ACME_STAGING_ONLY=1`, Instanz anlegen | VPS | Zertifikat von „(STAGING) …“ |
