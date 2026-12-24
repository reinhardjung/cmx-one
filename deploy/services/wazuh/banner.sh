#!/usr/bin/env bash
# Werbebalken „Register deployment“ im Wazuh-Dashboard ausblenden (24.12.2026): Er wirbt für den bezahlten Professional
# Feed, den CMX One nicht braucht. Entspricht dem Knopf „Don't show again“ des Benutzers admin, mit dem Caddy alle
# anmeldet. Idempotent; Aufruf aus deploy/ durch finish.sh. Fehler sind nur ein Hinweis.
set -uo pipefail
S="${WZ_SECRETS:-secrets/wazuh5}"; I="${WZ_INDEXER:-cmx-one-wazuh-indexer-1}"
# aus dem Indexer-Container (curl vorhanden, selbes Netz); der Zugang kommt über stdin, nie in einer Befehlszeile
call() {
  printf 'user = "admin:%s"\n' "$(cat "$S/admin_password")" | docker exec -i "$I" curl -s -k -K - --max-time 20 \
    -H 'osd-xsrf: true' -H 'Content-Type: application/json' "$@" https://wazuh.dashboard:443/api/wazuh-check-updates/user-preferences/me
}
hidden() { grep -qE '"hide_cti_upsell": *true'; }
# das Dashboard braucht nach einem Neustart etwas
for _ in $(seq 1 "${WZ_TRIES:-9}"); do
  call | hidden && { echo "✓ Wazuh: Werbebalken ausgeblendet"; exit 0; }
  call -X PATCH -d '{"hide_cti_upsell":true}' | hidden && { echo "✓ Wazuh: Werbebalken ausgeblendet"; exit 0; }
  sleep "${WZ_WAIT:-20}"
done
echo "! Wazuh: Werbebalken nicht ausgeblendet (nächster Versuch beim nächsten Update)"
exit 0
