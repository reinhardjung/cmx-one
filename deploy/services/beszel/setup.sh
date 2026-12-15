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

# Alarme an CMX (Ticket je Vorfall): Webhook beim Administrator und Schwellen für jedes System (CPU, RAM, Disk, Status)
if [[ -n "${ORIGIN:-}" && -s secrets/beszel_cmx_alarm_key ]]; then
  HOST="${ORIGIN#https://}"; HK="$(tr -d '\n' < secrets/beszel_cmx_alarm_key)"
  HOOK="generic://$HOST/api/v1/monitoring/beszel?template=json&@Authorization=Bearer%20$HK"
  US=$(ic -fsS "$B/api/collections/user_settings/records?filter=$(q "(user='$AID')")" -H "Authorization: $ST" || true)
  USID=$(echo "$US" | js '(d["items"] or [{"id":""}])[0]["id"]')
  SET=$(echo "$US" | H="$HOOK" python3 -c '
import json,os,sys
try: d=json.load(sys.stdin); s=(d.get("items") or [{}])[0].get("settings") or {}
except Exception: s={}
hooks=[h for h in (s.get("webhooks") or []) if "/api/v1/monitoring/beszel" not in h]+[os.environ["H"]]
s["webhooks"]=hooks; s.setdefault("emails",[])
print(json.dumps({"settings":s}))')
  if [[ -n "$USID" ]]; then ic -fsS -o /dev/null -X PATCH "$B/api/collections/user_settings/records/$USID" -H "Authorization: $ST" -H 'Content-Type: application/json' -d "$SET" || true
  else ic -fsS -o /dev/null -X POST "$B/api/collections/user_settings/records" -H "Authorization: $ST" -H 'Content-Type: application/json' -d "$(echo "$SET" | AID="$AID" python3 -c 'import json,os,sys; d=json.load(sys.stdin); d["user"]=os.environ["AID"]; print(json.dumps(d))')" || true; fi
  # Schwellen (Alarmregeln B1–B4 in packages/contracts/src/alert-rules.ts): fehlende Alarme je System ergänzen
  SYS=$(ic -fsS "$B/api/collections/systems/records?perPage=500" -H "Authorization: $ST" | js '" ".join(x["id"] for x in d.get("items",[]))')
  HAVE=$(ic -fsS "$B/api/collections/alerts/records?perPage=2000&filter=$(q "(user='$AID')")" -H "Authorization: $ST" | js '" ".join(x["system"]+":"+x["name"] for x in d.get("items",[]))' || true)
  for sid in $SYS; do
    for a in "Status:0:1" "CPU:90:10" "Memory:90:10" "Disk:90:1"; do
      IFS=: read -r name val min <<< "$a"
      [[ " $HAVE " == *" $sid:$name "* ]] && continue
      ic -fsS -o /dev/null -X POST "$B/api/collections/alerts/records" -H "Authorization: $ST" -H 'Content-Type: application/json' \
        -d "{\"user\":\"$AID\",\"system\":\"$sid\",\"name\":\"$name\",\"value\":$val,\"min\":$min}" || echo "✗ Beszel-Alarm $name für $sid nicht angelegt"
    done
  done
  ok "Beszel: Alarme (Status, CPU, RAM, Disk) melden an CMX"
fi

