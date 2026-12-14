#!/usr/bin/env bash
# FleetDM nach dem Start: Administrator (Admin-E-Mail), Enroll-Secret, fleetd auf dem eigenen Server.
set -uo pipefail
. ./.env
H="https://${CMX_FLEET_HOST}"; I=http://fleet:8080
ic() { docker run --rm -i --network cmx-one_internal curlimages/curl:8.11.1 "$@" </dev/null; }
js() { python3 -c "
import json,sys
try:
    d=json.load(sys.stdin); print($1)
except Exception:
    print('')"; }
for i in $(seq 1 90); do ic -fsS -o /dev/null "$I/healthz" 2>/dev/null && break; sleep 2; done
[[ -s secrets/fleet_admin_password ]] || (umask 077; printf 'Cmx%s.9!' "$(openssl rand -hex 16)" > secrets/fleet_admin_password)
P="$(cat secrets/fleet_admin_password)"; E="${CMX_ADMIN_EMAIL:?CMX_ADMIN_EMAIL fehlt}"
body=$(python3 -c 'import json,sys;e,p,u=sys.argv[1:];print(json.dumps({"admin":{"admin":True,"email":e,"name":"CMX Administrator","password":p,"password_confirmation":p},"org_info":{"org_name":"CMX One"},"server_url":u}))' "$E" "$P" "$H")
ic -s -o /dev/null -X POST "$I/api/v1/setup" -H 'Content-Type: application/json' -d "$body"
TOK=$(ic -s -X POST "$I/api/v1/fleet/login" -H 'Content-Type: application/json' -d "$(python3 -c 'import json,sys;print(json.dumps({"email":sys.argv[1],"password":sys.argv[2]}))' "$E" "$P")" | js 'd.get("token","")')
[[ -n "$TOK" ]] || { echo "✗ FleetDM: Anmeldung des Administrators fehlgeschlagen"; exit 0; }
S=$(ic -s "$I/api/v1/fleet/spec/enroll_secret" -H "Authorization: Bearer $TOK" | js '(d.get("spec",{}).get("secrets") or [{}])[0].get("secret","")')
if [[ -z "$S" ]]; then
  S=$(openssl rand -hex 24)
  ic -s -o /dev/null -X POST "$I/api/v1/fleet/spec/enroll_secret" -H "Authorization: Bearer $TOK" -H 'Content-Type: application/json' -d "{\"spec\":{\"secrets\":[{\"secret\":\"$S\"}]}}"
fi
(umask 077; printf '%s' "$S" > secrets/fleet_enroll_secret)
echo "✓ FleetDM: Administrator $E, Enroll-Secret in secrets/fleet_enroll_secret"
# Anmeldung über die Schranke: Sitzung des Administrators für /cmx-sso (site.caddy), täglich erneuert.
# Gleiche Datei (Inode) überschreiben, damit Caddy den neuen Inhalt ohne Neustart sieht.
cat > /usr/local/sbin/cmx-fleet-token <<SH
#!/usr/bin/env bash
cd "$PWD" || exit 1
T=\$(docker run --rm -i --network cmx-one_internal curlimages/curl:8.11.1 -s -X POST "$I/api/v1/fleet/login" -H 'Content-Type: application/json' \\
  -d "\$(python3 -c 'import json,sys;print(json.dumps({"email":sys.argv[1],"password":open(sys.argv[2]).read()}))' "$E" secrets/fleet_admin_password)" </dev/null \\
  | python3 -c 'import json,sys;print(json.load(sys.stdin).get("token",""))' 2>/dev/null)
[[ -n "\$T" ]] && printf '%s' "\$T" > secrets/fleet_ui_token
SH
chmod 700 /usr/local/sbin/cmx-fleet-token
cat > /etc/systemd/system/cmx-fleet-token.service <<'UNIT'
[Unit]
Description=CMX One: Fleet-Sitzung für die Anmeldung über die Schranke erneuern
After=docker.service
[Service]
Type=oneshot
ExecStart=/usr/local/sbin/cmx-fleet-token
UNIT
cat > /etc/systemd/system/cmx-fleet-token.timer <<'UNIT'
[Unit]
Description=CMX One: Fleet-Sitzung täglich erneuern
[Timer]
OnCalendar=*-*-* 04:20
Persistent=true
[Install]
WantedBy=timers.target
UNIT
systemctl daemon-reload; systemctl enable --now cmx-fleet-token.timer >/dev/null 2>&1
/usr/local/sbin/cmx-fleet-token && [[ -s secrets/fleet_ui_token ]] && echo "✓ FleetDM: Anmeldung über die Schranke (cmx-fleet-token.timer)" || echo "✗ FleetDM: Sitzung für /cmx-sso nicht erzeugt"
if systemctl is-active --quiet orbit; then echo "✓ FleetDM: Agent läuft schon"; exit 0; fi
D=$(mktemp -d); chmod 755 "$D"
docker run --rm -v "$D:/pkg" -w /pkg fleetdm/fleetctl:v4.89.0 package --type=deb --fleet-url="$H" --enroll-secret="$S" </dev/null >/dev/null 2>&1
f=$(ls "$D"/*.deb "$D"/build/*.deb 2>/dev/null | head -1)
[[ -n "$f" ]] || { echo "✗ FleetDM: Agent-Paket nicht gebaut"; rm -rf "$D"; exit 0; }
DEBIAN_FRONTEND=noninteractive apt-get install -y -qq "$f" >/dev/null 2>&1; rm -rf "$D"
sleep 20
systemctl is-active --quiet orbit && echo "✓ FleetDM: Agent (fleetd) auf $(hostname -f) läuft" || echo "✗ FleetDM: Agent startet nicht (journalctl -u orbit)"
