#!/usr/bin/env bash
# NetBird (VPN, 20.12.2026) vollständig einrichten bzw. abgleichen – wiederholbar, ohne Handarbeit. Läuft bei
# services/setup.sh (Neuinstallation, „Erneut einrichten“) und bei cmx.sh up/update. Aufruf als root aus deploy/.
#  1. Konfiguration (services/vpn/config.sh), Container starten
#  2. Konto, Anmeldung über Pocket ID, Gruppe/Regel/Einrichtungsschlüssel der Server (services/vpn/netbird.py setup)
#  3. eigene Anmeldung von NetBird abschalten (nur noch Pocket ID)
#  4. NetBird-Client auf diesem Server (services/vpn/client.sh)
#  5. DNS im NetBird-Netz: Verwaltungsadressen zeigen auf die NetBird-IP dieses Servers
#  6. Sperre (services/vpn/lock.sh) und Prüfung alle 5 Minuten (cmx-vpn-lock.timer)
set -uo pipefail
cd "$(dirname "$0")/../.."
. ./.env
. services/lib.sh
ok() { echo "✓ $*"; }
[[ " ${CMX_SERVICES:-} " == *" vpn "* ]] || { echo "– NetBird nicht aktiv (CMX_SERVICES)"; exit 0; }
gemeinsam=0; [[ -n "${CMX_VPN_SERVER:-}" ]] && gemeinsam=1   # Regel 181: NetBird läuft auf dem eigenen VPN-Server
if ((!gemeinsam)); then
[[ -s secrets/netbird_oidc_secret ]] || { echo "✗ NetBird: Pocket-ID-Client fehlt (sudo services/setup.sh)"; exit 1; }

rc=0; bash services/vpn/config.sh || rc=$?
[[ $rc == 0 || $rc == 10 ]] || { echo "✗ NetBird: Konfiguration nicht geschrieben"; exit 1; }
if [[ $rc == 10 ]] && [[ -n "$(./cmx.sh compose ps -q netbird 2>/dev/null)" ]]; then ./cmx.sh compose up -d --force-recreate netbird >/dev/null
else ./cmx.sh compose up -d netbird netbird-dashboard >/dev/null; fi || { wait_report netbird "startet nicht"; exit 1; }
python3 services/vpn/netbird.py setup || exit 1
if [[ ! -e secrets/netbird_local_off ]]; then
  (umask 077; : > secrets/netbird_local_off)
  rc=0; bash services/vpn/config.sh || rc=$?
  [[ $rc == 10 ]] && ./cmx.sh compose up -d --force-recreate netbird >/dev/null
  python3 services/vpn/netbird.py users >/dev/null || exit 1   # wartet, bis das Management wieder antwortet
  ok "NetBird: Anmeldung nur noch über Pocket ID"
fi
fi

# Client auf diesem Server
out="$(bash services/vpn/client.sh 2>&1)"; rc=$?
printf '%s\n' "$out" | grep -v '^ip='
[[ $rc == 0 ]] || exit 1
ip="$(printf '%s\n' "$out" | sed -n 's/^ip=//p' | tail -1)"

if ((!gemeinsam)); then   # im gemeinsamen VPN trägt der VPN-Server sie ein (netbird.py zonen)
# CMX One selbst (one.<Domain>) gehört NICHT dazu (Regel 181): Fällt NetBird aus, während die App auf dem Computer noch läuft,
# zeigte der Name sonst ins tote VPN, und niemand käme mehr zum Notzugang.
# Verwaltungsadressen im NetBird-Netz auf diesen Server (Geräte lösen sie über NetBird auf, alles andere wie bisher)
names=""
for v in CMX_TERMIX_HOST CMX_UPTIME_HOST CMX_BESZEL_HOST CMX_PATCHMON_HOST CMX_WAZUH_HOST CMX_FLEET_HOST \
         CMX_FRIGATE_HOST CMX_MAIL_HOST CMX_WEBMAIL_HOST CMX_NEWSLETTER_HOST CMX_STATS_HOST; do
  h="${!v:-}"; h="${h#https://}"; h="${h%%/*}"; h="${h%%:*}"
  [[ -n "$h" ]] && names+=" $h"
done
CMX_VPN_NAMES="$names" python3 services/vpn/netbird.py dns "$ip" || exit 1
fi

# Prüfung und Sperre alle 5 Minuten (bleibt bei Ausfall von NetBird zu, siehe lock.sh)
if command -v systemctl >/dev/null 2>&1; then
  cat > /etc/systemd/system/cmx-vpn-lock.service <<UNIT
[Unit]
Description=CMX One: NetBird-Sperre prüfen (Verwaltung und SSH nur über NetBird)
After=docker.service netbird.service
[Service]
Type=oneshot
WorkingDirectory=$PWD
ExecStart=$PWD/cmx.sh vpn-sperre
UNIT
  cat > /etc/systemd/system/cmx-vpn-lock.timer <<'UNIT'
[Unit]
Description=CMX One: NetBird-Sperre alle 5 Minuten prüfen
[Timer]
OnBootSec=2min
OnUnitActiveSec=5min
[Install]
WantedBy=timers.target
UNIT
  systemctl daemon-reload; systemctl enable --now cmx-vpn-lock.timer >/dev/null 2>&1 && ok "NetBird-Sperre: Prüfung alle 5 Minuten (cmx-vpn-lock.timer)"
fi
bash services/vpn/lock.sh
