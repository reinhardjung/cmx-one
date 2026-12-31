---
title: CMX One – Sicherung und Wiederherstellung
subtitle: Schlüssel ablegen · sichern · prüfen · auf einem neuen Server zurückholen
kicker: Anleitung Schritt für Schritt
version: 1.3 (ab CMX One 1.0.84)
date: 31.12.2026
author: CLOUD Meister OÜ
---

## Das Wichtigste zuerst

Diese Anleitung führt dich von der frischen Installation bis zum Ernstfall, wenn der Server weg ist. Arbeite die Schritte von oben nach unten ab.

> [!NOTE] Gilt ab CMX One 1.0.83
> Hast du eine ältere Version, aktualisiere zuerst. Sicherungen aus älteren Versionen kann der Installer nicht zurückholen.

### So funktioniert es

CMX One verschlüsselt jede Nacht alle Daten und legt sie in einem **S3-Speicher** ab, also ausserhalb des Servers. Eine **Löschsperre** schützt jede Sicherung 30 Tage lang. In dieser Zeit kann sie niemand löschen, auch kein Angreifer mit deinen Zugangsdaten. Jede Woche probt CMX One das Zurückspielen.

### Diese drei Dinge gehören in den Passwort-Manager

| Was | Wofür | Woher |
|---|---|---|
| **Instanzschlüssel** | Öffnet Tresor und Zugangsdaten in der Sicherung | Zeigt der Installer am Schluss (Kapitel 2) |
| **Repository-Passwort** | Öffnet die Sicherungen im Speicher | Legst du selbst fest (Kapitel 3) |
| **Zugang zum S3-Speicher** | Damit findet der neue Server die Sicherungen | Vom Speicher-Anbieter (Kapitel 3) |

> [!WARNING] Fehlt eines davon, kommst du nicht mehr an deine Daten
> Niemand kann den Instanzschlüssel oder das Repository-Passwort ersetzen, auch wir nicht. Lege alles in den Passwort-Manager und nie nur auf den Server. Gib nichts davon per E-Mail oder Chat weiter.

Bewahre dort auch eine Kopie deines **SSH-Schlüssels** auf (Ordner `.ssh` auf dem Mac).

### So liest du diese Anleitung

- Das meiste klickst du in CMX One an. Nur an wenigen Stellen brauchst du ein Terminal.
- Ein Kasten mit **MAC** gehört ins Programm «Terminal» auf deinem Mac. Du öffnest es mit Befehl + Leertaste, dann «Terminal» eintippen und Enter.
- Ein Kasten mit **SERVER** gehört ins selbe Fenster, sobald du verbunden bist.
- Mach erst weiter, wenn du siehst, was unter **«Das muss erscheinen»** steht.
- Ersetze `one.beispiel.ch` durch die Adresse deines CMX One.

## Nach der Installation: Instanzschlüssel ablegen

### Schlüssel kopieren

Lege im Passwort-Manager einen Eintrag «CMX One» mit dem Namen des Servers an. Der Installer zeigt den Instanzschlüssel ganz am Schluss in gelber Schrift. Kopiere ihn von dort in den Eintrag. Er hat 44 Zeichen und endet mit `=`.

> [!NOTE] Fenster schon geschlossen?
> Dieser Befehl legt den Schlüssel direkt in die Zwischenablage, ohne ihn anzuzeigen. Ist der Server nur über das VPN erreichbar, schalte vorher die NetBird-App ein. Heisst dein Benutzer auf dem Server anders als `cloudmeister`, setze deinen Namen ein.

```mac
ssh -i ~/.ssh/cmx-one cloudmeister@one.beispiel.ch \
  sudo cat /opt/cmx-one/deploy/secrets/instance_key | pbcopy
```

**Das muss erscheinen:** nichts. Füge den Schlüssel danach im Passwort-Manager ein und speichere.

### Prüfen, ob er richtig gespeichert ist

Verbinde dich mit dem Server:

```mac
ssh -i ~/.ssh/cmx-one cloudmeister@one.beispiel.ch
```

```server
sudo -i
```

**Das muss erscheinen:** Die Zeile endet jetzt mit `#`.

Kopiere den Schlüssel **aus dem Passwort-Manager**. Beim Einfügen bleibt die Zeile leer. Das ist Absicht.

```server
read -rsp "Instanzschlüssel einfügen: " I; echo
```

```server
cd /opt/cmx-one/deploy
[ "$I" = "$(cat secrets/instance_key)" ] && echo STIMMT || echo FALSCH
```

**Das muss erscheinen:** `STIMMT`. Steht dort `FALSCH`, kopiere den Schlüssel nochmals ganz und wiederhole die Prüfung.

## Sicherung einrichten

Das dauert etwa zehn Minuten und geht ganz per Klick.

### Beim Speicher-Anbieter

1. Bestelle einen **S3-Speicher** mit «Object Lock» (Löschsperre). Frag im Zweifel den Anbieter, ob er das unterstützt.
2. Erstelle dort einen Zugang für S3. Du erhältst eine **Access Key ID** und einen **Secret Access Key**.
3. Notiere den **Endpunkt** und, falls angegeben, die **Region**.
4. Lege selbst **keinen** Bucket an. Das macht CMX One, sonst fehlt die Löschsperre.

> [!TIP] Am besten bei einem anderen Anbieter
> Liegt der Speicher nicht beim selben Anbieter wie der Server, trifft dich ein Ausfall oder ein gesperrtes Konto nicht doppelt.

### In CMX One eintragen

Öffne **System → Backup** und klicke oben rechts auf das **Zahnrad**.

| Feld | Was hineinkommt |
|---|---|
| S3-Endpunkt | vom Speicher-Anbieter, zum Beispiel `s3.beispiel.ch` |
| Region | vom Speicher-Anbieter, sonst leer |
| Bucket | die Adresse dieses CMX One, zum Beispiel `one.beispiel.ch`. Jeder Server braucht einen eigenen. |
| Präfix | `cmx-one/` |
| Access Key ID, Secret Access Key | vom Speicher-Anbieter |
| Repository-Passwort (zweimal) | ein neues, langes Passwort aus dem Passwort-Manager, mindestens 12 Zeichen |
| Täglich automatisch sichern | eingeschaltet, 03:30 |
| Aufbewahrung | 30 Tage und 12 Monatsstände |
| Löschsperre | eingeschaltet |

> [!WARNING] Zuerst in den Passwort-Manager, dann speichern
> Lege **alle** diese Angaben im Eintrag «CMX One» ab, auch Endpunkt, Region, Bucket und Präfix. Im Ernstfall fragt der neue Server genau danach. Das Repository-Passwort lässt sich nach dem Verbinden nicht mehr ändern.

1. Klicke auf **Speichern**. Fragt CMX One nach deinem Passkey, bestätige ihn.
2. Klicke auf **Repository verbinden/erstellen**.

**Das muss erscheinen:** unter «Aufträge» steht «Erfolgreich», und die Kachel **Löschsperre** zeigt «Aktiv».

> [!NOTE] War dein Speicher schon vor 1.0.83 verbunden?
> Dann sichert CMX One wie bisher weiter, aber ohne Löschsperre. Für die Sperre braucht es einen neuen Bucket. Trage einen neuen Namen ein, schalte die Löschsperre ein und verbinde neu.

## Erste Sicherung und Kontrolle

### Heute: erste Sicherung

Klicke unter **System → Backup** auf **Jetzt sichern**.

**Das muss erscheinen:** unter «Aufträge» die Sicherung mit «Erfolgreich» und darunter ein neuer Eintrag in der Liste.

> [!WARNING] Am ersten Tag ist die Sicherung noch nicht vollständig
> Unter «Aufträge» steht deshalb «noch ohne Zugangsdaten und Zusatzdienste». Für einen neuen Server reicht erst die Sicherung der nächsten Nacht. Das gilt auch am Tag des Updates auf 1.0.83. Dort kann die Sicherung deshalb «Fehlgeschlagen» melden, obwohl Datenbank und Dateien gesichert sind. Mach morgen unbedingt die folgende Kontrolle.

### Morgen: die wichtige Kontrolle

1. Öffne **System → Backup**. In der Liste steht eine Sicherung von heute Nacht um 03:30 Uhr.
2. Klicke auf **Prüfen**. CMX One spielt die neuste Sicherung in eine getrennte Umgebung zurück und liest sie. An deinen Daten ändert sich nichts.

**Das muss erscheinen:** unter «Aufträge» die Prüfung mit «Erfolgreich» und einem Text, der mit «Zurückspielen geprobt» beginnt und mit **«Zugangsdaten»** aufhört.

> [!WARNING] Das Wort «Zugangsdaten» fehlt?
> Dann lässt sich aus dieser Sicherung noch kein neuer Server aufbauen. Warte eine weitere Nacht und prüfe nochmals. Fehlt es dann immer noch, melde dich bei der Person, die deinen Server betreut.

### Ab jetzt von selbst

- **Jede Nacht um 03:30** sichert CMX One.
- **Jede Woche** probt CMX One das Zurückspielen. Das Datum steht auf der Kachel **Zurückspielen geprobt**.
- **Klappt die Probe nicht** oder ist die letzte zu alt, eröffnet CMX One ein System-Ticket.

Schau trotzdem einmal im Monat auf die Seite. Letzte Sicherung von heute, Löschsperre «Aktiv», Probe jünger als zehn Tage: Dann ist alles gut.

## Ernstfall: alles auf einen neuen Server

Der alte Server ist weg oder wird ersetzt. Rechne mit ein bis zwei Stunden. Du brauchst den Passwort-Manager und deinen SSH-Schlüssel.

### Neuen Server bereitstellen

1. Bestelle einen frischen Server mit **Ubuntu 24.04**, mindestens so gross wie der alte.
2. Läuft der alte Server noch, schalte ihn jetzt aus. Sonst arbeiten zwei Server gleichzeitig.
3. Trage beim Domain-Anbieter die neue IP-Adresse ein, überall wo die alte stand. Bei CMX One ist das meistens der Eintrag `*.beispiel.ch`.
4. Hat dein Anbieter eine eigene Firewall, richte dort dieselben Regeln ein wie beim alten Server.

> [!WARNING] Die Domain muss gleich bleiben
> Die Passkeys gelten nur für `login.beispiel.ch`. Mit einer anderen Domain kann sich niemand mehr anmelden.

### Installer starten

Ersetze `NEUE-IP` durch die Adresse des neuen Servers. Das Passwort für `root` steht in der E-Mail deines Anbieters.

```mac
ssh root@NEUE-IP
```

```server
U=https://raw.githubusercontent.com/reinhardjung/cmx-one
curl -fsSL $U/main/install.sh | bash
```

Lass dieses Fenster bis zum Schluss offen.

### Sicherung auswählen

1. **Was soll auf diesen Server?** Wähle **1, «CMX One»**.
2. **Was möchtest du tun?** Wähle **2, «Aus einer Sicherung wiederherstellen»**.
3. **Wo liegt die Sicherung?** Wähle **1, «Im S3-Speicher»**.

Die folgenden Antworten kopierst du aus dem Passwort-Manager:

| Frage | Deine Antwort |
|---|---|
| S3-Endpunkt | wie in Kapitel 3 |
| Region | wie in Kapitel 3, sonst Enter |
| Bucket | wie in Kapitel 3, zum Beispiel `one.beispiel.ch` |
| Präfix | Enter (`cmx-one/`) |
| Access Key ID, Secret Access Key | Zugang zum Speicher. Beim Secret bleibt die Zeile leer. |
| Repository-Passwort | Die Zeile bleibt leer. |
| Welcher Stand soll zurück? | Enter für den neusten |
| Instanzschlüssel | Die Zeile bleibt leer. |

**Das muss erscheinen:** `Instanzschlüssel passt`

> [!NOTE] Welchen Stand nehmen?
> Meistens den neusten. Wurde der Server angegriffen oder etwas Wichtiges gelöscht, nimm einen Stand von **vorher**. Mit «Ein älterer Stand» gibst du ein Datum ein.

### Server und SSH-Zugang

Der Installer fragt gleich nach deinem öffentlichen SSH-Schlüssel. Öffne auf dem Mac ein zweites Fenster (Befehl + N) und lege ihn in die Zwischenablage:

```mac
cat ~/.ssh/cmx-one.pub | pbcopy
```

| Frage | Deine Antwort |
|---|---|
| Hostname | deine Hauptdomain, zum Beispiel `beispiel.ch` |
| Zeitzone | `y` für Zürich |
| Benutzername auf dem Server | Enter (`cloudmeister`) |
| Öffentlicher SSH-Schlüssel | aus der Zwischenablage einfügen, siehe oben |
| Dateiname des Schlüssels | Enter |
| Enter = erneut prüfen | Die Domain zeigt noch nicht auf den neuen Server. Einige Minuten warten, dann Enter. |
| Notzugang (IPv4) | deine feste IP-Adresse. Hast du keine, tippe `-` und Enter. |

Domain, Pakete, Version und alle Zugänge kommen aus der Sicherung.

> [!WARNING] Den Notzugang nicht vergessen
> Nach dem Wiederherstellen kommst du unter Umständen nur noch über das VPN ins Terminal und per SSH auf den Server. Mit deiner festen IP-Adresse als Notzugang geht es auch ohne. Hast du keine feste Adresse, öffnest du den Zugang später in CMX One unter **System → VPN** mit **Notzugang öffnen**.

### Prüfen und starten

1. Der Installer zeigt eine Zeile, die mit `ssh` beginnt. Kopiere sie ganz und füge sie auf dem **Mac** im zweiten Fenster ein. Bei der Rückfrage tippst du `yes`. Der Installer merkt es selbst und fährt weiter.
2. Danach zeigt er eine Zusammenfassung mit **«Wiederherstellen: Stand vom …»**. Prüfe Datum und Domain.
3. Wähle **1, «Jetzt installieren»**. Ab hier fragt der Installer nichts mehr.

**Das muss erscheinen:** ganz am Schluss `Wiederhergestellt ist der Stand vom …`

Mach jetzt die Endkontrolle in Kapitel 6. Den alten Server schaltest du nicht mehr ein.

## Endkontrolle

Öffne `one.beispiel.ch` im Browser und hake ab.

### Am selben Tag

- ☐ Ich kann mich mit meinem **bisherigen Passkey** anmelden.
- ☐ Im **Tresor** lässt sich ein alter Eintrag öffnen und lesen.
- ☐ Unter **Dateien** lässt sich eine alte Datei öffnen.
- ☐ Der letzte **Kontakt** und der letzte **Beleg** vor der Sicherung sind da.
- ☐ Eine zweite Person kann sich ebenfalls anmelden.
- ☐ Die Dienste in der Fusszeile öffnen sich.

### Nur wenn mehrere Server dasselbe VPN benutzen

Betreibst du nur ein CMX One mit seinem eigenen VPN, überspringe diesen Abschnitt.

- ☐ Den alten Server im gemeinsamen VPN entfernen und einen neuen Beitrittscode holen.
- ☐ Den Code auf dem neuen Server unter **System → VPN** eintragen.
- ☐ Hat der neue Server eine andere IP-Adresse: In der Anbieter-Firewall der Website-Server für Port 22 die neue Adresse eintragen.

Bis dahin erreicht der neue Server die Website-Server nicht. Die Websites selbst laufen weiter.

### Am nächsten Tag

- ☐ Unter **System → Backup** steht eine neue Sicherung von heute Nacht.
- ☐ **Prüfen** meldet «Erfolgreich» und nennt am Schluss «Zugangsdaten».

Instanzschlüssel, Repository-Passwort und Speicher-Zugang bleiben **dieselben**. Der neue Server sichert in denselben Speicher weiter.

## Kleiner Fall: der Server läuft noch

### Etwas wurde aus Versehen gelöscht

Dafür brauchst du keine Sicherung. Öffne den **Papierkorb** in CMX One, suche den Eintrag und stelle ihn wieder her. Gelöschtes bleibt dort 90 Tage.

> [!NOTE] «Einzelne Dateien» unter System → Backup
> Unter **Wiederherstellen → Dateien durchsuchen** lassen sich auch einzelne Dateien aus einer Sicherung herunterladen. Sie heissen dort aber nicht wie in CMX One, sondern tragen einen langen internen Namen. Lass dir dabei von der Person helfen, die deinen Server betreut.

### Alles auf einen früheren Stand zurück

> [!WARNING] Alles seit der Sicherung geht verloren
> Belege, Kontakte und Dateien, die danach entstanden sind, verschwinden. Klicke deshalb zuerst auf **Jetzt sichern**. Damit kommst du notfalls wieder zurück.

1. Klicke bei der gewünschten Sicherung auf **Wiederherstellen**.
2. Klicke unter «Ganzer Stand» auf **Befehl kopieren**.
3. Verbinde dich mit dem Server:

```mac
ssh -i ~/.ssh/cmx-one cloudmeister@one.beispiel.ch
```

4. Füge den kopierten Befehl ein und drücke Enter. Er sieht ungefähr so aus:

```text
sudo /opt/cmx-one/deploy/cmx.sh kopia-restore …
```

5. Tippe `ja` und drücke Enter. CMX One ist einige Minuten nicht erreichbar.

**Das muss erscheinen:** `Wiederherstellung abgeschlossen.`

Prüfe danach die Liste in 6.1.

## Jemand hat die Sicherungen gelöscht

Ein Angreifer mit deinen Zugangsdaten kann den Speicher leer aussehen lassen. Dank der Löschsperre sind die Sicherungen noch **30 Tage** da, nur unsichtbar. Handle deshalb schnell.

> [!WARNING] Nichts neu einrichten
> Lege im Speicher nichts Neues an, lösche nichts und verbinde kein neues Repository. Kündige auch das Konto beim Speicher-Anbieter nicht.

### Auf einem neuen Server

Geh vor wie in Kapitel 5. Nach dem Repository-Passwort meldet der Installer «In diesem Speicher ist keine vollständige Sicherung sichtbar».

1. Wähle **«Stand vor dem Löschen suchen»**.
2. Gib einen Zeitpunkt **vor** dem Löschen ein, zum Beispiel `30.12.2026 12:00`. Er darf höchstens 30 Tage zurückliegen.
3. Wähle den Stand aus und fahre fort wie in Kapitel 5.

Sind nur einige Sicherungen weg, erscheint die Liste trotzdem. Wähle dann ganz unten **«Früherer Stand des Speichers»**.

### Danach

- ☐ Beim Speicher-Anbieter einen neuen Zugang erstellen und den alten sperren.
- ☐ Den neuen Zugang unter **System → Backup → Zahnrad** eintragen und speichern.
- ☐ Den neuen Zugang im Passwort-Manager ablegen.

## Zusätzlich: Sicherungsdatei auf dem Mac

Das ist freiwillig. Der Server legt jede Nacht um 02:15 Uhr auch eine Sicherungsdatei bei sich selbst ab und behält sie 14 Tage. Eine Kopie davon auf deinem Mac hilft, falls der S3-Speicher einmal nicht erreichbar ist.

### Datei holen

```mac
ssh -i ~/.ssh/cmx-one cloudmeister@one.beispiel.ch
```

```server
sudo -i
```

```server
cd /opt/cmx-one/deploy
install -m 600 -o cloudmeister "$(ls -t backups/cmx-*.gz | head -1)" \
  /home/cloudmeister/cmx-sicherung.tar.gz
```

Öffne auf dem Mac ein zweites Fenster (Befehl + N):

```mac
cd ~/Downloads
scp -i ~/.ssh/cmx-one \
  cloudmeister@one.beispiel.ch:cmx-sicherung.tar.gz .
```

**Das muss erscheinen:** eine Zeile mit `100%`. Benenne die Datei mit dem Datum und lösche die Kopie auf dem Server:

```server
rm /home/cloudmeister/cmx-sicherung.tar.gz
```

> [!WARNING] In der Datei stehen Kundendaten
> Kontakte und Belege sind darin ohne Schlüssel lesbar. Lege sie nur auf verschlüsselte Datenträger und verschicke sie nie per E-Mail.

### Datei zurückspielen

Kopiere sie vor dem Start des Installers auf den neuen Server:

```mac
scp ~/Downloads/cmx-sicherung.tar.gz root@NEUE-IP:cmx-sicherung.tar.gz
```

Danach geht es weiter wie in Kapitel 5. Bei «Wo liegt die Sicherung?» wählst du **2, «Als Sicherungsdatei auf diesem Server»**, und als Pfad gibst du `/root/cmx-sicherung.tar.gz` ein. Der Installer fragt dann nur noch nach dem Instanzschlüssel.

## Wenn etwas nicht klappt

### Meldungen im Installer

Beim Auswählen der Sicherung geht nichts kaputt. Der Installer liest sie nur. Du kannst es beliebig oft versuchen.

| Meldung | Was du tust |
|---|---|
| Das Repository-Passwort stimmt nicht. | Aus dem Passwort-Manager nochmals ganz kopieren. Gehört es zum richtigen Server? |
| Keine Verbindung: … | Endpunkt, Region, Bucket und Zugang mit dem Passwort-Manager vergleichen. |
| In diesem Speicher ist keine vollständige Sicherung sichtbar. | Zuerst Bucket und Präfix prüfen («Angaben ändern»). Stimmen sie, lies Kapitel 8. |
| Dieser Instanzschlüssel passt nicht zur Sicherung. | Den Schlüssel des richtigen Servers nehmen und ganz kopieren, alle 44 Zeichen. |
| Diese Sicherung ist beschädigt oder stammt aus einer Version vor 1.0.83. | Eine neuere Datei nehmen.  |
| In diesem Stand fehlen die Zugangsdaten | Installer nochmals starten und einen neueren Stand wählen. |
| Zu wenig freier Speicher | Einen grösseren Server bestellen. |
| Zeigen noch nicht auf diesen Server: … | Die IP-Adresse beim Domain-Anbieter prüfen, warten, dann Enter. |

### Der Installer fragt gar nicht nach einer Sicherung

Dann ist auf diesem Server schon ein CMX One installiert. Setze ihn beim Anbieter neu auf und beginne bei 5.2. Mach das nur, wenn auf diesem Server nichts Wichtiges liegt.

### Abgebrochen oder Fenster geschlossen

Verbinde dich neu und starte den Installer nochmals wie in 5.2. Er macht dort weiter, wo er aufgehört hat. Klappt die Anmeldung als `root` nicht mehr, nimm `ssh -i ~/.ssh/cmx-one cloudmeister@NEUE-IP` und dann `sudo -i`.

### Andere Fälle

| Was du siehst | Was du tust |
|---|---|
| Der Bucket … hat keine Löschsperre | Der Bucket bestand schon. Trage einen neuen Bucket-Namen ein. |
| Dieser Speicher-Anbieter unterstützt keine Löschsperre | Du brauchst einen anderen S3-Speicher. |
| Den Bucket-Namen … hat schon jemand anderes | Einen anderen Namen eintragen, zum Beispiel mit einer Zahl am Ende. |
| `Permission denied (publickey)` | SSH-Schlüssel oder Benutzername stimmt nicht. |
| Keine Antwort beim Verbinden | Der Zugang ist über das VPN geschützt. Schalte die NetBird-App ein. Geht das nicht, öffne den Zugang in CMX One unter **System → VPN** mit **Notzugang öffnen**. |
| `REMOTE HOST IDENTIFICATION HAS CHANGED` | Nach einem Serverwechsel normal. Auf dem Mac `ssh-keygen -R one.beispiel.ch` eingeben und nochmals verbinden. |
| Passkey wird nicht angenommen | Auf dem Server einen einmaligen Anmeldelink holen, siehe unten. |

Einmaliger Anmeldelink, `BENUTZER` durch den Benutzernamen ersetzen:

```server
sudo docker exec cmx-one-pocket-id-1 /app/pocket-id \
  one-time-access-token BENUTZER
```

Öffne den Link, melde dich an und füge einen neuen Passkey hinzu.

## Was in der Sicherung ist und was nicht

| Bereich | In der Sicherung? |
|---|---|
| Kontakte, Belege, Tickets, Tresor und alle anderen Daten | Ja |
| Dateien | Ja |
| Benutzer und Passkeys | Ja |
| Zusatzdienste samt Newsletter, VPN und ihren Zugängen | Ja |
| Fernwartung (RustDesk) | Ja, der Schlüssel des Servers |
| Kameras | Einstellungen ja, **Aufnahmen nein** |
| Sicherheitsmeldungen (Wazuh) | Einstellungen ja, **alte Meldungen nein** |
| Websites auf Hosting-Servern | Ja, ab CMX One 1.0.84. Du holst sie einzeln unter **System → Backup** zurück, nicht mit dem Installer |
| Lokale KI, Zertifikate | Nein, holt sich der neue Server von selbst |

Im Ernstfall fehlt ausserdem, was **nach der letzten Sicherung** dazukam, also höchstens ein Tag.

> [!NOTE] System → Daten ist keine Sicherung
> Die ZIP-Datei unter «System → Daten» ist ein Export zum Weiterverwenden. Damit lässt sich kein Server wiederherstellen.

## Checklisten zum Abhaken

### Einmal nach der Installation

- ☐ Instanzschlüssel im Passwort-Manager, Prüfung zeigt `STIMMT`
- ☐ Repository-Passwort im Passwort-Manager
- ☐ Endpunkt, Region, Bucket, Präfix und beide Zugangsschlüssel im Passwort-Manager
- ☐ SSH-Schlüssel als Kopie im Passwort-Manager
- ☐ Kachel «Löschsperre» zeigt «Aktiv»
- ☐ Am nächsten Tag: «Prüfen» meldet «Erfolgreich» und nennt «Zugangsdaten»
- ☐ Eine zweite Vertrauensperson weiss, wo alles liegt

### Jeden Monat

- ☐ Letzte Sicherung ist von heute
- ☐ Löschsperre «Aktiv»
- ☐ «Zurückspielen geprobt» ist jünger als zehn Tage

### Im Ernstfall

- ☐ Alter Server aus, neuer Server mit Ubuntu 24.04 bereit
- ☐ DNS zeigt auf die neue IP-Adresse, Domain unverändert
- ☐ Installer: «Aus einer Sicherung wiederherstellen»
- ☐ `Instanzschlüssel passt`
- ☐ `Wiederhergestellt ist der Stand vom …`
- ☐ Endkontrolle in Kapitel 6 abgehakt
- ☐ Am nächsten Tag: neue Sicherung da, «Prüfen» erfolgreich
