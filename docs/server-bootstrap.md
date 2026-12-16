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
   Pflicht). Im Dialog „Server vorbereiten“: IPv6 (optional), Benutzer (meist `root`), Kennwort, SSH-Public-Keys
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
- **Zugang**: `cloudmeister` mit sudo, ufw nur 22/80/443, fail2ban für SSH, sshd-Härtung erst nach dem Aussperr-Test.
- **Grundeinrichtung**: nur Sicherheitsupdates automatisch (`unattended-upgrades`), Zeitzone Europe/Zurich,
  Hostname, 2 GB Swap falls keiner da ist, Docker mit Compose. Podman ist vorbereitet: CMX spricht nur über
  `cmx-instance`; die Laufzeit steht in `state.json` (`runtime.engine`).
- **Verzeichnisse**: `/srv/cmx/{proxy,proxy/sites,astro,wordpress,db,backups,bin,state.json}`; je Instanz
  `astro/<domain>/releases`, `astro/<domain>/current`, `wordpress/<domain>`.
- **Caddy** (`caddy:2.10-alpine`) als Container, einziger Dienst nach aussen, automatisches HTTPS mit Redirect,
  Sicherheits-Header (`import cmx_headers`), liest `sites/*.caddy`, Reload ohne Unterbruch (`caddy reload`).
- **Astro**: statisch über Caddy, `/srv/cmx/astro` read-only gemountet, 5 Releases für den Rollback, Umschalten per
  atomarem Symlink.
- **WordPress**: gemeinsame MariaDB (`mariadb:11.4`) nur im internen Netz `cmx-db`, Root-Kennwort in
  `/srv/cmx/db/.env` (600). Image `cmx/wordpress:<WP>-php<PHP>` mit PHP-FPM und WP-CLI, Versionen zentral oben im
  Skript (`versions.env`). Es wird noch keine Instanz angelegt.
- **Isolation**: je WordPress-Instanz eigener Container, eigenes internes Netz `cmx-wp-<slug>` (nur Caddy hängt
  zusätzlich daran), eigene DB mit eigenem Benutzer, `cpus: 1.0`, `mem_limit: 768m`, `pids_limit`,
  `no-new-privileges`. Kein Zugriff auf andere Instanzen, Astro oder das DB-Root.
- **Überwachung**: Beszel-, Wazuh- und PatchMon-Agent, wenn CMX die Werte hat (siehe 6). Termix-Verbindung legt CMX
  im Ordner der Domain an (Name „Domain · Typ“).
- **Backup**: `cmx-backup --all` täglich 03:17 nach `/srv/cmx/backups/<domain>/`, 14 Stände je Instanz.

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
sudo cmx-instance status
```

```bash
sudo cmx-instance backup blog.kunde.ch
```

```bash
sudo cmx-instance remove blog.kunde.ch --confirm
```

```bash
sudo cmx-instance wp blog.kunde.ch -- plugin list
```

`create` prüft vorher, ob Domain und Aliase per DNS (A/AAAA) auf diesen Server zeigen. `remove` macht vorher ein
Backup und bricht ohne Backup ab. Das Skript selbst nur bei Bedarf von Hand:

```bash
sudo bash /tmp/cmx-hosting/cmx-host-bootstrap.sh --state
```

## 5. Bedienung in CMX One

- **Modul Server** → Server öffnen → Karte „Hosting“ → „Server vorbereiten“. Nur die Administration.
- **Modul Instanzen**: Typ aus der Nachschlagetabelle „Instanztypen“. Bei Astro oder WordPress zeigt die
  Server-Auswahl nur Server mit Status „Bereit“, die den Typ in den capabilities haben. Speichern, dann in der Karte
  „Auf dem Server“ → „Auf Server anlegen“ (Live-Fortschritt). Dort auch „Rollback“ (Astro) und
  „Vom Server entfernen“ (Domain zur Bestätigung eingeben, mit Backup).
- **Astro ausliefern**: Push → Forgejo-Build auf dem CMX-Server → CMX holt das Artefakt (`.tar.zst` aus der
  Forgejo-Registry, nur lesendes Paket-Token in einer Datei mit Rechten 600) → `cmx-instance deploy`.
- **MCP** (KI-Zugang): `prepare_server` (nur Fortsetzen, kein Kennwort), `server_hosting_status`,
  `create_instance_on_server`, `deploy_instance`, `rollback_instance`, `instance_hosting_status`,
  `request_instance_removal`. Entfernen kann die KI nur anfragen; ein Mensch bestätigt in CMX One.

## 6. Einrichtung auf dem CMX-Server

1. **[Mac]** Plugin-Version 2.4.0 ausrollen (wie bisher `deploy/cmx.sh termix-setup` bzw. Plugin-Update in Termix).
2. **[CMX]** Optional die Agenten-Werte in der `.env` von CMX setzen (nur diese Namen werden übertragen, als Datei
   mit Rechten 600, nach dem Lauf gelöscht):
   `CMX_HOSTING_BESZEL_KEY(_FILE)`, `CMX_HOSTING_WAZUH_MANAGER`, `CMX_HOSTING_PATCHMON_URL`,
   `CMX_HOSTING_PATCHMON_API_ID`, `CMX_HOSTING_PATCHMON_API_KEY(_FILE)`.
3. **[CMX]** Migration `0090_hosting_bootstrap.sql` läuft beim Start von CMX automatisch.

Offen: Die Uptime-Kuma-Gruppe und den Beszel-Eintrag (Hub-Seite) legt CMX noch nicht selbst an. Die angebundenen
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
| 8 | WordPress-Instanz `wp.test.example.ch` anlegen | CMX | WordPress-Installationsseite per HTTPS |
| 9 | Isolation: `sudo docker exec cmx-wp-wp_test_example_ch getent hosts cmx-caddy cmx-wp-<andere>` und DB-Zugriff mit dem Instanz-Benutzer auf eine fremde DB | VPS | andere Instanz nicht erreichbar, fremde DB verweigert, DB-Root unbekannt |
| 10 | Deploy: zwei Releases nacheinander ausliefern; dabei auf dem Mac `while true; do curl -so /dev/null -w '%{http_code}\n' https://astro.test.example.ch; sleep 0.2; done` | Mac + CMX | durchgehend 200 |
| 11 | Rollback | CMX | vorheriges Release aktiv, weiterhin 200 |
| 12 | Überwachung | Beszel, Wazuh, PatchMon, Termix | Server erscheint mit Namen „test.example.ch · Hosting“ (Uptime Kuma und Beszel-Eintrag siehe „Offen“) |
| 13 | „Vom Server entfernen“ (Domain eingeben) | CMX | `ls /srv/cmx/backups/wp.test.example.ch/` (VPS) zeigt die Sicherung; Site, Container, DB weg |
| 14 | Setup-Protokoll | CMX → Business → Dateien | Datei „Setup-Protokoll …“ dem Server zugeordnet, ohne Kennwort |
