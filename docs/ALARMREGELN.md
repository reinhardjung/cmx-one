# Alarmregeln – Wazuh, PatchMon, Tickets, E-Mail und SMS

Stand: 13.12.2026, Wazuh 5 seit 20.12.2026. Entscheid: Es gibt **eine** Quelle für alle Alarmregeln, den Regelkatalog
`packages/contracts/src/alert-rules.ts`. Daraus entstehen das PDF „Alarmregeln CMX One“ im Modul Dateien, die
Schwellen in Wazuh und PatchMon sowie Ticket-Priorität und Kanäle im Alarm-Eingang von CMX.

## Wie es läuft

| Quelle | Weg | Wann |
|---|---|---|
| Wazuh 5 | `deploy/services/wazuh/alarms.py` liest nur lesend Meldungen (Stufen kritisch, hoch), Dateiüberwachung, neue Benutzer, Schwachstellen und den Agentenstatus (Wazuh-API) und meldet kanonische Ereignisse an `POST /api/v1/monitoring/wazuh` (Wazuh 5 hat keine Integrationen mehr) | jede Minute (`cmx-wazuh-alarms.timer`), Sicherheitslücken alle 10 Minuten |
| PatchMon | `deploy/services/patchmon/alarms.py` fragt die Hosts ab und meldet Zustandswechsel (firing/resolved) an `POST /api/v1/monitoring/patchmon` | stündlich (`cmx-patchmon-alarms.timer`) |
| Uptimes, Beszel | wie bisher (Webhook) | sofort |

CMX macht daraus ein Ticket „[System] …“ je Vorfall (Wazuh: je Regel und Server, Sicherheitslücken je Server; Texte nach Regel 163),
Wiederholungen werden Kommentare. E-Mail und SMS gehen an die Empfänger aus Einstellungen → SMS und Alarmierung;
**SMS nur bei dringenden Vorfällen**. Die Alarm-Schlüssel für Wazuh und PatchMon legt `services/setup.sh` an
(`secrets/wazuh_cmx_alarm_key`, `secrets/patchmon_cmx_alarm_key`).

## Das PDF

Beim Start prüft CMX die Prüfsumme des Katalogs (`system_document`, Migration 0072). Gab es das PDF noch nie oder haben sich die
Regeln geändert, legt CMX „Alarmregeln CMX One.pdf“ unter **Dateien → Support → „Handbücher“** (Regel 180) an bzw. als neue
Version derselben Datei ab (frühere Fassungen in den Dateiversionen). Eine Neuinstallation hat es also ab dem ersten
Start. Gelöscht bleibt gelöscht (Regel 143); aus dem Papierkorb geholt, wird es wieder nachgeführt. Erzeugt ohne Fremdbibliothek (`apps/server/src/pdf/`).

## Regeln ändern – so geht's

1. **Mit Claude besprechen**, was sich ändern soll (z. B. „Brute-Force soll auch eine SMS auslösen“).
2. Claude ändert den **Katalog** und, wo nötig, die technische Umsetzung (`services/wazuh/alarms.py`,
   `services/patchmon/alarms.py`) und ergänzt das **Änderungsprotokoll** (`ALERT_RULES_CHANGELOG`).
3. `tests/unit/alert-rules.test.ts` prüft, dass Katalog, Wazuh und PatchMon übereinstimmen – sonst schlägt der Test fehl.
4. Release, auf den Servern `./cmx.sh update <version>` und `sudo services/setup.sh` (richtet die Abfragen neu ein).
5. Beim Start legt CMX automatisch die **neue Version des PDFs** ab – auf jeder Installation.

**Nicht** direkt in der Wazuh-Oberfläche oder in PatchMon ändern: Solche Regeln wirken zwar, stehen aber nicht im PDF,
widersprechen womöglich dem Katalog und fehlen bei der nächsten Neuinstallation. Ausnahme für einen Notfall: dort
ändern, danach sofort mit Claude in den Katalog übernehmen.

## Offen / gegen echte Dienste prüfen

- Wazuh 5: Alarm „neuer Benutzer“ (Inventar, Abgleich stündlich) und „Server meldet sich nicht“ im Betrieb beobachten
  (Protokoll: `journalctl -u cmx-wazuh-alarms.service`).
- Sicherheitslücken (W5): ob `vulnerability.scanner.condition` in allen Fällen erkennen lässt, ob es ein Update gibt
  („Package less than …“ = ja, „no fixed version“ und „default status“ = nein, sonst „nicht bekannt“).
- PatchMon 2.1: Feldnamen für Sicherheitsupdates, Neustart und letzte Meldung (das Skript liest mehrere Varianten und
  meldet unbekannte Felder im Journal von `cmx-patchmon-alarms.service`).
