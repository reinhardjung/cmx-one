#!/usr/bin/env bash
# Beszel für Hosting-Server (20.12.2026): Deren Agenten verbinden sich selbst zum Hub (WebSocket über
# beszel.<Domain>/api/beszel/agent-connect, kein offener Port auf dem Hosting-Server). Dafür braucht CMX den öffentlichen
# Schlüssel des Hubs und den dauerhaften Universal-Token des Administrators; beide landen in secrets/ und gehen beim
# „Server vorbereiten“ an cmx-host-bootstrap.sh. Neue Systeme sieht der Lesebenutzer von CMX über SHARE_ALL_SYSTEMS.
# Wiederholbar; läuft bei services/setup.sh, deploy/cmx.sh up und nach einem Update (deploy/cmx.sh hosting-agents).
# Rückgabe: 0 = unverändert, 10 = neu geschrieben (App neu starten), sonst Fehler.
set -uo pipefail
. ./.env
. services/lib.sh
js() { python3 -c "
import json,sys
try:
    d=json.load(sys.stdin); print($1)
except Exception:
    print('')"; }
B=http://beszel:8090
E="${CMX_ADMIN_EMAIL:?CMX_ADMIN_EMAIL fehlt}"
[[ -s secrets/beszel_admin_password ]] || { echo "✗ Beszel: Administrator fehlt noch (sudo services/setup.sh)"; exit 1; }
wait_for beszel "$WAIT" ic -fsS -o /dev/null "$B/api/health" || exit 1
UT=$(ic -fsS -X POST "$B/api/collections/users/auth-with-password" -H 'Content-Type: application/json' \
  -d "$(python3 -c 'import json,sys;print(json.dumps({"identity":sys.argv[1],"password":open(sys.argv[2]).read().strip()}))' "$E" secrets/beszel_admin_password)" | js 'd["token"]')
[[ -n "$UT" ]] || { echo "✗ Beszel: Anmeldung des Administrators fehlgeschlagen"; exit 1; }
KEY=$(ic -fsS "$B/api/beszel/getkey" -H "Authorization: $UT" | js 'd["key"]')
# dauerhafter Universal-Token: vorhandenen weiterverwenden, sonst einmalig anlegen
TOK=$(ic -fsS "$B/api/beszel/universal-token" -H "Authorization: $UT" | js 'd["token"] if d.get("permanent") else ""')
[[ -n "$TOK" ]] || TOK=$(ic -fsS -X POST "$B/api/beszel/universal-token" -H "Authorization: $UT" -H 'Content-Type: application/json' \
  -d '{"enable":1,"permanent":1}' | js 'd["token"] if d.get("permanent") else ""')
[[ "$KEY" == ssh-* && "$TOK" =~ ^[A-Za-z0-9-]{16,64}$ ]] || { echo "✗ Beszel: Schlüssel oder Universal-Token für Hosting-Server fehlt"; exit 1; }
rc=0
put() { [[ "$(cat "secrets/$1" 2>/dev/null)" == "$2" ]] && return 0; (umask 077; printf '%s' "$2" > "secrets/$1"); chmod 644 "secrets/$1"; rc=10; }
put beszel_hosting_key "$KEY"
put beszel_hosting_token "$TOK"
echo "✓ Beszel: Anmeldung für Hosting-Server bereit (Universal-Token)"
exit $rc
