#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────────
#  NETSCAN · Netz-Inventur für CLOUD Meister OÜ
#  Findet alle Geräte im lokalen Netz (IP, MAC, Hersteller, Namen, Modelle,
#  Dienste, System) und schreibt alles in eine JSON-Datei.
#
#  Bezug:    über den Link eines Netzscans aus CMX One (System → NetScan). CMX
#            setzt dabei das Prüfprogramm für bekannte Lücken (@PRUEFUNG@) und
#            die Adresse des Netzscans ein. Das Ergebnis geht am Schluss von
#            selbst an CMX One; der Schlüssel dafür gilt ab dem Start 1 Stunde.
#  Ablage:   neben dem Skript in einem Unterordner JJMMTT-HHMM,
#            z. B. 261218-0248/inventur.json (+ alle Rohdaten)
#  Aufruf:   ./cmx-netscan.sh                          fragt nach dem Namen
#            ./cmx-netscan.sh --name "Muster AG"       Name direkt mitgeben
#            ./cmx-netscan.sh --name "Muster AG" 10.0.0.0/24
#  Der zuletzt verwendete Name wird in .cmx-netscan.env neben dem Skript
#  gespeichert und beim nächsten Aufruf vorgeschlagen (Enter = übernehmen).
#  Schlicht: NETSCAN_PLAIN=1 ./cmx-netscan.sh
#
#  Läuft auf macOS und Linux. Fehlende Werkzeuge (Homebrew, nmap, arp-scan,
#  python3) werden automatisch installiert.
#  Nur in Netzen verwenden, für die eine Erlaubnis vorliegt.
# ─────────────────────────────────────────────────────────────────────────────
# Holt sich selbst Administratorrechte
if [ "$(id -u)" -ne 0 ]; then
  SKRIPT="$(cd "$(dirname "$0")" && pwd)/$(basename "$0")"
  exec sudo NETSCAN_PLAIN="${NETSCAN_PLAIN:-0}" CMX_NETSCAN_NAME="${CMX_NETSCAN_NAME:-}" \
    DISPLAY="${DISPLAY:-}" WAYLAND_DISPLAY="${WAYLAND_DISPLAY:-}" XAUTHORITY="${XAUTHORITY:-}" \
    XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-}" /bin/bash "$SKRIPT" "$@"
fi

set -u
VERSION="3.4"
CMX_LINK="@LINK@"
case "$CMX_LINK" in http://*|https://*) ;; *) CMX_LINK="";; esac
CMX_SCHLUESSEL=""
START_GESAMT=$(date +%s)

# ── Argumente ────────────────────────────────────────────────────────────────
NAME_ARG=""; CIDR_ARG=""
while [ $# -gt 0 ]; do
  case "$1" in
    -n|--name) NAME_ARG="${2:-}"; shift 2;;
    --name=*)  NAME_ARG="${1#--name=}"; shift;;
    *)         CIDR_ARG="$1"; shift;;
  esac
done

# ── Darstellung ──────────────────────────────────────────────────────────────
PLAIN=0
if [ ! -t 1 ] || [ -n "${NO_COLOR:-}" ] || [ "${NETSCAN_PLAIN:-0}" = "1" ]; then PLAIN=1; fi
if [ $PLAIN -eq 0 ]; then
  f() { printf '\033[38;5;%sm' "$1"; }
  B=$'\033[1m'; D=$'\033[2m'; R=$'\033[0m'
  GRUEN="$(f 42)"; GELB="$(f 220)"; GELB2="$(f 136)"; ROT="$(f 203)"; GRAU="$(f 240)"
  CYAN="$(f 51)"; VIOLETT="$(f 141)"; WEISS="$(f 255)"; DIM="$(f 245)"
  LED="●"; OK="✓"; X="✗"
else
  B=""; D=""; R=""; GRUEN=""; GELB=""; GELB2=""; ROT=""; GRAU=""; CYAN=""; VIOLETT=""; WEISS=""; DIM=""
  LED="*"; OK="OK"; X="!!"
fi
cursor_aus() { [ $PLAIN -eq 0 ] && printf '\033[?25l'; }
cursor_an()  { [ $PLAIN -eq 0 ] && printf '\033[?25h'; }
trap 'cursor_an; printf "%s\n" "$R"; exit 130' INT TERM
trap 'cursor_an' EXIT

logo() {
  if [ $PLAIN -eq 1 ]; then printf "\nNETSCAN %s · Netz-Inventur · CLOUD Meister OÜ\n" "$VERSION"; return; fi
  local farben=(51 45 39 75 111 141) i=0
  printf "\n"
  while IFS= read -r zeile; do
    printf "  \033[38;5;%sm%s%s\n" "${farben[$i]}" "$zeile" "$R"; i=$((i+1))
  done <<'LOGO'
███╗   ██╗███████╗████████╗███████╗ ██████╗ █████╗ ███╗   ██╗
████╗  ██║██╔════╝╚══██╔══╝██╔════╝██╔════╝██╔══██╗████╗  ██║
██╔██╗ ██║█████╗     ██║   ███████╗██║     ███████║██╔██╗ ██║
██║╚██╗██║██╔══╝     ██║   ╚════██║██║     ██╔══██║██║╚██╗██║
██║ ╚████║███████╗   ██║   ███████║╚██████╗██║  ██║██║ ╚████║
╚═╝  ╚═══╝╚══════╝   ╚═╝   ╚══════╝ ╚═════╝╚═╝  ╚═╝╚═╝  ╚═══╝
LOGO
  local rt=""; [ -n "${ROUTER_NAME:-}" ] && rt="\n\n  ${DIM}Router: ${R}${WEISS}${ROUTER_NAME}${R}"
  printf "  %sNetz-Inventur %s · CLOUD Meister OÜ%s%b\n" "$DIM" "$VERSION" "$R" "$rt"
}

# Router-Name schnell ermitteln (UPnP, sonst Hersteller über die MAC-Adresse)
router_ermitteln() {
  local gw
  if [ "$(uname -s)" = "Darwin" ]; then gw="$(route -n get default 2>/dev/null | awk '/gateway:/{print $2}')"
  else gw="$(ip route show default 2>/dev/null | awk '{print $3; exit}')"; fi
  [ -n "$gw" ] || return
  if command -v python3 >/dev/null 2>&1; then
    ROUTER_NAME="$(python3 - "$gw" 2>/dev/null <<'RT'
import socket, sys, re, urllib.request, time
gw = sys.argv[1]
msg = ("M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: \"ssdp:discover\"\r\n"
       "MX: 1\r\nST: urn:schemas-upnp-org:device:InternetGatewayDevice:1\r\n\r\n").encode()
s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM); s.settimeout(0.6)
try: s.sendto(msg, ("239.255.255.250", 1900))
except Exception: sys.exit()
ende = time.time() + 2; ort = None
while time.time() < ende and not ort:
    try: data, addr = s.recvfrom(4096)
    except Exception: continue
    if addr[0] != gw: continue
    m = re.search(rb"(?im)^location:\s*(\S+)", data)
    if m: ort = m.group(1).decode()
if not ort: sys.exit()
xml = urllib.request.urlopen(ort, timeout=2).read().decode("utf-8", "replace")
def tag(t):
    m = re.search(r"<%s>([^<]+)</%s>" % (t, t), xml); return m.group(1).strip() if m else ""
herst, modell = tag("manufacturer"), tag("modelName") or tag("friendlyName")
herst = herst.capitalize() if herst.isupper() else herst
print(" ".join(x for x in (herst, modell) if x))
RT
)"
  fi
  if [ -z "${ROUTER_NAME:-}" ] && command -v arp-scan >/dev/null 2>&1; then
    local ifc; ifc="$(route -n get default 2>/dev/null | awk '/interface:/{print $2}')"
    [ -n "$ifc" ] || ifc="$(ip route show default 2>/dev/null | awk '{print $5; exit}')"
    ROUTER_NAME="$(arp-scan -I "$ifc" -x "$gw" 2>/dev/null | awk -F'\t' 'NR==1{print $3}')"
  fi
  [ -n "${ROUTER_NAME:-}" ] && ROUTER_NAME="$ROUTER_NAME ($gw)"
}

# ── Schritte & LED-Leiste ────────────────────────────────────────────────────
SCHRITTE=("Werkzeuge" "Netz" "Geräte" "Dienste" "SNMP/UPnP" "Namen" "Aussen" "Lücken" "Bericht")
STATUS=(0 0 0 0 0 0 0 0 0)   # 0 offen · 1 läuft · 2 fertig · 3 Warnung · 4 Fehler
ANZ_SCHRITTE=${#SCHRITTE[@]}

leiste() {
  local i farbe zeile="" fertig=0
  for i in $(seq 0 $((ANZ_SCHRITTE-1))); do
    case ${STATUS[$i]} in
      1) farbe="$GELB";; 2) farbe="$GRUEN"; fertig=$((fertig+1));;
      3) farbe="$GELB2"; fertig=$((fertig+1));; 4) farbe="$ROT";; *) farbe="$GRAU";;
    esac
    zeile="$zeile$farbe$LED$R $DIM${SCHRITTE[$i]}$R   "
  done
  printf "\n  %s%02d/%02d%s   %s\n" "$B$WEISS" "$1" "$ANZ_SCHRITTE" "$R" "$zeile"
}

dauer() { local s=$1; [ $s -ge 60 ] && printf "%dm %02ds" $((s/60)) $((s%60)) || printf "%ds" "$s"; }

# schritt <nr> <titel> <logdatei> <befehl...>
schritt() {
  local nr=$1 titel=$2 log=$3; shift 3
  local idx=$((nr-1)) start=$(date +%s) i=0 rc letzte el
  local frames=(⠋ ⠙ ⠹ ⠸ ⠼ ⠴ ⠦ ⠧ ⠇ ⠏)
  STATUS[$idx]=1; leiste "$nr"
  : > "$log"
  if [ $PLAIN -eq 1 ]; then
    printf "  -> %s ...\n" "$titel"
    "$@" >>"$log" 2>&1; rc=$?
  else
    cursor_aus
    "$@" >>"$log" 2>&1 & local pid=$!
    while kill -0 $pid 2>/dev/null; do
      el=$(( $(date +%s) - start ))
      local led="$GELB"; [ $((i % 8)) -ge 4 ] && led="$GELB2"
      local sp="${frames[$((i % 10))]}"
      letzte=$(tail -n 1 "$log" 2>/dev/null | tr -d '\r' | sed 's/[[:space:]]\{2,\}/ /g' | cut -c1-56)
      printf "\r\033[K  %s%s%s %s%s%s %s%s%s  %s%s%s" "$led" "$LED" "$R" "$CYAN" "$sp" "$R" "$B" "$titel" "$R" "$DIM" "$(dauer $el) · $letzte" "$R"
      i=$((i+1)); sleep 0.12
    done
    wait $pid; rc=$?
    printf "\r\033[K"; cursor_an
  fi
  el=$(( $(date +%s) - start ))
  MELDUNG="$(cat "$OUT/.meldung" 2>/dev/null)"; rm -f "$OUT/.meldung"
  if [ $rc -eq 0 ]; then
    STATUS[$idx]=2
    printf "  %s%s%s %s  %s%s%s\n" "$GRUEN" "$OK" "$R" "$titel" "$DIM" "$(dauer $el)${MELDUNG:+ · $MELDUNG}" "$R"
  elif [ $rc -eq 10 ]; then
    STATUS[$idx]=3
    printf "  %s%s%s %s  %s%s%s\n" "$GELB2" "$LED" "$R" "$titel" "$DIM" "$(dauer $el)${MELDUNG:+ · $MELDUNG}" "$R"
  else
    STATUS[$idx]=4
    printf "  %s%s%s %s  %sfehlgeschlagen nach %s%s\n" "$ROT" "$X" "$R" "$titel" "$ROT" "$(dauer $el)" "$R"
    tail -n 5 "$log" | sed "s/^/      $DIM/;s/\$/$R/"
    printf "      %sProtokoll: %s%s\n" "$DIM" "$log" "$R"
  fi
  MELDUNG=""
  return $rc
}

frage() { printf "\n  %s?%s %s %s" "$B$CYAN" "$R" "$1" "$DIM[j/n]$R "; }
abbruch() { printf "\n  %s%s%s %s\n\n" "$ROT" "$X" "$R" "$1"; exit 1; }

# ── Start ────────────────────────────────────────────────────────────────────
ROUTER_NAME=""
router_ermitteln
[ $PLAIN -eq 0 ] && clear
logo
[ "$(id -u)" -eq 0 ] || abbruch "Administratorrechte fehlen."
export PATH="/usr/local/bin:/opt/homebrew/bin:/usr/local/sbin:/opt/homebrew/sbin:$PATH"
OS="$(uname -s)"
STAMP="$(date +%y%m%d-%H%M)"
BENUTZER="${SUDO_USER:-$(id -un)}"
HEIM="$(eval echo "~$BENUTZER")"
BASIS="$(cd "$(dirname "$0")" && pwd)"
OUT="$BASIS/$STAMP"
ANZEIGE="${OUT/#$HEIM/~}"
JSON="$OUT/inventur.json"
mkdir -p "$OUT"
MELDUNG=""

# 1 · Werkzeuge prüfen und bei Bedarf installieren
brew_pfad() { for b in /opt/homebrew/bin/brew /usr/local/bin/brew; do [ -x "$b" ] && { echo "$b"; return; }; done; command -v brew 2>/dev/null; }
fehlende() {
  FEHLT=""
  command -v nmap     >/dev/null 2>&1 || FEHLT="$FEHLT nmap"
  command -v arp-scan >/dev/null 2>&1 || FEHLT="$FEHLT arp-scan"
  python3 -c "import xml.etree.ElementTree" >/dev/null 2>&1 || FEHLT="$FEHLT python3"
  FEHLT="${FEHLT# }"
}
pakete_installieren() {
  if [ "$OS" = "Darwin" ]; then
    local brew pk=""; brew="$(brew_pfad)"
    for t in $FEHLT; do case $t in python3) pk="$pk python";; *) pk="$pk $t";; esac; done
    echo "brew install$pk"
    cd /tmp && sudo -u "$BENUTZER" -H env HOMEBREW_NO_ENV_HINTS=1 HOMEBREW_NO_INSTALL_CLEANUP=1 "$brew" install $pk
  elif command -v apt-get >/dev/null 2>&1; then
    apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y nmap arp-scan python3
  elif command -v dnf >/dev/null 2>&1; then
    dnf install -y nmap arp-scan python3
  elif command -v pacman >/dev/null 2>&1; then
    pacman -Sy --noconfirm nmap arp-scan python
  else
    echo "Kein bekannter Paketmanager gefunden"; return 1
  fi
}
fehlende
if [ -z "$FEHLT" ]; then
  STATUS[0]=2; leiste 1
  printf "  %s%s%s Werkzeuge vorhanden  %snmap · arp-scan · python3%s\n" "$GRUEN" "$OK" "$R" "$DIM" "$R"
else
  STATUS[0]=1; leiste 1
  printf "  %s%s%s Es fehlt: %s%s%s\n" "$GELB" "$LED" "$R" "$B" "$FEHLT" "$R"
  BREW_FEHLT=0
  if [ "$OS" = "Darwin" ] && [ -z "$(brew_pfad)" ]; then
    BREW_FEHLT=1
    printf "    %sDafür wird zuerst Homebrew installiert (Paketverwaltung für den Mac).%s\n" "$DIM" "$R"
  fi
  if [ "$OS" = "Darwin" ] && [ "$(uname -m)" = "x86_64" ]; then
    printf "    %sAuf Intel-Macs wird nmap aus dem Quellcode gebaut, das dauert 5–15 Minuten.%s\n" "$DIM" "$R"
  fi
  printf "    %sWird jetzt automatisch installiert.%s\n" "$DIM" "$R"
  if [ $BREW_FEHLT -eq 1 ]; then
    printf "\n  %s→%s Homebrew wird installiert. Wenn nach einem Passwort gefragt wird: dein Mac-Passwort.\n\n" "$CYAN" "$R"
    sudo -u "$BENUTZER" -H env NONINTERACTIVE=1 /bin/bash -c "cd /tmp && /bin/bash -c \"\$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)\"" \
      || abbruch "Homebrew konnte nicht installiert werden. Anleitung: https://brew.sh"
    [ -n "$(brew_pfad)" ] || abbruch "Homebrew nicht gefunden. Bitte öffne das Terminal neu und starte das Skript nochmals."
    printf "\n  %s%s%s Homebrew installiert\n" "$GRUEN" "$OK" "$R"
  fi
  schritt 1 "Werkzeuge installieren" "$OUT/installation.log" pakete_installieren
  hash -r 2>/dev/null
  fehlende
  [ -z "$FEHLT" ] || abbruch "Noch nicht vorhanden: $FEHLT · Protokoll: $OUT/installation.log"
fi

# 1 · Netz erkennen
netz_erkennen() {
  if [ "$OS" = "Darwin" ]; then
    IF="$(route -n get default 2>/dev/null | awk '/interface:/{print $2}')"
    GW="$(route -n get default 2>/dev/null | awk '/gateway:/{print $2}')"
    IP="$(ipconfig getifaddr "$IF" 2>/dev/null)"
    local mask; mask="$(ifconfig "$IF" | awk '/inet /{print $4; exit}')"
    AUTO_CIDR="$(python3 -c "import ipaddress,sys; m=int(sys.argv[2],16); print(ipaddress.ip_network(sys.argv[1]+'/'+str(bin(m).count('1')),strict=False))" "$IP" "$mask" 2>/dev/null)"
  else
    IF="$(ip route show default 2>/dev/null | awk '{print $5; exit}')"
    GW="$(ip route show default 2>/dev/null | awk '{print $3; exit}')"
    local ipc; ipc="$(ip -o -4 addr show "$IF" | awk '{print $4; exit}')"
    IP="${ipc%/*}"
    AUTO_CIDR="$(python3 -c "import ipaddress,sys; print(ipaddress.ip_network(sys.argv[1],strict=False))" "$ipc" 2>/dev/null)"
  fi
}
netz_erkennen
CIDR="${CIDR_ARG:-$AUTO_CIDR}"
[ -n "${IF:-}" ] && [ -n "${IP:-}" ] && [ -n "$CIDR" ] || abbruch "Netz nicht erkannt. Bitte gib es an, z. B.: sudo $0 192.168.1.0/24"
STATUS[1]=2; leiste 2
printf "  %s%s%s Netz erkannt\n" "$GRUEN" "$OK" "$R"
printf "    %sRechner%s   %s (%s)\n" "$DIM" "$R" "$(hostname)" "$IP"
printf "    %sNetz%s      %s über %s\n" "$DIM" "$R" "$CIDR" "$IF"
printf "    %sRouter%s    %s\n" "$DIM" "$R" "${GW:-–}"
printf "    %sAblage%s    %s\n" "$DIM" "$R" "$OUT"

# Name des Netzes / Kunden
ENVDATEI="$BASIS/.cmx-netscan.env"
GESPEICHERT=""
[ -f "$ENVDATEI" ] && GESPEICHERT="$(sed -n 's/^NETSCAN_NAME="\(.*\)"$/\1/p' "$ENVDATEI" | head -1)"
NAME="${NAME_ARG:-${CMX_NETSCAN_NAME:-}}"
# Vorschlag aus dem System: gespeicherter Name, sonst WLAN-Name, sonst Computername
if [ -z "$GESPEICHERT" ]; then
  if [ "$OS" = "Darwin" ]; then
    WLAN="$(ipconfig getsummary "$IF" 2>/dev/null | awk -F' SSID : ' '/ SSID : /{print $2; exit}')"
    case "$WLAN" in ""|*redacted*) WLAN="";; esac
    RECHNER="$(scutil --get ComputerName 2>/dev/null)"
  else
    WLAN="$(iwgetid -r 2>/dev/null || nmcli -t -f active,ssid dev wifi 2>/dev/null | awk -F: '$1=="yes"{print $2; exit}')"
    RECHNER="$(hostname)"
  fi
  GESPEICHERT="${WLAN:-$RECHNER}"
fi
if [ -n "$CMX_LINK" ]; then
  NAME=""   # der Kunde steht schon im Netzscan
elif [ -z "$NAME" ]; then
  if [ -n "$GESPEICHERT" ]; then
    printf "\n  %s?%s Name des Netzes oder Kunden %s[Enter = %s]%s " "$B$CYAN" "$R" "$DIM" "$GESPEICHERT" "$R"
  else
    printf "\n  %s?%s Name des Netzes oder Kunden %s(z. B. Muster AG, Zuhause)%s " "$B$CYAN" "$R" "$DIM" "$R"
  fi
  read -r NAME
  NAME="${NAME:-$GESPEICHERT}"
fi
if [ -z "$CMX_LINK" ]; then
  NAME="${NAME:-Unbenannt}"
  NAME="$(printf '%s' "$NAME" | tr -d '"\\')"
  printf 'NETSCAN_NAME="%s"\n' "$NAME" > "$ENVDATEI"
  chown "$BENUTZER" "$ENVDATEI" 2>/dev/null
  printf "  %s%s%s Name: %s%s%s\n" "$GRUEN" "$OK" "$R" "$B" "$NAME" "$R"
fi

frage "Hast du die Erlaubnis, dieses Netz zu scannen und alle Geräte auf bekannte Lücken zu testen?"
read -r antwort
case "$antwort" in j|J|ja|Ja|y|Y) ;; *) printf "\n  Abgebrochen.\n\n"; rm -rf "$OUT"; exit 0;; esac

# Start in CMX One melden: erst jetzt läuft die Stunde, und der Link ist verbraucht
if [ -n "$CMX_LINK" ]; then
  ANTWORT="$(curl -sS --max-time 30 -X POST -w '\n%{http_code}' "$CMX_LINK/start" 2>/dev/null)"
  CMX_CODE="${ANTWORT##*$'\n'}"
  CMX_SCHLUESSEL="$(printf '%s' "$ANTWORT" | head -n 1 | tr -cd '0-9a-f')"
  if [ "$CMX_CODE" != "200" ] || [ ${#CMX_SCHLUESSEL} -ne 64 ]; then
    rm -rf "$OUT"
    case "$CMX_CODE" in
      404|410) abbruch "Dieser Link gilt nicht mehr. Bitte lass dir einen neuen Link schicken.";;
      *)       abbruch "CMX One ist nicht erreichbar. Bitte prüfe die Internetverbindung und starte die Zeile nochmals.";;
    esac
  fi
fi

# 2 · Geräte (ARP zweimal, Ping-Sweep, ARP-Speicher – auch für träge Handys)
arp_speicher() {  # IP<TAB>MAC aus dem ARP-Speicher des Rechners, nur im eigenen Netz
  { if [ "$OS" = "Darwin" ]; then arp -an -i "$IF" 2>/dev/null; else ip neigh show dev "$IF" 2>/dev/null; fi; } |
  python3 -c 'import sys,re,ipaddress
n=ipaddress.ip_network(sys.argv[1],strict=False)
for l in sys.stdin:
  i=re.search(r"(\d+\.\d+\.\d+\.\d+)",l); m=re.search(r"\b([0-9a-fA-F]{1,2}(?::[0-9a-fA-F]{1,2}){5})\b",l)
  if not i or not m: continue
  mac=":".join(x.zfill(2) for x in m.group(1).lower().split(":"))
  if ipaddress.ip_address(i.group(1)) in n and not mac.startswith(("ff:ff","01:00:5e","00:00:00")): print(i.group(1)+"\t"+mac+"\t")' "$CIDR"
}
geraete_suchen() {
  { arp-scan -I "$IF" --retry=3 -x "$CIDR"
    sleep 5
    arp-scan -I "$IF" --retry=4 --timeout=800 -x "$CIDR"; } > "$OUT/arp-roh.tsv"
  echo "Ping-Sweep für träge Geräte …"
  nmap -e "$IF" -sn -PR -PE -PS22,80,443,62078 -PU5353 -T4 --max-retries 3 "$CIDR" -oG "$OUT/ping.gnmap" >/dev/null 2>&1
  arp_speicher >> "$OUT/arp-roh.tsv"
  sort -s -u -t$'\t' -k1,1 "$OUT/arp-roh.tsv" | grep -E '^[0-9]+\.' > "$OUT/arp.tsv"
  cut -f1 "$OUT/arp.tsv" > "$OUT/ziele.txt"; echo "$IP" >> "$OUT/ziele.txt"
  echo "$(wc -l < "$OUT/arp.tsv" | tr -d ' ') Geräte gefunden" > "$OUT/.meldung"
}
schritt 3 "Geräte im Netz suchen" "$OUT/arp.log" geraete_suchen
ANZ=$(wc -l < "$OUT/arp.tsv" | tr -d ' ')

# 3 · Dienste & System (TCP) – feste Liste wichtiger Ports
TCP_PORTS="21,22,23,25,53,80,81,88,110,111,135,139,143,389,443,445,515,548,554,587,631,873,993,995,1080,1400,1443,1883,2000,3000,3306,3389,3689,4443,5000,5001,5060,5357,5432,5900,6000,6443,6511,6512,7000,7100,8000,8008,8009,8080,8081,8083,8123,8443,8554,8880,8888,9000,9091,9100,9443,10000,32400,49152,49153,62078"
tcp_scan() {
  nmap -e "$IF" -Pn -sS -sV -O --osscan-guess \
       -p "$TCP_PORTS" -T4 --max-retries 2 --host-timeout 5m --stats-every 5s \
       --script "http-title,ssl-cert,smb-os-discovery,rtsp-methods" \
       -iL "$OUT/ziele.txt" -oX "$OUT/nmap-tcp.xml"
  if grep -q "<port " "$OUT/nmap-tcp.xml" 2>/dev/null; then echo "$(grep -c '<port ' "$OUT/nmap-tcp.xml") offene Ports" > "$OUT/.meldung"; return 0; fi
  echo "Erster Versuch ohne Ergebnis – zweiter Versuch ohne Zusatzskripte"
  nmap -e "$IF" -Pn -sS -sV --version-light -p "$TCP_PORTS" -T4 --max-retries 2 \
       --host-timeout 5m --stats-every 5s -iL "$OUT/ziele.txt" -oX "$OUT/nmap-tcp.xml"
  if grep -q "<port " "$OUT/nmap-tcp.xml" 2>/dev/null; then echo "$(grep -c '<port ' "$OUT/nmap-tcp.xml") offene Ports (2. Versuch)" > "$OUT/.meldung"; return 0; fi
  echo "keine offenen TCP-Ports – siehe nmap-tcp.log" > "$OUT/.meldung"; return 10
}
schritt 4 "Dienste und Systeme erkennen" "$OUT/nmap-tcp.log" tcp_scan

# 4 · UDP (SNMP, UPnP, Bonjour)
udp_scan() {
  nmap -e "$IF" -Pn -sU -p 161,1900,5353 -T4 --max-retries 1 --host-timeout 2m --stats-every 5s \
       --script "snmp-sysdescr,snmp-info,upnp-info,dns-service-discovery" \
       -iL "$OUT/ziele.txt" -oX "$OUT/nmap-udp.xml"
}
schritt 5 "SNMP, UPnP und Bonjour abfragen" "$OUT/nmap-udp.log" udp_scan

# 5 · Rundruf
rundruf() {
  nmap -e "$IF" -sn --script "broadcast-dns-service-discovery,broadcast-upnp-info" \
       --script-args "broadcast-dns-service-discovery.timeout=8s" -oX "$OUT/nmap-broadcast.xml"
}
schritt 6 "Gerätenamen per Rundruf einsammeln" "$OUT/nmap-broadcast.log" rundruf
{ arp-scan -I "$IF" --retry=2 -x "$CIDR" 2>/dev/null; arp_speicher; } | grep -E '^[0-9]+\.' |
  while IFS=$'\t' read -r nip nmac nrest; do
    grep -q "^$nip"$'\t' "$OUT/arp.tsv" || printf '%s\t%s\t%s\n' "$nip" "$nmac" "$nrest" >> "$OUT/arp.tsv"
  done

# 7 · Aussenansicht: öffentliche IP bei Shodan InternetDB + UPnP-Weiterleitungen am Router
aussen_pruefen() {
  local pub=""
  if [ "${NETSCAN_AUSSEN:-1}" != "0" ]; then
    echo "Öffentliche IP abfragen …"
    pub="$(curl -fsS --max-time 8 https://api.ipify.org 2>/dev/null || curl -fsS --max-time 8 https://ifconfig.me/ip 2>/dev/null)"
    pub="$(printf '%s' "$pub" | tr -cd '0-9.')"
    if [ -n "$pub" ]; then
      echo "Shodan InternetDB nach $pub fragen …"
      curl -sS --max-time 10 "https://internetdb.shodan.io/$pub" > "$OUT/shodan.json" 2>/dev/null || : > "$OUT/shodan.json"
    fi
  fi
  echo "UPnP-Weiterleitungen am Router lesen …"
  python3 - "$OUT" "${GW:-}" "$pub" <<'AU'
import sys, os, json, socket, re, time, urllib.request
out, gw, pub = sys.argv[1:4]
erg = {"oeffentliche_ip": pub or None, "quelle": "Shodan InternetDB", "ports": [], "vulns": [], "hostnames": [],
       "cpes": [], "shodan_bekannt": False, "upnp_weiterleitungen": [], "upnp_lesbar": False, "fehler": []}
try:
    sd = json.load(open(os.path.join(out, "shodan.json")))
    if isinstance(sd, dict) and "ports" in sd:
        erg.update({k: sd.get(k) or [] for k in ("ports", "vulns", "hostnames", "cpes")}); erg["shodan_bekannt"] = True
except Exception:
    if pub: erg["fehler"].append("Shodan: keine Antwort")
# UPnP: Router finden, WANIPConnection/WANPPPConnection, alle Weiterleitungen lesen
msg = ("M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: \"ssdp:discover\"\r\n"
       "MX: 1\r\nST: urn:schemas-upnp-org:device:InternetGatewayDevice:1\r\n\r\n").encode()
ort = None
try:
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM); s.settimeout(0.6); s.sendto(msg, ("239.255.255.250", 1900))
    ende = time.time() + 3
    while time.time() < ende and not ort:
        try: data, addr = s.recvfrom(4096)
        except Exception: continue
        if gw and addr[0] != gw: continue
        m = re.search(rb"(?im)^location:\s*(\S+)", data)
        if m: ort = m.group(1).decode()
except Exception as e:
    erg["fehler"].append(f"UPnP-Suche: {e}")
if ort:
    try:
        xml = urllib.request.urlopen(ort, timeout=3).read().decode("utf-8", "replace")
        basis = re.match(r"(https?://[^/]+)", ort).group(1)
        for typ in ("WANIPConnection", "WANPPPConnection"):
            m = re.search(r"<serviceType>(urn:schemas-upnp-org:service:%s:\d)</serviceType>.*?<controlURL>([^<]+)</controlURL>" % typ, xml, re.S)
            if not m: continue
            st, ctl = m.group(1), m.group(2)
            url = ctl if ctl.startswith("http") else basis + ("" if ctl.startswith("/") else "/") + ctl
            erg["upnp_lesbar"] = True
            for i in range(128):
                body = ('<?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" '
                        's:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body>'
                        f'<u:GetGenericPortMappingEntry xmlns:u="{st}"><NewPortMappingIndex>{i}</NewPortMappingIndex>'
                        '</u:GetGenericPortMappingEntry></s:Body></s:Envelope>').encode()
                req = urllib.request.Request(url, data=body, headers={"Content-Type": 'text/xml; charset="utf-8"',
                      "SOAPAction": f'"{st}#GetGenericPortMappingEntry"'})
                try: antw = urllib.request.urlopen(req, timeout=3).read().decode("utf-8", "replace")
                except Exception: break
                f = lambda k: (re.search(r"<%s>([^<]*)</%s>" % (k, k), antw) or [None, ""])[1]
                erg["upnp_weiterleitungen"].append({"extern": f("NewExternalPort"), "protokoll": f("NewProtocol"),
                    "ziel_ip": f("NewInternalClient"), "ziel_port": f("NewInternalPort"),
                    "beschreibung": f("NewPortMappingDescription"), "aktiv": f("NewEnabled") in ("1", "true")})
            break
    except Exception as e:
        erg["fehler"].append(f"UPnP-Abfrage: {e}")
json.dump(erg, open(os.path.join(out, "aussen.json"), "w"), ensure_ascii=False, indent=2)
n, w = len(erg["ports"]), len(erg["upnp_weiterleitungen"])
teile = []
if pub: teile.append(f"aussen {n} offene Port(s) bekannt" if erg["shodan_bekannt"] else "aussen nichts bekannt")
teile.append(f"{w} UPnP-Weiterleitung(en)" if erg["upnp_lesbar"] else "UPnP nicht lesbar")
open(os.path.join(out, ".meldung"), "w").write(" · ".join(teile))
sys.exit(10 if (n or w or erg["vulns"]) else 0)
AU
}
schritt 7 "Aussenansicht und Weiterleitungen prüfen" "$OUT/aussen.log" aussen_pruefen

# 8 · Bekannte Lücken: Firmware lesen und die Weboberflächen aller Geräte mit lesenden Testanfragen prüfen
luecken_suchen() {
  python3 - "$OUT" "$IP" "$PRUEFUNG" <<'LU'
import base64, json, os, re, sys, tempfile, types, importlib.util
import xml.etree.ElementTree as ET
out, eigene, pruefung = sys.argv[1:4]
erg = {"geprueft": [], "weitere": 0, "funde": [], "fehler": "", "gesperrt": [], "firmware": {}}
def fertig(text, code):
    json.dump(erg, open(os.path.join(out, "luecken.json"), "w"), ensure_ascii=False, indent=2)
    open(os.path.join(out, ".meldung"), "w").write(text); sys.exit(code)
geraete = []
try:
    for h in ET.parse(os.path.join(out, "nmap-tcp.xml")).getroot().findall("host"):
        ip = next((a.get("addr") for a in h.findall("address") if a.get("addrtype") == "ipv4"), None)
        d = []
        for p in h.findall("ports/port"):
            s = p.find("service")
            if p.find("state").get("state") != "open" or s is None: continue
            name = s.get("name") or ""
            # Geräte melden ihre Weboberfläche oft unter dem Namen des Ports; ob dort eine Seite antwortet, zeigt der Aufruf
            web = name in ("http", "https", "http-proxy", "http-alt", "https-alt") or any(x.get("id") == "http-title" for x in p.findall("script"))
            if web: d.append({"proto": "tcp", "dienst": "http", "port": int(p.get("portid")), "tls": s.get("tunnel") == "ssl" or name.startswith("https")})
        if ip and ip != eigene and d: geraete.append({"ip": ip, "dienste": d})
except Exception: pass
if not geraete: fertig("keine Weboberflächen gefunden", 0)
if not pruefung or pruefung.startswith("@"):
    erg["fehler"] = "Prüfung nicht möglich"; fertig("nicht geprüft, Skript bitte in CMX One laden", 10)
with tempfile.TemporaryDirectory(prefix="cmx-netscan-") as ordner:
    pfad = os.path.join(ordner, "pruefung.py")
    with open(pfad, "wb") as f: f.write(base64.b64decode(pruefung))
    sys.dont_write_bytecode = True
    spec = importlib.util.spec_from_file_location("pruefung", pfad); w = importlib.util.module_from_spec(spec); spec.loader.exec_module(w)
    w.OPT = types.SimpleNamespace(test=True, werkzeuge=os.environ.get("NETSCAN_WERKZEUGE", ""), dns="", ca="")
    # Version der Firmware, wo das Gerät sie ohne Anmeldung nennt
    for g in geraete:
        for p in g["dienste"]:
            if g["ip"] in erg["firmware"]: break
            a = w.abruf(g["ip"], g["ip"], p["tls"], "/jason_boxinfo.xml", p["port"])
            m = re.search(r"<j:Version>\d+\.0*(\d+\.\d+)", a["text"]) if a and a["status"] == 200 else None
            if m: erg["firmware"][g["ip"]] = {"produkt": "FRITZ!OS", "version": m.group(1)}; break
            a = w.abruf(g["ip"], g["ip"], p["tls"], "/cgi-bin/authLogin.cgi", p["port"])
            m = re.search(r"<firmware>.*?<version>(?:<!\[CDATA\[)?([\d.]+)", a["text"], re.S) if a and a["status"] == 200 and "<QDocRoot" in a["text"] else None
            if m: erg["firmware"][g["ip"]] = {"produkt": "QTS", "version": m.group(1)}
    print("Weboberflächen aufrufen …", flush=True)
    seiten = w.seiten_zum_pruefen(geraete, [])
    if not seiten: fertig("keine Weboberflächen gefunden", 0)
    n = len({s["ip"] for s in seiten.values()})
    # rund 10 Anfragen pro Sekunde und Gerät
    r = w.luecken_pruefen(seiten, ordner, 100, min(150, 10 * n), min(25, len(seiten)))
erg.update(r)
if not r["geprueft"]: fertig("nicht geprüft: " + (r["fehler"] or "unbekannter Fehler"), 10)
text = "%d Fund(e) an %d Weboberfläche(n)" % (len(r["funde"]), len(r["geprueft"]))
if r["gesperrt"]: text += ", %d antworten nicht mehr" % len(r["gesperrt"])
if r["fehler"]: text += ", " + r["fehler"]
fertig(text, 10 if r["funde"] or r["gesperrt"] or r["fehler"] else 0)
LU
}
# Prüfprogramm (deploy/webscan/cmx-webscan.py) als Base64; CMX One setzt es beim Herunterladen ein
PRUEFUNG="@PRUEFUNG@"
schritt 8 "Geräte auf bekannte Lücken prüfen" "$OUT/luecken.log" luecken_suchen

# 9 · Bericht
zusammenfuehren() {
EIGENE_MAC=$( { ifconfig "$IF" 2>/dev/null | awk '/ether /{print $2; exit}'; cat "/sys/class/net/$IF/address" 2>/dev/null; } | head -1)
NETSCAN_MAC="$EIGENE_MAC" NETSCAN_VERSION="$VERSION" python3 - "$OUT" "$JSON" "$CIDR" "${GW:-}" "$IP" "$IF" "$NAME" <<'PY'
import sys, json, os, socket, platform, datetime
import xml.etree.ElementTree as ET
out, jsonpath, cidr, gw, myip, iface, name = sys.argv[1:8]

geraete = {}
def g(ip):
    return geraete.setdefault(ip, {"ip": ip, "mac": None, "hersteller": None, "namen": [],
        "system": None, "system_genauigkeit": None, "ist_router": ip == gw,
        "ist_scanner": ip == myip, "dienste": [], "details": {}})

# ARP
with open(os.path.join(out, "arp.tsv")) as f:
    for line in f:
        p = line.rstrip("\n").split("\t")
        if len(p) >= 2 and p[0].count(".") == 3:
            d = g(p[0]); d["mac"] = p[1].lower()
            if len(p) > 2 and p[2] and "Unknown" not in p[2]: d["hersteller"] = p[2]
g(myip)["mac"] = g(myip)["mac"] or (os.environ.get("NETSCAN_MAC","").lower() or None)

def addname(d, n):
    if n and n not in d["namen"]: d["namen"].append(n)

def lese(xmlfile):
    path = os.path.join(out, xmlfile)
    if not os.path.exists(path) or os.path.getsize(path) == 0: return None
    try: return ET.parse(path).getroot()
    except ET.ParseError: return None

for datei in ("nmap-tcp.xml", "nmap-udp.xml"):
    root = lese(datei)
    if root is None: continue
    for h in root.findall("host"):
        ip = next((a.get("addr") for a in h.findall("address") if a.get("addrtype") == "ipv4"), None)
        if not ip: continue
        d = g(ip)
        for a in h.findall("address"):
            if a.get("addrtype") == "mac":
                d["mac"] = d["mac"] or a.get("addr", "").lower()
                d["hersteller"] = d["hersteller"] or a.get("vendor")
        for hn in h.findall("hostnames/hostname"): addname(d, hn.get("name"))
        om = h.find("os/osmatch")
        if om is not None and not d["system"]:
            d["system"] = om.get("name"); d["system_genauigkeit"] = om.get("accuracy")
        for p in h.findall("ports/port"):
            st = p.find("state")
            if st is None or st.get("state") not in ("open", "open|filtered"): continue
            s = p.find("service")
            eintrag = {"port": int(p.get("portid")), "proto": p.get("protocol"), "status": st.get("state"),
                       "dienst": s.get("name") if s is not None else None,
                       "produkt": s.get("product") if s is not None else None,
                       "version": s.get("version") if s is not None else None,
                       "info": s.get("extrainfo") if s is not None else None,
                       "geraetetyp": s.get("devicetype") if s is not None else None}
            skripte = {sc.get("id"): sc.get("output", "").strip() for sc in p.findall("script")}
            if skripte: eintrag["skripte"] = skripte
            if st.get("state") == "open|filtered" and not skripte: continue
            d["dienste"].append(eintrag)
        for sc in h.findall("hostscript/script"):
            d["details"][sc.get("id")] = sc.get("output", "").strip()

rundruf = {}
root = lese("nmap-broadcast.xml")
if root is not None:
    for sc in root.findall("prescript/script"):
        rundruf[sc.get("id")] = sc.get("output", "").strip()
    # Namen aus Bonjour-Rundruf den IPs zuordnen
    txt = rundruf.get("broadcast-dns-service-discovery", "")
    aktuelle = None
    for line in txt.splitlines():
        l = line.strip().lstrip("|_ ").strip()
        if l.count(".") == 3 and all(x.isdigit() for x in l.split(".")):
            aktuelle = l
        elif aktuelle and l.startswith("Name="):
            addname(g(aktuelle), l[5:])

import re
def dekod(t):
    if "\\x" not in t: return t
    try: return t.encode("latin-1").decode("unicode_escape").encode("latin-1").decode("utf-8")
    except Exception: return t
for d in geraete.values():
    texte = [e.get("skripte",{}).get("dns-service-discovery","") for e in d["dienste"]]
    texte.append(d["details"].get("dns-service-discovery",""))
    namen = {}; modelle = []; hersteller_bj = None; bonjour = []
    for txt in texte:
        dienst = None
        for line in txt.splitlines():
            l = line.strip()
            m = re.match(r"^(\d+)/(tcp|udp) ([\w.-]+):", l)
            if m:
                dienst = m.group(3)
                if dienst not in bonjour: bonjour.append(dienst)
                continue
            if l.startswith("name: ") and dienst:
                n = dekod(l[6:].strip())
                if "@" in n: n = n.split("@",1)[1]
                namen.setdefault(dienst, n)
            for key in ("model=", "am=", "rpMd=", "md="):
                if l.startswith(key):
                    v = l[len(key):].strip()
                    if v and "," not in v and not v.isdigit() and v != "Xserve" and v not in modelle: modelle.append(v)
            if l.startswith("manufacturer="): hersteller_bj = l[13:].strip()
    for pref in ("airplay","companion-link","hap","sonos","smb","raop","ipp","printer","pdl-datastream","googlecast"):
        if pref in namen:
            n = namen[pref]
            if not n.lower().startswith("sonosrincon"): addname(d, n); break
    if modelle:
        rang = {"model=":0}
        d["modell"] = modelle[0]; d["modelle"] = modelle
    if hersteller_bj: d["hersteller_bonjour"] = hersteller_bj
    if bonjour: d["bonjour_dienste"] = bonjour

# Reverse-Lookup (inkl. .local über mDNS auf dem Mac)
socket.setdefaulttimeout(2)
for ip, d in geraete.items():
    try: addname(d, socket.gethostbyaddr(ip)[0])
    except Exception: pass

liste = sorted(geraete.values(), key=lambda d: tuple(int(x) for x in d["ip"].split(".")))
for d in liste: d["dienste"].sort(key=lambda e: (e["proto"], e["port"]))
ergebnis = {
    "name": name,
    "erstellt": datetime.datetime.now().isoformat(timespec="seconds"),
    "erstellt_von": "cmx-netscan " + os.environ.get("NETSCAN_VERSION","") + " · CLOUD Meister OÜ",
    "scanner": {"rechner": platform.node(), "system": platform.platform(), "ip": myip, "schnittstelle": iface},
    "netz": {"cidr": cidr, "router": gw, "anzahl_geraete": len(liste)},
    "geraete": liste,
    "rundruf": rundruf,
}
for teil in ("aussen", "luecken"):
    try: ergebnis[teil] = json.load(open(os.path.join(out, teil + ".json"), encoding="utf-8"))
    except Exception: pass
with open(jsonpath, "w", encoding="utf-8") as f:
    json.dump(ergebnis, f, ensure_ascii=False, indent=2)
# ── Kurzübersicht als Textdatei für den Kunden ──────────────────────────────
MODULBAUER = ("azurewave", "espressif", "realtek", "murata", "universal global", "hon hai", "liteon", "tuya")
def webtitel(d):  # Gerätename aus Weboberfläche oder SNMP, z. B. „Xerox B230“
    for k in ("snmp-sysdescr", "http-title"):
        for e in d["dienste"]:
            t = (e.get("skripte") or {}).get(k, "").split("\n")[0].split(";")[0].strip()
            if not t or re.search(r"^(\d{3}\b|Site doesn|.::Welcome|Index of|Login|Bad Request)", t, re.I): continue
            t = re.sub(r"\(R\)|\(TM\)|®|™", "", t)
            t = re.sub(r"\b(Printer|Network Utility|Web Image Monitor|Home Page|Embedded Web Server)\b", "", t, flags=re.I)
            t = re.sub(r"\s+", " ", t).strip(" -·:")
            if 2 < len(t) <= 28: return t
    return ""
def kurzname(d):
    if d["ist_scanner"]: return (d["namen"][0] if d["namen"] else platform.node().split(".")[0]) + " (dieser Rechner)"
    if d["ist_router"]: return "Router"
    if d["namen"]: return d["namen"][0]
    w = webtitel(d)
    if w:
        h = (d.get("hersteller") or "").split(" ")[0]
        return w if (not h or h.lower() in w.lower() or any(m in (d.get("hersteller") or "").lower() for m in MODULBAUER)) else f"{h.capitalize() if h.isupper() else h} {w}"
    return "– ohne Namen –"
router = next((d for d in liste if d["ist_router"]), None)
router_modell = ""
if router:
    for e in router["dienste"]:
        t = e.get("skripte", {}).get("upnp-info", "")
        for line in t.splitlines():
            l = line.strip()
            if l.startswith("modelName:") and not router_modell: router_modell = l.split(":",1)[1].strip()
    router_modell = " ".join(x for x in [router["hersteller"] or "", router_modell] if x)
MODELLE = {"J42dAP":"Apple TV HD","AppleTV5,3":"Apple TV HD","AppleTV6,2":"Apple TV 4K","AppleTV11,1":"Apple TV 4K (2. Gen.)",
           "AppleTV14,1":"Apple TV 4K (3. Gen.)","T8410":"eufy IndoorCam Pan 2K","DMWG03LM":"Aqara Hub (DMWG03LM)"}
HERSTELLER = {"Smart Innovation LLC":"Anker / eufy","Smart Innovation":"Anker / eufy","Apple, Inc.":"Apple",
              "Synology Incorporated":"Synology","Lumi United Technology Co., Ltd":"Aqara (Lumi)",
              "STAR MICRONICS CO.,LTD.":"Star Micronics","Zyxel Communications":"Zyxel","Sonos, Inc.":"Sonos"}
def privat(d):
    try: return bool(int(d["mac"].split(":")[0], 16) & 2)
    except Exception: return False
for d in liste:
    d["private_mac"] = privat(d)
    if any(e.get("port") == 62078 for e in d["dienste"]):  # Apple-Sync-Port: iPhone oder iPad
        d["modell"] = d.get("modell") or "iPhone/iPad"; d["hersteller"] = d["hersteller"] or "Apple"
with open(jsonpath, "w", encoding="utf-8") as f:
    json.dump(ergebnis, f, ensure_ascii=False, indent=2)
zeilen = []
for i, d in enumerate(liste, 1):
    h = d.get("hersteller_bonjour") or d["hersteller"] or ("privat (Handy/Tablet?)" if d["private_mac"] else "–")
    if any(mb in h.lower() for mb in MODULBAUER) and webtitel(d): h = webtitel(d).split(" ")[0]
    m = d.get("modell") or "–"
    if d["ist_router"] and router_modell: m = router_modell.split(" ")[-1]
    zeilen.append([str(i), kurzname(d), d["ip"], d["mac"] or "–", HERSTELLER.get(h, h), MODELLE.get(m, m)])
kopf = ["Nr", "Gerät", "IP-Adresse", "MAC-Adresse", "Hersteller", "Modell"]
breiten = [max(len(str(r[i])) for r in zeilen + [kopf]) for i in range(len(kopf))]
breiten = [min(b, 26) for b in breiten]
def fmt(r): return "  " + "  ".join(str(c)[:breiten[i]].ljust(breiten[i]) for i, c in enumerate(r))
hinweise = []
if router and any(e["port"] == 1900 for e in router["dienste"]):
    hinweise.append("UPnP ist am Router aktiv: Geräte können selbst Ports nach aussen öffnen.")
ohne = sum(1 for d in liste if not d["namen"] and not d["ist_router"] and not d["ist_scanner"] and not webtitel(d))
priv = sum(1 for d in liste if d["private_mac"] and not d["namen"] and not d.get("modell"))
if ohne: hinweise.append(f"{ohne} Gerät(e) ohne erkennbaren Namen: prüfen, ob alle bekannt sind."
    + (f" {priv} davon mit privater WLAN-Adresse – meist Handys, Tablets oder Uhren." if priv else ""))
fern = {22:"SSH",23:"Telnet",3389:"Remote Desktop",5900:"Bildschirmfreigabe (VNC)"}
for d in liste:
    offen = [fern[e["port"]] for e in d["dienste"] if e["proto"]=="tcp" and e["port"] in fern]
    if offen: hinweise.append(f"{kurzname(d)} ({d['ip']}): Fernzugang offen – {', '.join(offen)}.")
au = ergebnis.get("aussen") or {}
if au.get("ports"): hinweise.append(f"Von aussen erreichbar (laut Shodan): Port(s) {', '.join(str(p) for p in au['ports'])} an der öffentlichen IP.")
if au.get("vulns"): hinweise.append(f"Bekannte Lücken an der öffentlichen IP: {', '.join(au['vulns'][:5])}{' …' if len(au['vulns']) > 5 else ''}.")
nach_ip = {d["ip"]: kurzname(d) for d in liste}
lu = ergebnis.get("luecken") or {}
for f in lu.get("funde") or []: hinweise.insert(0, f"Bekannte Lücke an {nach_ip.get(f['ip'], f['ip'])} ({f['ip']}): {f['titel']}.")
for s in lu.get("gesperrt") or []: hinweise.append(f"{s} antwortet nach der Prüfung nicht mehr: Gerät kontrollieren und bei Bedarf neu starten.")
RISKO = {5900: "Bildschirmfreigabe (VNC)", 3389: "Remote Desktop", 22: "SSH", 23: "Telnet", 21: "FTP", 445: "Dateifreigabe (SMB)", 139: "Dateifreigabe (SMB)"}
BEKANNT = {51820: "WireGuard/VPN, z. B. NetBird – meist gewollt"}
gruppen = {}
for w in au.get("upnp_weiterleitungen") or []:
    gruppen.setdefault((w["ziel_port"], w["protokoll"]), []).append(w)
achtung = []
for (zport, proto), ws in gruppen.items():
    ports = sorted(int(w["extern"]) for w in ws if str(w["extern"]).isdigit())
    if not ports: continue
    if len(ports) == 1: bereich = f"Port {ports[0]}/{proto}"
    elif ports[-1] - ports[0] == len(ports) - 1: bereich = f"{len(ports)} Ports ({ports[0]}–{ports[-1]}/{proto})"
    else: bereich = f"{len(ports)} Ports ({', '.join(map(str, ports[:5]))}{' …' if len(ports) > 5 else ''}/{proto})"
    ziele = []
    for ip in dict.fromkeys(w["ziel_ip"] for w in ws):
        ziele.append(f"{nach_ip[ip]} ({ip})" if ip in nach_ip else f"{ip} (beim Scan nicht online)")
    zp = int(zport) if str(zport).isdigit() else 0
    text = f"Router leitet {bereich} per UPnP an {', '.join(ziele)} weiter, Zielport {zport}"
    if zp in RISKO: achtung.append(f"ACHTUNG: {text} – {RISKO[zp]} ist damit vom Internet aus erreichbar.")
    else: hinweise.append(text + (f" ({BEKANNT[zp]})." if zp in BEKANNT else "."))
hinweise[0:0] = achtung
linie = "─" * 78
t = []
t.append("CMX NETSCAN · Netz-Übersicht")
t.append(linie)
t.append(f"  Name        {name}")
t.append(f"  Datum       {datetime.datetime.now().strftime('%d.%m.%Y, %H:%M')}")
t.append(f"  Netz        {cidr}")
t.append(f"  Router      {gw}" + (f"  ·  {router_modell}" if router_modell else ""))
t.append(f"  Geräte      {len(liste)} gefunden")
t.append("")
t.append("GERÄTE")
t.append(linie)
t.append(fmt(kopf)); t.append("  " + "  ".join("-"*b for b in breiten))
for r in zeilen: t.append(fmt(r))
t.append("")
t.append("ERSTE HINWEISE")
t.append(linie)
for h in (hinweise or ["Keine auffälligen Punkte in dieser Kurzübersicht."]): t.append(f"  • {h}")
t.append("")
t.append(linie)
t.append("  Dies ist eine automatische Kurzübersicht. Den ausführlichen Bericht mit")
t.append("  Netzwerkplan und Sicherheits-Check erstellt CMX One aus der ZIP-Datei.")
t.append(linie)
with open(os.path.join(out, "Netz-Uebersicht.txt"), "w", encoding="utf-8") as f:
    f.write("\n".join(t) + "\n")
print(f"  {len(liste)} Geräte gespeichert")
PY
}
schritt 9 "Ergebnis zusammenstellen" "$OUT/bericht.log" zusammenfuehren || abbruch "JSON konnte nicht erstellt werden"
chown -R "$BENUTZER" "$OUT" 2>/dev/null

# ── Abschluss ────────────────────────────────────────────────────────────────
# ZIP-Datei für den Versand
SICHER_NAME="$(printf '%s' "$NAME" | tr '[:upper:]' '[:lower:]' | sed 's/ä/ae/g;s/ö/oe/g;s/ü/ue/g;s/[^a-z0-9]\{1,\}/-/g;s/^-//;s/-$//')"
ZIP="$BASIS/cmx-netscan-${SICHER_NAME:-netz}-$STAMP.zip"
( cd "$BASIS" && python3 -m zipfile -c "$ZIP" "$STAMP" ) >/dev/null 2>&1
chown "$BENUTZER" "$ZIP" 2>/dev/null
ZIP_ANZEIGE="${ZIP/#$HEIM/~}"

GERAETE=$(python3 -c "import json,sys; print(json.load(open(sys.argv[1]))['netz']['anzahl_geraete'])" "$JSON" 2>/dev/null || echo "?")
MIT_NAMEN=$(python3 -c "import json,sys; d=json.load(open(sys.argv[1])); print(sum(1 for g in d['geraete'] if g['namen']))" "$JSON" 2>/dev/null || echo "?")
GESAMT=$(( $(date +%s) - START_GESAMT ))
leiste $ANZ_SCHRITTE
zeile() { printf "  %s│%s  %s\n" "$VIOLETT" "$R" "$1"; }
printf "\n  %s╭─────────────────────────────────────────────────────────────%s\n" "$VIOLETT" "$R"
zeile "${B}${WEISS}Netz-Inventur fertig${R}"
zeile ""
[ -n "$NAME" ] && zeile "${DIM}Name${R}        $NAME"
zeile "${DIM}Netz${R}        $CIDR"
zeile "${DIM}Geräte${R}      $GERAETE gefunden, $MIT_NAMEN davon mit Namen"
zeile "${DIM}Dauer${R}       $(dauer $GESAMT)"
if [ -z "$CMX_LINK" ]; then
  zeile ""
  zeile "${DIM}Übersicht${R}   $ANZEIGE/Netz-Uebersicht.txt"
  zeile "${DIM}ZIP-Datei${R}   $ZIP_ANZEIGE"
  zeile "${DIM}Rohdaten${R}    $ANZEIGE/"
fi
printf "  %s╰─────────────────────────────────────────────────────────────%s\n" "$VIOLETT" "$R"

# Ergebnis an CMX One übertragen (Schlüssel über stdin, damit er nicht in der Prozessliste steht)
hochladen() {
  local versuch code
  for versuch in 1 2 3; do
    code="$(printf 'header = "Authorization: Bearer %s"\n' "$CMX_SCHLUESSEL" |
      curl -sS -K - --max-time 300 -o /dev/null -w '%{http_code}' -X POST \
        -H "Content-Type: application/zip" --data-binary "@$ZIP" "$CMX_LINK/ergebnis" 2>/dev/null)"
    case "$code" in
      2??) return 0;;
      400|401|403|404|410|413) return 1;;
    esac
    [ "$versuch" -lt 3 ] && sleep $((versuch * 5))
  done
  return 1
}
if [ -n "$CMX_LINK" ]; then
  printf "\n  %s→%s Ergebnis wird übertragen …\n" "$CYAN" "$R"
  if hochladen; then
    rm -rf "$OUT" "$ZIP"
    printf "  %s%s%s Ergebnis übertragen. Du kannst dieses Fenster jetzt schliessen.\n\n" "$GRUEN" "$OK" "$R"
    exit 0
  fi
  printf "  %s%s%s Das Ergebnis konnte nicht übertragen werden.\n" "$ROT" "$X" "$R"
  printf "    Bitte schicke diese Datei deiner IT-Betreuung: %s%s%s\n\n" "$B" "$ZIP_ANZEIGE" "$R"
  [ "$OS" = "Darwin" ] && sudo -u "$BENUTZER" open -R "$ZIP" 2>/dev/null
  exit 1
fi
[ "$OS" = "Darwin" ] && sudo -u "$BENUTZER" open -R "$ZIP" 2>/dev/null
# inventur.json auf Wunsch in die Zwischenablage (als angemeldeter Benutzer)
in_zwischenablage() {
  if [ "$OS" = "Darwin" ]; then
    launchctl asuser "$(id -u "$BENUTZER")" sudo -u "$BENUTZER" pbcopy < "$JSON" 2>/dev/null ||
      sudo -u "$BENUTZER" pbcopy < "$JSON" 2>/dev/null
    return
  fi
  local umg="XDG_RUNTIME_DIR=${XDG_RUNTIME_DIR:-/run/user/$(id -u "$BENUTZER")}"
  if [ -n "${WAYLAND_DISPLAY:-}" ] && command -v wl-copy >/dev/null 2>&1; then
    sudo -u "$BENUTZER" env "$umg" WAYLAND_DISPLAY="$WAYLAND_DISPLAY" wl-copy < "$JSON" 2>/dev/null && return 0
  fi
  if [ -n "${DISPLAY:-}" ]; then
    local xa="XAUTHORITY=${XAUTHORITY:-$HEIM/.Xauthority}"
    if command -v xclip >/dev/null 2>&1; then
      sudo -u "$BENUTZER" env "$umg" "$xa" DISPLAY="$DISPLAY" xclip -selection clipboard < "$JSON" 2>/dev/null && return 0
    fi
    if command -v xsel >/dev/null 2>&1; then
      sudo -u "$BENUTZER" env "$umg" "$xa" DISPLAY="$DISPLAY" xsel --clipboard --input < "$JSON" 2>/dev/null && return 0
    fi
  fi
  return 1
}
printf "\n  %s?%s Soll ich die inventur.json in die Zwischenablage kopieren? %s[J/n]%s " "$B$CYAN" "$R" "$DIM" "$R"
read -r kopieren
case "$kopieren" in
  n|N|nein|Nein) ;;
  *) if in_zwischenablage; then
       printf "  %s%s%s inventur.json ist in der Zwischenablage\n" "$GRUEN" "$OK" "$R"
     else
       printf "  %s%s%s Kopieren nicht möglich (keine Zwischenablage gefunden, unter Linux xclip oder wl-copy nötig)\n" "$GELB" "$LED" "$R"
       printf "    Datei: %s/inventur.json\n" "$ANZEIGE"
     fi;;
esac
printf "\n  %s?%s Möchtest du die Kurzübersicht jetzt hier sehen? %s[J/n]%s " "$B$CYAN" "$R" "$DIM" "$R"
read -r zeigen
case "$zeigen" in n|N|nein|Nein) ;; *) printf "\n"; cat "$OUT/Netz-Uebersicht.txt";; esac
printf "\n  %s→%s Lade die ZIP-Datei in CMX One unter %sSystem → NetScan%s hoch. Daraus entsteht der Bericht als PDF.\n\n" "$CYAN" "$R" "$B" "$R"

# ─────────────────────────────────────────────────────────────────────────────
#  VERSIONSGESCHICHTE
# ─────────────────────────────────────────────────────────────────────────────
#  1.0  Erste Version: arp-scan, nmap (TCP/UDP), Bonjour, JSON-Ausgabe
#  1.1  Oberfläche im Stil des CMX-One-Installers (Logo, LED-Leiste, Spinner)
#  1.2  Fehlende Werkzeuge werden automatisch installiert
#  1.3  Installation ohne Rückfrage
#  1.4  Ablage auf dem Schreibtisch
#  1.5  Ablage im Unterordner JJMMTT-HHMM neben dem Skript
#  1.6  Holt sich Administratorrechte selbst (start.sh)
#  1.7  Feste Portliste statt --top-ports (nmap 7.99), Bildschirm leeren
#  1.8  Name des Netzes / Kunden, gespeichert in .cmx-netscan.env
#  1.9  Begriffe: Netzwerkdokumentation
#  2.0  ZIP-Datei für den Versand an CLOUD Meister
#  2.1  Start mit "bash cmx-netscan.sh" behoben
#  2.2  Namensvorschlag aus WLAN-Name oder Computername
#  2.3  Kurzübersicht Netz-Uebersicht.txt für den Kunden
#  2.4  Kontaktadresse netscan@cloudmeister.ch
#  2.5  Router-Name im Kopf neben der Versionszeile
#  2.6  Hinweis, wenn die Datei nicht die Originalversion ist (666 Zeilen)
#  2.7  Zusätzlich SHA-256-Prüfsumme (robust gegen CRLF/fehlenden Umbruch)
#  2.8  Router in eigener Zeile; Kurzübersicht am Ende auf Wunsch im Terminal;
#       Versand-Hinweis als auffällige Box ganz am Schluss; Du-Form;
#       Versand nur per Mail (kein Upload-Link)
#  2.9  Träge Geräte (Ping-Sweep, ARP-Speicher, Nachzügler), eigene MAC,
#       private WLAN-Adressen als „privat (Handy/Tablet?)“; Originalprüfung
#       nur noch per Prüfsumme (keine feste Zeilenzahl mehr);
#       Port 62078 offen → Modell „iPhone/iPad“
#  3.0  Neuer Schritt „Aussen“: öffentliche IP bei Shodan InternetDB (offene
#       Ports, bekannte Lücken) und UPnP-Weiterleitungen am Router; abschaltbar
#       mit NETSCAN_AUSSEN=0
#  3.1  UPnP-Weiterleitungen zusammengefasst, Fernzugriff (VNC, RDP, SSH …)
#       als ACHTUNG zuoberst; Geräte ohne Bonjour-Namen heissen nach
#       Weboberfläche/SNMP (z. B. „Xerox B230“)
#  3.2  Am Schluss Frage, ob inventur.json in die Zwischenablage kopiert
#       werden soll (macOS pbcopy, Linux wl-copy/xclip/xsel)
#  3.3  Neuer Schritt „Lücken“: Weboberflächen aller Geräte auf bekannte
#       Lücken testen (nur lesend), Firmware von FRITZ!Box und QNAP lesen;
#       Bezug nur noch über CMX One, kein Versand per Mail mehr
#  3.4  Start über den Link eines Netzscans: keine Fragen nach Name und
#       Zwischenablage mehr, das Ergebnis geht von selbst an CMX One
#
# ─────────────────────────────────────────────────────────────────────────────
#  ERGEBNIS-DATEIEN (im Unterordner JJMMTT-HHMM)
# ─────────────────────────────────────────────────────────────────────────────
#  inventur.json         alle Geräte, Dienste und Namen (für die Auswertung)
#  Netz-Uebersicht.txt   Kurzübersicht für den Kunden
#  arp.tsv               IP, MAC und Hersteller aus dem ARP-Scan
#  nmap-tcp.xml / .log   offene TCP-Ports, Dienste, Betriebssystem
#  nmap-udp.xml / .log   SNMP, UPnP und Bonjour
#  nmap-broadcast.*      Rundruf nach Gerätenamen
#  luecken.json / .log   bekannte Lücken an den Weboberflächen, Firmware
#  aussen.json           öffentliche IP, Shodan-Daten, UPnP-Weiterleitungen
#  *.log                 Protokolle der einzelnen Schritte
#
# ─────────────────────────────────────────────────────────────────────────────
#  CLOUD Meister OÜ · cloudmeister.ch
# ─────────────────────────────────────────────────────────────────────────────
# ── Ende ──
