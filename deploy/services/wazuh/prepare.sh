#!/usr/bin/env bash
# Wazuh 5 vor dem ersten Start: Passwörter, Zertifikate und Zugänge unter secrets/wazuh5/ (siehe services/wazuh/compose.yaml).
# Idempotent; Vorhandenes bleibt unverändert. Aufruf aus deploy/ durch services/setup.sh.
# Wie der offizielle Stack (wazuh-docker v5.0.0, certificates-conf.sh und credentials-conf.sh), aber ohne Download:
# die Zertifikate erzeugt openssl mit denselben Eigenschaften wie wazuh-certs-tool.sh 5.0.0.
set -euo pipefail
S=secrets/wazuh5; C=$S/certs
mkdir -p "$C" "$S/credentials" "$S/ca"; chmod 700 "$S" "$S/credentials" "$S/ca"
# Indexer (OpenSearch) bricht ohne vm.max_map_count >= 262144 beim Start ab (Debian 12: 65530) – dauerhaft setzen
if [[ "$(sysctl -n vm.max_map_count 2>/dev/null || echo 0)" -lt 262144 ]]; then
  echo 'vm.max_map_count=262144' > /etc/sysctl.d/60-cmx-wazuh.conf; sysctl -q -w vm.max_map_count=262144 || true
fi

# ------------------------------------------------------------------ Passwörter
# Regeln von Wazuh 5: 12–64 Zeichen aus A-Z a-z 0-9 . , _ + : @ % ^ = ~ -, je mindestens ein Gross-/Kleinbuchstabe,
# eine Ziffer und ein Sonderzeichen
pw() { [[ -s "$S/$1" ]] || (umask 077; printf 'Cmx%s.Wz9-' "$(openssl rand -hex 18)" > "$S/$1"); }
pw admin_password; pw kibanaserver_password; pw manager_indexer_password; pw api_password; pw wui_password
pw cmx_reader_password; pw cmx_api_reader_password; pw cmx_devices_password
v() { cat "$S/$1"; }
# Die Komponenten übernehmen die Werte nur beim ersten Start (danach gelten ihre eigenen Speicher, siehe Wazuh-Doku
# „Credentials“); die Dateien werden darum nur einmal geschrieben.
(umask 077
[[ -s $S/credentials/indexer.env ]] || printf 'WAZUH_INDEXER_ADMIN_PASSWORD=%s\nWAZUH_INDEXER_KIBANASERVER_PASSWORD=%s\nWAZUH_INDEXER_MANAGER_PASSWORD=%s\n' \
  "$(v admin_password)" "$(v kibanaserver_password)" "$(v manager_indexer_password)" > $S/credentials/indexer.env
[[ -s $S/credentials/manager.env ]] || printf 'WAZUH_INDEXER_MANAGER_PASSWORD=%s\nWAZUH_MANAGER_API_PASSWORD=%s\nWAZUH_MANAGER_WUI_PASSWORD=%s\n' \
  "$(v manager_indexer_password)" "$(v api_password)" "$(v wui_password)" > $S/credentials/manager.env
[[ -s $S/credentials/dashboard.env ]] || printf 'WAZUH_INDEXER_KIBANASERVER_PASSWORD=%s\nWAZUH_MANAGER_WUI_PASSWORD=%s\n' \
  "$(v kibanaserver_password)" "$(v wui_password)" > $S/credentials/dashboard.env
printf 'CMX_WAZUH_BASIC=%s\n' "$(printf 'admin:%s' "$(v admin_password)" | base64 | tr -d '\n')" > "$S/web.env"
)
chmod 600 $S/credentials/*.env
# Lesezugänge für CMX (Docker-Secrets, im App-Container lesbar); Anmeldetoken für Hosting-Server füllt services/setup.sh
chmod 644 "$S/cmx_reader_password" "$S/cmx_api_reader_password" "$S/cmx_devices_password"
[[ -e "$S/hosting_enrollment_token" ]] || : > "$S/hosting_enrollment_token"; chmod 644 "$S/hosting_enrollment_token"

# ------------------------------------------------------------------ Zertifikate
# Adressen, unter denen Agenten den Manager erreichen (Port 1517): Name im Compose-Netz, der Server selbst (eigener
# Agent über 127.0.0.1) sowie secure.<Domain> und der Rechnername für Agenten auf anderen Servern. Eine fehlende
# Adresse lässt sich nur durch neue Zertifikate ergänzen.
. ./.env 2>/dev/null || true
SANS=(wazuh.manager 127.0.0.1 localhost)
[[ -n "${CMX_WAZUH_HOST:-}" && "${CMX_WAZUH_HOST}" != secure.invalid ]] && SANS+=("$CMX_WAZUH_HOST")
fq="$(hostname -f 2>/dev/null || hostname)"; [[ "$fq" == *.* ]] && SANS+=("$fq")
if [[ ! -s "$S/ca/root-ca.key" ]]; then
  t="$(mktemp -d)"
  printf '%s\n' '[req]' 'distinguished_name = dn' 'x509_extensions = v3_ca' 'prompt = no' '[dn]' 'OU = Wazuh' 'O = Wazuh' 'L = California' \
    '[v3_ca]' 'basicConstraints = critical, CA:TRUE' 'keyUsage = critical, keyCertSign, cRLSign' 'subjectKeyIdentifier = hash' \
    'authorityKeyIdentifier = keyid:always' > "$t/ca.cnf"
  (umask 077; openssl req -x509 -new -nodes -newkey rsa:2048 -sha256 -days 3650 -batch -config "$t/ca.cnf" \
    -keyout "$S/ca/root-ca.key" -out "$S/ca/root-ca.pem" >/dev/null 2>&1) || { rm -rf "$t"; echo "✗ Wazuh: Stammzertifikat nicht erzeugt"; exit 1; }
  rm -rf "$t"; chmod 400 "$S/ca/root-ca.key"
fi
# leaf <Datei> <Subjekt> <extendedKeyUsage> [SAN…]: RSA 2048, SHA-256, 10 Jahre, von der eigenen CA signiert
leaf() {
  local n=$1 subj=$2 eku=$3 i=0 j=0 s t; shift 3
  [[ -s "$C/$n.pem" && -s "$C/$n-key.pem" ]] && return 0
  t="$(mktemp -d)"
  { printf '%s\n' '[req]' 'prompt = no' 'distinguished_name = dn' '[dn]'; tr '/' '\n' <<<"${subj#/}" | sed 's/=/ = /'
    printf '%s\n' '[ext]' 'authorityKeyIdentifier = keyid,issuer' 'subjectKeyIdentifier = hash' 'basicConstraints = critical,CA:FALSE' \
      'keyUsage = critical,digitalSignature,keyEncipherment' "extendedKeyUsage = $eku"
    if (($#)); then echo 'subjectAltName = @alt'; echo '[alt]'
      for s in "$@"; do if [[ $s =~ ^[0-9.]+$ || $s == *:* ]]; then i=$((i+1)); echo "IP.$i = $s"; else j=$((j+1)); echo "DNS.$j = $s"; fi; done
    fi; } > "$t/x.cnf"
  (umask 077
   openssl req -new -nodes -newkey rsa:2048 -keyout "$t/k.pem" -out "$t/x.csr" -config "$t/x.cnf" >/dev/null 2>&1 \
   && openssl pkcs8 -topk8 -nocrypt -in "$t/k.pem" -out "$C/$n-key.pem" \
   && openssl x509 -req -in "$t/x.csr" -CA "$S/ca/root-ca.pem" -CAkey "$S/ca/root-ca.key" -CAcreateserial -CAserial "$S/ca/root-ca.srl" \
        -sha256 -days 3650 -extfile "$t/x.cnf" -extensions ext -out "$C/$n.pem" >/dev/null 2>&1) || { rm -rf "$t"; echo "✗ Wazuh: Zertifikat $n nicht erzeugt"; exit 1; }
  rm -rf "$t"
}
cp -f "$S/ca/root-ca.pem" "$C/root-ca.pem"
leaf admin '/CN=admin/OU=Wazuh/O=Wazuh/L=California/C=US' clientAuth
leaf wazuh.indexer '/CN=wazuh.indexer/OU=Wazuh/O=Wazuh/L=California/C=US' 'serverAuth, clientAuth' wazuh.indexer
leaf wazuh.dashboard '/C=US/L=California/O=Wazuh/OU=Wazuh/CN=wazuh.dashboard' serverAuth wazuh.dashboard
# Agenten-Anschluss und API: Kette (Blatt + CA), wie sie der Manager im Handshake ausliefert
if [[ ! -s "$C/wazuh.manager-remoted.pem" ]]; then
  leaf wazuh.manager-remoted '/C=US/L=California/O=Wazuh/OU=Wazuh/CN=wazuh.manager' serverAuth "${SANS[@]}"
  cat "$S/ca/root-ca.pem" >> "$C/wazuh.manager-remoted.pem"
fi
if [[ ! -s "$C/wazuh.manager-apid.pem" ]]; then
  leaf wazuh.manager-apid '/C=US/L=California/O=Wazuh/OU=Wazuh/CN=wazuh.manager' serverAuth wazuh.manager localhost 127.0.0.1
  cat "$S/ca/root-ca.pem" >> "$C/wazuh.manager-apid.pem"
fi
# Rechte wie certificates-conf.sh: Indexer, Manager und Dashboard lesen nur Dateien von root mit Gruppe 101 und 0640,
# das Admin-Paar gehört allein root (securityadmin läuft als root). CMX bekommt eine eigene, lesbare Kopie der CA.
chmod 700 "$C"; chown 0:101 "$C"/*.pem; chmod 640 "$C"/*.pem; chown 0:0 "$C"/admin*.pem; chmod 600 "$C"/admin*.pem
cp -f "$S/ca/root-ca.pem" "$S/root-ca-cmx.pem"; chmod 644 "$S/root-ca-cmx.pem"

bad=""
for n in root-ca admin wazuh.indexer wazuh.dashboard wazuh.manager-remoted wazuh.manager-apid; do
  openssl x509 -in "$C/$n.pem" -noout -checkend 86400 >/dev/null 2>&1 || { bad+=" $n.pem"; continue; }
  [[ $n == root-ca ]] && continue
  openssl verify -CAfile "$C/root-ca.pem" "$C/$n.pem" >/dev/null 2>&1 || bad+=" $n(CA)"
  [[ "$(openssl x509 -in "$C/$n.pem" -noout -pubkey 2>/dev/null | sha256sum)" == "$(openssl pkey -in "$C/$n-key.pem" -pubout 2>/dev/null | sha256sum)" ]] || bad+=" $n(Paar)"
done
if [[ -n "$bad" ]]; then
  echo "✗ Wazuh: Zertifikate fehlen oder sind ungültig:$bad"
  echo "    Vorhandene werden nie überschrieben. Neu erzeugen: mv $S/certs $S/certs.alt-\$(date +%Y%m%d) && services/setup.sh"
  exit 1
fi
echo "✓ Wazuh 5: Zertifikate geprüft und Zugänge vorbereitet"
