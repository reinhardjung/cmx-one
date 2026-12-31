#!/usr/bin/env bash
# Phase 7: Zusatzdienste einrichten (wiederholbar). Aufruf als root aus deploy/: services/setup.sh
# Liest deploy/.env (CMX_BASE_DOMAIN, CMX_SERVICES …), legt Secrets unter deploy/secrets/ an (nie ausgegeben),
# richtet die Pocket-ID-Anmeldung der Schranke ein, startet die Dienste und bindet den eigenen Server ein.
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
. ./.env
BASE="${CMX_BASE_DOMAIN:?CMX_BASE_DOMAIN fehlt in deploy/.env}"
SERVICES="${CMX_SERVICES:-gate uptime beszel patchmon wazuh fleet meet video display mail git gitrunner shop help forms karte portal stats}"
HOSTNAME_FQDN="$(hostname -f 2>/dev/null || hostname)"
. services/lib.sh
. services/pakete.sh
# Gewählte Pakete (Regel 136): genau ihre Dienste, nichts weiter; ohne Wahl alles wie bisher
CMX_PACKAGES="$(pakete_norm "${CMX_PACKAGES:-}")" || { echo "✗ CMX_PACKAGES in deploy/.env enthält ein unbekanntes Paket"; exit 1; }
if [[ -n "$CMX_PACKAGES" ]]; then SERVICES="$(pakete_dienste)"; pakete_env; fi
rnd() { openssl rand -hex "${1:-24}"; }
set_env() { if grep -q "^$1=" .env; then sed -i "s|^$1=.*|$1=$2|" .env; else printf '%s=%s\n' "$1" "$2" >> .env; fi; }
export CMX_VIRUS_SPAETER=1   # Virenschutz erst am Schluss: dann ist klar, wie viel Arbeitsspeicher noch frei ist
SKIPPED=""   # Dienste, deren Abbild fehlt: werden in diesem Lauf nicht eingerichtet
DOWN=""      # Dienste, deren Container nicht laufen: werden nicht weiter eingerichtet
has() { [[ " $SERVICES " == *" $1 "* && " $SKIPPED " != *" $1 "* && " $DOWN " != *" $1 "* ]]; }
js() { python3 -c "
import json,sys
try:
    d=json.load(sys.stdin); print($1)
except Exception:
    print('')"; }
ok() { echo "✓ $*"; }
warn() { echo "! $*"; }
FAILED=""
# Abbruch mit Ctrl+C: Hinweis, dass ein neuer Lauf sicher ist (Secrets, Clients, Daten bleiben)
trap 'echo; echo "✗ Abgebrochen – services/setup.sh kann jederzeit erneut laufen, Vorhandenes bleibt erhalten"; exit 130' INT TERM

# ------------------------------------------------------------------ Vorabprüfung
echo "== Vorabprüfung"
command -v docker >/dev/null && docker info >/dev/null 2>&1 || { echo "✗ Docker läuft nicht (systemctl status docker)"; exit 1; }
ram_gb=$(( $(awk '/^MemTotal:/ {print $2}' /proc/meminfo 2>/dev/null || echo 0) / 1024 / 1024 ))
disk_gb=$(( $(df -Pk / | awk 'NR==2 {print $4}') / 1024 / 1024 ))
cpus="$(nproc 2>/dev/null || echo 1)"
((ram_gb >= 8)) && ok "RAM: ${ram_gb} GB" || warn "RAM: nur ${ram_gb} GB – für alle Dienste (v. a. Wazuh) mindestens 8 GB empfohlen"
((disk_gb >= 20)) && ok "Speicherplatz frei: ${disk_gb} GB" || warn "Speicherplatz: nur ${disk_gb} GB frei – mindestens 20 GB empfohlen"
((cpus >= 4)) && ok "CPU: $cpus Kerne" || warn "CPU: nur $cpus Kern(e) – mindestens 4 empfohlen"
# Hostname muss auflösbar sein (sonst meldet sudo „unable to resolve host“ und manche Dienste starten langsam)
hn="$(hostname)"
if getent hosts "$hn" >/dev/null 2>&1; then ok "Hostname $hn auflösbar"
else
  fix="127.0.1.1 $HOSTNAME_FQDN $hn"; [[ "$HOSTNAME_FQDN" == "$hn" ]] && fix="127.0.1.1 $hn"
  warn "Hostname $hn ist nicht auflösbar. Behebung, Zeile in /etc/hosts eintragen: $fix"
  # nur interaktiv fragen (im Installer läuft das Skript ohne Terminal: dann bleibt es beim Hinweis)
  if [[ -t 0 && -t 1 ]]; then
    read -r -p "  Jetzt in /etc/hosts eintragen? [j/N] " a || a=""
    if [[ "$a" =~ ^[jJyY] ]]; then cp -p /etc/hosts "/etc/hosts.cmx-$(date +%Y%m%d%H%M%S)"; echo "$fix" >> /etc/hosts; ok "/etc/hosts ergänzt (Sicherung daneben)"; fi
  fi
fi
# CMX-Server arbeiten nur mit IPv4 (Entscheid)
bash services/ipv4-only.sh
# dig für die DNS-Prüfung am Zwischenspeicher vorbei (ältere Installationen haben es nicht)
command -v dig >/dev/null || DEBIAN_FRONTEND=noninteractive apt-get install -y -qq bind9-dnsutils >/dev/null 2>&1 || true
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
  fi
  [[ -n "$ip" ]] || ip="$(getent ahostsv4 "$n" | awk 'NR==1 {print $1}' || true)"
  echo "$ip"
}

# Forgejo gehört zum Standard (Websites = Astro-Instanzen); ältere Installationen ohne „git“ bekommen es dazu
[[ " $SERVICES " == *" git "* || "${CMX_NO_GIT:-0}" == "1" ]] || SERVICES+=" git"
# Forgejo-Runner (22.12.2026) gehört zu Forgejo: ohne ihn baut keine Website. Abschalten mit CMX_NO_RUNNER=1
[[ " $SERVICES " != *" git "* || " $SERVICES " == *" gitrunner "* || "${CMX_NO_RUNNER:-0}" == "1" ]] || SERVICES+=" gitrunner"
# Online-Shop (20.12.2026) gehört zum Standard, auch für ältere Installationen; freigeschaltet wird er in CMX (Einstellungen)
[[ " $SERVICES " == *" shop "* || "${CMX_NO_SHOP:-0}" == "1" ]] || SERVICES+=" shop"
# Hilfeseite (20.12.2026) gehört zum Standard, auch für ältere Installationen; sie zeigt nur sichtbare Anleitungen aus „Wissen“
[[ " $SERVICES " == *" help "* || "${CMX_NO_HELP:-0}" == "1" ]] || SERVICES+=" help"
[[ " $SERVICES " == *" karte "* || "${CMX_NO_KARTE:-0}" == "1" ]] || SERVICES+=" karte"
[[ " $SERVICES " == *" portal "* || "${CMX_NO_PORTAL:-0}" == "1" ]] || SERVICES+=" portal"
# Formulare auf Websites (20.12.2026, Regel 90) gehören zum Standard, auch für ältere Installationen
[[ " $SERVICES " == *" forms "* || "${CMX_NO_FORMS:-0}" == "1" ]] || SERVICES+=" forms"
# Besucherstatistik der Websites (Umami, 28.12.2026, Regel 153) gehört zum Standard; abschalten mit CMX_NO_STATS=1
[[ " $SERVICES " == *" stats "* || "${CMX_NO_STATS:-0}" == "1" ]] || SERVICES+=" stats"
# Newsletter (Listmonk, 16.12.2026) gehört zum Standard, wenn Mail eingerichtet ist; abschalten mit CMX_NO_NEWSLETTER=1
[[ " $SERVICES " != *" mail "* || " $SERVICES " == *" newsletter "* || "${CMX_NO_NEWSLETTER:-0}" == "1" ]] || SERVICES+=" newsletter"
# NetBird (VPN unter vpn.<Domain>, 20.12.2026) gehört zum Standard, auch bei bestehenden Installationen; abschalten mit CMX_NO_VPN=1
[[ " $SERVICES " == *" vpn "* || "${CMX_NO_VPN:-0}" == "1" ]] || SERVICES+=" vpn"
# Optionale Dienste einzeln abwählen: CMX_SERVICES_OFF="video fleet display meet" in deploy/.env. Wirkt nur bei
# Diensten, die noch nie eingerichtet wurden (ohne Container) – eine bestehende Installation verliert so keinen Dienst.
for off in ${CMX_SERVICES_OFF:-}; do
  case "$off" in video|fleet|display|meet|newsletter|patchmon|wazuh|mail) ;; *) warn "CMX_SERVICES_OFF: $off ist nicht abwählbar"; continue ;; esac
  [[ " $SERVICES " == *" $off "* ]] || continue
  cfgs="$(docker ps -a --filter label=com.docker.compose.project=cmx-one --format '{{.Label "com.docker.compose.project.config_files"}}' 2>/dev/null || true)"
  if [[ "$cfgs" == *"services/$off/compose.yaml"* ]]; then
    warn "$off ist schon eingerichtet und bleibt (aus CMX_SERVICES_OFF entfernen oder Dienst von Hand stilllegen)"; continue
  fi
  SERVICES=" $SERVICES "; SERVICES="${SERVICES/ $off / }"; SERVICES="$(echo $SERVICES)"
  ok "$off abgewählt (CMX_SERVICES_OFF)"
done
set_env CMX_SERVICES "\"$SERVICES\""
# Sicherungsdienst (Kopia) gehört zum Standard; S3-Zugang und Repository-Passwort trägt man in CMX unter Backup ein
if ! grep -q '^CMX_KOPIA=' .env; then set_env CMX_KOPIA 1; fi
# Fernwartung (RustDesk-Server) gehört zum Standard (Entscheid 14.12.2026); abschalten nur mit CMX_RUSTDESK=0 in deploy/.env
if ! grep -q '^CMX_RUSTDESK=' .env; then set_env CMX_RUSTDESK 1; fi
if grep -q '^CMX_RUSTDESK=1' .env; then
  grep -q '^CMX_RUSTDESK_HOST=.' .env || set_env CMX_RUSTDESK_HOST "remote.$BASE"
  # RustDesk braucht eigene Ports (ID/Rendezvous 21115–21116, Relay 21117)
  if command -v ufw >/dev/null && ufw status | grep -q 'Status: active'; then
    ufw allow 21115:21117/tcp >/dev/null && ufw allow 21116/udp >/dev/null && ok "Fernwartung: Ports 21115–21117 in der Firewall geöffnet"
  fi
fi
if paket_an guard; then
  set_env CMX_UPTIME_HOST "uptime.$BASE"
  set_env CMX_BESZEL_HOST "beszel.$BASE"
fi
has patchmon && set_env CMX_PATCHMON_HOST "patch.$BASE"
has wazuh && set_env CMX_WAZUH_HOST "secure.$BASE"
if has vpn; then
  set_env CMX_VPN_HOST "vpn.$BASE"
  # NetBird-Clients erreichen den Server für STUN über UDP 3478 (Signal, Relay und Verwaltung laufen über 443)
  if command -v ufw >/dev/null && ufw status | grep -q 'Status: active'; then
    ufw allow 3478/udp comment 'cmx-vpn' >/dev/null && ok "NetBird: Port 3478/udp in der Firewall geöffnet"
  fi
fi
if has meet; then
  # MiroTalk gibt es nur als „latest“: eine laufende Installation behält ihr aktuelles Abbild (per Digest), statt auf
  # den Standard-Digest in services/meet/compose.yaml zurückzufallen
  if ! grep -q '^CMX_MEET_IMAGE=' .env && docker ps --format '{{.Names}}' | grep -qx cmx-one-mirotalk-1; then
    cur="$(docker inspect --format '{{index .RepoDigests 0}}' "$(docker inspect --format '{{.Image}}' cmx-one-mirotalk-1)" 2>/dev/null || true)"
    [[ "$cur" == mirotalk/sfu@sha256:* ]] && set_env CMX_MEET_IMAGE "$cur"
  fi
  set_env CMX_MEET_HOST "meet.$BASE"; set_env CMX_MEET_URL "https://meet.$BASE"
  grep -q '^CMX_PUBLIC_IP=' .env || set_env CMX_PUBLIC_IP "$(curl -4 -fsS --max-time 10 https://api.ipify.org || hostname -I | awk '{print $1}')"
  [[ -s secrets/meet.env ]] || (umask 077; printf 'JWT_SECRET=%s\n' "$(rnd 32)" > secrets/meet.env)
fi
if has video; then
  set_env CMX_FRIGATE_HOST "video.$BASE"; set_env CMX_FRIGATE_URL http://frigate:5000; set_env CMX_FRIGATE_PUBLIC_URL "https://video.$BASE"
fi
# Display: display.<Domain> leitet auf die Anzeige-Seite von CMX One (Bildschirme laufen in CMX, ScreenTinker entfernt 20.12.2026)
has display && set_env CMX_DISPLAY_HOST "display.$BASE"
has git && set_env CMX_GIT_HOST "git.$BASE"
# Online-Shop: shop.<Domain> zeigt das Schaufenster aus CMX (Einstellungen → Online-Shop schaltet ihn frei)
has shop && set_env CMX_SHOP_HOST "shop.$BASE"
# Hilfeseite: help.<Domain> zeigt die Anleitungen aus CMX (Tickets → Wissen, „Für Kunden sichtbar“)
has help && set_env CMX_HELP_HOST "help.$BASE"
# Visitenkarten: karte.<Domain>/<Adresse> zeigt die eingeschalteten Karten der Benutzer (Kachel am eigenen Kontakt)
has karte && set_env CMX_KARTE_HOST "karte.$BASE"
# Kundenportal: portal.<Domain> zeigt freigeschalteten Kunden ihre Rechnungen (Symbol neben der E-Mail-Adresse am Kontakt)
has portal && set_env CMX_PORTAL_HOST "portal.$BASE"
# Formulare: forms.<Domain> nimmt die Einsendungen der Website-Formulare an (Instanz-Editor → Formulare)
has forms && set_env CMX_FORMS_HOST "forms.$BASE"
# Besucherstatistik: stats.<Domain> (Umami); Zugänge der Datenbank einmalig vor dem ersten Start
has stats && { set_env CMX_STATS_HOST "stats.$BASE"; bash services/stats/bootstrap.sh prepare; }
if has mail; then
  set_env CMX_MAIL_HOST "mail.$BASE"; set_env CMX_WEBMAIL_HOST "webmail.$BASE"
  # Adressschema der automatischen Postfächer (install.sh fragt; ältere Installationen: Vorname)
  grep -q "^CMX_MAIL_ADDRESS_SCHEME=." .env || set_env CMX_MAIL_ADDRESS_SCHEME vorname
  # Webmail (Bulwark): Sitzungsschlüssel und Passwort der Bulwark-Verwaltung (/admin), einmalig
  [[ -s secrets/bulwark_admin_password ]] || (umask 077; rnd 24 > secrets/bulwark_admin_password)
  [[ -s secrets/bulwark.env ]] || (umask 077; printf 'SESSION_SECRET=%s\nADMIN_PASSWORD=%s\n' "$(rnd 32)" "$(cat secrets/bulwark_admin_password)" > secrets/bulwark.env)
fi
if has newsletter; then
  set_env CMX_NEWSLETTER_HOST "news.$BASE"; set_env CMX_LISTMONK_URL http://listmonk:9000; set_env CMX_LISTMONK_USER cmx
  # Datenbank und erster Administrator (nur beim ersten Start); der API-Benutzer „cmx“ entsteht dabei mit
  [[ -s secrets/listmonk-db.env ]] || (umask 077; LP="$(rnd 24)"; printf 'POSTGRES_DB=listmonk\nPOSTGRES_USER=listmonk\nPOSTGRES_PASSWORD=%s\n' "$LP" > secrets/listmonk-db.env
    rnd 24 > secrets/listmonk_admin_password
    printf 'LISTMONK_db__password=%s\nLISTMONK_ADMIN_USER=admin\nLISTMONK_ADMIN_PASSWORD=%s\nLISTMONK_ADMIN_API_USER=cmx\n' "$LP" "$(cat secrets/listmonk_admin_password)" > secrets/listmonk.env)
fi
if has fleet; then
  set_env CMX_FLEET_HOST "fleet.$BASE"
  [[ -s secrets/fleet-db.env ]] || (umask 077; FP="$(rnd 24)"; printf 'MYSQL_PASSWORD=%s\nMYSQL_ROOT_PASSWORD=%s\n' "$FP" "$(rnd 24)" > secrets/fleet-db.env
    printf 'FLEET_MYSQL_PASSWORD=%s\nFLEET_SERVER_PRIVATE_KEY=%s\n' "$FP" "$(rnd 32)" > secrets/fleet.env)
fi
# Wazuh 4 → 5 (20.12.2026): eine in System → Updates gewählte 4.x-Version passt nicht mehr zu Konfiguration und
# Zertifikaten von Wazuh 5 – solche Einträge entfernen, dann gilt die Vorgabe aus services/wazuh/compose.yaml
if grep -qE '^CMX_WAZUH_(MANAGER|INDEXER|DASHBOARD)_IMAGE=.*:4\.' .env; then
  sed -i -E '/^CMX_WAZUH_(MANAGER|INDEXER|DASHBOARD)_IMAGE=.*:4\./d' .env
  unset CMX_WAZUH_MANAGER_IMAGE CMX_WAZUH_INDEXER_IMAGE CMX_WAZUH_DASHBOARD_IMAGE
  ok "Wazuh: Versionswahl 4.x aus .env entfernt (Umstieg auf Wazuh 5)"
fi
. ./.env

# Platzhalter, damit Compose die Dateien schon vor der Einrichtung findet
[[ -e secrets/install_notes.json ]] || { echo '[]' > secrets/install_notes.json; chmod 644 secrets/install_notes.json; }
for f in stalwart_provision.json stalwart_admin_user stalwart_admin_password wazuh_cmx_alarm_key patchmon_cmx_alarm_key beszel_cmx_alarm_key uptime-kuma_cmx_alarm_key forgejo_token forgejo_deploy_token forgejo_package_token forgejo_oidc_secret fleet_ui_token fleet_api_token fleet_hosting_enroll_secret gate.env beszel.env beszel-agent.env beszel_readonly_password kuma_api_key patchmon.env patchmon-db.env patchmon-redis.env listmonk_api_token netbird_hosting_key umami_api_key umami_ui_token; do [[ -e secrets/$f ]] || : > secrets/$f; done
# Alarmregeln (alert-rules.ts): Alarm-Schlüssel für Wazuh und PatchMon (Wazuh liest seinen beim Start)
for f in wazuh_cmx_alarm_key patchmon_cmx_alarm_key beszel_cmx_alarm_key uptime-kuma_cmx_alarm_key; do [[ -s secrets/$f ]] || { rnd 32 > secrets/$f; chmod 644 secrets/$f; }; done

# ------------------------------------------------------------------ Abbilder laden (vor jedem Start)
# Begrenzt parallel, je Abbild bis zu 5 Versuche mit wachsender Pause. Fehlt ein Abbild, wird nur der betroffene Dienst
# in diesem Lauf ausgelassen; fehlt eines der Grundinstallation, bricht die Einrichtung ab.
echo "== Abbilder laden"
export CMX_SERVICES="$SERVICES"
./cmx.sh pull-images </dev/null || true
# eigene Container eines Dienstes: Einträge mit eigenem Abbild (app/web werden in den Dienstdateien nur ergänzt)
units() { awk '/^services:/{f=1;next} /^[^ #]/{f=0} f && /^  [A-Za-z0-9_.-]+:/{u=$1;sub(/:.*/,"",u)} f && u && /^    image:/{print u; u=""}' "services/$1/compose.yaml" 2>/dev/null; }
core_missing=""
while read -r unit img; do
  [[ -n "$unit" ]] || continue
  owner=""; for sv in $SERVICES; do units "$sv" | grep -qx "$unit" && { owner="$sv"; break; }; done
  if [[ -n "$owner" ]]; then [[ " $SKIPPED " == *" $owner "* ]] || SKIPPED+=" $owner"; echo "✗ $owner wird nicht eingerichtet: Abbild $img fehlt"
  else core_missing+=" $img"; fi
done < .cmx-missing-images
[[ -z "$core_missing" ]] || { echo "✗ Abbilder der Grundinstallation fehlen:$core_missing – Netz prüfen, dann services/setup.sh erneut"; exit 1; }
export CMX_SKIP_SERVICES="$SKIPPED"

# Wazuh braucht Zertifikate und Zugänge, bevor Compose die Dienstdateien liest
if has wazuh; then bash services/wazuh/prepare.sh </dev/null || { echo "✗ Wazuh: Vorbereitung fehlgeschlagen"; FAILED+=" wazuh"; }; fi

# ------------------------------------------------------------------ Pocket ID: Client der Schranke, Admin-E-Mail
pid="http://127.0.0.1:${CMX_POCKETID_PORT:-1411}"
key="$(rnd 32)"
close_api() { CMX_POCKETID_STATIC_API_KEY= ./cmx.sh compose up -d --wait pocket-id >/dev/null 2>&1 || true; }
trap close_api EXIT
CMX_POCKETID_STATIC_API_KEY="$key" ./cmx.sh compose up -d --wait pocket-id >/dev/null
cbs="$(gate_callbacks "$BASE")"   # alle Adressen hinter der Schranke
printf '%s\n' "$key" | python3 pocket-client.py --pocket "$pid" --origin "https://uptime.$BASE" --client-id cmx-apps \
  --name "CMX Dienste" --groups "${CMX_OIDC_GROUP_ADMIN:-cmx_admin}" --callback "$cbs" --logout-callback "${CMX_PUBLIC_ORIGIN}/" \
  --launch "${CMX_PUBLIC_ORIGIN}/" --no-backchannel --secret-file secrets/gate_client_secret
has stats && : > secrets/stats_gate_done   # Adresse eingetragen (cmx.sh stats_finish)
if has patchmon; then
  printf '%s\n' "$key" | python3 pocket-client.py --pocket "$pid" --origin "https://patch.$BASE" --client-id cmx-patchmon --name PatchMon \
    --groups "${CMX_OIDC_GROUP_ADMIN:-cmx_admin}" --callback "https://patch.$BASE/api/v1/auth/oidc/callback" --no-backchannel --secret-file secrets/patchmon_oidc_secret
fi
if has newsletter; then
  # Listmonk: Verwaltung mit Anmeldung über Pocket ID (nur cmx_admin, Konto wird beim ersten Mal angelegt); Listmonk sendet kein PKCE
  printf '%s\n' "$key" | python3 pocket-client.py --pocket "$pid" --origin "https://news.$BASE" --client-id cmx-newsletter --name "Newsletter (Listmonk)" \
    --groups "${CMX_OIDC_GROUP_ADMIN:-cmx_admin}" --callback "https://news.$BASE/auth/oidc" --launch "https://news.$BASE/admin" \
    --no-backchannel --no-pkce --secret-file secrets/newsletter_oidc_secret
fi
if has vpn; then
  # NetBird: Anmeldung über Pocket ID (nur cmx_admin); der eingebaute Dex von NetBird sendet kein PKCE
  printf '%s\n' "$key" | python3 pocket-client.py --pocket "$pid" --origin "https://vpn.$BASE" --client-id cmx-netbird --name "NetBird (VPN)" \
    --groups "${CMX_OIDC_GROUP_ADMIN:-cmx_admin}" --callback "https://vpn.$BASE/oauth2/callback" --launch "https://vpn.$BASE/" \
    --no-backchannel --no-pkce --secret-file secrets/netbird_oidc_secret
fi
if has git; then
  # Forgejo: Anmeldung über Pocket ID für Administratoren (cmx_admin → Forgejo-Admin) und Kunden (cmx_git)
  printf '%s\n' "$key" | python3 pocket-client.py --pocket "$pid" --origin "https://git.$BASE" --client-id cmx-git --name "Forgejo (Git)" \
    --groups "${CMX_OIDC_GROUP_ADMIN:-cmx_admin},cmx_git" --create-groups --friendly "cmx_git=Git (Forgejo)" \
    --callback "https://git.$BASE/user/oauth2/pocketid/callback" --launch "https://git.$BASE/" --no-backchannel --no-pkce --secret-file secrets/forgejo_oidc_secret
fi
# Pocket ID 3: /api/admin/users, v2: /api/users
pid_users="$(curl -fsS -H "X-API-Key: $key" "$pid/api/admin/users?pagination%5Blimit%5D=100" 2>/dev/null || curl -fsS -H "X-API-Key: $key" "$pid/api/users?pagination%5Blimit%5D=100")"
ADMIN_EMAIL="$(printf '%s' "$pid_users" | js '[u["email"] for u in d.get("data",[]) if u.get("isAdmin") and u.get("email")][0]')"
[[ -n "$ADMIN_EMAIL" ]] || { echo "✗ Kein Pocket-ID-Administrator mit E-Mail gefunden"; exit 1; }
# Auf diese Adresse lauten die Administratoren von Beszel und FleetDM und das erste Postfach: Sie bleibt nach der ersten
# Einrichtung gleich, auch wenn sich in Pocket ID die E-Mail ändert oder ein weiterer Administrator dazukommt. Sonst
# scheitert der nächste Lauf an der Anmeldung bei diesen Diensten.
ADMIN_EMAIL="${CMX_ADMIN_EMAIL:-$ADMIN_EMAIL}"
set_env CMX_ADMIN_EMAIL "$ADMIN_EMAIL"
# Pocket ID meldet email_verified=false, solange niemand die Adresse bestätigt hat; manche Dienste lehnen die Anmeldung
# dann ab. Die Administratoren (Gruppe cmx_admin) legt der Betreiber selbst an – ihre Adressen gelten als bestätigt.
printf '%s\n' "$key" | python3 pocket-client.py --pocket "$pid" --origin "https://uptime.$BASE" \
  --groups "${CMX_OIDC_GROUP_ADMIN:-cmx_admin}" --admins-only --verify-admin-emails || echo "✗ Pocket ID: E-Mail der Administratoren nicht bestätigt"
# Gruppe je Tool (Regel 97): Gruppen anlegen, bei den Clients oben und bei NetBird erlauben, Listen für NetBird schreiben
# (Termix kommt später dazu: termix-setup gleicht die Tool-Gruppen danach selbst ab)
printf '%s\n' "$key" | python3 pocket-client.py --pocket "$pid" --origin "https://uptime.$BASE" --groups "${CMX_OIDC_GROUP_ADMIN:-cmx_admin}" \
  --tool-groups tool-groups.txt --verify-admin-emails --member-lists secrets/netbird_users.json || echo "✗ Pocket ID: Tool-Gruppen nicht angelegt (./cmx.sh tool-groups)"
close_api; trap - EXIT
ok "Pocket ID: Client cmx-apps, Tool-Gruppen, Administrator-E-Mail übernommen"

# ------------------------------------------------------------------ Secrets der Dienste (einmalig)
[[ -s secrets/gate_cookie_secret ]] || rnd 16 > secrets/gate_cookie_secret
printf 'OAUTH2_PROXY_CLIENT_SECRET=%s\nOAUTH2_PROXY_COOKIE_SECRET=%s\n' "$(cat secrets/gate_client_secret)" "$(cat secrets/gate_cookie_secret)" > secrets/gate.env
[[ -s secrets/beszel_admin_password ]] || rnd > secrets/beszel_admin_password
[[ -s secrets/beszel_readonly_password ]] || rnd > secrets/beszel_readonly_password
printf 'USER_EMAIL=%s\nUSER_PASSWORD=%s\n' "$ADMIN_EMAIL" "$(cat secrets/beszel_admin_password)" > secrets/beszel.env
[[ -f secrets/beszel-agent.env ]] || : > secrets/beszel-agent.env
[[ -s secrets/kuma_admin_password ]] || rnd > secrets/kuma_admin_password
[[ -f secrets/kuma_api_key ]] || : > secrets/kuma_api_key
if has patchmon; then
  for f in patchmon_db_password patchmon_redis_password; do [[ -s secrets/$f ]] || rnd 32 > secrets/$f; done
  for f in patchmon_jwt patchmon_ai_key patchmon_session; do [[ -s secrets/$f ]] || rnd 64 > secrets/$f; done
  PDB="$(cat secrets/patchmon_db_password)"; PR="$(cat secrets/patchmon_redis_password)"
  printf 'POSTGRES_DB=patchmon\nPOSTGRES_USER=patchmon\nPOSTGRES_PASSWORD=%s\n' "$PDB" > secrets/patchmon-db.env
  printf 'REDIS_PASSWORD=%s\n' "$PR" > secrets/patchmon-redis.env
  cat > secrets/patchmon.env <<PM
PORT=3000
APP_ENV=production
POSTGRES_HOST=patchmon-db
POSTGRES_USER=patchmon
POSTGRES_DB=patchmon
POSTGRES_PASSWORD=$PDB
DATABASE_URL=postgresql://patchmon:$PDB@patchmon-db:5432/patchmon?sslmode=disable
REDIS_HOST=patchmon-redis
REDIS_PORT=6379
REDIS_PASSWORD=$PR
JWT_SECRET=$(cat secrets/patchmon_jwt)
AI_ENCRYPTION_KEY=$(cat secrets/patchmon_ai_key)
SESSION_SECRET=$(cat secrets/patchmon_session)
CORS_ORIGIN=https://patch.$BASE
FRONTEND_URL=https://patch.$BASE
SERVER_URL=https://patch.$BASE
TRUST_PROXY=true
TRUSTED_PROXY_RANGES=172.16.0.0/12,10.0.0.0/8,192.168.0.0/16
ENABLE_HSTS=true
OIDC_ENABLED=true
OIDC_ISSUER_URL=${CMX_OIDC_ISSUER}
OIDC_CLIENT_ID=cmx-patchmon
OIDC_CLIENT_SECRET=$(cat secrets/patchmon_oidc_secret 2>/dev/null)
OIDC_REDIRECT_URI=https://patch.$BASE/api/v1/auth/oidc/callback
OIDC_SCOPES=openid email profile groups
OIDC_AUTO_CREATE_USERS=true
OIDC_DEFAULT_ROLE=readonly
OIDC_SYNC_ROLES=true
OIDC_ADMIN_GROUP=${CMX_OIDC_GROUP_ADMIN:-cmx_admin}
OIDC_SUPERADMIN_GROUP=${CMX_OIDC_GROUP_ADMIN:-cmx_admin}
OIDC_TRUST_UNVERIFIED_EMAIL=true
OIDC_BUTTON_TEXT=Anmelden mit Pocket ID
OIDC_POST_LOGOUT_URI=${CMX_PUBLIC_ORIGIN}/
PM
fi

echo "== Dienste starten"
if ./cmx.sh up >/dev/null; then ok "Dienste gestartet: $SERVICES"
else
  echo "✗ Nicht alle Dienste gestartet – betroffene werden ausgelassen, die übrigen eingerichtet"
fi
# Dienste, deren Container nicht laufen, nicht weiter einrichten (sonst wartet die Einrichtung vergeblich)
for sv in $SERVICES; do
  has "$sv" || continue
  for unit in $(units "$sv"); do
    # Der Beszel-Agent startet ohne Schlüssel ständig neu; den Schlüssel schreibt erst services/beszel/setup.sh
    [[ "$unit" == beszel-agent && ! -s secrets/beszel-agent.env ]] && continue
    wait_running "$unit" || { wait_report "$unit" "nicht gestartet"; DOWN+=" $sv"; FAILED+=" $sv"; break; }
  done
done
# Agenten, NetBird und der Forgejo-Runner greifen gleich über https://<dienst>.<Domain> zu: zuerst die Zertifikate abwarten
if [[ "${CMX_TLS:-0}" == "1" ]]; then
  hs=""; for sv in patchmon:CMX_PATCHMON_HOST fleet:CMX_FLEET_HOST vpn:CMX_VPN_HOST git:CMX_GIT_HOST beszel:CMX_BESZEL_HOST wazuh:CMX_WAZUH_HOST; do
    var="${sv#*:}"; has "${sv%%:*}" && [[ -n "${!var:-}" ]] && hs+=" ${!var}"
  done
  # shellcheck disable=SC2086
  [[ -z "$hs" ]] || { wait_https 180 $hs && ok "HTTPS: Zertifikate der Dienste vorhanden"; } || true
fi


# ------------------------------------------------------------------ Beszel: Lesebenutzer, Agent, eigener Server
if has beszel; then
  BASE="$BASE" ADMIN_EMAIL="$ADMIN_EMAIL" HOSTNAME_FQDN="$HOSTNAME_FQDN" ORIGIN="${CMX_PUBLIC_ORIGIN}" bash services/beszel/setup.sh </dev/null \
    || { echo "✗ Beszel nicht vollständig eingerichtet (services/setup.sh erneut ausführen)"; FAILED+=" beszel"; }
fi

# ------------------------------------------------------------------ PatchMon: Dienst-Administrator, eigener Server per Agent
if has patchmon; then bash services/patchmon/bootstrap.sh </dev/null || { echo "✗ PatchMon nicht vollständig eingerichtet"; FAILED+=" patchmon"; }; fi
# ------------------------------------------------------------------ NetBird: Server, Anmeldung über Pocket ID, Client dieses Servers, Sperre
if has vpn; then bash services/vpn/setup.sh </dev/null || { echo "✗ NetBird nicht vollständig eingerichtet"; FAILED+=" vpn"; }; fi
# Hosting-Server: Anmeldung ihrer Beszel-, PatchMon- und NetBird-Clients bereitstellen (App liest sie beim Neustart am Ende)
./cmx.sh hosting-agents </dev/null || true

# ------------------------------------------------------------------ FleetDM: Administrator, eigener Server per fleetd
if has fleet; then bash services/fleet/bootstrap.sh </dev/null || { echo "✗ FleetDM nicht vollständig eingerichtet"; FAILED+=" fleet"; }; fi
# Enroll-Secret für die Agenten anderer Server; die App liest es beim Neustart am Ende
if has fleet; then rc=0; bash services/fleet/hosting.sh </dev/null || rc=$?; [[ $rc == 0 || $rc == 10 ]] || { echo "✗ FleetDM: Anmeldung für andere Server fehlt"; FAILED+=" fleet"; }; fi
# Lesezugang für CMX (Geräte pro Kunde); die App liest das Token beim Neustart am Ende
if has fleet; then rc=0; bash services/fleet/reader.sh </dev/null || rc=$?; [[ $rc == 0 || $rc == 10 ]] || { echo "✗ FleetDM: Lesezugang für CMX fehlt"; FAILED+=" fleet"; }; fi

# ------------------------------------------------------------------ Stalwart: Zertifikat und Hostname
if has mail; then bash services/mail/bootstrap.sh </dev/null || { echo "✗ Mail nicht vollständig eingerichtet (services/mail/bootstrap.sh erneut ausführen)"; FAILED+=" mail"; }; fi

# ------------------------------------------------------------------ Listmonk: Token für CMX, Versand, Anmeldung (nach Mail)
if has newsletter; then bash services/newsletter/bootstrap.sh </dev/null || { echo "✗ Newsletter nicht vollständig eingerichtet (services/newsletter/bootstrap.sh erneut ausführen)"; FAILED+=" newsletter"; }; fi

# ------------------------------------------------------------------ Umami: Benutzer und Schlüssel für CMX (App liest ihn beim Neustart am Ende)
if has stats; then rc=0; bash services/stats/bootstrap.sh </dev/null || rc=$?; [[ $rc == 0 || $rc == 10 ]] || { echo "✗ Besucherstatistik nicht vollständig eingerichtet (services/stats/bootstrap.sh erneut ausführen)"; FAILED+=" stats"; }; fi

# ------------------------------------------------------------------ Wazuh 5: Reste von 4.x weg, Agent, Lesezugänge, Alarm-Abfrage
if has wazuh; then bash services/wazuh/finish.sh </dev/null || FAILED+=" wazuh"; fi

# ------------------------------------------------------------------ Termix (Terminal) und Ollama (KI), falls aktiv
if [[ "${CMX_TERMIX:-0}" == "1" ]] && { [[ ! -s secrets/termix.json ]] || { [[ "${CMX_POCKETID:-0}" == "1" ]] && ! grep -q '^OIDC_CLIENT_SECRET=.' secrets/termix.env 2>/dev/null; }; }; then
  if ./cmx.sh termix-setup </dev/null; then ok "Termix eingerichtet (Anmeldung über Pocket ID)"
  else echo "✗ Termix nicht eingerichtet (erneut: ./cmx.sh termix-setup)"; FAILED+=" termix"; fi
fi
m="$(ki_modell)"   # im Installer oder unter System → Pakete gewählt
if [[ "${CMX_OLLAMA:-0}" == "1" ]] && [[ -z "${CMX_AI_MODEL_DIGEST:-}" || ( -n "$m" && "$m" != "${CMX_AI_MODEL:-}" ) ]]; then
  # Ohne Wahl: qwen2.5:7b (Reiny 24.12.2026; braucht rund 8 GB RAM). Nur auf Servern unter 16 GB das kleine Modell,
  # sonst fehlt den übrigen Diensten der Arbeitsspeicher. Bestehende Installationen behalten ihr freigegebenes Modell.
  m="${m:-${CMX_AI_MODEL:-}}"
  if [[ -z "$m" ]]; then
    if (( $(awk '/MemTotal/ {print int($2 / 1024)}' /proc/meminfo) >= 15000 )); then m=qwen2.5:7b
    else m=qwen2.5:1.5b; echo "! Ollama: unter 16 GB RAM, darum das kleine Modell $m (MailScan kann damit nur beobachten)"; fi
  fi
  if ki_laden "$m"; then ok "Ollama: Modell $m freigegeben"
  else echo "✗ Ollama: Modell $m nicht geladen (services/setup.sh erneut ausführen)"; FAILED+=" ollama"; fi
fi

# ------------------------------------------------------------------ Uptime Kuma: Administrator, API-Schlüssel, Monitore aller Dienste
if has uptime; then
  . ./.env
  # Ziele: alle Dienste dieser Installation (öffentliche Adressen; geschützte antworten mit Weiterleitung zur Anmeldung)
  T="CMX One|${CMX_PUBLIC_ORIGIN}/api/v1/health|200-299;Pocket ID|${CMX_OIDC_ISSUER}/.well-known/openid-configuration|200-299"
  add_t() { [[ -n "$2" ]] && T+=";$1|https://$2/|200-399" || true; }
  add_t "Uptime Kuma" "${CMX_UPTIME_HOST:-}"; add_t "Beszel" "${CMX_BESZEL_HOST:-}"
  [[ "${CMX_TERMIX:-0}" == "1" ]] && add_t "Termix" "${CMX_TERMIX_HOST:-}"
  add_t "PatchMon" "${CMX_PATCHMON_HOST:-}"; add_t "Wazuh" "${CMX_WAZUH_HOST:-}"; add_t "FleetDM" "${CMX_FLEET_HOST:-}"
  add_t "MiroTalk" "${CMX_MEET_HOST:-}"; add_t "Stalwart" "${CMX_MAIL_HOST:-}"; add_t "Webmail" "${CMX_WEBMAIL_HOST:-}"; add_t "Frigate" "${CMX_FRIGATE_HOST:-}"
  add_t "Umami" "${CMX_STATS_HOST:-}"
  # Monitore ausgeschalteter Pakete pausieren (sonst meldete Kuma sie als Ausfall), wieder eingeschaltete fortsetzen
  AUS=""; NEU=""
  if [[ -n "$CMX_PACKAGES" ]]; then
    has mail || AUS+="Stalwart;Webmail;"
    has meet || AUS+="MiroTalk;"
    has video || AUS+="Frigate;"
    has stats || AUS+="Umami;"
  fi
  if [[ " ${CMX_PAKETE_NEU:-} " == *" mail "* ]]; then NEU+="Stalwart;Webmail;"; fi
  if [[ " ${CMX_PAKETE_NEU:-} " == *" meet "* ]]; then NEU+="MiroTalk;"; fi
  if [[ " ${CMX_PAKETE_NEU:-} " == *" video "* ]]; then NEU+="Frigate;"; fi
  if [[ " ${CMX_PAKETE_NEU:-} " == *" stats "* ]]; then NEU+="Umami;"; fi
  wait_for uptime-kuma "$WAIT" ic -fsS -o /dev/null http://uptime-kuma:3001/ || FAILED+=" uptime"
  KK=$(./cmx.sh compose exec -T -e P="$(cat secrets/kuma_admin_password)" -e T="$T" -e AUS="$AUS" -e NEU="$NEU" -e G="$BASE" -e HOOK="${CMX_PUBLIC_ORIGIN}/api/v1/monitoring/uptime-kuma" -e HOOKKEY="$(tr -d '\n' < secrets/uptime-kuma_cmx_alarm_key)" -e NEEDKEY="$(grep -q '^CMX_UPTIME_KUMA_API_KEY_FILE=' .env && echo 0 || echo 1)" uptime-kuma node -e '
const io = require("socket.io-client"); const s = io("http://127.0.0.1:3001", { transports: ["websocket"] });
const emit = (...a) => Promise.race([new Promise(r => s.emit(...a, r)), new Promise(r => setTimeout(() => r({ ok: false, msg: "timeout " + a[0] }), 15000))]);
const fail = m => { console.error(m); process.exit(1); };
const http = (name, url, code) => ({ type: "http", name, url, method: "GET", interval: 60, retryInterval: 60, resendInterval: 0, maxretries: 1, timeout: 30,
  accepted_statuscodes: [code], notificationIDList: {}, ignoreTls: false, upsideDown: false, maxredirects: 0, expiryNotification: true,
  dns_resolve_type: "A", dns_resolve_server: "1.1.1.1", kafkaProducerBrokers: [], kafkaProducerSaslOptions: { mechanism: "None" }, kafkaProducerSsl: false,
  kafkaProducerAllowAutoTopicCreation: false, httpBodyEncoding: "json", conditions: [] });
let list = null; s.on("monitorList", (l) => { list = l; });
s.on("connect", async () => {
  // Kuma 2.x initialisiert die Datenbank beim ersten Start im Hintergrund: Einrichtung und Anmeldung bis zu 2 Min. wiederholen
  let l = { ok: false, msg: "" };
  for (let i = 0; i < 40 && !l.ok; i++) {
    await emit("setup", "admin", process.env.P);
    l = await emit("login", { username: "admin", password: process.env.P, token: "" });
    if (!l.ok) await new Promise(r => setTimeout(r, 3000));
  }
  if (!l.ok) fail("login " + l.msg);
  // Anmeldung macht die Schranke (cmx_gate, nur cmx_admin) – die eigene Anmeldung von Kuma abschalten
  const g = await emit("getSettings"); if (g.ok && !g.data.disableAuth) { const r = await emit("setSettings", { ...g.data, disableAuth: true }, process.env.P); if (!r.ok) console.error("disableAuth: " + r.msg); }
  // Alarm an CMX (Ticket je ausgefallenem Monitor, „Entstört“ beim Wiederkehren): Webhook als Standard für alle Monitore
  let notes = null; s.on("notificationList", (l) => { notes = l; });
  for (let i = 0; i < 25 && !notes; i++) await new Promise(r => setTimeout(r, 200));
  const hook = (notes || []).find(n => n.name === "CMX One Alarme");
  const cfgHook = { name: "CMX One Alarme", type: "webhook", isDefault: true, applyExisting: true, webhookURL: process.env.HOOK, webhookContentType: "json",
    webhookAdditionalHeaders: JSON.stringify({ Authorization: "Bearer " + process.env.HOOKKEY }) };
  const an = await emit("addNotification", cfgHook, hook ? hook.id : null); if (!an.ok) console.error("alarm-webhook: " + an.msg);
  for (let i = 0; i < 50 && !list; i++) await new Promise(r => setTimeout(r, 200));
  // Alle Monitore des eigenen Servers liegen in einer Gruppe mit dem Namen der Domain (später je Kunde eine eigene Gruppe)
  const mons = Object.values(list || {});
  let gid = (mons.find(m => m.type === "group" && m.name === process.env.G) || {}).id;
  if (!gid) { const a = await emit("add", { ...http(process.env.G, "", "200-299"), type: "group", url: null }); if (!a.ok) fail("gruppe " + a.msg); gid = a.monitorID; }
  for (const t of process.env.T.split(";")) {
    const [n, u, c] = t.split("|"); const m = mons.find(x => x.type !== "group" && x.name === n);
    if (!m) { const a = await emit("add", { ...http(n, u, c), parent: gid }); if (!a.ok) console.error("monitor " + n + ": " + a.msg); }
    else if (m.parent !== gid) { const e = await emit("editMonitor", { ...m, parent: gid }); if (!e.ok) console.error("gruppe " + n + ": " + e.msg); }
  }
  const names = (v) => (v || "").split(";").filter(Boolean);
  for (const m of mons) if (m.type !== "group" && m.parent === gid) {
    if (m.active && names(process.env.AUS).includes(m.name)) await emit("pauseMonitor", m.id);
    else if (!m.active && names(process.env.NEU).includes(m.name)) await emit("resumeMonitor", m.id);
  }
  if (process.env.NEEDKEY === "1") { const k = await emit("addAPIKey", { name: "cmx-one", expires: null, active: true }); if (!k.ok) fail("key " + k.msg); console.log(k.key); } else console.log("ok");
  process.exit(0);
});
setTimeout(() => fail("timeout"), 300000);' </dev/null | tail -1 || true)
  if [[ "$KK" == uk* ]]; then printf '%s' "$KK" > secrets/kuma_api_key; set_env CMX_UPTIME_KUMA_URL http://uptime-kuma:3001; set_env CMX_UPTIME_KUMA_API_KEY_FILE /run/secrets/kuma_api_key; fi
  [[ "$KK" == uk* || "$KK" == ok ]] && ok "Uptime Kuma: Monitore abgeglichen" || { echo "✗ Uptime Kuma nicht eingerichtet"; FAILED+=" uptime"; }
fi

# ------------------------------------------------------------------ Pocket-ID-Administratoren → Admin-Gruppe (nächtlich)
if [[ "${CMX_POCKETID:-0}" == "1" ]]; then
  cat > /etc/systemd/system/cmx-admin-sync.service <<UNIT
[Unit]
Description=CMX One: Pocket-ID-Administratoren in die Admin-Gruppe aufnehmen
After=docker.service
[Service]
Type=oneshot
WorkingDirectory=$PWD
ExecStart=$PWD/cmx.sh admin-sync
UNIT
  cat > /etc/systemd/system/cmx-admin-sync.timer <<'UNIT'
[Unit]
Description=CMX One: Abgleich der Admin-Gruppe täglich
[Timer]
OnCalendar=*-*-* 03:40
RandomizedDelaySec=15m
Persistent=true
[Install]
WantedBy=timers.target
UNIT
  systemctl daemon-reload; systemctl enable --now cmx-admin-sync.timer >/dev/null 2>&1
  ok "Admin-Gruppe: täglicher Abgleich mit den Pocket-ID-Administratoren (cmx-admin-sync.timer)"
fi

# ------------------------------------------------------------------ Virenschutz (Regel 188): nur, wenn genug Arbeitsspeicher frei ist
CMX_VIRUS_SPAETER=0 ./cmx.sh virus </dev/null || { echo "✗ Virenschutz nicht eingerichtet (erneut: ./cmx.sh virus)"; FAILED+=" clamav"; }

# ------------------------------------------------------------------ Export der Zusatzdienste für die Sicherung (nächtlich)
mkdir -p backups/services backups/restore-services
cat > /etc/systemd/system/cmx-services-export.service <<UNIT
[Unit]
Description=CMX One: Daten der Zusatzdienste für die Sicherung exportieren
After=docker.service
[Service]
Type=oneshot
WorkingDirectory=$PWD
ExecStart=$PWD/services/export.sh
UNIT
cat > /etc/systemd/system/cmx-services-export.timer <<'UNIT'
[Unit]
Description=CMX One: Export der Zusatzdienste täglich
[Timer]
OnCalendar=*-*-* 01:45
RandomizedDelaySec=10m
Persistent=true
[Install]
WantedBy=timers.target
UNIT
systemctl daemon-reload; systemctl enable --now cmx-services-export.timer >/dev/null 2>&1
ok "Zusatzdienste: täglicher Export für die Sicherung (cmx-services-export.timer)"

# ------------------------------------------------------------------ Alarmregeln: Schlüssel in CMX, PatchMon-Abfrage
for src in wazuh patchmon beszel uptime-kuma; do
  has "${src%-kuma}" || has "$src" || continue
  h="$(tr -d '\n' < "secrets/${src}_cmx_alarm_key" | sha256sum | cut -c1-64)"
  ./cmx.sh compose exec -T db psql -q -U cmx -d cmx -v ON_ERROR_STOP=1 -c "INSERT INTO alarm_key (id, label, source, token_hash)
    VALUES (gen_random_uuid(), '${src^} (Einrichtung)', '$src', decode('$h', 'hex')) ON CONFLICT (token_hash) DO NOTHING" </dev/null \
    && ok "Alarmregeln: $src meldet an CMX" || echo "✗ Alarm-Schlüssel für $src nicht eingetragen"
done
if has patchmon; then
  cat > /etc/systemd/system/cmx-patchmon-alarms.service <<UNIT
[Unit]
Description=CMX One: PatchMon-Zustand an den Alarm-Eingang (Alarmregeln P1-P3)
After=docker.service
[Service]
Type=oneshot
ExecStart=$PWD/services/patchmon/alarms.sh
UNIT
  cat > /etc/systemd/system/cmx-patchmon-alarms.timer <<UNIT
[Unit]
Description=CMX One: PatchMon-Alarme und Monitoring alle 15 Minuten
[Timer]
OnCalendar=*:0/15
RandomizedDelaySec=60
Persistent=true
[Install]
WantedBy=timers.target
UNIT
  systemctl daemon-reload; systemctl enable --now cmx-patchmon-alarms.timer >/dev/null 2>&1
  ok "Alarmregeln/Monitoring: PatchMon-Abfrage alle 15 Minuten (cmx-patchmon-alarms.timer)"
fi

# ------------------------------------------------------------------ Forgejo (Modul „Websites“): Tokens, Vorlage, Runner
if has git; then bash services/git/setup.sh </dev/null || { echo "✗ Forgejo nicht vollständig eingerichtet (services/git/setup.sh erneut ausführen)"; FAILED+=" git"; }; fi

# ------------------------------------------------------------------ eigener Server in CMX (Zuordnung für Beszel)
# Einmal angelegt; wer ihn in CMX löscht, bekommt ihn nicht wieder (auto_entry, Regel 143).
# Name wie in Beszel („Domain · Typ“), damit die Zuordnung über den Namen greift (Beszel kennt nur den Unix-Socket)
# SSH-Adresse: der Hostname nur, wenn er im DNS auf diesen Server zeigt (sonst landet Termix auf einem anderen Rechner,
# z. B. bei Hostname = Hauptdomain mit Website anderswo, oder gar nicht); sonst one.<Domain> (zeigt immer hierher)
PUB_IP="${CMX_PUBLIC_IP:-$(curl -4 -fsS --max-time 10 https://api.ipify.org 2>/dev/null || hostname -I | awk '{print $1}')}"
OWN_ADDR="$HOSTNAME_FQDN"
[[ "$(dns_a "$HOSTNAME_FQDN")" == "$PUB_IP" ]] || OWN_ADDR="${CMX_PUBLIC_HOST:-one.$BASE}"
./cmx.sh compose exec -T db psql -q -U cmx -d cmx -v ON_ERROR_STOP=1 -c "UPDATE server SET hostname = '$OWN_ADDR', updated_at = now(), version = version + 1
  WHERE hostname = '$HOSTNAME_FQDN' AND '$OWN_ADDR' <> '$HOSTNAME_FQDN' AND deleted_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM server WHERE hostname = '$OWN_ADDR' AND deleted_at IS NULL);" </dev/null
HOSTNAME_FQDN="$OWN_ADDR"
./cmx.sh compose exec -T db psql -q -U cmx -d cmx -v ON_ERROR_STOP=1 -c "INSERT INTO server (id, name, status, hostname, notes)
  SELECT gen_random_uuid(), '$BASE · ONE', 'active', '$HOSTNAME_FQDN', 'CMX-One-Server dieser Installation'
  WHERE NOT EXISTS (SELECT 1 FROM server WHERE hostname = '$HOSTNAME_FQDN' AND deleted_at IS NULL)
    AND (NOT EXISTS (SELECT 1 FROM auto_entry WHERE key = 'own-server')
      OR EXISTS (SELECT 1 FROM server WHERE notes = 'CMX-One-Server dieser Installation' AND created_by IS NULL AND deleted_at IS NULL));
  INSERT INTO auto_entry (key) SELECT 'own-server' FROM server
  WHERE notes = 'CMX-One-Server dieser Installation' AND created_by IS NULL LIMIT 1 ON CONFLICT DO NOTHING;
  UPDATE server SET name = '$BASE · ONE', updated_at = now(), version = version + 1
  WHERE hostname = '$HOSTNAME_FQDN' AND name = '$HOSTNAME_FQDN' AND deleted_at IS NULL;
  UPDATE server SET ssh_user = '${SUDO_USER:-root}', updated_at = now(), version = version + 1
  WHERE hostname = '$HOSTNAME_FQDN' AND ssh_user = '' AND deleted_at IS NULL" </dev/null
ok "Eigener Server $BASE · ONE ($HOSTNAME_FQDN) in CMX"
# Entscheid 14.12.2026: der eigene Server bekommt den CMX-Zugang automatisch – CMX-Schlüssel beim SSH-Benutzer der
# Installation eintragen (root ist gesperrt) und den Host-Schlüssel bestätigen (er stammt von diesem Server selbst).
# CMX trägt den Server danach automatisch in Termix ein (Ordner <Domain>), ohne Klick.
own_user="$(sed -n 1p /etc/cmx-bootstrap-user 2>/dev/null || true)"; own_user="${own_user:-${SUDO_USER:-}}"
if [[ -n "$own_user" && "$own_user" != root && -s secrets/termix_ssh_key.pub ]] && id "$own_user" >/dev/null 2>&1; then
  own_home="$(getent passwd "$own_user" | cut -d: -f6)"; own_key="$(cut -d' ' -f1,2 secrets/termix_ssh_key.pub)"
  install -d -m 700 -o "$own_user" -g "$(id -gn "$own_user")" "$own_home/.ssh"
  touch "$own_home/.ssh/authorized_keys"; chown "$own_user:$(id -gn "$own_user")" "$own_home/.ssh/authorized_keys"; chmod 600 "$own_home/.ssh/authorized_keys"
  grep -qF "$own_key" "$own_home/.ssh/authorized_keys" || echo "$(cat secrets/termix_ssh_key.pub)" >> "$own_home/.ssh/authorized_keys"
  own_fp="$(ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub 2>/dev/null | awk '{print $2}')"
  ./cmx.sh compose exec -T db psql -q -U cmx -d cmx -v ON_ERROR_STOP=1 -c "UPDATE server SET ssh_user = '$own_user',
    access_fingerprint = COALESCE(access_fingerprint, NULLIF('$own_fp', '')),
    access_verified_at = CASE WHEN '$own_fp' <> '' THEN COALESCE(access_verified_at, now()) ELSE access_verified_at END, updated_at = now(), version = version + 1
    WHERE hostname = '$HOSTNAME_FQDN' AND deleted_at IS NULL" </dev/null \
    && ok "Eigener Server: CMX-Zugang für $own_user eingerichtet (erscheint automatisch in Termix)"
fi

# Eigener Server: IP, Betriebssystem, SSH-Schlüssel der Installation und Zuständig (läuft auch bei cmx.sh up/update)
CMX_PUBLIC_IP="$PUB_IP" bash services/own-server.sh

# ------------------------------------------------------------------ Instanzschlüssel für den Betreiber verschlüsseln (age)
# Nur mit dem privaten Schlüssel des Betreibers lesbar; kommt in jede Sicherung und als Anhang in die Betreiber-Mail.
# Siehe docs/WIEDERHERSTELLUNGSSCHLUESSEL.md
if [[ -n "${CMX_RECOVERY_RECIPIENTS:-}" && -s secrets/instance_key ]]; then
  command -v age >/dev/null || DEBIAN_FRONTEND=noninteractive apt-get install -y -qq age >/dev/null 2>&1
  want="$(printf '%s' "$CMX_RECOVERY_RECIPIENTS" | sha256sum | cut -c1-16)"
  if [[ ! -s secrets/instance_key.age || "$(cat secrets/instance_key.age.recipients 2>/dev/null)" != "$want" ]]; then
    args=(); for r in $CMX_RECOVERY_RECIPIENTS; do args+=(-r "$r"); done
    if age "${args[@]}" -o secrets/instance_key.age.neu secrets/instance_key; then
      mv secrets/instance_key.age.neu secrets/instance_key.age; chmod 600 secrets/instance_key.age; echo "$want" > secrets/instance_key.age.recipients
      ok "Instanzschlüssel für den Betreiber verschlüsselt (secrets/instance_key.age)"
    else rm -f secrets/instance_key.age.neu; echo "✗ Instanzschlüssel nicht verschlüsselt (CMX_RECOVERY_RECIPIENTS prüfen)"; fi
  fi
else
  echo "– Kein Wiederherstellungsschlüssel des Betreibers (CMX_RECOVERY_RECIPIENTS): Instanzschlüssel selbst sichern"
fi

# ------------------------------------------------------------------ Zugänge in den Tresor, Übersicht an den Betreiber
python3 services/install-report.py notes
set_env CMX_INSTALL_NOTES_FILE /run/secrets/install_notes

if ./cmx.sh up >/dev/null; then ok "Fertig – App mit den Anbindungen neu gestartet"
else echo "✗ Neustart nicht vollständig – ./cmx.sh status prüfen"; FAILED+=" neustart"; fi
# Caddy wartet nach gescheiterten Zertifikatsanfragen (z. B. DNS zeigte noch auf einen alten Server) immer länger, bis
# zu Stunden. Neustart setzt das zurück: alle Adressen holen ihr Zertifikat jetzt mit dem aktuellen DNS.
if ./cmx.sh compose restart web >/dev/null 2>&1; then ok "Caddy neu gestartet – Zertifikate aller Adressen werden jetzt geholt (1–2 Minuten)"
else echo "✗ Caddy (web) nicht neu gestartet"; FAILED+=" web"; fi
python3 services/install-report.py mail || echo "✗ Übersicht an den Betreiber nicht versendet"
# ------------------------------------------------------------------ Zusammenfassung
echo; echo "== Zusammenfassung"
for sv in $SERVICES; do
  if [[ " $SKIPPED " == *" $sv "* ]]; then echo "  übersprungen  $sv (Abbild fehlt)"
  elif [[ " $FAILED " == *" $sv "* ]]; then echo "  Fehler        $sv"
  else echo "  OK            $sv"; fi
done
for off in ${CMX_SERVICES_OFF:-}; do [[ " $SERVICES " == *" $off "* ]] || echo "  abgewählt     $off"; done
other=""; for f in $FAILED; do [[ " $SERVICES " == *" $f "* ]] || other+=" $f"; done
[[ -z "$other" ]] || echo "  Fehler        Grundinstallation:$other"
if [[ -n "${FAILED// /}" || -n "${SKIPPED// /}" ]]; then
  echo "✗ Unvollständig – Hinweise oben, danach services/setup.sh erneut ausführen (wiederholbar)"
  exit 1
fi
