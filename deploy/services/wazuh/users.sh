#!/usr/bin/env bash
# Wazuh 5 nach dem Start: Lesezugänge für CMX und Anmeldetoken für Hosting-Server. Idempotent; Aufruf aus deploy/
# durch services/setup.sh, wenn Indexer und Manager laufen.
#   Indexer: Benutzer cmx-reader mit der Rolle readall (Meldungen, Schwachstellen, Inventar nur lesen)
#   API:     Benutzer cmx-reader mit der Rolle agents_readonly (Agentenstatus für Monitor-Kachel und Alarmregel W4)
#   Geräte:  Linux-PCs von Kunden (Regel 189), eigener Zugang cmx-geraete für CMX. Indexer: nur Aufträge an Agenten schreiben
#            (wazuh-active-responses), nichts lesen. API: Anmeldetoken erstellen, Agenten nur der Gruppe cmx-geraete
#            sehen und löschen. Server gehören nie zu dieser Gruppe.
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
# Aufträge an die PCs von Kunden (Trennen, Wieder verbinden, Adresse sperren)
if [[ -s "$S/cmx_devices_password" ]]; then
  sec=https://localhost:9200/_plugins/_security/api
  put() { { adm; printf '%s' "$2"; } | ix -X PUT "$sec/$1" --data-binary @- | grep -q '"CREATED"\|"OK"'; }
  code="$(adm | ix -o /dev/null -w '%{http_code}' "$sec/internalusers/cmx-geraete")"
  if [[ "$code" != 200 ]]; then
    if put roles/cmx_geraete '{"cluster_permissions":["indices:data/write/bulk"],"index_permissions":[{"index_patterns":["wazuh-active-responses*"],"allowed_actions":["indices:data/write/index","indices:data/write/bulk*"]}]}' \
      && put internalusers/cmx-geraete "$(printf '{"password":"%s","opendistro_security_roles":["cmx_geraete"],"description":"CMX One: Linux-PCs trennen und verbinden"}' "$(cat "$S/cmx_devices_password")")"; then
      echo "✓ Wazuh: Zugang für Linux-PCs im Indexer angelegt"
    else echo "✗ Wazuh: Zugang für Linux-PCs im Indexer nicht angelegt"; rc=1; fi
  fi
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
  if [[ -s "$S/cmx_devices_password" ]] && ! wapi 'https://localhost:55000/security/users?search=cmx-geraete&select=username' | grep -q '"cmx-geraete"'; then
    # neu anlegen und die Nummer aus der Antwort lesen
    neu() { printf '%s' "$2" | wapi -X POST "https://localhost:55000/$1" --data-binary @- | sed -n 's/.*"id": *\([0-9]*\).*/\1/p' | head -1; }
    neu groups '{"group_id":"cmx-geraete"}' >/dev/null
    p1="$(neu security/policies '{"name":"cmx_geraete_token","policy":{"actions":["enrollment_token:create"],"resources":["*:*:*"],"effect":"allow"}}')"
    p2="$(neu security/policies '{"name":"cmx_geraete_agenten","policy":{"actions":["agent:read","agent:delete"],"resources":["agent:group:cmx-geraete"],"effect":"allow"}}')"
    r1="$(neu security/roles '{"name":"cmx_geraete"}')"
    [[ -n "$p1" && -n "$p2" && -n "$r1" ]] && wapi -X POST "https://localhost:55000/security/roles/$r1/policies?policy_ids=$p1,$p2" >/dev/null
    # Benutzer zuletzt: Bricht es vorher ab, versucht es der nächste Lauf nochmals
    [[ -n "$r1" ]] && uid="$(neu security/users "$(printf '{"username":"cmx-geraete","password":"%s"}' "$(cat "$S/cmx_devices_password")")")" || uid=""
    if [[ -n "$uid" ]] && wapi -X POST "https://localhost:55000/security/users/$uid/roles?role_ids=$r1" | grep -q '"error": *0'; then echo "✓ Wazuh: Zugang für Linux-PCs in der Wazuh-API"
    else echo "✗ Wazuh: Zugang für Linux-PCs in der Wazuh-API nicht eingerichtet"; rc=1; fi
  fi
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
