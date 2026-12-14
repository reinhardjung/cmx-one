#!/usr/bin/env bash
# Beszel: Lesebenutzer für CMX, Agent und eigener Server. Aufruf aus deploy/ durch services/setup.sh (eigener Prozess,
# damit ein Fehler hier die Einrichtung der übrigen Dienste nicht abbricht). Erwartet BASE, ADMIN_EMAIL, HOSTNAME_FQDN.
set -euo pipefail
umask 077
: "${BASE:?}" "${ADMIN_EMAIL:?}" "${HOSTNAME_FQDN:?}"
NET="cmx-one_internal"
set_env() { if grep -q "^$1=" .env; then sed -i "s|^$1=.*|$1=$2|" .env; else printf '%s=%s\n' "$1" "$2" >> .env; fi; }
ic() { docker run --rm -i --network "$NET" curlimages/curl:8.11.1 "$@"; }
js() { python3 -c "
import json,sys
try:
    d=json.load(sys.stdin); print($1)
except Exception:
    print('')"; }
ok() { echo "✓ $*"; }
B=http://beszel:8090; AP="$(cat secrets/beszel_admin_password)"; RP="$(cat secrets/beszel_readonly_password)"
for i in $(seq 1 90); do ic -fsS -o /dev/null "$B/api/health" 2>/dev/null && break; [[ $i == 90 ]] && { echo "✗ Beszel antwortet nicht"; exit 1; }; sleep 2; done
ST=$(ic -fsS -X POST "$B/api/collections/_superusers/auth-with-password" -H 'Content-Type: application/json' -d "{\"identity\":\"$ADMIN_EMAIL\",\"password\":\"$AP\"}" | js 'd["token"]')
U=$(ic -fsS -X POST "$B/api/collections/users/auth-with-password" -H 'Content-Type: application/json' -d "{\"identity\":\"$ADMIN_EMAIL\",\"password\":\"$AP\"}")
AID=$(echo "$U" | js 'd["record"]["id"]'); UT=$(echo "$U" | js 'd["token"]')
RO="cmx-readonly@$BASE"
RID=$(ic -fsS "$B/api/collections/users/records?filter=(email='$RO')" -H "Authorization: $ST" | js '(d["items"] or [{"id":""}])[0]["id"]')
[[ -n "$RID" ]] || RID=$(ic -fsS -X POST "$B/api/collections/users/records" -H "Authorization: $ST" -H 'Content-Type: application/json' \
  -d "{\"email\":\"$RO\",\"password\":\"$RP\",\"passwordConfirm\":\"$RP\",\"role\":\"readonly\",\"verified\":true}" | js 'd["id"]')
KEY=$(ic -fsS "$B/api/beszel/getkey" -H "Authorization: $UT" | js 'd["key"]')
if [[ -n "$KEY" ]]; then printf 'KEY="%s"\n' "$KEY" > secrets/beszel-agent.env; ./cmx.sh compose up -d --force-recreate beszel-agent >/dev/null; fi
# Name nach dem Schema „Domain · Typ“ (eigener Server = ONE); frühere Installationen hiessen wie der Hostname
SN="$BASE · ONE"; q() { python3 -c 'import sys,urllib.parse; print(urllib.parse.quote(sys.argv[1]))' "$1"; }
N=$(ic -fsS "$B/api/collections/systems/records?filter=$(q "(name='$SN')")" -H "Authorization: $ST" | js 'd["totalItems"]')
OLD=$(ic -fsS "$B/api/collections/systems/records?filter=$(q "(name='$HOSTNAME_FQDN')")" -H "Authorization: $ST" | js '(d["items"] or [{"id":""}])[0]["id"]')
if [[ "$N" == "0" && -n "$OLD" ]]; then
  ic -fsS -o /dev/null -X PATCH "$B/api/collections/systems/records/$OLD" -H "Authorization: $ST" -H 'Content-Type: application/json' -d "{\"name\":\"$SN\"}"
elif [[ "$N" == "0" ]]; then
  ic -fsS -o /dev/null -X POST "$B/api/collections/systems/records" -H "Authorization: $ST" -H 'Content-Type: application/json' \
    -d "{\"name\":\"$SN\",\"host\":\"/beszel_socket/beszel.sock\",\"port\":\"45876\",\"users\":[\"$AID\",\"$RID\"]}"
fi
set_env CMX_BESZEL_URL http://beszel:8090; set_env CMX_BESZEL_EMAIL "$RO"; set_env CMX_BESZEL_PASSWORD_FILE /run/secrets/beszel_readonly_password
ok "Beszel: eigener Server $BASE · ONE ($HOSTNAME_FQDN), Lesebenutzer $RO"

