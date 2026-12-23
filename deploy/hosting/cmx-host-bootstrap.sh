#!/usr/bin/env bash
# CMX One – Hosting-Server vorbereiten (Astro und WordPress nebeneinander, Entscheid 16.12.2026).
# Läuft AUF DEM VPS als root (über sudo), gestartet von CMX über das Termix-Plugin. Idempotent: jeder Schritt prüft
# zuerst, ob er schon erledigt ist; ein Abbruch mitten im Lauf wird durch einen neuen Lauf fertig gemacht.
#
# Ausgabe: eine JSON-Zeile je Zustandswechsel {"step","state":"running|ok|fail|warn","msg"}; CMX zeigt sie live an.
#
# Aufruf:
#   cmx-host-bootstrap.sh --name "<Domain · Typ>" --hostname <fqdn> [--monitor-env <datei>]   Grundeinrichtung
#   cmx-host-bootstrap.sh --harden                                                           sshd härten (nur nach
#                                                                                            bestandenem Aussperr-Test)
#   cmx-host-bootstrap.sh --state                                                            nur state.json ausgeben
set -uo pipefail
export DEBIAN_FRONTEND=noninteractive LC_ALL=C

BOOTSTRAP_VERSION="1.2.3"
CMX=/srv/cmx
ADMIN_USER=cloudmeister
# Zentral festgelegte Versionen (nur hier ändern)
CADDY_IMAGE="caddy:2.11.9-alpine"
CADDY_BUILDER="caddy:2.11.9-builder"
# Caddy mit Coraza (OWASP CRS) und MaxMind-Geolocation, lokal gebaut wie das Abbild des CMX-Servers (deploy/Dockerfile).
# Module fest: coraza-caddy 2.7.1 verlangt Caddy ≥ 2.11.9. Bei einer Änderung den Tag erhöhen (sonst kein Neubau).
CADDY_MODULES="github.com/corazawaf/coraza-caddy/v2@v2.7.1 github.com/porech/caddy-maxmind-geolocation@v1.0.3"
CADDY_WAF_IMAGE="cmx/caddy:2.11.9-waf1"
BESZEL_AGENT_IMAGE="henrygd/beszel-agent:0.21.2"
MARIADB_IMAGE="mariadb:11.4"
WP_VERSION="6.8"
PHP_VERSION="8.3"
WP_CLI_VERSION="2.12.0"
# NetBird-Client = Version des NetBird-Servers von CMX (deploy/services/vpn/compose.yaml, CMX_NETBIRD_IMAGE)
NETBIRD_VERSION="0.85.2"

NAME="" HOSTNAME_FQDN="" MODE=setup MONITOR_ENV=""
while [ $# -gt 0 ]; do
  case "$1" in
    --name) NAME="${2:-}"; shift 2 ;;
    --hostname) HOSTNAME_FQDN="${2:-}"; shift 2 ;;
    --monitor-env) MONITOR_ENV="${2:-}"; shift 2 ;;
    --harden) MODE=harden; shift ;;
    --state) MODE=state; shift ;;
    *) echo "Unbekannte Option: $1" >&2; exit 2 ;;
  esac
done

json_escape() { local s=${1//\\/\\\\}; s=${s//\"/\\\"}; s=${s//$'\n'/ }; s=${s//$'\t'/ }; s=${s//$'\r'/}; printf '%s' "$s"; }
emit() { printf '{"step":"%s","state":"%s","msg":"%s"}\n' "$1" "$2" "$(json_escape "${3:-}")"; }
FAILED=0
# step <id> <Text> <funktion>: läuft, ok oder fail; nach einem Fehler bricht der Lauf ab (Neustart setzt fort).
# Beginnt die Ausgabe einer erfolgreichen Funktion mit „WARN:“, wird der Schritt gelb (warn) und der Lauf geht weiter.
step() {
  local id=$1 text=$2 fn=$3 out
  emit "$id" running "$text"
  if out=$("$fn" 2>&1); then
    case "$out" in WARN:*) emit "$id" warn "${out#WARN:}" ;; *) emit "$id" ok "${out:-$text}" ;; esac
  else
    emit "$id" fail "$(printf '%s' "$out" | tail -n 3)"
    FAILED=1
    finish
  fi
}
warn() { emit "$1" warn "$2"; }

[ "$(id -u)" -eq 0 ] || { emit preflight fail "Muss als root laufen (sudo)."; exit 1; }
mkdir -p "$CMX"
# nur ein Lauf gleichzeitig
exec 9>"$CMX/.bootstrap.lock"
flock -n 9 || { emit preflight fail "Es läuft bereits eine Vorbereitung."; exit 1; }

# NetBird-IP dieses Servers (Schnittstelle wt0), leer ohne NetBird
nb_ip() { ip -o -4 addr show dev wt0 2>/dev/null | awk '{print $4}' | cut -d/ -f1 | grep -E '^100\.(6[4-9]|[7-9][0-9]|1[01][0-9]|12[0-7])\.' | head -1; }

# ---------------------------------------------------------------------------------------------------- state.json
write_state() {
  local os caps proxy runtime instances vpn
  os=$(. /etc/os-release && printf '%s %s' "$ID" "$VERSION_ID")
  caps='"astro","wordpress"'
  command -v docker >/dev/null 2>&1 || caps=''
  proxy=$(docker inspect -f '{{.State.Status}}' cmx-caddy 2>/dev/null || echo missing)
  runtime=$(docker version --format '{{.Server.Version}}' 2>/dev/null || echo missing)
  instances=$(find "$CMX/astro" "$CMX/wordpress" -mindepth 1 -maxdepth 1 -type d 2>/dev/null \
    | while read -r d; do printf '{"domain":"%s","type":"%s"},' "$(basename "$d")" "$(basename "$(dirname "$d")")"; done)
  vpn=$(nb_ip)
  local tmp; tmp=$(mktemp "$CMX/.state.XXXX")
  printf '{"bootstrap_version":"%s","os":"%s","capabilities":[%s],"proxy":"%s","runtime":{"engine":"docker","version":"%s"},"instances":[%s],"vpn_ip":"%s","ssh_vpn_only":%s,"updated_at":"%s"}\n' \
    "$BOOTSTRAP_VERSION" "$os" "$caps" "$proxy" "$runtime" "${instances%,}" "$vpn" "$([ -e "$CMX/netbird/ssh-vpn-only" ] && echo true || echo false)" "$(date -u +%FT%TZ)" >"$tmp"
  chmod 644 "$tmp"; mv -f "$tmp" "$CMX/state.json"
}

finish() {
  [ -d "$CMX" ] && write_state 2>/dev/null
  if [ "$FAILED" -eq 0 ]; then emit done ok "Fertig"; exit 0; fi
  exit 1
}

if [ "$MODE" = state ]; then write_state; cat "$CMX/state.json"; exit 0; fi

# ---------------------------------------------------------------------------------------------------- Härtung
if [ "$MODE" = harden ]; then
  s_harden() {
    # Voraussetzung (von CMX geprüft): zweite Verbindung als cloudmeister mit Key und sudo hat geklappt.
    # Doppelte Sicherung hier: cloudmeister braucht einen Schlüssel, sonst nicht härten.
    [ -s "/home/$ADMIN_USER/.ssh/authorized_keys" ] || { echo "Kein Schlüssel für $ADMIN_USER – Kennwort-Login bleibt aktiv."; return 1; }
    local f=/etc/ssh/sshd_config.d/10-cmx.conf
    printf '%s\n' '# CMX One – von cmx-host-bootstrap.sh verwaltet' 'PasswordAuthentication no' 'KbdInteractiveAuthentication no' \
      'PermitRootLogin no' 'PubkeyAuthentication yes' "AllowUsers $ADMIN_USER" 'X11Forwarding no' 'MaxAuthTries 4' >"$f.new"
    chmod 644 "$f.new"
    # Cloud-Images setzen PasswordAuthentication oft in 50-cloud-init.conf; spätere Dateien verlieren, 10- gewinnt.
    mv -f "$f.new" "$f"
    sshd -t || { rm -f "$f"; echo "sshd-Konfiguration ungültig, zurückgesetzt."; return 1; }
    systemctl reload ssh 2>/dev/null || systemctl reload sshd
    echo "Kennwort- und Root-Login abgeschaltet."
  }
  step ssh_harden "SSH härten" s_harden
  # NetBird (20.12.2026): SSH nur noch über NetBird und die Notzugang-IPs, aber nur, wenn CMX schon über NetBird
  # verbunden ist (sonst würde CMX sich aussperren). Aufheben: Datei $CMX/netbird/ssh-vpn-only löschen, ufw allow 22/tcp.
  s_sshvpn() {
    local ip allow a n=0
    ip=$(nb_ip)
    [ -n "$ip" ] || { echo "WARN:SSH bleibt öffentlich: NetBird ist auf diesem Server nicht verbunden."; return 0; }
    if ! ss -Htn state established '( sport = :22 )' 2>/dev/null | awk '{print $3}' | grep -q "^$ip:22$"; then
      echo "WARN:SSH bleibt öffentlich: CMX ist noch nicht über NetBird verbunden."; return 0
    fi
    ufw allow in on wt0 to any port 22 proto tcp comment 'cmx-vpn' >/dev/null
    allow=$(cat "$CMX/netbird/ssh-allow" 2>/dev/null || true)
    # frühere Notzugang-Regeln entfernen, dann die aktuellen setzen
    while n=$(ufw status numbered | grep 'cmx-vpn-notzugang' | head -1 | sed -E 's/^\[ *([0-9]+)\].*/\1/') && [ -n "$n" ]; do
      ufw --force delete "$n" >/dev/null || break
    done
    n=0
    for a in $allow; do ufw allow from "$a" to any port 22 proto tcp comment 'cmx-vpn-notzugang' >/dev/null && n=$((n + 1)); done
    mkdir -p "$CMX/netbird"; : >"$CMX/netbird/ssh-vpn-only"
    ufw delete allow 22/tcp >/dev/null 2>&1 || true
    echo "SSH nur noch über NetBird ($ip)$([ $n -gt 0 ] && echo " und $n Notzugang-Adresse(n)")."
  }
  step ssh_vpn "SSH nur über NetBird" s_sshvpn
  write_state
  finish
fi

[ -n "$NAME" ] && [ -n "$HOSTNAME_FQDN" ] || { emit preflight fail "--name und --hostname fehlen."; exit 2; }
case "$HOSTNAME_FQDN" in *[!a-z0-9.-]*|"") emit preflight fail "Ungültiger Hostname."; exit 2 ;; esac

# ---------------------------------------------------------------------------------------------------- Vorprüfung
s_os() {
  . /etc/os-release
  case "$ID:$VERSION_ID" in
    ubuntu:24.04) echo "Ubuntu 24.04" ;;
    debian:12) echo "Debian 12 (Fallback)" ;;
    *) echo "Nicht unterstützt: $PRETTY_NAME. Nur Ubuntu 24.04 oder Debian 12."; return 1 ;;
  esac
}
step os "Betriebssystem prüfen" s_os

s_resources() {
  local cpu mem disk notes=""
  cpu=$(nproc); mem=$(awk '/MemTotal/{printf "%d", $2/1024/1024+0.5}' /proc/meminfo); disk=$(df -BG --output=size / | tail -1 | tr -dc 0-9)
  [ "$cpu" -lt 2 ] && notes+="nur $cpu vCPU; "
  [ "$mem" -lt 4 ] && notes+="nur $mem GB RAM; "
  [ "$disk" -lt 40 ] && notes+="nur $disk GB Disk; "
  for p in 80 443; do
    ss -Hltn "sport = :$p" | grep -q . && ! docker ps --format '{{.Names}}' 2>/dev/null | grep -qx cmx-caddy && notes+="Port $p belegt; "
  done
  if [ -n "$notes" ]; then echo "WARN:$notes"; else echo "$cpu vCPU, $mem GB RAM, $disk GB Disk"; fi
}
emit resources running "Ressourcen prüfen"
res=$(s_resources 2>&1)
case "$res" in WARN:*) warn resources "Warnung: ${res#WARN:}" ;; *) emit resources ok "$res" ;; esac

# ---------------------------------------------------------------------------------------------------- Zugang
s_user() {
  id "$ADMIN_USER" >/dev/null 2>&1 || useradd -m -s /bin/bash "$ADMIN_USER"
  usermod -aG sudo "$ADMIN_USER"
  printf '%s ALL=(ALL) NOPASSWD:ALL\n' "$ADMIN_USER" >/etc/sudoers.d/90-cmx-"$ADMIN_USER".new
  chmod 440 /etc/sudoers.d/90-cmx-"$ADMIN_USER".new
  visudo -cf /etc/sudoers.d/90-cmx-"$ADMIN_USER".new >/dev/null && mv -f /etc/sudoers.d/90-cmx-"$ADMIN_USER".new /etc/sudoers.d/90-cmx-"$ADMIN_USER"
  echo "Benutzer $ADMIN_USER mit sudo"
}
step user "Benutzer $ADMIN_USER" s_user

s_packages() {
  apt-get update -qq
  apt-get install -y -qq ca-certificates curl gnupg ufw unattended-upgrades jq zstd tar cron dnsutils openssl >/dev/null
  echo "Grundpakete installiert"
}
step packages "Pakete installieren" s_packages

# Nur IPv4 (Entscheid des Inhabers): IPv6 ganz aus, sonst brechen z. B. Image-Downloads über IPv6 ab.
# Resolver: 9.9.9.9, Ausweich 1.1.1.1 (systemd-resolved). Vor den Docker-Schritten, damit alle Downloads IPv4 nehmen.
s_network() {
  printf 'net.ipv6.conf.all.disable_ipv6 = 1\nnet.ipv6.conf.default.disable_ipv6 = 1\nnet.ipv6.conf.lo.disable_ipv6 = 1\n' >/etc/sysctl.d/90-cmx-ipv4-only.conf
  sysctl -q --system >/dev/null 2>&1 || sysctl -q -p /etc/sysctl.d/90-cmx-ipv4-only.conf >/dev/null
  grep -q '^precedence ::ffff:0:0/96' /etc/gai.conf 2>/dev/null || echo 'precedence ::ffff:0:0/96  100' >>/etc/gai.conf
  if systemctl is-active -q systemd-resolved 2>/dev/null; then
    install -d -m 755 /etc/systemd/resolved.conf.d
    printf '[Resolve]\nDNS=9.9.9.9\nFallbackDNS=1.1.1.1\n' >/etc/systemd/resolved.conf.d/90-cmx.conf
    systemctl restart systemd-resolved
    resolvectl flush-caches 2>/dev/null || true
    echo "Nur IPv4, Resolver 9.9.9.9 (Ausweich 1.1.1.1)"
  else
    echo "Nur IPv4 (systemd-resolved läuft nicht, Resolver unverändert)"
  fi
}
step network "Netzwerk: nur IPv4, Resolver" s_network

s_updates() {
  # nur Sicherheitsupdates automatisch
  cat >/etc/apt/apt.conf.d/52cmx-unattended <<'EOF'
Unattended-Upgrade::Allowed-Origins { "${distro_id}:${distro_codename}-security"; "${distro_id}ESMApps:${distro_codename}-apps-security"; "${distro_id}ESM:${distro_codename}-infra-security"; };
Unattended-Upgrade::Origins-Pattern { "origin=Debian,codename=${distro_codename}-security,label=Debian-Security"; };
Unattended-Upgrade::Automatic-Reboot "false";
EOF
  printf 'APT::Periodic::Update-Package-Lists "1";\nAPT::Periodic::Unattended-Upgrade "1";\n' >/etc/apt/apt.conf.d/20auto-upgrades
  systemctl enable --now unattended-upgrades >/dev/null 2>&1
  echo "Nur Sicherheitsupdates automatisch"
}
step updates "Automatische Sicherheitsupdates" s_updates

s_firewall() {
  ufw default deny incoming >/dev/null; ufw default allow outgoing >/dev/null
  for p in 80/tcp 443/tcp 443/udp; do ufw allow "$p" >/dev/null; done
  # SSH: öffentlich bis zur Härtung; danach nur über NetBird (und Notzugang), siehe --harden
  if [ -e "$CMX/netbird/ssh-vpn-only" ]; then ufw allow in on wt0 to any port 22 proto tcp comment 'cmx-vpn' >/dev/null; else ufw allow 22/tcp >/dev/null; fi
  ufw --force enable >/dev/null
  if [ -e "$CMX/netbird/ssh-vpn-only" ]; then echo "ufw: 80, 443; SSH nur über NetBird"; else echo "ufw: nur 22, 80, 443"; fi
}
step firewall "Firewall" s_firewall

# ---------------------------------------------------------------------------------------------------- Grundeinrichtung
s_basics() {
  timedatectl set-timezone Europe/Zurich
  [ "$(hostname -f 2>/dev/null)" = "$HOSTNAME_FQDN" ] || hostnamectl set-hostname "$HOSTNAME_FQDN"
  grep -q "[[:space:]]$HOSTNAME_FQDN\$" /etc/hosts || printf '127.0.1.1 %s %s\n' "$HOSTNAME_FQDN" "${HOSTNAME_FQDN%%.*}" >>/etc/hosts
  echo "Europe/Zurich, Hostname $HOSTNAME_FQDN"
}
step basics "Zeitzone und Hostname" s_basics

s_swap() {
  if [ -n "$(swapon --noheadings 2>/dev/null)" ]; then echo "Swap vorhanden"; return 0; fi
  [ -f /swapfile ] || { fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile >/dev/null; }
  swapon /swapfile
  grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >>/etc/fstab
  echo "Swap 2 GB angelegt"
}
step swap "Swap" s_swap

s_docker() {
  if ! command -v docker >/dev/null 2>&1; then
    . /etc/os-release
    install -m 0755 -d /etc/apt/keyrings
    curl -fsSL "https://download.docker.com/linux/$ID/gpg" -o /etc/apt/keyrings/docker.asc
    chmod a+r /etc/apt/keyrings/docker.asc
    echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/$ID $VERSION_CODENAME stable" >/etc/apt/sources.list.d/docker.list
    apt-get update -qq
    apt-get install -y -qq docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin >/dev/null
  fi
  systemctl enable --now docker >/dev/null 2>&1
  docker compose version >/dev/null
  # Podman später möglich: CMX spricht nur über cmx-instance und Compose-Dateien; die Laufzeit steht in state.json.
  echo "Docker $(docker version --format '{{.Server.Version}}') mit Compose"
}
step docker "Docker mit Compose" s_docker

# ---------------------------------------------------------------------------------------------------- Verzeichnisse
s_dirs() {
  install -d -m 755 "$CMX" "$CMX/proxy" "$CMX/proxy/sites" "$CMX/astro" "$CMX/wordpress" "$CMX/bin" "$CMX/images"
  install -d -m 700 "$CMX/db" "$CMX/backups"
  echo "/srv/cmx angelegt"
}
step dirs "Verzeichnisse" s_dirs

s_helpers() {
  # cmx-instance, Backup-Skript und DNS-Prüfung liegen neben diesem Skript (von CMX übertragen)
  local here; here=$(dirname "$(readlink -f "$0")")
  for f in cmx-instance cmx-backup cmx-dns-check cmx-wp; do
    [ -f "$here/$f" ] || { echo "$f fehlt neben dem Bootstrap-Skript."; return 1; }
    cmp -s "$here/$f" "$CMX/bin/$f" 2>/dev/null || install -m 750 "$here/$f" "$CMX/bin/$f"
  done
  printf 'CADDY_IMAGE=%s\nMARIADB_IMAGE=%s\nWP_VERSION=%s\nPHP_VERSION=%s\nWP_CLI_VERSION=%s\nCMX_DNS_SETTLE=%s\nCMX_ACME_STAGING_ONLY=%s\n' "$CADDY_IMAGE" "$MARIADB_IMAGE" "$WP_VERSION" "$PHP_VERSION" "$WP_CLI_VERSION" "${CMX_DNS_SETTLE:-60}" "${CMX_ACME_STAGING_ONLY:-0}" >"$CMX/bin/versions.env"
  ln -sf "$CMX/bin/cmx-instance" /usr/local/bin/cmx-instance
  ln -sf "$CMX/bin/cmx-dns-check" /usr/local/bin/cmx-dns-check
  echo "cmx-instance installiert"
}
step helpers "Hilfsbefehle" s_helpers

# ---------------------------------------------------------------------------------------------------- Netze, Caddy
s_networks() {
  docker network inspect cmx-proxy >/dev/null 2>&1 || docker network create cmx-proxy >/dev/null
  docker network inspect cmx-db >/dev/null 2>&1 || docker network create --internal cmx-db >/dev/null
  echo "Netze cmx-proxy und cmx-db (intern)"
}
step networks "Docker-Netze" s_networks

# WAF und GeoBlocking (20.12.2026, wie auf dem CMX-Server): dasselbe Layout wie deploy/host-security – Snippets je Domain
# in /etc/caddy/cmx/<domain>.caddy (cloudmeister darf schreiben, CMX wendet Richtlinien per Termix an), GeoIP-Datenbank
# /etc/caddy/cmx/geoip/country.mmdb (DB-IP Lite, monatlich), Protokolle in /var/log/caddy (Zugriff für CrowdSec,
# Coraza je Domain). Caddy im Container sieht beides unter demselben Pfad.
s_geoip() {
  install -d -m 2775 -o "$ADMIN_USER" -g "$ADMIN_USER" /etc/caddy/cmx /etc/caddy/cmx/geoip
  install -d -m 2750 -o root -g "$ADMIN_USER" /var/log/caddy
  [ -e /var/log/caddy/access.log ] || install -m 640 -o root -g "$ADMIN_USER" /dev/null /var/log/caddy/access.log
  # Coraza-Protokolle je Domain wachsen sonst ohne Ende (das Zugriffsprotokoll rollt Caddy selbst)
  printf '/var/log/caddy/cmx-coraza-*.log {\n\tweekly\n\trotate 4\n\tcompress\n\tmissingok\n\tnotifempty\n\tcopytruncate\n}\n' >/etc/logrotate.d/cmx-coraza
  cat >/etc/cron.monthly/cmx-geoip <<'CRON'
#!/bin/sh
# CMX One – GeoIP-Datenbank (DB-IP Lite Country, CC BY 4.0) monatlich; von cmx-host-bootstrap.sh verwaltet
set -u
db=/etc/caddy/cmx/geoip/country.mmdb
t="$(mktemp)"
for m in "$(date -u +%Y-%m)" "$(date -u -d "$(date -u +%Y-%m-01) -1 day" +%Y-%m)"; do
  curl -fsSL --max-time 300 "https://download.db-ip.com/free/dbip-country-lite-$m.mmdb.gz" 2>/dev/null | gunzip >"$t" 2>/dev/null || continue
  # nur eine gültige MaxMind-DB übernehmen: eine beschädigte Datei würde in Caddy jede Anfrage sperren
  if [ -s "$t" ] && tail -c 131072 "$t" | LC_ALL=C grep -a -q 'MaxMind\.com'; then
    install -m 0644 "$t" "$db"
    docker exec cmx-caddy caddy reload --config /etc/caddy/Caddyfile >/dev/null 2>&1 || true
    break
  fi
done
rm -f "$t"
CRON
  chmod 0755 /etc/cron.monthly/cmx-geoip
  local db=/etc/caddy/cmx/geoip/country.mmdb
  [ -s "$db" ] || /etc/cron.monthly/cmx-geoip
  if [ -s "$db" ] && tail -c 131072 "$db" | LC_ALL=C grep -a -q 'MaxMind\.com'; then
    echo "GeoIP-Datenbank vom $(date -r "$db" +%d.%m.%Y), monatlich aktualisiert"
  else
    echo "WARN:GeoIP-Datenbank nicht geladen (download.db-ip.com). GeoBlocking geht erst nach „Erneut vorbereiten“."
  fi
}
step geoip "GeoIP und WAF-Layout" s_geoip

s_caddyimage() {
  if docker image inspect "$CADDY_WAF_IMAGE" >/dev/null 2>&1; then echo "Image $CADDY_WAF_IMAGE vorhanden"; return 0; fi
  mkdir -p "$CMX/images/caddy"
  cat >"$CMX/images/caddy/Dockerfile" <<EOF
FROM $CADDY_BUILDER AS build
RUN xcaddy build $(printf -- "--with %s " $CADDY_MODULES)
FROM $CADDY_IMAGE
COPY --from=build /usr/bin/caddy /usr/bin/caddy
EOF
  docker build -q -t "$CADDY_WAF_IMAGE" "$CMX/images/caddy" >/dev/null || { echo "Caddy-Image liess sich nicht bauen."; return 1; }
  local mods; mods=$(docker run --rm "$CADDY_WAF_IMAGE" caddy list-modules 2>/dev/null)
  grep -qx 'http.handlers.waf' <<<"$mods" && grep -qx 'http.matchers.maxmind_geolocation' <<<"$mods" \
    || { docker image rm "$CADDY_WAF_IMAGE" >/dev/null 2>&1; echo "Coraza oder GeoIP fehlt im gebauten Image."; return 1; }
  echo "Image $CADDY_WAF_IMAGE gebaut (Coraza, GeoIP)"
}
step caddyimage "Caddy mit WAF und GeoIP bauen (einige Minuten)" s_caddyimage

s_caddy() {
  local P="$CMX/proxy" bak="$CMX/proxy/.vor-waf.tar" out n
  # Stand vor dem Umbau sichern: lehnt Caddy die neue Konfiguration ab, bleibt alles wie vorher
  tar -C "$P" -cf "$bak" Caddyfile compose.yaml sites 2>/dev/null || tar -C "$P" -cf "$bak" sites
  cat >"$P/Caddyfile.new" <<'EOF'
# CMX One – von cmx-host-bootstrap.sh verwaltet. Sites: /srv/cmx/proxy/sites/*.caddy (von cmx-instance erzeugt)
{
	admin localhost:2019
	# Web-Firewall vor allen anderen Handlern (Coraza mit OWASP CRS, je Site in /etc/caddy/cmx/<domain>.caddy)
	order coraza_waf first
	servers {
		protocols h1 h2 h3
	}
}
(cmx_headers) {
	header {
		Strict-Transport-Security "max-age=31536000; includeSubDomains"
		X-Content-Type-Options "nosniff"
		X-Frame-Options "SAMEORIGIN"
		Referrer-Policy "strict-origin-when-cross-origin"
		Permissions-Policy "camera=(), microphone=(), geolocation=()"
		-Server
	}
	# Zugriffsprotokoll für CrowdSec (Sperren in der Firewall des Servers)
	log {
		output file /var/log/caddy/access.log {
			roll_size 50MiB
			roll_keep 5
			mode 0640
		}
		format json
	}
}
import /etc/caddy/sites/*.caddy
EOF
  mv -f "$P/Caddyfile.new" "$P/Caddyfile"
  cat >"$P/compose.yaml" <<EOF
# CMX One – Caddy ist der einzige von aussen erreichbare Dienst (mit Coraza/WAF und GeoIP)
services:
  caddy:
    image: $CADDY_WAF_IMAGE
    pull_policy: never
    container_name: cmx-caddy
    restart: unless-stopped
    ports: ["80:80", "443:443", "443:443/udp"]
    volumes:
      - ./Caddyfile:/etc/caddy/Caddyfile:ro
      - ./sites:/etc/caddy/sites:ro
      - /etc/caddy/cmx:/etc/caddy/cmx:ro
      - /var/log/caddy:/var/log/caddy
      - /srv/cmx/astro:/srv/astro:ro
      - /srv/cmx/wordpress:/srv/wordpress:ro
      - caddy_data:/data
      - caddy_config:/config
    networks: [cmx-proxy]
networks:
  cmx-proxy: { external: true }
volumes:
  caddy_data: {}
  caddy_config: {}
EOF
  # bestehende Websites: WAF-Snippet (Vorgabe Erkennungsmodus) anlegen und in jeder Site einbinden
  out=$("$CMX/bin/cmx-instance" waf-init 2>&1) || { tar -C "$P" -xf "$bak"; echo "WAF-Einbindung fehlgeschlagen: ${out##*error\":\"}"; return 1; }
  n=$(jq -r '.sites // 0' <<<"$out" 2>/dev/null)
  # neue Konfiguration mit dem neuen Image prüfen, bevor der laufende Caddy ersetzt wird
  if ! out=$(docker run --rm --network none -v "$P/Caddyfile:/etc/caddy/Caddyfile:ro" -v "$P/sites:/etc/caddy/sites:ro" \
      -v /etc/caddy/cmx:/etc/caddy/cmx:ro -v /var/log/caddy:/var/log/caddy -v /srv/cmx/astro:/srv/astro:ro -v /srv/cmx/wordpress:/srv/wordpress:ro \
      "$CADDY_WAF_IMAGE" caddy validate --config /etc/caddy/Caddyfile 2>&1); then
    tar -C "$P" -xf "$bak"
    echo "Caddy lehnt die neue Konfiguration ab – vorherige bleibt aktiv: $(printf '%s' "$out" | grep -iE 'error|Error' | tail -n 1)"
    return 1
  fi
  docker compose -f "$P/compose.yaml" -p cmx-proxy up -d --quiet-pull >/dev/null || { tar -C "$P" -xf "$bak"; docker compose -f "$P/compose.yaml" -p cmx-proxy up -d >/dev/null 2>&1; echo "Caddy startet nicht."; return 1; }
  # Reload ohne Unterbruch (Container lief schon mit diesem Image)
  docker exec cmx-caddy caddy reload --config /etc/caddy/Caddyfile >/dev/null 2>&1 || true
  # WordPress-Container wieder mit Caddy verbinden (neuer Container hat nur cmx-proxy)
  docker network ls --format '{{.Name}}' | grep -E '^cmx-wp-' | while read -r net; do docker network connect "$net" cmx-caddy 2>/dev/null || true; done
  rm -f "$bak"
  echo "Caddy läuft (HTTPS automatisch, WAF im Erkennungsmodus für ${n:-0} Websites)"
}
step caddy "Caddy mit WAF" s_caddy

# CrowdSec statt fail2ban (20.12.2026, wie der CMX-Server): Linux, SSH, Caddy und WordPress erkennen, Sperren in der
# Firewall (Kette INPUT für SSH und DOCKER-USER, weil Docker veröffentlichte Ports an INPUT vorbei leitet)
s_crowdsec() {
  if ! dpkg -s crowdsec >/dev/null 2>&1; then
    curl -fsSL https://install.crowdsec.net | sh >/dev/null 2>&1 || { echo "Paketquelle von CrowdSec nicht eingerichtet."; return 1; }
    apt-get update -qq && apt-get install -y -qq crowdsec >/dev/null || { echo "CrowdSec nicht installiert."; return 1; }
  fi
  dpkg -s crowdsec-firewall-bouncer-iptables >/dev/null 2>&1 || apt-get install -y -qq crowdsec-firewall-bouncer-iptables >/dev/null \
    || { echo "Firewall-Bouncer nicht installiert."; return 1; }
  cscli hub update >/dev/null 2>&1 || true
  cscli collections install crowdsecurity/linux crowdsecurity/sshd crowdsecurity/caddy crowdsecurity/wordpress >/dev/null 2>&1 || true
  mkdir -p /etc/crowdsec/acquis.d
  printf 'filenames:\n  - /var/log/caddy/access.log\nlabels:\n  type: caddy\n' >/etc/crowdsec/acquis.d/cmx-caddy.yaml
  local f=/etc/crowdsec/bouncers/crowdsec-firewall-bouncer.yaml
  # DOCKER-USER immer als „  - DOCKER-USER“ unter iptables_chains (1.0.39 schrieb die Zeile ohne Einrückung → YAML ungültig)
  if [ -f "$f" ]; then
    if grep -qE '^\s*#?\s*-\s*DOCKER-USER\s*$' "$f"; then sed -i -E 's/^\s*#?\s*-\s*DOCKER-USER\s*$/  - DOCKER-USER/' "$f"
    else sed -i -E '/^iptables_chains:/a\  - DOCKER-USER' "$f"; fi
  fi
  # erst nach Docker starten, sonst fehlt die Kette DOCKER-USER beim Booten
  mkdir -p /etc/systemd/system/crowdsec-firewall-bouncer.service.d
  printf '[Unit]\nAfter=docker.service\n' >/etc/systemd/system/crowdsec-firewall-bouncer.service.d/cmx-docker.conf
  systemctl daemon-reload
  # fail2ban sperrte bisher SSH; CrowdSec übernimmt (zwei Sperrdienste stören sich)
  if dpkg -s fail2ban >/dev/null 2>&1; then
    systemctl disable --now fail2ban >/dev/null 2>&1 || true
    apt-get purge -y -qq fail2ban >/dev/null 2>&1 || true
  fi
  systemctl enable crowdsec crowdsec-firewall-bouncer >/dev/null 2>&1
  systemctl restart crowdsec || { echo "CrowdSec startet nicht: $(journalctl -u crowdsec -n 3 --no-pager -o cat 2>/dev/null | tr '\n' ' ')"; return 1; }
  # Bouncer braucht die lokale API von CrowdSec
  local i; for i in $(seq 1 30); do cscli lapi status >/dev/null 2>&1 && break; sleep 1; done
  systemctl restart crowdsec-firewall-bouncer || { echo "Firewall-Bouncer startet nicht: $(crowdsec-firewall-bouncer -c "$f" -t 2>&1 | tail -n 3 | tr '\n' ' ')"; return 1; }
  sleep 3
  systemctl is-active -q crowdsec && systemctl is-active -q crowdsec-firewall-bouncer || { echo "CrowdSec oder Firewall-Bouncer läuft nicht: $(tail -n 3 /var/log/crowdsec-firewall-bouncer.log 2>/dev/null | tr '\n' ' ')"; return 1; }
  echo "CrowdSec mit Firewall-Sperre (SSH und Web) aktiv, fail2ban entfernt"
}
step crowdsec "CrowdSec mit Firewall-Bouncer" s_crowdsec

# ---------------------------------------------------------------------------------------------------- WordPress-Grundlage
s_mariadb() {
  if [ ! -s "$CMX/db/.env" ]; then
    umask 077
    printf 'MARIADB_ROOT_PASSWORD=%s\n' "$(head -c 32 /dev/urandom | base64 | tr -dc A-Za-z0-9 | head -c 40)" >"$CMX/db/.env"
  fi
  chmod 600 "$CMX/db/.env"
  cat >"$CMX/db/compose.yaml" <<EOF
# Gemeinsame MariaDB nur im internen Netz cmx-db; jede Instanz hat eigene DB und eigenen Benutzer.
services:
  mariadb:
    image: $MARIADB_IMAGE
    container_name: cmx-mariadb
    restart: unless-stopped
    env_file: .env
    volumes: ["./data:/var/lib/mysql"]
    networks: [cmx-db]
    healthcheck:
      test: ["CMD", "healthcheck.sh", "--connect", "--innodb_initialized"]
      interval: 10s
      retries: 10
networks:
  cmx-db: { external: true }
EOF
  docker compose -f "$CMX/db/compose.yaml" -p cmx-db up -d --quiet-pull >/dev/null
  echo "MariaDB läuft (intern)"
}
step mariadb "Gemeinsame MariaDB" s_mariadb

s_wpimage() {
  local tag="cmx/wordpress:$WP_VERSION-php$PHP_VERSION"
  # Image mit deutschen Sprachdateien (23.12.2026); ein älteres ohne wird neu gebaut, laufende Container bleiben
  if [ "$(docker image inspect -f '{{index .Config.Labels "cmx.sprachen"}}' "$tag" 2>/dev/null)" = 1 ]; then echo "Image $tag vorhanden"; return 0; fi
  mkdir -p "$CMX/images/wordpress"
  cat >"$CMX/images/wordpress/Dockerfile" <<EOF
FROM wordpress:$WP_VERSION-php$PHP_VERSION-fpm
RUN curl -fsSLo /usr/local/bin/wp https://github.com/wp-cli/wp-cli/releases/download/v$WP_CLI_VERSION/wp-cli-$WP_CLI_VERSION.phar \\
 && chmod +x /usr/local/bin/wp && wp --allow-root --version
# Die Container der Instanzen haben kein Internet: Sprachdateien gehören ins Image. Fehlt eine, bleibt WordPress englisch.
RUN v=\$(php -r 'include "/usr/src/wordpress/wp-includes/version.php"; echo \$wp_version;') && d=/usr/src/wordpress/wp-content/languages && mkdir -p \$d \\
 && for l in de_CH de_DE; do curl -fsSLo /tmp/l.zip https://downloads.wordpress.org/translation/core/\$v/\$l.zip \\
 && php -r '\$z = new ZipArchive; exit(\$z->open("/tmp/l.zip") === true && \$z->extractTo(\$argv[1]) ? 0 : 1);' \$d || echo "Sprachdateien \$l fehlen"; done; rm -f /tmp/l.zip; chown -R www-data:www-data \$d
LABEL cmx.sprachen=1
EOF
  docker build -q -t "$tag" "$CMX/images/wordpress" >/dev/null
  echo "Image $tag gebaut"
}
step wpimage "WordPress-Image (PHP-FPM, WP-CLI)" s_wpimage

s_backup() {
  [ -x "$CMX/bin/cmx-backup" ] || return 1
  printf 'SHELL=/bin/sh\n17 3 * * * root %s/bin/cmx-backup --all >>/var/log/cmx-backup.log 2>&1\n' "$CMX" >/etc/cron.d/cmx-backup
  chmod 644 /etc/cron.d/cmx-backup
  echo "Tägliches Backup 03:17 nach /srv/cmx/backups"
}
step backup "Backup" s_backup

# ---------------------------------------------------------------------------------------------------- Überwachung
# Die Anmeldedaten der Agenten stellt CMX in einer Datei (600) bereit, die nach dem Lauf gelöscht wird; fehlt ein Wert,
# wird der jeweilige Agent übersprungen (Warnung). Alle drei melden sich mit einem Anmeldetoken selbst an, der Name im
# Dienst ist der Servername „Domain · Hosting“:
#  - Beszel: Agent verbindet sich selbst zum Hub (WebSocket, HUB_URL + Universal-Token + Hub-Schlüssel), kein offener Port
#  - Wazuh 5: Anmeldetoken (CMX_HOSTING_WAZUH_TOKEN), Port 1517
#  - PatchMon: Auto-Enrollment-Token des CMX-Servers, danach Agent mit eigenen Zugangsdaten
#  - NetBird: Einrichtungsschlüssel der Hosting-Server (Gruppe CMX-Hosting), SSH_ALLOW = Notzugang-IPs
MON_KEYS="BESZEL_URL BESZEL_KEY BESZEL_TOKEN WAZUH_ENROLLMENT_TOKEN PATCHMON_URL PATCHMON_ENROLL_KEY PATCHMON_ENROLL_SECRET NETBIRD_URL NETBIRD_SETUP_KEY SSH_ALLOW"
# Werte nur zeilenweise übernehmen, nie als Shell-Code ausführen (der Beszel-Schlüssel enthält ein Leerzeichen)
read_monitor_env() {
  local line k v
  [ -n "$MONITOR_ENV" ] && [ -f "$MONITOR_ENV" ] || return 0
  while IFS= read -r line || [ -n "$line" ]; do
    k=${line%%=*}; v=${line#*=}
    [ "$k" != "$line" ] && [[ " $MON_KEYS " == *" $k "* ]] && printf -v "$k" '%s' "$v"
  done <"$MONITOR_ENV"
}
mon_beszel() {
  if [ -z "${BESZEL_URL:-}" ] || [ -z "${BESZEL_KEY:-}" ] || [ -z "${BESZEL_TOKEN:-}" ]; then echo "Beszel übersprungen"; return; fi
  mkdir -p "$CMX/monitor"
  cat >"$CMX/monitor/compose.yaml" <<EOF
# CMX One – Beszel-Agent (verbindet sich selbst zum Hub, kein offener Port)
services:
  beszel-agent:
    image: $BESZEL_AGENT_IMAGE
    container_name: cmx-beszel-agent
    restart: unless-stopped
    network_mode: host
    volumes:
      - beszel_agent_data:/var/lib/beszel-agent
      - /var/run/docker.sock:/var/run/docker.sock:ro
    environment:
      TZ: Europe/Zurich
      HUB_URL: "$BESZEL_URL"
      TOKEN: "$BESZEL_TOKEN"
      KEY: "$BESZEL_KEY"
      SYSTEM_NAME: "$NAME"
      DISABLE_SSH: "true"
      DATA_DIR: /var/lib/beszel-agent
volumes:
  beszel_agent_data: {}
EOF
  chmod 600 "$CMX/monitor/compose.yaml"
  if docker compose -f "$CMX/monitor/compose.yaml" -p cmx-monitor up -d --quiet-pull >/dev/null 2>&1; then
    sleep 5
    [ "$(docker inspect -f '{{.State.Running}}' cmx-beszel-agent 2>/dev/null)" = true ] && echo "Beszel ok" || echo "Beszel fehlgeschlagen (Agent läuft nicht)"
  else echo "Beszel fehlgeschlagen"; fi
}
mon_wazuh() {
  # Wazuh 5 (20.12.2026): Anmeldung nur mit Token (von CMX erzeugt), Port 1517. Ein Agent 4.x wird entfernt und neu
  # angemeldet: der neue Manager kennt die alten Agentenschlüssel nicht
  if [ -z "${WAZUH_ENROLLMENT_TOKEN:-}" ]; then echo "Wazuh übersprungen"; return; fi
  # Agentenname nur aus A–Z, 0–9, „.“, „_“, „-“ (sonst baut der Agent keine Anmeldung: „Invalid agent name“, 21.12.2026)
  local wname have
  wname=$(wazuh_agent_name "$NAME")
  have=$(sed -n 's:.*<agent_name>\(.*\)</agent_name>.*:\1:p' /var/ossec/etc/ossec.conf 2>/dev/null | head -n 1)
  # neu installieren: andere Version, noch nie angemeldet (keine client.keys) oder falscher Name aus 1.0.39/1.0.40
  if [ "$(dpkg-query -W -f='${Version}' wazuh-agent 2>/dev/null)" != "5.0.0-1" ] || [ ! -s /var/ossec/etc/client.keys ] || [ "$have" != "$wname" ]; then
    rm -f /usr/share/keyrings/wazuh.gpg
    curl -fsSL https://packages.wazuh.com/key/GPG-KEY-WAZUH | gpg --batch --no-default-keyring --keyring gnupg-ring:/usr/share/keyrings/wazuh.gpg --import >/dev/null 2>&1
    chmod 644 /usr/share/keyrings/wazuh.gpg
    grep -rls packages.wazuh.com /etc/apt/sources.list.d/ 2>/dev/null | xargs -r rm -f
    echo "deb [signed-by=/usr/share/keyrings/wazuh.gpg] https://packages.wazuh.com/production/5.x/apt/ stable main" >/etc/apt/sources.list.d/wazuh.list
    apt-get update -qq >/dev/null 2>&1
    if dpkg -s wazuh-agent >/dev/null 2>&1; then
      apt-mark unhold wazuh-agent >/dev/null 2>&1 || true; systemctl stop wazuh-agent 2>/dev/null || true
      DEBIAN_FRONTEND=noninteractive apt-get purge -y -qq wazuh-agent >/dev/null 2>&1 || true; rm -rf /var/ossec
    fi
    WAZUH_ENROLLMENT_TOKEN="$WAZUH_ENROLLMENT_TOKEN" WAZUH_AGENT_NAME="$wname" DEBIAN_FRONTEND=noninteractive \
      apt-get install -y -qq -o Dpkg::Options::=--force-confold wazuh-agent=5.0.0-1 >/dev/null 2>&1 || { echo "Wazuh fehlgeschlagen (Paket)"; return; }
    apt-mark hold wazuh-agent >/dev/null 2>&1 || true
  fi
  systemctl enable wazuh-agent >/dev/null 2>&1
  systemctl is-active -q wazuh-agent || { systemctl restart wazuh-agent >/dev/null 2>&1; sleep 5; }
  # „läuft“ reicht nicht: angemeldet ist der Agent erst mit client.keys (bis 90 s warten)
  local i; for i in $(seq 1 18); do [ -s /var/ossec/etc/client.keys ] && break; sleep 5; done
  if systemctl is-active -q wazuh-agent && [ -s /var/ossec/etc/client.keys ]; then echo "Wazuh ok ($wname)"
  else echo "Wazuh fehlgeschlagen ($(grep -E 'ERROR|CRITICAL' /var/ossec/logs/ossec.log 2>/dev/null | tail -n 1 | cut -c1-160))"; fi
}
# gültiger Wazuh-Agentenname aus dem Servernamen, z. B. „kunde.ch · Hosting“ → „kunde.ch-Hosting“ (2–128 Zeichen)
wazuh_agent_name() {
  local n
  n=$(printf %s "$1" | LC_ALL=C tr -c 'A-Za-z0-9._-' '-' | tr -s '-' | sed -E 's/^[.-]+//; s/-+$//' | cut -c1-128)
  [ ${#n} -ge 2 ] || n=$(hostname | LC_ALL=C tr -c 'A-Za-z0-9._-' '-' | cut -c1-128)
  printf %s "$n"
}
mon_patchmon() {
  if [ -z "${PATCHMON_URL:-}" ] || [ -z "${PATCHMON_ENROLL_KEY:-}" ] || [ -z "${PATCHMON_ENROLL_SECRET:-}" ]; then echo "PatchMon übersprungen"; return; fi
  if { [ -s /etc/patchmon/config.yml ] || [ -s /etc/patchmon/credentials.yml ]; } && systemctl is-active -q patchmon-agent 2>/dev/null; then echo "PatchMon ok"; return; fi
  # Zugangsdaten dieses Servers aufbewahren, damit eine Wiederholung keinen zweiten Host in PatchMon anlegt
  local cred=/root/.cmx-patchmon r aid akey body
  if [ ! -s "$cred" ]; then
    body=$(jq -cn --arg n "$NAME" --arg m "$(cat /etc/machine-id 2>/dev/null)" --arg h "$HOSTNAME_FQDN" \
      '{friendly_name:$n, metadata:{hostname:$h}} + (if $m == "" then {} else {machine_id:$m} end)')
    r=$(curl -fsS --max-time 30 -X POST "$PATCHMON_URL/api/v1/auto-enrollment/enroll" -H 'Content-Type: application/json' \
      -H "X-Auto-Enrollment-Key: $PATCHMON_ENROLL_KEY" -H "X-Auto-Enrollment-Secret: $PATCHMON_ENROLL_SECRET" -d "$body" 2>/dev/null)
    aid=$(jq -r '(.host // .).api_id // empty' <<<"$r" 2>/dev/null); akey=$(jq -r '(.host // .).api_key // empty' <<<"$r" 2>/dev/null)
    [ -n "$aid" ] && [ -n "$akey" ] || { echo "PatchMon fehlgeschlagen (Anmeldung)"; return; }
    (umask 077; printf '%s\n%s\n' "$aid" "$akey" >"$cred")
  fi
  aid=$(sed -n 1p "$cred"); akey=$(sed -n 2p "$cred")
  if curl -fsS --max-time 60 -H "X-API-ID: $aid" -H "X-API-KEY: $akey" "$PATCHMON_URL/api/v1/hosts/install" -o /tmp/cmx-patchmon-install.sh \
     && bash /tmp/cmx-patchmon-install.sh >/var/log/cmx-patchmon-install.log 2>&1; then echo "PatchMon ok"
  else echo "PatchMon fehlgeschlagen (Installation, /var/log/cmx-patchmon-install.log)"; fi
  rm -f /tmp/cmx-patchmon-install.sh
}
# Fehler hier sind Warnungen: ohne NetBird läuft der Server weiter, SSH bleibt dann öffentlich (wie vor 1.2.0)
s_netbird() {
  local ip a allow="" name key
  read_monitor_env
  if [ -z "${NETBIRD_URL:-}" ] || [ -z "${NETBIRD_SETUP_KEY:-}" ]; then echo "WARN:NetBird übersprungen (CMX ohne VPN)"; return 0; fi
  [[ "$NETBIRD_URL" =~ ^https://[a-z0-9.-]+$ ]] || { echo "WARN:NetBird-Adresse ungültig. SSH bleibt öffentlich."; return 0; }
  [[ "$NETBIRD_SETUP_KEY" =~ ^[A-Za-z0-9-]{20,80}$ ]] || { echo "WARN:NetBird-Schlüssel ungültig. SSH bleibt öffentlich."; return 0; }
  # Notzugang-IPs für SSH (gelten erst nach der Härtung)
  for a in ${SSH_ALLOW:-}; do [[ "$a" =~ ^[0-9]{1,3}(\.[0-9]{1,3}){3}(/[0-9]{1,2})?$ ]] && allow="$allow $a"; done
  mkdir -p "$CMX/netbird"; printf '%s\n' "${allow# }" >"$CMX/netbird/ssh-allow"; chmod 644 "$CMX/netbird/ssh-allow"
  if [ "$(dpkg-query -W -f='${Version}' netbird 2>/dev/null)" != "$NETBIRD_VERSION" ]; then
    if [ ! -s /usr/share/keyrings/netbird-archive-keyring.gpg ]; then
      curl -fsSL https://pkgs.netbird.io/debian/public.key | gpg --batch --yes --dearmor -o /usr/share/keyrings/netbird-archive-keyring.gpg || { echo "WARN:NetBird-Schlüssel nicht geladen. SSH bleibt öffentlich."; return 0; }
      chmod 644 /usr/share/keyrings/netbird-archive-keyring.gpg
    fi
    echo 'deb [signed-by=/usr/share/keyrings/netbird-archive-keyring.gpg] https://pkgs.netbird.io/debian stable main' >/etc/apt/sources.list.d/netbird.list
    apt-get update -qq >/dev/null 2>&1 || true
    apt-mark unhold netbird >/dev/null 2>&1 || true
    apt-get install -y -qq --allow-downgrades "netbird=$NETBIRD_VERSION" >/dev/null 2>&1 || { echo "WARN:NetBird $NETBIRD_VERSION nicht installierbar. SSH bleibt öffentlich."; return 0; }
    apt-mark hold netbird >/dev/null 2>&1 || true
  fi
  netbird service install >/dev/null 2>&1 || true
  netbird service start >/dev/null 2>&1 || true
  # Name im NetBird-Netz wie in CMX („Domain · Hosting“) als DNS-Name, z. B. blumio-ch-hosting
  name=$(printf '%s' "$NAME" | tr 'A-Z' 'a-z' | sed -E 's/[^a-z0-9]+/-/g; s/^-+|-+$//g' | cut -c1-60)
  # Schlüssel nur als Datei an den Client (nie als Argument), danach löschen
  key=$(mktemp); chmod 600 "$key"; printf '%s' "$NETBIRD_SETUP_KEY" >"$key"
  netbird up --management-url "$NETBIRD_URL" --setup-key-file "$key" --hostname "${name:-cmx-hosting}" --disable-dns >/dev/null 2>&1 \
    || { sleep 5; netbird up --management-url "$NETBIRD_URL" --setup-key-file "$key" --hostname "${name:-cmx-hosting}" --disable-dns >/dev/null 2>&1; }
  rm -f "$key"
  for _ in $(seq 1 20); do ip=$(nb_ip); [ -n "$ip" ] && break; sleep 3; done
  [ -n "$ip" ] || { echo "WARN:NetBird verbindet sich nicht ($NETBIRD_URL, netbird status). SSH bleibt öffentlich."; return 0; }
  echo "NetBird verbunden ($ip, Client $NETBIRD_VERSION)"
}
step netbird "NetBird (VPN)" s_netbird

s_monitoring() {
  local notes
  read_monitor_env
  notes="$(mon_beszel); $(mon_wazuh); $(mon_patchmon)"
  [ -n "$MONITOR_ENV" ] && rm -f "$MONITOR_ENV"
  case "$notes" in *übersprungen*|*fehlgeschlagen*) echo "WARN:$notes" ;; *) echo "$notes" ;; esac
}
step monitoring "Überwachungs-Agenten" s_monitoring

write_state
emit state ok "state.json geschrieben"
finish
