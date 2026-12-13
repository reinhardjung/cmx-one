#!/usr/bin/env bash
# Alarmregeln P1–P3 und Bereich Monitoring: PatchMon-Zustand alle 15 Minuten an den Alarm-Eingang von CMX (cmx-patchmon-alarms.timer).
# Läuft in einem kurzlebigen Container im internen Netz (PatchMon und CMX sind nur dort erreichbar).
set -euo pipefail
cd "$(dirname "$0")/../.."
. ./.env
mkdir -p var
exec docker run --rm --network cmx-one_internal \
  -e PATCHMON_HOST="${CMX_PATCHMON_HOST:?CMX_PATCHMON_HOST fehlt}" \
  -v "$PWD/services/patchmon/alarms.py:/alarms.py:ro" \
  -v "$PWD/secrets/patchmon_service_password:/run/pm_password:ro" \
  -v "$PWD/secrets/patchmon_cmx_alarm_key:/run/cmx_key:ro" \
  -v "$PWD/var:/state" \
  python:3.12-alpine python /alarms.py
