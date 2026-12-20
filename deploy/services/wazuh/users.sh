#!/usr/bin/env bash
# Wazuh 5 nach dem Start: Lesezugänge für CMX und Anmeldetoken für Hosting-Server. Idempotent; Aufruf aus deploy/
# durch services/setup.sh, wenn Indexer und Manager laufen.
#   Indexer: Benutzer cmx-reader mit der Rolle readall (Meldungen, Schwachstellen, Inventar nur lesen)
#   API:     Benutzer cmx-reader mit der Rolle agents_readonly (Agentenstatus für Monitor-Kachel und Alarmregel W4)
#   Hosting: Token (365 Tage, beliebig oft) für die Agenten der Hosting-Server, Adresse secure.<Domain>
set -uo pipefail
S="${WZ_SECRETS:-secrets/wazuh5}"; I="${WZ_INDEXER:-cmx-one-wazuh-indexer-1}"; M="${WZ_MANAGER:-cmx-one-wazuh-manager-1}"
rc=0
# Indexer-Sicherheits-API mit dem Admin-Benutzer, aus dem Indexer-Container (Port 9200 ist nicht veröffentlicht)
# Erste Zeile von stdin = Zugang (curl-Konfiguration), der Rest = Anfrageinhalt; so steht kein Passwort in einer Befehlszeile
ix() { docker exec -i "$I" bash -c 'IFS= read -r cfg; curl -s -k -K <(printf "%s\n" "$cfg") -H "Content-Type: application/json" "$@"' ix "$@"; }
adm() { printf 'user = "admin:%s"\n' "$(cat "$S/admin_password")"; }
code="$(adm | ix -o /dev/null -w '%{http_code}' https://localhost:9200/_plugins/_security/api/internalusers/cmx-reader)"
if [[ "$code" != 200 ]]; then
  body="$(printf '{"password":"%s","opendistro_security_roles":["readall"],"description":"CMX One Monitoring (nur lesen)"}' "$(cat "$S/cmx_reader_password")")"
  if { adm; printf '%s' "$body"; } | ix -X PUT https://localhost:9200/_plugins/_security/api/internalusers/cmx-reader --data-binary @- | grep -q '"CREATED"\|"OK"'; then
    echo "✓ Wazuh: Lesebenutzer cmx-reader im Indexer angelegt"
  else echo "✗ Wazuh: Lesebenutzer cmx-reader im Indexer nicht angelegt"; rc=1; fi
fi
# Wazuh-API im Manager-Container (Port 55000 ist nicht veröffentlicht), Benutzer wazuh
tok="$(printf 'user = "wazuh:%s"\n' "$(cat "$S/api_password")" | docker exec -i "$M" curl -s --cacert /etc/wazuh-manager/certs/root-ca.pem -K - \
  -X POST 'https://localhost:55000/security/user/authenticate?raw=true')"
wapi() { docker exec -i "$M" curl -s --cacert /etc/wazuh-manager/certs/root-ca.pem -H "Authorization: Bearer $tok" -H 'Content-Type: application/json' "$@"; }
if [[ "$tok" =~ ^[A-Za-z0-9._-]{20,}$ ]]; then
  uid="$(wapi 'https://localhost:55000/security/users?search=cmx-reader&select=id,username' | sed -n 's/.*"id": *\([0-9]*\).*"username": *"cmx-reader".*/\1/p;s/.*"username": *"cmx-reader".*"id": *\([0-9]*\).*/\1/p' | head -1)"
  if [[ -z "$uid" ]]; then
    uid="$(printf '{"username":"cmx-reader","password":"%s"}' "$(cat "$S/cmx_api_reader_password")" | wapi -X POST https://localhost:55000/security/users --data-binary @- \
      | sed -n 's/.*"id": *\([0-9]*\).*/\1/p' | head -1)"
  fi
  if [[ -n "$uid" ]] && wapi -X POST "https://localhost:55000/security/users/$uid/roles?role_ids=4" | grep -q '"error": *0\|already'; then
    echo "✓ Wazuh: API-Lesebenutzer cmx-reader (agents_readonly)"
  else echo "✗ Wazuh: API-Lesebenutzer cmx-reader nicht eingerichtet"; rc=1; fi
else echo "✗ Wazuh: Anmeldung an der Wazuh-API fehlgeschlagen"; rc=1; fi
# Token für Hosting-Server (cmx-host-bootstrap.sh); nur wenn noch keins da ist
. ./.env 2>/dev/null || true
if [[ ! -s "$S/hosting_enrollment_token" && -n "${CMX_WAZUH_HOST:-}" && "${CMX_WAZUH_HOST}" != secure.invalid ]]; then
  t="$(docker exec "$M" /var/wazuh-manager/bin/wazuh-manager-authd --create-enrollment-token --address "$CMX_WAZUH_HOST" --ttl 365d \
    --description "CMX Hosting-Server" 2>/dev/null | tail -1)"
  if [[ "$t" =~ ^[A-Za-z0-9._-]{40,}$ ]]; then printf '%s' "$t" > "$S/hosting_enrollment_token"; echo "✓ Wazuh: Anmeldetoken für Hosting-Server (365 Tage)"
  else echo "✗ Wazuh: Anmeldetoken für Hosting-Server nicht erzeugt"; fi
fi
exit $rc
