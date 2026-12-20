#!/usr/bin/env bash
# Alarmregeln W1–W5 und Bereich Monitoring: Wazuh-5-Meldungen jede Minute an den Alarm-Eingang von CMX (cmx-wazuh-alarms.timer).
# Läuft in einem kurzlebigen Container im internen Netz (Indexer, Manager-API und CMX sind nur dort erreichbar).
set -euo pipefail
cd "$(dirname "$0")/../.."
mkdir -p var
exec docker run --rm --network cmx-one_internal \
  -v "$PWD/services/wazuh/alarms.py:/alarms.py:ro" \
  -v "$PWD/secrets/wazuh5/cmx_reader_password:/run/idx_password:ro" \
  -v "$PWD/secrets/wazuh5/cmx_api_reader_password:/run/api_password:ro" \
  -v "$PWD/secrets/wazuh5/root-ca-cmx.pem:/run/root-ca.pem:ro" \
  -v "$PWD/secrets/wazuh_cmx_alarm_key:/run/cmx_key:ro" \
  -v "$PWD/var:/state" \
  python:3.12-alpine python /alarms.py
