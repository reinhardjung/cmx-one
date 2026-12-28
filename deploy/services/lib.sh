# shellcheck shell=bash
# Gemeinsame Helfer der Einrichtungsskripte (services/setup.sh, services/*/setup.sh, services/*/bootstrap.sh).
# Einbinden aus deploy/:  . services/lib.sh
# Zeitlimits (Sekunden), überschreibbar in deploy/.env oder der Umgebung:
#   CMX_WAIT_TIMEOUT        Standard für alle Warteschleifen (120)
#   CMX_WAIT_TIMEOUT_WAZUH  Wazuh (Indexer und Manager brauchen länger, 600)
#   CMX_CURL_TIMEOUT        Höchstdauer eines einzelnen HTTP-Aufrufs im internen Netz (10)

CMX_NET="${CMX_NET:-cmx-one_internal}"
CMX_CURL_IMAGE="${CMX_CURL_IMAGE:-curlimages/curl:8.11.1}"
# shellcheck disable=SC2034  # in den einbindenden Skripten verwendet
WAIT="${CMX_WAIT_TIMEOUT:-120}"
# shellcheck disable=SC2034
WAIT_WAZUH="${CMX_WAIT_TIMEOUT_WAZUH:-600}"

# curl im internen Docker-Netz, immer mit Zeitlimit (ein hängender Aufruf blockiert sonst jede Warteschleife)
ic() { docker run --rm -i --network "$CMX_NET" "$CMX_CURL_IMAGE" --connect-timeout 5 --max-time "${CMX_CURL_TIMEOUT:-10}" "$@"; }

# Container eines Compose-Dienstes; leer, wenn es keinen gibt
container_of() { docker ps -a --filter "label=com.docker.compose.project=cmx-one" --filter "label=com.docker.compose.service=$1" --format '{{.Names}}' 2>/dev/null | head -1; }
container_state() {
  local c; c="$(container_of "$1")"
  [[ -n "$c" ]] || { echo "fehlt"; return; }
  docker inspect --format '{{.State.Status}}{{if .State.Health}} ({{.State.Health.Status}}){{end}}' "$c" 2>/dev/null || echo "unbekannt"
}

# Letzte Logzeilen eines Dienstes; Zeilen mit möglichen Geheimnissen werden ausgeblendet
safe_logs() {
  local c; c="$(container_of "$1")"; [[ -n "$c" ]] || return 0
  docker logs --tail "${2:-15}" "$c" 2>&1 | sed -E 's/\x1b\[[0-9;]*m//g' \
    | grep -viE 'pass(word)?|secret|token|api[_-]?key|authorization|bearer|cookie|private|jwt|credential|hash' | sed 's/^/      │ /' || true
}

# Bericht bei einem Abbruch: Dienst, Containerstatus, letzte Logzeilen (ohne Geheimnisse)
wait_report() {
  echo "✗ $1: $2"
  echo "    Container: $(container_state "$1")"
  safe_logs "$1" 15
  echo "    Prüfen: ./cmx.sh logs $1"
}

# Rückruf-Adressen aller Dienste hinter der Schranke (Pocket-ID-Client cmx-apps): uptime, beszel, patch, secure (Wazuh),
# fleet (/cmx-sso), video (Frigate), mail (Stalwart), stats (Umami)
gate_callbacks() { local h; for h in uptime beszel patch secure fleet video mail stats; do printf 'https://%s.%s/oauth2/callback,' "$h" "$1"; done; }

# wait_running <compose-dienst> – wartet, bis der Container läuft: Kurz nach dem Start sind Dienste, die auf ihre Datenbank
# oder die Anmeldung warten, oft noch im Neustart. Fehlt der Container oder steht er, sofort Schluss.
wait_running() {
  local end=$((SECONDS + ${CMX_START_GRACE:-60}))
  while :; do
    case "$(container_state "$1")" in running*) return 0 ;; fehlt|created*|exited*|dead*) return 1 ;; esac
    ((SECONDS < end)) || return 1
    sleep 3
  done
}

# wait_https <sekunden> <host …> – wartet, bis Caddy für jede Adresse ein gültiges Zertifikat hat (auf diesem Server, am DNS
# vorbei). Bei einer Neuinstallation holt Caddy es erst nach dem Start; wer vorher über https:// zugreift, scheitert.
wait_https() {
  local end=$((SECONDS + $1)) h left; shift
  left="$*"
  while :; do
    local still=""
    for h in $left; do curl -s -o /dev/null --noproxy '*' --connect-timeout 5 --max-time 10 --resolve "$h:443:127.0.0.1" "https://$h/" || still+=" $h"; done
    left="${still# }"
    [[ -n "$left" ]] || return 0
    ((SECONDS < end)) || { echo "✗ HTTPS: noch kein gültiges Zertifikat für $left (DNS-Eintrag und Port 80/443 prüfen)"; return 1; }
    sleep 5
  done
}

# wait_for <compose-dienst> <sekunden> <befehl …>
# Prüft zuerst, ob der Container existiert und läuft, und wiederholt den Befehl bis zum Erfolg oder Zeitlimit.
wait_for() {
  local svc="$1" limit="$2" end st; shift 2
  end=$((SECONDS + limit))
  while :; do
    st="$(container_state "$svc")"
    case "$st" in
      fehlt) wait_report "$svc" "Container existiert nicht (Abbild fehlt oder Start gescheitert)"; return 1 ;;
      exited*|dead*|created*) wait_report "$svc" "Container läuft nicht"; return 1 ;;
    esac
    "$@" </dev/null >/dev/null 2>&1 && return 0
    if ((SECONDS >= end)); then wait_report "$svc" "antwortet nach ${limit} s nicht"; return 1; fi
    sleep 3
  done
}
