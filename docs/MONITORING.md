# Bereich Monitoring

Stand 13.12.2026. Eigener Bereich in der Icon-Leiste unter **Shop** (`#/monitoring?module=monitoring`).

## Was er zeigt

- **Gesamtlage**: Puls-Ring (Anteil grüner Dienste), Ampelband und Text („Alles im grünen Bereich“, „Einiges im Auge behalten“, „Handlungsbedarf“).
- **Kachel je Dienst** mit LED (grün/gelb/rot, grau = keine Daten), Kernaussage und drei Kennwerten. Rote und gelbe Kacheln stehen vorne. Nicht eingerichtete Dienste erscheinen gedimmt unten.
- **Klick auf eine Kachel** öffnet die CMX-eigene Detailansicht (`#/monitoring/<quelle>`): alle Kennwerte und Tabellen der Quelle, unabhängig von deren Oberfläche. „Original“ verweist nur noch auf den Dienst.
- Aktualisierung jede Minute (nur bei sichtbarem Tab), Server-Zwischenspeicher 30 s.

| Quelle | Daten | Ampel |
| --- | --- | --- |
| Uptime Kuma | alle Monitore aus `/metrics` | Ausfall → rot, langsam (> 2 s) / wartend → gelb |
| Beszel | alle Systeme mit CPU/RAM/Disk/Laufzeit | offline oder RAM/Disk ≥ 90 % → rot, ≥ 80 % → gelb |
| Wazuh | Indexer: Meldungen 24 h nach Stufe, neueste ab Stufe 10, häufigste Regeln, Agents, Schwachstellen; dazu offene Vorfälle W1–W6 | Stufe ≥ 12 oder kritischer Vorfall → rot; Stufe 10–11, getrennte Agents, kritische Schwachstellen → gelb |
| PatchMon | Stand aller Hosts (Updates, Sicherheitsupdates, Neustart, letzte Meldung) | Host stumm > 24 h → rot; Sicherheitsupdates → gelb (überfällig > 7 Tage wird rot markiert) |
| Kopia | letzte Sicherung, Aufträge, Snapshots | Fehler oder > 50 h → rot, > 26 h oder Sicherungsdienst still → gelb |
| CMX Alarme | offene Vorfälle aller Quellen mit Ticket | kritisch → rot, Warnung → gelb |
| FleetDM, Frigate, ScreenTinker, Stalwart, MiroTalk, Termix | Erreichbarkeit der Adresse | erreichbar → grün, sonst rot |

Schwellen der Alarmregeln (Stufen 10/12, 7 Tage, 24 h) kommen aus `packages/contracts/src/alert-rules.ts` – Monitoring und Alarmregeln bleiben deckungsgleich.

## Technik

- API: `GET /api/v1/monitor/overview`, `GET /api/v1/monitor/sources/:key` (Recht `servers.read`). Bewusst nicht unter `/api/v1/monitoring/…`, dort liegt der Alarm-Eingang.
- Server: `apps/server/src/monitoring/overview.ts`, Route `routes/monitor.ts`. Web: `apps/web/src/modules/monitor/Monitor.tsx`. Testdaten: `adapters/mock/monitor-sim.ts`.
- **Wazuh**: CMX liest den Indexer mit dem Benutzer `cmx-reader` (Rolle `readall`, nur lesen). `services/wazuh/prepare.sh` legt ihn an (auch nachträglich), `services/setup.sh` überträgt ihn in den laufenden Indexer (`securityadmin.sh`). Der App-Container bekommt `CMX_WAZUH_INDEXER_URL/USER/PASSWORD_FILE/CA_FILE` (Overlay in `services/wazuh/compose.yaml`).
- **PatchMon**: `services/patchmon/alarms.py` meldet neben den Alarmen den Stand aller Hosts an den Alarm-Eingang (`kind: patchmon-hosts`, gleicher Schlüssel) → Tabelle `monitor_patch_host` (Migration 0073). Timer jetzt alle 15 Minuten.

## Einschalten auf einem bestehenden Server

```
cd /opt/cmx/deploy && git pull   # bzw. Update wie gewohnt
./services/setup.sh              # Lesebenutzer Wazuh, Timer 15 min, App-Umgebung
./cmx.sh up
```

Offen / nicht von hier prüfbar: Feldnamen des Wazuh-Monitoring-Index (`wazuh-monitoring-*`) und die Rolle `readall` im Wazuh-Indexer – fehlen Daten, bleiben die Tabellen leer, die Kachel funktioniert trotzdem.
