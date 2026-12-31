#!/usr/bin/env bash
# NetBird-Sperre (20.12.2026, neu geregelt am 31.12.2026, Regel 181): Termix, die Verwaltungsoberflächen der Zusatzdienste
# und SSH nur aus dem NetBird-Netz. CMX One selbst, Anmeldung, Webmail, Kundenportal, Shop, Meetings und Websites sind nie
# gesperrt. Aufruf als root aus deploy/, wiederholbar; läuft bei services/setup.sh, cmx.sh up/update und alle 5 Minuten
# (cmx-vpn-lock.timer). Auf dem gemeinsamen VPN-Server (CMX_ROLLE=vpn) nur SSH.
#
# Schalter CMX_VPN_SPERRE in deploy/.env:
#   auto (Vorgabe)  schliesst, sobald nachweislich ein Gerät über das VPN hierher kommt. Danach bleibt die Sperre zu, auch
#                   wenn NetBird ausfällt (Merker vpn/verriegelt): Ein Ausfall darf die Tür nicht öffnen. Stattdessen
#                   startet dieses Skript NetBird neu und meldet den Ausfall an CMX One (Ticket).
#   an              immer gesperrt (auch ohne Gerät im Netz)
#   aus             nie gesperrt (sudo ./cmx.sh vpn-sperre aus)
# Immer erlaubt: NetBird-Netz (100.64.0.0/10), Docker und Server selbst (private Bereiche, eigene öffentliche IP), die festen
# Notzugänge CMX_NOTZUGANG_IPS und der befristete Notzugang aus CMX One (vpn/notzugang: „ip ende“, 30 Minuten).
# Caddy: vpn/sperre.caddy und vpn/teil.caddy (von den Sites importiert), SSH: ufw-Regeln mit Kommentar cmx-vpn.
# Stand für CMX One: update/vpn.json (für die App nur lesbar, ohne Geheimnisse).
set -uo pipefail
cd "$(dirname "$0")/../.."
. ./.env
mkdir -p vpn
# nie zwei Läufe gleichzeitig (Timer, Notzugang, Update)
if command -v flock >/dev/null 2>&1; then exec 8>vpn/.lock; flock -w 120 8 || { echo "! NetBird-Sperre: ein anderer Lauf ist noch nicht fertig"; exit 0; }; fi
mode="${CMX_VPN_SPERRE:-auto}"
[[ "$mode" =~ ^(auto|an|aus)$ ]] || { echo "! CMX_VPN_SPERRE=$mode unbekannt – gilt als auto"; mode=auto; }
rolle_vpn=0; [[ "${CMX_ROLLE:-}" == vpn ]] && rolle_vpn=1
gemeinsam=0; [[ -n "${CMX_VPN_SERVER:-}" ]] && gemeinsam=1
now="$(date +%s)"

# ---------------------------------------------------------------- Zustand
verbunden() {
  command -v netbird >/dev/null 2>&1 || return 0
  timeout 20 netbird status --json 2>/dev/null | python3 -c 'import json,sys
try:
    d=json.load(sys.stdin); print(d["netbirdIp"].split("/")[0] if d.get("management",{}).get("connected") else "")
except Exception: print("")'
}
nb_ip="$(verbunden)" nb_if=""
down_since="$(sed -n 's/^\([0-9]\{1,12\}\)$/\1/p' vpn/ausfall 2>/dev/null | head -1)"
if [[ -n "$nb_ip" ]]; then
  rm -f vpn/ausfall vpn/neustart; down_since=""
elif command -v netbird >/dev/null 2>&1; then
  [[ -n "$down_since" ]] || { down_since="$now"; echo "$now" > vpn/ausfall; }
  # Selbst reparieren, höchstens alle 10 Minuten: zuerst der eigene NetBird-Server (falls hier), dann der Client
  last="$(cat vpn/neustart 2>/dev/null || echo 0)"; [[ "$last" =~ ^[0-9]{1,12}$ ]] || last=0
  if [[ "$mode" != aus ]] && ((now - last >= 600)); then
    echo "$now" > vpn/neustart
    if ((!gemeinsam && !rolle_vpn)) && [[ -s secrets/netbird_pat ]] && ! curl -fsS -m 5 -o /dev/null "http://127.0.0.1:${CMX_NETBIRD_PORT:-1412}/oauth2/.well-known/openid-configuration"; then
      ./cmx.sh compose up -d netbird netbird-dashboard >/dev/null 2>&1 8>&- || true
      ./cmx.sh compose restart netbird >/dev/null 2>&1 8>&- || true
    fi
    if ((rolle_vpn)); then docker compose -f vpn-server/compose.yaml up -d >/dev/null 2>&1 8>&- || true; fi
    if command -v systemctl >/dev/null 2>&1; then systemctl restart netbird >/dev/null 2>&1 8>&- || true; else netbird service restart >/dev/null 2>&1 8>&- || true; fi
    for _ in 1 2 3 4 5 6; do sleep "${CMX_VPN_WARTEN:-5}"; nb_ip="$(verbunden)"; [[ -n "$nb_ip" ]] && break; done
    if [[ -n "$nb_ip" ]]; then rm -f vpn/ausfall vpn/neustart; down_since=""; echo "✓ NetBird war getrennt und ist nach einem Neustart wieder verbunden"
    else echo "! NetBird ist getrennt, Neustart ohne Erfolg (nächster Versuch in 10 Minuten)"; fi
  fi
fi
[[ -n "$nb_ip" ]] && nb_if="$(ip -o -4 addr show 2>/dev/null | awk -v a="$nb_ip" '{split($4,p,"/"); if (p[1]==a) {print $2; exit}}')"

# Kommt nachweislich ein Gerät über das VPN hierher? Eigenes NetBird: verbundenes Gerät einer Administration. Gemeinsames
# NetBird: Dessen Geräteliste sieht dieser Server nicht, dafür den Aufruf der Probe aus dem VPN im Zugriffsprotokoll.
devices=0
if [[ -n "$nb_ip" ]]; then
  if ((gemeinsam)); then
    seit="$(cat vpn/beitritt 2>/dev/null || echo 0)"
    devices="$(python3 - "${CMX_CADDY_LOGS:-/var/log/cmx-caddy}/dienste.log" "${CMX_TERMIX_HOST:-}" "$seit" <<'PY'
import datetime, ipaddress, json, os, sys
path, host, seit = sys.argv[1:]
seen = set()
try:
    with open(path, 'rb') as f:
        f.seek(max(0, os.path.getsize(path) - 20_000_000))
        for line in f:
            if b'"100.' not in line or not host:
                continue
            try:
                d = json.loads(line); r = d['request']
                ip = ipaddress.ip_address(r.get('client_ip') or r['remote_ip'])
                ts = datetime.datetime.fromisoformat(str(d['ts']).replace('Z', '+00:00')).timestamp()
            except (ValueError, KeyError, TypeError):
                continue
            if ip in ipaddress.ip_network('100.64.0.0/10') and r.get('host') == host and d.get('status', 0) < 400 and ts >= float(seit or 0):
                seen.add(str(ip))
except OSError:
    pass
print(len(seen))
PY
)"
  else
    devices="$(timeout 60 python3 services/vpn/netbird.py status 2>/dev/null | python3 -c 'import json,sys
try: print(int(json.load(sys.stdin).get("devices",0)))
except Exception: print(0)')"
  fi
  [[ "$devices" =~ ^[0-9]+$ ]] || devices=0
fi
# Beitritt zum gemeinsamen VPN ist damit bestätigt: Das eigene NetBird wird nicht mehr gebraucht (Daten bleiben liegen)
if ((gemeinsam && devices > 0)) && [[ "${CMX_VPN_FEST:-0}" != 1 ]]; then bash services/vpn/wechsel.sh fest 8>&- && CMX_VPN_FEST=1; fi

want=0 why=""
case "$mode" in
  aus) why="ausgeschaltet (CMX_VPN_SPERRE=aus)"; rm -f vpn/verriegelt ;;
  an) want=1; why="eingeschaltet (CMX_VPN_SPERRE=an)" ;;
  auto)
    # Umstieg: Eine Sperre aus der Zeit vor Regel 181 gilt weiter, auch wenn NetBird gerade beim Update getrennt ist
    if [[ ! -e vpn/verriegelt ]] && grep -qx 'state=gesperrt' vpn/state 2>/dev/null; then : > vpn/verriegelt; fi
    if [[ -n "$nb_if" ]] && ((devices > 0)); then : > vpn/verriegelt; fi
    if [[ -e vpn/verriegelt ]]; then
      want=1
      if [[ -n "$nb_ip" ]]; then why="gesperrt: $( ((rolle_vpn)) || echo 'Terminal, Verwaltung der Zusatzdienste und ')SSH nur über das VPN"
      else why="gesperrt, aber NetBird ist auf diesem Server getrennt $( ((rolle_vpn)) || echo '(Notzugang: CMX One, System → VPN)')"; fi
    elif [[ -z "$nb_ip" ]]; then why="offen: NetBird auf diesem Server noch nicht verbunden"
    elif [[ -z "$nb_if" ]]; then why="offen: NetBird-Schnittstelle fehlt"
    else why="offen: noch kein Gerät im VPN (NetBird-App installieren und anmelden)"; fi ;;
esac

# ---------------------------------------------------------------- befristeter Notzugang (cmx.sh vpn-notzugang)
temp_ip="" temp_bis=""
{ read -r temp_ip temp_bis < vpn/notzugang; } 2>/dev/null || true
if [[ ! "$temp_ip" =~ ^[0-9.]{7,15}$ || ! "$temp_bis" =~ ^[0-9]{1,12}$ ]] || ((temp_bis <= now)); then rm -f vpn/notzugang; temp_ip="" temp_bis=""; fi

# ---------------------------------------------------------------- erlaubte Quellen (streng geprüft: sonst startet Caddy nicht)
pub="${CMX_PUBLIC_IP:-$(curl -4 -fsS --max-time 8 https://api.ipify.org 2>/dev/null || true)}"
# Antwortet der Dienst gerade nicht: letzte bekannte Adresse, sonst käme CMX One nicht mehr auf seine eigenen Dienste
if [[ "$pub" =~ ^[0-9.]{7,15}$ ]]; then echo "$pub" > vpn/eigene-ip; else pub="$(cat vpn/eigene-ip 2>/dev/null || true)"; fi
allow="$(python3 - "$pub" $temp_ip ${CMX_NOTZUGANG_IPS:-} <<'PY'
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
# Statt einer leeren Seite kommt gesperrt.html; CMX One darf den Status der Probe /cmx-zugang lesen (CORS).
src="100.64.0.0/10 private_ranges${allow:+ $allow}"
changed=0
write() {  # write <datei> <inhalt|leer>
  local f="vpn/$1" old
  old="$(cat "$f" 2>/dev/null || true)"
  [[ "$2" == "$old" ]] && return 0
  if [[ -n "$2" ]]; then printf '%s\n' "$2" > "$f.neu"; chmod 644 "$f.neu"; mv -f "$f.neu" "$f"; else rm -f "$f"; fi
  changed=1
}
zurueck() { local f; for f in sperre teil; do if [[ -e vpn/.$f.alt ]]; then mv -f "vpn/.$f.alt" "vpn/$f.caddy"; else rm -f "vpn/$f.caddy"; fi; done; }
web_id() { ./cmx.sh compose ps -q web 2>/dev/null 8>&- | head -1; }
if ((!rolle_vpn)); then
  for f in sperre teil; do rm -f "vpn/.$f.alt"; [[ -e vpn/$f.caddy ]] && cp -p "vpn/$f.caddy" "vpn/.$f.alt"; done
  if ((want)); then
    write gesperrt.html "$(cat services/vpn/gesperrt.html)"
    origin="${CMX_PUBLIC_ORIGIN:-}"; [[ "$origin" =~ ^https?://[A-Za-z0-9.:-]+$ ]] || origin="null"
    seite="handle_errors 403 {
	@cmx_vpn_seite expression \`{err.message}.startsWith('Nur mit VPN')\`
	handle @cmx_vpn_seite {
		header Access-Control-Allow-Origin $origin
		header Cache-Control no-store
		root * /etc/caddy/vpn
		rewrite * /gesperrt.html
		file_server
	}
}"
    write sperre.caddy "# CMX One – von services/vpn/lock.sh erzeugt, solange die NetBird-Sperre gilt
@cmx_vpn_fremd {
	not client_ip $src
	not path {args[:]}
}
error @cmx_vpn_fremd \"Nur mit VPN erreichbar\" 403
$seite"
    write teil.caddy "# CMX One – von services/vpn/lock.sh erzeugt, solange die NetBird-Sperre gilt
@cmx_vpn_fremd_teil {
	not client_ip $src
	path {args[:]}
}
error @cmx_vpn_fremd_teil \"Nur mit VPN erreichbar\" 403
$seite"
  else
    write sperre.caddy ""; write teil.caddy ""
  fi
  if ((changed)) && [[ -n "$(web_id)" ]]; then
    # zuerst im laufenden Caddy prüfen (Dateien sind schon eingebunden), erst dann neu starten. Lehnt Caddy ab, gilt der
    # vorherige Stand weiter: Eine bestehende Sperre geht durch einen Fehler nie auf.
    if ! ./cmx.sh compose exec -T web caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null 2>&1 8>&-; then
      zurueck; echo "✗ NetBird-Sperre: Caddy lehnt die Änderung ab – vorheriger Stand gilt weiter"; why="Caddy lehnt die Änderung ab, vorheriger Stand gilt weiter"
    elif ! ./cmx.sh compose restart web >/dev/null 2>&1 8>&- || [[ "$(docker inspect -f '{{.State.Running}}' "$(web_id)" 2>/dev/null)" != true ]]; then
      zurueck; ./cmx.sh compose restart web >/dev/null 2>&1 8>&- || true
      echo "✗ NetBird-Sperre: Caddy startet damit nicht – vorheriger Stand gilt weiter"; why="Caddy startet mit der Änderung nicht, vorheriger Stand gilt weiter"
    fi
    if ((want)) && [[ ! -e vpn/sperre.caddy ]]; then want=0; fi
  fi
  rm -f vpn/.sperre.alt vpn/.teil.alt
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
  # Notzugänge, die nicht mehr in der Liste stehen (ufw schreibt einzelne Adressen ohne /32)
  liste=" "; if ((want)); then for n in $notzugang; do liste+="${n%/32} "; done; fi
  while IFS= read -r r; do
    [[ "$r" == *"comment 'cmx-vpn-notzugang'"* ]] || continue
    ip="$(awk '{print $3}' <<<"$r")"; [[ "$liste" == *" ${ip%/32} "* ]] || del "$r"
  done <<<"$rules"
  if ((want)); then
    add "allow in on $nb_if to any port $port proto tcp comment 'cmx-vpn'"
    ((rolle_vpn)) || add "allow from 172.16.0.0/12 to any port $port proto tcp comment 'cmx-vpn'"
    for n in $liste; do add "allow from $n to any port $port proto tcp comment 'cmx-vpn-notzugang'"; done
    del "allow $port/tcp"; del "allow $port"; del "limit $port/tcp"
  elif ! have "limit $port/tcp"; then
    add "allow $port/tcp"
  fi
fi

state="$( ((want)) && echo gesperrt || echo offen )"
printf 'state=%s\nmode=%s\nnetbird_ip=%s\ndevices=%s\nreason=%s\nnotzugang=%s\n' "$state" "$mode" "$nb_ip" "$devices" "$why" "$notzugang" > vpn/state
if [[ -d update ]]; then
  t="$(mktemp update/.vpn.XXXXXX)" && python3 - "$t" "$now" "$mode" "$want" "$why" "$nb_ip" "$devices" "$down_since" "$temp_ip" "$temp_bis" "${CMX_VPN_SERVER:-}" "${CMX_VPN_FEST:-0}" "${CMX_VPN_HOST:-}" "$pub" <<'PY' && chmod 644 "$t" && mv -f "$t" update/vpn.json
import json, sys
f, now, mode, want, why, ip, dev, down, tip, tbis, server, fest, host, pub = sys.argv[1:]
json.dump({'at': int(now), 'mode': mode, 'locked': want == '1', 'reason': why, 'ip': ip or None, 'connected': bool(ip), 'devices': int(dev),
           'downSince': int(down) if down else None, 'emergency': {'ip': tip, 'until': int(tbis)} if tip else None,
           'shared': bool(server), 'confirmed': fest == '1', 'url': server or (f'https://{host}' if host else None), 'publicIp': pub or None}, open(f, 'w'))
PY
fi
echo "✓ NetBird-Sperre: $why${notzugang:+ · Notzugang: $notzugang}"
