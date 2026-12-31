---
title: CMX One – Web-Firewall, Ports und Sicherheits-Tickets
subtitle: Was CMX One selbst übernimmt · was du tust · was bei einem Fehlalarm hilft
kicker: Anleitung
version: 1.1
date: 31.12.2026
author: CMX One
---

## Das Wichtigste in einer Minute

Die **Web-Firewall** steht vor deinen Websites und prüft jede Anfrage. Sie erkennt zum Beispiel, wenn jemand über ein Formular die Datenbank auslesen will.

Sie kennt zwei Betriebsarten:

| Betriebsart | Was passiert bei einem Angriff? | Wann? |
|---|---|---|
| **Erkennungsmodus** | Er wird nur aufgeschrieben und kommt durch. | Am Anfang, bei jeder neuen Website |
| **Blockieren** | Er wird abgewiesen. | Sobald klar ist, dass keine echten Besucher getroffen werden |

Warum nicht gleich blockieren? Die Web-Firewall hält manchmal auch harmlose Eingaben für einen Angriff. Das ist ein **Fehlalarm**. Beim Blockieren könnte dann ein Kunde dein Formular nicht mehr abschicken.

Darum gilt immer diese Reihenfolge: **beobachten, Fehlalarme ausnehmen, blockieren, weiter beobachten.**

> [!TIP] Du musst an nichts denken
> CMX One beobachtet selbst und erstellt ein Ticket in der Gruppe «System», sobald du etwas tun kannst. Kommt kein Ticket, ist bei der Web-Firewall nichts zu tun.

> [!NOTE] Ab welcher Version
> Diese Anleitung gilt ab der Version von CMX One, die auf 1.0.82 folgt.

### Wer macht was?

| Schritt | CMX One | Du |
|---|---|---|
| Neue Website im Erkennungsmodus starten | selbst | – |
| Jede Stunde lesen, was die Web-Firewall aufgeschrieben hat | selbst | – |
| Angriffe und wahrscheinliche Fehlalarme trennen | selbst | – |
| Ticket erstellen, nachführen und schliessen | selbst | – |
| Fehlalarm bestätigen und Ausnahme eintragen | schlägt sie fertig vor | entscheidest |
| Auf «Blockieren» umstellen | sagt, wann es so weit ist | gibst es frei |
| Danach aufpassen, ob echte Besucher abgewiesen werden | selbst | – |

CMX One stellt nie von selbst um und trägt nie selbst eine Ausnahme ein. Nur du weisst, ob eine Eingabe auf deiner Website normal ist. Sonst könnte sich ein Angreifer eine Ausnahme erschleichen.

## Der Ablauf Schritt für Schritt

<div class="diagram" markdown="1">
<div class="layer"><div class="label">Tag 1</div><div class="box primary"><b>Beobachten</b>Neue Website, die Web-Firewall schreibt nur auf</div></div>
<div class="arrow">▼ CMX One liest jede Stunde mit</div>
<div class="layer"><div class="label">Tag 1 bis 14</div><div class="box accent"><b>Fehlalarm gefunden</b>Ticket mit fertiger Ausnahme</div><div class="box"><b>Nur Angriffe</b>Kein Ticket, nichts zu tun</div></div>
<div class="arrow">▼ 14 Tage ohne Fehlalarm</div>
<div class="layer"><div class="label">Ab Tag 14</div><div class="box accent"><b>Ticket «kann jetzt blockieren»</b>Du gibst das Umstellen frei</div></div>
<div class="arrow">▼ CMX One passt weiter auf</div>
<div class="layer"><div class="label">Danach</div><div class="box primary"><b>Blockieren</b>Angriffe werden abgewiesen</div><div class="box accent"><b>Echter Besucher abgewiesen?</b>Ticket innert etwa einer Stunde</div></div>
<div class="caption">Abbildung 1 – Vom Beobachten zum Blockieren</div>
</div>

### Woran erkennt CMX One einen Fehlalarm?

Ein **wahrscheinlicher Fehlalarm** ist eine beanstandete Anfrage, wenn alles davon zutrifft:

- Sie kam von einer Seite deiner Website, zum Beispiel vom Kontaktformular.
- Sie sieht nicht nach einem Suchprogramm von Angreifern aus, das viele Seiten abklopft.
- Die Person war angemeldet, oder es traf mindestens zwei verschiedene Besucher.

Trifft es nur einen einzelnen Besucher, nennt CMX One ihn als «unklar». Das hält das Umstellen nicht auf.

Ganz sicher ist diese Unterscheidung nicht. Darum steht im Ticket «wahrscheinlich», und darum entscheidest du.

### Was gespeichert wird

CMX One speichert Zeit, Seite und Grund der Beanstandung. Eingaben aus Formularen werden nicht übernommen. Die Internet-Adresse des Besuchers wird nur als Prüfwert gespeichert, nicht lesbar. Nach rund 15 Tagen wird alles gelöscht.

## Auf «Blockieren» umstellen

Du bekommst dieses Ticket:

<img src="ticket0.png" style="width:118mm;border:1px solid #E1E7EF;border-radius:2mm;display:block;margin:0 auto 4mm">

1. Klicke im Ticket ganz unten auf den Link zur Website.
2. Suche die Karte **«WAF und GeoBlocking»** und klicke auf **«Erweitert»**. «WAF» ist die Abkürzung für Web-Firewall.
3. Wähle bei **«WAF-Modus»** den Wert **«Blockieren»**.
4. Klicke auf **«Richtlinie speichern»** und danach auf **«Auf Server anwenden»**.
5. Klicke auf **«Freigeben und ausführen»**.
6. Öffne deine Website und schicke ein Formular ab. Klappt es, bist du fertig.

<div style="display:flex;gap:5mm;align-items:flex-start;break-inside:avoid;margin-top:5mm"><img src="modus.png" style="width:82mm;border:1px solid #E1E7EF;border-radius:2mm"><img src="freigabe.png" style="width:82mm;border-radius:6mm"></div>

> [!TIP] Eine Website nach der anderen
> Stelle zuerst eine Website um, am besten eine eigene. Warte ein paar Tage und nimm dann die nächste. Jede Website wird einzeln umgestellt.

### Wieder zurückstellen

Das geht jederzeit und auf demselben Weg. Wähle bei «WAF-Modus» den Wert **«Erkennungsmodus (nur protokollieren)»**, speichere und wende es an. Danach wird niemand mehr abgewiesen, und die Beobachtung beginnt von vorn.

## Bei einem Fehlalarm

### Ticket «Fehlalarm prüfen»

Die Web-Firewall beobachtet noch. **Es wurde niemand gestört**, es eilt also nicht. Im Ticket steht, welche Seite betroffen ist und welche Ausnahme passt.

Frage dich: **Kenne ich diese Seite, und war das normale Arbeit auf der Website?**

| Antwort | Was du tust |
|---|---|
| **Ja**, zum Beispiel das eigene Kontaktformular | Ausnahme eintragen, siehe unten |
| **Nein**, die Seite kommt mir fremd vor | Nichts. Der Punkt verschwindet nach 14 Tagen von selbst |
| **Weiss nicht** | Nichts eintragen und jemanden fragen, der die Website kennt |

### Ausnahme eintragen

1. Klicke im Ticket unten auf den Link zur Website, dann in der Karte «WAF und GeoBlocking» auf **«Erweitert»**.
2. Klicke auf **«Ausnahme hinzufügen»**.
3. Übernimm **CRS-Regel** und **Genauer Pfad** aus dem Ticket. Schreibe bei **Begründung**, warum das in Ordnung ist. Stehen mehrere Regeln im Ticket, gib es für jede eine eigene Zeile.
4. Klicke auf **«Richtlinie speichern»**, **«Auf Server anwenden»** und **«Freigeben und ausführen»**.

Eine Ausnahme gilt nur für genau diese eine Seite und diese eine Regel. Der übrige Schutz bleibt.

<img src="ausnahme.png" style="width:88mm;border:1px solid #E1E7EF;border-radius:2mm;display:block;margin:3mm auto 4mm">

### Ticket «weist wahrscheinlich echte Besucher ab»

Hier wird schon blockiert, und **Besucher sehen eine Fehlermeldung**. Handle möglichst bald:

1. **Sofort:** Stelle die Website auf «Erkennungsmodus» zurück. Danach kommt wieder jeder durch.
2. **In Ruhe:** Trage die Ausnahme aus dem Ticket ein.
3. **Danach:** CMX One beobachtet wieder 14 Tage und meldet, wenn du erneut umstellen kannst.

Bist du sicher, dass die Ausnahme stimmt, trage sie gleich ein. Dann kann «Blockieren» eingeschaltet bleiben.

> [!NOTE] Ein Kunde ruft an, und es gibt kein Ticket?
> CMX One schaut jede Stunde nach. Stelle in diesem Fall einfach zurück, ohne auf das Ticket zu warten.

## Ports: Welche Türen sind offen?

Ein Server hat viele nummerierte Türen, die **Ports**. Port 443 muss für alle offen sein, sonst lässt sich keine Website öffnen. Türen, die niemand braucht, gehören zu.

Es kann zwei Firewalls geben, die Türen schliessen:

| Firewall | Wo ist sie? | Wer stellt sie ein? |
|---|---|---|
| **Auf dem Server** | Im Server selbst | CMX One, von selbst |
| **Beim Anbieter** | Im Kundenportal, zum Beispiel bei Contabo | Du. CMX One prüft, ob sie etwas sperrt |

### Das macht CMX One selbst

- **Nötige Ports öffnen:** Fehlt in der Firewall auf dem CMX-Server oder einem Website-Server ein nötiger Port, öffnet ihn CMX One und schreibt eine Notiz an den Server.
- **Von aussen nachsehen:** Der CMX-Server prüft die Website-Server, und ein Website-Server prüft den CMX-Server. Ist ein Port zweimal hintereinander zu, kommt ein Ticket.
- **Unbekanntes melden:** Ist ein Programm aus dem Internet erreichbar, das nicht zu CMX One gehört, kommt ein Ticket.

CMX One schliesst nie von selbst einen Port und ändert keine Sperre, die jemand selbst eingetragen hat. Dein Zugang zum Server bleibt immer offen.

<div style="break-before:page"></div>

### Diese Ports braucht es

Stelle eine Firewall beim Anbieter so ein:

| Port | Wofür? | CMX-Server | Website-Server |
|---|---|---|---|
| TCP 80, TCP 443, UDP 443 | Websites und CMX One | für alle | für alle |
| TCP 22 | Zugang zum Server (SSH) | nur für dich | nur für deinen CMX-Server |
| TCP 25, 465, 993, 4190 | E-Mail | für alle, wenn eingeschaltet | – |
| TCP und UDP 40000 bis 40100 | Videotreffen | für alle, wenn eingeschaltet | – |
| TCP 21115 bis 21117, UDP 21116 | Fernwartung | für alle, wenn eingeschaltet | – |
| TCP 1514 und 1517 | Überwachung mit Wazuh | für alle, wenn eingeschaltet | – |
| UDP 3478 | VPN | für alle, wenn eingeschaltet | – |

> [!WARNING] Zuerst die Regeln, dann der Server
> Lege beim Anbieter zuerst alle Regeln an und weise die Firewall erst danach dem Server zu. Sonst sind die Websites in der Zwischenzeit weg.

### Andere Server

Auf Servern, die nicht von CMX One eingerichtet wurden, ändert CMX One nichts von selbst. Fehlt dort eine Firewall, kommt einmal ein Ticket. Öffne dann den Server und klicke in der Karte **«Sicherheit»** auf **«Firewall einschalten»**. Was heute von aussen erreichbar ist, bleibt offen. Kommt CMX One danach nicht mehr auf den Server, schaltet er die Firewall nach 3 Minuten selbst wieder aus.

## Alle Sicherheits-Tickets

Alles, was an der Sicherheit zu tun ist, kommt als Ticket in die Gruppe **«System»**. Jedes Ticket sagt zuerst, was los ist, dann, was zu tun ist. Ist in den Einstellungen eine E-Mail-Adresse für Alarme eingetragen, bekommst du auch eine E-Mail.

| Ticket | Wann kommt es? | Was tust du? |
|---|---|---|
| Web-Firewall kann jetzt blockieren | 14 Tage ohne Fehlalarm | Umstellen, Kapitel 3 |
| Web-Firewall: Fehlalarm prüfen | Echte Besucher würden wahrscheinlich abgewiesen | Prüfen, Kapitel 4 |
| Web-Firewall weist echte Besucher ab | Beim Blockieren, wahrscheinlich ein Fehlalarm | Zurückstellen, Kapitel 4 |
| Einstellung noch nicht angewendet | Gespeichert, aber seit einem Tag nicht auf dem Server | «Auf Server anwenden» klicken |
| Protokoll nicht lesbar | CMX One kann seit 3 Tagen nicht mitlesen | «Erneut vorbereiten» beim Server klicken |
| Keine, gescheiterte oder zu alte Sicherung | Ausserhalb des Servers liegt keine Sicherung, die jünger als 36 Stunden ist | Anweisung im Ticket |
| Ist der Instanzschlüssel sicher aufbewahrt? | Einmal je Installation | Im Passwort-Manager nachsehen, Ticket schliessen |
| Firewall oder CrowdSec fehlt | Auf einem Server fehlt dieser Schutz | Anweisung im Ticket |
| Nötige Ports sind zu | Ein Port ist von aussen nicht erreichbar oder auf dem Server gesperrt | Beim Anbieter öffnen, Kapitel 5 |
| Unbekannte Ports sind offen | Ein fremdes Programm ist aus dem Internet erreichbar | Gewollt: Ticket schliessen. Sonst weitergeben |
| Sicherheitsupdates überfällig, Neustart nötig | Updates warten über 7 Tage oder brauchen einen Neustart | Anweisung im Ticket |

Wie Sicherung und Instanzschlüssel genau funktionieren, steht in der eigenen Anleitung zu Backup und Wiederherstellung.

### Gut zu wissen

- **Ein Ticket je Thema und Server.** Es wird nachgeführt, statt dass immer neue kommen.
- **Die Tickets zu Web-Firewall, Ports und Sicherung schliessen sich selbst**, sobald alles erledigt ist.
- **Du schliesst eines davon von Hand?** Dann kommt es erst wieder, wenn etwas Neues dazukommt.
- **Schützt eine Firewall beim Anbieter deinen Server**, zum Beispiel bei Contabo? Schliesse das Ticket zur fehlenden Firewall. Es kommt dafür nicht wieder.

## Grenzen

- **CMX One selbst:** Die Web-Firewall vor der Adresse von CMX One beobachtet nur. Sie führt kein eigenes Protokoll und lässt sich nicht umstellen. Ein Fehlalarm könnte dich sonst aus deiner eigenen Verwaltung aussperren.
- **Nur Websites aus CMX One:** Ausgewertet werden Websites, die in CMX One unter «Instanzen» stehen und über die Web-Firewall laufen.
- **WordPress:** Wer im Verwaltungsbereich Seiten mit Code bearbeitet, löst eher Fehlalarme aus. Hier sind anfangs mehrere Ausnahmen möglich.
- **Firewall beim Anbieter:** CMX One sieht nur, ob ein Port zu ist, und kann dort nichts ändern. Ob UDP-Ports, Port 25 und die Ports für Videotreffen von aussen offen sind, prüft es nicht.
- **CMX-Server von aussen:** Diese Prüfung braucht mindestens einen Website-Server.
- **Passkeys:** CMX One kann nicht zuverlässig sehen, ob alle Administratoren einen Passkey eingerichtet haben. Dafür gibt es kein Ticket.
- **Kein Ersatz für Updates:** Die Web-Firewall hält viele Angriffe auf, aber nicht alle. Updates und Sicherungen bleiben nötig.
