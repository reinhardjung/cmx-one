#!/usr/bin/env bash
# Wazuh 5 nach dem Start einrichten (20.12.2026): Reste von Wazuh 4 entfernen, Agent des eigenen Servers, Lesezugänge
# für CMX, Hosting-Token und die minütliche Alarm-Abfrage. Idempotent. Aufruf aus deploy/ durch services/setup.sh und
# nach einem Update durch cmx.sh (_finish-update), damit der Umstieg auch ohne erneutes setup.sh vollständig ist.
set -uo pipefail
cd "$(dirname "$0")/../.."
ok() { echo "✓ $*"; }
rc=0
docker ps --format '{{.Names}}' | grep -qx 'cmx-one-wazuh-manager-1' || { echo "✗ Wazuh-Manager läuft nicht"; exit 1; }

# Wazuh 5 läuft mit eigenen Volumes (wazuh5_*) und liest die Daten von 4.x nicht. Erst jetzt, mit laufendem neuem
# Manager, werden die alten Daten gelöscht (ein Rücksprung auf eine 4.x-Version davor findet sie noch vor).
old="$(docker volume ls -q | grep -E '^cmx-one_wazuh_(api_configuration|etc|logs|queue|var_multigroups|integrations|active_response|agentless|wodles|filebeat_etc|filebeat_var|indexer_data|dashboard_config|dashboard_custom)$' || true)"
if [[ -n "$old" ]]; then
  gone=0; for v in $old; do docker volume rm "$v" >/dev/null 2>&1 && gone=$((gone+1)); done
  ok "Wazuh: Daten von Wazuh 4 entfernt ($gone Volumes)"
fi
[[ -d secrets/wazuh ]] && rm -rf secrets/wazuh && ok "Wazuh: Zugänge und Zertifikate von Wazuh 4 entfernt"

# Agent des eigenen Servers (4.x wird durch 5.0 ersetzt)
bash services/wazuh/agent.sh </dev/null || { echo "✗ Wazuh-Agent nicht eingerichtet"; rc=1; }

# Lesezugänge (Indexer, API) und Hosting-Token; der Indexer braucht nach dem ersten Start etwas, bis seine
# Sicherheitskonfiguration steht – darum mit Wiederholung
tok_before="$(cat secrets/wazuh5/hosting_enrollment_token 2>/dev/null)"
out=""
for i in 1 2 3 4 5 6 7 8 9 10; do out="$(bash services/wazuh/users.sh </dev/null 2>&1)" && break; sleep 20; done
printf '%s\n' "$out"; [[ "$out" == *"✗"* ]] && rc=1
# neues Hosting-Token: CMX liest es beim Start
[[ "$(cat secrets/wazuh5/hosting_enrollment_token 2>/dev/null)" != "$tok_before" ]] && ./cmx.sh compose up -d --force-recreate app >/dev/null 2>&1

bash services/wazuh/banner.sh </dev/null || true

# Wazuh 5 hat keine Integrationen mehr: CMX holt die Meldungen jede Minute selbst ab (Alarmregeln W1–W5)
if command -v systemctl >/dev/null 2>&1 && [[ $EUID -eq 0 ]]; then
  cat > /etc/systemd/system/cmx-wazuh-alarms.service <<UNIT
[Unit]
Description=CMX One: Wazuh-Meldungen an den Alarm-Eingang (Alarmregeln W1-W5)
After=docker.service
[Service]
Type=oneshot
ExecStart=$PWD/services/wazuh/alarms.sh
UNIT
  cat > /etc/systemd/system/cmx-wazuh-alarms.timer <<UNIT
[Unit]
Description=CMX One: Wazuh-Alarme jede Minute
[Timer]
OnCalendar=*:*:30
Persistent=true
[Install]
WantedBy=timers.target
UNIT
  systemctl daemon-reload; systemctl enable --now cmx-wazuh-alarms.timer >/dev/null 2>&1
  ok "Alarmregeln: Wazuh-Abfrage jede Minute (cmx-wazuh-alarms.timer)"
fi
exit $rc
