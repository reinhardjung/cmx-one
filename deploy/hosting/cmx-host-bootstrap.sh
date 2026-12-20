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

BOOTSTRAP_VERSION="1.0.0"
CMX=/srv/cmx
ADMIN_USER=cloudmeister
# Zentral festgelegte Versionen (nur hier ändern)
CADDY_IMAGE="caddy:2.10-alpine"
MARIADB_IMAGE="mariadb:11.4"
WP_VERSION="6.8"
PHP_VERSION="8.3"
WP_CLI_VERSION="2.12.0"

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
# step <id> <Text> <funktion>: läuft, ok oder fail; nach einem Fehler bricht der Lauf ab (Neustart setzt fort)
step() {
  local id=$1 text=$2 fn=$3 out
  emit "$id" running "$text"
  if out=$("$fn" 2>&1); then
    emit "$id" ok "${out:-$text}"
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

# ---------------------------------------------------------------------------------------------------- state.json
write_state() {
  local os caps proxy runtime instances
  os=$(. /etc/os-release && printf '%s %s' "$ID" "$VERSION_ID")
  caps='"astro","wordpress"'
  command -v docker >/dev/null 2>&1 || caps=''
  proxy=$(docker inspect -f '{{.State.Status}}' cmx-caddy 2>/dev/null || echo missing)
  runtime=$(docker version --format '{{.Server.Version}}' 2>/dev/null || echo missing)
  instances=$(find "$CMX/astro" "$CMX/wordpress" -mindepth 1 -maxdepth 1 -type d 2>/dev/null \
    | while read -r d; do printf '{"domain":"%s","type":"%s"},' "$(basename "$d")" "$(basename "$(dirname "$d")")"; done)
  local tmp; tmp=$(mktemp "$CMX/.state.XXXX")
  printf '{"bootstrap_version":"%s","os":"%s","capabilities":[%s],"proxy":"%s","runtime":{"engine":"docker","version":"%s"},"instances":[%s],"updated_at":"%s"}\n' \
    "$BOOTSTRAP_VERSION" "$os" "$caps" "$proxy" "$runtime" "${instances%,}" "$(date -u +%FT%TZ)" >"$tmp"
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
  apt-get install -y -qq ca-certificates curl gnupg ufw fail2ban unattended-upgrades jq zstd tar cron dnsutils openssl >/dev/null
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
  for p in 22/tcp 80/tcp 443/tcp 443/udp; do ufw allow "$p" >/dev/null; done
  ufw --force enable >/dev/null
  echo "ufw: nur 22, 80, 443"
}
step firewall "Firewall" s_firewall

s_fail2ban() {
  printf '[sshd]\nenabled = true\nmaxretry = 5\nbantime = 1h\n' >/etc/fail2ban/jail.d/cmx.local
  systemctl enable --now fail2ban >/dev/null 2>&1 && systemctl restart fail2ban
  echo "fail2ban für SSH aktiv"
}
step fail2ban "fail2ban" s_fail2ban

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

s_caddy() {
  cat >"$CMX/proxy/Caddyfile.new" <<'EOF'
# CMX One – von cmx-host-bootstrap.sh verwaltet. Sites: /srv/cmx/proxy/sites/*.caddy (von cmx-instance erzeugt)
{
	admin localhost:2019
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
}
import /etc/caddy/sites/*.caddy
EOF
  mv -f "$CMX/proxy/Caddyfile.new" "$CMX/proxy/Caddyfile"
  cat >"$CMX/proxy/compose.yaml" <<EOF
# CMX One – Caddy ist der einzige von aussen erreichbare Dienst
services:
  caddy:
    image: $CADDY_IMAGE
    container_name: cmx-caddy
    restart: unless-stopped
    ports: ["80:80", "443:443", "443:443/udp"]
    volumes:
      - ./Caddyfile:/etc/caddy/Caddyfile:ro
      - ./sites:/etc/caddy/sites:ro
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
  docker compose -f "$CMX/proxy/compose.yaml" -p cmx-proxy up -d --quiet-pull >/dev/null
  # Reload ohne Unterbruch
  docker exec cmx-caddy caddy reload --config /etc/caddy/Caddyfile >/dev/null 2>&1 || true
  echo "Caddy läuft (HTTPS automatisch)"
}
step caddy "Caddy" s_caddy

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
  if docker image inspect "$tag" >/dev/null 2>&1; then echo "Image $tag vorhanden"; return 0; fi
  mkdir -p "$CMX/images/wordpress"
  cat >"$CMX/images/wordpress/Dockerfile" <<EOF
FROM wordpress:$WP_VERSION-php$PHP_VERSION-fpm
RUN curl -fsSLo /usr/local/bin/wp https://github.com/wp-cli/wp-cli/releases/download/v$WP_CLI_VERSION/wp-cli-$WP_CLI_VERSION.phar \\
 && chmod +x /usr/local/bin/wp && wp --allow-root --version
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
# Die Agenten-Schlüssel stellt CMX in einer Datei (600) bereit, die nach dem Lauf gelöscht wird; ohne Werte wird der
# jeweilige Agent übersprungen (Warnung). Gruppen in Uptime Kuma, PatchMon und Termix legt CMX selbst an.
s_monitoring() {
  local notes=""
  [ -n "$MONITOR_ENV" ] && [ -f "$MONITOR_ENV" ] && . "$MONITOR_ENV"
  if [ -n "${BESZEL_KEY:-}" ]; then
    mkdir -p "$CMX/monitor"
    cat >"$CMX/monitor/compose.yaml" <<EOF
services:
  beszel-agent:
    image: henrygd/beszel-agent:latest
    container_name: cmx-beszel-agent
    restart: unless-stopped
    network_mode: host
    volumes: ["/var/run/docker.sock:/var/run/docker.sock:ro"]
    environment:
      LISTEN: "45876"
      KEY: "$BESZEL_KEY"
EOF
    chmod 600 "$CMX/monitor/compose.yaml"
    docker compose -f "$CMX/monitor/compose.yaml" -p cmx-monitor up -d --quiet-pull >/dev/null && notes+="Beszel ok; "
  else notes+="Beszel übersprungen; "; fi
  # Wazuh 5 (20.12.2026): Anmeldung nur mit Token (CMX_HOSTING_WAZUH_TOKEN, von CMX erzeugt), Port 1517. Ein Agent 4.x
  # wird entfernt und neu angemeldet: der neue Manager kennt die alten Agentenschlüssel nicht
  if [ -n "${WAZUH_ENROLLMENT_TOKEN:-}" ]; then
    if [ "$(dpkg-query -W -f='${Version}' wazuh-agent 2>/dev/null)" != "5.0.0-1" ]; then
      rm -f /usr/share/keyrings/wazuh.gpg
      curl -fsSL https://packages.wazuh.com/key/GPG-KEY-WAZUH | gpg --batch --no-default-keyring --keyring gnupg-ring:/usr/share/keyrings/wazuh.gpg --import >/dev/null 2>&1
      chmod 644 /usr/share/keyrings/wazuh.gpg
      grep -rls packages.wazuh.com /etc/apt/sources.list.d/ 2>/dev/null | xargs -r rm -f
      echo "deb [signed-by=/usr/share/keyrings/wazuh.gpg] https://packages.wazuh.com/production/5.x/apt/ stable main" >/etc/apt/sources.list.d/wazuh.list
      apt-get update -qq
      if dpkg -s wazuh-agent >/dev/null 2>&1; then
        apt-mark unhold wazuh-agent >/dev/null 2>&1 || true; systemctl stop wazuh-agent 2>/dev/null || true
        DEBIAN_FRONTEND=noninteractive apt-get purge -y -qq wazuh-agent >/dev/null 2>&1 || true; rm -rf /var/ossec
      fi
      WAZUH_ENROLLMENT_TOKEN="$WAZUH_ENROLLMENT_TOKEN" WAZUH_AGENT_NAME="$NAME" DEBIAN_FRONTEND=noninteractive \
        apt-get install -y -qq -o Dpkg::Options::=--force-confold wazuh-agent=5.0.0-1 >/dev/null
      apt-mark hold wazuh-agent >/dev/null 2>&1 || true
    fi
    systemctl enable --now wazuh-agent >/dev/null 2>&1 && notes+="Wazuh ok; "
  else notes+="Wazuh übersprungen; "; fi
  if [ -n "${PATCHMON_URL:-}" ] && [ -n "${PATCHMON_API_ID:-}" ] && [ -n "${PATCHMON_API_KEY:-}" ]; then
    if [ ! -x /usr/local/bin/patchmon-agent.sh ]; then
      curl -fsSL -H "X-API-ID: $PATCHMON_API_ID" -H "X-API-KEY: $PATCHMON_API_KEY" "$PATCHMON_URL/api/v1/hosts/install" | sh >/dev/null
    fi
    notes+="PatchMon ok; "
  else notes+="PatchMon übersprungen; "; fi
  [ -n "$MONITOR_ENV" ] && rm -f "$MONITOR_ENV"
  echo "${notes%; }"
}
step monitoring "Überwachungs-Agenten" s_monitoring

write_state
emit state ok "state.json geschrieben"
finish
