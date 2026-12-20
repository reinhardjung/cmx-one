#!/usr/bin/env bash
# NetBird-Sperre (20.12.2026, Reiny): Verwaltung von CMX One, Termix, Verwaltungsoberflächen der Zusatzdienste und
# SSH nur noch aus dem NetBird-Netz. Aufruf als root aus deploy/, wiederholbar; läuft bei services/setup.sh,
# cmx.sh up/update und alle 5 Minuten (cmx-vpn-lock.timer).
#
# Schalter CMX_VPN_SPERRE in deploy/.env:
#   auto (Vorgabe)  gesperrt, sobald NetBird läuft, der CMX-Server verbunden ist und mindestens ein Gerät einer
#                   Administration schon einmal im NetBird-Netz war. Fällt NetBird auf dem CMX-Server aus, öffnet
#                   die Sperre wieder (Anmeldung weiter nur über Pocket ID) – so sperrt sich niemand aus.
#   an              immer gesperrt (auch ohne Gerät im Netz)
#   aus             nie gesperrt (Notschalter: sudo ./cmx.sh vpn-sperre aus)
# Immer erlaubt: NetBird-Netz (100.64.0.0/10), Docker und Server selbst (private Bereiche, eigene öffentliche IP) und
# der Notzugang CMX_NOTZUGANG_IPS (feste IPs/Netze, Leerzeichen getrennt) – für Web und SSH.
# Caddy: vpn/sperre.caddy und vpn/teil.caddy (von den Sites importiert), SSH: ufw-Regeln mit Kommentar cmx-vpn.
set -uo pipefail
cd "$(dirname "$0")/../.."
. ./.env
mode="${CMX_VPN_SPERRE:-auto}"
[[ "$mode" =~ ^(auto|an|aus)$ ]] || { echo "! CMX_VPN_SPERRE=$mode unbekannt – gilt als auto"; mode=auto; }
mkdir -p vpn

# ---------------------------------------------------------------- Zustand
nb_ip="" nb_if=""
if command -v netbird >/dev/null 2>&1; then
  nb_ip="$(netbird status --json 2>/dev/null | python3 -c 'import json,sys
try:
    d=json.load(sys.stdin); print(d["netbirdIp"].split("/")[0] if d.get("management",{}).get("connected") else "")
except Exception: print("")')"
  [[ -n "$nb_ip" ]] && nb_if="$(ip -o -4 addr show 2>/dev/null | awk -v a="$nb_ip" '{split($4,p,"/"); if (p[1]==a) {print $2; exit}}')"
fi
devices=0
if [[ -n "$nb_ip" ]]; then
  devices="$(python3 services/vpn/netbird.py status 2>/dev/null | python3 -c 'import json,sys
try: print(int(json.load(sys.stdin).get("devices",0)))
except Exception: print(0)')"
fi
want=0 why=""
case "$mode" in
  aus) why="ausgeschaltet (CMX_VPN_SPERRE=aus)" ;;
  an) want=1; why="eingeschaltet (CMX_VPN_SPERRE=an)" ;;
  auto)
    if [[ -z "$nb_ip" ]]; then why="offen: NetBird auf dem CMX-Server nicht verbunden"
    elif [[ -z "$nb_if" ]]; then why="offen: NetBird-Schnittstelle fehlt"
    elif ((devices < 1)); then why="offen: noch kein Gerät im NetBird-Netz (NetBird-App installieren und anmelden)"
    else want=1; why="gesperrt: Verwaltung und SSH nur über NetBird ($devices Gerät(e))"; fi ;;
esac

# ---------------------------------------------------------------- erlaubte Quellen (streng geprüft: sonst startet Caddy nicht)
pub="${CMX_PUBLIC_IP:-$(curl -4 -fsS --max-time 8 https://api.ipify.org 2>/dev/null || true)}"
allow="$(python3 - "$pub" ${CMX_NOTZUGANG_IPS:-} <<'PY'
import ipaddress, sys
out = []
for i, v in enumerate(sys.argv[1:]):
    try:
        n = ipaddress.ip_network(v.strip(), strict=False)
    except ValueError:
        if i and v.strip():
            print(f"! Notzugang: {v!r} ist keine IP-Adresse – ignoriert", file=sys.stderr)
        continue
    if n.version == 4 and n.prefixlen >= 8 and str(n) not in out:
        out.append(str(n))
print(" ".join(out))
PY
)"
notzugang="$(printf '%s\n' $allow | grep -vxF "${pub:-x}/32" | tr '\n' ' ' | sed 's/ *$//')"

# ---------------------------------------------------------------- Caddy
# sperre.caddy: ganze Adresse gesperrt, die Argumente des Imports sind öffentliche Ausnahmen
# teil.caddy:   nur die Pfade aus den Argumenten gesperrt (z. B. /admin von Listmonk und Bulwark)
src="100.64.0.0/10 private_ranges${allow:+ $allow}"
changed=0
write() {  # write <datei> <inhalt|leer>
  local f="vpn/$1" old
  old="$(cat "$f" 2>/dev/null || true)"
  [[ "$2" == "$old" ]] && return 0
  if [[ -n "$2" ]]; then printf '%s\n' "$2" > "$f.neu"; chmod 644 "$f.neu"; mv -f "$f.neu" "$f"; else rm -f "$f"; fi
  changed=1
}
if ((want)); then
  write sperre.caddy "# CMX One – von services/vpn/lock.sh erzeugt, solange die NetBird-Sperre gilt
@cmx_vpn_fremd {
	not client_ip $src
	not path {args[:]}
}
error @cmx_vpn_fremd \"Nur über das NetBird-Netz (VPN) erreichbar\" 403"
  write teil.caddy "# CMX One – von services/vpn/lock.sh erzeugt, solange die NetBird-Sperre gilt
@cmx_vpn_fremd_teil {
	not client_ip $src
	path {args[:]}
}
error @cmx_vpn_fremd_teil \"Nur über das NetBird-Netz (VPN) erreichbar\" 403"
else
  write sperre.caddy ""; write teil.caddy ""
fi
if ((changed)) && [[ -n "$(./cmx.sh compose ps -q web 2>/dev/null)" ]]; then
  # zuerst im laufenden Caddy prüfen (Dateien sind schon eingebunden), erst dann neu starten
  if ! ./cmx.sh compose exec -T web caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null 2>&1; then
    rm -f vpn/sperre.caddy vpn/teil.caddy
    echo "✗ NetBird-Sperre: Caddy lehnt sie ab – Sperre zurückgenommen"; want=0; why="offen: Caddy-Fehler"
  elif ! ./cmx.sh compose restart web >/dev/null 2>&1 || [[ "$(docker inspect -f '{{.State.Running}}' "$(./cmx.sh compose ps -q web 2>/dev/null | head -1)" 2>/dev/null)" != true ]]; then
    # Caddy lehnt die Datei ab: Sperre zurücknehmen, damit nichts ausfällt
    rm -f vpn/sperre.caddy vpn/teil.caddy; ./cmx.sh compose restart web >/dev/null 2>&1 || true
    echo "✗ NetBird-Sperre: Caddy startet damit nicht – Sperre zurückgenommen"; want=0; why="offen: Caddy-Fehler"
  fi
fi

# ---------------------------------------------------------------- SSH (ufw)
if command -v ufw >/dev/null 2>&1 && ufw status 2>/dev/null | grep -q 'Status: active'; then
  port="$(sshd -T 2>/dev/null | awk '$1 == "port" {print $2; exit}')"; port="${port:-22}"
  rules="$(ufw show added 2>/dev/null | sed -n 's/^ufw //p')"
  [[ "$port" =~ ^[0-9]{1,5}$ ]] || port=22
  # Regeln als Text wie in „ufw show added“; alle Teile sind geprüft (Port, Schnittstelle, IP-Netze), daher eval
  have() { grep -qxF "$1" <<<"$rules"; }
  add() { have "$1" || eval "ufw $1" >/dev/null 2>&1; }
  del() { if have "$1"; then eval "ufw delete $1" >/dev/null 2>&1; fi; return 0; }
  [[ "$nb_if" =~ ^[A-Za-z0-9_.-]{1,15}$ ]] || nb_if=wt0
  if ((want)); then
    add "allow in on $nb_if to any port $port proto tcp comment 'cmx-vpn'"
    add "allow from 172.16.0.0/12 to any port $port proto tcp comment 'cmx-vpn'"
    for n in $notzugang; do add "allow from $n to any port $port proto tcp comment 'cmx-vpn-notzugang'"; done
    # Notzugänge, die nicht mehr in der Liste stehen
    while IFS= read -r r; do
      [[ "$r" == *"comment 'cmx-vpn-notzugang'"* ]] || continue
      ip="$(awk '{print $3}' <<<"$r")"; [[ " $notzugang " == *" $ip "* ]] || del "$r"
    done <<<"$rules"
    del "allow $port/tcp"; del "allow $port"; del "limit $port/tcp"
  else
    add "allow $port/tcp"
  fi
fi

state="$( ((want)) && echo gesperrt || echo offen )"
printf 'state=%s\nmode=%s\nnetbird_ip=%s\ndevices=%s\nreason=%s\nnotzugang=%s\n' "$state" "$mode" "$nb_ip" "$devices" "$why" "$notzugang" > vpn/state
echo "✓ NetBird-Sperre: $why${notzugang:+ · Notzugang: $notzugang}"
