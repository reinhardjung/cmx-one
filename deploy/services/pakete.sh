# Pakete von CMX One (Regel 136, Reiny 27.12.2026), eingebunden von cmx.sh und services/setup.sh.
#   CMX_PACKAGES  leer oder nicht vorhanden = alles (auch jede ältere Installation), sonst "kern business shop …"
#   CMX_KI        gross (qwen2.5:7b) oder klein (qwen2.5:1.5b); leer = Wahl nach Arbeitsspeicher wie bisher
# Dieselbe Liste steht in install.sh (läuft allein) und packages/contracts/src/packages.ts (Menüs, Seite „Pakete“);
# tests/unit/pakete.test.ts vergleicht sie.
PAKETE="business mail shop web team display guard"
PAKETE_DIENSTE_ALLE="gate uptime beszel patchmon wazuh fleet meet video display mail git gitrunner shop help forms karte portal newsletter stats vpn"

# pakete_norm <liste, mit Komma oder Leerzeichen> → Schreibweise für CMX_PACKAGES; leer = alles. Unbekanntes: Fehler
pakete_norm() {
  local p out=kern n=0 in=" ${1//,/ } "
  [[ "$in" == "  " || "$in" == *" alles "* ]] && return 0
  for p in $in; do [[ " kern $PAKETE " == *" $p "* ]] || return 1; done
  [[ "$in" != *" shop "* ]] || in+="business "   # der Shop verkauft Artikel und schreibt Belege
  for p in $PAKETE; do if [[ "$in" == *" $p "* ]]; then out+=" $p"; n=$((n + 1)); fi; done
  ((n == 7)) || echo "$out"
}
# paket_an <paket> …: mindestens eines davon gewählt (leere Wahl = alles)
paket_an() {
  [[ -n "${CMX_PACKAGES:-}" ]] || return 0
  local p; for p in "$@"; do [[ " $CMX_PACKAGES " != *" $p "* ]] || return 0; done
  return 1
}
pakete_termix() { paket_an web guard; }   # Server und Websites laufen über Termix
pakete_rustdesk() { paket_an team; }
# Zusatzdienste der gewählten Pakete (Ordner deploy/services/<name>)
pakete_dienste() {
  [[ -n "${CMX_PACKAGES:-}" ]] || { echo "$PAKETE_DIENSTE_ALLE"; return; }
  local s="gate"
  if paket_an guard; then s+=" uptime beszel patchmon wazuh fleet"; fi
  if paket_an team; then s+=" meet"; fi
  if paket_an display; then s+=" video display"; fi
  if paket_an mail; then s+=" mail"; fi
  if paket_an web; then s+=" git gitrunner"; fi
  if paket_an shop; then s+=" shop"; fi
  if paket_an team guard; then s+=" help"; fi   # zeigt „Wissen“ aus den Tickets
  if paket_an web; then s+=" forms newsletter stats"; fi
  if paket_an business; then s+=" portal"; fi   # zeigt Kunden ihre Rechnungen
  echo "$s karte vpn"
}
# Was nicht gewählt ist, tragen up, update und setup.sh nicht wieder ein (dieselben Schalter wie von Hand)
pakete_env() {
  [[ -n "${CMX_PACKAGES:-}" ]] || return 0
  local s v; s=" $(pakete_dienste) "
  for v in shop:SHOP help:HELP git:GIT gitrunner:RUNNER forms:FORMS newsletter:NEWSLETTER portal:PORTAL stats:STATS; do
    [[ "$s" == *" ${v%%:*} "* ]] || export "CMX_NO_${v#*:}=1"
  done
}
# Adressen eines Dienstes unter der Hauptdomain, je mit der Einstellung in .env
pakete_adressen() {
  case "$1" in
    uptime|beszel|fleet|meet|display|git|shop|help|karte|portal|forms|stats|vpn) echo "$1:CMX_${1^^}_HOST" ;;
    patchmon) echo patch:CMX_PATCHMON_HOST ;; wazuh) echo secure:CMX_WAZUH_HOST ;; video) echo video:CMX_FRIGATE_HOST ;;
    newsletter) echo news:CMX_NEWSLETTER_HOST ;; mail) echo mail:CMX_MAIL_HOST webmail:CMX_WEBMAIL_HOST ;;
    termix) echo term:CMX_TERMIX_HOST ;; rustdesk) echo remote:CMX_RUSTDESK_HOST ;;
  esac
}
# Weitere Einstellungen in .env, mit denen CMX One einen Dienst anspricht. Sie müssen beim Ausschalten weg: Die Datei mit
# dem Zugang (…_FILE) hängt nur mit der Dienstdatei im App-Container, ohne sie startet CMX One nicht. setup.sh trägt
# sie beim Einschalten neu ein.
pakete_anbindung() {
  case "$1" in
    uptime) echo CMX_UPTIME_KUMA_URL CMX_UPTIME_KUMA_API_KEY_FILE ;;
    beszel) echo CMX_BESZEL_URL CMX_BESZEL_EMAIL CMX_BESZEL_PASSWORD_FILE ;;
    meet) echo CMX_MEET_URL ;; video) echo CMX_FRIGATE_URL CMX_FRIGATE_PUBLIC_URL ;; newsletter) echo CMX_LISTMONK_URL ;;
  esac
}
# Adressen und Anbindung eines ausgeschalteten Dienstes aus .env nehmen
pakete_env_weg() {
  local h; for h in $(pakete_adressen "$1") $(pakete_anbindung "$1"); do sed -i "/^${h#*:}=/d" .env; unset "${h#*:}"; done
}
# eigene Container einer Compose-Datei (app und web werden darin nur ergänzt)
pakete_container() { awk '/^services:/{f=1;next} /^[^ #]/{f=0} f && /^  [A-Za-z0-9_.-]+:/{u=$1;sub(/:.*/,"",u)} f && u && /^    image:/{print u; u=""}' "$1"; }
# Programme eines Dienstes direkt auf dem CMX-Server (Agenten, Abfragen)
pakete_units() {
  case "$1" in
    wazuh) echo cmx-wazuh-alarms.timer wazuh-agent.service ;; patchmon) echo cmx-patchmon-alarms.timer patchmon-agent.service ;;
    fleet) echo orbit.service ;;
  esac
}
# Dienst stilllegen: Container weg, Daten (Volumes, secrets/) bleiben
pakete_aus() {
  local f="services/$1/compose.yaml" u c
  case "$1" in termix|rustdesk) f="compose.$1.yaml" ;; esac
  for u in $(pakete_units "$1"); do systemctl disable --now "$u" >/dev/null 2>&1 || true; done
  for u in $(pakete_container "$f"); do
    for c in $(docker ps -aq --filter label=com.docker.compose.project=cmx-one --filter "label=com.docker.compose.service=$u"); do
      docker stop -t 30 "$c" >/dev/null && docker rm "$c" >/dev/null || return 1
    done
  done
}
# Modell der lokalen KI nach CMX_KI. Scheitert der Download, bleibt das bisherige Modell in Betrieb.
ki_modell() { case "${CMX_KI:-}" in gross) echo qwen2.5:7b ;; klein) echo qwen2.5:1.5b ;; esac; }
ki_laden() {  # ki_laden <modell>
  local d
  # Ein gescheiterter Download (rund 5 GB) darf die übrige Einrichtung nicht abbrechen (24.12.2026)
  d="$({ ./cmx.sh ai-model "$1" </dev/null 2>/dev/null || true; } | sed -n 's/^  CMX_AI_MODEL_DIGEST=//p')"
  [[ -n "$d" ]] || return 1
  set_env CMX_AI_URL http://ollama:11434; set_env CMX_AI_MODEL "$1"; set_env CMX_AI_MODEL_DIGEST "$d"
}
