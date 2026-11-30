# CMX One Next – Betrieb (Phase 7)

Drei Container über Docker Compose: **db** (PostgreSQL 16), **app** (Node-Server: API, Anmeldung über Pocket ID,
Migrationen beim Start) und **web** (Caddy: statisches Frontend, leitet `/api` und `/auth` an die App).
Gebaut wird aus diesem Repository (`deploy/Dockerfile`), direkt auf dem Server.

## Erstinstallation

```sh
git clone git@gitlab.com:cmx-one/base.git /opt/cmx-one && cd /opt/cmx-one
deploy/cmx.sh init        # Secrets in deploy/secrets/, deploy/.env aus Vorlage
$EDITOR deploy/.env       # Adresse, Pocket ID (Issuer, Client-ID), Proxy-Modus
deploy/cmx.sh up          # bauen, Migrationen, starten
deploy/cmx.sh status
```

Pocket-ID-Client: Redirect-URI `<CMX_PUBLIC_ORIGIN>/auth/callback`, Back-Channel-Logout
`<CMX_PUBLIC_ORIGIN>/auth/backchannel-logout`, Abmelde-Weiterleitung `<CMX_PUBLIC_ORIGIN>/`.
Zugang nur mit einer der Gruppen `cmx_admin`, `cmx_member`, `cmx_readonly`.

**`deploy/secrets/instance_key` zusätzlich ausserhalb des Servers sichern.** Ohne ihn sind Tresor und
Zugangsdaten nicht mehr lesbar, auch nicht aus einer Sicherung.

## Proxy-Modus

- **Hinter bestehendem Reverse Proxy** (Standard): `CMX_SITE_ADDRESS=:80`, Web lauscht auf
  `127.0.0.1:${CMX_HTTP_PORT}`; der Proxy leitet die Domain dorthin und setzt `X-Forwarded-*`.
- **Caddy macht TLS selbst**: `CMX_TLS=1`, `CMX_SITE_ADDRESS=<domain>`; Ports 80/443 müssen frei sein.

## Aktualisieren

```sh
cd /opt/cmx-one && deploy/cmx.sh backup && git pull && deploy/cmx.sh up
```

Migrationen laufen beim Start vorwärts und idempotent. Rückweg: vorherigen Commit auschecken, `up`,
bei Schemaänderungen die Sicherung von vorher mit `restore` zurückspielen.

## Sicherung

`deploy/cmx.sh backup` schreibt `backups/cmx-<zeit>.tar.gz` (pg_dump + Dateiablage + Version) und löscht
Sicherungen älter als `CMX_BACKUP_KEEP_DAYS`. Täglich per Cron, z. B.:

```
15 2 * * * /opt/cmx-one/deploy/cmx.sh backup >> /var/log/cmx-backup.log 2>&1
```

`deploy/cmx.sh restore <datei>` spielt Datenbank und Dateiablage zurück (Rückfrage). Geprüft im Kreis
(Datensatz und Datei löschen → zurückspielen → identisch). Kopia (verschlüsselt, extern) folgt als
Integration in Phase 6.
