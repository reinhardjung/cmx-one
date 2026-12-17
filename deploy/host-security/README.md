# Zielserver für Host-Sicherheit (7.4)

CMX One liest den Sicherheitsstatus über den CMX-Zugang nur lesend und wendet WAF/GeoBlocking je Instanz-Domain erst
nach Freigabe an. Dafür braucht der Server ein festes Layout. Der Benutzer ist der SSH-Benutzer des Servers in CMX.

## 1. Caddy mit Coraza und GeoIP

Caddy mit den Modulen [coraza-caddy](https://github.com/corazawaf/coraza-caddy) (OWASP CRS eingebaut) und
[caddy-maxmind-geolocation](https://github.com/porech/caddy-maxmind-geolocation), z. B.:

```sh
xcaddy build --with github.com/corazawaf/coraza-caddy/v2 --with github.com/porech/caddy-maxmind-geolocation
```

Im Caddyfile (`/etc/caddy/Caddyfile`) global die Reihenfolge festlegen und je Site das CMX-Snippet einbinden:

```caddyfile
{
	order coraza_waf first
}

shop.example.ch {
	import /etc/caddy/cmx/shop.example.ch.caddy
	reverse_proxy 127.0.0.1:8080
}
```

Die Datei `/etc/caddy/cmx/<domain>.caddy` erzeugt CMX beim Anwenden (vorher eine leere Datei anlegen, damit Caddy
startet: `touch /etc/caddy/cmx/shop.example.ch.caddy`). Angewendet wird mit `caddy reload` über die lokale
Admin-Schnittstelle; lehnt Caddy die neue Konfiguration ab, stellt CMX die vorherige Datei wieder her.

## 2. Layout, Rechte, GeoIP

```sh
sh setup-host.sh deploy            # ohne Host-Reparatur
sh setup-host.sh deploy --docker   # mit Host-Reparatur (Docker-Gruppe = faktisch root)
```

- `/etc/caddy/cmx` (Snippets) und `/etc/caddy/cmx/geoip/country.mmdb` (DB-IP Lite, monatlich per Cron)
- Modul „Websites“: `/etc/caddy/cmx/sites` (Caddy-Site je Website) und `/srv/cmx-sites` (Releases statischer Websites),
  `loginctl enable-linger` für die Podman-Dienste von Websites mit Server
- Coraza-Protokolle `/var/log/caddy/cmx-coraza-<domain>.log` (für den Benutzer lesbar)
- `/etc/sudoers.d/cmx-one`: nur lesende Befehle (CrowdSec-Entscheidungen und -Bouncer, ufw/nft-Status,
  Wazuh-Status und -Konfiguration). Ohne diese Regeln zeigt CMX „Keine Berechtigung (sudo)“.

## 3. Optional

Auf dem eigenen CMX-Server richtet `install.sh` CrowdSec und die Leserechte selbst ein, Reparaturen laufen dort über
den Reparatur-Dienst [`cmx-hostsec.sh`](cmx-hostsec.sh) (siehe deploy/README.md, „Sicherheit des eigenen CMX-Servers“).
Auf anderen Servern:

- CrowdSec mit Bouncer (z. B. Firewall-Bouncer), Wazuh-Agent – CMX zeigt Zustand, Verbindung und Dateiintegrität.
- Host-Reparatur startet nur gestoppte Container nach Freigabe in CMX innerhalb von 5 Minuten und nur, wenn Container-
  und Abbild-ID unverändert sind.

## 4. Websites (Modul „Websites“)

Im Caddyfile einmal auf oberster Ebene die Websites einbinden – CMX schreibt je Website eine eigene Datei:

```caddyfile
import /etc/caddy/cmx/sites/*.caddy
```

- **Statisch:** Build aus der Forgejo-Registry nach `/srv/cmx-sites/<domain>/releases/<commit>`, Symlink `current`,
  die 5 neuesten Releases bleiben (Zurücksetzen ohne neuen Download). Braucht `curl` und `tar`.
- **Mit Server:** Abbild aus der Forgejo-Registry, rootless Podman per Quadlet
  (`~/.config/containers/systemd/cmx-site-<id>.container`) unter dem SSH-Benutzer, nur auf `127.0.0.1:<Port>`,
  Variablen und Geheimnisse in `~/.config/cmx-sites/cmx-site-<id>.env` (Rechte 600), Gesundheitsprüfung mit Rücknahme.
  Braucht Podman ≥ 4.4 und systemd im Benutzerkontext.
- Jede Website importiert das WAF/GeoBlocking-Snippet ihrer Haupt-Domain; ohne Richtlinie bleibt es leer.
- Das nur lesende Paket-Token (`CMX_FORGEJO_DEPLOY_TOKEN`) steht nie in einem Programmaufruf (curl-Konfigurationsdatei,
  `podman login --password-stdin`), wohl aber kurz im Befehl der SSH-Sitzung. Auf Servern mit mehreren
  Benutzern `/proc` mit `hidepid=invisible` einhängen.
