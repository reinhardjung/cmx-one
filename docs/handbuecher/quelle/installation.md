---
title: CMX One – Installation für Partner
subtitle: Neuer VPS · ein Befehl · alle Dienste
kicker: Installationsanleitung
version: 1.2
date: 31.12.2026
author: CLOUD Meister OÜ
---

## Überblick

Diese Anleitung zeigt, wie ein Partner CMX One auf einem eigenen, neuen Server (VPS) installiert. Die ganze Installation läuft über **einen einzigen Befehl**. Das Installationsskript führt durch alle Schritte, richtet die Zusatzdienste ein und prüft am Schluss, ob alles funktioniert.

### Das Wichtigste in Kürze

| Situation | Wo | Befehl |
|---|---|---|
| Neue Installation | neuer VPS, als root | Installationsbefehl (siehe unten) |
| Update einer laufenden Installation | VPS | `sudo /opt/cmx-one/deploy/cmx.sh update <version>` |
| Installation prüfen | VPS | `sudo /opt/cmx-one/deploy/cmx.sh doctor` |

Der Installationsbefehl für einen neuen Server:

```
curl -fsSL https://raw.githubusercontent.com/reinhardjung/cmx-one/main/install.sh | sudo bash
```

> [!NOTE] Neueste Version
> Das Skript installiert automatisch die neueste veröffentlichte Version von CMX One.<br>
> Es ist keine Versionsnummer nötig.

## Voraussetzungen

### Server

| Punkt | Anforderung |
|---|---|
| Betriebssystem | Ubuntu 22.04 oder 24.04, Debian 12 |
| Architektur | amd64 (x86_64) |
| Zugang | Anmeldung als root mit Passwort (wie vom Anbieter geliefert) |

Die Grösse richtet sich nach den gewählten Paketen. Das Skript zeigt bei der Auswahl sofort, ob der Server reicht:

| Ausbau | CPU | Arbeitsspeicher | Speicher (NVMe/SSD) |
|---|---|---|---|
| Business, Shop oder Web | 4 vCPU | 12 GB (kleine KI 8 GB) | 60 GB frei |
| Mail, Team oder Display | 4 vCPU | 16 GB (kleine KI 12 GB) | 100 GB frei |
| Guard oder Alles | 6 vCPU | 24 GB (kleine KI 16 GB) | 200 GB frei |
| **Empfohlen für Alles** | **8 vCPU** | **32 GB** | **250 GB** |
| Mit KI-Modellen (Ollama) oder Kameras (Frigate) | 12 vCPU | 48–64 GB | 400 GB und mehr |

Das Skript prüft die Werte zu Beginn: Unter 8 GB Arbeitsspeicher oder 60 GB freiem Speicher bricht es ab. Ist der Server für die Auswahl zu klein, warnt es, installiert auf Wunsch aber trotzdem.

> [!TIP] Speicherbedarf von KI und Kameras
> Ein KI-Modell mit 7–8 Milliarden Parametern braucht zusätzlich rund 6–8 GB Arbeitsspeicher. Videoaufnahmen brauchen je Kamera bei Daueraufnahme etwa 20–50 GB pro Woche.

### Domain und DNS

CMX One läuft unter einer **Hauptdomain** des Partners bzw. Kunden. In dieser Anleitung steht `beispiel.ch` immer als Platzhalter für die **eigene Domain**, in Befehlen und Adressen also jeweils durch diese ersetzen. Alle Adressen sind fest vorgegeben:

| Adresse | Zweck |
|---|---|
| `one.beispiel.ch` | CMX One (die App) |
| `login.beispiel.ch` | Anmeldung (Pocket ID) |
| `term.beispiel.ch` | Terminal (Termix) |
| `git.beispiel.ch` | Git für Websites (Forgejo) |
| `uptime.beispiel.ch` | Verfügbarkeit (Uptime Kuma) |
| `beszel.beispiel.ch` | Server-Ressourcen (Beszel) |
| `patch.beispiel.ch` | Updates (PatchMon) |
| `secure.beispiel.ch` | Sicherheit (Wazuh) |
| `fleet.beispiel.ch` | Geräte (FleetDM) |
| `meet.beispiel.ch` | Videokonferenz (MiroTalk) |
| `video.beispiel.ch` | Videoüberwachung (Frigate) |
| `vpn.beispiel.ch` | VPN für Verwaltung und SSH (NetBird) |
| `display.beispiel.ch` | Bildschirme (in CMX One enthalten) |
| `mail.beispiel.ch` | Mail und Kalender (Stalwart) |
| `webmail.beispiel.ch` | Webmail (Mails im Browser) |
| `remote.beispiel.ch` | Fernwartung (RustDesk) |
| `news.beispiel.ch` | Newsletter (Listmonk) |
| `stats.beispiel.ch` | Besucherstatistik der Websites (Umami) |
| `shop.beispiel.ch` | Online-Shop |
| `portal.beispiel.ch` | Kundenportal |
| `help.beispiel.ch` | Hilfeseite für Kunden |
| `karte.beispiel.ch` | Digitale Visitenkarten |
| `forms.beispiel.ch` | Formulare der Websites |

> [!TIP] Am einfachsten: ein Wildcard-Eintrag für alle Adressen
> Beim Domain-Anbieter **vor** der Installation einen A-Eintrag `*.beispiel.ch` auf die IP des neuen Servers anlegen. Dieser eine Eintrag gilt für **alle** Adressen oben, also auch für `one.` und `login.`. Einzelne Einträge sind nicht nötig, und das Skript richtet alle Dienste ohne Rückfrage ein.<br>
> Nicht betroffen ist die Hauptdomain `beispiel.ch` selbst (und `www.`): Die Website kann bei ihrem bisherigen Anbieter bleiben. Gibt es für eine der Adressen oben bereits einen eigenen Eintrag, gilt dieser statt des Wildcard-Eintrags – er muss dann ebenfalls auf den neuen Server zeigen oder gelöscht werden.

### Auf dem eigenen Rechner

- Ein **SSH-Schlüsselpaar**, z. B. `~/.ssh/cmx-one` (privat) und `~/.ssh/cmx-one.pub` (öffentlich). Wie man es erstellt, steht im nächsten Abschnitt.
- Ein Gerät mit **Passkey** (Face ID, Touch ID oder Windows Hello) für die erste Anmeldung als Administrator.
- Ein **Passwort-Manager** für den Instanzschlüssel.

### SSH-Schlüssel erstellen

Falls noch kein Schlüsselpaar vorhanden ist, auf dem eigenen Rechner im Terminal (macOS, Linux oder Windows PowerShell) ausführen:

```
ssh-keygen -t ed25519 -f ~/.ssh/cmx-one -C "CMX One"
```

| Teil | Bedeutung |
|---|---|
| `-t ed25519` | moderner, sicherer Schlüsseltyp |
| `-f ~/.ssh/cmx-one` | Dateiname: daraus entstehen `cmx-one` (privat) und `cmx-one.pub` (öffentlich) |
| `-C "CMX One"` | Beschreibung, damit man den Schlüssel später wiedererkennt (frei wählbar) |

Danach fragt `ssh-keygen` nach einer **Passphrase** (zweimal):

- **Mit Passphrase (empfohlen):** Der private Schlüssel ist zusätzlich mit einem Passwort geschützt. Wird der Rechner gestohlen, ist der Schlüssel ohne Passphrase wertlos. Auf dem Mac merkt sich der Schlüsselbund die Passphrase, sodass man sie nur einmal eingibt.
- **Ohne Passphrase:** Zweimal Enter drücken. Die Anmeldung geht ohne Rückfrage, der private Schlüssel ist dann aber nur durch den Rechner selbst geschützt.

Für die Installation funktionieren beide Varianten. Das Installationsskript braucht nur den **öffentlichen** Schlüssel und fragt nie nach der Passphrase.

Den öffentlichen Schlüssel anzeigen (diese eine Zeile fragt das Skript später ab):

```
cat ~/.ssh/cmx-one.pub
```

> [!WARNING] Nur den öffentlichen Schlüssel weitergeben
> Ins Installationsskript gehört nur der Inhalt von `cmx-one.pub` (beginnt mit `ssh-ed25519`). Die Datei `cmx-one` ohne Endung ist der private Schlüssel: Sie bleibt immer auf dem eigenen Rechner und wird nie weitergegeben.

## Installation Schritt für Schritt

### Am Server anmelden

Auf dem eigenen Rechner ein Terminal öffnen und mit dem Root-Passwort des Anbieters anmelden:

```
ssh root@<IP-des-Servers>
```

### Installationsskript starten

```
curl -fsSL https://raw.githubusercontent.com/reinhardjung/cmx-one/main/install.sh | sudo bash
```

Das Skript zeigt oben eine Leiste mit 11 Schritten. **Zuerst stellt es alle Fragen, danach läuft die Installation ohne weitere Eingabe bis zum Ende durch.** Ungültige Antworten fragt es sofort nochmals. Enter übernimmt immer die Vorgabe in Klammern.

### Fragen des Skripts

| Frage | Was eingeben |
|---|---|
| Pakete | Alles ist vorgewählt. Buchstabe oder Leertaste schaltet ein Paket an oder aus, `K` wechselt zwischen grosser und kleiner KI, Enter weiter, `Q` beendet. Später änderbar unter **System → Pakete** |
| Womit verschickst du deine Rechnungen? | nur bei Business ohne Mail: bestehendes Postfach oder eigener Mailserver |
| Hostname | am besten gleich die Hauptdomain, z. B. `beispiel.ch` |
| Zeitzone | `y` für Zürich |
| Benutzername auf dem Server | Enter für `cloudmeister` oder ein eigener Name |
| Öffentlicher SSH-Schlüssel | den Inhalt der Datei `~/.ssh/cmx-one.pub` (eine Zeile, beginnt mit `ssh-ed25519`) |
| Name des privaten Schlüssels | leer lassen, dann sucht der Anmeldebefehl die Datei selbst |
| Hauptdomain | wird aus dem Hostnamen vorgeschlagen, mit Enter übernehmen |
| Vorname, Nachname, E-Mail, Benutzername | dein Administratorkonto; an die E-Mail (bei einem anderen Anbieter) geht nach der Installation auch die Übersicht, ohne Passwörter |
| Adressschema | nur mit Mail: wie die Postfächer der Benutzer heissen: `1` vorname@, `2` vorname.nachname@, `3` nachname@ |
| Betreiber-Schlüssel (age1…) | in der Regel leer lassen, dann wird der Instanzschlüssel am Schluss angezeigt |
| Notzugang (IPv4) | feste IP-Adressen, die ohne VPN auf Verwaltung und SSH dürfen; `-` für keine |

Nach der Hauptdomain prüft das Skript sofort **alle** Adressen und nennt genau, welche noch nicht auf den Server zeigen. Ohne App und Anmeldung geht es nicht weiter; fehlen nur Zusatzdienste, lassen sie sich mit `w` auf später verschieben.

### SSH-Anmeldung bestätigen

Das Skript legt einen eigenen Benutzer mit dem SSH-Schlüssel an und lässt die Anmeldung einmal testen. Das ist der letzte Handgriff vor der Installation und geht nur jetzt: Gleich zu Beginn der Installation werden root und die Passwort-Anmeldung gesperrt.

1. Auf dem eigenen Rechner ein **zweites Terminal** öffnen und den angezeigten Anmeldebefehl **komplett** einfügen.
2. Das Skript erkennt die Anmeldung und läuft im ersten Terminal von selbst weiter.
3. Der zweite angezeigte Block ist freiwillig: Er trägt den Server in `~/.ssh/config` ein, danach reicht `ssh <hostname>` (z. B. `ssh beispiel`).

> [!WARNING] Erstes Terminal offen lassen
> Klappt die Anmeldung nicht, wird nichts gesperrt: mit `n` einen anderen Schlüssel eingeben, mit `q` abbrechen.

### Zusammenfassung und Installation

Das Skript zeigt alle Angaben auf einen Blick. Mit den Pfeiltasten und Enter wählen: **Jetzt installieren**, **Angaben ändern** oder **Abbrechen**.

Danach richtet es ohne weitere Fragen ein:

- Firewall, automatische Sicherheitsupdates, Docker, CMX One und das Administratorkonto (noch bevor die Anmeldung aus dem Internet erreichbar ist)
- Überwachung und Sicherheit: Uptime Kuma, Beszel, PatchMon, Wazuh, FleetDM
- Terminal (Termix) mit Anmeldung über Pocket ID, Fernwartung (RustDesk)
- Videokonferenz (MiroTalk), Videoüberwachung (Frigate), VPN (NetBird)
- Mail und Kalender (Stalwart), Git für Websites (Forgejo), lokale KI (Ollama)
- tägliche Sicherung um 02:15 Uhr

Bricht etwas ab, das Skript einfach nochmals starten (`sudo cmx-install`). Die Angaben bleiben erhalten, es fragt nicht nochmals.

### Abschluss

Am Ende läuft automatisch die Prüfung `doctor` (siehe nächstes Kapitel). Danach zeigt das Skript gesammelt, was nur du erledigen kannst:

1. **Instanzschlüssel** in den Passwort-Manager kopieren.
2. Den **einmaligen Anmeldelink** im Browser öffnen, auf **Anmelden** und dann auf **Passkey hinzufügen** klicken. Er gilt eine Stunde. Ist er abgelaufen, zeigt `n` einen neuen.

> [!WARNING] Instanzschlüssel sichern
> Ohne diesen Schlüssel sind Tresor und gespeicherte Zugangsdaten nicht mehr lesbar, auch nicht aus einer Sicherung. Den Schlüssel nicht auf dem Server aufbewahren.

> [!NOTE] Passkey verloren?
> Auf dem Server gibt dieser Befehl einen neuen einmaligen Anmeldelink aus:<br>
> `sudo docker exec cmx-one-pocket-id-1 /app/pocket-id one-time-access-token <benutzername>`

## Nach der Installation

### Installation prüfen

```
sudo /opt/cmx-one/deploy/cmx.sh doctor
```

Die Prüfung ändert nichts. Sie zeigt für Anwendung, DNS/HTTPS und alle Dienste ein ✓ oder ✗. Unter jedem ✗ steht mit → der Befehl, der den Punkt behebt. Die Hinweise der Reihe nach abarbeiten und `doctor` erneut ausführen, bis „Alles in Ordnung“ erscheint.

> [!NOTE] Immer mit sudo
> Nach der Installation ist root gesperrt. Man meldet sich mit dem eigenen Benutzer an, und alle Befehle auf dem Server brauchen `sudo` davor.

### Mail und Kalender (Stalwart)

Stalwart ist der Mailserver von CMX One. Die Mails lassen sich auf zwei Wegen abrufen: im Browser (Webmail) oder mit einer Mail-App auf Computer und Handy. Beide Wege sind gleichzeitig nutzbar und zeigen dasselbe Postfach.

| Adresse | Wofür | Anmeldung |
|---|---|---|
| `webmail.beispiel.ch` | Webmail: Mails im Browser lesen und schreiben | E-Mail-Adresse und Passwort des Postfachs |
| `mail.beispiel.ch` | Server für Mail-Apps (IMAP, SMTP, Kalender, Kontakte) | E-Mail-Adresse und Passwort des Postfachs |
| `mail.beispiel.ch` im Browser | Verwaltung von Stalwart | nur Gruppe `cmx_admin` (Pocket ID) |

#### Webmail im Browser

`https://webmail.beispiel.ch` öffnen und mit der vollen E-Mail-Adresse und dem Passwort des Postfachs anmelden. Das Webmail (Bulwark: Mail, Kalender, Kontakte und Dateien) wird bei der Installation automatisch eingerichtet, es ist nichts weiter zu tun. In CMX One führt das Symbol **Webmail** unten in der Fusszeile direkt dorthin.

#### Mail-App auf Computer und Handy

Apple Mail, Outlook, Thunderbird, iPhone und Android richten sich **selbst ein**: Beim Hinzufügen des Kontos nur E-Mail-Adresse und Passwort eingeben, die App findet die übrigen Einstellungen selbst (über `autoconfig.` und `autodiscover.`, beide vom Wildcard-Eintrag abgedeckt). Fragt eine App doch nach den Servern:

| Einstellung | Wert |
|---|---|
| Server (eingehend und ausgehend) | `mail.beispiel.ch` |
| IMAP | Port 993, SSL/TLS |
| SMTP | Port 465 (SSL/TLS) |
| Benutzername | die volle E-Mail-Adresse |

#### Mail-DNS eintragen

Damit Mails ankommen und nicht im Spam landen, die DNS-Einträge von Stalwart (MX, SPF, DKIM, DMARC) beim Domain-Anbieter eintragen. Sie stehen in:

```
sudo sh -c 'cat /opt/cmx-one/deploy/secrets/mail-dns-*.txt'
```

Der Befehl funktioniert unverändert für jede Domain, es muss nichts angepasst werden.

> [!WARNING] Bestehende Mail der Domain
> Der MX-Eintrag bestimmt, wo die Mails der Domain ankommen. Läuft die Mail von `beispiel.ch` bereits bei einem anderen Anbieter, den MX-Eintrag erst umstellen, wenn Stalwart diese Mail wirklich übernehmen soll – sonst kommen die Mails ab sofort auf dem neuen Server an.

### Eigener Server im Terminal

Der eigene Server erscheint **automatisch** im Terminal (Termix), im Ordner der eigenen Domain. Das Skript richtet dafür den CMX-Zugang ein, und CMX One trägt den Server kurz nach dem Start selbst in Termix ein. Es ist kein Klick nötig.

Unter **Server** zeigt die Kachel **CMX-Zugang** den Zustand an. Mit **„Zugang prüfen“** lässt er sich jederzeit von Hand nachprüfen.

### Zusatzdienste erneut einrichten

Fehlte bei der Installation das DNS, oder meldet `doctor` einen Dienst als nicht eingerichtet:

```
cd /opt/cmx-one/deploy && sudo services/setup.sh
```

Der Befehl kann gefahrlos mehrfach ausgeführt werden. Was schon eingerichtet ist, bleibt erhalten.

## Sicherung (Backup)

CMX One sichert auf zwei Arten. Für den Ernstfall zählt die zweite, denn nur sie liegt ausserhalb des Servers.

- **Lokale Sicherung:** täglich um 02:15 Uhr automatisch, auf dem Server selbst, 14 Tage aufbewahrt.
- **Kopia (verschlüsselt):** nach eigenem Zeitplan auf einem eigenen **S3-Speicher** ausserhalb des Servers.

> [!WARNING] Ohne S3 keine echte Sicherung
> Die lokale Sicherung hilft bei einem Bedienfehler, aber nicht, wenn der Server ausfällt oder gelöscht wird. Für eine echte Sicherung braucht es einen S3-Speicher bei einem anderen Anbieter.

### Was man braucht

Einen **S3-kompatiblen Objektspeicher** mit einem leeren Bucket, z. B. Exoscale Object Storage (Schweiz), Infomaniak Swiss Backup oder hosttech Storage. Vom Anbieter braucht man:

| Angabe | Beispiel |
|---|---|
| S3-Endpunkt (nur https) | `https://sos-ch-dk-2.exo.io` |
| Region (optional) | `ch-dk-2` |
| Bucket | `cmx-backup-beispiel` |
| Präfix (optional) | `cmx-one/` |
| Access Key ID | vom Anbieter erzeugt |
| Secret Access Key | vom Anbieter erzeugt |

Dazu legt man selbst ein **Repository-Passwort** fest. Damit verschlüsselt Kopia alle Sicherungen, bevor sie den Server verlassen.

> [!WARNING] Repository-Passwort und Instanzschlüssel aufbewahren
> Ohne Repository-Passwort sind die Sicherungen nicht lesbar, ohne Instanzschlüssel nicht die darin gespeicherten Zugangsdaten. Beide gehören in den Passwort-Manager, nie nur auf den Server.

### Einrichten

1. In CMX One links **Backup** öffnen.
2. S3-Endpunkt, Region, Bucket, Präfix, Access Key ID und Secret Access Key eintragen.
3. Ein Repository-Passwort festlegen und wiederholen.
4. **„Repository verbinden/erstellen“** klicken.
5. **„Täglich automatisch sichern“** einschalten, Uhrzeit und Aufbewahrung wählen.
6. Einmal **„Jetzt sichern“** klicken und prüfen, ob die Sicherung erscheint.

Gesichert werden die Datenbank, die Dateiablage, die Anmeldung (Pocket ID), der Fernwartungs-Schlüssel und die Daten der Zusatzdienste.

### Zurückspielen auf demselben Server

```
sudo /opt/cmx-one/deploy/cmx.sh kopia-runs
sudo /opt/cmx-one/deploy/cmx.sh kopia-restore latest
```

Der erste Befehl listet die vorhandenen Sicherungen. Der zweite spielt die neueste zurück (statt `latest` geht auch die Nummer einer bestimmten Sicherung). Er fragt vorher nach, weil Datenbank und Dateiablage ersetzt werden.

### Umzug auf einen neuen Server

So kommen die Daten eines alten Servers auf einen neuen:

1. Den neuen Server ganz normal installieren (Kapitel 3).
2. Den **Instanzschlüssel des alten Servers** aus dem Passwort-Manager einspielen:

```
sudo nano /opt/cmx-one/deploy/secrets/instance_key
sudo /opt/cmx-one/deploy/cmx.sh up
```

3. In CMX One unter **Backup** **dieselben** S3-Angaben und **dasselbe** Repository-Passwort wie beim alten Server eintragen und **„Repository verbinden/erstellen“** klicken.
4. Die Sicherung zurückspielen:

```
sudo /opt/cmx-one/deploy/cmx.sh kopia-restore latest
```

5. Mit `sudo /opt/cmx-one/deploy/cmx.sh doctor` prüfen.

> [!NOTE] Neue IP-Adresse
> Hat der neue Server eine andere IP-Adresse, den Wildcard-Eintrag `*.beispiel.ch` beim Domain-Anbieter auf die neue IP umstellen.

## Betrieb

### Wichtige Befehle

| Zweck | Befehl |
|---|---|
| Status (Container, Version) | `sudo /opt/cmx-one/deploy/cmx.sh status` |
| Prüfung mit Hinweisen | `sudo /opt/cmx-one/deploy/cmx.sh doctor` |
| Neue Version einspielen | `sudo /opt/cmx-one/deploy/cmx.sh update <version>` |
| Protokolle der App | `sudo /opt/cmx-one/deploy/cmx.sh logs app` |
| Sofort sichern | `sudo /opt/cmx-one/deploy/cmx.sh backup` |
| Sicherung zurückspielen | `sudo /opt/cmx-one/deploy/cmx.sh restore <datei>` |

### Update

`update` sichert zuerst den laufenden Stand, lädt dann die neue Version und startet sie. Startet die neue Version nicht sauber, geht CMX One automatisch auf die alte Version zurück.

```
sudo /opt/cmx-one/deploy/cmx.sh update 1.0.4
cd /opt/cmx-one/deploy && sudo services/setup.sh
sudo /opt/cmx-one/deploy/cmx.sh doctor
```

> [!TIP] Woran erkenne ich, wo ich bin?
> Am Anfang der Terminal-Zeile: steht dort der eigene Rechner, ist man lokal. Steht dort der Benutzer und Name des Servers, ist man auf dem Server. Alle Befehle in dieser Anleitung gehören auf den **Server**, ausser `ssh-keygen` und `ssh`.

### Hilfe

Bei Problemen die Ausgabe von `doctor` und das Installationsprotokoll an CLOUD Meister OÜ senden:

```
sudo /opt/cmx-one/deploy/cmx.sh doctor
sudo tail -n 100 /var/log/cmx-install.log
```
