#!/usr/bin/env bash
# CMX One – Installation auf einem frischen VPS (Ubuntu 22.04/24.04 oder Debian 12, amd64), als root:
#
#   curl -fsSL https://gitlab.com/cmx-one/base/-/raw/main/install.sh | sudo bash
#
# Ablauf: System prüfen → Domains abfragen und DNS prüfen → Grundhärtung (Updates, automatische
# Sicherheitsupdates, Firewall, SSH nur mit Schlüssel falls vorhanden, Swap) → Docker → CMX One (fertige
# Abbilder aus der GitLab-Registry) mit Pocket ID für die Anmeldung → tägliche Sicherung.
# Erneut ausführbar: vorhandene Konfiguration und Secrets bleiben erhalten.
#
# Ohne Rückfragen (z. B. automatisierte Bereitstellung):
#   CMX_DOMAIN=one.example.ch CMX_LOGIN_DOMAIN=login.example.ch CMX_YES=1 bash install.sh
# Weitere Variablen: CMX_VERSION=1.2.0 (sonst neueste), CMX_DIR=/opt/cmx-one, CMX_SKIP_DNS_CHECK=1
set -euo pipefail

# Alles steckt in main(): bei "curl … | bash" liest bash so erst das ganze Skript, bevor etwas läuft
# (sonst könnten Unterprozesse den Rest des Skripts von stdin wegessen). Eingaben kommen von /dev/tty.
main() {
exec </dev/null
set -E
trap 'echo "${red:-}✗ Abbruch in Zeile $LINENO: $BASH_COMMAND${off:-}" >&2' ERR

PROJECT="cmx-one/base"
GITLAB="https://gitlab.com"
REGISTRY="registry.gitlab.com/$PROJECT/"
DIR="${CMX_DIR:-/opt/cmx-one}"
YES="${CMX_YES:-0}"

# ---------------------------------------------------------------------------------------------------------
bold=$'\e[1m'; green=$'\e[32m'; yellow=$'\e[33m'; red=$'\e[31m'; off=$'\e[0m'
step() { echo; echo "${bold}==> $*${off}"; }
ok()   { echo "${green}✓${off} $*"; }
warn() { echo "${yellow}!${off} $*"; }
die()  { echo "${red}✗ $*${off}" >&2; exit 1; }

# Eingaben auch bei "curl … | bash" vom Terminal lesen
ask() {  # ask <frage> <vorgabe> → Antwort in REPLY
  local q="$1" def="${2:-}"
  if [[ "$YES" == "1" ]]; then REPLY="$def"; return; fi
  [[ -r /dev/tty ]] || die "Keine Eingabe möglich – Werte über CMX_DOMAIN/CMX_LOGIN_DOMAIN und CMX_YES=1 übergeben."
  if [[ -n "$def" ]]; then read -rp "$q [$def]: " REPLY </dev/tty; REPLY="${REPLY:-$def}"
  else read -rp "$q: " REPLY </dev/tty; fi
}
confirm() {  # confirm <frage> → 0 bei ja
  [[ "$YES" == "1" ]] && return 0
  local a; read -rp "$1 (ja/nein): " a </dev/tty; [[ "$a" == "ja" || "$a" == "j" ]]
}
valid_domain() { [[ "$1" =~ ^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$ ]]; }
set_env() {  # set_env <datei> <schlüssel> <wert>
  if grep -q "^$2=" "$1"; then sed -i "s|^$2=.*|$2=$3|" "$1"; else printf '%s=%s\n' "$2" "$3" >> "$1"; fi
}

# ---------------------------------------------------------------------------------------------------------
step "System prüfen"
[[ $EUID -eq 0 ]] || die "Bitte als root ausführen: curl -fsSL $GITLAB/$PROJECT/-/raw/main/install.sh | sudo bash"
[[ -r /etc/os-release ]] || die "Unbekanntes Betriebssystem."
. /etc/os-release
case "${ID}:${VERSION_ID}" in
  ubuntu:22.04|ubuntu:24.04|debian:12) ok "$PRETTY_NAME" ;;
  *) die "Nicht unterstützt: ${PRETTY_NAME:-$ID}. Unterstützt: Ubuntu 22.04/24.04, Debian 12." ;;
esac
[[ "$(dpkg --print-architecture)" == "amd64" ]] || die "Nur amd64 (x86_64) wird unterstützt."
mem_mb=$(( $(awk '/MemTotal/ {print $2}' /proc/meminfo) / 1024 ))
disk_gb=$(( $(df -Pk / | awk 'NR==2 {print $4}') / 1024 / 1024 ))
(( mem_mb >= 1800 )) || die "Zu wenig Arbeitsspeicher: ${mem_mb} MB (mindestens 2 GB)."
(( mem_mb >= 3800 )) || warn "Nur ${mem_mb} MB RAM – empfohlen sind 4 GB. Es wird Swap angelegt."
(( disk_gb >= 15 ))  || die "Zu wenig freier Speicher: ${disk_gb} GB (mindestens 15 GB)."
ok "RAM ${mem_mb} MB, freier Speicher ${disk_gb} GB"

fresh=1; [[ -f "$DIR/deploy/.env" ]] && fresh=0
if [[ $fresh -eq 1 ]]; then
  for p in 80 443; do
    if ss -Hltn "sport = :$p" | grep -q .; then die "Port $p ist schon belegt (anderer Webserver?). CMX One braucht 80 und 443."; fi
  done
  ok "Ports 80 und 443 frei"
else
  warn "Bestehende Installation in $DIR gefunden – Konfiguration und Secrets bleiben erhalten."
fi

export DEBIAN_FRONTEND=noninteractive
# Frische VPS führen beim ersten Start oft selbst Updates aus: bis zu 10 Minuten auf die apt-Sperre warten
apt() { apt-get -o DPkg::Lock::Timeout=600 "$@"; }
apt update -qq
apt install -y -qq ca-certificates curl gnupg python3 openssl ufw unattended-upgrades cron >/dev/null
ok "Grundpakete installiert"

# ---------------------------------------------------------------------------------------------------------
step "Domains"
if [[ $fresh -eq 1 ]]; then
  echo "CMX One braucht zwei Adressen, die beide auf diesen Server zeigen (DNS A-Eintrag):"
  echo "  • die App, z. B. one.beispiel.ch"
  echo "  • die Anmeldung (Pocket ID), z. B. login.beispiel.ch"
  domain="${CMX_DOMAIN:-}"
  while ! valid_domain "${domain:-}"; do
    ask "Adresse der App" ""; domain="$(echo "$REPLY" | tr 'A-Z' 'a-z')"
    valid_domain "$domain" || { [[ "$YES" == "1" ]] && die "CMX_DOMAIN ungültig: $domain"; warn "Ungültige Domain."; }
  done
  parent="${domain#*.}"; [[ "$parent" == *.* ]] || parent="$domain"
  login="${CMX_LOGIN_DOMAIN:-}"
  while ! valid_domain "${login:-}" || [[ "$login" == "$domain" ]]; do
    ask "Adresse der Anmeldung" "login.$parent"; login="$(echo "$REPLY" | tr 'A-Z' 'a-z')"
    if ! valid_domain "$login" || [[ "$login" == "$domain" ]]; then
      [[ "$YES" == "1" ]] && die "CMX_LOGIN_DOMAIN ungültig."; warn "Ungültig oder gleich wie die App-Adresse."
    fi
  done
else
  domain="$(sed -n 's/^CMX_PUBLIC_HOST=//p' "$DIR/deploy/.env")"
  login="$(sed -n 's/^CMX_LOGIN_HOST=//p' "$DIR/deploy/.env")"
  ok "App: $domain, Anmeldung: $login"
fi

if [[ "${CMX_SKIP_DNS_CHECK:-0}" != "1" ]]; then
  myips="$(hostname -I) $(curl -4fsS -m 5 https://api.ipify.org 2>/dev/null || true)"
  for d in "$domain" "$login"; do
    while :; do
      ip="$(getent ahostsv4 "$d" | awk 'NR==1 {print $1}')"
      if [[ -n "$ip" ]] && [[ " $myips " == *" $ip "* ]]; then ok "$d → $ip (dieser Server)"; break; fi
      warn "$d zeigt ${ip:+auf $ip, }nicht auf diesen Server (${myips// / }). Ohne korrekten DNS-Eintrag gibt es kein Zertifikat."
      [[ "$YES" == "1" ]] && die "DNS für $d prüfen (oder CMX_SKIP_DNS_CHECK=1)."
      confirm "DNS jetzt korrigiert und erneut prüfen? (nein = abbrechen)" || die "Abgebrochen. Nach dem DNS-Eintrag einfach erneut starten."
    done
  done
fi

# ---------------------------------------------------------------------------------------------------------
step "Grundhärtung"
cat > /etc/apt/apt.conf.d/20auto-upgrades <<'CFG'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
CFG
ok "Automatische Sicherheitsupdates aktiv"

# Ubuntu 24.04 startet SSH per Socket: /run/sshd fehlt dann, und "sshd -T/-t" bricht ohne es ab
mkdir -p /run/sshd
ssh_port="$({ sshd -T 2>/dev/null || true; } | awk '/^port / {print $2; exit}')"; ssh_port="${ssh_port:-22}"
ufw default deny incoming >/dev/null
ufw default allow outgoing >/dev/null
ufw allow "$ssh_port/tcp" >/dev/null
ufw allow 80/tcp >/dev/null
ufw allow 443/tcp >/dev/null
ufw allow 443/udp >/dev/null
ufw --force enable >/dev/null
ok "Firewall aktiv: SSH ($ssh_port), 80, 443"

# SSH nur mit Schlüssel – aber nur, wenn ein Schlüssel hinterlegt ist (sonst sperrt man sich aus)
keys=0
for f in /root/.ssh/authorized_keys /home/*/.ssh/authorized_keys; do [[ -s "$f" ]] && keys=1; done
if [[ $keys -eq 1 ]]; then
  if [[ ! -f /etc/ssh/sshd_config.d/10-cmx-one.conf ]]; then
    printf 'PasswordAuthentication no\nKbdInteractiveAuthentication no\nPermitRootLogin prohibit-password\n' > /etc/ssh/sshd_config.d/10-cmx-one.conf
    if sshd -t 2>/dev/null; then systemctl reload ssh 2>/dev/null || systemctl reload sshd 2>/dev/null || true; ok "SSH: Anmeldung nur noch mit Schlüssel"
    else rm -f /etc/ssh/sshd_config.d/10-cmx-one.conf; warn "SSH-Konfiguration ungültig – unverändert gelassen."; fi
  else ok "SSH bereits gehärtet"; fi
else
  warn "Kein SSH-Schlüssel hinterlegt – Passwort-Anmeldung bleibt aktiv. Empfehlung: Schlüssel hinterlegen und Skript erneut starten."
fi

if [[ -z "$(swapon --show --noheadings)" ]] && (( mem_mb < 3800 )) && [[ ! -e /swapfile ]]; then
  fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile >/dev/null && swapon /swapfile
  echo '/swapfile none swap sw 0 0' >> /etc/fstab
  ok "2 GB Swap angelegt"
fi

# ---------------------------------------------------------------------------------------------------------
step "Docker"
if ! command -v docker >/dev/null || ! docker compose version >/dev/null 2>&1; then
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL "https://download.docker.com/linux/$ID/gpg" -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  echo "deb [arch=amd64 signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/$ID $VERSION_CODENAME stable" \
    > /etc/apt/sources.list.d/docker.list
  apt update -qq
  apt install -y -qq docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin >/dev/null
  systemctl enable --now docker >/dev/null 2>&1
fi
ok "$(docker --version), Compose $(docker compose version --short)"

# ---------------------------------------------------------------------------------------------------------
step "CMX One herunterladen"
version="${CMX_VERSION:-}"
if [[ -z "$version" && $fresh -eq 0 ]]; then version="$(sed -n 's/^CMX_VERSION=//p' "$DIR/deploy/.env")"; fi
if [[ -z "$version" ]]; then
  version="$(curl -fsS "$GITLAB/api/v4/projects/${PROJECT/\//%2F}/repository/tags?order_by=version&sort=desc&per_page=50" \
    | python3 -c 'import json,re,sys; print(next(t["name"][1:] for t in json.load(sys.stdin) if re.fullmatch(r"v\d+\.\d+\.\d+", t["name"])))')" \
    || die "Neueste Version nicht ermittelbar (GitLab erreichbar?)."
fi
version="${version#v}"
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "Ungültige Version: $version"

# Direkt nach einem Release baut GitLab die Abbilder noch (ca. 2–3 Minuten): bis zu 15 Minuten darauf warten
image_ready() {  # image_ready <abbild> – Manifest der Version in der Registry vorhanden?
  local t; t="$(curl -fsS "$GITLAB/jwt/auth?service=container_registry&scope=repository:$PROJECT/$1:pull" \
    | python3 -c 'import json,sys; print(json.load(sys.stdin)["token"])')" || return 1
  curl -fsSI -o /dev/null -H "Authorization: Bearer $t" \
    -H "Accept: application/vnd.oci.image.index.v1+json, application/vnd.oci.image.manifest.v1+json, application/vnd.docker.distribution.manifest.v2+json, application/vnd.docker.distribution.manifest.list.v2+json" \
    "https://${REGISTRY%%/*}/v2/$PROJECT/$1/manifests/$version"
}
for i in $(seq 1 45); do
  if image_ready app && image_ready web; then break; fi
  (( i == 45 )) && die "Abbilder für Version $version sind nicht in der Registry (Pipeline in GitLab prüfen)."
  (( i == 1 )) && warn "Abbilder für $version werden noch gebaut – warte (höchstens 15 Minuten) …"
  sleep 20
done

fetch() {  # fetch <pfad im Repository> <ziel> – Ordner aus dem Archiv der Version holen
  local tmp; tmp="$(mktemp -d)"
  curl -fsSL "$GITLAB/api/v4/projects/${PROJECT/\//%2F}/repository/archive.tar.gz?sha=v$version&path=$1" | tar -xz -C "$tmp" \
    || { rm -rf "$tmp"; die "Download von $1 (v$version) fehlgeschlagen."; }
  local src; src="$(find "$tmp" -mindepth 1 -maxdepth 4 -type d -path "*/$1" | head -1)"
  [[ -n "$src" ]] || { rm -rf "$tmp"; die "$1 nicht im Archiv von v$version."; }
  mkdir -p "$2"
  # .env, secrets und backups gehören der Installation und werden nie überschrieben
  (cd "$src" && tar --exclude=./.env --exclude=./secrets --exclude=./backups -cf - .) | tar -xf - -C "$2"
  rm -rf "$tmp"
}
mkdir -p "$DIR"
fetch deploy "$DIR/deploy"
fetch assets/branding "$DIR/assets/branding"
echo "$version" > "$DIR/VERSION"
chmod 700 "$DIR/deploy"
ok "Version $version in $DIR"

# ---------------------------------------------------------------------------------------------------------
step "Konfiguration"
cd "$DIR/deploy"
if [[ $fresh -eq 1 ]]; then
  cp .env.example .env
  set_env .env CMX_REGISTRY "$REGISTRY"
  set_env .env CMX_VERSION "$version"
  set_env .env CMX_PUBLIC_ORIGIN "https://$domain"
  set_env .env CMX_PUBLIC_HOST "$domain"
  set_env .env CMX_SITE_ADDRESS "$domain"
  set_env .env CMX_TLS 1
  set_env .env CMX_POCKETID 1
  set_env .env CMX_LOGIN_HOST "$login"
  set_env .env CMX_LOGIN_SITE_ADDRESS "$login"
  set_env .env CMX_OIDC_ISSUER "https://$login"
  set_env .env CMX_OIDC_CLIENT_ID cmx-one
  set_env .env CMX_ORBSTACK 0
  set_env .env CMX_OLLAMA 0
  set_env .env CMX_TERMIX 0
  chmod 600 .env
  ok "deploy/.env angelegt"
fi
./cmx.sh init >/dev/null
ok "Secrets in deploy/secrets/"

step "Starten"
./cmx.sh pocket-setup
./cmx.sh up
ok "CMX One läuft"

cat > /etc/cron.d/cmx-one <<CRON
# Tägliche Sicherung von CMX One (deploy/cmx.sh backup, aufbewahrt nach CMX_BACKUP_KEEP_DAYS)
15 2 * * * root $DIR/deploy/cmx.sh backup >> /var/log/cmx-backup.log 2>&1
CRON
ok "Tägliche Sicherung um 02:15 eingerichtet"

# ---------------------------------------------------------------------------------------------------------
step "Ersten Administrator anlegen"
echo "1. Öffne ${bold}https://$login/setup${off} und lege dort den ersten Administrator mit einem Passkey an."
echo "2. Komm danach hierher zurück."
if [[ "$YES" != "1" ]]; then
  read -rp "Enter drücken, sobald der Administrator angelegt ist … " _ </dev/tty
  ./cmx.sh pocket-setup
  ok "Administrator ist in der Gruppe cmx_admin"
else
  warn "Danach ausführen: $DIR/deploy/cmx.sh pocket-setup"
fi

# ---------------------------------------------------------------------------------------------------------
step "Instanzschlüssel sichern – wichtig!"
echo "Ohne diesen Schlüssel sind Tresor und gespeicherte Zugangsdaten nicht mehr lesbar, auch nicht aus einer"
echo "Sicherung. Kopiere ihn jetzt in deinen Passwort-Manager (nicht auf diesem Server aufbewahren):"
echo
echo "  ${bold}$(cat secrets/instance_key)${off}"
echo
# bis zur ersten Bestätigung bei jedem Lauf nachfragen (auch wenn die Erstinstallation abgebrochen war)
if [[ "$YES" != "1" && ! -f secrets/.instance_key_saved ]]; then
  until confirm "Schlüssel sicher ausserhalb des Servers gespeichert?"; do :; done
  touch secrets/.instance_key_saved
fi

echo
echo "${green}${bold}Fertig.${off} CMX One: ${bold}https://$domain${off}  ·  Anmeldung: https://$login"
echo "Status: $DIR/deploy/cmx.sh status  ·  Update: $DIR/deploy/cmx.sh update <version>"
}

main "$@"
