#!/bin/sh
# CMX One – Zielserver für 7.4 Host-Sicherheit vorbereiten (als root ausführen, wiederholbar).
#   sh setup-host.sh <ssh-benutzer> [--docker]
# Legt das CMX-Layout an (/etc/caddy/cmx, GeoIP-Datenbank, Coraza-Protokolle), erlaubt dem SSH-Benutzer genau die
# lesenden sudo-Befehle des Sicherheitsstatus und richtet die monatliche GeoIP-Aktualisierung (DB-IP Lite, CC BY 4.0)
# ein. --docker gibt dem Benutzer Docker-Rechte für die Host-Reparatur (Docker-Gruppe = faktisch root!).
# Caddy selbst (mit Coraza und MaxMind-Geolocation) installieren Sie vorher, siehe README.md.
set -eu
user="${1:?SSH-Benutzer angeben}"
id "$user" >/dev/null 2>&1 || { echo "Benutzer $user fehlt" >&2; exit 1; }
[ "$(id -u)" = 0 ] || { echo "Bitte als root ausführen" >&2; exit 1; }
group=caddy
getent group "$group" >/dev/null 2>&1 || group="$(id -gn "$user")"

# Layout: Snippets je Domain und Websites (Modul „Websites“) schreibt der SSH-Benutzer; Caddy liest sie
install -d -m 2775 -o "$user" -g "$group" /etc/caddy/cmx /etc/caddy/cmx/geoip /etc/caddy/cmx/sites /srv/cmx-sites
# Websites mit Server laufen als rootless Podman-Dienste des SSH-Benutzers (Quadlet) – auch ohne Anmeldung
command -v loginctl >/dev/null 2>&1 && loginctl enable-linger "$user" || true
install -d -m 2770 -o caddy -g "$group" /var/log/caddy 2>/dev/null || install -d -m 2770 /var/log/caddy
getent group caddy >/dev/null 2>&1 && usermod -a -G caddy "$user"

# absoluter Programmpfad (sudoers verlangt ihn; „command -v“ liefert für Builtins wie true keinen Pfad)
bin() {
  for d in /usr/local/bin /usr/bin /bin /usr/sbin /sbin; do
    if [ -x "$d/$1" ]; then echo "$d/$1"; return; fi
  done
  echo "/usr/bin/$1"
}

# eng begrenzte sudo-Regeln (nur lesend)
tmp="$(mktemp)"
{
  echo "# CMX One – lesender Sicherheitsstatus (deploy/host-security/setup-host.sh)"
  for c in "$(bin cscli) decisions list -o json" \
           "$(bin cscli) bouncers list -o json" \
           "$(bin ufw) status" \
           "$(bin nft) list tables" \
           "$(bin cat) /var/ossec/var/run/wazuh-agentd.state" \
           "$(bin cat) /var/ossec/etc/ossec.conf" \
           "$(bin true)"; do
    echo "$user ALL=(root) NOPASSWD: $c"
  done
} > "$tmp"
visudo -cf "$tmp" >/dev/null
install -m 0440 "$tmp" /etc/sudoers.d/cmx-one
rm -f "$tmp"

# GeoIP-Datenbank monatlich (DB-IP Lite Country, ohne Lizenzschlüssel)
cat > /etc/cron.monthly/cmx-geoip <<'CRON'
#!/bin/sh
set -eu
m="$(date -u +%Y-%m)"
t="$(mktemp)"
curl -fsSL "https://download.db-ip.com/free/dbip-country-lite-$m.mmdb.gz" | gunzip > "$t"
# nur eine gültige MaxMind-DB übernehmen: eine beschädigte Datei würde in Caddy jede Anfrage sperren
[ -s "$t" ] && tail -c 131072 "$t" | LC_ALL=C grep -a -q 'MaxMind\.com' && install -m 0644 "$t" /etc/caddy/cmx/geoip/country.mmdb
rm -f "$t"
command -v caddy >/dev/null && caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null 2>&1 || true
CRON
chmod 0755 /etc/cron.monthly/cmx-geoip
[ -s /etc/caddy/cmx/geoip/country.mmdb ] || /etc/cron.monthly/cmx-geoip || echo "Hinweis: GeoIP-Datenbank noch nicht geladen (Netz?)."

if [ "${2:-}" = "--docker" ]; then
  usermod -a -G docker "$user"
  echo "WARNUNG: $user ist jetzt in der Gruppe docker (faktisch root) – nur für die Host-Reparatur."
fi
echo "Fertig. Im Caddyfile „import /etc/caddy/cmx/sites/*.caddy“ ergänzen (Websites); in jeder übrigen Site „import /etc/caddy/cmx/<domain>.caddy“ (siehe README.md)."
