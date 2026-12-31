#!/usr/bin/env bash
# CMX One – Installation auf einem frischen VPS (Ubuntu 22.04/24.04 oder Debian 12, amd64), als root:
#
#   curl -fsSL https://raw.githubusercontent.com/reinhardjung/cmx-one/main/install.sh | sudo bash
#
# Ablauf (27.12.2026): zuerst alles fragen, danach ohne Eingabe bis zum Ende.
#   Fragen:      System prüfen → Pakete und Grösse der KI → Servername, Benutzer, SSH-Schlüssel → Hauptdomain mit DNS-Prüfung → Konto und E-Mail →
#                Notzugang → SSH-Anmeldung im zweiten Fenster → Zusammenfassung («Jetzt installieren»)
#   Ohne Eingabe: Zugang absichern (root und Passwort gesperrt) → Grundhärtung (Updates, automatische Sicherheitsupdates,
#                Firewall, SSH nur mit Schlüssel, Swap) → Docker → CMX One (fertige Abbilder aus der GitHub-Registry
#                ghcr.io) mit Pocket ID für die Anmeldung → Zusatzdienste → tägliche Sicherung → Schlussprüfung
#   Schluss:     Anmeldelink für den Passkey und Instanzschlüssel, gesammelt
# Erneut ausführbar: vorhandene Konfiguration und Secrets bleiben erhalten.
# Server weg (31.12.2026, Regel 183)? Auf dem neuen dasselbe Skript, erste Frage: «Aus einer Sicherung wiederherstellen».
#
# Ohne Rückfragen (z. B. automatisierte Bereitstellung):
#   CMX_BASE_DOMAIN=example.ch CMX_YES=1 bash install.sh
# Adressen sind fest: one.<Hauptdomain> (App), login.<Hauptdomain> (Anmeldung), <dienst>.<Hauptdomain> (Zusatzdienste).
# Gemeinsamer VPN-Server (Regel 181): eigener kleiner Server mit NetBird für mehrere eigene CMX-One- und Website-Server. Auf
# einem leeren Server fragt das Skript am Anfang danach (oder CMX_ROLLE=vpn). Adressen: netz.<Hauptdomain>,
# login.netz.<Hauptdomain>. Derselbe Befehl nochmals gestartet nimmt weitere Server auf, aktualisiert und sichert aus.
# Weitere Variablen: CMX_VERSION=1.2.0 (sonst neueste), CMX_DIR=/opt/cmx-one, CMX_SKIP_DNS_CHECK=1,
# CMX_PACKAGES=business,shop (sonst alles; möglich: business mail shop web team display guard, kern = nur der Kern),
# CMX_KI=gross oder klein (sonst nach Arbeitsspeicher),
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

# Darunter bricht die Installation ab. Was die gewählten Pakete brauchen, steht weiter unten bei den Paketen (nur Warnung).
RAM_MIN=8; RAM_GUT=32       # GB Arbeitsspeicher
DISK_MIN=60; DISK_GUT=250   # GB Speicherplatz
# Adressen unter der Hauptdomain, die auf diesen Server zeigen müssen (dazu App und Anmeldung: one., login.)
DNS_DIENSTE="uptime term meet beszel patch secure vpn"   # ohne sie werden die Zusatzdienste nicht eingerichtet
DNS_WEITERE="fleet video display git shop help karte portal forms stats mail webmail news remote"

# ---------------------------------------------------------------------------------------------------------
# Oberfläche: Logo, LED-Leiste der Schritte, Spinner mit Laufzeit und Live-Zeile aus dem Protokoll, Abschluss-Box.
# Reines Bash mit 256 Farben (läuft in Terminal.app, iTerm, Windows Terminal). Ohne Terminal, mit NO_COLOR oder
# CMX_PLAIN=1: schlichte Textausgabe. Alles, was Programme ausgeben, landet in $LOG.
LOG=/var/log/cmx-install.log
STEPS=("System prüfen" "Angaben" "SSH-Anmeldung" "Alle Angaben auf einen Blick" "Grundhärtung" "Docker" "CMX One herunterladen" "Konfiguration" "Starten" "Dienste" "Schlussprüfung")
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
cursor_on() { [[ -z "${ZWEIT:-}" ]] || { ZWEIT=''; printf '\e[?1049l'; }; [[ $FANCY == 1 ]] && printf '\e[?25h' || true; }
# Geöffnete Zugangsdaten einer Sicherung nie liegen lassen, ausser der nächste Aufruf braucht sie noch
trap 'cursor_on; [[ -z "${W:-}" || -s "${ANGABEN:-}" ]] || rm -rf "$W"' EXIT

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
# Was für ein Server? Nur auf einem leeren Server fragen; danach steht es fest.
VPN_MERKER=/root/.cmx-install-vpn
rolle="${CMX_ROLLE:-}"; [[ -z "$rolle" || "$rolle" == cmx || "$rolle" == vpn ]] || die "CMX_ROLLE: cmx oder vpn."
if [[ -z "$rolle" ]]; then
  if [[ -f /opt/cmx-vpn/deploy/.env || -f "$VPN_MERKER" ]]; then rolle=vpn
  elif [[ "$YES" == "1" || -e "$DIR/deploy" || -s /root/.cmx-install-angaben ]]; then rolle=cmx
  else
    note "${bold}Was soll auf diesen Server?${off}"
    menu "CMX One" "Gemeinsamer VPN-Server (nur für mehrere eigene Server mit CMX One, eigener kleiner Server)"
    [[ "$REPLY" == 1 ]] && rolle=cmx || rolle=vpn
  fi
fi
if [[ "$rolle" == vpn ]]; then
  [[ ! -f "$DIR/deploy/.env" ]] || die "Hier läuft schon CMX One. Der gemeinsame VPN-Server braucht einen eigenen Server."
  [[ "$YES" != "1" || -f /opt/cmx-vpn/deploy/.env ]] || die "Der gemeinsame VPN-Server lässt sich nur mit Rückfragen einrichten."
  DIR=/opt/cmx-vpn; RAM_MIN=1; RAM_GUT=2; DISK_MIN=8; DISK_GUT=20; DNS_DIENSTE=''; DNS_WEITERE=''
  STEPS=("System prüfen" "Angaben" "SSH-Anmeldung" "Alle Angaben auf einen Blick" "Grundhärtung" "Docker" "VPN-Server herunterladen" "Einrichten" "Computer verbinden" "Server aufnehmen")
fi
mem_mb=$(( $(awk '/MemTotal/ {print $2}' /proc/meminfo) / 1024 ))
disk_gb=$(( $(df -Pk / | awk 'NR==2 {print $4}') / 1024 / 1024 ))
(( mem_mb >= RAM_MIN * 1000 - 500 ))    || die "Zu wenig Arbeitsspeicher: ${mem_mb} MB (mindestens $RAM_MIN GB, empfohlen $RAM_GUT GB)."
(( disk_gb >= DISK_MIN ))   || die "Zu wenig freier Speicher: ${disk_gb} GB (mindestens $DISK_MIN GB, empfohlen $DISK_GUT GB)."
cpus=$(nproc 2>/dev/null || echo 1)
# Tausendertrennung mit Punkt (48174 → 48.174), jeweils mit Mindestwert zum Vergleich
thou() { printf '%s' "$1" | sed -e ':a' -e 's/\([0-9]\)\([0-9]\{3\}\)\($\|\.\)/\1.\2\3/;ta'; }
ok "CPU $(thou "$cpus") $( (( cpus == 1 )) && echo Kern || echo Kerne)"
ok "RAM $(thou "$mem_mb") MB"
ok "Freier Speicher $(thou "$disk_gb") GB"

# Bestehende Installation = Konfiguration und Secrets vorhanden. Nur eine .env ohne Secrets heisst: Die Einrichtung brach
# mitten in den Fragen ab (24.12.2026). Dann gilt der Server als neu, sonst fehlten Einstellungen ohne Hinweis.
fresh=1; half=0
if [[ -f "$DIR/deploy/.env" ]]; then
  if [[ -e "$DIR/deploy/.vpn-fertig" ]] || [[ -s "$DIR/deploy/secrets/instance_key" || -s "$DIR/deploy/secrets/db_password" ]]; then fresh=0; else half=1; fi
fi
# Beim Wiederherstellen abgebrochen: Zugänge liegen schon da, die Daten noch nicht. Dann nochmals von vorn einspielen.
WIEDER_OFFEN="$DIR/deploy/.wiederherstellung"
if [[ -e "$WIEDER_OFFEN" ]]; then
  fresh=1; half=0
  warn "Die letzte Wiederherstellung wurde nicht fertig – sie wird jetzt zu Ende geführt."
elif [[ $fresh -eq 1 && ( $half -eq 0 || "$rolle" != vpn ) ]]; then
  for p in 80 443; do
    if ss -Hltn "sport = :$p" | grep -q .; then die "Port $p ist schon belegt (anderer Webserver?). Nötig sind 80 und 443."; fi
  done
  ok "Ports 80 und 443 frei"
  [[ $half -eq 0 ]] || warn "Die letzte Einrichtung wurde nicht fertig – sie wird jetzt zu Ende geführt."
elif [[ $fresh -eq 1 ]]; then warn "Die letzte Einrichtung wurde nicht fertig – sie wird jetzt zu Ende geführt."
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
    if [[ "$rolle" == vpn ]]; then
    echo; note "${bold}Deine eigene Hauptdomain${off}, z. B. beispiel.ch. Trag dort beim Domain-Anbieter zwei Adressen als A-Eintrag auf"
    note "${bold}$server_ip${off} ein:  ${bold}netz.beispiel.ch${off}  und  ${bold}login.netz.beispiel.ch${off}"
    else
    echo; note "${bold}Hauptdomain${off}, z. B. beispiel.ch. Daraus entstehen one.beispiel.ch (App), login.beispiel.ch (Anmeldung) und"
    note "<dienst>.beispiel.ch (Zusatzdienste). Am einfachsten im DNS: *.beispiel.ch als A-Eintrag auf ${bold}$server_ip${off}."
    fi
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
  adressen
}
# Adressen dieses Servers: CMX One bzw. gemeinsamer VPN-Server (Regel 181)
adressen() { if [[ "$rolle" == vpn ]]; then domain="netz.$base"; login="login.netz.$base"; else domain="one.$base"; login="login.$base"; fi; }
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
    note "Beim Domain-Anbieter eintragen:  ${bold}$([[ "$rolle" == vpn ]] && echo "$domain und $login" || echo "*.${base:-${login#*.}}")${off}  →  A  →  ${bold}$server_ip${off}   ${grey}(dauert manchmal einige Minuten)${off}"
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
  echo; note "${bold}Dein Administratorkonto${off} für die Anmeldung $([[ "$rolle" == vpn ]] && echo "am gemeinsamen VPN" || echo "an CMX One und allen Diensten")"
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
    echo; note "$([[ "$rolle" == vpn ]] && echo SSH ist || echo "Terminal, Verwaltung der Dienste und SSH sind") später nur über das VPN erreichbar. Notzugang ohne VPN für feste IP-Adressen"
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

# ---------------------------------------------------------------------------------------------------------
# Pakete (Regel 136, Reiny 27.12.2026): Der Kern ist immer dabei, dazu wählt man Pakete und die Grösse der lokalen KI.
# pakete = "alles" oder "kern business shop …". Dieselben Pakete stehen in deploy/services/pakete.sh und in
# packages/contracts/src/packages.ts, tests/unit/pakete.test.ts vergleicht sie. Mindestwerte: Schätzungen, je Paket mit Kern.
P_KEY=(business mail shop web team display guard); P_TASTE=(B M S W T D G)
P_NAME=(Business Mail Shop Web Team Display Guard)
P_TEXT=("Artikel, Belege, Verträge, Zahlungen" "Eigener Mailserver mit Webmail" "Online-Shop für deine Kunden" "Websites, Newsletter" \
  "Projekte, Meetings, Fernwartung" "Bildschirme, Kameras" "Überwachung, Alarme, Scans")
P_GROSS=(12 16 12 12 16 16 24); P_KLEIN=(8 12 8 8 12 12 16)   # GB RAM mit grosser bzw. kleiner KI
P_CPU=(4 4 4 4 4 4 6); P_DISK=(60 100 60 60 100 100 200)
P_AN=(1 1 1 1 1 1 1)
ki="${ki:-gross}"
pakete_lesen() {  # pakete_lesen <liste|alles> → P_AN; unbekanntes Paket: Fehler
  local w i in=" ${1//,/ } "
  for w in $in; do [[ " alles kern ${P_KEY[*]} " == *" $w "* ]] || return 1; done
  for i in "${!P_KEY[@]}"; do if [[ "$in" == "  " || "$in" == *" alles "* || "$in" == *" ${P_KEY[i]} "* ]]; then P_AN[i]=1; else P_AN[i]=0; fi; done
  ((P_AN[2] == 0)) || P_AN[0]=1   # der Shop braucht Business
}
alle_an() { [[ "${P_AN[*]}" == "1 1 1 1 1 1 1" ]]; }
paket_an() { local p i; for p in "$@"; do for i in "${!P_KEY[@]}"; do [[ "${P_KEY[i]}" != "$p" || "${P_AN[i]}" == 0 ]] || return 0; done; done; return 1; }
pakete_namen() { local i o=Kern; for i in "${!P_KEY[@]}"; do ((P_AN[i] == 0)) || o+=", ${P_NAME[i]}"; done; if alle_an; then o="Alles"; fi; echo "$o"; }
# Auswahl festhalten; nur die Adressen prüfen, die sie braucht
pakete_setzen() {
  local i
  if alle_an; then pakete=alles; return 0; fi
  pakete=kern; for i in "${!P_KEY[@]}"; do ((P_AN[i] == 0)) || pakete+=" ${P_KEY[i]}"; done
  DNS_DIENSTE=vpn; DNS_WEITERE=karte
  if paket_an web guard; then DNS_DIENSTE+=" term"; fi
  if paket_an guard; then DNS_DIENSTE+=" uptime beszel patch secure"; DNS_WEITERE+=" fleet"; fi
  if paket_an team; then DNS_DIENSTE+=" meet"; DNS_WEITERE+=" remote"; fi
  if paket_an team guard; then DNS_WEITERE+=" help"; fi
  if paket_an display; then DNS_WEITERE+=" video display"; fi
  if paket_an web; then DNS_WEITERE+=" git forms stats news"; fi
  if paket_an shop; then DNS_WEITERE+=" shop"; fi
  if paket_an business; then DNS_WEITERE+=" portal"; fi
  if paket_an mail; then DNS_WEITERE+=" mail webmail"; fi
}
# Bedarf der Auswahl (der höchste Wert gilt) → b_ram, b_klein, b_cpu, b_disk und das Paket, das am meisten braucht
bedarf() {
  local i r
  b_ram=12; b_klein=8; b_cpu=4; b_disk=60; b_wer=Kern; b_wer_disk=Kern
  [[ "$ki" != klein ]] || b_ram=8
  for i in "${!P_KEY[@]}"; do
    ((P_AN[i])) || continue
    r=${P_GROSS[i]}; [[ "$ki" != klein ]] || r=${P_KLEIN[i]}
    if ((r > b_ram)) || [[ "$b_wer" == Kern ]]; then b_ram=$r; b_wer=${P_NAME[i]}; fi
    ((P_KLEIN[i] <= b_klein)) || b_klein=${P_KLEIN[i]}
    ((P_CPU[i] <= b_cpu)) || b_cpu=${P_CPU[i]}
    if ((P_DISK[i] > b_disk)); then b_disk=${P_DISK[i]}; b_wer_disk=${P_NAME[i]}; fi
  done
  if alle_an; then b_wer="Alles"; b_wer_disk="Alles"; fi
}
# Anbieter runden: Ein Server «mit 16 GB» meldet etwas weniger
ram_passt() { ((mem_mb >= $1 * 1000 - 1000)); }
disk_passt() { ((disk_gb >= ($1 > DISK_MIN ? $1 - 20 : DISK_MIN))); }
server_passt() { bedarf; ram_passt "$b_ram" && disk_passt "$b_disk"; }
urteil() {  # → u1, u2: Vergleich der Auswahl mit diesem Server in ein bis zwei Zeilen; u_ok=1: alles reicht
  bedarf; u2=''; u_ok=0
  if ! ram_passt "$b_ram"; then
    u1="${yellow}● Server zu klein: $b_wer braucht mindestens $b_ram GB RAM${off}"
    if [[ "$ki" == gross ]] && ram_passt "$b_klein"; then u2="Mit der kleinen KI reichen $b_klein GB."; fi
    disk_passt "$b_disk" || u2+="${u2:+ }Dazu $b_disk GB freier Platz."
  elif ! disk_passt "$b_disk"; then u1="${yellow}● Server zu klein: $b_wer_disk braucht mindestens $b_disk GB freien Platz${off}"
  elif ((cpus < b_cpu)); then u1="${yellow}●${off} passt, läuft aber langsam: $b_cpu Kerne wären nötig"
  else
    u_ok=1; u1="${green}●${off} passt, mindestens $b_ram GB RAM · $b_cpu Kerne · $b_disk GB frei"
    if alle_an; then u2="Besser sind $([[ "$ki" == klein ]] && echo 24 || echo 32) GB RAM, 8 Kerne und 250 GB."; fi
  fi
}
urteil_text() {  # → REPLY: dasselbe Urteil als ein Satz; der Hinweis auf die kleine KI nur, wo man sie wählen kann
  urteil; REPLY="${u1#*●}"; REPLY="${REPLY#"$off"}"; REPLY="${REPLY# }"; REPLY="${REPLY%"$off"}."
  if [[ -n "$u2" && ( $wahl -eq 1 || "$u2" != *KI* ) ]]; then REPLY+=" $u2"; fi
}
# Ein ganzes Bild auf dem Zweitbildschirm: Der bisherige Verlauf bleibt darunter stehen und kommt danach wieder
bild_an() { ZWEIT=1; printf '\e[?1049h\e[?25l\e[2J'; }
bild_aus() { cursor_on; }
BILD=()
z() { BILD+=("$*"); }
zl() { ((ENG)) || BILD+=(""); }   # Leerzeile, nur wenn das Fenster hoch genug ist
z_wahl() {  # z_wahl <markiert 0|1> <text>: Zeile mit Zeiger und farbigem Balken
  local bg=$'\e[48;5;237m'
  if (($1)); then z "$bg  ${yellow}▸${off}$bg   ${2//"$off"/$off$bg}"; else z "      $2"; fi
}
bild() { local l; printf '\e[H'; for l in "${BILD[@]}"; do printf '%s\e[K%s\r\n' "$l" "$off"; done; printf '\e[J'; }
taste() {  # → K: hoch, runter, enter, leer, esc oder der Buchstabe (gross)
  local r=''; K=''
  IFS= read -rsn1 K </dev/tty || die "Eingabe abgebrochen."
  case "$K" in
    '') K=enter ;; ' ') K=leer ;;
    $'\e') IFS= read -rsn2 -t 0.2 r </dev/tty || true
      case "$r" in '[A'|OA) K=hoch ;; '[B'|OB) K=runter ;; '') K=esc ;; *) K=- ;; esac ;;
    *) K="${K^^}" ;;
  esac
}
# Beenden mit Q (still auch X): Bis hier ist nichts installiert und nichts gesperrt. Nur nach «Angaben ändern» gibt es
# den neuen Benutzer schon.
beenden() {
  bild_aus; echo
  note "Beendet. Auf diesem Server wurde nichts installiert und nichts gesperrt.${made_user:+ Der Benutzer $made_user bleibt angelegt.}"
  note "Starte das Skript einfach nochmals, wenn du so weit bist."
  exit 0
}
paket_schalten() {  # paket_schalten <nummer>
  P_AN[$1]=$((1 - P_AN[$1]))
  if (($1 == 2 && P_AN[2])); then P_AN[0]=1; fi
  if (($1 == 0 && !P_AN[0] && P_AN[2])); then P_AN[0]=1; hinweis="Der Shop braucht Business. Schalte zuerst den Shop aus."; fi
}
alles_schalten() { local v=1; if alle_an; then v=0; fi; P_AN=("$v" "$v" "$v" "$v" "$v" "$v" "$v"); }
ki_schalten() { if [[ "$ki" == gross ]]; then ki=klein; else ki=gross; fi; }
pakete_bild() {  # pakete_bild <zeile> <0 = Auswahl | 1 = Server zu klein> <gewählte Antwort>
  local i h b r an aus="[ ]" name t; an="${green}[✓]${off}"
  read -r h b <<<"$(stty size 2>/dev/null </dev/tty || echo "24 80")"
  ENG=0; ((${h:-24} >= 30)) || ENG=1
  BILD=(); zl
  z "  ${yellow}◉${off}   ${violet}▍${off} ${bold}Was soll auf diesen Server?${off}"; zl
  z "      ${grey}${hinweis:-Buchstabe drücken = an oder aus. Später jederzeit änderbar.}${off}"; zl
  p_zeile() {  # p_zeile <markiert> <an|aus> <taste> <name> <text> <rechts>
    name="$4"; ((!$1)) || name="${bold}$4${off}"
    z_wahl "$1" "$2 ${yellow}$3${off}   $name$(printf '%*s' $((11 - ${#4})) '')$5$(printf '%*s' $((43 - ${#5})) '')${grey}$6${off}"
  }
  r=24; [[ "$ki" != klein ]] || r=16
  t="$aus"; if alle_an; then t="$an"; fi
  p_zeile $(($1 == 0 && !$2)) "$t" A Alles "Das komplette CMX One" "ab $r GB RAM"; zl
  p_zeile $(($1 == 1 && !$2)) "$an" " " Kern "Anmeldung, Sicherung, Updates" "immer dabei"
  if [[ "$ki" == gross ]]; then
    z "          ${yellow}K${off}              ${green}(•)${off} ${bold}Grosse KI${off}   kann alles"
    z "                         ( ) Kleine KI   kann weniger, spart 4 GB RAM"
  else
    z "          ${yellow}K${off}              ( ) Grosse KI   kann alles"
    z "                         ${green}(•)${off} ${bold}Kleine KI${off}   kann weniger, spart 4 GB RAM"
  fi
  zl
  for i in "${!P_KEY[@]}"; do
    r=${P_GROSS[i]}; [[ "$ki" != klein ]] || r=${P_KLEIN[i]}
    t="$aus"; ((P_AN[i] == 0)) || t="$an"
    p_zeile $(($1 == i + 2 && !$2)) "$t" "${P_TASTE[i]}" "${P_NAME[i]}" "${P_TEXT[i]}" "ab $(printf '%2s' "$r") GB RAM"
  done
  zl; z "      $(printf '─%.0s' {1..66})"
  urteil
  z "      Dieser Server   $(((mem_mb + 500) / 1000)) GB RAM · $cpus $( ((cpus == 1)) && echo Kern || echo Kerne) · $disk_gb GB frei"
  z "      Deine Auswahl   $u1"; z "                      $u2"; zl
  if (($2)); then
    for i in "${!ANTWORT[@]}"; do
      t="${ANTWORT[i]}"; ((i != $3)) || t="${bold}$t${off}"
      [[ "${ANTWORT[i]}" != Trotzdem* ]] || t+="            ${grey}KI kann langsam sein, Dienste können abstürzen${off}"
      z_wahl $((i == $3)) "$t"
    done
  elif ((${b:-80} >= 104)); then z "      ${grey}Buchstabe oder Leertaste  an/aus    K  KI wechseln    ↑ ↓  bewegen    Enter  weiter    Q  Beenden${off}"
  else z "  ${grey}Buchstabe/Leertaste an/aus · K KI · ↑ ↓ bewegen · Enter weiter · Q Beenden${off}"; fi
  bild
}
zu_klein() {  # → 0 = trotzdem weiter bzw. passt jetzt, 1 = zurück zur Auswahl
  local cur=0
  ANTWORT=("Zurück zur Auswahl"); if [[ "$ki" == gross ]] && ram_passt "$b_klein"; then ANTWORT+=("Kleine KI nehmen"); fi
  ANTWORT+=("Trotzdem weiter")
  while :; do
    pakete_bild "$zeile" 1 "$cur"; taste
    case "$K" in
      hoch) cur=$(((cur + ${#ANTWORT[@]} - 1) % ${#ANTWORT[@]})) ;; runter) cur=$(((cur + 1) % ${#ANTWORT[@]})) ;; esc) return 1 ;; Q|X) beenden ;;
      enter)
        case "${ANTWORT[cur]}" in
          Kleine*) ki=klein; if server_passt; then return 0; fi; return 1 ;;   # Platz fehlt vielleicht trotzdem noch
          Trotzdem*) trotzdem="${P_AN[*]} $ki"; return 0 ;;
          *) return 1 ;;
        esac ;;
    esac
  done
}
pakete_auswahl() {
  local i; hinweis=''
  while :; do
    pakete_bild "$zeile" 0 0; hinweis=''; taste
    case "$K" in
      hoch) zeile=$(((zeile + 8) % 9)) ;; runter) zeile=$(((zeile + 1) % 9)) ;;
      A) zeile=0; alles_schalten ;; K) zeile=1; ki_schalten ;; Q|X) beenden ;;
      leer) case "$zeile" in 0) alles_schalten ;; 1) ki_schalten ;; *) paket_schalten $((zeile - 2)) ;; esac ;;
      enter) if server_passt || [[ "$trotzdem" == "${P_AN[*]} $ki" ]] || zu_klein; then return 0; fi ;;
      *) for i in "${!P_TASTE[@]}"; do if [[ "$K" == "${P_TASTE[i]}" ]]; then zeile=$((i + 2)); paket_schalten "$i"; fi; done ;;
    esac
  done
}
frage_versand() {  # → versand; 1 = zurück zur Auswahl
  local cur=0 i p; [[ "${versand:-}" != eigener ]] || cur=1
  while :; do
    BILD=(""); z "  ${green}●${off} ${yellow}◉${off}   ${violet}▍${off} ${bold}Womit verschickst du deine Rechnungen?${off}"; z
    for i in 0 1; do
      p="( )"; ((i != cur)) || p="${green}(•)${off}"
      if ((i == 0)); then z_wahl $((cur == 0)) "$p Bestehendes Postfach     ${grey}bei deinem heutigen Anbieter${off}"
      else z_wahl $((cur == 1)) "$p Eigener Mailserver       ${grey}nimmt das Paket Mail dazu${off}"; fi
    done
    z; z "      ${grey}↑ ↓  bewegen     Enter  weiter     Esc  zurück     Q  Beenden${off}"; bild; taste
    case "$K" in hoch|runter|leer) cur=$((1 - cur)) ;; esc) return 1 ;; Q|X) beenden ;; enter) if ((cur)); then versand=eigener; else versand=postfach; fi; return 0 ;; esac
  done
}
ask_pakete() {
  local a i zeile=0 trotzdem=''
  if [[ $FANCY == 1 ]]; then
    bild_an
    while :; do
      pakete_auswahl
      if paket_an business && ! paket_an mail; then
        frage_versand || continue
        if [[ "$versand" == eigener ]]; then P_AN[1]=1; server_passt || [[ -n "$trotzdem" ]] || { zeile=3; continue; }; fi
      elif paket_an mail; then versand=eigener; else versand=''; fi
      break
    done
    bild_aus
  else
    note "${bold}Was soll auf diesen Server?${off} Später jederzeit änderbar. Der Kern ist immer dabei."
    note "A = Alles, Q = Beenden"; for i in "${!P_KEY[@]}"; do note "${P_TASTE[i]} = ${P_NAME[i]}: ${P_TEXT[i]}"; done
    while :; do
      ask "Pakete (Buchstaben, z. B. BS; - = nur Kern)" A; a=" "
      [[ "$REPLY" != [qQxX] ]] || beenden
      for i in "${!P_KEY[@]}"; do [[ "${REPLY^^}" != *"${P_TASTE[i]}"* ]] || a+="${P_KEY[i]} "; done
      if [[ "${REPLY^^}" == A ]]; then a=alles; elif [[ "${REPLY^^}" == *[^BMSWTDG\ ,]* && "$REPLY" != - ]]; then warn "Nur die Buchstaben oben."; continue; fi
      [[ "$a" != " " ]] || a=kern
      pakete_lesen "$a"
      ask "Lokale KI (g = gross, kann alles; k = klein, spart 4 GB RAM)" "${ki:0:1}"; if [[ "$REPLY" == [kK]* ]]; then ki=klein; else ki=gross; fi
      versand=''
      if paket_an mail; then versand=eigener
      elif paket_an business; then
        note "Womit verschickst du deine Rechnungen?"
        menu "Bestehendes Postfach bei deinem heutigen Anbieter" "Eigener Mailserver (nimmt das Paket Mail dazu)"
        if [[ "$REPLY" == 2 ]]; then versand=eigener; P_AN[1]=1; else versand=postfach; fi
      fi
      server_passt && break
      urteil_text; warn "$REPLY"; note "KI kann langsam sein, Dienste können abstürzen."
      menu "Zurück zur Auswahl" "Trotzdem weiter"; [[ "$REPLY" == 1 ]] || break
    done
  fi
  pakete_setzen
  ok "Pakete: $(pakete_namen), $([[ "$ki" == klein ]] && echo kleine || echo grosse) KI"
}

# Version dieser Installation; die Paketauswahl gibt es nur, wenn sie sie schon kennt (dieses Skript kommt immer von main)
version_finden() {
  version="${CMX_VERSION:-}"
  if [[ -z "$version" && $fresh -eq 0 ]]; then version="$(sed -n 's/^CMX_VERSION=//p' "$DIR/deploy/.env")"; fi
  if [[ -z "$version" ]]; then
    version="$(curl -fsS "$API/tags?per_page=100" \
      | grep -oE '"name": *"v[0-9]+\.[0-9]+\.[0-9]+"' | grep -oE '[0-9]+\.[0-9]+\.[0-9]+' | sort -V | tail -n 1)" \
      || die "Neueste Version nicht ermittelbar (GitHub erreichbar?)."
  fi
  version="${version#v}"
  [[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "Ungültige Version: $version"
}
pakete_da() { curl -fsSL -o /dev/null "$RAW/v$version/deploy/services/pakete.sh" 2>/dev/null; }
# Was ist zu fragen? Zugang: nur solange er nicht abgesichert ist. Konto: nur solange es keinen Administrator gibt.
boot=0; need_admin=0; need_nz=0
if [[ "$YES" != "1" ]]; then
  if [[ "${CMX_SKIP_BOOTSTRAP:-0}" != "1" && ! -f "$BOOT_SSHD" ]]; then boot=1; fi
  if [[ $fresh -eq 1 || "$(admin_state)" == "open" ]]; then need_admin=1; fi
  if [[ $fresh -eq 0 ]] && ! grep -q '^CMX_NOTZUGANG_IPS=' "$DIR/deploy/.env"; then need_nz=1; fi   # nie gefragt: ältere Installation
fi
# ---------------------------------------------------------------------------------------------------------
# Aus einer Sicherung wiederherstellen (Regel 183): Es braucht nur den Speicher (oder die Sicherungsdatei) und den
# Instanzschlüssel. Die verschlüsselten Zugangsdaten in der Sicherung (zugang.tgz.enc) bringen Domain, Pakete, Version und
# alle Schlüssel mit. Alles wird geprüft, bevor die Installation beginnt; der Speicher wird nur gelesen.
W=/root/.cmx-wiederherstellung
wieder=''
W_KOPIA=0.23.1; W_KOPIA_SHA=416d0f84a3dbb321a8b2d8f0997b1a0a6e915babe79ee76fa6e4d2bd1e1c5178   # wie deploy/Dockerfile
ask_geheim() {  # ask_geheim <variable> <frage>: ohne Anzeige; Enter behält einen schon eingegebenen Wert
  local v
  while :; do
    IFS= read -rsp "    ${cyan}?${off} $2${!1:+ ${grey}[Enter = wie eben]${off}}: " v </dev/tty || die "Eingabe abgebrochen."
    echo; v="$(tr -d '[:space:]' <<<"$v")"
    if [[ -n "$v" ]]; then printf -v "$1" %s "$v"; fi
    [[ -z "${!1:-}" ]] || return 0
    warn "Bitte einfügen. Beim Einfügen erscheint absichtlich nichts."
  done
}
w_kopia() { AWS_ACCESS_KEY_ID="$w_key" AWS_SECRET_ACCESS_KEY="$w_secret" KOPIA_PASSWORD="$w_pass" KOPIA_CHECK_FOR_UPDATES=false "$W/kopia" --config-file="$W/verbindung" --log-dir="$W/log" "$@"; }
w_werkzeug() {
  command -v python3 >/dev/null && command -v openssl >/dev/null || { apt-get -o DPkg::Lock::Timeout=600 update -qq; DEBIAN_FRONTEND=noninteractive apt-get -o DPkg::Lock::Timeout=600 install -y -qq python3 openssl; }
  [[ ! -x "$W/kopia" ]] || return 0
  # spin schaltet «set -e» aus: jeden Schritt selbst prüfen
  curl -fsSL "https://github.com/kopia/kopia/releases/download/v$W_KOPIA/kopia-$W_KOPIA-linux-x64.tar.gz" -o "$W/kopia.tgz" \
    && echo "$W_KOPIA_SHA  $W/kopia.tgz" | sha256sum -c - >/dev/null \
    && tar -xzf "$W/kopia.tgz" -C "$W" --strip-components=1 "kopia-$W_KOPIA-linux-x64/kopia" && rm -f "$W/kopia.tgz"
}
w_verbinden() {  # nur lesend; mit $w_stand der Speicher, wie er zu diesem Zeitpunkt war
  local p="${w_prefix%/}/"
  if [[ "$w_prefix" == - ]]; then p=''; fi
  # ältere Installationen haben das Präfix ohne Schrägstrich am Schluss
  for p in "$p" "${p%/}"; do
    rm -rf "$W/verbindung" "$W/log" "$W/cache"
    w_kopia repository connect s3 --readonly --no-persist-credentials --cache-directory="$W/cache" --endpoint="$w_endpoint" --bucket="$w_bucket" \
      ${w_region:+--region="$w_region"} ${p:+--prefix="$p"} ${w_stand:+--point-in-time="$w_stand"} >"$W/meldung" 2>&1 && return 0
    grep -qi 'not initialized' "$W/meldung" || return 1
  done
  return 1
}
# Stände, neuster zuerst: Lauf|Datum|MB|zugang=Ordner quelle=id …; nur vollständige (Datenbank, Dateien und Zugangsdaten)
w_staende() {
  w_kopia snapshot list --all --json 2>>"$W/meldung" | TZ="$w_tz" python3 -c '
import json, sys, datetime
runs = {}
for x in json.load(sys.stdin) or []:
    t = x.get("tags") or {}
    if t.get("tag:cmx-run"): runs.setdefault(t["tag:cmx-run"], {})[t.get("tag:cmx-source")] = x
for k, v in sorted(runs.items(), key=lambda i: max(x["startTime"] for x in i[1].values()), reverse=True):
    if not {"database", "storage", "services"} <= set(v): continue
    at = datetime.datetime.fromisoformat(min(x["startTime"] for x in v.values())[:19] + "+00:00").astimezone()
    mb = sum((x.get("rootEntry", {}).get("summ") or {}).get("size", 0) for x in v.values()) // 1048576
    print(k, at.strftime("%d.%m.%Y %H:%M"), mb, " ".join(["zugang=%s" % v["services"]["rootEntry"]["obj"]] + ["%s=%s" % (s, x["id"]) for s, x in v.items()]), sep="|")' >"$W/staende"
}
w_oeffnen() {  # Zugangsdaten mit dem Instanzschlüssel öffnen → $W/zugang
  rm -rf "$W/zugang"; mkdir "$W/zugang"
  printf '%s\n' "$w_instanz" | openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -md sha256 -pass stdin -in "$W/zugang.enc" -out "$W/zugang.tgz" 2>/dev/null \
    && tar -xzf "$W/zugang.tgz" -C "$W/zugang" 2>/dev/null && [[ -s "$W/zugang/.env" && -s "$W/zugang/secrets/db_password" ]]
  local rc=$?; rm -f "$W/zugang.tgz"; return $rc
}
w_uebernehmen() {  # Angaben aus der Sicherung statt Fragen
  local e="$W/zugang/.env"
  base="$(env_line "$e" CMX_BASE_DOMAIN)"; valid_domain "$base" || die "In der Sicherung fehlt die Hauptdomain."
  domain="$(env_line "$e" CMX_PUBLIC_HOST)"; login="$(env_line "$e" CMX_LOGIN_HOST)"
  [[ -n "${CMX_VERSION:-}" ]] || version="$(env_line "$e" CMX_VERSION)"
  pakete="$(env_line "$e" CMX_PACKAGES | tr -d '"')"; pakete_lesen "${pakete:-alles}" || pakete_lesen alles; pakete_setzen
  ki="$(env_line "$e" CMX_KI)"; ki="${ki:-gross}"; versand=''; need_admin=0; wahl=0
}
ask_wieder() {
  local a i
  mkdir -p "$W"; chmod 700 "$W"
  # Neue Server laufen meist in Weltzeit: Stände trotzdem in der Zeit zeigen, die der Partner kennt
  w_tz="$(timedatectl show -p Timezone --value 2>/dev/null || true)"; case "$w_tz" in ''|UTC|Etc/UTC) w_tz=Europe/Zurich ;; esac
  echo; note "Halte deinen Passwort-Manager bereit. Du brauchst den ${bold}Instanzschlüssel${off} und die Angaben zu deinem Speicher."
  note "Die Sicherungen werden nur gelesen, daran ändert sich nichts. Version, Domain und Pakete kommen aus der Sicherung."
  echo; note "Wo liegt die Sicherung?"
  menu "Im S3-Speicher (System → Backup)" "Als Sicherungsdatei auf diesem Server (cmx-….tar.gz)"
  if [[ "$REPLY" == 2 ]]; then
    wieder=datei
    while :; do
      ask "Pfad der Sicherungsdatei" "${w_datei:-}"; w_datei="$REPLY"
      [[ "$w_datei" == /* && -f "$w_datei" ]] || { warn "Diese Datei gibt es nicht. Bitte den ganzen Pfad angeben, z. B. /root/cmx-20261231-021500.tar.gz."; continue; }
      if tar -xzOf "$w_datei" ./services/zugang.tgz.enc >"$W/zugang.enc" 2>/dev/null && [[ -s "$W/zugang.enc" ]]; then break; fi
      warn "Diese Sicherung ist beschädigt oder stammt aus einer Version vor 1.0.83. Ältere enthalten die Zugangsdaten nicht."
    done
    w_lauf=datei; w_name="$(basename "$w_datei")"; w_mb=$(($(stat -c %s "$w_datei") / 1048576 * 3))
  else
    wieder=s3
    spin "Werkzeug zum Lesen der Sicherung laden" w_werkzeug
    while :; do
      ask "S3-Endpunkt" "${w_endpoint:-}"; w_endpoint="${REPLY#https://}"; w_endpoint="${w_endpoint%/}"
      ask "Region (leer = keine)" "${w_region:-}"; w_region="$REPLY"
      ask "Bucket (meist wie die Adresse von CMX One, z. B. one.beispiel.ch)" "${w_bucket:-}"; w_bucket="$REPLY"
      ask "Präfix (- = keines)" "${w_prefix:-cmx-one/}"; w_prefix="$REPLY"
      ask "Access Key ID" "${w_key:-}"; w_key="$REPLY"
      ask_geheim w_secret "Secret Access Key"
      ask_geheim w_pass "Repository-Passwort"
      w_stand=''
      while :; do
        note "Sicherungen werden gesucht …"
        if w_verbinden && w_staende && [[ -s "$W/staende" ]]; then break; fi
        if [[ -s "$W/meldung" ]] && grep -qi 'invalid repository password' "$W/meldung"; then warn "Das Repository-Passwort stimmt nicht."; a=2
        elif grep -qi 'not initialized' "$W/meldung" || { [[ -e "$W/staende" ]] && ! grep -qi 'error' "$W/meldung"; }; then
          warn "In diesem Speicher ist ${w_stand:+zu diesem Zeitpunkt }keine vollständige Sicherung sichtbar."
          note "Stimmen Bucket und Präfix? Dann hat vielleicht jemand die Sicherungen gelöscht. Dank der Löschsperre sind sie noch da."
          menu "Stand vor dem Löschen suchen" "Angaben ändern" "Abbrechen"; a="$REPLY"
        else warn "Keine Verbindung: $(grep -v '^[[:space:]]*$' "$W/meldung" | tail -n 1 | cut -c1-200)"; a=2; fi
        case "$a" in 1) w_zeitpunkt ;; 2) continue 2 ;; *) die "Abgebrochen – nichts installiert und nichts gesperrt." ;; esac
      done
      break
    done
    w_waehlen
    note "Zugangsdaten aus der Sicherung werden geholt …"
    w_kopia show "$(w_id zugang)/zugang.tgz.enc" >"$W/zugang.enc" 2>>"$W/meldung" && [[ -s "$W/zugang.enc" ]] || die "In diesem Stand fehlen die Zugangsdaten (Version vor 1.0.83)."
  fi
  while :; do
    ask_geheim w_instanz "Instanzschlüssel"
    if w_oeffnen; then break; fi
    warn "Dieser Instanzschlüssel passt nicht zur Sicherung. Bitte nochmals aus dem Passwort-Manager kopieren."; w_instanz=''
  done
  ok "Instanzschlüssel passt"
  # Sicherung und eingespielte Daten liegen kurz nebeneinander
  ((disk_gb >= w_mb * 2 / 1024 + 20)) || die "Zu wenig freier Speicher: Für diese Sicherung braucht es etwa $((w_mb * 2 / 1024 + 20)) GB, frei sind $disk_gb GB."
  w_uebernehmen
}
w_id() { sed -n "s/^$w_lauf|.*[| ]$1=\([^ ]*\).*/\1/p" "$W/staende"; }
w_zeitpunkt() {
  while :; do
    ask "Zeitpunkt vor dem Löschen, höchstens 30 Tage zurück (z. B. $(date -d yesterday +%d.%m.%Y) 12:00)" ""
    if [[ "$REPLY" =~ ^([0-9]{2})\.([0-9]{2})\.([0-9]{4})\ ([0-9]{2}:[0-9]{2})$ ]] \
      && w_stand="$(date -u -d "TZ=\"$w_tz\" ${BASH_REMATCH[3]}-${BASH_REMATCH[2]}-${BASH_REMATCH[1]} ${BASH_REMATCH[4]}" +%Y-%m-%dT%H:%M:%SZ 2>/dev/null)"; then return 0; fi
    warn "Bitte als Tag.Monat.Jahr Stunde:Minute eingeben."
  done
}
w_waehlen() {  # → w_lauf, w_name, w_mb
  local lauf name mb rest zeilen=() texte=() i
  while :; do
    zeilen=(); texte=()
    while IFS='|' read -r lauf name mb rest; do
      zeilen+=("$lauf|$name|$mb"); texte+=("$name$( ((${#texte[@]})) || echo "  (neuster)")"); ((${#texte[@]} < 7)) || break
    done <"$W/staende"
    echo; note "Welcher Stand soll zurück? ${grey}(Zeiten: $w_tz)${off}"
    menu "${texte[@]}" "Ein älterer Stand (Datum eingeben)" "Früherer Stand des Speichers (falls jemand Sicherungen gelöscht hat)"
    i="$REPLY"
    if ((i <= ${#zeilen[@]})); then IFS='|' read -r w_lauf w_name w_mb <<<"${zeilen[i-1]}"; return 0; fi
    if ((i == ${#zeilen[@]} + 1)); then
      ask "Datum (z. B. $(cut -d'|' -f2 "$W/staende" | tail -n 1 | cut -d' ' -f1))" ""
      IFS='|' read -r w_lauf w_name w_mb rest <<<"$(grep -F "|$REPLY" "$W/staende" | head -n 1 || true)"
      if [[ -n "$REPLY" && -n "$w_lauf" ]]; then return 0; fi
      warn "Von diesem Tag gibt es keinen Stand. Vorhanden: $(cut -d'|' -f2 "$W/staende" | cut -d' ' -f1 | uniq | tail -n 40 | paste -sd' ')"
    else
      w_zeitpunkt; w_verbinden && w_staende && [[ -s "$W/staende" ]] || { warn "Zu diesem Zeitpunkt ist keine vollständige Sicherung da."; w_stand=''; w_verbinden && w_staende || die "Keine Verbindung zum Speicher."; }
    fi
  done
}
# Ohne Eingabe: ganzen Stand laden und einspielen
w_holen() {
  local q id
  rm -rf "$W/daten"; mkdir "$W/daten"
  if [[ "$wieder" == datei ]]; then
    # Sicherungsdatei von «cmx.sh backup» in denselben Aufbau bringen wie ein Stand aus dem Speicher
    ( set -e; cd "$W/daten"; tar -xzf "$w_datei"; mkdir database; mv db.dump database/cmx.dump; tar -xf storage.tar; rm storage.tar
      for q in pocketid:pocket-id rustdesk:rustdesk; do if [[ -f "${q%:*}.tar" ]]; then mkdir "${q#*:}"; tar -xf "${q%:*}.tar" -C "${q#*:}"; rm "${q%:*}.tar"; fi; done )
    return
  fi
  w_werkzeug && w_verbinden || { cat "$W/meldung"; return 1; }
  for q in database storage services pocket-id rustdesk; do
    id="$(w_id "$q")"; [[ -n "$id" ]] || continue
    echo "$q …"; w_kopia snapshot restore "$id" "$W/daten/$q" --no-progress || return 1
  done
}
w_einsetzen() {  # .env und Zugänge des alten Servers; die Adresse des Servers und der Notzugang gehören dem neuen
  touch "$WIEDER_OFFEN"
  install -d -m 700 secrets
  cp -a "$W/zugang/secrets/." secrets/
  (umask 077; printf '%s\n' "$w_instanz" > secrets/instance_key)
  install -m 600 "$W/zugang/.env" .env
  sed -i '/^CMX_PUBLIC_IP=/d' .env
  set_env .env CMX_VERSION "$version"
  set_env .env CMX_NOTZUGANG_IPS "\"$notzugang\""
  # VPN: Der alte Server war Teilnehmer, sein Einmalschlüssel ist verbraucht. Der neue startet mit dem eigenen NetBird und tritt
  # mit einem neuen Code bei. «an» würde Terminal und SSH sperren, bevor ein Gerät im VPN ist; «auto» schliesst danach von selbst.
  w_vpn="$(env_line .env CMX_VPN_SERVER | tr -d '"')"
  if [[ -n "$w_vpn" ]]; then
    set_env .env CMX_VPN_SERVER ""; set_env .env CMX_VPN_FEST 0
    rm -f secrets/netbird_gemeinsam_key secrets/netbird_gemeinsam_hosting_key
  fi
  if [[ "$(env_line .env CMX_VPN_SPERRE)" == an ]]; then set_env .env CMX_VPN_SPERRE auto; fi
}
ask_quelle() {
  : "${wahl0:=$wahl}" "${need0:=$need_admin}"; wahl=$wahl0; need_admin=$need0
  echo; note "${bold}Was möchtest du tun?${off}"
  menu "CMX One neu einrichten" "Aus einer Sicherung wiederherstellen (der alte Server ist weg oder wird ersetzt)"
  if [[ "$REPLY" == 2 ]]; then ask_wieder; else if [[ -n "$wieder" ]]; then version_finden; fi; wieder=''; wiederwahl=0; fi
}
ask_all() {
  if [[ $fresh -eq 1 && $wiederwahl -eq 1 ]]; then ask_quelle; fi
  if [[ $wahl -eq 1 && -z "$wieder" ]]; then ask_pakete; fi
  if [[ $boot -eq 1 ]]; then ask_access; fi
  if [[ -n "$wieder" ]]; then
    note "Die Adressen unter ${bold}$base${off} müssen jetzt auf diesen Server zeigen ($server_ip)."; check_dns
  elif [[ $fresh -eq 1 ]]; then ask_domain; check_dns; else base="$(env_line "$DIR/deploy/.env" CMX_BASE_DOMAIN)"; fi
  if [[ $need_admin -eq 1 ]]; then ask_admin; fi
  if [[ $fresh -eq 1 && -z "$wieder" && "$rolle" != vpn ]]; then
    if [[ -z "${CMX_MAIL_ADDRESS_SCHEME:-}" ]] && paket_an mail; then ask_scheme; fi
    if [[ -z "${CMX_RECOVERY_RECIPIENTS:-}" ]]; then ask_rec; fi
  fi
  if [[ $fresh -eq 1 || $need_nz -eq 1 ]]; then ask_notzugang "$base"; fi
}
summary() {
  local l
  row() { printf '    %s' "$1"; printf '%*s%s\n' $((21 - ${#1})) '' "$2"; }
  echo
  if [[ -n "$wieder" ]]; then row "Wiederherstellen" "Stand vom $w_name"; row "Version" "$version"; row "Pakete" "$(pakete_namen)"; fi
  if [[ $wahl -eq 1 && -z "$wieder" ]]; then
    row "Pakete" "$(pakete_namen)"; row "Lokale KI" "$([[ "$ki" == klein ]] && echo Kleine || echo Grosse) KI"
    case "${versand:-}" in
      postfach) row "Rechnungsversand" "Bestehendes Postfach ${grey}(Zugang trägst du später in CMX ein)${off}" ;;
      eigener) if paket_an business; then row "Rechnungsversand" "Eigener Mailserver"; fi ;;
    esac
  fi
  if [[ $boot -eq 1 ]]; then
    row "Servername" "$new_host"; row "Zeitzone" "$tz"; row "Benutzer" "$boot_user"
    row "SSH-Schlüssel" "${green}●${off} Anmeldung getestet"
  fi
  if [[ $fresh -eq 1 ]]; then row "Hauptdomain" "$base"; row "Adressen" "$dns_state"; fi
  if [[ $need_admin -eq 1 ]]; then row "Dein Konto" "$adm_first $adm_last ($adm_user)"; row "Deine E-Mail" "$adm_mail"; fi
  if [[ $fresh -eq 1 && -z "$wieder" && "$rolle" != vpn ]]; then if paket_an mail; then row "Postfächer" "$scheme@$base"; fi; row "Betreiber-Schlüssel" "${rec:-keiner}"; fi
  if [[ $fresh -eq 1 || $need_nz -eq 1 ]]; then row "Notzugang" "${notzugang:-keiner}"; fi
  echo
  if [[ -n "$wieder" ]]; then
    note "Ab jetzt läuft alles ohne weitere Eingabe. Läuft der alte Server noch? Dann schalte ihn vorher aus, damit nicht zwei gleichzeitig arbeiten."
  else note "Ab jetzt läuft alles ohne weitere Eingabe. Lass dieses Fenster offen; am Schluss findest du hier deinen Anmeldelink."; fi
  echo
}
VARS=(new_host tz boot_user pub_key key_file base adm_first adm_last adm_mail adm_user scheme rec notzugang pakete ki versand wieder w_datei w_endpoint w_region w_bucket w_prefix w_key w_secret w_pass w_stand w_lauf w_name w_mb w_tz w_instanz)
save_answers() { local v; (umask 077; for v in "${VARS[@]}"; do printf '%s=%q\n' "$v" "${!v:-}"; done > "$ANGABEN"); }

# ---------------------------------------------------------------------------------------------------------
# Gemeinsamer VPN-Server (Regel 181): nach Grundhärtung und Docker statt CMX One. Alles Weitere macht vpn-server/vpn.sh.
vpn_code() {  # weiteren CMX-One-Server aufnehmen
  local d code
  note "Zu welcher Hauptdomain gehört der Server mit CMX One? Beispiel: beispiel.ch für one.beispiel.ch"
  ask_ok valid_domain "Ungültige Domain." "Hauptdomain" "${1:-}"; d="${REPLY#one.}"
  code="$(bash vpn-server/vpn.sh code "$d" 2>>"$LOG" | sed -n 's/^code=//p')"
  [[ -n "$code" ]] || { warn "Kein Code erhalten – Details im Protokoll $LOG"; return 0; }
  note "Kopiere diesen Code ganz und füge ihn in ${bold}one.$d${off} unter ${bold}System → VPN${off} ein. Er gilt einmal und 7 Tage. Gib ihn nicht weiter."
  echo; echo "${yellow}$code${off}"; echo
}
vpn_auslagern() {  # Sicherung zusätzlich in einen S3-Speicher bei einem zweiten Anbieter
  local url reg id sec
  note "Zugang zum S3-Speicher beim zweiten Anbieter. Die Sicherungen sind schon verschlüsselt, bevor sie diesen Server verlassen."
  while :; do ask "Adresse mit Bucket, z. B. https://s3.beispiel.ch/mein-bucket" ""; url="${REPLY%/}"; [[ "$url" =~ ^https://[A-Za-z0-9.-]+/[A-Za-z0-9./_-]+$ ]] && break; [[ -n "$url" ]] || return 0; warn "Die Adresse beginnt mit https:// und endet mit dem Namen des Buckets."; done
  ask "Region" us-east-1; reg="$REPLY"; [[ "$reg" =~ ^[a-z0-9-]{1,40}$ ]] || reg=us-east-1
  ask "Access Key" ""; id="$REPLY"
  IFS= read -rsp "    ${cyan}?${off} Secret Key (wird nicht angezeigt): " sec </dev/tty; echo
  [[ "$id$sec" =~ ^[A-Za-z0-9+/=_-]{16,400}$ ]] || { warn "Zugang ungültig, nichts geändert."; return 0; }
  (umask 077; printf '%s:%s' "$id" "$sec" > secrets/s3_zugang)
  set_env .env CMX_VPN_S3_URL "$url"; set_env .env CMX_VPN_S3_REGION "$reg"
  if SPIN_SOFT=1 spin "Sicherung erstellen und auslagern" bash vpn-server/vpn.sh sicherung; then ok "Ab jetzt jede Nacht. Alte Stände löscht dort die Aufbewahrungsregel des Buckets."
  else warn "Auslagern hat nicht geklappt – Angaben prüfen und nochmals eingeben."; set_env .env CMX_VPN_S3_URL ""; fi
}
vpn_link() {
  local link; link="$(docker exec cmx-vpn-pocket-id-1 /app/pocket-id one-time-access-token "$1" 2>/dev/null | grep -oE 'https?://[^[:space:]]+/lc/[^[:space:]]+' || true)"
  if [[ -n "$link" ]]; then echo; echo "    ${bold}${cyan}$link${off}"; echo; else warn "Der Anmeldelink liess sich nicht erstellen."; fi
}
vpn_passwort() {
  note "${bold}Passwort der Sicherungen.${off} Kopiere es in deinen Passwort-Manager. Ohne dieses Passwort ist eine Sicherung nicht lesbar:"
  echo; echo "    ${yellow}$(cat secrets/sicherung_passwort)${off}"; echo
}
vpn_holen() {
  local tmp src; tmp="$(mktemp -d)"
  curl -fsSL "https://codeload.github.com/$PROJECT/tar.gz/refs/tags/v$version" | tar -xz -C "$tmp" --wildcards '*/deploy/*' || { rm -rf "$tmp"; return 1; }
  src="$(find "$tmp" -mindepth 2 -maxdepth 2 -type d -name deploy | head -1)"
  [[ -s "$src/vpn-server/vpn.sh" ]] || { rm -rf "$tmp"; echo "Version $version enthält den VPN-Server noch nicht."; return 1; }
  mkdir -p "$DIR/deploy"
  (cd "$src" && tar --exclude=./.env --exclude=./secrets --exclude=./backups -cf - .) | tar -xf - -C "$DIR/deploy"
  rm -rf "$tmp"; chmod 700 "$DIR/deploy"
}
vpn_server() {
  local admin_user=''
  if [[ $fresh -eq 0 ]]; then
    cd "$DIR/deploy"
    if [[ "$YES" == "1" ]]; then spin "VPN-Server abgleichen" bash vpn-server/vpn.sh up; return 0; fi
    while :; do
      step "Server aufnehmen"; bash vpn-server/vpn.sh status || true; echo
      local neu; neu="$(curl -fsS "$API/tags?per_page=100" 2>/dev/null | grep -oE '"name": *"v[0-9]+\.[0-9]+\.[0-9]+"' | grep -oE '[0-9]+\.[0-9]+\.[0-9]+' | sort -V | tail -n 1 || true)"
      local ist; ist="$(env_line .env CMX_VERSION)"
      menu "Einen Server mit CMX One aufnehmen" "Aktualisieren (installiert $ist, neueste ${neu:-unbekannt})" "Sicherung bei einem zweiten Anbieter einrichten" "Passwort der Sicherungen anzeigen" "Neuer Anmeldelink (Passkey verloren)" "Fertig"
      case "$REPLY" in
        1) vpn_code ;;
        2) if [[ -z "$neu" || "$neu" == "$ist" ]]; then ok "Schon auf dem neuesten Stand"; else spin "Auf Version $neu aktualisieren (mit Sicherung und Rückweg)" bash vpn-server/vpn.sh aktualisieren "$neu"; fi ;;
        3) vpn_auslagern ;;
        4) vpn_passwort ;;
        5) ask_ok valid_login "Ungültiger Benutzername." "Benutzername" ""; vpn_link "$REPLY" ;;
        *) return 0 ;;
      esac
    done
  fi
  step "VPN-Server herunterladen"
  spin "Version $version herunterladen" vpn_holen
  cd "$DIR/deploy"
  step "Einrichten"
  (umask 077; {
    echo "CMX_ROLLE=vpn"; echo "CMX_VERSION=$version"; echo "CMX_BASE_DOMAIN=$base"; echo "CMX_VPN_HOST=$domain"; echo "CMX_LOGIN_HOST=$login"
    echo "CMX_OIDC_ISSUER=https://$login"; echo "CMX_TZ=${tz:-Europe/Zurich}"; echo "CMX_NOTZUGANG_IPS=\"$notzugang\""
  } > .env.neu); mv -f .env.neu .env
  spin "Anmeldung einrichten" bash vpn-server/vpn.sh anmeldung
  create_admin   # über 127.0.0.1, bevor die Anmeldung aus dem Internet erreichbar ist
  [[ "$(admin_state)" == done ]] || die "Das Administratorkonto fehlt noch. Starte das Skript nochmals."
  spin "Administrator übernehmen" bash vpn-server/vpn.sh anmeldung
  spin "NetBird starten, Zertifikate holen, SSH nur über das VPN vorbereiten" bash vpn-server/vpn.sh up
  SPIN_SOFT=1 spin "Schutz vor Angreifern (CrowdSec)" env CMX_NO_CROWDSEC=0 bash host-security/cmx-hostsec.sh ensure-crowdsec || later "CrowdSec fehlt noch: Skript später nochmals starten"
  [[ "${CMX_NO_HAERTUNG:-0}" == 1 ]] || SPIN_SOFT=1 spin "Grundhärtung des Systems" bash hosting/cmx-haertung || true
  SPIN_SOFT=1 spin "Erste Sicherung" bash vpn-server/vpn.sh sicherung || later "Die erste Sicherung hat nicht geklappt"
  : > .vpn-fertig; rm -f "$ANGABEN"
  step "Computer verbinden"
  admin_user="$(cat secrets/.admin_ohne_passkey 2>/dev/null || echo "${adm_user:-}")"
  note "1. ${bold}Passkey:${off} Öffne den Link, klick auf ${bold}Anmelden${off} und auf ${bold}Passkey hinzufügen${off}. Er gilt eine Stunde und nur einmal."
  vpn_link "$admin_user"
  note "2. ${bold}NetBird-App${off} auf deinem Computer installieren (netbird.io). In der App ein neues Profil anlegen, zum Beispiel «Firma»,"
  note "   als Server ${bold}https://$domain${off} eintragen, verbinden und mit dem Passkey anmelden."
  note "3. Innert 5 Minuten schliesst dieser Server SSH für das Internet. Danach geht es im VPN mit: ssh $(sed -n 1p "$BOOT_STATE" 2>/dev/null)@server.$domain"
  while ask "Link abgelaufen? n = neuer Link, Enter = weiter" "" && [[ "$REPLY" == [nN]* ]]; do vpn_link "$admin_user"; done
  rm -f secrets/.admin_ohne_passkey
  echo; vpn_passwort
  step "Server aufnehmen"
  vpn_code "$base"
  box "●  Der gemeinsame VPN-Server ist bereit" "" "VPN          https://$domain" "Anmeldung    https://$login" "" "Weitere Server, Updates, Sicherung:  sudo cmx-install"
  if ((${#OFFEN[@]})); then echo; local l; for l in "${OFFEN[@]}"; do echo "    ${yellow}●${off} $l"; done; fi
}

server_ip="$(public_ip)"
scheme="${CMX_MAIL_ADDRESS_SCHEME:-}"; rec="${CMX_RECOVERY_RECIPIENTS:-}"
if [[ $fresh -eq 0 ]]; then domain="$(env_line "$DIR/deploy/.env" "$([[ "$rolle" == vpn ]] && echo CMX_VPN_HOST || echo CMX_PUBLIC_HOST)")"; login="$(env_line "$DIR/deploy/.env" CMX_LOGIN_HOST)"; fi
again=0
if [[ "$YES" != "1" && -s "$ANGABEN" ]]; then . "$ANGABEN"; again=1; fi
[[ ! -e "$WIEDER_OFFEN" || ( $again -eq 1 && -n "$wieder" ) ]] || die "Die Angaben zur abgebrochenen Wiederherstellung fehlen. Bitte den Server neu aufsetzen und das Skript nochmals starten."
version_finden
wahl=0
# Wiederherstellen kennt cmx.sh ab 1.0.83; die Sicherung bringt ihre eigene Version mit
wiederwahl=0; if [[ $fresh -eq 1 && "$YES" != "1" && "$rolle" != vpn ]]; then wiederwahl=1; fi
if [[ "$rolle" == vpn ]]; then P_AN=(0 0 0 0 0 0 0); : > "$VPN_MERKER"
elif [[ $fresh -eq 1 ]]; then
  if pakete_da; then
    if [[ "$YES" == "1" ]]; then
      pakete_lesen "${CMX_PACKAGES:-alles}" || die "CMX_PACKAGES ungültig. Möglich: alles, kern, ${P_KEY[*]}."
      [[ "${CMX_KI:-}" =~ ^(gross|klein)?$ ]] || die "CMX_KI ungültig: gross oder klein."
      ki="${CMX_KI:-$( ((mem_mb >= 15000)) && echo gross || echo klein)}"
    else
      wahl=1; ki="${ki:-gross}"
      pakete_lesen "${pakete:-alles}" || pakete_lesen alles
    fi
  elif [[ -n "${CMX_PACKAGES:-}" ]]; then warn "Version $version kennt noch keine Pakete – installiert wird alles."; fi
else pakete="$(env_line "$DIR/deploy/.env" CMX_PACKAGES | tr -d '"')"; pakete_lesen "${pakete:-alles}" || pakete_lesen alles; fi
[[ "$rolle" == vpn ]] || pakete_setzen
if [[ $fresh -eq 1 && $wahl -eq 0 && "$rolle" != vpn ]]; then urteil_text; ((u_ok)) || warn "$REPLY"; fi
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
    if [[ -n "$wieder" ]]; then
      w_oeffnen || die "Die Zugangsdaten der Sicherung fehlen. Bitte $ANGABEN löschen und das Skript nochmals starten."
      w_uebernehmen
    elif [[ $fresh -eq 1 ]]; then adressen; fi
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
    step "Alle Angaben auf einen Blick"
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
ok "$([[ "$rolle" == vpn ]] && echo VPN || echo App): $domain, Anmeldung: $login"
[[ -f /usr/local/bin/cmx-install ]] || save_installer
if [[ "$rolle" == vpn && $fresh -eq 0 ]]; then vpn_server; return 0; fi   # schon eingerichtet: nur das Menü, Firewall unberührt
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
  if paket_an team; then ufw allow 21115:21117/tcp; ufw allow 21116/udp; fi  # Fernwartung (RustDesk)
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

if [[ "$rolle" == vpn ]]; then vpn_server; return 0; fi

# ---------------------------------------------------------------------------------------------------------
step "CMX One herunterladen"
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
if [[ -n "$wieder" ]]; then
  w_einsetzen
  ok "Einstellungen und Zugänge aus der Sicherung eingesetzt"
elif [[ $fresh -eq 1 ]]; then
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
  # Zeitzone der Installation für CMX One und alle Zusatzdienste (Regel 173)
  [[ -z "${tz:-}" ]] || set_env .env.neu CMX_TZ "$tz"
  # Betreiber-Adresse (ausserhalb dieses Servers): erhält die Übersicht nach der Einrichtung, nie Passwörter
  set_env .env.neu CMX_OPERATOR_EMAIL "$(echo "${CMX_OPERATOR_EMAIL:-${adm_mail:-}}" | tr 'A-Z' 'a-z')"
  [[ "$scheme" =~ ^(vorname|vorname\.nachname|nachname)$ ]] || scheme=vorname
  set_env .env.neu CMX_MAIL_ADDRESS_SCHEME "$scheme"
  set_env .env.neu CMX_RECOVERY_RECIPIENTS "\"$rec\""
  set_env .env.neu CMX_OLLAMA 1
  # Gewählte Pakete (leer = alles) und KI; services/setup.sh richtet danach genau ihre Dienste ein
  termix=1; rustdesk=1
  if [[ "$pakete" != alles ]]; then
    set_env .env.neu CMX_PACKAGES "\"$pakete\""
    paket_an web guard || termix=0
    paket_an team || rustdesk=0
  fi
  if [[ $wahl -eq 1 ]]; then set_env .env.neu CMX_KI "$ki"; elif [[ -n "${CMX_KI:-}" ]]; then set_env .env.neu CMX_KI "$CMX_KI"; fi
  set_env .env.neu CMX_TERMIX "$termix"
  set_env .env.neu CMX_TERMIX_HOST "term.$base"
  set_env .env.neu CMX_TERMIX_SITE_ADDRESS "term.$base"
  set_env .env.neu CMX_RUSTDESK "$rustdesk"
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
if [[ -n "$wieder" ]]; then
  # Zuerst die Daten, dann die Dienste: So richtet sich keiner frisch ein
  spin "Sicherung laden (Stand vom $w_name)" w_holen
  # diese Schlüssel gehören zur Datenbank des eigenen NetBird: ohne sie richtet es sich neu ein
  [[ -f "$W/daten/services/netbird.tgz" ]] || rm -f secrets/netbird_pat secrets/netbird_store_key secrets/netbird_local_off
  mark="$(wc -l < "$LOG")"
  spin "Daten einspielen" ./cmx.sh restore-neu "$W/daten"
  fehlt="$(tail -n +$((mark + 1)) "$LOG" | sed -n 's/^✗ Datenbank nicht zurückgespielt:\([^.]*\)\..*/\1/p')"
  if [[ -n "$fehlt" ]]; then
    # nur die fehlenden aufheben: Das Nachholen darf die übrigen Dienste nicht auf den alten Stand zurücksetzen
    rm -rf backups/nachholen; mkdir -p backups/nachholen; chmod 700 backups/nachholen
    for s in $fehlt; do mv "$W/daten/services/$s".* backups/nachholen/; done
    (cd backups/nachholen && sha256sum -- * > SHA256SUMS)
    later "Daten noch nicht zurück:$fehlt. Sobald alles läuft: $DIR/deploy/services/export.sh restore $DIR/deploy/backups/nachholen"
  fi
  rm -rf "$W" "$WIEDER_OFFEN"
fi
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
step "Dienste einrichten"
b="$(env_line .env CMX_BASE_DOMAIN)"
# Nochmals prüfen, ohne zu fragen: Was am Anfang noch fehlte, kann inzwischen eingetragen sein
miss="$(echo $(dns_missing $(for h in $DNS_DIENSTE; do echo "$h.$b"; done)))"
if [[ -z "$miss" ]]; then
  mark=$(wc -l <"$LOG")
  if SPIN_SOFT=1 spin "Zusatzdienste einrichten (dauert einige Minuten)" services/setup.sh; then svc_ok=1; else svc_ok=0; fi
  tail -n +$((mark + 1)) "$LOG" | sed -n 's/^✓ //p' | while IFS= read -r l; do note "${green}✓${off} $l"; done
  ((svc_ok)) && ok "Alle gewählten Pakete laufen: $(pakete_namen)" || later "Dienste unvollständig – später erneut: $DIR/deploy/services/setup.sh"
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
  "Pakete       $(pakete_namen)$([[ ! -f services/pakete.sh ]] || echo " (ändern: in CMX One unter System → Pakete)")" \
  "Status       $DIR/deploy/cmx.sh status" \
  "Update       $DIR/deploy/cmx.sh update <version>" \
  "Protokoll    $LOG"

# Was nur du tun kannst, gesammelt am Schluss. Link und Schlüssel gehen nur auf den Bildschirm, nie ins Protokoll.
if ((${#OFFEN[@]})); then echo; for l in "${OFFEN[@]}"; do echo "    ${yellow}●${off} $l"; done; fi
if [[ -n "$wieder" ]]; then
  echo; note "${bold}Wiederhergestellt${off} ist der Stand vom $w_name. Melde dich wie gewohnt mit deinem Passkey an."
  note "Den alten Server nicht mehr einschalten. Die Sicherung läuft auf diesem hier von selbst weiter; kontrolliere es morgen unter System → Backup."
  note "${bold}Terminal und SSH${off} können sofort nur noch über das VPN gehen. Ohne VPN: von der Notzugang-Adresse aus, die du eben eingetragen hast,"
  note "oder in CMX One unter System → VPN mit «Notzugang öffnen»."
  if [[ -n "${w_vpn:-}" ]]; then
    note "${bold}Gemeinsames VPN:${off} Der alte Server war Teilnehmer von $w_vpn. Entferne ihn dort, hol einen neuen Beitrittscode und füge ihn unter"
    note "System → VPN ein. Bis dahin erreicht dieser Server die Website-Server nicht, falls seine Adresse neu ist."
  fi
  note "Hat der Server eine neue Adresse ($server_ip)? Dann trag sie auch in der Firewall beim Anbieter deiner Website-Server ein (Port 22)."
  echo; return 0
fi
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
