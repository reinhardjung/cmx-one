#!/usr/bin/env bash
# NetBird: Konfiguration des Servers (secrets/netbird.yaml, 0600) aus deploy/.env und einmalig erzeugten Geheimnissen.
# Wiederholbar; ändert sich nichts, bleibt die Datei unverändert. Rückgabe 10 = Datei neu geschrieben (Neustart nötig).
# Die eigene Anmeldung von NetBird (Benutzer/Kennwort) wird abgeschaltet, sobald Pocket ID eingetragen ist
# (Merker secrets/netbird_local_off, gesetzt von services/vpn/setup.sh).
set -euo pipefail
cd "$(dirname "$0")/../.."
umask 077
. ./.env
HOST="${CMX_VPN_HOST:-vpn.${CMX_BASE_DOMAIN:?CMX_BASE_DOMAIN fehlt}}"
[[ -s secrets/netbird_auth_secret ]] || openssl rand -base64 32 | tr -d '=\n' > secrets/netbird_auth_secret
# Schlüssel der Datenbank: Base64 mit Auffüllung (NetBird erwartet genau 32 Byte)
[[ -s secrets/netbird_store_key ]] || openssl rand -base64 32 | tr -d '\n' > secrets/netbird_store_key
[[ -s secrets/netbird_cookie_key ]] || openssl rand -base64 32 | tr -d '\n' > secrets/netbird_cookie_key
local_off=false; [[ -e secrets/netbird_local_off ]] && local_off=true
tmp="$(mktemp secrets/.netbird.XXXXXX)"
cat > "$tmp" <<YAML
# CMX One – von services/vpn/config.sh erzeugt, nicht von Hand ändern
server:
  listenAddress: ":80"
  exposedAddress: "https://$HOST:443"
  stunPorts:
    - 3478
  metricsPort: 9090
  healthcheckAddress: ":9000"
  logLevel: "info"
  logFile: "console"
  authSecret: "$(cat secrets/netbird_auth_secret)"
  dataDir: "/var/lib/netbird"
  disableAnonymousMetrics: true
  disableDefaultPolicy: true
  auth:
    issuer: "https://$HOST/oauth2"
    localAuthDisabled: $local_off
    signKeyRefreshEnabled: true
    sessionCookieEncryptionKey: "$(cat secrets/netbird_cookie_key)"
    dashboardRedirectURIs:
      - "https://$HOST/nb-auth"
      - "https://$HOST/nb-silent-auth"
    dashboardPostLogoutRedirectURIs:
      - "https://$HOST/"
    cliRedirectURIs:
      - "http://localhost:53000/"
  # Caddy (Docker-Netz) davor: nur von dort X-Forwarded-For übernehmen
  reverseProxy:
    trustedHTTPProxies:
      - "172.16.0.0/12"
      - "10.0.0.0/8"
      - "192.168.0.0/16"
    trustedPeers:
      - "172.16.0.0/12"
      - "10.0.0.0/8"
      - "192.168.0.0/16"
  store:
    engine: "sqlite"
    encryptionKey: "$(cat secrets/netbird_store_key)"
YAML
if cmp -s "$tmp" secrets/netbird.yaml; then rm -f "$tmp"; exit 0; fi
mv -f "$tmp" secrets/netbird.yaml
exit 10
