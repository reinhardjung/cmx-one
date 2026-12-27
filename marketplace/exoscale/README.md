# Server-Vorlage für den Marktplatz von Exoscale

Der Kunde startet daraus bei Exoscale einen Server und richtet CMX One mit einem Befehl ein. Den Server zahlt er direkt
an Exoscale, CMX One selbst ist gratis (AGPL-3.0).

## Was drin ist

Ubuntu 24.04 mit allen Updates, Docker, der Befehl `cmx-start` und ein Hinweis nach der Anmeldung. Mehr nicht:

- **Keine Schlüssel und Kennwörter.** `cleanup.sh` löscht am Schluss alles, was pro Server eigen sein muss (SSH-Schlüssel
  des Servers, Kennung, Docker-Kennung, Benutzer des Baus), und prüft das. Bleibt etwas zurück, bricht der Bau ab.
- **Keine Programme von Dritten.** CMX One und die Zusatzdienste lädt erst der Installer auf dem Server des Kunden, direkt
  bei den Herstellern. Wir geben sie also nicht selbst weiter.
- **Nicht an eine Version gebunden.** `cmx-start` holt immer den aktuellen Installer. Ein neues CMX-Release braucht darum
  keine neue Vorlage; neu gebaut wird für Updates von Ubuntu und Docker, am besten monatlich.

## Bauen

GitHub → Actions → «Server-Vorlage» → «Run workflow». Oder auf einem Linux-Rechner mit Packer, QEMU, xorriso und
OpenSSH: `marketplace/exoscale/build.sh`, ohne KVM mit `CMX_ACCEL=tcg` davor (deutlich langsamer).

Ergebnis in `build/`: `cmx-one-<Datum>.qcow2` und `image.yaml` mit den Angaben, die Exoscale verlangt. `source` darin ist
die öffentliche https-Adresse, unter der die Datei liegt. `family` vergibt Exoscale beim ersten Mal, danach bleibt es gleich.

`check.sh` startet danach zwei Server aus der Vorlage und prüft Anmeldung, Docker, wachsende Disk und dass beide eigene
Schlüssel haben. Der Lauf auf GitHub macht das von selbst.

Vorgaben: [technisch](https://community.exoscale.com/vendor/marketplace-templ-tech),
[Ablauf](https://community.exoscale.com/vendor/marketplace-templ),
[eigene Vorlagen](https://community.exoscale.com/product/compute/instances/how-to/custom-templates/index.md).

## Was der Kunde bei Exoscale einstellt

Mindestens 16 GB RAM und 150 GB Disk, empfohlen 8 vCPU, 32 GB und 250 GB. Unter 60 GB freier Disk bricht der Installer ab.

Eingehend ist bei Exoscale alles gesperrt, bis es in der Security Group steht:

| Port | Wofür |
|---|---|
| 22/tcp | SSH für die Einrichtung, am besten nur von der eigenen Adresse |
| 80/tcp, 443/tcp, 443/udp | CMX One und alle Seiten |
| 3478/udp | VPN (NetBird) |
| 40000–40100/udp und tcp | Videokonferenzen |
| 25, 465, 993, 4190/tcp | Mailserver |
| 21115–21117/tcp, 21116/udp | Fernwartung (RustDesk) |
| 1514, 1517/tcp | Sicherheitsüberwachung anderer Server (Wazuh) |

Ausgehend sperrt Exoscale den Mailversand. Freigeben lässt er sich im Portal bei den Security Groups. Ohne Freigabe
verschickt der eigene Mailserver nichts.

## Vor der Veröffentlichung auf Exoscale prüfen

Hier geht das ohne Konto nicht: Start auf einem echten Server mit 16 und 32 GB, ganze Einrichtung bis zur Anmeldung,
Neustart, «Reset password» im Portal vor und nach der Einrichtung, Update, Sicherung und Wiederherstellung.
