#!/usr/bin/env bash
# NetBird-Client auf dem CMX-Server (20.12.2026): Paket von pkgs.netbird.io in der Version des Servers, Anmeldung mit
# dem Einrichtungsschlüssel der Server (Gruppe CMX-Server), ohne DNS von NetBird (der Server löst weiter normal auf).
# Wiederholbar; Aufruf als root aus deploy/. Gibt am Ende die NetBird-IP aus (letzte Zeile „ip=…“).
set -euo pipefail
cd "$(dirname "$0")/../.."
. ./.env
URL="${CMX_VPN_SERVER:-https://${CMX_VPN_HOST:?CMX_VPN_HOST fehlt}}"
# gemeinsames VPN (Regel 181): einmaliger Schlüssel aus dem Beitrittscode
KEY=secrets/netbird_setup_key; [[ -z "${CMX_VPN_SERVER:-}" ]] || KEY=secrets/netbird_gemeinsam_key
# Client-Version = Version des Servers (Abbild netbirdio/netbird-server:<Version> aus .env oder compose.yaml)
img="${CMX_NETBIRD_IMAGE:-$(sed -n 's/.*CMX_NETBIRD_IMAGE:-\([^}]*\)}.*/\1/p' services/vpn/compose.yaml | head -1)}"
ver="${img##*:}"; ver="${ver#v}"; ver="${ver%%@*}"
[[ "$ver" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "✗ NetBird: Version des Servers unbekannt ($img)"; exit 1; }
[[ -s $KEY ]] || { echo "✗ NetBird: Einrichtungsschlüssel fehlt (services/vpn/netbird.py setup)"; exit 1; }

if [[ "$(dpkg-query -W -f='${Version}' netbird 2>/dev/null || true)" != "$ver" ]]; then
  export DEBIAN_FRONTEND=noninteractive
  if [[ ! -s /usr/share/keyrings/netbird-archive-keyring.gpg ]]; then
    curl -fsSL https://pkgs.netbird.io/debian/public.key | gpg --batch --yes --dearmor -o /usr/share/keyrings/netbird-archive-keyring.gpg
    chmod 644 /usr/share/keyrings/netbird-archive-keyring.gpg
  fi
  echo 'deb [signed-by=/usr/share/keyrings/netbird-archive-keyring.gpg] https://pkgs.netbird.io/debian stable main' > /etc/apt/sources.list.d/netbird.list
  apt-get update -qq >/dev/null 2>&1 || true
  apt-mark unhold netbird >/dev/null 2>&1 || true
  apt-get install -y -qq --allow-downgrades "netbird=$ver" >/dev/null || { echo "✗ NetBird: Client $ver nicht installierbar"; exit 1; }
  apt-mark hold netbird >/dev/null 2>&1 || true
fi
netbird service install >/dev/null 2>&1 || true
netbird service start >/dev/null 2>&1 || true
# Name im NetBird-Netz wie in CMX („Domain · ONE“), als DNS-Name: blumio-ch-one
name="$(printf '%s-%s' "${CMX_BASE_DOMAIN:-$(hostname)}" "$([[ "${CMX_ROLLE:-}" == vpn ]] && echo vpn || echo one)" | tr 'A-Z' 'a-z' | sed -E 's/[^a-z0-9]+/-/g; s/^-+|-+$//g')"
# Anmelden bzw. verbinden; der Schlüssel geht nur als Datei an den Client (nie als Argument)
up() { netbird up --management-url "$URL" --setup-key-file "$PWD/$KEY" --hostname "$name" --disable-dns >/dev/null 2>&1; }
up || { sleep 5; up; } || { echo "✗ NetBird: Anmeldung bei $URL fehlgeschlagen (netbird status)"; exit 1; }
ip=""
for _ in $(seq 1 20); do
  ip="$(netbird status --json 2>/dev/null | python3 -c 'import json,sys
try:
    d=json.load(sys.stdin); print(d["netbirdIp"].split("/")[0] if d.get("management",{}).get("connected") else "")
except Exception: print("")')"
  [[ -n "$ip" ]] && break; sleep 3
done
[[ -n "$ip" ]] || { echo "✗ NetBird: Client verbindet sich nicht (netbird status)"; exit 1; }
echo "✓ NetBird: CMX-Server im NetBird-Netz ($ip, Client $ver)"
echo "ip=$ip"
