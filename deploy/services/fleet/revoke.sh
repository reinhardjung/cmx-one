#!/usr/bin/env bash
# Alle Sitzungen des Fleet-Administrators beenden und das Token für /cmx-sso neu holen (22.12.2026, Lücke bis 1.0.45).
# Aufruf aus deploy/ (cmx.sh fleet_revoke, einmalig nach dem Update) oder von Hand: sudo bash services/fleet/revoke.sh
set -uo pipefail
. ./.env
. services/lib.sh
I=http://fleet:8080; E="${CMX_ADMIN_EMAIL:?CMX_ADMIN_EMAIL fehlt}"
wait_for fleet "${WAIT:-120}" ic -fsS -o /dev/null "$I/healthz" || exit 1
login="$(python3 -c 'import json,sys;print(json.dumps({"email":sys.argv[1],"password":open(sys.argv[2]).read().strip()}))' "$E" secrets/fleet_admin_password)"
res="$(ic -s -X POST "$I/api/v1/fleet/login" -H 'Content-Type: application/json' -d "$login")"
read -r id tok < <(printf '%s' "$res" | python3 -c 'import json,sys
d=json.load(sys.stdin); print(int(d["user"]["id"]), d["token"])' 2>/dev/null) || true
[[ -n "${id:-}" && -n "${tok:-}" ]] || { echo "✗ FleetDM: Anmeldung des Administrators fehlgeschlagen"; exit 1; }
ic -fsS -o /dev/null -X DELETE "$I/api/v1/fleet/users/$id/sessions" -H "Authorization: Bearer $tok" || { echo "✗ FleetDM: Sitzungen nicht beendet"; exit 1; }
[[ -x /usr/local/sbin/cmx-fleet-token ]] && /usr/local/sbin/cmx-fleet-token || { echo "✗ FleetDM: neues Token nicht geholt"; exit 1; }
echo "✓ FleetDM: alte Sitzungen des Administrators beendet, neues Token geholt"
