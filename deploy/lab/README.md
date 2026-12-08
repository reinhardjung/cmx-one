# Testlabor (nur lokal, Mac mit OrbStack)

Echte Gegenstellen für die Einzelabnahme der Anbindungen, neben dem lokalen Stack. **Nie auf dem VPS verwenden.**

- Einrichten: `bash deploy/lab/lab.sh` (wiederholbar). Erzeugt Zugangsdaten in `deploy/secrets/lab.env`, trägt den
  Labor-Block in `deploy/.env` ein (`CMX_COMPOSE_EXTRA=lab/compose.lab.yaml`, Anbindungen, `CMX_BACKUP_ALLOW_HTTP=1`,
  `CMX_DAV_ALLOW_HTTP=1`), startet den Stack und richtet die Dienste per API ein.
- Prüfen: Dienstprüfungen wie „Prüfen“ unter Verbundene Dienste anstossen und Überwachungswerte lesen
  (`var/befehle/Labor-Pruefung.command`, Ergebnis in `var/lab-pruefung.txt`).
- Einstellungen, die sonst in der Oberfläche gesetzt werden (Backup/Kopia, Kalender- und Adressbuch-Abgleich des
  ersten Administrators, eigenes privates Adressbuch „Testlabor“): `deploy/lab/settings.mjs`, ausgeführt im
  App-Container (`var/befehle/Labor-Anbindungen.command`). `var/befehle/Labor-Rundlauf.command` legt eine Testkarte und
  einen Testtermin direkt in Stalwart an und prüft, ob CMX sie übernimmt.
- Testdaten in CMX: Server „Testlabor“ (Hostname `beszel-agent`) und Instanz „Testlabor CMX One“ (`one.cmx.local`),
  beide mit Notiz „Testlabor … darf gelöscht werden“.

| Dienst | Im Labor | Anbindung in CMX |
|---|---|---|
| Beszel | Hub + Agent, System `cmx-lab`, Lesebenutzer `cmx@cmx.lab` | `http://beszel:8090` |
| Uptime Kuma 1.x | Monitor „Testlabor CMX One“, API-Schlüssel `cmx-one` | `http://uptime-kuma:3001` |
| Frigate | Testbild-Kamera `eingang` (go2rtc), CPU-Erkennung | `http://frigate:5000`, Oberfläche https://frigate.cmx.local |
| ScreenTinker | erstes Konto `admin@cmx.lab`, Token Stufe „write“ | `http://screentinker:3001`, Oberfläche https://display.cmx.local |
| MiroTalk SFU | Medienports 40000–40020 nur 127.0.0.1 | `https://meet.cmx.local` (App vertraut der OrbStack-CA) |
| Stalwart v0.13.4 | Domain `cmx.lab`, Konto `reinhard@cmx.lab`, davor Caddy für https | CalDAV/CardDAV `https://mail.cmx.local/dav/…` (`deploy/lab/settings.mjs`) |
| S3 (SeaweedFS) | Bucket `cmx-backup`, Schlüssel `cmxlab` | für Kopia: Endpunkt `http://s3:8333` |
| RustDesk | `CMX_RUSTDESK=1`, Ports nur 127.0.0.1 | `remote.cmx.local` |

Stalwart ist auf v0.13.4 festgelegt: ab 1.0 startet es im Einrichtungsassistenten ohne klassische Verwaltungs-API.
MinIO-Abbilder gibt es nicht mehr öffentlich, daher SeaweedFS.

Entfernen: Labor-Block aus `deploy/.env` löschen (`CMX_COMPOSE_EXTRA`, `LAB_*`, Anbindungs-Variablen), `deploy/cmx.sh up`,
dann `docker compose -p cmx-one rm` der Labor-Dienste und die Volumes `cmx-one_lab_*`.
