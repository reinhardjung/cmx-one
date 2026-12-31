---
title: CMX One – Web-Firewall, Ports und Sicherheits-Tickets
subtitle: Was CMX One selbst übernimmt · was du tust · was bei einem Fehlalarm hilft
kicker: Anleitung
version: 1.2
date: 31.12.2026
author: CMX One
---

## Das Wichtigste in einer Minute

Die **Web-Firewall** steht vor deinen Websites und prüft jede Anfrage. Sie erkennt zum Beispiel, wenn jemand über ein Formular die Datenbank auslesen will.

Sie stellt sich selbst ein. Am Anfang beobachtet sie nur. Danach weist sie Angriffe ab, zuerst nur die eindeutigen, dann Schritt für Schritt alle verdächtigen.

Warum nicht gleich alles abweisen? Die Web-Firewall hält manchmal auch harmlose Eingaben für einen Angriff. Das ist ein **Fehlalarm**. Dann könnte ein Kunde dein Formular nicht mehr abschicken.

> [!TIP] Du musst an nichts denken
> CMX One beobachtet, stellt um und stellt bei Bedarf wieder zurück. Braucht es dich, kommt ein Ticket in der Gruppe «System». Kommt kein Ticket, ist nichts zu tun.

> [!NOTE] Ab welcher Version
> Diese Anleitung gilt ab der Version 1.0.83 von CMX One.

### Wer macht was?

| Schritt | CMX One | Du |
|---|---|---|
| Neue Website zuerst nur beobachten | selbst | – |
| Angriffe und wahrscheinliche Fehlalarme trennen | selbst | – |
| Angriffe stufenweise abweisen | selbst | – |
| Zurückstellen, wenn echte Besucher abgewiesen werden | selbst | – |
| Fehlalarm bestätigen und Ausnahme eintragen | schlägt sie fertig vor | entscheidest |
| Nötige Ports auf dem Server öffnen | selbst | – |
| Neuen unbekannten Port schliessen | selbst, nach 24 Stunden | kannst vorher entscheiden |

Eine Ausnahme trägt CMX One nie selbst ein. Nur du weisst, ob eine Eingabe auf deiner Website normal ist. Sonst könnte sich ein Angreifer eine Ausnahme erschleichen.

## Der Ablauf Schritt für Schritt

<div class="diagram" markdown="1">
<div class="layer"><div class="label">Tag 1 bis 3</div><div class="box"><b>Beobachten</b>Neue Website, die Web-Firewall schreibt nur auf</div></div>
<div class="arrow">▼ 3 Tage ohne Hindernis</div>
<div class="layer"><div class="label">Stufe 1</div><div class="box accent"><b>Eindeutige Angriffe abweisen</b>Alles andere kommt durch und wird aufgeschrieben</div></div>
<div class="arrow">▼ 14 Tage ohne Hindernis</div>
<div class="layer"><div class="label">Stufe 2</div><div class="box accent"><b>Auch wahrscheinliche Angriffe abweisen</b></div></div>
<div class="arrow">▼ 14 Tage ohne Hindernis</div>
<div class="layer"><div class="label">Stufe 3</div><div class="box primary"><b>Alle verdächtigen Anfragen abweisen</b></div></div>
<div class="layer" style="margin-top:4mm"><div class="label">Jederzeit</div><div class="box dashed"><b>Echter Besucher abgewiesen?</b>CMX One stellt sofort zurück und schreibt ein Ticket</div></div>
<div class="caption">Abbildung 1 – Die Web-Firewall wird von selbst strenger</div>
</div>

Ein **Hindernis** ist jede Anfrage eines möglichen echten Besuchers, die auf der nächsten Stufe abgewiesen würde. Schon ein einzelner Fall genügt. Dann wartet CMX One, bis eine Ausnahme gilt oder 14 Tage lang nichts mehr vorkam.

Nach jeder Umstellung steht eine Notiz am Server. Am ersten Tag danach schaut CMX One jede Viertelstunde nach statt jede Stunde.

### Woran erkennt CMX One einen Fehlalarm?

Ein **wahrscheinlicher Fehlalarm** ist eine beanstandete Anfrage, wenn alles davon zutrifft:

- Sie kam von einer Seite deiner Website, zum Beispiel vom Kontaktformular.
- Sie sieht nicht nach einem Suchprogramm von Angreifern aus, das viele Seiten abklopft.
- Die Person war angemeldet, oder es traf mindestens zwei verschiedene Besucher.

Ganz sicher ist diese Unterscheidung nicht. Darum steht im Ticket «wahrscheinlich», und darum entscheidest du über Ausnahmen.

### Was gespeichert wird

CMX One speichert Zeit, Seite und Grund der Beanstandung. Eingaben aus Formularen werden nicht übernommen. Die Internet-Adresse des Besuchers wird nur als Prüfwert gespeichert, nicht lesbar. Nach rund 15 Tagen wird alles gelöscht.

## Selbst einstellen

Normalerweise bleibt der Wert auf **«Automatisch (empfohlen)»**. So kommst du zur Einstellung:

1. Öffne in CMX One die Website unter **«Instanzen»**.
2. Suche die Karte **«WAF und GeoBlocking»** und klicke auf **«Erweitert»**. «WAF» ist die Abkürzung für Web-Firewall. Dort steht auch, was sie im Moment tut.
3. Wähle bei **«WAF-Modus»** den Wert.
4. Klicke auf **«Richtlinie speichern»** und danach auf **«Auf Server anwenden»**.
5. Klicke auf **«Freigeben und ausführen»**.

<img src="modus2.png" style="width:125mm;border:1px solid #E1E7EF;border-radius:2mm;display:block;margin:3mm auto 4mm">

| Wert | Was passiert? |
|---|---|
| **Automatisch (empfohlen)** | CMX One wird stufenweise strenger und stellt bei Bedarf zurück |
| **Erkennungsmodus (nur protokollieren)** | Es wird nur aufgeschrieben, nie abgewiesen. Nach 14 ruhigen Tagen sagt dir ein Ticket, dass die Website bereit ist |
| **Blockieren** | Alle verdächtigen Anfragen werden sofort abgewiesen. CMX One stellt nicht selbst zurück |
| **Aus** | Kein Schutz durch die Web-Firewall |

Wählst du «Automatisch» neu, beginnt die Beobachtung von vorn. Hast du früher selbst «Blockieren» oder «Aus» gewählt, bleibt das so.

## Bei einem Fehlalarm

### Ticket «Fehlalarm prüfen»

Die Web-Firewall hat etwas nur aufgeschrieben. **Es wurde niemand gestört**, es eilt also nicht. Strenger wird sie dort erst, wenn das geklärt ist. Im Ticket steht, welche Seite betroffen ist und welche Ausnahme passt.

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

<img src="ausnahme2.png" style="width:88mm;border:1px solid #E1E7EF;border-radius:2mm;display:block;margin:3mm auto 4mm">

### Ticket «weist wahrscheinlich echte Besucher ab»

Hier haben **Besucher eine Fehlermeldung gesehen**.

1. **Sofort:** Steht der Wert auf «Automatisch», stellt CMX One selbst zurück. Du musst nichts tun. Hast du «Blockieren» von Hand gewählt, stelle auf «Automatisch (empfohlen)» um.
2. **In Ruhe:** Kennst du die Seite, trage die Ausnahme aus dem Ticket ein. Dann kann die Web-Firewall wieder strenger werden.
3. **Ohne Ausnahme** wartet CMX One, bis 14 Tage lang nichts mehr vorkam, und versucht es dann erneut.

> [!NOTE] Ein Kunde ruft an, und es gibt kein Ticket?
> CMX One schaut mindestens jede Stunde nach. Eilt es, stelle auf «Erkennungsmodus» um, ohne auf das Ticket zu warten.

## Ports: Welche Türen sind offen?

Ein Server hat viele nummerierte Türen, die **Ports**. Port 443 muss für alle offen sein, sonst lässt sich keine Website öffnen. Türen, die niemand braucht, gehören zu.

Es kann zwei Firewalls geben, die Türen schliessen:

| Firewall | Wo ist sie? | Wer stellt sie ein? |
|---|---|---|
| **Auf dem Server** | Im Server selbst | CMX One, von selbst |
| **Anbieter-Firewall** | Im Kundenportal des Anbieters, bei dem der Server steht | Du. CMX One prüft, ob sie etwas sperrt |

### Das macht CMX One selbst

- **Nötige Ports öffnen:** Fehlt in der Firewall auf dem CMX-Server oder einem Website-Server ein nötiger Port, öffnet ihn CMX One und schreibt eine Notiz an den Server.
- **Von aussen nachsehen:** Der CMX-Server prüft die Website-Server, und ein Website-Server prüft den CMX-Server. Ist ein Port zweimal hintereinander zu, kommt ein Ticket.
- **Unbekanntes schliessen:** Ist neu ein Programm aus dem Internet erreichbar, das nicht zu CMX One gehört, kommt innert etwa einer Stunde ein Ticket. Ohne Antwort schliesst CMX One den Port nach 24 Stunden.

Eine Sperre, die jemand selbst eingetragen hat, ändert CMX One nicht.

### Ein unbekannter Port ist offen

Im Ticket findest du die Karte **«Offene Ports»**:

<img src="ticketports.png" style="width:140mm;border:1px solid #E1E7EF;border-radius:2mm;display:block;margin:3mm auto 4mm">

| Frage | Klicke auf |
|---|---|
| Kennst du das Programm, und soll es von aussen erreichbar sein? | **«Erlauben»**. Der Port bleibt offen, und es kommt kein Ticket mehr |
| Kennst du es nicht, oder braucht es niemand von aussen? | **«Schliessen»** |

- **Keine Antwort:** Ein neuer Port geht 24 Stunden nach dem Ticket von selbst zu. Das Ticket nur zu schliessen zählt nicht als Antwort.
- **Schon länger offen:** Was beim ersten Nachsehen bereits offen war, bleibt offen, bis du entscheidest.
- **Doch gebraucht?** Klicke auf «Erlauben», auch später. Du findest die Liste auch beim Server in der Karte «Sicherheit». Innert etwa einer Viertelstunde ist der Port wieder offen.

> [!NOTE] Diese Ports schliesst CMX One nie
> Deinen Zugang zum Server (SSH), die Ports 80 und 443 und auf dem CMX-Server alle Ports der eingeschalteten Dienste von CMX One.

### Diese Ports braucht es

Stelle die Anbieter-Firewall so ein. Die Namen der Felder sind je Anbieter etwas anders, gemeint sind immer Protokoll, Port und «von wo»:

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
> Lege in der Anbieter-Firewall zuerst alle Regeln an und weise die Firewall erst danach dem Server zu. Sonst sind die Websites in der Zwischenzeit weg.

### Andere Server

Auf Servern, die nicht von CMX One eingerichtet wurden, ändert CMX One nichts von selbst. Einen neuen unbekannten Port meldet es dort nur, schliessen kannst du ihn mit einem Klick. Fehlt dort eine Firewall, kommt einmal ein Ticket. Öffne dann den Server und klicke in der Karte **«Sicherheit»** auf **«Firewall einschalten»**. Was heute von aussen erreichbar ist, bleibt offen. Kommt CMX One danach nicht mehr auf den Server, schaltet er die Firewall nach 3 Minuten selbst wieder aus.

## Alle Sicherheits-Tickets

Alles, was an der Sicherheit zu tun ist, kommt als Ticket in die Gruppe **«System»**. Jedes Ticket sagt zuerst, was los ist, dann, was zu tun ist. Ist in den Einstellungen eine E-Mail-Adresse für Alarme eingetragen, bekommst du auch eine E-Mail.

| Ticket | Wann kommt es? | Was tust du? |
|---|---|---|
| Web-Firewall kann jetzt blockieren | Nur wenn «Erkennungsmodus» von Hand gewählt ist, nach 14 Tagen ohne Fehlalarm | Auf «Automatisch» umstellen, Kapitel 3 |
| Web-Firewall: Fehlalarm prüfen | Echte Besucher würden wahrscheinlich abgewiesen | Prüfen, Kapitel 4 |
| Web-Firewall weist echte Besucher ab | Beim Abweisen, wahrscheinlich ein Fehlalarm | Meist nur Ausnahme prüfen, Kapitel 4 |
| Einstellung noch nicht angewendet | Gespeichert, aber seit einem Tag nicht auf dem Server | «Auf Server anwenden» klicken |
| Protokoll nicht lesbar | CMX One kann seit 3 Tagen nicht mitlesen | «Erneut vorbereiten» beim Server klicken |
| Keine, gescheiterte oder zu alte Sicherung | Ausserhalb des Servers liegt keine Sicherung, die jünger als 36 Stunden ist | Anweisung im Ticket |
| Ist der Instanzschlüssel sicher aufbewahrt? | Einmal je Installation | Im Passwort-Manager nachsehen, Ticket schliessen |
| Firewall oder CrowdSec fehlt | Auf einem Server fehlt dieser Schutz | Anweisung im Ticket |
| Nötige Ports sind zu | Ein Port ist von aussen nicht erreichbar oder auf dem Server gesperrt | In der Anbieter-Firewall öffnen, Kapitel 5 |
| Unbekannte Ports sind offen | Ein fremdes Programm ist aus dem Internet erreichbar | «Erlauben» oder «Schliessen», Kapitel 5 |
| Sicherheitsupdates überfällig, Neustart nötig | Updates warten über 7 Tage oder brauchen einen Neustart | Anweisung im Ticket |

Wie Sicherung und Instanzschlüssel genau funktionieren, steht in der eigenen Anleitung zu Backup und Wiederherstellung.

### Gut zu wissen

- **Ein Ticket je Thema und Server.** Es wird nachgeführt, statt dass immer neue kommen.
- **Die Tickets zu Web-Firewall, Ports und Sicherung schliessen sich selbst**, sobald alles erledigt ist.
- **Du schliesst eines davon von Hand?** Dann kommt es erst wieder, wenn etwas Neues dazukommt.
- **Schützt eine Anbieter-Firewall deinen Server?** Schliesse das Ticket zur fehlenden Firewall. Es kommt dafür nicht wieder.

## Grenzen

- **CMX One selbst:** Auch vor der Adresse von CMX One weist die Web-Firewall eindeutige Angriffe ab. Strenger wird sie dort nicht, damit du dich nie aus deiner eigenen Verwaltung aussperrst. Die Suche und Dateinamen sind ausgenommen, Texte in Formularen prüft sie nicht.
- **Zusatzdienste:** Dienste mit eigener Adresse, zum Beispiel Webmail oder Videotreffen, schützt diese Web-Firewall nicht.
- **Nur Websites aus CMX One:** Ausgewertet werden Websites, die in CMX One unter «Instanzen» stehen und über die Web-Firewall laufen.
- **WordPress:** Wer im Verwaltungsbereich Seiten mit Code bearbeitet, löst eher Fehlalarme aus. Hier sind anfangs mehrere Ausnahmen möglich.
- **Anbieter-Firewall:** CMX One sieht nur, ob ein Port zu ist, und kann dort nichts ändern. Ob UDP-Ports, Port 25 und die Ports für Videotreffen von aussen offen sind, prüft es nicht.
- **CMX-Server von aussen:** Diese Prüfung braucht mindestens einen Website-Server.
- **Passkeys:** CMX One kann nicht zuverlässig sehen, ob alle Administratoren einen Passkey eingerichtet haben. Dafür gibt es kein Ticket.
- **Kein Ersatz für Updates:** Die Web-Firewall hält viele Angriffe auf, aber nicht alle. Updates und Sicherungen bleiben nötig.
