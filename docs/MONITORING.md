# Bereich Monitoring

Stand 13.12.2026. Eigener Bereich in der Icon-Leiste unter **Shop** (`#/monitoring?module=monitoring`).

## Was er zeigt

- **Gesamtlage**: Puls-Ring (Anteil grüner Dienste), Ampelband und Text („Alles im grünen Bereich“, „Einiges im Auge behalten“, „Handlungsbedarf“).
- **Kachel je Dienst** mit LED (grün/gelb/rot, grau = keine Daten), Kernaussage und drei Kennwerten. Rote und gelbe Kacheln stehen vorne. Nicht eingerichtete Dienste erscheinen gedimmt unten.
- **Klick auf eine Kachel** öffnet die CMX-eigene Detailansicht (`#/monitoring/<quelle>`): alle Kennwerte und Tabellen der Quelle, unabhängig von deren Oberfläche. „Original“ verweist nur noch auf den Dienst.
- Aktualisierung jede Minute (nur bei sichtbarem Tab), Server-Zwischenspeicher 30 s.

| Quelle | Daten | Ampel |
| --- | --- | --- |
| Uptimes (Uptime Kuma) | alle Monitore aus `/metrics` | Ausfall → rot, langsam (> 2 s) / wartend → gelb |
| Beszel | alle Systeme mit CPU/RAM/Disk/Laufzeit | offline oder RAM/Disk ≥ 90 % → rot, ≥ 80 % → gelb |
| Wazuh 5 | Indexer (`wazuh-findings-v5-*`): Meldungen 24 h nach Stufe, neueste der Stufen hoch und kritisch, häufigste Regeln, Schwachstellen; Agents aus der Wazuh-API (Benutzer `cmx-reader`, nur lesen); dazu offene Vorfälle W1–W6 | Stufe kritisch oder kritischer Vorfall → rot; Stufe hoch, getrennte Agents, kritische Schwachstellen → gelb |
| PatchMon | Stand aller Hosts (Updates, Sicherheitsupdates, Neustart, letzte Meldung) | Host stumm > 24 h → rot; Sicherheitsupdates → gelb (überfällig > 7 Tage wird rot markiert) |
| Kopia | letzte Sicherung, Aufträge, Snapshots | Fehler oder > 50 h → rot, > 26 h oder Sicherungsdienst still → gelb. Probe des Zurückspielens gescheitert oder > 10 Tage alt → System-Ticket (S7) |
| Sites-Backup | tägliche Sicherungen je Website auf den Hosting-Servern (`cmx-backup --status`, stündlich über den CMX-Zugang, Tabelle `site_backup`) | Lauf fehlgeschlagen, nie gesichert oder > 50 h → rot, > 26 h oder Server ohne Stand → gelb; ab 26 h, fehlend oder fehlgeschlagen System-Ticket (Regel S3). Mit verbundenem Speicher auch, wenn der jüngste Stand dort > 50 h alt ist (Regel 186) |
| CMX Alarme (Menü: Tickets → Alarme) | offene Vorfälle aller Quellen mit Ticket | kritisch → rot, Warnung → gelb |
| FleetDM | Geräte aus dem Abgleich alle 15 Minuten (API-Benutzer `cmx-reader`, Rolle observer, nur lesen): online/offline, Liste „Nicht zugeordnet“ mit Zuweisung an einen Kontakt; ohne Token nur Erreichbarkeit | nicht erreichbar → rot; letzter Abgleich fehlgeschlagen → gelb |
| Frigate, Stalwart, MiroTalk, Termix | Erreichbarkeit der Adresse | erreichbar → grün, sonst rot |

Schwellen der Alarmregeln (Stufen 10/12, 7 Tage, 24 h) kommen aus `packages/contracts/src/alert-rules.ts` – Monitoring und Alarmregeln bleiben deckungsgleich.

## Technik

- API: `GET /api/v1/monitor/overview`, `GET /api/v1/monitor/sources/:key` (Recht `servers.read`). Bewusst nicht unter `/api/v1/monitoring/…`, dort liegt der Alarm-Eingang.
- Server: `apps/server/src/monitoring/overview.ts`, Route `routes/monitor.ts`. Web: `apps/web/src/modules/monitor/Monitor.tsx`. Testdaten: `adapters/mock/monitor-sim.ts`.
- **Wazuh 5**: CMX liest den Indexer mit dem Benutzer `cmx-reader` (Rolle `readall`) und die Wazuh-API mit dem gleichnamigen API-Benutzer (Rolle `agents_readonly`), beides nur lesend. `services/wazuh/prepare.sh` erzeugt die Passwörter, `services/wazuh/users.sh` (aus `services/setup.sh`) legt die Benutzer im laufenden Wazuh an. Der App-Container bekommt `CMX_WAZUH_INDEXER_URL/USER/PASSWORD_FILE/CA_FILE` und `CMX_WAZUH_API_URL/USER/PASSWORD_FILE` (Overlay in `services/wazuh/compose.yaml`).
- **PatchMon**: `services/patchmon/alarms.py` meldet neben den Alarmen den Stand aller Hosts an den Alarm-Eingang (`kind: patchmon-hosts`, gleicher Schlüssel) → Tabelle `monitor_patch_host` (Migration 0073; `own` kennzeichnet seit 0181 den eigenen Server). Knöpfe je Host: Regel 162, `monitoring/patch-hosts.ts`. Dasselbe Skript meldet beendete Update-Läufe aus PatchMon (`GET /api/v1/patching/runs`, `kind: patchmon-run`); sie werden einmal als Notiz am Server abgelegt (`monitor_patch_run`). Timer jetzt alle 15 Minuten.

## Einschalten auf einem bestehenden Server

```
cd /opt/cmx/deploy && git pull   # bzw. Update wie gewohnt
./services/setup.sh              # Lesebenutzer Wazuh, Timer 15 min, App-Umgebung
./cmx.sh up
```

Wazuh 5 (20.12.2026): Feldnamen, die Rolle `readall` und die API-Rolle `agents_readonly` gegen Wazuh 5.0.0 geprüft. Fehlen Daten, bleiben die Tabellen leer, die Kachel funktioniert trotzdem.
