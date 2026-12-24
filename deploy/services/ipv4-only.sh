#!/usr/bin/env bash
# CMX-Server arbeiten nur mit IPv4 (Entscheid des Inhabers, 16.12.2026): Abbilder und Zertifikate nie über abbrechende
# IPv6-Verbindungen laden. Läuft bei der Einrichtung (services/setup.sh), bei jedem cmx.sh update und alle 5 Minuten mit
# cmx.sh update-watch: Der allgemeine Schalter (conf/all) genügt nicht. Steht in der Netzwerkeinstellung des Anbieters eine
# feste IPv6-Adresse, ist IPv6 nach einem Neustart am Netzwerkanschluss wieder an, obwohl conf/all auf 1 steht (blumio,
# 24.12.2026: Update auf 1.0.61 beim Laden abgebrochen). Geprüft wird darum jeder Anschluss mit einer Standardroute.
# Wiederholbar, startet nichts neu. Ohne IPv4-Standardroute bleibt IPv6 an, sonst wäre der Server vom Netz.
# CMX_NET_ROOT: anderes Wurzelverzeichnis (nur Tests).
set -uo pipefail
R="${CMX_NET_ROOT:-}"
P="$R/proc/sys/net/ipv6/conf"
CONF="$R/etc/sysctl.d/90-cmx-ipv4-only.conf"
[[ -n "$R" || ( "$(uname -s)" == "Linux" && $EUID -eq 0 ) ]] || exit 0
devs() { ip "$1" route show default 2>/dev/null | sed -n 's/.* dev \([^ ]*\).*/\1/p'; }
uplinks="$( { devs -4; devs -6; } | sort -u)"
# Noch eingeschaltet? (kein Eintrag = Kernel ohne IPv6)
open_ifs() { local i; for i in all $uplinks; do [[ "$(cat "$P/$i/disable_ipv6" 2>/dev/null || echo 1)" == "1" ]] || echo "$i"; done; }
[[ -n "$(open_ifs)" ]] || { echo "✓ Netz: nur IPv4"; exit 0; }
[[ -n "$(devs -4)" ]] || { echo "! Netz: keine IPv4-Verbindung gefunden, IPv6 bleibt an"; exit 0; }
printf 'net.ipv6.conf.all.disable_ipv6=1\nnet.ipv6.conf.default.disable_ipv6=1\nnet.ipv6.conf.lo.disable_ipv6=1\n' > "$CONF" \
  && sysctl -q -p "$CONF" >/dev/null 2>&1
for i in $(open_ifs); do { echo 1 > "$P/$i/disable_ipv6"; } 2>/dev/null; done
grep -q '^precedence ::ffff:0:0/96 *100' "$R/etc/gai.conf" 2>/dev/null || echo 'precedence ::ffff:0:0/96 100' >> "$R/etc/gai.conf"
rest="$(open_ifs | tr '\n' ' ')"
if [[ -z "$rest" ]]; then echo "✓ Netz: nur IPv4 (IPv6 abgeschaltet)"
else echo "! Netz: IPv6 liess sich nicht abschalten (${rest% })"; fi
exit 0
