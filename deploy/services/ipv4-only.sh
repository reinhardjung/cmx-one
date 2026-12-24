#!/usr/bin/env bash
# CMX-Server arbeiten nur mit IPv4 (Entscheid des Inhabers, 16.12.2026): Abbilder und Zertifikate nie über abbrechende
# IPv6-Verbindungen laden. Läuft bei der Einrichtung (services/setup.sh) und seit 24.12.2026 bei jedem cmx.sh update, damit
# auch Server von vor dieser Regel umgestellt werden (das Update von blumio auf 1.0.61 brach beim Laden über IPv6 ab).
# Wiederholbar, startet nichts neu. Ohne IPv4-Standardroute bleibt IPv6 an, sonst wäre der Server vom Netz.
# CMX_NET_ROOT: anderes Wurzelverzeichnis (nur Tests).
set -uo pipefail
R="${CMX_NET_ROOT:-}"
FLAG="$R/proc/sys/net/ipv6/conf/all/disable_ipv6"
CONF="$R/etc/sysctl.d/90-cmx-ipv4-only.conf"
[[ -n "$R" || ( "$(uname -s)" == "Linux" && $EUID -eq 0 ) ]] || exit 0
[[ "$(cat "$FLAG" 2>/dev/null || echo 1)" != "1" ]] || { echo "✓ Netz: nur IPv4"; exit 0; }
[[ -n "$(ip -4 route show default 2>/dev/null)" ]] || { echo "! Netz: keine IPv4-Verbindung gefunden, IPv6 bleibt an"; exit 0; }
printf 'net.ipv6.conf.all.disable_ipv6=1\nnet.ipv6.conf.default.disable_ipv6=1\nnet.ipv6.conf.lo.disable_ipv6=1\n' > "$CONF" \
  && sysctl -q -p "$CONF" >/dev/null 2>&1
grep -q '^precedence ::ffff:0:0/96 *100' "$R/etc/gai.conf" 2>/dev/null || echo 'precedence ::ffff:0:0/96 100' >> "$R/etc/gai.conf"
if [[ "$(cat "$FLAG" 2>/dev/null)" == "1" ]]; then echo "✓ Netz: nur IPv4 (IPv6 abgeschaltet, /etc/sysctl.d/90-cmx-ipv4-only.conf)"
else echo "! Netz: IPv6 liess sich nicht abschalten"; fi
exit 0
