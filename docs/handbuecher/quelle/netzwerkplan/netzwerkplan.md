---
title: CMX One – Netzwerkplan und Firewall
subtitle: Aufbau · Ports und Firewall-Einstellungen · VPN · wer mit wem spricht
kicker: Handbuch
version: 1.0
date: 31.12.2026
author: CMX One
---

## Das Wichtigste in einer Minute

Dieses Handbuch zeigt, wie eine Installation von CMX One im Netz aufgebaut ist und welche Türen in der Firewall offen sein müssen.

- **Ein CMX-Server genügt.** Darauf laufen CMX One, die Anmeldung und alle Zusatzdienste. Website-Server und Scanner kommen nur dazu, wenn du sie brauchst.
- **Jeder Server braucht zwei Firewalls:** eine beim Anbieter und eine auf dem Server. Die auf dem Server stellt CMX One ein, die beim Anbieter du (Kapitel 5).
- **Angemeldet wird mit Passkey.** Das ist die Anmeldung mit Fingerabdruck, Gesicht oder Geräte-PIN. Ein Passwort, das man stehlen könnte, gibt es dabei nicht.
- **Server werden über ein VPN verwaltet.** CMX One bringt dafür NetBird mit (Kapitel 6).

Das Handbuch gilt ab der Version, die auf 1.0.82 folgt. Was noch nicht gebaut ist, trägt die Marke <span class="badge geplant">GEPLANT</span>.

### Die Beispiele in diesem Handbuch

Ersetze die Beispiele durch deine eigenen Werte.

| Beispiel | Bedeutung |
|---|---|
| `beispiel.ch` | deine Hauptdomain |
| `203.0.113.10` | dein CMX-Server |
| `203.0.113.20` | ein Website-Server |
| `203.0.113.30` | dein Scanner |
| `198.51.100.5` | deine feste Internet-Adresse im Büro |

### Begriffe

| Begriff | Einfach erklärt |
|---|---|
| Port | Eine nummerierte Tür am Server. Port 443 ist die Tür für Websites. |
| TCP und UDP | Zwei Arten, Daten zu schicken. In der Firewall wählst du je Regel eine davon. |
| SSH | Der Zugang der Technik zum Server, Port 22. |
| VPN | Ein verschlüsselter Tunnel durch das Internet, nur für angemeldete Geräte. |
| Agent | Ein kleines Programm auf einem Server, das Zustand und Angriffe an CMX One meldet. |

## Der Netzwerkplan auf einer Seite

![[uebersicht.svg]]

## Die Server im Einzelnen

### CMX-Server

Von aussen nimmt der Webserver **Caddy** alle Webadressen an und gibt sie an den richtigen Dienst weiter. Datenbanken und interne Dienste haben keine Tür nach aussen. Nur Mail, Meetings, Fernwartung, Wazuh und das VPN haben zusätzlich eigene Ports.

Die Spalte «Bei aktiver VPN-Sperre» erklärt Kapitel 6.

<div class="eng" markdown="1">

| Adresse | Dienst | Paket | Bei aktiver VPN-Sperre |
|---|---|---|---|
| `one.` | CMX One | Kern | nur VPN, Links für Kunden bleiben offen |
| `login.` | Anmeldung (Pocket ID) | Kern | offen |
| `vpn.` | VPN (NetBird) | Kern | offen, sonst käme niemand hinein |
| `karte.` | Digitale Visitenkarten | Kern | offen |
| `term.` | Terminal (Termix) | Web, Guard | nur VPN |
| `uptime.` `secure.` | Uptime Kuma, Wazuh | Guard | nur VPN |
| `beszel.` `patch.` `fleet.` | Beszel, PatchMon, FleetDM | Guard | nur VPN, Agenten bleiben offen |
| `git.` | Quellcode der Websites (Forgejo) | Web | offen, mit eigener Anmeldung |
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
| Browser | CMX-Server | TCP 80, 443, UDP 443 | CMX One, Shop, Portal, Links |
| Browser | Website-Server | TCP 80, 443, UDP 443 | Websites |
| CMX-Server | Website-Server | TCP 22 durch das VPN | Einrichten, ausliefern, Updates |
| CMX-Server | Scanner | TCP 22 | Scan starten, Bericht holen |
| Website-Server, Scanner | CMX-Server | TCP 443, 1517 | Agenten melden Zustand und Angriffe |
| Website-Server | CMX-Server | TCP 443, 465 | Fertige Websites holen, Formulare per Mail senden |
| Andere Mailserver | CMX-Server | TCP 25 | E-Mails empfangen |
| CMX-Server | Internet | ausgehend | Updates, Zertifikate, Mailversand |

</div>

Alle Agenten melden sich **selbst** beim CMX-Server. Auf den überwachten Servern braucht es dafür keine offene Tür. CMX-Server und Website-Server arbeiten nur mit IPv4.

## Die Schutzschichten

![[schichten.svg]]

| Schicht | Vergleich | Was sie macht | Wer stellt sie ein? |
|---|---|---|---|
| **1 Anbieter-Firewall** | Zaun ums Haus | Lässt nur bestimmte Ports bis zum Server durch. | Du |
| **2 ufw** | Haustür | Macht dasselbe nochmals auf dem Server. | CMX One |
| **3 CrowdSec** | Türsteher mit Liste | Sperrt Adressen, die beim Angreifen auffallen oder als Angreifer bekannt sind. | CMX One |
| **4 Coraza** | Taschenkontrolle | Liest Web-Anfragen und erkennt Angriffe darin. | CMX One, «Blockieren» gibst du frei |
| **5 Anmeldung** | Ausweis | Passkey und passende Gruppe, sonst kein Zutritt. | Du vergibst die Gruppen |

Eine Schicht allein genügt nie. Jede fängt etwas ab, das die anderen nicht sehen.

> [!NOTE] Coraza beobachtet zuerst
> Bei neuen Websites schreibt Coraza Angriffe nur auf. Blockiert wird erst, wenn du es je Website einschaltest. Vor CMX One selbst beobachtet Coraza immer nur. Wie du umstellst, steht im Handbuch «Web-Firewall, Ports und Sicherheits-Tickets».

### Warum reicht die Firewall auf dem Server nicht?

Viele Dienste von CMX One laufen in Containern (Docker). Ports, die Docker öffnet, gehen **an der ufw vorbei**. Startet jemand auf dem Server versehentlich ein weiteres Programm in Docker, ist es sofort im Internet, auch wenn die ufw es nicht erlaubt.

Die Firewall beim Anbieter steht davor und lässt sich so nicht umgehen. **Dort ist alles zu, was du nicht ausdrücklich erlaubst.** Sie ist darum die richtige Lösung für unbekannte Ports.

| Ein unbekannter Port ist offen | Ergebnis |
|---|---|
| ohne Anbieter-Firewall | Er ist aus dem Internet erreichbar. CMX One meldet ihn mit einem Ticket. |
| mit Anbieter-Firewall | Er ist von aussen zu. Das Ticket kommt trotzdem, damit du aufräumen kannst. |

CMX One schliesst unbekannte Ports nicht selbst. Es könnte ein Programm sein, das du brauchst.

## Firewall einstellen

### CMX-Server: Regeln beim Anbieter

Diese Regeln braucht **jeder** CMX-Server:

| Protokoll | Port | Quelle | Wofür |
|---|---|---|---|
| TCP | 80, 443 | alle | CMX One und alle Webadressen, Zertifikate |
| UDP | 443 | alle | dasselbe, schnellere Verbindung |
| UDP | 3478 | alle | VPN: Geräte finden den direkten Weg |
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
| **Guard** | TCP | 1514, 1517 | alle | Agenten von Wazuh (1514 nur für alte Agenten) |

**Business, Shop, Web und Display** brauchen keine weiteren Ports. Hast du alle Pakete installiert, brauchst du alle Regeln aus beiden Tabellen.

> [!WARNING] Keine feste Adresse im Büro?
> Dann ändert sich deine Adresse ab und zu, und die Regel für Port 22 passt nicht mehr. CMX One läuft trotzdem weiter. Passe die Regel beim Anbieter an, wenn du SSH brauchst, oder verwende das VPN.

### Website-Server: Regeln beim Anbieter

| Protokoll | Port | Quelle | Wofür |
|---|---|---|---|
| TCP | 80, 443 | alle | Websites und Zertifikate |
| UDP | 443 | alle | Websites, schnellere Verbindung |
| TCP | 22 | nur dein CMX-Server, `203.0.113.10` | Server vorbereiten |

Nimm für jeden weiteren Website-Server dieselbe Firewall. Hast du mehrere CMX-Server, trägst du alle Adressen ein, mit Komma getrennt.

### Scanner: Regeln beim Anbieter

| Protokoll | Port | Quelle | Wofür |
|---|---|---|---|
| TCP | 22 | nur dein CMX-Server, `203.0.113.10` | Scans starten, Berichte holen |

Ausgehend darf nichts gesperrt sein, sonst sind die Berichte falsch.

### Auf dem Server: ufw

Das macht CMX One selbst. Eingehend ist alles gesperrt ausser diesen Ports, ausgehend ist alles erlaubt.

| Server | Offen für alle | SSH (22) |
|---|---|---|
| **CMX-Server** | TCP 80, 443, UDP 443, 3478, mit Paket Team auch 21115–21117 und UDP 21116 | offen, bei aktiver VPN-Sperre nur VPN und Notzugang |
| **Website-Server** | TCP 80, 443, UDP 443 | nach dem Vorbereiten nur VPN und Notzugang |
| **Scanner und andere** | was du festlegst | CMX One schaltet dort nichts von selbst ein |

Die Ports für Mail, Meetings und Wazuh öffnet Docker, darum fehlen sie hier. CMX One prüft die Ports regelmässig, öffnet fehlende nötige und schliesst nie etwas.

<div style="break-before:page"></div>

### Anleitung für Contabo

1. Melde dich im [Kundenportal](https://new.contabo.com) an und öffne **«Network Services»** und dann **«Firewalling»**.
2. Erstelle eine Firewall und gib ihr einen klaren Namen, zum Beispiel «CMX-Server», «Websites» oder «Scanner».
3. Öffne sie und klicke unter **«Inbound Rules»** auf **«Add rule to firewall»**.
4. Lege die Regeln aus den Tabellen an. Mehrere Ports trennst du mit Komma, einen Bereich schreibst du mit Bindestrich, zum Beispiel `40000-40100`. Bei «Source» wählst du **«Any»** für alle oder trägst die Adresse ein.
5. Wähle erst jetzt unter **«Active VPS/VDS»** den Server aus und speichere. Die Regeln gelten sofort.

Alles, was keine Regel hat, ist danach zu. Diese Sperre ist bei Contabo fest eingebaut. Ausgehend bleibt alles offen.

> [!WARNING] Zuerst alle Regeln, dann der Server
> Weist du den Server vorher zu, sind Websites und CMX One weg, bis alle Regeln stehen.

### Andere Anbieter

Die Regeln sind überall gleich, nur die Namen ändern sich. Suche nach «Firewall», «Cloud Firewall» oder «Security Group» und achte auf drei Punkte:

- **Eingehend:** Die Regeln aus den Tabellen, der Rest muss gesperrt sein.
- **Ausgehend:** Alles erlauben.
- **Antworten:** Manche einfachen Filter lassen Antworten auf eigene Anfragen nicht von selbst durch. Dann funktionieren Updates nicht mehr. Frage den Anbieter nach einer «stateful» Firewall.

<div style="break-before:page"></div>

### Danach testen

Klappt etwas nicht, nimm den Server unter «Active VPS/VDS» wieder heraus. Dann ist alles wie vorher, und du kannst die Regeln in Ruhe prüfen.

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

Jede Installation von CMX One hat ihr **eigenes** NetBird unter `vpn.beispiel.ch`. Kein Partner sieht das Netz eines anderen. Angemeldet wird mit demselben Passkey wie bei CMX One.

### Wann schliesst die VPN-Sperre?

| Lage | Was gilt |
|---|---|
| Noch kein Gerät der Administration im VPN | Alles ist über das Internet erreichbar, geschützt durch die Anmeldung. |
| Das erste Gerät der Administration hat sich verbunden | Innert etwa 5 Minuten sind CMX One, Terminal, SSH und die Verwaltung der Dienste **nur noch über das VPN** erreichbar. |
| NetBird fällt auf dem CMX-Server aus | Die Sperre öffnet sich innert etwa 5 Minuten von selbst. |

Offen bleiben Websites, Shop, Kundenportal, Meetings, Webmail, Mail, Formulare und die Links für Kunden.

> [!WARNING] Bevor du die NetBird-App installierst
> Die Sperre betrifft auch CMX One selbst. Danach braucht jedes Gerät, das CMX One öffnet, die NetBird-App. Anmelden dürfen sich dort nur die Administration und Mitglieder einer Tool-Gruppe. Alle anderen Mitarbeitenden kämen nur noch über eine feste Büro-Adresse mit Notzugang hinein.

**Notzugang:** Feste Internet-Adressen wie die des Büros kommen auch ohne VPN hinein. Der Installer fragt danach. Bei der Firewall des Anbieters muss Port 22 für diese Adresse ebenfalls offen sein. Als letzter Weg bleibt immer die Konsole im Kundenportal des Anbieters.

### Warum NetBird und nicht OpenVPN?

| | NetBird | OpenVPN |
|---|---|---|
| App auf dem Gerät | nötig | nötig |
| Neues Gerät | App installieren, mit Passkey anmelden | meist eine Datei mit Zertifikat je Gerät verteilen |
| Gerät verloren | in der Verwaltung entfernen | Zertifikat zurückziehen |
| Weg der Daten | wenn möglich direkt von Gerät zu Gerät | über den VPN-Server |
| Geschwindigkeit | meist schneller (WireGuard) | meist langsamer, neue Versionen holen auf |
| Wer darf wohin? | je Gruppe einstellbar, CMX One macht es selbst | von Hand auf dem Server |
| Strenge Firmennetze | weicht auf Port 443 aus | kann auf Port 443 laufen, wenn so eingerichtet |
| Verbreitung | jünger, weniger bekannt | seit über 20 Jahren, in vielen Routern eingebaut |

**Unser Entscheid:** NetBird ist einfacher zu bedienen, und CMX One kann es vollständig selbst einrichten. Jeder von Hand verteilte Schlüssel weniger ist ein Risiko weniger. OpenVPN ist ebenfalls sicher. Es lohnt sich, wenn ein Kunde es verlangt oder ein vorhandener Router nur OpenVPN kann.

<div style="break-before:page"></div>

### Was heisst «strenge Firmen-Firewall»?

Manche Firmen, Hotels und Schulen lassen aus ihrem Netz nur normales Surfen zu, also Port 443. Alles andere ist gesperrt, auch viele VPN.

NetBird versucht zuerst den direkten, schnellen Weg. Geht das nicht, schickt es die Daten über deinen CMX-Server auf Port 443. Für das fremde Netz sieht das wie der Besuch einer Website aus. Die Daten bleiben dabei von Gerät zu Gerät verschlüsselt, die Verbindung ist nur etwas langsamer.

Garantiert ist es nicht: Firmen, die auch den Verkehr auf Port 443 öffnen und prüfen, können jedes VPN sperren.

### Was sich am VPN noch ändern soll

<span class="badge geplant">GEPLANT</span> Noch nicht gebaut und ohne Termin:

- CMX One soll von überall mit Passkey erreichbar bleiben, auch bei aktiver Sperre. Nur Terminal, SSH und die Verwaltung der Dienste bleiben hinter dem VPN.
- Wer mehrere eigene CMX-Server hat, soll sie in einem gemeinsamen VPN verwalten können.

## Sicherungen

| Was | Wann | Wo |
|---|---|---|
| CMX One: Datenbank, Dateien, Zusatzdienste | täglich in der Nacht, 14 Tage | auf dem CMX-Server |
| Websites: Dateien und Datenbank | täglich in der Nacht, 14 Stände | auf dem Website-Server |

> [!WARNING] Eine Sicherung auf demselben Server genügt nicht
> Fällt der Server ganz aus oder verschlüsselt ihn ein Angreifer, ist sie auch weg. Du brauchst eine Kopie an einem anderen Ort. Bis CMX One das von selbst macht, hilft zum Beispiel die Sicherung deines Anbieters.

<span class="badge geplant">GEPLANT</span> Verschlüsselte Kopien bei einem zweiten Anbieter, mit einer Sperre gegen Löschen. Der CMX-Server schickt sie über Port 443 nach aussen. In der Firewall braucht es dafür keine neue Regel.

## Checkliste für eine neue Installation

<div class="eng" markdown="1">

| Schritt | Erledigt |
|---|---|
| Domain und alle Unteradressen zeigen auf den CMX-Server | ☐ |
| Firewall beim Anbieter: alle Regeln für deine Pakete angelegt | ☐ |
| Erst danach den Server zugewiesen und getestet | ☐ |
| Port 22 nur für deine Adresse oder deinen CMX-Server offen, nie für alle | ☐ |
| Passkey eingerichtet, auf mindestens zwei Geräten | ☐ |
| Instanzschlüssel im Passwort-Manager gespeichert | ☐ |
| Notzugang mit fester Adresse eingetragen, falls vorhanden | ☐ |
| Vor der ersten NetBird-App: Kapitel 6 gelesen | ☐ |
| Website-Server: eigene Firewall, danach «Server vorbereiten» | ☐ |
| Scanner: eigene Firewall mit nur einer Regel | ☐ |
| Eine Sicherung liegt ausserhalb des Servers | ☐ |
| Tickets der Gruppe «System» werden gelesen | ☐ |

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
