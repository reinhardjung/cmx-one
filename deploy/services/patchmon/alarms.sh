#!/usr/bin/env bash
# Alarmregeln P1–P3 und Bereich Monitoring: PatchMon-Zustand alle 15 Minuten an den Alarm-Eingang von CMX (cmx-patchmon-alarms.timer).
# Läuft in einem kurzlebigen Container im internen Netz (PatchMon und CMX sind nur dort erreichbar).
set -euo pipefail
cd "$(dirname "$0")/../.."
. ./.env
mkdir -p var
# Kennung des eigenen CMX-Servers in PatchMon: Dort heisst er wie der Rechner, in CMX One oft anders (Regel 162)
OWN_API_ID="$(sed -n 1p secrets/patchmon_host 2>/dev/null || true)"
[[ -n "$OWN_API_ID" ]] || OWN_API_ID="$(sed -nE 's/^[[:space:]]*api_id:[[:space:]]*"?([A-Za-z0-9_-]+)"?.*$/\1/p' /etc/patchmon/credentials.yml 2>/dev/null | head -1 || true)"
exec docker run --rm --network cmx-one_internal \
  -e PATCHMON_HOST="${CMX_PATCHMON_HOST:?CMX_PATCHMON_HOST fehlt}" \
  -e OWN_API_ID="$OWN_API_ID" \
  -v "$PWD/services/patchmon/alarms.py:/alarms.py:ro" \
  -v "$PWD/secrets/patchmon_service_password:/run/pm_password:ro" \
  -v "$PWD/secrets/patchmon_cmx_alarm_key:/run/cmx_key:ro" \
  -v "$PWD/var:/state" \
  python:3.12-alpine python /alarms.py
