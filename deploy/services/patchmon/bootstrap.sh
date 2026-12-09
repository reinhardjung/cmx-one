#!/usr/bin/env bash
# PatchMon nach dem Start: Dienst-Administrator (nur für die API), Auto-Enrollment und Agent auf dem eigenen Server.
# Aufruf aus deploy/ durch services/setup.sh. Fehler brechen die übrige Einrichtung nicht ab.
set -uo pipefail
. ./.env
H="https://${CMX_PATCHMON_HOST}"; I="http://patchmon:3000"
# PatchMon prüft den Host gegen CORS_ORIGIN – interne Aufrufe tragen deshalb den öffentlichen Host.
ic() { docker run --rm -i --network cmx-one_internal curlimages/curl:8.11.1 -H "Host: ${CMX_PATCHMON_HOST}" -H "Origin: https://${CMX_PATCHMON_HOST}" -H "X-Forwarded-Proto: https" "$@" </dev/null; }
js() { python3 -c "
import json,sys
try:
    d=json.load(sys.stdin); print($1)
except Exception:
    print('')"; }
[[ -s secrets/patchmon_service_password ]] || printf 'Cmx-%s!9a' "$(openssl rand -hex 20)" > secrets/patchmon_service_password
P="$(cat secrets/patchmon_service_password)"; U=cmx-dienst; E="cmx-dienst@${CMX_BASE_DOMAIN}"
for i in $(seq 1 90); do docker run --rm --network cmx-one_internal curlimages/curl:8.11.1 -fsS -o /dev/null "$I/health" </dev/null 2>/dev/null && break; sleep 2; done
body="{\"username\":\"$U\",\"email\":\"$E\",\"password\":\"$P\",\"firstName\":\"CMX\",\"lastName\":\"Dienst\"}"
for ep in /api/v1/auth/setup-admin /api/v1/auth/setup /api/v1/setup/admin; do
  out=$(ic -s -w '\n%{http_code}' -X POST "$I$ep" -H 'Content-Type: application/json' -d "$body"); code="${out##*$'\n'}"
  [[ "$code" =~ ^2 ]] && { echo "✓ PatchMon: Dienst-Administrator angelegt ($ep)"; break; }
  [[ "$code" == 400 && "$out" == *"already exist"* ]] && break
  [[ "$code" == 404 ]] || { echo "  PatchMon $ep → $code $(echo "${out%$'\n'*}" | sed -E 's/"(token|accessToken|refreshToken)":"[^"]*"/"\1":"…"/g' | head -c 200)"; break; }
done
LR=$(ic -s -X POST "$I/api/v1/auth/login" -H 'Content-Type: application/json' -d "{\"username\":\"$U\",\"password\":\"$P\"}")
TOK=$(echo "$LR" | js 'd.get("token") or d.get("accessToken") or ""')
[[ -n "$TOK" ]] || echo "  Login-Antwort: $(echo "$LR" | sed -E 's/"(token|accessToken|refreshToken)":"[^"]*"/"\1":"…"/g' | head -c 300)"
if [[ -z "$TOK" ]]; then
  echo "✗ PatchMon: Anmeldung des Dienst-Administrators fehlgeschlagen – vorhandene Auth-Routen:"
  docker exec cmx-one-patchmon-1 sh -c 'for f in /app/* /usr/local/bin/*; do [ -f "$f" ] && grep -aoE "/api/v1/(auth|setup)[a-zA-Z0-9/_-]*" "$f"; done 2>/dev/null | sort -u | head -30'
  exit 0
fi
if [[ ! -s secrets/patchmon_enroll ]]; then
  R=$(ic -s -X POST "$I/api/v1/auto-enrollment/tokens" -H "Authorization: Bearer $TOK" -H 'Content-Type: application/json' -d '{"token_name":"CMX eigener Server","max_hosts_per_day":10}')
  printf '%s\n%s\n' "$(echo "$R" | js 'd["token"]["token_key"]')" "$(echo "$R" | js 'd["token"]["token_secret"]')" > secrets/patchmon_enroll
fi
K=$(sed -n 1p secrets/patchmon_enroll); S=$(sed -n 2p secrets/patchmon_enroll)
[[ -n "$K" && -n "$S" ]] || { echo "✗ PatchMon: kein Enrollment-Token"; exit 0; }
# Die Server-Adresse steht in der Datenbank (Standard http://localhost:3001) und landet in jedem Agent-Installer.
cur=$(docker exec cmx-one-patchmon-db-1 psql -U patchmon -d patchmon -tAc "SELECT server_url FROM settings LIMIT 1" </dev/null 2>/dev/null)
if [[ -n "$cur" && "$cur" != "$H" ]]; then
  docker exec cmx-one-patchmon-db-1 psql -U patchmon -d patchmon -qc "UPDATE settings SET server_url='$H', server_protocol='https', server_host='${CMX_PATCHMON_HOST}', server_port=443, updated_at=now()" </dev/null
  docker restart cmx-one-patchmon-1 >/dev/null
  for i in $(seq 1 60); do docker run --rm --network cmx-one_internal curlimages/curl:8.11.1 -fsS -o /dev/null "$I/health" </dev/null 2>/dev/null && break; sleep 2; done
  echo "✓ PatchMon: Server-Adresse auf $H gesetzt"
fi
# Zugangsdaten des eigenen Servers werden aufbewahrt, damit eine Wiederholung keinen zweiten Host anlegt.
if [[ ! -s /etc/patchmon/config.yml && ! -s /etc/patchmon/credentials.yml ]]; then
  if [[ ! -s secrets/patchmon_host ]]; then
    R=$(ic -s -X POST "$I/api/v1/auto-enrollment/enroll" -H "X-Auto-Enrollment-Key: $K" -H "X-Auto-Enrollment-Secret: $S" -H 'Content-Type: application/json' \
        -d "{\"friendly_name\":\"$(hostname -f)\",\"metadata\":{\"hostname\":\"$(hostname -f)\"}}")
    AID=$(echo "$R" | js '(d.get("host") or d).get("api_id","")'); AKEY=$(echo "$R" | js '(d.get("host") or d).get("api_key","")')
    [[ -n "$AID" && -n "$AKEY" ]] || { echo "✗ PatchMon: Enrollment fehlgeschlagen: $(echo "$R" | head -c 200)"; exit 0; }
    (umask 077; printf '%s\n%s\n' "$AID" "$AKEY" > secrets/patchmon_host)
  fi
  AID=$(sed -n 1p secrets/patchmon_host); AKEY=$(sed -n 2p secrets/patchmon_host)
  curl -fsS -H "X-API-ID: $AID" -H "X-API-KEY: $AKEY" "$H/api/v1/hosts/install" -o /tmp/patchmon-install.sh && bash /tmp/patchmon-install.sh >/tmp/patchmon-install.log 2>&1 \
    && echo "✓ PatchMon: Agent auf $(hostname -f) installiert" || { echo "✗ PatchMon: Agent-Installation fehlgeschlagen:"; tail -5 /tmp/patchmon-install.log; }
  rm -f /tmp/patchmon-install.sh
else echo "✓ PatchMon: Agent schon eingerichtet"; fi

# Gruppe <Domain> (wie in Uptime Kuma): eigener Server gehört in die Host-Gruppe mit dem Namen der Basisdomain.
# Kunden bekommen ihre Gruppe beim Anbinden über CMX One (Server-Modul).
G="${CMX_BASE_DOMAIN}"
GID=$(ic -s "$I/api/v1/host-groups" -H "Authorization: Bearer $TOK" | G="$G" js '[g["id"] for g in d if g.get("name")==__import__("os").environ["G"]][0]')
if [[ -z "$GID" ]]; then
  GID=$(ic -s -X POST "$I/api/v1/host-groups" -H "Authorization: Bearer $TOK" -H 'Content-Type: application/json' \
        -d "{\"name\":\"$G\",\"description\":\"Eigener Server (CMX One)\",\"color\":\"#3B82F6\"}" | js 'd.get("id") or d.get("ID") or ""')
  [[ -n "$GID" ]] && echo "✓ PatchMon: Gruppe $G angelegt" || echo "✗ PatchMon: Gruppe $G nicht angelegt"
fi
if [[ -n "$GID" && -s secrets/patchmon_host ]]; then
  AID=$(sed -n 1p secrets/patchmon_host)
  read -r HID HG < <(ic -s "$I/api/v1/hosts/admin/list?all=true" -H "Authorization: Bearer $TOK" | A="$AID" js '" ".join(next(([h["id"], ",".join(g["id"] for g in (h.get("host_group_memberships") or []))] for h in d.get("data",[]) if h.get("api_id")==__import__("os").environ["A"]), ["",""]))')
  if [[ -n "$HID" && ",$HG," != *",$GID,"* ]]; then
    ids=$(printf '%s' "${HG:+$HG,}$GID" | python3 -c 'import json,sys; print(json.dumps([x for x in sys.stdin.read().split(",") if x]))')
    ic -sf -o /dev/null -X PUT "$I/api/v1/hosts/$HID/groups" -H "Authorization: Bearer $TOK" -H 'Content-Type: application/json' -d "{\"groupIds\":$ids}" \
      && echo "✓ PatchMon: eigener Server in Gruppe $G" || echo "✗ PatchMon: Gruppe $G nicht zugeordnet"
  fi
fi
