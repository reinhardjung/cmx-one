-- Sicherheitstipps (Regel 127, Reiny 24.12.2026): acht Anleitungen in der neuen Wissenskategorie „Sicherheit“, für
-- Kunden sichtbar auf help.<Domain>. Einmalig angelegt, danach gehören sie dem Partner: ändern, ausblenden oder
-- löschen unter Tickets → Wissen, kein Update überschreibt sie. Gleichnamige Einträge bleiben unberührt.
-- Eigene Texte nach den Empfehlungen des Bundesamts für Cybersicherheit (BACS); dessen Texte und Bilder sind geschützt
-- und werden nur verlinkt. Neutral für jeden Partner: keine Firmen- und Produktnamen.
INSERT INTO lookup_value (id, type, label, normalized, sort_order)
SELECT gen_random_uuid(), 'ticket.knowledgeCategory', 'Sicherheit', 'sicherheit', coalesce(max(sort_order), -1) + 1
  FROM lookup_value WHERE type = 'ticket.knowledgeCategory'
ON CONFLICT ON CONSTRAINT lookup_unique DO NOTHING;

INSERT INTO knowledge_entry (id, title, keywords, body, category_id, public)
SELECT gen_random_uuid(), d.title, d.keywords, d.body, (SELECT id FROM lookup_value WHERE type = 'ticket.knowledgeCategory' AND normalized = 'sicherheit' LIMIT 1), true
FROM (VALUES
('Die fünf wichtigsten Schutzmassnahmen',
 'Sicherheit, Schutz, Cyberangriff, Hacker, Tipps, BACS',
 $h$<p>Die meisten Angriffe lassen sich mit wenigen Gewohnheiten abwehren. Diese fünf bringen am meisten, privat und im Betrieb.</p>
<ol>
<li><strong>Anmeldung doppelt absichern.</strong> Schalten Sie die Zwei-Faktor-Anmeldung ein, zuerst bei E-Mail, E-Banking und Cloud-Diensten. Ein gestohlenes Passwort allein reicht dann nicht mehr.</li>
<li><strong>Daten regelmässig sichern.</strong> Bewahren Sie mindestens eine Sicherung getrennt vom Gerät auf, damit ein Angriff sie nicht erreicht.</li>
<li><strong>Updates sofort einspielen.</strong> Lassen Sie Computer, Handy und Programme automatisch aktualisieren. Denken Sie auch an Router, Netzwerkspeicher, Kameras und Drucker.</li>
<li><strong>Bei Nachrichten misstrauisch bleiben.</strong> Öffnen Sie keine unerwarteten Links und Anhänge. Fragen Sie im Zweifel telefonisch nach, über eine Nummer, die Sie selbst auf der Website des Absenders nachschlagen.</li>
<li><strong>Für jeden Dienst ein eigenes Passwort.</strong> Verwenden Sie mindestens 12 Zeichen und nie dasselbe Passwort zweimal. Ein Passwortmanager merkt sich alle für Sie.</li>
</ol>
<p>Quelle: <a href="https://www.bacs.admin.ch/de/erste-schritte-unternehmen-behoerden" target="_blank" rel="noopener noreferrer">Bundesamt für Cybersicherheit (BACS), Erste Schritte</a>. Eigene Zusammenfassung, Stand Dezember 2026.</p>$h$),
('Phishing und Betrug erkennen',
 'Sicherheit, Phishing, Smishing, Vishing, Spam, Betrug, SMS, Anruf, Fake, QR-Code',
 $h$<p>Betrüger geben sich als Bank, Post, Behörde oder Bekannte aus. Ziel sind Ihr Passwort, Ihre Kartendaten oder eine Zahlung.</p>
<p><strong>Typische Warnzeichen</strong></p>
<ul>
<li>Man setzt Sie unter Druck: Das Konto werde gesperrt, eine Busse drohe, es eile.</li>
<li>Jemand fragt nach Passwort, Code oder Kartendaten. Banken und Behörden tun das nie per E-Mail oder Telefon.</li>
<li>Ein Anrufer will, dass Sie ein Programm für den Fernzugriff installieren.</li>
<li>Die Chefin oder ein Lieferant verlangt plötzlich eine dringende Zahlung oder nennt ein neues Konto.</li>
<li>Der Absender wirkt echt. Namen und Telefonnummern lassen sich aber fälschen und beweisen nichts.</li>
</ul>
<p><strong>So verhalten Sie sich richtig</strong></p>
<ul>
<li>Klicken Sie nicht auf den Link. Tippen Sie die Adresse der Bank oder des Dienstes selbst im Browser ein.</li>
<li>Geben Sie nach dem Scannen eines QR-Codes keine Anmeldedaten ein.</li>
<li>Legen Sie bei verdächtigen Anrufen auf und rufen Sie die offizielle Nummer an.</li>
<li>Lassen Sie sich neue Kontonummern immer telefonisch bestätigen, über eine Nummer, die Sie bereits kennen.</li>
</ul>
<p>Quelle: <a href="https://www.bacs.admin.ch/de/phishing-de" target="_blank" rel="noopener noreferrer">BACS, Phishing, Vishing, Smishing</a>. Eigene Zusammenfassung, Stand Dezember 2026.</p>$h$),
('Sichere Passwörter und Zwei-Faktor-Anmeldung',
 'Sicherheit, Passwort, Kennwort, Passwortmanager, 2FA, MFA, Passkey, WLAN',
 $h$<p>Wird ein Dienst gehackt, probieren Angreifer die erbeuteten Passwörter überall sonst aus. Deshalb braucht jeder Dienst sein eigenes.</p>
<ul>
<li>Verwenden Sie mindestens 12 Zeichen, gemischt aus Buchstaben, Zahlen und Sonderzeichen. Für das WLAN sind mindestens 20 Zeichen empfohlen.</li>
<li>Speichern Sie Passwörter in einem Passwortmanager, nicht auf Zetteln oder in einer Tabelle.</li>
<li>Schalten Sie die Zwei-Faktor-Anmeldung überall ein, wo es sie gibt. Beginnen Sie mit der E-Mail, denn darüber lassen sich fast alle anderen Passwörter zurücksetzen.</li>
<li>Ersetzen Sie voreingestellte Passwörter an Router, Kameras und Smart-Home-Geräten.</li>
<li>Geben Sie Passwörter und Codes niemandem weiter, auch nicht am Telefon.</li>
<li>Ändern Sie ein Passwort sofort, wenn jemand anderes es kennen könnte.</li>
</ul>
<p>Quelle: <a href="https://www.bacs.admin.ch/de/geraeteschutz" target="_blank" rel="noopener noreferrer">BACS, Geräteschutz, Passwörter und Zugriffsschutz</a>. Eigene Zusammenfassung, Stand Dezember 2026.</p>$h$),
('Daten richtig sichern',
 'Sicherheit, Backup, Datensicherung, 3-2-1, Time Machine, Festplatte, NAS, Ransomware',
 $h$<p>Eine gute Sicherung hilft bei Diebstahl, Defekt und Erpressung. Bewährt hat sich die 3-2-1-Regel:</p>
<ul>
<li><strong>3 Kopien:</strong> das Original und zwei Sicherungen</li>
<li><strong>2 verschiedene Medien:</strong> zum Beispiel externe Festplatte und Cloud</li>
<li><strong>1 Kopie ausser Haus:</strong> geschützt vor Feuer, Wasser und Diebstahl</li>
</ul>
<p><strong>Darauf kommt es an</strong></p>
<ul>
<li>Lassen Sie die Sicherung automatisch laufen, zum Beispiel mit Time Machine auf dem Mac oder dem Dateiversionsverlauf in Windows.</li>
<li>Trennen Sie die externe Festplatte danach vom Gerät. Was angeschlossen bleibt, kann mitverschlüsselt werden.</li>
<li>Stellen Sie regelmässig zur Probe eine Datei wieder her. Erst dann wissen Sie, dass die Sicherung funktioniert.</li>
<li>Prüfen Sie bei Cloud-Speichern, ob sich frühere Versionen zurückholen lassen, und schalten Sie die Zwei-Faktor-Anmeldung ein.</li>
</ul>
<p>Quelle: <a href="https://www.bacs.admin.ch/de/datensicherung" target="_blank" rel="noopener noreferrer">BACS, Datensicherung</a>. Eigene Zusammenfassung, Stand Dezember 2026.</p>$h$),
('Notfall: Passwort oder Kartendaten preisgegeben',
 'Sicherheit, Notfall, Phishing, geklickt, Kreditkarte, sperren, Passwort, Betrug',
 $h$<p>Handeln Sie sofort, jede Minute zählt.</p>
<p><strong>Passwort eingegeben</strong></p>
<ol>
<li>Ändern Sie das Passwort überall, wo Sie es verwendet haben.</li>
<li>War es das Passwort Ihrer E-Mail, setzen Sie auch die Passwörter der Dienste zurück, die mit dieser Adresse verbunden sind.</li>
<li>Schalten Sie die Zwei-Faktor-Anmeldung ein.</li>
</ol>
<p><strong>Kartendaten angegeben oder Geld überwiesen</strong></p>
<ol>
<li>Rufen Sie Ihre Bank oder den Kartenanbieter an und lassen Sie die Karte sperren.</li>
<li>Ist Geld weg, erstatten Sie Anzeige bei der <a href="https://www.suisse-epolice.ch/search-station" target="_blank" rel="noopener noreferrer">Polizei in Ihrer Nähe</a>.</li>
</ol>
<p><strong>Fernzugriff erlaubt</strong></p>
<ol>
<li>Trennen Sie das Gerät vom Internet und entfernen Sie das installierte Programm.</li>
<li>Ändern Sie alle Passwörter, die Sie auf diesem Gerät verwenden, von einem anderen Gerät aus.</li>
</ol>
<p>Quelle: <a href="https://www.bacs.admin.ch/de/phishing-de" target="_blank" rel="noopener noreferrer">BACS, Phishing, Vishing, Smishing</a>. Eigene Zusammenfassung, Stand Dezember 2026.</p>$h$),
('Notfall: Gerät befallen oder Dateien verschlüsselt',
 'Sicherheit, Notfall, Virus, Trojaner, Schadsoftware, Malware, Ransomware, Erpressung, Lösegeld',
 $h$<p><strong>Verdacht auf Schadsoftware</strong></p>
<ol>
<li>Trennen Sie das Gerät vom Netz: WLAN und mobile Daten ausschalten, Netzwerkkabel ziehen.</li>
<li>Melden Sie sich auf diesem Gerät nirgends mehr an, vor allem nicht beim E-Banking und bei der E-Mail.</li>
<li>Ändern Sie wichtige Passwörter auf einem anderen, sauberen Gerät.</li>
<li>Lassen Sie das Gerät von einer Fachperson prüfen und im Zweifel neu aufsetzen. Sichern Sie vorher Ihre Daten.</li>
</ol>
<p><strong>Dateien sind verschlüsselt, jemand verlangt Lösegeld</strong></p>
<ol>
<li>Bleiben Sie ruhig und zahlen Sie nicht.</li>
<li>Trennen Sie zuerst die Datensicherungen vom Netz, dann alle Internetverbindungen.</li>
<li>Holen Sie Fachleute dazu und erstatten Sie Anzeige bei der <a href="https://www.suisse-epolice.ch/search-station" target="_blank" rel="noopener noreferrer">Polizei</a>.</li>
<li>Melden Sie den Vorfall dem <a href="https://www.report.ncsc.admin.ch/de/" target="_blank" rel="noopener noreferrer">BACS</a>.</li>
<li>Prüfen Sie bei <a href="https://www.nomoreransom.org/de/index.html" target="_blank" rel="noopener noreferrer">No More Ransom</a>, ob es ein kostenloses Entschlüsselungsprogramm gibt.</li>
</ol>
<p>Quelle: <a href="https://www.bacs.admin.ch/de/geraet-infiziert" target="_blank" rel="noopener noreferrer">BACS, Gerät infiziert</a>. Eigene Zusammenfassung, Stand Dezember 2026.</p>$h$),
('Phishing und Cyberangriffe melden',
 'Sicherheit, melden, Meldung, Meldepflicht, BACS, NCSC, Polizei, Anzeige, antiphishing, EDÖB',
 $h$<p>Eine Meldung hilft, betrügerische Seiten zu sperren und andere zu warnen. Sie dürfen auch melden, wenn nichts passiert ist.</p>
<ul>
<li><strong>Phishing-Mail:</strong> Leiten Sie sie an reports@antiphishing.ch weiter oder melden Sie den Link auf <a href="https://www.antiphishing.ch" target="_blank" rel="noopener noreferrer">antiphishing.ch</a>.</li>
<li><strong>Cyberangriff oder Betrugsversuch:</strong> Alle können ihn freiwillig dem Bundesamt für Cybersicherheit melden, über das <a href="https://www.report.ncsc.admin.ch/de/" target="_blank" rel="noopener noreferrer">Meldeformular</a>. Es wird nicht rund um die Uhr betreut.</li>
<li><strong>Strafanzeige:</strong> Diese nimmt nur die <a href="https://www.suisse-epolice.ch/search-station" target="_blank" rel="noopener noreferrer">Polizei</a> entgegen, nicht das BACS. In akuten Notfällen wählen Sie 117 oder 112.</li>
<li><strong>Personendaten betroffen:</strong> Unternehmen müssen je nach Risiko zusätzlich den Datenschutzbeauftragten des Bundes informieren, über das <a href="https://databreach.edoeb.admin.ch/report" target="_blank" rel="noopener noreferrer">Meldeportal des EDÖB</a>.</li>
</ul>
<p><strong>Wer muss melden?</strong></p>
<p>Seit dem 1. April 2025 müssen Betreiber kritischer Infrastrukturen Cyberangriffe innert 24 Stunden nach der Entdeckung dem BACS melden. Dazu gehören etwa Energie- und Wasserversorgung, Transportunternehmen und Gemeinden. Für kleine Unternehmen gibt es Ausnahmen. Ob Sie betroffen sind, steht beim BACS unter <a href="https://www.bacs.admin.ch/de/wer-muss-melden" target="_blank" rel="noopener noreferrer">Wer muss melden</a>.</p>
<p>Quelle: <a href="https://www.bacs.admin.ch/de/melden-sie-an-das-bacs" target="_blank" rel="noopener noreferrer">BACS, Melden Sie an das BACS</a>. Eigene Zusammenfassung, Stand Dezember 2026.</p>$h$),
('Zusätzlicher Schutz für Unternehmen',
 'Sicherheit, Firma, KMU, Betrieb, Notfallplan, Rechte, Zahlungen, Angriff, KI',
 $h$<p>Angriffe laufen zunehmend automatisiert und mit KI. Zwischen dem Bekanntwerden einer Lücke und dem Angriff bleibt oft wenig Zeit. Neben den fünf wichtigsten Massnahmen helfen diese Schritte:</p>
<ul>
<li>Schliessen Sie kritische Lücken in Systemen, die aus dem Internet erreichbar sind, innert 24 Stunden. Geht das nicht, nehmen Sie das System vorübergehend vom Netz.</li>
<li>Verlangen Sie die Zwei-Faktor-Anmeldung für alles, was von aussen erreichbar ist.</li>
<li>Schalten Sie Konten und Systeme ab, die niemand mehr braucht. Geben Sie allen nur die Rechte, die sie für ihre Arbeit benötigen.</li>
<li>Geben Sie Zahlungen und neue Kontonummern immer zu zweit frei.</li>
<li>Halten Sie einen Notfallplan auf Papier bereit: Wen rufen Sie an, was schalten Sie ab, wie arbeiten Sie weiter?</li>
<li>Vereinbaren Sie im Voraus, wer Ihnen bei einem Angriff hilft.</li>
</ul>
<p>Quellen: <a href="https://www.bacs.admin.ch/de/newnsb/e49tO-t4z6Nk" target="_blank" rel="noopener noreferrer">BACS, Medienmitteilung vom 16. Dezember 2026</a> und <a href="https://www.bacs.admin.ch/de/infos-unternehmen-behoerden" target="_blank" rel="noopener noreferrer">Informationen für Unternehmen</a>. Eigene Zusammenfassung mit Ergänzungen, Stand Dezember 2026.</p>$h$)
) AS d(title, keywords, body)
WHERE NOT EXISTS (SELECT 1 FROM knowledge_entry k WHERE lower(k.title) = lower(d.title));
