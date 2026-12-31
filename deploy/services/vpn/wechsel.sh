#!/usr/bin/env bash
# Zwischen eigenem und gemeinsamem VPN wechseln (Regel 181, 31.12.2026). Aufruf als root aus deploy/, ausgelöst in CMX One
# unter System → VPN (cmx.sh update-run):
#   beitreten <datei>  Beitrittscode des gemeinsamen VPN-Servers einlösen. Zuerst wird geprüft und beigetreten; klappt etwas
#                      nicht, stellt das Skript den bisherigen Stand wieder her. Das eigene NetBird läuft weiter.
#   fest               (lock.sh) ein Gerät ist über das gemeinsame VPN angekommen: eigenes NetBird anhalten, Daten bleiben
#   zurueck            zurück zum eigenen NetBird, mit derselben NetBird-IP wie vorher
# Ein NetBird-Client kann nur in einem Netz sein. Sein Zustand (Schlüssel, IP) wird darum je Netz beiseitegelegt:
# /var/lib/netbird.eigen und /var/lib/netbird.gemeinsam. Der Code steht nie in Ausgabe oder Protokoll.
set -uo pipefail
cd "$(dirname "$0")/../.."
. ./.env
mkdir -p vpn
LIB="${CMX_NETBIRD_LIB:-/var/lib/netbird}" ETC="${CMX_NETBIRD_ETC:-/etc/netbird}"
ok() { echo "✓ $*"; }
fail() { echo "✗ $*"; exit 1; }
set_env() {  # wie cmx.sh: neben der Datei schreiben, dann tauschen
  local t; t="$(mktemp .env.neu.XXXXXX)" && cp -p .env "$t" && sed -i "/^$1=/d" "$t" && printf '%s=%s\n' "$1" "$2" >> "$t" && mv -f "$t" .env
}
dienst() { if command -v systemctl >/dev/null 2>&1 && [[ -d /run/systemd/system ]]; then systemctl "$1" netbird; else netbird service "$1"; fi >/dev/null 2>&1 || true; }
# Zustand des Clients unter <als> ablegen und den von <von> einsetzen (fehlt er, beginnt der Client neu)
tauschen() {  # tauschen <als> <von>
  local d; netbird down >/dev/null 2>&1 || true; dienst stop
  for d in "$LIB" "$ETC"; do
    if [[ -d "$d" ]]; then rm -rf "$d.$1"; mv "$d" "$d.$1" || return 1; fi
    if [[ -d "$d.$2" ]]; then mv "$d.$2" "$d" || return 1; fi
  done
  dienst start; sleep 2
}
case "${1:-}" in
  beitreten)
    [[ -f "${2:-}" ]] || fail "Beitrittscode fehlt"
    command -v netbird >/dev/null 2>&1 || fail "NetBird ist auf diesem Server nicht installiert (zuerst ein Update von CMX One)"
    umask 077; tmp="$(mktemp -d secrets/.vpn.XXXXXX)"; trap 'rm -rf "$tmp"' EXIT
    python3 - "$2" "$tmp" "${CMX_BASE_DOMAIN:-}" <<'PY' || exit 1
import base64, json, re, sys
src, out, base = sys.argv[1:]
def die(m): print('✗ ' + m); sys.exit(1)
code = ''.join(open(src).read().split())
if not code.startswith('CMXVPN1.') or len(code) > 2000: die('Das ist kein Beitrittscode')
try:
    raw = code[8:]; d = json.loads(base64.urlsafe_b64decode(raw + '=' * (-len(raw) % 4)))
    u, dom, s, h = d['u'], d['d'], d['s'], d['h']
except Exception: die('Der Beitrittscode ist unvollständig, bitte nochmals ganz kopieren')
if not re.fullmatch(r'https://[a-z0-9.-]{4,253}', str(u)) or not all(re.fullmatch(r'[A-Za-z0-9-]{20,80}', str(k)) for k in (s, h)): die('Der Beitrittscode ist ungültig')
if dom != base: die(f'Der Beitrittscode gilt für {str(dom)[:100]!r}, dieser Server gehört zu {base!r}')
for n, v in (('url', u), ('server', s), ('hosting', h)): open(f'{out}/{n}', 'w').write(v)
PY
    url="$(cat "$tmp/url")"
    [[ "$url" != "https://${CMX_VPN_HOST:-}" ]] || fail "Das ist die Adresse des eigenen NetBird"
    [[ -z "${CMX_VPN_SERVER:-}" ]] || fail "Dieser Server ist schon in einem gemeinsamen VPN ($CMX_VPN_SERVER)"
    curl -fsS -m 15 -o /dev/null "$url/oauth2/.well-known/openid-configuration" || fail "Der VPN-Server $url antwortet nicht. Nichts verändert."
    ok "VPN-Server $url antwortet"
    rm -rf "$LIB.gemeinsam" "$ETC.gemeinsam"
    cp "$tmp/server" secrets/netbird_gemeinsam_key; cp "$tmp/hosting" secrets/netbird_gemeinsam_hosting_key
    if ! tauschen eigen gemeinsam || ! CMX_VPN_SERVER="$url" bash services/vpn/client.sh; then
      echo "Beitritt nicht gelungen, bisherigen Stand wiederherstellen …"
      tauschen gemeinsam eigen; rm -rf "$LIB.gemeinsam" "$ETC.gemeinsam" secrets/netbird_gemeinsam_key secrets/netbird_gemeinsam_hosting_key
      netbird up --disable-dns >/dev/null 2>&1 || true
      fail "Beitritt nicht gelungen. Der bisherige Stand gilt weiter. Ein Code gilt nur einmal und 7 Tage: Hol auf dem VPN-Server einen neuen."
    fi
    date +%s > vpn/beitritt
    set_env CMX_VPN_SERVER "$url"; set_env CMX_VPN_FEST 0
    export CMX_VPN_SERVER="$url" CMX_VPN_FEST=0
    bash services/vpn/hosting.sh; ./cmx.sh compose up -d --no-build --force-recreate app >/dev/null 2>&1 || true
    ok "Beigetreten. Das eigene NetBird läuft weiter, bis ein Gerät über das gemeinsame VPN ankommt."
    bash services/vpn/lock.sh ;;
  fest)
    [[ -n "${CMX_VPN_SERVER:-}" ]] || exit 1
    ./cmx.sh compose rm -sf netbird netbird-dashboard >/dev/null 2>&1 || true   # Volume netbird_data bleibt
    set_env CMX_VPN_FEST 1; export CMX_VPN_FEST=1
    ./cmx.sh compose up -d --no-build web app >/dev/null 2>&1 || true
    command -v ufw >/dev/null 2>&1 && ufw delete allow 3478/udp >/dev/null 2>&1
    ok "Gemeinsames VPN bestätigt, eigenes NetBird angehalten (Daten bleiben für den Rückweg)" ;;
  zurueck)
    [[ -n "${CMX_VPN_SERVER:-}" ]] || fail "Dieser Server ist in keinem gemeinsamen VPN"
    alt="$CMX_VPN_SERVER"
    set_env CMX_VPN_SERVER ""; set_env CMX_VPN_FEST 0; unset CMX_VPN_SERVER; export CMX_VPN_FEST=0
    command -v ufw >/dev/null 2>&1 && ufw status 2>/dev/null | grep -q 'Status: active' && ufw allow 3478/udp comment 'cmx-vpn' >/dev/null
    ./cmx.sh compose up -d --no-build netbird netbird-dashboard web >/dev/null 2>&1 || echo "! eigenes NetBird startet noch nicht"
    tauschen gemeinsam eigen || fail "Zustand des NetBird-Clients nicht getauscht"
    rm -f vpn/beitritt secrets/netbird_gemeinsam_key secrets/netbird_gemeinsam_hosting_key; rm -rf "$LIB.gemeinsam" "$ETC.gemeinsam"
    bash services/vpn/setup.sh || fail "Eigenes NetBird nicht vollständig eingerichtet (nächster Versuch beim nächsten Update)"
    bash services/vpn/hosting.sh; ./cmx.sh compose up -d --no-build --force-recreate app >/dev/null 2>&1 || true
    ok "Zurück beim eigenen NetBird. Der Eintrag bei $alt bleibt stehen, bis ihn dort jemand entfernt." ;;
  *) fail "Aufruf: wechsel.sh beitreten <datei> | fest | zurueck" ;;
esac
