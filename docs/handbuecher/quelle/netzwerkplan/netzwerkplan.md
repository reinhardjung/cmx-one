---
title: CMX One – Globaler Netzwerkplan
subtitle: Aufbau · Firewall · VPN · Arbeitsplätze · Sicherungen
kicker: Handbuch
version: 1.4
date: 31.12.2026
author: CMX One
---

## Das Wichtigste in einer Minute

Dieses Handbuch zeigt, wie eine Installation von CMX One im Netz aufgebaut ist und welche Türen in der Firewall offen sein müssen.

- **Ein CMX-Server genügt.** Darauf laufen CMX One, die Anmeldung und alle Zusatzdienste. Website-Server und Scanner kommen nur dazu, wenn du sie brauchst.
- **Jeder Server braucht zwei Firewalls:** eine beim Anbieter und eine auf dem Server. Die auf dem Server stellt CMX One ein, die beim Anbieter du (Kapitel 5).
- **Angemeldet wird mit Passkey.** Das ist die Anmeldung mit Fingerabdruck, Gesicht oder Geräte-PIN. Ein Passwort, das man stehlen könnte, gibt es dabei nicht.
- **Server werden über ein VPN verwaltet.** CMX One bringt dafür NetBird mit (Kapitel 6). CMX One selbst öffnest du ohne VPN.
- **Kunden brauchen kein VPN.** Sie arbeiten im Browser und melden sich mit Passkey an (Kapitel 7).

Das Handbuch gilt ab Version **1.0.84**. Den Plan deiner eigenen Installation siehst du in CMX One unter **System → Netzplan**. Was erst geplant ist, trägt die Marke <span class="badge geplant">GEPLANT</span>. Kapitel 10 zeigt das ganze Sicherheitspaket mit dem Stand jedes Punkts.

### Die Beispiele in diesem Handbuch

Ersetze die Beispiele durch deine eigenen Werte.

| Beispiel | Bedeutung |
|---|---|
| `beispiel.ch` | deine Hauptdomain, dein CMX One läuft dann unter `one.beispiel.ch` |
| `203.0.113.10` | dein CMX-Server |
| `203.0.113.20` | ein Website-Server |
| `203.0.113.30` | dein Scanner |
| `203.0.113.40` | ein eigener VPN-Server, falls du einen brauchst |
| `198.51.100.5` | die feste IP-Adresse deines Büros, nur von dort geht SSH |

### Begriffe

| Begriff | Einfach erklärt |
|---|---|
| Port | Eine nummerierte Tür am Server. Port 443 ist die Tür für Websites. |
| TCP und UDP | Zwei Arten, Daten zu schicken. In der Firewall wählst du je Regel eine davon. |
| SSH | Der Zugang der Technik zum Server, Port 22. |
| VPN | Ein verschlüsselter Tunnel durch das Internet, nur für angemeldete Geräte. |
| Agent | Ein kleines Programm auf einem Server, das Zustand und Angriffe an CMX One meldet. |

### Mehrere CMX One: wer ist zuständig?

Betreibst du mehrere CMX One, zum Beispiel für verschiedene Standorte, bleibt jedes für sich. Es hat eigene Daten, eigene Benutzer und eigene Sicherungen.

- **Eine zuständige Person** je CMX One, dazu **eine Stellvertretung**. Beide haben Administrationsrechte, einen eigenen Passkey und die NetBird-App.
- **Bei grösseren Installationen** können sich auch mehrere Mitarbeitende die Aufgabe teilen. Dann steht fest, wer an welchem Tag schaut.
- **Ihre Aufgaben:** Tickets der Gruppe «System» lesen, Updates einspielen, Sicherungen kontrollieren.

<span class="badge geplant">GEPLANT</span> Später soll eine Zentrale alle CMX One an einem Ort zeigen, mit grüner oder roter Ampel. Einen Termin gibt es noch nicht.

## Der Netzwerkplan auf einer Seite

![[uebersicht.svg]]

## Die Server im Einzelnen

### CMX-Server

Von aussen nimmt der Webserver **Caddy** alle Webadressen an und gibt sie an den richtigen Dienst weiter. Datenbanken und interne Dienste haben keine Tür nach aussen. Nur Mail, Meetings, Fernwartung, Wazuh und das VPN haben zusätzlich eigene Ports.

Die Spalte «Zugang» zeigt, was nur über das VPN geht (Kapitel 6).

<div class="eng" markdown="1">

| Adresse | Dienst | Paket | Zugang |
|---|---|---|---|
| `one.` | CMX One | Kern | offen, Anmeldung mit Passkey |
| `login.` | Anmeldung (Pocket ID) | Kern | offen |
| `vpn.` | VPN (NetBird) | Kern | offen, sonst käme niemand hinein |
| `karte.` | Digitale Visitenkarten | Kern | offen |
| `term.` | Terminal (Termix) | Web, Guard | nur VPN |
| `uptime.` `secure.` | Uptime Kuma, Wazuh | Guard | nur VPN |
| `beszel.` `patch.` `fleet.` | Beszel, PatchMon, FleetDM | Guard | nur VPN, Agenten bleiben offen |
| `git.` | Quellcode der Websites (Forgejo) | Web | Verwaltung nur VPN, Rest offen |
| `news.` `stats.` | Newsletter, Besucherstatistik | Web | Verwaltung nur VPN, Rest offen |
| `forms.` | Formulare der Websites | Web | offen |
| `meet.` `remote.` | Meetings, Fernwartung | Team | offen |
| `help.` | Hilfeseite | Team, Guard | offen |
| `mail.` `webmail.` | Mailserver, Webmail | Mail | Verwaltung nur VPN, Rest offen |
| `video.` | Kameras (Frigate) | Display | nur VPN |
| `display.` | Bildschirme | Display | offen |
| `shop.` `portal.` | Shop, Kundenportal | Shop, Business | offen |

</div>

Hinter jeder Adresse steht deine Domain, zum Beispiel `one.beispiel.ch`. «Offen» heisst: Die Seite ist erreichbar. Für interne Bereiche braucht es trotzdem eine Anmeldung.

### Website-Server

Ein Website-Server zeigt Websites mit Astro und WordPress. CMX One richtet ihn mit «Server vorbereiten» ein.

- **Nur Caddy** ist von aussen erreichbar.
- **Jedes WordPress** hat einen eigenen abgeschotteten Bereich, eine eigene Datenbank und keinen freien Zugang zum Internet. Wird eine Website gehackt, kommt der Angreifer nicht direkt zur nächsten.
- **CMX One** steuert den Server über SSH, nach dem Vorbereiten nur noch durch das VPN.

### Scanner

Der Scanner prüft Internetanschlüsse und Domains von Kunden von aussen. Er steht bewusst auf einem eigenen Server: Sperrt ein Kunde seine Adresse, ist CMX One davon nicht betroffen. Von aussen braucht er nur SSH, und zwar von deinem CMX-Server.

Der **NetScan** ist etwas anderes. Er läuft im Netz des Kunden auf einem Computer und lädt sein Ergebnis über Port 443 zu CMX One hoch. Beim Kunden muss dafür keine Tür geöffnet werden.

### Wer spricht mit wem?

<div class="eng" markdown="1">

| Von | Nach | Port | Wozu |
|---|---|---|---|
| Browser | CMX-Server, Website-Server | TCP 80, 443, UDP 443 | CMX One, Shop, Portal, Links, Websites |
| CMX-Server | Website-Server | TCP 22 durch das VPN | Einrichten, ausliefern, Updates |
| CMX-Server | Scanner | TCP 22 | Scan starten, Bericht holen |
| Website-Server, Scanner | CMX-Server | TCP 443, 1517 | Agenten melden Zustand und Angriffe |
| Website-Server | CMX-Server | TCP 443, 465 | Websites holen, Sicherungen und Formulare senden |
| Linux-PC eines Kunden | CMX-Server | TCP 443, 1517 | Überwachung mit Wazuh (7.5) |
| Andere Mailserver | CMX-Server | TCP 25 | E-Mails empfangen |
| CMX-Server | S3-Speicher | TCP 443 | Kopie aller Sicherungen |
| CMX-Server | Internet | ausgehend | Updates, Mailversand, Virensignaturen |

</div>

Alle Agenten melden sich **selbst**, dafür braucht es dort keine offene Tür. CMX-Server und Website-Server arbeiten nur mit IPv4.

## Die Schutzschichten

![[schichten.svg]]

| Schutz | Wo? | Was er macht | Wer stellt ihn ein? |
|---|---|---|---|
| **1 Anbieter-Firewall** | beim Anbieter, vor dem Server | Lässt nur die erlaubten Ports bis zum Server durch. | Du |
| **2 ufw** | auf dem Server | Macht dasselbe nochmals, direkt auf dem Server. | CMX One |
| **3 CrowdSec** | auf dem Server | Sperrt Adressen, die beim Angreifen auffallen oder als Angreifer bekannt sind. | CMX One |
| **4 Coraza** | im Webserver | Liest Web-Anfragen und erkennt Angriffe darin. | CMX One |

Danach kommt die **Anmeldung (5)**: Passkey und passende Gruppe, sonst kein Zutritt.

> [!TIP] So merkst du es dir
> **Anbieter-Firewall und ufw** sind die Türen: offen oder zu. **CrowdSec** ist der Türsteher mit der Liste gesperrter Leute. **Coraza** ist die Taschenkontrolle: Wer durch die offene Tür kommt, wird durchsucht.

Eine Schicht allein genügt nie. Jede fängt etwas ab, das die anderen nicht sehen.

<div style="break-before:page"></div>

### Warum zwei Firewalls hintereinander?

Das ist Absicht. **Ist bei einer etwas falsch eingestellt, hält die andere.** Dazu kommt ein technischer Grund: Viele Dienste von CMX One laufen in Containern (Docker). Ports, die Docker öffnet, gehen **an der ufw vorbei**. Startet jemand auf dem Server versehentlich ein weiteres Programm in Docker, ist es sofort im Internet, auch wenn die ufw es nicht erlaubt.

Die Anbieter-Firewall steht davor und lässt sich so nicht umgehen. Umgekehrt schützt die ufw, wenn der Server beim Anbieter keiner Firewall zugewiesen ist. Ein Port ist nur offen, wenn **beide** ihn erlauben. Bei Ports von Docker entscheidet allein die Anbieter-Firewall.

### Was passiert mit unbekannten Ports?

Für jeden Server gibt es eine Liste der erlaubten Ports, sie steht in Kapitel 5. **Alles andere ist von Anfang an zu.** Geht trotzdem ein neuer Port auf, meldet CMX One ihn mit einem Ticket der Gruppe «System».

| Ein unbekannter Port ist offen | Ergebnis |
|---|---|
| ohne Anbieter-Firewall | Er ist aus dem Internet erreichbar, bis er geschlossen wird. |
| mit Anbieter-Firewall | Er ist von aussen zu. Das Ticket kommt trotzdem, damit du aufräumen kannst. |

So geht es nach dem Ticket weiter:

1. Im Ticket wählst du **«Erlauben»** oder **«Schliessen»**. Ein erlaubter Port kommt auf die Liste und wird nicht mehr gemeldet.
2. Antwortet innert **24 Stunden** niemand, schliesst CMX One den Port selbst.
3. **Nie von selbst geschlossen** werden dein eigener Zugang, die Ports, die CMX One braucht, und was schon vorher offen war. Auf fremden Servern meldet CMX One nur.

### Coraza: zuerst beobachten, dann blockieren

Bei Websites mit der Vorgabe **«Automatisch»** schärft CMX One die Web-Firewall in Stufen: 3 Tage nur beobachten, dann **eindeutige** Angriffe abweisen, nach 14 Tagen auch **wahrscheinliche**, nach nochmals 14 Tagen **alle verdächtigen**.

Ein möglicher Fehlalarm hält die nächste Stufe auf. Werden echte Besucher abgewiesen, stellt CMX One zurück und meldet es im Ticket. **Vor CMX One selbst** weist Coraza nur eindeutige Angriffe ab. Mehr steht im Handbuch «Web-Firewall, Ports und Sicherheits-Tickets».

### Virenschutz mit ClamAV

CMX One prüft, was hereinkommt. Einen Scanner, der dauernd den ganzen Server durchsucht, gibt es bewusst nicht.

| Was wird geprüft? | Was passiert bei einem Fund? |
|---|---|
| Uploads in CMX One und Dateien über das Netzlaufwerk | Die Datei wird abgewiesen und nicht gespeichert. |
| Anhänge aus Ticket-Postfächern und Belegeingang | Der Anhang fehlt, im Ticket steht der Grund. |
| Alle ein- und ausgehenden Mails des eigenen Mailservers | Der Mailserver lehnt die Mail ab. |
| WordPress, bei der täglichen Malware-Prüfung | Der Fund steht bei der Website. |

Zu einem Fund in CMX One oder in einer Mail kommt immer ein Ticket der Gruppe «System».

- **Netz:** kein neuer offener Port. Der CMX-Server lädt viermal am Tag neue Signaturen von `database.clamav.net`, ausgehend über Port 443. Ein Website-Server tut das höchstens einmal am Tag. Mails gehen nur intern an ClamAV.
- **Arbeitsspeicher:** ClamAV braucht dauernd rund 1 GB. Von selbst schaltet er sich nur ein, wenn der Server mindestens 16 GB hat und davon 3 GB frei sind. Sonst schaltest du ihn unter **System → Pakete** ein.
- **Fällt ClamAV aus,** bleibt nichts stehen: Dateien werden später nachgeprüft, Mails kommen ungeprüft an. Nach 30 Minuten kommt ein Ticket.
- **Nicht geprüft** werden Dateien von vor dem Einschalten, Dateien über 500 MB, Archive mit Kennwort und Ende-zu-Ende-verschlüsselte Dateien im Tresor.

## Firewall einstellen

### CMX-Server: Regeln beim Anbieter

Diese Regeln braucht **jeder** CMX-Server:

| Protokoll | Port | Quelle | Wofür |
|---|---|---|---|
| TCP | 80, 443 | alle | CMX One und alle Webadressen, Zertifikate |
| UDP | 443 | alle | dasselbe, schnellere Verbindung |
| UDP | 3478 | alle | VPN: Geräte finden den direkten Weg. Entfällt mit gemeinsamem VPN-Server. |
| TCP | 22 | nur du, z. B. `198.51.100.5` | SSH für den Notfall |

Dazu je nach Paket:

| Paket | Protokoll | Port | Quelle | Wofür |
|---|---|---|---|---|
| **Mail** | TCP | 25 | alle | E-Mails von anderen Mailservern |
| **Mail** | TCP | 465, 993 | alle | Mail-Apps: senden und lesen |
| **Mail** | TCP | 4190 | alle | Filterregeln aus Mail-Apps |
| **Team** | TCP und UDP | 40000–40100 | alle | Bild und Ton in Meetings |
| **Team** | TCP | 21115–21117 | alle | Fernwartung |
| **Team** | UDP | 21116 | alle | Fernwartung |
| **Guard** | TCP | 1514, 1517 | alle | Agenten von Wazuh, auch auf Linux-PCs von Kunden (1514 nur für alte Agenten) |

**Business, Shop, Web und Display** brauchen keine weiteren Ports. Hast du alle Pakete installiert, brauchst du alle Regeln aus beiden Tabellen.

> [!WARNING] Keine feste Adresse im Büro?
> Dann ändert sich deine Adresse ab und zu, und die Regel für Port 22 passt nicht mehr. CMX One läuft trotzdem weiter. Passe die Regel beim Anbieter an, wenn du SSH brauchst, oder verwende das VPN.

### Website-Server: Regeln beim Anbieter

| Protokoll | Port | Quelle | Wofür |
|---|---|---|---|
| TCP | 80, 443 | alle | Websites und Zertifikate |
| UDP | 443 | alle | Websites, schnellere Verbindung |
| TCP | 22 | nur dein CMX-Server, `203.0.113.10` | Server vorbereiten |

Nimm für jeden weiteren Website-Server dieselben Regeln. Hast du mehrere CMX-Server, erlaubst du Port 22 für jede ihrer Adressen.

### Scanner: Regeln beim Anbieter

| Protokoll | Port | Quelle | Wofür |
|---|---|---|---|
| TCP | 22 | nur dein CMX-Server, `203.0.113.10` | Scans starten, Berichte holen |

Ausgehend darf nichts gesperrt sein, sonst sind die Berichte falsch.

### Auf dem Server: ufw

Das macht CMX One selbst. Eingehend ist alles gesperrt ausser diesen Ports, ausgehend ist alles erlaubt.

| Server | Offen für alle | SSH (22) |
|---|---|---|
| **CMX-Server** | TCP 80, 443, UDP 443, 3478, mit Paket Team auch 21115–21117 und UDP 21116 | nur VPN und Notzugang, sobald dein erster Computer im VPN ist |
| **Website-Server** | TCP 80, 443, UDP 443 | nur VPN, Notzugang und dein CMX-Server mit Schlüssel |
| **Scanner und andere** | was du festlegst | CMX One schaltet dort nichts von selbst ein |

Die Ports für Mail, Meetings und Wazuh öffnet Docker, darum fehlen sie hier. CMX One prüft die Ports regelmässig und öffnet fehlende nötige. Unbekannte neue schliesst es nach 24 Stunden (4.2).

<div style="break-before:page"></div>

### Anbieter-Firewall einrichten

Die Regeln sind bei jedem Anbieter gleich. Nur die Namen im Kundenportal ändern sich.

1. Melde dich im Kundenportal deines Anbieters an und suche **«Firewall»**, «Cloud Firewall» oder «Security Group». Oft liegt es unter «Netzwerk».
2. Erstelle je Art von Server eine Firewall und gib ihr einen klaren Namen, zum Beispiel «CMX-Server», «Websites» oder «Scanner».
3. Lege die Regeln aus den Tabellen unter **«Eingehend»** (Inbound) an. Bei der Quelle wählst du **«alle»** (Any, `0.0.0.0/0`) oder trägst die Adresse ein.
4. Prüfe, dass der Rest gesperrt ist. Meist geschieht das von selbst. Sonst brauchst du als letzte Regel **«alles sperren»**.
5. Lass **«Ausgehend»** (Outbound) ganz offen.
6. Weise die Firewall **erst jetzt** dem Server zu und speichere. Danach testest du.

> [!WARNING] Zuerst alle Regeln, dann der Server
> Weist du den Server vorher zu, sind Websites und CMX One weg, bis alle Regeln stehen.

| Punkt | Worauf du achtest |
|---|---|
| Mehrere Ports | Manche Anbieter nehmen `80, 443` und `40000-40100` in einer Regel. Andere wollen je Port eine Regel. |
| TCP und UDP | Das sind immer zwei Regeln. UDP wird am häufigsten vergessen. |
| Antworten | Die Firewall muss Antworten auf eigene Anfragen von selbst durchlassen («stateful»). Sonst funktionieren Updates nicht. Im Zweifel fragst du den Anbieter. |
| IPv6 | CMX-Server und Website-Server arbeiten nur mit IPv4. Regeln für IPv6 brauchst du nicht. |
| Keine Firewall im Angebot | Frage den Anbieter danach. Ohne sie fehlt die erste Schicht. |

<div style="break-before:page"></div>

### Danach testen

Klappt etwas nicht, löse die Firewall im Kundenportal wieder vom Server. Dann ist alles wie vorher, und du kannst die Regeln in Ruhe prüfen.

<div class="eng" markdown="1">

| Test | Richtig ist |
|---|---|
| `one.beispiel.ch` öffnen und anmelden | CMX One erscheint |
| Eine Website auf dem Website-Server öffnen | Die Seite erscheint mit Schloss |
| In CMX One beim Server «Zugang prüfen» klicken | Zugang in Ordnung |
| Paket Mail: von aussen eine E-Mail schicken | Sie kommt an |
| Paket Team: Meeting mit jemandem ausserhalb | Bild und Ton gehen |
| Scanner: einen WebScan starten | Der Bericht kommt |

</div>

## Das VPN: NetBird

### Wozu ein VPN?

Wer Server verwaltet, hat viel Macht. Diese Zugänge sollen im Internet gar nicht sichtbar sein. Mit dem VPN sieht ein Angreifer weder das Terminal noch SSH und kann dort nichts ausprobieren.

![[vpn.svg]]

Jede Installation von CMX One bringt ihr **eigenes** NetBird unter `vpn.beispiel.ch` mit. Kein Partner sieht das Netz eines anderen. Angemeldet wird mit demselben Passkey wie bei CMX One.

<div style="break-before:page"></div>

### Eigenes oder gemeinsames VPN?

| | Eingebautes NetBird | Gemeinsamer VPN-Server |
|---|---|---|
| Für wen? | Partner mit **einem** CMX One | Betreiber mit **mehreren** CMX-Servern |
| Wo läuft es? | auf dem CMX-Server | auf einem eigenen kleinen VPS |
| Was ist darin? | dieser CMX-Server und seine Website-Server | alle eigenen CMX-Server und Website-Server |
| Einrichten | macht CMX One bei der Installation | im Installer «Gemeinsamer VPN-Server» wählen, dann unter System → VPN beitreten |
| Vorteil | kein weiterer Server nötig | **eine** App, **eine** Anmeldung für alle Server |

![[vpn-gemeinsam.svg]]

Der gemeinsame Server steht bewusst für sich: Fällt ein CMX-Server aus, kommst du über das VPN immer noch an die anderen. Er enthält keine Kundendaten.

- **Nur eigene Server** gehören hinein. Partner und Kunden bleiben draussen, jeder Partner hat sein eigenes VPN.
- **Ein privates Netz** bleibt getrennt.

Regeln der Anbieter-Firewall für den VPN-Server:

| Protokoll | Port | Quelle | Wofür |
|---|---|---|---|
| TCP | 80, 443 | alle | Anmelden, Verwaltung, Ausweichweg, Zertifikate |
| UDP | 443, 3478 | alle | Schnellere Verbindung, Geräte finden den direkten Weg |
| TCP | 22 | nur du, z. B. `198.51.100.5` | SSH, bis dein erster Computer im VPN ist, danach schliessen |

<div style="break-before:page"></div>

### Was liegt hinter dem VPN?

| Nur über das VPN | Ohne VPN, mit Passkey oder eigener Anmeldung | Offen für alle |
|---|---|---|
| Terminal, SSH, Verwaltung der Zusatzdienste | CMX One, Webmail, Kundenportal, Meetings | Websites, Shop, Formulare, Links für Kunden |

CMX One selbst bleibt von überall erreichbar. Die NetBird-App kommt nur auf **deine eigenen Geräte** und die deiner Administration.

### Wann schliesst sich die Tür?

| Lage | Was gilt |
|---|---|
| Noch kein Gerät der Administration im VPN | Terminal, SSH und Verwaltung sind über das Internet erreichbar, geschützt durch die Anmeldung. |
| Das erste Gerät der Administration hat sich verbunden | Innert etwa 5 Minuten gehen Terminal, SSH und Verwaltung **nur noch über das VPN**. CMX One bleibt offen. |
| Das VPN fällt später aus | Die Technik **bleibt zu**, siehe 6.5. |

> [!TIP] So richtest du es ein
> Installiere die NetBird-App auf deinem Computer, trage `https://vpn.beispiel.ch` ein und melde dich mit Passkey an. Den Stand siehst du in CMX One unter **System → VPN**.

**Feste Büro-Adresse:** Der Installer fragt danach. Von dort kommst du auch ohne VPN an die Technik. Bei der Anbieter-Firewall muss Port 22 für diese Adresse ebenfalls offen sein.

<div style="break-before:page"></div>

### Was passiert, wenn das VPN ausfällt?

**Die Technik bleibt zu.** Ein Ausfall darf keine Tür öffnen, sonst müsste ein Angreifer nur das VPN lahmlegen. **CMX One bleibt erreichbar**, denn es braucht das VPN nicht. Auch die Anmeldung mit Passkey, Websites, Shop und Mail laufen weiter.

| Schritt | Was geschieht | Wer? |
|---|---|---|
| **1** | Terminal, SSH und die Verwaltung der Dienste bleiben gesperrt. | von selbst |
| **2** | Der Server startet NetBird alle 10 Minuten neu. Nach 15 Minuten kommt ein Ticket der Gruppe «System». | von selbst |
| **3** | Hilft das nicht: In CMX One unter **System → VPN** auf **«Notzugang öffnen»** klicken und mit Passkey bestätigen. Die Technik ist dann **30 Minuten** offen, nur für deine eigene Internet-Adresse. | du |
| **4** | Läuft auch CMX One nicht mehr: die **Konsole** im Kundenportal des Server-Anbieters. Sie funktioniert ohne VPN und ohne SSH. | du |

Lässt die Anbieter-Firewall Port 22 nur für feste Adressen zu, gilt das auch beim Notzugang. Terminal und Verwaltung der Dienste laufen über Port 443 und sind davon nicht betroffen.

<div style="break-before:page"></div>

### Warum NetBird und nicht OpenVPN?

| | NetBird | OpenVPN |
|---|---|---|
| App auf dem Gerät | nötig | nötig |
| Neues Gerät | App installieren, mit Passkey anmelden | meist eine Datei mit Zertifikat je Gerät verteilen |
| Gerät verloren | in der Verwaltung entfernen | Zertifikat zurückziehen |
| Weg der Daten | wenn möglich direkt von Gerät zu Gerät | über den VPN-Server |
| Geschwindigkeit | meist schneller (WireGuard) | meist langsamer, neue Versionen holen auf |
| Wer darf wohin? | je Gruppe einstellbar, CMX One macht es selbst | von Hand auf dem Server |
| Strenge Firmennetze | geht über Port 443, dann etwas langsamer | geht über Port 443, wenn so eingerichtet |
| Verbreitung | jünger, weniger bekannt | seit über 20 Jahren, in vielen Routern eingebaut |

**Unser Entscheid:** NetBird ist einfacher zu bedienen, und CMX One kann es vollständig selbst einrichten. Jeder von Hand verteilte Schlüssel weniger ist ein Risiko weniger. OpenVPN ist ebenfalls sicher, bringt uns aber **keinen echten Vorteil**. Es lohnt sich nur, wenn der Kunde es schon hat oder seine IT es verlangt.

### Was heisst «strenge Firmen-Firewall»?

Manche Firmen, Hotels und Schulen lassen aus ihrem Netz nur normales Surfen zu, also Port 443. Alles andere ist gesperrt, auch viele VPN.

NetBird und OpenVPN kommen dort beide über Port 443 hinaus. NetBird versucht zuerst den direkten, schnellen Weg. Geht das nicht, schickt es die Daten über deinen VPN-Server auf Port 443. Für das fremde Netz sieht das wie der Besuch einer Website aus. Die Daten bleiben dabei von Gerät zu Gerät verschlüsselt, die Verbindung ist nur etwas langsamer.

Garantiert ist es nicht: Firmen, die auch den Verkehr auf Port 443 öffnen und prüfen, können jedes VPN sperren.

## Kunden und Arbeitsplätze

### Warum kein VPN auf Kunden-PCs?

Es klingt sicherer, bringt dort aber nichts und kann schaden:

- **Ein VPN versteckt Türen.** Das hilft bei Servern und Technik, die nur du brauchst. Kunden benutzen aber Seiten, die ohnehin im Browser offen sind.
- **Die Verbindung ist schon verschlüsselt.** Dafür sorgt https, das Schloss im Browser.
- **Ein Virus bekommt einen Weg zu dir.** Ist der PC eines Kunden befallen und steckt er in deinem VPN, steht der Angreifer in deinem Netz.
- **Mehr Aufwand.** Du müsstest auf jedem PC eine App betreuen.

### Was schützt die Kunden stattdessen?

Es ist gleich wie beim E-Banking: Auch die Bank verlangt kein VPN.

| Schutz | Wirkung |
|---|---|
| **https** | Niemand kann unterwegs mitlesen. |
| **Passkey** | Es gibt kein Passwort, das man stehlen oder auf einer falschen Seite eintippen könnte. |
| **Rechte** | Jede Person sieht nur, was ihre Gruppe erlaubt. |
| **CrowdSec** | Bekannte und auffällige Angreifer werden gesperrt. |

Dazu gehört ein sauberer PC: aktuelles System, Bildschirmsperre und Virenschutz. Ist der PC selbst befallen, hilft auch die beste Anmeldung nur beschränkt.

### Der zweite Passkey: dein Ersatzschlüssel

Ein Passkey steckt in einem Gerät oder in deinem Schlüsselbund. Liegt er nur auf deinem Mac und geht der kaputt, **bist du ausgesperrt**. Richte darum immer einen zweiten ein, wie einen Ersatzschlüssel für die Haustür:

- auf einem **anderen Gerät**, zum Beispiel dem iPhone, oder
- auf einem **USB-Schlüssel**, den du an einem sicheren Ort aufbewahrst.

Den zweiten Passkey fügst du unter `login.beispiel.ch` in deinem Konto hinzu. Teste ihn einmal, bevor du ihn brauchst.

<div style="break-before:page"></div>

### Zwei Arten von Arbeitsplätzen

![[arbeitsplaetze.svg]]

| | PC beim Kunden | Thin Client <span class="badge geplant">GEPLANT</span> |
|---|---|---|
| Was steht beim Kunden? | ein normaler PC oder Mac | ein kleines Gerät ohne eigene Daten |
| Wo wird gearbeitet? | auf dem PC und im Browser | auf einem eigenen VPS je Kunde |
| Wie kommt der Kunde hinein? | Browser mit Passkey | Browser mit Passkey |
| VPN beim Kunden | nein | nein |
| VPN für die Wartung | nein | ja, nur der VPS ist darin |
| Trennung | über Rechte und Gruppen | eigener Server je Kunde, kein Weg zu anderen Kunden |
| Gerät gestohlen | PC sperren, Passkey entfernen | Passkey entfernen, die Daten liegen auf dem VPS |

Beim Thin Client gehört nur der **VPS** ins VPN, damit du ihn warten kannst. Der Kunde merkt davon nichts, und sein Gerät hat keinen Zugang zu deinem Netz. Der VPS bekommt wie jeder Server eine Anbieter-Firewall.

<div style="break-before:page"></div>

### Linux-PCs von Kunden überwachen und trennen

Einen Linux-PC kannst du mit Wazuh überwachen und im Notfall per Klick vom Netz nehmen. Das geht mit Ubuntu, Debian und Linux Mint. **Hole vorher das Einverständnis des Kunden:** Wazuh sieht Anmeldungen, installierte Programme und Änderungen an wichtigen Dateien, aber keine Inhalte von Dokumenten.

| Schritt | So geht es |
|---|---|
| **Aufnehmen** | Im Inventar das Gerät öffnen, Karte «Überwachung», «PC aufnehmen». Die angezeigte Zeile führst du einmal auf dem PC aus. Sie gilt 24 Stunden. |
| **Überwachen** | Auffälliges kommt als Ticket beim Kunden an, dem das Gerät zugeordnet ist. |
| **Gerät trennen** | Ein Klick in CMX One, mit Passkey. Nach etwa einer Minute bleibt nur die Verbindung zu Wazuh offen, auch nach einem Neustart. |
| **Wieder verbinden** | Ebenfalls ein Klick. Ist CMX One nicht erreichbar, hilft am PC `sudo cmx-geraet verbinden`. |

- **Beim Kunden muss nichts geöffnet werden.** Der PC meldet sich selbst bei `secure.beispiel.ch`, beim Aufnehmen über Port 443, danach über Port 1517. Auf dem CMX-Server braucht es dafür die Regel für das Paket Guard mit Quelle «alle» (5.1).
- **Kein VPN:** Der PC des Kunden kommt auch hier nicht in dein Netz.
- **CMX One trennt nie von selbst.** Automatisch gesperrt wird nur eine einzelne Adresse, die sich am PC zehnmal in zehn Minuten falsch anmeldet, und zwar für eine Stunde.
- **Grenzen:** Wer am PC schon volle Rechte (Root) hat, kann die Trennung umgehen. Virtuelle Maschinen mit eigener Netzbrücke werden nicht mitgetrennt. Einen Virenschutz ersetzt es nicht.

> [!WARNING] Zuerst an einem eigenen PC ausprobieren
> Das Trennen ist neu und noch nicht an einem echten Kunden-PC geprüft. Teste Trennen und Wiederverbinden darum zuerst an einem eigenen Linux-PC.

## Sicherungen

| Was | Wann | Wo |
|---|---|---|
| CMX One: Datenbank, Dateien, Zusatzdienste | täglich in der Nacht, 14 Tage | auf dem CMX-Server |
| Websites: Dateien und Datenbank | täglich in der Nacht, 14 Stände | auf dem Website-Server |
| CMX One und Websites, zweite Kopie mit Kopia | täglich, 30 Tage und 12 Monatsstände | S3-Speicher an einem zweiten Standort |

> [!WARNING] Eine Sicherung auf demselben Server genügt nicht
> Fällt der Server ganz aus oder verschlüsselt ihn ein Angreifer, ist sie auch weg. Du brauchst eine Kopie an einem anderen Ort.

<div class="eng" markdown="1">

### Die Kopie an einem anderen Ort, mit Kopia

Jede Nacht geht zusätzlich eine Kopie in einen S3-Speicher an einem **zweiten Standort**, beim gleichen oder bei einem anderen Anbieter. Den Unterschied zeigt 8.6.

Das übernimmt **Kopia**, ein freies Sicherungsprogramm in CMX One. Du richtest es unter **System → Backup** ein.

| Punkt | So funktioniert es |
|---|---|
| **Verschlüsselt** | Die Kopie wird vor dem Verschicken verschlüsselt. Der Anbieter des Speichers kann sie nicht lesen. |
| **Löschsperre** | 30 Tage im strengen Modus **«Compliance»**: Niemand kann die Kopie vorher löschen, auch du nicht. Kapitel 9 erklärt es an einem Beispiel. |
| **Speicherplatz** | Ein Bucket je CMX One, benannt wie die Adresse: `one.beispiel.ch`, darin die Ordner `cmx-one` und `sites`. CMX One legt ihn selbst an, gleich mit Löschsperre. |
| **Websites** | Die Website-Server schicken ihre Tagessicherung über Port 443 an CMX One. Nur CMX One spricht mit dem Speicher, der Website-Server kennt keinen Schlüssel dazu. |
| **Nicht dabei** | der Server selbst. Dafür brauchst du zusätzlich das Backup des VPS, siehe 8.4. |

Eine neue Firewall-Regel braucht es dafür nicht. **Instanzschlüssel, Repository-Passwort und Zugang zum Speicher** gehören in den Passwort-Manager. Ohne sie lässt sich die Kopie auf einem neuen Server nicht zurückholen. Ein früher verbundener Speicher bleibt ohne Löschsperre, bis du einen neuen Bucket einträgst.

</div>

<div style="break-before:page"></div>

<div class="eng" markdown="1">

### Welche Sicherung hilft in welchem Fall?

Nimm immer den **kleinsten** Schritt, der das Problem löst.

| Was ist passiert? | Was hilft? | Was wird zurückgesetzt? |
|---|---|---|
| Ein Kontakt, Beleg oder eine Aufgabe wurde gelöscht | **Papierkorb** in CMX One, 90 Tage lang | nur dieser Eintrag |
| Einträge sind endgültig gelöscht | **Export** von früher einspielen, mit «Ergänzen» | nichts, Fehlendes kommt dazu |
| Die Daten von CMX One sind beschädigt | **Sicherung von CMX One** zurückspielen | CMX One mit Dateien und Zusatzdiensten |
| Eine Website ist kaputt | **System → Backup**, bei der Website «Wiederherstellen» | nur einzelne Dateien oder diese Website |
| Ein Update des Servers ist misslungen | **Snapshot** des VPS | der ganze Server |
| Der ganze Server ist weg | **Backup des VPS** oder **Gesamtsicherung**, sonst neuer Server und Kopie aus **Kopia** | der ganze Server |

### Alle Daten auf einmal exportieren

Du musst nicht jedes Modul einzeln exportieren. Unter **System → Daten** lädt die Administration mit **«ZIP herunterladen»** alles in **einer** Datei herunter: Kontakte, Belege, Projekte, Tickets, Server, Bilder, Dokumente und Dateien.

- **Zum Einspielen in CMX One:** Wähle unter «Importieren» die ZIP-Datei. **«Ergänzen»** fügt nur hinzu, was fehlt. **«Alles löschen und ersetzen»** löscht zuerst die heutigen Daten.
- **Für andere Programme:** In der ZIP-Datei liegt ein Ordner «CSV» mit einer Tabelle je Bereich. Du öffnest sie zum Beispiel mit Excel oder Numbers.
- **Nur ein Modul:** Jede Liste, zum Beispiel Kontakte oder Artikel, hat eigene Knöpfe für Export und Import. Damit übernimmst du einzelne Module auch in ein anderes CMX One.

| Im Export | Nicht im Export |
|---|---|
| alle erfassten Daten aller Module | Benutzer, Rechte und Passkeys |
| Bilder, Dokumente und Dateien | Tresor, Einstellungen, Daten der Zusatzdienste |

> [!WARNING] Der Export ersetzt keine Sicherung
> Er läuft nicht von selbst, und der Gesamtexport passt nur zu der Installation, von der er stammt. Für einen neuen Server brauchst du die Sicherung von CMX One. Die ZIP-Datei enthält alle Kunden- und Geschäftsdaten: Bewahre sie verschlüsselt auf und verschicke sie nie per E-Mail.

</div>

<div style="break-before:page"></div>

<div class="eng" markdown="1">

### Den ganzen Server sichern, unabhängig von CMX One

CMX One sichert seine eigenen Daten. **Den VPS selbst schützt du zusätzlich, und zwar immer**, auch wenn CMX One einmal gar nicht mehr läuft. Das gilt für jeden Server: CMX-Server, Website-Server, VPN-Server und Scanner.

| Schutz | Wann | Wofür | Was er nicht kann |
|---|---|---|---|
| **1 Backup des VPS** beim Server-Anbieter | täglich, automatisch | Den ganzen Server auf einen früheren Tag zurücksetzen | Liegt meist im selben Kundenkonto wie der Server |
| **2 Snapshot** beim Server-Anbieter | von Hand, vor jedem grösseren Update | In wenigen Minuten zurück, wenn ein Update misslingt | Ersetzt kein Backup. Lösche ihn, wenn alles läuft. |
| **3 Gesamtsicherung, für später**, mit eigener Software, zum Beispiel Acronis | täglich | Die ganze Infrastruktur an einem Ort sichern, unabhängig vom Server-Anbieter | Braucht ein Programm auf jedem Server und eine eigene Lizenz |

> [!WARNING] Zurücksetzen betrifft alles
> Ein Backup oder Snapshot des VPS setzt **den ganzen Server** zurück. Neuere Belege, Tickets und E-Mails sind dann weg. Für einzelne Einträge siehe 8.2.

### Kopia und Gesamtsicherung: wer macht was?

**Für den Anfang genügen Kopia und das tägliche Backup des VPS.** Die Gesamtsicherung ist eine weitere Stufe für später. Sie ersetzt Kopia nicht. Sie lohnt sich, wenn du auch PCs und Macs sichern oder ganze Server ausserhalb des Server-Anbieters aufbewahren willst.

| | Stufe 1: Kopia | Stufe 2: Gesamtsicherung, zum Beispiel Acronis |
|---|---|---|
| **Was wird gesichert?** | CMX One mit Datenbank, Dateien und Zusatzdiensten, dazu die Websites | ganze Server, dazu PCs und Macs der Kunden |
| **Wohin?** | in deinen S3-Speicher | in den Speicher der Sicherungssoftware |
| **Lizenz** | keine | eigene Lizenz |
| **Wo bedienst du es?** | in CMX One unter System → Backup | in der Konsole der Sicherungssoftware |
| **Wer meldet Fehler?** | CMX One, als Ticket der Gruppe «System» | die Sicherungssoftware, zum Beispiel per E-Mail |

> [!NOTE] CMX One steuert die Gesamtsicherung nicht
> CMX One zeigt ihren Stand auch nicht an. Setzt du eine ein, richte in ihrer Konsole Meldungen ein.

### Wo sollen die Sicherungen liegen?

Das gilt für den S3-Speicher von Kopia und für die Gesamtsicherung.

| Ort | Brand oder Ausfall am Standort | Konto des Servers gehackt | Anbieter sperrt dich oder geht in Konkurs |
|---|---|---|---|
| **gleiches Rechenzentrum**, nur anderes Netz | nicht geschützt | nur mit Löschsperre | nicht geschützt |
| **gleicher Anbieter**, zweiter Standort, eigenes Konto, Löschsperre | geschützt | geschützt | nicht geschützt |
| **anderer Anbieter**, eigenes Konto, Löschsperre | geschützt | geschützt | geschützt |

**Beide Wege mit zweitem Standort sind gut.** Beim gleichen Anbieter hast du nur einen Vertrag und einen Ansprechpartner. Ein anderer Anbieter schützt zusätzlich, wenn der erste ganz ausfällt.

- **Eigenes Konto** heisst: eigene Anmeldung mit Zwei-Faktor-Anmeldung, nicht dieselbe wie für den Server.
- **Zweiter Standort** heisst: ein anderes Rechenzentrum in einer anderen Gegend. Liegt es in einem anderen Land, kläre vorher den Datenschutz.
- **Bleibst du beim gleichen Anbieter**, lade ab und zu einen Gesamtexport herunter (8.3) und bewahre ihn bei dir auf.

> [!WARNING] Löschsperre immer im Modus «Compliance» einschalten
> Diesen Modus kann niemand mehr ausschalten, auch kein Angreifer mit deinem Konto. Im Modus «Governance» kann das ein Administrator. Überlege dir die Frist gut: Auch du kannst sie danach nicht verkürzen. Was die Sperre bringt, zeigt Kapitel 9.

</div>

## Nach einem Angriff das richtige Backup finden

Die **Löschsperre** (Object Lock) sorgt dafür, dass gute Sicherungen noch da sind, wenn du sie brauchst. Sie sagt dir aber nicht, **welche** gut ist. Dafür brauchst du mehrere Stände und regelmässige Proben.

### Was die Löschsperre bringt: ein Beispiel

Ein Angreifer kommt am **10. Januar** auf einen Server und verschlüsselt am **20. Januar** alles. Vorher löscht er die Sicherungen, denn die Zugangsdaten zum Speicher liegen oft auf dem Server.

![[loeschsperre.svg]]

| | Was passiert? |
|---|---|
| **Ohne Löschsperre** | Alle Sicherungen sind weg. Der Kunde zahlt oder verliert seine Daten. |
| **Mit Löschsperre, 30 Tage** | Alle Stände der letzten 30 Tage sind noch da, auch der vom 9. Januar und frühere. |

Der Schutz greift ebenso, wenn jemand von euch aus Versehen löscht.

### Was die Löschsperre nicht kann

**Sie sperrt auch schlechte Sicherungen.** War die Datenbank beim Sichern schon kaputt oder der Server schon gehackt, ist eben dieser Stand geschützt. Im Beispiel sind das die Stände vom 10. bis 20. Januar.

> [!TIP] Kurz gesagt
> Die Löschsperre schützt vor dem Löschen. Die Probe zeigt, ob die Sicherung brauchbar ist. **Du brauchst beides.**

<div style="break-before:page"></div>

### So findest du den richtigen Stand

1. **Zeitpunkt des Einbruchs bestimmen.** Wazuh kann zeigen, wann Dateien verändert wurden oder eine fremde Anmeldung kam.
2. **Den letzten Stand davor nehmen**, im Beispiel den vom 9. Januar. Im Zweifel lieber einen Tag früher.
3. **Getrennt vom Netz einspielen**, auf einem neuen Server, den die Anbieter-Firewall noch ganz abschirmt. Nur du kommst darauf.
4. **Die Lücke schliessen**, Updates einspielen und alle Zugangsdaten ändern, auch die zum Speicher.
5. **Erst jetzt wieder online gehen.** Was seit diesem Stand dazukam, holst du einzeln nach.

Bei CMX One fragt der Installer nach dem Stand und nimmt auch ein Datum. Hat ein Angreifer im Speicher gelöscht, liest er den Stand von einem früheren Zeitpunkt.

### So sorgst du vor

| Regel | Empfehlung für alle Sicherungen | Bei CMX One mit Kopia |
|---|---|---|
| **Mehrere Stände** | zum Beispiel 14 tägliche, 8 wöchentliche und 6 monatliche | 30 tägliche und 12 monatliche |
| **Sperrfrist** | länger, als ein Angriff unbemerkt bleibt: mindestens 30, besser 60 bis 90 Tage | 30 Tage, jede Nacht für alle behaltenen Stände erneuert |
| **Zurückspielen proben** | jede Woche den neusten Stand auf einem Testserver: Startet er? Antwortet die Website? Lässt sich die Datenbank lesen? | jede Woche von selbst: Datenbank, Tresor, Dateien und Zugangsdaten |
| **Grösse beobachten** | Plötzlich viel grösser oder kleiner? Verschlüsselte Dateien lassen eine Sicherung oft stark wachsen. | kontrollierst du selbst unter System → Backup |

**Was heisst «jede Nacht erneuert»?** Übernimmt ein Angreifer den Server und stoppt die Sicherungen, bleiben alle Stände ab dann noch rund **30 Tage** geschützt. So lange hast du Zeit, den Angriff zu bemerken. Lies darum die Tickets der Gruppe «System».

**Was prüft die Probe von CMX One?** Sie läuft auf dem CMX-Server in einer eigenen Umgebung, echte Daten bleiben unberührt. Sie spielt die Datenbank ein, öffnet den Tresor, sucht jede Datei und versucht, eine gesperrte Kopie zu löschen. Wann sie zuletzt gelang, steht unter **System → Backup** bei «Zurückspielen geprobt». Scheitert sie oder fehlt sie über 10 Tage, kommt ein Ticket.

> [!WARNING] Ganze Server probst du selbst
> Die Probe holt jede Woche eine andere Website aus dem Speicher zurück, startet sie aber nicht. Ganze Server prüft sie nicht. Spiele beides ab und zu auf einem Testserver ein.

## Das Sicherheitspaket

Kein Server ist unangreifbar. Das Paket macht Angriffe schwer, zeigt sie früh und begrenzt den Schaden.

<div class="eng" markdown="1">

| Punkt | Was dazugehört | Stand |
|---|---|---|
| **1 Türen zu** | Anbieter-Firewall vor **jedem** Server | richtest du ein, Kapitel 5 |
| | CMX One, Webmail, Kundenportal und Websites ohne VPN, Technik nur mit | vorhanden |
| | Terminal, Zusatzdienste und SSH über **ein** gemeinsames VPN | vorhanden |
| | NetBird-App nur auf eigenen Geräten, nie beim Kunden | gilt immer |
| | Fällt das VPN aus, bleibt die Technik zu | vorhanden |
| | Unbekannte Ports nach 24 Stunden schliessen | vorhanden |
| **2 CMX One härter machen** | Anmeldung mit Passkey | vorhanden |
| | Passkey **nochmals** vor heiklen Aktionen | vorhanden |
| | Web-Firewall blockiert: Websites in Stufen, vor CMX One eindeutige Angriffe | vorhanden |
| | Uploads und Mails auf Viren prüfen (4.4) | vorhanden |
| **3 Früh merken** | Lücken und Angriffe kommen als Ticket der Gruppe «System» | vorhanden |
| | Linux-PCs von Kunden überwachen und per Klick trennen (7.5) | vorhanden |
| | Sicherheitsupdates am selben Tag | Website-Server vorhanden, übrige <span class="badge geplant">GEPLANT</span> |
| **4 Schaden begrenzen** | Verschlüsselte Sicherungen, auch der Websites, mit Löschsperre an einem zweiten Standort, jede Woche von selbst geprobt | vorhanden, Kapitel 8 |
| | Den ganzen VPS täglich sichern, Snapshot vor Updates, unabhängig von CMX One | richtest du ein, Kapitel 8 |
| **5 Fremder Blick** | Eine unabhängige Firma versucht, CMX One zu knacken (Penetrationstest), **bevor** du Sicherheit als Leistung verkaufst. | <span class="badge geplant">GEPLANT</span> |

</div>

**Warum wird der Passkey nochmals gefragt?** Sonst könnte jemand an deinem offenen Computer Befehle an Server schicken oder den Tresor öffnen. Eine Bestätigung gilt 10 Minuten.

## Checkliste für eine neue Installation

<div class="eng" markdown="1">

| Schritt | Erledigt |
|---|---|
| Domain und alle Unteradressen zeigen auf den CMX-Server | ☐ |
| Anbieter-Firewall: zuerst alle Regeln für deine Pakete, dann den Server zugewiesen und getestet | ☐ |
| Port 22 nur für deine Adresse oder deinen CMX-Server offen, nie für alle | ☐ |
| Zwei Passkeys eingerichtet, der zweite auf einem anderen Gerät oder USB-Schlüssel | ☐ |
| S3-Speicher verbunden, erste Probe gut, Instanzschlüssel und Repository-Passwort im Passwort-Manager | ☐ |
| Feste Büro-Adresse im Installer eingetragen, falls vorhanden | ☐ |
| NetBird-App auf dem eigenen Computer verbunden, System → VPN zeigt «nur über das VPN» | ☐ |
| NetBird-App nur auf eigenen Geräten, nie auf Kunden-PCs | ☐ |
| Website-Server: eigene Firewall, danach «Server vorbereiten» | ☐ |
| Scanner: eigene Firewall mit nur einer Regel | ☐ |
| Tägliches Backup des VPS beim Server-Anbieter eingeschaltet | ☐ |
| Für später: Gesamtsicherung an einem zweiten Standort | ☐ |
| Vor jedem grösseren Update: Snapshot erstellt | ☐ |
| Zuständige Person und Stellvertretung bestimmt, sie lesen die Tickets der Gruppe «System» | ☐ |

### Häufige Fehler

| Was du siehst | Wahrscheinlicher Grund |
|---|---|
| Alles weg, gleich nach dem Einschalten der Firewall | Server zugewiesen, bevor alle Regeln standen |
| Website zeigt keine sichere Verbindung | Port 80 oder 443 ist zu, das Zertifikat kann nicht erneuert werden |
| Meeting ohne Bild und Ton | 40000–40100 fehlt, oft bei UDP |
| E-Mails kommen nicht an | Port 25 ist zu, bei manchen Anbietern erst auf Anfrage offen |
| Wazuh zeigt Server als getrennt | Port 1517 auf dem CMX-Server ist zu |
| «Nur über das NetBird-Netz (VPN) erreichbar» | Die VPN-Sperre ist aktiv, die NetBird-App ist aus |
| «Zugang prüfen» scheitert beim Website-Server | Port 22 ist nicht für die Adresse des CMX-Servers offen, oder das VPN läuft nicht |

</div>
