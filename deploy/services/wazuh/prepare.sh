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

# Erwartete Dateien (siehe services/wazuh/compose.yaml). Der Generator 0.0.5 meldet „find: command not found“: damit
# scheitert nur sein abschliessendes Setzen der Dateirechte, die Zertifikate selbst entstehen. Die Rechte setzt dieses
# Skript, und ✓ gibt es erst, wenn alle Dateien vorhanden, nicht leer und gültig sind.
CERTS="root-ca.pem root-ca-manager.pem admin.pem wazuh.indexer.pem wazuh.manager.pem wazuh.dashboard.pem"
KEYS="admin-key.pem wazuh.indexer-key.pem wazuh.manager-key.pem wazuh.dashboard-key.pem"
if [[ ! -s "$S/certs/root-ca.pem" ]]; then
  docker run --rm -v "$PWD/$S/certs:/certificates/" -v "$PWD/services/wazuh/config/certs.yml:/config/certs.yml:ro" \
    -e CERT_TOOL_VERSION=4.14 wazuh/wazuh-certs-generator:0.0.5 </dev/null >/dev/null 2>&1 || true
fi
# root-ca-manager.pem ist eine Kopie der CA (der Generator legt sie an; nachtragen, falls sie fehlt)
[[ -s "$S/certs/root-ca.pem" && ! -s "$S/certs/root-ca-manager.pem" ]] && cp "$S/certs/root-ca.pem" "$S/certs/root-ca-manager.pem"
chmod 700 "$S/certs"; chmod 644 "$S"/certs/*.pem 2>/dev/null || true
bad=""
for f in $CERTS; do
  [[ -s "$S/certs/$f" ]] && openssl x509 -in "$S/certs/$f" -noout -checkend 86400 >/dev/null 2>&1 || bad+=" $f"
done
for f in $KEYS; do
  [[ -s "$S/certs/$f" ]] && openssl pkey -in "$S/certs/$f" -noout >/dev/null 2>&1 || bad+=" $f"
done
for f in $CERTS $KEYS; do [[ ! -e "$S/certs/$f" || "$(stat -c %a "$S/certs/$f" 2>/dev/null)" == 644 ]] || bad+=" $f(Rechte)"; done
# Zertifikat und Schlüssel müssen zusammenpassen
for n in admin wazuh.indexer wazuh.manager wazuh.dashboard; do
  [[ " $bad " == *" $n.pem "* || " $bad " == *" $n-key.pem "* ]] && continue
  [[ "$(openssl x509 -in "$S/certs/$n.pem" -noout -pubkey 2>/dev/null | sha256sum)" == "$(openssl pkey -in "$S/certs/$n-key.pem" -pubout 2>/dev/null | sha256sum)" ]] || bad+=" $n(Paar)"
done
if [[ -n "$bad" ]]; then
  echo "✗ Wazuh: Zertifikate fehlen oder sind ungültig:$bad"
  echo "    Vorhandene werden nie überschrieben. Neu erzeugen nur bei einer Installation ohne Wazuh-Daten:"
  echo "    mv $S/certs $S/certs.alt-\$(date +%Y%m%d) && services/setup.sh"
  exit 1
fi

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
echo "✓ Wazuh: Zertifikate geprüft (vorhanden, gültig, Rechte 644) und Zugänge vorbereitet"
