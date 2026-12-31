# CMX One Next – Betrieb (Phase 7)

Drei Container über Docker Compose: **db** (PostgreSQL 16), **app** (Node-Server: API, Anmeldung über Pocket ID,
Migrationen beim Start) und **web** (Caddy: statisches Frontend, leitet `/api` und `/auth` an die App).
Gebaut wird aus diesem Repository (`deploy/Dockerfile`), direkt auf dem Server.

## Installation mit einem Befehl (frischer VPS)

Ubuntu 22.04/24.04 oder Debian 12, amd64, mindestens 2 GB RAM (empfohlen 4 GB). Vorher zwei DNS-A-Einträge auf den
Server legen: App (z. B. `one.beispiel.ch`) und Anmeldung (z. B. `login.beispiel.ch`). Dann als root:

```sh
curl -fsSL https://raw.githubusercontent.com/reinhardjung/cmx-one/main/install.sh | sudo bash
```

**Zuerst alle Fragen, danach ohne Eingabe bis zum Ende:** `install.sh` prüft System und Ports und fragt dann alles ab:
Pakete und Grösse der lokalen KI (siehe [Pakete](#pakete)), Hostname, Zeitzone (`y` = Zürich), Benutzername (Vorgabe `cloudmeister`), öffentlicher SSH-Schlüssel, Hauptdomain (mit
sofortiger DNS-Prüfung aller Adressen), Administratorkonto, Adressschema, Betreiber-Schlüssel und Notzugang. Ungültige
Antworten fragt es gleich nochmals. Letzter Handgriff ist die Probe-Anmeldung: in einem **zweiten** Terminal per Schlüssel
anmelden. Das Skript erkennt sie im SSH-Protokoll (Fingerabdruck des eingegebenen Schlüssels). Das geht nicht später, weil
die Installation als Erstes root-, Passwort- und alle anderen SSH-Anmeldungen sperrt
(`/etc/ssh/sshd_config.d/00-cmx-bootstrap.conf`, `AllowUsers`) sowie die Passwörter von root und ubuntu. Klappt die
Anmeldung nicht, wird nichts gesperrt (`n` = anderen Schlüssel eingeben, `q` = abbrechen, nach 15 Minuten Abbruch). Den
Namen der Schlüsseldatei muss niemand kennen: Bleibt die Frage leer, sucht der angezeigte Anmeldebefehl die passende Datei
in `~/.ssh` selbst. Nach der Zusammenfassung («Jetzt installieren», «Angaben ändern», «Abbrechen») kommt keine Frage mehr.
Die Angaben liegen bis zum Schluss in `/root/.cmx-install-angaben`; bricht etwas ab, macht `sudo cmx-install` damit weiter.
Zugang überspringen: `CMX_SKIP_BOOTSTRAP=1`.

Danach härtet es den Server (automatische Sicherheitsupdates, Firewall mit SSH/80/443, SSH nur mit Schlüssel, Swap bei wenig
RAM), installiert Docker aus der offiziellen Quelle, holt `deploy/` der neuesten Version nach `/opt/cmx-one` und startet CMX
One im Release-Betrieb mit Pocket ID und TLS durch Caddy. Das Konto des ersten Administrators legt es an, bevor die Anmeldung
aus dem Internet erreichbar ist (sonst könnte jeder, der die Einrichtungsseite findet, Administrator werden). Es folgen die
Zusatzdienste, die tägliche Sicherung (`/etc/cron.d/cmx-one`) und die Schlussprüfung (`cmx.sh doctor`). Scheitert ein
einzelner Teil, läuft der Rest weiter; was offen ist, steht am Schluss. Dort stehen auch der Instanzschlüssel zum Sichern und
ein einmaliger Anmeldelink für den Passkey (eine Stunde gültig, `n` = neuer Link).

Unter 8 GB RAM oder 60 GB freiem Speicher bricht das Skript ab (`RAM_MIN`, `DISK_MIN` oben in `install.sh`). Geprüft werden
nur die Adressen der gewählten Pakete (`pakete_setzen`).

### Pakete

Der Kern ist immer dabei (Anmeldung, Sicherung, Updates, Kontakte, Dateien, Tresor, VPN, lokale KI), alles andere ist wählbar:

| Paket | Inhalt | Dienste | RAM grosse / kleine KI | Kerne | frei |
|---|---|---|---|---|---|
| Business | Artikel, Belege, Verträge, Zahlungen | – | 12 / 8 GB | 4 | 60 GB |
| Mail | Eigener Mailserver mit Webmail | Stalwart, Bulwark | 16 / 12 GB | 4 | 100 GB |
| Shop | Online-Shop (nimmt Business mit) | Shop | 12 / 8 GB | 4 | 60 GB |
| Web | Websites, Formulare, Newsletter, Besucherstatistik, Server | Forgejo, Runner, Formulare, Listmonk, Umami, Termix | 12 / 8 GB | 4 | 60 GB |
| Team | Projekte, Zeiterfassung, Meetings, Fernwartung, Tickets | MiroTalk, RustDesk, Hilfeseite | 16 / 12 GB | 4 | 100 GB |
| Display | Bildschirme, Kameras | Bildschirme, Frigate | 16 / 12 GB | 4 | 100 GB |
| Guard | Überwachung, Alarme, Scans, Server, Tickets | Wazuh, PatchMon, FleetDM, Beszel, Uptime Kuma, Termix, Hilfeseite | 24 / 16 GB | 6 | 200 GB |

Es gilt der höchste Wert der gewählten Pakete (Schätzung, nicht gemessen). Ist der Server zu klein, sagt es das Skript und
lässt mit «Trotzdem weiter» installieren. Vorgewählt ist Alles mit der grossen KI.

`.env`: `CMX_PACKAGES="kern business shop"` (leer = alles, so auch bei jeder älteren Installation) und `CMX_KI=gross|klein`
(leer = nach Arbeitsspeicher). Umschalten später in CMX One unter **System → Pakete** oder mit
`sudo deploy/cmx.sh pakete business,shop gross`: Der Server prüft zuerst die Adressen neuer Dienste, sichert mit den
bisherigen Paketen, hält abgewählte Dienste an (Container weg, Volumes und Secrets bleiben) und richtet neue ein. Die Sicherung
enthält von ausgeschalteten Diensten den letzten Stand. Updates tragen abgewählte Dienste nicht wieder ein. Die Agenten von
Guard auf anderen Servern entfernt das Ausschalten nicht. Die Liste steht dreimal (`install.sh`, `services/pakete.sh`,
`packages/contracts/src/packages.ts`); `tests/unit/pakete.test.ts` vergleicht sie.

Ohne Rückfragen: `CMX_BASE_DOMAIN=beispiel.ch CMX_YES=1 bash install.sh` (optional `CMX_PACKAGES`, `CMX_KI`, `CMX_VERSION`, `CMX_DIR`,
`CMX_OPERATOR_EMAIL`, `CMX_MAIL_ADDRESS_SCHEME`, `CMX_RECOVERY_RECIPIENTS`, `CMX_NOTZUGANG_IPS`). Dann das Konto sofort unter
`https://login…/signup/setup` anlegen und `deploy/cmx.sh pocket-setup` ausführen. Passkey verloren: auf dem Server
`sudo docker exec cmx-one-pocket-id-1 /app/pocket-id one-time-access-token <benutzername>` gibt einen neuen Link aus.
Nach einer neuen Pocket-ID-Version prüft `node scripts/check-pocketid-setup.mjs` (Docker, auch in der CI) den Ablauf am echten
Abbild. Erneut ausführbar; vorhandene `.env` und Secrets bleiben. Die Adressen sind fest: `one.<Hauptdomain>` (App),
`login.<Hauptdomain>` (Anmeldung), `<dienst>.<Hauptdomain>` (Zusatzdienste); DNS am einfachsten `*.<Hauptdomain>` auf den
Server.

## Zusatzdienste (deploy/services, Kundenstandard)

Jede Installation bekommt dieselben Dienste unter `<dienst>.<Basisdomain>` (DNS am einfachsten als `*.<Basisdomain>`),
der eigene Server ist jeweils eingebunden und alle Dienste werden in Uptime Kuma überwacht. `install.sh` richtet sie nach
dem ersten Administrator ein; sonst als root aus `deploy/`: `services/setup.sh` (wiederholbar, Secrets nur unter
`deploy/secrets/`, nie ausgegeben). Auswahl über `CMX_SERVICES` in `deploy/.env`.

Ablauf und Robustheit von `services/setup.sh`:

- **Vorabprüfung:** RAM (≥ 8 GB), freier Speicher (≥ 20 GB), CPU (≥ 4 Kerne), Docker, Auflösung des Hostnamens.
  Ist der Hostname nicht auflösbar, zeigt das Skript die Zeile für `/etc/hosts`. Es trägt sie nur nach Bestätigung
  ein und legt dann eine Sicherung daneben. Der Server arbeitet nur mit IPv4
  (`/etc/sysctl.d/90-cmx-ipv4-only.conf`, `services/ipv4-only.sh`). Geprüft wird
  jeder Anschluss mit Standardroute, auch bei `cmx.sh update` und alle 5 Minuten mit `update-watch`: Nach einem Neustart kann
  die Netzwerkeinstellung des Anbieters IPv6 dort wieder einschalten (24.12.2026); ohne IPv4-Standardroute bleibt IPv6 an.
- **Abbilder vor dem Start laden** (`./cmx.sh pull-images`): drei gleichzeitig, je Abbild bis zu 5 Versuche mit
  wachsender Pause. Fehlt danach ein Abbild, wird nur der betroffene Dienst in diesem Lauf übersprungen
  (`deploy/.cmx-missing-images`). Fehlt ein Abbild der Grundinstallation, bricht das Skript ab.
- **Warteschleifen mit Zeitlimit:** `CMX_WAIT_TIMEOUT` (Standard 120 s), `CMX_WAIT_TIMEOUT_WAZUH` (600 s),
  `CMX_CURL_TIMEOUT` (10 s je Aufruf). Vorher wird geprüft, ob der Container existiert und läuft. Bei einem Abbruch
  gibt das Skript den Dienst, den Containerstatus und die letzten Logzeilen aus (Zeilen mit Geheimnissen ausgeblendet).
- **Zusammenfassung** am Ende: OK, übersprungen, Fehler oder abgewählt je Dienst. Exit 1, wenn etwas fehlt.
- **Optionale Dienste abwählen:** `CMX_SERVICES_OFF="video fleet display meet"` in `deploy/.env`. Das wirkt nur bei
  Diensten, die noch keinen Container haben; bestehende Installationen verlieren also keinen Dienst.
- **Ersteinrichtung nur von CMX:** Die Wege, über die sich der erste Administrator anlegen lässt, sind bei PatchMon, FleetDM
  und NetBird von aussen gesperrt (404 in `site.caddy`); die Einrichtung ruft sie im internen Netz auf.
- `./cmx.sh doctor` zeigt je Dienst „nicht eingerichtet“, „Abbild fehlt“, „gestoppt“, „ungesund“ oder ✓, jeweils mit
  dem passenden Befehl.

| Dienst | Adresse | Anmeldung | eigener Server |
|---|---|---|---|
| Schranke (oauth2-proxy) | – | Pocket ID, Gruppe `cmx_admin` oder die Tool-Gruppe der Site (Regel 97, E-Mail darf unverifiziert sein, Zugang regelt die Gruppe) | – |
| Uptime Kuma | `uptime.` | Schranke (eigene Kuma-Anmeldung abgeschaltet) | Monitore aller Dienste in der Gruppe `<Basisdomain>` |
| Beszel | `beszel.` | Schranke, Admin per vertrautem Kopf; Spalte „System“ breit (CSS über Caddy) | Agent (Socket), Name `<Basisdomain> · ONE` |
| PatchMon | `patch.` | Pocket ID direkt (OIDC, `cmx_admin` = Super-Admin), `/login` leitet sofort weiter (`/login?local=1` = Formular) | Agent per Auto-Enrollment, Host-Gruppe `<Basisdomain>` |
| Wazuh 5.0 | `secure.` | Schranke, danach automatisch als `admin` (Basic-Kopf aus `secrets/wazuh5/web.env`) | Agent 5.0 (Paket, gehalten), Agent-Gruppe `<Basisdomain>`; Anmeldung nur mit Token (`wazuh-manager-authd --create-enrollment-token`), Port 1517 (1514 nur für alte 4.x-Agenten) |
| MiroTalk SFU | `meet.` | Einladungslink aus CMX, Räume eröffnen nur CMX-Benutzer (Regel 98); Deutsch, Startseite im CMX-Look mit Verweis auf CMX; Verlassen beendet die Konferenz in CMX | – (Medien 40000–40100 UDP/TCP) |
| Frigate | `video.` | Schranke | – (Kameras in der Oberfläche) |
| Stalwart 0.13 | `mail.` | eigenes Konto (`secrets/stalwart_admin_password`) | – (Zertifikat von Caddy, Ports 25/465/587/993/4190); Basisdomain mit DKIM und erstes Postfach `<Admin>@<Basisdomain>` (+ postmaster@, abuse@) automatisch, DNS-Vorgaben in `secrets/mail-dns-<Domain>.txt` |
| FleetDM 4.89 | `fleet.` | Schranke über `/cmx-sso` (Sitzung des Administrators, täglich erneuert: `cmx-fleet-token.timer`); Formular `/login?local=1`. CMX liest die Geräte pro Kunde mit dem API-Benutzer `cmx-reader` (observer, Token in `secrets/fleet_api_token`, angelegt von `services/fleet/reader.sh` bei Einrichtung, `cmx.sh up` und Update) | fleetd (Paket aus `fleetctl package`) |
| RustDesk | `remote.` | folgt | – |
| Forgejo 15 LTS (`git`) | `git.` | Pocket ID direkt (OIDC-Client `cmx-git`, ohne PKCE): `cmx_admin` = Forgejo-Admin, Kunden in Gruppe `cmx_git` (Konto entsteht beim ersten Anmelden); Notfall `cmx-admin` (`secrets/forgejo_admin_password`, im Tresor) | – (Kunden-Repos; Website-Repos von CMX in `cmx-websites`, Vorlage `cmx/astro-starter`, Registry; Tokens in `secrets/forgejo_*`; täglich gesichert) |
| Forgejo-Runner (`gitrunner`) | – | Standard, wo Forgejo läuft (Neuinstallation und Update richten ihn ein, `services/gitrunner/setup.sh`; abschalten mit `CMX_NO_RUNNER=1`); nur für die Organisation `cmx-websites` registriert | Docker in Docker, Builds nie mit Host-Socket; Kunden-Repos bekommen keine Builds |
| Online-Shop (`shop`) | `shop.` | Standard (Neuinstallation und Update richten ihn ein; abschalten mit `CMX_NO_SHOP=1`); Shop-Kunden mit eigener Registrierung (E-Mail-Bestätigung); kein eigener Container, das Schaufenster kommt aus dem CMX-Frontend, nur `/api/v1/shop/*` geht an die App | – (Freischaltung in CMX unter Einstellungen → Online-Shop; Payrexx-Webhook dort angezeigt) |
| Hilfeseite (`help`) | `help.` | Standard (Neuinstallation und Update richten sie ein; abschalten mit `CMX_NO_HELP=1`); öffentlich, ohne Anmeldung; zeigt mit dem Logo der Hauptdomain (Regel 120) die Anleitungen aus CMX (Tickets → Wissen, „Für Kunden sichtbar“); kein eigener Container, nur lesende `/api/v1/help/*` gehen an die App | – |
| Visitenkarten (`karte`) | `karte.` | Standard (Neuinstallation und Update richten sie ein; abschalten mit `CMX_NO_KARTE=1`); öffentlich, ohne Anmeldung, auch bei aktiver NetBird-Sperre; zeigt nur eingeschaltete Karten der Benutzer (Kachel „Visitenkarte“ am eigenen Kontakt, Regel 116); Hauptadresse ist seit 27.12.2026 `/user/<Anzeigename>` auf der CMX-Adresse selbst (`deploy/Caddyfile`), `karte.` gilt weiter; kein eigener Container, nur vier lesende Wege unter `/api/v1/card/*` gehen an die App | – |
| Kundenportal (`portal`) | `portal.` | Standard mit dem Paket Business (Neuinstallation und Update richten es ein; abschalten mit `CMX_NO_PORTAL=1`); öffentlich, auch bei aktiver NetBird-Sperre, Anmeldung nur mit einem Link per E-Mail (nicht Pocket ID); zeigt Kunden ihre verschickten Rechnungen, freigeschaltet je E-Mail-Adresse am Kontakt (Regel 152); kein eigener Container, nur die Seiten des Portals gehen an `/api/v1/portal/*`; Caddy protokolliert dort keine Aufrufe und keine IP-Adressen | – |
| Umami 3.5 (`stats`) | `stats.` | Standard mit dem Paket Web (Neuinstallation und Update richten es ein; abschalten mit `CMX_NO_STATS=1`); öffentlich sind nur `/script.js`, `/klicks.js` und `/api/send` (Zählen, auch bei aktiver NetBird-Sperre, ohne Protokoll), alles andere über die Schranke mit automatischer Anmeldung (Regel 153). CMX fragt mit einem API-Schlüssel ab (`secrets/umami_api_key`) | eigene PostgreSQL 17, in der Sicherung enthalten; `services/stats/bootstrap.sh` |

Alarmregeln: CMX fragt Wazuh 5 jede Minute ab (`cmx-wazuh-alarms.timer`, Wazuh 5 hat keine Integrationen), PatchMon stündlich
(`cmx-patchmon-alarms.timer`); Tickets, E-Mail und SMS nach `docs/ALARMREGELN.md`, PDF im Modul Dateien.

Gruppen: Server heissen überall `<Domain> · <Typ>` (eigener Server `<Basisdomain> · ONE`); die Domain ist die Gruppe in
Uptime Kuma, PatchMon, Wazuh und der Ordner in Termix. Termix-Theme „CMX Blau“ (aus dem CMX-Plugin) ist Standard.
Caddy enthält das Modul `replace-response` (Dockerfile), damit eigenes CSS und Anmelde-Skripte in Beszel, PatchMon,
FleetDM und MiroTalk eingefügt werden.

Weitere Server (Regel 131): CMX richtet auf jedem verwalteten Server mit geprüftem Zugang die Agenten von Beszel, Wazuh,
PatchMon und Fleet selbst ein (`apps/server/src/monitoring/agents.ts`, Skript `deploy/hosting/cmx-agents` über das
Termix-Plugin ab 3.9.0; „Server vorbereiten“ nutzt dasselbe Skript). Die Anmeldedaten schreibt `services/setup.sh` nach
`secrets/*_hosting_*` (Fleet: `services/fleet/hosting.sh`). Der Server braucht Ubuntu oder Debian, root oder sudo ohne Passwort und
Zugriff auf GitHub-Releases, den Wazuh-Paketserver und `updates.fleetdm.com`.

### Linux-PCs von Kunden (Regel 189)

Am Gerät im Inventar gibt es die Karte «Überwachung» (nur Administration, nur mit Wazuh). «PC aufnehmen» zeigt eine Zeile, die einmal
**auf dem PC des Kunden** läuft (Ubuntu, Debian, Linux Mint; gilt 24 Stunden). Vorher braucht es das Einverständnis des Kunden:
Wazuh sieht Anmeldungen, installierte Programme und Änderungen an wichtigen Dateien, aber keine Inhalte von Dokumenten.

- **Port:** Der PC verbindet sich nur ausgehend zu `secure.<Domain>`, TCP 1517, beim Aufnehmen dazu 443. Beim Kunden muss nichts geöffnet
  werden, beim CMX-Server muss TCP 1517 auch in der Anbieter-Firewall offen sein.
- **«Gerät trennen»** (mit Passkey): Der PC verliert innert etwa einer Minute jede Verbindung ausser der zu Wazuh. Das gilt auch nach einem
  Neustart. «Wieder verbinden» hebt es auf. CMX One trennt nie von selbst.
- **Notweg am PC**, wenn CMX One nicht erreichbar ist: `sudo cmx-geraet verbinden`, Zustand: `sudo cmx-geraet stand`.
- **Vor «System → Daten → Löschen»** getrennte PCs zuerst wieder verbinden, danach kennt CMX One sie nicht mehr und es bleibt nur der Notweg.
- **Neue Adresse des CMX-Servers:** Der getrennte PC findet sie selbst (nach rund fünf Minuten), solange `secure.<Domain>` gleich bleibt.
- **Von selbst gesperrt** wird nur eine einzelne Adresse, die sich am PC zehnmal in zehn Minuten falsch anmeldet, für eine Stunde.
- **Server** lassen sich nicht aufnehmen: Das Skript bricht auf Servern von CMX One und auf Geräten ohne Arbeitsoberfläche ab, und Aufträge
  gehen nur an Agenten der Gruppe `cmx-geraete`.
- **Grenzen:** Wer auf dem PC schon Root-Rechte hat, kann die Trennung umgehen. Virtuelle Maschinen mit eigener Netzbrücke auf dem PC sind
  nicht mitgetrennt. Es ersetzt keinen Virenschutz.

Footer-Symbole in CMX: alle Dienste mit gesetztem `CMX_*_HOST` als Link mit Erreichbarkeit (60 s zwischengespeichert).
Pocket-ID-Administratoren kommen bei `pocket-setup` und nächtlich (`cmx-admin-sync.timer`, `deploy/cmx.sh admin-sync`,
Pocket ID startet dafür kurz neu) in die Gruppe `cmx_admin`; entfernt wird niemand.

**Gruppe je Tool (Regel 97):** Für jedes Tool der Fusszeile gibt es in Pocket ID eine Gruppe `cmx_tool_<tool>`
(Liste mit Anzeigenamen in `deploy/tool-groups.txt`). Administratoren (`cmx_admin`) sehen und öffnen alle Tools wie bisher.
Wer nicht Administrator ist, sieht ein Tool in der Fusszeile und kommt hinein, wenn er in Pocket ID unter
Benutzergruppen der Gruppe des Tools zugeordnet ist (zusätzlich zu einer CMX-Gruppe wie `cmx_member`); wirksam ab der
nächsten Anmeldung. Am Server geprüft: Schranke (oauth2-proxy, `allowed_groups` je Site, sonst 403), die eigenen
Pocket-ID-Clients von PatchMon, Listmonk und Termix (erlaubte Gruppen) und NetBird (Tool-Gruppen erreichen im VPN nur
die Weboberflächen des CMX-Servers, Richtlinie „CMX: Tools“, Gruppe `CMX-Tools`; Administratoren alles). MiroTalk hat
keine Anmeldung, dort steuert die Gruppe nur die Fusszeile. Angelegt und erlaubt werden die Gruppen bei
`services/setup.sh`, `termix-setup` und bei `up`/Update (nur wenn sich etwas geändert hat; von Hand:
`sudo ./cmx.sh tool-groups`). Wer in NetBird Administrator ist, kommt aus `secrets/netbird_users.json` (E-Mail-Listen,
erneuert bei Update, `tool-groups` und nächtlich mit `admin-sync`). Hinweis: Beszel, FleetDM, Stalwart, Uptime Kuma, Listmonk,
Wazuh und Frigate kennen nur das Verwaltungskonto – wer die Tool-Gruppe hat, arbeitet dort mit vollen Rechten;
PatchMon gibt Nicht-Administratoren die Rolle „readonly“, Termix ein normales Konto.

## Erstinstallation (manuell, aus dem Quellcode)

```sh
git clone https://github.com/reinhardjung/cmx-one.git /opt/cmx-one && cd /opt/cmx-one
deploy/cmx.sh init        # Secrets in deploy/secrets/, deploy/.env aus Vorlage
$EDITOR deploy/.env       # Adresse, Pocket ID (Issuer, Client-ID), Proxy-Modus
deploy/cmx.sh up          # bauen, Migrationen, starten
deploy/cmx.sh status
```

Pocket-ID-Client: Redirect-URI `<CMX_PUBLIC_ORIGIN>/auth/callback`, Back-Channel-Logout
`<CMX_PUBLIC_ORIGIN>/auth/backchannel-logout`, Abmelde-Weiterleitung `<CMX_PUBLIC_ORIGIN>/`.
Zugang nur mit einer der Gruppen aus `CMX_OIDC_GROUP_ADMIN/MEMBER/READONLY` (Vorgabe `cmx_admin`,
`cmx_member`, `cmx_readonly`; auf bestehende Pocket-ID-Gruppen abbildbar).

**`deploy/secrets/instance_key` zusätzlich ausserhalb des Servers sichern.** Ohne ihn sind Tresor und
Zugangsdaten nicht mehr lesbar, auch nicht aus einer Sicherung.

## Pocket ID im selben Stack (frischer Server)

Ohne vorhandenen Identitätsanbieter: `CMX_POCKETID=1`, `CMX_LOGIN_HOST=login.<domain>`,
`CMX_OIDC_ISSUER=https://login.<domain>`, `CMX_OIDC_CLIENT_ID=cmx-one`.

```sh
deploy/cmx.sh init           # zusätzlich secrets/pocketid_encryption_key
deploy/cmx.sh pocket-setup   # Gruppen cmx_admin/cmx_member/cmx_readonly + Client, Secret nach secrets/
deploy/cmx.sh up
# https://login.<domain>/signup/setup → ersten Administrator mit Passkey anlegen, dann:
deploy/cmx.sh pocket-setup   # trägt die Pocket-ID-Administratoren in die leere Gruppe cmx_admin ein
```

`pocket-setup` startet Pocket ID kurz mit einem zufälligen API-Schlüssel, der nur für diesen Lauf gilt.
Danach startet Pocket ID ohne Schlüssel neu, und das Skript prüft, dass der Schlüssel abgelehnt wird.
Die App spricht Pocket ID intern über `http://pocket-id:1411` an (`CMX_OIDC_INTERNAL_URL`), der Browser
über `https://login.<domain>`. `backup`/`restore` sichern die Pocket-ID-Daten mit (Dienst hält dafür kurz an).

## Probebetrieb auf dem Mac (OrbStack)

`CMX_ORBSTACK=1` mit `CMX_PUBLIC_HOST=one.cmx.local`, `CMX_LOGIN_HOST=login.cmx.local`,
`CMX_LOGIN_SITE_ADDRESS=http://login.cmx.local`, `CMX_SITE_ADDRESS=:80` und einem freien `CMX_POCKETID_PORT`.
OrbStack stellt beide Adressen mit vertrauenswürdigem HTTPS bereit; ablaufen wie auf dem Server (Produktionsmodus,
echte Anmeldung). Einschränkung: Back-Channel-Logout erreicht die App lokal nicht (Container lösen
`*.local` nicht auf); die Abmeldung über den Browser funktioniert.

## Videokonferenzen (MiroTalk SFU)

`CMX_MEET_URL=https://meet.<domain>` in `deploy/.env` (nur der Ursprung, ohne Pfad), danach `deploy/cmx.sh up`.
CMX bettet den Raum ein (`/join?room=…`) und erlaubt Kamera, Mikrofon und Bildschirmfreigabe per
`Permissions-Policy` ausschliesslich für CMX selbst und diesen Ursprung. Die MiroTalk-Instanz muss das Einbetten von
`CMX_PUBLIC_ORIGIN` zulassen (kein `X-Frame-Options: DENY`) und braucht für Medien `SFU_ANNOUNCED_IP` sowie die
UDP/TCP-Ports `SFU_MIN_PORT`–`SFU_MAX_PORT` (Medien laufen nicht über den Proxy). Einladungen gehen über den
persönlichen E-Mail-Versand der Benutzer (Einstellungen → Belege). Ohne `CMX_MEET_URL` lassen sich Konferenzen
planen und Tätigkeiten erfassen; Raum und Einladungen sind dann deaktiviert.

**Nur CMX eröffnet Meetings (22.12.2026, Regel 98):** MiroTalk läuft mit Host-Schutz. Das Gastgeber-Konto und den
API-Schlüssel erzeugt `cmx.sh` einmal in `secrets/meet-host.env`; CMX holt damit je Beitritt ein Token (12 Stunden) für
den Besitzer des Meetings. Gäste warten auf der Seite „Warten auf den Gastgeber“, bis er da ist, und treten dann von
selbst bei. Nach einem neuen MiroTalk-Digest prüft `node scripts/check-meet-protection.mjs` (Docker, auch in der CI) den
Schutz am echten Abbild. Eine fremde MiroTalk-Instanz ohne `CMX_MEET_API_URL` funktioniert wie bisher.

**Transkript (19.12.2026):** In der Besprechung startet der Gastgeber mit „Aufnahme“ eine Aufnahme auf dem eigenen
Server (alle sehen den Hinweis; nur Ton, eine Datei je Person in `deploy/meet-rec`). Gäste können sie weder
starten noch stoppen: Das erzwingt `services/meet/start.js` auf dem Server (MiroTalk selbst überlässt es dem Browser des
Gastgebers). Nach dem Ende ordnet CMX die
Aufnahme über den Raum dem Meeting zu, lässt jede Spur vom lokalen Whisper (`whisper`, whisper.cpp, nur CPU) abschreiben
und hängt das Transkript mit Namen und Zeitmarken an die Notiz des Meetings an. Ist die lokale KI (Ollama) eingerichtet,
steht oben eine kurze Zusammenfassung (Beschlüsse, Aufgaben). Danach löscht CMX den Ton. Aufnahmen aus Räumen, die nicht
aus CMX stammen, werden ohne Abschrift gelöscht. Nichts verlässt den Server. Das Whisper-Modell
(`CMX_WHISPER_MODEL`, Standard `large-v3-turbo-q5_0`, gut 0,5 GB) lädt der Container beim ersten Start einmal von
Hugging Face und prüft die Prüfsumme; Sprache `CMX_WHISPER_LANGUAGE` (Standard `de`), Kerne `CMX_WHISPER_THREADS`
(Standard 4). Stille überspringt CMX vorher selbst (`meetings/speech.ts`, nur nach Lautstärke, im Zweifel wird
abgeschrieben); die Zeiten im Transkript bleiben die der Aufnahme. Die Rechenzeit hängt damit an der gesprochenen Zeit
aller Personen zusammen, nicht an Dauer mal Personen. Der Dienst läuft mit niedriger Priorität (`cpu_shares`), CMX und
alle anderen Dienste haben Vorrang.

## Kalender-Abgleich mit Stalwart (CalDAV)

Jeder Benutzer verbindet seinen eigenen Stalwart-Kalender unter Einstellungen → Kalender (CalDAV-Adresse der
Sammlung, z. B. `https://mail.<domain>/dav/cal/<konto>/default/`, Benutzername und App-Passwort aus Stalwart). Das
Passwort liegt verschlüsselt mit dem Instanzschlüssel; niemand sonst sieht die Einrichtung. Alle 5 Minuten
(`CMX_CALDAV_SYNC_SECONDS`) oder über „Jetzt abgleichen“ gleicht CMX die Termine ab, an denen der Benutzer teilnimmt:
Titel, Beginn/Ende (Zürcher Zeit, ganztägig), Ort und Beschreibung. Nur https mit gültigem Zertifikat, keine
Weiterleitungen, Schreiben nur bedingt (If-Match). Konflikte entscheidet der Benutzer im Termin; im Kalender gelöscht
heisst „nimmt nicht mehr teil“. Serientermine und Einträge, die länger als 90 Tage zurückliegen, werden nicht
übernommen; es werden keine Einladungen verschickt.

## Video (Frigate)

In `deploy/.env` eintragen, danach `deploy/cmx.sh up`:

- `CMX_FRIGATE_URL`: entweder intern `http://frigate:5000` (ohne Anmeldung; nur wenn Frigate im selben Docker-Netz
  läuft) oder die https-Adresse mit eingebauter Anmeldung (Port 8971) samt `CMX_FRIGATE_USER` und
  `CMX_FRIGATE_PASSWORD(_FILE)` – in Frigate einen eigenen Benutzer mit Rolle „viewer“ anlegen.
- `CMX_FRIGATE_PUBLIC_URL`: Adresse der Frigate-Oberfläche für „In Frigate öffnen“ (https). Leer: bei https-Anbindung
  dieselbe Adresse, sonst keine Verweise.

CMX liest nur: Kameraliste (`/api/config`), Zustand (`/api/stats`), Standbilder (`/api/<kamera>/latest.jpg`, alle
5 Sekunden je sichtbarer Kamera) und die letzten 50 Ereignisse mit Vorschaubild. Kein Videostrom läuft durch CMX;
Wiedergabe, Zonen, Erkennung und Aufbewahrung bleiben in Frigate. Nur die Administration sieht die Video-Seiten,
Abrufe werden protokolliert. Kameranamen prüft CMX gegen die Frigate-Konfiguration, bevor sie in eine Adresse
gelangen. Prüfen unter Server → SSH-Schlüssel → Verbundene Dienste („Frigate (Video)“).

## Display (Bildschirme im Büro)

Bildschirme laufen direkt in CMX One (seit 20.12.2026, ScreenTinker entfernt). Ein Raspberry Pi (Chromium im
Vollbild) , der Browser eines TV-Geräts oder ein normaler Browser (PC/Mac; Doppelklick = Vollbild) öffnet `https://display.<Domain>` – das leitet auf
`<CMX_PUBLIC_ORIGIN>/display`. Dort erscheint ein 6-stelliger Code; in CMX unter Display mit „+“ den Code eingeben,
Namen und Bildschirm wählen. Das Gerät speichert danach ein eigenes Geheimnis (in CMX nur als Hash), lädt die Daten
alle 2 Minuten und zeigt bei Netzausfall die letzten Daten mit „Stand“. Meldet sich ein Gerät länger als 5 Minuten
nicht, entsteht ein System-Ticket und eine Benachrichtigung; es schliesst sich, sobald das Gerät wieder da ist. Ein
alter ScreenTinker-Container wird bei `cmx.sh up`/`update` ohne Sicherung gelöscht (samt Daten, Pocket-ID-Client
`cmx-display`, Geheimnissen und `.env`-Einträgen).

## Newsletter (Listmonk)

Listmonk unter `news.<Domain>` (Dienst `newsletter`, gehört zum Standard, sobald `mail` eingerichtet ist; abschalten mit
`CMX_NO_NEWSLETTER=1`). Aufgabenteilung (Regel 60): CMX führt die Kontakte und ordnet sie am Kontakt (Karte
„Newsletter“) Listen zu; Listmonk führt Listen, Einwilligungen, Abmeldungen und Kampagnen.

- DNS: A-Eintrag `news.<Domain>` auf den Server.
- Einrichten bzw. nachrüsten: `sudo services/setup.sh` (legt Datenbank, Pocket-ID-Client `cmx-newsletter`,
  Absender `newsletter@<Domain>` in Stalwart und den API-Benutzer `cmx` an). Danach nur Listmonk erneut:
  `sudo bash services/newsletter/bootstrap.sh`.
- Das Token des API-Benutzers schreibt Listmonk **nur beim allerersten Start** ins Protokoll; das Skript legt es in
  `secrets/listmonk_api_token` ab. Fehlt es (z. B. Datenbank schon vorhanden), in Listmonk unter Admin → Benutzer einen
  API-Benutzer `cmx` (Super Admin) anlegen und das Token dort ablegen, dann `sudo ./cmx.sh up`.
- Verwaltung: `https://news.<Domain>/admin`, die Anmeldeseite leitet direkt zu Pocket ID (nur `cmx_admin`);
  Formular mit Passwort über `/admin/login?local=1` (Benutzer `admin`, Passwort in `secrets/listmonk_admin_password`).
- Versand **nur über Amazon SES**, nie über Stalwart (Reiny 20.12.2026). Bis SES eingerichtet ist, ist jeder SMTP-Versand
  in Listmonk aus (bestehende Server: einmalig bei `cmx.sh up`/`update`). Vor der ersten Kampagne in Listmonk unter
  Einstellungen → SMTP „Test“ ausführen.

### Newsletter über Amazon SES

Jeder Kunde hat sein **eigenes AWS-Konto**; das DNS pflegt die Administration selbst, den Rest richtet
`services/newsletter/ses.py` ein. Normale Mails (auch Antworten an `newsletter@`) bleiben bei Stalwart.

1. Im AWS-Konto des Kunden einen IAM-Benutzer mit Zugangsschlüssel und dieser Richtlinie anlegen (nur für die
   Einrichtung; danach Schlüssel löschen, das Skript speichert ihn nicht):
   ```json
   {"Version": "2012-10-17", "Statement": [
     {"Effect": "Allow", "Resource": "*", "Action": ["ses:GetEmailIdentity", "ses:CreateEmailIdentity", "ses:GetAccount",
       "ses:PutAccountDetails", "ses:SetIdentityNotificationTopic", "ses:SetIdentityHeadersInNotificationsEnabled",
       "sns:CreateTopic", "sns:Subscribe", "sns:Unsubscribe", "sns:ListSubscriptionsByTopic"]},
     {"Effect": "Allow", "Resource": "arn:aws:iam::*:user/cmx-newsletter-smtp", "Action": ["iam:GetUser", "iam:CreateUser",
       "iam:PutUserPolicy", "iam:ListAccessKeys", "iam:CreateAccessKey", "iam:DeleteAccessKey"]}]}
   ```
2. `cd deploy && sudo python3 services/newsletter/ses.py` (Region mit `--region`, Standard `eu-central-1` Frankfurt;
   Zürich `eu-central-2` hat bei SES keinen SMTP-Zugang).
   Absender ist `CMX_NEWSLETTER_FROM`, sonst `newsletter@<Domain>`. Das Skript trägt dessen Domain in SES ein, legt den
   SMTP-Benutzer `cmx-newsletter-smtp` an (darf nur als dieser Absender senden) und das SNS-Thema `cmx-newsletter-ses` für Bounces und Beschwerden. Es nennt die **3 CNAME-Einträge**
   (`…._domainkey.<Domain>` → `….dkim.amazonses.com`), die ins DNS gehören. SPF und MX bleiben unverändert.
3. Neue Konten sind in der Sandbox. Antrag auf Produktionszugang: `sudo python3 services/newsletter/ses.py --antrag`
   (Standardtext: Newsletter mit Double-Opt-in, Abmeldelink, automatische Bounce-Verarbeitung). AWS antwortet per E-Mail.
4. Sobald die Domain bestätigt ist und der Antrag durch: Skript erneut ausführen. Erst dann setzt es
   `CMX_NEWSLETTER_SMTP_HOST=email-smtp.<Region>.amazonaws.com`, schaltet den Versand in Listmonk ein (Bounces: hart und Beschwerde → gesperrt, weich ab 2)
   und meldet SNS an `https://news.<Domain>/webhooks/service/ses?k=<Schlüssel>` an. Caddy lässt von `/webhooks/` nur
   diesen Weg mit dem Schlüssel aus `secrets/ses_webhook_key` durch.

Versand anhalten: `CMX_NEWSLETTER_SMTP_HOST=` in `.env` leeren, dann `sudo bash services/newsletter/bootstrap.sh`.
Neuer SMTP-Schlüssel: `ses.py --neuer-schluessel`.

## Überwachung (Beszel und Uptime Kuma)

In `deploy/.env` die Ursprünge und Zugänge eintragen, danach `deploy/cmx.sh up`:

- **Beszel** (Server-Auslastung): `CMX_BESZEL_URL`, `CMX_BESZEL_EMAIL`, `CMX_BESZEL_PASSWORD(_FILE)`. Im Beszel-Hub
  einen eigenen Benutzer mit Rolle „readonly“ anlegen und die zu überwachenden Systeme freigeben. CMX ordnet ein System
  einem Server über Hostname, IP-Adresse oder Namen zu (ohne Gross-/Kleinschreibung).
- **Uptime Kuma** (Erreichbarkeit der Instanzen): `CMX_UPTIME_KUMA_URL`, `CMX_UPTIME_KUMA_API_KEY(_FILE)` – API-Schlüssel
  unter Einstellungen → API-Schlüssel. CMX liest `/metrics` und ordnet Monitore über die Domain der überwachten
  Adresse oder den Namen zu. Seit 20.12.2026 legt CMX für jede Website auf einem Hosting-Server (Astro, WordPress)
  beim Livegang selbst einen Monitor `https://<domain>/` in der Gruppe „Websites“ an (mit Alarm-Webhook „CMX One
  Alarme“) und löscht ihn beim Entfernen; die Temp-Domain (Stage) wird nicht überwacht. Dafür spricht CMX Socket.IO
  über `CMX_UPTIME_KUMA_URL` und braucht die abgeschaltete Kuma-Anmeldung (macht `services/setup.sh`, Schranke davor).
  Ergebnis und Fehler stehen im Verlauf der Instanz.

CMX fragt jede Minute ab, nur lesend, ohne Weiterleitungen, mit Zeitgrenze. CPU, RAM, Festplatte, Laufzeit und
„zuletzt gemeldet“ erscheinen im Server-Editor, RAM und Festplatte zusätzlich in Liste und Dashboard; Fehler nur als
feste Codes (z. B. „Anmeldung abgelehnt“). Prüfen unter Server → SSH-Schlüssel → Verbundene Dienste. Ohne Anbindung
zeigt die Produktion „noch nicht angebunden“, nie Testwerte.

## KI-Auswertung (Ollama + Qwen)

Ausschliesslich selbst betrieben, keine externen KI-Dienste (Ausnahme: Websites mit Claude generieren, `docs/KI-ZUGANG.md`). Im Stack: `CMX_OLLAMA=1` in `deploy/.env`,
`deploy/cmx.sh up`, dann `deploy/cmx.sh ai-model qwen2.5:7b` – lädt das Modell (einmalig, braucht Internet) und
zeigt `CMX_AI_URL`, `CMX_AI_MODEL` und `CMX_AI_MODEL_DIGEST` an. Erst mit diesen Werten in `deploy/.env` und einem
weiteren `deploy/cmx.sh up` ist die KI freigegeben. Ollama hat keinen Hostport. Ändert sich das Modell
(gleicher Name, anderer Digest), wertet CMX nicht mehr aus, bis der neue Digest eingetragen ist. Ein separater
KI-Server ist über `CMX_AI_URL=https://…` (optional `CMX_AI_TOKEN`) möglich; `http` nur für interne Adressen.
Neue Installationen erhalten die im Installer gewählte Grösse (`CMX_KI`): gross `qwen2.5:7b`, klein `qwen2.5:1.5b`; ohne Wahl
`qwen2.5:7b` (unter 16 GB RAM `qwen2.5:1.5b`).
Ohne Einrichtung zeigt die Karte „KI-Auswertung“ (Kontakt, Ticket, Server) einen Hinweis.

## SiteScan (fremde Websites prüfen)

Der Dienst `sitescan` läuft von selbst mit, ohne Einträge in `deploy/.env`. Er nutzt das Abbild der App, öffnet fremde Websites
in Chromium und ist abgeschottet (SECURITY.md, Regel 160). Ruhend braucht er rund 100 MB Speicher, während eines Scans höchstens
2 GB; ein Scan läuft zur selben Zeit. Prüfen: `deploy/cmx.sh compose ps sitescan`, Fehler: `deploy/cmx.sh logs sitescan`.
Vorschläge zu allen acht Punkten gibt es mit der grossen KI (`qwen2.5:7b`), sonst nur, was sich sicher erkennen lässt.

## Dateien: Texterkennung (OCR) und WebDAV

Texterkennung und Volltextsuche laufen im App-Container (Poppler und Tesseract mit Deutsch/Englisch aus den
Debian-Paketquellen, keine zusätzlichen Dienste). Optional: `CMX_OCR_LANGUAGES` (Vorgabe `deu+eng`; weitere Sprachen
brauchen die passenden `tesseract-ocr-…`-Pakete), `CMX_OCR_TIMEOUT_SECONDS` (Vorgabe 900), `CMX_OCR_WORKER=0`
schaltet die Hintergrundverarbeitung ab.

WebDAV ist unter `https://<domain>/dav/` erreichbar (alle Ablagen als Ordner). Anmeldung nur mit E-Mail-Adresse und
einem Anwendungspasswort aus „WebDAV-Zugang“ (Werkzeugleiste der Dateiseiten); Pocket-ID-Zugänge und Sitzungen gelten
dort nicht. Ein vorgeschalteter Proxy muss die Methoden PROPFIND, PROPPATCH, MKCOL, COPY, MOVE, LOCK und UNLOCK
durchlassen und den Header `Authorization` weitergeben.

## Virenschutz (ClamAV)

Regel 188. `services/clamav` prüft Uploads und die Mails des eigenen Mailservers, er durchsucht nie den Server.

- `CMX_VIRUS` in `.env`: `1` an, `0` aus, leer = von selbst an, sobald der Server mindestens 16 GB Arbeitsspeicher hat und 3 GB davon frei sind (mit noch nicht geladener lokaler KI entsprechend mehr). Umschalten unter System → Pakete.
- Braucht dauernd rund 1 GB Arbeitsspeicher (Grenze 2 GB) und 1 GB Platz. Beim Laden neuer Signaturen warten Prüfungen 10 bis 20 Sekunden.
- Signaturen: `freshclam` im selben Container, viermal täglich von `database.clamav.net` (ausgehend, Port 443).
- Zustand: `./cmx.sh doctor`. Fällt ClamAV aus, startet er von selbst neu; nach 30 Minuten Ausfall kommt ein System-Ticket.
- Mails: `services/mail/stalwart.py virus` trägt die Prüfung in Stalwart ein oder entfernt sie.
- Hosting-Server: kein dauernder Dienst. Die Malware-Prüfung von WordPress startet ClamAV für die Dauer der Prüfung (Volume `cmx-clamav`), braucht dafür 2 GB freien Arbeitsspeicher und lässt sie sonst aus.

## Alarmierung

Monitoring-Werkzeuge melden an `https://<domain>/api/v1/monitoring/<quelle>` (`system`, `uptime-kuma`, `beszel`,
`wazuh`, `crowdsec`, `kopia`, `cmx-guard`) mit `Authorization: Bearer <Alarm-Schlüssel>`. Schlüssel, Alarmempfänger
und Testversand unter Einstellungen → SMS und Alarmierung. Jeder aktive Vorfall wird ein Ticket „[System] …“.

## Fernwartung (RustDesk)

`CMX_RUSTDESK=1` und `CMX_RUSTDESK_HOST=remote.<domain>` (DNS auf den Server) in `deploy/.env`, dann
`deploy/cmx.sh up`. Startet RustDesk Server OSS (hbbs/hbbr, Version 1.1.16, auf Digest festgelegt). Die Firewall muss
21115–21117/tcp und 21116/udp öffnen; `CMX_RUSTDESK_BIND` (Vorgabe 0.0.0.0) begrenzt die Adresse. Nur Clients mit dem
öffentlichen Schlüssel können den Server nutzen; Schlüssel und Verbindungsdaten zeigt CMX unter Tickets → Fernwartung.
Das Volume `rustdesk_data` enthält den privaten Serverschlüssel; `deploy/cmx.sh backup` sichert es mit (und `restore` spielt es zurück).

## Terminal (Termix)

`CMX_TERMIX=1` und `CMX_TERMIX_HOST=term.<domain>` (DNS auf den Server) in `deploy/.env`, dann `deploy/cmx.sh up` und
einmalig `deploy/cmx.sh termix-setup`. Startet Termix 26.12.2 (auf Digest festgelegt) unter eigener Adresse und richtet
ein: Pocket-ID-Client `cmx-termix` (nur Gruppe Administration, Secret in `secrets/termix_oidc_secret`), Notfall-
Administrator `cmx-admin` (Passwort in `secrets/termix_admin`; Registrierung nur während der Ersteinrichtung kurz offen),
Connector-Benutzer ohne Adminrechte und das geprüfte CMX-Plugin (`deploy/termix-plugin`, schreibgeschützt eingebunden).
Der Befehl ist wiederholbar; bestehende Konten und Secrets bleiben erhalten. Bringt ein CMX-Update eine neue Plugin-Version
(`termix-plugin/manifest.json`), übernimmt `up`/Update sie selbst: Termix neu starten, mitgelieferte Version
wiederherstellen, neue Rechte freigeben, aktivieren, prüfen (Merker `secrets/termix_plugin_version`).
Die einmalige Plugin-Auswahl von Termix erledigt CMX One selbst, ohne ein Plugin zu ändern (Merker
`secrets/termix_picker_done`). Ist das CMX-Plugin aus, schaltet `update-watch` es innert 5 Minuten wieder ein und
schreibt das nach `update/watch.log`; nach einem Fehlschlag 15 Minuten Pause (`secrets/termix_ensure_failed`).
Ohne Update-Dienst (kein Release-Betrieb) geschieht das nur bei `cmx.sh up`.

CMX trägt einen Server beim ersten „Per SSH öffnen“ in Termix ein (Name, Adresse, Port, Benutzer; nie Passwörter oder
Schlüssel) und gibt ihn der Termix-Administratorrolle mit „connect“ frei. SSH-Zugang und Host-Schlüssel werden in Termix
hinterlegt und geprüft. Snippets laufen nur nach Freigabe in CMX (Inhalt per SHA-256 gebunden, Freigabe 2 Minuten
gültig) in der neu verbundenen Sitzung des angemeldeten Termix-Benutzers; Ergebnis und Exit-Code landen im Protokoll
am Server bzw. an der Instanz. Instanz-Snippets starten im Installationspfad.

CMX-Zugang (7.3): `termix-setup` legt zusätzlich den CMX-Schlüssel an (privater Teil nur in Termix, öffentlicher in
`deploy/secrets/termix_ssh_key.pub`). Je Server im Editor unter „CMX-Zugang“ den angezeigten Befehl beim SSH-Benutzer
ausführen (trägt den Schlüssel in `~/.ssh/authorized_keys` ein), dann „Zugang prüfen“ und den Fingerabdruck des
Host-Schlüssels bestätigen. Der Zugang ist Grundlage für Host-Sicherheit (7.4) und künftige Website-Deployments.

Ohne Pocket ID im Stack: Client `cmx-termix` beim eigenen Identitätsanbieter anlegen (Redirect-URI
`https://term.<domain>/users/oidc/callback`) und `CMX_TERMIX_OIDC_CLIENT_SECRET` setzen. Lokal mit OrbStack zusätzlich
`CMX_TERMIX_SITE_ADDRESS=http://term.cmx.local` und `CMX_TERMIX_CA_FILE` (OrbStack-Stammzertifikat), damit Termix die
Anmeldeadresse per HTTPS prüfen kann.

## Plattformdienste

Unter Server → SSH-Schlüssel (Seite „Sicherheit“) zeigt „Verbundene Dienste“ die Dienste dieser Installation: CMX One,
Pocket ID, Termix, Ollama, RustDesk, Sicherungsdienst und MiroTalk – je nachdem, was in `deploy/.env` eingerichtet ist.
Der Plattform-Worker in der App übernimmt sie beim Start und führt die eingeplanten, lesenden Prüfungen aus.
Supportzugänge rufen `GET /api/v1/platform/support/status`, `POST /api/v1/platform/support/checks` und
`GET /api/v1/platform/support/checks/<id>` von Server zu Server mit `Authorization: Bearer <Schlüssel>` auf.

## Host-Sicherheit (7.4)

Zielserver mit dem Bausatz [`deploy/host-security`](host-security/README.md) vorbereiten (Caddy mit Coraza und
MaxMind-Geolocation, `import /etc/caddy/cmx/<domain>.caddy` je Site, `sh setup-host.sh <ssh-benutzer>`).
Danach im Server-Editor „Sicherheit → Status abrufen“; WAF/GeoBlocking je Instanz im Instanz-Editor unter
„WAF und GeoBlocking“ speichern und „Auf Server anwenden“.

### Sicherheit des eigenen CMX-Servers (17.12.2026)

- **Installer:** `install.sh` richtet nach dem Start CrowdSec mit Firewall-Sperre ein (Regeln Linux, SSH und Caddy;
  Sperren in `INPUT` und `DOCKER-USER`, weil Docker-Ports die Firewall umgehen) und die Leserechte für den
  Sicherheitsstatus (`host-security/setup-host.sh` für den SSH-Benutzer: CMX-Layout, sudo nur lesend, GeoIP-Datenbank).
  Der CMX-Caddy (Abbild `web`) enthält Coraza mit OWASP CRS (vorerst nur erkennen, nichts sperren; Anfrage-Inhalte werden
  nicht gelesen) und MaxMind-Geolocation; im TLS-Betrieb schreibt er sein Zugriffsprotokoll nach `/var/log/cmx-caddy`
  (für CrowdSec).
- **Nachholen bei `up` und Update** (22.12.2026): Fehlt CrowdSec, weil der Server vor dem 17.12.2026 eingerichtet
  wurde, installiert `cmx.sh` es genau so nach. Nicht angetastet werden ein angehaltenes, ein selbst eingerichtetes und ein
  bewusst entferntes CrowdSec (`deploy/hostsec/crowdsec` merkt sich die Einrichtung). Ganz abschalten: `CMX_NO_CROWDSEC=1`
  in `deploy/.env`. Ein Fehler hält das Update nicht auf; der nächste Lauf versucht es erneut.
- **Grundhärtung** (`hosting/cmx-haertung`, 24.12.2026): läuft bei `up` (auch Neuinstallation), nach jedem Update und auf
  Hosting-Servern bei „Server vorbereiten“. Sie sperrt die unbenutzten Netzwerkmodule dccp, tipc, rds und sctp, macht
  Zeitplan-Dateien nur für root lesbar, schaltet Speicherabbilder (Core Dumps, apport) ab, lehnt ICMP-Umleitungen und
  Source-Routing ab und ergänzt SSH (`/etc/ssh/sshd_config.d/20-cmx-haertung.conf`, mit `sshd -t` geprüft, sonst zurück).
  Anmeldung, Ports, Weiterleitung (`ip_forward`) und `rp_filter` bleiben unberührt, damit sich niemand aussperrt und
  Docker und NetBird laufen. Abschalten: `CMX_NO_HAERTUNG=1` in `deploy/.env`; bereits Eingerichtetes steht in Dateien
  namens `cmx-haertung` unter `/etc` und lässt sich dort löschen. Wer den Inhalt der SSH-Datei ändert, passt auch die
  Prüfsumme in `services/wazuh/alarms.py` an (sonst meldet Alarmregel W2 die eigene Datei).
- **Reparatur-Dienst** (`host-security/cmx-hostsec.sh`, wie der Update-Dienst): CMX One legt nur einen Auftrag in
  `deploy/hostsec/inbox/request` ab; `cmx-hostsec.path` startet das Skript als root, es kennt nur feste Aktionen
  (CrowdSec installieren/starten, Firewall einschalten, Wazuh-Agent starten, Fehlendes einrichten, Neustart, Doctor) und
  schreibt Zustand und Ausgabe nach `deploy/hostsec/runs/`. Das Ergebnis legt CMX als Notiz am Server ab. Alle 15 Minuten
  hält `cmx-hostsec-status.timer` den Stand des CMX-Caddy (Container) fest. Der Dienst richtet sich bei `up` und nach
  jedem `update` selbst ein (Release-Betrieb, Linux mit systemd); von Hand: `sudo bash host-security/cmx-hostsec.sh install-service`.
- **Neustart eines Hosting-Servers** (22.12.2026): läuft nicht über den Reparatur-Dienst, sondern über den CMX-Zugang
  (Termix-Plugin ab 3.4.0, Aktion `reboot`). Während apt/dpkg läuft, lehnt der Server ab. Seit 29.12.2026 auf jedem Server mit CMX-Zugang.
- **Updates installieren und neu starten** (29.12.2026, Monitor → PatchMon): Skript `hosting/cmx-updates`. Auf dem eigenen Server startet es der
  Reparatur-Dienst (Aktion `updates_reboot`), auf anderen das Termix-Plugin ab 3.13.0 (`/updates/start`, `/updates/poll`) losgelöst unter
  `/var/lib/cmx-jobs`. Rückgabe: 0 installiert, Neustart in 1 Minute; 3 kein apt; 4 apt belegt; 5 CMX-Auftrag läuft; 6 Installation
  fehlgeschlagen; 7 installiert, aber nicht neu gestartet.
- **Stündliche Prüfung:** CMX liest den Sicherheitsstatus jedes Servers mit geprüftem CMX-Zugang einmal pro Stunde und
  meldet Probleme als Ticket „[System] …“ mit E-Mail (Alarmregeln S1/S2; Firewall aus und Caddy aus dringend, auch SMS).
  Eigener Server: jedes Problem; andere Server: was neu auftritt, dazu einmal eine fehlende Firewall und fehlendes CrowdSec.
  Behobenes wird entstört. Im selben Lauf (Termix-Plugin ab 3.15.0, `waf_since`) liest CMX seit 31.12.2026 die Protokolle der
  Web-Firewall `/var/log/caddy/cmx-coraza-<domain>.log` (höchstens die letzten 8 MB, braucht `jq`): Tickets „kann jetzt
  blockieren“, „Fehlalarm“ und „weist echte Besucher ab“ (S5/S6). Im Modus „Automatisch“ stellt CMX die
  Stufe selbst um (Auftrag `waf_apply` ohne Person, Regel 184). Vor CMX One selbst weist die Web-Firewall eindeutige Angriffe ab, ohne
  eigenes Protokoll; nur beobachten: `CMX_WAF=DetectionOnly` in `deploy/.env`, danach `deploy/cmx.sh up`.
- **Ports** (Regel 179, `hosting/cmx-ports`): Der Status-Timer prüft auf dem CMX-Server alle 15 Minuten, CMX auf Hosting-Servern jede
  Stunde, ob SSH, 80, 443 (TCP und UDP) und die von den eigenen Containern veröffentlichten Ports in ufw offen sind, und trägt
  Fehlendes nach. Bewusst sperren: `ufw deny <port>`, solche Regeln bleiben. Ganz abschalten auf dem CMX-Server: `CMX_NO_PORTS=1`
  in `deploy/.env`. Unbekannte offene Ports schliesst es nur mit
  `--close=port/proto,…` (Regel 184): in ufw mit dem Vermerk „CMX One“, bei Containern in der Kette DOCKER-USER (Dienst
  `cmx-ports-zu` setzt sie nach einem Neustart wieder), nie SSH, 80, 443 oder nötige Ports. Die Firewall des Anbieters ändert CMX nicht, sie meldet nur einen von aussen geschlossenen Port (Regel S9).

### Zugriffsprotokoll der Zusatzdienste (22.12.2026)

Der CMX-Caddy protokolliert jeden Aufruf der Zusatzdienste (Pocket ID, Termix, FleetDM, Beszel, Wazuh, Meet, Mail …) mit
Zeit, IP-Adresse, Adresse, Methode, Antwort-Status und User-Agent, automatisch bei Neuinstallation und Update.

- **Ort:** auf dem Host `/var/log/cmx-caddy/dienste.log` (nur root), ältere Tage als `dienste-<Zeit>-time.log.gz`; ohne
  `CMX_TLS=1` im Docker-Volume `cmx-one_caddy_logs`. Es übersteht das Neuerstellen des Containers. CMX One selbst, Shop,
  Formulare und Hilfe stehen wie bisher in `access.log` daneben (diese Datei wertet CrowdSec aus, `dienste.log` nicht).
- **Aufbewahrung:** 30 Tage (IP-Adressen sind Personendaten), höchstens 60 gepackte Dateien aus je 50 MiB. Ändern in
  `Caddyfile.zugriffe`.
- **Nicht im Protokoll:** Cookies, Authorization und alle übrigen Köpfe; alles nach `?`, lange Pfadteile und Codes
  stehen als `***`. Die laufenden Abfragen der Fleet-Agenten (osquery/orbit) sind ausgenommen.
- **Neuer Dienst:** in jeder Site `import cmx_zugriffe` als erste Zeile.

```sh
# Wer hat den Admin-Einstieg von Fleet aufgerufen? (alle Tage)
sudo sh -c 'zcat -f /var/log/cmx-caddy/dienste*' | grep '"uri":"/cmx-sso"'
```

## NetBird (VPN, 20.12.2026, Regel 96)

Eigener NetBird-Server unter `vpn.<Domain>` (Dienst `services/vpn`: `netbirdio/netbird-server` mit Management, Signal,
Relay und STUN, dazu die NetBird-Verwaltung). DNS: `vpn.<Domain>` auf den Server (bei `*.<Domain>` schon erledigt),
Firewall: UDP 3478 (STUN, öffnen `install.sh`/`services/setup.sh`), alles andere über 443.

- **Einrichtung** (`services/vpn/setup.sh`, läuft bei `services/setup.sh`, `cmx.sh up` und nach jedem Update): Konfiguration
  aus `.env` (`services/vpn/config.sh` → `secrets/netbird.yaml`), Konto und Zugriffs-Token (`secrets/netbird_pat`),
  Anmeldung über Pocket ID (Client `cmx-netbird`, nur cmx_admin), danach eigene Anmeldung von NetBird aus. Gruppen
  `CMX-Server`, `CMX-Hosting`, `CMX-Admins`, Richtlinien „CMX: Verwaltung“ (Admins → CMX-Server) und „CMX: Hosting-Server“
  (Admins und CMX-Server → Hosting), die Vorgabe „alle mit allen“ wird entfernt. NetBird-Client auf dem CMX-Server
  (gleiche Version wie der Server, ohne NetBird-DNS) und DNS-Zone der Basisdomain für die Geräte: die Verwaltungsadressen
  zeigen im NetBird-Netz auf die NetBird-IP des CMX-Servers.
- **Sperre** (`services/vpn/lock.sh`, `cmx-vpn-lock.timer` alle 5 Minuten): sperrt Termix, Admin-Oberflächen
  und SSH für alle ausser NetBird (100.64.0.0/10), Docker-Netze, eigene IP und `CMX_NOTZUGANG_IPS` – aber erst, wenn der
  Client verbunden ist und schon ein Gerät eines Administrators im Netz war. Danach bleibt sie zu (`vpn/verriegelt`), auch
  wenn NetBird ausfällt; `lock.sh` startet NetBird dann alle 10 Minuten neu.
  Stand in `deploy/vpn/state`. Von Hand: `sudo ./cmx.sh vpn-sperre aus` (immer offen), `an` (immer zu), `auto`.
- **Geräte:** NetBird-App installieren, als Verwaltungs-Adresse `https://vpn.<Domain>` eintragen, mit Pocket ID anmelden.
  Neue Benutzer werden innert 5 Minuten Administrator und kommen in die Gruppe `CMX-Admins`.
- **Hosting-Server:** „Server vorbereiten“ installiert den Client (Schlüssel `secrets/netbird_hosting_setup_key`, Gruppe
  `CMX-Hosting`), CMX verbindet sich danach über die NetBird-IP und schliesst öffentliches SSH (ausser Notzugang).
  Aufheben auf dem Server (Konsole des Anbieters): `ufw allow 22/tcp` und `/srv/cmx/netbird/ssh-vpn-only` löschen.
- **Ohne NetBird:** `CMX_NO_VPN=1` in `deploy/.env` vor der Einrichtung.
- **CMX One selbst ist nie gesperrt** (Regel 181): `one.`, `login.`, `portal.` usw. gehen ohne VPN.
- **Notzugang:** in CMX One unter System → VPN, 30 Minuten, nur für die eigene Internet-Adresse. Auf dem Server dasselbe mit
  `sudo ./cmx.sh vpn-notzugang <ip>` bzw. `vpn-notzugang zu`. Stand für CMX One: `update/vpn.json`.

### Gemeinsamer VPN-Server (31.12.2026, Regel 181)

Für mehrere eigene Server ein eigener kleiner Server mit Ubuntu 24.04 (1 GB RAM, 10 GB Platz genügen, besser 2 GB und 20 GB). Dort läuft
nur `vpn-server/compose.yaml`: NetBird, seine Verwaltung, eine eigene Pocket ID und Caddy.

1. DNS: `netz.<Hauptdomain>` und `login.netz.<Hauptdomain>` als A-Eintrag auf den neuen Server. Firewall beim Anbieter:
   TCP 80 und 443, UDP 443 und 3478; TCP 22 nur, bis der erste Computer verbunden ist.
2. Installer wie bei CMX One starten und «Gemeinsamer VPN-Server» wählen (oder `CMX_ROLLE=vpn`).
3. Passkey einrichten, NetBird-App auf dem Computer mit `https://netz.<Hauptdomain>` verbinden.
4. Je Server mit CMX One: unter System → VPN die Website-Server «Vorbereiten», den Beitrittscode einfügen, «Beitreten». Danach ein
   Terminal öffnen (bestätigt den Wechsel) und die Website-Server «Aufnehmen».

Weitere Server, Updates, Sicherung bei einem zweiten Anbieter und neue Anmeldelinks: denselben Befehl nochmals starten
(`sudo cmx-install`). Zurückspielen einer Sicherung: `sudo bash vpn-server/vpn.sh zurueckspielen <datei>`, fragt nach dem Passwort.
Wechsel und Rückweg macht `services/vpn/wechsel.sh`.

### Passkey vor heiklen Aktionen: Notzugang (31.12.2026, Regel 182)

CMX One verlangt vor heiklen Aktionen den Passkey nochmals und braucht dafür Pocket ID. Ist Pocket ID ausgefallen, öffnet
`sudo ./cmx.sh passkey-notfall` ein Fenster von 30 Minuten, in dem angemeldete Administratoren ohne Bestätigung arbeiten;
`sudo ./cmx.sh passkey-notfall aus` schliesst es sofort. Beides steht im Protokoll.

## Proxy-Modus

- **Hinter bestehendem Reverse Proxy** (Standard): `CMX_SITE_ADDRESS=:80`, Web lauscht auf
  `127.0.0.1:${CMX_HTTP_PORT}`; der Proxy leitet die Domain dorthin und setzt `X-Forwarded-*`.
- **Caddy macht TLS selbst**: `CMX_TLS=1`, `CMX_SITE_ADDRESS=<domain>`; Ports 80/443 müssen frei sein.
- **Hinter einem Proxy-Container** (z. B. zentraler Caddy der CMX-Plattform): `CMX_PROXY_NETWORK=<netz>`.
  `up` legt das Docker-Netz bei Bedarf an; den Proxy-Container damit verbinden
  (`docker network connect <netz> <proxy>`) und die Domain auf `reverse_proxy cmx-one-web:80` leiten.

## Ohne git auf dem Server

Paket vom Arbeitsplatz aus bauen und hochladen (enthält `VERSION`, keine Secrets):

```sh
deploy/package.sh                       # → var/cmx-one-next-<commit>.tar.gz
scp var/cmx-one-next-*.tar.gz server:/tmp/ && ssh server 'sudo tar -C /opt/cmx-one-next -xzf /tmp/cmx-one-next-*.tar.gz'
```

## Pocket-ID-Client anlegen

```sh
python3 deploy/pocket-client.py --pocket http://127.0.0.1:1411 --origin https://one.example.ch \
  --client-id cmx-one-next --groups cmx_admins,cmx_users < api-key-datei
```

Legt den Client an bzw. gleicht ihn ab, gibt die Gruppen frei und speichert das Client-Secret nur in
`deploy/secrets/oidc_client_secret`. Ein vorhandenes Secret wird nicht rotiert.

## Release-Betrieb (fertige Abbilder statt Bauen auf dem Server)

Code und Pipeline liegen auf GitHub: https://github.com/reinhardjung/cmx-one (öffentlich, AGPL-3.0).
Bei jedem Push auf `main` und in Pull Requests laufen die Tests (`.github/workflows/ci.yml`). Bei jedem Git-Tag
`vX.Y.Z` laufen die Tests, danach werden die Abbilder `app`, `web` und `backup` gebaut und in die GitHub-Registry
gelegt (`ghcr.io/reinhardjung/cmx-one/<abbild>:X.Y.Z` und `:latest`), danach wird live gestellt
(`.github/workflows/release.yml`). Der Tag muss zur Version in `package.json` passen. Neue Version veröffentlichen:

```sh
npm run release 1.2.0   # prüft Stand und Nummer, fragt nach, setzt Version, committet, taggt v1.2.0, pusht
```

Ohne lokales Node: auf GitHub unter **Releases → Draft a new release** einen neuen Tag `vX.Y.Z` anlegen – vorher
muss `package.json` auf `main` dieselbe Version tragen.

Auf dem Server in `deploy/.env`:

```sh
CMX_REGISTRY=ghcr.io/reinhardjung/cmx-one/
CMX_VERSION=1.2.0
```

Die Abbilder enthalten keine Secrets und sind öffentlich (GitHub → Profil → Packages → Paket → Package settings →
Visibility „Public“, falls ein Paket nach dem ersten Bau privat ist).

## Server aktualisieren

Releases werden nur auf GitHub veröffentlicht (Tests, Abbilder); kein Server wird automatisch aktualisiert
(17.12.2026). Welcher Server ein Update bekommt, entscheidet der Inhaber; auf dem Server:

    cd /opt/cmx-one && sudo deploy/cmx.sh update X.Y.Z

Oder in CMX One unter **System → Updates** (17.12.2026, nur Administration): Liste der veröffentlichten Versionen
(GitHub Releases), Version wählen oder Kachel „Neueste“ anklicken. Eine neuere Version erscheint erst, wenn ihre
Pakete (`app`, `web`, `backup`) in der Registry liegen (24.12.2026), also rund eine Viertelstunde nach dem Veröffentlichen. CMX One legt nur die Versionsnummer in
`deploy/update/inbox/request` ab; der Update-Dienst des Servers (`cmx-update.path` → `cmx-update.service` →
`deploy/cmx.sh update-run`, als root) prüft sie und führt dasselbe `update` aus (Sicherung, Umstellung, bei Fehlern
zurück; ältere Version: nur das Programm, Daten bleiben). Zustand und Protokoll stehen in `deploy/update/state` und
`deploy/update/update.log` und erscheinen auf der Seite. Der App-Container sieht `deploy/update` nur lesend, schreiben
darf er nur in `inbox`. Der Dienst richtet sich bei `up` und nach jedem erfolgreichen `update` selbst ein (Release-Betrieb,
Linux mit systemd) – auf bestehenden Servern also nach dem ersten Update von Hand auf eine Version mit dieser Seite.

**Zusatzdienste** (Stalwart, Pocket ID, Wazuh …, Katalog `deploy/update-catalog.json`) aktualisiert dieselbe Seite
einzeln: Auftrag `svc <dienst> <tag>` → `deploy/update-services.py apply` lädt das Abbild, hält den Dienst an, sichert
seine Volumes nach `deploy/backups/updates/<dienst>-<zeit>/` (die letzten 3 je Dienst bleiben), setzt die Abbild-Variable
in `deploy/.env` (z. B. `CMX_STALWART_IMAGE`; „tested“ entfernt sie wieder → Vorgabe der CMX-Version) und startet ihn.
Stürzt er ab, kommen Programm und Daten sofort zurück. Läuft er nach 10 Minuten noch nicht gesund, überwacht
`cmx-update-watch.timer` (alle 5 Minuten, `deploy/cmx.sh update-watch`) bis 1 Stunde nach dem Update und spielt danach
automatisch zurück, wenn er nie gesund lief. `restore <dienst>` setzt Programm und Daten auf den Stand vor dem letzten
Update zurück. Der Stand aller Dienste steht in `deploy/update/services.json` (für CMX One, nur lesend); verfügbare
Versionen liest CMX One direkt aus der Registry des Abbilds. Den Zustand aller Dienste liest der Lauf mit einer einzigen
Abfrage; nur was darin fehlt, fragt er einzeln nach. Datenbanken der Dienste (Postgres, MySQL, Redis) kommen nur
mit CMX-Releases. Ihre Gesundheitsprüfung läuft beim Start alle 5 Sekunden (`start_interval`, ab Docker 25), danach alle
30 Sekunden.

**Neuinstallation** (22.12.2026, Regel 72): Ein neuer Server startet jeden Zusatzdienst in der getesteten Version
(Spalte „Getestet“). Nur mit `CMX_NEWEST=1` ruft `install.sh` vor dem ersten Start `update-services.py newest` auf. Es
liest die Registries und setzt je Zusatzdienst das neueste kleine Update in `deploy/.env` (gleiche Hauptversion; bei 0.x
und Wazuh nur die letzte Stelle; MiroTalk: aktueller Stand von `latest`). Diese Versionen sind dann ungetestet. Ist
etwas nicht erreichbar, gilt die getestete Vorgabe. Neue Hauptversionen kommen nur mit einem CMX-Release. Bestehende
Server ändert das nicht.

**Hauptversionen mit Umbau** (20.12.2026): Braucht eine neue Hauptversion Vorbereitung vor dem Start, steht das im
Katalog unter `prestart` – Besitzer der Daten (`owner`), für den Dienst lesbare Dateien (`readable`) oder ein eigenes
Skript (`script`), jeweils ab Hauptversion `from`. `update-services.py` führt die Schritte vor jedem Start dieser Version
aus (einzelnes Update, CMX-Update, `cmx.sh up`); erledigte Schritte ändern nichts. Erster Fall: **Pocket ID 3** läuft als
Benutzer 65532 statt root → Daten und neuer Zwischenspeicher `/app/cache` gehören 65532, `secrets/pocketid_encryption_key`
ist lesbar (0644, `secrets/` bleibt 0700). Die Daten von v2 stellt Pocket ID beim ersten Start selbst um (Werkzeug lädt es
von GitHub). Zurück auf v2 geht nur über die Sicherung (Kachel „Letztes Update“). `pocket-client.py` und `cmx.sh`
erkennen v2/v3 selbst (Verwaltung bei v3 unter `/api/admin/…`). Zweiter Fall: **FleetDM 5** stellt nur Datenbanken ab Fleet 4.95 um → Zwischenschritt `via`: vor dem Start von 5.x
läuft einmal `fleet prepare db` mit `fleetdm/fleet:v4.96.1` (nur beim Sprung von 4.x; Datenbank wird vorher gesichert).

**Ein CMX-Release ist ein getestetes Paket:** Die Vorgaben `${CMX_X_IMAGE:-…}` in den Compose-Dateien sind die mit dieser
CMX-Version getesteten Dienst-Versionen (Spalte „Getestet“). `deploy/cmx.sh update` bringt sie automatisch mit: Vor dem
Start entfernt `update-services.py align` von Hand gewählte Versionen, die nicht neuer sind als die neue Vorgabe (neuere
bleiben, z. B. eine einzeln getestete Hauptversion); `prepare` lädt für jeden Dienst, dessen Version sich ändert, das
Abbild, hält ihn an und sichert seine Volumes (wie oben). Danach startet alles mit `compose up --wait`. Klappt das,
setzt `settle` den Verlauf auf erledigt (noch nicht gesunde Dienste überwacht der Fallback 1 Stunde). Scheitert der
Start, spielt `unprepare` die Daten dieser Dienste zurück, und CMX One geht mit den alten Betriebsdateien samt alten
Dienst-Versionen zurück. Neue Versionen der Dienste sucht jeden Montag `.github/workflows/service-versions.yml`
(`scripts/check-service-versions.py`) und hält sie im Issue „Neue Versionen der Zusatzdienste“ fest. Kleine Updates
hebt derselbe Lauf gleich als getestete Vorgabe an (`scripts/bump-service-versions.py`, auch fester Digest, fleetctl und
„superseded“), macht einen Starttest (`scripts/service-smoke.py`: Abbild für linux/amd64 ladbar, Werkzeuge der
Gesundheitsprüfung vorhanden, Benutzer/Einstiegspunkt/Ports/Volumes gegenüber der bisherigen Version) und öffnet einen
Pull Request vom Branch `dienst-updates`, auf dem alle Tests laufen. Ausgerollt wird nichts: Reiny gibt den PR frei,
danach Versions-Commit und Tag, zuerst blumio aktualisieren. Hauptversionen werden einzeln getestet. Damit der Lauf den
PR anlegen darf, muss unter Settings → Actions → General „Allow GitHub Actions to create and approve pull requests“
eingeschaltet sein.

## Live stellen ohne Pipeline

Wenn die Pipeline nicht laufen kann: Version taggen und pushen (`vX.Y.Z`, package.json
mit derselben Version), dann auf dem Server:

    cd /opt/cmx-one && sudo deploy/cmx.sh release X.Y.Z

Holt den Stand vX.Y.Z von GitHub, baut die Abbilder auf dem Server und ruft `update` auf (Sicherung, Umstellung,
bei Fehlern zurück). Die Tests der Pipeline laufen dabei nicht – nur Stände freigeben, deren Pipeline auf main grün war.

## Aktualisieren

Release-Betrieb:

```sh
deploy/cmx.sh update 1.3.0
```

Ablauf: neue Abbilder laden (fehlen sie, bricht das Update ab, ohne etwas zu verändern) → Sicherung →
Betriebsdateien `deploy/` auf den Tag `v1.3.0` (mit git per `checkout`, sonst Archiv von GitHub; `.env`,
`secrets/` und `backups/` bleiben unberührt) → starten und auf gesunde Container warten. Startet die neue
Version nicht sauber, stellt `update` die vorherige Version wieder her und nennt die Sicherung für `restore`,
falls Migrationen die Datenbank schon umgestellt haben.

**Neustart mitten im Update** (29.12.2026): Die neuen Betriebsdateien liegen zuerst vollständig neben den alten
(`deploy/.neu`) und fest auf der Platte, dann wird jede in einem Schritt getauscht. Vorher kopiert `update` die `.env`
und alle Dateien, die es ersetzt, nach `deploy/.vor-update/` (nur root, nur das letzte Update). Startet der Server
währenddessen hart neu, räumt `update-watch` innert etwa 5 Minuten auf: Lief die neue Version noch nicht, kommt die alte ganz
zurück und das Update lässt sich nochmals auslösen; lief sie schon, wird der Rest eingerichtet. System → Updates zeigt
das Ergebnis. Eine Sicherung heisst erst `cmx-<zeit>.tar.gz`, wenn sie fertig geschrieben und lesbar ist. Das Update
**auf** die erste Version mit diesem Schutz führt noch das alte `cmx.sh` aus; geschützt sind erst die Updates danach. Mit einem
Git-Checkout statt des Archivs gibt es keine Kopie und kein automatisches Zurück.

Entwicklungsbetrieb (Bauen aus dem Quellcode):

```sh
cd /opt/cmx-one && deploy/cmx.sh backup && git pull && deploy/cmx.sh up
```

Migrationen laufen beim Start vorwärts und idempotent. Rückweg: vorherigen Commit auschecken, `up`,
bei Schemaänderungen die Sicherung von vorher mit `restore` zurückspielen.

## Sicherung

**Zusatzdienste (deploy/services):** `services/export.sh` legt täglich um 01:45 (`cmx-services-export.timer`) einen
Export nach `backups/services/` (Datenbank-Abzüge von PatchMon und FleetDM; Stalwart, Uptime Kuma, Beszel
Termix, Newsletter und VPN, die Dienste mit eigener Datei bei kurz angehaltenem Dienst; Frigate- und
Wazuh-Konfiguration; `secrets/` und `.env` ohne Instanzschlüssel, mit ihm verschlüsselt als `zugang.tgz.enc`). Nicht enthalten: Frigate-Aufnahmen, Ereignisse des Wazuh-Indexers. `cmx.sh backup`
und Kopia sichern diesen Export mit; `cmx.sh restore` und `cmx.sh kopia-restore` spielen ihn wieder ein
(`services/export.sh restore <verzeichnis>`).

`deploy/cmx.sh backup` schreibt `backups/cmx-<zeit>.tar.gz` (pg_dump + Dateiablage + Version) und löscht
Sicherungen älter als `CMX_BACKUP_KEEP_DAYS`. Täglich per Cron, z. B.:

```
15 2 * * * /opt/cmx-one/deploy/cmx.sh backup >> /var/log/cmx-backup.log 2>&1
```

`deploy/cmx.sh restore <datei>` spielt Datenbank und Dateiablage zurück (Rückfrage). Geprüft im Kreis
(Datensatz und Datei löschen → zurückspielen → identisch).

### Kopia (verschlüsselt, extern auf eigenem S3)

`CMX_KOPIA=1` in `deploy/.env`, dann `deploy/cmx.sh up`: startet den Sicherungsdienst `backup` (Kopia 0.23.1 mit
geprüftem SHA-256, pg_dump 16, ohne Port und ohne Docker-Socket). In CMX unter **Backup**: S3-Endpunkt (nur https),
Bucket, Präfix, Zugangsschlüssel und Repository-Passwort speichern → „Repository verbinden/erstellen“ → „Jetzt
sichern“. Den Bucket legt CMX One selbst an, mit **Löschsperre** (S3 Object Lock, COMPLIANCE, 30 Tage); jeder Server
braucht seinen eigenen, benannt wie die Adresse von CMX One, darin der Ordner `cmx-one/`. Vorgaben: täglich 03:30, 30 Tages- und 12 Monatsstände. Gesichert werden der Datenbank-Dump,
die Dateiablage (ohne `tmp/`), Pocket ID (SQLite online), der RustDesk-Schlüssel und der Export der Zusatzdienste.
Jede Woche spielt der Dienst den neusten Stand zur Probe zurück, ohne echte Daten zu berühren; scheitert das, kommt ein
System-Ticket (Regel 183). **Repository-Passwort und Instanzschlüssel ausserhalb des Servers aufbewahren**: ohne sie
sind die Sicherungen nicht lesbar.

**Websites** (Regel 186): CMX One holt jede Nacht den neusten Stand jeder Website von den Website-Servern ab und legt ihn im
selben Bucket ab, im Ordner `sites/` neben `cmx-one/`. Einzurichten ist nichts, auf dem Website-Server liegen keine
Zugangsdaten zum Speicher. Vorübergehend braucht der CMX-Server dafür freien Platz: rund das Vierfache der grössten
gepackten Website und 2 GB Reserve. Zurückholen unter **Backup** → Website → „Wiederherstellen“.

Wiederherstellung auf demselben Server: `deploy/cmx.sh kopia-runs` listet die Läufe, `deploy/cmx.sh kopia-restore
<lauf|latest>` stoppt App, Sicherungsdienst, Pocket ID und RustDesk, spielt alles zurück und startet die Dienste wieder.
Hat jemand im Speicher gelöscht, liest ein Zeitpunkt vor dem Löschen als zusätzliches Argument den gesperrten Stand:
`kopia-runs 2027-01-15T02:00:00Z`, `kopia-restore latest 2027-01-15T02:00:00Z`.

**Neuer Server:** `install.sh` starten und „Aus einer Sicherung wiederherstellen“ wählen, aus dem S3-Speicher oder aus
einer Datei `cmx-<zeit>.tar.gz`. Nötig sind die Angaben zum Speicher, das Repository-Passwort und der Instanzschlüssel.
Domain, Pakete, Version und alle Zugänge kommen aus der Sicherung. Der Beitritt zu einem
gemeinsamen VPN gilt nicht weiter: alten Server dort entfernen, neuen Beitrittscode unter System → VPN eingeben. Bei neuer
Adresse auch die Anbieter-Firewall der Website-Server (Port 22) anpassen. Danach nur noch die DNS-Einträge auf den neuen Server
zeigen lassen.
