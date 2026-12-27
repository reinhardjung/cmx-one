#!/usr/bin/env bash
# CMX One – Installation auf einem frischen VPS (Ubuntu 22.04/24.04 oder Debian 12, amd64), als root:
#
#   curl -fsSL https://raw.githubusercontent.com/reinhardjung/cmx-one/main/install.sh | sudo bash
#
# Ablauf (27.12.2026): zuerst alles fragen, danach ohne Eingabe bis zum Ende.
#   Fragen:      System prüfen → Servername, Benutzer, SSH-Schlüssel → Hauptdomain mit DNS-Prüfung → Konto und E-Mail →
#                Notzugang → SSH-Anmeldung im zweiten Fenster → Zusammenfassung («Jetzt installieren»)
#   Ohne Eingabe: Zugang absichern (root und Passwort gesperrt) → Grundhärtung (Updates, automatische Sicherheitsupdates,
#                Firewall, SSH nur mit Schlüssel, Swap) → Docker → CMX One (fertige Abbilder aus der GitHub-Registry
#                ghcr.io) mit Pocket ID für die Anmeldung → Zusatzdienste → tägliche Sicherung → Schlussprüfung
#   Schluss:     Anmeldelink für den Passkey und Instanzschlüssel, gesammelt
# Erneut ausführbar: vorhandene Konfiguration und Secrets bleiben erhalten.
#
# Ohne Rückfragen (z. B. automatisierte Bereitstellung):
#   CMX_BASE_DOMAIN=example.ch CMX_YES=1 bash install.sh
# Adressen sind fest: one.<Hauptdomain> (App), login.<Hauptdomain> (Anmeldung), <dienst>.<Hauptdomain> (Zusatzdienste).
# Weitere Variablen: CMX_VERSION=1.2.0 (sonst neueste), CMX_DIR=/opt/cmx-one, CMX_SKIP_DNS_CHECK=1,
# CMX_NEWEST=1 (Zusatzdienste im neuesten kleinen Update statt in der getesteten Version; Regel 72)
set -euo pipefail

# Alles steckt in main(): bei "curl … | bash" liest bash so erst das ganze Skript, bevor etwas läuft
# (sonst könnten Unterprozesse den Rest des Skripts von stdin wegessen). Eingaben kommen von /dev/tty.
main() {
exec </dev/null
set -E
trap 'echo "${red:-}✗ Abbruch in Zeile $LINENO: $BASH_COMMAND${off:-}" >&2' ERR

PROJECT="reinhardjung/cmx-one"
RAW="https://raw.githubusercontent.com/$PROJECT"
API="https://api.github.com/repos/$PROJECT"
REGISTRY="ghcr.io/$PROJECT/"
DIR="${CMX_DIR:-/opt/cmx-one}"
YES="${CMX_YES:-0}"

# Anforderungen (Entscheid 14.12.2026, mit allen Zusatzdiensten). Darunter: Abbruch bei *_MIN, sonst nur eine Warnung.
RAM_MIN=8; RAM_SOLL=16; RAM_GUT=32          # GB Arbeitsspeicher
DISK_MIN=60; DISK_SOLL=150; DISK_GUT=250    # GB Speicherplatz
CPU_SOLL=6; CPU_GUT=8                       # Kerne
# Adressen unter der Hauptdomain, die auf diesen Server zeigen müssen (dazu App und Anmeldung: one., login.)
DNS_DIENSTE="uptime term meet beszel patch secure vpn"   # ohne sie werden die Zusatzdienste nicht eingerichtet
DNS_WEITERE="fleet video display git shop help karte forms mail webmail news remote"

# ---------------------------------------------------------------------------------------------------------
# Oberfläche: Logo, LED-Leiste der Schritte, Spinner mit Laufzeit und Live-Zeile aus dem Protokoll, Abschluss-Box.
# Reines Bash mit 256 Farben (läuft in Terminal.app, iTerm, Windows Terminal). Ohne Terminal, mit NO_COLOR oder
# CMX_PLAIN=1: schlichte Textausgabe. Alles, was Programme ausgeben, landet in $LOG.
LOG=/var/log/cmx-install.log
STEPS=("System prüfen" "Angaben" "SSH-Anmeldung" "Zusammenfassung" "Grundhärtung" "Docker" "CMX One herunterladen" "Konfiguration" "Starten" "Dienste" "Schlussprüfung")
FANCY=0
if [[ -t 1 && -z "${NO_COLOR:-}" && "${CMX_PLAIN:-0}" != "1" && "${TERM:-dumb}" != "dumb" ]]; then FANCY=1; fi
locale -a 2>/dev/null | grep -qix 'c.utf-\?8' && export LC_ALL=C.UTF-8
if [[ $FANCY == 1 ]]; then
  col() { printf '\e[38;5;%sm' "$1"; }
  # Lesbar auf dunklen und blauen Terminals: Nebentexte und Vorgaben in hellem, leuchtendem Gelb statt Grau (Grau ging
  # auf blauem Hintergrund unter, 15.12.2026). Hervorhebungen türkis (16.12.2026) in der Grundfarbe Cyan (ANSI 36):
  # die zeigt jedes Terminal, auch ohne 256 Farben – das Orange (38;5;214) erschien dort grau
  bold=$'\e[1;36m'; dim="$(col 229)"; off=$'\e[0m'
  green="$(col 42)"; yellow="$(col 214)"; red="$(col 203)"; cyan="$(col 45)"; violet="$(col 135)"; pink="$(col 205)"; grey=$'\e[0m'"$(col 229)"
else
  bold=''; dim=''; off=''; green=''; yellow=''; red=''; cyan=''; violet=''; pink=''; grey=''
fi
cols() { local c; c="$(tput cols 2>/dev/null || echo 80)"; (( c > 40 )) || c=80; echo "$c"; }
cursor_on() { [[ $FANCY == 1 ]] && printf '\e[?25h' || true; }
trap cursor_on EXIT

banner() {
  [[ -t 1 ]] && printf '\e[H\e[2J\e[3J'   # Bildschirm leeren (inkl. Scrollback), damit die Installation sauber beginnt
  if [[ $FANCY != 1 ]]; then echo "CMX One – Installation"; return; fi
  local g=(51 45 39 99 135 171 205) i=0 l
  echo
  while IFS= read -r l; do printf '  %s%s%s\n' "$(col "${g[i]}")" "$l" "$off"; i=$((i + 1)); done <<'LOGO'
 ██████ ███    ███ ██   ██      ██████  ███    ██ ███████
██      ████  ████  ██ ██      ██    ██ ████   ██ ██
██      ██ ████ ██   ███       ██    ██ ██ ██  ██ █████
██      ██  ██  ██  ██ ██      ██    ██ ██  ██ ██ ██
 ██████ ██      ██ ██   ██      ██████  ██   ████ ███████
LOGO
  printf '\n  %sServer-Installation%s %s· %s · %s%s\n' "$bold" "$off" "$grey" "$(hostname)" "$(date '+%d.%m.%Y %H:%M')" "$off"
  printf '  %sProtokoll: %s%s\n' "$grey" "$LOG" "$off"
}

step() {
  local t="$*" i n=${#STEPS[@]} cur=0 bar=''
  for i in "${!STEPS[@]}"; do [[ "$t" == *"${STEPS[i]}"* ]] && { cur=$((i + 1)); break; }; done
  echo "==> $t" 2>/dev/null >>"$LOG" || true
  if [[ $FANCY != 1 ]]; then echo; echo "==> $t"; return; fi
  for ((i = 1; i <= n; i++)); do
    if ((i < cur)); then bar+="${green}●${off} "; elif ((i == cur)); then bar+="${yellow}◉${off} "; else bar+="${grey}·${off} "; fi
  done
  echo; echo
  printf '  %s %s%02d/%02d%s\n' "$bar" "$grey" "$cur" "$n" "$off"
  printf '  %s▍%s %s%s%s\n' "$violet" "$off" "$bold" "$t" "$off"
}
ok()   { echo "✓ $*" 2>/dev/null >>"$LOG" || true; echo "    ${green}●${off} $*"; }
warn() { echo "! $*" 2>/dev/null >>"$LOG" || true; echo "    ${yellow}●${off} $*"; }
die()  { cursor_on; echo "✗ $*" 2>/dev/null >>"$LOG" || true; echo "    ${red}✗ $*${off}" >&2; [[ -s "$LOG" ]] && echo "    ${grey}Protokoll: $LOG${off}" >&2; exit 1; }
note() { echo "    ${grey}│${off} $*"; }
OFFEN=()
later() { warn "$*"; OFFEN+=("$*"); }   # hält die Installation nicht auf, steht am Schluss nochmals

# spin <beschriftung> <befehl …>: Befehl im Hintergrund, Ausgabe ins Protokoll; LED pulsiert, Spinner, Laufzeit und
# die letzte Protokollzeile laufen mit. Fehler: rote LED, letzte Protokollzeilen, Abbruch. Nur für Befehle ohne Eingabe.
spin() {
  local label="$1"; shift
  local t0=$SECONDS rc=0 el mark
  echo "--- $label" >>"$LOG"
  mark=$(wc -l <"$LOG")
  if [[ $FANCY != 1 ]]; then
    echo "    … $label"
    ("$@") >>"$LOG" 2>&1 </dev/null || rc=$?
  else
    ("$@") >>"$LOG" 2>&1 </dev/null &
    local pid=$! i=0 last w
    local fr=(⠋ ⠙ ⠹ ⠸ ⠼ ⠴ ⠦ ⠧ ⠇ ⠏) pulse=(214 220 226 220 214 208 202 208)
    printf '\e[?25l'
    while kill -0 "$pid" 2>/dev/null; do
      el=$((SECONDS - t0))
      w=$(( $(cols) - ${#label} - 22 ))
      last=''
      if ((w > 10)); then last="$(tail -n 1 "$LOG" 2>/dev/null | tr -cd '[:print:]' | sed 's/^[[:space:]]*//; /^--- /d' | cut -c1-"$w")"; fi
      printf '\r\e[2K    \e[38;5;%sm●%s %s%s%s %s %s%02d:%02d%s  %s%s%s' "${pulse[i % 8]}" "$off" "$cyan" "${fr[i % 10]}" "$off" "$label" \
        "$grey" $((el / 60)) $((el % 60)) "$off" "$dim" "$last" "$off"
      i=$((i + 1)); sleep 0.1
    done
    wait "$pid" || rc=$?
    printf '\r\e[2K'; cursor_on
  fi
  el=$((SECONDS - t0))
  if ((rc != 0)) && [[ "${SPIN_SOFT:-0}" == "1" ]]; then
    printf '    %s●%s %s %s(unvollständig, Fehler %s)%s\n' "$yellow" "$off" "$label" "$grey" "$rc" "$off"
    return "$rc"
  fi
  if ((rc == 0)); then
    printf '    %s●%s %s %s%02d:%02d%s\n' "$green" "$off" "$label" "$grey" $((el / 60)) $((el % 60)) "$off"
  else
    printf '    %s●%s %s%s%s %s(Fehler %s)%s\n' "$red" "$off" "$bold" "$label" "$off" "$grey" "$rc" "$off"
    tail -n +$((mark + 1)) "$LOG" | tail -n 12 | sed "s/^/      ${grey}│${off} /"
    die "$label fehlgeschlagen – Details im Protokoll $LOG"
  fi
}

# Abschluss-Box mit gleich breiten Zeilen (Zeichen, nicht Bytes)
box() {
  local l w=0
  for l in "$@"; do ((${#l} > w)) && w=${#l}; done
  if [[ $FANCY != 1 ]]; then echo; printf '%s\n' "$@"; return; fi
  echo
  printf '  %s╭%s╮%s\n' "$violet" "$(printf '─%.0s' $(seq 1 $((w + 4))))" "$off"
  for l in "$@"; do printf '  %s│%s  %s%*s  %s│%s\n' "$violet" "$off" "$l" $((w - ${#l})) '' "$violet" "$off"; done
  printf '  %s╰%s╯%s\n' "$violet" "$(printf '─%.0s' $(seq 1 $((w + 4))))" "$off"
}

# Eingaben auch bei "curl … | bash" vom Terminal lesen
ask() {  # ask <frage> <vorgabe> → Antwort in REPLY
  local q="$1" def="${2:-}"
  if [[ "$YES" == "1" ]]; then REPLY="$def"; return; fi
  [[ -r /dev/tty ]] || die "Keine Eingabe möglich – Hauptdomain über CMX_BASE_DOMAIN und CMX_YES=1 übergeben."
  if [[ -n "$def" ]]; then read -rp "    ${cyan}?${off} $q ${grey}[$def]${off}: " REPLY </dev/tty; REPLY="${REPLY:-$def}"
  else read -rp "    ${cyan}?${off} $q: " REPLY </dev/tty; fi
}
# Auswahl mit Pfeiltasten und Enter oder mit der Ziffer; ohne farbiges Terminal als nummerierte Liste
menu() {  # menu <auswahl> … → Nummer ab 1 in REPLY
  local n=$# i cur=1 k
  if [[ $FANCY != 1 ]]; then
    for ((i = 1; i <= n; i++)); do echo "    $i = ${!i}"; done
    while :; do ask "Auswahl (1-$n)" 1; if [[ "$REPLY" =~ ^[0-9]$ ]] && ((REPLY >= 1 && REPLY <= n)); then return 0; fi; done
  fi
  printf '\e[?25l'
  while :; do
    for ((i = 1; i <= n; i++)); do
      if ((i == cur)); then printf '\r\e[2K  %s▸%s %s%s%s\n' "$yellow" "$off" "$bold" "${!i}" "$off"; else printf '\r\e[2K    %s\n' "${!i}"; fi
    done
    IFS= read -rsn1 k </dev/tty
    if [[ "$k" == $'\e' ]]; then IFS= read -rsn2 -t 0.2 k </dev/tty || k=-; fi
    case "$k" in
      '[A'|OA) cur=$((cur > 1 ? cur - 1 : n)) ;;
      '[B'|OB) cur=$((cur < n ? cur + 1 : 1)) ;;
      [1-9]) if ((k <= n)); then cur=$k; fi ;;
      '') cursor_on; REPLY=$cur; return 0 ;;
    esac
    printf '\e[%dA' "$n"
  done
}
public_ip() {
  local ip; ip="$(curl -4 -fsS --connect-timeout 3 --max-time 6 https://ifconfig.me 2>/dev/null || curl -4 -fsS --max-time 6 https://api.ipify.org 2>/dev/null || true)"
  [[ "$ip" =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}$ ]] || ip="$(ip -4 route get 1.1.1.1 2>/dev/null | awk '{for (i=1;i<=NF;i++) if ($i=="src") {print $(i+1); exit}}')"
  echo "${ip:-SERVER-IP}"
}
# IPv4 eines Namens frisch vom zuständigen Nameserver der Domain (an jedem Zwischenspeicher vorbei: lokaler Resolver,
# 1.1.1.1 usw. halten alte Einträge bis zum Ablauf der TTL). Rückfall: 1.1.1.1, dann der lokale Resolver.
dns_a() {
  local n="$1" z="$1" ns="" ip=""
  if command -v dig >/dev/null; then
    while [[ "$z" == *.* && -z "$ns" ]]; do
      ns="$(dig +time=3 +tries=1 +noall +answer NS "$z" @1.1.1.1 2>/dev/null | awk '$4 == "NS" {print $5; exit}' || true)"
      [[ -n "$ns" ]] || z="${z#*.}"
    done
    # zuständiger Nameserver; folgt einem CNAME, falls nötig, über 1.1.1.1
    [[ -n "$ns" ]] && ip="$(dig +time=3 +tries=1 +short A "$n" @"${ns%.}" 2>/dev/null | grep -E '^[0-9]+(\.[0-9]+){3}$' | head -1 || true)"
    [[ -n "$ip" ]] || ip="$(dig +time=3 +tries=1 +short A "$n" @1.1.1.1 2>/dev/null | grep -E '^[0-9]+(\.[0-9]+){3}$' | head -1 || true)"
  else  # die Fragen kommen vor den Grundpaketen, dig fehlt dann vielleicht noch: 1.1.1.1 über HTTPS
    ip="$(curl -4 -fsS -m 5 -H 'accept: application/dns-json' "https://1.1.1.1/dns-query?name=$n&type=A" 2>/dev/null | grep -oE '"data":"[0-9]+(\.[0-9]+){3}"' | head -1 | cut -d'"' -f4 || true)"
  fi
  [[ -n "$ip" ]] || ip="$(getent ahostsv4 "$n" | awk 'NR==1 {print $1}' || true)"
  echo "$ip"
}
dns_missing() {  # dns_missing <name> … → Namen, die nicht auf diesen Server zeigen (gleichzeitig abgefragt)
  local d t; t="$(mktemp -d)"
  for d in "$@"; do { dns_a "$d" > "$t/$d"; } & done; wait
  for d in "$@"; do [[ -s "$t/$d" && " $(hostname -I) $server_ip " == *" $(cat "$t/$d") "* ]] || echo "$d"; done
  rm -rf "$t"
}
valid_domain() { [[ "$1" =~ ^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$ ]]; }
set_env() {  # set_env <datei> <schlüssel> <wert>
  if grep -q "^$2=" "$1"; then sed -i "s|^$2=.*|$2=$3|" "$1"; else printf '%s=%s\n' "$2" "$3" >> "$1"; fi
}

env_line() { sed -n "s/^$2=//p" "$1" 2>/dev/null | tail -n 1; }  # env_line <datei> <schlüssel> → Wert
# Adresse, von der aus die laufende SSH-Sitzung kommt (leer = keine). sudo entfernt SSH_CLIENT/SSH_CONNECTION aus der
# Umgebung (Abbruch am 24.12.2026), darum bei den Elternprozessen nachsehen: die Shell der Anmeldung kennt sie noch.
ssh_source() {
  local pp=$$ v
  while [[ "$pp" =~ ^[0-9]+$ ]] && ((pp > 1)); do
    v="$({ tr '\0' '\n' <"/proc/$pp/environ" | sed -n 's/^SSH_\(CLIENT\|CONNECTION\)=\([^ ]*\).*/\2/p'; } 2>/dev/null || true)"
    if [[ -n "$v" ]]; then echo "${v%%$'\n'*}"; return 0; fi
    pp="$(awk '/^PPid:/ {print $2}' "/proc/$pp/status" 2>/dev/null || true)"
  done
}

# ---------------------------------------------------------------------------------------------------------
banner
step "System prüfen"
[[ $EUID -eq 0 ]] || die "Bitte als root ausführen: curl -fsSL $RAW/main/install.sh | sudo bash"
umask_old="$(umask)"; umask 077; : >>"$LOG"; umask "$umask_old"
echo "=== $(date -Is) install.sh" >>"$LOG"
[[ -r /etc/os-release ]] || die "Unbekanntes Betriebssystem."
. /etc/os-release
case "${ID}:${VERSION_ID}" in
  ubuntu:22.04|ubuntu:24.04|debian:12) ok "$PRETTY_NAME" ;;
  *) die "Nicht unterstützt: ${PRETTY_NAME:-$ID}. Unterstützt: Ubuntu 22.04/24.04, Debian 12." ;;
esac
[[ "$(dpkg --print-architecture)" == "amd64" ]] || die "Nur amd64 (x86_64) wird unterstützt."
mem_mb=$(( $(awk '/MemTotal/ {print $2}' /proc/meminfo) / 1024 ))
disk_gb=$(( $(df -Pk / | awk 'NR==2 {print $4}') / 1024 / 1024 ))
(( mem_mb >= RAM_MIN * 1000 - 500 ))    || die "Zu wenig Arbeitsspeicher: ${mem_mb} MB (mindestens $RAM_MIN GB, empfohlen $RAM_GUT GB)."
(( mem_mb >= RAM_SOLL * 1000 - 1000 ))  || warn "Nur ${mem_mb} MB RAM – mit allen Zusatzdiensten sind mindestens $RAM_SOLL GB nötig, empfohlen $RAM_GUT GB."
(( disk_gb >= DISK_MIN ))   || die "Zu wenig freier Speicher: ${disk_gb} GB (mindestens $DISK_MIN GB, empfohlen $DISK_GUT GB)."
(( disk_gb >= DISK_SOLL - 20 ))  || warn "Nur ${disk_gb} GB frei – mit allen Zusatzdiensten sind mindestens $DISK_SOLL GB nötig, empfohlen $DISK_GUT GB."
cpus=$(nproc 2>/dev/null || echo 1)
(( cpus >= CPU_SOLL )) || warn "Nur ${cpus} CPU-Kerne – mit allen Zusatzdiensten sind mindestens $CPU_SOLL nötig, empfohlen $CPU_GUT."
# Tausendertrennung mit Punkt (48174 → 48.174), jeweils mit Mindestwert zum Vergleich
thou() { printf '%s' "$1" | sed -e ':a' -e 's/\([0-9]\)\([0-9]\{3\}\)\($\|\.\)/\1.\2\3/;ta'; }
ok "CPU $(thou "$cpus") $( (( cpus == 1 )) && echo Kern || echo Kerne) ${grey}· mindestens $CPU_SOLL, empfohlen $CPU_GUT${off}"
ok "RAM $(thou "$mem_mb") MB ${grey}· mindestens $RAM_SOLL GB, empfohlen $RAM_GUT GB${off}"
ok "Freier Speicher $(thou "$disk_gb") GB ${grey}· mindestens $DISK_SOLL GB, empfohlen $DISK_GUT GB${off}"

# Bestehende Installation = Konfiguration und Secrets vorhanden. Nur eine .env ohne Secrets heisst: Die Einrichtung brach
# mitten in den Fragen ab (24.12.2026). Dann gilt der Server als neu, sonst fehlten Einstellungen ohne Hinweis.
fresh=1; half=0
if [[ -f "$DIR/deploy/.env" ]]; then
  if [[ -s "$DIR/deploy/secrets/instance_key" || -s "$DIR/deploy/secrets/db_password" ]]; then fresh=0; else half=1; fi
fi
if [[ $fresh -eq 1 ]]; then
  for p in 80 443; do
    if ss -Hltn "sport = :$p" | grep -q .; then die "Port $p ist schon belegt (anderer Webserver?). CMX One braucht 80 und 443."; fi
  done
  ok "Ports 80 und 443 frei"
  [[ $half -eq 0 ]] || warn "Die letzte Einrichtung wurde nicht fertig – sie wird jetzt zu Ende geführt."
else
  warn "Bestehende Installation in $DIR gefunden – Konfiguration und Secrets bleiben erhalten."
fi

# ---------------------------------------------------------------------------------------------------------
# Zuerst alles fragen, danach ohne Eingabe bis zum Ende (Reiny, 27.12.2026).
# Zugang in EINEM Durchlauf (Entscheid 13.12.2026): Der Partner meldet sich in einem zweiten Fenster mit seinem Schlüssel
# an; das Skript erkennt die Anmeldung im SSH-Protokoll (passender Fingerabdruck). Das ist die letzte Frage vor der
# Zusammenfassung und geht nicht später: Gleich nach «Jetzt installieren» werden root-, Passwort- und fremde SSH-Anmeldungen
# gesperrt. Klappt die Anmeldung nicht, wird nichts gesperrt (anderer Schlüssel mit [n], Abbruch mit [q], 15 Minuten).
# Die bestätigten Angaben bleiben bis zum Schluss in $ANGABEN: Bricht etwas ab, setzt der nächste Aufruf (sudo cmx-install
# oder das Skript) damit fort.
# Überspringen (automatisierte Bereitstellung): CMX_YES=1 oder CMX_SKIP_BOOTSTRAP=1.
BOOT_STATE=/etc/cmx-bootstrap-user
ANGABEN=/root/.cmx-install-angaben
# Skript als Befehl ablegen (erneuter Aufruf ohne Download: sudo cmx-install)
save_installer() {
  local src="${BASH_SOURCE[0]:-}" dst=/usr/local/bin/cmx-install
  if [[ -f "$src" ]]; then [[ "$(readlink -f -- "$src")" == "$dst" ]] || install -m 755 -- "$src" "$dst"
  elif curl -fsSL "$RAW/main/install.sh" -o "$dst.neu"; then chmod 755 "$dst.neu"; mv -f "$dst.neu" "$dst"
  else rm -f "$dst.neu"; warn "Befehl »sudo cmx-install« nicht gespeichert (GitHub nicht erreichbar)"; fi
}
# Schon abgelegt: auf den Stand dieses Aufrufs bringen, sonst behielte »sudo cmx-install« alte Fehler
[[ ! -f /usr/local/bin/cmx-install ]] || save_installer
BOOT_SSHD=/etc/ssh/sshd_config.d/00-cmx-bootstrap.conf
valid_hostname() {
  local h="$1" l; (( ${#h} <= 253 )) && [[ "$h" =~ ^[a-zA-Z0-9]([a-zA-Z0-9.-]*[a-zA-Z0-9])?$ && "$h" != *..* ]] || return 1
  IFS='.' read -r -a _labels <<< "$h"
  for l in "${_labels[@]}"; do (( ${#l} <= 63 )) && [[ "$l" != -* && "$l" != *- ]] || return 1; done
}

# Prüfen, ob sich der neue Benutzer seit <t0> mit genau diesem Schlüssel per SSH angemeldet hat (OpenSSH protokolliert
# „Accepted publickey for <user> from … ssh2: ED25519 SHA256:…“; sshd-session ab OpenSSH 9.8)
key_login_seen() {  # key_login_seen <user> <fingerabdruck|leer> <t0>
  local lines
  lines="$( { journalctl --since "@$3" -o cat _COMM=sshd + _COMM=sshd-session 2>/dev/null; [[ -r /var/log/auth.log ]] && tail -n 400 /var/log/auth.log; } \
    | grep -F "Accepted publickey for $1 from" || true)"
  [[ -n "$lines" ]] || return 1
  [[ -z "$2" ]] || grep -qF "$2" <<< "$lines"
}
key_fp() { printf '%s\n' "$1" | ssh-keygen -l -f /dev/stdin 2>/dev/null | awk '{print $2}'; }
tty_read() { local __v="$1"; shift; IFS= read -r -p "$*" "$__v" </dev/tty || die "Eingabe abgebrochen."; }
read_key() {  # read_key → pub_key (geprüft)
  local v
  while :; do
    note "Öffentlichen SSH-Schlüssel vollständig einfügen (eine Zeile, z. B. ssh-ed25519 AAAA… name):"
    [[ -z "${pub_key:-}" ]] || note "${grey}Enter = bisherigen Schlüssel behalten (… $(key_mark "$pub_key"))${off}"
    tty_read v "    ${cyan}›${off} "
    pub_key="${v:-${pub_key:-}}"
    if [[ "$pub_key" =~ ^(ssh-ed25519|ecdsa-sha2-nistp256|ecdsa-sha2-nistp384|ecdsa-sha2-nistp521|rsa-sha2-512|ssh-rsa)[[:space:]]+[A-Za-z0-9+/]+={0,3}([[:space:]].*)?$ ]] \
      && [[ -n "$(key_fp "$pub_key")" ]]; then return 0; fi
    warn "Das ist kein gültiger öffentlicher Schlüssel (er beginnt mit ssh-ed25519 …, nicht mit -----BEGIN). Bitte nochmals."
    pub_key=''
  done
}
# Name der Schlüsseldatei auf dem Rechner des Partners. Leer, der Name aus dem Schlüssel selbst (z. B. «CMX One») oder
# etwas, das kein Dateiname sein kann: key_file='' – der Anmeldebefehl sucht die Datei dann selbst (24.12.2026)
read_keyfile() {  # read_keyfile → key_file ('' = selbst suchen, sonst Pfad auf dem Rechner des Partners)
  local v comment
  comment="$(sed -E 's/^[^[:space:]]+[[:space:]]+[^[:space:]]+[[:space:]]*//; s/[[:space:]]+$//' <<< "$pub_key")"
  note "Wie heisst die Datei deines Schlüssels auf deinem Rechner? Du weisst es nicht? Einfach Enter, sie wird gesucht."
  tty_read v "    ${cyan}?${off} Dateiname in ~/.ssh ${grey}(z. B. cmx-one)${off} ${grey}[leer = selbst suchen]${off}: "
  v="$(sed -E "s/^[[:space:]\"']+//; s/[[:space:]\"']+$//" <<< "$v")"; v="${v%.pub}"
  key_file=''
  [[ -n "$v" ]] || return 0
  if [[ "${v,,}" == "${comment,,}" || ! "$v" =~ ^[A-Za-z0-9._@~/+-]{1,200}$ ]]; then
    note "»$v« ist kein Dateiname, sondern vermutlich die Bezeichnung im Schlüssel. Kein Problem: Die Datei wird gesucht."
    return 0
  fi
  if [[ "$v" == */* ]]; then key_file="$v"; else key_file="~/.ssh/$v"; fi
}
key_mark() { local b; b="$(awk '{print $2}' <<< "$1")"; [[ ${#b} -gt 40 ]] && b="${b: -40}"; echo "$b"; }  # eindeutiges Ende des Schlüssels
add_key() {  # add_key <user> <schlüssel>
  local home_dir grp ak blob
  home_dir="$(getent passwd "$1" | cut -d: -f6)"; grp="$(id -gn "$1")"
  [[ -n "$home_dir" && -d "$home_dir" ]] || die "Home-Verzeichnis von $1 fehlt."
  install -d -m 700 -o "$1" -g "$grp" "$home_dir/.ssh"
  ak="$home_dir/.ssh/authorized_keys"
  [[ -e "$ak" ]] || install -m 600 -o "$1" -g "$grp" /dev/null "$ak"
  [[ -f "$ak" && ! -L "$ak" ]] || die "authorized_keys ist keine reguläre Datei."
  blob="$(awk '{print $2}' <<< "$2")"
  awk -v k="$blob" '$2 == k {f=1} END {exit !f}' "$ak" || printf '%s\n' "$2" >> "$ak"
  chown "$1:$grp" "$home_dir/.ssh" "$ak"; chmod 700 "$home_dir/.ssh"; chmod 600 "$ak"
}


# Benutzer mit Schlüssel und sudo anlegen: nötig für die Probe-Anmeldung. Gesperrt wird hier noch nichts.
create_user() {
  local sud
  id "$boot_user" >/dev/null 2>&1 || { useradd --create-home --shell /bin/bash --user-group "$boot_user"; ok "Benutzer $boot_user angelegt"; }
  add_key "$boot_user" "$pub_key"
  ok "SSH-Schlüssel eingetragen"
  sud="$(mktemp /etc/sudoers.d/.cmx-XXXXXX)"
  printf '%s ALL=(ALL:ALL) NOPASSWD: ALL\n' "$boot_user" > "$sud"; chmod 440 "$sud"
  visudo -cf "$sud" >/dev/null || { rm -f "$sud"; die "sudoers-Konfiguration ungültig."; }
  mv -f "$sud" "/etc/sudoers.d/90-cmx-$boot_user"
  ok "sudo ohne Passwort für $boot_user"
  # In dieser Einrichtung schon ein anderer Name angelegt und dann geändert: dessen sudo-Recht wieder entfernen
  [[ -z "${made_user:-}" || "$made_user" == "$boot_user" ]] || rm -f "/etc/sudoers.d/90-cmx-$made_user"
  made_user="$boot_user"
  printf '%s\n%s\n%s\n%s\n' "$boot_user" "$(key_fp "$pub_key")" "$key_file" "$(key_mark "$pub_key")" > "$BOOT_STATE"; chmod 600 "$BOOT_STATE"
  save_installer
}
probe_login() {
  local boot_fp mark_key ip="$server_ip" t0 w0 fr pulse i el k
  boot_fp="$(key_fp "$pub_key")"; mark_key="$(key_mark "$pub_key")"
  # Bereits per Schlüssel als dieser Benutzer hier (sudo cmx-install aus einer SSH-Sitzung)? Dann ist der Nachweis erbracht.
  local proven=0
  if [[ "${SUDO_USER:-}" == "$boot_user" ]]; then
    [[ -z "$(ssh_source)" ]] || proven=1
  fi

  if ((proven == 0)); then
    # Nachweis: der Partner meldet sich in einem zweiten Terminal mit seinem Schlüssel an; erst dann wird gesperrt
    note "Letzter Handgriff vor der Installation: Wir prüfen, ob dein Schlüssel funktioniert. Das geht nur jetzt, denn gleich"
    note "zu Beginn der Installation werden root und Passwörter gesperrt. Sonst wärst du ausgesperrt."
    note "Öffne auf deinem Rechner ein ${bold}zweites Terminal${off} und melde dich an:"
    show_login() {
      local alias find='' idf="$key_file"
      alias="${new_host%%.*}"
      # Dateiname unbekannt: auf dem Rechner des Partners die .pub-Datei mit genau diesem Schlüssel suchen (bash und zsh)
      [[ -n "$key_file" || -z "$mark_key" ]] || find="grep -lF '$mark_key' ~/.ssh/*.pub | head -1 | sed 's/\\.pub\$//'"
      # Ohne Rahmen/Einrückung, damit Copy & Paste 1:1 funktioniert
      if [[ -n "$find" ]]; then
        echo; echo "ssh -i \"\$($find)\" $boot_user@$ip"; echo
        note "Kopiere die ganze Zeile, sie findet deinen Schlüssel selbst. ${grey}(Windows: ssh -i ~/.ssh/DATEINAME $boot_user@$ip)${off}"
      else
        box "ssh ${key_file:+-i $key_file }$boot_user@$ip"
      fi
      note "Fragt ssh nach einem Passwort, passt der Schlüssel nicht: dort mit Ctrl+C abbrechen und hier ${bold}n${off} drücken."
      note "${grey}Dauerhaft bequemer – diesen Block komplett kopieren und auf deinem Rechner ins Terminal einfügen,${off}"
      note "${grey}danach reicht »ssh $alias«:${off}"
      echo
      if [[ -n "$find" ]]; then
        idf="\"\$k\""
        echo "k=\"\$($find)\"; [ -n \"\$k\" ] && cat >> ~/.ssh/config <<EOF || echo 'Schlüssel nicht gefunden'"
      else
        echo "cat >> ~/.ssh/config <<'EOF'"
      fi
      echo ""
      echo "Host $alias"
      echo "  HostName $ip"
      echo "  User $boot_user"
      if [[ -n "$idf" ]]; then echo "  IdentityFile $idf"; echo "  IdentitiesOnly yes"; fi
      echo "EOF"
      echo
    }
    show_login
    note "Danach geht es hier von selbst weiter. ${grey}[n] anderen Schlüssel eingeben · [q] abbrechen${off}"
    t0=$(( $(date +%s) - 5 )); w0=$SECONDS; fr=(⠋ ⠙ ⠹ ⠸ ⠼ ⠴ ⠦ ⠧ ⠇ ⠏); pulse=(214 220 226 220 214 208 202 208); i=0
    [[ $FANCY == 1 ]] && printf '\e[?25l'
    while ! key_login_seen "$boot_user" "$boot_fp" "$t0"; do
      el=$((SECONDS - w0))
      if ((el > 900)); then
        cursor_on; echo
        die "Nach 15 Minuten keine Anmeldung mit dem Schlüssel – nichts gesperrt. Schlüssel prüfen und »sudo cmx-install« oder das Skript erneut starten."
      fi
      if [[ $FANCY == 1 ]]; then
        printf '\r\e[2K    \e[38;5;%sm●%s %s%s%s Warte auf die Anmeldung als %s %s%02d:%02d%s' "${pulse[i % 8]}" "$off" "$cyan" "${fr[i % 10]}" "$off" "$boot_user" "$grey" $((el / 60)) $((el % 60)) "$off"
      fi
      k=''; IFS= read -rsn1 -t 0.25 k </dev/tty || true; i=$((i + 1))
      case "$k" in
        n|N)
          cursor_on; printf '\r\e[2K'
          read_key; read_keyfile; add_key "$boot_user" "$pub_key"; boot_fp="$(key_fp "$pub_key")"; mark_key="$(key_mark "$pub_key")"
          printf '%s\n%s\n%s\n%s\n' "$boot_user" "$boot_fp" "$key_file" "$mark_key" > "$BOOT_STATE"
          ok "Neuer Schlüssel eingetragen – bitte im zweiten Terminal nochmals anmelden"
          show_login
          [[ $FANCY == 1 ]] && printf '\e[?25l' ;;
        q|Q) cursor_on; echo; die "Abgebrochen – nichts gesperrt. Weiter mit »sudo cmx-install« oder dem Skript." ;;
      esac
    done
    cursor_on; [[ $FANCY == 1 ]] && printf '\r\e[2K'
    ok "Anmeldung als $boot_user mit deinem Schlüssel erkannt"
  else
    ok "Diese Sitzung läuft bereits als $boot_user per SSH-Schlüssel"
  fi
}

valid_mail() { [[ "$1" =~ ^[^@[:space:]]+@[^@[:space:]]+\.[A-Za-z]{2,}$ ]]; }
valid_user() { [[ "$1" =~ ^[a-z_][a-z0-9_-]{0,31}$ && "$1" != root ]]; }
valid_tz() { [[ "$1" == [yY] ]] || timedatectl list-timezones | grep -Fx -- "$1" >/dev/null; }
# dieselben Regeln wie Pocket ID, damit die Angaben später nicht abgelehnt werden
valid_first() { [[ -n "$1" ]] && valid_last "$1"; }
valid_last() { ((${#1} <= 50)); }
valid_login() { ((${#1} <= 50)) && [[ "$1" =~ ^[a-zA-Z0-9]([a-zA-Z0-9_.@-]*[a-zA-Z0-9])?$ ]]; }
ask_ok() {  # ask_ok <prüfung> <hinweis> <frage> <vorgabe> → REPLY, fragt bis zu einer gültigen Antwort
  while :; do ask "$3" "$4"; if "$1" "$REPLY"; then return 0; fi; warn "$2"; done
}
ask_access() {
  note "${bold}Server und dein SSH-Zugang${off}"
  ask_ok valid_hostname "Ungültiger Hostname." "Hostname" "${new_host:-$(hostnamectl --static 2>/dev/null || hostname)}"; new_host="$REPLY"
  ask_ok valid_tz "Unbekannte Zeitzone, z. B. Europe/Zurich." "Zeitzone (y = Zürich, sonst Name)" "${tz:-$(timedatectl show -p Timezone --value)}"; tz="$REPLY"
  [[ "$tz" != [yY] ]] || tz=Europe/Zurich
  ask_ok valid_user "Nur Kleinbuchstaben, Ziffern, - und _ (nicht root)." "Benutzername auf dem Server" "${boot_user:-cloudmeister}"; boot_user="$REPLY"
  read_key
  read_keyfile
}
ask_domain() {
  # Fest vorgegeben (Entscheid 13.12.2026): nur die Hauptdomain ist wählbar, alles andere hängt daran
  local def="${base:-}"
  if [[ "$YES" != "1" ]]; then
    echo; note "${bold}Hauptdomain${off}, z. B. beispiel.ch. Daraus entstehen one.beispiel.ch (App), login.beispiel.ch (Anmeldung) und"
    note "<dienst>.beispiel.ch (Zusatzdienste). Am einfachsten im DNS: *.beispiel.ch als A-Eintrag auf ${bold}$server_ip${off}."
  fi
  base="${CMX_BASE_DOMAIN:-}"
  if [[ -z "$base" && -n "${CMX_DOMAIN:-}" ]]; then  # alte Aufrufe: CMX_DOMAIN=one.beispiel.ch
    base="${CMX_DOMAIN#*.}"; warn "CMX_DOMAIN ist veraltet – verwende CMX_BASE_DOMAIN=$base (App: one.$base)."
  fi
  base="$(echo "${base:-}" | tr 'A-Z' 'a-z')"; base="${base#one.}"
  if [[ -z "$def" && $half -eq 1 ]]; then def="$(env_line "$DIR/deploy/.env" CMX_BASE_DOMAIN)"; fi
  if [[ -z "$def" ]]; then
    # Vorgabe aus dem Hostnamen: cloudmeister.one → cloudmeister.one, srv1.cloudmeister.one → cloudmeister.one
    def="$(echo "${new_host:-$(hostnamectl --static 2>/dev/null || hostname)}" | tr 'A-Z' 'a-z')"; def="${def#one.}"
    [[ "$def" == *.*.* ]] && def="${def#*.}"
  fi
  valid_domain "$def" || def=""
  while ! valid_domain "$base"; do
    ask "Hauptdomain" "$def"; base="$(echo "$REPLY" | tr 'A-Z' 'a-z')"; base="${base#one.}"
    valid_domain "$base" || { [[ "$YES" == "1" ]] && die "CMX_BASE_DOMAIN ungültig: $base"; warn "Ungültige Domain."; }
  done
  domain="one.$base"; login="login.$base"
}
# Alle Adressen gleich hier prüfen, nicht erst, wenn sie gebraucht werden
check_dns() {
  local core rest miss d
  dns_state="nicht geprüft"
  [[ "${CMX_SKIP_DNS_CHECK:-0}" != "1" ]] || return 0
  while :; do
    core="$(dns_missing "$domain" "$login")"; rest=""
    if [[ $fresh -eq 1 ]]; then rest="$(dns_missing $(for d in $DNS_DIENSTE $DNS_WEITERE; do echo "$d.$base"; done))"; fi
    if [[ -z "$core$rest" ]]; then dns_state="${green}●${off} alle zeigen auf diesen Server"; ok "DNS: alle Adressen zeigen auf diesen Server"; return 0; fi
    miss="$(echo $core $rest)"
    if [[ "$YES" == "1" ]]; then
      [[ -z "$core" ]] || die "DNS für ${core//$'\n'/, } prüfen (oder CMX_SKIP_DNS_CHECK=1)."
      warn "Zeigen nicht auf diesen Server: $miss"; return 0
    fi
    warn "Zeigen noch nicht auf diesen Server: $miss"
    note "Beim Domain-Anbieter eintragen:  ${bold}*.${base:-${login#*.}}${off}  →  A  →  ${bold}$server_ip${off}   ${grey}(dauert manchmal einige Minuten)${off}"
    if [[ -n "$core" ]]; then
      ask "Enter = erneut prüfen, q = abbrechen" ""
    else
      ask "Enter = erneut prüfen, w = weiter und fehlende Zusatzdienste später einrichten, q = abbrechen" ""
      if [[ "$REPLY" == [wW] ]]; then dns_state="${yellow}●${off} fehlen noch: $miss"; return 0; fi
    fi
    [[ "$REPLY" != [qQ] ]] || die "Abgebrochen. Nach dem DNS-Eintrag einfach erneut starten."
    resolvectl flush-caches 2>/dev/null || true   # auch der lokale Resolver soll den neuen Eintrag nicht mehr verdecken
  done
}
# Konto des ersten Administrators; dieselbe E-Mail erhält nach der Einrichtung die Übersicht (nie Passwörter)
ask_admin() {
  echo; note "${bold}Dein Administratorkonto${off} für die Anmeldung an CMX One und allen Diensten"
  ask_ok valid_first "Bitte einen Vornamen eingeben." "Vorname" "${adm_first:-}"; adm_first="$REPLY"
  ask_ok valid_last "Der Nachname ist zu lang." "Nachname" "${adm_last:-}"; adm_last="$REPLY"
  ask_ok valid_mail "Keine gültige E-Mail-Adresse." "Deine E-Mail (bei einem anderen Anbieter, nicht auf diesem Server)" "${adm_mail:-${CMX_OPERATOR_EMAIL:-}}"; adm_mail="$REPLY"
  adm_user="${adm_user:-$(printf '%s' "$adm_first" | sed -E 's/ä|Ä/ae/g; s/ö|Ö/oe/g; s/ü|Ü/ue/g; s/é|è|ê|É|È|Ê/e/g; s/à|â|À|Â/a/g; s/ß/ss/g' | tr 'A-Z' 'a-z' | tr -cd 'a-z0-9')}"
  ask_ok valid_login "Benutzername: nur Buchstaben und Ziffern." "Benutzername" "${adm_user:-admin}"; adm_user="$REPLY"
}
# Postfach je Benutzer (15.12.2026): jeder CMX-Benutzer erhält bei der ersten Anmeldung automatisch ein Postfach
ask_scheme() {
  local def=1
  case "${scheme:-}" in vorname.nachname) def=2 ;; nachname) def=3 ;; esac
  echo; note "Jeder Benutzer erhält automatisch ein Postfach unter @$base. Wie sollen die Adressen aussehen?"
  note "${grey}1 = vorname@$base (Standard)   2 = vorname.nachname@$base   3 = nachname@$base${off}"
  ask "Adressschema (1/2/3)" "$def"
  case "$REPLY" in 2) scheme=vorname.nachname ;; 3) scheme=nachname ;; *) scheme=vorname ;; esac
}
# öffentlicher Wiederherstellungsschlüssel des Betreibers (age1…), siehe docs/WIEDERHERSTELLUNGSSCHLUESSEL.md
valid_rec() { [[ -z "$1" || "$1" =~ ^(age1[0-9a-z]+[[:space:]]*)+$ ]]; }
ask_rec() {
  echo; note "Optional: Hast du einen Betreiber-Schlüssel (age1…)? Damit wird der Instanzschlüssel automatisch verschlüsselt gesichert."
  note "${grey}Keinen? Einfach Enter – der Instanzschlüssel wird dir am Schluss angezeigt, dann im Passwort-Manager sichern.${off}"
  while :; do
    ask "Betreiber-Schlüssel (age1…, leer = selbst sichern)" "${rec:-}"; rec="$REPLY"; [[ "$rec" != "-" ]] || rec=''
    valid_rec "$rec" && return 0; warn "Kein gültiger age-Schlüssel."; rec=''
  done
}
# NetBird (VPN, 20.12.2026): Verwaltung und SSH nur noch über vpn.<Domain>. Notzugang: feste IP-Adressen, die trotzdem
# immer durchkommen (falls NetBird ausfällt). Vorgabe: die Adresse, von der diese Installation läuft.
ask_notzugang() {  # ask_notzugang <hauptdomain> → notzugang
  local nz="${notzugang:-${CMX_NOTZUGANG_IPS:-}}" ip bad v4='^[0-9]{1,3}(\.[0-9]{1,3}){3}(/[0-9]{1,2})?$'
  if [[ -z "$nz" ]]; then nz="$(ssh_source)"; [[ "$nz" =~ $v4 ]] || nz=""; fi
  if [[ "$YES" != "1" ]]; then
    echo; note "Verwaltung und SSH sind später nur über das VPN (vpn.$1) erreichbar. Notzugang ohne VPN für feste IP-Adressen"
    note "${grey}(z. B. Büro mit fester IP; mehrere mit Leerzeichen; - = kein Notzugang)${off}"
  fi
  while :; do
    [[ "$YES" == "1" ]] || { ask "Notzugang (IPv4)" "$nz"; nz="$REPLY"; [[ "$nz" != "-" ]] || nz=""; }
    notzugang=''; bad=''
    for ip in $nz; do if [[ "$ip" =~ $v4 ]]; then notzugang+="${notzugang:+ }$ip"; else bad+=" $ip"; fi; done
    [[ -n "$bad" ]] || return 0
    warn "Keine IPv4-Adresse:$bad"; [[ "$YES" != "1" ]] || return 0
    nz="$notzugang"
  done
}

# Erster Administrator (27.12.2026): Solange Pocket ID keinen Benutzer hat, kann jeder, der die Einrichtungsseite öffnet,
# Administrator werden. Darum legt der Installer das Konto selbst an, bevor die Anmeldung aus dem Internet erreichbar ist,
# und zeigt am Schluss einen einmaligen Anmeldelink für den Passkey. Ändert eine neue Version etwas daran (wie Pocket ID 3:
# /setup entfernt), scheitert scripts/check-pocketid-setup.mjs in der CI.
pocket_api() {  # pocket_api <curl-optionen …> → Antwort mit angehängtem « HTTP<code>»
  local port; port="$(env_line "$DIR/deploy/.env" CMX_POCKETID_PORT)"
  curl -s --max-time 15 -w ' HTTP%{http_code}' "$@" "http://127.0.0.1:${port:-1411}/api/signup/setup" 2>/dev/null || true
}
# Gibt es schon einen Administrator? open = noch keiner, done = vorhanden, unknown = keine klare Auskunft
admin_state() { case "$(pocket_api "$@")" in *" HTTP204") echo open ;; *setup_not_available*) echo done ;; *) echo unknown ;; esac; }
# Legt das Konto mit den Angaben vom Anfang an. Der Merker hält den Namen, bis der Passkey-Link gebraucht wurde (auch über
# einen Abbruch hinweg). Lehnt Pocket ID die Angaben wider Erwarten ab, wird hier nochmals gefragt: ohne Konto weiterzulaufen
# hiesse, dass es jeder andere anlegen kann.
create_admin() {
  while [[ "$(admin_state --retry 3 --retry-connrefused)" == "open" ]]; do
    [[ -n "${adm_user:-}" ]] || ask_admin
    # Angaben über stdin, nie als Argument; die Antwort enthält eine Sitzung und wird nur auf den Status geprüft
    if [[ "$(python3 -c 'import json,sys; print(json.dumps(dict(zip(("firstName", "lastName", "email", "username"), sys.stdin.buffer.read().decode().split("\n")), locale="de")))' \
      <<<"$adm_first"$'\n'"$adm_last"$'\n'"$adm_mail"$'\n'"$adm_user" | pocket_api -H 'Content-Type: application/json' --data-binary @-)" == *" HTTP200" ]]; then
      (umask 077; printf '%s\n' "$adm_user" > "$DIR/deploy/secrets/.admin_ohne_passkey")
      ok "Administrator «$adm_user» angelegt"; return 0
    fi
    warn "Pocket ID hat die Angaben nicht angenommen – bitte nochmals."; adm_user=''
  done
}

# Was ist zu fragen? Zugang: nur solange er nicht abgesichert ist. Konto: nur solange es keinen Administrator gibt.
boot=0; need_admin=0; need_nz=0
if [[ "$YES" != "1" ]]; then
  if [[ "${CMX_SKIP_BOOTSTRAP:-0}" != "1" && ! -f "$BOOT_SSHD" ]]; then boot=1; fi
  if [[ $fresh -eq 1 || "$(admin_state)" == "open" ]]; then need_admin=1; fi
  if [[ $fresh -eq 0 ]] && ! grep -q '^CMX_NOTZUGANG_IPS=' "$DIR/deploy/.env"; then need_nz=1; fi   # nie gefragt: ältere Installation
fi
ask_all() {
  # Hier kommt später die Paketauswahl hin (samt der Frage nach dem Mailserver)
  if [[ $boot -eq 1 ]]; then ask_access; fi
  if [[ $fresh -eq 1 ]]; then ask_domain; check_dns; else base="$(env_line "$DIR/deploy/.env" CMX_BASE_DOMAIN)"; fi
  if [[ $need_admin -eq 1 ]]; then ask_admin; fi
  if [[ $fresh -eq 1 ]]; then
    if [[ -z "${CMX_MAIL_ADDRESS_SCHEME:-}" ]]; then ask_scheme; fi
    if [[ -z "${CMX_RECOVERY_RECIPIENTS:-}" ]]; then ask_rec; fi
  fi
  if [[ $fresh -eq 1 || $need_nz -eq 1 ]]; then ask_notzugang "$base"; fi
}
summary() {
  local l
  row() { printf '    %s' "$1"; printf '%*s%s\n' $((21 - ${#1})) '' "$2"; }
  echo
  if [[ $boot -eq 1 ]]; then
    row "Hostname" "$new_host"; row "Zeitzone" "$tz"; row "Benutzer" "$boot_user"
    row "SSH-Schlüssel" "${green}●${off} Anmeldung getestet"
  fi
  if [[ $fresh -eq 1 ]]; then row "Hauptdomain" "$base"; row "Adressen" "$dns_state"; fi
  if [[ $need_admin -eq 1 ]]; then row "Dein Konto" "$adm_first $adm_last ($adm_user)"; row "Deine E-Mail" "$adm_mail"; fi
  if [[ $fresh -eq 1 ]]; then row "Postfächer" "$scheme@$base"; row "Betreiber-Schlüssel" "${rec:-keiner}"; fi
  if [[ $fresh -eq 1 || $need_nz -eq 1 ]]; then row "Notzugang" "${notzugang:-keiner}"; fi
  echo
  note "Ab jetzt läuft alles ohne weitere Eingabe. Lass dieses Fenster offen; am Schluss findest du hier deinen Anmeldelink."
  echo
}
VARS=(new_host tz boot_user pub_key key_file base adm_first adm_last adm_mail adm_user scheme rec notzugang)
save_answers() { local v; (umask 077; for v in "${VARS[@]}"; do printf '%s=%q\n' "$v" "${!v:-}"; done > "$ANGABEN"); }

server_ip="$(public_ip)"
scheme="${CMX_MAIL_ADDRESS_SCHEME:-}"; rec="${CMX_RECOVERY_RECIPIENTS:-}"
if [[ $fresh -eq 0 ]]; then domain="$(env_line "$DIR/deploy/.env" CMX_PUBLIC_HOST)"; login="$(env_line "$DIR/deploy/.env" CMX_LOGIN_HOST)"; fi
again=0
if [[ "$YES" != "1" && -s "$ANGABEN" ]]; then . "$ANGABEN"; again=1; fi
if [[ "$YES" == "1" ]]; then
  if [[ $fresh -eq 1 ]]; then
    step "Angaben"
    ask_domain
    adm_mail="$(echo "${CMX_OPERATOR_EMAIL:-}" | tr 'A-Z' 'a-z')"
    [[ -z "$adm_mail" ]] || valid_mail "$adm_mail" || { warn "Ungültige E-Mail – keine Übersicht"; adm_mail=""; }
    valid_rec "$rec" || { warn "Kein gültiger age-Schlüssel – wird nicht verwendet"; rec=""; }
    ask_notzugang "$base"
  fi
  check_dns
elif ((fresh || boot || need_admin || need_nz)); then
  step "Angaben"
  if ((again)); then
    ok "Angaben vom letzten Mal übernommen"
    if [[ $fresh -eq 1 ]]; then domain="one.$base"; login="login.$base"; fi
    check_dns
  elif [[ $boot -eq 1 && -s "$BOOT_STATE" ]]; then   # Benutzer schon angelegt, aber noch nicht bestätigt
    boot_user="$(sed -n 1p "$BOOT_STATE")"; made_user="$boot_user"
    pub_key="$(grep -F -- "$(sed -n 4p "$BOOT_STATE")" "$(getent passwd "$boot_user" | cut -d: -f6)/.ssh/authorized_keys" 2>/dev/null | head -1 || true)"
  fi
  if [[ $again -eq 0 ]]; then
    note "Zuerst alle Fragen, danach läuft die Installation ohne weitere Eingabe durch. Enter übernimmt die Vorgabe in Klammern."
    [[ $fresh -eq 1 ]] || check_dns
  fi
  while :; do
    ((again)) || ask_all
    if [[ $boot -eq 1 && "${tested:-}" != "$boot_user $pub_key" ]]; then
      step "SSH-Anmeldung prüfen"
      create_user; probe_login; tested="$boot_user $pub_key"
    fi
    step "Zusammenfassung"
    summary
    menu "Jetzt installieren" "Angaben ändern" "Abbrechen"
    case "$REPLY" in
      1) save_answers; break ;;
      3) die "Abgebrochen – nichts installiert und nichts gesperrt.${made_user:+ Der Benutzer $made_user bleibt angelegt.} Neu beginnen mit »sudo cmx-install« oder dem Skript." ;;
    esac
    again=0; echo
  done
else
  check_dns
fi
ok "App: $domain, Anmeldung: $login"
[[ -f /usr/local/bin/cmx-install ]] || save_installer
# Ab hier keine Fragen mehr

export DEBIAN_FRONTEND=noninteractive
# Frische VPS führen beim ersten Start oft selbst Updates aus: bis zu 10 Minuten auf die apt-Sperre warten
apt() { apt-get -o DPkg::Lock::Timeout=600 "$@"; }
base_pkgs() { apt update -qq; apt install -y -qq ca-certificates curl gnupg python3 openssl ufw unattended-upgrades cron bind9-dnsutils; }

# ---------------------------------------------------------------------------------------------------------
step "Grundhärtung"
if [[ $boot -eq 1 ]]; then
  hostnamectl set-hostname "$new_host"; timedatectl set-timezone "$tz"
  ok "Hostname $new_host, Zeitzone $tz"
  home_dir="$(getent passwd "$boot_user" | cut -d: -f6)"; grp="$(id -gn "$boot_user")"
  # Prompt des neuen Benutzers: Benutzer@Hostname IP Pfad (eigener Block, Rest der .bashrc bleibt)
  brc="$home_dir/.bashrc"; touch "$brc"
  sed -i '/^# BEGIN CMX BOOTSTRAP PROMPT$/,/^# END CMX BOOTSTRAP PROMPT$/d; /# CMX PROMPT/{N;d;}' "$brc"
  printf '# BEGIN CMX BOOTSTRAP PROMPT\nPS1='\''\\u@\\H %s \\w\\$ '\''\n# END CMX BOOTSTRAP PROMPT\n' "$server_ip" >> "$brc"
  chown "$boot_user:$grp" "$brc"
  # derselbe Prompt für root (sudo -i, Konsole beim Anbieter)
  rbrc=/root/.bashrc; touch "$rbrc"
  sed -i '/^# BEGIN CMX BOOTSTRAP PROMPT$/,/^# END CMX BOOTSTRAP PROMPT$/d' "$rbrc"
  printf '# BEGIN CMX BOOTSTRAP PROMPT\nPS1='\''\\u@\\H %s \\w\\$ '\''\n# END CMX BOOTSTRAP PROMPT\n' "$server_ip" >> "$rbrc"

  # ---- Absichern: SSH nur noch für diesen Benutzer mit Schlüssel, Passwörter von root/ubuntu gesperrt ----
  mkdir -p /run/sshd /etc/ssh/sshd_config.d
  sshd_bin="$(command -v sshd || echo /usr/sbin/sshd)"
  "$sshd_bin" -t
  printf '# CMX: SSH nur mit Schlüssel und nur für %s\nPermitRootLogin no\nPasswordAuthentication no\nKbdInteractiveAuthentication no\nPubkeyAuthentication yes\nAllowUsers %s\n' \
    "$boot_user" "$boot_user" > "$BOOT_SSHD"
  chmod 644 "$BOOT_SSHD"
  "$sshd_bin" -t || { rm -f "$BOOT_SSHD"; die "SSH-Konfiguration ungültig, zurückgesetzt."; }
  eff="$("$sshd_bin" -T -C "user=$boot_user,host=localhost,addr=127.0.0.1")"
  for want in 'permitrootlogin no' 'passwordauthentication no' 'kbdinteractiveauthentication no' 'pubkeyauthentication yes' "allowusers $boot_user"; do
    grep -Fxq "$want" <<< "$eff" || { rm -f "$BOOT_SSHD"; die "Wirksame SSH-Regel fehlt: $want – zurückgesetzt."; }
  done
  systemctl reload ssh.service 2>/dev/null || systemctl reload sshd 2>/dev/null \
    || { rm -f "$BOOT_SSHD"; systemctl reload ssh.service 2>/dev/null || true; die "SSH-Reload fehlgeschlagen, zurückgesetzt."; }
  ok "SSH: nur noch $boot_user mit Schlüssel (root und Passwörter gesperrt)"
  for u in root ubuntu; do
    if id "$u" >/dev/null 2>&1 && [[ "$u" != "$boot_user" ]]; then passwd -l "$u" >/dev/null && ok "Passwort von $u gesperrt"; fi
  done
fi

spin "Grundpakete installieren" base_pkgs
cat > /etc/apt/apt.conf.d/20auto-upgrades <<'CFG'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
CFG
ok "Automatische Sicherheitsupdates aktiv"

# Ubuntu 24.04 startet SSH per Socket: /run/sshd fehlt dann, und "sshd -T/-t" bricht ohne es ab
mkdir -p /run/sshd
ssh_port="$({ sshd -T 2>/dev/null || true; } | awk '/^port / {print $2; exit}')"; ssh_port="${ssh_port:-22}"
firewall() {
  ufw default deny incoming; ufw default allow outgoing
  ufw allow "$ssh_port/tcp"; ufw allow 80/tcp; ufw allow 443/tcp; ufw allow 443/udp
  ufw allow 21115:21117/tcp; ufw allow 21116/udp  # Fernwartung (RustDesk)
  ufw allow 3478/udp  # NetBird (VPN, STUN)
  ufw --force enable
}
spin "Firewall: SSH ($ssh_port), 80, 443" firewall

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

if [[ -z "$(swapon --show --noheadings)" ]] && (( mem_mb < 15000 )) && [[ ! -e /swapfile ]]; then
  fallocate -l 4G /swapfile && chmod 600 /swapfile && mkswap /swapfile >/dev/null && swapon /swapfile
  echo '/swapfile none swap sw 0 0' >> /etc/fstab
  ok "4 GB Swap angelegt"
fi

# ---------------------------------------------------------------------------------------------------------
step "Docker"
docker_setup() {
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL "https://download.docker.com/linux/$ID/gpg" -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  echo "deb [arch=amd64 signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/$ID $VERSION_CODENAME stable" \
    > /etc/apt/sources.list.d/docker.list
  apt update -qq
  apt install -y -qq docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
  systemctl enable --now docker
}
# Docker 25 oder neuer (Datenbank-Prüfungen in deploy/compose.yaml); ein älteres, vorinstalliertes Docker wird aktualisiert
docker_old() { local v; v="$(docker version --format '{{.Server.Version}}' 2>/dev/null || true)"; [[ "$v" =~ ^([0-9]+)\. ]] && ((BASH_REMATCH[1] < 25)); }
if ! command -v docker >/dev/null || ! docker compose version >/dev/null 2>&1 || docker_old; then spin "Docker installieren" docker_setup; fi
ok "$(docker --version), Compose $(docker compose version --short)"

# ---------------------------------------------------------------------------------------------------------
step "CMX One herunterladen"
version="${CMX_VERSION:-}"
if [[ -z "$version" && $fresh -eq 0 ]]; then version="$(sed -n 's/^CMX_VERSION=//p' "$DIR/deploy/.env")"; fi
if [[ -z "$version" ]]; then
  version="$(curl -fsS "$API/tags?per_page=100" \
    | python3 -c 'import json,re,sys; v=[tuple(map(int,t["name"][1:].split("."))) for t in json.load(sys.stdin) if re.fullmatch(r"v\d+\.\d+\.\d+", t["name"])]; print(".".join(map(str,max(v))))')" \
    || die "Neueste Version nicht ermittelbar (GitHub erreichbar?)."
fi
version="${version#v}"
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "Ungültige Version: $version"

# Direkt nach einem Release baut GitHub die Abbilder noch (Tests + Bau, ca. 20–30 Minuten): bis zu 15 Minuten darauf warten
image_ready() {  # image_ready <abbild> – Manifest der Version in der Registry vorhanden?
  local t; t="$(curl -fsS "https://ghcr.io/token?scope=repository:$PROJECT/$1:pull" \
    | python3 -c 'import json,sys; print(json.load(sys.stdin)["token"])')" || return 1
  curl -fsSI -o /dev/null -H "Authorization: Bearer $t" \
    -H "Accept: application/vnd.oci.image.index.v1+json, application/vnd.oci.image.manifest.v1+json, application/vnd.docker.distribution.manifest.v2+json, application/vnd.docker.distribution.manifest.list.v2+json" \
    "https://${REGISTRY%%/*}/v2/$PROJECT/$1/manifests/$version"
}
wait_images() {
  local i
  for i in $(seq 1 120); do
    if image_ready app && image_ready web; then return 0; fi
    (( i == 120 )) && { echo "Abbilder für Version $version sind nicht in der Registry (Actions auf GitHub prüfen)."; return 1; }
    echo "Abbilder für $version werden noch gebaut – warte ($i/120) …"
    sleep 20
  done
}
spin "Abbilder v$version in der Registry" wait_images

fetch() {  # fetch <pfad im Repository> <ziel> – Ordner aus dem Archiv der Version holen
  local tmp; tmp="$(mktemp -d)"
  curl -fsSL "https://codeload.github.com/$PROJECT/tar.gz/refs/tags/v$version" | tar -xz -C "$tmp" --wildcards "*/$1/*" \
    || { rm -rf "$tmp"; die "Download von $1 (v$version) fehlgeschlagen."; }
  local src; src="$(find "$tmp" -mindepth 1 -maxdepth 4 -type d -path "*/$1" | head -1)"
  [[ -n "$src" ]] || { rm -rf "$tmp"; die "$1 nicht im Archiv von v$version."; }
  mkdir -p "$2"
  # .env, secrets und backups gehören der Installation und werden nie überschrieben
  (cd "$src" && tar --exclude=./.env --exclude=./secrets --exclude=./backups -cf - .) | tar -xf - -C "$2"
  rm -rf "$tmp"
}
fetch_all() { mkdir -p "$DIR"; fetch deploy "$DIR/deploy"; fetch assets/branding "$DIR/assets/branding"; echo "$version" > "$DIR/VERSION"; }
spin "CMX One v$version herunterladen" fetch_all
chmod 700 "$DIR/deploy"
find "$DIR/deploy" -path "$DIR/deploy/secrets" -prune -o -type f -name '*.sh' -exec chmod 755 {} +
ok "Version $version in $DIR"

# ---------------------------------------------------------------------------------------------------------
step "Konfiguration"
cd "$DIR/deploy"
if [[ $fresh -eq 1 ]]; then
  install -m 600 .env.example .env.neu
  set_env .env.neu CMX_REGISTRY "$REGISTRY"
  set_env .env.neu CMX_VERSION "$version"
  set_env .env.neu CMX_PUBLIC_ORIGIN "https://$domain"
  set_env .env.neu CMX_PUBLIC_HOST "$domain"
  set_env .env.neu CMX_SITE_ADDRESS "$domain"
  set_env .env.neu CMX_TLS 1
  set_env .env.neu CMX_POCKETID 1
  set_env .env.neu CMX_LOGIN_HOST "$login"
  set_env .env.neu CMX_LOGIN_SITE_ADDRESS "$login"
  set_env .env.neu CMX_OIDC_ISSUER "https://$login"
  set_env .env.neu CMX_OIDC_CLIENT_ID cmx-one
  set_env .env.neu CMX_ORBSTACK 0
  # Kundenstandard: alle Dienste (deploy/services) unter <dienst>.<Basisdomain>, dazu Terminal und KI
  set_env .env.neu CMX_BASE_DOMAIN "$base"
  # Betreiber-Adresse (ausserhalb dieses Servers): erhält die Übersicht nach der Einrichtung, nie Passwörter
  set_env .env.neu CMX_OPERATOR_EMAIL "$(echo "${CMX_OPERATOR_EMAIL:-${adm_mail:-}}" | tr 'A-Z' 'a-z')"
  [[ "$scheme" =~ ^(vorname|vorname\.nachname|nachname)$ ]] || scheme=vorname
  set_env .env.neu CMX_MAIL_ADDRESS_SCHEME "$scheme"
  set_env .env.neu CMX_RECOVERY_RECIPIENTS "\"$rec\""
  set_env .env.neu CMX_OLLAMA 1
  set_env .env.neu CMX_TERMIX 1
  set_env .env.neu CMX_TERMIX_HOST "term.$base"
  set_env .env.neu CMX_TERMIX_SITE_ADDRESS "term.$base"
  set_env .env.neu CMX_RUSTDESK 1
  set_env .env.neu CMX_KOPIA 1   # verschlüsselte Sicherung auf eigenem S3 (Einstellungen in CMX unter Backup)
  set_env .env.neu CMX_RUSTDESK_HOST "remote.$base"
  set_env .env.neu CMX_NOTZUGANG_IPS "\"$notzugang\""
  # Erst die vollständige Datei zählt
  [[ $half -eq 0 ]] || mv -f .env .env.unvollstaendig
  mv -f .env.neu .env
  ok "deploy/.env angelegt"
elif ! grep -q '^CMX_NOTZUGANG_IPS=' .env; then
  if [[ "$YES" == "1" && -n "${CMX_NOTZUGANG_IPS:-}" ]]; then ask_notzugang "$(env_line .env CMX_BASE_DOMAIN)"; fi
  if [[ -n "${notzugang+x}" ]]; then set_env .env CMX_NOTZUGANG_IPS "\"$notzugang\""; ok "Notzugang eingetragen"
  else warn "Kein Notzugang eingetragen (CMX_NOTZUGANG_IPS in $DIR/deploy/.env) – Verwaltung und SSH später nur über das VPN."; fi
fi
# Reparatur (16.12.2026): frühere Installer setzten die Termix-Site-Adresse nicht; Caddy holte dann ein Zertifikat
# für die Vorlage term.cloudmeister.one statt für term.<Basisdomain>.
th="$(sed -n 's/^CMX_TERMIX_HOST=//p' .env)"; ts="$(sed -n 's/^CMX_TERMIX_SITE_ADDRESS=//p' .env)"
if [[ -n "$th" && "$ts" == "term.cloudmeister.one" && "$th" != "$ts" ]]; then
  set_env .env CMX_TERMIX_SITE_ADDRESS "$th"
  ok "Termix-Adresse auf $th korrigiert"
fi
spin "Secrets erzeugen (deploy/secrets/)" ./cmx.sh init
# Neuer Server: Zusatzdienste in der getesteten Version (Regel 72, Reiny 22.12.2026). Neuestes kleines Update nur auf
# ausdrücklichen Wunsch: CMX_NEWEST=1
if [[ $fresh -eq 1 && "${CMX_NEWEST:-0}" == "1" ]]; then
  SPIN_SOFT=1 spin "Neueste Versionen der Zusatzdienste wählen" python3 update-services.py newest || warn "Versionen nicht ermittelt – es gelten die getesteten"
fi

step "Starten"
spin "Pocket ID einrichten" ./cmx.sh pocket-setup
setup_url="https://$login/signup/setup"
if [[ "$YES" != "1" ]]; then create_admin; fi   # bevor die Anmeldung aus dem Internet erreichbar ist
if ! SPIN_SOFT=1 spin "Container laden und starten" ./cmx.sh up; then
  # Ein einzelner Dienst darf fehlen, Web und App nicht
  for c in web app; do
    [[ -n "$(docker ps -q --filter label=com.docker.compose.project=cmx-one --filter "label=com.docker.compose.service=$c")" ]] || die "CMX One startet nicht ($c) – Details im Protokoll $LOG"
  done
  later "Nicht alle Container sind gestartet: $DIR/deploy/cmx.sh up"
fi
# Sicherheit des eigenen Servers (17.12.2026): CrowdSec mit Firewall-Sperre (SSH und Web) und Leserechte für den
# Sicherheitsstatus in CMX One; Fehlendes lässt sich später in CMX One unter Server → Sicherheit nachholen
SPIN_SOFT=1 spin "Sicherheit: CrowdSec mit Firewall-Sperre, Leserechte für CMX" bash ./host-security/cmx-hostsec.sh install-security \
  || later "CrowdSec fehlt noch: in CMX One unter Server → Sicherheit nachholen"

cat > /etc/cron.d/cmx-one <<CRON
# Tägliche Sicherung von CMX One (deploy/cmx.sh backup, aufbewahrt nach CMX_BACKUP_KEEP_DAYS)
15 2 * * * root $DIR/deploy/cmx.sh backup >> /var/log/cmx-backup.log 2>&1
CRON
ok "Tägliche Sicherung um 02:15 eingerichtet"

[[ "$YES" == "1" ]] || create_admin
case "$(admin_state --retry 3 --retry-connrefused)" in
  done) spin "Administrator in die Gruppe cmx_admin übernehmen" ./cmx.sh pocket-setup ;;
  open)
    warn "Noch kein Administrator. Bitte sofort anlegen, sonst kann es jeder andere tun: $setup_url"
    warn "Danach ausführen: $DIR/deploy/cmx.sh pocket-setup" ;;
  *)
    warn "Pocket ID gibt keine klare Auskunft. Prüfe die Anmeldung unter https://$login; gibt es noch kein Konto, leg es an: $setup_url"
    warn "Danach ausführen: $DIR/deploy/cmx.sh pocket-setup" ;;
esac

# ---------------------------------------------------------------------------------------------------------
step "Dienste einrichten (Überwachung, Updates, Sicherheit, Video, Signage, Mail)"
b="$(env_line .env CMX_BASE_DOMAIN)"
# Nochmals prüfen, ohne zu fragen: Was am Anfang noch fehlte, kann inzwischen eingetragen sein
miss="$(echo $(dns_missing $(for h in $DNS_DIENSTE; do echo "$h.$b"; done)))"
if [[ -z "$miss" ]]; then
  mark=$(wc -l <"$LOG")
  if SPIN_SOFT=1 spin "Zusatzdienste einrichten (dauert einige Minuten)" services/setup.sh; then svc_ok=1; else svc_ok=0; fi
  tail -n +$((mark + 1)) "$LOG" | sed -n 's/^✓ //p' | while IFS= read -r l; do note "${green}✓${off} $l"; done
  ((svc_ok)) && ok "Dienste eingerichtet und in Uptime Kuma überwacht" || later "Dienste unvollständig – später erneut: $DIR/deploy/services/setup.sh"
else
  later "Zusatzdienste ausgelassen, zeigen noch nicht auf diesen Server: $miss"
  note "Beim Domain-Anbieter eintragen:  ${bold}*.$b${off}  →  A  →  ${bold}$server_ip${off}, danach nochmals starten: ${bold}sudo cmx-install${off}"
fi

# ---------------------------------------------------------------------------------------------------------
step "Schlussprüfung"
head="●  CMX One ist bereit"
./cmx.sh doctor || { head="●  CMX One läuft, einzelne Punkte sind offen (siehe oben)"; warn "Offene Punkte oben mit → abarbeiten, dann: $DIR/deploy/cmx.sh doctor"; }
rm -f "$ANGABEN"
echo
((${#OFFEN[@]} == 0)) || head="●  CMX One läuft, einzelne Punkte sind offen (siehe unten)"
box "$head" "" \
  "App          https://$domain" \
  "Anmeldung    https://$login" \
  "VPN          https://vpn.$b (NetBird-App, Anmeldung wie oben)" \
  "" \
  "Status       $DIR/deploy/cmx.sh status" \
  "Update       $DIR/deploy/cmx.sh update <version>" \
  "Protokoll    $LOG"

# Was nur du tun kannst, gesammelt am Schluss. Link und Schlüssel gehen nur auf den Bildschirm, nie ins Protokoll.
if ((${#OFFEN[@]})); then echo; for l in "${OFFEN[@]}"; do echo "    ${yellow}●${off} $l"; done; fi
echo; echo "    ${bold}Jetzt noch:${off}"; echo
note "${bold}Instanzschlüssel sichern.${off} Ohne ihn sind Tresor und gespeicherte Zugangsdaten nicht mehr lesbar, auch nicht aus einer"
note "Sicherung. Kopiere ihn in deinen Passwort-Manager (nicht auf diesem Server aufbewahren):"
echo; echo "    ${yellow}$(cat secrets/instance_key)${off}"; echo
show_link() {
  local link
  link="$(docker exec "$(docker ps -q --filter label=com.docker.compose.project=cmx-one --filter label=com.docker.compose.service=pocket-id)" \
    /app/pocket-id one-time-access-token "$admin_user" 2>/dev/null | grep -oE 'https?://[^[:space:]]+/lc/[^[:space:]]+' || true)"
  if [[ -n "$link" ]]; then echo; echo "    ${bold}${cyan}$link${off}"; echo
  else warn "Der Anmeldelink liess sich nicht erstellen."; fi
}
if [[ "$YES" != "1" && -s secrets/.admin_ohne_passkey ]]; then
  admin_user="$(cat secrets/.admin_ohne_passkey)"
  note "${bold}Anmelden.${off} Öffne den Link im Browser, klick auf ${bold}Anmelden${off} und dann auf ${bold}Passkey hinzufügen${off} (Face ID, Touch ID, Windows Hello)."
  note "${grey}Er gilt eine Stunde und nur einmal. Gib ihn nicht weiter. Passkey später einmal verloren? Neuer Link, auf diesem Server:${off}"
  note "${grey}sudo docker exec cmx-one-pocket-id-1 /app/pocket-id one-time-access-token $admin_user${off}"
  show_link
  # Alles ist fertig; wer erst nach Stunden zurückkommt, holt sich hier einen frischen Link
  while ask "Link abgelaufen? n = neuer Link, Enter = fertig" "" && [[ "$REPLY" == [nN]* ]]; do show_link; done
  rm -f secrets/.admin_ohne_passkey
fi
echo
}

main "$@"
