#!/usr/bin/env bash
# Wazuh vor dem ersten Start: Passwörter, Zertifikate, Benutzer des Indexers und Konfiguration unter secrets/wazuh/.
# Idempotent; Vorhandenes bleibt unverändert. Aufruf aus deploy/ durch services/setup.sh.
set -euo pipefail
S=secrets/wazuh; mkdir -p "$S/certs"; chmod 700 "$S"
# Indexer (OpenSearch) bricht ohne vm.max_map_count >= 262144 beim Start ab (Debian 12: 65530) – dauerhaft setzen
if [[ "$(sysctl -n vm.max_map_count 2>/dev/null || echo 0)" -lt 262144 ]]; then
  echo 'vm.max_map_count=262144' > /etc/sysctl.d/60-cmx-wazuh.conf; sysctl -q -w vm.max_map_count=262144 || true
fi
# Passwortregeln von Wazuh: Gross-/Kleinbuchstaben, Ziffer, Sonderzeichen
pw() { [[ -s "$S/$1" ]] || (umask 077; printf 'Cmx%s.Wz9-' "$(openssl rand -hex 18)" > "$S/$1"); }
pw admin_password; pw kibanaserver_password; pw api_password; pw cmx_reader_password
[[ -s "$S/authd.pass" ]] || (umask 077; printf '%s' "$(openssl rand -hex 24)" > "$S/authd.pass")
chmod 644 "$S/authd.pass"   # nur im Container lesbar gemacht; secrets/wazuh selbst bleibt 700
AP="$(cat $S/admin_password)"; KP="$(cat $S/kibanaserver_password)"; XP="$(cat $S/api_password)"

if [[ ! -s "$S/certs/root-ca.pem" ]]; then
  docker run --rm -v "$PWD/$S/certs:/certificates/" -v "$PWD/services/wazuh/config/certs.yml:/config/certs.yml:ro" \
    -e CERT_TOOL_VERSION=4.14 wazuh/wazuh-certs-generator:0.0.5 </dev/null >/dev/null
  [[ -s "$S/certs/root-ca.pem" ]] || { echo "✗ Wazuh: Zertifikate nicht erzeugt"; exit 1; }
fi
chmod 644 "$S"/certs/*.pem 2>/dev/null || true

if [[ ! -s "$S/internal_users.yml" ]]; then
  h() { printf '%s\n' "$1" | docker run --rm -i caddy:2-alpine caddy hash-password 2>/dev/null | tail -1; }
  HA="$(h "$AP")"; HK="$(h "$KP")"
  [[ "$HA" == \$2* && "$HK" == \$2* ]] || { echo "✗ Wazuh: Passwort-Hashes nicht erzeugt"; exit 1; }
  (umask 077; cat > "$S/internal_users.yml" <<YML
---
_meta:
  type: "internalusers"
  config_version: 2
admin:
  hash: "$HA"
  reserved: true
  backend_roles:
  - "admin"
  description: "CMX Administrator"
kibanaserver:
  hash: "$HK"
  reserved: true
  description: "Dashboard-Dienst"
YML
)
  chmod 644 "$S/internal_users.yml"
fi
# Bereich Monitoring: Lesebenutzer für CMX (nur lesen, Rolle readall) – bei bestehenden Installationen nachtragen;
# services/setup.sh überträgt die Benutzer danach in den laufenden Indexer (Marke reload_users)
if ! grep -q '^cmx-reader:' "$S/internal_users.yml"; then
  HR="$(printf '%s\n' "$(cat $S/cmx_reader_password)" | docker run --rm -i caddy:2-alpine caddy hash-password 2>/dev/null | tail -1)"
  [[ "$HR" == \$2* ]] || { echo "✗ Wazuh: Hash für cmx-reader nicht erzeugt"; exit 1; }
  printf 'cmx-reader:\n  hash: "%s"\n  reserved: false\n  backend_roles:\n  - "readall"\n  description: "CMX One Monitoring (nur lesen)"\n' "$HR" >> "$S/internal_users.yml"
  : > "$S/reload_users"
fi
chmod 644 "$S/cmx_reader_password"

(umask 077
printf 'INDEXER_PASSWORD=%s\nAPI_PASSWORD=%s\n' "$AP" "$XP" > "$S/manager.env"
printf 'INDEXER_PASSWORD=%s\nDASHBOARD_PASSWORD=%s\nAPI_PASSWORD=%s\n' "$AP" "$KP" "$XP" > "$S/dashboard.env"
printf 'CMX_WAZUH_BASIC=%s\n' "$(printf 'admin:%s' "$AP" | base64 | tr -d '\n')" > "$S/web.env"
cat > "$S/wazuh.yml" <<YML
hosts:
  - cmx:
      url: "https://wazuh.manager"
      port: 55000
      username: wazuh-wui
      password: "$XP"
      run_as: false
YML
)
chmod 644 "$S/wazuh.yml"
echo "✓ Wazuh: Zertifikate und Zugänge vorbereitet"
