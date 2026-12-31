#!/usr/bin/env bash
# CMX One – Reparatur-Dienst des eigenen Servers (17.12.2026), derselbe Weg wie System → Updates:
# CMX One legt nur einen Auftrag „<auftrag-id> <aktion>“ in deploy/hostsec/inbox/request ab. systemd (cmx-hostsec.path)
# startet dann dieses Skript als root („run“); es prüft die Aktion gegen eine feste Liste, führt sie aus und schreibt
# Zustand und Ausgabe nach deploy/hostsec/runs/<id>.state bzw. <id>.log. Der App-Container sieht deploy/hostsec nur
# lesend, schreiben darf er nur in inbox. Kein Zeitplan für Änderungen – es läuft nur, was die Administration auslöst.
# Einzige Ausnahme: nötige Ports offen halten.
#
#   install-service   (root) Ordner und systemd-Units einrichten (cmx.sh up/update ruft das auf), wiederholbar
#   run               (root, cmx-hostsec.service) Auftrag aus inbox/request ausführen
#   status            (root, Timer alle 15 Minuten) Stand des CMX-Caddy (Container) nach hostsec/status schreiben, nötige
#                     Ports der Firewall nachtragen und ihren Stand nach hostsec/ports schreiben (hosting/cmx-ports)
#   install-security  (root, install.sh) CrowdSec mit Firewall-Sperre und Leserechte einrichten
#   ensure-crowdsec   (root, cmx.sh up/update) CrowdSec nachinstallieren, wenn es auf diesem Server noch nie da war
set -uo pipefail
DEPLOY="$(cd "$(dirname "$0")/.." && pwd)"
HS="$DEPLOY/hostsec"
ACTIONS="crowdsec_install crowdsec_start firewall_enable wazuh_start prepare reboot updates_reboot doctor"

need_root() { [[ $EUID -eq 0 ]] || { echo "Bitte als root ausführen." >&2; exit 1; }; }
now() { date -u +%Y-%m-%dT%H:%M:%SZ; }
# Datei atomar und für die App lesbar schreiben
put() { local t; t="$(mktemp "$1.XXXXXX")"; cat > "$t"; chmod 644 "$t"; mv -f "$t" "$1"; }

dirs() {
  mkdir -p "$HS/inbox" "$HS/runs"
  if [[ "$(uname -s)" == "Linux" && $EUID -eq 0 ]]; then
    chown root:root "$HS" "$HS/runs"; chmod 755 "$HS" "$HS/runs"
    chown 1000:1000 "$HS/inbox"; chmod 700 "$HS/inbox"
  fi
}

# SSH-Benutzer der Installation (für Leserechte und CMX-Layout)
own_user() {
  local u
  u="$(sed -n 1p /etc/cmx-bootstrap-user 2>/dev/null)"
  [[ -n "$u" ]] || u="${SUDO_USER:-}"
  [[ -n "$u" && "$u" != root ]] && id "$u" >/dev/null 2>&1 && echo "$u"
}

# ---------------------------------------------------------------------------------------------- Aktionen
a_firewall_enable() {
  command -v ufw >/dev/null 2>&1 || { apt-get update -qq && apt-get install -y -qq ufw; } || return 1
  # SSH, Web und was die Container von CMX One veröffentlichen (je nach Paket)
  python3 -I "$DEPLOY/hosting/cmx-ports" enable cmx --text
}

crowdsec_bouncer_docker() {
  # Docker-Ports umgehen INPUT: Sperren auch in DOCKER-USER (Web über den CMX-Caddy)
  local f=/etc/crowdsec/bouncers/crowdsec-firewall-bouncer.yaml
  [[ -f "$f" ]] || return 0
  # immer als „  - DOCKER-USER“ unter iptables_chains (früher ohne Einrückung geschrieben → YAML ungültig, Bouncer startete nicht)
  if grep -qE '^\s*#?\s*-\s*DOCKER-USER\s*$' "$f"; then sed -i -E 's/^\s*#?\s*-\s*DOCKER-USER\s*$/  - DOCKER-USER/' "$f"
  else sed -i -E '/^iptables_chains:/a\  - DOCKER-USER' "$f"; fi
}

a_crowdsec_install() {
  export DEBIAN_FRONTEND=noninteractive
  dirs; echo angefangen | put "$CS_STATE"
  if ! dpkg -s crowdsec >/dev/null 2>&1; then
    echo "Paketquelle von CrowdSec einrichten"
    curl -fsSL https://install.crowdsec.net | sh || return 1
    apt-get update -qq && apt-get install -y -qq crowdsec || return 1
  fi
  dpkg -s crowdsec-firewall-bouncer-iptables >/dev/null 2>&1 || apt-get install -y -qq crowdsec-firewall-bouncer-iptables || return 1
  echo "Regeln: Linux, SSH, Caddy (Web)"
  cscli hub update >/dev/null 2>&1 || true
  cscli collections install crowdsecurity/linux crowdsecurity/sshd crowdsecurity/caddy >/dev/null 2>&1 || true
  # Zugriffsprotokoll des CMX-Caddy (Container, nach /var/log/cmx-caddy eingebunden)
  mkdir -p /etc/crowdsec/acquis.d /var/log/cmx-caddy
  printf 'filenames:\n  - /var/log/cmx-caddy/access.log\nlabels:\n  type: caddy\n' > /etc/crowdsec/acquis.d/cmx-caddy.yaml
  crowdsec_bouncer_docker
  a_crowdsec_start || return 1
  echo eingerichtet | put "$CS_STATE"
}

# Installationen von vor dem 17.12.2026 haben CrowdSec nie bekommen (blumio, 22.12.2026): up/Update holt es nach.
# Nie gegen eine Entscheidung der Administration: CMX_NO_CROWDSEC=1, ein entferntes, ein angehaltenes und ein selbst
# eingerichtetes CrowdSec bleiben, wie sie sind. CS_STATE hält fest, dass CMX es schon einmal eingerichtet hat.
CS_STATE="$HS/crowdsec"
pkg_state() { dpkg-query -W -f='${Status}' "$1" 2>/dev/null || true; }
ensure_crowdsec() {
  [[ "${CMX_NO_CROWDSEC:-0}" != "1" ]] || return 0
  command -v dpkg-query >/dev/null 2>&1 && command -v apt-get >/dev/null 2>&1 || return 0
  local state cs; state="$(cat "$CS_STATE" 2>/dev/null || true)"; cs="$(pkg_state crowdsec)"
  [[ "$state" != eingerichtet ]] || return 0
  if [[ "$state" != angefangen ]]; then
    # vorhanden (Installer oder von Hand): nur merken, damit ein späteres Entfernen gilt
    if [[ "$cs" == *" installed" ]]; then dirs; echo eingerichtet | put "$CS_STATE"; return 0; fi
    # entfernt, Konfiguration noch da: bewusst abgewählt
    [[ -z "$cs" || "$cs" == *" not-installed" ]] || return 0
  fi
  echo "CrowdSec (Sperre für Angreifer, SSH und Web) fehlt und wird eingerichtet …"
  a_crowdsec_install
}

a_crowdsec_start() {
  systemctl cat crowdsec.service >/dev/null 2>&1 || { echo "CrowdSec ist nicht installiert – bitte „CrowdSec installieren“." >&2; return 1; }
  systemctl enable crowdsec >/dev/null 2>&1; systemctl restart crowdsec || return 1
  if systemctl cat crowdsec-firewall-bouncer.service >/dev/null 2>&1; then
    crowdsec_bouncer_docker
    systemctl enable crowdsec-firewall-bouncer >/dev/null 2>&1; systemctl restart crowdsec-firewall-bouncer || return 1
  fi
  sleep 3
  systemctl is-active crowdsec && cscli bouncers list 2>/dev/null | head -20
}

a_wazuh_start() {
  systemctl cat wazuh-agent.service >/dev/null 2>&1 || { echo "Der Wazuh-Agent ist nicht installiert." >&2; return 1; }
  systemctl enable wazuh-agent >/dev/null 2>&1; systemctl restart wazuh-agent || return 1
  sleep 5; systemctl is-active wazuh-agent
  grep -h "status=" /var/ossec/var/run/wazuh-agentd.state 2>/dev/null | head -1 || true
}

a_prepare() {
  local u; u="$(own_user)" || true
  [[ -n "$u" ]] || { echo "SSH-Benutzer der Installation unbekannt (/etc/cmx-bootstrap-user fehlt)." >&2; return 1; }
  sh "$DEPLOY/host-security/setup-host.sh" "$u"
}

a_reboot() {
  local l i
  for l in /var/lib/dpkg/lock-frontend /var/lib/dpkg/lock; do
    i="$(stat -c %i "$l" 2>/dev/null)" || continue
    if grep -q ":$i " /proc/locks; then echo "Auf dem Server werden gerade Updates installiert – nicht neu gestartet. Bitte danach erneut versuchen."; return 1; fi
  done
  echo "Neustart in einer Minute (ausgelöst in CMX One)."
  shutdown -r +1 "CMX One: Neustart, ausgelöst in CMX One" 2>&1
}

# alle offenen Updates installieren, danach neu starten (Regel 162); dasselbe Skript wie auf den übrigen Servern
a_updates_reboot() { CMX_DEPLOY="$DEPLOY" bash "$DEPLOY/hosting/cmx-updates"; }

a_doctor() { bash "$DEPLOY/cmx.sh" doctor 2>&1; }

# WordPress-Anmeldung über Pocket ID (20.12.2026): Client „wp-<domain>“ anlegen; Secret nur für die App lesbar
a_wp_oidc() {
  local d=$1 dir="$HS/wp-oidc" out
  install -d -m 750 "$dir"; chown root:1000 "$dir" 2>/dev/null || true
  out="$dir/$d.secret"
  bash "$DEPLOY/cmx.sh" wp-oidc-client "$d" "$out" 2>&1 || return 1
  [[ -s "$out" ]] || { echo "Kein Secret erhalten."; return 1; }
  chown 1000:1000 "$out"; chmod 600 "$out"
  echo "Pocket-ID-Client wp-$d bereit."
}

# ---------------------------------------------------------------------------------------------- Stand des CMX-Caddy
write_status() {
  dirs
  local cid caddy=inactive mods="" geodb="" db=/etc/caddy/cmx/geoip/country.mmdb
  if command -v docker >/dev/null 2>&1; then
    cid="$(docker ps -q --filter label=com.docker.compose.project=cmx-one --filter label=com.docker.compose.service=web 2>/dev/null | head -1)"
    if [[ -n "$cid" ]]; then
      caddy=active
      local list; list="$(docker exec "$cid" caddy list-modules 2>/dev/null)"
      grep -qx 'http.handlers.waf' <<< "$list" && mods="waf"
      grep -qx 'http.matchers.maxmind_geolocation' <<< "$list" && mods="${mods:+$mods,}geoip"
    fi
  fi
  if [[ -s "$db" ]] && tail -c 131072 "$db" | LC_ALL=C grep -a -q 'MaxMind\.com'; then geodb="$(stat -c %Y "$db" 2>/dev/null)"; fi
  printf 'caddy=%s\nmodules=%s\ngeodb=%s\nat=%s\n' "$caddy" "$mods" "$geodb" "$(now)" | put "$HS/status"
  # Ports der Server-Firewall (Regel 179): fehlende nötige nachtragen, unbekannte offene nennen; abschalten mit CMX_NO_PORTS=1
  # „zu schliessen“ (Regel 184) legt CMX One im Eingang ab; der Inhalt ist nicht vertrauenswürdig, cmx-ports prüft jeden Eintrag
  local ports zu=() f="$HS/inbox/ports-close"
  if [[ -f "$f" && ! -L "$f" ]]; then zu=("--close=$(head -c 4000 -- "$f" | tr -cd '0-9a-z/,-')"); fi
  if grep -qE '^CMX_NO_PORTS="?1"?$' "$DEPLOY/.env" 2>/dev/null; then rm -f "$HS/ports"
  elif ports="$(timeout 120 python3 -I "$DEPLOY/hosting/cmx-ports" keep cmx "${zu[@]}" 2>/dev/null)"; then put "$HS/ports" <<< "$ports"; fi
}

# ---------------------------------------------------------------------------------------------- Befehle
case "${1:-}" in
  install-service)
    need_root
    [[ "$(uname -s)" == "Linux" ]] && command -v systemctl >/dev/null 2>&1 || { echo "Reparatur-Dienst nur unter Linux mit systemd." >&2; exit 0; }
    dirs
    self="$DEPLOY/host-security/cmx-hostsec.sh"
    chmod 755 "$self" 2>/dev/null || true
    cat > /etc/systemd/system/cmx-hostsec.service <<UNIT
[Unit]
Description=CMX One: Reparatur aus CMX One (Sicherheit) ausführen
After=docker.service
[Service]
Type=oneshot
ExecStart=/usr/bin/env bash $self run
TimeoutStartSec=3600
UNIT
    cat > /etc/systemd/system/cmx-hostsec.path <<UNIT
[Unit]
Description=CMX One: auf Reparatur-Auftrag aus CMX One warten
[Path]
PathExists=$HS/inbox/request
Unit=cmx-hostsec.service
[Install]
WantedBy=multi-user.target
UNIT
    cat > /etc/systemd/system/cmx-hostsec-status.service <<UNIT
[Unit]
Description=CMX One: Stand des CMX-Caddy für den Sicherheitsstatus festhalten
After=docker.service
[Service]
Type=oneshot
ExecStart=/usr/bin/env bash $self status
UNIT
    cat > /etc/systemd/system/cmx-hostsec-status.timer <<UNIT
[Unit]
Description=CMX One: Stand des CMX-Caddy alle 15 Minuten festhalten
[Timer]
OnBootSec=2min
OnUnitActiveSec=15min
[Install]
WantedBy=timers.target
UNIT
    systemctl daemon-reload \
      && systemctl enable --now cmx-hostsec.path cmx-hostsec-status.timer >/dev/null 2>&1 \
      && { write_status; now | put "$HS/host-ready"; echo "Reparatur-Dienst eingerichtet (cmx-hostsec.path)"; } \
      || echo "WARNUNG: Reparatur-Dienst (cmx-hostsec.path) nicht eingerichtet – Reparaturen nur auf der Kommandozeile." >&2
    ;;
  status)
    need_root
    write_status
    ;;
  run)
    need_root
    dirs
    req="$HS/inbox/request"
    [[ -e "$req" || -L "$req" ]] || exit 0
    # Auftrag kommt aus dem App-Container: nur eine reguläre Datei, nur „<uuid> <aktion>“, Inhalt nie ausführen
    line=''
    if [[ -f "$req" && ! -L "$req" ]]; then line="$(head -c 128 "$req" | head -n 1 | tr -d '\r')"; fi
    rm -f "$req"
    id="${line%% *}"; action="${line#* }"
    [[ "$id" =~ ^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$ ]] || { echo "Ungültiger Auftrag – nichts ausgeführt." >&2; exit 0; }
    st="$HS/runs/$id.state"; log="$HS/runs/$id.log"
    arg=''
    # einzige Aktion mit Wert: „wp_oidc <domain>“ (Domain streng geprüft)
    if [[ "$action" =~ ^wp_oidc\ (([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63})$ && ${#BASH_REMATCH[1]} -le 253 ]]; then arg="${BASH_REMATCH[1]}"; action=wp_oidc; fi
    if [[ " $ACTIONS wp_oidc " != *" $action "* || ( "$action" == wp_oidc && -z "$arg" ) ]]; then
      echo "Unbekannte Aktion – nichts ausgeführt." | put "$log"
      printf 'state=failed\nexit=2\nfinished=%s\n' "$(now)" | put "$st"
      exit 0
    fi
    printf 'state=running\naction=%s\nstarted=%s\n' "$action" "$(now)" | put "$st"
    : > "$log"; chmod 644 "$log"
    rc=0
    if [[ -n "$arg" ]]; then "a_$action" "$arg" >> "$log" 2>&1 </dev/null || rc=$?; else "a_$action" >> "$log" 2>&1 </dev/null || rc=$?; fi
    # Ausgabe ohne Farbcodes, höchstens 200 KB
    sed -i 's/\x1b\[[0-9;]*m//g' "$log"; tail -c 204800 "$log" | put "$log"
    if [[ $rc -eq 0 ]]; then s=succeeded; else s=failed; fi
    printf 'state=%s\naction=%s\nexit=%s\nfinished=%s\n' "$s" "$action" "$rc" "$(now)" | put "$st"
    write_status
    # nur die 50 neuesten Aufträge behalten
    ls -1t "$HS/runs"/*.state 2>/dev/null | tail -n +51 | while read -r f; do rm -f "$f" "${f%.state}.log"; done
    exit 0
    ;;
  install-security)
    # Installer: CrowdSec mit Firewall-Sperre und Leserechte für den Sicherheitsstatus (Fehler brechen nichts ab)
    need_root
    a_crowdsec_install || echo "WARNUNG: CrowdSec konnte nicht eingerichtet werden – später in CMX One unter Server → Sicherheit „CrowdSec installieren“." >&2
    a_prepare || echo "WARNUNG: Leserechte für den Sicherheitsstatus nicht eingerichtet – später in CMX One „Fehlendes einrichten“." >&2
    ;;
  ensure-crowdsec)
    need_root
    ensure_crowdsec || { echo "WARNUNG: CrowdSec konnte nicht eingerichtet werden – neuer Versuch beim nächsten Update oder in CMX One unter Server → Sicherheit „CrowdSec installieren“." >&2; exit 1; }
    ;;
  *)
    echo "Verwendung: $0 install-service | run | status | install-security | ensure-crowdsec" >&2
    exit 2
    ;;
esac
