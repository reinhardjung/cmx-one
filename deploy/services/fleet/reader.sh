#!/usr/bin/env bash
# FleetDM: Lesezugang für CMX (Geräte pro Kunde, 20.12.2026). Legt einmalig den API-Benutzer cmx-reader mit der Rolle
# „observer“ an (nur lesen, keine Anmeldung an der Oberfläche) und legt sein Token in secrets/fleet_api_token ab.
# Wiederholbar; läuft bei services/setup.sh, deploy/cmx.sh up und nach einem Update.
# Rückgabe: 0 = Token schon da, 10 = Token neu (App neu starten), sonst Fehler.
set -uo pipefail
. ./.env
. services/lib.sh
[[ -s secrets/fleet_api_token ]] && exit 0
I=http://fleet:8080
[[ -s secrets/fleet_admin_password ]] || { echo "✗ FleetDM: Administrator fehlt noch (sudo services/setup.sh)"; exit 1; }
wait_for fleet "$WAIT" ic -fsS -o /dev/null "$I/healthz" || exit 1
js() { python3 -c "
import json,sys
try:
    d=json.load(sys.stdin); print($1)
except Exception:
    print('')"; }
E="${CMX_ADMIN_EMAIL:?CMX_ADMIN_EMAIL fehlt}"
TOK=$(ic -s -X POST "$I/api/v1/fleet/login" -H 'Content-Type: application/json' \
  -d "$(python3 -c 'import json,sys;print(json.dumps({"email":sys.argv[1],"password":open(sys.argv[2]).read().strip()}))' "$E" secrets/fleet_admin_password)" | js 'd.get("token","")')
[[ -n "$TOK" ]] || { echo "✗ FleetDM: Anmeldung des Administrators fehlgeschlagen"; exit 1; }
# Fleet prüft die Form der Adresse; die Domain der Installation ist eindeutig genug
RE="cmx-reader@${CMX_BASE_DOMAIN:-${CMX_FLEET_HOST#*.}}"
[[ -s secrets/fleet_reader_password ]] || (umask 077; printf 'Cmx%s.7!' "$(openssl rand -hex 16)" > secrets/fleet_reader_password)
RP="$(cat secrets/fleet_reader_password)"
body=$(python3 -c 'import json,sys;e,p=sys.argv[1:];print(json.dumps({"name":"CMX One (lesen)","email":e,"password":p,"api_only":True,"global_role":"observer","admin_forced_password_reset":False}))' "$RE" "$RP")
T=$(ic -s -X POST "$I/api/v1/fleet/users/admin" -H "Authorization: Bearer $TOK" -H 'Content-Type: application/json' -d "$body" | js 'd.get("token","")')
if [[ -z "$T" ]]; then
  # Benutzer gibt es schon (z. B. Token-Datei verloren): mit seinem Passwort anmelden
  T=$(ic -s -X POST "$I/api/v1/fleet/login" -H 'Content-Type: application/json' \
    -d "$(python3 -c 'import json,sys;print(json.dumps({"email":sys.argv[1],"password":sys.argv[2]}))' "$RE" "$RP")" | js 'd.get("token","")')
fi
[[ -n "$T" ]] || { echo "✗ FleetDM: Lesezugang für CMX nicht angelegt"; exit 1; }
# Docker-Secret für die App (wie die übrigen Schlüssel lesbar für den App-Benutzer)
(umask 077; printf '%s' "$T" > secrets/fleet_api_token); chmod 644 secrets/fleet_api_token
echo "✓ FleetDM: Lesezugang für CMX (cmx-reader, observer) in secrets/fleet_api_token"
exit 10
