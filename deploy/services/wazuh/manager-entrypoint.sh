#!/bin/bash
# Startet den Wazuh-Manager mit dem Startskript des Abbilds, aber mit längerer Frist für dessen Selbstprüfung (26.12.2026).
# Das Startskript (wazuh-docker v5.0.0) fragt alle 15 s den Status ab und beendet den Container, wenn die Antwort länger als
# 5 s braucht. Auf einem ausgelasteten Server startete der Manager so an einem halben Tag 76 Mal neu, obwohl seine Dienste
# liefen. Abgestürzte Dienste führen weiterhin zum Neustart. Fehlt eine Zeile in einer neueren Version, bleibt sie, wie sie ist.
set -eu
src="${CMX_WAZUH_ENTRYPOINT:-/entrypoint.sh}"
out="$(mktemp /tmp/cmx-entrypoint.XXXXXX)"
sed -e 's/^STATUS_TIMEOUT=5$/STATUS_TIMEOUT=30/' \
    -e 's/^    \[ "\${status_rc}" -eq 124 \] && return 0$/    [ "${status_rc}" -eq 124 ] \&\& { echo "CMX: Statusabfrage nach ${STATUS_TIMEOUT} s ohne Antwort"; return 0; }/' "$src" > "$out"
grep -q '^STATUS_TIMEOUT=30$' "$out" || echo "CMX: Frist der Selbstprüfung nicht gefunden, Startskript unverändert"
exec bash "$out"
